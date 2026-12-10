// ============================================================================
// @webmusic/score/analyze/render — the displays of Score's four Analyze
// components (DEC-113, DEC-173), as `@webmusic/audio/analyze/render` holds the
// meter's painters.
//
// A display paints one frame of a canvas stage the caller owns from one
// state, and reads its data through a source made from a few options; it
// keeps nothing else. <score-chord>, <score-interval>, <score-scale> and
// <score-rhythm> compose them with a player binding and the UI Kit's display
// frame. A page can compose them itself: make a source, make a display of a
// type, and paint it each frame with the playhead, the held notes and a
// palette such as the UI Kit's `defaultDisplayPalette`.
// ============================================================================

export {CHORD_DISPLAY_TYPES, createChordDisplay, type ChordDisplayType} from './chord-displays';
export {INTERVAL_DISPLAY_TYPES, createIntervalDisplay, type IntervalDisplayType} from './interval-displays';
export {SCALE_DISPLAY_TYPES, createScaleDisplay, type ScaleDisplayType} from './scale-displays';
export {RHYTHM_DISPLAY_TYPES, createRhythmDisplay, type RhythmDisplayType} from './rhythm-displays';
export {
  createChordSource,
  createIntervalSource,
  createRhythmSource,
  createScaleSource,
  type ChordSourceOptions,
  type IntervalSourceOptions,
  type RhythmSourceOptions,
  type ScaleSourceOptions,
  type SourceOptions,
  type SourceReport,
} from './sources';
export type {ChordReading, ChordSource} from './chord-model';
export type {IntervalSource} from './interval-displays';
export type {ScaleReference, ScaleSource} from './scale-displays';
export type {RhythmSource} from './rhythm-displays';
export type {AnalysisDisplay as ScoreAnalysisDisplay, DisplayState as ScoreAnalysisDisplayState} from './types';
export type {AnalysisPalette as ScoreAnalysisPalette, AnalysisTheme} from './palette';
