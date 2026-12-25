// ============================================================================
// Buffer engine — plays an AudioClip through an `AudioBufferSourceNode`. Gives
// sample-accurate seek (a fresh source is started at an offset), native gapless
// looping (loopStart/loopEnd), and `playbackRate`. Best for short clips / sample
// precision / reverse. The player owns the gain→panner→effect→analyser tail;
// this engine owns only the source and exposes a single `output` node to splice
// in. Constructing it touches no audio globals — nodes are built on `start`.
// ============================================================================

import type {AudioClip} from '../../../core';
import {TransportClock, type TransportClockReader} from '@webmusic/kernel/transport';
import {createConnectionLease, type ConnectionLease} from '@webmusic/kernel/module';
import type {SessionScheduleSegment, SessionSchedulingBinding, SessionSchedulingSnapshot} from '@webmusic/kernel/session';
import {createTickSource, type TickSource} from '@webmusic/kernel/tick';
import {renderEndSeconds, unstoppableRenderEnd} from './offline';
import {SessionPass} from './session-pass';

export type PlaybackSchedulingMode = 'independent' | 'session-native' | 'session-lookahead' | 'approximate-media';

/** How far ahead of the clock the passes of a clip in a wider Session loop are scheduled. */
const LOOKAHEAD_SECONDS = 0.2;
/** Passes that wait in an offline render: a browser looks at each of them in every block, so thousands make a long one slow. */
const WAITING_PASSES = 64;
/** A source on the Session's schedule is where the Session is as long as they are no further apart, in seconds. */
const ON_COURSE_SECONDS = 1e-4;
/** So many seconds before it turns by a loop, a source may have turned by the time it learns of another. */
const TURN_SECONDS = 0.05;

/** What the one source of a clip plays on a Session's schedule: from `time` on, at `position`. */
interface Course {
  readonly epoch: number;
  readonly time: number;
  readonly position: number;
  readonly rate: number;
  readonly loop: SessionSchedulingSnapshot['loop'];
}

/** The place of a course at a time that it has reached. */
const placeOn = ({time, position, rate, loop}: Course, at: number): number => {
  const place = position + (at - time) * rate;
  return loop && place >= loop.endSeconds ? loop.startSeconds + (place - loop.startSeconds) % (loop.endSeconds - loop.startSeconds) : place;
};
/** Whether it turns by its loop in a moment. */
const turnsSoon = (course: Course, at: number): boolean =>
  course.loop !== null && placeOn(course, at) >= course.loop.endSeconds - TURN_SECONDS * course.rate;

/** Declared engine guarantees, independent of UI or device output latency. */
export interface PlaybackTimingCapabilities {
  readonly engine: 'buffer' | 'media' | 'stretch' | 'sequence' | 'external';
  readonly sharedSessionClock: boolean;
  readonly futureStart: boolean;
  readonly nativeLoop: boolean;
}

export const BUFFER_TIMING_CAPABILITIES: PlaybackTimingCapabilities = Object.freeze({
  engine: 'buffer', sharedSessionClock: true, futureStart: true, nativeLoop: true,
});
export const MEDIA_TIMING_CAPABILITIES: PlaybackTimingCapabilities = Object.freeze({
  engine: 'media', sharedSessionClock: false, futureStart: false, nativeLoop: false,
});
export const EXTERNAL_TIMING_CAPABILITIES: PlaybackTimingCapabilities = Object.freeze({
  engine: 'external', sharedSessionClock: false, futureStart: false, nativeLoop: false,
});

