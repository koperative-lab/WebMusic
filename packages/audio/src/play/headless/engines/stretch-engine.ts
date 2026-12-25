import {createConnectionLease, holdOfflineRender, isOfflineModuleContext, type ConnectionLease} from '@webmusic/kernel/module';
import type {SessionSchedulingBinding, SessionSchedulingEvent, SessionSchedulingSnapshot} from '@webmusic/kernel/session';
import {TempoClock} from '@webmusic/kernel/transport';
import {clipTempoGrid} from '../../core/clip-tempo-grid';
import type {AudioClip} from '../../../core';
import {formantRatio, pitchRatio, validatePreservesFormants} from '../../core/stretch-config';
import {StretchClock, wrapStretchPosition, type StretchAnchor, type StretchLoop} from '../../core/stretch-clock';
import type {StretchControl} from '../../core/stretch-worklet';
import {atClipEnd, normalizeLoopOption, type PlaybackEngine, type PlaybackSchedulingMode, type PlaybackTimingCapabilities, type BufferEngineOptions} from './buffer-engine';
import {SessionPass} from './session-pass';

export const STRETCH_TIMING_CAPABILITIES: PlaybackTimingCapabilities = Object.freeze({
  engine: 'stretch', sharedSessionClock: true, futureStart: true, nativeLoop: false,
});

function loopFor(loop: BufferEngineOptions['loop'], duration: number): StretchLoop {
  const normalized = normalizeLoopOption(loop ?? false, duration);
  if (!normalized) return null;
  if (normalized === true) return {start: 0, end: duration};
  return {start: normalized.start, end: Math.min(duration, normalized.end)};
}

export function stretchRate(rate: number): number {
  if (!Number.isFinite(rate)) throw new RangeError('Playback rate must be finite.');
  return Math.min(4, Math.max(.25, rate));
}

function validateMapping({phase, rate, originPosition, loop}: SessionSchedulingSnapshot) {
  if (phase === 'disposed') throw new Error('Scheduling binding is disposed.');
  if (stretchRate(rate) !== rate) throw new RangeError('The mapped Session rate must be within 0.25–4 for stretch playback.');
  if (!Number.isFinite(originPosition) || loop && !(Number.isFinite(loop.startSeconds) &&
      Number.isFinite(loop.endSeconds) && loop.endSeconds > loop.startSeconds)) {
    throw new RangeError('Invalid mapped stretch position or loop.');
  }
}

export function stretchPitch(engine: string | undefined, semitones: number): number {
  pitchRatio(semitones);
  if (semitones !== 0 && engine !== 'stretch') throw new Error('Pitch shifting requires the stretch engine.');
  return semitones;
}

export function validateStretchFormants(engine: string | undefined, preservesFormants: boolean, semitones: number): void {
  validatePreservesFormants(preservesFormants);
  formantRatio(semitones);
  if ((preservesFormants || semitones !== 0) && engine !== 'stretch') {
    throw new Error('Formant control requires the stretch engine.');
  }
}

type TuningOptions = Pick<StretchControl, 'pitchSemitones' | 'preservesFormants' | 'formantSemitones'>;

export function validateStretchTuning(options: TuningOptions & {engine?: string}): void {
  const {engine, pitchSemitones = 0, preservesFormants = false, formantSemitones = 0} = options;
  stretchPitch(engine, pitchSemitones);
  validateStretchFormants(engine, preservesFormants, formantSemitones);
}

export function tempoRate(clip: AudioClip | undefined, bpm: number): number {
  if (!clip?.beatGrid) throw new Error('Tempo sync requires a decoded clip with a BeatGrid.');
  const rate = bpm / clip.beatGrid.bpm;
  if (stretchRate(rate) !== rate) throw new RangeError('Target tempo must be within 0.25–4 times the grid BPM.');
  return rate;
}

