// What <audio-transient> draws (DEC-166): `timeline`, the recent attack
// strength as columns with the hits marked and the threshold dashed across,
// and `readout`, the strength, the hits with a lamp that lights on each, and
// the last interval between hits.

import {paintColumns, paintReadouts} from '../../../render/draw';
import type {AnalyzeDisplay, AnalyzeDisplaySpec} from './display-element';

export interface TransientAnalyzerSample {
  strength: number;
  hit: boolean;
}

export interface TransientDisplayState {
  sample?: TransientAnalyzerSample;
  /** Oldest first. */
  history: readonly TransientAnalyzerSample[];
  threshold: number;
  hitCount: number;
  lastIntervalMs?: number;
}

/** The types `<audio-transient>` draws, the first the default. */
export const TRANSIENT_TYPES = ['timeline', 'readout'] as const;
export type TransientDisplayType = typeof TRANSIENT_TYPES[number];

const COLUMNS = 64;
/** How many of the latest samples keep the hit lamp lit, so a hit at 50 ms frames is seen. */
const LAMP_SAMPLES = 3;

const percent = (value: number): string => String(Math.round(Math.max(0, Math.min(1, value)) * 100));

function describe(state: TransientDisplayState): string {
  if (!state.sample) return 'no live input';
  return `strength ${percent(state.sample.strength)}%, threshold ${percent(state.threshold)}%, ${state.hitCount} hits` +
    `${state.lastIntervalMs === undefined ? '' : `, last interval ${Math.round(state.lastIntervalMs)} ms`}`;
}

export const TRANSIENT_DISPLAYS: Record<TransientDisplayType, AnalyzeDisplay<TransientDisplayState>> = {
  timeline: {
    label: 'Attack timeline',
    aspect: 3,
    describe,
    paint(frame, state, palette) {
      const recent = state.history.slice(-COLUMNS);
      paintColumns(frame, {
        columns: COLUMNS,
        values: recent.map((sample) => Math.max(0, Math.min(1, sample.strength))),
        marks: recent.map((sample) => sample.hit),
        markColor: palette.theme === 'color' ? palette.danger : palette.foreground,
        threshold: Math.max(0, Math.min(1, state.threshold)),
      }, palette);
    },
  },
  readout: {
    label: 'Attack readout',
    aspect: 3,
    describe,
    paint(frame, state, palette) {
      const lit = state.history.slice(-LAMP_SAMPLES).some((sample) => sample.hit);
      paintReadouts(frame, [
        {term: 'Strength', value: state.sample ? percent(state.sample.strength) : '—', unit: '%', sample: '100'},
        {term: 'Hits', value: String(state.hitCount), sample: '0000',
          lamp: {lit, on: palette.theme === 'color' ? palette.danger : palette.foreground}},
        {term: 'Interval', value: state.lastIntervalMs === undefined ? '—' : String(Math.round(state.lastIntervalMs)), unit: 'ms', sample: '0000'},
      ], palette);
    },
  },
};

/** `<audio-transient>` in the UI Kit's display frame (DEC-166, DEC-168): its tokens and parts are `--wm-audio-transient-*` and `audio-transient-*`. */
export const TRANSIENT_SPEC: AnalyzeDisplaySpec<TransientDisplayState> = {
  tag: 'audio-transient',
  types: TRANSIENT_DISPLAYS,
};
