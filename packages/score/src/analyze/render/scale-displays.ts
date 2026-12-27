// The drawings of `<score-scale>` (DEC-113): how the notes of a score sit
// against a chosen tonic and scale. Without a tonic they still draw the pitch
// classes, from C, and leave the degrees out: no key is inferred to fill it.

import type {CanvasStageFrame} from '@webmusic/ui/stage';
import {degreeAccidental, NOTE_NAMES, theoryScalePitches, type TheoryScale} from '../core';
import {keyscape, type KeyscapeCell, type PitchTimeline} from '../core/display-timeline';
import {pcOfName} from './chord-model';
import {caption, drawReading, figureAndReading, grid, label, line, playhead, polar, ring, shade, spanBlock, square} from './draw';
import {mix, pitchClassColor, rgba, toneColor, type AnalysisPalette, type RGB} from './palette';
import type {AnalysisDisplay, DisplayState} from './types';

/** The ways a scale can be drawn: pitch-class bars, a necklace and a keyscape. */
export const SCALE_DISPLAY_TYPES = ['chroma', 'necklace', 'keyscape'] as const;
/** One of `SCALE_DISPLAY_TYPES`. */
export type ScaleDisplayType = typeof SCALE_DISPLAY_TYPES[number];

/** The reference a scale display measures against. */
export interface ScaleReference {
  /** Pitch class of the tonic, 0 = C. */
  readonly tonic: number;
  /** The scale's pitch classes, tonic first, with their spelled names and degrees. */
  readonly members: readonly {pc: number; name: string; degree: number}[];
  readonly scale: TheoryScale;
}

/** What the scale displays read: the Element's memoised timeline and reference. */
export interface ScaleSource {
  timeline(state: DisplayState): PitchTimeline | undefined;
  reference(): ScaleReference | undefined;
}

/** A scale's pitch classes from an explicit tonic and kind, spelled from the tonic. */
export function scaleReference(tonic: string, scale: TheoryScale): ScaleReference {
  const members = theoryScalePitches(tonic, scale).map((pitch, index) => {
    const name = `${pitch.step}${degreeAccidental(pitch.alter)}`;
    return {pc: pcOfName(name)!, name, degree: index + 1};
  });
  return {tonic: members[0]!.pc, members, scale};
}

/** How long a passage the chroma weighs: one 4/4 bar, in quarters. */
const RECENT_QUARTERS = 4;

/** The twelve pitch classes in drawing order: from the tonic, or from C. */
function order(reference: ScaleReference | undefined): number[] {
  const first = reference?.tonic ?? 0;
  return Array.from({length: 12}, (_, index) => (first + index) % 12);
}

/** A pitch class's name: the scale's spelling for a member, else a plain one. */
function nameOf(pc: number, reference: ScaleReference | undefined): string {
  return reference?.members.find((member) => member.pc === pc)?.name ?? NOTE_NAMES[pc]!;
}

/** The display that draws the scale of `source` as `type`. */
export function createScaleDisplay(type: ScaleDisplayType, source: ScaleSource): AnalysisDisplay {
  switch (type) {
    case 'necklace':
      return necklaceDisplay(source);
    case 'keyscape':
      return keyscapeDisplay(source);
    case 'chroma':
    default:
      return chromaDisplay(source);
  }
}

/**
 * `chroma`: a twelve-band meter of pitch classes, the score's answer to a
 * spectrum. Each band is a faint column with a line at how long its pitch
 * class sounded over the last bar, filled while it sounds; a hairline holds
 * its share of the whole piece. Squares under the bands mark the scale, the tonic's doubled.
 * A low frame leaves out the degrees, then the squares, and keeps the bands and their names.
 */
