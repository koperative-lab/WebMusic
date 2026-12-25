import {median, nextPowerOfTwo} from './signal';
import {createFftJsBackend, hannWindow} from './spectrogram';

/** A spectral target at a time in seconds in the supplied PCM channel. */
export interface PitchTarget {
  readonly time: number;
  readonly hz: number;
  /** Expected partial amplitudes relative to the fundamental, beginning with 1. */
  readonly harmonics?: readonly number[];
}

/** The window and the tolerances of `verifyPitchCurve`. */
export interface PitchVerificationOptions {
  /** Centered Hann window. Default 0.16 seconds, at most 262144 samples. */
  readonly windowSeconds?: number;
  /** Maximum absolute pitch error. Default 10 cents. */
  readonly toleranceCents?: number;
  /** Maximum absolute difference between each expected and measured ratio. Default 0.08. */
  readonly harmonicTolerance?: number;
  /** Minimum peak sine amplitude in linear PCM units. Default 0.001. */
  readonly minAmplitude?: number;
}

/** One point of `verifyPitchCurve`: the frequency expected there and the one measured. */
export interface PitchCheck {
  readonly time: number;
  readonly hz: number;
  readonly measuredHz: number | null;
  /** Signed error. Positive means sharp. */
  readonly cents: number | null;
  readonly amplitude: number;
  readonly ratios: readonly number[];
  readonly pass: boolean;
  readonly reason?: 'window' | 'missing' | 'pitch' | 'harmonics';
}

/** Whether every point of `verifyPitchCurve` held, and each of them. */
export interface PitchVerification {
  readonly pass: boolean;
  readonly checks: readonly PitchCheck[];
}

/** Three-bin parabolic interpolation of magnitude at a fractional FFT bin. */
function magnitude(spectrum: Float32Array, position: number): number {
  const k = Math.round(position);
  const x = position - k;
  const level = spectrum[k]!;
  const left = spectrum[k - 1] ?? level;
  const right = spectrum[k + 1] ?? level;
  return Math.max(0, level + .5 * x * (right - left + x * (left + right - 2 * level)));
}

// Look for actual local maxima before comparing to the requested frequency.
// Zero padding sharpens interpolation but does not resolve overlapping tones.
function peaksOf(spectrum: Float32Array, minMagnitude: number) {
  let maximum = 0;
  const floor: number[] = [];
  const stride = Math.max(1, Math.floor(spectrum.length / 512));
  for (let k = 0; k < spectrum.length; k++) {
    maximum = Math.max(maximum, spectrum[k]!);
    if (k % stride === 0) floor.push(spectrum[k]!);
  }
  // Reject the Hann sidelobes of the strongest sinusoid and broadband noise.
  const threshold = Math.max(minMagnitude, .04 * maximum, 6 * median(floor));
  const peaks: number[] = [];
  for (let k = 1; k < spectrum.length - 1; k++) {
    const left = spectrum[k - 1]!, mid = spectrum[k]!, right = spectrum[k + 1]!;
    if (mid < threshold || mid <= left || mid < right) continue;
    const shift = .5 * (left - right) / (left - 2 * mid + right);
    peaks.push(k + shift);
  }
  return peaks;
}

/**
 * Compare a channel to expected frequencies along a glide or inside a chord.
 * Each point checks a spectral peak. Overtones shared by voices cannot be
 * attributed to a particular source, so check timbre on isolated channels.
 */
export function verifyPitchCurve(
  samples: Float32Array,
  sampleRate: number,
  points: readonly PitchTarget[],
  options: PitchVerificationOptions = {},
): PitchVerification {
  const {windowSeconds = .16, toleranceCents = 10, harmonicTolerance = .08, minAmplitude = .001} = options;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('sampleRate must be positive and finite.');
  if (![toleranceCents, harmonicTolerance, minAmplitude].every(value => Number.isFinite(value) && value >= 0)) {
    throw new RangeError('Tolerances and minimum amplitude must be finite and nonnegative.');
  }
  const length = Math.round(windowSeconds * sampleRate);
  if (!(length >= 8 && length <= 262144)) throw new RangeError('A pitch window needs 8 to 262144 samples.');
  if (!points.length) throw new RangeError('At least one pitch target is required.');
  for (const {time, hz, harmonics} of points) {
    if (!Number.isFinite(time) || time < 0 || !(hz > 0 && hz < sampleRate / 2)) {
      throw new RangeError('Targets need a nonnegative finite time and a positive frequency below Nyquist.');
    }
    if (harmonics && (harmonics[0] !== 1 || harmonics.length * hz >= sampleRate / 2 ||
      !harmonics.every(ratio => Number.isFinite(ratio) && ratio >= 0))) {
      throw new RangeError('Harmonics must start at 1, be finite and nonnegative, and stay below Nyquist.');
    }
  }

  const fft = createFftJsBackend(nextPowerOfTwo(length * 4));
  const frame = new Float32Array(fft.size);
  const binHz = sampleRate / fft.size;
  let previous = -1, scale = 0;
  let peaks: number[] = [];
  let spectrum: Float32Array;
  const checks = points.map(({time, hz, harmonics}: PitchTarget): PitchCheck => {
    const empty = {time, hz, measuredHz: null, cents: null, ratios: [], amplitude: 0, pass: false};
    const center = Math.round(time * sampleRate);
    const start = Math.max(0, center - Math.floor(length / 2));
    const count = Math.min(samples.length, center + Math.ceil(length / 2)) - start;
    if (time > samples.length / sampleRate || count < 8 || count * hz < 3 * sampleRate) return {...empty, reason: 'window'};
    // Simultaneous notes reuse the exact same transform, including at clipped edges.
    if (center !== previous) {
      const window = hannWindow(count);
      frame.fill(0);
      for (let i = 0; i < count; i++) {
        const sample = samples[start + i]!;
        if (!Number.isFinite(sample)) throw new RangeError('Pitch analysis requires finite PCM.');
        frame[i] = sample * window[i]!;
      }
      scale = 2 / window.reduce((sum, value) => sum + value, 0);
      spectrum = fft.forward(frame);
      peaks = peaksOf(spectrum, minAmplitude / scale);
      previous = center;
    }
    let bin = 0, cents = Infinity;
    for (const peak of peaks) {
      const error = 1200 * Math.log2(peak * binHz / hz);
      if (Math.abs(error) < Math.abs(cents)) { cents = error; bin = peak; }
    }
    if (!bin) return {...empty, reason: 'missing'};
    const level = magnitude(spectrum, bin);
    const ratios = [1];
    let matched = true;
    for (let n = 2; n <= (harmonics?.length ?? 1); n++) {
      if (n * bin >= spectrum.length - 1) { matched = false; break; }
      const ratio = magnitude(spectrum, n * bin) / level;
      ratios.push(ratio);
      if (Math.abs(ratio - harmonics![n - 1]!) > harmonicTolerance) matched = false;
    }
    const reading = {time, hz, measuredHz: bin * binHz, cents, amplitude: level * scale, ratios};
    if (Math.abs(cents) > toleranceCents) return {...reading, pass: false, reason: 'pitch'};
    if (!matched) return {...reading, pass: false, reason: 'harmonics'};
    return {...reading, pass: true};
  });
  return {pass: checks.every(check => check.pass), checks};
}