/** The minimal contract both engines satisfy, so the player can switch freely. */
export interface PlaybackEngine {
  /** Node to connect into the player's gain stage. */
  readonly output: AudioNode;
  /** Engine-reported current position in seconds; exactly `duration` once less than a frame is left. */
  readonly currentTime: number;
  readonly duration: number;
  readonly playing: boolean;
  /** The length as a Session reads it: `null` while a stream tells none, `Infinity` for a live one. Default {@link duration}. */
  readonly durationSeconds?: number | null;
  /** Asked to play and out of data: the position stands still until more has arrived. */
  readonly waiting?: boolean;
  /** It stands at its end. */
  readonly ended?: boolean;
  /** Seconds from a start or a move until it is heard. Default 0. */
  readonly startLatencySeconds?: number;
  /** Called inside the user's press for a start that comes later: ask the browser for what it grants only there. */
  unlock?(): void;
  /**
   * Start playback. `when` is an absolute `BaseAudioContext.currentTime` at
   * which sound should begin (sample-accurate on engines that support it);
   * omitted or already past means start immediately. Engines without a
   * future-start primitive accept and ignore it.
   *
   * `offsetSeconds` positions the START only: calling `play()` on an engine
   * that is already playing is a NO-OP on every engine, offset included. Use
   * {@link seek} to move the playhead of a running engine — that is the one
   * operation defined to relocate audio that is already sounding, and the only
   * one an engine can honour without desyncing its reported position from what
   * the listener hears.
   *
   * Without an offset the start goes on from the current position, and from 0
   * when that is the end of the clip — whatever loop is set, on every engine.
   */
  play(offsetSeconds?: number, when?: number): Promise<void> | void;
  pause(): void;
  stop(): void;
  seek(seconds: number): void;
  setRate(rate: number): void;
  setLoop(loop: boolean | {start: number; end: number}): void;
  /** Called once for every start that plays to its end, also when a pause or a stop comes before the browser's own word. */
  onEnded(cb: () => void): void;
  onError?(cb: (error: unknown) => void): void;
  /**
   * Materialize whatever the first `play()` would otherwise build or wait for —
   * the decoded AudioBuffer, the processor, a stream's first data — without
   * starting sound. Optional because it is a pure optimization: an engine
   * without it simply pays that cost at start. A promise rejects when the
   * engine cannot play at all.
   */
  prepare?(): Promise<void> | void;
  dispose(): void;
  /**
   * Read-only view of the engine's kernel transport clock, for consumers
   * that anchor against the position axis (sync bridges). Engines without
   * a sample-accurate clock (the media engine) omit it.
   */
  readonly clock?: TransportClockReader;
  attachScheduling?(binding: SessionSchedulingBinding): ConnectionLease;
  readonly schedulingMode?: PlaybackSchedulingMode;
}

export interface BufferEngineOptions {
  loop?: boolean | {start: number; end: number};
  rate?: number;
  preservesPitch?: boolean;
}

export class BufferEngine implements PlaybackEngine {
  readonly output: GainNode;
  private readonly context: BaseAudioContext;
  private readonly clip: AudioClip;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private loop: boolean | {start: number; end: number};

  // Position bookkeeping lives in a kernel TransportClock anchored on the
  // context clock. Its position axis is UNWRAPPED clip seconds: under loop the
  // clock keeps advancing monotonically and `currentTime` applies the
  // loop-window modulo at read. Invariant: every stop point (pause / stop /
  // seek / natural end) normalizes the paused position to the wrapped, clamped
  // value via `seekTo`, because that position feeds the next
  // `source.start(at, offset)` and a native offset past loopEnd would never
  // re-enter the loop window.
  private readonly transport = new TransportClock(() => this.context.currentTime);
  private endedCb: (() => void) | null = null;
  private errorCb?: (error: unknown) => void;
  private disposed = false;
  private scheduling?: {binding: SessionSchedulingBinding; lease: ConnectionLease; pass: SessionPass; unsubscribe?: () => void};
  private schedulingRevision = 0;
  private course?: Course;
  private segmentTicker?: TickSource;
  private segmented = false;
  private readonly segmentSources = new Set<AudioBufferSourceNode>();
  private readonly scheduledPasses = new Map<number, number>();
  /** Up to where an offline render has its passes. */
  private plannedUntil = 0;

