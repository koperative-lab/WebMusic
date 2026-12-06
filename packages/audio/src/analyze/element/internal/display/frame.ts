// ============================================================================
// The frame every live Audio Analyze Element draws in: <audio-meter>'s and
// the four tools' (DEC-158, DEC-159).
//
// One shadow-root frame round the UI Kit's canvas stage, with a hidden probe
// that turns the Element's colour tokens into the palette its painters read.
// The box is adaptive: a fluid width, a height that follows the width at the
// display's aspect until the size preset's cap, unless the `height` attribute
// or a height token fixes it. Each Element names its own token chains, so
// the tokens it has always honoured keep their precedence.
// ============================================================================

import {readPalette, type AnalyzePalette, type AnalyzeTheme} from '../../../render/palette';

/** Size presets: each caps the adaptive height at one of the UI Kit's surface tiers. */
export type AnalyzeSize = 'sm' | 'md' | 'lg';

export const SIZE_CAPS: Readonly<Record<AnalyzeSize, string>> = {
  sm: 'var(--wm-surface-sm, 72px)',
  md: 'var(--wm-surface-md, 144px)',
  lg: 'var(--wm-surface-lg, 216px)',
};

/** How long a resolved palette is trusted before the tokens are read again. */
export const PALETTE_REFRESH_MS = 500;

/** The tokens each frame property reads, most specific first; the shared base value ends each chain. */
export interface AnalyzeFrameChains {
  height: readonly string[];
  minHeight: readonly string[];
  background: readonly string[];
  /** The frame's text colour; absent when the Element sets none. */
  foreground?: readonly string[];
  border: readonly string[];
  radius: readonly string[];
  padding: readonly string[];
  /** Declarations for the probe after `border:0 solid`: the tokens as the properties `readPalette` reads. */
  probe: string;
}

/** `var(a,var(b,…base))` from the most specific token to the base value. */
export function tokenChain(names: readonly string[], base: string): string {
  return names.reduceRight((fallback, name) => `var(${name},${fallback})`, base);
}

/** The frame's CSS; every rule is at zero specificity (DEC-101). */
export function frameCss(chains: AnalyzeFrameChains): string {
  return ':host{display:block;box-sizing:border-box;max-width:100%;min-width:0}' +
    ':host([hidden]){display:none}' +
    ':where(.frame){box-sizing:border-box;position:relative;display:block;width:100%;min-width:0;overflow:hidden;' +
    'aspect-ratio:var(--wui-analyze-aspect,3);' +
    // The same chain feeds `height` and `max-height`, so a fixed height is never capped.
    `height:${tokenChain([...chains.height, '--wui-analyze-height'], 'auto')};` +
    `max-height:${tokenChain([...chains.height, '--wui-analyze-max-height'], 'none')};` +
    `min-height:${tokenChain([...chains.minHeight, '--wui-analyze-min-height'], '3rem')};` +
    `background:${tokenChain([...chains.background, '--wm-surface'], 'light-dark(#fff,#111)')};` +
    (chains.foreground ? `color:${tokenChain([...chains.foreground, '--wm-foreground'], 'light-dark(#444,#ccc)')};` : '') +
    `border:${tokenChain(chains.border, 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))')};` +
    `border-radius:${tokenChain([...chains.radius, '--wm-control-radius'], '0')};` +
    `padding:${tokenChain(chains.padding, '.6rem')};` +
    // The stage inside the frame is the drawing viewport, not a second card.
    '--wm-stage-surface-background:transparent;--wm-stage-surface-border:0;--wm-stage-surface-padding:0;--wm-stage-surface-radius:0;' +
    '--wm-stage-background:transparent;--wm-stage-border:0;--wm-stage-radius:0}' +
    // Token probe: the painters read these resolved colours.
    ':where(.palette){position:absolute;inset:0 auto auto 0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;' +
    'border:0 solid;' + chains.probe + '}';
}

/** The frame and its probe, built once per Element; `mount` appends them to the shadow root. */
export interface AnalyzeFrame {
  readonly frame: HTMLElement;
  readonly probe: HTMLElement;
}

/** Build the frame with its parts and the probe inside it, and append both with the style to `root`. */
export function createAnalyzeFrame(root: ShadowRoot, css: string, parts: {frame: string; palette: string}): AnalyzeFrame {
  const document = root.ownerDocument;
  const style = document.createElement('style');
  style.textContent = css;
  const frame = document.createElement('div');
  frame.className = 'frame';
  frame.setAttribute('part', `frame ${parts.frame}`);
  const probe = document.createElement('span');
  probe.className = 'palette';
  probe.setAttribute('part', parts.palette);
  probe.setAttribute('aria-hidden', 'true');
  frame.append(probe);
  root.append(style, frame);
  return {frame, probe};
}

/** What the box is asked for. */
export interface AnalyzeBox {
  /** Width over height while the frame is free to choose. */
  aspect: number;
  size: AnalyzeSize;
  /** A CSS length the host fixed, or `undefined` for the adaptive height. */
  height: string | undefined;
  /** A CSS length for the host's width, or `undefined` for a fluid one. */
  width: string | undefined;
}

/**
 * Write the box onto the frame and the host. Returns whether the host's
 * inline width is now this Element's; only a width it wrote is ever removed
 * again, so an author's own inline width survives.
 */
export function applyAnalyzeBox(frame: HTMLElement | undefined, host: HTMLElement, box: AnalyzeBox, appliedWidth: boolean): boolean {
  if (frame) {
    frame.style.setProperty('--wui-analyze-aspect', String(box.aspect));
    if (box.height !== undefined) {
      // A height the host fixed is the frame's, small or not.
      frame.style.setProperty('--wui-analyze-height', box.height);
      frame.style.setProperty('--wui-analyze-max-height', box.height);
      frame.style.setProperty('--wui-analyze-min-height', '0px');
    } else {
      frame.style.removeProperty('--wui-analyze-height');
      frame.style.setProperty('--wui-analyze-max-height', SIZE_CAPS[box.size]);
      frame.style.removeProperty('--wui-analyze-min-height');
    }
  }
  if (box.width !== undefined) {
    host.style.setProperty('width', box.width);
    return true;
  }
  if (appliedWidth) host.style.removeProperty('width');
  return false;
}

/** A palette read at most every half second, or at once after `invalidate()`. */
export class AnalyzePaletteCache {
  #palette: AnalyzePalette;
  #at = -Infinity;
  #dirty = true;

  constructor(initial: AnalyzePalette) {
    this.#palette = initial;
  }

  invalidate(): void {
    this.#dirty = true;
  }

  /** The palette for a frame drawn at `time` milliseconds. */
  read(time: number, theme: AnalyzeTheme, probe: Element | undefined, frame: Element | undefined): AnalyzePalette {
    if (this.#dirty || !(time - this.#at < PALETTE_REFRESH_MS)) {
      this.#dirty = false;
      this.#at = time;
      this.#palette = readPalette(theme, probe, frame);
    }
    return this.#palette;
  }
}
