// ============================================================================
// ScorePlayer — the stable public API and audio-graph coordinator. Immutable
// score preparation lives in score-timeline.ts; mutable clock and lookahead
// scheduling state lives in score-player-scheduler.ts.
// ============================================================================

import type {TransportClockReader} from '@webmusic/kernel/transport';
import {InsertChain} from '@webmusic/kernel/effect';
import {AudioOutputPort, type ConnectionLease} from '@webmusic/kernel/module';
import type {SessionSchedulingBinding} from '@webmusic/kernel/session';
import {
  EventEmitter,
  expandRepeats,
  type Score,
  type ScorePlaybackNote,
  type ScorePlaybackSource,
  type ScorePlaybackState,
  type TimePosition,
  type ScoreDocumentSource,
  type ScoreDocumentRevision,
  type ScoreDocumentPlaybackBinding,
  type ScoreDocumentApplicationResult,
} from '../../core';
// Type-only import keeps file parsers out of the engine's static dependency
// graph; URL loading remains lazy.
import type {ScoreFormat as ImportedScoreFormat} from '../../io/load';
import {resolveEffect, type Effect} from './effects';
import {emitPlaybackEvent, emitPlaybackOperationError} from './playback-events';
import type {
  ScoreSessionRequests,
  HeadlessSynth,
  PreloadableHeadlessSynth,
  ScorePlayerEvents,
  ScorePlayerOptions,
  SynthOwnership,
} from './audio-contracts';
import {locateSecondsCompat, resolveAudioGraphContext} from './audio-utils';
import {OscillatorSynth} from './oscillator-synth';
import {scoreSchedulingCapabilities} from './internal/session-score-scheduler';
import {ScorePlayerScheduler} from './score-player-scheduler';
import {PlaybackPublisher} from './playback-source';
import {LiveNotes} from './internal/live-notes';
import type {NoteInputOccurrence} from '../core/note-input-model';
import {ScoreTimeline} from './score-timeline';
import {ScoreDocumentBinding, type PreparedScoreDocument} from './score-document-binding';

export function createScorePlayer(score: Score, options: ScorePlayerOptions = {}): ScorePlayer {
  return new ScorePlayer(score, options);
}

/**
 * Create and start autonomous score playback in one code-only operation.
 *
 * The returned player remains under the caller's control and must eventually
 * be disposed. If startup fails before the player can be returned, its owned
 * audio resources are released automatically.
 */
export async function playScore(score: Score, options: ScorePlayerOptions = {}): Promise<ScorePlayer> {
  const player = new ScorePlayer(score, options);
  try {
    await player.play();
    return player;
  } catch (error) {
    player.dispose();
    throw error;
  }
}

/** Load a score file lazily, then create its autonomous player. */
export async function createScorePlayerFromUrl(
  url: string,
  options: ScorePlayerOptions & {format?: ImportedScoreFormat} = {},
): Promise<ScorePlayer> {
  const {loadScoreFromUrl} = await import('../../io/load');
  const {format, ...playerOptions} = options;
  const score = await loadScoreFromUrl(url, {format});
  return new ScorePlayer(score, playerOptions);
}

/** Load a score file lazily and start it in one code-only operation. */
export async function playScoreFromUrl(
  url: string,
  options: ScorePlayerOptions & {format?: ImportedScoreFormat} = {},
): Promise<ScorePlayer> {
  const player = await createScorePlayerFromUrl(url, options);
  try {
    await player.play();
    return player;
  } catch (error) {
    player.dispose();
    throw error;
  }
}

/** A note the player has committed to sound (DEC-143): when, on the audio clock, and for how long. */
export interface ScoreScheduledNote {
  readonly noteId: string;
  readonly partId: string;
  /** Sounding MIDI pitch, including part transposition. */
  readonly midi: number;
  /** 0–1. */
  readonly velocity: number;
  readonly nominalStartSeconds: number;
  readonly nominalEndSeconds: number;
  /** Audio-clock seconds it sounds at. */
  readonly time: number;
  /** Seconds it sounds for, at the playing rate. */
  readonly duration: number;
  /** Whether it is taken up in its middle, after a seek into it, a pause or where a loop begins inside it: it began before `time`. */
  readonly continued: boolean;
}

/** How far into a note, in nominal seconds, playing may begin for the note to count as begun there rather than taken up in its middle. */
const ONSET_SECONDS = 0.03;

/**
 * Autonomous push-clock playback engine. It exposes transport state, owns the
 * lazily-created audio graph, and forwards timing work to an internal rolling
 * lookahead scheduler. Construction remains safe in Node and SSR environments.
 */
