// ============================================================================
// detectAudioKey — key detection for digital audio.
//
//   1. STFT → chromagram: each spectral peak of each frame goes to the pitch
//      class of its own (parabola-refined) frequency, weighted by its
//      magnitude, summed across frames. Folding every bin instead puts a
//      partial into each class its main lobe covers.
//   2. Krumhansl–Schmuckler: correlate the chroma histogram against all 24
//      rotated major/minor key profiles; the best correlation is the key.
//
// The relation is the one `@webmusic/score/analyze` uses for symbolic scores.
// A profile weighs notes, and a chroma holds their partials: the profiles here
// are those of notes with their overtones.
// ============================================================================

import {foldPeaks, holdsNotes, sounding, type PeakWeight} from './chroma';
import {frameCountOption, validateSampleRate, windowOption} from '../../core/dsp/analysis-input';
import {nearestPowerOfTwo} from './signal';
import {createFftJsBackend, spectrumReader} from './spectrogram';
import type {AudioKeyResult} from './types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// C1, under the notes of a bass. A limit inside its register counts the bass
// notes above it and not those below, and the key leans toward them.
const DEFAULT_MIN_FREQ = 32.7;

// The mean of two measured sets, each from 0 to 1: how well a note fits a key to
// listeners (Krumhansl and Kessler 1982), and how often the melodies of the Essen
// collection hold it (Aarden 2003). Each mode is compared by its own profile alone:
// scaled to one strength, a minor key loses to its relative major. A weight over a
// third puts a pure lone tone between its own keys and that of the note below it.
const OVERTONE = 1 / 3;
const MAJOR_PROFILE = /* @__PURE__ */ sounding([0.9, 0, 0.49, 0.01, 0.71, 0.48, 0.04, 0.86, 0.02, 0.36, 0.01, 0.19], OVERTONE);
const MINOR_PROFILE = /* @__PURE__ */ sounding([0.99, 0.02, 0.5, 0.83, 0.01, 0.51, 0, 0.79, 0.3, 0.05, 0.29, 0.11], OVERTONE);

export interface KeyOptions {
  /** Combine per-bin powers (default) or mix samples before the FFT. */
  channelMode?: 'energy' | 'mix';
  /** STFT window size, a power of two. Default the one nearest 93 ms (4096 at 44.1 and 48 kHz). */
  fftSize?: number;
  /** Samples between frames. Default `fftSize / 2`. */
  hopSize?: number;
  /** Lowest frequency (Hz) folded into the chromagram, with the whole note nearest to it. Default 32.7 (C1). */
  minFreq?: number;
  /** Highest frequency (Hz) folded into the chromagram, with the whole note nearest to it. Default 5000. */
  maxFreq?: number;
}

/**
 * Detect the musical key of decoded audio. A recording without notes, silence
 * or noise, has none: its `confidence` is 0, whatever the best guess says.
 *
 * ```ts
 * const {tonic, mode, confidence} = detectAudioKey(clip.channels()!, clip.sampleRate);
 * ```
 */
export function detectAudioKey(
  channels: Float32Array[],
  sampleRate: number,
  options: KeyOptions = {},
): AudioKeyResult {
  const weight = {all: 0, standing: 0, count: 0};
  const key = keyFromChroma(foldRecording(channels, sampleRate, options, weight));
  return holdsNotes(weight) ? key : {...key, confidence: 0};
}

/** Build a 12-bin pitch-class chromagram from decoded channels. */
export function computeChromagram(
  channels: Float32Array[],
  sampleRate: number,
  options: KeyOptions = {},
): Float64Array {
  return foldRecording(channels, sampleRate, options);
}

function foldRecording(channels: Float32Array[], sampleRate: number, options: KeyOptions, weight?: PeakWeight): Float64Array {
  validateSampleRate(sampleRate);
  const fftSize = windowOption(options.fftSize ?? nearestPowerOfTwo(0.093 * sampleRate), 'fftSize');
  const hopSize = frameCountOption(options.hopSize ?? fftSize / 2, 'hopSize');
  const minFreq = options.minFreq ?? DEFAULT_MIN_FREQ;
  const maxFreq = options.maxFreq ?? 5000;

  if (!Number.isFinite(minFreq) || minFreq < 0 || !Number.isFinite(maxFreq) || maxFreq < minFreq) {
    throw new RangeError('key minFreq and maxFreq must be finite, with 0 <= minFreq <= maxFreq');
  }
  // A packed stereo FFT rounds differently from a mono FFT. Tiny changes
  // can move a local peak between pitch classes. Transform each channel
  // independently so polarity and duplicate channels preserve the peaks.
  const read = spectrumReader(channels, fftSize, {channelMode: options.channelMode, backend: createFftJsBackend(fftSize)});
  const binsPerFrame = fftSize / 2 + 1;

  const chroma = new Float64Array(12);
  const last = Math.max(0, channels[0].length - fftSize);
  for (let start = 0; start <= last; start += hopSize) {
    foldPeaks(read(start), binsPerFrame, sampleRate / fftSize, minFreq, maxFreq, false, chroma, 0, weight);
  }
  return chroma;
}

/** Rank the 24 major and minor keys against the chroma histogram of a sound, by the Krumhansl–Schmuckler method. */
export function keyFromChroma(chroma: Float64Array | readonly number[]): AudioKeyResult {
  if (chroma.length !== 12) throw new RangeError('Expected 12 chroma bins.');
  let peak = 0;
  for (let i = 0; i < 12; i++) {
    if (!Number.isFinite(chroma[i]) || chroma[i] < 0) throw new RangeError('Expected finite nonnegative chroma bins.');
    peak = Math.max(peak, chroma[i]);
  }
  if (!peak) {
    return {tonic: 'C', mode: 'major', confidence: 0, scores: []};
  }

  // Correlation is scale invariant. Bound the products even for external
  // histograms whose squared magnitudes would underflow or overflow.
  const normalized = Float64Array.from(chroma, value => value / peak);
  const scores = NOTE_NAMES.flatMap((tonic, index) => [
    {tonic, mode: 'major' as const, score: correlation(normalized, rotate(MAJOR_PROFILE, index))},
    {tonic, mode: 'minor' as const, score: correlation(normalized, rotate(MINOR_PROFILE, index))},
  ]).sort((a, b) => b.score - a.score);

  const best = scores[0];
  const second = scores[1]?.score ?? -1;
  const spread = second >= 1 ? 0 : (best.score - second) / (1 - second);
  // Major and minor differ by the third. A lone tone or an open fifth has none, and no mode.
  const root = NOTE_NAMES.indexOf(best.tonic);
  const thirds = normalized[(root + 3) % 12]! + normalized[(root + 4) % 12]!;

  return {
    tonic: best.tonic,
    mode: best.mode,
    confidence: best.score <= 0 || thirds < 0.02 ? 0 : Math.max(0, Math.min(1, spread)),
    scores,
  };
}

function rotate(values: Float64Array, tonic: number): Float64Array {
  return values.map((_, index) => values[(index - tonic + 12) % 12]);
}

function correlation(a: Float64Array, b: Float64Array): number {
  const meanA = mean(a);
  const meanB = mean(b);
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let i = 0; i < 12; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    numerator += da * db;
    denomA += da * da;
    denomB += db * db;
  }
  return denomA === 0 || denomB === 0 ? 0 : numerator / Math.sqrt(denomA * denomB);
}

function mean(values: Float64Array | readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += values[i];
  return sum / 12;
}
