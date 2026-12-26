import {resumeAudioContext} from '@webmusic/kernel/audio-context';
import {adoptHostRule, observeElementSource, playerControlsAttr, timeControlAttr, volumeControlAttr, type ElementSourceResolution} from '@webmusic/kernel/element';
import {isScoreDocumentSource, ScoreDocumentApplicationError, noteMidi, noteOnsetSeconds,
  type Note, type Score, type ScoreDocumentSource, type ScoreDocumentRevision,
  type ScoreDocumentApplicationResult, type ScoreDocumentPlaybackBinding,
  type ScorePlaybackReadiness, type ScorePlaybackSource, SCORE_PLAYBACK_OWNER} from '../../core';
import {PlaybackPublisher} from '../headless/playback-source';
// Type-only: the four-format parser stack (and its XML / zip / MIDI / ABC
// dependencies) is pulled in on demand from resolveScore(), the way every
// other consumer in the package reaches io. A value import here would land
// the whole thing in the /play/element, /play/auto and minified /play/global
// graphs for every caller, including those that only ever set `.score`.
import type {ScoreFormat} from '../../io/load';
import type {HeadlessSynth} from '../headless/audio-contracts';
import type {PlayerController} from '../headless/controller';
import {createSoundfontSynth} from '../headless/soundfont-synth';
import {
  mountControllerPlayer,
  mountPresetPlayer,
  mountRackPlayer,
  type ControllerPlayerOptions,
  type PresetPlayerHandle,
  type PresetPlayerOptions,
  type RackPlayerOptions,
  type TimeControl,
  type VolumeControl,
} from './internal/preset-player';
import type {Rack} from '../headless/rack';
import type {Effect} from '../headless/effects';
import {boolAttr, defineOnce, numAttr, WebMusicElement, upgradeProperties} from './internal/base';
import {RACK_SHARE_EVENT, holdsRackDesk, isRackDesk} from './internal/rack-part';
import {observeModuleContext, provideModuleContext, notifyModuleContext, notifyModuleChange} from '@webmusic/kernel/element';
import {ModuleAudioEnvironment, ModuleContext, moduleScopeChange, type ModuleHandle} from '@webmusic/kernel/module';
import {SessionTransport, type ModuleSession} from '@webmusic/kernel/session';
import {audioAvailable, keepSessionPreloaded, preloadEnabled} from './internal/session-preload';
import {ScorePlayerModule} from '../headless/score-module';
import {ScorePlayer} from '../headless/score-player';
import {mountModuleTransport, setModuleTransportVisibility} from './internal/module-transport';
import {mountPlayerStrip} from './internal/player-strip';
import {createModuleSoundfont} from './internal/lazy-module-soundfont';

