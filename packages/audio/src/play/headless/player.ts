// ============================================================================
// AudioClipPlayer — the transport for a single AudioClip. The control surface
// is deliberately name-for-name identical to Score's ScorePlayer (play/pause/
// stop/seek/setRate/on…), so both packages expose the same implicit `PlayerLike`
// interface — the basis for cross-project mixing (§10.3). The audio graph mirrors
// ScorePlayer's:  source → gain → [panner] → effect → analyser → destination.
//
// The AudioContext is created lazily (first play) and resumed inside play(), so
// constructing a player is SSR-safe: it touches no audio globals.
// ============================================================================

import {EventEmitter, type AudioClip, type Region} from '../../core';
import {followBeat, type BeatLock} from '../core/beat-follow';
import type {Effect} from '../core/effect';
import {InsertChain} from '@webmusic/kernel/effect';
import {
  BufferEngine, normalizeLoopOption, BUFFER_TIMING_CAPABILITIES, MEDIA_TIMING_CAPABILITIES,
  type PlaybackEngine, type PlaybackTimingCapabilities, type PlaybackSchedulingMode,
} from './engines/buffer-engine';
import {
  StretchEngine, STRETCH_TIMING_CAPABILITIES, stretchPitch, stretchRate, tempoRate,
  validateStretchFormants, validateStretchTuning,
} from './engines/stretch-engine';
import {MediaEngine, type MediaPlaybackAdapterFactory} from './engines/media-engine';
import {ScratchEngine} from './engines/scratch-engine';
import {createWebAudioContext, resumeAudioContext} from '@webmusic/kernel/audio-context';
import {loopIterationAt, type TransportClockReader} from '@webmusic/kernel/transport';
import {AudioOutputPort, createConnectionLease, type ConnectionLease, type ModuleContext} from '@webmusic/kernel/module';
import type {SessionSchedulingBinding} from '@webmusic/kernel/session';

export type {PlaybackTimingCapabilities, PlaybackSchedulingMode} from './engines/buffer-engine';

export type PlayerEngineKind = 'auto' | 'buffer' | 'media' | 'stretch';

/** Structural input from a beat estimate projected onto this player's clock. */
export interface BeatSyncTarget {
  readonly bpm: number;
  readonly confidence: number;
  readonly timing?: {
    readonly contextTime: number;
    /** Clock-compensated tempo. Defaults to the raw input BPM. */
    readonly bpm?: number;
    readonly scheduleTime?: number;
    readonly nextBeatPosition?: number;
  };
}

export interface AudioClipPlayerOptions {
  audioContext?: AudioContext;
  /** Borrow a lazy audio environment; discovery itself allocates no graph. */
  moduleContext?: ModuleContext;
  destination?: AudioNode;
  effect?: Effect;
  /** Auto plays decoded samples, and streams what has none, or lasts over ten minutes and can be streamed. Stretch is opt-in. */
  engine?: PlayerEngineKind;
  /** Host bridge used by the streaming media engine. */
  mediaAdapterFactory?: MediaPlaybackAdapterFactory;
  /** Keep the pitch when the rate changes. Default true on stretch and media; buffer playback always transposes. */
  preservesPitch?: boolean;
  /** Independent transpose for stretch playback, in fractional semitones from -24 to 24. */
  pitchSemitones?: number;
  /** Anchor formants to the original voice during stretch transposition. Default false. */
  preservesFormants?: boolean;
  /** Shift the protected or pitch-following envelope by -12 to 12 fractional semitones. Default 0. */
  formantSemitones?: number;
  loop?: boolean | {start: number; end: number};
  /** Cursor/timeupdate poll interval (ms). Default 50. */
  cursorIntervalMs?: number;
  volume?: number;
  /** Stereo position. Zero leaves decoded buffer and stretch clips wider than stereo intact. */
  pan?: number;
  rate?: number;
}

/** Exclusive, gesture-local audible scrubbing of decoded PCM. */
export interface AudioScratchSession {
  readonly active: boolean;
  /** Seek on the clip seconds axis. False commits position without sound. */
  moveToSeconds(seconds: number, audible?: boolean): void;
  /** Coast toward the prior playback state; false cancels immediately. */
  end(resume?: boolean): Promise<void>;
}

/**
 * A Session that drives this player in its place. A scratch asks its host for
 * what it does to the player's own engine otherwise, and a command that
 * reaches the player meanwhile is the host's: it does not end the scratch.
 * @internal
 */
export interface ScratchHost {
  readonly rate: number;
  readonly loop: boolean | {start: number; end: number};
  /** Stop ordinary playback, and tell whether there was any. */
  hold(): boolean;
  seek(seconds: number): void;
  /** The scratch was let go: play on from `seconds`, at the context time `when` or soon. */
  play(seconds: number, when?: number): void;
  /** It is over at `seconds`, and nothing plays after it. */
  rest(seconds: number): void;
}

interface ScratchCoast {
  startedAt: number;
  position: number;
  fromRate: number;
  targetRate: number;
  timer: ReturnType<typeof setInterval> | null;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

const SCRATCH_COAST_SECONDS = 0.28;
const SCRATCH_FADE_SECONDS = 0.005;
/** So long before the end of a coast its host starts at the latest, and the crossfade is scheduled: later than the ticks can be trusted. */
const HOST_LEAD_SECONDS = 0.08;
const HAND_OVER_LEAD_SECONDS = 0.03;
/** An engine told to stop may sound so long still: less than a host needs for its next start. */
const TAIL_SECONDS = 0.05;
/** A loop starts at the beat this little before it: its start may be given by the millisecond, or reckoned in another way than the grid. */
const LOOP_BEAT_SECONDS = 0.001;
/** A start that puts the playhead back by more than this begins anew; less is how exactly an engine tells its position. */
const RESTART_SECONDS = 0.01;

interface ScratchState {
  session: AudioScratchSession;
  host?: ScratchHost;
  /** With a host, where the scratch is; the engine has that place otherwise. */
  seconds: number;
  /** When the host, which plays already, takes over from the coast: at the place where that ends. */
  handOverAt?: number;
  wasPlaying: boolean;
  renderer: ScratchEngine | null;
  ready: boolean;
  moved: boolean;
  coast: ScratchCoast | null;
}

export interface PlayerTimeUpdate {
  seconds: number;
  duration: number;
  progress: number;
}

export interface AudioClipPlayerEvents {
  timeupdate: PlayerTimeUpdate;
  end: AudioClip;
  regionenter: Region;
  regionleave: Region;
  beat: {index: number; seconds: number};
  load: {duration: number};
  error: Error;
}

/** Threshold for `engine: 'auto'`: clips longer than this are streamed where they can be. */
const AUTO_BUFFER_MAX_SECONDS = 10 * 60;

/**
 * @internal The engine that plays `clip`: the one asked for, or with `auto`
 * its samples when it has them. A long one is streamed from its URL instead,
 * where the host gave a way to stream.
 */
export function engineKindFor(clip: AudioClip, {engine, mediaAdapterFactory}: Pick<AudioClipPlayerOptions, 'engine' | 'mediaAdapterFactory'>): Exclude<PlayerEngineKind, 'auto'> {
  // Anything else, such as a mistake in the attribute of <audio-player>, is `auto`.
  if (engine === 'buffer' || engine === 'media' || engine === 'stretch') return engine;
  const long = clip.duration > AUTO_BUFFER_MAX_SECONDS;
  return clip.sourceUrl && (!clip.hasSamples || long && mediaAdapterFactory) ? 'media' : 'buffer';
}

export class AudioClipPlayer {
  /** Immutable input borrowed by playback followers; replacement requires a new player. */
  readonly clip: AudioClip;
  private readonly options: AudioClipPlayerOptions;
  private readonly emitter = new EventEmitter<AudioClipPlayerEvents>();