/** A decoded source on a local or borrowed scheduling anchor. The clip player owns its output chain. */
export class StretchEngine implements PlaybackEngine {
  readonly output: GainNode;
  readonly timing: StretchClock;
  private anchor: StretchAnchor;
  private scheduling?: {binding: SessionSchedulingBinding; lease: ConnectionLease; pass: SessionPass; tempo?: TempoClock};
  private preservesPitch: boolean;
  private pitchSemitones: number;
  private preservesFormants: boolean;
  private formantSemitones: number;
  private node?: AudioWorkletNode;
  private preparing?: Promise<void>;
  private cancelPrepare?: () => void;
  private releaseWait?: (error?: Error) => void;
  /** Lets an offline render go on, which waits until the worklet has the last message. */
  private arrived?: () => void;
  private generation = 0;
  private revision = 0;
  private disposed = false;
  private endedCb?: () => void;
  private error?: (error: unknown) => void;

  constructor(private readonly context: BaseAudioContext, private readonly clip: AudioClip, options: BufferEngineOptions & TuningOptions) {
    if (!clip.hasSamples || !clip.length) throw new TypeError('Stretch playback requires nonempty decoded PCM.');
    if (clip.numberOfChannels > 32) throw new RangeError('Stretch playback supports up to 32 channels.');
    this.preservesPitch = options.preservesPitch ?? true;
    this.pitchSemitones = options.pitchSemitones ?? 0;
    this.preservesFormants = options.preservesFormants ?? false;
    this.formantSemitones = options.formantSemitones ?? 0;
    this.anchor = {time: context.currentTime, position: 0, playing: false,
      rate: stretchRate(options.rate ?? 1), loop: loopFor(options.loop, clip.duration)};
    this.timing = new StretchClock(context, clip.duration, clip.beatGrid);
    this.timing.commit(this.anchor);
    this.output = context.createGain();
  }

  get duration() { return this.clip.duration; }
  get currentTime() {
    if (this.scheduling) return Math.max(0, Math.min(this.duration, this.scheduling.binding.positionAt(this.context.currentTime)));
    const position = this.timing.currentTime;
    return atClipEnd(position, this.clip, !!this.anchor.loop) ? this.duration : position;
  }
  get clock() { return this.scheduling?.binding.clock ?? this.timing.reader; }
  get tempoClock() { return this.scheduling?.tempo ?? this.timing.tempoClock; }
  get schedulingMode(): PlaybackSchedulingMode { return this.scheduling ? 'session-native' : 'independent'; }
  get playing() { return this.anchor.playing; }
  onEnded(callback: () => void) { this.endedCb = callback; }
  onError(callback: (error: unknown) => void) { this.error = callback; }

  // Session subscriptions deliver synchronously, including when joining a
  // running group. Never start an asynchronous scan inside an anchor callback.
  attachScheduling(binding: SessionSchedulingBinding): ConnectionLease {
    if (this.disposed || this.scheduling) throw new Error('Stretch engine is unavailable for Session attachment.');
    if (!this.node || this.preparing) throw new Error('Await preload() before attaching stretch playback to a Session.');
    this.checkContext();
    validateMapping(binding.snapshot);
    const tempo = this.clip.beatGrid && new TempoClock(binding.clock, clipTempoGrid(this.clip.beatGrid));
    this.pause();
    const local = this.anchor;
    let unsubscribe: (() => void) | undefined;
    const lease = createConnectionLease(() => {
      if (this.scheduling?.lease !== lease) return;
      let position = this.timing.currentTime, rate = local.rate;
      let failure: unknown;
      try {
        position = this.currentTime;
        rate = stretchRate(binding.clock.rate);
      } catch (error) { failure = error; }
      this.scheduling = undefined;
      try { unsubscribe?.(); } catch (error) { failure ??= error; }
      this.commit({session: false, playing: false, loop: local.loop, position, rate});
      if (failure) throw failure;
    });
    const pass = new SessionPass(this.duration, () => this.reportEnd());
    this.scheduling = {binding, lease, pass, tempo};
    try {
      const stop = binding.subscribe(event => {
        if (!lease.active || event.snapshot.epoch !== binding.epoch) return;
        if (event.type === 'dispose') lease.release();
        else this.follow(binding, event, pass);
      });
      if (lease.active) unsubscribe = stop;
      else stop();
    } catch (error) {
      lease.release();
      throw error;
    }
    return lease;
  }

