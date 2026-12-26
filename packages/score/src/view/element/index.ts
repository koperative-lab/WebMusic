// @webmusic/score/view/element — composable view families.
// Importing this entry registers nothing. Each instance renders one type.

export {
  ScoreViewElement,
  defineScoreViewElement,
  type ScoreViewType,
  type ScoreViewElementType,
  type ScoreViewRenderOptions,
  type ScoreViewConfiguration,
  type ScoreViewOptionsByType,
  type ScoreViewDirection,
} from './score-view';
export type {ScoreViewErrorDetail} from './internal/score-view-base';
export {parseColorAttr} from './internal/color-attribute';
export {
  ScoreGridViewElement,
  defineScoreGridViewElement,
  type ScoreGridFeature,
  type ScoreGridSettings,
  type ScoreGridSettingsChangeDetail,
  type ScoreGridSnap,
  type ScoreGridTool,
} from './score-grid';
export {PitchViewElement, definePitchViewElement, type PitchViewType, type PitchViewDirection} from './score-pitch';
export {ScoreLiveElement, defineScoreLiveElement, type ScoreLiveType} from './score-live';
export {
  SheetViewElement,
  SHEET_VIEW_FEATURES,
  defineSheetViewElement,
  type ScoreSheetDuration,
  type ScoreSheetFeature,
  type ScoreSheetLayout,
  type ScoreSheetSettings,
  type ScoreSheetSettingsChangeDetail,
} from './score-sheet';

import {defineScoreViewElement} from './score-view';
import {defineScoreGridViewElement} from './score-grid';
import {definePitchViewElement} from './score-pitch';
import {defineScoreLiveElement} from './score-live';
import {defineSheetViewElement} from './score-sheet';

/** Register every score View Element. Idempotent and SSR-safe. */
export function defineAllScoreViewElements(): void {
  defineScoreViewElement();
  defineScoreGridViewElement();
  definePitchViewElement();
  defineScoreLiveElement();
  defineSheetViewElement();
}
