// What the live Audio Analyze displays draw alike — <audio-meter>'s and the
// four tools' (DEC-166, DEC-167): the inset and the type sizes (DEC-163), the
// words and figures of a frame, a row or a column of readouts, a history of
// columns with its scale and threshold, and a lamp. Each display fits its
// frame, keeps its labels inside it and centres what it groups. The grids,
// columns, rungs and squares are the UI Kit's plot marks, as its signal objects
// draw them (DEC-182).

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
 * tier (144 px); smaller and larger frames scale it within 0.85..1.25. A tall
 * frame is as large as it is wide.
 */
export function fontPx(size: number, extent = 144): number {
  const factor = Math.max(0.85, Math.min(1.25, (Number.isFinite(extent) && extent > 0 ? extent : 144) / 144));
  return Math.round(size * factor);
}

/** The inset a display keeps from its frame, in proportion to the frame's height, or to its shorter side where the display also stands tall. */
export function insetOf(extent: number): number {
  return Math.max(4, Math.min(12, Math.round(extent * 0.07)));
}

/** The width of a text at `px` in the context's font; estimated where a canvas measures nothing. */
export function textWidth(context: CanvasRenderingContext2D, text: string, px: number): number {
  const measured = context.measureText(text)?.width;
  return Number.isFinite(measured) && measured > 0 ? measured : text.length * px * 0.6;
}

/** How a text is set: its size, the side of `x` it stands on, what `y` is to it, and its colour. */
export interface TextSetting {
  px: number;
  weight?: number;
  align?: 'left' | 'center' | 'right';
  baseline?: 'top' | 'middle' | 'bottom' | 'alphabetic';
  /** A canvas colour; the muted role when absent. */
  color?: string;
  /** Room kept free at its sides, in its own size. Default 0.6, a space. */
  gap?: number;
}

/**
 * The words and figures of one frame. A painter writes what matters most
 * first: each is written where it is whole and clear of those before it, and
 * left out where it is not, so that nothing is cut off and nothing overlaps
 * (DEC-163).
 */
export interface FrameText {
  /** The width of a text in pixels. */
  width(text: string, px: number, weight?: number): number;
  /** The largest size up to `px` at which a text is no wider than `room`. */
  fit(text: string, room: number, px: number): number;
  /** Whether a text would be written there. */
  fits(text: string, x: number, y: number, setting: TextSetting): boolean;
  /** Write a text; false when it is left out. */
  write(text: string, x: number, y: number, setting: TextSetting): boolean;
  /** Keep a box free of text. */
  keep(x: number, y: number, width: number, height: number): void;
}

/** The text of one frame, in the palette's mono font. */
export function frameText({context, width: frameWidth, height: frameHeight}: AnalyzePaintFrame, palette: AnalyzePalette): FrameText {
  const taken: {left: number; top: number; right: number; bottom: number}[] = [];
  const width = (text: string, px: number, weight?: number): number => {
    context.font = `${weight ? `${weight} ` : ''}${px}px ${palette.mono}`;
    return textWidth(context, text, px);
  };
  // The ink of a line of capitals and figures: four fifths of its size.
  const above = {top: -0.1, middle: 0.4, bottom: 0.9, alphabetic: 0.75} as const;
  const boxOf = (text: string, x: number, y: number, {px, weight, align = 'left', baseline = 'top'}: TextSetting) => {
    const wide = width(text, px, weight);
    const left = align === 'left' ? x : align === 'right' ? x - wide : x - wide / 2;
    const top = y - px * above[baseline];
    return {left, top, right: left + wide, bottom: top + px * 0.8};
  };
  const clear = (box: ReturnType<typeof boxOf>, {px, gap = 0.6}: TextSetting): boolean =>
    box.left >= -0.5 && box.top >= -0.5 && box.right <= frameWidth + 0.5 && box.bottom <= frameHeight + 0.5
    && taken.every((other) => box.left >= other.right + gap * px || box.right <= other.left - gap * px
      || box.top >= other.bottom + px * 0.15 || box.bottom <= other.top - px * 0.15);
  return {
    width,
    fit: (text, room, px) => Math.max(1, Math.min(px, Math.floor((room / width(text, 100)) * 100))),
    fits: (text, x, y, setting) => clear(boxOf(text, x, y, setting), setting),
    write(text, x, y, setting) {
      const box = boxOf(text, x, y, setting);
      if (!clear(box, setting)) return false;
      taken.push(box);
      context.fillStyle = setting.color ?? css(palette.muted);
      context.textAlign = setting.align ?? 'left';
      context.textBaseline = setting.baseline ?? 'top';
      context.fillText(text, x, y);
      return true;
    },
    keep: (x, y, wide, tall) => { taken.push({left: x, top: y, right: x + wide, bottom: y + tall}); },
  };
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
  /** The term where the whole of it is wider than its cell. */
  short?: string;
  value: string;
  unit?: string;
  /** The widest value it usually shows, so the type size holds while the value changes. */
  sample: string;
  /** The value's colour as canvas text; the ink when absent. */
  color?: string;
  lamp?: {lit: boolean; on: RGB};
}