function chromaDisplay(source: ScaleSource): AnalysisDisplay {
  let piece: {timeline: PitchTimeline; weights: number[]} | undefined;
  return {
    label: 'Pitch-class meter',
    aspect: 2.4,
    minHeight: 130,
    describe(state) {
      const timeline = source.timeline(state);
      if (!timeline) return '';
      const reference = source.reference();
      const sounding = [...new Set(timeline.soundingAt(state.quarters).map((note) => note.pc))];
      return sounding.length ? `sounding ${sounding.map((pc) => nameOf(pc, reference)).join(' ')}` : 'silence';
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const reference = source.reference();
      if (timeline && piece?.timeline !== timeline) piece = {timeline, weights: timeline.total()};
      const recent = timeline ? timeline.chroma(Math.max(0, state.quarters - RECENT_QUARTERS), state.quarters) : Array<number>(12).fill(0);
      const sounding = new Set(timeline ? timeline.soundingAt(state.quarters).map((note) => note.pc) : []);
      const recentMax = Math.max(1e-9, ...recent);
      const pieceMax = Math.max(1e-9, ...(timeline ? piece!.weights : [0]));
      const labelSize = Math.max(8, Math.min(12, height * 0.075));
      const top = 4;
      const lines = (reference ? [4.2, 3.2, 1.8] : [2.6, 1.8]).find((count) => height - labelSize * count - top >= 24) ?? 1.8;
      const footer = labelSize * lines;
      const bottom = height - footer;
      const gap = Math.max(2, width * 0.006);
      const band = (width - gap * 11) / 12;
      grid(context, [0.25, 0.5, 0.75, 1].map((part) => [0, bottom - (bottom - top) * part, width, bottom - (bottom - top) * part] as const), palette);
      line(context, 0, bottom + 0.5, width, bottom + 0.5, palette.line);
      order(reference).forEach((pc, index) => {
        const x = index * (band + gap);
        const member = reference?.members.find((item) => item.pc === pc);
        // The band over the last bar, filled while it sounds.
        const level = recent[pc]! / recentMax;
        if (level > 0) {
          const tall = Math.max(2, (bottom - top) * level);
          spanBlock(context, {x, y: bottom - tall, width: band, height: tall}, palette, {now: sounding.has(pc), pc});
        }
        // The piece's share: a hairline held across the band.
        if (timeline) {
          const y = bottom - (bottom - top) * (piece!.weights[pc]! / pieceMax);
          line(context, x, Math.round(y) + 0.5, x + band, Math.round(y) + 0.5, palette.muted);
        }
        const cx = x + band / 2;
        label(context, nameOf(pc, reference), cx, bottom + labelSize * 1.1, sounding.has(pc) ? palette.foreground : palette.muted, labelSize, palette, {maxWidth: band});
        if (reference && lines > 3) {
          const mark = Math.min(band * 0.5, labelSize * 0.9);
          const y = bottom + labelSize * 2.5;
          square(context, cx, y, mark, member ? palette.foreground : palette.line, Boolean(member));
          if (member?.degree === 1) square(context, cx, y, mark + 4, palette.foreground, false);
          if (lines > 4) label(context, member ? String(member.degree) : '', cx, bottom + labelSize * 3.6, palette.muted, labelSize * 0.85, palette, {maxWidth: band});
        }
      });
    },
  };
}

/**
 * A spelled note's degree in the scale, read from its letter as the scale
 * inspection reads it: G in E major is `b3`, F double-sharp `#2`.
 */
export function spelledDegree(name: string, reference: ScaleReference): string {
  const member = reference.members.find((item) => item.name[0] === name[0]);
  const pc = pcOfName(name);
  if (!member || pc === undefined) return '';
  const alter = ((pc - member.pc + 18) % 12) - 6;
  return `${alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter)}${member.degree}`;
}

/**
 * `necklace`: the twelve pitch classes as beads round a circle, the tonic at
 * the top, and the scale as the shape its beads make, as a pitch-class clock
 * draws a set. Each bead grows a line with how long its class sounded over
 * the last bar and lights while it sounds; a note outside the scale lights
 * outside the shape, its degree named beside the circle. Beads too small for a
 * name have none.
 */
