// What the live Audio Analyze displays draw alike — <audio-meter>'s and the
// four tools' (DEC-166, DEC-167): the inset and the type sizes (DEC-163), a
// row or a column of readouts, a history of columns with its scale and
// threshold, and a lamp. Each display fits its frame, keeps its labels inside
// it and centres what it groups. The grids, columns, rungs and squares are the
// UI Kit's plot marks, as its signal objects draw them (DEC-182).

import {drawPlotColumn, drawPlotGrid, drawPlotHead, drawPlotRungs, type PlotLine} from '@webmusic/ui/stage';
import {css, type AnalyzePalette, type AudioMeterPalette, type RGB} from './palette';

/** The canvas a painter draws one frame into, sized in CSS pixels. */
export interface AnalyzePaintFrame {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
}

/**
 * Label size for a frame: `size` is the pixel size at the kit's medium surface
 * tier (144 px); smaller and larger frames scale it within 0.85..1.25.
 */
export function fontPx(size: number, height = 144): number {
  const factor = Math.max(0.85, Math.min(1.25, (Number.isFinite(height) && height > 0 ? height : 144) / 144));
  return Math.round(size * factor);
}

export function font(palette: AudioMeterPalette, size: number, height = 144, weight = 400): string {
  return `${weight === 400 ? '' : `${weight} `}${fontPx(size, height)}px ${palette.mono}`;
}

/** The inset every display keeps from its frame, in proportion to its height. */
export function insetOf(height: number): number {
  return Math.max(4, Math.min(12, Math.round(height * 0.07)));
}

export const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

/** The faint shade under a line: the kit's 8% of a neutral, and more of a hue, which has to read as one. */
export const shadeOf = (palette: AudioMeterPalette, color: RGB): string =>
  css(color, palette.theme === 'color' && Math.max(...color) - Math.min(...color) > 24 ? 0.2 : 0.08);

/** A level in dB with one decimal, or a dash. */
export function formatDb(decibels: number | undefined): string {
  return decibels !== undefined && Number.isFinite(decibels) ? decibels.toFixed(1) : '—';
}

/** A frequency as a reader writes it: `440 Hz`, `1.2 kHz`, `12 kHz`. */
export function formatHz(hz: number | undefined): {value: string; unit: string} {
  if (hz === undefined || !Number.isFinite(hz) || hz <= 0) return {value: '—', unit: 'Hz'};
  if (hz >= 1_000) return {value: (hz / 1_000).toFixed(hz < 10_000 ? 2 : 1), unit: 'kHz'};
  return {value: hz < 100 ? hz.toFixed(1) : String(Math.round(hz)), unit: 'Hz'};
}

/** A square lamp: outlined when off, filled when lit. */
export function paintLamp(context: CanvasRenderingContext2D, palette: AudioMeterPalette, x: number, y: number, size: number, lit: boolean, on: RGB): void {
  context.lineWidth = 1;
  if (lit) {
    context.fillStyle = css(on);
    context.fillRect(x, y, size, size);
  } else {
    context.strokeStyle = css(palette.line);
    context.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
  }
}

/**
 * A level as a ladder of rungs (DEC-182), as the kit's level is drawn, with a
 * rung of its own at a held peak. `at` and `hold` are places along it, 0 to 1.
 */
export function paintLadder(
  context: CanvasRenderingContext2D, palette: AudioMeterPalette, box: {x: number; y: number; width: number; height: number}, axis: 'across' | 'up',
  at: number, lit: string | ((at: number) => string), hold?: number,
): void {
  const x = Math.round(box.x), y = Math.round(box.y), width = Math.round(box.width), height = Math.round(box.height);
  drawPlotRungs(context, {x, y, width, height, axis, level: at, lit, unlit: css(palette.raised)});
  if (hold === undefined || !Number.isFinite(hold) || hold <= 0) return;
  context.fillStyle = typeof lit === 'string' ? css(palette.foreground) : lit(clamp01(hold));
  if (axis === 'across') context.fillRect(Math.max(x, Math.round(x + clamp01(hold) * width) - 2), y, 2, height);
  else context.fillRect(x, Math.round(y + (1 - clamp01(hold)) * height), width, 2);
}

/** One readout: its term, its value with the unit after it, and an optional lamp beside the term. */
export interface ReadoutCell {
  term: string;
  value: string;
  unit?: string;
  /** The widest value it shows, so the type size holds while the value changes. */
  sample: string;
  /** The value's colour as canvas text; the ink when absent. */
  color?: string;
  lamp?: {lit: boolean; on: RGB};
}

/**
 * Paint readouts as one centred group: side by side in a wide frame, stacked
 * in a tall one, whichever gives the value the larger type, each cell
 * separated from the next by a hairline. The term stands above its value.
 */