  private follow(binding: SessionSchedulingBinding, event: SessionSchedulingEvent, pass: SessionPass) {
    const {snapshot, type, cause} = event;
    const {originTime, originPosition, rate, loop, referenceTime} = snapshot;
    const ready = type === 'anchor' && snapshot.phase === 'ready';
    if (ready && (!snapshot.paused || cause === 'rate')) validateMapping(snapshot);
    const part = pass.follow(binding, event), playing = part !== 'none';
    // Keep the authority's original reference time, even on late delivery.
    // Its position and loop already include the participant offset and scale.
    const anchor: StretchAnchor = {
      session: true, playing, rate, time: ready ? originTime : referenceTime,
      position: ready ? originPosition : binding.clock.positionAt(referenceTime),
      // A loop that has no part of the clip does not keep it from its end.
      loop: loop && (part === 'loop' || !playing) ? {start: loop.startSeconds, end: loop.endSeconds} : null,
    };
    this.timing.commit(anchor);
    this.anchor = anchor;
    // A speed or a loop leaves the playhead where it is, so the sound goes on.
    // The processor fades over if it finds itself elsewhere.
    this.send(cause !== 'rate' && cause !== 'loop');
  }

  prepare(): Promise<void> {
    if (this.preparing) return this.preparing;
    if (this.disposed || this.node) return Promise.resolve();
    // Registration is shared with other players. Disposal releases only this
    // caller's wait, even if the browser never settles addModule on close.
    const controller = new AbortController();
    const cancelled = new Promise<void>(resolve => {
      this.cancelPrepare = () => { controller.abort(); resolve(); };
    });
    return this.preparing = Promise.race([this.install(controller.signal), cancelled]).finally(() => {
      this.cancelPrepare = this.preparing = undefined;
    });
  }

  private checkContext() {
    if (this.context.state === 'closed') throw new Error('AudioContext is closed');
  }