  private context: AudioContext | null = null;
  private engine: PlaybackEngine | null = null;
  private lastSync?: {lock: BeatLock; anchor: number; revision: number};
  private gainNode: GainNode | null = null;
  private pannerNode: StereoPannerNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private inserts?: InsertChain;
  private port?: AudioOutputPort;
  private preparingGraph = false;

  private volume: number;
  private pan: number;
  private rate: number;
  // Mutable like volume/pan/rate, because both can now change on a live
  // player; the engine is built lazily and reads these at construction.
  private loop: boolean | {start: number; end: number};
  private preservesPitch: boolean | undefined;
  private cursorTimer: ReturnType<typeof setInterval> | null = null;
  private readonly activeRegions = new Set<string>();
  /** The beat the playhead was in when it was last looked at, reported or not. */
  private lastBeat = {index: -1, pass: 0, seconds: 0, due: false};
  /** Ends a Session command that has begun; see {@link holdBeat}. */
  private settleBeat?: (starts?: boolean) => void;
  private disposed = false;
  private schedulingLease?: ConnectionLease;
  /** The engine's own place on the schedule; it gives it up by itself when it fails. */
  private engineScheduling?: ConnectionLease;
  private schedulingBinding?: SessionSchedulingBinding;
  /** Invalidates work that resumes after an asynchronous playback boundary. */
  private lifecycleGeneration = 0;
  /** Invalidates an observation batch when a listener issues a newer command. */
  private observationRevision = 0;
  private loadEmitted = false;
  private scratch: ScratchState | null = null;
  private readonly scratchReleases = new Set<ScratchEngine>();
  private scratchHandoffGain: AudioParam | null = null;

  constructor(clip: AudioClip, options: AudioClipPlayerOptions = {}) {
    this.clip = clip;
    this.options = {...options};
    validateStretchTuning(this.options);
    this.volume = options.volume ?? 1;
    this.pan = options.pan ?? 0;
    this.rate = options.engine === 'stretch' ? stretchRate(options.rate ?? 1) : options.rate ?? 1;
    this.loop = normalizeLoopOption(options.loop ?? false);
    this.preservesPitch = options.preservesPitch;
  }

  // --- transport ---

  /** Replace only the compatibility insert without replacing the engine or its clock. */
  setEffect(effect: Effect | undefined): void {
    if (this.disposed) return;
    this.inserts?.setCompatibility(effect);
    this.options.effect = effect;
  }

  /** Prepare the stable post-fader insert boundary for explicit Headless composition. */
  get insertChain(): InsertChain {
    this.ensureGraph();
    return this.inserts!;
  }

  /** Explicitly prepare the controlled main output. Takeover never duplicates speaker routing. */
  get outputPort(): AudioOutputPort {
    this.ensureGraph();
    return this.port!;
  }
  peekOutputPort(): AudioOutputPort | undefined { return this.port; }

  /**
   * Start playback from the current position, or over again from 0 when that
   * is the end. `when` is an absolute `AudioContext.currentTime` at which
   * sound should begin (scheduled on buffer and stretch; the media
   * engine waits it out on a timer, then starts the element). Omitted or
   * already past starts now.
   */
  play(when?: number): Promise<void> {
    this.assertLocalAuthority();
    this.yieldScratch();
    return this.startPlayback(when);
  }

  private async startPlayback(when?: number, scratchHandoff = false): Promise<void> {
    if (this.disposed) return;
    const generation = ++this.lifecycleGeneration;
    this.observationRevision++;
    try {
      const context = this.ensureContext();
      if (context.state !== 'running') {
        // The browser grants sound only in the press itself: ask for all of it before waiting for any.
        const running = resumeAudioContext(context);
        this.engine?.unlock?.();
        await running;
      }
      this.checkContext();
      if (!this.isCurrentGeneration(generation)) return;
      this.ensureGraph();
      // Graph readiness invokes user load listeners synchronously. Their stop,
      // pause or replacement play intent must win before any source starts.
      if (!this.isCurrentGeneration(generation)) return;
      const engine = this.engine;
      if (scratchHandoff && engine) this.fadeIn(engine);
      const settle = this.holdBeat();
      await engine?.play(undefined, when);
      this.checkContext();
      if (!this.isCurrentGeneration(generation) || this.engine !== engine) return;
      settle(true);
      if (engine?.playing) this.startCursor();
    } catch (error) {
      const normalized = error instanceof Error ? error : new Error(String(error));
      if (this.isCurrentGeneration(generation)) {
        this.resetScratchHandoff();
        try {
          this.emitter.emit('error', normalized);
        } catch {
          // A faulty error listener must not replace the playback failure.
        }
      }
      throw normalized;
    }
  }

  pause(): void {
    if (this.disposed) return;
    this.assertLocalAuthority();
    this.yieldScratch();
    this.lifecycleGeneration++;
    this.observationRevision++;
    const settle = this.holdBeat();
    try {
      this.engine?.pause();
    } finally {
      settle();
      this.stopCursor();
    }
  }

  stop(): void {
    if (this.disposed) return;
    this.assertLocalAuthority();
    this.yieldScratch();
    this.lifecycleGeneration++;
    this.observationRevision++;
    try {
      this.engine?.stop();
    } finally {
      this.stopCursor();
      this.activeRegions.clear();
      this.forgetBeat();
      this.emitTimeupdate();
    }
  }

  seek(seconds: number): void {
    if (this.disposed) return;
    this.assertLocalAuthority();
    this.yieldScratch();
    const revision = ++this.observationRevision;
    this.ensureGraph();
    if (!this.isCurrentObservation(revision)) return;
    this.moveTo(seconds);
    if (!this.isCurrentObservation(revision)) return;
    // The engine may clamp or wrap the requested position. Annotations always
    // describe the actual playhead, including a seek while paused.
    this.refreshRegions(this.seconds, revision);
    if (this.isCurrentObservation(revision)) this.emitTimeupdate();
  }

