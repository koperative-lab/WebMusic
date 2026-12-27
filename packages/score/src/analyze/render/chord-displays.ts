// The drawings of `<score-chord>` (DEC-113). Each reads the same chord through
// a {@link ChordSource}; `type` only chooses the picture.

import type {CanvasStageFrame} from '@webmusic/ui/stage';
import {tonnetzDisplay, wheelDisplay} from './chord-circles';
import {chordMoment, describeReading, HeldHistory, pcOfName, setNames, type ChordSource} from './chord-model';
import {barlines, trackWindow} from './axis';
import {caption, chordSymbol, fade, grid, head, label, line, MIN_TYPE, playhead, spanBlock} from './draw';
import {mix, rgba, toneColor} from './palette';
import type {AnalysisDisplay, DisplayState} from './types';

/** The ways a chord can be drawn: its name, a track of chords, the wheel of keys and the Tonnetz. */
export const CHORD_DISPLAY_TYPES = ['name', 'track', 'wheel', 'tonnetz'] as const;
/** One of `CHORD_DISPLAY_TYPES`. */
export type ChordDisplayType = typeof CHORD_DISPLAY_TYPES[number];

/** The display that draws the chords of `source` as `type`. */
export function createChordDisplay(type: ChordDisplayType, source: ChordSource): AnalysisDisplay {
  switch (type) {
    case 'track':
      return trackDisplay(source);
    case 'wheel':
      return wheelDisplay(source);
    case 'tonnetz':
      return tonnetzDisplay(source);
    case 'name':
    default:
      return nameDisplay(source);
  }
}

/**
 * `name`: the chord as a tuner shows a note. Its symbol fills the middle, set
 * as a lead sheet sets it, its degree beneath and its pitches along the foot;
 * the chords either side stand muted at the edges while there is room for
 * them, and a line with a square at its end grows as the chord's span passes.
 * A low frame leaves the pitches out, and a lower one sets the degree beside
 * the symbol.
 */
