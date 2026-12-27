// The drawings of `<score-rhythm>` (DEC-113): where the written attacks of a
// score fall against its beats and their divisions.

import type {CanvasStageFrame, PlotLine} from '@webmusic/ui/stage';
import type {Score} from '../../core';
import type {RhythmBeat, RhythmInspection, RhythmOnset} from '../core';
import {upperBound} from '../core/display-timeline';
import {caption, drawReading, figureAndReading, grid, head, label, line, playhead, polar, ring, shade, spanBlock, square} from './draw';
import {mix, rgba} from './palette';
import type {AnalysisDisplay, DisplayState} from './types';

/** The ways a measure’s rhythm can be drawn: a necklace, a grid and a radar. */
export const RHYTHM_DISPLAY_TYPES = ['necklace', 'grid', 'radar'] as const;
/** One of `RHYTHM_DISPLAY_TYPES`. */
export type RhythmDisplayType = typeof RHYTHM_DISPLAY_TYPES[number];

/** One bar: its beats, the divisions between them and the attacks inside it. */
export interface RhythmBar {
  readonly measure: number;
  readonly start: number;
  readonly end: number;
  readonly beats: readonly RhythmBeat[];
  /** Division positions inside the bar, on the quarter axis, beats included. */
  readonly divisions: readonly number[];
  readonly onsets: readonly RhythmOnset[];
}

/** One attack as the radar plots it: where in its beat it falls, and how long until the next in its line. */
export interface RadarPoint {
  readonly at: number;
  /** The next attack in the same part and voice, when the time to it is known. */
  readonly next: number;
  /** Position inside the beat, 0 up to 1. */
  readonly subbeat: number;
  /** Time to the next attack, in beats. */
  readonly ioi: number;
  readonly lane: string;
  readonly accent: boolean;
}

/** A rhythm inspection cut into bars, for frames. */
export class RhythmTimeline {
  readonly bars: readonly RhythmBar[];
  /** Parts with attacks, in score order. */
  readonly parts: readonly string[];
  /** Part and voice pairs with attacks, `part/voice`, in score order: one line of attacks each. */
  readonly lanes: readonly string[];
  /** Every beat, by position. */
  readonly beats: readonly RhythmBeat[];
  /** Each attack with the time to the next in its line, by when that next attack comes. */
  readonly points: readonly RadarPoint[];

  constructor(inspection: RhythmInspection) {
    const byMeasure = new Map<number, {beats: RhythmBeat[]; divisions: number[]; onsets: RhythmOnset[]}>();
    const entry = (measure: number) => {
      let found = byMeasure.get(measure);
      if (!found) byMeasure.set(measure, found = {beats: [], divisions: [], onsets: []});
      return found;
    };
    for (const beat of inspection.beats) entry(beat.measure).beats.push(beat);
    const beatsByStart = [...inspection.beats].sort((a, b) => a.atQuarters - b.atQuarters);
    for (const division of inspection.subdivisions) {
      const beat = beatsByStart[upperBound(beatsByStart, division.beatAtQuarters, (item) => item.atQuarters) - 1];
      if (beat) entry(beat.measure).divisions.push(division.atQuarters);
    }
    const parts: string[] = [];
    for (const onset of inspection.onsets) {
      entry(onset.measure).onsets.push(onset);
      if (!parts.includes(onset.partId)) parts.push(onset.partId);
    }
    this.parts = parts;
    this.beats = beatsByStart;
    const byLane = new Map<string, RhythmOnset[]>();
    for (const onset of [...inspection.onsets].sort((a, b) => a.atQuarters - b.atQuarters)) {
      const lane = `${onset.partId}/${onset.voiceId}`;
      let list = byLane.get(lane);
      if (!list) byLane.set(lane, list = []);
      list.push(onset);
    }
    this.lanes = [...byLane.keys()];
    const points: RadarPoint[] = [];
    for (const [lane, onsets] of byLane) {
      for (let index = 0; index + 1 < onsets.length; index += 1) {
        const onset = onsets[index]!;
        const next = onsets[index + 1]!.atQuarters;
        const beat = this.beatAt(onset.atQuarters);
        const length = beat?.beatLengthQuarters ?? 1;
        points.push({at: onset.atQuarters, next, subbeat: onset.subbeat, ioi: (next - onset.atQuarters) / length, lane,
          accent: onset.authoredAccent || onset.syncopationCue});
      }
    }
    this.points = points.sort((a, b) => a.next - b.next || a.at - b.at);
    this.bars = [...byMeasure.entries()].filter(([, bar]) => bar.beats.length > 0).map(([measure, bar]) => {
      const beats = bar.beats.sort((a, b) => a.atQuarters - b.atQuarters);
      const last = beats[beats.length - 1]!;
      return {measure, start: beats[0]!.atQuarters, end: last.atQuarters + last.beatLengthQuarters, beats,
        divisions: [...new Set([...beats.map((beat) => beat.atQuarters), ...bar.divisions])].sort((a, b) => a - b),
        onsets: bar.onsets.sort((a, b) => a.atQuarters - b.atQuarters)};
    }).sort((a, b) => a.start - b.start);
  }