  private async install(signal: AbortSignal) {
    const preparation = await import('./stretch-preparation');
    if (signal.aborted) return;
    await preparation.prepareStretchProcessor(this.context);
    if (signal.aborted) return;
    this.checkContext();
    const source = await preparation.prepareStretchSource(this.clip, signal);
    if (signal.aborted || !source) return;
    this.checkContext();
    const node = new AudioWorkletNode(this.context, preparation.stretchProcessorName, {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [source.samples.length],
    });
    this.node = node;
    node.port.onmessage = ({data}) => {
      if (node !== this.node) return;
      if (data === 'ready') return this.releaseWait?.();
      if (data.received === this.revision) return this.arrived?.();
      if (data !== this.revision || !this.playing) return;
      this.commit({playing: false, position: this.duration});
      if (!this.scheduling || this.scheduling.pass.finish()) this.endedCb?.();
    };
    node.onprocessorerror = () => {
      if (node !== this.node) return;
      const error = new Error('The time stretch worklet stopped processing.');
      if (this.releaseWait) return this.releaseWait(error);
      this.fail(error);
    };
    try {
      node.connect(this.output);
      const transfer = [source.hits.buffer, ...source.samples.map(c => c.buffer), ...source.attacks.map(c => c.buffer)];
      if (source.quietFrames) transfer.push(source.quietFrames.buffer);
      // A suspended context can be preloaded before a gesture, when its
      // rendering thread may not run. In that case rely on port ordering.
      if (this.context.state !== 'running') return node.port.postMessage(source, transfer);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => this.releaseWait?.(new Error('Time stretch worklet did not become ready.')), 5000);
        this.releaseWait = error => {
          clearTimeout(timer);
          this.releaseWait = undefined;
          if (error) reject(error);
          else resolve();
        };
        node.port.postMessage(source, transfer);
      });
    } catch (error) {
      this.release();
      throw error;
    }
  }

  // Always send a complete anchor. Message latency cannot accumulate as
  // transport drift and no earlier end notification can stop a newer play.
  private commit(changes: Partial<StretchAnchor>, reset = true) {
    const now = this.context.currentTime;
    const time = this.playing && changes.playing !== false ? Math.max(now, this.anchor.time) : now;
    const anchor = {...this.anchor, position: this.clock.positionAt(now), time, ...changes};
    this.timing.commit(anchor);
    this.anchor = anchor;
    this.send(reset);
  }

  private send(reset: boolean) {
    const receipt = isOfflineModuleContext(this.context);
    const control: StretchControl = {anchor: this.anchor, reset, revision: ++this.revision,
      preservesPitch: this.preservesPitch, pitchSemitones: this.pitchSemitones,
      preservesFormants: this.preservesFormants, formantSemitones: this.formantSemitones, ...(receipt && {receipt})};
    // The render would pass the anchor's time while the message is still on its way.
    if (receipt && this.node && !this.arrived) {
      holdOfflineRender(this.context, new Promise<void>(resolve => {
        this.arrived = () => { this.arrived = undefined; resolve(); };
      }));
    }
    try {
      this.node?.port.postMessage(control);
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }

  /** Without its processor it is silent, off a Session's schedule and in no command's way, until it is prepared again. */
  private fail(error: unknown) {
    this.release();
    try { this.scheduling?.lease.release(); } catch { /* The failure itself is what counts. */ }
    this.pause();
    this.error?.(error);
  }

  /** Whether local playback has come to its end, which the processor reports only a moment later. */
  private get playedOut() { return this.playing && !this.scheduling && !this.anchor.loop && this.currentTime >= this.duration; }
  /** An end that a command found: reported behind that command, as the processor's word is. */
  private reportEnd() { queueMicrotask(() => this.endedCb?.()); }

  async play(offset?: number, when?: number) {
    if (this.disposed || this.playing) return;
    if (when !== undefined && !Number.isFinite(when)) throw new RangeError('Start time must be finite.');
    const generation = ++this.generation;
    if (!this.node || this.preparing) await this.prepare();
    if (generation !== this.generation || this.disposed || !this.node) return;
    const now = this.context.currentTime;
    const position = offset ?? (this.currentTime >= this.duration ? 0 : this.anchor.position);
    this.commit({time: Math.max(now, when ?? now), position, playing: true});
  }

  pause() {
    this.generation++;
    if (!this.playing) return;
    const ended = this.playedOut;
    // Keep completed passes on the clock. Only the displayed clip position
    // wraps, since a loop need not contain a whole number of bars.
    if (this.anchor.loop) this.commit({playing: false});
    else this.commit({playing: false, position: this.currentTime});
    if (ended) this.reportEnd();
  }

  stop() {
    this.generation++;
    const ended = this.playedOut;
    this.commit({playing: false, position: 0});
    if (ended) this.reportEnd();
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds)) throw new RangeError('Seek position must be finite.');
    this.commit({position: Math.min(this.duration, wrapStretchPosition(Math.max(0, seconds), this.anchor.loop))});
  }

  setRate(rate: number) { this.commit({rate: stretchRate(rate)}, false); }
  setPitchSemitones(value: number) {
    if (this.pitchSemitones === value) return;
    this.pitchSemitones = value;
    this.send(false);
  }
  setFormants(preservesFormants: boolean, semitones: number) {
    if (this.preservesFormants === preservesFormants && this.formantSemitones === semitones) return;
    this.preservesFormants = preservesFormants;
    this.formantSemitones = semitones;
    this.send(false);
  }
  setPreservesPitch(value: boolean) {
    if (this.preservesPitch === value) return;
    this.preservesPitch = value;
    this.send(false);
  }
  setLoop(value: boolean | {start: number; end: number}) {
    const loop = loopFor(value, this.duration), position = this.currentTime;
    // A clip that has ended has no place inside the loop. It starts over, as play() does from the end.
    const ended = loop && !this.playing && position >= this.duration;
    this.commit({loop, position: ended ? 0 : wrapStretchPosition(position, loop)}, false);
  }

  private release() {
    this.releaseWait?.();
    this.arrived?.();
    const node = this.node;
    if (!node) return;
    this.node = undefined;
    node.onprocessorerror = node.port.onmessage = null;
    // A failed processor can also have a broken message port. Always drop
    // both connections without replacing the original playback failure.
    try { node.port.postMessage('dispose'); } catch { /* port unavailable */ }
    try { node.port.close(); } catch { /* already closed */ }
    try { node.disconnect(); } catch { /* already disconnected */ }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelPrepare?.();
    this.endedCb = this.error = undefined;
    try {
      this.scheduling?.lease.release();
    } finally {
      this.release();
      // Freeze readers already borrowed by timing followers. Detach the
      // port first so pausing never posts to a failed processor.
      try { this.pause(); } finally { this.output.disconnect(); }
    }
  }
}
