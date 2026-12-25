import {TransportClock, type TransportClockReader} from '@webmusic/kernel/transport';
import {resumeAudioContext} from '@webmusic/kernel/audio-context';
import {createTickSource, type TickSource} from '@webmusic/kernel/tick';
import {createConnectionLease, isOfflineModuleContext, type ConnectionLease} from '@webmusic/kernel/module';
import type {SessionSchedulingBinding, SessionSchedulingEvent} from '@webmusic/kernel/session';
import {
  AudioDocumentApplicationError, readAudioSequenceRange, retainAudioSequence, sameAudioTimeline,
  type AudioSequence, type AudioAssetReader, type AudioAssetLease,
} from '../../core';
import {insertEffect} from '../core/effect';
import type {AudioClipPlayerOptions} from './player';
import {atClipEnd, normalizeLoopOption, type PlaybackSchedulingMode, type PlaybackTimingCapabilities} from './engines/buffer-engine';
import {unstoppableRenderEnd} from './engines/offline';
import {SAME_PLACE} from './engines/session-pass';

/** A document is laid out ahead on the audio clock, by itself and on the schedule of a Session. */
const SEQUENCE_TIMING_CAPABILITIES: PlaybackTimingCapabilities = Object.freeze({
  engine: 'sequence', sharedSessionClock: true, futureStart: true, nativeLoop: false,
});
/** How long ahead a start for no named time is laid out: a source given for this very moment comes some 10 ms late in a browser, and the next piece would cut that off. */
const START_SECONDS = 0.03;
/**
 * How many frames a piece goes on into what follows it: it fades out over them while the next piece fades in on the same ones.
 * A browser that resamples does it for each source alone, so an edge between two of them is heard: Firefox cuts off what its filter
 * still has to give, and others round the moment. A piece that begins and ends at nothing has no edge.
 */
const JOINT_FRAMES = 64;
/** The silence behind that: some browsers go on in a straight line from the last two frames, and a filter needs a few to ring out in. */
const REST_FRAMES = 8;
type Loop = boolean | {start: number; end: number};
interface Chunk {buffer: AudioBuffer; bytes: number; pins: number; used: number}
interface Voice {source: AudioBufferSourceNode; chunk: Chunk; end: number}
/** What plays from an anchor on: `position` at `time`, and with a loop its passes after that. */
interface Course {readonly time: number; readonly position: number; readonly rate: number; readonly loop?: {readonly start: number; readonly end: number}}
/**
 * The part of one pass that is not laid out yet: from `frame`, which sounds at `time`, up to `end`. `joins` where it follows on
 * from what is laid out already; `back` is the frame that is heard after the end, none where that is silence.
 */
interface Pass {readonly index: number; frame: number; time: number; joins: boolean; readonly end: number; readonly back?: number}
/** A document's pitch follows its rate: tuning that was asked for is refused, not dropped. */
export function unsupportedTuning(options: readonly string[]): AudioDocumentApplicationError {
  return new AudioDocumentApplicationError('unsupported-option',
    `Document playback does not support pitch preservation, transposition or formant control; turn off ${options.join(', ')}`);
}

/** Bounded, lazy sequence transport. Document adoption retains references and never reads PCM. */
export class AudioSequenceEngine {
  private content?: AudioSequence;
  private assets?: AudioAssetReader;
  private lease?: AudioAssetLease;
  private context?: AudioContext;
  private gain?: GainNode;
  private panner?: StereoPannerNode;
  private tap?: AnalyserNode;
  private effectDispose?: () => void;
  private readonly transport = new TransportClock(() => this.context?.currentTime ?? 0);
  private readonly chunks = new Map<string, Chunk>();
  private readonly voices = new Set<Voice>();
  private bytes = 0;
  private chunkGeneration = 0;
  private used = 0;
  private ticks?: TickSource;
  private course?: Course;
  private next?: Pass;
  /** When the document has played out; never while a loop brings it back. */
  private endsAt = Infinity;
  /** The Session it follows, which then has the clock, the rate and the loop. */
  private session?: {readonly binding: SessionSchedulingBinding; readonly lease: ConnectionLease};
  /** Under a Session: something of the document is left to sound from the last anchor on. */
  private sounding = false;
  /** A revision was asked for that is not adopted yet: the old one sounds no more. */
  private stale = false;
  private disposed = false;
  private generation = 0;
  private volume: number;
  private pan: number;
  private loop: Loop;
  private readonly listeners = new Set<() => void>();
  private readonly loads = new Set<() => void>();
  private readonly ends = new Set<() => void>();
  private readonly errors = new Set<(error: Error) => void>();
  readonly chunkFrames: number;
  readonly preparedBytesLimit: number;