  /** The index of the bar holding `quarters`, or the last before it; -1 before the first. */
  barIndexAt(quarters: number): number {
    return upperBound(this.bars, quarters, (bar) => bar.start) - 1;
  }

  /** The beat holding `quarters`, or the last before it. */
  beatAt(quarters: number): RhythmBeat | undefined {
    return this.beats[upperBound(this.beats, quarters, (beat) => beat.atQuarters) - 1];
  }

  /** How many radar points are known by `quarters`: those whose next attack has come. */
  knownBy(quarters: number): number {
    return upperBound(this.points, quarters, (point) => point.next);
  }
}

/** Where a rhythm display reads its measures and attacks. `createRhythmSource` returns it. */
export interface RhythmSource {
  timeline(state: DisplayState): RhythmTimeline | undefined;
}

/** The display that draws the rhythm of `source` as `type`. */
export function createRhythmDisplay(type: RhythmDisplayType, source: RhythmSource): AnalysisDisplay {
  switch (type) {
    case 'grid':
      return gridDisplay(source);
    case 'radar':
      return radarDisplay(source);
    case 'necklace':
    default:
      return necklaceDisplay(source);
  }
}

/** `3 · 2`: bar and beat of a position. */
function position(bar: RhythmBar, quarters: number): string {
  const beat = bar.beats[Math.max(0, upperBound(bar.beats, quarters, (item) => item.atQuarters) - 1)];
  return `${bar.measure} · ${beat?.beat ?? 1}`;
}

/**
 * `necklace`: the bar under the playhead as a circle, its downbeat at the
 * top and its beats and divisions marked round the rim. Each part is a ring
 * and its attacks are beads joined into a shape; attacks already struck are
 * filled, those still to come are outlined, and the previous bar's shape
 * stays faintly behind for comparison. A hand sweeps with the playhead.
 */
