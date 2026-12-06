// ============================================================================
// <audio-meter> — one compact live monitor, eight display types (DEC-156,
// DEC-159).
//
// AudioMeterController owns or borrows Web Audio resources. AudioMeterDisplay
// reduces its windows into one snapshot per frame. @webmusic/ui's canvas stage
// owns the surface and frame scheduling; the render painters draw the
// snapshot with a palette resolved from this element's CSS tokens. The frame,
// its box and its palette are the ones the four Analyze tools draw in
// (internal/display/frame.ts). This element is the small, inheritable browser
// composition boundary between them.
//
// Attributes: input port type theme size width height mode bands aria-label
//             window-seconds loudness-mode reference-dbfs fft-size
//             smoothing-time-constant level-scale peak-decay
// A probe, a freeze or a trigger is an Analyze tool's: <audio-spectrum>,
// <audio-oscilloscope>, <audio-level> and <audio-transient> have no display
// here (DEC-157), nor a scrolling waveform or spectrogram, which is
// <audio-live-view>'s (DEC-159).
// Legacy CSS vars: --wameter-bg --wameter-track --wameter-fill
//                  --wameter-peak --wameter-height
// Semantic CSS vars: --wm-meter-* --wm-audio-meter-* --wm-surface --wm-accent
//                    --wm-danger --wm-foreground --wm-foreground-muted
// ============================================================================