  readonly timingCapabilities = BUFFER_TIMING_CAPABILITIES;
  get schedulingMode(): PlaybackSchedulingMode {
    return this.scheduling ? this.segmented ? 'session-lookahead' : 'session-native' : 'independent';
  }

  constructor(context: BaseAudioContext, clip: AudioClip, options: BufferEngineOptions = {}) {
    this.context = context;
    this.clip = clip;
    // The construction rate passes through UNCLAMPED (only `setRate` applies
    // the [0.25, 4] clamp, matching the pre-clock engine). Designed change:
    // non-finite or non-positive rates — which TransportClock rejects — are
    // coerced to 1 instead of silently poisoning the position math.
    const rate = options.rate ?? 1;
    this.transport.setRate(Number.isFinite(rate) && rate > 0 ? rate : 1, 0);
    this.loop = normalizeLoopOption(options.loop ?? false, clip.duration);
    this.output = context.createGain();
  }

  /**
   * Read-only view of the engine's transport clock, for consumers (sync
   * bridges, views) that need to anchor against the position axis without
   * being able to re-anchor it. NOTE: the clock reads the UNWRAPPED position
   * under loop — it advances monotonically past the loop end; only
   * {@link currentTime} applies the loop-window modulo (the two agree modulo
   * the loop span).
   */
  get clock(): TransportClockReader {
    return this.scheduling?.binding.clock ?? this.transport;
  }

  get duration(): number {
    return this.clip.duration;
  }

  get playing(): boolean {
    if (this.scheduling) return (this.source !== null || this.segmented) && !this.scheduling.binding.snapshot.paused;
    return !this.transport.paused;
  }

  get currentTime(): number {
    if (this.scheduling) return this.clampToDuration(this.scheduling.binding.positionAt(this.context.currentTime));
    const pos = this.transport.paused
      ? this.transport.position
      : this.wrapIntoLoop(this.transport.position);
    return atClipEnd(pos, this.clip, !!this.loop) ? this.duration : this.clampToDuration(pos);
  }

  async play(offsetSeconds?: number, when?: number): Promise<void> {
    this.assertLocalAuthority();
    // Early-return BEFORE resolving the offset: a `play(offset)` while already
    // playing is a no-op (mutating the anchor without restarting the source
    // would silently desync position from audio).
    if (this.disposed || !this.transport.paused) return;
    const from = offsetSeconds ?? (this.currentTime >= this.duration ? 0 : this.transport.position);
    const offset = this.clampToDuration(this.wrapIntoLoop(from));
    this.ensureBuffer();
    this.startSource(offset, when);
  }

  /**
   * Fold a start offset back into the loop window when it sits at or past the
   * loop end. The engine's stop points already normalize the paused position
   * for exactly this reason, but a CALLER-supplied `play(offset)` or `seek`
   * bypassed them: a native `source.start(at, offset)` past loopEnd plays out
   * to the end of the buffer and never re-enters the window, so the engine
   * reported `playing` forever while nothing sounded. The shared fold lives
   * in {@link wrapIntoLoop}.
   */

  pause(): void {
    this.assertLocalAuthority();
    if (this.disposed || this.transport.paused) return;
    // Capture the wrapped, clamped position FIRST; `transport.pause` folds the
    // unwrapped one, and `seekTo` then normalizes per the loop invariant.
    const pos = this.currentTime, ended = this.playedOut;
    this.teardownSource();
    const now = this.context.currentTime;
    this.transport.pause(now);
    this.transport.seekTo(pos, now);
    if (ended) this.reportEnd();
  }

  stop(): void {
    this.assertLocalAuthority();
    if (this.disposed) return;
    const ended = this.playedOut;
    this.teardownSource();
    const now = this.context.currentTime;
    this.transport.pause(now);
    this.transport.seekTo(0, now);
    if (ended) this.reportEnd();
  }

