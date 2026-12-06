// The drawings of `<score-chord>` (DEC-113). Each reads the same chord through
// a {@link ChordSource}; `type` only chooses the picture.

import type {CanvasStageFrame} from '@webmusic/ui/stage';
import {tonnetzDisplay, wheelDisplay} from './chord-circles';
import {chordMoment, describeReading, HeldHistory, pcOfName, setNames, type ChordSource} from './chord-model';
import {barlines, trackWindow} from './axis';
import {caption, chordSymbol, fade, label, line, MIN_TYPE} from './draw';
import {mix, rgba, toneColor} from './palette';
import type {AnalysisDisplay, DisplayState} from './types';

export const CHORD_DISPLAY_TYPES = ['name', 'track', 'wheel', 'tonnetz'] as const;
export type ChordDisplayType = typeof CHORD_DISPLAY_TYPES[number];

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
 * them, and a hairline fills as the chord's span passes.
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
      const above = height - foot - 8;
      const big = Math.max(18, Math.min(height * 0.36, room * 0.2, 88));
      const subSize = Math.max(10, big * 0.28);
      const block = big + subSize * 1.3 + 12;
      const middle = Math.max(big * 0.5, (above - block) / 2 + big * 0.5);
      const tone = toneColor(current?.root, palette, palette.active);
      if (chord) chordSymbol(context, chord.symbol, cx, middle, tone, big, palette, {maxWidth: room - 8});
      else if (current) label(context, setNames(current), cx, middle, palette.muted, big * 0.5, palette, {maxWidth: room - 8});
      else label(context, '—', cx, middle, palette.muted, big * 0.6, palette);
      // Degree and bass beneath, the bass only where the symbol does not already name it.
      const sub = [chord?.roman, chord && chord.inversion && !chord.symbol.includes('/') ? `/${chord.bass}` : ''].filter(Boolean).join('  ');
      const subY = middle + big * 0.55 + subSize * 0.75;
      if (sub) label(context, sub, cx, subY, palette.foreground, subSize, palette, {maxWidth: room - 8});
      if (side) {
        const sideSize = Math.max(12, Math.min(big * 0.4, 26));
        moment.previous.slice(-2).forEach((item, index, list) => {
          const strength = 0.4 + 0.3 * ((index + 1) / list.length);
          chordSymbol(context, item.chord!.symbol, side / 2, middle, mix(palette.background, palette.muted, strength), sideSize, palette, {maxWidth: side - 12, weight: 500});
        });
        if (moment.next?.chord) chordSymbol(context, moment.next.chord.symbol, width - side / 2, middle, mix(palette.background, palette.muted, 0.6), sideSize, palette, {maxWidth: side - 12, weight: 500});
      }
      // The span's progress: a hairline across the reading.
      const rule = Math.round(subY + subSize * 0.75 + 6) + 0.5;
      const ruleFrom = cx - Math.min(room, 360) / 2;
      const ruleTo = cx + Math.min(room, 360) / 2;
      // Left out where it would touch the pitches below.
      if (rule <= above) {
        line(context, ruleFrom, rule, ruleTo, rule, palette.line);
        if (moment.progress !== undefined) {
          context.fillStyle = rgba(palette.foreground);
          context.fillRect(ruleFrom, rule - 1, (ruleTo - ruleFrom) * moment.progress, 2);
        } else if (source.live && current) {
          context.fillStyle = rgba(palette.active, 0.25 + 0.75 * fade(state.now, state.soundingAt, 600));
          context.fillRect(ruleFrom, rule - 1, ruleTo - ruleFrom, 2);
        }
      }
      // The pitches along the foot, one cell each, as many as fit.
      const pitches = current?.pitches ?? [];
      const cell = Math.max(foot, 24);
      const fit = Math.max(0, Math.floor((width - 8) / (cell + 4)));
      const shown = pitches.length > fit ? pitches.slice(pitches.length - fit) : pitches;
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
 * across beats is one block, and the frame shows fewer quarters the narrower
 * it is. Beneath the blocks a line steps with each root's place on the
 * circle of fifths from the key's tonic (or the first chord's root), so a
 * cadence falls and a move to the dominant rises. A pointer or the arrow
 * keys move the playhead.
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
      const ruler = 14;
      const laneTop = ruler + 4;
      const rootHeight = Math.max(18, Math.min(40, (height - laneTop) * 0.3));
      const laneHeight = height - laneTop - rootHeight - 8;
      const rootTop = height - rootHeight;
      const key = source.key;
      const tonic = key ? pcOfName(key.tonic) : timeline?.readings.find((item) => item.root !== undefined)?.root;
      for (const bar of barlines(state.score, from, to)) {
        const x = Math.round(xOf(bar.at)) + 0.5;
        line(context, x, 2, x, height, palette.line);
        caption(context, String(bar.number), x + 4, ruler / 2 + 1, palette, 'left', 9);
      }
      const axis = Math.round(rootTop + rootHeight / 2) + 0.5;
      line(context, 0, axis, width, axis, palette.line, 0.7);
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
          const tone = toneColor(reading.root, palette, palette.foreground, palette.theme === 'color' ? 0.9 : 1);
          if (current) context.fillStyle = rgba(tone);
          else context.fillStyle = rgba(chord ? (palette.theme === 'color' ? toneColor(reading.root, palette, palette.foreground, 0.22) : palette.raised) : palette.background);
          context.fillRect(x1, laneTop, x2 - x1, laneHeight);
          if (!chord && !current) {
            context.strokeStyle = rgba(palette.line);
            context.lineWidth = 1;
            context.strokeRect(Math.round(x1) + 0.5, laneTop + 0.5, Math.max(0, Math.round(x2 - x1) - 1), laneHeight - 1);
          }
          const textColor = current ? palette.background : chord ? palette.foreground : palette.muted;
          const room = x2 - x1 - 8;
          const symbolSize = Math.max(11, Math.min(laneHeight * 0.4, 22));
          const centre = (x1 + x2) / 2;
          const symbolY = laneTop + laneHeight * (chord?.roman ? 0.4 : 0.5);
          const drawn = chord ? chordSymbol(context, chord.symbol, centre, symbolY, textColor, symbolSize, palette, {maxWidth: room})
            : label(context, setNames(reading), centre, symbolY, textColor, symbolSize * 0.62, palette, {maxWidth: room});
          if (drawn && chord?.roman) label(context, chord.roman, centre, laneTop + laneHeight * 0.76, current ? palette.background : palette.muted, Math.min(laneHeight * 0.22, 12), palette, {maxWidth: room});
          // The root's place round the circle of fifths.
          if (reading.root !== undefined && tonic !== undefined) {
            const steps = fifthsFrom(tonic, reading.root);
            const y = Math.round(rootTop + rootHeight / 2 - (steps / 6) * (rootHeight / 2 - 2)) + 0.5;
            if (previousY !== undefined) line(context, x1 - 1, previousY, x1 - 1, y, palette.muted, 0.8);
            line(context, x1 - 1, y, x2 + 1, y, current ? palette.active : palette.foreground, 1, current ? 3 : 1.5);
            previousY = y;
          }
        }
      } else if (source.live) {
        const reading = chordMoment(source, state, new HeldHistory()).current;
        if (reading?.chord) chordSymbol(context, reading.chord.symbol, width / 2, laneTop + laneHeight / 2, palette.foreground, Math.min(laneHeight * 0.5, 28), palette, {maxWidth: width - 16});
      }
      const px = Math.round(xOf(state.quarters)) + 0.5;
      line(context, px, 0, px, height, palette.playhead, 1, 1.5);
    },
  };
}
