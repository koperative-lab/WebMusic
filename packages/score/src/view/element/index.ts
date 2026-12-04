// @webmusic/score/view/element — composable view families.
// Importing this entry registers nothing. Each instance renders one type.

export {
  ScoreViewElement,
  defineScoreViewElement,
  parseColorAttr,
  type ScoreViewType,
  type ScoreViewElementType,
  type ScoreViewRenderOptions,
  type ScoreViewConfiguration,
  type ScoreViewOptionsByType,
  type ScoreViewDirection,
} from './score-view';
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
import {defineSheetViewElement} from './score-sheet';

/** Register every score View Element. Idempotent and SSR-safe. */
export function defineAllViewElements(): void {
  defineScoreViewElement();
  defineScoreGridViewElement();
  definePitchViewElement();
  defineSheetViewElement();
}
