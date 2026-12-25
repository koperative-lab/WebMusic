import {createFFT, hannWindow, type FFT} from '@webmusic/kernel/processor-worklet';
import {positiveOption, readable, validateSampleRate} from './analysis-input';

// Symmetric half-sample interpolation of the autocorrelation. A narrow
// periodic peak may land halfway between samples while a later multiple
// lands exactly on a sample. Comparing only integer peaks favours octaves.
const halfTaps = /* @__PURE__ */ (() => {
  const radius = 12, window = hannWindow(4 * radius);
  const weights = Float64Array.from({length: radius}, (_, i) =>
    (i % 2 ? -1 : 1) * window[2 * radius + 2 * i + 1] / (i + .5));
  const scale = 2 * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < radius; i++) weights[i] /= scale;
  return weights;
})();

function midpoint(curve: Float32Array, k: number): number {
  let value = 0;
  for (let i = 0; i < halfTaps.length; i++) {
    value += halfTaps[i] * (curve[Math.abs(k - i)] + curve[k + 1 + i]);
  }
  return value;
}

// Two silent ends can correlate perfectly after DC removal. A long-lag
// comparison must include some variation at each end of the frame.
function edgeSpan(frame: Float32Array, from: number, step: number, half: number, threshold: number) {
  let i = 1;
  while (i < half && Math.abs(frame[from + i * step] - frame[from]) < threshold) i++;
  return i + 1;
}

// On a broad, noisy peak, the highest individual sample can be several
// cents off centre. Fit three equal-width averages inside the same lobe.
function refinePeriod(curve: Float32Array, period: number, extent: number): number {
  const k = Math.round(period);
  const limit = Math.min(64, Math.floor(k / 12), extent - k);
  const floor = .75 * curve[k];
  let span = 0;
  while (span < limit && curve[k - span - 1] > floor && curve[k + span + 1] > floor) span++;
  const radius = Math.floor((span - 1) / 3);
  if (radius < 1) return period;
  const width = 2 * radius + 1;
  let left = 0, centre = 0, right = 0;
  for (let i = k - radius; i <= k + radius; i++) {
    left += curve[i - width];
    centre += curve[i];
    right += curve[i + width];
  }
  if (centre <= left || centre <= right) return period;
  return k + width * .5 * (right - left) / (2 * centre - left - right);
}

/** The range and the periodicity at which `detectPitch` reports a fundamental. */
export interface PitchDetectionOptions {
  /** Accept fundamentals at or above this frequency in Hz. */
  minFrequency?: number;
  /** Accept fundamentals at or below this frequency in Hz. */
  maxFrequency?: number;
  /** Minimum periodicity to report a frequency, from 0 to 1. Default 0.6. */
  clarityThreshold?: number;
}

/** The fundamental of one frame, and how periodic the frame is. */
export interface PitchDetection {
  /** Estimated fundamental in Hz, or zero for an unvoiced or rejected frame. */
  frequency: number;
  /** Normalized periodicity, retained even if the frequency is rejected. */
  clarity: number;
}

export function validatePitchOptions(frameSize: number, options: PitchDetectionOptions) {
  // Linear autocorrelation needs zero padding to twice the frame length.
  // Kernel supports transforms of up to 65536 complex samples.
  if (!Number.isInteger(frameSize) || frameSize < 2 || frameSize > 32768) {
    throw new RangeError('Pitch frameSize must be an integer from 2 to 32768.');
  }
  const {minFrequency, maxFrequency, clarityThreshold = .6} = options;
  if (minFrequency !== undefined) positiveOption(minFrequency, 'Pitch minFrequency');
  if (maxFrequency !== undefined) positiveOption(maxFrequency, 'Pitch maxFrequency');
  if (minFrequency !== undefined && maxFrequency !== undefined && minFrequency > maxFrequency) {
    throw new RangeError('Pitch minFrequency must not be above maxFrequency.');
  }
  if (!Number.isFinite(clarityThreshold) || clarityThreshold < 0 || clarityThreshold > 1) {
    throw new RangeError('Pitch clarityThreshold must be between 0 and 1.');
  }
}

export function validatePitchInput(frame: Float32Array, sampleRate: number) {
  if (!(frame instanceof Float32Array)) throw new TypeError('Pitch analysis requires Float32Array PCM.');
  validateSampleRate(sampleRate);
}

