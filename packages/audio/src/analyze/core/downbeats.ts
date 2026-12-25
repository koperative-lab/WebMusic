// ============================================================================
// detectDownbeats — which beat of a detected grid starts the bar.
//
// A tempo tracker returns beats; it does not say which of them is "one". Two
// things usually do, and both are measured per beat from one short-time
// spectrum of the mono mix:
//
//   low accent       energy below 150 Hz that arrives with the beat — the
//                    stronger kick and the new bass note of a bar's first beat
//   harmonic change  how far the beat's spectrum (its bass register and its
//                    twelve pitch classes) moved from the beat before: chords
//                    and bass notes change at bar lines far more than inside
//
// Each cue is scaled to a mean of 1 and the two are summed over every beat of
// each phase; the phase with the largest sum starts the bar. `confidence` is
// how far it stands above the runner-up, and `scores` lets an application
// show or override the choice.
//
// The number of beats in a bar is given, not detected (default 4). Music whose
// accents and harmony do not mark the bar — four equal kicks under one chord —
// has no answer here and reports a confidence near 0.
// ============================================================================

import {BeatGrid} from '../../core';
import {type AnalysisInput, binRange, monoMix, nearestPowerOfTwo} from './signal';
import {scanSpectrum} from './spectrogram';

/** The meter `detectDownbeats` looks for. */
export interface DownbeatOptions {
  /** Beats in a bar. Default 4. */
  beatsPerBar?: number;
}

/** A beat grid with its bar lines, and how clearly their place was found. */
export interface DownbeatResult {
  /** The given grid with `downbeats` filled in. */
  grid: BeatGrid;
  beatsPerBar: number;
  /** Index into `grid.beats` of the first downbeat, 0 … `beatsPerBar` − 1. */
  firstDownbeat: number;
  /** 0…1: how far the chosen phase stands above the runner-up. */
  confidence: number;
  /** The summed cues of each phase; `scores[firstDownbeat]` is the largest. */
  scores: number[];
}

const LOW_MAX_HZ = 150;
const BASS_REGISTER: readonly [number, number] = [30, 200];
const PITCH_REGISTER: readonly [number, number] = [200, 2000];

/** Scale a cue to a mean of 1 so two cues of different units can be summed. */
function toUnitMean(values: Float64Array): Float64Array {
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / Math.max(1, values.length);
  return mean > 0 ? values.map((value) => value / mean) : values.map(() => 0);
}

/**
 * Estimate which beats of `grid` are downbeats.
 *
 * ```ts
 * const tempo = await detectTempo(clip.channels()!, clip.sampleRate);
 * const bars = detectDownbeats(clip.channels()!, clip.sampleRate, tempo.grid);
 * bars.grid.positionAt(player.seconds); // {bar, beatInBar, phase, beat}
 * ```
 */