function necklaceDisplay(source: RhythmSource): AnalysisDisplay {
  return {
    label: 'Rhythm necklace',
    aspect: 1.6,
    minHeight: 180,
    describe(state) {
      const timeline = source.timeline(state);
      const bar = timeline?.bars[timeline.barIndexAt(state.quarters)];
      if (!bar) return '';
      return `bar ${bar.measure}, ${bar.onsets.length} attacks, ${bar.beats.length} beats`;
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const index = timeline ? timeline.barIndexAt(state.quarters) : -1;
      const bar = timeline?.bars[index];
      const previous = timeline?.bars[index - 1];
      const {figure, reading: box, side} = figureAndReading(width, height, {reading: 180});
      const outer = figure.width / 2 - 1;
      const cx = figure.x + figure.width / 2;
      const cy = figure.y + figure.height / 2;
      // The rim holds the beats' marks and the hand's square.
      const rim = Math.min(14, Math.max(5, outer * 0.25)), marks = rim / 14;
      const radius = Math.max(0, outer - rim);
      const parts = timeline?.parts.length ? timeline.parts.slice(0, 4) : ['-'];
      const ringOf = (partId: string) => {
        const at = Math.max(0, parts.indexOf(partId));
        return radius * (1 - at * (0.5 / Math.max(1, parts.length)));
      };
      for (const partId of parts) ring(context, cx, cy, ringOf(partId), palette.line);
      if (!bar) {
        for (let tick = 0; tick < 4; tick += 1) {
          const [x, y] = polar(cx, cy, radius, tick / 4);
          square(context, x, y, 6, palette.line, true);
        }
        return;
      }
      const length = Math.max(1e-9, bar.end - bar.start);
      const turn = (at: number, of: RhythmBar) => (at - of.start) / Math.max(1e-9, of.end - of.start);
      // Divisions and beats round the outer rim; the downbeat longest.
      for (const at of bar.divisions) {
        const beat = bar.beats.find((item) => Math.abs(item.atQuarters - at) < 1e-9);
        const [x1, y1] = polar(cx, cy, radius + 2 * marks, turn(at, bar));
        const [x2, y2] = polar(cx, cy, radius + (beat ? (beat.metricAccent ? 12 : 8) : 4) * marks, turn(at, bar));
        line(context, x1, y1, x2, y2, beat ? palette.foreground : palette.muted, 1, beat?.metricAccent ? 2 : 1);
      }
      // Each part's shape: the previous bar faintly, then this bar's.
      const shape = (of: RhythmBar, partId: string) => of.onsets.filter((onset) => onset.partId === partId)
        .map((onset) => polar(cx, cy, ringOf(partId), turn(onset.atQuarters, of)));
      for (const partId of parts) {
        if (previous) polygon(context, shape(previous, partId), palette.line, undefined);
        polygon(context, shape(bar, partId), palette.muted, shade(palette));
      }
      // Beads: struck filled, to come outlined; offbeat accents squared larger.
      const bead = Math.max(3, Math.min(Math.max(5, outer * 0.06), radius * 0.2));
      for (const onset of bar.onsets) {
        if (!parts.includes(onset.partId)) continue;
        const [x, y] = polar(cx, cy, ringOf(onset.partId), turn(onset.atQuarters, bar));
        const struck = onset.atQuarters <= state.quarters;
        const size = onset.syncopationCue || onset.authoredAccent ? bead * 1.4 : bead;
        const fresh = struck && state.quarters - onset.atQuarters < 0.25;
        square(context, x, y, size, fresh ? palette.active : struck ? palette.foreground : palette.background, true);
        square(context, x, y, size, struck ? palette.foreground : palette.muted, false);
      }
      // The hand.
      const [hx, hy] = polar(cx, cy, radius + 4 * marks, (state.quarters - bar.start) / length);
      line(context, cx, cy, hx, hy, palette.playhead);
      head(context, hx, hy, palette.playhead);
      // Bar and beat beside it, or above it in a narrow frame.
      const meter = bar.beats[0]!.meter;
      drawReading(context, palette, box, {primary: position(bar, state.quarters), caption: `${meter.numerator}/${meter.denominator}`}, side);
    },
  };
}

function polygon(context: CanvasRenderingContext2D, points: readonly [number, number][], stroke: readonly [number, number, number], fill: string | undefined): void {
  if (points.length < 2) return;
  context.beginPath();
  context.moveTo(points[0]![0], points[0]![1]);
  for (const [x, y] of points.slice(1)) context.lineTo(x, y);
  if (points.length > 2) context.closePath();
  if (fill && points.length > 2) {
    context.fillStyle = fill;
    context.fill();
  }
  context.strokeStyle = rgba(stroke);
  context.lineWidth = 1;
  context.stroke();
}

