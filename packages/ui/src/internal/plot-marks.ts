// ============================================================================
// The marks every canvas of the packages draws alike (DEC-182): the plot
// language of the kit's drawn controls (DEC-177) as plain canvas calls. The
// signal objects, Score's and Audio's Analyze displays and their views all
// draw a grid, a column, a ladder of rungs, a playhead and a square through
// these, so one picture never reads as another kit's. Each takes a 2D context
// already scaled to CSS pixels and resolved colours; none keeps a state, reads
// a token or touches the DOM.
// ============================================================================

import {isClearPaint} from './canvas-ink';

/** A line of a plot, from `(x1, y1)` to `(x2, y2)` in CSS pixels. */
export type PlotLine = readonly [x1: number, y1: number, x2: number, y2: number];

/** The side of the square that stands where something is now, in CSS pixels. */
export const PLOT_HEAD = 5;
/** How thick the line at a column's value is. */
export const PLOT_CAP = 2;

const crisp = (value: number): number => Math.round(value) + 0.5;

/**
 * Draw a plot's grid: sparse dots, one pixel in five, which recede behind what
 * they hold. A line along either axis is set on the device-pixel grid.
 */
export function drawPlotGrid(context: CanvasRenderingContext2D, lines: readonly PlotLine[], paint: string): void {
  if (!lines.length || isClearPaint(paint)) return;
  context.lineWidth = 1;
  context.strokeStyle = paint;
  context.setLineDash([1, 4]);
  context.beginPath();
  for (const [x1, y1, x2, y2] of lines) {
    const upright = x1 === x2, level = y1 === y2;
    context.moveTo(upright ? crisp(x1) : x1, level ? crisp(y1) : y1);
    context.lineTo(upright ? crisp(x2) : x2, level ? crisp(y2) : y2);
  }
  context.stroke();
  context.setLineDash([]);
}

/** Draw the small filled square that marks where something is now, centred on a point. */
export function drawPlotHead(context: CanvasRenderingContext2D, x: number, y: number, paint: string, size = PLOT_HEAD): void {
  context.fillStyle = paint;
  context.fillRect(x - size / 2, y - size / 2, size, size);
}

/** Draw a playhead: a hairline from `top` to `bottom` with a square at its top. */
export function drawPlayhead(context: CanvasRenderingContext2D, x: number, top: number, bottom: number, paint: string): void {
  const at = Math.round(x);
  context.fillStyle = paint;
  context.fillRect(at, top, 1, Math.max(0, bottom - top));
  context.fillRect(at - (PLOT_HEAD - 1) / 2, top, PLOT_HEAD, PLOT_HEAD);
}

/**
 * Give a DOM box the look of {@link drawPlayhead}, for a playhead that moves
 * over a drawing without repainting it: a hairline the box's full height with
 * a square at its top, in `color`. Place the box with its height, `top` and
 * `left` (or a transform) at the time it marks; the hairline is at that point.
 * `halo` draws a hair of another colour round both, so they read on a picture
 * of many shades, such as a spectrogram.
 */
export function stylePlayhead(element: HTMLElement, color: string, halo?: string): void {
  const paint = `linear-gradient(${color}, ${color})`;
  const round = halo === undefined ? '' : `, linear-gradient(${halo}, ${halo}) 50% 0 / 3px 100% no-repeat`;
  Object.assign(element.style, {
    width: `${PLOT_HEAD}px`,
    marginLeft: `${-(PLOT_HEAD - 1) / 2}px`,
    background: `${paint} 50% 0 / 1px 100% no-repeat, ${paint} 50% 0 / ${PLOT_HEAD}px ${PLOT_HEAD}px no-repeat${round}`,
    pointerEvents: 'none',
    // Forced colours would take the ground away, and with it the whole mark.
    forcedColorAdjust: 'none',
  });
}

/** How a column is drawn: the line at its value, the shade under it, how strong the line is, and whether the column is filled instead. */
export interface PlotColumnPaint {
  line: string;
  /** What fills the column under its line; without it the line stands alone. */
  shade?: string;
  /** The line's strength, 0 to 1, such as an older column's. Defaults to 1. */
  alpha?: number;
  /** Fill the whole column with `line`: a hit, or the one that is now. */
  filled?: boolean;
}

/** Draw one value as a column: a faint shade from `bottom` up to `top` with a line across its top. */
export function drawPlotColumn(context: CanvasRenderingContext2D, box: {x: number; width: number; top: number; bottom: number}, paint: PlotColumnPaint): void {
  const top = Math.min(box.bottom - PLOT_CAP, box.top);
  const height = box.bottom - top;
  if (paint.filled) {
    context.fillStyle = paint.line;
    context.fillRect(box.x, top, box.width, height);
    return;
  }
  if (paint.shade !== undefined && !isClearPaint(paint.shade)) {
    context.fillStyle = paint.shade;
    context.fillRect(box.x, top, box.width, height);
  }
  context.globalAlpha = paint.alpha ?? 1;
  context.fillStyle = paint.line;
  context.fillRect(box.x, top, box.width, PLOT_CAP);
  context.globalAlpha = 1;
}

/** A ladder of rungs: where it runs, how much of it is lit and in what. */
export interface PlotRungs {
  x: number;
  y: number;
  width: number;
  height: number;
  /** `'across'` runs from the left to the right, `'up'` from the foot to the top. */
  axis: 'across' | 'up';
  /** How far the ladder is lit, 0 to 1. */
  level: number;
  /** The colour of a lit rung, or of the rung at a place along the ladder, 0 to 1. */
  lit: string | ((at: number) => string);
  /** The colour of a rung the level has not reached. */
  unlit: string;
}

/** Draw a level as a ladder of thin rungs, lit up to the level: two pixels a rung, two to the next. */
export function drawPlotRungs(context: CanvasRenderingContext2D, rungs: PlotRungs): void {
  const {x, y, width, height, axis, lit, unlit} = rungs;
  const across = axis === 'across';
  const length = across ? width : height;
  if (!(length > 0)) return;
  const reach = (Number.isFinite(rungs.level) ? Math.max(0, Math.min(1, rungs.level)) : 0) * length;
  for (let at = 0; at < length; at += 4) {
    const on = at < reach;
    context.fillStyle = on ? typeof lit === 'string' ? lit : lit(at / length) : unlit;
    const thick = Math.min(2, length - at);
    if (across) context.fillRect(x + at, y, thick, height);
    else context.fillRect(x, y + height - at - thick, width, thick);
  }
}

/**
 * A value a fraction `t` of the way from `b` to `c`, on a smooth curve whose
 * slope at each comes from its neighbours `a` and `d` and is flat at a peak or
 * a dip: it never passes the values it joins.
 */
export function monotoneBetween(a: number, b: number, c: number, d: number, t: number): number {
  const slope = (left: number, right: number): number => left * right <= 0 ? 0 : 2 * left * right / (left + right);
  const rise = c - b, from = slope(b - a, rise), to = slope(rise, d - c);
  return b + t * (from + t * (3 * rise - 2 * from - to + t * (from + to - 2 * rise)));
}
