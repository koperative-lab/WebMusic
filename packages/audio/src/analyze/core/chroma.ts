// ============================================================================
// Chroma over time — the twelve pitch classes of each short-time spectrum.
//
// `computeChromagram` (in key.ts) folds a whole signal into one histogram for
// key detection. "Which notes sound now" and "which chord is this bar" need
// one histogram per frame. Both count only the spectral peaks. A partial is a
// local maximum of the magnitude spectrum; its frequency is refined by a
// parabola through the peak and its neighbours, and its magnitude goes to the
// one class that frequency belongs to. Folding every bin instead smears each
// partial over the classes its main lobe covers, which below about 250 Hz is
// three of them — enough to turn E major into A major on a piano recording.
//
// `chromaFromSpectrum` is that fold for one frame, so a live analyser frame
// and an offline one are read the same way.
// ============================================================================

import {type AnalysisInput, monoMix, nearestPowerOfTwo} from './signal';
import {scanSpectrum} from './spectrogram';

export interface ChromaOptions {
  /** STFT window size. Default the power of two nearest 186 ms (8192 at 44.1 and 48 kHz). */
  fftSize?: number;
  /** Samples between frames. Default `fftSize / 2`. */
  hopSize?: number;
  /** Lowest partial (Hz) counted. Default 80. */
  minFreq?: number;
  /** Highest partial (Hz) counted. Default 2000. */
  maxFreq?: number;
}

export interface ChromaSpectrumOptions {
  /** Lowest partial (Hz) counted. Default 80. */
  minFreq?: number;
  /** Highest partial (Hz) counted. Default 2000. */
  maxFreq?: number;
  /** Whether the frame holds decibels (as `AnalyserNode.getFloatFrequencyData` returns) instead of linear magnitudes. Default false. */
  decibels?: boolean;
}

/** Per-frame chroma (see {@link computeChromaFrames}). */
export interface ChromaFrames {
  /** Frame center times in seconds. */
  times: Float32Array;
  /** Row-major classes, C first: `chroma[frame * 12 + pitchClass]`. */
  chroma: Float32Array;
  /** Number of frames. */
  frames: number;
}

// From E2: the roots of guitar and piano chords count, the body of a kick drum does not.
const DEFAULT_MIN_FREQ = 80;
const DEFAULT_MAX_FREQ = 2000;

function resolveRange(minFreq: number | undefined, maxFreq: number | undefined, nyquist: number): {min: number; max: number} {
  const min = minFreq ?? DEFAULT_MIN_FREQ;
  const max = Math.min(maxFreq ?? DEFAULT_MAX_FREQ, nyquist);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= min) {
    throw new RangeError('chroma minFreq and maxFreq must be finite, with 0 < minFreq < maxFreq');
  }
  return {min, max};
}

/**
 * @internal Add one frame's spectral peaks to `out` (12 classes from
 * `offset`). `binHz` is the width of a bin. Shared with `computeChromagram`.
 */
export function foldPeaks(
  magnitudes: ArrayLike<number>,
  count: number,
  binHz: number,
  min: number,
  max: number,
  decibels: boolean,
  out: Float32Array | Float64Array,
  offset: number,
): void {
  const linear = (index: number): number => {
    const value = magnitudes[index]!;
    if (!decibels) return value > 0 ? value : 0;
    return Number.isFinite(value) ? 10 ** (value / 20) : 0;
  };
  const first = Math.max(1, Math.floor(min / binHz));
  const last = Math.min(count - 2, Math.ceil(max / binHz));
  let below = first > 0 ? linear(first - 1) : 0;
  let here = first <= last ? linear(first) : 0;
  for (let bin = first; bin <= last; bin++) {
    const above = linear(bin + 1);
    if (here > below && here >= above && here > 0) {
      // Vertex of the parabola through the three points: the partial's own frequency.
      const curvature = below - 2 * here + above;
      const shift = curvature !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (below - above)) / curvature)) : 0;
      const frequency = (bin + shift) * binHz;
      if (frequency >= min && frequency <= max) {
        const pitch = Math.round(69 + 12 * Math.log2(frequency / 440));
        out[offset + (((pitch % 12) + 12) % 12)] += here;
      }
    }
    below = here;
    here = above;
  }
}

/**
 * Fold one magnitude spectrum into twelve pitch classes, C first.
 *
 * ```ts
 * analyser.getFloatFrequencyData(decibels);
 * const now = chromaFromSpectrum(decibels, analyser.context.sampleRate, {decibels: true});
 * const chord = chordFromChroma(now)?.name;
 * ```
 *
 * Bin `k` is read at `k × sampleRate / fftSize`, where `fftSize` is
 * `2 × (length − 1)` for a frame of odd length (one that includes its Nyquist
 * bin, as `FFTBackend.forward` returns) and `2 × length` for an even one (as an
 * `AnalyserNode` returns).
 */
export function chromaFromSpectrum(
  magnitudes: ArrayLike<number>,
  sampleRate: number,
  options: ChromaSpectrumOptions = {},
): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('chromaFromSpectrum sampleRate must be a positive finite number');
  }
  const out = new Float32Array(12);
  const count = magnitudes.length;
  if (count < 3) return out;
  const fftSize = count % 2 === 1 ? 2 * (count - 1) : 2 * count;
  const {min, max} = resolveRange(options.minFreq, options.maxFreq, sampleRate / 2);
  foldPeaks(magnitudes, count, sampleRate / fftSize, min, max, options.decibels ?? false, out, 0);
  return out;
}

/**
 * The twelve pitch classes of each frame of a signal (channels are mixed to
 * mono).
 *
 * ```ts
 * const {times, chroma, frames} = computeChromaFrames(clip.channels()!, clip.sampleRate);
 * const classAt = (frame: number, pitchClass: number) => chroma[frame * 12 + pitchClass]; // C = 0
 * ```
 */
export function computeChromaFrames(input: AnalysisInput, sampleRate: number, options: ChromaOptions = {}): ChromaFrames {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('computeChromaFrames sampleRate must be a positive finite number');
  }
  const fftSize = Math.max(8, Math.floor(options.fftSize ?? nearestPowerOfTwo(0.186 * sampleRate, 256)));
  const hopSize = Math.max(1, Math.floor(options.hopSize ?? fftSize / 2));
  const {min, max} = resolveRange(options.minFreq, options.maxFreq, sampleRate / 2);
  const mono = monoMix(input);
  if (mono.length === 0) return {times: new Float32Array(0), chroma: new Float32Array(0), frames: 0};
  const frames = mono.length >= fftSize ? 1 + Math.floor((mono.length - fftSize) / hopSize) : 1;
  const times = new Float32Array(frames);
  const chroma = new Float32Array(frames * 12);
  const bins = fftSize / 2 + 1;
  const binHz = sampleRate / fftSize;
  scanSpectrum(mono, sampleRate, {fftSize, hopSize}, (frame, magnitudes, seconds) => {
    times[frame] = seconds;
    foldPeaks(magnitudes, bins, binHz, min, max, false, chroma, frame * 12);
  });
  return {times, chroma, frames};
}