export class ScorePlayer {
  private readonly emitter = new EventEmitter<ScorePlayerEvents>();
  private score: Score;
  private readonly options: ScorePlayerOptions;
  private readonly scheduler: ScorePlayerScheduler;
  private readonly documents: ScoreDocumentBinding;
  private sessionRequests?: ScoreSessionRequests;
  private sourceRevision = 1;
  private _context?: AudioContext;
  private output?: GainNode;
  private panner?: StereoPannerNode;
  private synth?: HeadlessSynth;
  private masterVolume = 1;
  private panValue = 0;
  private ownsContext = false;
  private synthOwnership: SynthOwnership = 'owned';
  private synthRouteCleanup?: () => void;
  private preloadPromise?: Promise<void>;
  private effectDispose?: () => void;
  private insertChain?: InsertChain;
  private effectValue?: Effect;
  private audioPort?: AudioOutputPort;
  private outputMuted = false;
  private disposed = false;
  private graphBuildSerial = 0;
  private activeGraphBuild?: number;
  private playbackState: ScorePlaybackState = 'stopped';
  private readonly activeNotes = new Map<number, ScorePlaybackNote>();
  private readonly scheduledListeners = new Set<(note: ScoreScheduledNote) => void>();
  private readonly liveNotes = new LiveNotes(() => this.ensureAudio());
  private readonly playbackPublisher = new PlaybackPublisher(
    () => {
      const nominalSeconds = this.scheduler.nominalSeconds;
      const rate = this.scheduler.rate;
      const duration = this.scheduler.duration;
      const documentBinding = this.documents?.getState();
      const bound = !!this.documents?.getSource();
      return {
      sourceRevision: this.sourceRevision,
      readiness: this.disposed ? 'disposed' : !bound ? 'ready' : documentBinding?.status === 'ready' ? 'ready'
        : documentBinding?.status === 'preparing' ? 'loading' : documentBinding?.status === 'error' ? 'error' : 'unavailable',
      state: this.scheduler.isPlaying ? 'playing' : this.playbackState === 'playing' ? 'paused' : this.playbackState,
      score: this.score,
      nominalSeconds,
      nominalDurationSeconds: duration * rate,
      transportSeconds: nominalSeconds / rate,
      transportDurationSeconds: duration,
      rate,
      activeNotes: Object.freeze(this.scheduler.isPlaying ? [...this.activeNotes.values()] : []),
      documentBinding,
      documentId: bound ? documentBinding?.applied?.documentId : undefined,
      documentRevision: bound ? documentBinding?.applied?.documentRevision : undefined,
      error: bound ? documentBinding?.error : undefined,
      };
    },
    (seconds) => {
      if (this.disposed) return Promise.reject(new Error('ScorePlayer has been disposed.'));
      if (!Number.isFinite(seconds)) return Promise.reject(new RangeError('Seek position must be finite.'));
      this.recordSeekIntent(seconds);
      const result = this.scheduler.seekNominal(seconds, undefined, true);
      void result.then(() => this.playbackPublisher.notify(), () => this.playbackPublisher.notify());
      return result;
    },
  );

  /** Borrow musical data, state and note occurrences without DOM or audio ownership. */
  get playback(): ScorePlaybackSource {
    return this.playbackPublisher;
  }

