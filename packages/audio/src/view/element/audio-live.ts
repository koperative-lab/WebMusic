import type {ModuleHandle} from '@webmusic/kernel/module';
import {observeCompanionTarget} from '../../play/element/internal/companion-target';
import {bindModuleAudioInput} from '../../play/element/internal/module-input';
// ============================================================================
// <audio-live> — a scrolling projection of a live AnalyserNode. The
// newest column is at the right edge and history slides left.
//
// Every other surface here draws data that already exists (a decoded clip, a
// peaks pyramid, a precomputed spectrogram); this one draws what was heard in
// the last seconds. What sounds this instant is a measurement, Analyze's.
//
// One element, three drawings, as <audio-view> keeps its drawings under one
// `type`: each appends one column per frame and scrolls, differing only in
// what a column holds and how it is painted (DEC-161).
//
// Attributes: type input port window-seconds width height wave-color color-map
//             pitch-color min-pitch max-pitch
// Properties: .analyser .inputModule
// Events: webaudio:error — source access or drawing failed.
//
// There is deliberately no dB-range attribute: the window a byte frequency
// frame is scaled into belongs to the analyser's own minDecibels/maxDecibels,
// and the analyser here is BORROWED. Writing to it would silently change what
// every other reader of the same tap sees.
// ============================================================================

import {
  createLiveViewController,
  type LiveProjectionType,
  type LiveViewController,
} from '../headless/live';
import {paintLiveProjection} from '../render/live';
import {
  HTMLElementBase,
  cssSizeAttr,
  defineOnce,
  numAttr,
  upgradeProperties,
} from './internal/base';
import {applyAudioPresenterSurface, prepareAudioViewHost} from './internal/surface';
import {mountCanvasStage, type CanvasStageHandle} from '@webmusic/ui/stage';
import type {StatusState} from '@webmusic/ui/status';
import {AUDIO_VIEW_STYLE_CONTRACTS} from './internal/style-contracts';

/** Which drawing the live columns get. */
export type AudioLiveType = LiveProjectionType;

const TYPES: ReadonlySet<string> = new Set(['waveform', 'spectrogram', 'pitch'] satisfies AudioLiveType[]);

/** Anything that can hand over a live analyser. */
interface AnalyserSource extends Element {
  loading?: boolean;
  loadError?: Error;
  analyser?: AnalyserNode;
  inputAnalyser?: AnalyserNode;
  recorder?: {inputAnalyser?: AnalyserNode};
  player?: {analyser?: AnalyserNode};
}

/**
 * `<audio-live>` — draw what is being heard right now.
 *
 * ```html
 * <audio-recorder id="rec"></audio-recorder>
 * <audio-live input="#rec" type="waveform" window-seconds="4"></audio-live>
 * <audio-live input="#rec" type="pitch"></audio-live>
 * ```
 *
 * Point `input` at anything exposing an `AnalyserNode` — the recorder, a
 * player, an `<audio-meter>` — or assign `.analyser` directly. Such a node is
 * **borrowed**: this element never creates, mutates or disposes it, so several
 * views can read the same tap. With `port`, the element instead taps the input
 * module's audio output of that name, as Analyze's tools do, and owns only
 * that tap.
 */
export class AudioLiveElement extends HTMLElementBase {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_VIEW_STYLE_CONTRACTS['audio-live'];
  /** How a host makes it as tall as a box (DEC-094), applied by Kernel `fitElementHeight`. Its `height` attribute is the drawing's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: 32} as const);
  static get observedAttributes(): string[] {
    return ['type', 'input', 'port', 'window-seconds', 'width', 'height', 'wave-color', 'color-map', 'pitch-color', 'min-pitch', 'max-pitch'];
  }

  private explicitAnalyser?: AnalyserNode;
  private boundAnalyser?: AnalyserNode;
  private readonly controller: LiveViewController = createLiveViewController();
  private presenter?: CanvasStageHandle;
  /** Whether the mounted stage runs its frame loop: only while a source exists. */
  private presenterAnimates = false;
  private sourceTarget?: AnalyserSource;
  private sourceLoading = false;
  private sourceError?: Error;
  private frameError?: Error;
  private stopSourceObservation?: () => void;
  private detachSource?: () => void;
  /** The analyser of this element's own tap on the port `port` names, while it lasts. */
  private tappedAnalyser?: AnalyserNode;
  private ownedWidth?: string;

