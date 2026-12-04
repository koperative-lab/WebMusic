// The moving time axis the Score Analyze timeline displays share (DEC-113):
// a fixed span of quarters with the playhead a third of the way in.

import type {Score} from '../../../../core';

/** Quarters in view on a timeline display of unknown width, and how far into it the playhead stands. */
export const TRACK_QUARTERS = 16;
export const TRACK_LEAD = 1 / 3;

/** Quarters in view at a width: about 44 pixels a quarter, from 6 to 20, so a narrow frame shows less rather than crowds. */
export function trackSpan(width?: number): number {
  return width === undefined ? TRACK_QUARTERS : Math.max(6, Math.min(20, Math.round(width / 44)));
}

/** The quarter-note window a timeline shows around the playhead, at a width. */
export function trackWindow(quarters: number, width?: number): {from: number; to: number; span: number} {
  const span = trackSpan(width);
  const from = quarters - span * TRACK_LEAD;
  return {from, to: from + span, span};
}

/** Barlines inside a window, with their numbers. */
export function barlines(score: Score | undefined, from: number, to: number): {at: number; number: number}[] {
  if (!score) return [];
  const found: {at: number; number: number}[] = [];
  for (const measure of score.measures) {
    const at = measure.onsetQuarters.toFloat();
    if (at >= from && at <= to) found.push({at, number: measure.number});
  }
  return found;
}

