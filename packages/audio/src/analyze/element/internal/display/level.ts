// What <audio-level> draws (DEC-158): `timeline`, the recent RMS as columns
// with a tick at each sample peak and the threshold dashed across, and
// `readout`, the RMS, the held peak with its over lamp, and the crest.

import {clamp01, formatDb, paintColumns, paintReadouts} from '../../../render/draw';
import {css, zoneColor} from '../../../render/palette';
import type {AnalyzeDisplay, AnalyzeDisplaySpec} from './display-element';

/** A sampled window from a caller-owned signal graph, expressed in dBFS. */
export interface LevelAnalyzerSample {
  rmsDbfs: number;
  peakDbfs: number;
}

export interface LevelDisplayState {
  sample?: LevelAnalyzerSample;
  heldPeakDbfs?: number;
  /** Oldest first. */
  history: readonly LevelAnalyzerSample[];
  thresholdDbfs: number;
}

/** The types `<audio-level>` draws, the first the default. */
export const LEVEL_TYPES = ['timeline', 'readout'] as const;
export type LevelDisplayType = typeof LEVEL_TYPES[number];

const MIN_DB = -60;
const COLUMNS = 64;
const SCALE = [0, -6, -12, -18, -24, -36, -48, -60];

const heightOf = (db: number): number => clamp01((db - MIN_DB) / -MIN_DB);

/** Whether the latest sample peak is at or over the threshold. */
export function levelOver(state: LevelDisplayState): boolean {
  return (state.sample?.peakDbfs ?? -Infinity) >= state.thresholdDbfs;
}

function describe(state: LevelDisplayState): string {
  if (!state.sample) return 'no signal';
  return `RMS ${formatDb(state.sample.rmsDbfs)} dBFS, peak ${formatDb(state.sample.peakDbfs)} dBFS` +
    `${state.heldPeakDbfs === undefined ? '' : `, held ${formatDb(state.heldPeakDbfs)} dBFS`}${levelOver(state) ? ', over threshold' : ''}`;
}

export const LEVEL_DISPLAYS: Record<LevelDisplayType, AnalyzeDisplay<LevelDisplayState>> = {
  timeline: {
    label: 'Level timeline',
    aspect: 3,
    describe,
    paint(frame, state, palette) {
      const recent = state.history.slice(-COLUMNS);
      paintColumns(frame, {
        columns: COLUMNS,
        values: recent.map((sample) => heightOf(sample.rmsDbfs)),
        ticks: recent.map((sample) => (Number.isFinite(sample.peakDbfs) ? heightOf(sample.peakDbfs) : Number.NaN)),
        threshold: heightOf(state.thresholdDbfs),
        over: levelOver(state),
        colorOf: (_index, value) => zoneColor(palette, MIN_DB - value * MIN_DB, palette.series),
        scale: SCALE.map((db) => ({at: heightOf(db), text: String(db)})),
      }, palette);
    },
  },
  readout: {
    label: 'Level readout',
    aspect: 3,
    describe,
    paint(frame, state, palette) {
      const sample = state.sample;
      const over = levelOver(state);
      paintReadouts(frame, [
        {term: 'RMS', value: formatDb(sample?.rmsDbfs), unit: 'dB', sample: '-00.0',
          ...(sample && palette.theme === 'color' ? {color: css(zoneColor(palette, sample.rmsDbfs))} : {})},
        {term: 'Peak hold', value: formatDb(state.heldPeakDbfs), unit: 'dB', sample: '-00.0',
          lamp: {lit: over, on: palette.theme === 'color' ? palette.danger : palette.ink},
          ...(state.heldPeakDbfs !== undefined && palette.theme === 'color' ? {color: css(zoneColor(palette, state.heldPeakDbfs))} : {})},
        {term: 'Crest', value: formatDb(sample ? sample.peakDbfs - sample.rmsDbfs : undefined), unit: 'dB', sample: '00.0'},
      ], palette);
    },
  },
};

/** `<audio-level>`'s frame (DEC-158): its tokens read as before, peaks and values in the peak token, columns in the RMS token, the threshold in its own. */
export const LEVEL_SPEC: AnalyzeDisplaySpec<LevelDisplayState> = {
  tag: 'audio-level',
  parts: {frame: 'audio-level-frame', palette: 'audio-level-palette', stage: 'audio-level-stage'},
  legacyHeight: '--wm-level-analyzer-height',
  probe: 'color:var(--wm-level-analyzer-peak,var(--wm-foreground,light-dark(#111,#eee)));' +
    'caret-color:var(--wm-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    'border-top-color:var(--wm-level-analyzer-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    'column-rule-color:var(--wm-level-analyzer-rms,var(--wm-foreground-muted,light-dark(#999,#666)));' +
    'text-decoration-color:var(--wm-level-analyzer-threshold,var(--wm-foreground-muted,light-dark(#777,#aaa)));',
  types: LEVEL_DISPLAYS,
};
