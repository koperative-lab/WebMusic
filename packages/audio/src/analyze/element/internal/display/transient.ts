// What <audio-transient> draws (DEC-158): `timeline`, the recent attack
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
        markColor: palette.theme === 'color' ? palette.danger : palette.ink,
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
          lamp: {lit, on: palette.theme === 'color' ? palette.danger : palette.ink}},
        {term: 'Interval', value: state.lastIntervalMs === undefined ? '—' : String(Math.round(state.lastIntervalMs)), unit: 'ms', sample: '0000'},
      ], palette);
    },
  },
};

/** `<audio-transient>`'s frame (DEC-158): its tokens read as before, hits in the hit token, strength in its own, the threshold in its own. */
export const TRANSIENT_SPEC: AnalyzeDisplaySpec<TransientDisplayState> = {
  tag: 'audio-transient',
  parts: {frame: 'audio-transient-frame', palette: 'audio-transient-palette', stage: 'audio-transient-stage'},
  legacyHeight: '--wm-transient-analyzer-height',
  probe: 'color:var(--wm-transient-analyzer-hit,var(--wm-foreground,light-dark(#111,#eee)));' +
    'caret-color:var(--wm-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    'border-top-color:var(--wm-transient-analyzer-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    'column-rule-color:var(--wm-transient-analyzer-strength,var(--wm-foreground-muted,light-dark(#999,#666)));' +
    'text-decoration-color:var(--wm-transient-analyzer-threshold,var(--wm-foreground-muted,light-dark(#777,#aaa)));',
  types: TRANSIENT_DISPLAYS,
};