function necklaceDisplay(source: ScaleSource): AnalysisDisplay {
  /** The notes sounding now, one per pitch class, with their spellings. */
  const sounding = (state: DisplayState) => {
    const found = new Map<number, string>();
    for (const note of source.timeline(state)?.soundingAt(state.quarters) ?? []) if (!found.has(note.pc)) found.set(note.pc, note.name);
    return found;
  };
  return {
    label: 'Scale necklace',
    aspect: 1.7,
    minHeight: 180,
    describe(state) {
      if (!source.timeline(state)) return '';
      const reference = source.reference();
      const notes = [...sounding(state).values()];
      if (!notes.length) return 'silence';
      return notes.map((name) => reference ? `${name} ${spelledDegree(name, reference)}` : name).join(', ');
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const reference = source.reference();
      const {figure, reading: box, side} = figureAndReading(width, height, {reading: 200});
      const outer = figure.width / 2 - 1;
      const cx = figure.x + figure.width / 2;
      const cy = figure.y + figure.height / 2;
      const radius = outer * 0.7;
      const top = reference?.tonic ?? 0;
      const turn = (pc: number) => (((pc - top) % 12) + 12) % 12 / 12;
      const recent = timeline ? timeline.chroma(Math.max(0, state.quarters - RECENT_QUARTERS), state.quarters) : Array<number>(12).fill(0);
      const most = Math.max(1e-9, ...recent);
      const notes = sounding(state);
      const lit = new Set(notes.keys());
      ring(context, cx, cy, radius, palette.line);
      // The scale's shape.
      if (reference) {
        const points = [...reference.members].sort((a, b) => turn(a.pc) - turn(b.pc)).map((member) => polar(cx, cy, radius, turn(member.pc)));
        context.beginPath();
        points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
        context.closePath();
        context.fillStyle = shade(palette);
        context.fill();
        context.strokeStyle = rgba(palette.muted);
        context.lineWidth = 1;
        context.stroke();
      }
      // A bead never reaches the ones beside it, half a radius away at the top.
      const bead = Math.max(3, Math.min(Math.max(16, Math.min(30, outer * 0.2)), radius * 0.5 - 2));
      const named = bead >= 14;
      const numbered = radius - bead * 1.05 >= 16;
      for (let pc = 0; pc < 12; pc += 1) {
        const member = reference?.members.find((item) => item.pc === pc);
        // The line outward: how long it sounded over the last bar.
        const level = recent[pc]! / most;
        if (level > 0) {
          const [x1, y1] = polar(cx, cy, radius + bead * 0.6, turn(pc));
          const [x2, y2] = polar(cx, cy, radius + bead * 0.6 + level * (outer - radius - bead * 0.6), turn(pc));
          line(context, x1, y1, x2, y2, lit.has(pc) ? toneColor(pc, palette, palette.active) : toneColor(pc, palette, palette.muted), 1, 2);
        }
        const [x, y] = polar(cx, cy, radius, turn(pc));
        const on = lit.has(pc);
        const fill: RGB = on ? toneColor(pc, palette, palette.active) : member ? palette.background : palette.background;
        square(context, x, y, bead, fill, true);
        square(context, x, y, bead, on || member ? palette.foreground : palette.line, false);
        if (member?.degree === 1) square(context, x, y, bead + Math.min(4, Math.max(2, bead * 0.25)), palette.foreground, false);
        if (named) label(context, nameOf(pc, reference), x, y, on ? palette.background : member ? palette.foreground : palette.muted, bead * 0.46, palette, {maxWidth: bead - 2});
        if (member && numbered) {
          const [dx, dy] = polar(cx, cy, radius - bead * 1.05, turn(pc));
          label(context, String(member.degree), dx, dy, palette.muted, bead * 0.4, palette);
        }
      }
      // Beside the circle: the reference, and the degrees sounding now.
      const degrees = [...notes.entries()].sort(([a], [b]) => turn(a) - turn(b)).map(([, name]) => reference ? spelledDegree(name, reference) : name);
      drawReading(context, palette, box, {primary: degrees.join(' ') || '—',
        caption: reference ? `${reference.members[0]!.name} ${reference.scale.replace(/-/g, ' ')}` : undefined}, side);
    },
  };
}

/** Rows of a keyscape for a frame this many pixels wide: about one row per eight pixels. */
function rowsFor(width: number): number {
  return Math.max(8, Math.min(48, Math.floor(width / 8)));
}

/** How far apart two keys are round the circle of fifths, by their relative majors: 0 to 6. */
export function keyDistance(a: {pc: number; mode: 'major' | 'minor'}, b: {pc: number; mode: 'major' | 'minor'}): number {
  const position = (key: {pc: number; mode: 'major' | 'minor'}) => (((key.pc + (key.mode === 'minor' ? 3 : 0)) * 7) % 12 + 12) % 12;
  const distance = Math.abs(position(a) - position(b));
  return Math.min(distance, 12 - distance);
}

/** A cell's colour: its key's hue in `color`, its distance from the whole piece's key in `mono`. */
function cellColor(cell: KeyscapeCell, home: KeyscapeCell, palette: AnalysisPalette): RGB {
  const sure = Math.max(0.25, Math.min(1, (cell.score - 0.2) / 0.6));
  if (palette.theme === 'color') {
    const hue = pitchClassColor(cell.pc, palette);
    return mix(palette.background, cell.mode === 'minor' ? mix(hue, palette.foreground, 0.35) : hue, sure);
  }
  const near = 1 - keyDistance(cell, home) / 7;
  return mix(palette.background, palette.foreground, (cell.mode === 'minor' ? 0.82 : 1) * near * sure);
}

/**
 * `keyscape`: Craig Sapp's picture of a piece's keys. Time runs across; the
 * bottom row reads short windows and every row above a longer one, up to the
 * whole piece at the apex. Each cell is the key its window's notes fit best,
 * an estimate shown as the reading and never taken as the tonic: in `mono`
 * its shade is how far that key is from the whole piece's, in `color` the
 * key's own hue. The playhead runs from the triangle's edge to its foot,
 * through the windows that hold it and clear of the readings above. A click
 * seeks.
 */
