// What a page hears, for tests of the play Elements. An event or a position
// can say that a clip plays while nothing reaches the speakers, so these tests
// listen: a stand-in AudioContext whose time the test moves samples, every
// 10 ms, which buffer sources sound and have a path to its destination. The
// samples of its clips say what they are, so a source that plays a piece of
// one, backwards or at any rate, is heard for what it is.
import {vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';
import type {MediaPlaybackAdapter} from '../../src/play/headless/engines/media-engine';

const STEP = 0.01;

/** A parameter with its automation. Every ramp is a linear one, and a target is reached at once. */
class Param {
  private readonly events: Array<{time: number; value: number; ramp?: boolean}> = [];
  constructor(private readonly context: ListeningContext, private readonly initial: number) {}
  get value(): number { return this.at(this.context.currentTime); }
  set value(value: number) { this.setValueAtTime(value, 0); }
  at(time: number): number {
    let last = {time: 0, value: this.initial};
    for (const event of this.events) {
      if (event.time > time) return event.ramp ? last.value + (event.value - last.value) * (time - last.time) / (event.time - last.time) : last.value;
      last = event;
    }
    return last.value;
  }
  setValueAtTime(value: number, time: number): this { return this.add({time: Math.max(time, this.context.currentTime), value}); }
  linearRampToValueAtTime(value: number, time: number): this {
    if (!this.events.length) this.setValueAtTime(this.initial, 0);
    return this.add({time, value, ramp: true});
  }
  exponentialRampToValueAtTime(value: number, time: number): this { return this.linearRampToValueAtTime(value, time); }
  setTargetAtTime(value: number, time: number): this { return this.setValueAtTime(value, time); }
  cancelScheduledValues(time: number): this {
    while ((this.events.at(-1)?.time ?? -1) >= time) this.events.pop();
    return this;
  }
  cancelAndHoldAtTime(time: number): this {
    const value = this.at(time);
    return this.cancelScheduledValues(time).setValueAtTime(value, time);
  }
  private add(event: {time: number; value: number; ramp?: boolean}): this {
    const later = this.events.findIndex(({time}) => time > event.time);
    this.events.splice(later < 0 ? this.events.length : later, 0, event);
    return this;
  }
}

class GraphNode {
  readonly connections = new Set<GraphNode>();
  readonly gain: Param;
  readonly pan: Param;
  readonly playbackRate: Param;
  fftSize = 2048;
  frequencyBinCount = 1024;
  smoothingTimeConstant = 0.8;
  constructor(readonly context: ListeningContext) {
    this.gain = new Param(context, 1);
    this.pan = new Param(context, 0);
    this.playbackRate = new Param(context, 1);
  }
  connect(destination: GraphNode): GraphNode { this.connections.add(destination); return destination; }
  disconnect(destination?: GraphNode): void {
    if (destination) this.connections.delete(destination); else this.connections.clear();
  }
  /** An analyser reads full scale while anything it passes on sounds. */
  getFloatTimeDomainData(values: Float32Array): void { values.fill(this.context.sounds(this) ? 1 : 0); }
  getByteFrequencyData(values: Uint8Array): void { values.fill(0); }
  /** How loud what this node plays gets to `destination`, by the gains on the way there; 0 without one. */
  levelAt(destination: GraphNode): number {
    return this.gain.value * (this === destination ? 1 : Math.max(0, ...[...this.connections].map((node) => node.levelAt(destination))));
  }
}

class SourceNode extends GraphNode {
  buffer: AudioBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  onended: (() => void) | null = null;
  private startedAt = Infinity;
  private stoppedAt = Infinity;
  private offset = 0;
  private limit = Infinity;
  private done = false;
  /** Seconds of the buffer gone by at the time `until`, at the rates there have been. */
  private played = 0;
  private until = 0;
  /** Seconds after its start in which it runs without being heard yet. */
  silent = this.context.startUpSeconds;
  start(when = 0, offset = 0, seconds = Infinity): void {
    this.startedAt = this.until = Math.max(when, this.context.currentTime);
    this.offset = offset;
    this.limit = seconds;
  }
  /** Until it has stopped, the last call counts. */
  stop(when = 0): void { if (this.stoppedAt > this.context.currentTime) this.stoppedAt = Math.max(when, this.context.currentTime); }
  /** Whether it has begun to sound, which an engine may do some time after its start. */
  audibleAt(time: number): boolean { return time - this.startedAt >= this.silent; }
  /** The second of the buffer that sounds at `time`, now; undefined before, after and between. */
  positionAt(time: number): number | undefined {
    if (this.done || !this.buffer || time < this.startedAt || time >= this.stoppedAt) return undefined;
    while (this.until < time) {
      const next = Math.min(time, this.until + 0.001);
      this.played += (this.playbackRate.at(this.until) + this.playbackRate.at(next)) / 2 * (next - this.until);
      this.until = next;
    }
    const {played} = this, position = this.offset + played;
    if (this.loop) {
      const end = this.loopEnd || this.buffer.duration;
      return position < end ? position : this.loopStart + (position - this.loopStart) % (end - this.loopStart);
    }
    return played < this.limit && position < this.buffer.duration ? position : undefined;
  }
  /** Report the end once, as a browser does: shortly after the last sample, and after a stop too. */
  settle(time: number): void {
    if (this.done || time < this.startedAt || this.positionAt(time) !== undefined) return;
    this.done = true;
    this.onended?.();
  }
}

/** A stretch of one clip heard without a break; clips are told apart by their length. */
export interface HeardPiece {
  /** Length of the clip, in seconds. */
  readonly clip: number;
  /** The second of the clip it begins at, to the nearest 0.05 s. */
  readonly from: number;
  /** How long it sounded, to the nearest 0.05 s. */
  readonly seconds: number;
}

/** A moment of what was heard: the second of the clip that was loudest, and how loud all was together. */
export interface HeardMoment {
  readonly seconds: number;
  readonly level: number;
}

const near = (value: number): number => Math.round(value * 20) / 20;

/** The clip and the second of it that `buffer` has at `position`; see {@link clipOf}. */
const heardIn = (buffer: AudioBuffer, position: number): {clip: number; seconds: number} => {
  if (buffer.numberOfChannels < 2) return {clip: buffer.duration, seconds: position};
  const index = Math.min(buffer.length - 1, Math.round(position * buffer.sampleRate));
  return {clip: buffer.getChannelData(1)[index]! / buffer.sampleRate, seconds: buffer.getChannelData(0)[index]! / buffer.sampleRate};
};

/** What {@link ListeningContext.stream} makes. */
export interface StreamStandIn extends MediaPlaybackAdapter {
  /** It has run out of data: it stands still, though it is not paused, and goes on by itself once this is false. */
  dry: boolean;
  /** False for a file whose server sends it from the start only. */
  seekable: boolean;
}

export class ListeningContext {
  currentTime = 0;
  /** How long a source started from now on runs before it is heard, as a stream does in some browsers. */
  startUpSeconds = 0;
  /** How long a stream still sounds after it was paused. */
  tailSeconds = 0;
  state = 'running';
  readonly sampleRate = 1_000;
  readonly destination: GraphNode = new GraphNode(this);
  readonly sources: SourceNode[] = [];
  private pieces: Array<{clip: number; from: number; at: number; next: number; until: number}> = [];
  private steps: Array<HeardMoment | undefined> = [];
  close = vi.fn(async () => { this.state = 'closed'; });
  resume = vi.fn(async () => { this.state = 'running'; });
  /** Its time and all sound stand still until it is resumed. */
  suspend = vi.fn(async () => { this.state = 'suspended'; });
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  createGain = vi.fn(() => new GraphNode(this));
  createStereoPanner = vi.fn(() => new GraphNode(this));
  createAnalyser = vi.fn(() => new GraphNode(this));
  createBufferSource = vi.fn(() => { const source = new SourceNode(this); this.sources.push(source); return source; });
  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = Array.from({length: channels}, () => new Float32Array(length));
    return {numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
      getChannelData: (channel: number) => data[channel]!, copyFromChannel: () => {},
      copyToChannel: (from: Float32Array, channel: number, start = 0) => { data[channel]!.set(from, start); }};
  }
  get audio(): AudioContext { return this as unknown as AudioContext; }

  /** A stand-in for the media element that plays `clip`: `canPlay` may refuse with an error. */
  stream(clip: AudioClip, canPlay = (): void => {}): StreamStandIn {
    let source: SourceNode | undefined, output: AudioNode | undefined, at = 0, place = 0, rate = 1, wanted = false, dry = false;
    const now = () => source ? place + Math.max(0, this.currentTime - at) * rate : place;
    const setRate = (value: number) => { place = now(); at = Math.max(at, this.currentTime); rate = value; if (source) source.playbackRate.value = rate; };
    const halt = () => { place = now(); source?.stop(this.currentTime + this.tailSeconds); source = undefined; };
    const run = () => {
      if (source || !wanted || dry) return;
      source = this.createBufferSource();
      source.buffer = clip.toAudioBuffer(this.audio);
      source.playbackRate.value = rate;
      source.connect(output as unknown as GraphNode);
      source.onended = () => { if (now() >= clip.duration) stream.onended?.(); };
      // Its clock stands until it is heard.
      at = this.currentTime + source.silent;
      source.silent = 0;
      source.start(at, place);
    };
    const stream: StreamStandIn = {
      duration: clip.duration, loop: false, onended: null, seekable: true,
      get playbackRate() { return rate; },
      set playbackRate(value) { setRate(value); },
      get paused() { return !wanted; },
      get ended() { return now() >= clip.duration; },
      get currentTime() { return Math.min(clip.duration, now()); },
      set currentTime(seconds) { if (!this.seekable) return; halt(); place = seconds; run(); },
      get dry() { return dry; },
      set dry(value) { dry = value; if (dry) halt(); else run(); },
      play: async () => { canPlay(); wanted = true; run(); },
      pause() { wanted = false; halt(); },
      connect(destination) { output = destination; },
    };
    return stream;
  }

  /** Let `seconds` pass, with the timers (fake ones) and promises that belong to them, and listen. */
  async pass(seconds: number): Promise<void> {
    for (let steps = Math.round(seconds / STEP); steps > 0; steps -= 1) {
      if (this.state !== 'suspended') {
        this.currentTime = Math.round((this.currentTime + STEP) * 1_000) / 1_000;
        this.listen();
        for (const source of [...this.sources]) source.settle(this.currentTime);
      }
      await vi.advanceTimersByTimeAsync(STEP * 1_000);
    }
  }

  /** Whether a source plays into `node` through open gains. */
  sounds(node: GraphNode): boolean {
    const time = this.currentTime;
    return this.sources.some((source) => source.positionAt(time) !== undefined && source.audibleAt(time) && source.levelAt(node) > 0);
  }

  private listen(): void {
    const time = this.currentTime;
    let moment: HeardMoment | undefined, loudest = 0;
    for (const source of this.sources) {
      const position = source.positionAt(time);
      const level = position === undefined || !source.audibleAt(time) ? 0 : source.levelAt(this.destination);
      if (!level) continue;
      const {clip, seconds} = heardIn(source.buffer!, position!), next = seconds + STEP * source.playbackRate.value;
      // It goes on with what sounded last, or sounds together with one that does.
      const piece = this.pieces.find((one) => one.clip === clip && [[time, seconds], [time + STEP, next]].some(([until, place]) =>
        Math.abs(one.until - until!) < 1e-6 && Math.abs(one.next - place!) < STEP / 2));
      if (piece) { piece.next = next; piece.until = time + STEP; }
      else this.pieces.push({clip, from: seconds, at: time, next, until: time + STEP});
      moment = {seconds: level > loudest ? seconds : moment!.seconds, level: level + (moment?.level ?? 0)};
      loudest = Math.max(loudest, level);
    }
    this.steps.push(moment);
  }

  /** What was heard since the last call, piece by piece in the order it began, shorter clips first. */
  heard(): HeardPiece[] {
    const pieces = this.pieces.sort((a, b) => a.at - b.at || a.clip - b.clip).map(({clip, from, at, until}) => ({clip, from: near(from), seconds: near(until - at)}));
    this.pieces = [];
    return pieces;
  }

  /** What was heard since the last call, moment by moment, every 10 ms; undefined is silence. */
  followed(): Array<HeardMoment | undefined> { return this.steps.splice(0); }
}

/** Samples that tell a {@link ListeningContext} what it hears: which one, and of how long a clip. */
const telling = (seconds: number) => {
  const length = Math.round(seconds * 1_000);
  return {sampleRate: 1_000, channelData: [Float32Array.from({length}, (_, frame) => frame), new Float32Array(length).fill(length)]};
};

/** A clip of `seconds`. */
export const clipOf = (seconds: number): AudioClip => createAudioClip(telling(seconds));

/** A clip of `seconds` that was decoded from a URL, which the media engine can play too. */
export const songOf = (seconds: number): AudioClip => createAudioClip({...telling(seconds), sourceUrl: 'song.mp3'});