function nameDisplay(source: ChordSource): AnalysisDisplay {
  const history = new HeldHistory();
  return {
    label: 'Chord name',
    aspect: 2.6,
    minHeight: 120,
    describe: (state) => !source.live && !state.score ? '' : describeReading(chordMoment(source, state, history).current),
    animating: () => false,
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const moment = chordMoment(source, state, history);
      const current = moment.current;
      const chord = current?.chord;
      // Neighbours only where they leave the chord its room.
      const side = width >= 320 ? Math.min(width * 0.22, 150) : 0;
      const room = width - side * 2;
      const cx = width / 2;
      // One block — symbol, degree, progress — centred in the room above the pitches.
      const foot = Math.max(16, Math.min(26, height * 0.17));
      const big = Math.max(18, Math.min(height * 0.36, room * 0.2, 88));
      const subSize = Math.max(10, big * 0.28);
      const least = big * 1.05 + subSize * 1.25;
      const footed = height - foot - 4 >= least;
      const above = footed ? height - foot - 8 : height;
      const beside = above + 4 < least;
      const block = big + subSize * 1.3 + 12;
      const middle = beside ? height / 2 : Math.max(big * 0.5, (above - block) / 2 + big * 0.5);
      const tone = toneColor(current?.root, palette, palette.active);
      let symbolWidth = 0;
      if (chord) symbolWidth = chordSymbol(context, chord.symbol, cx, middle, tone, big, palette, {maxWidth: room - 8});
      else if (current) label(context, setNames(current), cx, middle, palette.muted, big * 0.5, palette, {maxWidth: room - 8});
      else label(context, '—', cx, middle, palette.muted, big * 0.6, palette);
      // Degree and bass beneath, the bass only where the symbol does not already name it.
      const sub = [chord?.roman, chord && chord.inversion && !chord.symbol.includes('/') ? `/${chord.bass}` : ''].filter(Boolean).join('  ');
      const subY = middle + big * 0.55 + subSize * 0.75;
      if (sub && beside) label(context, sub, cx + symbolWidth / 2 + 8, middle, palette.foreground, subSize, palette, {align: 'left', maxWidth: (room - symbolWidth) / 2 - 12});
      else if (sub) label(context, sub, cx, subY, palette.foreground, subSize, palette, {maxWidth: room - 8});
      if (side) {
        const sideSize = Math.max(12, Math.min(big * 0.4, 26));
        const before = moment.previous[moment.previous.length - 1];
        if (before?.chord) chordSymbol(context, before.chord.symbol, side / 2, middle, mix(palette.background, palette.muted, 0.6), sideSize, palette, {maxWidth: side - 12, weight: 500});
        if (moment.next?.chord) chordSymbol(context, moment.next.chord.symbol, width - side / 2, middle, mix(palette.background, palette.muted, 0.6), sideSize, palette, {maxWidth: side - 12, weight: 500});
      }
      // The span's progress: a hairline across the reading.
      const rule = Math.round(subY + subSize * 0.75 + 6) + 0.5;
      const ruleFrom = cx - Math.min(room, 360) / 2;
      const ruleTo = cx + Math.min(room, 360) / 2;
      // Left out where it would touch the pitches below, or the foot of the frame.
      if (rule <= (footed ? above : height - 3)) {
        line(context, ruleFrom, rule, ruleTo, rule, palette.line);
        if (moment.progress !== undefined) {
          context.fillStyle = rgba(palette.foreground);
          const reached = ruleFrom + (ruleTo - ruleFrom) * moment.progress;
          context.fillRect(ruleFrom, rule - 1, reached - ruleFrom, 2);
          head(context, reached, rule, palette.foreground);
        } else if (source.live && current) {
          context.fillStyle = rgba(palette.active, 0.25 + 0.75 * fade(state.now, state.soundingAt, 600));
          context.fillRect(ruleFrom, rule - 1, ruleTo - ruleFrom, 2);
        }
      }
      // The pitches along the foot, one cell each, as many as fit.
      const pitches = current?.pitches ?? [];
      const cell = Math.max(foot, 24);
      const fit = Math.max(0, Math.floor((width - 8) / (cell + 4)));
      const shown = !footed ? [] : pitches.length > fit ? pitches.slice(pitches.length - fit) : pitches;
      const y = height - foot / 2 - 2;
      const start = cx - (shown.length * (cell + 4) - 4) / 2;
      shown.forEach((pitch, index) => {
        const x = start + index * (cell + 4);
        context.fillStyle = rgba(palette.theme === 'color' ? toneColor(pcOfName(pitch), palette, palette.line, 0.4) : palette.raised);
        context.fillRect(x, y - foot / 2, cell, foot);
        label(context, pitch, x + cell / 2, y, palette.foreground, Math.max(MIN_TYPE + 1, foot * 0.5), palette, {maxWidth: cell - 4});
      });
    },
  };
}

/** A root's step round the circle of fifths from a tonic: V is +1, IV is -1, -5..+6. */
export function fifthsFrom(tonic: number, pc: number): number {
  const steps = ((((pc - tonic) * 7) % 12) + 12) % 12;
  return steps > 6 ? steps - 12 : steps;
}

/**
 * `track`: the chords as blocks along a scrolling timeline, as a lead sheet
 * reads, with barlines and the playhead a third of the way in; a chord held
 * across beats is one block, faint with a line over it and filled while it
 * sounds, and the frame shows fewer quarters the narrower it is. Beneath the
 * blocks a line steps with each root's place on the
 * circle of fifths from the key's tonic (or the first chord's root), so a
 * cadence falls and a move to the dominant rises. A pointer or the arrow
 * keys move the playhead. A low frame leaves out the degrees, then that line,
 * then the bar numbers, and keeps the chords.
 */
