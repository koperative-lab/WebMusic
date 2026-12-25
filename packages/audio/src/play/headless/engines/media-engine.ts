// ============================================================================
// Streaming playback engine.
//
// The engine owns transport state but has no browser-surface dependency. A
// host adapter supplies the streaming source and its audio-graph connection.
// The styled element package provides a browser adapter; other runtimes can
// inject their own implementation.
// ============================================================================

import type {AudioClip} from '../../../core';
import {normalizeLoopOption, type PlaybackEngine} from './buffer-engine';
import {createTickSource, type TickSource} from '@webmusic/kernel/tick';

/**
 * What the engine needs of a streaming source, shaped like a media element.
 * The optional members let it tell what a stream does that a decoded clip
 * does not: arrive late, run dry, be heard later than it was asked, fail.
 */
export interface MediaPlaybackAdapter {
  /** Seconds; `Infinity` for a live stream, `NaN` or 0 while the length is unknown. */
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  currentTime: number;
  playbackRate: number;
  preservesPitch?: boolean;
  loop: boolean;
  onended: (() => void) | null;
  /** Called when a stream that was open can go on no longer. The engine drops the adapter and asks its factory for another at the next start. */
  onerror?: ((error: unknown) => void) | null;
  /** The place that is heard, on the axis of `currentTime`, where the adapter can tell it better than `currentTime` does. */
  readonly position?: number;
  /** Asked to play and out of data. Without it the engine goes by `currentTime` standing still. */
  readonly waiting?: boolean;
  /** Seconds from `play` or a move until that place is heard. Default 0. */
  readonly latency?: number;
  /** Settles once it can play from `currentTime` without waiting for data; rejects when it never will. */
  prepare?(): Promise<void>;
  /** Called inside the user's press, before the start: ask the browser for what it grants only there. */
  unlock?(): void;
  play(): void | Promise<void>;
  pause(): void;
  /** Connect the adapter's audio output to the engine output. */
  connect(destination: AudioNode): void;
  disconnect?(): void;
  dispose?(): void;
}

/** Opens a streaming source for one engine in the context it plays in. */
export interface MediaPlaybackAdapterFactory {
  (context: BaseAudioContext, sourceUrl: string): MediaPlaybackAdapter;
  /** Called inside the user's press for a stream that is not known yet, so that an adapter made later may still sound. */
  unlock?(context: BaseAudioContext): void;
}

export interface MediaEngineOptions {
  loop?: boolean | {start: number; end: number};
  rate?: number;
  /** Keep the pitch when the rate changes, as a media element does by itself. Default true. */
  preservesPitch?: boolean;
  /** Runtime-specific streaming adapter. Required before playback or seeking. */
  adapterFactory?: MediaPlaybackAdapterFactory;
}

/** How long, in seconds, an adapter that cannot say that it waits may stand still before it counts as out of data. */
const STANDING_SECONDS = 0.5;

/**
 * How far short of the end of a file a place at that end is set. Firefox never
 * finishes a seek to the very end, nor any seek after it.
 */
const SHORT_OF_END_SECONDS = 5e-4;
/** With less than this left, a stream that stands is at its end: an element counts its time in steps. */
const AT_END_SECONDS = 1e-3;
/** A clock that gets this much further, in seconds, than the time between two readings allows has not played there. */
const LEAP_SECONDS = 0.25;

