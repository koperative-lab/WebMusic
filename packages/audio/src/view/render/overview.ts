import type {AudioPeaks} from '../../core';
import {fitWaveformColumns} from '../headless/waveform';

/** Structural subset shared with `@webmusic/ui`'s CanvasStageFrame. */
export interface AudioCanvasFrame {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
}

export interface WaveformOverviewOptions {
  color?: string;
}

/**
 * Paint a whole peaks pyramid fitted into one canvas viewport. DOM ownership,
 * sizing and DPR stay with the UI presenter; this adapter only translates the
 * Headless columns into pixels.
 */
export function paintWaveformOverview(
  frame: AudioCanvasFrame,
  peaks: AudioPeaks | undefined,
  options: WaveformOverviewOptions = {},
): void {
  const {context, width, height} = frame;
  context.clearRect(0, 0, width, height);
  if (!peaks || !(width > 0) || !(height > 0)) return;

  const middle = height / 2;
  const scale = height / 2;
  context.fillStyle = canvasInk(context, options.color);
  for (const column of fitWaveformColumns(peaks, width)) {
    const peak = column.peaks[0];
    if (!peak) continue;
    const top = middle - peak.max * scale;
    const bottom = middle - peak.min * scale;
    context.fillRect(column.x, top, 1, Math.max(1, bottom - top));
  }
}

const inks = new WeakMap<object, {readonly color: string; readonly at: number}>();

/**
 * The colour a canvas is painted with: `color` as it is, or, for none and for
 * `currentColor`, the colour its element has in effect — the foreground a
 * theme or a host gives it. A browser may paint black for `currentColor` on a
 * canvas, whatever the element's colour, so it is resolved here; read at most
 * a few times a second, since a view asks for it on every frame.
 */
export function canvasInk(context: {readonly canvas?: unknown}, color?: string): string {
  if (color !== undefined && color.trim().toLowerCase() !== 'currentcolor') return color;
  const canvas = context.canvas as Element | undefined;
  const view = canvas?.ownerDocument?.defaultView;
  if (!canvas || typeof view?.getComputedStyle !== 'function') return 'currentColor';
  const now = Date.now(), held = inks.get(canvas);
  if (held && now - held.at < 400) return held.color;
  const resolved = view.getComputedStyle(canvas).color;
  // A DOM that resolves no variable returns the expression: the browser's own reading is then the best there is.
  const found = resolved && !/\b(?:var|light-dark)\(/.test(resolved) ? resolved : 'currentColor';
  inks.set(canvas, {color: found, at: now});
  return found;
}

const paints = new WeakMap<object, Map<string, {readonly color: string; readonly at: number}>>();

/**
 * Any CSS colour as a canvas can paint it: custom properties and
 * `light-dark()` are resolved in the canvas element's own scope, so a token a
 * theme sets on a host reaches the drawing. Read at most a few times a second
 * per colour, like {@link canvasInk}.
 */
export function canvasPaint(context: {readonly canvas?: unknown}, value: string): string {
  if (!/\b(?:var|light-dark)\(|currentcolor/i.test(value)) return value;
  const canvas = context.canvas as HTMLElement | undefined;
  const view = canvas?.ownerDocument?.defaultView;
  if (!canvas?.style || typeof view?.getComputedStyle !== 'function') return value;
  let held = paints.get(canvas);
  if (!held) paints.set(canvas, held = new Map());
  const now = Date.now(), cached = held.get(value);
  if (cached && now - cached.at < 400) return cached.color;
  const previous = canvas.style.getPropertyValue('color');
  const priority = canvas.style.getPropertyPriority('color');
  canvas.style.setProperty('color', value);
  const resolved = view.getComputedStyle(canvas).color;
  if (previous) canvas.style.setProperty('color', previous, priority);
  else canvas.style.removeProperty('color');
  const found = resolved && !/\b(?:var|light-dark)\(/.test(resolved) ? resolved : value;
  held.set(value, {color: found, at: now});
  return found;
}
