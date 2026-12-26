import {emphasis, type TrackedBeat} from './beat-tracking';
import type {Pulse} from './tempo-onsets';

/** Notes at one distance, and that distance in seconds. */
export interface EvenLine {
  readonly line: Pulse[];
  readonly step: number;
}

// Most peaks of steady noise exceed its quiet moments by less than this factor, and most notes exceed it.
export const CLEAR = 3.5;

/** The middle value, or the mean of the two in the middle. */
export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const beatAt = (p: Pulse): TrackedBeat => ({time: p.time, accent: emphasis(p) * (1 + .8 * p.bass)});

export const gaps = (notes: {time: number}[]) => notes.slice(1).map((p, i) => p.time - notes[i].time);

/** The attacks that are more than a trace beside the strongest one of the last 48. */
export function clear(notes: Pulse[]) {
  const peak = Math.max(...notes.slice(-48).map(p => p.strength));
  return notes.filter(p => p.strength > .15 * peak);
}

// The accents of some notes. Even clicks differ by some percent, by where they fall between two
// windows of the analysis, so that small differences are no accents.
function levelsOf(line: Pulse[]) {
  const levels = line.map(p => beatAt(p).accent), mean = levels.reduce((sum, x) => sum + x, 0) / levels.length;
  const variance = levels.reduce((sum, x) => sum + (x - mean) ** 2, 0) / levels.length;
  return {levels, mean, variance, alike: variance < (.1 * mean) ** 2};
}

// Whether the notes come at one distance. One of them may be missing.
function areEven(line: Pulse[], within: number) {
  const steps = gaps(line), step = median(steps);
  let missing = 0;
  return steps.every(gap => Math.abs(gap / step - 1) <= within || Math.abs(gap / step - 2) <= .2 && ++missing < 2);
}

/** The strongest attacks if they come at one distance and stand out from all others, like hits over a held chord. */
export function standOut(notes: Pulse[]): Pulse[] | undefined {
  const ranked = [...notes].sort((a, b) => b.strength - a.strength), now = notes[notes.length - 1].time;
  // The ripples outnumber the hits. Where they do not, the weaker attacks are notes.
  for (let n = 4; 2 * n <= ranked.length; n++) {
    // Four strong ripples of noise can come at nearly one distance by chance, but six of them do not.
    const few = n < 6;
    if (ranked[n - 1].strength <= (few ? 1.8 : 1.25) * ranked[n].strength) continue;
    const line = ranked.slice(0, n).sort((a, b) => a.time - b.time), last = line[n - 1].time;
    if (now - last < 1.5 * (last - line[n - 2].time) && areEven(line, few ? .05 : .1)) return line;
  }
}

/** One voice with nothing of weight between its notes, which come at one distance. One of them may be missing. */
export function loneLine(notes: Pulse[]) {
  const line = clear(notes).slice(-9);
  if (line.length < 5) return;
  const low = line.map(p => p.bass);
  if (Math.max(...low) - Math.min(...low) > .2) return;
  // Quick notes are a pulse of their own only when none of them stands out.
  if (median(gaps(line)) < .25 && !levelsOf(line).alike) return;
  return areEven(line, .15) ? line : undefined;
}

/** The latest notes that come at one distance, whatever their levels, when they are enough to tell. */
export function evenRun(notes: Pulse[], fewest = 9): EvenLine | undefined {
  const strong = clear(notes).slice(-24);
  if (strong.length < fewest) return;
  const steps = gaps(strong), step = median(steps);
  let first = steps.length, squares = 0;
  while (first) {
    const off = steps[first - 1] / step - 1;
    squares += off * off;
    if (Math.abs(off) > .25 || squares > .14 ** 2 * Math.max(8, steps.length - first + 1)) break;
    first--;
  }
  return strong.length - first >= fewest ? {line: strong.slice(first), step} : undefined;
}

/**
 * Whether the accents of an even line allow a beat of several of its notes. Equal notes make no groups,
 * and accents that come back after four notes make no groups of three. For a grouping that is `held` it
 * is enough that the accents still come back with it.
 */
export function groups({line, step}: EvenLine, period: number, held = false): boolean {
  const size = Math.round(period / step);
  // Each note can be a beat, but no beat is much faster than the notes.
  if (size < 2) return period > .75 * step;
  // Notes at a walking pace are beats themselves. Three or more of them that take longer than a second
  // make a bar. Two make a beat and its half, down to about 41 BPM, when their accents say so.
  const walking = step > .3;
  if (walking && size * step > (size > 2 ? 1 : 1.45)) return false;
  const {levels, mean, variance, alike} = levelsOf(line);
  if (alike) return false;
  let most = .6, accented = size, own = 0;
  for (let n = 2; n <= 8 && n + 5 <= levels.length; n++) {
    let back = 0;
    for (let i = n; i < levels.length; i++) back += (levels[i] - mean) * (levels[i - n] - mean);
    back /= (levels.length - n) * variance;
    if (n === size) own = back;
    if (back > most) { most = back; accented = n; }
  }
  if (held || walking) return own > .2;
  // Over a longer run the accents themselves have to come back at this distance, by more than chance.
  return accented % size === 0 && (line.length < 18 || own > 2 / Math.sqrt(line.length - size));
}
