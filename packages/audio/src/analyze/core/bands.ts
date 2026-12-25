// ============================================================================
// Band envelopes — how loud each frequency band is, frame by frame, over a
// whole recording.
//
// A spectrogram answers the same question bin by bin and keeps every bin;
// most pictures of a recording draw a handful of bands instead — lanes, rings,
// columns of lights — and need each band's level as one number per frame, in a
// unit that does not change with the window. Each frame here is a Hann STFT
// frame; a band's level is the mean square of the signal inside it, estimated
// from the bins whose centre frequency falls in the band (Parseval), in
// decibels relative to a full-scale sine. A full-scale sine inside a band
// reads 0 dB there, whatever `fftSize` is.
// ============================================================================

import {type AnalysisInput, monoMix, nearestPowerOfTwo} from './signal';
import {hannWindow, scanSpectrum} from './spectrogram';

/** The bands `computeBandEnvelopes` measures and how often. */
export interface BandEnvelopeOptions {
  /**
   * `[minFreq, maxFreq]` pairs in Hz, each read on its own. When given,
   * `count`, `minFreq` and `maxFreq` are not read. A band reaching above
   * the Nyquist frequency is cut there, and one that lies above it holds
   * nothing.
   */
  bands?: readonly (readonly [number, number])[];
  /** Number of bands, spaced evenly on a log scale from `minFreq` to `maxFreq`. Default 8. */
  count?: number;
  /** Lowest edge of the log-spaced bands, in Hz. Default 40. */
  minFreq?: number;
  /** Highest edge of the log-spaced bands, in Hz. Default 16000, or the Nyquist frequency when lower. */
  maxFreq?: number;
  /** Seconds between frames. Default 0.02 (fifty frames a second). */
  hopSeconds?: number;
  /** STFT window size, a power of two. Default the power of two nearest 46 ms (2048 at 44.1 and 48 kHz). */
  fftSize?: number;
}

/** The level of each band over time (see {@link computeBandEnvelopes}). */
export interface BandEnvelopes {
  /** Each band's `[minFreq, maxFreq]` in Hz, as read: in the order given, or low to high. */
  bands: readonly (readonly [number, number])[];
  /** Frame centre times in seconds. */
  times: Float32Array;
  /**
   * Row-major levels in decibels relative to a full-scale sine:
   * `levels[frame * bands.length + band]`. Silence reads {@link BAND_FLOOR_DECIBELS}.
   */
  levels: Float32Array;
  /** Number of frames. */
  frames: number;
  /** Seconds between frames, as the hop in samples gives it. */
  hopSeconds: number;
}

/** The level a band reads when it holds nothing: −120 dB. */
export const BAND_FLOOR_DECIBELS = -120;

const DEFAULT_COUNT = 8;
const DEFAULT_MIN_FREQ = 40;
const DEFAULT_MAX_FREQ = 16000;
const DEFAULT_HOP_SECONDS = 0.02;

function logBands(count: number, minFreq: number, maxFreq: number): [number, number][] {
  const ratio = maxFreq / minFreq;
  const edge = (index: number) => (index === count ? maxFreq : minFreq * ratio ** (index / count));
  return Array.from({length: count}, (_, index) => [edge(index), edge(index + 1)] as [number, number]);
}

function resolveBands(options: BandEnvelopeOptions, nyquist: number): [number, number][] {
  if (options.bands) {
    if (options.bands.length === 0) throw new RangeError('computeBandEnvelopes needs at least one band');
    return options.bands.map(([low, high]) => {
      if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high <= low) {
        throw new RangeError(`computeBandEnvelopes band [${low}, ${high}] must have 0 <= minFreq < maxFreq`);
      }
      return [low, low < nyquist ? Math.min(high, nyquist) : high];
    });
  }
  const count = options.count ?? DEFAULT_COUNT;
  if (!Number.isInteger(count) || count < 1) throw new RangeError('computeBandEnvelopes count must be a positive integer');
  const minFreq = options.minFreq ?? DEFAULT_MIN_FREQ;
  const maxFreq = options.maxFreq ?? DEFAULT_MAX_FREQ;
  if (!Number.isFinite(minFreq) || !Number.isFinite(maxFreq) || minFreq <= 0 || maxFreq <= minFreq) {
    throw new RangeError('computeBandEnvelopes minFreq and maxFreq must be finite, with 0 < minFreq < maxFreq');
  }
  return logBands(count, minFreq, minFreq < nyquist ? Math.min(maxFreq, nyquist) : maxFreq);
}

