/**
 * The style contracts of these Elements (DEC-101): the presenters each
 * mounts, the parts it renders itself, its own tokens with the chain each
 * falls back through, and the attributes that give it a look. Each Element
 * exposes its entry as the static `styleContract` of its class, and the
 * package's tests hold it to what the Element renders and reads.
 */

import type {StyleContract} from '@webmusic/ui';
import {displayFrameStyleContract} from '@webmusic/ui/stage';

/**
 * The UI Kit's display frame round one canvas stage (DEC-113, DEC-168): the
 * frame, the probe the canvas reads its colours from and the stage, the
 * frame's tokens and one token per colour role.
 */
function display(tag: string): StyleContract {
  return displayFrameStyleContract({tag});
}

/** One entry per Element of this entry, by tag. */
export const SCORE_ANALYZE_STYLE_CONTRACTS = {
  'score-chord': display('score-chord'),
  'score-interval': display('score-interval'),
  'score-scale': display('score-scale'),
  'score-rhythm': display('score-rhythm'),
} as const satisfies Record<string, StyleContract>;