export class MediaEngine implements PlaybackEngine {
  readonly output: GainNode;
  private readonly context: BaseAudioContext;
  private readonly url: string;
  private readonly adapterFactory?: MediaPlaybackAdapterFactory;
  private adapter: MediaPlaybackAdapter | null = null;
  private rate: number;
  private loop: boolean | {start: number; end: number};
  private preservesPitch: boolean;
  private endedCb: (() => void) | null = null;
  private errorCb?: (error: unknown) => void;
  /**
   * Range-loop watcher. Worker-backed where the platform allows: a main-thread
   * interval is clamped to >=1s in a hidden tab (and to once a minute under
   * intensive throttling), which would overshoot the loop end audibly every
   * pass. The kernel source falls back to a main-thread interval itself when
   * no Worker is available.
   */
  private loopTicker: TickSource | null = null;
  private declaredDuration: number;
  private readonly sourceOffset: number;
  private readonly boundedSource: boolean;
  private playbackGeneration = 0;
  private wantsPlayback = false;
  /** A start is waiting out its time. */
  private arming = false;
  /** It stands at its end, played to it or put there. */
  private finished = false;
  /** Where the stream came to its end, in clip seconds: from then on one that told no length has one. */
  private playedOutAt?: number;
  /** Where a stream that failed was; the next one begins there. */
  private parked = 0;
  /** Ends a start whose adapter fails without answering it. */
  private failStart?: (error: unknown) => void;
  /** The last new reading of an adapter that cannot say that it waits, and its time. */
  private reading = {position: NaN, at: 0};
  /** The length that counts, the one that the adapter told last, and where its clock was then, and when. */
  private length = {counts: NaN, told: NaN, place: 0, at: 0};
  private disposed = false;
  private giveUp!: () => void;
  /** A stream that is given up keeps nobody waiting, whatever its adapter does. */
  private readonly givenUp = new Promise<void>((resolve) => { this.giveUp = resolve; });

  constructor(context: BaseAudioContext, clip: AudioClip, options: MediaEngineOptions = {}) {
    if (!clip.sourceUrl) throw new Error('MediaEngine requires a clip with a sourceUrl');
    this.context = context;
    this.url = clip.sourceUrl;
    this.adapterFactory = options.adapterFactory;
    this.rate = options.rate ?? 1;
    this.loop = normalizeLoopOption(options.loop ?? false);
    this.preservesPitch = options.preservesPitch ?? true;
    this.declaredDuration = clip.duration;
    this.sourceOffset = clip.sourceOffsetSeconds ?? 0;
    this.boundedSource = clip.sourceOffsetSeconds !== undefined;
    this.output = context.createGain();
  }

  get duration(): number {
    const real = this.adapter && this.lengthOf(this.adapter);
    if (!real || !Number.isFinite(real)) return this.declaredDuration || (this.playedOutAt ?? 0);
    const available = Math.max(0, real - this.sourceOffset);
    return this.boundedSource ? Math.min(this.declaredDuration, available) : available;
  }

  /**
   * The length that an adapter tells. For every pause Firefox adds about a second
   * to the clock and to the length of an element in a graph, when that comes to
   * its end, and leaves its length so: there what it told before counts.
   */
  private lengthOf(adapter: MediaPlaybackAdapter): number {
    const {counts, told, place: from, at} = this.length, length = adapter.duration, place = adapter.currentTime, now = this.context.currentTime;
    const leapt = length > counts && place >= length && place - from > (now - at) * this.rate + LEAP_SECONDS;
    this.length = {counts: length === told || leapt ? counts : length, told: length, place, at: now};
    return this.length.counts;
  }

  /** The length as a Session reads it: `null` while it is unknown, `Infinity` for a live stream. */
  get durationSeconds(): number | null {
    const {duration} = this;
    if (duration > 0 || this.boundedSource) return duration;
    return this.adapter?.duration === Infinity ? Infinity : null;
  }

  /** Asked to play and not at its end, whether or not it has data at the moment. */
  get playing(): boolean {
    return !!this.adapter && !this.adapter.ended && (this.arming || !this.adapter.paused);
  }

  /** Asked to play and out of data: the position stands still until more has arrived. */
  get waiting(): boolean {
    const {adapter} = this;
    if (!adapter || !this.wantsPlayback || adapter.paused || adapter.ended) return false;
    if (adapter.waiting !== undefined) return adapter.waiting;
    const position = adapter.currentTime, at = this.context.currentTime;
    if (position !== this.reading.position) this.reading = {position, at};
    return at - this.reading.at > STANDING_SECONDS;
  }

