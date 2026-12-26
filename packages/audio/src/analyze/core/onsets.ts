// ============================================================================
// detectOnsets — spectral-flux onset detection with an adaptive threshold.
//
//   1. STFT (shared with computeSpectrogram).
//   2. Spectral flux: per frame, sum of positive bin-to-bin magnitude
//      increases (half-wave rectified), giving an onset-detection function.
//   3. Adaptive threshold: a local mean over a sliding window plus a delta;
//      peaks of the flux above the threshold and locally maximal are onsets.
//
// The channel is read as beginning in silence, as it does when it is played,
// so sound on its first sample is an onset; `fromSilence: false` reads it as an
// excerpt of a longer signal instead, whose first frame cannot be one.
//
// `minFreq` / `maxFreq` confine the flux to one band, so the same detector
// answers "when did the low end rise" or "when did this band swell";
// `detectOnsetEvents` returns each onset with its strength, the height of its
// flux peak against the largest in the signal, and `minStrength` leaves the
// weak ones out — the swells of notes that beat inside the band among them.
//
// No dependencies beyond the shared STFT.
// ============================================================================

import {frameCountOption, nonNegativeOption, validateSampleRate, windowOption} from '../../core/dsp/analysis-input';
import {nearestPowerOfTwo} from './signal';
import {spectrumReader} from './spectrogram';

export interface OnsetOptions {
  /** Combine per-bin powers (default) or mix samples before the FFT. */
  channelMode?: 'energy' | 'mix';
  /** STFT window, a power of two. Default 1024 from 16 to 48 kHz, 512 (46 to 64 ms) below, and above the one nearest 23 ms. */
  fftSize?: number;
  /** Samples between frames. Default `fftSize / 2`. */
  hopSize?: number;
  /** Sliding-window radius (frames) for the adaptive threshold. Default 6. */
  windowFrames?: number;
  /** Multiplier on the local mean flux. Default 1.5. */
  thresholdFactor?: number;
  /** Absolute floor added to the local mean. Default 0 (auto-scaled). */
  delta?: number;
  /** Minimum gap between onsets in seconds. Default 0.03 (30 ms). */
  minIntervalSeconds?: number;
  /** Lowest frequency (Hz) whose rise counts. Default 0. */
  minFreq?: number;
  /** Highest frequency (Hz) whose rise counts. Default Nyquist. */
  maxFreq?: number;
  /**
   * Leave out onsets weaker than this share of the largest rise, 0…1.
   * Default 0: every onset. Two sustained notes that beat inside a band swell
   * as they do, and each swell is a weak onset; a floor of about 0.3 keeps
   * the struck ones. A weak onset left out does not hold back a strong one
   * that follows it inside `minIntervalSeconds`.
   */
  minStrength?: number;
  /**
   * Read the channel as preceded by silence, as it is when it is played, so
   * sound on its first sample is an onset. Default true. Pass false for an
   * excerpt cut out of a longer signal: its first frame is then context, not
   * an onset.
   */
  fromSilence?: boolean;
}

/** One detected onset (see {@link detectOnsetEvents}). */
export interface OnsetEvent {
  /** Onset time in seconds. */
  seconds: number;
  /**
   * Height of its flux peak relative to the largest in the signal, in (0, 1].
   * The rise out of the silence before the first sample is not the largest: it
   * is measured against the others and reads at most 1.
   */
  strength: number;
}

/** One populated onset-spacing bucket; an open end denotes the overflow bucket. */
export interface OnsetIntervalBin {
  startSeconds: number;
  endSeconds?: number;
  count: number;
}

export interface OnsetIntervalHistogramOptions {
  /** Bucket width in seconds. Default 0.05. */
  bucketSeconds?: number;
  /** Start of the final overflow bucket in seconds. Default 2. */
  overflowSeconds?: number;
}

/**
 * Count positive gaps between consecutive ascending onset times. This is
 * report data, not a playback follower or a UI chart.
 */
export function histogramOnsetIntervals(
  onsets: readonly number[],
  options: OnsetIntervalHistogramOptions = {},
): OnsetIntervalBin[] {
  const bucketSeconds = options.bucketSeconds ?? 0.05;
  const overflowSeconds = options.overflowSeconds ?? 2;
  if (!Number.isFinite(bucketSeconds) || bucketSeconds <= 0) {
    throw new RangeError('bucketSeconds must be a positive finite number');
  }
  if (!Number.isFinite(overflowSeconds) || overflowSeconds <= 0) {
    throw new RangeError('overflowSeconds must be a positive finite number');
  }
  const bucketCount = Math.ceil(overflowSeconds / bucketSeconds);
  if (bucketCount > 100_000) {
    throw new RangeError('onset interval histogram exceeds 100000 buckets');
  }
  const counts = new Array<number>(bucketCount + 1).fill(0);
  for (let index = 1; index < onsets.length; index += 1) {
    const gap = onsets[index]! - onsets[index - 1]!;
    if (Number.isFinite(gap) && gap > 0) {
      const bucket = gap >= overflowSeconds ? bucketCount : Math.floor(gap / bucketSeconds);
      counts[bucket]! += 1;
    }
  }
  return counts.flatMap((count, index) => {
    if (count === 0) return [];
    const startSeconds = index * bucketSeconds;
    return index === bucketCount
      ? [{startSeconds: overflowSeconds, count}]
      : [{startSeconds, endSeconds: Math.min(startSeconds + bucketSeconds, overflowSeconds), count}];
  });
}

