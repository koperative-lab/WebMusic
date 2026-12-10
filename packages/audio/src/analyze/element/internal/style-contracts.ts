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
 * Each tool and the meter in the UI Kit's display frame (DEC-166–168): a
 * frame round one canvas stage, the probe the canvas reads its colours from,
 * the frame's tokens and one token per colour role, under the tag's name.
 */
const display = displayFrameStyleContract;

/** One entry per Element of this entry, by tag. */
export const AUDIO_ANALYZE_STYLE_CONTRACTS = {
  'audio-level': display({
    tag: 'audio-level',
    // While the latest sample peak is at or over the threshold.
    states: [{name: 'over', selector: '[data-over="true"]', on: 'part'}],
    frameStates: ['over'],
  }),
  'audio-transient': display({tag: 'audio-transient'}),
  'audio-oscilloscope': display({tag: 'audio-oscilloscope'}),
  'audio-spectrum': display({tag: 'audio-spectrum'}),
  'audio-meter': display({tag: 'audio-meter', role: 'The meter\'s frame, round the canvas it paints'}),
} as const satisfies Record<string, StyleContract>;