export function acceptedPitch(frequency: number, clarity: number, options: PitchDetectionOptions): number {
  return clarity >= (options.clarityThreshold ?? .6) && frequency >= (options.minFrequency ?? 0)
    && frequency <= (options.maxFrequency ?? Infinity) && Number.isFinite(frequency) ? frequency : 0;
}

/**
 * Linear autocorrelation and normalized square difference (McLeod pitch
 * method). One tracker belongs to one contiguous stream. Its buffers and
 * result are reused, so callers copy values before the next detection.
 */
export class FundamentalTracker {
  private readonly fft: FFT;
  private readonly real: Float32Array;
  private readonly imag: Float32Array;
  private readonly energy: Float64Array;
  private readonly result: PitchDetection = {frequency: 0, clarity: 0};
  private previous = 0;
  private readonly options: PitchDetectionOptions;

  constructor(readonly frameSize: number, options: PitchDetectionOptions = {}) {
    validatePitchOptions(frameSize, options);
    this.options = {...options};
    const size = 2 ** Math.ceil(Math.log2(2 * frameSize));
    this.fft = createFFT(size);
    this.real = new Float32Array(size);
    this.imag = new Float32Array(size);
    this.energy = new Float64Array(frameSize + 1);
  }

  private finish(frequency = 0, clarity = 0, sampleRate = 0): PitchDetection {
    this.result.clarity = Math.max(0, Math.min(1, clarity));
    // The period of a steady tone is read up to 0.017 samples off, which
    // would reject a tone exactly on an inclusive bound. On nearly perfectly
    // periodic frames, correct 0.02 samples, and at least a quarter cent.
    if (clarity >= .999 && frequency > 0) {
      const {minFrequency, maxFrequency} = this.options;
      const margin = Math.max(2 ** (.25 / 1200), 1 + .02 * frequency / sampleRate);
      if (minFrequency !== undefined && frequency < minFrequency && frequency * margin >= minFrequency) {
        frequency = minFrequency;
      } else if (maxFrequency !== undefined && frequency > maxFrequency && frequency <= maxFrequency * margin) {
        frequency = maxFrequency;
      }
    }
    this.previous = this.result.frequency = acceptedPitch(frequency, this.result.clarity, this.options);
    return this.result;
  }

  detect(frame: Float32Array, sampleRate: number, start = 0): PitchDetection {
    validatePitchInput(frame, sampleRate);
    const length = Math.min(this.frameSize, frame.length - start);
    if (length < 8) return this.finish();
    frame = readable(frame);
    const highFraction = this.autocorrelate(frame, start, length);
    if (highFraction === null) return this.finish();
    const {energy, real} = this;
    // A low string can have a stronger second harmonic and just under
    // two cycles in a frame. Keep at least 1/8 frame and 64 overlapping
    // samples when extending the search past half the window.
    const half = Math.floor(length / 2);
    const threshold = .025 * Math.sqrt(energy[length] / length);
    const overlap = Math.max(64, Math.ceil(length / 8),
      edgeSpan(frame, start, 1, half, threshold),
      edgeSpan(frame, start + length - 1, -1, half, threshold));
    const last = Math.max(half, length - overlap);
    const extent = Math.min(last + 64, length - 1);
    for (let lag = 0; lag <= extent; lag++) {
      const sum = energy[length - lag] + (energy[length] - energy[lag]);
      real[lag] = sum > 0 ? 2 * real[lag] / sum : 0;
    }
    return this.findPeriod(half, last, extent, highFraction, sampleRate);
  }

  // Leave the autocorrelation in real and return the fraction of energy
  // above 80% of Nyquist, where interpolation loses precision.
  private autocorrelate(frame: Float32Array, start: number, length: number): number | null {
    const {real, imag, energy, fft} = this;
    let mean = 0;
    for (let i = 0; i < length; i++) mean += frame[start + i];
    mean /= length;
    for (let i = 0; i < length; i++) {
      real[i] = frame[start + i] - mean;
      energy[i + 1] = energy[i] + real[i] * real[i];
    }
    const total = energy[length];
    if (total <= length * 1e-16) return null;
    // Protect Float32 FFT power bins even for unnormalized PCM.
    if (total > 1e16) {
      const gain = 1 / Math.sqrt(total);
      for (let i = 0; i < length; i++) real[i] *= gain;
      for (let i = 1; i <= length; i++) energy[i] /= total;
    }
    real.fill(0, length);
    imag.fill(0);
    fft.forward(real, imag);
    let high = 0, power = 0;
    for (let k = 0; k < real.length; k++) {
      real[k] = real[k] * real[k] + imag[k] * imag[k];
      power += real[k];
      if (k > .4 * real.length && k < .6 * real.length) high += real[k];
    }
    imag.fill(0);
    fft.inverse(real, imag);

    return high / power;
  }