  constructor(private readonly getContext: () => AudioContext,
    private readonly options: AudioClipPlayerOptions & {
      chunkFrames?: number; preparedBytesLimit?: number;
      /**
       * Lookahead tick delivery. A module scope's audio environment supplies
       * one; without it Kernel's ticks every 25 ms, from a worker where
       * possible, or in rendered time in an offline render.
       */
      createTickSource?: (intervalMs: number) => TickSource;
    } = {}) {
    this.chunkFrames = options.chunkFrames ?? 16384;
    this.preparedBytesLimit = options.preparedBytesLimit ?? 64 * 1024 * 1024;
    if (!Number.isSafeInteger(this.chunkFrames) || this.chunkFrames < 1 ||
        !Number.isSafeInteger(this.preparedBytesLimit) || this.preparedBytesLimit < 1) {
      throw new RangeError('Sequence chunk and memory limits must be positive safe integers');
    }
    this.volume = options.volume ?? 1;
    this.pan = options.pan ?? 0;
    this.loop = normalizeLoopOption(options.loop ?? false);
    this.transport.setRate(options.rate ?? 1, 0);
  }
  get sequence(): AudioSequence | undefined { return this.content; }
  get assetReader(): AudioAssetReader | undefined { return this.assets; }
  get duration(): number { return this.content ? this.content.length / this.content.sampleRate : 0; }
  /** The length as a Session reads it: a document of no length is over as it begins, and before one is adopted there is none to tell. */
  get durationSeconds(): number | null { return this.content ? this.duration : null; }
  get seconds(): number {
    const {paused, position} = this.transport, {duration} = this, binding = this.session?.binding;
    // An ended document stands at its end, whatever loop is set since.
    if (!binding && paused && position >= duration) return duration;
    const seconds = binding ? Math.min(duration, binding.positionAt(this.now())) : this.wrap(position), sampleRate = this.content?.sampleRate ?? 1;
    return atClipEnd(seconds, {duration, sampleRate}, binding ? !!binding.snapshot.loop : !!this.loop) ? duration : Math.max(0, seconds);
  }
  get playing(): boolean {
    if (this.disposed) return false;
    return this.session ? this.sounding && !this.session.binding.snapshot.paused : !this.transport.paused;
  }
  get clock(): TransportClockReader { return this.session?.binding.clock ?? this.transport; }
  get playbackRate(): number { return this.clock.rate; }
  get timingCapabilities(): PlaybackTimingCapabilities { return SEQUENCE_TIMING_CAPABILITIES; }
  get schedulingMode(): PlaybackSchedulingMode { return this.session ? 'session-lookahead' : 'independent'; }
  get followsSession(): boolean { return !!this.session; }
  get analyser(): AnalyserNode | undefined { return this.tap; }
  get loopOption(): Loop { return this.loop; }
  /** Includes every active and inactive cached PCM chunk. */
  get preparedBytes(): number { return this.bytes; }
  subscribe(notify: () => void): () => void { this.listeners.add(notify); return () => this.listeners.delete(notify); }
  onLoad(notify: () => void): () => void { this.loads.add(notify); return () => this.loads.delete(notify); }
  onEnd(notify: () => void): () => void { this.ends.add(notify); return () => this.ends.delete(notify); }
  onError(notify: (error: Error) => void): () => void { this.errors.add(notify); return () => this.errors.delete(notify); }