/** The unit is drawn at a third of its value. */
const UNIT = 0.36;
/** Room kept free at either side of a cell. */
const CELL_GAP = 2;

/**
 * Paint readouts as one centred group: side by side in a wide frame, stacked
 * in a tall one, whichever gives the value the larger type, each cell
 * separated from the next by a hairline. The term stands above its value, and
 * before it in a frame too low for two lines. Cells too narrow for equal
 * shares get what each needs, and a frame too small to read them all in keeps
 * the first.
 */
export function paintReadouts(frame: AnalyzePaintFrame, cells: readonly ReadoutCell[], palette: AnalyzePalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0) || cells.length === 0) return;
  context.clearRect(0, 0, width, height);
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent);
  const innerWidth = width - pad * 2;
  const innerHeight = height - pad * 2;
  const least = fontPx(8, extent);
  const termOf = (value: number): number => Math.max(fontPx(9, extent), Math.min(fontPx(13, extent), Math.round(value * 0.2)));
  const unitOf = (value: number): number => Math.max(least, Math.round(value * UNIT));
  // Widths at 100 px, so those at any size follow by proportion. A value wider than its sample is not cut.
  const measured = cells.map((cell) => ({
    term: text.width((cell.short ?? cell.term).toUpperCase(), 100) + (cell.lamp ? 130 : 0),
    value: Math.max(text.width(cell.sample, 100, 600), text.width(cell.value, 100, 600)),
    unit: cell.unit ? text.width(` ${cell.unit}`, 100) : 0,
  }));
  const low = innerHeight < termOf(least) * 1.15 + least;
  const needsOf = (count: number, value: number): number[] => measured.slice(0, count).map((cell) => {
    const term = cell.term * termOf(value);
    const reading = cell.value * value + cell.unit * unitOf(value);
    return (low ? term + 60 * termOf(value) + reading : Math.max(term, reading)) / 100 + 2 * CELL_GAP;
  });
  const widest = Math.max(...measured.map((cell) => cell.value + cell.unit * UNIT)) / 100;
  // The size of the values with `count` cells in a row or in a column, 0 where they cannot be read: no wider than
  // most of a cell and no taller than half of it with the term above, but small type may take all there is.
  const sizeOf = (count: number, row: boolean): number => {
    const cellWidth = row ? innerWidth / count : innerWidth;
    const cellHeight = row ? innerHeight : innerHeight / count;
    for (let value = 64; value >= least; value -= 1) {
      const needs = needsOf(count, value);
      const equal = needs.every((need) => need <= cellWidth);
      if (low) {
        if (row && value <= innerHeight && needs.reduce((sum, need) => sum + need) <= innerWidth) return value;
      } else if (equal && widest * value <= cellWidth * 0.84 && value <= Math.min(cellHeight * 0.5, (cellHeight - termOf(value) * 1.8) * 0.8)
        || value <= 11 && value <= cellHeight - termOf(value) * 1.15 && (equal || row && needs.reduce((sum, need) => sum + need) <= innerWidth)) return value;
    }
    return 0;
  };
  let count = cells.length;
  while (count > 1 && !sizeOf(count, true) && !sizeOf(count, false)) count -= 1;
  const across = sizeOf(count, true);
  const down = sizeOf(count, false);
  const row = across >= down;
  const valuePx = row ? across : down;
  if (!valuePx) {
    // No room for a name with it: the first reading alone.
    const {value, color = css(palette.foreground)} = cells[0]!;
    text.write(value, width / 2, height / 2, {px: Math.min(text.fit(value, innerWidth, 11), innerHeight), align: 'center', baseline: 'middle', color});
    return;
  }
  const termPx = termOf(valuePx);
  const unitPx = unitOf(valuePx);
  const cellHeight = row ? innerHeight : innerHeight / count;
  const needs = needsOf(count, valuePx);
  const share = innerWidth / count;
  const spare = row && needs.some((need) => need > share) ? (innerWidth - needs.reduce((sum, need) => sum + need)) / count : undefined;
  // The block a cell's content takes, centred in the cell.
  const lead = low ? 0 : Math.min(1.5, (cellHeight - valuePx) / termPx);
  const block = termPx * lead + valuePx;
  let left = pad;
  for (let index = 0; index < count; index += 1) {
    const cell = cells[index]!;
    const cellWidth = row ? spare === undefined ? share : needs[index]! + spare : innerWidth;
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
    const lamp = cell.lamp ? Math.max(6, Math.round(termPx * 0.8)) : 0;
    const lampWidth = lamp ? lamp + termPx * 0.5 : 0;
    const unit = cell.unit ? ` ${cell.unit}` : '';
    const valueWidth = text.width(cell.value, valuePx, 600);
    const readingWidth = valueWidth + (unit ? text.width(unit, unitPx) : 0);
    const roomForTerm = cellWidth - 2 * CELL_GAP - lampWidth - (low ? termPx * 0.6 + readingWidth : 0);
    const whole = cell.term.toUpperCase();
    // A name that would fill its cell from line to line gives way to its short form sooner than one that is cut.
    const term = cell.short && text.width(whole, termPx) > roomForTerm - termPx / 2 ? cell.short.toUpperCase() : whole;
    const termWidth = lampWidth + text.width(term, termPx);
    const centre = left + cellWidth / 2;
    const blockTop = top + Math.max(0, (cellHeight - block) / 2);
    const baseline = blockTop + termPx * lead + valuePx * 0.86;
    const start = centre - (termWidth + termPx * 0.6 + readingWidth) / 2;
    // The term, with its lamp before it.
    const termLeft = low ? start : centre - termWidth / 2;
    const termBase = low ? baseline : blockTop + termPx;
    if (cell.lamp) paintLamp(context, palette, Math.round(termLeft), Math.round(termBase - termPx * 0.85), lamp, cell.lamp.lit, cell.lamp.on);
    text.write(term, termLeft + lampWidth, termBase, {px: termPx, baseline: 'alphabetic', gap: 0});
    // The value and its unit, centred together on the cell.
    const valueLeft = low ? start + termWidth + termPx * 0.6 : centre - readingWidth / 2;
    text.write(cell.value, valueLeft, baseline, {px: valuePx, weight: 600, baseline: 'alphabetic', color: cell.color ?? css(palette.foreground), gap: 0});
    if (unit) text.write(unit, valueLeft + valueWidth, baseline, {px: unitPx, baseline: 'alphabetic', gap: 0});
    if (row) left += cellWidth;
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