/**
 * Detect note/percussion onsets in a single channel, returned as ascending
 * times in seconds.
 *
 * ```ts
 * const onsets = detectOnsets(clip.channelData(0)!, clip.sampleRate);
 * ```
 */
export function detectOnsets(
  channel: Float32Array | Float32Array[],
  sampleRate: number,
  options: OnsetOptions = {},
): number[] {
  return detectOnsetEvents(channel, sampleRate, options).map((event) => event.seconds);
}

/**
 * Detect onsets with their strength, in ascending time order. The times are
 * those of {@link detectOnsets} for the same options.
 *
 * ```ts
 * // When the low end rises, and how hard.
 * const low = detectOnsetEvents(mono, clip.sampleRate, {fftSize: 2048, hopSize: 256, maxFreq: 200});
 * ```
 */
export function detectOnsetEvents(
  channel: Float32Array | Float32Array[],
  sampleRate: number,
  options: OnsetOptions = {},
): OnsetEvent[] {
  const channels = Array.isArray(channel) ? channel : [channel];
  return pickOnsets(measureOnsets(channels, sampleRate, options), sampleRate, options);
}

export interface OnsetFrames {
  fftSize: number;
  hopSize: number;
  length: number;
  /** Frames that begin in the silence before the channel. */
  leadFrames: number;
  flux: Float32Array;
  levels: Float64Array;
}

/**
 * Where a frame begins. The window of silence before the channel is read in
 * equal steps, none longer than the hop, that center one frame on the first
 * sample: a sound there rises in it, however the hops fall.
 */
function frameStart({fftSize, hopSize, leadFrames}: Pick<OnsetFrames, 'fftSize' | 'hopSize' | 'leadFrames'>, frame: number): number {
  const from = frame - leadFrames;
  return from < 0 ? Math.round(from * fftSize / leadFrames) : from * hopSize;
}

// About 23 ms, and up to 64 ms where the rate is low: such a channel holds no high
// band in which an attack stands out, and in the low one a short window takes the
// ripple of notes that beat for onsets.
function defaultWindow(rate: number): number {
  return Math.max(nearestPowerOfTwo(0.0232 * rate), Math.min(1024, nearestPowerOfTwo(0.0464 * rate)));
}

/** Each flux value depends on two adjacent windows. Keep their summaries
 * across edits only where both still land on the same sample grid. */
export function measureOnsets(
  channels: Float32Array[],
  sampleRate: number,
  options: OnsetOptions,
  reuse?: {previous: OnsetFrames; prefix: number; suffix: number},
): OnsetFrames {
  validateSampleRate(sampleRate);
  const fftSize = windowOption(options.fftSize ?? defaultWindow(sampleRate), 'fftSize');
  const hopSize = frameCountOption(options.hopSize ?? fftSize / 2, 'hopSize');
  const read = spectrumReader(channels, fftSize, options);
  const length = channels[0].length;
  // Negative starts read silence without prepending a copy of each channel.
  const leadFrames = (options.fromSilence ?? true) && length ? 2 * Math.ceil(fftSize / 2 / hopSize) : 0;
  const grid = {fftSize, hopSize, leadFrames};
  const frames = leadFrames + Math.max(1, 1 + Math.floor((length - fftSize) / hopSize));
  const binsPerFrame = fftSize / 2 + 1;
  const binHz = sampleRate / fftSize;
  const minFreq = options.minFreq ?? 0;
  const maxFreq = options.maxFreq ?? sampleRate / 2;
  if (!Number.isFinite(minFreq) || !Number.isFinite(maxFreq) || minFreq < 0 || maxFreq < minFreq) {
    throw new RangeError('onset minFreq and maxFreq must be finite, with 0 <= minFreq <= maxFreq');
  }
  const lowBin = Math.max(0, Math.ceil(minFreq / binHz - 1e-9));
  const highBin = Math.min(binsPerFrame - 1, Math.floor(maxFreq / binHz + 1e-9));
  // A band the sample rate cannot hold is silent: it has no onsets. One too
  // narrow for the window would miss those it does have.
  if (highBin < lowBin && minFreq < sampleRate / 2) {
    throw new RangeError(
      `the band ${minFreq}-${maxFreq} Hz holds no FFT bin at fftSize ${fftSize} (${binHz.toFixed(1)} Hz per bin); raise fftSize or widen the band`,
    );
  }

  const flux = new Float32Array(frames);
  const levels = new Float64Array(frames);
  let first = 1, end = frames;
  if (reuse && reuse.previous.fftSize === fftSize && reuse.previous.hopSize === hopSize && reuse.previous.leadFrames === leadFrames) {
    const {previous, prefix, suffix} = reuse;
    // The frame after the last one that ends before the first changed sample.
    const before = prefix - fftSize;
    first = Math.max(1, leadFrames + 1 + Math.floor(before < 0 ? before * leadFrames / fftSize : before / hopSize));
    flux.set(previous.flux.subarray(0, first));
    levels.set(previous.levels.subarray(0, first));
    const shift = (length - previous.length) / hopSize;
    if (Number.isInteger(shift) && suffix >= fftSize + hopSize) {
      end = leadFrames + 1 + Math.ceil((length - suffix) / hopSize);
      flux.set(previous.flux.subarray(end - shift), end);
      levels.set(previous.levels.subarray(end - shift), end);
    }
  }

  if (first < end) {
    const previous = read(frameStart(grid, first - 1)).slice();
    for (let f = first; f < end; f++) {
      const spectrum = read(frameStart(grid, f));
      let sum = 0, level = 0;
      for (let b = lowBin; b <= highBin; b++) {
        level += spectrum[b];
        sum += Math.max(0, spectrum[b] - previous[b]);
      }
      previous.set(spectrum);
      flux[f] = sum;
      levels[f] = level;
    }
  }
  return {fftSize, hopSize, length, leadFrames, flux, levels};
}