let nextElementModuleId = 0;
import {mountStatus, mountStatusOver, type StatusHandle, type StatusKind} from '@webmusic/ui/status';
import {SCORE_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

/**
 * Detail payload for the DOM events a `<score-player>` dispatches. View
 * elements (e.g. `<simple-staff>`) listen for these to highlight the active
 * note, so the contract is a plain object — no cross-package import coupling.
 */
export interface ScorePlayerNoteEventDetail {
  /** MIDI note number. */
  midi: number;
  /** Onset of the note in seconds (matches the visualizer note's startTime). */
  startTime: number;
}

/**
 * Detail payload for the `webscore:timeupdate` DOM event.
 *
 * The element deliberately reports both score and transport coordinates: score
 * consumers (such as analyzers) need nominal timing, while progress controls
 * need the rate-scaled transport clock. New listeners should use the explicit
 * fields rather than the compatibility aliases.
 */
export interface ScorePlayerTimeUpdateEventDetail {
  /** Position on the unscaled score timeline, in nominal score seconds. */
  nominalSeconds: number;
  /** Position on the current rate-scaled transport timeline, in real seconds. */
  transportSeconds: number;
  /** Total current rate-scaled transport duration, in real seconds. */
  transportDurationSeconds: number;
  /** `transportSeconds / transportDurationSeconds`, clamped to `[0, 1]`. */
  progress: number;
  /** Actual current playback rate. */
  rate?: number;
  /** Whether the mounted score engine is playing. */
  playing?: boolean;
  /**
   * @deprecated Compatibility alias for `nominalSeconds`. It must not be
   * combined with `duration`, which is in the transport domain.
   */
  seconds: number;
  /** @deprecated Compatibility alias for `transportDurationSeconds`. */
  duration: number;
}

const EMPTY_DOCUMENT_BINDING: ScoreDocumentPlaybackBinding = Object.freeze({status: 'empty', attempt: 0, documentCoordinates: false});

/** Snapshot of the native single-score engine; borrowed Rack/controller modes omit it. */
export interface ScorePlayerPlaybackSnapshot extends ScorePlayerTimeUpdateEventDetail {
  rate: number;
  playing: boolean;
  /** Held occurrences, including equal pitches from different score notes. */
  activeNotes: ReadonlyArray<ScorePlayerNoteEventDetail>;
}

/**
 * `<score-player>` — a self-contained transport widget.
 *
 * ```html
 * <score-player src="/midi/Arabesque%20No.1.mid"></score-player>
 * <score-player src="/mxl/Arabesque%20No.1.mxl" format="mxl"></score-player>
 * <score-player src="/midi/Arabesque%20No.1.mid" sound-font="https://cdn/{midi}.mp3"></score-player>
 * <score-player src="/midi/Arabesque%20No.1.mid" volume="0.5" rate="0.8" pan="-1" loop></score-player>
 * ```
 *
 * `volume` / `rate` / `pan` / `loop` apply live, without rebuilding the player.
 * Each one is seeded from its attribute until the matching property is
 * assigned; from then on the property wins and the attribute is ignored.
 *
 * `time-control` sets the clock — `full` for `elapsed / total`, the default,
 * `simple` for the elapsed time alone, `off` for none — and `volume-control`
 * adds a volume control as either a `fader` or a `knob` (default `off`). Both
 * change in place and read the same words as `<audio-player>` (DEC-159);
 * `volume-control` needs the element's own engine, so it is inert in `.rack`
 * and `.controller` mode.
 *
 * All scheduling and audio run through this package's `ScorePlayer` engine (via
 * `mountPresetPlayer`); this element only loads the score and reflects
 * attributes. A `Score` can also be assigned directly via the `.score` property.
 *
 * The same chrome can also drive playback the element does not own: assign a
 * Headless {@link PlayerController} to `.controller` and the element renders
 * play/seek bound to it — no score is loaded and the caller keeps the
 * controller (and its player) alive.
 */
export class ScorePlayerElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_PLAY_STYLE_CONTRACTS['score-player'];
  static get observedAttributes(): string[] {
    return [
      'src',
      'format',
      'loading',
      'sound-font',
      'volume',
      'rate',
      'pan',
      'loop',
      'time-control',
      'volume-control',
      'session',
      'preload',
      'controls',
    ];
  }

  private handle?: PresetPlayerHandle;
  private status?: StatusHandle;
  private preparationStatus?: StatusHandle;
  private explicitScore?: Score;
  private explicitEditor?: ScoreDocumentSource;
  private selectedEditor?: ScoreDocumentSource;
  private editorResolution?: ElementSourceResolution<ScoreDocumentSource>;
  private stopEditorDiscovery?: () => void;
  private editorGeneration = 0;
  private mountedDocument = false;
  private documentBlocked?: Error;
  /** A blocked declaration is an error (conflict, invalid, ambiguous) rather than a pending editor. */
  private documentFault = false;
  private documentStateKey = '';
  private renderPending: Promise<void> = Promise.resolve();
  private mountedScore?: Score;
  private readonly activeNotes = new Map<Note, ScorePlayerNoteEventDetail>();
  private explicitRack?: Rack;
  private externalController?: PlayerController;
  private explicitSound?: HeadlessSynth;
  private explicitEffect?: Effect;
  private explicitContext?: AudioContext;
  private explicitDestination?: AudioNode;
  private rateValue = 1;
  private volumeValue = 1;
  /** The rack announced by a `<score-rack-control>` written inside this element. */
  private composedRack?: Rack;
  private rackObserver?: MutationObserver;
  /** Where a rack transport is mounted, so it cannot replace the desk below it. */
  private rackHost?: HTMLElement;
  private panValue = 0;
  private loopOn = false;
  // Assigning one of the four live knobs as a property pins it: the attribute
  // seeds the value declaratively, but an imperative set is the caller's final
  // word and a later attribute change must not silently undo it. This is the
  // rule `sound-font` already follows for `.sound`.
  private pinnedRate = false;
  private pinnedVolume = false;
  private pinnedPan = false;
  private pinnedLoop = false;
  private loadToken = 0;
  private renderRequest = 0;
  private loadController?: AbortController;
  // Sound-font synth cache: one AudioContext per element, reused across renders
  // instead of leaking a fresh context every attribute change.
  private ownedContext?: AudioContext;
  private ownedScope?: ModuleAudioEnvironment;
  /** The Session transport of a source-free aggregate root, when that is what is mounted. */
  private aggregateHandle?: PresetPlayerHandle;
  private ownedSynth?: HeadlessSynth;
  private ownedSynthContext?: AudioContext;
  private ownedTemplate?: string;
  private playbackReadiness: ScorePlaybackReadiness = 'empty';
  private sourceRevision = 0;
  private playbackError?: unknown;
  private readonly moduleId = `score-player-module-${++nextElementModuleId}`;
  private moduleContext?: ModuleContext;
  private moduleUpstream?: ModuleContext;
  private moduleSource?: ScorePlayerModule;
  private moduleAudio?: ModuleAudioEnvironment;
  private ownedSession?: SessionTransport;
  private sessionPreloadRelease?: () => void;
  private moduleUnsubscribe?: () => void;
  private moduleSessionUnsubscribe?: () => void;
  private modulePendingSource?: ReturnType<SessionTransport['holdPendingSource']>;
  private readonly moduleListeners = new Set<() => void>();
  private readonly moduleFacade: ModuleHandle = (() => {
    const source = () => this.moduleSource;
    // The module ID is the DOM id when present (DEC-068), fixed per engine.
    const id = () => this.moduleSource?.id ?? (this.id || this.moduleId);
    return {
    get id() { return id(); },
    get params() { return source()?.params; },
    get inserts() { return source()?.inserts; },
    get capabilities() { return source()?.capabilities; },
    getPort: (name) => this.moduleSource?.getPort(name),
    ports: () => this.moduleSource?.ports() ?? [],
    prepare: () => this.moduleSource?.prepare(),
    subscribe: (listener) => {
      this.moduleListeners.add(listener);
      return () => this.moduleListeners.delete(listener);
    },
    };
  })();
  private unbindPlayback?: () => void;
  private readonly playbackPublisher = new PlaybackPublisher(() => {
    const native = this.handle?.player?.playback?.snapshot();
    return {
      sourceRevision: this.sourceRevision,
      readiness: this.documentBlocked ? (this.documentFault ? 'error' : 'unavailable')
        : this.isConnected && boolAttr(this, 'loading', false) ? 'loading'
          : this.mountedDocument ? native?.readiness ?? this.playbackReadiness : this.playbackReadiness,
      state: native?.state ?? 'stopped',
      score: native?.score,
      nominalSeconds: native?.nominalSeconds ?? null,
      nominalDurationSeconds: native?.nominalDurationSeconds ?? null,
      transportSeconds: native?.transportSeconds ?? null,
      transportDurationSeconds: native?.transportDurationSeconds ?? null,
      rate: native?.rate ?? null,
      activeNotes: this.documentBlocked ? Object.freeze([]) : native?.activeNotes ?? Object.freeze([]),
      error: this.documentBlocked ? this.documentError : native?.error ?? this.playbackError,
      documentId: native?.documentId,
      documentRevision: native?.documentRevision,
      documentBinding: this.documentBinding,
    };
  }, (seconds) => {
    if (this.documentBlocked) return Promise.reject(this.documentBlocked);
    // A companion's seek goes straight to the Session on the nominal axis.
    if (this.moduleSource && this.moduleContext?.session) return this.sessionSeekNominal(seconds);
    const source = this.handle?.player?.playback;
    // A custom mount without a native source still takes nominal seeks.
    if (!source?.seekNominal) return this.seekNominal(seconds);
    return source.seekNominal(seconds);
  });

  /** Stable borrowed source; controller/rack modes explicitly report unavailable. */
  get playback(): ScorePlaybackSource {
    return this.playbackPublisher;
  }

  get module(): ModuleHandle | undefined {
    return this.moduleContext ? this.moduleFacade : undefined;
  }

  /** Borrow the current command authority without preparing audio. */
  get sessionTransport(): ModuleSession | undefined {
    return this.moduleContext?.session;
  }

  override disconnectedCallback(): void {
    // A synchronous layout move keeps the engine and Session registration.
    queueMicrotask(() => { if (!this.isConnected) super.disconnectedCallback(); });
  }

  protected override onMount(): void {
    blockDisplay(this);
    // Register lifetime teardown before property upgrades or mounts: an
    // inherited setter/hook may fail, but a partial player/load must not leak.
    this.own(() => this.releaseModularComposition());
    this.own(() => this.teardown());
    // A `<score-rack-control>` written inside this element announces its rack upward;
    // this is also PULLED below, because whichever of the two upgraded first
    // decides which half of that exchange happened at all.
    this.addEventListener(RACK_SHARE_EVENT, this.onRackShared);
    this.own(() => this.removeEventListener(RACK_SHARE_EVENT, this.onRackShared));
    this.own(() => { this.rackHost?.remove(); this.rackHost = undefined; });
    this.adoptComposedRack();
    if (typeof MutationObserver !== 'undefined') {
      this.rackObserver = new MutationObserver((records) => {
        // Another desk is the first only when one came or went: what else changes below, such as a drawing, is not searched.
        if (!records.some((record) => [...record.addedNodes, ...record.removedNodes].some(holdsRackDesk))) return;
        if (this.isConnected && this.adoptComposedRack() && !this.explicitRack && !this.externalController) this.requestRender();
      });
      this.rackObserver.observe(this, {childList: true, subtree: true});
      this.own(() => { this.rackObserver?.disconnect(); this.rackObserver = undefined; });
    }
    this.upgradeSourceProperties();
    upgradeProperties(this, [
      'loading',
      'sound',
      'effect',
      'audioContext',
      'destination',
      'rate',
      'volume',
      'pan',
      'loop',
    ]);
    // After the upgrade, so a property assigned before this element upgraded
    // still wins over the markup.
    this.syncKnobAttributes();
    // Bind the editor first so the render the scope binding requests sees it.
    this.bindEditorSource(false);
    // Every player is a module provider (DEC-068): the outermost one owns the
    // Session, nested ones borrow it. Binding the scope requests the render.
    this.own(provideModuleContext(this, () => this.moduleContext));
    this.own(observeModuleContext(this, (upstream, state) => {
      const change = moduleScopeChange(this.moduleUpstream, upstream);
      if (change === 'none') { this.moduleUpstream = upstream; return; }
      if (!upstream && state === 'missing' && this.moduleAudio && this.moduleContext) return;
      // A new default destination re-routes in place (DEC-065): the engine,
      // its Session membership and nested members keep sounding.
      if (change === 'destination' && upstream && this.moduleContext && this.followDestination(upstream)) return;
      this.bindModularContext(upstream, state);
    }));
  }

  attributeChangedCallback(name?: string): void {
    if (!this.isConnected) return;
    if (name && !ScorePlayerElement.observedAttributes.includes(name)) return;
    if (name === 'session') {
      super.disconnectedCallback();
      super.connectedCallback();
      return;
    }
    if (name === 'controls') {
      if (this.handle?.element) setModuleTransportVisibility(this.handle.element, this.moduleControlsVisible);
      this.syncTransportHost();
      return;
    }
    if (name === 'preload') {
      this.syncSessionPreload();
      return;
    }
    if (name === 'loading') {
      this.syncPreparationStatus();
      this.playbackPublisher.notify();
      return;
    }
    // The live knobs apply in place. Re-rendering for them would tear the
    // player down and restart the piece just to change a volume.
    if (name === 'rate' || name === 'volume' || name === 'pan' || name === 'loop') {
      this.syncKnobAttributes(name);
      return;
    }
    // Chrome flags move visibility on the mounted transport. Re-rendering for
    // them would reload the source just to reveal a readout.
    if (name === 'time-control') {
      this.handle?.setChrome({time: this.timeControl});
      return;
    }
    if (name === 'volume-control') {
      this.handle?.setChrome({volume: this.volumeControl});
      return;
    }
    if (name === 'src' && !this.explicitScore) this.anotherPiece = true;
    this.requestRender(name === 'src' || name === 'format');
  }

  /** Assign a pre-loaded score programmatically (overrides `src`). */
  set score(score: Score | undefined) {
    if (score !== undefined && this.hasEditorSource()) throw this.sourceConflict();
    this.explicitScore = score;
    if (!this.isConnected) return;
    // A mounted engine plays the new score in place (DEC-068): its route,
    // Session membership, synth and inserts stay.
    if (score && this.replaceScoreInPlace(score)) return;
    this.anotherPiece = true;
    this.requestRender();
  }

  private scoreReplacement = 0;
  /** The next render mounts other music, not the same music on another engine. */
  private anotherPiece = false;

  /** The native engine this element mounted, while nothing else owns its source. */
  private get replaceableEngine(): ScorePlayerModule | undefined {
    const module = this.moduleSource;
    if (!module || this.handle?.player !== module.player || this.loadController || this.mountedDocument
      || this.hasEditorSource() || this.externalController || this.explicitRack || this.composedRack) return undefined;
    return module;
  }

  private replaceScoreInPlace(score: Score): boolean {
    const module = this.replaceableEngine;
    if (!module) return false;
    const serial = ++this.scoreReplacement;
    const token = this.loadToken;
    const current = () => serial === this.scoreReplacement && token === this.loadToken && this.moduleSource === module && this.isConnected;
    this.activeNotes.clear();
    void module.replaceScore(score).then(() => {
      if (!current()) return;
      this.setResolvedScore(score);
      if (!current()) return;
      this.sourceRevision += 1;
      this.playbackPublisher.notify();
      this.applyLoop();
      this.publishModuleChange();
      if (current()) this.emitState();
    }, (error) => { if (current()) this.reportPlaybackError(error); });
    return true;
  }

  get score(): Score | undefined {
    return this.explicitScore;
  }

  /** Current preparation; writes declare caller-owned work without canceling native loading. */
  get loading(): boolean {
    return boolAttr(this, 'loading', false) || this.playbackReadiness === 'loading';
  }

  set loading(value: boolean) {
    this.setAttribute('loading', value ? 'true' : 'false');
  }

  /** Borrow an editor's read-only document port; the caller keeps it. Undefined detaches it. */
  set editor(source: ScoreDocumentSource | undefined) {
    if (source !== undefined) {
      if (!isScoreDocumentSource(source)) throw new ScoreDocumentApplicationError('invalid-source', 'Expected a Score document source.');
      if (this.hasIndependentSource()) throw this.sourceConflict();
    }
    if (source === this.explicitEditor) return;
    this.explicitEditor = source;
    if (this.isConnected) this.bindEditorSource();
  }
  get editor(): ScoreDocumentSource | undefined { return this.explicitEditor ?? this.selectedEditor; }

  /**
   * Requested and applied revisions; independent sources omit this state. In
   * editor mode it is `empty` until a native player mounts, and `error` for a
   * conflicting/invalid/ambiguous declaration or a failed mount.
   */
  get documentBinding(): ScoreDocumentPlaybackBinding | undefined {
    if (!this.hasEditorSource() && !this.mountedDocument) return undefined;
    const binding = this.handle?.player?.documentBinding;
    const error = this.documentBlocked ? this.documentError : !binding && this.playbackReadiness === 'error' ? this.playbackError : undefined;
    if (error !== undefined) return Object.freeze({...binding, status: 'error', attempt: binding?.attempt ?? 0, documentCoordinates: false, error});
    return binding ?? EMPTY_DOCUMENT_BINDING;
  }

  async waitForDocumentRevision(target: ScoreDocumentRevision): Promise<ScoreDocumentApplicationResult> {
    const generation = this.editorGeneration;
    await this.renderPending;
    if (generation !== this.editorGeneration || !this.isConnected) {
      return Object.freeze({status: 'superseded', target, attempt: this.documentBinding?.attempt ?? 0});
    }
    if (!this.isConnected || this.documentBlocked || !this.handle?.player || !this.mountedDocument) {
      return Object.freeze({status: 'failed', target, attempt: this.documentBinding?.attempt ?? 0,
        error: this.documentBlocked ?? new ScoreDocumentApplicationError('not-ready', 'No ready native document player is attached.')});
    }
    return this.handle.player.waitForDocumentRevision(target);
  }

  async retryDocumentApplication(): Promise<ScoreDocumentApplicationResult> {
    const generation = this.editorGeneration;
    await this.renderPending;
    if (generation !== this.editorGeneration || !this.isConnected) {
      return Object.freeze({status: 'superseded', attempt: this.documentBinding?.attempt ?? 0});
    }
    if (!this.isConnected || this.documentBlocked || !this.handle?.player || !this.mountedDocument) {
      return Object.freeze({status: 'failed', attempt: this.documentBinding?.attempt ?? 0,
        error: this.documentBlocked ?? new ScoreDocumentApplicationError('not-ready', 'No native document player is attached.')});
    }
    return this.handle.player.retryDocumentApplication();
  }

  /** The resolved score currently mounted for playback, including a loaded `src`. */
  get resolvedScore(): Score | undefined {
    return this.mountedScore;
  }

  /** Read the current native score transport without starting or allocating audio. */
  getPlaybackSnapshot(): ScorePlayerPlaybackSnapshot | undefined {
    const player = this.handle?.player;
    if (!player || !this.mountedScore) return undefined;
    const rate = player.rate ?? this.rateValue;
    const nominalSeconds = player.nominalSeconds ?? player.seconds * rate;
    return {
      nominalSeconds,
      transportSeconds: player.seconds,
      transportDurationSeconds: player.durationSeconds,
      progress: player.progress,
      seconds: nominalSeconds,
      duration: player.durationSeconds,
      rate,
      playing: player.isPlaying?.() ?? this.handle?.isPlaying() ?? false,
      activeNotes: [...this.activeNotes.values()],
    };
  }

  /**
   * Drive a whole {@link Rack} instead of a single score — the play head moves
   * every member in lockstep and the progress bar follows the longest one. The
   * same `Rack` instance can be wired to a `<score-rack-control>` mixer, so the two
   * elements stay in sync through the shared rack. Overrides `score` / `src`.
   */
  set rack(rack: Rack | undefined) {
    if (rack !== undefined && this.hasEditorSource()) throw this.sourceConflict();
    this.explicitRack = rack;
    if (this.isConnected) this.requestRender();
  }

  get rack(): Rack | undefined {
    return this.explicitRack;
  }

  /**
   * Drive an existing Headless {@link PlayerController} instead of owning
   * playback: the element renders its play/seek chrome bound to the borrowed
   * controller and never loads a score. Takes precedence over `rack`, `score`
   * and `src`. The caller owns the controller's lifetime — disconnecting the
   * element (or clearing this property) only unmounts the UI. Transport state
   * is never pushed onto the controller at mount; `rate`, `volume`, `pan` and
   * `loop` stay with the controller's owner (setting `.rate` delegates live to
   * `controller.setRate()`, the others are inert in this mode).
   */
  set controller(controller: PlayerController | undefined) {
    if (controller !== undefined && this.hasEditorSource()) throw this.sourceConflict();
    this.externalController = controller;
    if (this.isConnected) this.requestRender();
  }

  get controller(): PlayerController | undefined {
    return this.externalController;
  }

  /** Assign a timbre (Sound / HeadlessSynth) — overrides the `sound-font` attribute. */
  set sound(sound: HeadlessSynth | undefined) {
    if (sound === this.explicitSound) return;
    this.explicitSound = sound;
    if (!this.isConnected) return;
    // Swap the instrument of a mounted engine in place when its Session
    // timing class stays the same; otherwise rebuild.
    const module = sound ? this.replaceableEngine : undefined;
    if (module && module.replaceSynth(sound)) return;
    this.requestRender();
  }

  get sound(): HeadlessSynth | undefined {
    return this.explicitSound;
  }

  /** Assign a post-processing effect chain. */
  set effect(effect: Effect | undefined) {
    (this.moduleSource?.player ?? this.handle?.player)?.setEffect(effect);
    this.explicitEffect = effect;
  }

  get effect(): Effect | undefined {
    return this.explicitEffect;
  }

  /** Share an existing AudioContext (e.g. so the player and an analyser agree on one). */
  set audioContext(context: AudioContext | undefined) {
    this.setAudioConfiguration(context, this.explicitDestination);
  }

  get audioContext(): AudioContext | undefined {
    return this.explicitContext;
  }

  /** Route the player's output into this node (e.g. an analyser or effect input). */
  set destination(node: AudioNode | undefined) {
    this.setAudioConfiguration(this.explicitContext, node);
  }

  get destination(): AudioNode | undefined {
    return this.explicitDestination;
  }

  private setAudioConfiguration(context: AudioContext | undefined, destination: AudioNode | undefined): void {
    const modular = true;
    const selected = context ?? destination?.context;
    if (modular) {
      if (context && destination && destination.context !== context) throw new Error('Destination must use the same AudioContext.');
      if (selected?.state === 'closed') throw new Error('Module audio context is closed.');
      const borrowed = !this.moduleAudio ? this.moduleContext?.audio.peek() : undefined;
      if (selected && borrowed && selected !== borrowed) throw new Error('A module must use its provider AudioContext.');
    }
    const previous = this.explicitContext ?? this.explicitDestination?.context;
    const routeChanged = destination !== this.explicitDestination;
    this.explicitContext = context;
    this.explicitDestination = destination;
    if (!this.isConnected) return;
    if (this.moduleAudio && this.moduleContext) {
      if (selected !== this.moduleAudio.peek() && (selected || previous)) {
        // A new reference clock requires a fresh, paused Session and scope.
        // Validation above happens before releasing the working owner.
        this.bindModularContext(undefined, 'missing');
        return;
      }
      if (routeChanged) {
        // A new resolver identity re-routes this player and its descendants in
        // place (DEC-065); the engine and Session membership stay.
        const next = new ModuleContext({
          id: `${this.moduleId}:context`, audio: this.moduleAudio,
          registry: this.moduleContext.registry, session: this.moduleContext.session,
          destination: () => this.explicitDestination, target: this.moduleFacade,
          capabilities: this.moduleContext.capabilities,
        });
        const kept = this.moduleSource ? this.moduleSource.retarget(next) : false;
        this.moduleContext = next;
        notifyModuleContext(this);
        if (kept) { this.publishModuleChange(); return; }
      }
    }
    this.requestRender();
  }

  /** Playback rate (1 = normal). Applies live. */
  set rate(rate: number) {
    this.pinnedRate = true;
    this.setRateValue(rate, true);
  }
  get rate(): number {
    if (this.externalController) return this.externalController.rate;
    if (this.explicitRack || this.composedRack) return this.rateValue;
    if (!this.moduleSource && this.handle?.player) return this.handle.player.rate;
    return this.moduleContext?.session?.snapshot.rate ?? this.rateValue;
  }

  /** Master volume (linear, 1 = unchanged). Applies live. */
  set volume(volume: number) {
    this.pinnedVolume = true;
    this.setVolumeValue(volume);
  }
  get volume(): number {
    return this.volumeValue;
  }

  /** Stereo pan (-1 left … 0 centre … +1 right). Applies live. */
  set pan(pan: number) {
    this.pinnedPan = true;
    this.setPanValue(pan);
  }
  get pan(): number {
    return this.panValue;
  }

  /** Loop the whole piece. Applies live. */
  set loop(on: boolean) {
    this.pinnedLoop = true;
    this.setLoopValue(!!on);
  }
  get loop(): boolean {
    return this.loopOn;
  }

  /**
   * The clock the chrome should carry, read as `<audio-player>` reads it
   * (DEC-159): `full` unless the attribute says `off` or `simple`. An
   * unrecognized word reads as the default rather than throwing: an attribute
   * is authored by hand, and a typo should leave the player working.
   */
  private get timeControl(): TimeControl {
    return timeControlAttr(this);
  }

  /** The volume control the chrome should carry, on the same terms. */
  private get volumeControl(): VolumeControl {
    return volumeControlAttr(this);
  }

  /**
   * Seed the live knobs from their attributes, skipping every one whose
   * property has already been assigned. Called once per mount and again for
   * the single attribute that changed.
   */
  private syncKnobAttributes(name?: string): void {
    const wanted = (knob: string) => name === undefined || name === knob;
    if (!this.pinnedRate && wanted('rate')) this.setRateValue(numAttr(this, 'rate', 1), false);
    if (!this.pinnedVolume && wanted('volume')) this.setVolumeValue(numAttr(this, 'volume', 1));
    if (!this.pinnedPan && wanted('pan')) this.setPanValue(numAttr(this, 'pan', 0));
    if (!this.pinnedLoop && wanted('loop')) this.setLoopValue(boolAttr(this, 'loop'));
  }

  // The clamping seams the property setters and the attribute sync share. They
  // never touch the pins, so an attribute can reach them without pinning.
  private setRateValue(rate: number, explicit = false): void {
    this.rateValue = Number.isFinite(rate) && rate > 0 ? rate : 1;
    this.applyRate(explicit);
  }

  private setVolumeValue(volume: number): void {
    this.volumeValue = Math.max(0, volume);
    (this.moduleSource?.player ?? this.handle?.player)?.setVolume(this.volumeValue);
    // The volume control shows the setting however it changed, as `<audio-player>`'s does (DEC-159).
    this.handle?.update?.();
  }

  private setPanValue(pan: number): void {
    this.panValue = Math.max(-1, Math.min(1, pan));
    (this.moduleSource?.player ?? this.handle?.player)?.setPan(this.panValue);
  }

  private setLoopValue(on: boolean): void {
    this.loopOn = on;
    this.applyLoop();
  }

  private applyRate(explicit: boolean): void {
    // A borrowed controller owns its transport; only an explicit `.rate` set
    // reaches it (render() never re-pushes stored state onto it).
    if (this.externalController) {
      if (explicit) this.externalController.setRate(this.rateValue);
      return;
    }
    // A Rack keeps its own member clocks; it has no single player rate.
    if (this.explicitRack || this.composedRack) { this.emitState(); return; }
    // A custom mount's engine is outside the Session and takes its own rate.
    if (!this.moduleSource && this.handle?.player) {
      this.handle.player.setRate(this.rateValue);
      this.emitState();
      return;
    }
    // Only the Session owner maps its declarative rate; an inherited leaf never
    // rewrites its provider's transport unless the rate is set explicitly.
    const session = this.moduleContext?.session;
    if (session && (explicit || this.ownedSession)) {
      const player = this.moduleSource?.player;
      // Before the engine joins Session scheduling it reports its own rate.
      if (player && !player.followsSession) player.setRate(this.rateValue);
      void session.setRate(this.rateValue).catch((error) => this.reportPlaybackError(error));
    }
    this.emitState();
  }

  private applyLoop(): void {
    if (this.explicitRack || this.composedRack || this.externalController) return;
    const custom = !this.moduleSource ? this.handle?.player : undefined;
    if (custom) {
      if (this.loopOn) custom.setLoop(0, custom.durationSeconds);
      else custom.clearLoop();
      return;
    }
    {
      if (!this.isConnected) return;
      const session = this.moduleContext?.session;
      if (!session || (!this.ownedSession && !this.pinnedLoop)) return;
      const duration = session.snapshot.durationSeconds;
      const loop = this.loopOn && duration !== null && Number.isFinite(duration) && duration > 0
        ? {startSeconds: 0, endSeconds: duration} : null;
      const current = session.snapshot.loop;
      if (current?.startSeconds === loop?.startSeconds && current?.endSeconds === loop?.endSeconds) return;
      void session.setLoop(loop).catch((error) => this.reportPlaybackError(error));
    }
  }

  play(): Promise<void> {
    if (this.documentBlocked) return Promise.reject(this.documentBlocked);
    if (this.hasEditorSource() && !this.handle?.player) {
      return Promise.reject(new ScoreDocumentApplicationError('not-ready', 'Document playback is not ready.'));
    }
    // A borrowed controller reports play() failures via its own 'error'
    // channel, so this resolves like any controller-initiated play.
    if (this.externalController) {
      this.externalController.play();
      return Promise.resolve();
    }
    return this.handle?.play() ?? this.moduleContext?.session?.play().then(() => undefined) ?? Promise.resolve();
  }

  pause(): void {
    if (this.externalController) {
      this.externalController.pause();
      return;
    }
    if (this.handle) this.handle.pause();
    else void this.moduleContext?.session?.pause().catch((error) => this.reportPlaybackError(error));
    this.emitState();
  }

  /** Stop and rewind to the start. */
  stop(): void {
    if (this.externalController) {
      this.externalController.stop();
      return;
    }
    if (this.handle) this.handle.stop();
    else void this.moduleContext?.session?.stop().catch((error) => this.reportPlaybackError(error));
    this.activeNotes.clear();
    this.dispatchEvent(new CustomEvent('webscore:stop', {bubbles: true}));
    this.emitState();
  }

  /** Jump to a position in seconds (clamped to `[0, duration]`). */
  seek(seconds: number): void {
    if (this.documentBlocked) { this.reportPlaybackError(this.documentBlocked, 'seek'); return; }
    if (this.externalController) {
      this.externalController.seek(seconds);
      return;
    }
    const handle = this.handle;
    if (handle?.seek) this.reportSeekFailure(handle.seek(seconds), handle);
    else if (handle?.seekFraction) {
      this.reportSeekFailure(handle.seekFraction(this.duration > 0 ? seconds / this.duration : 0), handle);
    }
    if (handle !== this.handle || !this.isConnected) return;
    this.dispatchEvent(new CustomEvent('webscore:seek', {bubbles: true}));
    if (handle === this.handle && this.isConnected) this.emitState();
  }

  /** Seek in nominal score seconds; delegates to the existing transport. */
  seekNominal(seconds: number): Promise<void> {
    if (this.documentBlocked) return Promise.reject(this.documentBlocked);
    if (this.externalController) {
      this.externalController.seek(seconds / this.externalController.rate);
      return Promise.resolve();
    }
    if (this.explicitRack || this.composedRack) {
      return Promise.reject(new Error('Rack has no single nominal score axis; use seek() or seekFraction().'));
    }
    const handle = this.handle;
    if (handle && handle === this.aggregateHandle) return Promise.reject(new Error('This aggregate Session has no nominal score axis.'));
    const session = this.moduleContext?.session;
    const pending = this.moduleSource && session ? this.sessionSeekNominal(seconds)
      : handle?.player ? handle.player.seekNominal(seconds)
        : Promise.resolve(handle?.seek?.(seconds / this.rateValue));
    if (handle !== this.handle || !this.isConnected) return pending;
    this.dispatchEvent(new CustomEvent('webscore:seek', {bubbles: true}));
    if (handle === this.handle && this.isConnected) this.emitState();
    return pending;
  }

  /** Jump to a fraction of the piece (`0` = start, `1` = end). */
  seekFraction(fraction: number): void {
    if (this.documentBlocked) { this.reportPlaybackError(this.documentBlocked, 'seek'); return; }
    if (this.externalController) {
      this.externalController.seekFraction(fraction);
      return;
    }
    // The native source seeks through seek() so one public call emits one event.
    if (this.moduleSource) { this.seek(Math.max(0, Math.min(1, fraction)) * this.duration); return; }
    const handle = this.handle;
    this.reportSeekFailure(handle?.seekFraction?.(fraction), handle);
    if (handle !== this.handle || !this.isConnected) return;
    this.dispatchEvent(new CustomEvent('webscore:seek', {bubbles: true}));
    if (handle === this.handle && this.isConnected) this.emitState();
  }

  /** Current rate-scaled transport position in seconds (0 before a score is mounted). */
  get currentTime(): number {
    return this.externalController?.currentTime ?? this.handle?.currentTime ?? this.handle?.player?.seconds ?? 0;
  }

  /** Total rate-scaled transport duration in seconds (0 before a score is mounted). */
  get duration(): number {
    return this.externalController?.duration ?? this.handle?.duration ?? this.handle?.player?.durationSeconds ?? 0;
  }

  private reportPlaybackError(error: unknown, operation: 'playback' | 'seek' = 'playback'): void {
    try {
      this.dispatchEvent(new CustomEvent('webscore:error', {detail: {operation, error}, bubbles: true, composed: true}));
    } catch (reportingError) {
      console.error('[WebScore] <score-player> error reporting failed', reportingError);
    }
  }

  /** Void compatibility commands report a failed async restart without leaking a rejection. */
  private reportSeekFailure(pending: void | Promise<void>, handle: PresetPlayerHandle | undefined): void {
    if (pending) void pending.catch((error: unknown) => {
      if (handle === this.handle && this.isConnected) this.reportPlaybackError(error, 'seek');
    });
  }

  /**
   * Start one latest-wins render task and contain its asynchronous failure at
   * the Element lifecycle boundary. An async function turns even a synchronous
   * Rack mount throw into a rejected promise, so every caller must pass through
   * this helper rather than fire-and-forget {@link render} directly.
   */
  private requestRender(reuseDocument = false): void {
    const request = ++this.renderRequest;
    const pending = this.render(reuseDocument).catch((error: unknown) => {
      if (request !== this.renderRequest || !this.isConnected) return;
      this.rollbackFailedRender(error);
    });
    if (request === this.renderRequest) this.renderPending = pending;
  }

  private get documentError(): Error | undefined {
    return this.documentFault ? this.documentBlocked : undefined;
  }

  /**
   * Re-run pre-upgrade source writes. A write that conflicts with markup can no
   * longer be rejected atomically, so it keeps its value and exposes the same
   * observable conflict as a conflicting attribute instead of aborting the mount.
   */
  private upgradeSourceProperties(): void {
    const own = this as unknown as Record<string, unknown>;
    for (const property of ['score', 'editor', 'rack', 'controller'] as const) {
      if (!Object.prototype.hasOwnProperty.call(this, property)) continue;
      const value = own[property];
      delete own[property];
      try { own[property] = value; } catch (error) {
        if (!(error instanceof ScoreDocumentApplicationError) || error.code !== 'source-conflict') throw error;
        if (property === 'score') this.explicitScore = value as Score;
        else if (property === 'editor') this.explicitEditor = value as ScoreDocumentSource;
        else if (property === 'rack') this.explicitRack = value as Rack;
        else this.externalController = value as PlayerController;
      }
    }
  }

  private hasEditorSource(): boolean {
    return this.explicitEditor !== undefined;
  }

  private hasIndependentSource(): boolean {
    return this.explicitScore !== undefined || this.getAttribute('src') !== null ||
      this.explicitRack !== undefined || this.externalController !== undefined || this.composedRack !== undefined;
  }

  private sourceConflict(): ScoreDocumentApplicationError {
    return new ScoreDocumentApplicationError('source-conflict', 'An editor cannot be combined with score, src, Rack or controller sources.');
  }

  /** `render: false` resumes discovery after a failed mount without retrying the current resolution. */
  private bindEditorSource(render = true): void {
    const generation = ++this.editorGeneration;
    this.stopEditorDiscovery?.();
    this.stopEditorDiscovery = undefined;
    this.selectedEditor = undefined;
    this.editorResolution = undefined;
    if (!this.isConnected) return;
    if (!this.hasEditorSource()) {
      this.documentStateKey = '';
      this.removeAttribute('data-editor-state');
      if (render) this.requestRender();
      return;
    }
    let initial = !render;
    // Editors are assigned through `.editor` only; there is no selector attribute.
    const cleanup = observeElementSource(this, {source: this.explicitEditor,
      property: 'editor', accepts: isScoreDocumentSource}, (resolution) => {
      if (generation !== this.editorGeneration || !this.isConnected) return;
      this.editorResolution = resolution;
      this.selectedEditor = resolution.source;
      if (!initial) this.requestRender(true);
    });
    initial = false;
    if (generation === this.editorGeneration && this.isConnected) this.stopEditorDiscovery = cleanup;
    else cleanup();
  }

  /**
   * Disable playback for the current declaration. A `fault` (conflict, invalid
   * or ambiguous selection) is an error; otherwise the editor is pending and
   * joins when it becomes ready, without an error report.
   */
  private blockDocument(error: Error, state: string, fault: boolean): void {
    const request = this.renderRequest;
    const handle = this.handle;
    const current = () => request === this.renderRequest && handle === this.handle && this.isConnected;
    if (!handle) this.cancelLoad();
    this.documentBlocked = error;
    this.documentFault = fault;
    handle?.setUnavailable?.(error);
    if (!current()) return;
    // Others of the Session play on when this player's piece had already ended.
    if (handle && (!handle.setUnavailable || handle.player?.isPlaying?.())) handle.pause();
    if (!current()) return;
    if (state !== 'source-conflict') handle?.player?.setDocumentSource(undefined);
    if (!current()) return;
    this.activeNotes.clear();
    if (this.getAttribute('data-editor-state') !== state) this.setAttribute('data-editor-state', state);
    if (!current()) return;
    this.reflectDocumentState();
    if (!current()) return;
    this.playbackPublisher.notify();
    if (fault && current()) this.reportPlaybackError(error);
  }

  /** Roll back the active partial mount, then report every contained failure. */
  private rollbackFailedRender(error: unknown): void {
    const failures: unknown[] = [error];
    try {
      this.teardown(!!this.modulePendingSource);
      this.releaseModuleSource();
    } catch (cleanupError) {
      failures.push(cleanupError);
    }
    this.playbackReadiness = 'error';
    this.playbackError = error;
    this.showStatus('error', error instanceof Error ? error.message : String(error));
    // Teardown released the partial mount and its editor discovery. Keep
    // observing the declaration so a later editor or target change recovers.
    if (this.isConnected && this.hasEditorSource()) {
      this.setAttribute('data-editor-state', 'error');
      this.bindEditorSource(false);
    }
    this.playbackPublisher.notify();

    for (const failure of failures) {
      try {
        this.onLifecycleError(failure);
      } catch (reportingError) {
        // Async lifecycle work cannot throw back through connectedCallback.
        // Keep the failure observable without creating an unhandled rejection.
        console.error(`[WebScore] <${this.localName}> lifecycle failed`, reportingError);
      }
    }
  }

  /** The first desk below this player, at the official tag or at one of the page's own. */
  private composedDesk(): Element | undefined {
    return [...this.querySelectorAll('*')].find(isRackDesk);
  }

  private readonly onRackShared = (event: Event): void => {
    if (event.target !== this.composedDesk()) return;
    if (this.adoptComposedRack() && this.isConnected && !this.explicitRack && !this.externalController) this.requestRender();
  };

  /** Reconcile both additions and removals against the currently attached desk. */
  private adoptComposedRack(): boolean {
    // Only a desk backed by a borrowed Headless Rack is adopted; a module desk
    // joins this player's Session through the module scope instead.
    const rack = (this.composedDesk() as {rack?: Rack} | undefined)?.rack;
    if (rack === this.composedRack) return false;
    this.composedRack = rack;
    return true;
  }

  /**
   * The host every transport mode mounts into.
   *
   * Never this element itself: the facade takes the container it is given and
   * calls `replaceChildren()` on it, which for a master would delete the
   * `<score-rack-control>` written inside it — the very thing it is the transport for.
   */
  private ensureTransportHost(): HTMLElement {
    if (!this.rackHost || this.rackHost.parentElement !== this) {
      const host = this.ownerDocument.createElement('div');
      host.dataset.rackTransport = '';
      host.setAttribute('part', 'score-player-transport');
      this.insertBefore(host, this.firstChild);
      this.rackHost = host;
    }
    this.syncTransportHost();
    return this.rackHost;
  }

  /**
   * The owned host is hidden while a caller prepares the player, and so is the
   * waiting or status chrome it shows in place of a transport while controls
   * are hidden (DEC-171): `controls="hide"` hides everything the player draws,
   * as on `<audio-player>`. A mounted transport hides through its own element.
   */
  private syncTransportHost(): void {
    if (!this.rackHost) return;
    const preparing = this.isConnected && boolAttr(this, 'loading', false);
    this.rackHost.hidden = preparing || (this.status !== undefined && !this.moduleControlsVisible);
  }

  /** Hide only the owned chrome, retaining its engine, position and authored children. */
  private syncPreparationStatus(): void {
    const preparing = this.isConnected && boolAttr(this, 'loading', false);
    this.syncTransportHost();
    if (preparing) {
      this.preparationStatus ??= mountStatus(this, {
        snapshot: () => ({kind: 'loading', message: 'Preparing score playback'}),
      });
    } else {
      this.preparationStatus?.destroy();
      this.preparationStatus = undefined;
    }
  }

  private clearStatus(): void {
    this.status?.destroy();
    this.status = undefined;
    this.syncTransportHost();
  }

  /**
   * No score yet, but the player has its interface (DEC-082, DEC-094): its
   * transport, disabled, with the waiting indicator over it — not a status in
   * its place. `.score` stays `undefined`.
   */
  private showWaiting(message: string): void {
    this.clearStatus();
    const host = this.ensureTransportHost();
    host.style.position = 'relative';
    const transport = mountPlayerStrip(host, {
      snapshot: () => ({playing: false, seconds: 0, progress: 0, disabled: true}),
      play: () => {}, pause: () => {}, seekFraction: () => {}, subscribe: () => () => {},
    }, {label: this.getAttribute('aria-label') ?? 'Score player', onError: (error) => this.reportPlaybackError(error)});
    transport.setChrome({time: 'off'});
    const over = mountStatusOver(host, {snapshot: () => ({kind: 'waiting', message})});
    this.status = {...over, destroy: () => { over.destroy(); transport.destroy(); }};
    this.syncPreparationStatus();
  }

  private showStatus(kind: StatusKind, message: string): void {
    this.clearStatus();
    this.status = mountStatus(this.ensureTransportHost(), {snapshot: () => ({kind, message})});
    this.syncPreparationStatus();
  }

  protected async render(reuseDocument = false): Promise<void> {
    this.syncPreparationStatus();
    // The module scope arrives synchronously on mount; a pending provider
    // boundary re-requests the render once it resolves.
    const context = this.moduleContext;
    if (!context?.session) return;
    // A caller can remove the desk and assign a score before the observer's
    // microtask. Never mount the removed desk's now-disposed Rack in that gap.
    this.adoptComposedRack();
    const editor = this.hasEditorSource() ? this.selectedEditor : undefined;
    if (this.hasEditorSource()) {
      if (this.hasIndependentSource()) { this.blockDocument(this.sourceConflict(), 'source-conflict', true); return; }
      if (!editor || editor.getSnapshot().status !== 'ready') {
        // A declaration still loading, a target not inserted yet and a disposed
        // editor are pending; only an unusable selection is an error.
        const resolved = this.editorResolution?.state ?? 'unavailable';
        const state = resolved === 'ready' ? 'disposed' : resolved === 'missing' && !this.explicitEditor ? 'invalid' : resolved;
        this.blockDocument(new ScoreDocumentApplicationError('not-ready', `Score editor is ${state}.`), state, state === 'invalid' || state === 'ambiguous');
        return;
      }
      if (reuseDocument && this.mountedDocument && this.handle?.player) {
        const handle = this.handle;
        this.documentBlocked = undefined;
        handle.setUnavailable?.();
        if (handle !== this.handle || !this.isConnected) return;
        if (this.moduleSource) this.moduleSource.setDocumentSource(editor);
        else handle.player!.setDocumentSource(editor);
        if (handle !== this.handle || !this.isConnected) return;
        this.reflectDocumentState();
        this.playbackPublisher.notify();
        return;
      }
    }
    this.documentBlocked = undefined;
    this.cancelLoad();
    const token = this.loadToken;
    const playsOn = this.anotherPiece && this.returnToStart();
    this.anotherPiece = false;
    this.replaceHandle(undefined);
    this.releaseModuleSource();
    if (token !== this.loadToken || !this.isConnected) return;
    this.clearStatus();
    this.playbackError = undefined;
    this.playbackReadiness = 'loading';
    this.playbackPublisher.notify();
    if (token !== this.loadToken || !this.isConnected) return;

    // A borrowed controller means the element is chrome only: mount the
    // transport UI against it and leave engine ownership with the caller.
    // Synchronous — nothing to load.
    if (this.externalController) {
      if (this.commitHandle(this.mountController(this.externalController, {timeControl: this.timeControl, onError: (error) => { if (token === this.loadToken) this.reportPlaybackError(error); }}), token)) this.publishMountedPlayback();
      return;
    }

    // A rack drives every member in lockstep. This path is synchronous — the
    // members carry the music, so there is nothing here to load.
    if (this.explicitRack) {
      if (this.commitHandle(this.mountRack(this.explicitRack, {timeControl: this.timeControl, onError: (error) => { if (token === this.loadToken) this.reportPlaybackError(error); }}), token)) this.publishMountedPlayback();
      return;
    }

    // A desk written inside this element makes it the group's only transport.
    if (this.composedRack) {
      if (this.commitHandle(this.mountRack(this.composedRack, {timeControl: this.timeControl, onError: (error) => { if (token === this.loadToken) this.reportPlaybackError(error); }}), token)) this.publishMountedPlayback();
      return;
    }

    const controller = new AbortController();
    this.loadController = controller;
    // A declared source holds the Session's start until this player registers.
    const pending = !editor && !this.explicitScore && this.getAttribute('src') ? context.session.holdPendingSource({unlock: () => resumeAudioContext(context.audio.prepare())}) : undefined;
    this.modulePendingSource = pending;
    // The Session waits for the piece; one that does not load is reported as such.
    if (playsOn && pending) void context.session.play().catch(() => {});
    this.showStatus('loading', 'Loading score');
    let score: Score | undefined;
    try {
      score = editor ? editor.getSnapshot().content : await this.resolveScore(controller.signal);
    } catch (error) {
      pending?.reject(error);
      throw error;
    } finally {
      if (this.loadController === controller) this.loadController = undefined;
    }
    if (token !== this.loadToken || !this.isConnected || context !== this.moduleContext) return; // superseded or detached

    if (!score && pending) {
      const error = new Error('The declared score source did not produce a score.');
      pending.reject(error);
      throw error;
    }
    if (!score && (this.conductsSession || this.isAggregateRoot(context))) {
      // A source-free Session root conducts its nested members (DEC-063); with `session="conduct"` it conducts the
      // Session it is in whatever that holds (DEC-098).
      const handle = mountModuleTransport(this.ensureTransportHost(), context.session, undefined, {
        visible: this.moduleControlsVisible,
        time: this.timeControl, volume: this.volumeControl, onError: (error) => this.reportPlaybackError(error),
        getVolume: () => this.volumeValue, onVolumeChange: (value) => this.setVolumeValue(value),
      });
      if (!this.commitHandle(handle, token)) return;
      this.aggregateHandle = handle;
      this.playbackReadiness = 'unavailable';
      this.playbackPublisher.notify();
      this.applyLoop();
      this.publishModuleChange();
      return;
    }
    if (!score) {
      this.playbackReadiness = 'empty';
      // Status uses the owned transport host too, preserving authored desks
      // and parts while this player waits for its next source.
      this.showWaiting('Waiting for a score');
      this.playbackPublisher.notify();
      return;
    }
    const audio = this.buildSynth();
    if (token !== this.loadToken || !this.isConnected) return;
    const session = context.session;
    const candidate = this.mountScore(score, {
      transport: {
        session,
        play: () => session.play().then(() => undefined),
        pause: () => { void session.pause().catch((error) => this.reportPlaybackError(error)); },
        stop: () => {
          // As with seeks, a paused engine outside Session scheduling rewinds at once.
          const engine = this.moduleSource?.player;
          if (engine && !engine.followsSession) engine.stop();
          void session.stop().catch((error) => this.reportPlaybackError(error));
        },
        seekNominal: (seconds) => this.sessionSeekNominal(seconds),
      },
      documentSource: editor,
      ...audio,
      synth: this.explicitSound ?? audio.synth,
      effect: this.explicitEffect,
      audioContext: this.explicitContext ?? audio.audioContext,
      destination: this.explicitDestination,
      timeControl: this.timeControl,
      volumeControl: this.volumeControl,
      volume: this.volumeValue,
      getVolume: () => this.volumeValue,
      // The slider moves the same knob `volume` sets, so keep the element's
      // value in step — without pinning it, since the reader did not assign
      // the property and the attribute should still win a later change.
      onError: (error) => { if (token === this.loadToken) this.reportPlaybackError(error); },
      onVolumeChange: (volume) => {
        this.volumeValue = volume;
      },
      onNoteOn: (note) => {
        if (token === this.loadToken) this.emitNote('webscore:noteon', note, this.mountedScore ?? score);
      },
      onNoteOff: (note) => {
        if (token === this.loadToken) this.emitNote('webscore:noteoff', note, this.mountedScore ?? score);
      },
      onPause: () => {
        if (token === this.loadToken) this.emitState();
      },
      onSeek: () => {
        if (token !== this.loadToken || !this.isConnected) return;
        const replacement = this.scoreReplacement;
        this.dispatchEvent(new CustomEvent('webscore:seek', {bubbles: true}));
        // A seek listener may replace the source (in place or not) or detach the element.
        if (token === this.loadToken && replacement === this.scoreReplacement && this.isConnected) this.emitState();
      },
      // Fired on every cursor tick (and once per seek). Keep nominal score
      // time and rate-scaled transport time explicit; the older `seconds` /
      // `duration` pair used different domains and made rate-aware consumers
      // prone to mixing coordinates.
      onCursor: (position) => {
        if (token !== this.loadToken) return;
        const player = this.handle?.player;
        const transportSeconds = player?.seconds ?? 0;
        const transportDurationSeconds = player?.durationSeconds ?? 0;
        const detail: ScorePlayerTimeUpdateEventDetail = {
          nominalSeconds: position.seconds,
          rate: player?.rate ?? this.rateValue,
          playing: player?.isPlaying?.() ?? this.handle?.isPlaying() ?? false,
          transportSeconds,
          transportDurationSeconds,
          progress:
            player?.progress ??
            (transportDurationSeconds > 0 ? Math.min(1, transportSeconds / transportDurationSeconds) : 0),
          // Keep the nominal alias for existing analysis/view event bindings.
          seconds: position.seconds,
          // Keep the transport alias for existing progress listeners.
          duration: transportDurationSeconds,
        };
        this.dispatchEvent(new CustomEvent('webscore:timeupdate', {detail, bubbles: true}));
      },
      onEnd: () => {
        if (token !== this.loadToken) return;
        this.activeNotes.clear();
        this.emitState();
        this.dispatchEvent(new CustomEvent('webscore:end', {bubbles: true}));
      },
    });
    if (!this.commitHandle(candidate, token)) { pending?.release(); return; }
    this.mountedDocument = Boolean(editor);
    const current = () => token === this.loadToken && this.isConnected && this.handle === candidate;
    if (candidate.player instanceof ScorePlayer) {
      // The mounted native engine is this player's module and Session
      // participant. A custom mount's engine stays outside the Session and
      // keeps receiving its own commands.
      try {
        const source = new ScorePlayerModule(score, {id: this.id || this.moduleId, context, player: candidate.player,
          onError: (error) => this.reportPlaybackError(error)});
        this.moduleSource = source;
        this.moduleUnsubscribe = source.subscribe(() => this.publishModuleChange());
        pending?.resolve();
      } catch (error) {
        pending?.reject(error);
        throw error;
      } finally {
        if (this.modulePendingSource === pending) this.modulePendingSource = undefined;
      }
    } else pending?.release();
    if (candidate.element) setModuleTransportVisibility(candidate.element, this.moduleControlsVisible);
    if (!current()) return;
    // Player setters can synchronously dispatch events whose listeners replace
    // this mount. Do not continue configuring or publish data for that old pass.
    this.applyRate(false);
    if (!current()) return;
    candidate.player?.setVolume(this.volumeValue);
    if (!current()) return;
    candidate.player?.setPan(this.panValue);
    if (!current()) return;
    this.applyLoop();
    if (!current()) return;
    if (!editor) this.setResolvedScore(score);
    if (current()) this.publishMountedPlayback();
    if (current()) this.publishModuleChange();
    if (current()) this.emitState();
  }

  /** Another piece begins at its start, not where the last one was. Whether that one played, or was about to. */
  private returnToStart(): boolean {
    const session = this.ownedSession;
    if (!session || !this.moduleSource) return false;
    // Taken away without a next one, it leaves the others of the Session as they are.
    if (!this.explicitScore && !this.getAttribute('src') && session.participantCount > 1) return false;
    const {paused, waiting} = session.snapshot;
    void session.stop().catch((error) => this.reportPlaybackError(error));
    return waiting || !paused;
  }

  /**
   * Seek this player's Session in nominal score seconds. A paused engine that
   * does not follow the Session yet shows the new position at once; the
   * Session commit applies (and reports) it too.
   */
  private sessionSeekNominal(seconds: number): Promise<void> {
    const session = this.moduleContext?.session;
    if (!session) return Promise.resolve();
    const engine = this.moduleSource?.player;
    if (engine && !engine.followsSession) void engine.seekNominal(seconds).catch(() => undefined);
    return session.seek(seconds).then(() => undefined);
  }

  /**
   * `session="conduct"` (DEC-098): with no score of its own, the player is the transport of the Session it borrows
   * or owns from the start, instead of waiting for a score or for members to join.
   */
  private get conductsSession(): boolean {
    return this.getAttribute('session') === 'conduct';
  }

  /** A source-free player with nested Session members, or that owns a Session others joined. */
  private isAggregateRoot(context: ModuleContext): boolean {
    const session = context.session;
    return !!session && (session.participantCount > 0 || session.snapshot.pendingSourceCount > 0 || context.registry.snapshot().length > 0);
  }

  /**
   * Inheritance seam for a custom score UI. The default keeps the historic
   * imperative facade, which now composes ScorePlayer with @webmusic/ui.
   */
  protected mountScore(score: Score, options: PresetPlayerOptions): PresetPlayerHandle {
    return mountPresetPlayer(score, this.ensureTransportHost(), options);
  }

  /**
   * Inheritance seam for a custom rack UI/controller composition.
   *
   * Mounted into a host of this element's own rather than into the element:
   * the facade calls `replaceChildren()` on whatever container it is handed,
   * and a master's children include the desk it is the transport for.
   */
  protected mountRack(rack: Rack, options: RackPlayerOptions = {}): PresetPlayerHandle {
    return mountRackPlayer(rack, this.ensureTransportHost(), options);
  }

  /** Inheritance seam for a custom UI over a borrowed controller. */
  protected mountController(
    controller: PlayerController,
    options: ControllerPlayerOptions = {},
  ): PresetPlayerHandle {
    return mountControllerPlayer(controller, this.ensureTransportHost(), options);
  }

  /** Reject a mount superseded by application code called while it was created. */
  private commitHandle(candidate: PresetPlayerHandle | undefined, token: number): boolean {
    if (token !== this.loadToken || !this.isConnected) {
      candidate?.destroy();
      return false;
    }
    this.clearStatus();
    this.handle = candidate;
    return true;
  }

  /** Swap one mounted transport without ever retaining a destroyed handle. */
  protected replaceHandle(next: PresetPlayerHandle | undefined): void {
    this.unbindPlayback?.();
    this.unbindPlayback = undefined;
    const previous = this.handle;
    this.handle = next;
    this.mountedDocument = false;
    if (previous !== next) this.sourceRevision += 1;
    this.activeNotes.clear();
    try {
      this.setResolvedScore(undefined);
    } finally {
      previous?.destroy();
    }
  }

  private publishMountedPlayback(): void {
    this.sourceRevision += 1;
    this.playbackReadiness = this.handle?.player?.playback ? 'ready' : 'unavailable';
    const source = this.handle?.player?.playback;
    const revision = this.sourceRevision;
    let nativeRevision: number | undefined;
    let loopAttempt: number | undefined;
    const unsubscribe = source?.subscribe((snapshot) => {
      const current = () => source === this.handle?.player?.playback && this.isConnected && source.snapshot().revision === snapshot.revision;
      if (!current()) return;
      if (nativeRevision !== undefined && nativeRevision !== snapshot.sourceRevision) this.sourceRevision += 1;
      nativeRevision = snapshot.sourceRevision;
      const binding = snapshot.documentBinding;
      if (this.mountedDocument && binding?.status === 'ready' && binding.attempt !== loopAttempt) {
        loopAttempt = binding.attempt;
        // Adoption maps or clears a loop by position; the whole-piece loop
        // instead follows each applied revision's extent.
        if (this.loopOn) this.applyLoop();
        if (!current()) return;
      }
      if (this.mountedDocument) {
        this.playbackReadiness = snapshot.readiness;
        this.playbackError = snapshot.error;
        this.setResolvedScore(snapshot.documentBinding?.applied ? snapshot.score : undefined);
        if (!current()) return;
        this.reflectDocumentState();
        if (!current()) return;
      }
      this.playbackPublisher.notify();
    });
    if (this.isConnected && revision <= this.sourceRevision && source === this.handle?.player?.playback) this.unbindPlayback = unsubscribe;
    else unsubscribe?.();
    if (!source) this.playbackPublisher.notify();
  }

  private reflectDocumentState(): void {
    const binding = this.documentBinding;
    const state = this.documentBlocked ? this.getAttribute('data-editor-state') : binding?.status ?? 'empty';
    if (state && this.getAttribute('data-editor-state') !== state) this.setAttribute('data-editor-state', state);
    const key = `${binding?.attempt}:${binding?.status}:${binding?.applied?.documentId}:${binding?.applied?.documentRevision}`;
    if (key !== this.documentStateKey) {
      this.documentStateKey = key;
      this.dispatchEvent(new CustomEvent('webscore:documentstatechange', {detail: binding, bubbles: true, composed: true}));
    }
  }

  private cancelLoad(preservePendingSource = false): void {
    this.loadToken += 1;
    const controller = this.loadController;
    this.loadController = undefined;
    controller?.abort();
    if (!preservePendingSource) {
      this.modulePendingSource?.release();
      this.modulePendingSource = undefined;
    }
  }

  /**
   * Dispatch a bubbling DOM event describing the note that just turned on/off,
   * so a sibling view element bound via `player="#id"` can highlight it.
   */
  private emitNote(type: 'webscore:noteon' | 'webscore:noteoff', note: Note, score: Score): void {
    const detail: ScorePlayerNoteEventDetail = {
      midi: noteMidi(note),
      startTime: noteOnsetSeconds(note, score),
    };
    if (type === 'webscore:noteon') this.activeNotes.set(note, detail);
    else this.activeNotes.delete(note);
    this.dispatchEvent(new CustomEvent(type, {detail, bubbles: true}));
  }

  private setResolvedScore(score: Score | undefined): void {
    if (this.mountedScore === score) return;
    this.mountedScore = score;
    this.dispatchEvent(new CustomEvent('webscore:scorechange', {detail: {score}, bubbles: true}));
  }

  private emitState(): void {
    const detail = this.getPlaybackSnapshot();
    if (detail) this.dispatchEvent(new CustomEvent('webscore:statechange', {detail, bubbles: true}));
  }

  protected async resolveScore(signal: AbortSignal): Promise<Score | undefined> {
    if (this.explicitScore) return this.explicitScore;
    const src = this.getAttribute('src');
    if (!src) return undefined;
    const format = (this.getAttribute('format') as ScoreFormat | null) ?? undefined;
    try {
      const io = await import('../../io/load');
      return await io.loadScoreFromUrl(src, {format, signal});
    } catch (error) {
      if (signal.aborted) return undefined;
      console.error(`[WebScore] <${this.localName}> failed to load`, src, error);
      throw error;
    }
  }

  /**
   * Build a soundfont synth when `sound-font` is a URL template containing
   * `{midi}` (one sample per MIDI note), sharing a single `AudioContext` with
   * the player. Otherwise returns empty options so the player lazily creates
   * its own context and the default oscillator synth.
   */
  protected buildSynth(): {
    synth?: HeadlessSynth;
    audioContext?: AudioContext;
  } {
    const template = this.getAttribute('sound-font');
    if (this.explicitSound || !template || !template.includes('{midi}')) {
      this.clearSoundfontSynth();
      return {};
    }
    const externalContext = this.explicitContext ?? (this.explicitDestination?.context as AudioContext | undefined);
    // Without an explicit context the sampler borrows the module scope's audio
    // environment and allocates nothing until preparation (DEC-068).
    if (!externalContext && this.moduleContext) {
      if (this.ownedSynth && !this.ownedSynthContext && this.ownedTemplate === template && this.ownedScope === this.moduleContext.audio) {
        return {synth: this.ownedSynth};
      }
      this.clearSoundfontSynth();
      const synth = createModuleSoundfont(this.moduleContext, template);
      this.ownedSynth = synth;
      this.ownedTemplate = template;
      this.ownedScope = this.moduleContext.audio;
      return {synth};
    }
    // Reuse the context + synth built for this template — re-rendering (attribute
    // changes, score swaps) must not stack up AudioContexts.
    if (
      this.ownedSynth &&
      this.ownedSynthContext &&
      this.ownedTemplate === template &&
      this.ownedSynthContext === (externalContext ?? this.ownedContext) &&
      this.ownedSynthContext.state !== 'closed'
    ) {
      return {synth: this.ownedSynth, audioContext: this.ownedSynthContext};
    }
    this.clearSoundfontSynth();
    let audioContext = externalContext;
    if (!audioContext) {
      const AudioCtor =
        globalThis.AudioContext ?? (globalThis as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
      if (!AudioCtor) return {};
      audioContext = new AudioCtor();
      this.ownedContext = audioContext;
    }
    const synth = createSoundfontSynth(audioContext, {
      resolveSample: (midi) => template.replace('{midi}', String(midi)),
    });
    this.ownedSynth = synth;
    this.ownedSynthContext = audioContext;
    this.ownedTemplate = template;
    return {synth, audioContext};
  }

  /** Dispose the element-owned SoundFont backend and only a context it created. */
  protected clearSoundfontSynth(): void {
    try {
      this.ownedSynth?.dispose?.();
    } catch {
      // Teardown remains best-effort for third-party structural backends.
    }
    const context = this.ownedContext;
    this.ownedSynth = undefined;
    this.ownedSynthContext = undefined;
    this.ownedTemplate = undefined;
    this.ownedScope = undefined;
    this.ownedContext = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }

  /** Release one connected lifetime. Borrowed score/rack/audio objects survive. */
  protected teardown(preservePendingSource = false): void {
    this.renderRequest += 1;
    this.cancelLoad(preservePendingSource);
    this.editorGeneration += 1;
    this.stopEditorDiscovery?.();
    this.stopEditorDiscovery = undefined;
    this.selectedEditor = undefined;
    this.editorResolution = undefined;
    this.documentBlocked = undefined;
    this.documentStateKey = '';
    this.removeAttribute('data-editor-state');
    this.clearStatus();
    this.preparationStatus?.destroy();
    this.preparationStatus = undefined;
    this.composedRack = undefined;
    this.unbindPlayback?.();
    this.unbindPlayback = undefined;
    const handle = this.handle;
    this.handle = undefined;
    this.mountedDocument = false;
    this.activeNotes.clear();
    this.setResolvedScore(undefined);
    this.sourceRevision += 1;
    this.playbackReadiness = 'disposed';
    this.playbackPublisher.notify();
    let cleanupError: unknown;
    try {
      handle?.destroy();
    } catch (error) {
      cleanupError ??= error;
    }
    try {
      this.clearSoundfontSynth();
    } catch (error) {
      cleanupError ??= error;
    }
    if (cleanupError !== undefined) throw cleanupError;
  }

  private bindModularContext(upstream: ModuleContext | undefined, state: 'ready' | 'pending' | 'missing'): void {
    this.releaseModularComposition();
    if (state === 'pending') {
      notifyModuleContext(this);
      this.publishModuleChange();
      return;
    }
    this.moduleUpstream = upstream;
    if (!upstream) {
      this.moduleAudio = new ModuleAudioEnvironment({context: this.explicitContext ?? this.explicitDestination?.context});
      upstream = new ModuleContext({id: `${this.moduleId}:root`, audio: this.moduleAudio,
        destination: () => this.explicitDestination});
    }
    let session = upstream.session;
    if (!session || this.getAttribute('session') === 'local') {
      const audio = upstream.audio;
      this.ownedSession = new SessionTransport(() => audio.peek()?.currentTime ?? 0, {
        onOperationError: (_operation, error) => this.reportPlaybackError(error),
      });
      session = this.ownedSession;
    }
    // Nested views and analysis borrow this player's playback by containment.
    this.moduleContext = upstream.derive({id: `${this.moduleId}:context`, session, target: this.moduleFacade,
      capabilities: upstream.capabilities.with(SCORE_PLAYBACK_OWNER, this)});
    this.moduleSessionUnsubscribe = session.subscribe((event) => {
      if (event.type === 'snapshot' || event.type === 'participants' || event.type === 'source-error') this.applyLoop();
      // A source-free player waiting for a score becomes the aggregate root
      // once nested members join its Session.
      if (event.type === 'participants' && !this.handle && !this.loadController && this.moduleContext &&
        !this.explicitScore && !this.getAttribute('src') && !this.hasEditorSource() && this.isAggregateRoot(this.moduleContext)) this.requestRender();
    });
    if (this.ownedSession) this.applyRate(false);
    this.syncSessionPreload();
    notifyModuleContext(this);
    this.requestRender();
  }

  /**
   * A player that owns its Session preloads every member as it joins
   * (DEC-069), so the transport, a nested desk's channels and the inserts on
   * them are real before the first play. `preload="none"` opts out.
   */
  private syncSessionPreload(): void {
    this.sessionPreloadRelease?.();
    this.sessionPreloadRelease = undefined;
    const session = this.ownedSession;
    const audio = this.moduleContext?.audio;
    if (!session || !audio || !preloadEnabled(this)) return;
    this.sessionPreloadRelease = keepSessionPreloaded(session, () => !audio.disposed && audioAvailable(() => audio.peek()),
      (error) => this.reportPlaybackError(error));
  }

  /** Re-derive this scope for a new upstream destination and re-route this player's output. */
  private followDestination(upstream: ModuleContext): boolean {
    const current = this.moduleContext!;
    const next = upstream.derive({id: current.id, session: current.session, target: this.moduleFacade,
      capabilities: upstream.capabilities.with(SCORE_PLAYBACK_OWNER, this)});
    if (this.moduleSource && !this.moduleSource.retarget(next)) return false;
    this.moduleUpstream = upstream;
    this.moduleContext = next;
    // Nested providers see the same destination-only change and follow it too.
    notifyModuleContext(this);
    this.publishModuleChange();
    return true;
  }

  private get moduleControlsVisible(): boolean {
    const controls = playerControlsAttr(this);
    return controls === 'show' || (!!this.ownedSession && controls !== 'hide');
  }

  private publishModuleChange(): void {
    for (const listener of [...this.moduleListeners]) {
      try { listener(); } catch (error) { this.reportPlaybackError(error); }
    }
    notifyModuleChange(this);
  }

  private releaseModuleSource(): void {
    this.moduleUnsubscribe?.();
    this.moduleUnsubscribe = undefined;
    const source = this.moduleSource;
    this.moduleSource = undefined;
    source?.dispose();
    this.publishModuleChange();
  }

  private releaseModularComposition(): void {
    this.renderRequest += 1;
    this.sessionPreloadRelease?.();
    this.sessionPreloadRelease = undefined;
    this.moduleSessionUnsubscribe?.();
    this.moduleSessionUnsubscribe = undefined;
    this.cancelLoad();
    const session = this.ownedSession;
    const audio = this.moduleAudio;
    this.ownedSession = undefined;
    this.moduleAudio = undefined;
    this.moduleContext = undefined;
    this.moduleUpstream = undefined;
    const clean = (callback: () => void) => { try { callback(); } catch (error) { this.reportPlaybackError(error); } };
    clean(() => this.replaceHandle(undefined));
    this.playbackReadiness = this.isConnected ? 'unavailable' : 'disposed';
    this.playbackError = undefined;
    this.playbackPublisher.notify();
    clean(() => this.releaseModuleSource());
    clean(() => session?.dispose());
    clean(() => audio?.dispose());
  }
}

/**
 * Make a player a block, as every view is (DEC-094), so a width given to it
 * holds: a zero-specificity rule in the root it is in, which a page's own
 * rule overrides. Its light DOM, where authored desks and parts live, is left alone.
 */
function blockDisplay(element: Element): void {
  adoptHostRule(element, 'block', (tag) => `:where(${tag}:not([hidden])) { display: block; }`);
}

/** Register `<score-player>` (or a custom tag), with no side effect on import. Idempotent and SSR-safe. */
export function defineScorePlayerElement(tag = 'score-player'): void {
  defineOnce(tag, ScorePlayerElement);
}