function keyscapeDisplay(source: ScaleSource): AnalysisDisplay {
  const cache = new WeakMap<PitchTimeline, Map<number, KeyscapeCell[][]>>();
  const cells = (timeline: PitchTimeline, end: number, rows: number) => {
    let byRows = cache.get(timeline);
    if (!byRows) cache.set(timeline, byRows = new Map());
    let found = byRows.get(rows);
    if (!found) byRows.set(rows, found = keyscape(timeline, end, rows));
    return found;
  };
  /** The key of the window about two bars long (at most half the piece) centred on the playhead, and the whole piece's. */
  const reading = (state: DisplayState, rows: KeyscapeCell[][]) => {
    const home = rows[rows.length - 1]?.[0];
    const end = state.score?.durationQuarters.toFloat() ?? 0;
    const span = Math.min(8, end / 2);
    const level = Math.max(0, Math.min(rows.length - 1, Math.round(span / Math.max(1e-9, end / rows.length)) - 1));
    let here: KeyscapeCell | undefined;
    for (const cell of rows[level] ?? []) {
      if (!here || Math.abs((cell.from + cell.to) / 2 - state.quarters) < Math.abs((here.from + here.to) / 2 - state.quarters)) here = cell;
    }
    return {home, here};
  };
  // A window of rests or of drums has no key: its cell's names stand for nothing.
  const name = (cell: KeyscapeCell | undefined) => cell && cell.score > 0 ? `${cell.tonic} ${cell.mode}` : '—';
  let lastRows = 24;
  return {
    label: 'Keyscape',
    aspect: 2.6,
    minHeight: 130,
    seeks: true,
    describe(state) {
      const timeline = source.timeline(state);
      const end = state.score?.durationQuarters.toFloat() ?? 0;
      if (!timeline || !(end > 0)) return '';
      const {home, here} = reading(state, cells(timeline, end, lastRows));
      return home ? `here ${name(here)}, whole piece ${name(home)}` : '';
    },
    hit(x, _y, frame, state) {
      const end = state.score?.durationQuarters.toFloat() ?? 0;
      if (!(end > 0)) return undefined;
      return Math.max(0, Math.min(end, (x / Math.max(1, frame.width)) * end));
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const end = state.score?.durationQuarters.toFloat() ?? 0;
      // The readings stand in the triangle's empty top corners while they fit there, else in a strip above it.
      const cornerRoom = (width / 2) * (1 - 38 / Math.max(1, height)) - 12;
      const corners = cornerRoom >= 72;
      const top = corners ? 0 : Math.min(22, Math.max(18, height * 0.14));
      const tall = height - top;
      if (!timeline || !(end > 0)) {
        // At rest: the empty triangle.
        context.beginPath();
        context.moveTo(0, height);
        context.lineTo(width / 2, top);
        context.lineTo(width, height);
        context.closePath();
        context.strokeStyle = rgba(palette.line);
        context.stroke();
        return;
      }
      const count = rowsFor(width);
      lastRows = count;
      const rows = cells(timeline, end, count);
      const home = rows[rows.length - 1]![0]!;
      const cellWidth = width / count;
      const rowHeight = tall / count;
      rows.forEach((row, level) => {
        const y = height - (level + 1) * rowHeight;
        row.forEach((cell, index) => {
          context.fillStyle = rgba(cell.score > 0 ? cellColor(cell, home, palette) : palette.background);
          context.fillRect(Math.floor((index + level / 2) * cellWidth), Math.floor(y), Math.ceil(cellWidth) + 1, Math.ceil(rowHeight) + 1);
        });
      });
      // The playhead, through every window that holds it: from the triangle's edge down, with a hair of the surface either side so it reads on a dark cell.
      const at = Math.max(0, Math.min(1, state.quarters / end));
      const px = Math.max(2, Math.min(width - 3, Math.round(at * width)));
      const edge = Math.min(height - 12, height - tall * 2 * Math.min(at, 1 - at));
      context.fillStyle = rgba(palette.background);
      context.fillRect(px - 1, edge, 3, height - edge);
      context.fillRect(px - 3, edge - 1, 7, 7);
      playhead(context, px, edge, height, palette);
      const {here} = reading(state, rows);
      if (corners) {
        caption(context, 'here', 6, 9, palette, 'left', 9);
        label(context, name(here), 6, 25, palette.foreground, 15, palette, {family: 'font', weight: 600, align: 'left', maxWidth: cornerRoom});
        caption(context, 'whole', width - 6, 9, palette, 'right', 9);
        label(context, name(home), width - 6, 25, palette.foreground, 13, palette, {align: 'right', maxWidth: cornerRoom});
      } else {
        const y = top / 2;
        const drawn = label(context, name(here), 4, y, palette.foreground, 12, palette, {family: 'font', weight: 600, align: 'left', maxWidth: width / 2 - 8});
        if (drawn) caption(context, `whole ${name(home)}`, width - 4, y, palette, 'right', 9, width / 2 - 8);
      }
    },
  };
}
