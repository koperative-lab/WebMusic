// ============================================================================
// Chords from audio — name the chord a chroma histogram is closest to, and
// follow the chords of a recording.
//
// The method is the one `keyFromChroma` uses for keys: correlate the twelve
// classes against a template for every root and quality, and take the best.
// A template holds the chord tones alike, each with its overtones. Major and
// minor triads are the default vocabulary; a larger one names more chords and
// mistakes more, because a seventh chord contains two triads.
//
// This package does not depend on the symbolic analyzer, so the templates are
// here. `@webmusic/score/analyze` names chords from notes, with inversions and
// spelling; this names them from energy, as root and quality only.
// ============================================================================

import type {BeatGrid} from '../../core';
import {type ChromaOptions, holdsNotes, type PeakWeight, sounding, weighChromaFrames} from './chroma';
import type {AnalysisInput} from './signal';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** The qualities {@link chordFromChroma} can tell apart. */
export type ChordQuality =
  | 'major'
  | 'minor'
  | 'diminished'
  | 'augmented'
  | 'sus2'
  | 'sus4'
  | 'dominant7'
  | 'major7'
  | 'minor7';

const INTERVALS: Record<ChordQuality, readonly number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  diminished: [0, 3, 6],
  augmented: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dominant7: [0, 4, 7, 10],
  major7: [0, 4, 7, 11],
  minor7: [0, 3, 7, 10],
};

const SUFFIX: Record<ChordQuality, string> = {
  major: '',
  minor: 'm',
  diminished: 'dim',
  augmented: 'aug',
  sus2: 'sus2',
  sus4: 'sus4',
  dominant7: '7',
  major7: 'maj7',
  minor7: 'm7',
};

const DEFAULT_QUALITIES: readonly ChordQuality[] = ['major', 'minor'];
/** A window quieter than this share of the loudest carries no chord. */
const SILENCE_SHARE = 1e-3;

/** The qualities a chord is chosen among. */
export interface ChordOptions {
  /** Qualities to choose among. Default `['major', 'minor']`. */
  qualities?: readonly ChordQuality[];
}

/** One chord candidate. */
export interface AudioChordCandidate {
  /** Root name with sharps, such as `F#`. */
  root: string;
  quality: ChordQuality;
  /** Root and suffix, such as `F#m` or `D7`. */
  name: string;
  /** Correlation of the chroma with this chord's template, −1…1. */
  score: number;
}

/** The chord a chroma histogram is closest to (see {@link chordFromChroma}). */
export interface AudioChordResult {
  root: string;
  quality: ChordQuality;
  name: string;
  /** 0…1 — gap between the best and runner-up candidate. */
  confidence: number;
  /** Every candidate, best first. */
  scores: AudioChordCandidate[];
}

/** One stretch of a recording under one chord (see {@link detectAudioChords}). */
export interface AudioChordSegment {
  startSeconds: number;
  endSeconds: number;
  root: string;
  quality: ChordQuality;
  name: string;
  /** Mean confidence of the windows merged into this segment, 0…1. */
  confidence: number;
}

/** How `detectAudioChords` cuts a recording into chords and how readily it changes them. */
export interface AudioChordOptions extends ChromaOptions, ChordOptions {
  /** Read one chord per beat of this grid instead of per fixed window. */
  grid?: BeatGrid;
  /** Beats per window when `grid` is given. Default 1. */
  beatsPerSegment?: number;
  /** Window length in seconds when no grid is given. Default 0.5. */
  segmentSeconds?: number;
  /** A window whose chord correlates with its chroma below this carries no chord. Default 0.5. */
  minScore?: number;
  /**
   * What a change of chord costs, in correlation units, against staying on
   * the chord before. Higher holds a chord through windows that lean
   * elsewhere; 0 names every window on its own. Default 0.3.
   */
  changePenalty?: number;
}

function correlation(chroma: ArrayLike<number>, template: Float64Array): number {
  let meanA = 0;
  let meanB = 0;
  for (let index = 0; index < 12; index++) {
    meanA += chroma[index]!;
    meanB += template[index]!;
  }
  meanA /= 12;
  meanB /= 12;
  let numerator = 0;
  let squaresA = 0;
  let squaresB = 0;
  for (let index = 0; index < 12; index++) {
    const a = chroma[index]! - meanA;
    const b = template[index]! - meanB;
    numerator += a * b;
    squaresA += a * a;
    squaresB += b * b;
  }
  return squaresA === 0 || squaresB === 0 ? 0 : numerator / Math.sqrt(squaresA * squaresB);
}

function resolveQualities(qualities: readonly ChordQuality[] | undefined): readonly ChordQuality[] {
  const list = qualities ?? DEFAULT_QUALITIES;
  if (list.length === 0) throw new RangeError('chord qualities must name at least one quality');
  for (const quality of list) {
    if (!(quality in INTERVALS)) throw new RangeError(`unknown chord quality ${String(quality)}`);
  }
  return list;
}

