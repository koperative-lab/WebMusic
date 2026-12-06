// ============================================================================
// The shared shell of the four live Audio Analyze tools (DEC-158).
//
// Each tag is one question about the sound — its level, its spectrum, its
// waveform, its attacks — and `type` chooses how the answer is drawn, a chart
// or a readout, as `<audio-meter>` chooses among its meters. The tool keeps
// what it measures and how (its source, its sampling, its freeze, threshold
// and trigger); this shell owns the frame, its size and palette, the UI Kit's
// canvas stage and the accessible reading. There is no control in the frame:
// a page that wants one wires a UI Kit control to the tool's properties.
// ============================================================================

import {mountCanvasStage, type CanvasStageFrame, type CanvasStageHandle} from '@webmusic/ui/stage';
import type {StatusState} from '@webmusic/ui/status';
import {WebMusicElement, cssSizeAttr} from '../base';
import type {AnalyzePaintFrame} from '../../../render/draw';
import {defaultPalette, type AnalyzePalette, type AnalyzeTheme} from '../../../render/palette';
import {AnalyzePaletteCache, applyAnalyzeBox, createAnalyzeFrame, frameCss, type AnalyzeSize} from './frame';

export type {AnalyzeSize} from './frame';

/** One way a tool draws what it measures. */
export interface AnalyzeDisplay<S> {
  /** The display's name for assistive technology, such as `Level history`. */
  readonly label: string;
  /** Width over height while the frame is free to choose. */
  readonly aspect: number;
  paint(frame: AnalyzePaintFrame, state: S, palette: AnalyzePalette): void;
  /** The current reading in words; empty when there is none. */
  describe(state: S): string;
}

/** What a tool gives the shell: its names, its tokens and its displays. */
export interface AnalyzeDisplaySpec<S> {
  /** The tag the surface tokens are named after, such as `audio-level`. */
  readonly tag: string;
  /** The frame's parts, named after the tool and written out in its own file. */
  readonly parts: {readonly frame: string; readonly palette: string; readonly stage: string};
  /** The height token the tool read before DEC-158, still honoured after the tag's own. */
  readonly legacyHeight: string;
  /** Declarations for the probe: the tool's tokens as the colour properties `readPalette` reads (frame.ts). */
  readonly probe: string;
  /** The displays `type` chooses among; the first key is the default. */
  readonly types: Readonly<Record<string, AnalyzeDisplay<S>>>;
}

/** Transport state the drawing already shows, and information that is no failure: nothing over the display. */
const READING = /^(?:live|paused|frozen|playback paused|no signal|listening|no matching edge|waiting for (?:playback|input|a source|source)|loading(?: audio)?)?$/i;

/**
 * A tool's status in the stage's words: the shared loading or waiting signal
 * while pending, a failure in its own words, and nothing while it reads.
 */
export function analyzeStatus(text: string, pending?: 'loading' | 'waiting'): StatusState {
  if (pending === 'loading') return {kind: 'loading', message: 'Loading audio.'};
  if (pending === 'waiting') return {kind: 'waiting', message: 'Waiting for playback.'};
  const trimmed = text.trim();
  return READING.test(trimmed) ? {kind: 'ready'} : {kind: 'error', message: trimmed};
}

/** The frame's CSS for one tool (frame.ts); every rule is at zero specificity (DEC-101). */
function toolCss(spec: AnalyzeDisplaySpec<unknown>): string {
  const tag = spec.tag;
  return frameCss({
    height: [`--wm-${tag}-height`, spec.legacyHeight],
    minHeight: [`--wm-${tag}-min-height`],
    background: [`--wm-${tag}-surface-background`, '--wm-analysis-surface-background', '--wm-component-background', '--wm-analysis-background'],
    foreground: [`--wm-${tag}-surface-foreground`, '--wm-analysis-foreground', '--wm-component-foreground'],
    border: [`--wm-${tag}-surface-border`, '--wm-analysis-surface-border', '--wm-component-border', '--wm-analysis-border'],
    radius: [`--wm-${tag}-surface-radius`, '--wm-analysis-surface-radius', '--wm-component-radius', '--wm-analysis-radius'],
    padding: [`--wm-${tag}-surface-padding`, '--wm-analysis-surface-padding', '--wm-component-padding', '--wm-analysis-padding'],
    probe: spec.probe +
      'outline-color:var(--wm-danger,#e0445b);border-bottom-color:var(--wm-warning,#dea028);' +
      'font-family:var(--wm-font-mono,ui-monospace,monospace)',
  });
}

/**
 * A live Analyze tool drawn on one canvas. A subclass measures; it calls
 * {@link mountDisplay} once mounted and {@link repaint} after each reading.
 */
export abstract class AudioAnalyzeDisplayElement<S> extends WebMusicElement {
  /** The tool's names, tokens and displays. */
  protected abstract get displaySpec(): AnalyzeDisplaySpec<S>;
  /** What the display paints now. */
  protected abstract displayState(): S;
  /** Whether the tool waits, loads, fails or reads; the stage shows all but reading. */
  protected abstract displayStatus(): StatusState;

  #shadow?: ShadowRoot;
  #frame?: HTMLElement;
  #probe?: HTMLElement;
  #stage?: CanvasStageHandle;
  #mountedType?: string;
  #label = '';
  readonly #palette = new AnalyzePaletteCache(defaultPalette());
  /** Whether this element wrote the host's inline width from its `width` attribute. */
  #appliedWidth = false;

