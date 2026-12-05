// ============================================================================
// detectOnsets — spectral-flux onset detection with an adaptive threshold.
//
//   1. STFT (reuses computeSpectrogram).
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

import {computeSpectrogram} from './spectrogram';

export interface OnsetOptions {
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
  channel: Float32Array,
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
  channel: Float32Array,
  sampleRate: number,
  options: OnsetOptions = {},
): OnsetEvent[] {
  const fftSize = Math.max(2, Math.floor(options.fftSize ?? 1024));
  const hopSize = Math.max(1, Math.floor(options.hopSize ?? fftSize / 2));
  const windowFrames = Math.max(1, Math.floor(options.windowFrames ?? 6));
  const thresholdFactor = options.thresholdFactor ?? 1.5;
  const minInterval = options.minIntervalSeconds ?? 0.03;
  const minStrength = options.minStrength ?? 0;
  if (!Number.isFinite(minStrength) || minStrength < 0 || minStrength > 1) {
    throw new RangeError('onset minStrength must be between 0 and 1');
  }

  // Whole hops of silence, at least one window: the first frame holds nothing,
  // and every frame of the channel itself keeps its place on the hop grid, so
  // a channel that already begins with a window of silence reads as it did.
  const leadFrames = (options.fromSilence ?? true) && channel.length > 0 ? Math.ceil(fftSize / hopSize) : 0;
  let signal = channel;
  if (leadFrames > 0) {
    signal = new Float32Array(leadFrames * hopSize + Math.max(channel.length, fftSize));
    signal.set(channel, leadFrames * hopSize);
  }
  const spec = computeSpectrogram(signal, sampleRate, {fftSize, hopSize});
  const {magnitudes, binsPerFrame} = spec;
  const frames = spec.times.length;
  if (frames < 2) return [];
  /** Center of a frame in seconds of the channel itself; a frame that ends in the lead reads as the start. */
  const secondsAt = (frame: number): number =>
    Math.max(0, Math.fround(((frame - leadFrames) * hopSize + fftSize / 2) / sampleRate));

  const binHz = sampleRate / fftSize;
  const minFreq = options.minFreq ?? 0;
  const maxFreq = options.maxFreq ?? sampleRate / 2;
  if (!Number.isFinite(minFreq) || !Number.isFinite(maxFreq) || minFreq < 0 || maxFreq < minFreq) {
    throw new RangeError('onset minFreq and maxFreq must be finite, with 0 <= minFreq <= maxFreq');
  }
  const lowBin = Math.max(0, Math.ceil(minFreq / binHz - 1e-9));
  const highBin = Math.min(binsPerFrame - 1, Math.floor(maxFreq / binHz + 1e-9));
  if (highBin < lowBin) {
    throw new RangeError(
      `the band ${minFreq}-${maxFreq} Hz holds no FFT bin at fftSize ${fftSize} (${binHz.toFixed(1)} Hz per bin); raise fftSize or widen the band`,
    );
  }

  // --- Spectral flux (half-wave rectified) + per-frame spectral magnitude ---
  // The scale — the largest rise, the mean magnitude — is taken over the
  // channel's own frames past its first, as it is without the lead, so the
  // rise out of the silence before a channel cut mid-sound does not dwarf the
  // onsets inside it.
  const flux = new Float32Array(frames);
  let fluxMax = 0;
  let fluxPeak = 0;
  let leadPeak = 0;
  let totalMagnitude = 0;
  for (let f = 1; f < frames; f++) {
    let sum = 0;
    let frameMag = 0;
    const cur = f * binsPerFrame;
    const prev = (f - 1) * binsPerFrame;
    for (let b = lowBin; b <= highBin; b++) {
      const m = magnitudes[cur + b];
      frameMag += m;
      const diff = m - magnitudes[prev + b];
      if (diff > 0) sum += diff;
    }
    flux[f] = sum;
    if (f <= leadFrames) {
      if (flux[f] > leadPeak) leadPeak = flux[f];
      continue;
    }
    totalMagnitude += frameMag;
    if (sum > fluxMax) fluxMax = sum;
    // The stored (single-precision) peak, so the strongest onset reads exactly 1.
    if (flux[f] > fluxPeak) fluxPeak = flux[f];
  }
  if (fluxMax <= 0) {
    // Nothing rises after the first sample — a single hit and its decay: that rise is the scale.
    fluxMax = leadPeak;
    fluxPeak = leadPeak;
  }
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
  for (let f = 1; f < frames; f++) {
    let mean = 0;
    let count = 0;
    // The channel's own frames average over themselves, as they do without the lead.
    const lo = Math.max(f > leadFrames ? leadFrames : 0, f - windowFrames);
    const hi = Math.min(frames - 1, f + windowFrames);
    for (let j = lo; j <= hi; j++) {
      mean += flux[j];
      count++;
    }
    mean = count > 0 ? mean / count : 0;
    const threshold = Math.max(mean * thresholdFactor + delta, energyFloor);

    const isPeak =
      flux[f] > threshold &&
      flux[f] >= flux[f - 1] &&
      (f + 1 >= frames || flux[f] >= flux[f + 1]);
    if (!isPeak) continue;
    const strength = Math.min(1, flux[f] / fluxPeak);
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