export function paintReadouts(frame: AnalyzePaintFrame, cells: readonly ReadoutCell[], palette: AnalyzePalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0) || cells.length === 0) return;
  context.clearRect(0, 0, width, height);
  const pad = insetOf(height);
  const count = cells.length;
  const least = fontPx(9, height);
  const measure = (text: string, px: number, weight = 600): number => {
    context.font = `${weight} ${px}px ${palette.mono}`;
    const measured = context.measureText(text).width;
    return Number.isFinite(measured) && measured > 0 ? measured : text.length * px * 0.6;
  };
  // Widths at 100 px, so a size follows from a cell's width by proportion:
  // the widest sample and its unit, which is drawn at a third of the value.
  const UNIT = 0.36;
  const widest = Math.max(1, ...cells.map((cell) => measure(cell.sample, 100) + (cell.unit ? measure(` ${cell.unit}`, 100, 400) * UNIT : 0)));
  const termOf = (value: number): number => Math.max(least, Math.min(fontPx(13, height), Math.round(value * 0.2)));
  // The value's size in one cell: no wider than most of the cell, and no
  // taller than half of it with the term above.
  const sizeIn = (cellWidth: number, cellHeight: number): number => {
    const wide = (cellWidth * 0.84 / widest) * 100;
    let value = Math.min(wide, cellHeight * 0.5, 64);
    value = Math.min(value, (cellHeight - termOf(value) * 1.8) * 0.8);
    return Math.max(6, value);
  };
  const innerWidth = width - pad * 2;
  const innerHeight = height - pad * 2;
  const across = sizeIn(innerWidth / count, innerHeight);
  const down = sizeIn(innerWidth, innerHeight / count);
  const row = across >= down;
  const valuePx = Math.floor(row ? across : down);
  const termPx = termOf(valuePx);
  const unitPx = Math.max(least, Math.round(valuePx * UNIT));
  const cellWidth = row ? innerWidth / count : innerWidth;
  const cellHeight = row ? innerHeight : innerHeight / count;
  // The block a cell's content takes, centred in the cell.
  const block = termPx * 1.5 + valuePx;
  context.textBaseline = 'alphabetic';
  for (let index = 0; index < count; index += 1) {
    const cell = cells[index]!;
    const left = pad + (row ? index * cellWidth : 0);
    const top = pad + (row ? 0 : index * cellHeight);
    if (index > 0) {
      context.strokeStyle = css(palette.line);
      context.lineWidth = 1;
      context.beginPath();
      if (row) {
        const x = Math.round(left) + 0.5;
        context.moveTo(x, top + cellHeight * 0.18);
        context.lineTo(x, top + cellHeight * 0.82);
      } else {
        const y = Math.round(top) + 0.5;
        context.moveTo(left + cellWidth * 0.12, y);
        context.lineTo(left + cellWidth * 0.88, y);
      }
      context.stroke();
    }
    const centre = left + cellWidth / 2;
    const blockTop = top + Math.max(0, (cellHeight - block) / 2);
    // The term, with its lamp before it.
    context.font = `${termPx}px ${palette.mono}`;
    context.fillStyle = css(palette.muted);
    const term = cell.term.toUpperCase();
    const termWidth = measure(term, termPx, 400);
    const lamp = cell.lamp ? Math.max(6, Math.round(termPx * 0.8)) : 0;
    const termLeft = centre - (termWidth + (lamp ? lamp + termPx * 0.5 : 0)) / 2;
    if (cell.lamp) paintLamp(context, palette, Math.round(termLeft), Math.round(blockTop + termPx * 0.15), lamp, cell.lamp.lit, cell.lamp.on);
    context.font = `${termPx}px ${palette.mono}`;
    context.fillStyle = css(palette.muted);
    context.textAlign = 'left';
    context.fillText(term, termLeft + (lamp ? lamp + termPx * 0.5 : 0), blockTop + termPx);
    // The value and its unit, centred together on the cell.
    const valueWidth = measure(cell.value, valuePx);
    const unitText = cell.unit ? ` ${cell.unit}` : '';
    const unitWidth = unitText ? measure(unitText, unitPx, 400) : 0;
    const valueLeft = centre - (valueWidth + unitWidth) / 2;
    const baseline = blockTop + termPx * 1.5 + valuePx * 0.86;
    context.font = `600 ${valuePx}px ${palette.mono}`;
    context.fillStyle = cell.color ?? css(palette.foreground);
    context.fillText(cell.value, valueLeft, baseline);
    if (unitText) {
      context.font = `${unitPx}px ${palette.mono}`;
      context.fillStyle = css(palette.muted);
      context.fillText(unitText, valueLeft + valueWidth, baseline);
    }
  }
}

/** A history to draw as columns, oldest first, each value on 0..1. */
export interface ColumnHistory {
  /** How many columns the frame holds; the newest stands at the right. */
  columns: number;
  values: readonly number[];
  /** A tick per column, such as the sample peak; `NaN` draws none. */
  ticks?: readonly number[];
  /** Columns filled with the mark colour, such as a hit. */
  marks?: readonly boolean[];
  /** The colour of a marked column; the foreground when absent. */
  markColor?: RGB;
  /** A dashed line across the plot. */
  threshold?: number;
  /** Whether the latest reading is at or over the threshold: the line is drawn solid in the danger colour. */
  over?: boolean;
  /** The colour of one column's line; the foreground when absent. */
  colorOf?(index: number, value: number): RGB;
  /** Whether what the threshold is compared with is the tick and not the column: a sample peak over an RMS level. */
  ticksPass?: boolean;
  /** Marks of the vertical scale, on 0..1, with their text, drawn at the left when the frame is wide enough. */
  scale?: readonly {at: number; text: string}[];
}