  constructor(score: Score, options: ScorePlayerOptions = {}) {
    this.score = options.expandRepeats ? expandRepeats(score) : score;
    this.options = {...options};
    this.effectValue = resolveEffect(options.effect, options.reverb);
    this.scheduler = new ScorePlayerScheduler(
      this.score,
      {
        ensureAudio: () => {
          const {context, synth} = this.ensureAudio();
          return {context, synth};
        },
        prepareForPlayback: () => this.prepareForPlayback(),
        getContext: () => this._context,
        getSynth: () => this.synth,
        onCursor: ({nominalSeconds, seconds: transportSeconds, duration: transportDurationSeconds, progress}) => {
          if (this.scheduler.isPlaying) this.playbackState = 'playing';
          else if (this.playbackState === 'playing') this.playbackState = 'paused';
          const revision = this.scheduler.revision;
          this.playbackPublisher.notify();
          if (revision !== this.scheduler.revision) return;
          this.emit('cursor', locateSecondsCompat(this.score, nominalSeconds));
          // cursor observers may seek, change rate or dispose synchronously.
          // Never follow the newer notification with this stale snapshot.
          if (revision !== this.scheduler.revision) return;
          this.emit('timeupdate', {
            nominalSeconds,
            transportSeconds,
            transportDurationSeconds,
            progress,
            // Compatibility aliases retain the old direct ScorePlayer event
            // semantics: both are rate-scaled transport values.
            seconds: transportSeconds,
            duration: transportDurationSeconds,
          });
        },
        onNoteOn: (note, {id, entry}) => {
          this.activeNotes.set(id, Object.freeze({
            occurrenceId: String(id), noteId: note.id, partId: entry.partId,
            midi: entry.midi, nominalStartSeconds: entry.start, nominalEndSeconds: entry.end,
          }));
          this.playbackPublisher.notify();
          if (this.activeNotes.has(id)) this.emit('noteOn', note);
        },
        onScheduled: (entry, time, duration, position) => {
          if (!this.scheduledListeners.size) return;
          const note: ScoreScheduledNote = Object.freeze({noteId: entry.note.id, partId: entry.partId, midi: entry.midi, velocity: Math.min(1, Math.max(0, entry.velocity > 1 ? entry.velocity / 127 : entry.velocity)),
            nominalStartSeconds: entry.start, nominalEndSeconds: entry.end, time, duration, continued: position - entry.start > ONSET_SECONDS});
          for (const listener of [...this.scheduledListeners]) { try { listener(note); } catch (error) { this.reportOperationError('scheduled note listener', error); } }
        },
        onNoteOff: (note, {id}) => {
          this.activeNotes.delete(id);
          this.playbackPublisher.notify();
          this.emit('noteOff', note);
        },
        onEnd: () => {
          this.playbackState = 'ended';
          if (!this.scheduler.isPlaying) this.activeNotes.clear();
          // The Session learns it first, so that a listener finds it over as well when nothing else goes on.
          this.refreshSession();
          this.playbackPublisher.notify();
          this.emit('end', this.score);
        },
        onOperationError: (operation, error) => this.reportOperationError(operation, error),
      },
      {
        cursorIntervalMs: options.cursorIntervalMs ?? 50,
        lookaheadSeconds: Math.max(0.02, options.lookaheadSeconds ?? 0.1),
        schedulerIntervalMs: Math.max(5, options.schedulerIntervalMs ?? 25),
        createTickSource: options.createTickSource,
      },
    );
    this.documents = new ScoreDocumentBinding({
      expanded: options.expandRepeats === true,
      pause: () => {
        // A Session owns the transport of a player that follows it (DEC-086): the
        // player asks its member to pause the Session and writes no transport itself.
        if (this.scheduler.followsSession) {
          this.activeNotes.clear();
          try { this.sessionRequests?.pause(); } catch (error) { this.reportOperationError('session pause request', error); }
          return;
        }
        // A stopped or ended transport keeps that state: only a playing one pauses.
        if (this.scheduler.isPlaying || this.playbackState === 'playing' || this.playbackState === 'starting') this.playbackState = 'paused';
        this.scheduler.pause();
        this.activeNotes.clear();
      },
      prepare: (content) => this.prepareDocument(content),
      transport: () => ({score: this.score, nominalSeconds: this.scheduler.nominalSeconds, loop: this.scheduler.nominalLoop}),
      adopt: (candidate, position, loop) => {
        this.scheduler.adoptTimeline(candidate.score, candidate.timeline, position, loop);
        this.score = candidate.score;
        this.preloadPromise = candidate.preload;
        this.sourceRevision++;
        this.activeNotes.clear();
        this.refreshSession();
      },
      notify: () => this.playbackPublisher.notify(),
      publishPosition: () => this.scheduler.publishCursor(),
      onDetach: () => { this.sourceRevision++; },
      report: (error) => this.reportOperationError('document subscription cleanup', error),
    });
    if (options.tempo) this.scheduler.setTempo(options.tempo);
  }

  /**
   * Real Session timing of the current synth (or the default oscillator):
   * `shared-anchor` when it schedules and cancels attacks on the audio clock,
   * otherwise `callback`.
   */
  get sessionTiming(): 'shared-anchor' | 'callback' {
    const synth = this.synth ?? this.options.synth;
    if (!synth) return 'shared-anchor';
    return scoreSchedulingCapabilities(synth).attacks === 'audio-clock' ? 'shared-anchor' : 'callback';
  }

  /** Borrow one read-only Session anchor. Preload before attaching; release detaches only this player. */
  attachScheduling(binding: SessionSchedulingBinding): ConnectionLease {
    if (this.disposed) throw new Error('ScorePlayer has been disposed.');
    const lease = this.scheduler.attachScheduling(binding);
    if (!this.scheduler.isPlaying && this.playbackState !== 'ended') this.playbackState = 'paused';
    this.playbackPublisher.notify();
    return lease;
  }

  get followsSession(): boolean { return this.scheduler.followsSession; }

  /** Honest native/callback precision; public note events remain callback observations. */
  get schedulingCapabilities() { return this.scheduler.schedulingCapabilities; }

  /** Borrow a document; revisions apply while paused, without replacing this player or clock. */
  setDocumentSource(source: ScoreDocumentSource | undefined): void { this.documents.setSource(source); }
  /**
   * What this player may ask of the Session it follows (DEC-086); its Session
   * member supplies it and takes it back. Without it a followed player applies
   * a document revision without pausing the Session.
   */
  setSessionRequests(requests: ScoreSessionRequests | undefined): void { this.sessionRequests = requests; }
  get documentSource(): ScoreDocumentSource | undefined { return this.documents.getSource(); }
  get documentBinding(): ScoreDocumentPlaybackBinding { return this.documents.getState(); }
  waitForDocumentRevision(target: ScoreDocumentRevision): Promise<ScoreDocumentApplicationResult> { return this.documents.wait(target); }
  retryDocumentApplication(): Promise<ScoreDocumentApplicationResult> { return this.documents.retry(); }