/** A line's short name: its voice, with the part's first letters when there are several parts. */
function laneName(lane: string, score: Score | undefined, parts: number): string {
  const [partId, voiceId] = lane.split('/');
  // An imported voice ID often carries its part (`P1-2`): its trailing number names it.
  const digits = /(\d+)$/.exec(voiceId ?? '')?.[1];
  const voice = digits !== undefined ? `v${digits}` : (voiceId ?? '').slice(0, 3);
  if (parts < 2) return voice;
  const name = score?.parts.find((part) => String(part.id) === partId)?.name ?? partId ?? '';
  return `${name.slice(0, 3)} ${voice}`;
}

/** How many lines the grid draws at most; the rest are left out. */
const GRID_LANES = 6;

/**
 * `grid`: a step sequencer's view of the score, the bar under the playhead
 * and the next one in columns of beats and their divisions, a row for each
 * part and voice. An attack is a faint cell with a line over it, from where
 * it is struck to the end of its division or the next attack, so a triplet
 * stands off the columns it falls between; it is muted until it is struck and
 * filled as it is, and an accented or syncopated one carries a square. The
 * column under the playhead is raised. A pointer or the arrow
 * keys seek.
 */
function gridDisplay(source: RhythmSource): AnalysisDisplay {
  /** The bar under the playhead, and the next while the frame is wide enough for two. */
  const bounds = (timeline: RhythmTimeline, quarters: number, width: number) => {
    const index = Math.max(0, timeline.barIndexAt(quarters));
    const shown = timeline.bars.slice(index, index + (width >= 440 ? 2 : 1));
    return {shown, from: shown[0]?.start ?? 0, to: shown[shown.length - 1]?.end ?? 0};
  };
  const laneWidth = (width: number) => Math.min(40, Math.max(28, width * 0.08));
  return {
    label: 'Rhythm grid',
    aspect: 3.2,
    minHeight: 120,
    seeks: true,
    describe(state) {
      const timeline = source.timeline(state);
      const bar = timeline?.bars[timeline.barIndexAt(state.quarters)];
      if (!timeline || !bar) return '';
      const beat = timeline.beatAt(state.quarters);
      return `bar ${bar.measure}, beat ${beat?.beat ?? 1}, ${timeline.lanes.length} lines`;
    },
    hit(x, _y, frame, state) {
      const timeline = source.timeline(state);
      if (!timeline) return undefined;
      const {from, to} = bounds(timeline, state.quarters, frame.width);
      const left = laneWidth(frame.width);
      if (!(to > from) || x < left) return undefined;
      return from + ((x - left) / Math.max(1, frame.width - left)) * (to - from);
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const left = laneWidth(width);
      const ruler = Math.max(12, height * 0.12);
      if (!timeline || !timeline.bars.length) {
        grid(context, [[left, ruler, width, ruler]], palette);
        return;
      }
      const {shown, from, to} = bounds(timeline, state.quarters, width);
      // As many lines as have rows of at least 14 pixels, up to six.
      const lanes = timeline.lanes.slice(0, Math.max(1, Math.min(GRID_LANES, Math.floor((height - ruler) / 14))));
      const rowHeight = (height - ruler) / Math.max(1, lanes.length);
      const xOf = (quarters: number) => left + ((quarters - from) / Math.max(1e-9, to - from)) * (width - left);
      // The cells: each division to the next.
      const cells = shown.flatMap((bar) => bar.divisions.map((at, index) => ({at, end: bar.divisions[index + 1] ?? bar.end, bar})));
      const playing = cells.find((cell) => state.quarters >= cell.at && state.quarters < cell.end);
      if (playing) {
        context.fillStyle = rgba(palette.raised);
        context.fillRect(xOf(playing.at), ruler, xOf(playing.end) - xOf(playing.at), height - ruler);
      }
      // Columns and rows as dots: divisions, the beats darker, barlines in ink, and the lines between the rows.
      const columns = {bar: [] as PlotLine[], beat: [] as PlotLine[], division: [] as PlotLine[]};
      for (const cell of cells) {
        const beat = cell.bar.beats.find((item) => Math.abs(item.atQuarters - cell.at) < 1e-9);
        const x = xOf(cell.at);
        const downbeat = Math.abs(cell.bar.start - cell.at) < 1e-9;
        columns[downbeat ? 'bar' : beat ? 'beat' : 'division'].push([x, downbeat ? 0 : ruler, x, height]);
        if (downbeat) caption(context, String(cell.bar.measure), x + 5, ruler / 2, palette, 'left', Math.min(10, ruler * 0.7));
        else if (beat) label(context, String(beat.beat), x + 5, ruler / 2, palette.muted, Math.min(9, ruler * 0.6), palette, {align: 'left'});
      }
      grid(context, [...columns.division, ...lanes.map((_, row) => [0, ruler + row * rowHeight, width, ruler + row * rowHeight] as const)], palette);
      grid(context, columns.beat, palette, palette.muted);
      grid(context, columns.bar, palette, palette.foreground);
      // Rows: the lines' names, then their attacks.
      lanes.forEach((lane, row) => {
        label(context, laneName(lane, state.score, timeline.parts.length), left / 2, ruler + (row + 0.5) * rowHeight, palette.muted, Math.min(10, rowHeight * 0.5), palette, {maxWidth: left - 4});
      });
      for (const bar of shown) {
        for (const onset of bar.onsets) {
          const row = lanes.indexOf(`${onset.partId}/${onset.voiceId}`);
          if (row < 0) continue;
          const cell = cells.find((item) => onset.atQuarters >= item.at - 1e-9 && onset.atQuarters < item.end - 1e-9);
          if (!cell) continue;
          const y = ruler + row * rowHeight;
          const struck = onset.atQuarters <= state.quarters;
          const fresh = struck && state.quarters - onset.atQuarters < 0.25;
          const inset = Math.max(1, Math.min(4, rowHeight * 0.14));
          // From where it is struck to the end of its division, or to the line's next attack when that comes sooner.
          const next = bar.onsets.find((item) => item.partId === onset.partId && item.voiceId === onset.voiceId && item.atQuarters > onset.atQuarters + 1e-6);
          const x1 = xOf(onset.atQuarters) + 1.5;
          const x2 = xOf(Math.min(cell.end, next?.atQuarters ?? cell.end)) - 1.5;
          const box = {x: x1, y: y + inset, width: Math.max(2, x2 - x1), height: rowHeight - inset * 2};
          spanBlock(context, box, palette, {now: fresh, color: struck ? palette.foreground : palette.muted});
          if (onset.authoredAccent || onset.syncopationCue) {
            const mark = Math.min(5, box.width);
            square(context, box.x + box.width / 2, y + rowHeight / 2, mark, fresh ? palette.background : struck ? palette.foreground : palette.muted, true);
          }
        }
      }
      if (state.quarters >= from && state.quarters <= to) playhead(context, xOf(state.quarters), 0, height, palette);
    },
  };
}

