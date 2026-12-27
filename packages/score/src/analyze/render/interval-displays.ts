// The drawings of `<score-interval>` (DEC-113): the spelled intervals between
// notes, melodic from one note to the next in a voice and harmonic between
// notes that sound together.

import type {CanvasStageFrame, PlotLine} from '@webmusic/ui/stage';
import {Pitch} from '../../core';
import {NOTE_NAMES, type AnalyzedInterval} from '../core';
import {upperBound} from '../core/display-timeline';
import {pcOfName} from './chord-model';
import {barlines, trackWindow} from './axis';
import {caption, drawReading, figureAndReading, grid, head, label, line, MIN_TYPE, musical, playhead, polar, ring, shade, square, type Box, type Reading} from './draw';
import {mix, rgba, toneColor, type RGB} from './palette';
import type {AnalysisDisplay, DisplayState} from './types';

/** The ways intervals can be drawn: a clock, a ladder and a contour. */
export const INTERVAL_DISPLAY_TYPES = ['clock', 'ladder', 'contour'] as const;
/** One of `INTERVAL_DISPLAY_TYPES`. */
export type IntervalDisplayType = typeof INTERVAL_DISPLAY_TYPES[number];

/** A note an interval joins, on the quarter axis. */
export interface IntervalNote {
  readonly start: number;
  readonly end: number;
  readonly midi: number;
  /** Spelled with its octave, such as `F#4`. */
  readonly pitch: string;
  /** Part and voice: one melodic line. */
  readonly lane: string;
}

/** Interval sizes folded into an octave: 0 the unison, 12 the octave and every compound octave. */
export const sizeClass = (semitones: number) => {
  const size = Math.abs(semitones);
  return size === 0 ? 0 : ((size - 1) % 12) + 1;
};

/** The ladder's rungs, unison to octave, named by size and quality as the score's intervals are. */
export const RUNG_NAMES = ['1P', '2m', '2M', '3m', '3M', '4P', 'TT', '5P', '6m', '6M', '7m', '7M', '8P'] as const;

/** How many intervals of each size class arrived in a passage: melodic up and down, and together. */
export interface IntervalCounts {
  readonly up: number[];
  readonly down: number[];
  readonly together: number[];
}

const emptyCounts = (): IntervalCounts => ({up: Array(13).fill(0), down: Array(13).fill(0), together: Array(13).fill(0)});

/** The intervals of a score, indexed for frames. */
export class IntervalTimeline {
  /** Melodic intervals by the onset of their second note. */
  readonly melodic: readonly AnalyzedInterval[];
  /** Harmonic intervals by the start of their overlap. */
  readonly harmonic: readonly AnalyzedInterval[];
  /** The notes the intervals join, by onset. */
  readonly notes: readonly IntervalNote[];
  readonly #longest: number;
  readonly #longestMove: number;
  readonly #longestNote: number;
  #total?: IntervalCounts;

  constructor(intervals: readonly AnalyzedInterval[]) {
    this.melodic = intervals.filter((interval) => interval.kind === 'melodic').sort((a, b) => a.endQuarters - b.endQuarters || a.startQuarters - b.startQuarters);
    this.harmonic = intervals.filter((interval) => interval.kind === 'harmonic').sort((a, b) => a.startQuarters - b.startQuarters);
    this.#longest = this.harmonic.reduce((longest, interval) => Math.max(longest, interval.endQuarters - interval.startQuarters), 0);
    this.#longestMove = this.melodic.reduce((longest, interval) => Math.max(longest, interval.endQuarters - interval.startQuarters), 0);
    const notes = new Map<string, IntervalNote>();
    for (const interval of intervals) {
      for (const note of interval.evidence) {
        if (notes.has(note.noteId)) continue;
        notes.set(note.noteId, {start: note.onsetQuarters, end: Math.max(note.offsetQuarters, note.onsetQuarters), midi: Pitch.parse(note.pitch).midi,
          pitch: note.pitch, lane: `${note.partId}/${note.voiceId}`});
      }
    }
    this.notes = [...notes.values()].sort((a, b) => a.start - b.start || a.midi - b.midi);
    this.#longestNote = this.notes.reduce((longest, note) => Math.max(longest, note.end - note.start), 0);
  }