  /** Let the Session that this player follows read its length and its end again. */
  private refreshSession(): void {
    if (!this.scheduler.followsSession) return;
    try { this.sessionRequests?.refresh(); } catch (error) { this.reportOperationError('session refresh request', error); }
  }

  private prepareDocument(content: Score): PreparedScoreDocument | Promise<PreparedScoreDocument> {
    const score = this.options.expandRepeats ? expandRepeats(content) : content;
    const timeline = new ScoreTimeline(score);
    const notes = timeline.preloadNotes;
    // Editing never constructs a graph or resumes a context. Only an already
    // initialized synth participates in automatic preparation. Existing preload
    // APIs cannot cancel work; the binding generation discards stale results.
    const synth = this.synth as PreloadableHeadlessSynth | undefined;
    const preload = synth?.preload;
    if (!preload) return {score, timeline};
    const pending = Promise.resolve(preload.call(synth, notes)).then(() => undefined);
    return pending.then(() => ({score, timeline, preload: pending}));
  }

  /** Lazily created Web Audio context. */
  get context(): AudioContext {
    return this.ensureAudio().context;
  }

  /** Observe the prepared environment without allocating or resuming audio. */
  get preparedContext(): AudioContext | undefined {
    return this._context;
  }

  /** Actual backend parameters; absent when the synth has no such capability. */
  get params() { return this.synth?.params ?? this.options.synth?.params; }

  /** Start one held live occurrence without moving or starting the score transport. */
  noteOnOccurrence(note: NoteInputOccurrence): void { this.liveNotes.noteOn(note); }

  /** Release only this live occurrence; another input's same-pitch note is independent. */
  noteOffOccurrence(id: string): void { this.liveNotes.noteOff(id); }

  /** Live local inserts, available after explicit preparation or playback. */
  get inserts(): InsertChain | undefined {
    return this.insertChain;
  }

  /** Stable controlled output; observation never prepares the audio graph. */
  get audioOutput(): AudioOutputPort | undefined {
    return this.audioPort;
  }

  /** Inject a borrowed environment before preparation, without creating audio. */
  configureAudio(context: AudioContext, destination?: AudioNode): void {
    if (this.disposed) throw new Error('ScorePlayer has been disposed.');
    if (this.activeGraphBuild !== undefined) throw new Error('Audio configuration cannot change during graph construction.');
    if (destination && destination.context !== context) throw new Error('Destination must use the same AudioContext.');
    if (this._context && this._context !== context) throw new Error('A prepared player cannot migrate between AudioContexts.');
    if (this.options.audioContext && this.options.audioContext !== context) throw new Error('The player already declares another AudioContext.');
    this.options.audioContext = context;
    if (destination) this.setDestination(destination);
  }

  /** Switch one default output path; null leaves the prepared player unrouted. */
  setDestination(destination: AudioNode | null): void {
    if (this.disposed) throw new Error('ScorePlayer has been disposed.');
    if (this.activeGraphBuild !== undefined) throw new Error('Routing cannot change during graph construction.');
    if (this._context && destination && destination.context !== this._context) throw new Error('Destination must use the same AudioContext.');
    if (this.audioPort) this.audioPort.setDefault(destination ?? undefined);
    this.outputMuted = destination === null;
    this.options.destination = destination ?? undefined;
  }

  get effect(): Effect | undefined {
    return this.effectValue;
  }

  /** Replace only the post-pan compatibility slot; retain playback and ports. */
  setEffect(effect: Effect | undefined): void {
    if (this.disposed) throw new Error('ScorePlayer has been disposed.');
    if (this.activeGraphBuild !== undefined) throw new Error('Effects cannot change during audio graph construction.');
    if (effect === this.effectValue) return;
    this.insertChain?.setCompatibility(effect);
    this.effectValue = effect;
  }

  /** Master output volume (linear 0..1+). Applies live. */
  setVolume(volume: number): void {
    this.masterVolume = Math.max(0, volume);
    if (this.output) this.output.gain.value = this.masterVolume;
  }

  /** Stereo pan (-1 = left, 0 = centre, +1 = right). Applies live. */
  setPan(pan: number): void {
    this.panValue = Math.max(-1, Math.min(1, pan));
    if (this.panner) this.panner.pan.value = this.panValue;
  }

  /** Warm both the immutable scheduling snapshot and any synth samples. */
  async preload(): Promise<void> {
    // A document revision being applied is waited for, not refused: preparing ahead has no gesture to lose.
    // Without one, preparation starts in this turn, as it did.
    if (this.documents.applying) await this.documents.settled();
    const preparation = this.prepareForPlayback();
    if (preparation) await preparation;
  }