  /** Whether local playback has come to its end, which the browser reports only a moment later. */
  private get playedOut(): boolean {
    return !this.loop && !this.transport.paused && this.currentTime >= this.duration;
  }

  /** An end that a command found: reported behind that command, as the browser's event is. */
  private reportEnd(): void {
    queueMicrotask(() => this.endedCb?.());
  }

  seek(seconds: number): void {
    this.assertLocalAuthority();
    if (this.disposed) return;
    const target = this.clampToDuration(this.wrapIntoLoop(seconds));
    if (!Number.isFinite(target)) throw new RangeError('Seek position must be finite.');
    if (!this.transport.paused) {
      // Relocate an armed source without releasing its future start. A seek
      // changes position, not the already accepted absolute start time.
      const now = this.context.currentTime;
      const when = this.transport.holding && this.transport.state.originTime > now
        ? this.transport.state.originTime
        : now;
      this.teardownSource();
      this.transport.pause(now);
      this.transport.seekTo(target, now);
      this.startSource(target, when);
    } else {
      this.transport.seekTo(target, this.context.currentTime);
    }
  }

  setRate(rate: number): void {
    this.assertLocalAuthority();
    if (this.disposed) return;
    const clamped = Math.max(0.25, Math.min(4, rate));
    // The clock re-anchors so the position stays continuous — and during an
    // armed pre-roll it changes only the post-start slope, so a rate change
    // before a scheduled `when` can no longer collapse the hold.
    this.transport.setRate(clamped, this.context.currentTime);
    if (this.source) this.source.playbackRate.value = clamped;
  }

  setLoop(loop: boolean | {start: number; end: number}): void {
    this.assertLocalAuthority();
    if (this.disposed) return;
    const normalized = normalizeLoopOption(loop, this.duration);
    // A live loop change is a transition point, so it owes the same position
    // normalization as pause/stop/seek: `currentTime` applies the loop-window
    // modulo of the OLD bounds, and once those bounds change the clock's
    // unwrapped position no longer maps to what is sounding. Capture the
    // audible position under the old window first, then fold it back into the
    // anchor under the new one — otherwise disabling a loop after the
    // unwrapped position ran past loopEnd made the exposed reader jump to the
    // clamped duration while the source played on.
    const wasPlaying = !this.transport.paused;
    const audible = wasPlaying ? this.currentTime : undefined;
    this.loop = normalized;
    // Behind the new window a running source is not folded with the clock:
    // browsers take it to loopStart, or leave it outside for good when it was
    // started there. It begins anew where the position is.
    if (audible !== undefined && this.wrapIntoLoop(audible) !== audible) return this.seek(audible);
    if (this.source) this.applyLoop(this.source);
    if (audible !== undefined) {
      this.transport.seekTo(audible, this.context.currentTime);
    }
  }

  onEnded(cb: () => void): void {
    if (!this.disposed) this.endedCb = cb;
  }
  onError(cb: (error: unknown) => void): void { if (!this.disposed) this.errorCb = cb; }

  /**
   * Decode the clip into its AudioBuffer now. Without this the whole-buffer
   * copy lands inside `startSource`, so the first note of a queued track
   * arrives late; `AudioClip.toAudioBuffer` caches per (clip, context), so a
   * later `play()` reuses this work.
   */
  prepare(): void {
    if (!this.disposed) this.ensureBuffer();
  }

