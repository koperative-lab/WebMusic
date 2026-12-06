// @webmusic/score/analyze/element — four musical inspection tools, each drawn
// as its `type` chooses (DEC-113). Importing this entry registers nothing.
// Headless/API analysis remains separate.

export type {AnalysisErrorDetail, AnalysisSeekDetail} from './internal/display/display-element';
export type {AnalysisTheme} from './internal/display/palette';
export type {DisplaySize as AnalysisSize} from '@webmusic/ui/stage';
export {ChordAnalysisElement, defineChordAnalysisElement} from './score-chord';
export {IntervalAnalysisElement, defineIntervalAnalysisElement} from './score-interval';
export {ScaleAnalysisElement, defineScaleAnalysisElement} from './score-scale';
export {RhythmAnalysisElement, defineRhythmAnalysisElement} from './score-rhythm';

import {defineChordAnalysisElement} from './score-chord';
import {defineIntervalAnalysisElement} from './score-interval';
import {defineScaleAnalysisElement} from './score-scale';
import {defineRhythmAnalysisElement} from './score-rhythm';

/** Register the four Analyze components at their default tags. Idempotent and SSR-safe. */
export function defineAllAnalysisElements(): void {
  defineChordAnalysisElement();
  defineIntervalAnalysisElement();
  defineScaleAnalysisElement();
  defineRhythmAnalysisElement();
}
