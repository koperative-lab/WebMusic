/** One approximate attack observation from successive analyser snapshots. */
export interface TransientObservation {
  strength: number;
  threshold: number;
  hit: boolean;
  intervalMs?: number;
}

export interface TransientInput {
  /** Monotonic sampling timestamp in milliseconds. */
  time: number;
  /** Linear RMS of the current time-domain window. */
  rms: number;
  /** Byte FFT bins from the same analyser. */
  frequencyData: Uint8Array;
}

export interface TransientDetector {
  observe(input: TransientInput, sensitivity?: number, minIntervalMs?: number): TransientObservation;
  reset(): void;
}

/** Confine a detector to one frequency band of the analyser's frames. */
export interface TransientDetectorOptions {
  /** Lowest frequency (Hz) whose rise counts. Default 0. */
  minFreq?: number;
  /** Highest frequency (Hz) whose rise counts. Default Nyquist. */
  maxFreq?: number;
  /** Sample rate of the analyser's context; required with `minFreq` or `maxFreq`, to place the bins. */
  sampleRate?: number;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/**
 * Streaming onset cue, not an offline beat detector. The borrowed analyser's
 * smoothing and polling interval limit how sharply an attack can be located.
 *
 * With a band, only the rise of that band's bins counts, and the rise of the
 * full-band RMS — which a hit anywhere in the spectrum moves — is left out:
 * one detector below 150 Hz, one over 1.5–6 kHz and one above 7 kHz give live
 * low, mid and high attack cues from one analyser.
 */
export function createTransientDetector(options: TransientDetectorOptions = {}): TransientDetector {
  const banded = options.minFreq !== undefined || options.maxFreq !== undefined;
  const minFreq = options.minFreq ?? 0;
  const maxFreq = options.maxFreq ?? Number.POSITIVE_INFINITY;
  if (banded) {
    if (!Number.isFinite(options.sampleRate) || options.sampleRate! <= 0) {
      throw new TypeError('A transient band needs the sampleRate of the analyser context');
    }
    if (!Number.isFinite(minFreq) || minFreq < 0 || !(maxFreq > minFreq)) {
      throw new RangeError('Transient minFreq and maxFreq must satisfy 0 <= minFreq < maxFreq');
    }
  }
  /** First and last bin of the band for a frame of `count` bins (bin 0, DC, never counts). */
  const rangeOf = (count: number): [number, number] => {
    if (!banded) return [1, count - 1];
    const binHz = options.sampleRate! / 2 / count;
    return [Math.max(1, Math.ceil(minFreq / binHz - 1e-9)), Math.min(count - 1, Math.floor(maxFreq / binHz + 1e-9))];
  };
  let previousBins: Uint8Array | undefined;
  let previousRms = 0;
  let previousStrength = 0;
  let lastHitAt: number | undefined;

  return {
    observe(input, sensitivity = 0.55, minIntervalMs = 160) {
      const bins = input.frequencyData;
      if (!Number.isFinite(input.time) || !Number.isFinite(input.rms) || input.rms < 0 || bins.length === 0) {
        throw new TypeError('Transient input needs a finite time, RMS and nonempty FFT frame');
      }
      if (!Number.isFinite(sensitivity) || !Number.isFinite(minIntervalMs)) {
        throw new TypeError('Transient sensitivity and minimum interval must be finite');
      }
      const threshold = 0.08 + (1 - clamp(sensitivity, 0, 1)) * 0.28;
      if (!previousBins || previousBins.length !== bins.length) {
        previousBins = bins.slice();
        previousRms = input.rms;
        previousStrength = 0;
        lastHitAt = undefined;
        return {strength: 0, threshold, hit: false};
      }

      const [first, last] = rangeOf(bins.length);
      let rise = 0;
      for (let index = first; index <= last; index += 1) {
        rise += Math.max(0, bins[index]! - previousBins[index]!);
      }
      const flux = rise / ((last - first + 1 > 0 ? last - first + 1 : 1) * 255);
      const rmsRise = banded ? 0 : Math.max(0, input.rms - previousRms);
      const strength = input.rms < 0.005 ? 0 : clamp(flux * 7 + rmsRise * 3, 0, 1);
      const interval = lastHitAt === undefined ? undefined : input.time - lastHitAt;
      const hit = strength >= threshold && previousStrength < threshold &&
        (interval === undefined || interval >= clamp(minIntervalMs, 50, 1_000));

      previousBins = bins.slice();
      previousRms = input.rms;
      previousStrength = strength;
      if (hit) lastHitAt = input.time;
      return {strength, threshold, hit, ...(hit && interval !== undefined ? {intervalMs: interval} : {})};
    },
    reset() {
      previousBins = undefined;
      previousRms = 0;
      previousStrength = 0;
      lastHitAt = undefined;
    },
  };
}