  /** The display in use; reflects `type`, and an unknown value reads as the default. */
  get type(): string {
    const types = Object.keys(this.displaySpec.types);
    const raw = this.getAttribute('type')?.trim().toLowerCase();
    return raw && types.includes(raw) ? raw : types[0]!;
  }
  set type(value: string) { this.setAttribute('type', value); }

  /** `mono` (default) draws in the neutral roles; `color` adds level zones and hues. */
  get theme(): AnalyzeTheme { return this.getAttribute('theme') === 'color' ? 'color' : 'mono'; }
  set theme(value: AnalyzeTheme) { this.setAttribute('theme', value); }

  /** Size preset; reflects `size`. Unknown values read as `md`. */
  get size(): AnalyzeSize {
    const raw = this.getAttribute('size');
    return raw === 'sm' || raw === 'lg' ? raw : 'md';
  }
  set size(value: AnalyzeSize) { this.setAttribute('size', value); }

  /** Explicit host width as a CSS length (a bare number is pixels); `undefined` is fluid. */
  get width(): string | undefined { return cssSizeAttr(this, 'width'); }
  set width(value: string | number | undefined) {
    if (value === undefined || value === null || value === '') this.removeAttribute('width');
    else this.setAttribute('width', String(value));
  }

  /** Explicit frame height as a CSS length (a bare number is pixels); `undefined` follows the width. */
  get height(): string | undefined { return cssSizeAttr(this, 'height'); }
  set height(value: string | number | undefined) {
    if (value === undefined || value === null || value === '') this.removeAttribute('height');
    else this.setAttribute('height', String(value));
  }

  /** Build the frame and mount the display for `type`. Call once from `onMount`. */
  protected mountDisplay(): void {
    const document = this.ownerDocument as Document | undefined;
    if (typeof document?.createElement !== 'function') return;
    const spec = this.displaySpec;
    if (!this.#shadow) {
      this.#shadow = this.shadowRoot ?? this.attachShadow({mode: 'open'});
      const {frame, probe} = createAnalyzeFrame(this.#shadow, toolCss(spec as AnalyzeDisplaySpec<unknown>), spec.parts);
      this.#frame = frame;
      this.#probe = probe;
    }
    this.own(() => this.#unmountDisplay());
    this.#mountStage();
  }

  /**
   * Handle the shell's own attributes. Returns whether `name` was one, so a
   * subclass's `attributeChangedCallback` can pass the rest to its measuring.
   */
  protected displayAttributeChanged(name: string | undefined): boolean {
    switch (name) {
      case 'type':
        if (this.isConnected) this.#mountStage();
        return true;
      case 'theme':
        this.#palette.invalidate();
        this.repaint();
        return true;
      case 'size':
      case 'width':
      case 'height':
        // The stage observes the frame, so a new box repaints on its own.
        this.#applySize();
        return true;
      case 'aria-label':
        this.#label = '';
        this.repaint();
        return true;
      default:
        return false;
    }
  }

  /** Paint the current state now and name the stage with its reading. */
  protected repaint(): void {
    const display = this.#display;
    const stage = this.#stage;
    if (!display || !stage) return;
    const reading = display.describe(this.displayState());
    const label = `${this.getAttribute('aria-label') ?? display.label}${reading ? `: ${reading}` : ''}`;
    if (label !== this.#label) {
      this.#label = label;
      stage.element.setAttribute('aria-label', label);
    }
    stage.redraw();
  }

  /** The frame, for a state the tool shows on it such as `data-over`. */
  protected get displayFrame(): HTMLElement | undefined { return this.#frame; }

  /** Report a failure of the stage or a painter as the tool's `webaudio:error`. */
  protected abstract reportDisplayError(error: unknown): void;

  get #display(): AnalyzeDisplay<S> | undefined {
    return this.#mountedType === undefined ? undefined : this.displaySpec.types[this.#mountedType];
  }

  #mountStage(): void {
    const frame = this.#frame;
    if (!frame) return;
    const type = this.type;
    if (this.#stage && type === this.#mountedType) return;
    this.#stage?.destroy();
    this.#stage = undefined;
    this.#mountedType = type;
    frame.dataset.type = type;
    this.#label = '';
    this.#palette.invalidate();
    this.#applySize();
    const display = this.#display!;
    this.#stage = mountCanvasStage(frame, {
      draw: (stageFrame) => this.#draw(stageFrame),
      status: () => this.displayStatus(),
    }, {
      label: this.getAttribute('aria-label') ?? display.label,
      animate: false,
      fallbackWidth: 320,
      fallbackHeight: 96,
      parts: {root: this.displaySpec.parts.stage},
      onError: (error) => this.reportDisplayError(error),
    });
    this.repaint();
  }

  #unmountDisplay(): void {
    this.#stage?.destroy();
    this.#stage = undefined;
    this.#mountedType = undefined;
    this.#label = '';
  }

  /** Write the box the attributes ask for (frame.ts). */
  #applySize(): void {
    this.#appliedWidth = applyAnalyzeBox(this.#frame, this, {
      aspect: this.#display?.aspect ?? 3,
      size: this.size,
      height: this.height,
      width: this.width,
    }, this.#appliedWidth);
  }

  #draw(frame: CanvasStageFrame): void {
    const display = this.#display;
    if (!display) return;
    display.paint(frame, this.displayState(), this.#palette.read(frame.time, this.theme, this.#probe, this.#frame));
  }
}