  connectedCallback(): void {
    upgradeProperties(this, ['inputModule', 'analyser']);
    this.controller.setType(this.type);
    this.controller.setWindowSeconds(this.windowSeconds);
    // Resolve first so the stage mounts once, already knowing whether it animates.
    this.resolveSource();
    if (!this.presenter) this.mountPresenter();
  }

  disconnectedCallback(): void {
    this.stopSourceObservation?.();
    this.stopSourceObservation = undefined;
    this.detachSource?.();
    this.detachSource = undefined;
    this.sourceTarget = undefined;
    this.boundAnalyser = undefined;
    this.sourceLoading = false;
    this.sourceError = undefined;
    this.frameError = undefined;
    this.presenter?.destroy();
    this.presenter = undefined;
    this.controller.setAnalyser(undefined);
  }

  attributeChangedCallback(name?: string, previous?: string | null, next?: string | null): void {
    if (!this.isConnected || previous === next) return;
    if (name === 'input' || name === 'port') {
      this.resolveSource();
    } else if (name === 'type') {
      this.controller.setType(this.type);
      this.presenter?.update();
    } else if (name === 'window-seconds') {
      this.controller.setWindowSeconds(this.windowSeconds);
      this.presenter?.update();
    } else if (name === 'height' || name === 'width') {
      this.applySize();
      this.presenter?.update();
    } else {
      this.presenter?.redraw();
    }
  }

  /** Which drawing the columns get: `waveform` (default), `spectrogram` or `pitch`. */
  get type(): AudioLiveType {
    const raw = this.getAttribute('type');
    return raw != null && TYPES.has(raw) ? (raw as AudioLiveType) : 'waveform';
  }

  set type(type: AudioLiveType) {
    this.setAttribute('type', type);
  }

  /** How much history the strip holds. Defaults to 5 seconds. */
  get windowSeconds(): number {
    return Math.max(0.5, numAttr(this, 'window-seconds', 5));
  }

  /**
   * The module whose player this view taps (DEC-094), as a Score view's
   * `.inputModule` names its source: `null` follows nothing, a module follows
   * the Element that owns it (through any relays), and `undefined` falls back
   * to the `input` selector, then the enclosing player. A host that cables
   * views hands them the module a cord carries.
   */
  set inputModule(module: ModuleHandle | null | undefined) {
    if (module === this.assignedModule) return;
    this.assignedModule = module;
    if (this.isConnected) this.resolveSource();
  }
  get inputModule(): ModuleHandle | null | undefined { return this.assignedModule; }
  private assignedModule?: ModuleHandle | null;

  /** Borrow an analyser directly (overrides `input`). Never disposed here. */
  set analyser(analyser: AnalyserNode | undefined) {
    this.explicitAnalyser = analyser;
    this.refreshSource();
  }

  get analyser(): AnalyserNode | undefined {
    return this.explicitAnalyser ?? this.boundAnalyser;
  }

  /** True while a source is connected and columns are arriving. */
  get live(): boolean {
    return this.analyser !== undefined;
  }

  // --- wiring ---

  private resolveSource(): void {
    this.stopSourceObservation?.();
    this.stopSourceObservation = undefined;
    this.detachSource?.();
    this.detachSource = undefined;
    this.sourceTarget = undefined;
    this.sourceError = undefined;
    this.tappedAnalyser = undefined;
    if (this.getAttribute('port') !== null) {
      // A `port` names the module's audio output to tap, as an Analyze tool's does (DEC-161).
      let active = true;
      const stop = bindModuleAudioInput(this, this.assignedModule, ({analyser, error}) => {
        if (!active) return;
        this.tappedAnalyser = analyser;
        this.sourceError = error === undefined ? undefined : error instanceof Error ? error : new Error(String(error));
        if (this.sourceError) this.dispatchError(this.sourceError);
        this.refreshSource();
      }, () => active && this.isConnected);
      this.stopSourceObservation = () => { active = false; this.tappedAnalyser = undefined; stop(); };
      this.refreshSource();
      return;
    }
    // `.inputModule`, then `input`, names the player; without either, the enclosing player scope is followed.
    this.stopSourceObservation = observeCompanionTarget(this, (element, state) => {
      this.detachSource?.();
      this.detachSource = undefined;
      this.sourceTarget = element as AnalyserSource | undefined;
      this.sourceError = state === 'invalid' ? new Error('Invalid input selector')
        : state === 'ambiguous' ? new Error('Source selector matches multiple elements') : undefined;
      const target = this.sourceTarget;
      if (target) {
        const refresh = (event: Event) => { if (event.target === target) this.refreshSource(); };
        const events = ['webaudio:loadstatechange', 'webaudio:sourcechange', 'webaudio:playerchange',
          'webaudio:loaded', 'webaudio:statechange', 'webaudio:recordingstart', 'webaudio:recorded'];
        for (const name of events) target.addEventListener(name, refresh);
        this.detachSource = () => { for (const name of events) target.removeEventListener(name, refresh); };
      }
      this.refreshSource();
    }, this.assignedModule);
  }