  /**
   * Prepare the immutable timeline synchronously and return a Promise only
   * when the active synth has actual asynchronous work to do. This lets the
   * scheduler preserve synchronous seek/resume behavior for oscillator-like
   * backends while still awaiting sampled/worklet-backed instruments.
   */
  private prepareForPlayback(): void | Promise<void> {
    this.documents.assertPlayable();
    const notes = this.scheduler.prepare();
    const {synth} = this.ensureAudio();
    const preload = (synth as PreloadableHeadlessSynth).preload;
    if (!preload) return;

    if (!this.preloadPromise) {
      const pending = Promise.resolve(preload.call(synth, notes)).then(() => undefined);
      this.preloadPromise = pending;
      void pending.catch(() => {
        // Leave a failed source retryable: callers may repair a transient
        // network/worklet condition before invoking play again.
        if (this.preloadPromise === pending) this.preloadPromise = undefined;
      });
    }
    return this.preloadPromise;
  }

  /** Throw the document's not-ready or conflict error when its current revision cannot play. */
  assertDocumentPlayable(): void { this.documents.assertPlayable(); }

  /**
   * Resolves when no document revision is being applied, at once without
   * one. It never rejects: read `documentBinding` or call
   * `assertDocumentPlayable()` for the outcome.
   */
  documentSettled(): Promise<void> { return this.documents.settled(); }

  /**
   * Start playback. With `when` (an absolute AudioContext time in the
   * future), the transport arms a scheduled start: the clock holds at the
   * resume position (visible through {@link clock} as `holding`) and the
   * first attacks land exactly at `when` on the audio clock — the score-side
   * counterpart of the buffer engine's sample-accurate `play(when)`. A
   * `when` that has already passed starts immediately without skipping
   * material; omitting it preserves the classic immediate start.
   */
  play(when?: number): Promise<void> {
    try { this.documents.assertPlayable(); } catch (error) { return Promise.reject(error); }
    if (!this.scheduler.isPlaying) this.playbackState = 'starting';
    const result = this.scheduler.play(when);
    this.playbackPublisher.notify();
    void result.then(() => {
      if (this.playbackState === 'starting') this.playbackState = this.scheduler.isPlaying ? 'playing' : 'paused';
      this.playbackPublisher.notify();
    }, () => {
      if (this.playbackState === 'starting') this.playbackState = 'paused';
      this.playbackPublisher.notify();
    });
    return result;
  }

  pause(): void {
    this.playbackState = 'paused';
    this.scheduler.pause();
    this.playbackPublisher.notify();
  }

  stop(): void {
    this.documents.recordPositionIntent(0);
    this.playbackState = 'stopped';
    this.scheduler.stop();
    this.playbackPublisher.notify();
  }

  private replacementSerial = 0;

  /**
   * Quiesce before adopting a new score. A Session-followed engine never takes
   * a direct transport command: its Session (stopped by the module first) has
   * already paused the scheduler, so only this player's own state resets.
   */
  private stopForReplacement(): void {
    if (!this.scheduler.followsSession) {
      this.stop();
      return;
    }
    if (this.scheduler.isPlaying) throw new Error('Stop the Session before replacing the score of a Session-followed ScorePlayer.');
    this.documents.recordPositionIntent(0);
    this.playbackState = 'stopped';
    this.playbackPublisher.notify();
  }

  /**
   * Play another score in place (DEC-068): the engine keeps its AudioContext,
   * synth, output, inserts and any Session scheduling attachment. Playback
   * stops and the new timeline starts at its origin; a synth that preloads
   * prepares the new notes first. A later replacement or disposal supersedes
   * this one, which then resolves without effect.
   */
  async replaceScore(score: Score): Promise<void> {
    if (this.disposed) throw new Error('ScorePlayer has been disposed.');
    if (this.documents.getSource()) throw new Error('A bound document owns this player\u2019s score; detach it before replacing the score.');
    const serial = ++this.replacementSerial;
    this.stopForReplacement();
    const candidate = await this.prepareDocument(score);
    if (this.disposed || serial !== this.replacementSerial) return;
    // A play request during preparation is stopped: adoption needs a paused timeline.
    if (this.scheduler.isPlaying || this.playbackState !== 'stopped') this.stopForReplacement();
    this.scheduler.adoptTimeline(candidate.score, candidate.timeline, 0);
    this.score = candidate.score;
    this.preloadPromise = candidate.preload;
    this.sourceRevision++;
    this.activeNotes.clear();
    this.playbackPublisher.notify();
    this.scheduler.publishCursor();
  }