import {
  mountCanvasStage,
  type CanvasStageFrame,
} from '@webmusic/ui/stage';
import type {StatusState} from '@webmusic/ui/status';
import {
  AudioMeterController,
  type AudioMeterControllerOptions,
} from '../headless/meter';
import {
  AUDIO_METER_DISPLAY_TYPES,
  AudioMeterDisplay,
  type AudioMeterDisplayOptions,
  type AudioMeterDisplaySource,
  type AudioMeterDisplaySnapshot,
  type AudioMeterDisplayType,
} from '../headless/meter-display';
import {
  createAudioMeterPainter,
  type AudioMeterFrame,
  type AudioMeterPainter,
  type AudioMeterTheme,
} from '../render/meter-display';
import {defaultPalette} from '../render/palette';
import {WebMusicElement, cssSizeAttr, numAttr, upgradeProperties} from './internal/base';
import {
  AnalyzePaletteCache,
  applyAnalyzeBox,
  createAnalyzeFrame,
  frameCss,
  type AnalyzeSize,
} from './internal/display/frame';
import type {ModuleHandle} from '@webmusic/kernel/module';
import {bindModuleAudioInput} from '../../play/element/internal/module-input';
import {observeCompanionTarget} from '../../play/element/internal/companion-target';
import {AUDIO_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

/** What a meter without a source reads: silence, so it is drawn at rest (DEC-082). */
const SILENCE: AudioMeterDisplaySource = (() => {
  const time = new Float32Array(2048);
  const frequency = new Float32Array(1024);
  const decibels = new Float32Array(1024).fill(-Infinity);
  return {frequencyInfo: undefined, readTimeDomain: () => time, readFrequency: () => frequency,
    readFrequencyDecibels: () => decibels, readStereo: () => undefined};
})();

/** Borrowed nonvisual player capability; monitoring never owns its transport. */
export interface AudioMeterPlayer {
  readonly analyser?: AnalyserNode;
  readonly loading?: boolean;
  readonly loadError?: unknown;
  on?(event: 'sourcechange' | 'load', listener: () => void): () => void;
}

/** The mounted surface a subclass may replace through `mountMeterUI`. */
export interface AudioMeterSurfaceHandle {
  element: HTMLElement;
  /** Paint one frame now; the default surface also repaints on its own animation frames. */
  redraw(): void;
  /** Rename the surface in place. */
  updateLabel(label: string): void;
  destroy(): void;
}

/** Attributes that feed the controller's options rather than the display. */
const TUNING_ATTRIBUTES: readonly string[] = [
  'fft-size',
  'smoothing-time-constant',
  'level-scale',
  'peak-decay',
];

/** Attributes that reconfigure the display reduction without a remount. */
const DISPLAY_ATTRIBUTES: readonly string[] = [
  'window-seconds',
  'loudness-mode',
  'reference-dbfs',
  'bands',
];

const TYPE_LABELS: Record<AudioMeterDisplayType, string> = {
  vu: 'VU meter',
  ppm: 'Programme peak meter',
  peak: 'Peak meter',
  loudness: 'Loudness meter',
  history: 'Loudness history',
  rta: 'Band levels',
  stereometer: 'Stereometer',
  tuner: 'Tuner',
};

/** Size presets: each caps the adaptive height at one of the UI kit's surface tiers. */
export type AudioMeterSize = AnalyzeSize;

/**
 * Width-to-height ratio each display keeps while its container is narrower
 * than the preset cap allows, so a phone-width meter shrinks with its column
 * instead of keeping a desktop height.
 */
const TYPE_ASPECT: Record<AudioMeterDisplayType, number> = {
  vu: 2.6,
  ppm: 2.6,
  peak: 3,
  loudness: 2.2,
  history: 3,
  rta: 3,
  stereometer: 2.6,
  tuner: 2.6,
};

/**
 * The meter's frame (frame.ts) with the chains its tokens had before DEC-159:
 * the tag's, the meter family's, the component's, then the legacy aliases.
 * The probe reads the fill as ink, the track as grid, the peak as danger.
 */
const METER_CSS = frameCss({
  height: ['--wm-audio-meter-height', '--wm-meter-height', '--wameter-height'],
  minHeight: ['--wm-audio-meter-min-height', '--wm-meter-min-height'],
  background: ['--wm-audio-meter-surface-background', '--wm-meter-surface-background', '--wm-component-background', '--wm-meter-background', '--wameter-bg'],
  border: ['--wm-audio-meter-surface-border', '--wm-meter-surface-border', '--wm-component-border'],
  radius: ['--wm-audio-meter-surface-radius', '--wm-meter-surface-radius', '--wm-component-radius'],
  padding: ['--wm-audio-meter-surface-padding', '--wm-meter-surface-padding', '--wm-component-padding'],
  probe:
    'color:var(--wameter-fill, var(--wm-meter-fill, var(--wm-accent, var(--wm-foreground, light-dark(#111, #eee)))));' +
    'border-color:var(--wameter-track, var(--wm-meter-track, var(--wm-surface-muted, light-dark(#e4e4e4, #2a2a2a))));' +
    'outline-color:var(--wameter-peak, var(--wm-meter-peak, var(--wm-danger, #e0445b)));' +
    'caret-color:var(--wm-meter-muted, var(--wm-foreground-muted, light-dark(#777, #aaa)));' +
    'border-bottom-color:var(--wm-meter-warning, var(--wm-warning, #dea028));' +
    'font-family:var(--wm-font-mono, ui-monospace, monospace)',
});

export class AudioMeterElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_ANALYZE_STYLE_CONTRACTS['audio-meter'];
  /** How a host makes it as tall as a box (DEC-094), applied by Kernel `fitElementHeight`. Its `height` attribute is the meter's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: 32} as const);
  // Listed literally (plus the shared tuning spread) so the documentation
  // parameter catalog can be checked against this exact order.
  static get observedAttributes(): string[] {
    return [
      'input', 'port', 'type', 'theme', 'size', 'width', 'height', 'mode', 'bands', 'aria-label',
      'window-seconds', 'loudness-mode', 'reference-dbfs',
      ...TUNING_ATTRIBUTES,
    ];
  }

  protected root?: ShadowRoot;
  private contextRef?: BaseAudioContext;
  private analyserRef?: AnalyserNode;
  private meter?: AudioMeterController;
  private explicitPlayer?: AudioMeterPlayer;
  private boundPlayer?: AudioMeterPlayer;
  private playerAnalyser?: AnalyserNode;
  private playerError?: Error;
  /** The `input` target or enclosing player element, read only for source readiness. */
  private ownerTarget?: {readonly loading?: boolean; readonly loadError?: unknown};
  private playerUnbind: Array<() => void> = [];
  private bindingRevision = 0;
  private refreshingPlayer = false;
  private presenter?: AudioMeterSurfaceHandle;
  private display?: AudioMeterDisplay;
  private painter?: AudioMeterPainter;
  private readonly palette = new AnalyzePaletteCache(defaultPalette());
  private latest?: AudioMeterDisplaySnapshot;
  private frameError?: Error;
  /** The framed surface host and its token probe, created once with the style. */
  private frame?: HTMLElement;
  private probe?: HTMLElement;
  /** Whether this element wrote the host's inline width from its `width` attribute. */
  private appliedHostWidth = false;
  private assignedModule?: ModuleHandle | null;
  get inputModule(): ModuleHandle | null | undefined { return this.assignedModule; }
  set inputModule(value: ModuleHandle | null | undefined) {
    this.assignedModule = value;
    if (this.isConnected) this.bindPlayer();
  }

  protected override onMount(): void {
    // Register rollback before lazy-property setters can rebuild resources.
    this.own(() => this.teardown());
    upgradeProperties(this, ['context', 'analyser', 'player', 'inputModule', 'type', 'theme', 'size', 'width', 'height']);
    if (!this.root) this.root = this.attachShadow({mode: 'open'});
    if (!this.meter) this.meter = this.buildController();
    this.display ??= this.createMeterDisplay(this.displayOptions);
    this.painter ??= this.createMeterPainter();
    this.mountCurrentUI();
    this.bindPlayer();
  }

  attributeChangedCallback(name?: string): void {
    if (!this.isConnected) return;
    if (name === 'input' || name === 'port') {
      this.bindPlayer();
      return;
    }
    if (name === 'aria-label') {
      this.presenter?.updateLabel(this.accessibleName);
      return;
    }
    if (name === 'theme') {
      this.palette.invalidate();
      this.presenter?.redraw();
      return;
    }
    if (name === 'type' || name === 'mode') {
      this.applyDisplayOptions();
      this.applyFrameSize();
      this.presenter?.updateLabel(this.accessibleName);
      this.syncStereo();
      this.presenter?.redraw();
      return;
    }
    if (name === 'size' || name === 'width' || name === 'height') {
      // The stage observes the frame, so a new box repaints on its own.
      this.applyFrameSize();
      return;
    }
    if (name !== undefined && DISPLAY_ATTRIBUTES.includes(name)) {
      this.applyDisplayOptions();
      this.presenter?.redraw();
      return;
    }
    if (name !== undefined && TUNING_ATTRIBUTES.includes(name)) {
      // Keep the caller's pass-through route connected while changing tuning.
      // Supplying defaults also makes removing an attribute restore its default.
      try {
        this.meter?.configure({
          fftSize: 1024, smoothingTimeConstant: 0.8, levelScale: 1.8, peakDecay: 0.012,
          ...this.meterTuning,
        });
      } catch (error) {
        this.onMeterError(error);
      }
      this.applyDisplayOptions();
      return;
    }
    this.presenter?.redraw();
  }

  /** Borrow a player directly; this takes precedence over the `player` selector. */
  set player(player: AudioMeterPlayer | undefined) {
    this.explicitPlayer = player;
    if (player) {
      this.contextRef = undefined;
      this.analyserRef = undefined;
    }
    if (!this.isConnected) this.rebuild();
    this.bindPlayer();
  }
  get player(): AudioMeterPlayer | undefined {
    return this.explicitPlayer ?? this.boundPlayer;
  }

  /** Build a transparent tap on this context (input -> analyser -> output). */
  set context(context: BaseAudioContext | undefined) {
    this.replaceSource(context ? {context} : undefined);
  }
  get context(): BaseAudioContext | undefined {
    return this.contextRef;
  }

  /** Monitor an existing AnalyserNode without owning or disconnecting it. */
  set analyser(analyser: AnalyserNode | undefined) {
    this.replaceSource(analyser ? {analyser} : undefined);
  }
  get analyser(): AnalyserNode | undefined {
    return this.meter?.analyser ?? this.analyserRef ?? this.playerAnalyser;
  }

  /** Input of the context-owned transparent tap. */
  get input(): AudioNode | undefined {
    return this.meter?.input;
  }

  /** Output of the context-owned transparent tap. */
  get output(): AudioNode | undefined {
    return this.meter?.output;
  }

  /** Selected display type; reflects the `type` attribute. */
  get type(): AudioMeterDisplayType {
    return this.meterType;
  }
  set type(value: AudioMeterDisplayType) {
    this.setAttribute('type', value);
  }

  /** Selected palette; reflects the `theme` attribute. */
  get theme(): AudioMeterTheme {
    return this.getAttribute('theme') === 'color' ? 'color' : 'mono';
  }
  set theme(value: AudioMeterTheme) {
    this.setAttribute('theme', value);
  }

  /** Size preset; reflects the `size` attribute. Unknown values read as `md`. */
  get size(): AudioMeterSize {
    const raw = this.getAttribute('size');
    return raw === 'sm' || raw === 'lg' ? raw : 'md';
  }
  set size(value: AudioMeterSize) {
    this.setAttribute('size', value);
  }

  /** Explicit host width as a CSS length (a bare number is pixels); `undefined` is fluid. */
  get width(): string | undefined {
    return cssSizeAttr(this, 'width');
  }
  set width(value: string | number | undefined) {
    if (value === undefined || value === null || value === '') this.removeAttribute('width');
    else this.setAttribute('width', String(value));
  }

  /** Explicit frame height as a CSS length (a bare number is pixels); `undefined` is adaptive. */
  get height(): string | undefined {
    return cssSizeAttr(this, 'height');
  }
  set height(value: string | number | undefined) {
    if (value === undefined || value === null || value === '') this.removeAttribute('height');
    else this.setAttribute('height', String(value));
  }

  /** The most recently painted reduction, for readouts and tests. */
  get snapshot(): AudioMeterDisplaySnapshot | undefined {
    return this.latest;
  }

  /**
   * `type` wins; a legacy `mode` maps level to the VU dial and spectrum to the
   * band levels, the meter's one spectral display since DEC-157.
   */
  protected get meterType(): AudioMeterDisplayType {
    const type = this.getAttribute('type');
    if (type && (AUDIO_METER_DISPLAY_TYPES as readonly string[]).includes(type)) return type as AudioMeterDisplayType;
    return this.getAttribute('mode') === 'spectrum' ? 'rta' : 'vu';
  }

  /** Display reduction options read from attributes. */
  protected get displayOptions(): AudioMeterDisplayOptions {
    const loudnessMode = this.getAttribute('loudness-mode');
    const gain = this.optionalNumber('level-scale', 0);
    const peakDecay = this.optionalNumber('peak-decay', 0);
    return {
      type: this.meterType,
      windowSeconds: numAttr(this, 'window-seconds', 4, 0.5),
      loudnessMode: loudnessMode === 'short-term' || loudnessMode === 'rms-fast' || loudnessMode === 'rms-slow'
        ? loudnessMode : 'momentary',
      referenceDbfs: numAttr(this, 'reference-dbfs', -18),
      bands: this.getAttribute('bands') === 'octave' ? 'octave' : 'third',
      gain: gain ?? 1.8,
      peakDecay: peakDecay ?? 0.012,
    };
  }

  /**
   * Analyser and level knobs read from attributes. An absent or unparsable one
   * is omitted so the controller keeps its own default rather than receiving a
   * value this element invented.
   */
  protected get meterTuning(): AudioMeterControllerOptions {
    const fftSize = this.optionalNumber('fft-size', 32, 32_768);
    const smoothingTimeConstant = this.optionalNumber('smoothing-time-constant', 0, 1);
    const levelScale = this.optionalNumber('level-scale', 0);
    const peakDecay = this.optionalNumber('peak-decay', 0);
    return {
      ...(fftSize === undefined ? {} : {fftSize}),
      ...(smoothingTimeConstant === undefined ? {} : {smoothingTimeConstant}),
      ...(levelScale === undefined ? {} : {levelScale}),
      ...(peakDecay === undefined ? {} : {peakDecay}),
    };
  }

  /** Replace this hook to customize analyser configuration or controller type. */
  protected createMeterController(options: AudioMeterControllerOptions): AudioMeterController {
    return new AudioMeterController(options);
  }

  /** Replace this hook to change how analyser windows are reduced per type. */
  protected createMeterDisplay(options: AudioMeterDisplayOptions): AudioMeterDisplay {
    return new AudioMeterDisplay(options);
  }

  /** Replace this hook to draw the stock snapshots differently. */
  protected createMeterPainter(): AudioMeterPainter {
    return createAudioMeterPainter();
  }

  /**
   * Replace this hook to provide a completely custom surface while retaining
   * ownership. The default mounts the UI kit's canvas stage and paints every
   * animation frame through {@link paintMeterFrame}.
   */
  protected mountMeterUI(
    host: HTMLElement,
    controller: AudioMeterController | undefined,
  ): AudioMeterSurfaceHandle {
    void controller;
    const stage = mountCanvasStage(
      host,
      {
        draw: (frame) => this.paintMeterFrame(frame),
        status: () => this.meterStatus(),
      },
      {
        label: this.accessibleName,
        animate: true,
        fallbackWidth: 320,
        fallbackHeight: 96,
        classNames: {root: 'wrap'},
        parts: {root: 'wrap'},
        onError: (error) => {
          this.frameError = error instanceof Error ? error : new Error(String(error));
          this.latest = undefined;
          this.onMeterError(error);
        },
      },
    );
    return {
      element: stage.element,
      redraw: () => stage.redraw(),
      updateLabel: (label) => stage.element.setAttribute('aria-label', label),
      destroy: () => stage.destroy(),
    };
  }

  /** Capture the current window and paint it. Called once per presenter frame. */
  protected paintMeterFrame(frame: CanvasStageFrame | AudioMeterFrame): void {
    const controller = this.meter;
    const display = this.display;
    const painter = this.painter;
    if (!display || !painter) {
      this.latest = undefined;
      return;
    }
    const time = 'time' in frame && Number.isFinite(frame.time) ? frame.time : nowMs();
    const palette = this.palette.read(time, this.theme, this.probe, this.frame);
    if (!controller?.analyser) {
      // No source yet: the meter is drawn at rest, under the waiting
      // indicator (DEC-052, DEC-082). Nothing is read, so there is no snapshot.
      this.latest = undefined;
      painter.paint(frame, display.capture(SILENCE, time), palette);
      return;
    }
    const snapshot = display.capture(controller, time);
    this.latest = snapshot;
    painter.paint(frame, snapshot, palette);
    this.frameError = undefined;
  }

  /** Presenter read/scheduling failures are observable without breaking its loop. */
  protected onMeterError(error: unknown): void {
    if (typeof CustomEvent !== 'undefined') {
      this.dispatchEvent(
        new CustomEvent('webaudio:error', {
          detail: error,
          bubbles: true,
          composed: true,
        }),
      );
    }
  }

  /** Rebuild the controller for a new audio source, then remount the presenter. */
  protected rebuild(): void {
    // Construct and validate the replacement before disconnecting a usable tap.
    const candidate = this.buildController();
    const previous = this.meter;
    try {
      this.presenter?.destroy();
      this.presenter = undefined;
      this.meter = candidate;
      this.display?.clear();
      this.latest = undefined;
      this.mountCurrentUI();
    } catch (error) {
      try { candidate?.dispose(); } catch { /* preserve replacement failure */ }
      this.meter = previous;
      this.presenter = undefined;
      try { this.mountCurrentUI(); } catch { /* keep the original failure */ }
      throw error;
    }
    try { previous?.dispose(); } catch (error) { this.onMeterError(error); }
  }

  protected teardown(): void {
    this.unbindPlayer();
    let firstError: unknown;
    try {
      this.presenter?.destroy();
    } catch (error) {
      firstError ??= error;
    }
    this.presenter = undefined;
    try {
      this.meter?.dispose();
    } catch (error) {
      firstError ??= error;
    }
    this.meter = undefined;
    this.display?.clear();
    this.latest = undefined;
    this.frameError = undefined;
    if (firstError !== undefined) throw firstError;
  }

  private get accessibleName(): string {
    return this.getAttribute('aria-label') ?? TYPE_LABELS[this.meterType];
  }

  private meterStatus(): StatusState {
    const source = this.contextRef || this.analyserRef ? undefined : this.explicitPlayer ?? this.ownerTarget;
    if (source?.loading) return {kind: 'loading', message: 'Loading audio source.'};
    if (source?.loadError) {
      return {kind: 'error', message: source.loadError instanceof Error ? source.loadError.message : String(source.loadError)};
    }
    if (source && this.playerError) return {kind: 'error', message: this.playerError.message};
    if (this.meter?.analyser && this.frameError) return {kind: 'error', message: this.frameError.message};
    return this.meter?.analyser
      ? {kind: 'ready'}
      : {kind: 'waiting', message: 'Waiting for an audio source.'};
  }

  private applyDisplayOptions(): void {
    try {
      this.display?.configure(this.displayOptions);
    } catch (error) {
      this.onMeterError(error);
    }
  }

  /** Attach the stereo branch for the types that read it; release it otherwise. */
  private syncStereo(): void {
    const controller = this.meter;
    if (!controller) return;
    try {
      if (this.display?.wantsStereo && controller.analyser) controller.attachStereo();
      else controller.releaseStereo();
    } catch (error) {
      this.onMeterError(error);
    }
  }

  private replaceSource(
    source: {context: BaseAudioContext} | {analyser: AnalyserNode} | undefined,
  ): void {
    const previousContext = this.contextRef;
    const previousAnalyser = this.analyserRef;
    if (source && 'context' in source) {
      if (source.context === previousContext && this.meter) return;
      this.contextRef = source.context;
      this.analyserRef = undefined;
    } else if (source && 'analyser' in source) {
      if (source.analyser === previousAnalyser && this.meter) return;
      this.contextRef = undefined;
      this.analyserRef = source.analyser;
    } else {
      this.contextRef = undefined;
      this.analyserRef = undefined;
    }
    try {
      this.rebuild();
      this.bindPlayer();
    } catch (error) {
      this.contextRef = previousContext;
      this.analyserRef = previousAnalyser;
      throw error;
    }
  }

  private buildController(): AudioMeterController | undefined {
    const tuning = this.meterTuning;
    if (this.analyserRef) return this.createMeterController({...tuning, analyser: this.analyserRef});
    if (this.contextRef) return this.createMeterController({...tuning, context: this.contextRef});
    if (this.playerAnalyser) return this.createMeterController({...tuning, analyser: this.playerAnalyser});
    return undefined;
  }

  /** Without an assigned `.player` object, the meter taps a module audio input (DEC-068). */
  private usesModuleInput(): boolean {
    return !this.explicitPlayer;
  }

  private bindPlayer(): void {
    const revision = this.unbindPlayer();
    if (revision !== this.bindingRevision || !this.isConnected || this.contextRef || this.analyserRef) return;
    if (this.usesModuleInput()) {
      // The owner of the assigned module, or the one found by `input` or containment, gives the meter its readiness (DEC-094).
      if (this.assignedModule !== null) {
        let detach: (() => void) | undefined;
        const stop = observeCompanionTarget(this, (element) => {
          detach?.(); detach = undefined;
          if (revision !== this.bindingRevision) return;
          this.ownerTarget = element as AudioMeterElement['ownerTarget'];
          this.presenter?.redraw();
          if (!element) return;
          const refresh = (): void => { if (revision === this.bindingRevision) this.presenter?.redraw(); };
          const names = ['webaudio:sourcechange', 'webaudio:loaded', 'webaudio:playerchange', 'webaudio:loadstatechange'];
          for (const name of names) element.addEventListener(name, refresh);
          detach = () => { for (const name of names) element.removeEventListener(name, refresh); };
        }, this.assignedModule);
        this.playerUnbind.push(() => { stop(); detach?.(); detach = undefined; this.ownerTarget = undefined; });
      }
      this.playerUnbind.push(bindModuleAudioInput(this, this.assignedModule, ({analyser, error}) => {
        if (revision !== this.bindingRevision || !this.isConnected) return;
        this.playerAnalyser = analyser;
        this.playerError = error === undefined ? undefined : error instanceof Error ? error : new Error(String(error));
        try { this.rebuild(); } catch (failure) { this.onMeterError(failure); }
        if (error) this.onMeterError(error);
      }));
      return;
    }
    this.boundPlayer = this.explicitPlayer;
    const refresh = (): void => {
      if (revision === this.bindingRevision) this.refreshPlayerAnalyser();
    };
    const player = this.explicitPlayer;
    if (player?.on) {
      for (const event of ['sourcechange', 'load'] as const) {
        if (revision !== this.bindingRevision) break;
        const release = player.on(event, refresh);
        if (revision === this.bindingRevision) this.playerUnbind.push(release);
        else release();
      }
    }
    if (revision === this.bindingRevision) this.refreshPlayerAnalyser();
  }

  private refreshPlayerAnalyser(): void {
    if (this.refreshingPlayer) return;
    const revision = this.bindingRevision;
    this.refreshingPlayer = true;
    try {
      this.playerError = undefined;
      const source = this.explicitPlayer;
      if (source?.loading || source?.loadError) {
        this.presenter?.redraw();
        return;
      }
      const player = this.explicitPlayer;
      const analyser = player?.analyser;
      if (revision !== this.bindingRevision || !this.isConnected) return;
      this.boundPlayer = player;
      if (analyser === this.playerAnalyser && this.meter?.analyser === analyser) {
        this.presenter?.redraw();
        return;
      }
      const previous = this.playerAnalyser;
      this.playerAnalyser = analyser;
      try { this.rebuild(); }
      catch (error) { this.playerAnalyser = previous; throw error; }
    } catch (error) {
      this.playerError = error instanceof Error ? error : new Error(String(error));
      this.presenter?.redraw();
      this.onMeterError(error);
    } finally {
      this.refreshingPlayer = false;
      if (revision !== this.bindingRevision && this.isConnected) this.refreshPlayerAnalyser();
    }
  }

  private unbindPlayer(): number {
    const revision = ++this.bindingRevision;
    const releases = this.playerUnbind.splice(0);
    this.boundPlayer = undefined;
    this.playerAnalyser = undefined;
    this.playerError = undefined;
    const failures: unknown[] = [];
    for (const release of releases) {
      try { release(); } catch (error) { failures.push(error); }
    }
    for (const error of failures) this.onMeterError(error);
    return revision;
  }

  /** `numAttr` without a fallback: an absent or unparsable value stays absent. */
  private optionalNumber(name: string, min?: number, max?: number): number | undefined {
    const value = numAttr(this, name, Number.NaN, min, max);
    return Number.isFinite(value) ? value : undefined;
  }

  private mountCurrentUI(): void {
    // The ownerDocument guard keeps DOM-free lifecycle harnesses and SSR class
    // declaration tests useful; a real open ShadowRoot always owns a document.
    if (!this.isConnected || !this.root || !('ownerDocument' in this.root)) return;
    // The branch belongs to the controller being shown, so it is settled
    // before the stage's first synchronous paint reads it.
    this.syncStereo();
    this.ensureFrame();
    this.applyFrameSize();
    this.palette.invalidate();
    this.presenter = this.mountMeterUI(this.frame!, this.meter);
  }

  /**
   * Create the ONE framed host and its token probe with the style (frame.ts).
   * The stage mounts inside the frame, so a remount replaces the surface
   * without growing the shadow root.
   */
  private ensureFrame(): void {
    const root = this.root;
    if (!root?.ownerDocument || this.frame) return;
    const {frame, probe} = createAnalyzeFrame(root, METER_CSS, {frame: 'audio-meter-frame', palette: 'audio-meter-palette'});
    this.frame = frame;
    this.probe = probe;
  }

  /** Write the box the attributes ask for: the type's aspect, the preset cap or the explicit height, and the width (frame.ts). */
  private applyFrameSize(): void {
    this.appliedHostWidth = applyAnalyzeBox(this.frame, this, {
      aspect: TYPE_ASPECT[this.meterType],
      size: this.size,
      height: this.height,
      width: this.width,
    }, this.appliedHostWidth);
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** Register `<audio-meter>`. Call once in the browser. */
export function defineAudioMeterElement(tag = 'audio-meter'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
    customElements.define(tag, AudioMeterElement);
  }
}