/**
 * Paint a history of columns, the newest at the right with a square on it:
 * each a faint shade with a line at its value, fainter the older it is, muted
 * while what the threshold judges is under it and filled when it is marked; a
 * tick on each, the threshold dashed across, the scale's marks as dots behind
 * and its labels at the left inside the frame (DEC-182).
 */
export function paintColumns(frame: AnalyzePaintFrame, history: ColumnHistory, palette: AnalyzePalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  context.clearRect(0, 0, width, height);
  const pad = insetOf(height);
  const small = fontPx(8, height);
  context.font = `${small}px ${palette.mono}`;
  const scale = history.scale ?? [];
  const labelled = scale.length > 0 && width >= 160 && height >= 48;
  let gutter = 0;
  if (labelled) {
    for (const mark of scale) {
      const measured = context.measureText(mark.text).width;
      gutter = Math.max(gutter, Number.isFinite(measured) && measured > 0 ? measured : mark.text.length * small * 0.6);
    }
    gutter += small * 0.6;
  }
  const left = pad + gutter;
  const right = width - pad;
  const top = pad + (labelled ? small * 0.5 : 0);
  const bottom = height - pad - (labelled ? small * 0.5 : 0);
  const plotWidth = Math.max(1, right - left);
  const plotHeight = Math.max(1, bottom - top);
  const yOf = (value: number): number => bottom - clamp01(value) * plotHeight;
  // The scale: faint lines across, labels in the gutter.
  drawPlotGrid(context, scale.filter((mark) => mark.at > 0).map((mark): PlotLine => [left, yOf(mark.at), right, yOf(mark.at)]), css(palette.line));
  context.fillStyle = css(palette.muted);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  let previous = Infinity;
  for (const mark of [...scale].sort((a, b) => a.at - b.at)) {
    const y = Math.round(yOf(mark.at)) + 0.5;
    if (labelled && previous - y >= small * 1.1) {
      context.fillText(mark.text, left - small * 0.5, y);
      previous = y;
    }
  }
  // Columns, newest at the right.
  const columns = Math.max(1, history.columns);
  const step = plotWidth / columns;
  const gap = step >= 6 ? 2 : step >= 4 ? 1 : 0;
  const threshold = history.threshold !== undefined && Number.isFinite(history.threshold) ? history.threshold : 0;
  const values = history.values.slice(-columns);
  const ticks = history.ticks?.slice(-columns) ?? [];
  const marks = history.marks?.slice(-columns) ?? [];
  const offset = columns - values.length;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]!;
    if (!Number.isFinite(value)) continue;
    const x = left + (offset + index) * step;
    const bar = Math.max(1, step - gap);
    const y = Math.round(yOf(value));
    const tick = ticks[index];
    const passes = (history.ticksPass ? tick ?? -Infinity : value) >= threshold;
    const colour = marks[index] ? history.markColor ?? palette.foreground
      : history.colorOf?.(index, value) ?? (passes || history.ticksPass ? palette.foreground : palette.muted);
    const alpha = 0.3 + 0.7 * (offset + index + 1) / columns;
    if (value > 0) drawPlotColumn(context, {x, width: bar, top: y, bottom}, {line: css(colour), shade: shadeOf(palette, colour), alpha, filled: marks[index] === true});
    if (tick !== undefined && Number.isFinite(tick)) {
      // A peak over the threshold is a line of its own; the rest are hairlines.
      const over = history.ticksPass === true && passes;
      context.globalAlpha = alpha;
      context.fillStyle = css(over ? palette.theme === 'color' ? palette.danger : palette.foreground : palette.muted);
      context.fillRect(x, Math.round(yOf(tick)) - (over ? 1 : 0), bar, over ? 2 : 1);
      context.globalAlpha = 1;
    }
    if (index === values.length - 1 && value > 0) drawPlotHead(context, x + bar / 2, Math.min(bottom - 1, y + 1), css(colour));
  }
  // The baseline and the threshold.
  context.strokeStyle = css(palette.line);
  context.beginPath();
  context.moveTo(left, Math.round(bottom) + 0.5);
  context.lineTo(right, Math.round(bottom) + 0.5);
  context.stroke();
  if (history.threshold !== undefined && Number.isFinite(history.threshold)) {
    const y = Math.round(yOf(history.threshold)) + 0.5;
    context.strokeStyle = css(history.over ? (palette.theme === 'color' ? palette.danger : palette.foreground) : palette.muted);
    context.lineWidth = history.over ? 1.5 : 1;
    context.setLineDash(history.over ? [] : [4, 3]);
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.setLineDash([]);
  }
}