  /** The melodic intervals arrived by `quarters`, latest last, at most `count`. */
  arrived(quarters: number, count: number): AnalyzedInterval[] {
    const end = upperBound(this.melodic, quarters, (interval) => interval.endQuarters);
    return this.melodic.slice(Math.max(0, end - count), end);
  }

  /** The harmonic intervals sounding at `quarters`. */
  sounding(quarters: number): AnalyzedInterval[] {
    const found: AnalyzedInterval[] = [];
    for (let index = upperBound(this.harmonic, quarters, (interval) => interval.startQuarters) - 1; index >= 0; index -= 1) {
      const interval = this.harmonic[index]!;
      if (interval.startQuarters < quarters - this.#longest) break;
      if (quarters < interval.endQuarters) found.push(interval);
    }
    return found;
  }

  /** Melodic moves with any part inside `[from, to]`. */
  movesIn(from: number, to: number): AnalyzedInterval[] {
    const found: AnalyzedInterval[] = [];
    for (let index = upperBound(this.melodic, from, (interval) => interval.endQuarters); index < this.melodic.length; index += 1) {
      const interval = this.melodic[index]!;
      if (interval.endQuarters - this.#longestMove > to) break;
      if (interval.startQuarters <= to) found.push(interval);
    }
    return found;
  }

  /** Harmonic pairs that begin inside `[from, to]`. */
  pairsIn(from: number, to: number): AnalyzedInterval[] {
    const first = upperBound(this.harmonic, from - 1e-9, (interval) => interval.startQuarters);
    const last = upperBound(this.harmonic, to, (interval) => interval.startQuarters);
    return this.harmonic.slice(first, last);
  }

  /** Notes sounding anywhere in `[from, to]`. */
  notesIn(from: number, to: number): IntervalNote[] {
    const found: IntervalNote[] = [];
    const last = upperBound(this.notes, to, (note) => note.start);
    for (let index = last - 1; index >= 0; index -= 1) {
      const note = this.notes[index]!;
      if (note.start < from - this.#longestNote) break;
      if (note.end >= from) found.push(note);
    }
    return found.reverse();
  }

  /** Counts by size class of the intervals arrived in `[from, to)`: melodic by their second note, harmonic by their start. */
  counts(from: number, to: number): IntervalCounts {
    const counts = emptyCounts();
    const first = upperBound(this.melodic, from - 1e-9, (interval) => interval.endQuarters);
    const last = upperBound(this.melodic, to - 1e-9, (interval) => interval.endQuarters);
    for (const interval of this.melodic.slice(first, last)) {
      (interval.semitones < 0 ? counts.down : counts.up)[sizeClass(interval.semitones)]! += 1;
    }
    for (const interval of this.pairsIn(from, to - 1e-9)) counts.together[sizeClass(interval.semitones)]! += 1;
    return counts;
  }

  /** Counts across the whole score. */
  total(): IntervalCounts {
    if (!this.#total) this.#total = this.counts(-Infinity, Infinity);
    return this.#total;
  }
}

/** What the interval displays read. */
export interface IntervalSource {
  timeline(state: DisplayState): IntervalTimeline | undefined;
  /** Which intervals to show. */
  readonly kind: 'melodic' | 'harmonic' | 'both';
}

/** `3M ↑`: the spelled label with the direction of a melodic move. */
export function intervalTitle(interval: AnalyzedInterval): string {
  const arrow = interval.kind === 'harmonic' ? '' : interval.direction === 'ascending' ? ' ↑' : interval.direction === 'descending' ? ' ↓' : ' =';
  return `${interval.label}${arrow}`;
}

const pcOf = (interval: AnalyzedInterval, end: 0 | 1) => pcOfName(interval.evidence[end].pitch) ?? 0;

/** An interval's reading: its title, its two pitches and its size in semitones. */
function intervalReading(current: AnalyzedInterval | undefined): Reading {
  if (!current) return {};
  return {primary: intervalTitle(current), secondary: `${current.evidence[0].pitch} ${current.kind === 'harmonic' ? '+' : '→'} ${current.evidence[1].pitch}`,
    caption: `${Math.abs(current.semitones)} semitones`};
}

/** The display that draws the intervals of `source` as `type`. */
export function createIntervalDisplay(type: IntervalDisplayType, source: IntervalSource): AnalysisDisplay {
  switch (type) {
    case 'ladder':
      return ladderDisplay(source);
    case 'contour':
      return contourDisplay(source);
    case 'clock':
    default:
      return clockDisplay(source);
  }
}

/** How long, in quarters, a melodic move stays lit after its second note. */
const MELODIC_TRAIL = 2;

/**
 * `clock`: the twelve pitch classes round a dial, C at the top. A melodic
 * move is a chord across the dial from an outlined square to a filled one at
 * the new note, the last few fading behind it; notes that sound together are joined by plain chords. The
 * chord's length is the interval's size, so a fifth always spans the same arc.
 * A dial too small for twelve names has none, and the reading beside it names the notes.
 */
function clockDisplay(source: IntervalSource): AnalysisDisplay {
  const moment = (state: DisplayState) => {
    const timeline = source.timeline(state);
    const melodic = timeline && source.kind !== 'harmonic' ? timeline.arrived(state.quarters, 4).filter((interval) => state.quarters - interval.endQuarters < MELODIC_TRAIL) : [];
    const harmonic = timeline && source.kind !== 'melodic' ? timeline.sounding(state.quarters) : [];
    return {melodic, harmonic, current: melodic[melodic.length - 1] ?? harmonic[0]};
  };
  return {
    label: 'Interval clock',
    aspect: 1.6,
    minHeight: 180,
    describe(state) {
      const {current} = moment(state);
      return current ? `${current.label}, ${current.kind === 'harmonic' ? 'together' : current.direction}, ${Math.abs(current.semitones)} semitones` : '';
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const {melodic, harmonic, current} = moment(state);
      const {figure, reading: box, side} = figureAndReading(width, height, {reading: 200});
      const outer = figure.width / 2 - 1;
      const cx = figure.x + figure.width / 2;
      const cy = figure.y + figure.height / 2;
      const labelSize = Math.max(MIN_TYPE + 1, Math.min(13, outer * 0.11));
      const named = outer - labelSize * 1.6 >= labelSize * 2.2;
      const radius = named ? outer - labelSize * 1.6 : Math.max(0, outer - 4);
      ring(context, cx, cy, radius, palette.line);
      const lit = new Set<number>();
      // A melodic move arrives: its new note is filled, the one it left outlined.
      const arrived = new Set<number>();
      for (const interval of [...melodic, ...harmonic]) { lit.add(pcOf(interval, 0)); lit.add(pcOf(interval, 1)); }
      for (const interval of harmonic) { arrived.add(pcOf(interval, 0)); arrived.add(pcOf(interval, 1)); }
      const newestMove = melodic[melodic.length - 1];
      if (newestMove) arrived.add(pcOf(newestMove, 1));
      if (named) for (let pc = 0; pc < 12; pc += 1) {
        const [lx, ly] = polar(cx, cy, radius + labelSize * 1.15, pc / 12);
        label(context, NOTE_NAMES[pc]!, lx, ly, lit.has(pc) ? palette.foreground : palette.muted, labelSize, palette);
      }
      // Notes together: plain chords.
      for (const interval of harmonic) {
        const [x1, y1] = polar(cx, cy, radius, pcOf(interval, 0) / 12);
        const [x2, y2] = polar(cx, cy, radius, pcOf(interval, 1) / 12);
        line(context, x1, y1, x2, y2, toneColor(pcOf(interval, 0), palette, palette.muted), 0.8, 1);
      }
      // Moves: the newest in full, the rest by their age.
      melodic.forEach((interval, index) => {
        const newest = index === melodic.length - 1;
        const age = Math.max(0, state.quarters - interval.endQuarters) / MELODIC_TRAIL;
        const strength = newest ? 1 : Math.max(0.15, 0.6 * (1 - age));
        const color = mix(palette.background, toneColor(pcOf(interval, 1), palette, palette.active), strength);
        const from = polar(cx, cy, radius, pcOf(interval, 0) / 12);
        const to = polar(cx, cy, radius, pcOf(interval, 1) / 12);
        line(context, from[0], from[1], to[0], to[1], color, 1, newest ? 1.5 : 1);
      });
      // The classes over the lines that join them.
      for (let pc = 0; pc < 12; pc += 1) {
        const [x, y] = polar(cx, cy, radius, pc / 12);
        const color = toneColor(pc, palette, palette.active);
        const size = named ? Math.max(5, labelSize * 0.6) : Math.min(5, Math.max(3, radius * 0.4));
        square(context, x, y, size, arrived.has(pc) ? color : palette.background, true);
        square(context, x, y, size, lit.has(pc) ? color : palette.line, false);
      }
      drawReading(context, palette, box, intervalReading(current), side);
    },
  };
}

/** How many quarters the ladder's recent layer weighs: two 4/4 bars. */
const LADDER_RECENT = 8;

/** The interval the displays call current: the latest melodic move still lit, else a pair sounding. */
function currentInterval(source: IntervalSource, timeline: IntervalTimeline | undefined, quarters: number): AnalyzedInterval | undefined {
  if (!timeline) return undefined;
  if (source.kind !== 'harmonic') {
    const move = timeline.arrived(quarters, 1)[0];
    if (move && quarters - move.endQuarters < MELODIC_TRAIL) return move;
  }
  return source.kind !== 'melodic' ? timeline.sounding(quarters)[0] : undefined;
}

/**
 * `ladder`: the sizes of interval a piece uses, as rungs from the unison at
 * the foot to the octave at the top, compound intervals folded in. Melodic
 * moves down grow to the left of the rail and moves up to the right; notes
 * that sound together grow right on a hairline with an outlined square. A faint
 * bar with a line at its end is the whole piece, the line with a square on it
 * the last two bars, and the rung of the interval now is lit and named beside
 * the ladder.
 */
function ladderDisplay(source: IntervalSource): AnalysisDisplay {
  return {
    label: 'Interval ladder',
    aspect: 1.8,
    minHeight: 170,
    describe(state) {
      const timeline = source.timeline(state);
      const current = currentInterval(source, timeline, state.quarters);
      if (!timeline || !current) return '';
      const total = timeline.total();
      const size = sizeClass(current.semitones);
      const count = current.kind === 'harmonic' ? total.together[size]! : (current.semitones < 0 ? total.down : total.up)[size]!;
      return `${intervalTitle(current)}, ${count} in the piece`;
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const current = currentInterval(source, timeline, state.quarters);
      // The reading beside the ladder when there is room, else in a strip along the top.
      const side = width >= 420;
      const panel = side ? Math.min(width * 0.32, 200) : 0;
      const strip = side ? 0 : Math.min(24, Math.max(18, height * 0.13));
      const area = width - panel;
      const labelWidth = 30;
      const rail = Math.round(labelWidth + (area - labelWidth) * (source.kind === 'harmonic' ? 0.04 : 0.5));
      const reach = source.kind === 'harmonic' ? area - rail - 4 : Math.min(rail - labelWidth, area - rail) - 4;
      const rung = (height - strip) / 13;
      const nameSize = Math.min(Math.max(rung * 0.7, 9), 11);
      const total = timeline?.total();
      const recent = timeline?.counts(Math.max(0, state.quarters - LADDER_RECENT), state.quarters + 1e-9);
      const scale = (counts: IntervalCounts | undefined) => Math.max(1, ...(counts ? [...counts.up, ...counts.down, ...counts.together] : [1]));
      const pieceMax = scale(total);
      const recentMax = scale(recent);
      const currentSize = current ? sizeClass(current.semitones) : -1;
      // Every rung named while the names fit, else the interval now and the landmarks: octave, unison, fifth, the thirds and fourth.
      const names = new Map<number, number>();
      for (const size of [...(current ? [currentSize] : []), 12, 0, 7, 3, 5, 4, ...(rung >= 11 ? RUNG_NAMES.keys() : [])]) {
        const y = Math.max(strip + nameSize / 2, Math.min(height - nameSize / 2, strip + (12.5 - size) * rung));
        if (![...names.values()].some((other) => Math.abs(other - y) < nameSize)) names.set(size, y);
      }
      for (let size = 0; size <= 12; size += 1) {
        const y = strip + (12 - size) * rung;
        const lit = size === currentSize;
        if (lit) {
          context.fillStyle = rgba(palette.raised);
          context.fillRect(0, y, area, rung);
        }
        if (names.has(size)) label(context, RUNG_NAMES[size]!, labelWidth / 2, names.get(size)!, lit ? palette.foreground : palette.muted, nameSize, palette, {maxWidth: labelWidth - 2});
        const lengthOf = (count: number, max: number) => (count / max) * reach;
        // The whole piece: a faint bar with a line at its end.
        const whole = (count: number, direction: 1 | -1) => {
          if (!count) return;
          const length = Math.max(1, lengthOf(count, pieceMax));
          const inset = Math.max(0.5, rung * 0.12);
          context.fillStyle = shade(palette);
          context.fillRect(direction > 0 ? rail + 1 : rail - length, y + inset, length, rung - inset * 2);
          context.fillStyle = rgba(palette.muted);
          context.fillRect(direction > 0 ? rail + length : rail - length, y + inset, 1, rung - inset * 2);
        };
        // The last two bars: a line from the rail with a square on it.
        const lately = (count: number, direction: 1 | -1, now: boolean, outlined = false) => {
          if (!count) return;
          const end = rail + direction * Math.max(3, lengthOf(count, recentMax));
          const middle = Math.round(y + rung * (outlined ? 0.8 : 0.5));
          const color: RGB = now ? toneColor(undefined, palette, palette.active) : mix(palette.background, palette.foreground, 0.72);
          context.fillStyle = rgba(color);
          context.fillRect(Math.min(rail, end), middle - (outlined ? 0 : 1), Math.abs(end - rail), outlined ? 1 : 2);
          if (outlined) { square(context, end, middle, 5, palette.background, true); square(context, end, middle, 5, color, false); } else head(context, end, middle, color);
        };
        if (total && source.kind !== 'harmonic') {
          whole(total.down[size]!, -1);
          whole(total.up[size]!, 1);
          lately(recent!.down[size]!, -1, lit && current!.kind === 'melodic' && current!.semitones < 0);
          lately(recent!.up[size]!, 1, lit && current!.kind === 'melodic' && current!.semitones >= 0);
        }
        if (total && source.kind !== 'melodic') {
          if (source.kind === 'harmonic') whole(total.together[size]!, 1);
          lately(recent!.together[size]!, 1, lit && current!.kind === 'harmonic', source.kind === 'both');
        }
      }
      if (source.kind !== 'harmonic') {
        caption(context, '↓', rail - 10, strip + Math.max(5, rung / 2), palette, 'center');
        caption(context, '↑', rail + 10, strip + Math.max(5, rung / 2), palette, 'center');
      }
      line(context, Math.round(rail) + 0.5, strip, Math.round(rail) + 0.5, height, palette.line);
      drawReading(context, palette, side ? {x: area + 12, y: 0, width: panel - 14, height} : {x: 2, y: 0, width: width - 4, height: strip}, intervalReading(current), side);
    },
  };
}

/** Whether a line runs through a box, or within a pixel of it. */
export function crosses(box: Box, [x1, y1, x2, y2]: PlotLine): boolean {
  const left = box.x - 1, right = box.x + box.width + 1, top = box.y - 1, bottom = box.y + box.height + 1;
  // The part of the line inside the box's columns, then whether it meets the box's rows there (Liang–Barsky).
  let from = 0, to = 1;
  for (const [start, delta, low, high] of [[x1, x2 - x1, left, right], [y1, y2 - y1, top, bottom]] as const) {
    if (delta === 0) {
      if (start < low || start > high) return false;
      continue;
    }
    const a = (low - start) / delta, b = (high - start) / delta;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return from <= to;
}

/**
 * `contour`: each voice's line moving along a timeline, pitch upward, as a
 * melody is sung. Every move is a stroke from one note to the next with its
 * interval written beside it where it crosses no line and no other name; the
 * move just made is lit and always named, notes that sound
 * together are joined by a vertical with their interval, and the playhead
 * stands a third of the way in. A pointer or the arrow keys move it.
 */
function contourDisplay(source: IntervalSource): AnalysisDisplay {
  return {
    label: 'Interval contour',
    aspect: 3.2,
    minHeight: 130,
    seeks: true,
    describe(state) {
      const current = currentInterval(source, source.timeline(state), state.quarters);
      return current ? `${current.label}, ${current.kind === 'harmonic' ? 'together' : current.direction}, ${Math.abs(current.semitones)} semitones` : '';
    },
    hit(x, _y, frame, state) {
      if (!state.score) return undefined;
      const {from, span} = trackWindow(state.quarters, frame.width);
      return from + (x / Math.max(1, frame.width)) * span;
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const {from, to, span} = trackWindow(state.quarters, width);
      const xOf = (quarters: number) => ((quarters - from) / span) * width;
      // Where names already stand and the lines of the drawing, so a name lands on neither.
      const taken: Box[] = [];
      const drawn: PlotLine[] = [];
      const free = (box: Box) => box.y >= 0 && box.y + box.height <= height
        && !taken.some((other) => box.x < other.x + other.width && other.x < box.x + box.width && box.y < other.y + other.height && other.y < box.y + box.height);
      const clear = (box: Box) => !drawn.some((stroke) => crosses(box, stroke));
      const ruler = Math.max(10, height * 0.1);
      const bars = barlines(state.score, from, to);
      grid(context, bars.map((bar) => [xOf(bar.at), ruler * 0.4, xOf(bar.at), height] as const), palette);
      for (const bar of bars) caption(context, String(bar.number), xOf(bar.at) + 5, ruler * 0.45, palette, 'left', Math.min(10, ruler * 0.8));
      const notes = timeline?.notesIn(from, to) ?? [];
      if (notes.length) {
        let low = Math.min(...notes.map((note) => note.midi));
        let high = Math.max(...notes.map((note) => note.midi));
        if (high - low < 12) { const pad = (12 - (high - low)) / 2; low -= pad; high += pad; }
        low -= 1;
        high += 1;
        const top = ruler + 4;
        const yOf = (midi: number) => top + (1 - (midi - low) / (high - low)) * (height - top - 4);
        const current = currentInterval(source, timeline, state.quarters);
        const thick = Math.max(2, Math.min(4, (height - top) / (high - low) * 0.5));
        // The notes, a short bar each.
        for (const note of notes) {
          const sounding = note.start <= state.quarters && state.quarters < note.end;
          context.fillStyle = rgba(sounding ? toneColor(Pitch.parse(note.pitch).midi % 12, palette, palette.active) : mix(palette.background, palette.foreground, 0.35));
          const x = xOf(note.start);
          const y = yOf(note.midi);
          const length = Math.max(2, xOf(note.end) - x - 1);
          context.fillRect(x, y - thick / 2, length, thick);
          drawn.push([x, y, x + length, y]);
        }
        // Notes together: a vertical between them, its interval at the foot.
        if (source.kind !== 'melodic' && timeline) {
          for (const pair of timeline.pairsIn(from, to)) {
            const x = Math.round(xOf(pair.startQuarters)) + 0.5;
            const [lowNote, highNote] = pair.evidence;
            const lit = pair === current;
            const stroke: PlotLine = [x, yOf(Pitch.parse(lowNote.pitch).midi), x, yOf(Pitch.parse(highNote.pitch).midi)];
            line(context, ...stroke, lit ? palette.active : palette.muted, 0.8, lit ? 1.5 : 1);
            drawn.push(stroke);
          }
        }
        // Moves: a stroke from each note to the next, then their names where there is room for one.
        if (source.kind !== 'harmonic' && timeline) {
          const moves = timeline.movesIn(from, to).map((move) => {
            const [a, b] = move.evidence;
            // From where the first note lets go, so a held note stays its own bar.
            const stroke: PlotLine = [xOf(Math.min(Math.max(a.offsetQuarters, a.onsetQuarters), b.onsetQuarters)), yOf(Pitch.parse(a.pitch).midi), xOf(b.onsetQuarters), yOf(Pitch.parse(b.pitch).midi)];
            return {move, stroke, lit: move === current, passed: b.onsetQuarters <= state.quarters, room: xOf(b.onsetQuarters) - xOf(a.onsetQuarters)};
          });
          for (const {stroke, lit, passed} of moves) {
            line(context, ...stroke, lit ? palette.active : passed ? palette.foreground : palette.muted, lit ? 1 : 0.7, lit ? 1.5 : 1);
            drawn.push(stroke);
          }
          // The move just made first, so it has its place and the rest keep clear of it.
          for (const {move, stroke: [x1, y1, x2, y2], lit, room} of [...moves].sort((a, b) => Number(b.lit) - Number(a.lit))) {
            if (room <= 18 && !lit) continue;
            const size = lit ? 12 : 9;
            const boxWidth = musical(move.label).length * size * 0.62 + 4;
            const boxHeight = size + 3;
            const at = (x: number, y: number): Box => ({x: x - boxWidth / 2, y: y - boxHeight / 2, width: boxWidth, height: boxHeight});
            const reach = boxHeight / 2 + 3;
            const middle = (x1 + x2) / 2;
            const upper = Math.min(y1, y2);
            const lower = Math.max(y1, y2);
            // Beside the stroke's middle, then over and under its ends. The move just made is named at its left: the playhead is at its right.
            const left = at(x1 - boxWidth / 2 - 3, (y1 + y2) / 2);
            const right = at(x2 + boxWidth / 2 + 3, (y1 + y2) / 2);
            const places = [...(lit ? [left, right] : [right, left]), at(middle, upper - reach), at(middle, lower + reach),
              at(x2 + boxWidth / 2, upper - reach), at(x2 + boxWidth / 2, lower + reach)];
            const place = places.find((box) => free(box) && clear(box));
            if (!place && !lit) continue;
            const box = place ?? places.find(free) ?? left;
            if (!place) {
              // The move just made is named whatever it stands on: a clearing under its name keeps it read.
              context.fillStyle = rgba(palette.background);
              context.fillRect(box.x, box.y, box.width, box.height);
            }
            taken.push(box);
            label(context, move.label, box.x + box.width / 2, box.y + box.height / 2, lit ? palette.foreground : palette.muted, size, palette, {weight: lit ? 600 : 400});
          }
          const now = moves.find((item) => item.lit);
          if (now) head(context, now.stroke[2], now.stroke[3], palette.active);
        }
      }
      playhead(context, xOf(state.quarters), 0, height, palette);
    },
  };
}