  /** Seek to a part of the length, `0…1`. While that is unknown, and in a live stream, there is no such place. */
  seekFraction(fraction: number): void {
    const part = Math.max(0, Math.min(1, fraction));
    if (part > 0 && !(this.duration > 0)) return;
    this.seek(part * this.duration);
  }

  /**
   * Pause normal playback and borrow the existing output route for continuous
   * bounded PCM windows. Streaming-only clips return undefined without creating a context.
   * External play/pause/stop/seek and disposal invalidate the returned owner.
   */
  beginScratch(): AudioScratchSession | undefined {
    return this.schedulingLease?.active ? undefined : this.openScratch();
  }
  /** {@link beginScratch} for a player that `host` drives. @internal */
  scratchFor(host: ScratchHost): AudioScratchSession | undefined { return this.openScratch(host); }

  private openScratch(host?: ScratchHost): AudioScratchSession | undefined {
    if (this.disposed || !this.clip.hasSamples || this.clip.duration <= 0) return undefined;
    const {seconds, scratch: last} = this, held = host?.hold() ?? this.playing;
    const wasPlaying = last?.wasPlaying ?? held;
    this.cancelScratch();
    // The host of a coast is on its way to where that would have ended.
    if (last) host?.seek(seconds);
    this.lifecycleGeneration++;
    this.observationRevision++;
    const isActive = () => this.scratch === state && !this.disposed;
    const state: ScratchState = {
      host,
      seconds,
      wasPlaying,
      renderer: null,
      ready: false,
      moved: false,
      coast: null,
      session: {
        get active() { return isActive(); },
        moveToSeconds: (seconds, audible = true) => this.moveScratch(state, seconds, audible),
        end: (resume = true) => this.endScratch(state, resume),
      },
    };
    this.scratch = state;
    const settle = this.holdBeat();
    try {
      if (!host) this.engine?.pause();
      settle();
      this.stopCursor();
      const context = this.ensureContext();
      if (context.state === 'closed') throw new Error('AudioContext is closed');
      if (context.state === 'suspended') {
        // Call resume synchronously while the host still has user activation.
        // A late completion never starts a grain or restores old play intent.
        void context.resume().then(() => {
          if (this.scratch === state) state.ready = true;
        }, (error: unknown) => {
          if (this.scratch !== state) return;
          this.cancelScratch();
          try { this.emitTimeupdate(); } catch { /* preserve the audio error */ }
          try {
            this.emitter.emit('error', error instanceof Error ? error : new Error(String(error)));
          } catch { /* contain asynchronous observer failures */ }
        });
      } else state.ready = true;
      this.ensureGraph();
      if (this.scratch !== state) return state.session;
      state.renderer = new ScratchEngine(context, this.clip, this.gainNode!, this.seconds);
      this.emitTimeupdate();
      return state.session;
    } catch (error) {
      if (this.scratch === state) this.cancelScratch();
      throw error;
    }
  }

  scrub(deltaSeconds: number): void {
    this.seek(this.seconds + deltaSeconds);
  }

  get pitchSemitones(): number { return this.options.pitchSemitones ?? 0; }

  setPitchSemitones(semitones: number): void {
    if (this.disposed) return;
    const value = stretchPitch(this.options.engine, semitones);
    if (this.engine instanceof StretchEngine) this.engine.setPitchSemitones(value);
    this.options.pitchSemitones = value;
  }

  get preservesFormants(): boolean { return this.options.preservesFormants ?? false; }
  get formantSemitones(): number { return this.options.formantSemitones ?? 0; }

  setPreservesFormants(value: boolean): void {
    if (this.disposed) return;
    validateStretchFormants(this.options.engine, value, this.formantSemitones);
    if (this.engine instanceof StretchEngine) this.engine.setFormants(value, this.formantSemitones);
    this.options.preservesFormants = value;
  }

  setFormantSemitones(semitones: number): void {
    if (this.disposed) return;
    validateStretchFormants(this.options.engine, this.preservesFormants, semitones);
    if (this.engine instanceof StretchEngine) this.engine.setFormants(this.preservesFormants, semitones);
    this.options.formantSemitones = semitones;
  }

  /** Set the live beat tempo of a decoded stretch source. */
  setTempo(bpm: number): void {
    if (this.disposed) return;
    if (this.options.engine !== 'stretch') throw new Error('Tempo sync requires the stretch engine.');
    this.setRate(tempoRate(this.clip, bpm));
  }

  /** Follow one confident prediction without seeking or taking Session authority. */
  syncToBeat(target: BeatSyncTarget): boolean {
    const {confidence, timing} = target;
    const bpm = timing?.bpm ?? target.bpm;
    if (bpm === 0 && confidence === 0) this.lastSync = undefined;
    const clock = this.clock, tempo = this.tempoClock, context = this.context;
    if (this.disposed || this.followsSession || this.scratching || !this.playing ||
        !clock || clock.paused || !tempo || context?.state !== 'running' ||
        !timing || !(confidence >= .2 && confidence <= 1)) return false;
    const {scheduleTime: when, nextBeatPosition, contextTime} = timing;
    const now = context.currentTime, anchor = clock.state.originTime;
    if (!(bpm > 0 && bpm < Infinity) || !Number.isFinite(contextTime) || contextTime < anchor ||
        when === undefined || !Number.isFinite(when) || when <= Math.max(contextTime, now) ||
        nextBeatPosition === undefined || !Number.isFinite(nextBeatPosition) || now < anchor) return false;
    // A seek or a new rate invalidates the projection even inside one quantum.
    if (Math.abs(clock.positionAt(when) - nextBeatPosition) > 1e-6) return false;
    const previous = this.lastSync;
    const lock = previous?.anchor === anchor && previous.revision === this.observationRevision ? previous.lock : undefined;
    const next = followBeat(tempo, now, when, bpm, lock);
    if (!next) return false;
    const rate = stretchRate(next.rate);
    const changed = rate !== clock.rate;
    if (changed) this.setRate(rate);
    this.lastSync = {lock: next.lock, anchor: clock.state.originTime, revision: this.observationRevision};
    return changed;
  }

  /** Estimated delay from the rendering clock to the output device. */
  get latencySeconds(): number { return this.engine instanceof StretchEngine ? this.engine.timing.latencySeconds : 0; }
  /** Source position estimated at the speakers, independent of scheduling. */
  get audibleSeconds(): number {
    return this.engine instanceof StretchEngine && !this.scratch ? this.engine.timing.audibleSeconds : this.seconds;
  }
  get tempoClock() { return this.engine instanceof StretchEngine ? this.engine.tempoClock : undefined; }