export function detectDownbeats(
  input: AnalysisInput,
  sampleRate: number,
  grid: BeatGrid,
  options: DownbeatOptions = {},
): DownbeatResult {
  const beatsPerBar = options.beatsPerBar ?? 4;
  if (!Number.isInteger(beatsPerBar) || beatsPerBar < 1 || beatsPerBar > 64) {
    throw new RangeError('detectDownbeats beatsPerBar must be an integer from 1 to 64');
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('detectDownbeats sampleRate must be a positive finite number');
  }
  const beats = grid.beats;
  const beatCount = beats.length;
  const scores = new Array<number>(beatsPerBar).fill(0);
  const withPhase = (phase: number, confidence: number): DownbeatResult => {
    const downbeats: number[] = [];
    for (let index = phase; index < beatCount; index += beatsPerBar) downbeats.push(beats[index]!);
    return {
      grid: new BeatGrid({bpm: grid.bpm, beats: [...beats], ...(downbeats.length > 0 ? {downbeats} : {})}),
      beatsPerBar,
      firstDownbeat: phase,
      confidence,
      scores,
    };
  };
  const mono = monoMix(input);
  if (beatsPerBar === 1 || beatCount < 2 || mono.length === 0) return withPhase(0, beatsPerBar === 1 ? 1 : 0);

  const fftSize = nearestPowerOfTwo(0.093 * sampleRate, 256);
  const hopSize = fftSize / 4;
  const binHz = sampleRate / fftSize;
  const bins = fftSize / 2 + 1;
  const lowBins = binRange(BASS_REGISTER[0], LOW_MAX_HZ, binHz, bins);
  const bassBins = binRange(BASS_REGISTER[0], BASS_REGISTER[1], binHz, bins);
  const pitchBins = binRange(PITCH_REGISTER[0], Math.min(PITCH_REGISTER[1], sampleRate * 0.45), binHz, bins);
  const bassWidth = bassBins ? bassBins.high - bassBins.low + 1 : 0;
  const width = bassWidth + 12;

  // Pitch class of each bin of the pitch register (A4 = 440 Hz).
  const pitchClass = new Int8Array(bins).fill(-1);
  if (pitchBins) {
    for (let bin = pitchBins.low; bin <= pitchBins.high; bin++) {
      const midi = Math.round(69 + 12 * Math.log2((bin * binHz) / 440));
      pitchClass[bin] = ((midi % 12) + 12) % 12;
    }
  }

  // One feature vector per beat: its bass spectrum, then its twelve classes.
  const features = Array.from({length: beatCount}, () => new Float64Array(width));
  const frames = mono.length >= fftSize ? 1 + Math.floor((mono.length - fftSize) / hopSize) : 1;
  const lowEnergy = new Float64Array(frames);
  const frameSeconds = new Float64Array(frames);
  scanSpectrum(mono, sampleRate, {fftSize, hopSize}, (frame, magnitudes, seconds) => {
    frameSeconds[frame] = seconds;
    if (lowBins) {
      let energy = 0;
      for (let bin = lowBins.low; bin <= lowBins.high; bin++) energy += magnitudes[bin]! * magnitudes[bin]!;
      lowEnergy[frame] = energy;
    }
    const beat = Math.floor(grid.secondsToBeat(seconds) + 1e-9);
    if (beat < 0 || beat >= beatCount) return;
    const vector = features[beat]!;
    if (bassBins) for (let bin = bassBins.low; bin <= bassBins.high; bin++) vector[bin - bassBins.low] += magnitudes[bin]!;
    if (pitchBins) {
      for (let bin = pitchBins.low; bin <= pitchBins.high; bin++) vector[bassWidth + pitchClass[bin]!] += magnitudes[bin]!;
    }
  });

  // --- Cue 1: low-end energy that arrives with the beat. ---
  const hopSeconds = hopSize / sampleRate;
  const firstFrameSeconds = frameSeconds[0]!;
  const meanLow = (from: number, to: number): number => {
    const start = Math.max(0, Math.ceil((from - firstFrameSeconds) / hopSeconds));
    const end = Math.min(frames - 1, Math.floor((to - firstFrameSeconds) / hopSeconds));
    if (end < start) return 0;
    let sum = 0;
    for (let frame = start; frame <= end; frame++) sum += lowEnergy[frame]!;
    return sum / (end - start + 1);
  };
  const lowAccent = new Float64Array(beatCount);
  for (let beat = 0; beat < beatCount; beat++) {
    const at = beats[beat]!;
    const length = beat + 1 < beatCount ? beats[beat + 1]! - at : at - beats[beat - 1]!;
    const span = 0.4 * length;
    lowAccent[beat] = Math.max(0, meanLow(at, at + span) - meanLow(at - span, at - hopSeconds));
  }

  // --- Cue 2: how far the beat's spectrum moved from the beat before. ---
  // The two registers are normalized apart, so a loud bass does not bury the chord.
  const normalize = (vector: Float64Array, from: number, to: number): void => {
    let squares = 0;
    for (let index = from; index < to; index++) squares += vector[index]! * vector[index]!;
    const scale = squares > 0 ? 1 / Math.sqrt(squares) : 0;
    for (let index = from; index < to; index++) vector[index] *= scale;
  };
  for (const vector of features) {
    normalize(vector, 0, bassWidth);
    normalize(vector, bassWidth, width);
  }
  const change = new Float64Array(beatCount);
  for (let beat = 1; beat < beatCount; beat++) {
    const current = features[beat]!;
    const previous = features[beat - 1]!;
    let dot = 0;
    for (let index = 0; index < width; index++) dot += current[index]! * previous[index]!;
    // Each register has unit length, so a full match of both scores 2.
    change[beat] = Math.max(0, 1 - dot / 2);
  }

  const accent = toUnitMean(lowAccent);
  const moved = toUnitMean(change);
  for (let beat = 0; beat < beatCount; beat++) scores[beat % beatsPerBar] += accent[beat]! + moved[beat]!;

  let best = 0;
  for (let phase = 1; phase < beatsPerBar; phase++) if (scores[phase]! > scores[best]!) best = phase;
  let second = -Infinity;
  for (let phase = 0; phase < beatsPerBar; phase++) if (phase !== best && scores[phase]! > second) second = scores[phase]!;
  const top = scores[best]!;
  const confidence = top > 0 && Number.isFinite(second) ? Math.min(1, Math.max(0, (top - second) / top)) : 0;
  return withPhase(best, confidence);
}
