// ============================================================================
// The shared shell of the four live Audio Analyze tools (DEC-166).
//
// Each tag is one question about the sound — its level, its spectrum, its
// waveform, its attacks — and `type` chooses how the answer is drawn, a chart
// or a readout, as `<audio-meter>` chooses among its meters. The tool keeps
// what it measures and how (its source, its sampling, its freeze, threshold
// and trigger); this shell owns the frame, its size and palette, the UI Kit's
// canvas stage and the accessible reading. The frame is the UI Kit's display
// frame, the one Score's Analyze Elements draw in too (DEC-168). There is no
// control in the frame: a page that wants one wires a UI Kit control to the
// tool's properties.
// ============================================================================

import {
  mountCanvasStage, mountDisplayFrame,
  type CanvasStageFrame, type CanvasStageHandle, type DisplayFrameHandle, type DisplaySize,
} from '@webmusic/ui/stage';
import type {StatusState} from '@webmusic/ui/status';
import {WebMusicElement, cssSizeAttr} from '../base';
import type {AnalyzePaintFrame} from '../../../render/draw';
import type {AnalyzePalette, AnalyzeTheme} from '../../../render/palette';

/** Size presets: each caps the adaptive height at one of the UI Kit's surface tiers. */
export type AnalyzeSize = DisplaySize;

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

/** What a tool gives the shell: its tag and its displays. */
export interface AnalyzeDisplaySpec<S> {
  /** The tag the frame's tokens and parts are named after, such as `audio-level`. */
  readonly tag: string;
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
  #frame?: DisplayFrameHandle;
  #stage?: CanvasStageHandle;
  #mountedType?: string;
  #label = '';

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
      this.#frame = mountDisplayFrame(this.#shadow, {tag: spec.tag});
    }
    this.own(() => this.#unmountDisplay());
    // The frame outlives a connection and its watch does not: what it listens to belongs to the page.
    if (this.#frame) this.own(this.#frame.watch(() => this.#stage?.redraw()));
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
        this.#frame?.invalidatePalette();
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
  protected get displayFrame(): HTMLElement | undefined { return this.#frame?.frame; }

  /** Report a failure of the stage or a painter as the tool's `webaudio:error`. */
  protected abstract reportDisplayError(error: unknown): void;

  get #display(): AnalyzeDisplay<S> | undefined {
    return this.#mountedType === undefined ? undefined : this.displaySpec.types[this.#mountedType];
  }

  #mountStage(): void {
    const frame = this.#frame?.frame;
    if (!frame) return;
    const type = this.type;
    if (this.#stage && type === this.#mountedType) return;
    this.#stage?.destroy();
    this.#stage = undefined;
    this.#mountedType = type;
    frame.dataset.type = type;
    this.#label = '';
    this.#frame!.invalidatePalette();
    this.#applySize();
    const display = this.#display!;
    const tag = this.displaySpec.tag;
    this.#stage = mountCanvasStage(frame, {
      draw: (stageFrame) => this.#draw(stageFrame),
      status: () => this.displayStatus(),
    }, {
      label: this.getAttribute('aria-label') ?? display.label,
      animate: false,
      fallbackWidth: 320,
      fallbackHeight: 96,
      parts: {root: `${tag}-stage`},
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

  /** Write the box the attributes ask for: the display's aspect, the preset's cap or the fixed height, and the width. */
  #applySize(): void {
    this.#frame?.setBox({
      aspect: this.#display?.aspect ?? 3,
      size: this.size,
      height: this.height,
      width: this.width,
    });
  }

  #draw(frame: CanvasStageFrame): void {
    const display = this.#display;
    if (!display) return;
    const palette = this.#frame?.palette(frame.time, this.theme);
    if (palette) display.paint(frame, this.displayState(), palette);
  }
}
