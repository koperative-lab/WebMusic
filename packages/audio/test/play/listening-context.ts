// What a page hears, for tests of the play Elements. An event or a position
// can say that a clip plays while nothing reaches the speakers, so these tests
// listen: a stand-in AudioContext whose time the test moves samples, every
// 10 ms, which buffer sources sound and have a path to its destination.
import {vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';

const STEP = 0.01;

class Param {
  constructor(public value: number) {}
  setValueAtTime(value: number): this { this.value = value; return this; }
  linearRampToValueAtTime(value: number): this { this.value = value; return this; }
  exponentialRampToValueAtTime(value: number): this { this.value = value; return this; }
  setTargetAtTime(value: number): this { this.value = value; return this; }
  cancelScheduledValues(): this { return this; }
  cancelAndHoldAtTime(): this { return this; }
}

class GraphNode {
  readonly connections = new Set<GraphNode>();
  readonly gain = new Param(1);
  readonly pan = new Param(0);
  readonly playbackRate = new Param(1);
  fftSize = 2048;
  frequencyBinCount = 1024;
  smoothingTimeConstant = 0.8;
  constructor(readonly context: ListeningContext) {}
  connect(destination: GraphNode): GraphNode { this.connections.add(destination); return destination; }
  disconnect(destination?: GraphNode): void {
    if (destination) this.connections.delete(destination); else this.connections.clear();
  }
  /** An analyser reads full scale while anything it passes on sounds. */
  getFloatTimeDomainData(values: Float32Array): void { values.fill(this.context.sounds(this) ? 1 : 0); }
  getByteFrequencyData(values: Uint8Array): void { values.fill(0); }
  /** Whether what this node plays gets to `destination` through open gains. */
  reaches(destination: GraphNode): boolean {
    return this.gain.value > 0 && (this === destination || [...this.connections].some((node) => node.reaches(destination)));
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
  /** Seconds after its start in which it runs without being heard yet. */
  private readonly silent = this.context.startUpSeconds;
  start(when = 0, offset = 0, seconds = Infinity): void {
    this.startedAt = Math.max(when, this.context.currentTime);
    this.offset = offset;
    this.limit = seconds;
  }
  stop(when = 0): void { this.stoppedAt = Math.min(this.stoppedAt, Math.max(when, this.context.currentTime)); }
  /** Whether it has begun to sound, which an engine may do some time after its start. */
  audibleAt(time: number): boolean { return time - this.startedAt >= this.silent; }
  /** The second of the buffer that sounds at `time`; undefined before, after and between. */
  positionAt(time: number): number | undefined {
    if (this.done || !this.buffer || time < this.startedAt || time >= this.stoppedAt) return undefined;
    const played = (time - this.startedAt) * this.playbackRate.value;
    const position = this.offset + played;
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

const near = (value: number): number => Math.round(value * 20) / 20;

export class ListeningContext {
  currentTime = 0;
  /** How long a source started from now on runs before it is heard, as a stream does in some browsers. */
  startUpSeconds = 0;
  state = 'running';
  readonly sampleRate = 1_000;
  readonly destination: GraphNode = new GraphNode(this);
  readonly sources: SourceNode[] = [];
  private pieces: Array<{clip: number; from: number; at: number; next: number; until: number}> = [];
  close = vi.fn(async () => { this.state = 'closed'; });
  resume = vi.fn(async () => { this.state = 'running'; });
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  createGain = vi.fn(() => new GraphNode(this));
  createStereoPanner = vi.fn(() => new GraphNode(this));
  createAnalyser = vi.fn(() => new GraphNode(this));
  createBufferSource = vi.fn(() => { const source = new SourceNode(this); this.sources.push(source); return source; });
  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = Array.from({length: channels}, () => new Float32Array(length));
    return {numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
      getChannelData: (channel: number) => data[channel]!, copyToChannel: () => {}, copyFromChannel: () => {}};
  }
  get audio(): AudioContext { return this as unknown as AudioContext; }

  /** Let `seconds` pass, with the timers (fake ones) and promises that belong to them, and listen. */
  async pass(seconds: number): Promise<void> {
    for (let steps = Math.round(seconds / STEP); steps > 0; steps -= 1) {
      this.currentTime = Math.round((this.currentTime + STEP) * 1_000) / 1_000;
      this.listen();
      for (const source of [...this.sources]) source.settle(this.currentTime);
      await vi.advanceTimersByTimeAsync(STEP * 1_000);
    }
  }

  /** Whether a source plays into `node` through open gains. */
  sounds(node: GraphNode): boolean {
    const time = this.currentTime;
    return this.sources.some((source) => source.positionAt(time) !== undefined && source.audibleAt(time) && source.reaches(node));
  }

  private listen(): void {
    const time = this.currentTime;
    for (const source of this.sources) {
      const position = source.positionAt(time);
      if (position === undefined || !source.audibleAt(time) || !source.reaches(this.destination)) continue;
      const clip = source.buffer!.duration, rate = source.playbackRate.value;
      const piece = this.pieces.find((one) => one.clip === clip && Math.abs(one.until - time) < 1e-6 && Math.abs(one.next - position) < STEP / 2);
      const next = position + STEP * rate;
      if (piece) { piece.next = next; piece.until = time + STEP; }
      else this.pieces.push({clip, from: position, at: time, next, until: time + STEP});
    }
  }

  /** What was heard since the last call, piece by piece in the order it began, shorter clips first. */
  heard(): HeardPiece[] {
    const pieces = this.pieces.sort((a, b) => a.at - b.at || a.clip - b.clip).map(({clip, from, at, until}) => ({clip, from: near(from), seconds: near(until - at)}));
    this.pieces = [];
    return pieces;
  }
}

/** A silent clip of `seconds`, recognised by its length in {@link ListeningContext.heard}. */
export const clipOf = (seconds: number): AudioClip =>
  createAudioClip({sampleRate: 1_000, channelData: [new Float32Array(Math.round(seconds * 1_000))]});
