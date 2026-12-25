// What a Score Analyze display is given and what it gives back (DEC-113).
// A display paints one frame from one state; it keeps nothing of the Element.

import type {CanvasStageFrame} from '@webmusic/ui/stage';
import type {Score} from '../../core';
import type {AnalysisPalette} from './palette';

/** What an analysis display is painted from: the score, the playhead, the notes held and the colours. */
export interface DisplayState {
  /** The loaded score, or `undefined` while waiting, loading or in live mode. */
  readonly score?: Score;
  /** Bumped whenever the score or a musical attribute changes: the key a display memoises on. */
  readonly revision: number;
  /** The playhead on the score's quarter-note axis. */
  readonly quarters: number;
  /** The playhead in nominal seconds. */
  readonly seconds: number;
  readonly playing: boolean;
  /** MIDI notes the followed player holds now, ascending. */
  readonly sounding: readonly number[];
  /** When the held notes last changed, on the frame clock. */
  readonly soundingAt: number;
  /** The frame clock, in milliseconds. */
  readonly now: number;
  readonly palette: AnalysisPalette;
}

/** One drawing of an analysis: it paints a state on a canvas, says it in words, and may take a seek. */
export interface AnalysisDisplay {
  /** The display's name for assistive technology, such as `Chord name`. */
  readonly label: string;
  /** Width over height while the box is free to choose. */
  readonly aspect: number;
  /** The least height in CSS pixels at which it still reads, kept unless a host fixes the height. */
  readonly minHeight?: number;
  /** Whether a pointer or the arrow keys move the playhead on this display. */
  readonly seeks?: boolean;
  paint(frame: CanvasStageFrame, state: DisplayState): void;
  /** The current reading in words, such as `C major, I`. Empty when there is none. */
  describe(state: DisplayState): string;
  /** Whether it still moves while the transport is still, as a trail fades. */
  animating?(state: DisplayState): boolean;
  /** The quarter-note position under a point of the frame, for a display that seeks. */
  hit?(x: number, y: number, frame: {width: number; height: number}, state: DisplayState): number | undefined;
}
