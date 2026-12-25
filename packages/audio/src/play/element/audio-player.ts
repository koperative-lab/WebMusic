// ============================================================================
// <audio-player> — a full transport UI for one AudioClip. Set `src` (a URL)
// or assign `.clip`/`.player`/`.effect`; the element loads, wires an
// AudioPlayer and paints play/pause, a seekable progress bar and a time
// readout. Mirrors <score-player>. It draws no waveform of its own — bind an
// <audio-view> to it for that.
//
// Attributes: src format controls loop engine preserves-pitch volume rate
//             pan preload time-control volume-control
// Properties: .clip .player .effect .audioContext (share one page-wide context)
//   controls        `auto` (absent), `show` or `hide` — the words <score-player>
//                   reads (DEC-159); `false`/`0`/`no`/`off` mean `hide`. Alone,
//                   `auto` shows the transport: unlike <audio>, an absent
//                   attribute cannot mean "no UI".
//   time-control    `full` (default, `0:12 / 3:40`), `simple` (`0:12`) or `off`.
//   volume-control  `off` (default), `fader` or `knob`: a volume control in
//                   the strip that moves the same setting `volume` does.
//   loop            `loop` (whole clip) or `loop="a,b"` (A–B seconds). Applied
//                   live, so changing it keeps the playhead.
//   preserves-pitch live on the media and stretch engines. Buffer playback
//                   transposes when its playbackRate changes.
//   pan             -1..1, applied live. `volume`, `rate`, `pan` and `loop`
//                   are properties too; an assigned property wins over its
//                   attribute from then on, as on <score-player>.
//   preload         warm the first-play path on mount; on by default, and
//                   `preload="none"` opts out, as on <audio>.
// Properties: .clip .player .effect .clock .analyser .currentTime .seconds
//             .duration .playing .waiting .volume .rate .pan .loop
// Methods: play(when?) pause() stop() seek(s) seekFraction(f) scrub(ds)
//          preload() load(input)
// Events (webaudio:*, {bubbles, composed}):
//   timeupdate {seconds, duration, progress, playing}   loaded {duration}
//   statechange {playing}   waitingchange {waiting} — asked to play, and not
//     heard yet or for a moment: it loads, is prepared or has run out of data
//   stop — a stop command was issued, as <score-player>'s webscore:stop
//   end AudioClip   regionenter Region   regionleave Region
//   beat {index, seconds}
//   error Error — a failed load, a player failure, or a presenter failure
//   seek {seconds, region?, progress?} — the element's own transport moved the
//     playhead. The shape is the one <audio-view> already dispatches;
//     `progress` is an additive extension, so a listener written for the view
//     keeps working. Programmatic seeks stay silent (see `seek`).
// CSS vars: --wap-bg --wap-fg --wap-accent --wap-track --wap-radius --wap-height
// ============================================================================