  /**
   * Swap in a revision that sounds the same (only annotations or the beat
   * grid changed) without pausing or dropping prepared chunks. Returns false
   * when the timeline differs; the caller then adopts it normally.
   */
  retag(content: AudioSequence, assets: AudioAssetReader): boolean {
    if (this.disposed || !this.content || assets !== this.assets || !sameAudioTimeline(this.content, content)) return false;
    this.content = content;
    return true;
  }

  adopt(content: AudioSequence, assets: AudioAssetReader, seconds: number, loop: Loop): boolean {
    if (this.disposed) throw new Error('Sequence engine is disposed');
    const bytes = (Math.min(content.length, this.chunkFrames) + JOINT_FRAMES + REST_FRAMES) * content.channelLayout.length * 4;
    if (!Number.isSafeInteger(bytes) || bytes > this.preparedBytesLimit) throw new RangeError('Sequence playback chunk exceeds preparedBytesLimit');
    loop = this.normalizeLoop(loop, content);
    this.checkLoopDensity(loop, content, this.transport.rate);
    const before = this.generation;
    const lease = retainAudioSequence(content, assets);
    if (this.disposed || before !== this.generation) { lease.release(); return false; }
    this.halt();
    if (this.disposed || this.generation !== before + 1) { lease.release(); return false; }
    const generation = this.generation;
    const oldLease = this.lease;
    this.clearChunks();
    this.content = content;
    this.assets = assets;
    this.lease = lease;
    this.loop = loop;
    this.stale = false;
    this.transport.seekTo(Math.min(content.length / content.sampleRate, Math.max(0, seconds)), this.now());
    try { oldLease?.release(); } catch (error) { this.report(error); }
    if (this.disposed || this.generation !== generation) return false;
    // The revision is accepted also where its samples cannot be read: that is told like any failure while it plays.
    if (this.session) { try { this.join(); } catch (error) { this.report(error); } }
    return !this.disposed && this.content === content;
  }
  /** Fall silent at once, until a revision is adopted. A Session that conducts plays on without the document. */
  suspend(): void { this.stale = true; this.sounding = false; this.halt(); }
  /** Go on from the current position, or start over at 0 from the end. */
  play(when?: number): Promise<void> { return this.start(false, when); }
  /** One that `goesOn` where a change left the transport ends at the end, instead of starting over. */
  private async start(goesOn: boolean, when?: number): Promise<void> {
    this.assertLocalAuthority();
    if (this.disposed || this.playing || !this.content || this.content.length === 0) return;
    if (when !== undefined && !Number.isFinite(when)) throw new RangeError('Playback time must be finite');
    const generation = ++this.generation;
    this.context ??= this.getContext();
    if (this.disposed || generation !== this.generation) return;
    if (this.context.state !== 'running') await resumeAudioContext(this.context);
    if (this.disposed || generation !== this.generation) return;
    this.ensureGraph();
    if (this.disposed || generation !== this.generation) return;
    const position = this.wrap(goesOn ? this.transport.position : this.seconds >= this.duration ? 0 : this.seconds), now = this.now();
    const time = Math.max(when ?? now + (isOfflineModuleContext(this.context) ? 0 : START_SECONDS), now);
    this.transport.startAt(time, position);
    this.run({time, position, rate: this.transport.rate, loop: this.loop ? this.bounds() : undefined});
    if (!this.disposed && generation === this.generation) this.notify();
  }
  pause(): void {
    this.assertLocalAuthority();
    const over = this.playedOut;
    this.halt();
    if (over) this.reportEnd();
  }
  /** It has played out, which the next tick would find, or whoever ends it before that. */
  private get playedOut(): boolean { return this.course !== undefined && this.now() >= this.endsAt - SAME_PLACE / this.course.rate; }
  /** Nothing sounds or is laid out any more. The document stands where it is, unless a Session counts on. */
  private halt(): void {
    this.generation++;
    if (!this.session) this.settle();
    this.course = this.next = undefined;
    this.endsAt = Infinity;
    this.ticks?.stop();
    for (const voice of [...this.voices]) this.releaseVoice(voice, true);
  }
  /** The own clock stands where the document is. */
  private settle(): void { const {seconds} = this; this.transport.pause(this.now()); this.transport.seekTo(seconds, this.now()); }
  stop(): void { this.pause(); this.transport.seekTo(0, this.now()); this.notify(); }
  seek(seconds: number): void {
    this.assertLocalAuthority();
    if (!Number.isFinite(seconds)) throw new RangeError('Seek position must be finite');
    const wasPlaying = this.playing, when = this.interrupt();
    const frameRate = this.content?.sampleRate ?? 1;
    const target = Math.round(Math.max(0, Math.min(this.duration, this.wrap(seconds))) * frameRate) / frameRate;
    this.transport.seekTo(target, this.now());
    // Like a clip, a seek to the unlooped end settles there; only a later play() rewinds.
    const ended = wasPlaying && !this.loop && target >= this.duration;
    const generation = this.generation;
    if (wasPlaying && !ended) this.resume(when);
    this.notify();
    if (ended && !this.disposed && generation === this.generation) for (const notify of [...this.ends]) notify();
  }
  setRate(rate: number): void {
    this.assertLocalAuthority();
    if (!Number.isFinite(rate) || rate <= 0) throw new RangeError('Rate must be positive and finite');
    this.checkLoopDensity(this.loop, this.content, rate);
    const playing = this.playing, when = this.interrupt();
    this.transport.setRate(rate, this.now());
    if (playing) this.resume(when);
  }
  setVolume(volume: number): void { this.volume = volume; if (this.gain) this.gain.gain.value = volume; }
  setPan(pan: number): void { this.pan = pan; if (this.panner) this.panner.pan.value = pan; }
  setPreservesPitch(value: boolean): void { if (value) throw unsupportedTuning(['preservesPitch']); }
  setLoop(loop: Loop): void {
    this.assertLocalAuthority();
    const accepted = this.normalizeLoop(loop, this.content);
    this.checkLoopDensity(accepted, this.content, this.transport.rate);
    const playing = this.playing, when = this.interrupt();
    this.loop = accepted;
    if (playing) this.resume(when);
  }
  /** Stop what plays for a change of place, rate or loop, and say when to go on. At rest a start that waits for its context stays, and takes the change along. */
  private interrupt(): number {
    const {holding, state} = this.transport, when = holding ? Math.max(this.now(), state.originTime) : this.now();
    if (this.playing) this.halt(); else this.settle();
    return when;
  }
  /** Go on from exactly where a seek, rate or loop change interrupted playback. */
  private resume(when: number): void {
    void this.start(true, when).catch((error) => { for (const notify of this.errors) notify(asError(error)); });
  }
  preload(): void {
    if (this.disposed || !this.content?.length) return;
    const generation = this.generation;
    this.context ??= this.getContext();
    if (this.disposed || generation !== this.generation) return;
    this.ensureGraph();
    if (this.disposed || generation !== this.generation) return;
    const {seconds, duration} = this;
    this.chunk(this.passOf({time: 0, position: seconds >= duration ? 0 : seconds, rate: 1, loop: this.loop && !this.session ? this.bounds() : undefined}, 0));
  }
  /** Ask for the context inside the user's press, for a start that comes later. */
  unlock(): void {
    if (!this.disposed) void resumeAudioContext(this.context ??= this.getContext()).catch(() => {});
  }
  /** Refuse a command that only the Session can give. */
  assertLocalAuthority(): void {
    if (this.session) throw new Error('The Session owns this transport; send commands to the Session.');
  }
  /** Let the context run, for a start whose moment the Session chooses afterwards. */
  async activateScheduling(): Promise<void> {
    if (this.disposed) throw new Error('Sequence engine is disposed');
    this.context ??= this.getContext();
    if (this.context.state !== 'running') await resumeAudioContext(this.context);
    if (this.disposed) throw new Error('Sequence activation was cancelled');
  }
  /** Follow a Session until the lease is released: sound from where it stands, at its rate and in its loop. */
  attachScheduling(binding: SessionSchedulingBinding): ConnectionLease {
    if (this.disposed) throw new Error('Sequence engine is disposed');
    this.pause();
    let unsubscribe: (() => void) | undefined;
    const lease = createConnectionLease(() => {
      // The document stays where the Session leaves it, at its rate.
      const {seconds, playbackRate} = this;
      this.session = undefined; this.sounding = false;
      unsubscribe?.();
      this.halt();
      this.transport.seekTo(seconds, this.now()); this.transport.setRate(playbackRate, this.now());
    });
    const session = this.session = {binding, lease};
    try { unsubscribe = binding.subscribe((event) => { if (this.session === session) this.follow(event); }); }
    catch (error) { lease.release(); throw error; }
    if (!lease.active) unsubscribe();
    return lease;
  }
  /** The Session takes its last anchor back, gives a new one or lets go. */
  private follow({type}: SessionSchedulingEvent): void {
    if (this.playedOut) this.reportEnd();
    this.halt();
    if (type === 'dispose') this.session!.lease.release();
    else if (type === 'anchor') { try { this.join(); } finally { this.notify(); } }
  }
  /** Lay out what the Session has left of the document from here on, once or in every pass of its loop. */
  private join(): void {
    const {binding} = this.session!, {phase, paused, holding, originTime, rate, loop} = binding.snapshot, {content, duration} = this;
    const sounded = this.sounding, generation = this.generation;
    this.sounding = false;
    if (phase !== 'ready' || paused || this.stale || !content?.length) return;
    this.context ??= this.getContext();
    this.ensureGraph();
    if (this.disposed || generation !== this.generation) return;
    const time = holding ? Math.max(this.now(), originTime) : this.now(), position = binding.positionAt(time);
    // A loop before or behind the document is silence.
    const inside = loop && (Math.min(duration, loop.endSeconds) - Math.max(0, loop.startSeconds)) * content.sampleRate >= 1;
    if (!inside && (loop && loop.endSeconds <= 0 || atClipEnd(position, {duration, sampleRate: content.sampleRate}))) {
      // Moved behind its end it is over.
      if (sounded) this.reportEnd();
      return;
    }
    this.sounding = true;
    this.run({time, position, rate, loop: inside ? {start: loop.startSeconds, end: loop.endSeconds} : undefined});
  }
  /** The end came between two ticks: it is told behind the command that found it. */
  private reportEnd(): void {
    this.sounding = false;
    queueMicrotask(() => { for (const notify of [...this.ends]) notify(); });
  }
  dispose(): void {
    if (this.disposed) return;
    this.session?.lease.release();
    this.halt(); this.disposed = true;
    let failure: unknown;
    try { this.ticks?.dispose(); } catch (error) { failure ??= error; }
    this.ticks = undefined;
    const lease = this.lease;
    this.clearChunks(); this.lease = undefined;
    this.content = undefined; this.assets = undefined;
    try { lease?.release(); } catch (error) { failure ??= error; }
    for (const node of [this.gain, this.panner, this.tap]) {
      try { node?.disconnect(); } catch (error) { failure ??= error; }
    }
    try { this.effectDispose?.(); } catch (error) { failure ??= error; }
    this.gain = undefined; this.panner = undefined; this.tap = undefined;
    this.listeners.clear(); this.loads.clear(); this.ends.clear(); this.errors.clear();
    if (failure !== undefined) throw failure;
  }
  private ensureGraph(): void {
    if (this.gain) return;
    const context = this.context!;
    const generation = this.generation;
    const check = () => { if (this.disposed || generation !== this.generation) throw new Error('Sequence graph preparation superseded'); };
    let gain: GainNode | undefined, pan: StereoPannerNode | undefined, tap: AnalyserNode | undefined;
    let release: (() => void) | undefined;
    try {
      gain = context.createGain(); check(); pan = context.createStereoPanner(); check(); tap = context.createAnalyser(); check();
      gain.gain.value = this.volume; pan.pan.value = this.pan;
      gain.connect(pan); check(); release = insertEffect(context, pan, tap, this.options.effect).dispose; check();
      tap.connect(this.options.destination ?? context.destination);
      check(); this.gain = gain; this.panner = pan; this.tap = tap; this.effectDispose = release;
    } catch (error) {
      for (const node of [gain, pan, tap]) { try { node?.disconnect(); } catch { /* release partial graph */ } }
      try { release?.(); } catch { /* preserve graph creation failure */ }
      throw error;
    }
    for (const notify of [...this.loads]) notify();
  }