  /**
   * Replace the instrument in place, keeping the context, output, inserts and
   * transport; the next scheduled attack plays on the new synth. Returns false
   * (changing nothing) when the new synth would change this player's Session
   * timing class, so the caller must rebuild the engine instead. A synth this
   * player owned is released; a borrowed one is only disconnected. A supplied
   * synth is borrowed unless `ownership` transfers it; `undefined` restores
   * the owned default oscillator.
   */
  replaceSynth(synth: HeadlessSynth | undefined, ownership: SynthOwnership = 'borrowed'): boolean {
    if (this.disposed) throw new Error('ScorePlayer has been disposed.');
    if (this.activeGraphBuild !== undefined) throw new Error('The synth cannot change during graph construction.');
    const current = this.synth ?? this.options.synth;
    const attacks = (value: HeadlessSynth | undefined) => value ? scoreSchedulingCapabilities(value).attacks : 'audio-clock';
    if (synth === this.options.synth && (synth !== undefined || this.synthOwnership === 'owned')) return true;
    const output = this.output;
    const context = this._context;
    if (!output || !context || !this.synth) {
      if (attacks(synth) !== attacks(current)) return false;
      this.options.synth = synth;
      this.options.synthOwnership = synth ? ownership : undefined;
      this.preloadPromise = undefined;
      return true;
    }
    const previous = this.synth;
    const previousCleanup = this.synthRouteCleanup;
    const previousOwnership = this.synthOwnership;
    // A Sound reports its backend's capabilities only once connected, so the
    // mounted engine compares the connected candidate, not its bare promise.
    const next = synth ?? new OscillatorSynth(context);
    const route = next.connect?.(output);
    if (attacks(next) !== attacks(previous)) {
      if (typeof route === 'function') this.tryCleanup('synth route cleanup', route);
      else if (!synth && next.dispose) this.tryCleanup('synth.dispose', () => next.dispose!());
      else if (next.disconnect) this.tryCleanup('synth.disconnect', () => next.disconnect!());
      return false;
    }
    this.options.synth = synth;
    this.options.synthOwnership = synth ? ownership : undefined;
    this.preloadPromise = undefined;
    this.synth = next;
    this.synthRouteCleanup = typeof route === 'function' ? route : undefined;
    this.synthOwnership = synth ? ownership : 'owned';
    if (previousOwnership === 'owned') {
      if (previous.dispose) this.tryCleanup('synth.dispose', () => previous.dispose!());
      else if (previous.disconnect) this.tryCleanup('synth.disconnect', () => previous.disconnect!());
    } else if (previousCleanup) this.tryCleanup('synth route cleanup', previousCleanup);
    this.playbackPublisher.notify();
    return true;
  }

  /**
   * Seek in rate-scaled, real seconds; the promise settles once the transport
   * anchor is live again. With `when` (an absolute AudioContext time) a
   * mid-playback seek arms its restart at that instant instead of resuming
   * immediately — the re-anchor counterpart of {@link play}'s scheduled
   * start. Ignored while paused; an expired `when` resumes immediately.
   */
  seek(seconds: number, when?: number): Promise<void> {
    if (!Number.isFinite(seconds)) return Promise.reject(new RangeError('Seek position must be finite.'));
    this.recordSeekIntent(seconds * this.scheduler.rate);
    const result = this.scheduler.seek(seconds, when);
    void result.then(() => this.playbackPublisher.notify(), () => this.playbackPublisher.notify());
    return result;
  }

  seekFraction(fraction: number, when?: number): Promise<void> {
    if (!Number.isFinite(fraction)) return Promise.reject(new RangeError('Seek fraction must be finite.'));
    return this.seek(Math.max(0, Math.min(1, fraction)) * this.scheduler.duration, when);
  }

  /**
   * Seek in nominal (unscaled) score seconds. Clamped to the score timeline;
   * the promise settles under the same contract as {@link seek}.
   */
  seekNominal(nominalSeconds: number, when?: number): Promise<void> {
    if (!Number.isFinite(nominalSeconds)) return Promise.reject(new RangeError('Seek position must be finite.'));
    this.recordSeekIntent(nominalSeconds);
    const result = this.scheduler.seekNominal(nominalSeconds, when);
    void result.then(() => this.playbackPublisher.notify(), () => this.playbackPublisher.notify());
    return result;
  }

  scrub(deltaSeconds: number): Promise<void> {
    return this.seek(this.scheduler.seconds + deltaSeconds);
  }

  private recordSeekIntent(seconds: number): void {
    let nominal = Math.max(0, Math.min(this.scheduler.duration * this.scheduler.rate, seconds));
    const loop = this.scheduler.nominalLoop;
    if (loop) nominal = nominal < loop[0] ? loop[0] : loop[0] + ((nominal - loop[0]) % (loop[1] - loop[0]));
    this.documents.recordPositionIntent(nominal);
  }

  setTempo(bpm: number): void {
    this.scheduler.setTempo(bpm);
    this.playbackPublisher.notify();
  }

  setRate(rate: number): void {
    this.scheduler.setRate(rate);
    this.playbackPublisher.notify();
  }