  setRate(rate: number): void {
    if (this.disposed) return;
    this.assertLocalAuthority();
    this.observationRevision++;
    this.rate = this.options.engine === 'stretch' ? stretchRate(rate) : Math.max(0.25, Math.min(4, rate));
    const settle = this.holdBeat();
    this.engine?.setRate(this.rate);
    settle();
    this.finishCoastForConfiguration();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, volume);
    if (this.gainNode) this.gainNode.gain.value = this.volume;
  }

  // Even at zero, a StereoPannerNode downmixes before downstream inserts
  // and output ports. Leave the discrete channels available to those owners.
  private panSource(gain: GainNode, panner: StereoPannerNode, pan: number) {
    return pan === 0 && this.clip.numberOfChannels > 2 && this.chooseEngineKind() !== 'media' ? gain : panner;
  }

  setPan(pan: number): void {
    const next = Math.max(-1, Math.min(1, pan));
    const {gainNode, pannerNode, inserts} = this;
    if (gainNode && pannerNode && inserts) {
      const from = this.panSource(gainNode, pannerNode, this.pan);
      const to = this.panSource(gainNode, pannerNode, next);
      if (from === to) pannerNode.pan.value = next;
      else {
        // Keep the old path until its replacement has connected successfully.
        to.connect(inserts.input);
        try {
          pannerNode.pan.value = next;
          from.disconnect(inserts.input);
        } catch (error) {
          to.disconnect(inserts.input);
          pannerNode.pan.value = this.pan;
          throw error;
        }
      }
    }
    this.pan = next;
  }

  /**
   * Turn looping on or off while the clip is playing. Both engines relocate
   * their own position across the change (the buffer engine re-anchors its
   * clock, the media engine swaps the native flag for a range watcher), so
   * this replaces the only alternative a host had — building a new player,
   * which lost the playhead.
   */
  setLoop(loop: boolean | {start: number; end: number}): void {
    if (this.disposed) return;
    this.assertLocalAuthority();
    // Record it for an engine that does not exist yet: the graph is built on
    // first play and reads the stored value at construction.
    const normalized = normalizeLoopOption(loop);
    const settle = this.holdBeat();
    // A rejected engine update must not replace the facade's accepted option.
    this.engine?.setLoop(normalized);
    this.loop = normalized;
    settle();
    this.observationRevision++;
    this.finishCoastForConfiguration();
  }

  /**
   * Change pitch preservation on the media and stretch engines.
   * The buffer engine ignores it and resamples on speed changes. The
   * offline timeStretch transform runs separately from these engines.
   */
  setPreservesPitch(preservesPitch: boolean): void {
    if (this.disposed) return;
    this.preservesPitch = preservesPitch;
    const engine = this.engine as {setPreservesPitch?: (value: boolean) => void} | null;
    engine?.setPreservesPitch?.(preservesPitch);
  }

  /**
   * Call this inside the user's press when the start comes later, after a load
   * or an analysis: the browser grants sound only there. It asks for the
   * context and, for a streamed clip, for its element, and starts nothing. What
   * was not granted, the start itself reports.
   */
  unlock(): void {
    if (this.disposed) return;
    try {
      void resumeAudioContext(this.ensureContext()).catch(() => {});
      if (this.chooseEngineKind() !== 'media') return;
      this.ensureGraph();
      this.engine?.unlock?.();
    } catch { /* The start finds the same obstacle and says so. */ }
  }

  /**
   * Warm everything the first `play()` would otherwise build or wait for: the
   * context, the graph, and through the engine's own `prepare`, the decoded
   * buffer, the worklet or a stream until it can play. Building the graph alone
   * left the whole-buffer copy to land at start, which is exactly the hitch a
   * queue's prefetch exists to avoid.
   */
  async preload(): Promise<void> {
    if (this.disposed) return;
    this.checkContext();
    this.ensureGraph();
    // Await only a genuinely asynchronous warm-up. A decoded buffer is
    // prepared synchronously. An unconditional `await` would add a
    // microtask to every aligned start (the mixer schedules its shared `when`
    // right after preloading every member).
    const warming = this.engine?.prepare?.();
    if (warming) await warming;
    this.checkContext();
  }

  /** Native buffer timing is explicit; media transport remains approximate. */
  get timingCapabilities(): PlaybackTimingCapabilities {
    if (this.chooseEngineKind() === 'stretch') return STRETCH_TIMING_CAPABILITIES;
    return this.chooseEngineKind() === 'buffer' ? BUFFER_TIMING_CAPABILITIES : MEDIA_TIMING_CAPABILITIES;
  }

  get followsSession(): boolean { return this.schedulingLease?.active ?? false; }
  get playbackRate(): number { return this.followsSession ? this.schedulingBinding!.clock.rate : this.rate; }
  get schedulingMode(): PlaybackSchedulingMode {
    return this.engine?.schedulingMode ?? (this.chooseEngineKind() === 'media' ? 'approximate-media' : 'independent');
  }

  /** Resume only during Session activation, before its authoritative origin is chosen. */
  async activateScheduling(): Promise<void> {
    if (this.disposed) throw new Error('AudioClipPlayer has been disposed');
    const context = this.ensureContext();
    if (context.state !== 'running') await resumeAudioContext(context);
    this.checkContext();
    if (this.disposed) throw new Error('AudioClipPlayer activation was cancelled');
  }

  /** Borrow a prepared Session scheduling view without obtaining write authority. */
  attachScheduling(binding: SessionSchedulingBinding): ConnectionLease {
    if (this.followsSession) throw new Error('AudioClipPlayer already follows a Session.');
    if (!this.timingCapabilities.sharedSessionClock) throw new Error('The media engine does not support shared Session scheduling; use approximate transport coordination.');
    this.yieldScratch();
    this.ensureGraph();
    const engineLease = this.engineScheduling = this.engine!.attachScheduling!(binding);
    this.lifecycleGeneration++;
    let unsubscribe: (() => void) | undefined;
    const lease = createConnectionLease(() => {
      let failure: unknown, settle: (() => void) | undefined;
      if (this.schedulingLease === lease) {
        try {
          settle = this.holdBeat();
          // Match the rate retained by the detached engine for local playback.
          this.rate = this.engine instanceof StretchEngine ? stretchRate(binding.clock.rate) : binding.clock.rate;
        } catch (error) { failure = error; }
        this.schedulingLease = undefined;
        this.engineScheduling = undefined;
        this.schedulingBinding = undefined;
        this.settleBeat = undefined;
        this.lifecycleGeneration++;
        this.observationRevision++;
        this.stopCursor();
      }
      try { unsubscribe?.(); } catch (error) { failure ??= error; }
      try { engineLease.release(); } catch (error) { failure ??= error; }
      try { settle?.(); } catch (error) { failure ??= error; }
      if (failure !== undefined) throw failure;
    });
    this.schedulingLease = lease;
    this.schedulingBinding = binding;
    this.forgetBeat();
    try {
      const stop = binding.subscribe(event => {
        if (!lease.active || this.disposed) return;
        if (event.type === 'dispose') { lease.release(); return; }
        ++this.observationRevision;
        // Between the two the Session moves the clock.
        if (event.type === 'invalidate') this.settleBeat ??= this.holdBeat();
        else {
          this.settleBeat?.(event.cause === 'play');
          this.settleBeat = undefined;
          if (event.cause === 'stop') this.forgetBeat();
        }
        if (event.type === 'anchor' && this.playing && event.snapshot.phase === 'ready') this.startCursor();
        else this.stopCursor();
        this.emitTimeupdate();
      });
      if (lease.active) unsubscribe = stop;
      else stop();
    } catch (error) {
      lease.release();
      throw error;
    }
    return lease;
  }