  private refreshSource(): void {
    this.boundAnalyser = this.tappedAnalyser;
    this.sourceLoading = false;
    const target = this.sourceTarget;
    if (target && !this.explicitAnalyser) {
      try {
        this.sourceLoading = target.loading === true;
        this.sourceError = target.loadError;
        if (!this.sourceLoading && !this.sourceError) {
          this.boundAnalyser = target.analyser ?? target.inputAnalyser ??
            target.recorder?.inputAnalyser ?? target.player?.analyser;
        }
      } catch (error) {
        this.sourceError = error instanceof Error ? error : new Error(String(error));
        this.dispatchError(this.sourceError);
      }
    }
    this.controller.setAnalyser(this.analyser);
    // Waiting for a source is idle: the stage only runs its frame loop while
    // there is an analyser to sample, so the stage is remounted when that flips.
    if (this.presenter && this.presenterAnimates !== (this.analyser !== undefined)) this.mountPresenter();
    else this.presenter?.update();
  }

  private applySize(): void {
    const host = this as unknown as HTMLElement;
    prepareAudioViewHost(host);
    host.style.setProperty('height', cssSizeAttr(this, 'height') ?? '4rem');
    // `width` is a default, like an <img>'s: only a width this element wrote is ever removed.
    const width = cssSizeAttr(this, 'width');
    if (width) { host.style.setProperty('width', width); this.ownedWidth = width; }
    else if (this.ownedWidth !== undefined) {
      if (host.style.getPropertyValue('width') === this.ownedWidth) host.style.removeProperty('width');
      this.ownedWidth = undefined;
    }
  }

  private mountPresenter(): void {
    this.applySize();
    this.presenter?.destroy();
    this.presenterAnimates = this.analyser !== undefined;
    this.presenter = mountCanvasStage(
      this,
      {
        draw: (frame) => {
          this.controller.capture(frame.time);
          paintLiveProjection(frame, this.controller.buffer, this.type, {
            waveColor: this.getAttribute('wave-color') ?? 'currentColor',
            colorMap: this.getAttribute('color-map') ?? undefined,
            pitchColor: this.getAttribute('pitch-color') ?? 'var(--wm-audio-live-pitch, var(--wm-foreground, light-dark(#111, #eee)))',
            guideColor: 'var(--wm-audio-live-guide, var(--wm-border, light-dark(#d8d8d8, #333)))',
            minPitch: numAttr(this, 'min-pitch', 36),
            maxPitch: numAttr(this, 'max-pitch', 84),
          });
          this.frameError = undefined;
        },
        status: () => this.status(),
      },
      {
        label: this.getAttribute('aria-label') ?? 'Live audio',
        animate: this.presenterAnimates,
        fallbackWidth: 320,
        fallbackHeight: numericSize(this.getAttribute('height'), 64),
        onError: (error) => {
          this.frameError = error instanceof Error ? error : new Error(String(error));
          this.dispatchError(this.frameError);
        },
      },
    );
    applyAudioPresenterSurface(
      this as unknown as HTMLElement,
      this.presenter.element,
      'audio-live',
      'stage',
    );
  }

  private status(): StatusState {
    if (!this.explicitAnalyser && this.sourceLoading) return {kind: 'loading', message: 'Loading audio source'};
    if (!this.explicitAnalyser && this.sourceError) return {kind: 'error', message: this.sourceError.message};
    if (!this.analyser) {
      return {kind: 'waiting', message: 'Waiting for a live audio source'};
    }
    if (this.frameError) return {kind: 'error', message: this.frameError.message};
    return this.controller.buffer?.length
      ? {kind: 'ready'}
      : {kind: 'waiting', message: 'Waiting for a live audio frame'};
  }

  private dispatchError(error: unknown): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    this.dispatchEvent(
      new CustomEvent('webaudio:error', {
        detail: {error: normalized},
        bubbles: true,
        composed: true,
      }),
    );
  }
}

function numericSize(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Register `<audio-live>` (or a custom tag). Idempotent, SSR-safe. */
export function defineAudioLiveElement(tag = 'audio-live'): void {
  defineOnce(tag, AudioLiveElement);
}