  get ended(): boolean {
    return this.finished || this.reachedEnd || (this.adapter !== null && !this.wantsPlayback && this.currentTime >= (this.durationSeconds ?? Infinity));
  }

  get startLatencySeconds(): number {
    return this.adapter?.latency ?? 0;
  }

  /** The place that is heard. Only a known length bounds it: a stream that tells none plays on. */
  get currentTime(): number {
    const {adapter} = this;
    if (!adapter) return this.parked;
    const length = this.durationSeconds ?? Infinity, place = Math.max(0, (adapter.position ?? adapter.currentTime) - this.sourceOffset);
    if (this.finished && Number.isFinite(length)) return length;
    return !this.wantsPlayback && length - place < AT_END_SECONDS ? length : Math.min(length, place);
  }

  /**
   * Start the stream. A media element cannot be scheduled on the audio clock,
   * so a future `when` (a Session's shared start instant) is waited out on a
   * timer, less what the element needs to be heard; a past or omitted one
   * starts now.
   */
  async play(offsetSeconds?: number, when?: number): Promise<void> {
    if (this.disposed) return;
    const adapter = this.ensureAdapter();
    // Per the PlaybackEngine contract, play() on a running engine is a no-op:
    // the offset positions a START. Applying it here made this engine alone
    // treat `play(offset)` as a live seek, so the same call relocated audio on
    // the media engine and did nothing on the buffer engine. `seek()` is the
    // operation that moves a running playhead, and both engines honour it.
    if (this.playing && !this.arming) return;
    const generation = ++this.playbackGeneration;
    this.wantsPlayback = true;
    // A media element rewinds a whole file by itself, but not a slice, and a host's adapter need not do either.
    const from = offsetSeconds ?? (this.ended ? 0 : undefined);
    this.finished = false;
    if (from !== undefined) this.move(adapter, this.sourceTime(from));
    const wait = when === undefined ? 0 : (when - this.context.currentTime - this.startLatencySeconds) * 1000;
    this.arming = wait > 1;
    if (this.arming) {
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
      // A pause, stop or newer play during the wait owns the outcome, and so does a stream that failed meanwhile.
      if (generation !== this.playbackGeneration || this.disposed || !this.wantsPlayback) return;
      this.arming = false;
    }
    this.reading = {position: NaN, at: this.context.currentTime};
    // Nobody else may look at it before its end.
    this.lengthOf(adapter);
    let failStart: ((error: unknown) => void) | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        this.failStart = failStart = reject;
        Promise.resolve(adapter.play()).then(resolve, reject);
      });
    } catch (error) {
      // A pause/stop/dispose may abort a pending HTMLMediaElement.play().
      // The newer command owns the outcome; only an active start reports a
      // playback failure to its caller.
      if (generation !== this.playbackGeneration || this.disposed) return;
      this.wantsPlayback = false;
      this.clearLoopTimer();
      try {
        adapter.pause();
      } catch {
        /* preserve the start failure */
      }
      throw error;
    } finally {
      if (this.failStart === failStart) this.failStart = undefined;
    }
    if (generation !== this.playbackGeneration || this.disposed) {
      // Some adapters begin output only when their play promise settles. A
      // pause before settlement must retract that late start, while a newer
      // play request must remain audible.
      if (!this.wantsPlayback || this.disposed) {
        try {
          adapter.pause();
        } catch {
          /* the adapter may already have been released */
        }
      }
      return;
    }
    if (typeof this.loop === 'object' || this.boundedSource) this.startLoopTimer();
  }

  pause(): void {
    const reachedEnd = this.playedThrough;
    this.halt();
    this.adapter?.pause();
    if (!reachedEnd) return;
    this.playedOut();
    this.reportEnd();
  }

  stop(): void {
    const reachedEnd = this.playedThrough;
    this.halt();
    if (reachedEnd) this.playedOut();
    this.finished = false;
    this.parked = 0;
    if (this.adapter) {
      this.adapter.pause();
      this.move(this.adapter, this.sourceOffset);
    }
    if (reachedEnd) this.reportEnd();
  }

  seek(seconds: number): void {
    if (this.disposed) return;
    const adapter = this.ensureAdapter();
    const over = seconds >= Math.min(this.durationSeconds ?? Infinity, this.playedOutAt ?? Infinity), ends = over && this.wantsPlayback && !this.loops;
    // Between its end and the browser's word for that it goes on from the place it is given, as a decoded clip does.
    if (!over && this.wantsPlayback && !this.arming && adapter.ended) {
      void this.play(seconds).catch((error: unknown) => this.errorCb?.(error));
      return;
    }
    // Moved to its end it has nothing left to play. Not every browser says so by itself.
    if (ends) {
      this.halt();
      adapter.pause();
    }
    this.finished = over && !this.wantsPlayback;
    this.move(adapter, this.sourceTime(seconds));
    if (ends) this.reportEnd();
  }

  /** A move costs a stream its data and a moment of sound: none is made to where it is. */
  private move(adapter: MediaPlaybackAdapter, target: number): void {
    if (adapter.currentTime !== target || adapter.ended) adapter.currentTime = target;
    this.lengthOf(adapter);
  }

  /** Give up playing; what ran on a timer or was asked before no longer counts. */
  private halt(): void {
    this.playbackGeneration++;
    this.wantsPlayback = false;
    this.arming = false;
    this.clearLoopTimer();
  }

  /** Whether it comes round again instead of ending. */
  private get loops(): boolean { return (this.loop === true && !this.boundedSource) || this.loopBounds() !== null; }

  /** Whether it played out, which its adapter reports only a moment later. */
  private get reachedEnd(): boolean {
    if (!this.wantsPlayback || !this.adapter || this.loops) return false;
    return this.adapter.ended || (this.boundedSource && this.playing && this.currentTime >= this.duration);
  }

  /** Whether a command that stops it now finds it at its end: Safari says so a moment after the last sound. */
  private get playedThrough(): boolean {
    return this.reachedEnd || (this.wantsPlayback && !this.arming && !this.loops && (this.durationSeconds ?? Infinity) - this.currentTime < AT_END_SECONDS);
  }

  private playedOut(): void {
    this.finished = true;
    this.playedOutAt = Math.max(0, (this.adapter?.currentTime ?? 0) - this.sourceOffset);
  }

  /** The end of one start, reported once. */
  private finish(): void {
    this.wantsPlayback = false;
    this.playedOut();
    this.clearLoopTimer();
    this.endedCb?.();
  }

  /** The end that a command found before the adapter told it: reported behind that command, as an event is. */
  private reportEnd(): void {
    queueMicrotask(() => this.endedCb?.());
  }

  /** The stream can go on no longer. It is opened anew, where it was, at the next preparation or start. */
  private fail(adapter: MediaPlaybackAdapter, error: unknown): void {
    if (this.adapter !== adapter || this.disposed) return;
    const wanted = this.wantsPlayback, {failStart} = this;
    this.drop(adapter);
    // A start that waits for the adapter reports it to its caller, who reports it once.
    if (failStart) failStart(error);
    else if (wanted) this.errorCb?.(error);
  }

  private drop(adapter: MediaPlaybackAdapter): void {
    if (this.adapter !== adapter) return;
    this.parked = this.currentTime;
    this.playedOutAt = undefined;
    this.wantsPlayback = false;
    this.arming = false;
    this.clearLoopTimer();
    this.adapter = null;
    releaseAdapter(adapter);
  }

  setRate(rate: number): void {
    if (this.disposed) return;
    if (this.adapter) this.lengthOf(this.adapter);
    this.rate = Math.max(0.25, Math.min(4, rate));
    if (this.adapter) {
      this.adapter.playbackRate = this.rate;
      this.adapter.preservesPitch = this.preservesPitch;
    }
  }

  /**
   * Change pitch preservation on a running engine. The media element applies
   * it live, which is what makes a `preserves-pitch` attribute change a real
   * update instead of a player rebuild.
   */
  setPreservesPitch(preservesPitch: boolean): void {
    if (this.disposed) return;
    this.preservesPitch = preservesPitch;
    if (this.adapter) this.adapter.preservesPitch = preservesPitch;
  }

  setLoop(loop: boolean | {start: number; end: number}): void {
    if (this.disposed) return;
    this.loop = normalizeLoopOption(loop);
    if (!this.adapter) return;
    if (typeof loop === 'boolean') {
      this.adapter.loop = loop && !this.boundedSource;
      this.clearLoopTimer();
    } else {
      this.adapter.loop = false;
    }
    if (this.playing && (typeof loop === 'object' || this.boundedSource)) {
      this.startLoopTimer();
    }
  }

  onEnded(cb: () => void): void {
    if (!this.disposed) this.endedCb = cb;
  }
  onError(cb: (error: unknown) => void): void { if (!this.disposed) this.errorCb = cb; }

  /** Ask for what the browser grants only inside the user's press, for a start that comes later. */
  unlock(): void {
    if (!this.disposed) this.ensureAdapter().unlock?.();
  }

  /**
   * Open the stream (the browser adapter asks for `preload="auto"`), and settle
   * once it can play from its position without waiting for data. Without
   * this, a streaming entry begins its network fetch only at `play()`.
   */
  prepare(): Promise<void> | void {
    if (this.disposed) return;
    const adapter = this.ensureAdapter();
    const ready = adapter.prepare?.().catch((error: unknown) => {
      this.drop(adapter);
      if (!this.disposed) throw error;
    });
    return ready && Promise.race([ready, this.givenUp]);
  }

  dispose(): void {
    this.disposed = true;
    this.giveUp();
    this.playbackGeneration++;
    this.wantsPlayback = false;
    this.clearLoopTimer();
    const adapter = this.adapter;
    // Clear ownership before invoking host code so repeated disposal remains
    // idempotent even when an adapter cleanup hook throws.
    this.adapter = null;
    this.endedCb = null;
    this.errorCb = undefined;
    if (adapter) releaseAdapter(adapter);
    try {
      this.output.disconnect();
    } catch {
      /* already disconnected */
    }
  }

  private ensureAdapter(): MediaPlaybackAdapter {
    if (this.adapter) return this.adapter;
    if (!this.adapterFactory) {
      throw new Error(
        'MediaEngine requires an adapterFactory. Pass AudioClipPlayerOptions.mediaAdapterFactory for streaming playback.',
      );
    }
    const adapter = this.adapterFactory(this.context, this.url);
    try {
      adapter.playbackRate = this.rate;
      adapter.preservesPitch = this.preservesPitch;
      if ('onerror' in adapter) adapter.onerror = (error) => this.fail(adapter, error);
      adapter.onended = () => {
        if (!this.wantsPlayback || this.disposed) return;
        if (this.loopBounds()) {
          // A range loop that raced the watcher to the end of the media:
          // wrap explicitly rather than parking with the end suppressed.
          this.wrapAtNaturalEnd();
          return;
        }
        if (this.loop !== true || this.boundedSource) {
          // Metadata can make a configured range empty. It must then finish
          // normally instead of suppressing both replay and the end event.
          this.finish();
        }
      };
      adapter.connect(this.output);
      if (this.sourceOffset + this.parked > 0) adapter.currentTime = this.sourceOffset + this.parked;
    } catch (error) {
      // The adapter may have allocated a streaming source before its graph
      // connection failed. It is not installed on the engine yet, so release
      // that local resource here rather than relying on dispose().
      releaseAdapter(adapter);
      throw error;
    }
    this.adapter = adapter;
    adapter.loop = typeof this.loop === 'boolean' && !this.boundedSource ? this.loop : false;
    return adapter;
  }

  /**
   * Effective range-loop bounds, clamped to what the media can actually play.
   * The declared clip duration may exceed the real one (it is metadata, known
   * before the stream loads), and an end at or past the real duration lets the
   * element reach its natural end before the watcher ever sees the boundary.
   */
  private loopBounds(): {start: number; end: number} | null {
    if (this.loop === false || (this.loop === true && !this.boundedSource)) return null;
    const duration = this.duration;
    const start = typeof this.loop === 'object' ? Math.max(0, this.loop.start) : 0;
    const end = Number.isFinite(duration) && duration > 0
      ? Math.min(duration, typeof this.loop === 'object' ? this.loop.end : duration)
      : typeof this.loop === 'object' ? this.loop.end : duration;
    return end > start ? {start, end} : null;
  }

  private startLoopTimer(): void {
    this.clearLoopTimer();
    if (!this.boundedSource && typeof this.loop !== 'object') return;
    this.loopTicker = createTickSource({intervalMs: 30});
    this.loopTicker.start(() => this.checkLoopBoundary());
  }

  private checkLoopBoundary(): void {
    const bounds = this.loopBounds();
    if (!bounds && !this.boundedSource) {
      this.clearLoopTimer();
      return;
    }
    if (!this.adapter) return;
    const end = bounds?.end ?? this.duration;
    if (this.currentTime < end) return;
    if (bounds && this.adapter.ended) this.wrapAtNaturalEnd();
    else if (bounds) this.adapter.currentTime = this.sourceTime(bounds.start);
    else {
      // Its adapter tells no second end for what follows.
      this.wantsPlayback = false;
      this.adapter.pause();
      // Stand at the end itself: the tick comes late, and a paused element can
      // report a place just before the one it had reached.
      this.adapter.currentTime = this.sourceTime(this.duration);
      this.finish();
    }
  }

  /**
   * Natural end under a range loop. The watcher polls, so the element can
   * reach the end of the media first — and the `onended` handler suppresses
   * the end callback while a range loop is active. Without an explicit wrap
   * here the engine parked in a paused state with the loop never wrapping
   * again and no end reported: wedged.
   */
  private wrapAtNaturalEnd(): void {
    const bounds = this.loopBounds();
    const adapter = this.adapter;
    if (!bounds || !adapter) return;
    if (this.playing) { adapter.currentTime = this.sourceTime(bounds.start); return; }
    // Route the automatic replay through the same generation guard as public
    // play(). A pause/stop/dispose while the host promise is pending must
    // retract a late start. No caller awaits this event-driven restart.
    void this.play(bounds.start).catch(() => {});
  }

  private clearLoopTimer(): void {
    if (this.loopTicker) {
      this.loopTicker.dispose();
      this.loopTicker = null;
    }
  }

  private sourceTime(clipSeconds: number): number {
    const position = Math.max(0, clipSeconds);
    const time = this.sourceOffset + (this.boundedSource ? Math.min(position, this.duration) : position);
    const end = this.adapter ? this.lengthOf(this.adapter) : NaN;
    return time >= end ? Math.max(0, end - SHORT_OF_END_SECONDS) : time;
  }
}

/** Best-effort release across a host-owned adapter boundary. */
function releaseAdapter(adapter: MediaPlaybackAdapter): void {
  const actions: Array<() => void> = [
    () => adapter.pause(),
    () => {
      adapter.onended = null;
      if ('onerror' in adapter) adapter.onerror = null;
    },
    () => adapter.disconnect?.(),
    () => adapter.dispose?.(),
  ];
  for (const action of actions) {
    try {
      action();
    } catch {
      /* continue releasing the remaining resources */
    }
  }
}