/** The radar's rings, in beats between attacks: a sixteenth of a 4/4 beat out to four beats. */
const RADAR_RINGS = [0.25, 0.5, 1, 2, 4];
const RADAR_MIN = 0.125;
const RADAR_MAX = 4;

/** A number of beats as a short fraction: `1/3`, `1 1/2`, `2`. */
export function beatsText(value: number): string {
  const whole = Math.floor(value + 1e-6);
  const rest = value - whole;
  const fractions: [number, string][] = [[0, ''], [1 / 4, '1/4'], [1 / 3, '1/3'], [1 / 2, '1/2'], [2 / 3, '2/3'], [3 / 4, '3/4'], [1 / 6, '1/6'], [1 / 8, '1/8'], [5 / 6, '5/6']];
  const near = fractions.find(([fraction]) => Math.abs(fraction - rest) < 0.02);
  if (!near) return value.toFixed(2);
  if (!near[1]) return String(whole);
  return whole ? `${whole} ${near[1]}` : near[1];
}

/**
 * `radar`: Benadon's rhythm plot. Every attack is a dot whose angle is where
 * it falls inside its beat, the beat itself at the top, and whose distance
 * from the centre is the time to the next attack in its line, on a log scale
 * from an eighth of a beat to four beats. Straight eighths gather at two
 * points, triplets at three, and a swung or rubato passage smears between
 * them. Dots appear once the next attack has come, the last bar's darkest.
 */