/**
 * How loud each frequency band of a recording is, frame by frame: the level
 * a lane, a ring or a column of lights draws.
 *
 * ```ts
 * const {bands, times, levels} = computeBandEnvelopes(clip.channels()!, clip.sampleRate, {count: 6});
 * const frame = Math.round((player.currentTime - times[0]) / 0.02);
 * const lowest = levels[frame * bands.length]; // dB; 0 is a full-scale sine
 * ```
 *
 * Channels are mixed to mono. A band holding no bin centre at this
 * `fftSize` reads the bin nearest its middle, so a narrow low band is still
 * read; raise `fftSize` to separate such bands.
 */
export function computeBandEnvelopes(input: AnalysisInput, sampleRate: number, options: BandEnvelopeOptions = {}): BandEnvelopes {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('computeBandEnvelopes sampleRate must be a positive finite number');
  }
  const hopSeconds = options.hopSeconds ?? DEFAULT_HOP_SECONDS;
  if (!Number.isFinite(hopSeconds) || hopSeconds <= 0) throw new RangeError('computeBandEnvelopes hopSeconds must be a positive finite number');
  const fftSize = options.fftSize ?? nearestPowerOfTwo(0.046 * sampleRate, 64);
  if (!Number.isInteger(fftSize) || fftSize < 64 || (fftSize & (fftSize - 1)) !== 0) {
    throw new RangeError('computeBandEnvelopes fftSize must be a power of two of at least 64');
  }
  const bands = resolveBands(options, sampleRate / 2);
  const hopSize = Math.max(1, Math.round(hopSeconds * sampleRate));
  const frozen = Object.freeze(bands.map(band => Object.freeze(band) as readonly [number, number]));
  const mono = monoMix(input);
  if (mono.length === 0) {
    return {bands: frozen, times: new Float32Array(0), levels: new Float32Array(0), frames: 0, hopSeconds: hopSize / sampleRate};
  }

  // The bins each band sums: those whose centre lies in [minFreq, maxFreq) — the top band's maxFreq included —
  // else the one bin nearest the band's middle.
  const binCount = fftSize / 2 + 1;
  const binHz = sampleRate / fftSize;
  const ranges = bands.map(([low, high], index) => {
    if (low >= sampleRate / 2) return {first: 0, end: -1}; // A band the sample rate cannot hold sums no bin.
    const last = index === bands.length - 1 || high >= sampleRate / 2;
    const first = Math.ceil(low / binHz - 1e-9);
    const end = last ? Math.floor(high / binHz + 1e-9) : Math.ceil(high / binHz - 1e-9) - 1;
    if (end >= first) return {first, end: Math.min(end, binCount - 1)};
    const nearest = Math.min(binCount - 1, Math.max(0, Math.round((low + high) / 2 / binHz)));
    return {first: nearest, end: nearest};
  });
  // Parseval with the window's energy: the mean square of a frame's signal in a band is Σ c·|X|² / (N · Σw²), with
  // c = 2 for a bin that stands for itself and its mirror image and 1 for DC and Nyquist. A full-scale sine's is ½.
  let windowEnergy = 0;
  for (const value of hannWindow(fftSize)) windowEnergy += value * value;
  const scale = 1 / (fftSize * windowEnergy * 0.5);

  const frameCount = mono.length >= fftSize ? 1 + Math.floor((mono.length - fftSize) / hopSize) : 1;
  const times = new Float32Array(frameCount);
  const levels = new Float32Array(frameCount * bands.length);
  scanSpectrum(mono, sampleRate, {fftSize, hopSize}, (frame, magnitudes, seconds) => {
    times[frame] = seconds;
    for (let band = 0; band < ranges.length; band++) {
      const {first, end} = ranges[band]!;
      let energy = 0;
      for (let bin = first; bin <= end; bin++) {
        const magnitude = magnitudes[bin]!;
        energy += (bin === 0 || bin === binCount - 1 ? 1 : 2) * magnitude * magnitude;
      }
      const relative = energy * scale;
      levels[frame * bands.length + band] = relative > 0 ? Math.max(BAND_FLOOR_DECIBELS, 10 * Math.log10(relative)) : BAND_FLOOR_DECIBELS;
    }
  });
  return {bands: frozen, times, levels, frames: frameCount, hopSeconds: hopSize / sampleRate};
}