/** Root and quality of every candidate, in the order {@link scoreCandidates} scores them. */
function candidatesOf(qualities: readonly ChordQuality[]): {root: string; quality: ChordQuality; name: string; template: Float64Array}[] {
  const list: {root: string; quality: ChordQuality; name: string; template: Float64Array}[] = [];
  for (let root = 0; root < 12; root++) {
    for (const quality of qualities) {
      const notes = new Uint8Array(12);
      for (const interval of INTERVALS[quality]) notes[(root + interval) % 12] = 1;
      list.push({root: NOTE_NAMES[root]!, quality, name: NOTE_NAMES[root]! + SUFFIX[quality], template: sounding(notes)});
    }
  }
  return list;
}

/** Sum of twelve classes after checking each is finite and not negative. */
function totalOf(chroma: ArrayLike<number>): number {
  let total = 0;
  for (let index = 0; index < 12; index++) {
    const value = chroma[index]!;
    if (!Number.isFinite(value) || value < 0) throw new RangeError('chroma classes must be finite and non-negative');
    total += value;
  }
  return total;
}

/** Share of the gap to a perfect match that separates a score from the best of the others. */
function confidenceOf(score: number, bestOther: number): number {
  return bestOther >= 1 ? 0 : Math.max(0, Math.min(1, (score - bestOther) / (1 - bestOther)));
}

/**
 * Name the chord a twelve-class chroma histogram (C first) is closest to, or
 * `undefined` when it holds no energy or matches no chord better than chance.
 *
 * ```ts
 * const chroma = computeChromagram(clip.channels()!, clip.sampleRate, {minFreq: 82.4, maxFreq: 2000});
 * chordFromChroma(chroma)?.name; // 'F#m'
 * ```
 */
export function chordFromChroma(chroma: ArrayLike<number>, options: ChordOptions = {}): AudioChordResult | undefined {
  if (chroma.length < 12) throw new RangeError('chordFromChroma needs twelve pitch classes');
  const qualities = resolveQualities(options.qualities);
  if (totalOf(chroma) <= 0) return undefined;

  const scores: AudioChordCandidate[] = candidatesOf(qualities).map((candidate) => ({
    root: candidate.root,
    quality: candidate.quality,
    name: candidate.name,
    score: correlation(chroma, candidate.template),
  }));
  scores.sort((a, b) => b.score - a.score);
  const best = scores[0]!;
  if (!(best.score > 0)) return undefined;
  return {
    root: best.root,
    quality: best.quality,
    name: best.name,
    confidence: confidenceOf(best.score, scores[1]?.score ?? -1),
    scores,
  };
}

/**
 * Follow the chords of a recording: one chord per beat (with `grid`) or per
 * fixed window, with equal neighbours merged.
 *
 * ```ts
 * const tempo = await detectTempo(clip.channels()!, clip.sampleRate);
 * const chords = detectAudioChords(clip.channels()!, clip.sampleRate, {grid: tempo.grid});
 * // [{startSeconds, endSeconds, root: 'D', quality: 'major', name: 'D', confidence}, …]
 * ```
 *
 * The chords are chosen together, not window by window: a change of chord
 * costs `changePenalty`, so a beat whose melody note leans toward a related
 * chord stays with the bar it is in, and a tie between two chords is settled
 * by the windows around it. A window that matches no chord to `minScore`, or
 * whose sound is noise, carries none, so the segments need not touch.
 */
