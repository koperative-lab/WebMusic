import {DEFAULT_PPQ, type Rational, type Score} from '../../core';

/**
 * The resolution that writes every position of a score as a whole number of
 * ticks: 480 where that is enough, otherwise the smallest multiple of what the
 * score needs that is not coarser. A score that needs more than `maximum`
 * gets 480, and its finest positions are rounded.
 */
export function exactPpq(score: Score, maximum: number): number {
  let needed = 1;
  const add = ({den}: Rational): void => {
    if (needed > maximum || needed % den === 0) return;
    let a = needed, b = den;
    while (b !== 0) [a, b] = [b, a % b];
    needed = needed / a * den;
  };
  for (const part of score.parts) {
    for (const note of part.notes) { add(note.onsetQuarters); add(note.offsetQuarters); }
    for (const mark of [...part.clefChanges ?? [], ...part.directions ?? []]) add(mark.onsetQuarters);
  }
  for (const measure of score.measures) { add(measure.onsetQuarters); add(measure.offsetQuarters); }
  for (const {atQuarters} of [...score.timeMap.tempi, ...score.timeMap.meters]) add(atQuarters);
  if (needed > maximum || DEFAULT_PPQ % needed === 0) return DEFAULT_PPQ;
  return needed * Math.ceil(DEFAULT_PPQ / needed);
}