function radarDisplay(source: RhythmSource): AnalysisDisplay {
  return {
    label: 'Rhythm radar',
    aspect: 1.6,
    minHeight: 180,
    describe(state) {
      const timeline = source.timeline(state);
      const count = timeline ? timeline.knownBy(state.quarters) : 0;
      const latest = timeline?.points[count - 1];
      return latest ? `latest attack at beat + ${beatsText(latest.subbeat) || '0'}, next after ${beatsText(latest.ioi)} beat` : '';
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const {figure, reading: box, side} = figureAndReading(width, height, {reading: 180});
      const outer = figure.width / 2 - 1;
      const cx = figure.x + figure.width / 2;
      const cy = figure.y + figure.height / 2;
      const radius = outer - 2;
      const distance = (ioi: number) => {
        const clamped = Math.max(RADAR_MIN, Math.min(RADAR_MAX, ioi));
        return radius * (Math.log(clamped / RADAR_MIN) / Math.log(RADAR_MAX / RADAR_MIN));
      };
      // Ring names along the diagonal: every other one where they would crowd, the outermost alone in a small plot, none in a smaller.
      const spacing = radius / (RADAR_RINGS.length - 0.5);
      const named = (index: number) => spacing >= 14 || (radius >= 32 ? index % 2 === 0 : radius >= 20 && index === RADAR_RINGS.length - 1);
      RADAR_RINGS.forEach((value, index) => {
        // One beat, the pulse itself, darker than the rest.
        ring(context, cx, cy, distance(value), value === 1 ? palette.muted : palette.line);
        if (named(index)) {
          const [x, y] = polar(cx, cy, distance(value), 1 / 8);
          label(context, beatsText(value), x + 3, y - 5, palette.muted, 9, palette, {align: 'left'});
        }
      });
      const spoke = (turn: number): PlotLine => [cx, cy, ...polar(cx, cy, radius, turn)];
      grid(context, [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4].map(spoke), palette);
      grid(context, [spoke(0)], palette, palette.muted);
      if (!timeline) return;
      const count = timeline.knownBy(state.quarters);
      const bar = timeline.bars[timeline.barIndexAt(state.quarters)];
      const recentFrom = bar ? bar.start - (bar.end - bar.start) : -Infinity;
      const dot = Math.max(3, outer * 0.035);
      for (let index = 0; index < count; index += 1) {
        const point = timeline.points[index]!;
        const [x, y] = polar(cx, cy, distance(point.ioi), point.subbeat);
        const recent = point.next >= recentFrom;
        square(context, x, y, recent ? dot * 1.3 : dot, recent ? palette.foreground : mix(palette.background, palette.foreground, 0.22), true);
      }
      const latest = timeline.points[count - 1];
      if (latest) {
        const [x, y] = polar(cx, cy, distance(latest.ioi), latest.subbeat);
        square(context, x, y, dot * 3, palette.active, false);
        square(context, x, y, dot * 1.6, palette.active, true);
      }
      if (latest) drawReading(context, palette, box, {primary: `${beatsText(latest.ioi)} beat`, caption: `at beat + ${beatsText(latest.subbeat) || '0'}`}, side);
    },
  };
}