  get rate(): number {
    return this.scheduler.rate;
  }

  /**
   * Read-only transport clock: position axis is nominal score seconds against
   * AudioContext time, `rate` is the tempo scale. Lets bridges and views
   * anchor against this player's clock without being able to re-anchor it.
   */
  get clock(): TransportClockReader {
    return this.scheduler.clock;
  }

  setLoop(startSeconds: number, endSeconds: number): void {
    this.scheduler.setLoop(startSeconds, endSeconds);
    this.playbackPublisher.notify();
  }

  clearLoop(): void {
    this.scheduler.clearLoop();
    this.playbackPublisher.notify();
  }

  on<TName extends keyof ScorePlayerEvents>(
    event: TName,
    callback: (payload: ScorePlayerEvents[TName]) => void,
  ): () => void {
    return this.emitter.on(event, callback);
  }

  private emit<TName extends keyof ScorePlayerEvents>(
    event: TName,
    payload: ScorePlayerEvents[TName],
  ): void {
    emitPlaybackEvent(this.emitter, 'ScorePlayer', event, payload);
  }

  /**
   * Hear each note as it is committed to sound, ahead of its time (DEC-143):
   * what a judge expects or a lane view draws coming. A seek or a pause takes
   * back nothing already reported; a listener reads the Session for that.
   */
  onScheduledNote(listener: (note: ScoreScheduledNote) => void): () => void {
    this.scheduledListeners.add(listener);
    return () => { this.scheduledListeners.delete(listener); };
  }

  isPlaying(): boolean {
    return this.scheduler.isPlaying;
  }

  /**
   * Whether it plays now: `isPlaying()` read as Kernel's `StatefulPlayerLike`
   * reads a player, as Audio's players do (DEC-173).
   */
  get playing(): boolean {
    return this.scheduler.isPlaying;
  }

  /** Musical position at the current transport point. */
  get currentTime(): TimePosition {
    return locateSecondsCompat(this.score, this.scheduler.nominalSeconds);
  }

  /** Current rate-scaled wall-clock position. */
  get seconds(): number {
    return this.scheduler.seconds;
  }

  /** Position on the unscaled score timeline, in nominal score seconds. */
  get nominalSeconds(): number {
    return this.scheduler.nominalSeconds;
  }

  get durationSeconds(): number {
    return this.scheduler.duration;
  }

  get duration(): number {
    return this.scheduler.duration;
  }

  get progress(): number {
    return this.scheduler.progress;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.replacementSerial++;
    this.documents.dispose();
    this.playbackState = 'stopped';
    this.tryCleanup('live note input', () => this.liveNotes.dispose());
    this.scheduler.dispose();
    this.activeNotes.clear();
    this.playbackPublisher.notify();
    const synth = this.synth;
    const synthRouteCleanup = this.synthRouteCleanup;
    const output = this.output;
    const effectDispose = this.effectDispose;
    const context = this._context;
    const ownsContext = this.ownsContext;

    // Invalidate externally visible ownership before invoking backend code.
    // A reentrant dispose() or a noteOn() currently unwinding cannot reinstall
    // a voice into this player afterward.
    this.synthRouteCleanup = undefined;
    this.effectDispose = undefined;
    this.insertChain = undefined;
    this.audioPort = undefined;
    this.ownsContext = false;
    this._context = undefined;
    this.output = undefined;
    this.panner = undefined;
    this.synth = undefined;
    this.preloadPromise = undefined;

    if (synth) {
      if (this.synthOwnership === 'owned') {
        if (synth.dispose) this.tryCleanup('synth.dispose', () => synth.dispose!());
        else if (synth.disconnect) {
          this.tryCleanup('synth.disconnect', () => synth.disconnect!());
        }
      } else if (synthRouteCleanup) {
        // A no-argument disconnect() belongs to the caller: it could sever
        // every route of a shared synth. A backend can opt into precise cleanup
        // by returning a disposer from connect().
        this.tryCleanup('synth route cleanup', synthRouteCleanup);
      }
    }
    if (output) this.tryCleanup('output.disconnect', () => output.disconnect());
    if (effectDispose) this.tryCleanup('effect.dispose', effectDispose);
    if (ownsContext && context) {
      try {
        const closing = context.close?.();
        void (closing as Promise<void> | undefined)?.catch((error: unknown) => {
          this.reportOperationError('context.close', error);
        });
      } catch (error) {
        this.reportOperationError('context.close', error);
      }
    }
  }

  private tryCleanup(operation: string, callback: () => void): void {
    try {
      callback();
    } catch (error) {
      this.reportOperationError(operation, error);
    }
  }