  private assertLocalAuthority(): void {
    if (this.followsSession) throw new Error('The Session owns this transport; send commands to the Session.');
  }

  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.lifecycleGeneration++;
      this.observationRevision++;
    }
    const context = this.context;
    context?.removeEventListener?.('statechange', this.onContextChange);
    let firstError = this.releaseGraph();
    this.emitter.removeAllListeners();
    // Close a context only if we created it.
    if (context && context.state !== 'closed' && !this.options.audioContext && !this.options.moduleContext) {
      try {
        void context.close().catch(() => {});
      } catch (error) {
        firstError ??= error;
      }
    }
    this.context = null;
    if (firstError !== undefined) throw firstError;
  }

  private releaseGraph(): unknown {
    let firstError: unknown;
    try { this.schedulingLease?.release(); } catch (error) { firstError = error; }
    try { this.cancelScratch(); } catch (error) { firstError ??= error; }
    this.stopCursor();
    try {
      this.inserts?.dispose();
    } catch (error) {
      firstError ??= error;
    }
    this.inserts = undefined;
    try { this.port?.dispose(); } catch (error) { firstError ??= error; }
    this.port = undefined;
    try {
      this.engine?.dispose();
    } catch (error) {
      firstError ??= error;
    }
    this.engine = null;
    disconnectNode(this.gainNode);
    disconnectNode(this.pannerNode);
    disconnectNode(this.analyserNode);
    this.gainNode = null;
    this.pannerNode = null;
    this.analyserNode = null;
    return firstError;
  }

  // --- getters ---

  get seconds(): number {
    return this.scratch?.host ? this.scratch.seconds : this.engine?.currentTime ?? 0;
  }

  get duration(): number {
    return this.engine?.duration ?? this.clip.duration;
  }

  /** The length as a Session reads it: `null` while a streamed clip tells none, where {@link duration} is 0, and `Infinity` for a live one. */
  get durationSeconds(): number | null {
    const {engine} = this;
    if (engine) return engine.durationSeconds === undefined ? engine.duration : engine.durationSeconds;
    return this.clip.duration > 0 || this.chooseEngineKind() !== 'media' ? this.clip.duration : null;
  }

  get progress(): number {
    const d = this.duration;
    return d > 0 ? this.seconds / d : 0;
  }

  /** Whether an exclusive scratch gesture currently owns audible playback. */
  get scratching(): boolean {
    return this.scratch !== null;
  }

  get playing(): boolean {
    return this.engine?.playing ?? false;
  }

  /** A streamed clip was asked to play and has no data: the position stands still until more has arrived. Never for a decoded one. */
  get waiting(): boolean { return this.engine?.waiting ?? false; }

  /** Whether it stands at its end, played to it or put there. */
  get ended(): boolean {
    const {engine} = this;
    return engine !== null && (engine.ended ?? (!engine.playing && engine.duration > 0 && engine.currentTime >= engine.duration));
  }

  /** Seconds from a start or a move until it is heard: nothing for a decoded clip, what the browser needs for a streamed one. */
  get startLatencySeconds(): number { return this.engine?.startLatencySeconds ?? 0; }

  /**
   * Read-only view of the active engine's transport clock, when it owns one
   * (buffer and stretch). Lets sync bridges
   * and views anchor against the clip's position axis without being able to
   * re-anchor it — the audio-side mirror of ScorePlayer's `clock`.
   * `undefined` until the engine exists (built on first play) and on
   * clock-less engines. NOTE: under loop the clock reads the UNWRAPPED
   * position. Displayed seconds fold into the loop window.
   */
  get clock(): TransportClockReader | undefined {
    return this.engine?.clock;
  }

  get analyser(): AnalyserNode {
    if (this.disposed) throw new Error('AudioClipPlayer has been disposed');
    this.ensureContext();
    this.ensureGraph();
    return this.analyserNode as AnalyserNode;
  }

  // --- events ---

  on<K extends keyof AudioClipPlayerEvents>(event: K, listener: (data: AudioClipPlayerEvents[K]) => void): () => void {
    return this.emitter.on(event, listener);
  }
  once<K extends keyof AudioClipPlayerEvents>(event: K, listener: (data: AudioClipPlayerEvents[K]) => void): () => void {
    return this.emitter.once(event, listener);
  }
  off<K extends keyof AudioClipPlayerEvents>(event: K, listener: (data: AudioClipPlayerEvents[K]) => void): void {
    this.emitter.off(event, listener);
  }

  // --- internals ---

  private resetScratchHandoff(): void {
    const gain = this.scratchHandoffGain;
    this.scratchHandoffGain = null;
    if (!gain) return;
    const now = this.context?.currentTime ?? 0;
    try { gain.cancelScheduledValues(now); } catch { /* continue terminal cleanup */ }
    // What a host has started ahead of the scratch is not to be heard as it stops.
    try { gain.setValueAtTime(1, this.scratch?.host ? now + TAIL_SECONDS : now); } catch {
      try { gain.value = 1; } catch { /* context or route already released */ }
    }
  }

  /** Let the engine's own sound come in, at the context time `at` or now, where a scratch goes out. */
  private fadeIn(engine: PlaybackEngine, at?: number): void {
    // Both owned concrete engines expose a private output GainNode. Fade
    // that route, not the shared user volume/effect path used by scratch.
    const gain = (engine.output as GainNode).gain;
    const now = this.context!.currentTime, from = at ?? now;
    this.scratchHandoffGain = gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(0, now);
    if (from > now) gain.setValueAtTime(0, from);
    gain.linearRampToValueAtTime(1, from + SCRATCH_FADE_SECONDS);
  }

  /** A command from outside ends a scratch. The host of one decides about its own. */
  private yieldScratch(): void {
    if (!this.scratch?.host) this.cancelScratch();
  }

  /** End the scratch at once, or let its sound go out from the context time `releaseAt` on. */
  private cancelScratch(releaseAt?: number): void {
    if (releaseAt === undefined) {
      this.resetScratchHandoff();
      for (const renderer of this.scratchReleases) renderer.dispose();
      this.scratchReleases.clear();
    }
    const state = this.scratch;
    if (!state) return;
    this.scratch = null;
    this.stopScratchCoast(state)?.resolve();
    const {renderer} = state;
    state.renderer = null;
    if (releaseAt === undefined) {
      renderer?.dispose();
      if (!this.disposed) state.host?.rest(state.seconds);
    } else if (renderer) {
      this.scratchReleases.add(renderer);
      renderer.release(() => this.scratchReleases.delete(renderer), releaseAt);
    }
  }

  private scratchLoop(state: ScratchState): boolean | {start: number; end: number} {
    return normalizeLoopOption(state.host ? state.host.loop : this.loop, this.clip.duration);
  }

  /** Put the playhead where the scratch is; returns the revision of that observation. A host that plays already is on its own way there. */
  private placeScratch(state: ScratchState, seconds: number): number {
    if (!state.host) {
      const revision = ++this.observationRevision;
      this.moveTo(seconds);
      return revision;
    }
    state.seconds = this.scratchPlace(state, seconds);
    if (state.handOverAt === undefined) state.host.seek(state.seconds);
    return ++this.observationRevision;
  }

  /** Where a host's transport puts `seconds`: inside the clip, or back inside its loop. */
  private scratchPlace(state: ScratchState, seconds: number): number {
    const loop = this.scratchLoop(state), {duration} = this;
    const {start, end} = typeof loop === 'object' ? loop : {start: 0, end: duration};
    return loop && seconds >= end ? start + (seconds - start) % (end - start) : Math.max(0, Math.min(duration, seconds));
  }

  private moveScratch(state: ScratchState, seconds: number, audible: boolean): void {
    if (this.scratch !== state || this.disposed) return;
    if (!Number.isFinite(seconds)) throw new RangeError('Scratch position must be finite');
    this.stopScratchCoast(state)?.resolve();
    if (state.handOverAt !== undefined) {
      state.handOverAt = undefined;
      this.resetScratchHandoff();
      state.host!.hold();
    }
    const revision = this.placeScratch(state, seconds);
    if (this.scratch !== state || !this.isCurrentObservation(revision)) return;
    try {
      state.renderer?.move(seconds, this.seconds, audible && state.ready, this.scratchLoop(state));
      if (!audible) state.moved = false;
      else if (state.ready && Math.abs(state.renderer?.velocity ?? 0) > 0.001) state.moved = true;
    } catch (error) {
      if (this.scratch === state) {
        this.cancelScratch();
        try { this.emitTimeupdate(); } catch { /* preserve the rendering failure */ }
      }
      throw error;
    }
    this.refreshRegions(this.seconds, revision);
    if (this.scratch === state && this.isCurrentObservation(revision)) this.emitTimeupdate();
  }

  private async endScratch(state: ScratchState, resume: boolean): Promise<void> {
    if (this.scratch !== state || this.disposed) return;
    if (!resume) return this.finishScratch(state, false);
    if (state.coast) return state.coast.promise;
    const fromRate = state.renderer?.velocity ?? 0;
    if (!state.moved || !state.ready || this.context?.state !== 'running' ||
        Math.abs(fromRate) < 0.001) return this.finishScratch(state, true);
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
    const coast: ScratchCoast = {
      startedAt: this.context.currentTime,
      position: this.seconds,
      fromRate,
      targetRate: state.wasPlaying ? state.host?.rate ?? this.rate : 0,
      timer: null, promise, resolve, reject,
    };
    state.coast = coast;
    if (state.host && state.wasPlaying) this.startHost(state, coast);
    coast.timer = setInterval(() => this.tickScratchCoast(state, coast), 16);
    this.tickScratchCoast(state, coast);
    return promise;
  }

  /**
   * A host needs a moment until it sounds, and its place and its rate are given
   * from the start. So it plays from the beginning of the coast on, unheard,
   * to be where that ends when that ends.
   */
  private startHost(state: ScratchState, coast: ScratchCoast): void {
    const {position, fromRate, targetRate, startedAt} = coast;
    const seconds = this.scratchPlace(state, position + (fromRate + targetRate) * SCRATCH_COAST_SECONDS / 2);
    if (this.endsAt(state, seconds)) return;
    const early = Math.min(SCRATCH_COAST_SECONDS - HOST_LEAD_SECONDS, seconds / targetRate);
    const at = state.handOverAt = startedAt + SCRATCH_COAST_SECONDS;
    if (this.engine) this.fadeIn(this.engine, at);
    state.host!.play(seconds - early * targetRate, at - early);
  }

  /** Nothing is left to play from `seconds` on. */
  private endsAt(state: ScratchState, seconds: number): boolean {
    return !this.scratchLoop(state) && seconds >= this.duration;
  }

  private stopScratchCoast(state: ScratchState): ScratchCoast | null {
    const coast = state.coast;
    if (!coast) return null;
    state.coast = null;
    if (coast.timer !== null) clearInterval(coast.timer);
    coast.timer = null;
    return coast;
  }

  private tickScratchCoast(state: ScratchState, coast: ScratchCoast): void {
    if (this.scratch !== state || state.coast !== coast || this.disposed) return;
    // Suspending an audio context must not leave a completion promise, timer or
    // audible owner pending indefinitely. New user activation may begin again.
    if (this.context?.state !== 'running') {
      this.cancelScratch();
      try { this.emitTimeupdate(); } catch { /* cancellation is already committed */ }
      return;
    }
    const elapsed = Math.max(0, Math.min(SCRATCH_COAST_SECONDS, this.context.currentTime - coast.startedAt));
    const acceleration = (coast.targetRate - coast.fromRate) / SCRATCH_COAST_SECONDS;
    const position = coast.position + coast.fromRate * elapsed + acceleration * elapsed * elapsed / 2;
    const velocity = coast.fromRate + acceleration * elapsed;
    try {
      const revision = this.placeScratch(state, position);
      if (this.scratch !== state || state.coast !== coast || !this.isCurrentObservation(revision)) return;
      state.renderer?.drive(this.seconds, velocity, this.scratchLoop(state));
      this.refreshRegions(this.seconds, revision);
      if (this.scratch !== state || state.coast !== coast || !this.isCurrentObservation(revision)) return;
      this.emitTimeupdate();
      if (this.scratch !== state || state.coast !== coast || !this.isCurrentObservation(revision)) return;
      if (elapsed >= SCRATCH_COAST_SECONDS - (state.handOverAt === undefined ? 0 : HAND_OVER_LEAD_SECONDS)) {
        this.stopScratchCoast(state);
        void this.finishScratch(state, true).then(coast.resolve, coast.reject);
      }
    } catch (error) {
      if (this.scratch === state && state.coast === coast) {
        this.stopScratchCoast(state);
        this.cancelScratch();
        try { this.emitTimeupdate(); } catch { /* preserve the coast failure */ }
        coast.reject(error);
      }
    }
  }

  private finishCoastForConfiguration(): void {
    const state = this.scratch;
    if (!state?.coast || state.host) return;
    const coast = this.stopScratchCoast(state)!;
    void this.finishScratch(state, true).then(coast.resolve, coast.reject);
  }

  private async finishScratch(state: ScratchState, resume: boolean): Promise<void> {
    if (this.scratch !== state || this.disposed) return;
    const {host, handOverAt} = state, {seconds} = this, now = this.context?.currentTime ?? 0;
    const coast = this.stopScratchCoast(state);
    this.cancelScratch(resume ? Math.max(now, handOverAt ?? now) : undefined);
    const generation = ++this.lifecycleGeneration;
    const revision = ++this.observationRevision;
    // A canceled coast settles without restoring playback, including re-grab.
    coast?.resolve();
    this.emitTimeupdate();
    if (!resume || !state.wasPlaying || !this.isCurrentGeneration(generation) || !this.isCurrentObservation(revision) || this.scratch) return;
    if (handOverAt !== undefined) { if (this.playing) this.startCursor(); return; }
    // Let go at the end, the clip has ended there. A start would take it back to 0.
    if (this.endsAt(state, seconds)) { host?.rest(seconds); this.emitter.emit('end', this.clip); return; }
    if (host) { host.play(seconds); return; }
    const resumed = this.startPlayback(undefined, true);
    await resumed;
    if (this.isCurrentGeneration(generation + 1) && !this.scratch) this.emitTimeupdate();
  }

  private ensureContext(): AudioContext {
    if (this.disposed) throw new Error('AudioClipPlayer has been disposed');
    if (!this.context) {
      this.context = this.options.audioContext ??
        (this.options.moduleContext?.audio.prepare() as AudioContext | undefined) ??
        createWebAudioContext('AudioContext is not available in this environment');
      this.context.addEventListener?.('statechange', this.onContextChange);
    }
    this.checkContext();
    return this.context;
  }

  // A closed context cannot resume. Release our nodes even when its owner
  // closes it mid-preparation, without closing or replacing a borrowed context.
  private readonly onContextChange = () => {
    if (this.disposed || this.context?.state !== 'closed') return;
    this.context.removeEventListener?.('statechange', this.onContextChange);
    if (!this.engine && !this.scratch) return;
    this.lifecycleGeneration++;
    this.observationRevision++;
    this.releaseGraph();
    this.emitter.emitSafely('error', new Error('AudioContext is closed'), () => {});
  };

  private checkContext(): void {
    if (this.context?.state !== 'closed') return;
    this.onContextChange();
    throw new Error('AudioContext is closed');
  }

  private chooseEngineKind(): Exclude<PlayerEngineKind, 'auto'> {
    return engineKindFor(this.clip, this.options);
  }

  private ensureGraph(): void {
    if (this.disposed) throw new Error('AudioClipPlayer has been disposed');
    if (this.engine) return;
    if (this.preparingGraph) throw new Error('AudioClipPlayer graph preparation cannot re-enter');
    this.preparingGraph = true;
    const assertCurrent = () => {
      if (this.disposed) throw new Error('AudioClipPlayer has been disposed');
    };

    let gain: GainNode | null = null;
    let panner: StereoPannerNode | null = null;
    let analyser: AnalyserNode | null = null;
    let engine: PlaybackEngine | null = null;
    let inserts: InsertChain | undefined;
    let port: AudioOutputPort | undefined;
    try {
      const context = this.ensureContext();
      assertCurrent();
      gain = context.createGain();
      gain.gain.value = this.volume;
      panner = context.createStereoPanner();
      analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.8;

      const kind = this.chooseEngineKind();
      const options = {loop: this.loop, rate: this.rate, preservesPitch: this.preservesPitch};
      if (kind === 'media') {
        engine = new MediaEngine(context, this.clip, {...options, adapterFactory: this.options.mediaAdapterFactory});
      } else if (kind === 'stretch') {
        engine = new StretchEngine(context, this.clip, {...options, pitchSemitones: this.pitchSemitones,
          preservesFormants: this.preservesFormants, formantSemitones: this.formantSemitones});
      } else engine = new BufferEngine(context, this.clip, options);

      // source(engine.output) → gain → [panner] → [effect] → analyser → destination
      engine.output.connect(gain);
      gain.connect(panner);
      inserts = new InsertChain(context);
      inserts.setCompatibility(this.options.effect);
      // The public factory may dispose this owner. Keep its candidate isolated
      // until ownership is checked, then let the failure path release it once.
      assertCurrent();
      panner.pan.value = this.pan;
      this.panSource(gain, panner, this.pan).connect(inserts.input);
      inserts.output.connect(analyser);
      port = new AudioOutputPort(analyser, {defaultDestination: this.options.destination ?? context.destination});

      const installedEngine = engine;
      engine.onEnded(() => {
        if (this.disposed || this.engine !== installedEngine) return;
        // The end of one start can be told while the next one sounds already.
        if (!installedEngine.playing) {
          this.lifecycleGeneration++;
          this.observationRevision++;
          this.forgetBeat();
          this.stopCursor();
        }
        this.emitter.emit('end', this.clip);
      });
      engine.onError?.(error => {
        if (this.disposed || this.engine !== installedEngine) return;
        if (!installedEngine.playing) {
          this.lifecycleGeneration++;
          this.observationRevision++;
          this.stopCursor();
          this.resetScratchHandoff();
        }
        // An engine that left the schedule of a Session takes the player with it, until it is prepared again.
        if (this.engineScheduling?.active === false) {
          try { this.schedulingLease?.release(); } catch { /* The failure itself is what is reported. */ }
        }
        this.emitter.emitSafely('error', error instanceof Error ? error : new Error(String(error)), () => {});
      });

      assertCurrent();
      this.engine = engine;
      this.gainNode = gain;
      this.pannerNode = panner;
      this.analyserNode = analyser;
      this.inserts = inserts;
      this.port = port;
    } catch (error) {
      // Preserve the graph-construction failure while releasing every
      // candidate resource. A disposer may itself fail; it must not prevent
      // the other graph nodes from being disconnected.
      try {
        inserts?.dispose();
      } catch {
        /* continue releasing the candidate graph */
      }
      try { port?.dispose(); } catch { /* release the candidate route */ }
      try {
        engine?.dispose();
      } catch {
        /* continue releasing the candidate graph */
      }
      disconnectNode(gain);
      disconnectNode(panner);
      disconnectNode(analyser);
      throw error;
    } finally {
      this.preparingGraph = false;
    }

    if (!this.loadEmitted) {
      this.loadEmitted = true;
      this.emitter.emit('load', {duration: this.duration});
    }
  }

  private startCursor(): void {
    // Under a scratch its host may play already, unheard.
    if (this.disposed || this.scratch) return;
    if (this.cursorTimer != null) return;
    this.cursorTimer = setInterval(() => this.tick(), this.options.cursorIntervalMs ?? 50);
  }

  private stopCursor(): void {
    if (this.cursorTimer != null) {
      clearInterval(this.cursorTimer);
      this.cursorTimer = null;
    }
  }

  private tick(): void {
    const revision = this.observationRevision;
    const seconds = this.seconds;
    this.emitTimeupdate();
    if (!this.isCurrentObservation(revision)) return;
    this.refreshRegions(seconds, revision);
    if (this.isCurrentObservation(revision)) this.emitBeats();
  }

  private emitTimeupdate(): void {
    const duration = this.duration;
    const seconds = this.seconds;
    this.emitter.emit('timeupdate', {seconds, duration, progress: duration > 0 ? seconds / duration : 0});
  }

  /** Diff the regions containing `seconds` against the last set; emit enter/leave. */
  private refreshRegions(seconds: number, revision: number): void {
    const inside = new Set<string>();
    const entered: Region[] = [];
    const left: Region[] = [];
    for (const region of this.clip.regions) {
      const start = region.startSeconds;
      const end = region.endSeconds ?? start;
      if (seconds >= start && seconds <= end) {
        inside.add(region.id);
        if (!this.activeRegions.has(region.id)) entered.push(region);
      } else if (this.activeRegions.has(region.id)) {
        left.push(region);
      }
    }
    // Commit before notifying: a listener may seek into this same region.
    // Committing after callbacks would recursively re-enter it and overwrite
    // the newer command's region set when this batch finally returned.
    this.activeRegions.clear();
    for (const id of inside) this.activeRegions.add(id);
    for (const region of entered) {
      if (!this.isCurrentObservation(revision)) return;
      this.emitter.emit('regionenter', region);
    }
    for (const region of left) {
      if (!this.isCurrentObservation(revision)) return;
      this.emitter.emit('regionleave', region);
    }
  }

  /** Where the playhead is on the clip and in which pass of its loop, the two always of one instant, even after a slow UI tick. */
  private playhead(): {seconds: number; pass: number; loopStart: number; sounding: boolean} {
    const {duration, context, schedulingBinding: binding} = this;
    const within = (seconds: number) => seconds >= 0 && !(duration > 0 && seconds >= duration);
    if (binding) {
      const {holding, originTime, loop, referenceTime} = binding.snapshot, seconds = binding.positionAt(referenceTime);
      return {seconds, loopStart: loop?.startSeconds ?? 0, sounding: within(seconds) && !(holding && referenceTime < originTime),
        pass: loop ? loopIterationAt(binding.clock.positionAt(referenceTime), loop.startSeconds, loop.endSeconds) : 0};
    }
    const {seconds, clock, lastBeat} = this, now = context?.currentTime ?? 0;
    const {start, end} = typeof this.loop === 'object' ? this.loop : {start: 0, end: duration}, span = Math.min(end, duration) - start;
    return {seconds, loopStart: start, sounding: within(seconds) && !(clock?.holding && now < clock.state.originTime),
      // As many as the clock, which counts on, is ahead of the place: taken by itself, a pass could already have
      // begun where the place is still at the end of the one before. A media element counts none: one has begun
      // when it is back by most of the loop.
      pass: !this.loop || span <= 0 ? 0 : clock ? Math.round((clock.positionAt(now) - seconds) / span)
        : lastBeat.pass + (lastBeat.seconds - seconds > span / 2 ? 1 : 0)};
  }

  /**
   * Called before a command that moves the clock, and what it returns once it
   * has: the clock may count the passes anew, while the beat stays the one it
   * was. A pass that began since the last look stays due, and a start that
   * goes back, as from the end, begins without a beat.
   */
  private holdBeat(): (starts?: boolean) => void {
    if (!this.clip.beatGrid) return () => {};
    const before = this.playhead(), due = this.lastBeat.due || before.pass > this.lastBeat.pass;
    return (starts = false) => {
      this.lastBeat = {...this.lastBeat, seconds: this.seconds, due};
      const {pass, seconds} = this.playhead();
      this.lastBeat = {...this.lastBeat, pass, seconds};
      if (starts && before.seconds - seconds > RESTART_SECONDS) this.lastBeat.index = -1;
    };
  }

  private forgetBeat(): void {
    const {pass, seconds} = this.playhead();
    this.lastBeat = {index: -1, pass, seconds, due: false};
  }

  private moveTo(seconds: number): void {
    const settle = this.holdBeat();
    this.engine?.seek(seconds);
    settle();
  }

  /** Emit `beat` when the playhead has come to one: another one, or any in a new pass of the loop. */
  private emitBeats(): void {
    const grid = this.clip.beatGrid;
    if (!grid) return;
    const {seconds, pass, loopStart, sounding} = this.playhead(), last = this.lastBeat;
    if (!sounding) return;
    const index = Math.floor(grid.secondsToBeat(seconds)), again = last.due || pass > last.pass;
    this.lastBeat = {index, pass, seconds, due: false};
    // Of a beat that began before the loop, a new pass brings only the rest.
    if (index < 0 || (again ? grid.beatToSeconds(index) < loopStart - LOOP_BEAT_SECONDS : index === last.index)) return;
    this.emitter.emit('beat', {index, seconds: grid.beatToSeconds(index)});
  }

  private isCurrentObservation(revision: number): boolean {
    return !this.disposed && revision === this.observationRevision;
  }

  private isCurrentGeneration(generation: number): boolean {
    return !this.disposed && generation === this.lifecycleGeneration;
  }
}

/** Build an {@link AudioClipPlayer} (the `createX` convention). */
export function createAudioClipPlayer(clip: AudioClip, options?: AudioClipPlayerOptions): AudioClipPlayer {
  return new AudioClipPlayer(clip, options);
}

function disconnectNode(node: AudioNode | null): void {
  try {
    node?.disconnect();
  } catch {
    /* already disconnected or only partially connected */
  }
}

// Re-export seam: the playback control contract lives in the shared kernel and
// is resolved at runtime from the @webmusic/kernel peer (externalized; one
// shared instance).
export type {PlayerLike} from '@webmusic/kernel/player';