  /** The samples of what comes next in a pass, `to` the next multiple of `chunkFrames` or the end of the pass, with the joints at both ends. */
  private chunk({frame, end, back, joins}: Pass): {chunk: Chunk; to: number} {
    const content = this.content!;
    const generation = this.generation;
    const chunkGeneration = this.chunkGeneration;
    const check = () => { if (this.disposed || generation !== this.generation) throw new Error('Sequence chunk preparation superseded'); };
    const to = Math.min(end, (Math.floor(frame / this.chunkFrames) + 1) * this.chunkFrames), length = to - frame;
    // What is heard from here on. A loop can return more than once within a joint; what is left of it is silence.
    const ranges: [from: number, to: number][] = [];
    for (let from = frame, left = length + JOINT_FRAMES; left > 0 && from < end; from = back ?? end) {
      const until = Math.min(end, from + left);
      ranges.push([from, until]); left -= until - from;
    }
    const key = `${joins} ${length} ${ranges.join()}`;
    let chunk = this.chunks.get(key);
    if (chunk) { chunk.used = ++this.used; return {chunk, to}; }
    const frames = length + JOINT_FRAMES + REST_FRAMES, bytes = frames * content.channelLayout.length * 4;
    const limit = unstoppableRenderEnd(this.context!) === undefined ? this.preparedBytesLimit : Infinity;
    while (this.bytes + bytes > limit) {
      const victim = [...this.chunks.entries()].filter(([, value]) => value.pins === 0).sort((a, b) => a[1].used - b[1].used)[0];
      if (!victim) throw new RangeError('Sequence playback exceeds preparedBytesLimit');
      this.chunks.delete(victim[0]); this.bytes -= victim[1].bytes;
    }
    // Reserve before allocation; exceptions release the reservation.
    this.bytes += bytes;
    let readLease: AudioAssetLease | undefined;
    try {
      const reader = this.assets!;
      readLease = retainAudioSequence(content, reader); check();
      const buffer = this.context!.createBuffer(content.channelLayout.length, frames, content.sampleRate);
      check();
      const channels = Array.from({length: content.channelLayout.length}, (_, channel) => buffer.getChannelData(channel));
      let at = 0;
      for (const [from, until] of ranges) {
        const next = at + until - from;
        check(); readAudioSequenceRange(content, reader, from, channels.map((data) => data.subarray(at, next)));
        at = next;
      }
      check();
      const risen = (index: number) => Math.max(0, Math.min(1, index / JOINT_FRAMES));
      for (const data of channels) for (let index = 0; index < at; index++) data[index] *= (joins ? risen(index) : 1) - risen(index - length);
      readLease.release(); readLease = undefined; check();
      chunk = {buffer, bytes, pins: 0, used: ++this.used}; this.chunks.set(key, chunk);
      return {chunk, to};
    } catch (error) { if (chunkGeneration === this.chunkGeneration) this.bytes -= bytes; throw error; }
    finally { readLease?.release(); }
  }
  /** Begin a course, and keep ahead of the clock until something else is asked for. */
  private run(course: Course): void {
    const generation = this.generation;
    /** Fall silent after a failure; false when something else was asked for meanwhile. */
    const failed = () => {
      if (this.disposed || generation !== this.generation) return false;
      this.sounding = false; this.halt();
      return true;
    };
    this.course = course;
    this.next = this.passOf(course, 0);
    this.endsAt = course.loop ? Infinity : course.time + (this.duration - course.position) / course.rate;
    try {
      this.schedule();
      if (this.disposed || generation !== this.generation || unstoppableRenderEnd(this.context!) !== undefined) return;
      this.ticks ??= this.options.createTickSource?.(25) ?? createTickSource({intervalMs: 25, context: this.context});
      this.ticks.start(() => {
        try { this.schedule(); } catch (error) { if (failed()) for (const notify of this.errors) notify(asError(error)); }
      });
    } catch (error) { if (failed()) throw error; }
  }
  /** One pass of a course from its beginning: the first from the anchor on, every other from the start of the loop. */
  private passOf({time, position, rate, loop}: Course, index: number): Pass {
    const {length, sampleRate} = this.content!, from = index ? loop!.start : position;
    // Reckoned from the anchor every time, so that nothing adds up over the passes.
    const began = index ? time + (loop!.end - position + (index - 1) * (loop!.end - loop!.start)) / rate : time;
    // A Session can begin before the document does, and a loop of it go on behind the document's end.
    const frame = firstFrame(Math.max(0, from), sampleRate), end = loop ? firstFrame(loop.end, sampleRate) : length;
    return {index, frame, time: began + (frame / sampleRate - from) / rate, joins: false, end: Math.min(length, end),
      back: loop && loop.start >= 0 && end <= length ? firstFrame(loop.start, sampleRate) : undefined};
  }
  /** The pass that `now` falls into, from there on. */
  private passAt(course: Course, now: number): Pass {
    const {time, position, rate, loop} = course, {sampleRate} = this.content!, beyond = loop ? position + (now - time) * rate - loop.end : -1;
    const pass = this.passOf(course, beyond < 0 ? 0 : 1 + Math.floor(beyond / (loop!.end - loop!.start)));
    const missed = Math.max(0, firstFrame((now - pass.time) * rate, sampleRate));
    return {...pass, frame: Math.min(pass.end, pass.frame + missed), time: pass.time + missed / sampleRate / rate};
  }
  private schedule(): void {
    const {course, content, context} = this;
    if (this.disposed || !course || !content || !context) return;
    const generation = this.generation, now = this.now(), {rate} = course, sr = content.sampleRate;
    for (const voice of [...this.voices]) if (voice.end <= now) this.releaseVoice(voice, false);
    if (this.playedOut) {
      this.halt(); this.sounding = false;
      if (!this.session) this.transport.seekTo(this.duration, now);
      this.notify();
      for (const notify of [...this.ends]) notify();
      return;
    }
    // A throttled host must skip missed output instead of accumulating late sources.
    if (this.next!.time < now) this.next = this.passAt(course, now);
    // A render that cannot be stopped for a tick is given all of the document now, whatever a lookahead may hold.
    const renderEnd = unstoppableRenderEnd(context), most = renderEnd === undefined ? 512 : Infinity;
    const horizon = renderEnd ?? Math.max(now + 0.2, course.time + 0.05);
    for (let pieces = 1; this.next!.time < horizon; pieces++) {
      if (pieces > most || this.voices.size >= most) throw new RangeError('Sequence playback exceeds 512 scheduled voices');
      const over = this.next!;
      if (over.frame >= over.end) {
        if (!course.loop) return;
        this.next = {...this.passOf(course, over.index + 1), joins: over.joins && over.back !== undefined};
      }
      const pass = this.next!, {chunk, to} = this.chunk(pass);
      if (this.disposed || generation !== this.generation) return;
      const source = context.createBufferSource();
      if (this.disposed || generation !== this.generation) { try {source.disconnect();} catch { /* release stale source */ } return; }
      const voice: Voice = {source, chunk, end: pass.time + chunk.buffer.length / sr / rate};
      chunk.pins++; this.voices.add(voice);
      try {
        source.buffer = chunk.buffer; source.playbackRate.value = rate; source.connect(this.gain!);
        if (this.disposed || generation !== this.generation) { this.releaseVoice(voice, true); return; }
        source.onended = () => this.releaseVoice(voice, false);
        source.start(pass.time);
        // It ends there by itself, but one that was to sound at once and comes late would go on into the next one.
        source.stop(voice.end);
        if (this.disposed || generation !== this.generation) { try {source.stop();} catch { /* stale start */ } this.releaseVoice(voice, true); return; }
      } catch (error) { this.releaseVoice(voice, true); throw error; }
      pass.time += (to - pass.frame) / sr / rate; pass.frame = to; pass.joins = true;
    }
  }
  private releaseVoice(voice: Voice, stop: boolean): void {
    if (!this.voices.delete(voice)) return;
    voice.source.onended = null;
    if (stop) { try { voice.source.stop(); } catch { /* already stopped */ } }
    try { voice.source.disconnect(); } catch { /* already disconnected */ }
    voice.chunk.pins--;
  }
  /** Bounds the voices of schedule(): one per chunk piece of every loop pass in a lookahead and in the joint before it, plus both window edges. */
  private checkLoopDensity(loop: Loop, content: AudioSequence | undefined, rate: number): void {
    if (!loop || !content?.length) return;
    const size = this.chunkFrames, frames = 0.2 * rate * content.sampleRate + JOINT_FRAMES + REST_FRAMES;
    const start = loop === true ? 0 : Math.round(loop.start * content.sampleRate);
    const end = loop === true ? content.length : Math.min(content.length, Math.round(loop.end * content.sampleRate));
    if (end <= start) return;
    const passes = Math.ceil(frames / (end - start)), pieces = Math.floor((end - 1) / size) - Math.floor(start / size) + 1;
    if (Math.min(passes * pieces, Math.ceil(frames / size) + 2 * passes + 2) + 2 > 512) {
      throw Object.assign(new RangeError('Sequence loop exceeds 512 scheduled voices per lookahead window'), {code: 'loop-density'});
    }
  }
  private normalizeLoop(loop: Loop, content?: AudioSequence): Loop {
    const accepted = normalizeLoopOption(loop, content?.length ? content.length / content.sampleRate : undefined);
    if (typeof accepted !== 'object' || !content) return accepted;
    const start = Math.round(Math.min(content.length, accepted.start * content.sampleRate));
    const end = Math.round(Math.min(content.length, accepted.end * content.sampleRate));
    if (end <= start) throw new RangeError('Sequence loop must span at least one output frame after rounding');
    return {start: start / content.sampleRate, end: end / content.sampleRate};
  }
  private bounds(): {start: number; end: number} {
    return typeof this.loop === 'object' ? {start: this.loop.start, end: Math.min(this.duration, this.loop.end)} : {start: 0, end: this.duration};
  }
  private wrap(seconds: number): number {
    if (!this.loop || this.duration === 0) return seconds;
    const {start, end} = this.bounds();
    return seconds >= end && end > start ? start + (seconds - start) % (end - start) : seconds;
  }
  private clearChunks(): void { this.chunkGeneration++; this.chunks.clear(); this.bytes = 0; }
  private report(error: unknown): void {
    for (const notify of [...this.errors]) { try { notify(asError(error)); } catch { /* cleanup must complete after observer errors */ } }
  }
  private now(): number { return this.context?.currentTime ?? this.session?.binding.snapshot.referenceTime ?? 0; }
  private notify(): void { for (const notify of [...this.listeners]) notify(); }
}
/** The first frame that begins at a place or behind it; the noise of a division does not count. */
function firstFrame(seconds: number, sampleRate: number): number { return Math.ceil(seconds * sampleRate - 1e-3); }
function asError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }
