// The two drawings of `<score-chord>` that place a chord in a space of
// chords (DEC-113): the circle of fifths, as Scaler, Cubase's Chord Assistant
// and the Camelot wheel draw it, and the Tonnetz, as TonnetzViz and the
// Neo-Riemannian literature draw it.

import type {CanvasStageFrame, PlotLine} from '@webmusic/ui/stage';
import type {BasicChordCandidate, Key} from '../core';
import {chordMoment, describeReading, HeldHistory, pcOfName, setNames, spellPc, type ChordReading, type ChordSource} from './chord-model';
import {drawReading, figureAndReading, grid, head, label, line, polar, shade, square, type Reading} from './draw';
import {mix, rgba, toneColor, type AnalysisPalette} from './palette';
import type {AnalysisDisplay, DisplayState} from './types';

const MAJOR_LIKE = new Set(['major', 'augmented', 'dominant-seventh', 'major-seventh', 'augmented-major-seventh']);
const MINOR_LIKE = new Set(['minor', 'minor-seventh', 'minor-major-seventh']);
const pc12 = (value: number) => ((value % 12) + 12) % 12;

/** A pitch class's place round the circle of fifths: C 0, G 1, D 2 … F 11. */
export const fifthsPosition = (pc: number) => pc12(pc * 7);

/** Where a chord sits on the wheel: its position, its ring, and whether the ring names it exactly. */
export interface WheelSeat {
  readonly position: number;
  readonly ring: 'major' | 'minor';
  /** False for diminished and augmented chords, which sit with the ring they lean to. */
  readonly exact: boolean;
}

/**
 * A major-family chord sits on the outer ring at its root; a minor-family
 * chord on the inner ring beside its relative major, as the Camelot wheel
 * pairs them. Diminished chords sit with their minor neighbour and augmented
 * with their major, marked as not exact.
 */
export function wheelSeat(chord: BasicChordCandidate): WheelSeat | undefined {
  const root = pcOfName(chord.root);
  if (root === undefined) return undefined;
  if (MAJOR_LIKE.has(chord.quality)) return {position: fifthsPosition(root), ring: 'major', exact: !chord.quality.startsWith('augmented')};
  return {position: fifthsPosition(root + 3), ring: 'minor', exact: MINOR_LIKE.has(chord.quality)};
}

/** The positions of a key's six diatonic triads: three majors and their relative minors, side by side. */
export function keyRegion(key: Key): number[] {
  const tonic = pcOfName(key.tonic) ?? 0;
  const centre = fifthsPosition(key.mode === 'major' ? tonic : tonic + 3);
  return [pc12(centre - 1), centre, pc12(centre + 1)];
}

const MAJOR_NAMES = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
const MINOR_NAMES = ['Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm'];

/** The triad a chord rests on, for the Tonnetz: major, minor, or none. */
function triadOf(reading: ChordReading | undefined): {root: number; mode: 'major' | 'minor'} | undefined {
  const chord = reading?.chord;
  const root = chord ? pcOfName(chord.root) : undefined;
  if (!chord || root === undefined) return undefined;
  if (MAJOR_LIKE.has(chord.quality) && !chord.quality.startsWith('augmented')) return {root, mode: 'major'};
  if (MINOR_LIKE.has(chord.quality)) return {root, mode: 'minor'};
  return undefined;
}

/**
 * The Neo-Riemannian move between two triads, when one of P (same root,
 * other mode), R (relative) or L (leading-tone exchange) joins them: each
 * keeps two notes and moves the third by a step.
 */
export function riemann(from: ChordReading | undefined, to: ChordReading | undefined): 'P' | 'R' | 'L' | undefined {
  const a = triadOf(from);
  const b = triadOf(to);
  if (!a || !b || a.mode === b.mode) return undefined;
  const distance = pc12(b.root - a.root);
  if (distance === 0) return 'P';
  if (a.mode === 'major') return distance === 9 ? 'R' : distance === 4 ? 'L' : undefined;
  return distance === 3 ? 'R' : distance === 8 ? 'L' : undefined;
}

/** A chord's reading for a display's reading box: its symbol set as a chord, degree and key. */
function chordReading(current: ChordReading | undefined, key: Key | undefined, palette: AnalysisPalette, extra?: string): Reading {
  const chord = current?.chord;
  return {
    primary: chord?.symbol ?? (current ? setNames(current) : '—'),
    chord: Boolean(chord),
    color: chord ? toneColor(current?.root, palette, palette.foreground) : palette.muted,
    secondary: [chord?.roman, extra].filter(Boolean).join('  ') || undefined,
    caption: key ? `${key.tonic} ${key.mode}` : undefined,
  };
}

function wedge(context: CanvasRenderingContext2D, cx: number, cy: number, inner: number, outer: number, position: number): void {
  const from = ((position - 0.5) / 12) * Math.PI * 2 - Math.PI / 2;
  const to = ((position + 0.5) / 12) * Math.PI * 2 - Math.PI / 2;
  context.beginPath();
  context.arc(cx, cy, outer, from, to);
  context.arc(cx, cy, inner, to, from, true);
  context.closePath();
}

/**
 * `wheel`: the circle of fifths, majors round the outside and their relative
 * minors inside. The key's six triads are a faint region and the chord now is
 * filled. In the hub a line runs back through the last few chords to a square
 * at the chord now, majors on its rim and minors inside it, so a cadence is a
 * step round the rim, a modulation a jump across it, and no name is crossed.
 */
export function wheelDisplay(source: ChordSource): AnalysisDisplay {
  const history = new HeldHistory();
  return {
    label: 'Chord wheel',
    aspect: 1.7,
    minHeight: 180,
    describe: (state) => !source.live && !state.score ? '' : describeReading(chordMoment(source, state, history).current),
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const moment = chordMoment(source, state, history);
      const {figure, reading: box, side} = figureAndReading(width, height, {reading: 200});
      const cx = figure.x + figure.width / 2;
      const cy = figure.y + figure.height / 2;
      const radius = figure.width / 2 - 1;
      const outer = radius;
      const middle = radius * 0.68;
      const inner = radius * 0.38;
      const key = source.key;
      const region = new Set(key ? keyRegion(key) : []);
      const seat = moment.current?.chord ? wheelSeat(moment.current.chord) : undefined;
      for (let position = 0; position < 12; position += 1) {
        for (const ring of ['major', 'minor'] as const) {
          const [from, to] = ring === 'major' ? [middle, outer] : [inner, middle];
          wedge(context, cx, cy, from, to, position);
          const here = seat?.position === position && seat.ring === ring;
          const pc = ring === 'major' ? pc12(position * 7) : pc12(position * 7 - 3);
          if (here && seat!.exact) {
            context.fillStyle = rgba(toneColor(pc, palette, palette.active));
            context.fill();
          } else if (region.has(position)) {
            context.fillStyle = rgba(palette.theme === 'color' ? toneColor(pc, palette, palette.foreground, 0.18) : palette.raised);
            context.fill();
          }
          context.strokeStyle = rgba(here ? palette.foreground : palette.line);
          context.lineWidth = here && !seat!.exact ? 1.5 : 1;
          context.stroke();
          const [x, y] = polar(cx, cy, (from + to) / 2, position / 12);
          const name = ring === 'major' ? MAJOR_NAMES[position]! : MINOR_NAMES[position]!;
          label(context, name, x, y, here && seat!.exact ? palette.background : region.has(position) ? palette.foreground : palette.muted,
            Math.max(9, (to - from) * (ring === 'major' ? 0.32 : 0.28)), palette, {maxWidth: (to - from) * 0.95});
        }
      }
      // The way here: a line back through the chords before, fading with age.
      const seats = [...moment.previous, ...(moment.current ? [moment.current] : [])]
        .map((reading) => reading.chord ? wheelSeat(reading.chord) : undefined)
        .filter((item): item is WheelSeat => item !== undefined);
      const point = (item: WheelSeat) => polar(cx, cy, inner * (item.ring === 'major' ? 0.82 : 0.5), item.position / 12);
      for (let index = 1; index < seats.length; index += 1) {
        const [x1, y1] = point(seats[index - 1]!);
        const [x2, y2] = point(seats[index]!);
        line(context, x1, y1, x2, y2, palette.foreground, 0.2 + 0.8 * (index / (seats.length - 1)) ** 2, 1.5);
      }
      if (seats.length) head(context, ...point(seats[seats.length - 1]!), palette.foreground);
      drawReading(context, palette, box, chordReading(moment.current, key, palette), side);
    },
  };
}

/** Node `(i, j)` of the Tonnetz: a fifth along `i`, a major third along `j`. */
export const tonnetzPc = (anchor: number, i: number, j: number) => pc12(anchor + 7 * i + 4 * j);

/** The three nodes of a triad whose root is at `(i, j)`: up for major, down for minor. */
function triangle(i: number, j: number, mode: 'major' | 'minor'): [number, number][] {
  return mode === 'major' ? [[i, j], [i + 1, j], [i, j + 1]] : [[i, j], [i + 1, j], [i + 1, j - 1]];
}

/**
 * `tonnetz`: the pitch classes on a lattice of fifths across and thirds on the
 * diagonals, so every triad is a triangle and chords that share two notes
 * share an edge. The chord now is a filled triangle, the last few are fainter
 * triangles joined by a path, and a move that keeps two notes is named with
 * its Neo-Riemannian letter: P, R or L.
 */
export function tonnetzDisplay(source: ChordSource): AnalysisDisplay {
  const history = new HeldHistory();
  return {
    label: 'Tonnetz',
    aspect: 2.2,
    minHeight: 150,
    describe(state) {
      if (!source.live && !state.score) return '';
      const moment = chordMoment(source, state, history);
      const move = riemann(moment.previous[moment.previous.length - 1], moment.current);
      return [describeReading(moment.current), move ? `${move} from ${moment.previous[moment.previous.length - 1]!.chord!.symbol}` : ''].filter(Boolean).join(', ');
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const moment = chordMoment(source, state, history);
      const key = source.key;
      const anchor = key ? pcOfName(key.tonic) ?? 0 : 0;
      // The reading beside the lattice when there is room, else in a strip along the top.
      const side = width >= 440;
      const panel = side ? Math.min(width * 0.3, 190) : 0;
      const strip = side ? 0 : Math.min(24, Math.max(18, height * 0.14));
      const area = width - panel;
      const areaHeight = height - strip;
      const rows = areaHeight >= 150 ? 2 : 1;
      const step = Math.max(14, Math.min(areaHeight / (rows * 2 * 0.866 + 1.1), area / 5.5));
      const columns = Math.max(2, Math.min(7, Math.floor((area / step - 1.1 - rows) / 2)));
      const ox = area / 2;
      const oy = strip + areaHeight / 2;
      const at = (i: number, j: number): [number, number] => [ox + (i + j / 2) * step, oy - j * step * 0.866];
      const inside = (i: number, j: number) => Math.abs(j) <= rows && Math.abs(i + j / 2) <= columns + 0.5;
      // The triads along the way, each at its copy nearest the one before.
      const chain = [...moment.previous, ...(moment.current ? [moment.current] : [])];
      let near: [number, number] = [ox, oy];
      const placed: {nodes: [number, number][]; centre: [number, number]; current: boolean; reading: ChordReading}[] = [];
      chain.forEach((reading, index) => {
        const triad = triadOf(reading);
        if (!triad) return;
        let best: {nodes: [number, number][]; centre: [number, number]; distance: number} | undefined;
        for (let j = -rows; j <= rows; j += 1) {
          for (let i = -columns - 3; i <= columns + 3; i += 1) {
            if (tonnetzPc(anchor, i, j) !== triad.root) continue;
            const nodes = triangle(i, j, triad.mode);
            if (!nodes.every(([a, b]) => inside(a, b))) continue;
            const points = nodes.map(([a, b]) => at(a, b));
            const centre: [number, number] = [(points[0]![0] + points[1]![0] + points[2]![0]) / 3, (points[0]![1] + points[1]![1] + points[2]![1]) / 3];
            const distance = Math.hypot(centre[0] - near[0], centre[1] - near[1]);
            if (!best || distance < best.distance) best = {nodes, centre, distance};
          }
        }
        if (!best) return;
        near = best.centre;
        placed.push({nodes: best.nodes, centre: best.centre, current: index === chain.length - 1 && reading === moment.current, reading});
      });
      // The lattice, then earlier triangles faintly, the path, and the chord now over it.
      const edges: PlotLine[] = [];
      for (let j = -rows; j <= rows; j += 1) {
        for (let i = -columns - 3; i <= columns + 3; i += 1) {
          if (!inside(i, j)) continue;
          for (const [a, b] of [[i + 1, j], [i, j + 1], [i + 1, j - 1]] as const) if (inside(a, b)) edges.push([...at(i, j), ...at(a, b)]);
        }
      }
      grid(context, edges, palette);
      const fill = (item: (typeof placed)[number], paint: string): void => {
        const points = item.nodes.map(([a, b]) => at(a, b));
        context.beginPath();
        context.moveTo(points[0]![0], points[0]![1]);
        for (const [x, y] of points.slice(1)) context.lineTo(x, y);
        context.closePath();
        context.fillStyle = paint;
        context.fill();
      };
      for (const item of placed) if (!item.current) fill(item, shade(palette, toneColor(item.reading.root, palette, palette.foreground)));
      for (let index = 1; index < placed.length; index += 1) {
        const [x1, y1] = placed[index - 1]!.centre;
        const [x2, y2] = placed[index]!.centre;
        line(context, x1, y1, x2, y2, palette.muted, 0.4 + 0.5 * (index / placed.length), 1.5);
      }
      for (const item of placed) if (item.current) fill(item, rgba(toneColor(item.reading.root, palette, palette.active)));
      const lit = new Set(moment.current?.pcs ?? []);
      const current = placed.find((item) => item.current);
      const own = new Set(current?.nodes.map(([a, b]) => `${a},${b}`) ?? []);
      for (let j = -rows; j <= rows; j += 1) {
        for (let i = -columns - 3; i <= columns + 3; i += 1) {
          if (!inside(i, j)) continue;
          const [x, y] = at(i, j);
          const pc = tonnetzPc(anchor, i, j);
          const strong = own.has(`${i},${j}`);
          node(context, palette, x, y, Math.min(step * 0.52, 30), pc, spellPc(pc, key), strong ? 'strong' : lit.has(pc) ? 'faint' : 'idle');
        }
      }
      const previous = moment.previous[moment.previous.length - 1];
      const move = riemann(previous, moment.current);
      drawReading(context, palette, side ? {x: area + 8, y: 0, width: panel - 12, height} : {x: 2, y: 0, width: width - 4, height: strip},
        chordReading(moment.current, key, palette, move), side);
    },
  };
}

function node(context: CanvasRenderingContext2D, palette: AnalysisPalette, x: number, y: number, size: number, pc: number, name: string, mode: 'strong' | 'faint' | 'idle'): void {
  const fill = mode === 'strong' ? palette.foreground : mode === 'faint' ? mix(palette.background, toneColor(pc, palette, palette.foreground), palette.theme === 'color' ? 0.2 : 0.08) : palette.background;
  square(context, x, y, size, fill, true);
  square(context, x, y, size, mode === 'idle' ? palette.line : mode === 'faint' ? palette.muted : palette.foreground, false);
  label(context, name, x, y, mode === 'strong' ? palette.background : mode === 'faint' ? palette.foreground : palette.muted, Math.max(9, size * 0.42), palette, {maxWidth: size - 3});
}
