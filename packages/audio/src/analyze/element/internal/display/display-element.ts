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
import {defaultPalette, readPalette, type AnalyzePalette, type AnalyzeTheme} from './palette';

/** One way a tool draws what it measures. */
export interface AnalyzeDisplay<S> {
  /** The display's name for assistive technology, such as `Level history`. */
  readonly label: string;
  /** Width over height while the frame is free to choose. */
  readonly aspect: number;
  paint(frame: CanvasStageFrame, state: S, palette: AnalyzePalette): void;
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
  /** Declarations for the probe: the tool's tokens as the standard colour properties `readPalette` reads. */
  readonly probe: string;
  /** The displays `type` chooses among; the first key is the default. */
  readonly types: Readonly<Record<string, AnalyzeDisplay<S>>>;
}

/** Size presets: each caps the adaptive height at one of the UI Kit's surface tiers, as the meter's do. */
export type AnalyzeSize = 'sm' | 'md' | 'lg';

const SIZE_CAPS: Record<AnalyzeSize, string> = {
  sm: 'var(--wm-surface-sm, 72px)',
  md: 'var(--wm-surface-md, 144px)',
  lg: 'var(--wm-surface-lg, 216px)',
};

/** How long a resolved palette is trusted before the tokens are read again. */
const PALETTE_REFRESH_MS = 500;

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

/** The frame's CSS for one tool; every rule is at zero specificity (DEC-101). */
function frameCss(spec: AnalyzeDisplaySpec<unknown>): string {
  const tag = spec.tag;
  return ':host{display:block;box-sizing:border-box;max-width:100%;min-width:0}' +
    ':host([hidden]){display:none}' +
    // Adaptive box, as the meter's (DEC-155): fluid width; the height follows
    // the width at the display's aspect until the size preset's cap, unless a
    // height token or the height attribute fixes it.
    ':where(.frame){box-sizing:border-box;position:relative;display:block;width:100%;min-width:0;overflow:hidden;' +
    'aspect-ratio:var(--wui-analyze-aspect,3);' +
    `height:var(--wm-${tag}-height,var(${spec.legacyHeight},var(--wui-analyze-height,auto)));` +
    `max-height:var(--wm-${tag}-height,var(${spec.legacyHeight},var(--wui-analyze-max-height,none)));` +
    `min-height:var(--wm-${tag}-min-height,var(--wui-analyze-min-height,3rem));` +
    `background:var(--wm-${tag}-surface-background,var(--wm-analysis-surface-background,var(--wm-component-background,var(--wm-analysis-background,var(--wm-surface,light-dark(#fff,#111))))));` +
    `color:var(--wm-${tag}-surface-foreground,var(--wm-analysis-foreground,var(--wm-component-foreground,var(--wm-foreground,light-dark(#444,#ccc)))));` +
    `border:var(--wm-${tag}-surface-border,var(--wm-analysis-surface-border,var(--wm-component-border,var(--wm-analysis-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))))));` +
    `border-radius:var(--wm-${tag}-surface-radius,var(--wm-analysis-surface-radius,var(--wm-component-radius,var(--wm-analysis-radius,var(--wm-control-radius,0)))));` +
    `padding:var(--wm-${tag}-surface-padding,var(--wm-analysis-surface-padding,var(--wm-component-padding,var(--wm-analysis-padding,.6rem))));` +
    // The stage inside the frame is the drawing viewport, not a second card.
    '--wm-stage-surface-background:transparent;--wm-stage-surface-border:0;--wm-stage-surface-padding:0;--wm-stage-surface-radius:0;' +
    '--wm-stage-background:transparent;--wm-stage-border:0;--wm-stage-radius:0}' +
    // Token probe: the painters read these resolved colours.
    ':where(.palette){position:absolute;inset:0 auto auto 0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;' +
    'border:0 solid;' + spec.probe +
    'outline-color:var(--wm-danger,#e0445b);border-bottom-color:var(--wm-warning,#dea028);' +
    'font-family:var(--wm-font-mono,ui-monospace,monospace)}';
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
  #palette: AnalyzePalette = defaultPalette();
  #paletteAt = -Infinity;
  #paletteDirty = true;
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
      const style = document.createElement('style');
      style.textContent = frameCss(spec as AnalyzeDisplaySpec<unknown>);
      const frame = document.createElement('div');
      frame.className = 'frame';
      frame.setAttribute('part', `frame ${spec.parts.frame}`);
      const probe = document.createElement('span');
      probe.className = 'palette';
      probe.setAttribute('part', spec.parts.palette);
      probe.setAttribute('aria-hidden', 'true');
      frame.append(probe);
      this.#shadow.append(style, frame);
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
        this.#paletteDirty = true;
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
    this.#paletteDirty = true;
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

  /**
   * Write the box the attributes ask for: the display's aspect, the preset
   * cap or the explicit height, and the explicit width on the host. Only a
   * width this element wrote is ever removed again.
   */
  #applySize(): void {
    const frame = this.#frame;
    if (frame) {
      frame.style.setProperty('--wui-analyze-aspect', String(this.#display?.aspect ?? 3));
      const height = this.height;
      if (height !== undefined) {
        // A height the host fixed is the frame's, small or not.
        frame.style.setProperty('--wui-analyze-height', height);
        frame.style.setProperty('--wui-analyze-max-height', height);
        frame.style.setProperty('--wui-analyze-min-height', '0px');
      } else {
        frame.style.removeProperty('--wui-analyze-height');
        frame.style.setProperty('--wui-analyze-max-height', SIZE_CAPS[this.size]);
        frame.style.removeProperty('--wui-analyze-min-height');
      }
    }
    const width = this.width;
    if (width !== undefined) {
      this.style.setProperty('width', width);
      this.#appliedWidth = true;
    } else if (this.#appliedWidth) {
      this.style.removeProperty('width');
      this.#appliedWidth = false;
    }
  }

  #draw(frame: CanvasStageFrame): void {
    const display = this.#display;
    if (!display) return;
    if (this.#paletteDirty || frame.time - this.#paletteAt > PALETTE_REFRESH_MS) {
      this.#paletteDirty = false;
      this.#paletteAt = frame.time;
      this.#palette = readPalette(this.theme, this.#probe, this.#frame);
    }
    display.paint(frame, this.displayState(), this.#palette);
  }
}