  /** Borrow one Session anchor; only its epochs can arm or replace this source. */
  attachScheduling(binding: SessionSchedulingBinding): ConnectionLease {
    if (this.disposed) throw new Error('BufferEngine has been disposed.');
    if (this.scheduling?.lease.active) throw new Error('BufferEngine already borrows a Session scheduling binding.');
    this.pause();
    const attachment: NonNullable<BufferEngine['scheduling']> = {
      binding,
      pass: new SessionPass(this.duration, () => this.reportEnd()),
      lease: createConnectionLease(() => {
        if (this.scheduling !== attachment) return;
        let position = this.transport.position;
        let rate = this.transport.rate;
        let failure: unknown;
        try { position = this.currentTime; rate = binding.clock.rate; } catch (error) { failure = error; }
        this.scheduling = undefined;
        ++this.schedulingRevision;
        try { attachment.unsubscribe?.(); } catch (error) { failure ??= error; }
        try { this.teardownSource(); } catch (error) { failure ??= error; }
        this.transport.pause(this.context.currentTime);
        this.transport.seekTo(position, this.context.currentTime);
        this.transport.setRate(rate, this.context.currentTime);
        if (failure !== undefined) throw failure;
      }),
    };
    this.scheduling = attachment;
    try {
      const unsubscribe = binding.subscribe(event => {
        if (this.scheduling !== attachment || !attachment.lease.active) return;
        ++this.schedulingRevision;
        // Another speed or loop leaves the playhead where it is: what sounds goes on, and takes it over once the Session has it.
        const goesOn = this.source !== null && (event.cause === 'rate' || event.cause === 'loop');
        if (!goesOn || event.type === 'dispose') this.teardownSource();
        if (event.type === 'dispose' || event.snapshot.phase === 'disposed') {
          attachment.lease.release();
          return;
        }
        const part = attachment.pass.follow(binding, event);
        if (event.type === 'invalidate') return;
        const loop = part === 'loop' ? event.snapshot.loop : null;
        if (goesOn && part !== 'none' && this.takeOver(binding, loop)) return;
        this.teardownSource();
        if (part !== 'none') this.startSessionSource(attachment, loop);
      });
      if (attachment.lease.active) attachment.unsubscribe = unsubscribe;
      else unsubscribe();
    } catch (error) {
      attachment.lease.release();
      throw error;
    }
    return attachment.lease;
  }

  dispose(): void {
    if (this.disposed) return;
    let failure: unknown;
    try { this.scheduling?.lease.release(); } catch (error) { failure = error; }
    // Keep the same normalized stopped position as pause before making the
    // engine terminal; future public calls cannot rebuild its resources.
    this.pause();
    this.disposed = true;
    this.endedCb = null;
    this.errorCb = undefined;
    // Designed change: freeze the clock so a disposed engine's position stops
    // advancing (previously `playing` stayed stale-true after dispose).
    this.transport.pause(this.context.currentTime);
    try {
      this.output.disconnect();
    } catch {
      /* already disconnected */
    }
    this.buffer = null;
    if (failure !== undefined) throw failure;
  }

  // --- internals ---

  private assertLocalAuthority(): void {
    if (this.scheduling?.lease.active) throw new Error('The Session owns this transport; send commands to the Session.');
  }

  /** A loop that a source can play by itself: one that the clip fills. */
  private fills(loop: SessionSchedulingSnapshot['loop']): boolean {
    return loop === null || loop.startSeconds >= 0 && loop.endSeconds <= this.duration;
  }

  /**
   * The source that sounds takes over another speed or loop. It began on the Session's time and stays on it, and its
   * sound does not break; started anew it would be late by as much as the browser's clock is behind what it renders,
   * which in Firefox is up to a sixtieth of a second. False where it cannot: it is to sound elsewhere, has not begun,
   * or may have turned by its loop before it hears of the other one.
   */
  private takeOver(binding: SessionSchedulingBinding, loop: SessionSchedulingSnapshot['loop']): boolean {
    const {source, course} = this, {rate, epoch} = binding.snapshot, now = this.context.currentTime;
    if (!source || !course || now < course.time || !this.fills(loop)) return false;
    const next: Course = {epoch, time: now, position: binding.positionAt(now), rate, loop};
    if (Math.abs(placeOn(course, now) - next.position) > ON_COURSE_SECONDS) return false;
    const sameLoop = loop === null ? course.loop === null
      : course.loop !== null && loop.startSeconds === course.loop.startSeconds && loop.endSeconds === course.loop.endSeconds;
    if (!sameLoop && (turnsSoon(course, now) || turnsSoon(next, now))) return false;
    source.playbackRate.value = rate;
    this.follow(source, loop);
    this.course = next;
    return true;
  }