function trackDisplay(source: ChordSource): AnalysisDisplay {
  return {
    label: 'Chord track',
    aspect: 4,
    minHeight: 120,
    seeks: true,
    describe: (state) => source.live ? describeReading(chordMoment(source, state, new HeldHistory()).current)
      : state.score ? describeReading(source.timeline(state)?.at(state.quarters).current) : '',
    hit(x, _y, frame, state) {
      if (!state.score || source.live) return undefined;
      const {from, span} = trackWindow(state.quarters, frame.width);
      return from + (x / Math.max(1, frame.width)) * span;
    },
    paint(frame: CanvasStageFrame, state: DisplayState): void {
      const {context, width, height} = frame;
      const palette = state.palette;
      const timeline = source.timeline(state);
      const {from, to, span} = trackWindow(state.quarters, width);
      const xOf = (quarters: number) => ((quarters - from) / span) * width;
      const ruler = height >= 36 ? 14 : 0;
      // Without its numbers the lane stands under the playhead's square.
      const laneTop = ruler ? ruler + 4 : 7;
      const roots = height >= 60;
      const rootHeight = roots ? Math.max(18, Math.min(40, (height - laneTop) * 0.3)) : 0;
      const laneHeight = Math.max(0, height - laneTop - (roots ? rootHeight + 8 : 1));
      // Two lines of type need this much of a block.
      const degrees = laneHeight >= 30;
      const rootTop = height - rootHeight;
      const key = source.key;
      const tonic = key ? pcOfName(key.tonic) : timeline?.readings.find((item) => item.root !== undefined)?.root;
      const axis = rootTop + rootHeight / 2;
      const bars = barlines(state.score, from, to);
      grid(context, [...bars.map((bar) => [xOf(bar.at), 2, xOf(bar.at), height] as const), ...(roots ? [[0, axis, width, axis] as const] : [])], palette);
      if (ruler) for (const bar of bars) caption(context, String(bar.number), xOf(bar.at) + 5, ruler / 2 + 1, palette, 'left', 9);
      if (timeline) {
        const first = Math.max(0, timeline.at(from).index);
        let previousY: number | undefined;
        for (let index = first; index < timeline.readings.length; index += 1) {
          const reading = timeline.readings[index]!;
          const start = reading.startQuarters!;
          // One block for a chord held across beats: the spans that follow with its name join it.
          let end = reading.endQuarters!;
          while (reading.chord && index + 1 < timeline.readings.length) {
            const following = timeline.readings[index + 1]!;
            if (following.chord?.symbol !== reading.chord.symbol || Math.abs(following.startQuarters! - end) > 1e-9) break;
            end = following.endQuarters!;
            index += 1;
          }
          if (start > to) break;
          if (end < from) continue;
          const x1 = Math.max(0, xOf(start)) + 1;
          const x2 = Math.min(width, xOf(end)) - 1;
          if (x2 - x1 < 1) continue;
          const current = state.quarters >= start && state.quarters < end;
          const chord = reading.chord;
          spanBlock(context, {x: x1, y: laneTop, width: x2 - x1, height: laneHeight}, palette, {now: current, pc: reading.root, color: chord ? palette.foreground : palette.muted});
          const textColor = current ? palette.background : chord ? palette.foreground : palette.muted;
          const room = x2 - x1 - 8;
          const symbolSize = Math.max(11, Math.min(laneHeight * 0.4, 22));
          const centre = (x1 + x2) / 2;
          const symbolY = laneTop + laneHeight * (chord?.roman && degrees ? 0.4 : 0.5);
          const drawn = chord ? chordSymbol(context, chord.symbol, centre, symbolY, textColor, symbolSize, palette, {maxWidth: room})
            : label(context, setNames(reading), centre, symbolY, textColor, symbolSize * 0.62, palette, {maxWidth: room});
          if (drawn && degrees && chord?.roman) label(context, chord.roman, centre, laneTop + laneHeight * 0.76, current ? palette.background : palette.muted, Math.min(laneHeight * 0.22, 12), palette, {maxWidth: room});
          // The root's place round the circle of fifths.
          if (roots && reading.root !== undefined && tonic !== undefined) {
            const steps = fifthsFrom(tonic, reading.root);
            const y = Math.round(rootTop + rootHeight / 2 - (steps / 6) * (rootHeight / 2 - 2)) + 0.5;
            if (previousY !== undefined) line(context, x1 - 1, previousY, x1 - 1, y, palette.muted, 0.8);
            line(context, x1 - 1, y, x2 + 1, y, current ? palette.active : palette.foreground, 1, current ? 2 : 1.5);
            if (current) head(context, Math.min(x2, Math.max(x1, xOf(state.quarters))), y, palette.active);
            previousY = y;
          }
        }
      } else if (source.live) {
        const reading = chordMoment(source, state, new HeldHistory()).current;
        if (reading?.chord) chordSymbol(context, reading.chord.symbol, width / 2, laneTop + laneHeight / 2, palette.foreground, Math.min(laneHeight * 0.5, 28), palette, {maxWidth: width - 16});
      }
      playhead(context, xOf(state.quarters), 0, height, palette);
    },
  };
}
