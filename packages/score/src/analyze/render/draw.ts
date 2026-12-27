// Small canvas helpers the Score Analyze displays share. Square marks,
// hairlines and mono type, as the visual design asks (DEC-059, DEC-113), and
// the UI Kit's plot marks for grids, spans and playheads, as its read-outs
// draw them (DEC-182).

import {drawPlayhead, drawPlotColumn, drawPlotGrid, PLOT_HEAD, type PlotLine} from '@webmusic/ui/stage';
import {rgba, toneColor, type AnalysisPalette, type RGB} from './palette';

export type Context = CanvasRenderingContext2D;

/** Set a font of `size` CSS pixels in the palette's mono or reading family. */
export function font(context: Context, palette: AnalysisPalette, size: number, family: 'mono' | 'font' = 'mono', weight = 400): void {
  context.font = `${weight} ${Math.max(6, Math.round(size))}px ${family === 'mono' ? palette.mono : palette.font}`;
}

/** The smallest type a display draws: text that would need less is left out rather than squeezed. */
export const MIN_TYPE = 8;

/** Accidentals as music sets them: `F#` → `F♯`, `Bb` → `B♭`, a degree `b3` → `♭3`. */
export function musical(text: string): string {
  return text
    .replace(/([A-G])(##|#|bb|b)/g, (_, step: string, accidental: string) => step + ({'#': '\u266F', '##': '\u{1D12A}', b: '\u266D', bb: '\u{1D12B}'} as Record<string, string>)[accidental])
    .replace(/(^|[\s(+→])(#|b)(\d)/g, (_, before: string, accidental: string, degree: string) => `${before}${accidental === '#' ? '\u266F' : '\u266D'}${degree}`);
}

/**
 * Draw `text` at a point, its accidentals set as music sets them, shrunk to
 * fit `maxWidth` down to {@link MIN_TYPE} and left out if it still does not
 * fit. Returns the width drawn, 0 when left out.
 */
export function label(
  context: Context, text: string, x: number, y: number, color: RGB, size: number, palette: AnalysisPalette,
  options: {family?: 'mono' | 'font'; weight?: number; align?: CanvasTextAlign; maxWidth?: number; alpha?: number; min?: number} = {},
): number {
  if (!text) return 0;
  const shown = musical(text);
  const least = options.min ?? MIN_TYPE;
  let px = Math.max(least, size);
  font(context, palette, px, options.family, options.weight);
  let width = context.measureText(shown).width;
  if (options.maxWidth !== undefined) {
    while (px > least && width > options.maxWidth) {
      px -= 1;
      font(context, palette, px, options.family, options.weight);
      width = context.measureText(shown).width;
    }
    if (width > options.maxWidth) return 0;
  }
  context.fillStyle = rgba(color, options.alpha ?? 1);
  context.textAlign = options.align ?? 'center';
  context.textBaseline = 'middle';
  context.fillText(shown, x, y);
  return width;
}

/**
 * A chord symbol set as a lead sheet sets it: the root large, the quality
 * smaller and raised, the bass after a slash between them in size. Falls
 * back to one line of type when it does not fit. Returns the width drawn.
 */
export function chordSymbol(
  context: Context, symbol: string, x: number, y: number, color: RGB, size: number, palette: AnalysisPalette,
  options: {align?: CanvasTextAlign; maxWidth?: number; weight?: number} = {},
): number {
  const match = /^([A-G](?:##|#|bb|b)?)([^/]*)(?:\/(.+))?$/.exec(symbol);
  if (!match) return label(context, symbol, x, y, color, size, palette, {family: 'font', weight: options.weight ?? 600, align: options.align, maxWidth: options.maxWidth});
  const [, root, quality, bass] = match as unknown as [string, string, string, string | undefined];
  const weight = options.weight ?? 600;
  for (let px = size; px >= MIN_TYPE; px -= 1) {
    const parts: {text: string; px: number; rise: number; weight: number}[] = [
      {text: musical(root), px, rise: 0, weight},
      ...(quality ? [{text: musical(quality), px: Math.max(MIN_TYPE, px * 0.6), rise: -px * 0.26, weight: weight - 100}] : []),
      ...(bass ? [{text: `/${musical(bass)}`, px: Math.max(MIN_TYPE, px * 0.78), rise: 0, weight: weight - 100}] : []),
    ];
    const widths = parts.map((part) => { font(context, palette, part.px, 'font', part.weight); return context.measureText(part.text).width; });
    const total = widths.reduce((sum, width) => sum + width, 0) + (parts.length - 1) * px * 0.04;
    if (options.maxWidth !== undefined && total > options.maxWidth && px > MIN_TYPE) continue;
    if (options.maxWidth !== undefined && total > options.maxWidth) return 0;
    const align = options.align ?? 'center';
    let cursor = align === 'left' || align === 'start' ? x : align === 'right' || align === 'end' ? x - total : x - total / 2;
    context.fillStyle = rgba(color);
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    const baseline = y + px * 0.36;
    parts.forEach((part, index) => {
      font(context, palette, part.px, 'font', part.weight);
      context.fillText(part.text, cursor, baseline + part.rise);
      cursor += widths[index]! + px * 0.04;
    });
    return total;
  }
  return 0;
}

/** A rectangle of the frame. */
export interface Box { x: number; y: number; width: number; height: number }

/**
 * Where a figure and its reading go in a frame of any shape. With room
 * beside the figure the two stand side by side, centred together; otherwise
 * the reading takes a strip along the top and the figure the rest, centred.
 */
export function figureAndReading(width: number, height: number, options: {aspect?: number; reading?: number; least?: number; strip?: number} = {}): {figure: Box; reading: Box; side: boolean} {
  const aspect = options.aspect ?? 1;
  const least = options.least ?? 112;
  const pad = 2;
  const figureWidth = Math.min(width - pad * 2, (height - pad * 2) * aspect);
  if (width - figureWidth - pad * 2 >= least) {
    const readingWidth = Math.min(options.reading ?? 220, width - figureWidth - pad * 2 - 16);
    const total = figureWidth + 16 + readingWidth;
    const left = Math.max(pad, (width - total) / 2);
    return {side: true,
      figure: {x: left, y: (height - figureWidth / aspect) / 2, width: figureWidth, height: figureWidth / aspect},
      reading: {x: left + figureWidth + 16, y: 0, width: readingWidth, height}};
  }
  const strip = options.strip ?? Math.min(24, Math.max(18, height * 0.14));
  const below = height - strip - pad;
  const fitted = Math.min(width - pad * 2, below * aspect);
  return {side: false,
    figure: {x: (width - fitted) / 2, y: strip + (below - fitted / aspect) / 2, width: fitted, height: fitted / aspect},
    reading: {x: pad, y: 0, width: width - pad * 2, height: strip}};
}

/** What a reading holds: a value, a chord symbol, a quieter detail and a caption. */
export interface Reading {
  readonly primary?: string;
  /** Typeset the primary as a chord symbol. */
  readonly chord?: boolean;
  readonly secondary?: string;
  readonly caption?: string;
  readonly color?: RGB;
}

/** Draw a reading in its box: stacked beside a figure, or in one line along a strip. */
export function drawReading(context: Context, palette: AnalysisPalette, box: Box, reading: Reading, side: boolean): void {
  const color = reading.color ?? palette.foreground;
  if (side) {
    const size = Math.max(14, Math.min(40, box.height * 0.22, box.width * 0.2));
    const top = box.y + box.height / 2 - size * (reading.secondary || reading.caption ? 0.55 : 0);
    if (reading.primary) {
      if (reading.chord) chordSymbol(context, reading.primary, box.x, top, color, size, palette, {align: 'left', maxWidth: box.width});
      else label(context, reading.primary, box.x, top, color, size, palette, {family: 'font', weight: 600, align: 'left', maxWidth: box.width});
    }
    let y = top + size * 0.95;
    // A line that would be cut by the foot of a low frame is left out.
    const fits = (type: number) => y + type / 2 <= box.y + box.height;
    const detail = Math.max(10, size * 0.34);
    if (reading.secondary && fits(detail)) {
      label(context, reading.secondary, box.x, y, palette.foreground, detail, palette, {align: 'left', maxWidth: box.width});
      y += Math.max(14, size * 0.5);
    }
    const small = Math.max(MIN_TYPE, Math.min(10, size * 0.26));
    if (reading.caption && fits(small)) caption(context, reading.caption, box.x, y, palette, 'left', small);
    return;
  }
  const size = Math.max(11, Math.min(16, box.height * 0.7));
  const y = box.y + box.height / 2;
  let x = box.x;
  if (reading.primary) {
    const width = reading.chord
      ? chordSymbol(context, reading.primary, x, y, color, size, palette, {align: 'left', maxWidth: box.width * 0.6})
      : label(context, reading.primary, x, y, color, size, palette, {family: 'font', weight: 600, align: 'left', maxWidth: box.width * 0.6});
    x += width + (width ? 10 : 0);
  }
  if (reading.secondary) {
    const width = label(context, reading.secondary, x, y, palette.foreground, Math.max(MIN_TYPE + 1, size * 0.72), palette, {align: 'left', maxWidth: box.x + box.width - x});
    x += width + (width ? 10 : 0);
  }
  if (reading.caption) caption(context, reading.caption, box.x + box.width, y, palette, 'right', Math.max(MIN_TYPE, size * 0.6), box.x + box.width - x);
}

/** A caption: small uppercase mono text in the muted role, left out where it does not fit `maxWidth`. */
export function caption(context: Context, text: string, x: number, y: number, palette: AnalysisPalette, align: CanvasTextAlign = 'left', size = 9, maxWidth?: number): number {
  return label(context, musical(text).toUpperCase(), x, y, palette.muted, size, palette, {align, ...(maxWidth === undefined ? {} : {maxWidth})});
}

/** A hairline from one point to another. */
export function line(context: Context, x1: number, y1: number, x2: number, y2: number, color: RGB, alpha = 1, width = 1): void {
  context.strokeStyle = rgba(color, alpha);
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}

/** A filled or outlined square centred on a point. */
export function square(context: Context, x: number, y: number, size: number, color: RGB, filled: boolean, alpha = 1): void {
  const half = size / 2;
  if (filled) {
    context.fillStyle = rgba(color, alpha);
    context.fillRect(x - half, y - half, size, size);
  } else {
    context.strokeStyle = rgba(color, alpha);
    context.lineWidth = 1;
    context.strokeRect(Math.round(x - half) + 0.5, Math.round(y - half) + 0.5, Math.round(size) - 1, Math.round(size) - 1);
  }
}

/** A ring of a circular display's scale: dots, as every grid is drawn. */
export function ring(context: Context, x: number, y: number, radius: number, color: RGB): void {
  context.strokeStyle = rgba(color);
  context.lineWidth = 1;
  context.setLineDash([1, 4]);
  context.beginPath();
  context.arc(x, y, Math.max(0, radius), 0, Math.PI * 2);
  context.stroke();
  context.setLineDash([]);
}

/** A grid's lines, as sparse dots in the palette's line colour. */
export function grid(context: Context, lines: readonly PlotLine[], palette: AnalysisPalette, color: RGB = palette.line): void {
  drawPlotGrid(context, lines, rgba(color));
}

/** The faint shade under a line or inside a shape: 8% of a neutral, and more of a hue, which has to read as one. */
export function shade(palette: AnalysisPalette, color: RGB = palette.foreground): string {
  return rgba(color, palette.theme === 'color' && Math.max(...color) - Math.min(...color) > 24 ? 0.2 : 0.08);
}

/**
 * A span of time: a faint block with a line over it, or filled when it is the
 * one now. `pc` gives it its hue in the `color` theme.
 */
export function spanBlock(context: Context, box: Box, palette: AnalysisPalette, options: {now?: boolean; pc?: number; color?: RGB} = {}): void {
  const color = toneColor(options.pc, palette, options.now ? palette.active : options.color ?? palette.foreground);
  drawPlotColumn(context, {x: box.x, width: box.width, top: box.y, bottom: box.y + box.height}, {line: rgba(color), shade: shade(palette, color), filled: options.now});
}

/** The playhead of a timeline: a hairline with a square at its top, whole inside the frame. */
export function playhead(context: Context, x: number, top: number, bottom: number, palette: AnalysisPalette): void {
  drawPlayhead(context, x, top, bottom, rgba(palette.playhead));
}

/** The square where something is now, the size every canvas of the packages gives it. */
export function head(context: Context, x: number, y: number, color: RGB): void {
  square(context, x, y, PLOT_HEAD, color, true);
}

/** A point on a circle, angle 0 at the top and growing clockwise, in turns. */
export function polar(cx: number, cy: number, radius: number, turns: number): [number, number] {
  const angle = turns * Math.PI * 2 - Math.PI / 2;
  return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
}

/** The largest square region of the frame, centred, less an inset. */
export function centredSquare(width: number, height: number, inset = 0): {cx: number; cy: number; radius: number} {
  const size = Math.max(0, Math.min(width, height) - inset * 2);
  return {cx: width / 2, cy: height / 2, radius: size / 2};
}

/** How far through a fade of `ms` milliseconds `since` is, from 1 down to 0. */
export function fade(now: number, since: number, ms: number): number {
  if (!Number.isFinite(since)) return 0;
  return Math.max(0, Math.min(1, 1 - (now - since) / ms));
}