  private follow(source: AudioBufferSourceNode, loop: SessionSchedulingSnapshot['loop']): void {
    source.loop = loop !== null;
    if (!loop) return;
    source.loopStart = loop.startSeconds;
    source.loopEnd = loop.endSeconds;
  }

  /** Start what is left of the clip; `loop` is the Session's when the clip has a part in it. */
  private startSessionSource({binding, lease, pass}: NonNullable<BufferEngine['scheduling']>, loop: SessionSchedulingSnapshot['loop']): void {
    const revision = this.schedulingRevision;
    const epoch = binding.epoch;
    this.ensureBuffer();
    const snapshot = binding.snapshot;
    const now = this.context.currentTime;
    const at = snapshot.holding ? Math.max(now, snapshot.originTime) : now;
    const position = binding.positionAt(at);
    if (position < 0 || !this.fills(loop)) {
      this.segmented = true;
      try {
        this.scheduleSegments(binding, epoch, revision, loop, pass);
        if (this.scheduling?.binding !== binding || revision !== this.schedulingRevision) return;
        // Without a loop there is one pass, and it is scheduled whole; an offline render mostly has every pass now.
        if (!loop || this.plannedUntil >= (renderEndSeconds(this.context) ?? Infinity)) return;
        this.segmentTicker = createTickSource({intervalMs: 25, context: this.context});
        this.segmentTicker.start(() => {
          try { this.scheduleSegments(binding, epoch, revision, loop, pass); } catch (error) {
            // It can go on no longer: off the schedule it stays silent until it is prepared again.
            try { lease.release(); } finally { this.errorCb?.(error); }
          }
        });
      } catch (error) {
        this.teardownSource();
        throw error;
      }
      return;
    }
    const offset = this.clampToDuration(position);
    const source = this.context.createBufferSource();
    try {
      source.buffer = this.buffer;
      source.playbackRate.value = snapshot.rate;
      this.follow(source, loop);
      source.connect(this.output);
      source.onended = () => {
        if (this.source !== source || this.scheduling?.binding !== binding || source.loop) return;
        this.source = null;
        source.onended = null;
        source.disconnect();
        // While a command is on its way, the Session's next word finds the end.
        if (this.course?.epoch === binding.epoch && pass.finish()) this.endedCb?.();
      };
      if (this.disposed || this.scheduling?.binding !== binding || revision !== this.schedulingRevision || epoch !== binding.epoch || snapshot.phase !== 'ready') {
        source.onended = null;
        source.disconnect();
        return;
      }
      source.start(at, offset);
      if (this.disposed || this.scheduling?.binding !== binding || revision !== this.schedulingRevision || epoch !== binding.epoch) {
        source.onended = null;
        source.stop();
        source.disconnect();
        return;
      }
      this.source = source;
      this.course = {epoch, time: at, position, rate: snapshot.rate, loop};
    } catch (error) {
      source.onended = null;
      try { source.stop(); } catch { /* Candidate may not have started. */ }
      try { source.disconnect(); } catch { /* Preserve preparation failure. */ }
      throw error;
    }
  }