/** Global thresholds and spacing apply even where frame data was reused. */
export function pickOnsets(measured: OnsetFrames, sampleRate: number, options: OnsetOptions): OnsetEvent[] {
  const {fftSize, flux, levels, leadFrames} = measured;
  const windowFrames = frameCountOption(options.windowFrames ?? 6, 'windowFrames');
  const thresholdFactor = nonNegativeOption(options.thresholdFactor ?? 1.5, 'onset thresholdFactor');
  const minInterval = nonNegativeOption(options.minIntervalSeconds ?? 0.03, 'onset minIntervalSeconds');
  nonNegativeOption(options.delta ?? 0, 'onset delta');
  const frames = flux.length;
  const minStrength = options.minStrength ?? 0;
  if (!Number.isFinite(minStrength) || minStrength < 0 || minStrength > 1) {
    throw new RangeError('onset minStrength must be between 0 and 1');
  }

  const secondsAt = (frame: number): number =>
    Math.max(0, Math.fround((frameStart(measured, frame) + fftSize / 2) / sampleRate));
  // Use the original frames to scale the peaks. The rise out of silence
  // must not drown the softer notes inside a recording.
  let fluxMax = 0;
  let leadPeak = 0;
  let totalMagnitude = 0;
  for (let f = 1; f < frames; f++) {
    if (f <= leadFrames) {
      leadPeak = Math.max(leadPeak, flux[f]);
      continue;
    }
    totalMagnitude += levels[f];
    fluxMax = Math.max(fluxMax, flux[f]);
  }
  if (!fluxMax) fluxMax = leadPeak;
  if (fluxMax <= 0) return [];

  // Onset gating combines two floors:
  //  - a flux-relative floor (scales with the loudest transient), and
  //  - an *energy-relative* floor: a true onset's flux is a meaningful fraction
  //    of the average spectral magnitude, whereas a steady tone's frame-to-frame
  //    spectral-leakage flux is a tiny fraction. The energy floor suppresses the
  //    leakage "onsets" a sustained tone would otherwise trigger.
  const meanMagnitude = totalMagnitude / Math.max(1, frames - leadFrames - 1);
  const energyFloor = meanMagnitude * 0.04;
  const delta = options.delta ?? fluxMax * 0.02;

  // --- Adaptive threshold + peak picking ---
  const onsets: OnsetEvent[] = [];
  let lastOnsetTime = -Infinity;
  // Each flux value enters and leaves once even for a clip-wide radius.
  let left = 0, right = 0, sum = 0;
  for (let f = 1; f < frames; f++) {
    const lo = Math.max(f > leadFrames ? leadFrames : 0, f - windowFrames);
    const hi = Math.min(frames - 1, f + windowFrames);
    while (right <= hi) sum += flux[right++];
    while (left < lo) sum -= flux[left++];
    const mean = sum / (right - left);
    const threshold = Math.max(mean * thresholdFactor + delta, energyFloor);

    const isPeak =
      flux[f] > threshold &&
      flux[f] >= flux[f - 1] &&
      (f + 1 >= frames || flux[f] >= flux[f + 1]);
    if (!isPeak) continue;
    const strength = Math.min(1, flux[f] / fluxMax);
    // Before the gap test: an onset that is left out holds nothing back.
    if (strength < minStrength) continue;
    const seconds = secondsAt(f);
    if (seconds - lastOnsetTime >= minInterval) {
      onsets.push({seconds, strength});
      lastOnsetTime = seconds;
    }
  }
  return onsets;
}
