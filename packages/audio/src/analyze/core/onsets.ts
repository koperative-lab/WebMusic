// ============================================================================
// detectOnsets — spectral-flux onset detection with an adaptive threshold.
//
//   1. STFT (shared with computeSpectrogram).
//   2. Spectral flux: per frame, sum of positive bin-to-bin magnitude
//      increases (half-wave rectified), giving an onset-detection function.
//   3. Adaptive threshold: a local mean over a sliding window plus a delta;
//      peaks of the flux above the threshold and locally maximal are onsets.
//
// ============================================================================

import {frameCountOption, validateSampleRate} from './analysis-input';
import {spectrumReader} from './spectrogram';

export interface OnsetOptions {
  /** Combine per-bin powers (default) or mix samples before the FFT. */
  channelMode?: 'energy' | 'mix';
  fftSize?: number;
  hopSize?: number;
  /** Sliding-window radius (frames) for the adaptive threshold. Default 6. */
  windowFrames?: number;
  /** Multiplier on the local mean flux. Default 1.5. */
  thresholdFactor?: number;
  /** Absolute floor added to the local mean. Default 0 (auto-scaled). */
  delta?: number;
  /** Minimum gap between onsets in seconds. Default 0.03 (30 ms). */
  minIntervalSeconds?: number;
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
 * Detect note/percussion onsets across one or more channels, returned as ascending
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
  validateSampleRate(sampleRate);
  const channels = Array.isArray(channel) ? channel : [channel];
  return pickOnsets(measureOnsets(channels, options), sampleRate, options);
}

export interface OnsetFrames {
  fftSize: number;
  hopSize: number;
  length: number;
  flux: Float32Array;
  levels: Float64Array;
}

/** Each flux value depends on two adjacent windows. Keep their summaries
 * across edits only where both still land on the same sample grid. */
export function measureOnsets(
  channels: Float32Array[],
  options: OnsetOptions,
  reuse?: {previous: OnsetFrames; prefix: number; suffix: number},
): OnsetFrames {
  const fftSize = frameCountOption(options.fftSize ?? 1024, 'fftSize', 2);
  const hopSize = frameCountOption(options.hopSize ?? fftSize / 2, 'hopSize');
  const read = spectrumReader(channels, fftSize, options);
  const length = channels[0].length;
  const frames = Math.max(1, 1 + Math.floor((length - fftSize) / hopSize));
  const flux = new Float32Array(frames);
  const levels = new Float64Array(frames);
  let first = 1, end = frames;
  if (reuse && reuse.previous.fftSize === fftSize && reuse.previous.hopSize === hopSize) {
    const {previous, prefix, suffix} = reuse;
    first = Math.max(1, 1 + Math.floor((prefix - fftSize) / hopSize));
    flux.set(previous.flux.subarray(0, first));
    levels.set(previous.levels.subarray(0, first));
    const shift = (length - previous.length) / hopSize;
    if (Number.isInteger(shift) && suffix >= fftSize + hopSize) {
      end = 1 + Math.ceil((length - suffix) / hopSize);
      flux.set(previous.flux.subarray(end - shift), end);
      levels.set(previous.levels.subarray(end - shift), end);
    }
  }

  if (first < end) {
    const previous = read((first - 1) * hopSize).slice();
    for (let f = first; f < end; f++) {
      const spectrum = read(f * hopSize);
      let sum = 0, level = 0;
      for (let b = 0; b < spectrum.length; b++) {
        level += spectrum[b];
        sum += Math.max(0, spectrum[b] - previous[b]);
      }
      previous.set(spectrum);
      flux[f] = sum;
      levels[f] = level;
    }
  }
  return {fftSize, hopSize, length, flux, levels};
}

/** Whole-clip floors and minimum spacing can affect peaks outside the edit. */
export function pickOnsets(
  {fftSize, hopSize, flux, levels}: OnsetFrames, sampleRate: number, options: OnsetOptions,
): number[] {
  const windowFrames = frameCountOption(options.windowFrames ?? 6, 'windowFrames');
  const thresholdFactor = options.thresholdFactor ?? 1.5;
  const minInterval = options.minIntervalSeconds ?? 0.03;

  for (const setting of [thresholdFactor, minInterval, options.delta ?? 0]) {
    if (!Number.isFinite(setting) || setting < 0) throw new RangeError('Expected finite nonnegative onset settings.');
  }
  const frames = flux.length;
  let fluxMax = 0;
  let totalMagnitude = 0;
  for (let f = 1; f < frames; f++) {
    if (!Number.isFinite(flux[f])) throw new RangeError('Non-finite spectral flux.');
    totalMagnitude += levels[f];
    if (flux[f] > fluxMax) fluxMax = flux[f];
  }
  if (fluxMax <= 0) return [];

  // Onset gating combines two floors:
  //  - a flux-relative floor (scales with the loudest transient), and
  //  - an *energy-relative* floor: a true onset's flux is a meaningful fraction
  //    of the average spectral magnitude, whereas a steady tone's frame-to-frame
  //    spectral-leakage flux is a tiny fraction. The energy floor suppresses the
  //    leakage "onsets" a sustained tone would otherwise trigger.
  const meanMagnitude = totalMagnitude / Math.max(1, frames - 1);
  const energyFloor = meanMagnitude * 0.04;
  const delta = options.delta ?? fluxMax * 0.02;

  // --- Adaptive threshold + peak picking ---
  const onsets: number[] = [];
  let lastOnsetTime = -Infinity;
  // Each flux value enters and leaves once even for a clip-wide radius.
  let left = 0, right = 0, sum = 0;
  for (let f = 1; f < frames; f++) {
    const lo = Math.max(0, f - windowFrames);
    const hi = Math.min(frames - 1, f + windowFrames);
    while (right <= hi) sum += flux[right++];
    while (left < lo) sum -= flux[left++];
    const mean = sum / (right - left);
    const threshold = Math.max(mean * thresholdFactor + delta, energyFloor);

    const isPeak =
      flux[f] > threshold &&
      flux[f] >= flux[f - 1] &&
      (f + 1 >= frames || flux[f] >= flux[f + 1]);
    const time = Math.fround((f * hopSize + fftSize / 2) / sampleRate);
    if (isPeak && time - lastOnsetTime >= minInterval) {
      onsets.push(time);
      lastOnsetTime = time;
    }
  }
  return onsets;
}