  /** One bounded source per pass; the rest of a wider Session loop is silence. */
  private scheduleSegments(binding: SessionSchedulingBinding, epoch: number, revision: number, loop: SessionSchedulingSnapshot['loop'], pass: SessionPass): void {
    if (this.disposed || this.scheduling?.binding !== binding || binding.epoch !== epoch || revision !== this.schedulingRevision || binding.snapshot.phase !== 'ready') return;
    const now = this.context.currentTime;
    const from = binding.snapshot.holding ? Math.max(now, binding.snapshot.originTime) : now;
    for (const [iteration, until] of this.scheduledPasses) if (until <= now) this.scheduledPasses.delete(iteration);
    for (const segment of this.passesFrom(binding, from)) {
      if (this.scheduledPasses.has(segment.iteration)) continue;
      const endPosition = loop?.endSeconds ?? this.duration;
      const until = loop ? segment.referenceStart + (endPosition - segment.positionStart) / segment.rate : Infinity;
      this.scheduledPasses.set(segment.iteration, until);
      const offset = Math.max(0, segment.positionStart);
      const playableEnd = Math.min(this.duration, endPosition);
      if (offset >= playableEnd) continue;
      const start = segment.referenceStart + Math.max(0, -segment.positionStart) / segment.rate;
      const source = this.context.createBufferSource();
      try {
        source.buffer = this.buffer;
        source.loop = false;
        source.playbackRate.value = segment.rate;
        source.connect(this.output);
        source.onended = () => {
          if (!this.segmentSources.delete(source)) return;
          source.onended = null;
          source.disconnect();
          if (!loop && this.scheduling?.binding === binding && epoch === binding.epoch) {
            this.segmented = false;
            this.segmentTicker?.dispose();
            this.segmentTicker = undefined;
            if (pass.finish()) this.endedCb?.();
          }
        };
        if (this.disposed || this.scheduling?.binding !== binding || binding.epoch !== epoch || revision !== this.schedulingRevision) {
          source.onended = null;
          source.disconnect();
          return;
        }
        this.segmentSources.add(source);
        source.start(start, offset, playableEnd - offset);
        if (this.disposed || this.scheduling?.binding !== binding || binding.epoch !== epoch || revision !== this.schedulingRevision) {
          this.segmentSources.delete(source);
          source.onended = null;
          source.stop();
          source.disconnect();
          return;
        }
      } catch (error) {
        this.segmentSources.delete(source);
        source.onended = null;
        try { source.stop(); } catch { /* Candidate may not have started. */ }
        try { source.disconnect(); } catch { /* Preserve scheduling failure. */ }
        throw error;
      }
    }
  }

  /** What to schedule now, as ticks bring the rest: the next moments, and more of an offline render, or all of one that nothing can tick. */
  private *passesFrom(binding: SessionSchedulingBinding, from: number): Generator<SessionScheduleSegment> {
    const next = from + LOOKAHEAD_SECONDS, end = renderEndSeconds(this.context);
    if (end === undefined) return yield* binding.segments(from, next);
    const enough = unstoppableRenderEnd(this.context) === undefined ? WAITING_PASSES : Infinity;
    for (let at = Math.max(from, this.plannedUntil); at < end && (at < next || this.scheduledPasses.size < enough); at = this.plannedUntil) {
      this.plannedUntil = Math.min(end, at + LOOKAHEAD_SECONDS);
      yield* binding.segments(at, this.plannedUntil);
    }
  }

  private ensureBuffer(): void {
    if (!this.buffer) this.buffer = this.clip.toAudioBuffer(this.context);
  }