  private ensureAudio(): {context: AudioContext; output: GainNode; synth: HeadlessSynth} {
    if (this.disposed) throw new Error('ScorePlayer has been disposed.');
    if (this._context && this.output && this.synth) {
      return {context: this._context, output: this.output, synth: this.synth};
    }
    const build = this.beginGraphBuild();
    const suppliedSynth = this.options.synth;
    const synthOwnership = suppliedSynth
      ? this.options.synthOwnership ?? 'borrowed'
      : 'owned';
    let context: AudioContext | undefined;
    let destination: AudioNode | undefined;
    let ownsContext = false;
    let output: GainNode | undefined;
    let panner: StereoPannerNode | undefined;
    let synth: HeadlessSynth | undefined;
    let synthRouteCleanup: (() => void) | undefined;
    let effectDispose: (() => void) | undefined;
    let inserts: InsertChain | undefined;
    let port: AudioOutputPort | undefined;
    try {
      const resolved = resolveAudioGraphContext(
        this.options.audioContext,
        this.options.destination,
      );
      context = resolved.context;
      destination = resolved.destination;
      ownsContext = resolved.ownsContext;
      this.assertGraphBuildCurrent(build);

      output = context.createGain();
      output.gain.value = this.masterVolume;
      this.assertGraphBuildCurrent(build);
      panner = context.createStereoPanner();
      panner.pan.value = this.panValue;
      output.connect(panner);
      this.assertGraphBuildCurrent(build);
      inserts = new InsertChain(context, {
        onCleanupError: (error) => this.reportOperationError('effect cleanup', error),
      });
      inserts.setCompatibility(this.effectValue);
      const preparedInserts = inserts;
      const preparedPanner = panner;
      effectDispose = () => {
        let failure: unknown;
        try { preparedPanner.disconnect(preparedInserts.input); } catch (error) { failure = error; }
        try { port?.dispose(); } catch (error) { failure ??= error; }
        try { preparedInserts.dispose(); } catch (error) { failure ??= error; }
        if (failure !== undefined) throw failure;
      };
      panner.connect(inserts.input);
      port = new AudioOutputPort(inserts.output, {defaultDestination: this.outputMuted ? undefined : destination});
      this.assertGraphBuildCurrent(build);
      synth = suppliedSynth ?? new OscillatorSynth(context);
      const route = synth.connect?.(output);
      synthRouteCleanup = typeof route === 'function' ? route : undefined;
      // Effect factories and injected synth.connect() are arbitrary extension
      // code. They may synchronously dispose this player; never resurrect a
      // graph after that terminal mutation.
      this.assertGraphBuildCurrent(build);

      // Publish ownership only after every node and route has committed and the
      // construction generation is still current.
      this.ownsContext = ownsContext;
      this.synthOwnership = synthOwnership;
      this.synthRouteCleanup = synthRouteCleanup;
      this.effectDispose = effectDispose;
      this.insertChain = inserts;
      this.audioPort = port;
      this._context = context;
      this.output = output;
      this.panner = panner;
      this.synth = synth;
      return {context, output, synth};
    } catch (error) {
      if (synthRouteCleanup) {
        this.tryCleanup('failed synth route cleanup', synthRouteCleanup);
      }
      // Ownership of an injected synth transfers only when the graph commits.
      // A default synth was created by this transaction and must be released.
      if (!suppliedSynth && synth) {
        if (synth.dispose) this.tryCleanup('failed synth.dispose', () => synth!.dispose!());
        else if (synth.disconnect) {
          this.tryCleanup('failed synth.disconnect', () => synth!.disconnect!());
        }
      }
      if (effectDispose) this.tryCleanup('failed effect.dispose', effectDispose);
      else if (inserts) this.tryCleanup('failed inserts.dispose', () => inserts!.dispose());
      if (panner) this.tryCleanup('failed panner.disconnect', () => panner!.disconnect());
      if (output) this.tryCleanup('failed output.disconnect', () => output!.disconnect());
      if (ownsContext && context) this.closeContext(context, 'failed context.close');
      throw error;
    } finally {
      if (this.activeGraphBuild === build) this.activeGraphBuild = undefined;
    }
  }

  private beginGraphBuild(): number {
    if (this.activeGraphBuild !== undefined) {
      throw new Error('ScorePlayer audio graph construction cannot be re-entered.');
    }
    const build = ++this.graphBuildSerial;
    this.activeGraphBuild = build;
    return build;
  }

  private assertGraphBuildCurrent(build: number): void {
    if (this.disposed || this.activeGraphBuild !== build) {
      throw new Error('ScorePlayer was disposed during audio graph construction.');
    }
  }

  private closeContext(context: AudioContext, operation: string): void {
    try {
      const closing = context.close?.();
      void (closing as Promise<void> | undefined)?.catch((error: unknown) => {
        this.reportOperationError(operation, error);
      });
    } catch (error) {
      this.reportOperationError(operation, error);
    }
  }

  private reportOperationError(operation: string, error: unknown): void {
    emitPlaybackOperationError(
      this.emitter,
      'ScorePlayer',
      operation,
      error,
    );
  }
}