import {AudioDocumentApplicationError, isAudioDocumentSource, type AudioDocumentSource, type AudioDocumentPlaybackBinding, type AudioDocumentRevision, type AudioDocumentApplicationResult, type AudioPlaybackSourceSnapshot, type AudioClip, type Region} from '../../core';
import {observeElementSource, playerControlsAttr, timeControlAttr, volumeControlAttr} from '@webmusic/kernel/element';
import {AudioPlayer, type AudioPlayerOptions, type AudioPlayerTransport} from '../headless/audio-player';
import type {AudioScratchSession, PlayerEngineKind} from '../headless/player';
import type {Effect} from '../core/effect';
import {loadClip, loadClipFromUrl} from '../../io/load';
import {
  WebMusicElement,
  boolAttr,
  defineOnce,
  numAttr,
  upgradeProperties,
} from './internal/base';
import {parseLoopAttr} from '../core/format';
import {browserMediaAdapterFactory} from './internal/browser-media-adapter';
import {getAudioContextConstructor, resumeAudioContext} from '@webmusic/kernel/audio-context';
import type {TempoClock, TempoGrid, TransportClockReader} from '@webmusic/kernel/transport';
import {mountStatus, type StatusHandle, type StatusState} from '@webmusic/ui/status';
import {ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, moduleScopeChange, routeModuleOutput, type AudioOutputPort, type ConnectionLease, type ModuleHandle} from '@webmusic/kernel/module';
import {AUDIO_PLAYER_OWNER} from './internal/player-connection';
import {EngineChange, playsIn} from './internal/engine-change';
import {FailureLog} from './internal/failure-log';
import {foldIntoLoop, plays, SessionWatch, startOf} from './internal/session-watch';
import {SessionScratch} from './internal/session-scratch';
import {SessionTransport, type ModuleSession, type SessionParticipantLease, type SessionPendingSourceLease, type SessionTransportEvent} from '@webmusic/kernel/session';
import {provideModuleContext, observeModuleContext, notifyModuleContext, notifyModuleChange} from '@webmusic/kernel/element';
import {mountAudioPlayerStrip, type AudioPlayerStripBinding, type AudioPlayerStripHandle} from './internal/player-strip';
import {StartWatch} from './internal/start-watch';
import {AUDIO_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

const PROPS = ['loading', 'clip', 'player', 'effect', 'audioContext', 'editor', 'volume', 'rate', 'pan', 'loop'] as const;
let audioElementSequence = 0;

/** Attributes that reach a live player through a setter — owned or borrowed. */
const LIVE_ATTRIBUTES = ['volume', 'rate', 'pan', 'loop', 'preserves-pitch'] as const;
/** A Session begins within this time of a start that names none, so one that lies further ahead was put off. */
const LEAD_IN_SECONDS = .1;
/** The live settings a property sets too, as on `<score-player>` (DEC-159). */
type Knob = 'volume' | 'rate' | 'pan' | 'loop';
type KnobValues = {volume?: number; rate?: number; pan?: number; loop?: boolean | {start: number; end: number}};
/** The released lease of a player or a queue until it has settled, whichever Element held it: no Session takes the engine before that. */
const settlingLeases = new WeakMap<object, SessionParticipantLease>();
const isKnob = (name: string): name is Knob => name === 'volume' || name === 'rate' || name === 'pan' || name === 'loop';
/** A finite number within its range, or the fallback. */
const knobNumber = (value: unknown, fallback: number, min: number, max: number): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

/**
 * Detail of `webaudio:seek`. `seconds` and `region` are <audio-view>'s
 * established payload; `progress` is this element's additive extension.
 */
export interface AudioPlayerSeekDetail {
  seconds: number;
  region?: Region;
  progress: number;
}

/** Resolved source replacement; independent of lazy audio-graph readiness. */
export type AudioPlayerElementSourceDetail = AudioPlaybackSourceSnapshot;

export class AudioPlayerElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_PLAY_STYLE_CONTRACTS['audio-player'];
  static get observedAttributes(): string[] {
    return [
      'src',
      'loading',
      'format',
      'controls',
      'time-control',
      'volume-control',
      'loop',
      'engine',
      'preserves-pitch',
      'volume',
      'rate',
      'pan',
      'preload',
      'session',
    ];
  }

  protected root?: ShadowRoot;
  private explicitEditor?: AudioDocumentSource;
  private selectedEditor?: AudioDocumentSource;
  private releaseEditorDiscovery?: () => void;
  private editorGeneration = 0;
  private documentError?: Error;
  /** False while a declaration is pending (missing target, still loading): playback stays blocked without an error report. */
  private documentFault = false;
  /** The owned player rejected the resolved editor (pitch preservation); its setting change retries. */
  private attachFailed = false;
  /** `preload` waits for a new attachment's first applied revision. */
  private documentPreloadPending = false;
  private announcedNativeRevision = -1;
  private _clip?: AudioClip;
  private _player?: AudioPlayer;
  private _effect?: Effect;
  private ownsPlayer = false;
  private clipOrigin: 'src' | 'property' | 'input' | null = null;
  /** The URL the current clip was loaded from; a src changed while disconnected reloads on mount. */
  private loadedSrc?: string;
  private offFns: Array<() => void> = [];
  private rafScheduled = false;
  private defaultPreloadQueued = false;
  private renderRafId: number | null = null;
  /** Latest-wins generation for async loads (see score-source.ts precedent). */
  private loadToken = 0;
  private loadController: AbortController | null = null;
  private loadingSrc?: string;
  private pendingLoad?: SessionPendingSourceLease;
  private pendingLoadCommitted = false;
  /** The load whose clip is to come: it goes on, or has failed and was not given up. */
  private requestedLoad?: AbortController;
  /** The load that was begun in this turn, with which the commands of the turn go. */
  private givenLoad?: AbortController;
  /** Where a seek that was given with a load puts its source, while the last one sounds until that comes. */
  private givenPlace?: {readonly load: AbortController; readonly seconds: number};
  /** Where the last source stood, and whether and when it was about to play, before the own Session was told something for the one that loads. */
  private lent?: {readonly seconds: number; readonly plays: boolean; readonly when?: number};
  /** The start this element gave a source that plays on where the last one sounded. */
  private playsOn?: {readonly start: number | undefined; readonly done: Promise<unknown>};
  /** This element puts its own Session somewhere, which is no command for a source that loads. */
  private putting = false;
  /** The `src` to load again at the next mount, because an unmount has broken off its load or it had failed, and where it is to start. */
  private interrupted?: {readonly src: string; readonly seconds: number};
  private pendingLoadFailure?: {readonly error: unknown; readonly src: string | undefined};
  /** Created lazily, shared by decoding and playback, closed on unmount. */
  private ownedContext?: AudioContext;
  /** A context handed in by the page. Never closed here — it is not ours. */
  private suppliedContext?: AudioContext;
  private mounted = false;
  private sourceRevision = 0;
  private announcedClip?: AudioClip;
  private announcedPlayer?: AudioPlayer;
  private playerEngine?: PlayerEngineKind;
  /** Another engine is being prepared for the clip that plays, or has just taken over. */
  private engineChange?: EngineChange;
  private selectedTransport?: AudioPlayerTransport;
  private sourceCommit?: {clip: AudioClip | undefined};

  private transportHandle?: AudioPlayerStripHandle;
  /** Values a property or the transport's volume control set, read before the attribute's (DEC-159). */
  private knobValues: KnobValues = {};
  /** The settings a property assigned: their attribute is ignored from then on, as on `<score-player>`. */
  private readonly pinnedKnobs = new Set<Knob>();
  private statusHandle?: StatusHandle;
  private statusHost?: HTMLElement;
  private _loadError?: Error;
  private announcedLoading = false;
  private announcedLoadError?: Error;
  private compatibilityStyle?: HTMLStyleElement;
  private readonly uiSubscribers = new Set<() => void>();
  private readonly failures = new FailureLog(() => this.moduleContext);
  /** The borrowed queue has reported a failure since the last start. */
  private queueFailed = false;
  private modular = false;
  private moduleContext?: ModuleContext;
  private parentModuleContext?: ModuleContext;
  private moduleEnvironment?: ModuleAudioEnvironment;
  private ownedSession?: SessionTransport;
  /** Entry-change and queue-end observation of a borrowed queue source. */
  private queueRelease?: () => void;
  private moduleReleases: Array<() => void> = [];
  private participant?: SessionParticipantLease;
  private readonly retiringParticipants = new Set<SessionParticipantLease>();
  /** Holds the Session's start while a source waits for its player's last lease to settle. */
  private joining?: SessionPendingSourceLease;
  /** The source whose seconds the own Session counts: a clip, a document or a queue, or the load that is to bring it. */
  private timelineSource?: object;
  /** Where the source stood when its Session was left with a move, another context or another scope; without a source, where the members stood. */
  private keptPlace?: {readonly source: object | undefined; readonly seconds: number};
  private sessionWatch?: SessionWatch;
  /** The gesture that holds the own Session, or the last one that did. */
  private scratch?: SessionScratch;
  private registration?: ConnectionLease;
  /** Where the output goes. It stays for the next clip or engine of the same output, so that a desk keeps the channel as it was set. */
  private moduleRoute?: {readonly lease: ConnectionLease; readonly port: AudioOutputPort; readonly id: string};
  /** The module id of an element without a DOM id: that of its first own player, whatever engine follows. */
  private ownModuleId?: string;
  /** Identity of the registered source: a clip or an attached document. */
  private moduleSource?: object;
  private moduleSourcePlayer?: AudioPlayer;
  private moduleGeneration = 0;
  /** The generation whose source has been prepared, and has joined its Session with that. */
  private joinedGeneration?: number;
  private moduleHandle?: ModuleHandle;
  private releaseSessionObservation?: () => void;
  /** The loop this element has given its Session, which begins without one. */
  private moduleLoopKey = 'null';
  /** Why the last loop region was refused; the same refusal is not reported again. */
  private loopRejection?: string;
  /** Where the borrowed queue has played out, unless it was moved or started again since. */
  private queueEnd?: number;
  /** What its player said last: a command to the Session silences it for a moment, which is no change. */
  private sourcePlaying = false;
  /** A stream that came to its end in a loop of the Session: it told none, because the loop takes it back. */
  private roundEnd?: AudioClip;
  /** What listeners were told last. */
  private announcedPlaying = false;
  private announcedWaiting = false;
  /** Another source or engine is taking the place of the last one. */
  private exchanging = false;
  private readonly startWatch = new StartWatch(this,
    () => ({waiting: this.waiting, context: this._player?.peekAudioContext() ?? this.moduleContext?.audio.peek()}), () => this.paint());

  get module(): ModuleHandle | undefined { return this.modular ? this.moduleHandle : undefined; }
  get sessionTransport(): ModuleSession | undefined { return this.moduleContext?.session; }

  protected override onMount(): void {
    // Register rollback before lazy-property setters can rebuild resources.
    this.own(() => this.teardown());
    this.own(this.failures.hear(this));
    this.mounted = true;
    // Every player is a module provider (DEC-068): the outermost one owns the
    // Session, nested ones borrow it.
    this.modular = true;
    upgradeProperties(this, PROPS);
    this.mountModules();
    if (!this.root) this.root = this.attachShadow({mode: 'open'});
    this.render();
    if (!this._player && (!this.modular || this.moduleContext)) this.rebuildPlayer();
    if (this.hasEditorSource()) this.bindEditor();
    this.applySource();
    this.applyAttributes();
  }

  protected override onUnmount(): void {
    this.mounted = false;
  }

  /**
   * A `.clip` or `.player` assigned before the element was ever connected
   * builds outside every mount scope, so the base class has nothing owned to
   * release for it. Teardown is idempotent, so the mounted path is unaffected.
   */
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (!this.mounted) this.teardown();
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    // Nothing is lost while disconnected: applySource() and applyAttributes()
    // reconcile every attribute on the next mount.
    // During custom-element upgrade, existing attributes are delivered before
    // connectedCallback even though isConnected is already true. Wait until
    // onMount resolves the composition scope before loading or allocating.
    if (!this.isConnected || !this.mounted || _old === value) return;
    if (name === 'session') {
      super.disconnectedCallback();
      super.connectedCallback();
      notifyModuleContext(this);
      return;
    }
    if (name === 'loading') {
      this.updateLoadFeedback();
      return;
    }
    if (name === 'src' && this.hasEditorSource()) {
      // A removed src no longer conflicts once its loaded clip is released.
      if (name === 'src' && !value && this.clipOrigin === 'src') this.clearLoadedClip();
      this.bindEditor(); return;
    }
    if (name === 'src') {
      if (value) {
        void this.loadFromSrc(value);
        return;
      }
      const {lent} = this;
      this.cancelLoad();
      if (this.clipOrigin === 'src') {
        this.clearLoadedClip();
        this.paint();
      } else {
        this.syncModuleSource();
        this.returnTimeline(lent);
      }
      return;
    }
    if (name === 'format' || name === 'engine') {
      if (this.hasEditorSource()) { this.bindEditor(); return; }
      // Another engine plays the clip that is there. Only a streamed one has
      // to be decoded first, for an engine that needs its samples. A supplied
      // clip can supersede the URL while the src attribute remains.
      const src = this.getAttribute('src');
      const usesUrl = this.loadController ? this.loadingSrc !== undefined
        : this.clipOrigin === 'src' || (!this._clip && !this._player?.transport);
      const loads = name === 'format' || this.loadController !== null || !this._clip || (!this._clip.hasSamples && this.requestedEngine !== 'media');
      if (src && usesUrl && loads) void this.loadFromSrc(src);
      else if (name === 'engine' && this.ownsPlayer && !this._player?.transport) this.rebuildPlayer();
      return;
    }
    if (name === 'controls') {
      this.applyControls();
      return;
    }
    // Chrome flags move visibility on the mounted transport, never playback.
    if (name === 'time-control' || name === 'volume-control') {
      this.applyChrome();
      return;
    }
    if (isKnob(name)) {
      // A property set it: the attribute no longer reaches it. Otherwise the
      // attribute wins again over a value the volume control set.
      if (this.pinnedKnobs.has(name)) return;
      delete this.knobValues[name];
    }
    if (name === 'preload') {
      this.applyPreload();
      return;
    }
    this.applyPlayerAttribute(name);
    if (name === 'preserves-pitch' && this.attachFailed) this.bindEditor();
  }

  // --- public properties ---

  /**
   * Volume (linear, 1 = unchanged, 0–4). Applies live. Each of `volume`,
   * `rate`, `pan` and `loop` is seeded from its attribute until the property
   * is assigned; from then on the property wins and the attribute is
   * ignored, as on `<score-player>` (DEC-159).
   */
  set volume(value: number) { this.setKnob('volume', knobNumber(value, 1, 0, 4), true); }
  get volume(): number { return this.knobValues.volume ?? numAttr(this, 'volume', 1, 0, 4); }

  /** Playback rate (1 = normal, 0.25–4). Applies live; a modular player sets its Session's rate. */
  set rate(value: number) { this.setKnob('rate', knobNumber(value, 1, 0.25, 4), true); }
  get rate(): number { return this.knobValues.rate ?? numAttr(this, 'rate', 1, 0.25, 4); }

  /** Stereo pan (-1 left … 0 centre … +1 right). Applies live. */
  set pan(value: number) { this.setKnob('pan', knobNumber(value, 0, -1, 1), true); }
  get pan(): number { return this.knobValues.pan ?? numAttr(this, 'pan', 0, -1, 1); }

  /** Loop the whole clip. Applies live; a region loop is written in the attribute (`loop="2-6"`). */
  set loop(on: boolean) { this.setKnob('loop', Boolean(on), true); }
  get loop(): boolean { return this.loopSetting() !== false; }

  set clip(clip: AudioClip | undefined) {
    if (clip !== undefined && this.hasEditorSource()) throw this.sourceConflict();
    this.exchange(() => {
      this.cancelLoad();
      this._clip = clip;
      this.clipOrigin = clip ? 'property' : null;
      this.loadedSrc = undefined;
      if (this._player) { if (!this.boundToDocument()) this._player.setClip(clip); this.applyPreload(); }
      else if (this.isConnected) this.rebuildPlayer();
      this.announceSource();
      this.syncModuleSource();
      this.recoverEditor();
    });
  }
  get clip(): AudioClip | undefined {
    return this._player ? this._player.clip : this._clip;
  }

  setClip(clip: AudioClip | undefined): void { this.clip = clip; }

  /** Connect a borrowed queue or mix without transferring its lifecycle. */
  setTransport(transport: AudioPlayerTransport | undefined): void {
    if (transport && this.hasEditorSource()) throw this.sourceConflict();
    this.exchange(() => {
      this.cancelLoad();
      if (!this._player) this.rebuildPlayer();
      this.clipOrigin = null;
      this.loadedSrc = undefined;
      // The document's own sequence transport follows `editor`; only a borrowed backend is detached here.
      if (!this.boundToDocument()) this._player?.setTransport(transport);
      this._clip = this._player?.clip;
      this.announceSource();
      this.recoverEditor();
    });
  }
  get transport(): AudioPlayerTransport | undefined { return this._player?.transport; }

  set player(player: AudioPlayer | undefined) {
    if (player && this.hasEditorSource()) throw this.sourceConflict();
    if (player === this._player && (player !== undefined || this._clip === undefined)) return;
    this.cancelLoad();
    this.releasePlayer();
    this._player = player;
    this._clip = player?.clip;
    this.clipOrigin = player ? 'property' : null;
    this.loadedSrc = undefined;
    this.ownsPlayer = false;
    // The own Session has nothing to go on with, as without a clip.
    if (!player) this.startTimeline(undefined, undefined);
    // A Session root adopts the borrowed player's context: remount so the
    // scope's audio environment is that context (DEC-068).
    const borrowedContext = player?.peekAudioContext();
    if (this.isConnected && player && !this.parentModuleContext && this.moduleEnvironment &&
      borrowedContext && this.moduleEnvironment.peek() !== borrowedContext) {
      super.disconnectedCallback();
      super.connectedCallback();
      return;
    }
    if (this.isConnected && player) {
      this.attachPlayer();
      // A borrowed player never saw the constructor options an owned one gets.
      this.applyAttributes();
    }
    this.paint();
    this.notifyUI();
    this.announceSource();
    this.dispatch('playerchange', {player: this._player});
    this.syncModuleSource();
    // Clearing the player keeps a configured editor bound through a fresh owned player.
    if (!player && this.isConnected && this.hasEditorSource()) this.bindEditor();
  }
  get player(): AudioPlayer | undefined {
    return this._player;
  }

  /**
   * Source-local recipe for this element's owned clip insert. A borrowed
   * player keeps its caller's configuration. While the owned facade drives a
   * borrowed queue or mix, the recipe waits for the next owned clip; the group
   * keeps its own effects.
   */
  set effect(effect: Effect | undefined) {
    if (this._player && this.ownsPlayer && !this._player.transport) this._player.setEffect(effect);
    this.engineChange?.next.setEffect(effect);
    this._effect = effect;
  }
  get effect(): Effect | undefined {
    return this._effect;
  }

  /** Borrow a read-only document port; the caller keeps it. Undefined detaches it. */
  set editor(source: AudioDocumentSource | undefined) {
    if (source !== undefined && !isAudioDocumentSource(source)) throw new AudioDocumentApplicationError('invalid-source', 'Expected an AudioDocumentSource');
    if (source && this.hasIndependentSource()) throw this.sourceConflict();
    this.explicitEditor = source;
    if (this.isConnected) this.exchange(() => { this.bindEditor(); });
  }
  get editor(): AudioDocumentSource | undefined { return this.explicitEditor ?? this.selectedEditor; }
  get documentBinding(): AudioDocumentPlaybackBinding {
    const state = this._player?.documentBinding ?? {status: 'empty' as const, attempt: 0, documentCoordinates: false};
    if (!this.documentError) return state;
    return this.documentFault ? {...state, status: 'error', documentCoordinates: false, error: this.documentError}
      : {status: 'empty', attempt: state.attempt, documentCoordinates: false};
  }
  get source(): AudioPlaybackSourceSnapshot {
    if (this._player) return {...this._player.source, revision: this.sourceRevision};
    // Without a player (disconnected, or before mount) the retained `.clip` is still the selected data.
    return this._clip ? {kind: 'clip', clip: this._clip, revision: this.sourceRevision} : {kind: 'empty', clip: undefined, revision: this.sourceRevision};
  }
  waitForDocumentRevision(target: AudioDocumentRevision): Promise<AudioDocumentApplicationResult> {
    if (this.documentError || !this._player) return Promise.resolve({status: 'failed', target, attempt: this.documentBinding.attempt,
      error: this.documentError ?? new AudioDocumentApplicationError('not-ready', 'Player unavailable')});
    return this._player.waitForDocumentRevision(target);
  }
  retryDocumentApplication(): Promise<AudioDocumentApplicationResult> {
    if (this.documentError || !this._player) return Promise.resolve({status: 'failed', attempt: this.documentBinding.attempt,
      error: this.documentError ?? new AudioDocumentApplicationError('not-ready', 'Player unavailable')});
    return this._player.retryDocumentApplication();
  }
  private hasEditorSource(): boolean { return this.explicitEditor !== undefined; }
  private hasIndependentSource(): boolean {
    return this.hasAttribute('src') || this._clip !== undefined || Boolean(this._player && !this.ownsPlayer) ||
      Boolean(this.borrowedGroup);
  }
  /** A queue or mix the player borrows. A document plays through a transport too, but is a source like a clip. */
  private get borrowedGroup(): AudioPlayerTransport | undefined { return this._player?.documentSource ? undefined : this._player?.transport; }
  private sourceConflict(): AudioDocumentApplicationError {
    return new AudioDocumentApplicationError('source-conflict', 'An editor cannot be combined with src, clip, player or transport');
  }
  /** Source-clearing calls must not detach this element's own document binding. */
  private boundToDocument(): boolean { return this.hasEditorSource() && this.ownsPlayer && this._player?.documentSource !== undefined; }
  /** Re-resolve the editor once the independent source that caused a conflict is gone. */
  private recoverEditor(): void {
    const error = this.documentError;
    if (this.isConnected && this.hasEditorSource() && error instanceof AudioDocumentApplicationError &&
        error.code === 'source-conflict' && !this.hasIndependentSource()) this.bindEditor();
  }
  /** Attach the resolved editor to the owned player; a rejection stays unavailable until reconfigured. */
  private attachDocument(source: AudioDocumentSource): void {
    const player = this._player;
    if (!player || !this.ownsPlayer) return;
    if (player.documentSource !== source) this.documentPreloadPending = true;
    try { player.setDocumentSource(source); }
    catch (error) {
      if (this._player !== player) return;
      this.documentError = error instanceof Error ? error : new Error(String(error)); this.documentFault = true; this.attachFailed = true;
      this.setAttribute('data-editor-state', 'error');
      this.dispatch('documentstatechange', this.documentBinding);
      this.onPlayerError(error); this.notifyUI();
    }
  }
  private bindEditor(): void {
    const generation = ++this.editorGeneration;
    this.releaseEditorDiscovery?.(); this.releaseEditorDiscovery = undefined;
    this.selectedEditor = undefined; this.attachFailed = false;
    if (!this.hasEditorSource()) {
      this.documentError = undefined; this.documentFault = false;
      if (this.ownsPlayer) this._player?.setDocumentSource(undefined);
      this.removeAttribute('data-editor-state');
      this.applySource(); this.notifyUI(); return;
    }
    this.cancelLoad();
    // Editors are assigned through `.editor` only; there is no selector attribute.
    const cleanup = observeElementSource(this, {source: this.explicitEditor,
      property: 'editor', accepts: isAudioDocumentSource}, (resolution) => {
      if (!this.isConnected || generation !== this.editorGeneration) return;
      this.selectedEditor = resolution.source;
      // A target not inserted yet and a declaration still loading are pending;
      // only a conflict or an unusable (empty, invalid, ambiguous) selection is an error.
      const conflict = this.hasIndependentSource();
      const state = resolution.state === 'missing' && !this.explicitEditor ? 'invalid' : resolution.state;
      const error = conflict ? this.sourceConflict() :
        state !== 'ready' ? new AudioDocumentApplicationError('not-ready', `Audio editor is ${state}`) : undefined;
      this.documentError = error;
      this.documentFault = conflict || state === 'invalid' || state === 'ambiguous';
      if (error) {
        // A caller-owned player keeps its own source and playback state.
        if (this.ownsPlayer) this._player?.setDocumentSource(undefined);
        if (generation !== this.editorGeneration) return;
        this.setAttribute('data-editor-state', conflict ? 'source-conflict' : state);
        this.dispatch('documentstatechange', this.documentBinding);
        if (this.documentFault) this.onPlayerError(error);
        this.notifyUI(); return;
      }
      // A rebuilt player attaches the selected editor itself.
      if (!this._player) this.rebuildPlayer();
      else if (resolution.source) this.attachDocument(resolution.source);
      if (generation !== this.editorGeneration || this.documentError) return;
      this.setAttribute('data-editor-state', this.documentBinding.status);
      this.dispatch('documentstatechange', this.documentBinding);
      this.notifyUI(); this.announceSource();
    });
    if (generation === this.editorGeneration && this.isConnected) this.releaseEditorDiscovery = cleanup;
    else cleanup();
  }
  /** Before a command: a source set in this turn joins its Session first, so that the command is meant for it. */
  private assertSourceAvailable(): void {
    if (this.documentError) throw this.documentError;
    this.syncModuleSource();
  }

  /** A next source that has failed leaves the last one playable, but a start is asked of the one that is wanted. */
  private assertLoadable(): void {
    if (this.pendingLoadFailure && this.sourceStays) throw this.pendingLoadFailure.error;
  }

  // --- transport passthroughs ---

  /**
   * Start playback. `when` is an absolute `AudioContext.currentTime`: the
   * buffer engine starts sample-accurately at it, which is how several players
   * (or a player and a score) line up on one downbeat. Omitted starts now.
   */
  async play(when?: number): Promise<void> {
    this.failures.renew();
    this.queueFailed = false;
    this.assertSourceAvailable();
    this.assertLoadable();
    this.scratch?.cancel();
    this.cueStart();
    this.startWatch.press();
    if (this.sessionDriven) {
      try { await this.startSession(this.moduleContext!.session!, when); } catch (error) {
        // A queue tells which entry failed, and a direct start of it resolves;
        // that the Session then stays paused is no failure of its own.
        const queue = this._player?.transport;
        if (!queue?.onTrackChange || !queue.loadError && !this.queueFailed) throw error;
      }
    } else {
      const started = this._player?.play(when);
      this.followPlayback();
      this.notifyUI();
      try { await started; } finally { this.followPlayback(); }
    }
    this.notifyUI();
  }

  /**
   * What sounds needs no start, which would silence it until all is there: a
   * source still to come, also one that this turn has yet to bring, joins it or
   * plays on in the place of the last one. Nor does one that was started because
   * it has just taken that place.
   */
  private async startSession(session: ModuleSession, when?: number): Promise<void> {
    const {sessionWatch: watch, ownedSession: own} = this, audio = this.moduleContext?.audio.peek();
    const started = this.playsOn !== undefined && this.playsOn.start === watch?.start;
    const sounds = plays(session) && (session.snapshot.pendingSourceCount > 0 || this.clipSounds(session));
    // One that was put off waits for its time, until a newer one says otherwise.
    const putOff = !!audio && ((watch ? watch.when : startOf(session)) ?? 0) > audio.currentTime + LEAD_IN_SECONDS;
    if (when === undefined && (started || sounds) && !putOff && audio?.state === 'running') {
      if (this.pendingLoad?.active) this.unlockPending();
      if (!started) { this.playsOn = undefined; await session.preload(); }
      await this.playsOn?.done;
      return;
    }
    const start = (watch ?? session).play(when);
    // A queue without entries has nothing to start, unless this turn brings some.
    const bare = () => session === own && !!this._player?.transport?.empty && own.participantCount < 2 && !own.snapshot.pendingSourceCount;
    if (bare()) {
      await undefined;
      if (own && bare() && watch?.starting) this.putSession(own, 0, true);
    }
    await start;
  }

  /** Whether the clip sounds in `session`, and with it all that the Session plays: only what it does not schedule itself can have stopped beside it. */
  private clipSounds(session: ModuleSession): boolean {
    const player = this._player;
    return !!player?.clip && !player.transport && player.playing && !this.sessionWatch?.starting &&
      (this.alone || session.snapshot.schedulingMode === 'shared-anchor');
  }

  /** Whether the own Session plays nothing else. During a change of engine this element is in it twice. */
  private get alone(): boolean {
    return !!this.participant?.active && this.ownedSession?.participantCount === (this.engineChange?.members ?? 1);
  }

  pause(): void {
    this.syncModuleSource();
    this.scratch?.cancel();
    if (this.sessionDriven) this.sessionCommand(this.moduleContext?.session, (session) => session.pause());
    else this._player?.pause();
    this.notifyUI();
  }

  stop(): void {
    this.syncModuleSource();
    this.scratch?.cancel();
    if (this.sessionDriven) {
      this.sessionCommand(this.moduleContext?.session, (session) => session.stop());
      if (this.inSession && this._player && !this._player.followsSession) this._player.stop();
    } else this._player?.stop();
    this.notifyUI();
    // Announced as `<score-player>` announces its stop (DEC-159).
    this.dispatch('stop', undefined);
  }

  /**
   * PlayerLike-compatible transport forwarding for bindings such as
   * <audio-view>. Deliberately silent: the view dispatches its own
   * `webaudio:seek` and then drives us through here, and announcing it a
   * second time would echo the view's own event back at it.
   */
  seek(seconds: number): void {
    this.assertSourceAvailable();
    if (this.cueSeek(seconds)) return;
    if (this.sessionDriven) {
      // A paused player that does not follow Session scheduling yet shows the
      // new position at once; the Session commit applies it as well.
      if (this.inSession && this._player && !this._player.followsSession && !this._player.playing) {
        this._player.seek(foldIntoLoop(seconds, (this.sessionWatch ?? this.moduleContext?.session?.snapshot)?.loop));
      }
      this.sessionCommand(this.moduleContext?.session, (session) => session.seek(seconds));
    } else this._player?.seek(seconds);
    this.notifyUI();
  }

  /** Seek to a part of the length, `0…1`. While that is unknown, and in a live stream, there is no such place. */
  seekFraction(fraction: number): void {
    this.assertSourceAvailable();
    if (fraction > 0 && this.knownLength === undefined) return;
    if (this.sessionDriven) this.seek(Math.max(0, Math.min(1, fraction)) * this.duration);
    else this._player?.seekFraction(fraction);
    this.notifyUI();
  }

  /**
   * Begin audible scrubbing when the current player owns decoded PCM and is
   * the only one in its own Session. The gesture holds that Session, which
   * follows it and plays on after it. Others would have to be held and moved
   * along, and a source that loads is waited for: there it returns undefined.
   */
  beginScratch(): AudioScratchSession | undefined {
    this.assertSourceAvailable();
    const player = this._player, session = this.ownedSession;
    if (!this.sessionDriven) return player?.beginScratch();
    if (!session || !player?.clip?.hasSamples || player.transport || !this.alone || session.snapshot.pendingSourceCount) return undefined;
    try {
      // Nothing may have been prepared yet, and what sounds needs a way out.
      if (!this.moduleRoute?.lease.active) this.routeOutput(player, this.moduleContext!);
    } catch (error) { this.onPlayerError(error); return undefined; }
    const scratch = this.scratch = new SessionScratch({session, sounds: () => this.sessionWatch?.sounds === true,
      seek: (seconds) => this.seek(seconds), command: (run) => this.sessionCommand(session, run)});
    return scratch.gesture = player.scratchFor(scratch);
  }

  scrub(deltaSeconds: number): void {
    this.assertSourceAvailable();
    if (this.sessionDriven) this.seek(this.seconds + deltaSeconds);
    else this._player?.scrub(deltaSeconds);
    this.notifyUI();
  }

  /** Warm the context, the graph and the decoded buffer / media element. */
  async preload(): Promise<void> {
    this.assertSourceAvailable();
    this.assertLoadable();
    if (this.sessionDriven) await this.moduleContext!.session!.preload();
    else await this._player?.preload();
  }

  /** Allow imperative `el.load(buffer)` for non-URL inputs. */
  async load(input: ArrayBuffer | Blob): Promise<void> {
    if (this.hasEditorSource()) throw this.sourceConflict();
    const {token, controller} = this.beginLoad();
    try {
      const context = this.decodeContext();
      const clip = await loadClip(input, {
        ...(context ? {context} : {}),
        signal: controller.signal,
      });
      if (token !== this.loadToken) return; // superseded by a newer load
      this.takeTimeline(controller, clip);
      this.loadController = null;
      this._clip = clip;
      this.clipOrigin = 'input';
      this.loadedSrc = undefined;
      this.rebuildPlayer();
      this.pendingLoadCommitted = true;
      this.resolvePendingLoad();
    } catch (err) {
      if (token !== this.loadToken) return;
      this.failLoad(err);
    }
  }

  // --- getters ---

  get currentTime(): number {
    const session = this.moduleContext?.session, player = this._player;
    if (this.aggregate) return session?.snapshot.position ?? 0;
    const seconds = player?.seconds ?? 0, own = player?.documentSource || player?.clip && !player.transport;
    // A clip or a document starts where its paused Session stands. Its engine is told
    // that only once it has joined, and at 0 it may not have been told anything yet.
    if (!player || !own || player.playing || player.followsSession || seconds && this.hasJoined || !this.inSession || !session?.clock.paused) return seconds;
    // The length of a stream is 0 until its file has begun to load.
    const place = this.sessionWatch?.place ?? session.position, end = player.duration;
    return end > 0 || player.documentSource ? Math.min(end, place) : place;
  }

  /**
   * Whether transport commands go to the Session: this element's player (owned
   * or borrowed) is a Session participant, or a source-free owner conducts
   * nested members. A borrowed queue is a Session participant too, so its
   * commands also go through the Session; a borrowed mix keeps its own
   * commands (DEC-068).
   */
  private get sessionDriven(): boolean {
    const session = this.moduleContext?.session;
    // An attached document's sequence engine is this player's own source, a
    // Session participant like a clip, not a borrowed group (MOD-14).
    const transport = this.borrowedGroup;
    if (!session || (transport && !(transport.onTrackChange && this.inSession))) return false;
    // A nested player always commands the shared Session it borrows. What has loaded is its member a moment later.
    return !this.ownedSession || this.inSession || !!this.pendingLoad?.active || this.aggregate;
  }

  /** Whether this element's own source plays in the Session: as its participant, or as soon as the last lease has settled. */
  private get inSession(): boolean { return !!this.participant?.active || !!this.joining; }
  /** Whether the engine is told what its Session is told, which begins once its source is prepared. */
  private get hasJoined(): boolean { return this.joinedGeneration === this.moduleGeneration; }

  /** A Session owner without a source of its own whose Session has members. */
  private get aggregate(): boolean {
    const session = this.ownedSession;
    return !!session && !this.inSession && !this._player?.clip && !this._player?.transport &&
      (session.participantCount > 0 || session.snapshot.pendingSourceCount > 0);
  }

  get seconds(): number {
    return this.currentTime;
  }

  get duration(): number {
    if (this.aggregate) return this.moduleContext?.session?.snapshot.durationSeconds ?? 0;
    return this._player?.duration ?? this._clip?.duration ?? 0;
  }

  get scratching(): boolean {
    return this._player?.scratching ?? false;
  }

  /** Aggregate source readiness; writing only changes caller-owned preparation. */
  get loading(): boolean {
    return boolAttr(this, 'loading', false) || this.loadController !== null || (this._player?.loading ?? false);
  }
  set loading(value: boolean) { this.setAttribute('loading', String(value)); }

  /** Current source-load failure, cleared by a new load or explicit source assignment. */
  get loadError(): Error | undefined { return this._loadError ?? this._player?.loadError; }

  /** Whether it plays: the position moves. From a start until its first sound, and while a stream has no data, it is {@link waiting} instead. */
  get playing(): boolean {
    return this.sessionDriven ? this.moduleContext?.session?.snapshot.paused === false && !this.sessionWatch?.awaitsNext
      : this._player ? this._player.playing && !this._player.waiting : false;
  }

  /** Whether it was asked to play and cannot be heard yet, or for a moment: something loads or is prepared, or a stream has run out of data. It goes on by itself; `pause()` gives it up. */
  get waiting(): boolean {
    return (this.sessionDriven ? this.sessionWatch?.awaitsNext || this.moduleContext?.session?.snapshot.waiting : this._player?.waiting) ?? false;
  }

  /** The length to show and to seek in: undefined while it is unknown and for a live stream, 0 without a source. */
  private get knownLength(): number | undefined {
    const player = this._player;
    const length = this.aggregate ? this.moduleContext?.session?.snapshot.durationSeconds
      : player?.clip || player?.transport ? player.durationSeconds : this.duration;
    return length === null || length === Infinity ? undefined : length ?? 0;
  }

  /**
   * The active engine's transport clock — the position axis a sync bridge or a
   * view anchors against. `undefined` until the engine exists (it is built on
   * first play) and on the media engine, which owns no clock.
   */
  get clock(): TransportClockReader | undefined {
    return this.aggregate ? this.moduleContext?.session?.clock : this._player?.clock;
  }

  /** Constant-tempo grid of the playing content (the document's beat grid or the clip's), on the clock's axis. */
  get tempoGrid(): TempoGrid | undefined {
    return this._player?.tempoGrid;
  }

  /** {@link clock} read in beats of {@link tempoGrid}; undefined without either. */
  get tempoClock(): TempoClock | undefined {
    return this._player?.tempoClock;
  }

  /** The player's analyser, for `<audio-meter>`. Reading it builds the graph. */
  get analyser(): AnalyserNode | undefined {
    return this._player?.analyser;
  }

  // --- subclass hooks ---

  /** Replace this hook to change engine options or the player type. */
  protected createPlayer(clip: AudioClip | undefined, options: AudioPlayerOptions): AudioPlayer {
    return new AudioPlayer(clip, options);
  }

  /**
   * Structural UI contract for subclasses that want to retain the stock
   * transport strip while changing where its values come from.
   */
  protected createTransportBinding(): AudioPlayerStripBinding {
    return {
      snapshot: () => ({
        // Asked to play it offers Pause at once, which calls a start off that still waits.
        playing: this.playing || this.startWatch.pending,
        progress: this.knownLength ? this.seconds / this.knownLength : 0,
        seconds: this.seconds,
        duration: this.knownLength,
        seekable: this.knownLength !== undefined,
        disabled: Boolean(this.documentError) || (this.hasEditorSource() && this.documentBinding.status !== 'ready') ||
          (this.aggregate ? false : !this._player || (!this._player.clip && !this._player.transport)),
        volume: this.volume,
      }),
      play: () => this.play(),
      pause: () => this.pause(),
      seekFraction: (value) => this.commitUserSeek(value),
      // The volume control moves the same setting `volume` does, without pinning it.
      setVolume: (value) => this.setKnob('volume', knobNumber(value, 1, 0, 4), false),
      subscribe: (notify) => {
        this.uiSubscribers.add(notify);
        return () => this.uiSubscribers.delete(notify);
      },
    };
  }

  /**
   * Replace this hook to provide a completely custom UI while retaining
   * ownership. The stock one is a strip of UI Kit objects (DEC-115): a play
   * toggle, a seek slider that commits on release, the clock, and the volume
   * control `volume-control` asks for (DEC-159).
   */
  protected mountTransportUI(root: ShadowRoot): AudioPlayerStripHandle {
    return mountAudioPlayerStrip(root, this.createTransportBinding(), {
      label: this.getAttribute('aria-label') ?? undefined,
      onError: (error) => this.onPlayerError(error),
    });
  }

  /**
   * The element's one observable failure channel: a failed load, an engine
   * error and a presenter read/scheduling failure all arrive here, and one
   * that arrives on several ways is one event.
   */
  protected onPlayerError(error: unknown): void {
    if (this.failures.isNews(error)) this.dispatch('error', error instanceof Error ? error : new Error(String(error)));
  }

  /**
   * Fire-and-forget Session command; its failure reaches the element's error
   * channel. The target Session is explicit: an absent owned Session must not
   * fall back to a borrowed provider's authority.
   */
  private sessionCommand(
    session: ModuleSession | undefined,
    command: (session: ModuleSession) => Promise<unknown>,
  ): void {
    if (!session) return;
    try {
      void command(session).catch((error: unknown) => {
        // What still waited its turn went with the Session of an element that has left the page or its scope.
        if (session === this.moduleContext?.session) this.onPlayerError(error);
      });
    } catch (error) {
      this.onPlayerError(error);
    }
  }

  private mountModules(): void {
    this.moduleReleases.push(provideModuleContext(this, () => this.moduleContext));
    this.moduleReleases.push(observeModuleContext(this, (parent, state) => {
      if (!this.isConnected || parent === this.parentModuleContext && this.moduleContext) return;
      // A republished target keeps this scope, and a new destination resolver
      // re-routes it in place. A new admission, Session or environment revokes
      // the old route and membership.
      const change = moduleScopeChange(this.parentModuleContext, parent);
      if (this.moduleContext && parent && change !== 'scope') {
        this.parentModuleContext = parent;
        if (change === 'destination') this.followProviderDestination(parent);
        return;
      }
      this.keepPlace();
      this.detachModuleSource();
      const clean = (release: (() => void) | undefined) => {
        try { release?.(); } catch (error) { this.onPlayerError(error); }
      };
      clean(this.releaseSessionObservation);
      this.releaseSessionObservation = undefined;
      this.pendingLoad?.release(); this.pendingLoad = undefined;
      clean(() => this.ownedSession?.dispose());
      this.ownedSession = this.sessionWatch = undefined;
      clean(() => this.moduleEnvironment?.dispose());
      this.moduleEnvironment = undefined;
      this.moduleContext = undefined;
      this.parentModuleContext = parent;
      if (state === 'pending') { notifyModuleContext(this); return; }
      const borrowed = !this.ownsPlayer ? this._player : undefined;
      const audio = parent?.audio ?? (this.moduleEnvironment = new ModuleAudioEnvironment({
        context: this.suppliedContext ?? borrowed?.peekAudioContext(),
        ...(borrowed ? {create: () => borrowed.audioContext, owned: false} : {}),
      }));
      const session = parent?.session && this.getAttribute('session') !== 'local'
        ? parent.session
        : (this.ownedSession = new SessionTransport(() => audio.peek()?.currentTime ?? 0, {
          onOperationError: (_operation, error) => this.onPlayerError(error),
        }));
      if (this.requestedLoad && !(this.pendingLoadFailure && this.sourceStays)) {
        this.pendingLoad = this.holdPendingLoad(session);
        if (this.pendingLoadFailure) this.pendingLoad.reject(this.pendingLoadFailure.error);
      }
      // Nested companions (playlist queue, recorder audition) find this player
      // through the scope's capability instead of a tag lookup.
      const capabilities = (parent?.capabilities ?? new ModuleCapabilities()).with(AUDIO_PLAYER_OWNER, this);
      this.moduleContext = parent
        ? parent.derive({id: `audio-element-${++audioElementSequence}`, session, target: null, capabilities})
        : new ModuleContext({id: `audio-element-${++audioElementSequence}`, audio, session, capabilities});
      this.moduleLoopKey = 'null'; this.loopRejection = undefined;
      this.timelineSource = undefined;
      this.sessionWatch = this.ownedSession && new SessionWatch(this.ownedSession, () => { if (!this.awaitsDocument) this.sessionCommand(this.ownedSession, (own) => own.stop()); });
      // Only an owning boundary maps its declarative rate/loop to Session
      // commands; an inherited leaf never rewrites its provider's transport.
      if (this.ownedSession && this.knobGiven('rate')) this.applyModuleRate();
      this.releaseSessionObservation = session.subscribe((event) => {
        if (session === this.ownedSession) this.followTimeline(event);
        // A command given before another one is carried out would take its place.
        if (this.knobGiven('loop') && event.type !== 'invalidate') this.applyModuleLoop();
        this.followPlayback();
        if (this.roundEnd && event.type !== 'invalidate') {
          // The loop that was to take it back has gone, and the Session may have ended with that.
          if (!this.comesRound) this.endSource(this.roundEnd);
          else if (event.snapshot.paused && !event.snapshot.waiting) this.roundEnd = undefined;
        }
        this.notifyUI(); this.scheduleRender();
      });
      if (this._player && this.ownsPlayer) this.rebuildPlayer(true);
      else if (!this._player) this.rebuildPlayer();
      this.syncModuleSource();
      if (this.ownedSession) this.timelineSource ??= this.requestedLoad;
      this.applyControls();
      this.applySource();
      notifyModuleContext(this);
    }));
  }

  private syncModuleSource(): void {
    if (!this.modular || !this.moduleContext || !this.isConnected) return;
    const player = this._player;
    // An attached document is a source like a clip (MOD-14): it registers
    // with the Session and plays through the module output, from its first
    // applied revision on.
    // A borrowed queue is one stable source across its entries (DEC-068):
    // keying on the current clip would re-register at every entry change.
    const queue = player?.transport?.onTrackChange ? player.transport : undefined;
    const clip: object | undefined = queue ?? player?.clip ?? (player?.source.kind === 'sequence' ? player.documentSource : undefined);
    if (player === this.moduleSourcePlayer && clip === this.moduleSource) {
      // A source that was to come may have been given up.
      if (!clip) this.startTimeline(undefined, player);
      return;
    }
    // The last document keeps its place in the Session until the next one is applied.
    if (!clip && this.moduleSource && player === this.moduleSourcePlayer && this.selectedEditor && !this.documentError) return;
    this.exchange(() => { this.replaceModuleSource(clip, player, queue); });
  }

  /** Give the scope and its Session `clip` in the place of the last source. */
  private replaceModuleSource(clip: object | undefined, player: AudioPlayer | undefined, queue: AudioPlayerTransport | undefined): void {
    const port = clip && !queue ? player!.peekOutputPort() : undefined;
    this.detachModuleSource(port !== undefined && port === this.moduleRoute?.port && this.moduleIdOf(player!) === this.moduleRoute.id);
    const generation = this.moduleGeneration;
    this.moduleSource = clip;
    this.moduleSourcePlayer = player;
    const context = this.moduleContext!;
    const playsOn = this.startTimeline(clip, player);
    if (!player || generation !== this.moduleGeneration) return;
    this.publishModule(player, context, generation);
    this.joinSession(player, clip, queue, context, generation);
    if (playsOn && this.inSession) this.sessionCommand(this.ownedSession, () => {
      const watch = this.sessionWatch!, done = watch.play(playsOn.when);
      this.playsOn = {start: watch.start, done};
      return done;
    });
    notifyModuleChange(this);
    notifyModuleContext(this);
    this.notifyUI();
  }

  /** The DOM id is the module and Rack channel ID when present (DEC-068). */
  private moduleIdOf(player: AudioPlayer): string {
    return this.id || (this.ownsPlayer ? this.ownModuleId ??= player.module.id : player.module.id);
  }

  /** Register the module this element is to those around it: what `player` gives. */
  private publishModule(player: AudioPlayer, context: ModuleContext, generation: number): void {
    const module: ModuleHandle = {
      id: this.moduleIdOf(player),
      get inserts() { return player.module.inserts; },
      getPort: (name) => player.module.getPort?.(name),
      // The player's own audio and source ports, and the transport of the
      // Session this element plays in, so an `input` link can follow it.
      ports: () => {
        const own = (player.module.ports?.() ?? []).filter(port => port.family !== 'transport');
        return Object.freeze(context.transport ? [...own, context.transport] : own);
      },
      prepare: () => this.prepareModuleSource(player, context, generation),
      subscribe: (listener) => player.module.subscribe?.(listener) ?? (() => {}),
    };
    this.registration?.release();
    this.moduleHandle = module;
    this.registration = context.registry.register(module);
    this.moduleContext = context.derive({id: context.id, target: module});
  }

  /** Make `player` a member of the Session that `context` provides, once a lease it had before has settled. */
  private joinSession(player: AudioPlayer, clip: object | undefined, queue: AudioPlayerTransport | undefined, context: ModuleContext, generation: number): void {
    const register = () => {
      if (generation !== this.moduleGeneration || !this.isConnected || !clip || !context.session) return;
      const session = context.session;
      // Queue source: Session time is the selected entry's time. An entry
      // change re-anchors the Session where the entry begins: one committed
      // seek that every member follows, the queue with them.
      this.queueEnd = undefined;
      /** It has come to rest by itself, at an entry that it cannot play or that has taken the place of the last one. */
      let queueRested = false;
      /** The Session has started the queue and has not stopped it since. */
      let queueStarted = false;
      /** Where the list has told its end, as long as nothing was added or moved since. */
      const endedAt = () => queue && queue.ended !== false ? this.queueEnd : undefined;
      /** It has no place in the Session: it has no entries, or has come to rest, or got something to play again after its end. Made ready for a start, it takes the Session to its own. */
      const rests = () => !!queue && (queueRested || queue.empty === true || this.queueEnd !== undefined && queue.ended === false);
      if (queue) {
        /** The player's own Session with nothing else in it, which goes where the queue goes. */
        const alone = () => { const own = this.ownedSession; return own === session && own.participantCount === 1 ? own : undefined; };
        /** The Session goes on with its other members, and an own one without any rests where the queue does. */
        const rest = () => {
          queueStarted = false;
          queueRested = true;
          const own = alone(), watch = this.sessionWatch;
          // It rests there before it looks for its end, which it would take this for.
          if (own && watch) {
            if (own.snapshot.pendingSourceCount) watch.end(0);
            else if (watch.starting || !watch.restsAt(player.seconds)) this.putSession(own, player.seconds, true);
          }
          this.participant?.refresh();
        };
        /** Put the Session where the queue is, at 0 or where a seek has put it, if that is due. The first entry's start is already its origin. */
        const anchor = (due = (start: number) => Math.abs(session.position - start) >= 0.05) => {
          const start = player.seconds;
          return due(start) ? session.seek(start).catch((error) => this.onPlayerError(error)) : undefined;
        };
        /** The queue sounds again in a Session that runs, or takes an own one that rests along. */
        const begin = () => {
          this.queueEnd = undefined;
          queueRested = false;
          if (!session.clock.paused) { queueStarted = true; this.participant?.refresh(); return; }
          if (!alone() || this.sessionWatch?.starting) return;
          void anchor();
          this.sessionCommand(session, (own) => own.play());
        };
        const releases = [
          queue.onTrackChange!((stopped) => {
            if (generation !== this.moduleGeneration) return;
            if (stopped) { rest(); return; }
            this.queueEnd = undefined;
            queueRested = false;
            // The new entry's length is the Session duration now. While it has no data everybody stands where it begins.
            this.participant?.refresh();
            const {paused, waiting} = session.snapshot;
            // Told to play by itself while an own Session rests, it takes that along; put to its place only, it would rest again.
            if (queue.waiting && paused && !waiting && alone()) begin(); else void anchor();
          }),
          // Where they stood nobody has been heard yet: all begin with it, from one origin. Alone, it starts by itself.
          queue.onTrackReady?.(() => generation === this.moduleGeneration ? anchor(() => session.snapshot.waiting === true) : undefined),
          // It stops by itself at an entry that it cannot play, and it can be told directly to stop and to start.
          queue.subscribe?.(() => {
            if (generation !== this.moduleGeneration || player.transport !== queue) return;
            if (queue.playing) { if (!queueStarted) begin(); return; }
            if (!queueStarted || queue.waiting !== false || session.clock.paused && !session.snapshot.waiting) return;
            // The Session notices an end itself where it knows the length of the last entry.
            if (this.queueEnd !== undefined && player.duration > 0) queueStarted = false; else rest();
          }),
        ];
        this.queueRelease = () => { for (const release of releases) release?.(); };
      }
      // A media element is not scheduled: the Session follows it, and waits while it has no data. Nobody waits for that of the next engine, which is not heard yet.
      const stream = !queue && player.timingCapabilities.engine === 'media';
      const waiting = () => stream ? player.waiting && this.engineChange?.next !== player : rests() ? undefined : queue?.waiting;
      const transport = {
        play: (when?: number) => {
          // Behind its end a stream stays silent, and so does a list that is over: told to play, they would begin again.
          if (endedAt() !== undefined || stream && player.ended) return;
          this.queueEnd = undefined;
          queueRested = false;
          // Taken to its end, the last entry comes to it by itself and tells so; started there, it would begin again.
          if (queue?.ended && player.seconds > 0) player.seek(player.duration - 0.002);
          const started = player.play(when);
          queueStarted = true;
          return started;
        },
        // A queue that the player has let go of still leaves the Session, and is silent then.
        pause: () => { queueStarted = false; (queue ?? player).pause(); },
        stop: () => { queueStarted = false; (queue ?? player).stop(); },
        seek: (seconds: number) => {
          // A list that is over goes on from an earlier place of its last entry only.
          if (seconds >= (endedAt() ?? Infinity)) return;
          player.seek(seconds);
          // It knows best where that has ended.
          if (seconds < (player.durationSeconds || Infinity) && queue?.ended !== true) { this.queueEnd = undefined; queueRested = false; }
        },
        setRate: (rate: number) => player.setRate(rate),
        // A queue without entries keeps nobody waiting: it is wherever the Session is. A list that is over stands at its end.
        get position() { return queue?.empty ? session.position : endedAt() ?? player.seconds; },
        get running() { return player.playing || queue?.waiting === true || queue?.empty === true; },
        get clock() { return player.clock; },
        get waiting() { return waiting(); },
        get latency() { return player.startLatencySeconds; },
      };
      // Report every failed attempt where it happens. A retried preparation
      // gets a fresh readiness promise, so observing only the first misses
      // later failures.
      const report = (error: unknown): void => { if (generation === this.moduleGeneration) this.onPlayerError(error); };
      const told = (error: unknown): never => { report(error); throw error; };
      let unprepared: Error | undefined;
      const prepare = async (): Promise<void> => {
        try {
          await this.prepareModuleSource(player, context, generation);
          unprepared = undefined;
          if (generation === this.moduleGeneration) this.joinedGeneration = generation;
        } catch (error) {
          // Every preload of the Session, also one for another member, tries again what has failed.
          told(unprepared = this.failures.again(error, unprepared));
        }
      };
      const unlock = () => { this.usePress(); player.unlock(); };
      // The Session's clock reads this context: it starts once that runs, whatever plays.
      const activate = async (): Promise<void> => {
        try { await (player.timingCapabilities.engine === 'external' ? resumeAudioContext(context.audio.prepare()) : player.activateScheduling()); }
        catch (error) { told(this.failures.refusal(error)); }
      };
      try {
        this.participant = context.session.register(transport, queue ? {
          // Each entry is one pass of the Session timeline; the queue, not the
          // entry length, decides when the Session ends.
          axis: 'queue-entry-seconds', identity: queue,
          durationSeconds: () => player.durationSeconds || (queueRested || endedAt() !== undefined || queue.empty ? 0 : null),
          endPolicy: 'participant', ended: () => queueRested || endedAt() !== undefined || queue.ended === true || queue.empty === true, unlock, activate,
          // At rest while the others play, it is made ready for a start only: that takes everybody to its entry.
          prepare: async () => { if (!rests() || !plays(session) || session.snapshot.pending) await prepare(); },
        } : {
          axis: 'clip-seconds', identity: player,
          durationSeconds: () => player.durationSeconds,
          // A stream ends when it says so, which may be a little before or after the length it told.
          ...(stream ? {endPolicy: 'participant', ended: () => player.ended} : {endPolicy: 'position'}), unlock, activate,
          prepare,
          ...(player.timingCapabilities.sharedSessionClock ? {
            attachScheduling: (binding) => {
              try { return player.attachScheduling(binding); } catch (error) { return told(error); }
            },
          } : {}),
        });
        void this.participant.ready.catch(report);
        this.endJoining();
        this.resolvePendingLoad();
        // The Session has told of its new member before this Element had it.
        this.followPlayback();
      } catch (error) { this.endJoining(error); this.pendingLoad?.reject(error); this.onPlayerError(error); }
    };
    const settling = [player, queue].flatMap((engine) => engine && settlingLeases.get(engine) || []);
    if (settling.length) {
      // A Session refuses an engine whose last lease still settles. It waits
      // for this source meanwhile, as it does for one that loads, so commands
      // given now are meant for it. A lease that failed to cancel stays until
      // a later release succeeds, and nothing may wait for that.
      if (clip && settling.every((lease) => lease.cancellationError === undefined)) {
        this.joining = context.session?.holdPendingSource({unlock: () => { this.usePress(); player.unlock(); }});
      }
      void Promise.all(settling.map((lease) => lease.settled)).then(register);
    } else register();
  }

  /** Let the Session go on once the source it waited for has joined, or could not. */
  private endJoining(error?: unknown): void {
    const joining = this.joining;
    this.joining = undefined;
    if (error !== undefined) joining?.reject(error);
    joining?.release();
  }

  /**
   * The own Session counts the seconds of one source at a time. Another source
   * starts at zero and plays on if the last one sounded; the same source in
   * another engine goes on from its place, and so does one that comes back
   * with a new Session after a move or with another context. A shared Session
   * keeps its timeline. Returns how the source plays on, if it does, once it
   * has joined: no earlier than the start of the last one was asked for.
   */
  private startTimeline(source: object | undefined, player: AudioPlayer | undefined): {readonly when?: number} | undefined {
    const {ownedSession: session, sessionWatch: watch, timelineSource: last} = this;
    if (!session || !watch) return undefined;
    const {sounds, when} = watch, kept = this.keptPlace?.source === source ? this.keptPlace : undefined;
    // A document comes back a moment after its player.
    if (source || kept || !this.hasEditorSource()) this.keptPlace = undefined;
    if (source === last && !kept) return undefined;
    if (!source && !kept) {
      // What loads, or what the player has yet to apply, is still to come.
      if (this.requestedLoad || this.awaitsDocument) return undefined;
      // Without a source of its own the Session is that of its other members.
      if (!watch.empty) { this.timelineSource = undefined; return undefined; }
    }
    this.timelineSource = source;
    this.lent = undefined;
    // A player that has played to its end begins again.
    const own = player?.seconds ?? 0, start = kept?.seconds ?? (player && player.duration > 0 && own >= player.duration ? 0 : own);
    if (last === undefined) {
      // A first source joins the timeline as it is, or brings its place.
      if (start > 0 && watch.restsAt(0)) this.putSession(session, start);
      return undefined;
    }
    // A start still under way goes on with another source, but not without one.
    if (watch.restsAt(start) && (source || !watch.starting)) return undefined;
    this.putSession(session, start, true);
    return source && sounds ? {when} : undefined;
  }

  /** Put the own Session at `seconds`; `stop` ends what it plays or is about to. */
  private putSession(session: SessionTransport, seconds: number, stop = false): void {
    this.putting = true;
    try {
      if (stop) this.sessionCommand(session, (own) => own.stop());
      if (!stop || seconds > 0) this.sessionCommand(session, (own) => own.seek(seconds));
    } finally { this.putting = false; }
  }

  /** The chosen document has yet to be applied, and becomes the source then. */
  private get awaitsDocument(): boolean { return !!this.selectedEditor && !this.documentError; }

  /**
   * Put the own Session where a start begins. Its source may have played to
   * the end a moment before the Session notices, and a start would join it
   * there; and a start given while the next source loads is meant for that
   * one, unless the last one still sounds.
   */
  private cueStart(): void {
    const session = this.ownedSession, watch = this.sessionWatch, next = this.nextLoad;
    if (!session || !watch || !(watch.over || (next ? !watch.sounds : watch.idle))) return;
    const place = next && this.givenPlace?.load === next ? this.givenPlace.seconds : 0;
    if (next) {
      this.lent ??= {seconds: watch.place, plays: false};
      this.timelineSource = next;
      this.givenPlace = undefined;
    }
    this.putSession(session, place, true);
  }

  /**
   * Put the own Session where a seek is carried out: one that is over would
   * play on from there until it notices that. Returns whether nothing is left
   * to do, for the seek was given with the next source, or after the last one
   * was over, and is meant for the next one: the Session runs on until then.
   */
  private cueSeek(seconds: number): boolean {
    const session = this.ownedSession, watch = this.sessionWatch, next = this.nextLoad;
    if (!session || !watch) return false;
    if (watch.over || watch.idle && !next) this.putSession(session, 0, true);
    if (!next || next !== this.givenLoad && !watch.idle || !plays(session) || !(seconds >= 0 && seconds < Infinity)) return false;
    this.givenPlace = {load: next, seconds};
    return true;
  }

  /** The load whose source is to follow another one in the own Session, unless that has been given to it already. */
  private get nextLoad(): AbortController | undefined {
    const {loadController: load, timelineSource: last} = this;
    return load && !this.loadsSameSong && last !== undefined && last !== load ? load : undefined;
  }

  /** The URL that loads is that of the loaded clip, for another engine or format: the same song, which keeps its place. */
  private get loadsSameSong(): boolean { return this.clipOrigin === 'src' && this.loadingSrc === this.loadedSrc; }

  /** `load` has brought `clip`: what was told for the one is meant for the other. */
  private takeTimeline(load: AbortController, clip: AudioClip, sameSong = false): void {
    if (this.timelineSource === load || sameSong && this.timelineSource === this._clip) this.timelineSource = clip;
    if (this.givenPlace?.load === load) this.keptPlace = {source: clip, seconds: this.givenPlace.seconds};
    this.givenPlace = this.lent = undefined;
    // It has come to its end meanwhile, and would join there to end once more.
    if (sameSong && this.sessionWatch?.idle) this.putSession(this.ownedSession!, 0, true);
  }

  /**
   * The next source does not come. What the own Session was told for it goes
   * with it: the last one stands where it did before, and plays only if it was
   * about to. A start that waited for one that `failed` has failed with it.
   */
  private returnTimeline(lent: AudioPlayerElement['lent'], failed = false): void {
    const {moduleSource: last, ownedSession: session, sessionWatch: watch} = this;
    this.lent = undefined;
    if (!lent || !last || !session || !watch) return;
    this.timelineSource = last;
    const waits = !failed && watch.starting;
    if (waits || !watch.restsAt(lent.seconds)) this.putSession(session, lent.seconds, waits);
    if (waits && lent.plays) this.sessionCommand(session, () => watch.play(lent.when));
  }

  /** Note what the own Session is told, which its state alone does not show, and what of it is meant for the next source. */
  private followTimeline(event: SessionTransportEvent): void {
    const watch = this.sessionWatch!, {place, starting, when, stalled, idle} = watch, load = this.loadController;
    watch.hear(event);
    if (event.type === 'commit' || event.type === 'error') this.releaseFailedLoad();
    if (event.type === 'commit') this.scratch?.settled(event);
    if (event.type !== 'invalidate') return;
    const {command} = event, {type} = command;
    const scratched = type !== 'rate' && type !== 'loop' && this.scratch?.commanded(event);
    if (this.putting) return;
    if (type === 'stop') this.givenPlace = this.lent = undefined;
    if (type !== 'play' && type !== 'seek' || scratched || !load || !this.timelineSource || this.loadsSameSong) return;
    if (event.snapshot.paused && !stalled) {
      // The last source is silent and gives its Session to the next one.
      if (this.moduleSource) this.lent ??= {seconds: place, plays: starting, when};
      if (type === 'seek') { this.timelineSource = load; this.givenPlace = undefined; }
    } else if (type === 'seek' && (load === this.givenLoad || idle)) this.givenPlace = {load, seconds: command.position};
  }

  /** Remember where the source stands before its own Session goes, or before it leaves a shared one; the end is its start again. */
  private keepPlace(): void {
    this.scratch?.cancel();
    const {moduleSource: source, moduleSourcePlayer: player, loadController: load, sessionWatch: watch, lent} = this, own = this.ownedSession?.snapshot;
    // The source that loads takes what it was told along by itself.
    if (watch && load && source && this.timelineSource === load) this.givenPlace = {load, seconds: watch.place};
    this.lent = undefined;
    // Without a source it is that of the members, or of a `src` that loads: it
    // begins again, a load() input does not.
    if (!player || !source && (!this.aggregate || this.timelineSource && !this.loadingSrc)) return;
    const seconds = lent?.seconds ?? watch?.place ?? player.seconds;
    const end = own?.durationSeconds ?? (own && !(source && own.participantCount === 1) ? Infinity : player.duration);
    // The length of a stream is 0 until its file has begun to load.
    this.keptPlace = {source, seconds: end > 0 && seconds >= end ? 0 : seconds};
  }

  /** Hold the Session's start for the source that loads. */
  private holdPendingLoad(session: ModuleSession): SessionPendingSourceLease {
    return session.holdPendingSource({unlock: () => this.unlockPending()});
  }

  /** What loads may be played from its URL, by a media element that needs the press as well. */
  private unlockPending(): void {
    const context = this.usePress();
    if (this.requestedEngine !== 'buffer' && this.requestedEngine !== 'stretch') browserMediaAdapterFactory.unlock?.(context);
  }

  /** Called inside every play of the Session: the browser grants sound in the user's press only, not once everything has loaded. */
  private usePress(): AudioContext {
    this.startWatch.press();
    const context = this.moduleContext!.audio.prepare() as AudioContext;
    void resumeAudioContext(context).then(() => this.paint(), () => {});
    return context;
  }

  private async prepareModuleSource(player: AudioPlayer, context: ModuleContext, generation: number): Promise<void> {
    const length = player.durationSeconds;
    // Another entry that a queue selects meanwhile does not wait for the last one to load.
    const queue = player.transport?.onTrackChange ? player.transport : undefined;
    for (let changed = !!queue; changed;) {
      let release!: () => void;
      const selected = new Promise<boolean>((resolve) => { release = queue!.onTrackChange!(() => resolve(true)); });
      try { changed = await Promise.race([player.preload().then(() => false), selected]); } finally { release(); }
    }
    if (!queue) await player.preload();
    if (generation !== this.moduleGeneration || !this.isConnected) return;
    // A stream knows its length only once it can play.
    if (player.durationSeconds !== length) this.participant?.refresh();
    this.routeOutput(player, context);
  }

  private routeOutput(player: AudioPlayer, context: ModuleContext): void {
    const port = player.outputPort;
    if (!port) return;
    if (port.context && port.context !== context.audio.prepare()) throw new Error('A borrowed player must share the module AudioContext');
    // Route through the current scope: its destination can change in place.
    if (!this.moduleRoute?.lease.active) this.routeModule(this.moduleContext ?? context, port);
    notifyModuleChange(this);
  }

  private routeModule(context: ModuleContext, port: AudioOutputPort): void {
    const module = this.moduleHandle!;
    this.moduleRoute = {lease: routeModuleOutput(context, module, port), port, id: module.id};
  }

  /**
   * Adopt a provider's new default destination without rebuilding the engine
   * or its Session membership. An admitted route belongs to the provider's
   * desk and is unaffected; a default route is replaced in the same task.
   */
  private followProviderDestination(parent: ModuleContext): void {
    const current = this.moduleContext!;
    this.moduleContext = parent.derive({id: current.id, session: current.session ?? null, target: current.target ?? null,
      capabilities: parent.capabilities.with(AUDIO_PLAYER_OWNER, this)});
    const previous = this.moduleRoute;
    const port = this.moduleSourcePlayer?.peekOutputPort();
    if (!parent.admit && previous?.lease.active && port && this.moduleHandle) {
      this.moduleRoute = undefined;
      try {
        previous.lease.release();
        this.routeModule(this.moduleContext, port);
      } catch (error) { this.onPlayerError(error); }
    }
    notifyModuleContext(this);
  }

  /** Take the source out of its Session. `keepRoute` leaves its output where it goes, for the source that follows on it. */
  private detachModuleSource(keepRoute = false): void {
    this.engineChange?.end();
    this.scratch?.end();
    this.moduleGeneration++;
    this.endJoining();
    const queue = this.queueRelease;
    this.queueRelease = undefined;
    try { queue?.(); } catch (error) { this.onPlayerError(error); }
    const participant = this.participant;
    this.participant = undefined;
    if (participant) {
      this.retiringParticipants.add(participant);
      const engines = [this.moduleSourcePlayer, queue && this.moduleSource].filter((engine) => engine !== undefined);
      for (const engine of engines) settlingLeases.set(engine, participant);
      void participant.settled.then(() => {
        this.retiringParticipants.delete(participant);
        for (const engine of engines) if (settlingLeases.get(engine) === participant) settlingLeases.delete(engine);
      });
    }
    // A borrowed engine may fail to cancel. Keep its lease for a later retry,
    // while always withdrawing this scope's route and registration now.
    for (const lease of [...this.retiringParticipants]) {
      try { lease.release(); } catch (error) { this.onPlayerError(error); }
    }
    if (!keepRoute) {
      try { this.moduleRoute?.lease.release(); } catch (error) { this.onPlayerError(error); }
      this.moduleRoute = undefined;
    }
    try { this.registration?.release(); } catch (error) { this.onPlayerError(error); }
    this.registration = undefined;
    this.moduleHandle = undefined;
    this.moduleSource = undefined;
    this.moduleSourcePlayer = undefined;
  }

  private unmountModules(): void {
    this.keepPlace();
    this.detachModuleSource();
    const clean = (release: (() => void) | undefined) => {
      try { release?.(); } catch (error) { this.onPlayerError(error); }
    };
    for (const release of this.moduleReleases.splice(0).reverse()) clean(release);
    clean(this.releaseSessionObservation);
    this.releaseSessionObservation = undefined;
    clean(() => this.ownedSession?.dispose());
    this.ownedSession = this.sessionWatch = undefined;
    clean(() => this.moduleEnvironment?.dispose());
    this.moduleEnvironment = undefined;
    this.moduleContext = undefined;
    this.parentModuleContext = undefined;
    this.modular = false;
  }

  protected teardown(): void {
    this.unmountModules();
    this.editorGeneration++;
    this.releaseEditorDiscovery?.(); this.releaseEditorDiscovery = undefined;
    this.selectedEditor = undefined; this.documentError = undefined; this.documentFault = false; this.attachFailed = false; this.documentPreloadPending = false;
    // In its next place the player loads what it was loading, and tries again what has failed.
    const {loadingSrc, pendingLoadFailure: failed, givenPlace, interrupted} = this, src = loadingSrc ?? failed?.src;
    this.cancelLoad();
    this.interrupted = src === undefined ? interrupted : {src, seconds: failed ? 0 : givenPlace?.seconds ?? 0};
    this.cancelScheduledRender();
    this.releasePlayer();
    this.startWatch.stop();
    this.announcedWaiting = false;
    this.statusHandle?.destroy();
    this.statusHandle = undefined;
    this.statusHost?.remove();
    this.statusHost = undefined;
    this.transportHandle?.destroy();
    this.transportHandle = undefined;
    this.closeOwnedContext();
    this.announceSource();
    this.dispatch('playerchange', {player: this._player});
  }

  // --- loading ---

  private async loadFromSrc(src: string): Promise<void> {
    if (this.modular && !this.moduleContext) return;
    // Latest-wins: rapid src changes fire one load each; only the newest
    // generation may commit its clip (or report its failure).
    const {token, controller} = this.beginLoad(this.loadingSrc === src);
    this.loadingSrc = src;
    try {
      const format = this.getAttribute('format') || undefined;
      const streaming = this.requestedEngine === 'media';
      // A streaming load decodes nothing, so it must not mint a context the
      // media engine will never use.
      const context = streaming ? undefined : this.decodeContext();
      const clip = await loadClipFromUrl(src, {
        ...(format ? {format: format as never} : {}),
        ...(context ? {context} : {}),
        streaming,
        signal: controller.signal,
      });
      if (token !== this.loadToken) return; // superseded by a newer load
      const sameSong = this.loadsSameSong;
      this.takeTimeline(controller, clip, sameSong);
      this.loadController = null;
      this.loadingSrc = undefined;
      this._clip = clip;
      this.clipOrigin = 'src';
      this.loadedSrc = src;
      this.rebuildPlayer(false, sameSong);
      this.pendingLoadCommitted = true;
      this.resolvePendingLoad();
    } catch (err) {
      if (token !== this.loadToken) return; // a stale failure is not ours to report
      this.failLoad(err);
    }
  }

  /** The load has failed, and so does every start that waits for it. A source that stays has its Session back. */
  private failLoad(error: unknown): void {
    this.pendingLoadFailure = {error, src: this.loadingSrc};
    this.loadController = null;
    this.loadingSrc = undefined;
    this.pendingLoad?.reject(error);
    this.returnTimeline(this.lent, true);
    this.releaseFailedLoad();
    this._loadError = error instanceof Error ? error : new Error(String(error));
    this.updateLoadFeedback();
    this.onPlayerError(error);
  }

  /** A load that has failed does not hold up the source that stays, once the starts that waited for it are over: one more in the queue would play. */
  private releaseFailedLoad(): void {
    if (!this.pendingLoadFailure || !this.sourceStays || this.sessionWatch?.waits) return;
    this.pendingLoad?.release();
    this.pendingLoad = undefined;
  }

  /** Whether there is a source besides the one that loads, or has failed to. */
  private get sourceStays(): boolean { return this._clip !== undefined || this._player?.transport !== undefined; }

  /** Take the place of any load before. `again` says that this one brings the same source, in another format or for another engine. */
  private beginLoad(again = false): {token: number; controller: AbortController} {
    this.loadController?.abort();
    const controller = new AbortController();
    this.exchange(() => {
      // Its Session would run on with the next source to come, and never notice that the last one is over.
      if (this.sessionWatch?.over && !this.ownedSession!.clock.paused) this.putSession(this.ownedSession!, 0, true);
      // What the own Session is told while it has no source is meant for the one to come.
      if (this.ownedSession && (again ? this.timelineSource === this.requestedLoad : !this.timelineSource && !this.aggregate)) this.timelineSource = controller;
      this.givenPlace = again && this.givenPlace ? {...this.givenPlace, load: controller} : undefined;
      this.loadController = this.requestedLoad = controller;
      // Only a source that is new takes the commands of this turn.
      if (!again || this.givenLoad) this.givenLoad = controller;
      const session = this.moduleContext?.session, last = this.pendingLoad;
      this.pendingLoad = session && this.holdPendingLoad(session);
      last?.release();
    });
    setTimeout(() => { if (this.givenLoad === controller) this.givenLoad = undefined; });
    this.pendingLoadCommitted = false;
    this.pendingLoadFailure = undefined;
    this.loadingSrc = undefined;
    this._loadError = undefined;
    const token = ++this.loadToken;
    this.updateLoadFeedback();
    return {token, controller};
  }

  private cancelLoad(): void {
    // The source that stayed has its Session back. Without one, what that was
    // told was meant for a source that does not come.
    if (this.moduleSource && this.timelineSource === this.requestedLoad) this.timelineSource = this.moduleSource;
    this.requestedLoad = this.givenPlace = this.lent = this.interrupted = undefined;
    this.loadToken++;
    this.loadController?.abort();
    this.loadController = null;
    this.loadingSrc = undefined;
    this.pendingLoad?.release();
    this.pendingLoad = undefined;
    this.pendingLoadCommitted = false;
    this.pendingLoadFailure = undefined;
    this._loadError = undefined;
    this.updateLoadFeedback();
  }

  private resolvePendingLoad(): void {
    if (!this.pendingLoadCommitted || this.modular && !this.participant?.active) return;
    this.pendingLoad?.resolve();
    this.pendingLoad = undefined;
    this.requestedLoad = undefined;
    this.pendingLoadFailure = undefined;
  }

  private clearLoadedClip(): void {
    this._clip = undefined;
    this.clipOrigin = null;
    this.loadedSrc = undefined;
    if (!this.boundToDocument()) this._player?.setClip(undefined);
    this.announceSource();
  }

  // --- audio context ---

  /**
   * The context decoding runs on. Native `decodeAudioData` is the only path
   * decode.ts can take without a WASM peer, and it is reached solely by being
   * handed a context — without one, an mp3 the browser decodes natively
   * demanded a decoder package instead. A borrowed player's context is
   * preferred over minting a second one: a page is allowed only a handful.
   */
  private decodeContext(): BaseAudioContext | undefined {
    // A borrowed player decodes on its own context; the scope must share it.
    if (!this.ownsPlayer) {
      const borrowed = this.borrowedContext();
      if (borrowed) return borrowed;
    }
    if (this.modular) return this.moduleContext?.audio.prepare();
    return (
      this.suppliedContext ??
      this.ownedContext ??
      this.borrowedContext() ??
      this.ensureAudioContext()
    );
  }

  /**
   * An externally supplied player's context. It outlives this element, so it
   * is never closed here. Reading it builds that player's graph, which its
   * first play would do anyway.
   */
  private borrowedContext(): BaseAudioContext | undefined {
    if (!this._player || this.ownsPlayer) return undefined;
    try {
      return this._player.audioContext;
    } catch {
      return undefined; // disposed player, or no Web Audio at all
    }
  }

  /**
   * Share the page's context instead of letting this element mint its own.
   * Browsers cap contexts at roughly six, so a page with several elements
   * wants one — `<audio-mixer>` and `<audio-playlist>` take the same handle.
   * Assigning it rebuilds only a player this element owns.
   */
  set audioContext(context: AudioContext | undefined) {
    if (context === this.suppliedContext) return;
    this.suppliedContext = context;
    if (context) this.closeOwnedContext();
    // A Session root's own audio environment was made with the context the
    // element had when it connected: remount so the scope uses the supplied
    // one, as a borrowed player's context does. Otherwise preparation would
    // mint a second context the player's output cannot join.
    if (this.isConnected && context && !this.parentModuleContext && this.moduleEnvironment &&
      this.moduleEnvironment.peek() !== context) {
      super.disconnectedCallback();
      super.connectedCallback();
      return;
    }
    if (this.isConnected && this.ownsPlayer) this.rebuildPlayer(true);
  }

  get audioContext(): AudioContext | undefined {
    return this.suppliedContext ?? this.ownedContext ?? this.moduleContext?.audio.peek() as AudioContext | undefined;
  }

  /**
   * The context every player and decode gets: the one a host supplied, else
   * this element's own, created on first need — never at construction, where
   * there may be no Web Audio (SSR) and where a context created before a user
   * gesture would only sit suspended.
   */
  private ensureAudioContext(): AudioContext | undefined {
    if (this.modular) return this.moduleContext?.audio.prepare() as AudioContext | undefined;
    if (this.suppliedContext) return this.suppliedContext;
    if (this.ownedContext) return this.ownedContext;
    if (this._player) return this._player.audioContext;
    const AudioContextCtor = getAudioContextConstructor();
    if (!AudioContextCtor) return undefined; // SSR / Node: the WASM path still works
    try {
      this.ownedContext = new AudioContextCtor();
    } catch {
      // A browser that refuses another context costs the native decode path
      // (the WASM fall-back still runs), not the element.
      return undefined;
    }
    return this.ownedContext;
  }

  private closeOwnedContext(): void {
    const context = this.ownedContext;
    this.ownedContext = undefined;
    if (!context) return;
    try {
      // Already-closed contexts reject; a close failure must not block unmount.
      void context.close().catch(() => {});
    } catch {
      /* a context that never opened */
    }
  }

  // --- player wiring ---

  private get requestedEngine(): PlayerEngineKind {
    return (this.getAttribute('engine') as PlayerEngineKind | null) ?? 'auto';
  }

  /** Give the selected clip a player with the requested engine. `force` builds one for a new scope or context; `sameSong` says that the clip is the last one, loaded again. */
  private rebuildPlayer(force = false, sameSong = false): void {
    if (this.modular && !this.moduleContext) return;
    // Whatever was being prepared for the last clip and engine.
    this.engineChange?.end();
    const engine = this.requestedEngine;
    const last = this.ownsPlayer ? this._player : undefined;
    if (!force && this._player && !(last && (sameSong || engine !== this.playerEngine))) {
      const previousCommit = this.sourceCommit;
      this.sourceCommit = {clip: this._clip};
      try { if (!this.hasEditorSource()) this._player.setClip(this._clip); }
      finally { this.sourceCommit = previousCommit; }
      this.applyPreload();
      this.paint();
      this.notifyUI();
      this.announceSource();
      this.syncModuleSource();
      return;
    }
    const clip = this._clip;
    // An empty core is immediately connectable without allocating audio resources.
    const context = this.suppliedContext ?? this.ownedContext;
    const options: AudioPlayerOptions = {
      engine,
      mediaAdapterFactory: browserMediaAdapterFactory,
      ...(!this.modular && this.knobGiven('loop') ? {loop: this.loopSetting()} : {}),
      ...(this.hasAttribute('preserves-pitch') ? {preservesPitch: boolAttr(this, 'preserves-pitch')} : {}),
      ...(this.knobGiven('volume') ? {volume: this.volume} : {}),
      ...(!this.modular && this.knobGiven('rate') ? {rate: this.rate} : {}),
      ...(this.knobGiven('pan') ? {pan: this.pan} : {}),
      ...(context ? {audioContext: context} : {}),
      ...(this.modular && this.moduleContext ? {moduleContext: this.moduleContext} : {}),
      ...(this._effect ? {effect: this._effect} : {}),
    };
    const player = this.createPlayer(clip, options);
    if (last && !force) {
      const member = this.participant?.active === true && this.moduleSourcePlayer === last && this.moduleSource === last.clip;
      const session = member ? this.moduleContext?.session : undefined;
      const sounds = !!session && !last.transport && clip !== undefined && (clip === last.clip || sameSong)
        && (playsIn(session, last) || last.scratching || this.sessionWatch?.over && !session.clock.paused);
      if (player.succeed(last, sounds) && sounds) { this.changeEngine(last, player, engine); return; }
    }
    this.exchange(() => {
      this.releasePlayer(!force);
      this.installPlayer(player, engine);
    });
  }

  /** Make `player` this element's own. One that has taken over from the last engine brings its membership of the Session. */
  private installPlayer(player: AudioPlayer, engine: PlayerEngineKind, membership?: SessionParticipantLease): void {
    this._player = player;
    this.playerEngine = engine;
    this.ownsPlayer = true;
    if (membership) {
      this.participant = membership;
      this.moduleSource = player.clip;
      this.moduleSourcePlayer = player;
      this.publishModule(player, this.moduleContext!, this.moduleGeneration);
    }
    this.attachPlayer();
    if (this.selectedEditor && !this.documentError) this.attachDocument(this.selectedEditor);
    this.announceSource();
    this.dispatch('playerchange', {player: this._player});
    this.syncModuleSource();
    if (!membership) return;
    notifyModuleChange(this);
    notifyModuleContext(this);
    this.notifyUI();
  }

  /** Let `last` sound until the next engine can take over from it, where the Session is by then. */
  private changeEngine(last: AudioPlayer, next: AudioPlayer, engine: PlayerEngineKind): void {
    this.engineChange = new EngineChange(last, next, {
      session: this.moduleContext!.session!,
      membership: () => this.participant,
      join: () => {
        const membership = this.participant;
        this.participant = undefined;
        this.joinSession(next, next.clip, undefined, this.moduleContext!, this.moduleGeneration);
        const joined = this.participant;
        this.participant = membership;
        return joined;
      },
      adopt: (membership) => {
        this._clip = next.clip;
        this.installPlayer(next, engine, membership);
        if (this._player === next) this.dispatch('loaded', {duration: next.duration});
      },
      failed: (error) => {
        if (this.timelineSource === next.clip) this.timelineSource = last.clip;
        this._clip = last.clip;
        if (error !== undefined) this.onPlayerError(error);
      },
      ended: () => { this.engineChange = undefined; },
      report: (error) => this.onPlayerError(error),
    });
  }

  private attachPlayer(): void {
    const player = this._player;
    if (!player) return;
    // Never subscribe twice: a property assignment can wire the same player
    // before the mount pass reaches it.
    this.releaseListeners();
    this.selectedTransport = player.transport;
    this.offFns.push(player.on('documentstatechange', (detail) => {
      if (this._player !== player) return;
      if (!this.documentError) this.setAttribute('data-editor-state', detail.status);
      this.followDocument(detail);
      this.dispatch('documentstatechange', this.documentBinding); this.notifyUI();
      // Sequence preload needs applied content, so it waits for the attachment's first ready revision.
      if (this._player === player && detail.status === 'ready' && this.documentPreloadPending) { this.documentPreloadPending = false; this.applyPreload(); }
    }));
    this.offFns.push(player.on('sourcechange', () => {
      if (this._player !== player) return;
      const transport = player.transport;
      const internalCommit = this.sourceCommit !== undefined &&
        this.sourceCommit.clip === player.clip && transport === undefined;
      // A companion can select directly through the Headless owner. That
      // explicit choice supersedes any older browser fetch/decode. Automatic
      // track changes within the same queue do not cancel a newer user load.
      if (!internalCommit && (transport !== this.selectedTransport || !transport)) {
        this.cancelLoad();
        this.clipOrigin = player.clip ? 'property' : null;
        this.loadedSrc = undefined;
      }
      const ownsSourceAgain = this.ownsPlayer && this.selectedTransport !== undefined && transport === undefined;
      this.selectedTransport = transport;
      this._clip = player.clip;
      // An engine change during a URL load or borrowed transport waits
      // for the next owned source, even if an explicit clip wins the race.
      if (this.ownsPlayer && !transport && !this.hasEditorSource() && this.playerEngine !== this.requestedEngine) {
        this.rebuildPlayer();
        return;
      }
      // A recipe assigned while the owned facade drove a borrowed group
      // belongs to the clip insert it owns again now.
      if (ownsSourceAgain) {
        try { player.setEffect(this._effect); } catch (error) { this.onPlayerError(error); }
      }
      this.announceSource();
      this.syncModuleSource();
      this.paint();
      this.notifyUI();
    }));
    this.sourcePlaying = this.announcedPlaying = player.playing;
    this.offFns.push(player.on('statechange', ({playing}) => {
      if (playing) this.roundEnd = undefined;
      this.sourcePlaying = playing || this.roundEnd !== undefined;
      this.followPlayback();
      this.notifyUI();
    }));
    this.offFns.push(player.on('loadstatechange', () => {
      if (this._player === player) this.updateLoadFeedback();
    }));
    // A player attached while this element prepares a source learns it now.
    this.syncPreparation();
    this.offFns.push(
      player.on('timeupdate', (d) => {
        this.followPlayback();
        // `playing` as `<score-player>`'s timeupdate carries it (DEC-159).
        this.dispatch('timeupdate', {...d, playing: this.playing});
        this.notifyUI();
        this.scheduleRender();
      }),
    );
    this.offFns.push(
      player.on('end', (clip) => {
        // The length of a stream is certain only now. A loop of the whole goes by it, and brings it back at once or in a moment.
        const loop = this.moduleLoopKey;
        this.roundEnd = clip;
        if (clip && this.setsSession('loop') && this.knobGiven('loop')) this.applyModuleLoop();
        if (!clip || !this.comesRound && this.moduleLoopKey === loop) this.endSource(clip);
      }),
    );
    this.offFns.push(player.on('regionenter', (r: Region) => this.dispatch('regionenter', r)));
    this.offFns.push(player.on('regionleave', (r: Region) => this.dispatch('regionleave', r)));
    this.offFns.push(player.on('beat', (b) => this.dispatch('beat', b)));
    this.offFns.push(
      player.on('load', (info) => {
        this.dispatch('loaded', info);
        this.paint();
      }),
    );
    this.offFns.push(player.on('error', (err) => {
      this.queueFailed ||= !!player.transport?.onTrackChange;
      this.participant?.refresh();
      this.followPlayback();
      this.onPlayerError(err);
    }));
    this.applyPreload();
    this.paint();
  }

  /**
   * A revision pauses what plays it (DEC-053), and that is the Session the
   * document is a member of (DEC-086). Its new length counts there from then on.
   */
  private followDocument({status, applied}: AudioDocumentPlaybackBinding): void {
    const session = this.moduleContext?.session;
    if (!session || !this.participant?.active) return;
    if (status === 'ready') this.participant.refresh();
    // Without an applied revision nothing fell silent: a first document, or another one, is still on its way.
    else if (applied && plays(session)) this.sessionCommand(session, (member) => member.pause());
  }

  private releaseListeners(): void {
    for (const off of this.offFns) off();
    this.offFns = [];
  }

  private releasePlayer(keepRoute = false): void {
    if (this.modular) this.detachModuleSource(keepRoute);
    this.releaseListeners();
    if (this.ownsPlayer) {
      this._player?.dispose();
      this._player = undefined;
    }
    this.ownsPlayer = false;
    this.sourcePlaying = this.announcedPlaying = false;
    this.roundEnd = undefined;
  }

  // --- attribute reconciliation ---

  /**
   * Reconcile the source with the `src` attribute. attributeChangedCallback
   * ignores changes made while disconnected, so mounting has to notice both a
   * src that changed and one that was removed.
   */
  private applySource(): void {
    if (this.modular && !this.moduleContext) return;
    if (this.hasEditorSource()) return;
    const src = this.getAttribute('src'), {interrupted} = this;
    this.interrupted = undefined;
    if (src) {
      if (this.loadController && this.loadingSrc === src) return;
      const stale = interrupted || this.clipOrigin === 'src' && this.loadedSrc !== src;
      if (stale || (!this._clip && !this._player?.transport)) {
        void this.loadFromSrc(src);
        if (interrupted?.src === src && interrupted.seconds && this.loadController) this.givenPlace = {load: this.loadController, seconds: interrupted.seconds};
        return;
      }
    } else if (this.clipOrigin === 'src') {
      this.cancelLoad();
      this.clearLoadedClip();
    }
    if (!this._player) this.rebuildPlayer();
    else this.attachPlayer();
  }

  /**
   * The one reconciliation pass over the live knobs. Nothing else replays a
   * change made while disconnected, and a borrowed player never saw the
   * constructor options an owned one gets.
   */
  private applyAttributes(): void {
    this.applyControls();
    // A present attribute wins; an absent one leaves a borrowed player's own
    // value alone. Session state is applied when the Session is bound rather
    // than on every player reconciliation.
    for (const name of LIVE_ATTRIBUTES) {
      if (!this.setsSession(name) && this.knobGiven(name)) this.applyPlayerAttribute(name);
    }
  }

  /** Rate and loop are Session state. A borrowed mix keeps its own of both, and a queue, whose entries are a pass each, its own loop. */
  private setsSession(name: string): boolean {
    const transport = this.borrowedGroup;
    return name === 'rate' ? !transport || !!transport.onTrackChange : name === 'loop' && !transport;
  }

  /** One live knob, applied to whatever player is current — owned or borrowed. */
  private applyPlayerAttribute(name: string): void {
    if (this.setsSession(name)) {
      if (name === 'rate') this.applyModuleRate(); else this.applyModuleLoop(true);
      return;
    }
    // The player with the next engine is told as well while it is prepared.
    for (const player of new Set([this._player, this.engineChange?.next])) {
      if (!player) continue;
      try {
        if (name === 'volume') player.setVolume(this.volume);
        else if (name === 'rate') player.setRate(this.rate);
        else if (name === 'pan') player.setPan(this.pan);
        else if (name === 'loop') player.setLoop(this.loopSetting());
        else if (name === 'preserves-pitch') player.setPreservesPitch(this.hasAttribute(name) ? boolAttr(this, name) : undefined);
      } catch (error) {
        this.onPlayerError(error);
      }
    }
  }

  /** Whether a live setting is given at all: by a property, the volume control or the attribute. */
  private knobGiven(name: string): boolean {
    return (isKnob(name) && this.knobValues[name] !== undefined) || this.hasAttribute(name);
  }

  /** The loop as set: a property's on/off, else the attribute's whole-clip or region loop. */
  private loopSetting(): boolean | {start: number; end: number} {
    return this.knobValues.loop ?? parseLoopAttr(this.getAttribute('loop'));
  }

  /** Set a live setting and apply it now; `pin` is a property's set, which the attribute no longer overrides. */
  private setKnob<K extends Knob>(name: K, value: NonNullable<KnobValues[K]>, pin: boolean): void {
    this.knobValues[name] = value;
    if (pin) this.pinnedKnobs.add(name);
    if (this.isConnected && this.mounted) this.applyPlayerAttribute(name);
    this.notifyUI();
  }

  private applyModuleRate(): void {
    this.sessionCommand(this.ownedSession, (session) => session.setRate(this.rate));
  }

  /** Give the own Session the loop as set. One that is just now `given` as none ends also what the page set on the Session itself. */
  private applyModuleLoop(given = false): void {
    const session = this.ownedSession;
    if (!session) return;
    const loop = this.setsSession('loop') && this.loopSetting();
    const duration = session.snapshot.durationSeconds;
    if (loop === true && !(duration !== null && Number.isFinite(duration) && duration > 0)) return;
    const region = !loop ? null : loop === true
      ? {startSeconds: 0, endSeconds: duration!}
      : {startSeconds: loop.start, endSeconds: loop.end};
    const key = JSON.stringify(region);
    // A region outside the known source is rejected, once, and the accepted
    // loop kept, unless that one was the last source's and lies outside too.
    if (region && duration !== null && Number.isFinite(duration) &&
      (region.startSeconds < 0 || region.endSeconds > duration || region.endSeconds <= region.startSeconds)) {
      const rejection = `Loop ${region.startSeconds}–${region.endSeconds} s lies outside the ${duration} s source.`;
      if (this.loopRejection === rejection) return;
      this.loopRejection = rejection;
      if ((session.snapshot.loop?.endSeconds ?? 0) > duration) {
        this.moduleLoopKey = 'null';
        this.sessionCommand(session, (owned) => owned.setLoop(null));
      }
      this.onPlayerError(new RangeError(rejection));
      return;
    }
    this.loopRejection = undefined;
    if (this.moduleLoopKey === key && (region || !given || !session.snapshot.loop)) return;
    this.moduleLoopKey = key;
    this.sessionCommand(session, (owned) => owned.setLoop(region));
  }

  /**
   * `controls` gates visibility only: the transport stays mounted and
   * subscribed, so hiding it costs neither the playhead nor a re-subscription.
   * It is reflected as a host attribute the shadow stylesheet keys on.
   *
   * The default is VISIBLE, unlike `<audio controls>`. This element exists to
   * be a transport, so an absent attribute cannot mean "no UI" without
   * silently blanking every tag already on a page; `controls="false"` is the
   * documented opt-out, and it is what the attribute has always meant here.
   */
  private applyControls(): void {
    // Without a mounted transport there is nothing to show or hide (SSR, or a
    // DOM-free lifecycle harness).
    if (!this.transportHandle) return;
    // The words both families' players read (DEC-159): `show`, `hide` or a false word, else `auto`.
    const controls = playerControlsAttr(this);
    const visible = this.modular
      ? controls === 'show' || (controls !== 'hide' && (!this.parentModuleContext?.session || this.getAttribute('session') === 'local'))
      : controls !== 'hide';
    if (visible) this.removeAttribute('data-controls');
    else this.setAttribute('data-controls', 'hidden');
  }

  /**
   * Preload warms the whole first-play path — context (created suspended; the
   * first play resumes it), graph and the decoded buffer or the media element
   * — on mount, so the first play does not hitch and companions such as a
   * meter or an analyser bind before it (DEC-069). It is on by default;
   * `preload="none"` (like the other false spellings) opts out, as on <audio>.
   * A page without Web Audio skips the default preload.
   */
  private applyPreload(): void {
    const raw = this.getAttribute('preload');
    if (raw !== null && (raw.trim().toLowerCase() === 'none' || !boolAttr(this, 'preload'))) return;
    if (raw === null) { this.scheduleDefaultPreload(); return; }
    this.runPreload();
  }

  /**
   * The default preload waits one microtask, so a context, clip or player
   * assigned in the same script that connected the element is the one it
   * prepares — it never mints a context of its own first.
   */
  private scheduleDefaultPreload(): void {
    if (this.defaultPreloadQueued) return;
    this.defaultPreloadQueued = true;
    queueMicrotask(() => {
      this.defaultPreloadQueued = false;
      if (!this.isConnected || this.getAttribute('preload') !== null) return;
      if (!this.suppliedContext && !getAudioContextConstructor()) return;
      this.runPreload();
    });
  }

  private runPreload(): void {
    // A blocked editor binding preloads after its first applied revision instead.
    if (this.documentError) return;
    const preloaded = this.preload(), borrows = this.sessionDriven && !this.ownedSession;
    // A Session prepares every member, and each Element tells what its own source meets. What a member that only
    // borrows the Session hears of here may be another one's.
    void preloaded.catch((error: unknown) => { if (!borrows) this.onPlayerError(error); });
  }

  // --- rendering ---

  private scheduleRender(): void {
    if (this.rafScheduled) return;
    this.rafScheduled = true;
    const run = () => {
      this.rafScheduled = false;
      this.renderRafId = null;
      if (!this.isConnected) return;
      this.paint();
      if (this.modular && this.playing && this.getAttribute('data-controls') !== 'hidden' && typeof requestAnimationFrame !== 'undefined') this.scheduleRender();
    };
    if (typeof requestAnimationFrame !== 'undefined') this.renderRafId = requestAnimationFrame(run);
    else run();
  }

  private cancelScheduledRender(): void {
    if (this.renderRafId != null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this.renderRafId);
    this.renderRafId = null;
    this.rafScheduled = false;
  }

  /**
   * Mount the transport once per connected lifetime. Everything an attribute
   * can change afterwards is a repaint or a host-attribute toggle, so no
   * attribute costs the presenter its listeners or its drag state.
   */
  private render(): void {
    if (!this.root) return;
    if (!this.root.ownerDocument) return;
    this.statusHandle?.destroy();
    this.statusHost?.remove();
    this.transportHandle?.destroy();
    this.transportHandle = this.mountTransportUI(this.root);
    this.applyChrome();
    this.statusHost = this.root.ownerDocument.createElement('div');
    this.statusHost.className = 'audio-player-status-host';
    this.statusHost.setAttribute('part', 'audio-player-status');
    this.transportHandle.element.append(this.statusHost);
    this.statusHandle = mountStatus(this.statusHost, {snapshot: () => this.loadFeedback()}, {
      classNames: {root: 'wui-status--embedded'},
      parts: {root: 'status', message: 'status-message', indicator: 'status-indicator'},
      onError: (error) => this.onPlayerError(error),
    });
    this.updateLoadFeedback();
    this.appendCompatibilityStyle();
    if (this.modular && !this.root.querySelector('slot')) this.root.append(this.ownerDocument.createElement('slot'));
    this.applyControls();
  }

  /** Show the clock and the volume control the attributes ask for, in place (DEC-159). */
  private applyChrome(): void {
    try {
      this.transportHandle?.setChrome?.({time: timeControlAttr(this), volume: volumeControlAttr(this)});
    } catch (error) {
      this.onPlayerError(error);
    }
  }

  private paint(): void {
    this.transportHandle?.update();
    this.updateLoadFeedback();
  }

  /** Whether a loop of the Session has a part of a stream in it, and takes it back before or after it has ended. */
  private get comesRound(): boolean {
    const loop = this._player?.transport || !this.participant?.active || !this.sessionDriven ? null : this.moduleContext?.session?.snapshot.loop;
    return !!loop && loop.startSeconds < (this.knownLength ?? Infinity);
  }

  private endSource(clip?: AudioClip): void {
    const {_player: player} = this, length = player?.durationSeconds;
    this.roundEnd = undefined;
    this.sourcePlaying = false;
    // The Session learns it first, so that a listener finds it over as well.
    this.queueEnd = length && Number.isFinite(length) ? length : this.moduleContext?.session?.position ?? 0;
    this.sessionWatch?.end(player?.duration ?? 0);
    this.participant?.refresh();
    this.followPlayback();
    this.dispatch('end', clip);
    this.notifyUI();
  }

  /** Let another source or engine take the place of the last one. A start that waits goes on with it, and has not ended in between. */
  private exchange(change: () => void): void {
    const outer = this.exchanging;
    this.exchanging = true;
    try { change(); } finally {
      this.exchanging = outer;
      this.followPlayback();
    }
  }

  /** Tell and show what has changed: whether it plays, and whether it waits. */
  private followPlayback(): void {
    if (!this.exchanging) {
      const {waiting} = this;
      this.startWatch.follow();
      if (waiting !== this.announcedWaiting) {
        this.announcedWaiting = waiting;
        this.updateLoadFeedback();
        this.dispatch('waitingchange', {waiting});
      }
    }
    // Its own source sounds, and the Session it plays in moves.
    const playing = this.sourcePlaying && this.playing;
    if (playing !== this.announcedPlaying) {
      this.announcedPlaying = playing;
      this.dispatch('statechange', {playing});
    }
  }

  private loadFeedback(): StatusState {
    if (this.loading) return {kind: 'loading', message: 'Loading audio'};
    if (this.startWatch.busy) return {kind: 'loading', message: this._player?.waiting ? 'Loading audio' : 'Preparing audio'};
    if (this.loadError) return {kind: 'error', message: this.loadError.message};
    return this.clip || this._player?.transport
      ? {kind: 'ready'}
      : {kind: 'waiting', message: 'Waiting for an audio source'};
  }

  private updateLoadFeedback(): void {
    this.syncPreparation();
    const loading = this.loading;
    const error = this.loadError;
    if (loading || this.startWatch.busy) this.setAttribute('aria-busy', 'true');
    else this.removeAttribute('aria-busy');
    if (loading !== this.announcedLoading || error !== this.announcedLoadError) {
      this.announcedLoading = loading;
      this.announcedLoadError = error;
      this.dispatch('loadstatechange', {loading, error});
    }
    if (!this.statusHost) return;
    const state = this.loadFeedback();
    this.statusHost.hidden = state.kind === 'ready';
    this.statusHost.dataset.kind = state.kind;
    this.statusHandle?.update();
  }

  /**
   * Hand the player what this element prepares itself — its own `src` or
   * `load()` and a caller's `loading` attribute — so the player's `source`
   * port publishes the loading and the failure while the old clip stays
   * selected (DEC-171). The committed clip ends it.
   */
  private syncPreparation(): void {
    const loading = boolAttr(this, 'loading', false) || this.loadController !== null;
    const error = this._loadError;
    try { this._player?.setPreparation(loading || error ? {loading, ...(error ? {error} : {})} : undefined); }
    catch (failure) { this.onPlayerError(failure); }
  }

  /**
   * A seek the element's own transport performed, announced for hosts that
   * mirror the playhead (a bound <audio-view>, an analytics listener).
   */
  private commitUserSeek(fraction: number): void {
    this.assertSourceAvailable();
    const player = this._player;
    if (!player) return;
    this.seekFraction(fraction);
    this.notifyUI();
    const seconds = this.seconds;
    const region = this.regionAt(seconds);
    const detail: AudioPlayerSeekDetail = {
      seconds,
      ...(region ? {region} : {}),
      progress: fraction,
    };
    this.dispatch('seek', detail);
  }

  /** The region the playhead landed in, matching <audio-view>'s seek detail. */
  private regionAt(seconds: number): Region | undefined {
    for (const region of this.clip?.regions ?? []) {
      const end = region.endSeconds ?? region.startSeconds;
      if (seconds >= region.startSeconds && seconds <= end) return region;
    }
    return undefined;
  }

  private announceSource(): void {
    const clip = this.clip;
    const player = this._player;
    const nativeRevision = player?.source.revision ?? -1;
    if (clip === this.announcedClip && player === this.announcedPlayer && nativeRevision === this.announcedNativeRevision) return;
    this.announcedNativeRevision = nativeRevision;
    // Commit before notifying: a listener can select a newer source immediately.
    this.announcedClip = clip;
    this.announcedPlayer = player;
    this.sourceRevision++;
    const detail: AudioPlayerElementSourceDetail = this.source;
    this.dispatch('sourcechange', detail);
  }

  private notifyUI(): void {
    for (const notify of this.uiSubscribers) notify();
  }

  /**
   * Re-append the ONE compatibility style node — the presenter's destroy()
   * removes only its own nodes, so a per-render style would accumulate.
   */
  private appendCompatibilityStyle(): void {
    if (!this.root?.ownerDocument) return;
    if (!this.compatibilityStyle) {
      this.compatibilityStyle = this.root.ownerDocument.createElement('style');
      this.compatibilityStyle.textContent =
        // The strip paints itself from its own stylesheet; the host's box and its visibility are this element's.
        ':host{display:block;box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:100%}:host([hidden]){display:none}' +
        ':host([data-controls="hidden"]) .wap-strip{display:none}' +
        ':where(.audio-player-status-host){flex:0 0 auto;inline-size:var(--wm-status-indicator-size,1.25rem);min-inline-size:0;max-inline-size:100%}' +
        ':where(.audio-player-status-host[data-kind="error"]){flex-basis:100%;inline-size:auto}';
    }
    this.root.append(this.compatibilityStyle);
  }

  private dispatch(type: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(`webaudio:${type}`, {detail, bubbles: true, composed: true}));
  }
}

/** Register `<audio-player>` (or a custom tag). Idempotent, SSR-safe. */
export function defineAudioPlayerElement(tag = 'audio-player'): void {
  defineOnce(tag, AudioPlayerElement);
}