  private startSource(offset: number, when?: number): void {
    this.ensureBuffer();
    const source = this.context.createBufferSource();
    // A `when` in the future schedules a sample-accurate start on the audio
    // clock; `startAt` arms the clock at that instant so `currentTime` holds
    // at `offset` through the pre-roll window (and a rate change during the
    // pre-roll only alters the post-start slope). For immediate starts
    // `at === now`, so the hold is vacuous — `startAt` is safe unconditionally.
    const at = Math.max(when ?? 0, this.context.currentTime);
    const finish = () => {
      // Native `onended` fires on stop() too; only report a true end.
      if (this.source !== source || this.transport.paused) return;
      const position = this.currentTime;
      this.teardownSource();
      // The source ran out before it saw a loop set in the last moment: go on inside it.
      if (this.loop) return this.startSource(position);
      const now = this.context.currentTime;
      this.transport.pause(now);
      this.transport.seekTo(this.duration, now);
      this.endedCb?.();
    };
    try {
      source.buffer = this.buffer;
      source.playbackRate.value = this.transport.rate;
      this.applyLoop(source);
      source.connect(this.output);
      source.onended = finish;
      source.start(at, Math.max(0, offset));
    } catch (error) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* source never started */
      }
      try {
        source.disconnect();
      } catch {
        /* source never connected */
      }
      throw error;
    }
    this.source = source;
    this.transport.startAt(at, offset);
    // Browsers need not send `ended` for a source started where nothing is left.
    // The command returns first, so its caller can publish the position it asked for.
    if (atClipEnd(offset, this.clip, !!this.loop)) {
      queueMicrotask(() => { if (source.onended === finish) finish(); });
    }
  }

  private teardownSource(): void {
    this.segmentTicker?.dispose();
    this.segmentTicker = undefined;
    this.segmented = false;
    this.scheduledPasses.clear();
    this.plannedUntil = 0;
    for (const source of this.segmentSources) {
      source.onended = null;
      try { source.stop(); } catch { /* May already have ended. */ }
      try { source.disconnect(); } catch { /* Release remaining sources. */ }
    }
    this.segmentSources.clear();
    this.course = undefined;
    if (!this.source) return;
    const s = this.source;
    this.source = null;
    s.onended = null;
    try {
      s.stop();
    } catch {
      /* not started */
    }
    try {
      s.disconnect();
    } catch {
      /* already disconnected */
    }
  }

  private applyLoop(source: AudioBufferSourceNode): void {
    if (this.loop) {
      const {start, end} = this.loopBounds();
      source.loop = true;
      source.loopStart = start;
      source.loopEnd = end;
    } else {
      source.loop = false;
    }
  }

  /**
   * Fold an unwrapped position into the loop window. Only positions AT or
   * past `loopEnd` are folded: those are the ones a native `source.start(at,
   * offset)` would never bring back inside the loop, which is exactly what
   * the loop-normalization invariant above exists to prevent (loopEnd itself
   * wraps immediately, so it folds to loopStart). A position before
   * `loopStart` is left alone — the native source plays from there into the
   * loop, which is what asking for it means.
   */
  private wrapIntoLoop(seconds: number): number {
    if (!this.loop) return seconds;
    const {start, end} = this.loopBounds();
    const span = end - start;
    if (span > 0 && seconds >= end) return start + ((seconds - start) % span);
    return seconds;
  }

  private loopBounds(): {start: number; end: number} {
    if (this.loop && typeof this.loop === 'object') {
      return {start: Math.max(0, this.loop.start), end: Math.min(this.duration, this.loop.end)};
    }
    return {start: 0, end: this.duration};
  }

  private clampToDuration(seconds: number): number {
    return Math.max(0, Math.min(this.duration, seconds));
  }
}

/**
 * Whether nothing is left to play at `position`: less than one sample frame. A
 * loop comes round from there, so with one only the end itself counts.
 * Internal, like {@link normalizeLoopOption}.
 */
export function atClipEnd(position: number, clip: {readonly duration: number; readonly sampleRate: number}, looping = false): boolean {
  return looping ? position >= clip.duration : (clip.duration - position) * clip.sampleRate < 0.999;
}

/** Internal option validation, intentionally absent from public entry barrels. */
export function normalizeLoopOption(
  loop: boolean | {start: number; end: number},
  duration?: number,
): boolean | {start: number; end: number} {
  if (typeof loop === 'boolean') return loop;
  const start = Math.max(0, loop.start);
  const end = loop.end;
  if (!Number.isFinite(loop.start) || !Number.isFinite(end) || end <= start ||
      (duration !== undefined && Math.min(duration, end) <= start)) {
    throw new RangeError('Loop range must have finite bounds and a positive playable span.');
  }
  // Snapshot caller-owned options so a later in-place edit cannot bypass the
  // validation or silently change an active engine's loop metadata.
  return {start, end};
}