  private findPeriod(half: number, last: number, extent: number, highFraction: number, sampleRate: number): PitchDetection {
    const {real, imag, energy} = this;
    // Skip the zero-lag lobe. A periodic waveform also matches at 2T, 3T,
    // etc. Estimate all peaks before applying frequency bounds so an
    // out-of-band fundamental cannot be folded into an allowed octave.
    let first = 1;
    while (first <= last && real[first] > 0) first++;
    let count = 0, best = 0;
    for (let i = first + 1; i <= last;) {
      if (real[i] <= 0) { i++; continue; }
      // Keep the strongest peak of each positive lobe. Noise creates
      // spurious local peaks on the rising edge of a long bass period.
      let k = i;
      while (++i <= last && real[i] > 0) if (real[i] > real[k]) k = i;
      if (real[k + 1] > real[k]) continue;
      let left = real[k - 1], centre = real[k], right = real[k + 1];
      let lag = k, step = 1;
      if (centre > .4 && k + halfTaps.length <= extent) {
        const a = midpoint(real, k - 1), b = midpoint(real, k);
        step = .5;
        if (a > centre && a >= b) { right = centre; centre = a; lag -= step; }
        else if (b > centre) { left = centre; centre = b; lag += step; }
        else { left = a; right = b; }
      }
      if (centre <= left && centre <= right) continue;
      // Fit a cosine at sharp peaks. Its parabolic limit is more stable
      // for long periods where consecutive values are nearly identical.
      const cosine = (left + right) / (2 * centre);
      let delta, strength;
      if (cosine > -.99 && cosine < .98) {
        const sine = .5 * (right - left) / Math.sqrt(1 - cosine * cosine);
        delta = Math.atan2(sine, centre) / Math.acos(cosine);
        strength = Math.sqrt(centre * centre + sine * sine);
      } else {
        delta = .5 * (right - left) / (2 * centre - left - right);
        strength = centre + .25 * (right - left) * delta;
      }
      strength = Math.min(1, strength);
      // The shrinking overlap at long lags needs a more convincing
      // match. Raise the floor from .8 at half to .98 at 7/8 frame.
      if (k > half && strength < .8 + .24 * (k - half) / half) continue;
      // The inverse transform's imaginary part and the prefix energies
      // are no longer needed. Store the candidates there in lag order.
      imag[count] = lag + step * delta;
      energy[count + 1] = strength;
      count++;
      best = Math.max(best, strength);
    }
    if (!count) return this.finish();

    // Prefer the shortest near-optimal period. In noisy frames a nearby
    // previous estimate can resolve a weakly supported octave jump. Equal
    // peaks still favour the shortest period, allowing real octave changes.
    // Near-Nyquist energy limits interpolation accuracy on sharp edges.
    const noise = 1 - best;
    const edges = Math.max(0, 5 * highFraction - noise);
    const tolerance = .003 + .18 * noise + Math.min(.15, edges);
    const prior = this.previous ? sampleRate / this.previous : 0;
    let selected = -1;
    for (let i = 0; i < count; i++) {
      const score = energy[i + 1];
      const nearby = Math.abs(imag[i] - prior) < .075 * prior;
      if (selected < 0 && score >= best - tolerance * (nearby ? 2 : 1)) selected = i;
      if (nearby && selected >= 0 && score > energy[selected + 1] + tolerance * .5) selected = i;
    }
    if (selected < 0) return this.finish();
    const clarity = energy[selected + 1];
    const period = clarity < .99 ? refinePeriod(real, imag[selected], extent) : imag[selected];
    return this.finish(sampleRate / period, clarity, sampleRate);
  }
}

/** Estimate one monophonic frame without carrying history into later calls. */
export function detectPitch(
  frame: Float32Array, sampleRate: number, options: PitchDetectionOptions = {},
): PitchDetection {
  validatePitchInput(frame, sampleRate);
  return new FundamentalTracker(Math.max(2, frame.length), options).detect(frame, sampleRate);
}