export function detectAudioChords(input: AnalysisInput, sampleRate: number, options: AudioChordOptions = {}): AudioChordSegment[] {
  const qualities = resolveQualities(options.qualities);
  const minScore = options.minScore ?? 0.5;
  const changePenalty = options.changePenalty ?? 0.3;
  if (!Number.isFinite(minScore) || !Number.isFinite(changePenalty) || changePenalty < 0) {
    throw new RangeError('detectAudioChords minScore must be finite and changePenalty finite and not negative');
  }
  const weights: PeakWeight[] = [];
  const {times, chroma, frames} = weighChromaFrames(input, sampleRate, options, (frame, weight) => { weights[frame] = weight; });
  if (frames === 0) return [];
  const length = input instanceof Float32Array ? input.length : (input[0]?.length ?? 0);
  const duration = length / sampleRate;

  // --- Window boundaries: beats of the grid, or a fixed length. ---
  const bounds: number[] = [];
  if (options.grid) {
    const step = options.beatsPerSegment ?? 1;
    if (!Number.isInteger(step) || step < 1) throw new RangeError('detectAudioChords beatsPerSegment must be a positive integer');
    const beats = options.grid.beats;
    for (let index = 0; index < beats.length; index += step) {
      if (beats[index]! > 0 && beats[index]! < duration) bounds.push(beats[index]!);
    }
    if (bounds.length === 0 || bounds[0]! > 0) bounds.unshift(0);
  } else {
    const window = options.segmentSeconds ?? 0.5;
    if (!Number.isFinite(window) || window <= 0) throw new RangeError('detectAudioChords segmentSeconds must be a positive finite number');
    for (let start = 0; start < duration; start += window) bounds.push(start);
  }
  bounds.push(duration);

  // --- Score every candidate in every window. ---
  const candidates = candidatesOf(qualities);
  interface ChordWindow {
    start: number;
    end: number;
    /** Mean summed magnitude of the window's frames. */
    level: number;
    /** Candidate scores, or undefined for a window without notes. */
    scores?: Float32Array;
    chosen?: number;
  }
  const windows: ChordWindow[] = [];
  const sum = new Float32Array(12);
  let frame = 0;
  let loudest = 0;
  for (let index = 0; index + 1 < bounds.length; index++) {
    const start = bounds[index]!;
    const end = bounds[index + 1]!;
    if (!(end > start)) continue;
    sum.fill(0);
    const weight: PeakWeight = {all: 0, standing: 0, count: 0};
    const take = (at: number): void => {
      for (let pitchClass = 0; pitchClass < 12; pitchClass++) sum[pitchClass] += chroma[at * 12 + pitchClass]!;
      weight.all += weights[at]!.all;
      weight.standing += weights[at]!.standing;
      weight.count += weights[at]!.count;
    };
    while (frame < frames && times[frame]! < start) frame++;
    let used = 0;
    for (let at = frame; at < frames && times[at]! < end; at++) {
      take(at);
      used++;
    }
    // A window shorter than the hop holds no frame center: read the nearest frame.
    if (used === 0) {
      const middle = (start + end) / 2;
      let nearest = Math.min(frames - 1, frame);
      if (nearest > 0 && Math.abs(times[nearest - 1]! - middle) < Math.abs(times[nearest]! - middle)) nearest--;
      take(nearest);
    }
    const level = totalOf(sum) / Math.max(1, used);
    loudest = Math.max(loudest, level);
    windows.push({start, end, level, ...(holdsNotes(weight) ? {scores: Float32Array.from(candidates, (candidate) => correlation(sum, candidate.template))} : {})});
  }
  // The tail of a recording still correlates with some chord; 60 dB under the
  // loudest window it is not one.
  for (const window of windows) if (window.level < SILENCE_SHARE * loudest) delete window.scores;

  // --- Choose the chords of each run of sounding windows together (Viterbi). ---
  const states = candidates.length;
  for (let first = 0; first < windows.length; ) {
    if (!windows[first]!.scores) {
      first++;
      continue;
    }
    let last = first;
    while (last + 1 < windows.length && windows[last + 1]!.scores) last++;
    const count = last - first + 1;
    const total = new Float32Array(states);
    const from = new Int16Array(count * states);
    total.set(windows[first]!.scores!);
    for (let step = 1; step < count; step++) {
      let bestBefore = 0;
      for (let state = 1; state < states; state++) if (total[state]! > total[bestBefore]!) bestBefore = state;
      const switched = total[bestBefore]! - changePenalty;
      const scores = windows[first + step]!.scores!;
      for (let state = 0; state < states; state++) {
        const stay = total[state]!;
        if (stay >= switched) {
          from[step * states + state] = state;
          total[state] = stay + scores[state]!;
        } else {
          from[step * states + state] = bestBefore;
          total[state] = switched + scores[state]!;
        }
      }
    }
    let state = 0;
    for (let other = 1; other < states; other++) if (total[other]! > total[state]!) state = other;
    for (let step = count - 1; step >= 0; step--) {
      windows[first + step]!.chosen = state;
      state = from[step * states + state]!;
    }
    first = last + 1;
  }

  // --- Merge equal neighbours. ---
  const segments: AudioChordSegment[] = [];
  let merged = 0;
  for (const window of windows) {
    if (!window.scores || window.chosen === undefined) continue;
    const score = window.scores[window.chosen]!;
    if (!(score >= minScore)) continue;
    let bestOther = -1;
    for (let state = 0; state < states; state++) if (state !== window.chosen && window.scores[state]! > bestOther) bestOther = window.scores[state]!;
    const confidence = confidenceOf(score, bestOther);
    const chord = candidates[window.chosen]!;
    const last = segments[segments.length - 1];
    if (last && last.name === chord.name && Math.abs(last.endSeconds - window.start) < 1e-9) {
      last.endSeconds = window.end;
      last.confidence = (last.confidence * merged + confidence) / (merged + 1);
      merged++;
      continue;
    }
    segments.push({startSeconds: window.start, endSeconds: window.end, root: chord.root, quality: chord.quality, name: chord.name, confidence});
    merged = 1;
  }
  return segments;
}
