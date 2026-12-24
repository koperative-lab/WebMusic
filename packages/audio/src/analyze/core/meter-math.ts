// ============================================================================
// Meter arithmetic (DEC-172): the stateless reductions `<audio-meter>`'s
// displays and any custom meter read — decibels, a frequency axis, spectrum
// projection, a note from a frequency, centroid, window levels, a trigger,
// stereo correlation and field, VU and PPM deflection, band levels and
// K-weighting, and the level and bar reductions of a sample or FFT window.
// Pure data in, data out; the stateful controller and display are Headless.
// ============================================================================

import {aggregateSpectrumBars} from '@webmusic/kernel/meter';
import {isSample} from '../../core/dsp/analysis-input';

export type AudioMeterDisplayType =
  | 'vu'
  | 'ppm'
  | 'peak'
  | 'loudness'
  | 'history'
  | 'rta'
  | 'stereometer'
  | 'tuner';

/** Display types in catalog order: the level meters, the signal, the bands, the stereo field, the pitch. */
export const AUDIO_METER_DISPLAY_TYPES: readonly AudioMeterDisplayType[] = [
  'vu',
  'ppm',
  'peak',
  'loudness',
  'history',
  'rta',
  'stereometer',
  'tuner',
];

/** Band resolution of the `rta` display. */
export type AudioMeterBandResolution = 'third' | 'octave';

export type AudioMeterFrequencyScale = 'log' | 'mel' | 'linear';
export type AudioMeterLoudnessMode = 'momentary' | 'short-term' | 'rms-fast' | 'rms-slow';
export type AudioMeterTrigger = 'rising' | 'off';

/** Default frequency axis of the meter's displays, in hertz. */
export const DEFAULT_MIN_HZ = 20;
export const DEFAULT_MAX_HZ = 20_000;
/** The PPM scale: marks 1 to 7, 4 dB apart, mark 4 at the reference level; the needle rests 2 dB under mark 1. */
export const PPM_MARKS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];
/** ISO 266 nominal centres. */
export const THIRD_OCTAVE_CENTERS = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1_000, 1_250,
  1_600, 2_000, 2_500, 3_150, 4_000, 5_000, 6_300, 8_000, 10_000, 12_500, 16_000, 20_000];
export const OCTAVE_CENTERS = [31.5, 63, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000];

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}


export function decibelsFromLinear(value: number): number {
  return value > 0 ? 20 * Math.log10(value) : -Infinity;
}

// --- frequency axis -----------------------------------------------------------

function melOf(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function hzOfMel(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

/** Frequency at a fraction of the axis for the given scale. */
export function frequencyAt(
  fraction: number,
  scale: AudioMeterFrequencyScale,
  minHz = DEFAULT_MIN_HZ,
  maxHz = DEFAULT_MAX_HZ,
): number {
  const u = clamp(Number.isFinite(fraction) ? fraction : 0, 0, 1);
  if (scale === 'linear') return minHz + u * (maxHz - minHz);
  if (scale === 'mel') return hzOfMel(melOf(minHz) + u * (melOf(maxHz) - melOf(minHz)));
  return minHz * Math.pow(maxHz / minHz, u);
}

/** Axis fraction of a frequency for the given scale, clamped to 0..1. */
export function fractionOf(
  hz: number,
  scale: AudioMeterFrequencyScale,
  minHz = DEFAULT_MIN_HZ,
  maxHz = DEFAULT_MAX_HZ,
): number {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  let u: number;
  if (scale === 'linear') u = (hz - minHz) / (maxHz - minHz);
  else if (scale === 'mel') u = (melOf(hz) - melOf(minHz)) / (melOf(maxHz) - melOf(minHz));
  else u = Math.log(hz / minHz) / Math.log(maxHz / minHz);
  return clamp(u, 0, 1);
}

/**
 * Project FFT bins onto `columns` axis cells. A cell narrower than one bin
 * interpolates between its two neighbours; a wider cell takes the maximum of
 * the bins it spans, so a narrow peak is never averaged away.
 */
export function projectSpectrum(
  bins: ArrayLike<number>,
  sampleRate: number,
  columns: number,
  scale: AudioMeterFrequencyScale,
  minHz = DEFAULT_MIN_HZ,
  maxHz = DEFAULT_MAX_HZ,
  out?: Float32Array,
): Float32Array {
  const count = Math.max(1, Math.floor(columns));
  const result = out && out.length === count ? out : new Float32Array(count);
  const binCount = bins.length;
  if (binCount === 0 || !(sampleRate > 0)) {
    result.fill(0);
    return result;
  }
  const binHz = sampleRate / 2 / binCount;
  const top = Math.min(maxHz, sampleRate / 2);
  for (let column = 0; column < count; column += 1) {
    const start = frequencyAt(column / count, scale, minHz, top) / binHz;
    const end = frequencyAt((column + 1) / count, scale, minHz, top) / binHz;
    if (end - start < 1) {
      const position = clamp((start + end) / 2, 0, binCount - 1);
      const low = Math.floor(position);
      const high = Math.min(binCount - 1, low + 1);
      const mix = position - low;
      result[column] = clamp((bins[low] ?? 0) * (1 - mix) + (bins[high] ?? 0) * mix, 0, 1);
      continue;
    }
    let maximum = 0;
    for (let bin = Math.max(0, Math.floor(start)); bin < Math.min(binCount, Math.ceil(end)); bin += 1) {
      const value = bins[bin] ?? 0;
      if (value > maximum) maximum = value;
    }
    result[column] = clamp(maximum, 0, 1);
  }
  return result;
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** Nearest equal-tempered note (A4 = 440 Hz) and the deviation in cents. */
export function describeFrequency(hz: number): {note: string; cents: number; midi: number} {
  if (!Number.isFinite(hz) || hz <= 0) return {note: '', cents: 0, midi: Number.NaN};
  const exact = 69 + 12 * Math.log2(hz / 440);
  const midi = Math.round(exact);
  const cents = Math.round((exact - midi) * 100);
  const name = NOTE_NAMES[((midi % 12) + 12) % 12]!;
  return {note: `${name}${Math.floor(midi / 12) - 1}`, cents, midi};
}

/**
 * The loudest bin above `minHz`, refined by parabolic interpolation of its
 * neighbours. `undefined` when the frame carries no energy.
 */
export function peakFrequency(
  bins: ArrayLike<number>,
  sampleRate: number,
  minHz = DEFAULT_MIN_HZ,
): {hz: number; value: number; bin: number} | undefined {
  const binCount = bins.length;
  if (binCount < 2 || !(sampleRate > 0)) return undefined;
  const binHz = sampleRate / 2 / binCount;
  let best = -1;
  let bestValue = 0;
  for (let bin = Math.max(1, Math.ceil(minHz / binHz)); bin < binCount; bin += 1) {
    const value = bins[bin] ?? 0;
    if (value > bestValue) {
      bestValue = value;
      best = bin;
    }
  }
  if (best < 0 || bestValue <= 0) return undefined;
  const left = bins[best - 1] ?? 0;
  const right = bins[best + 1] ?? 0;
  const denominator = left - 2 * bestValue + right;
  const offset = denominator !== 0 ? clamp((0.5 * (left - right)) / denominator, -0.5, 0.5) : 0;
  return {hz: (best + offset) * binHz, value: bestValue, bin: best};
}

/** Spectral centroid in hertz of a normalized magnitude frame; 0 for silence. */
export function spectralCentroid(bins: ArrayLike<number>, sampleRate: number): number {
  const binCount = bins.length;
  if (binCount === 0 || !(sampleRate > 0)) return 0;
  const binHz = sampleRate / 2 / binCount;
  let weighted = 0;
  let total = 0;
  for (let bin = 0; bin < binCount; bin += 1) {
    const value = bins[bin] ?? 0;
    weighted += value * bin * binHz;
    total += value;
  }
  return total > 0 ? weighted / total : 0;
}

// --- time-domain reductions -----------------------------------------------------

/** Mean square and absolute peak of a window; here and below, a sample that is NaN or infinite counts as silence. */
export function windowLevel(samples: ArrayLike<number>): {meanSquare: number; peak: number} {
  let sum = 0;
  let peak = 0;
  const length = samples.length;
  for (let index = 0; index < length; index += 1) {
    const sample = samples[index]!;
    if (!isSample(sample)) continue;
    sum += sample * sample;
    const magnitude = sample < 0 ? -sample : sample;
    if (magnitude > peak) peak = magnitude;
  }
  return {meanSquare: length > 0 ? sum / length : 0, peak};
}

/**
 * Start index of the latest window of `count` samples that begins at a rising
 * zero crossing, or the latest window when the trigger is off or no crossing
 * fits. `triggered` reports which it was.
 */
export function alignTrigger(
  samples: ArrayLike<number>,
  count: number,
  trigger: AudioMeterTrigger,
): {start: number; triggered: boolean} {
  const visible = clamp(Math.floor(count), 1, Math.max(1, samples.length));
  const latest = samples.length - visible;
  if (trigger === 'off') return {start: Math.max(0, latest), triggered: false};
  for (let index = latest; index >= 1; index -= 1) {
    const previous = samples[index - 1] ?? 0;
    const current = samples[index] ?? 0;
    if (previous < 0 && current >= 0) return {start: index, triggered: true};
  }
  return {start: Math.max(0, latest), triggered: false};
}

/** Pearson correlation of two windows, -1..1; 0 when either is silent. */
export function stereoCorrelation(left: ArrayLike<number>, right: ArrayLike<number>): number {
  const length = Math.min(left.length, right.length);
  let cross = 0;
  let leftPower = 0;
  let rightPower = 0;
  for (let index = 0; index < length; index += 1) {
    const l = isSample(left[index]!) ? left[index]! : 0;
    const r = isSample(right[index]!) ? right[index]! : 0;
    cross += l * r;
    leftPower += l * l;
    rightPower += r * r;
  }
  const scale = Math.sqrt(leftPower * rightPower);
  return scale > 0 ? clamp(cross / scale, -1, 1) : 0;
}

/**
 * The stereo field of two windows: `balance` from their RMS, -1 all left to +1
 * all right, and `width`, the side energy over mid plus side — 0 for mono,
 * about 0.5 for uncorrelated channels, 1 for channels out of phase. Both are 0
 * for silence.
 */
export function stereoField(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  leftMeanSquare?: number,
  rightMeanSquare?: number,
): {balance: number; width: number} {
  const l = Math.sqrt(leftMeanSquare ?? windowLevel(left).meanSquare);
  const r = Math.sqrt(rightMeanSquare ?? windowLevel(right).meanSquare);
  const balance = l + r > 0 ? clamp((r - l) / (l + r), -1, 1) : 0;
  let mid = 0;
  let side = 0;
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = isSample(left[index]!) ? left[index]! : 0;
    const b = isSample(right[index]!) ? right[index]! : 0;
    mid += (a + b) * (a + b);
    side += (a - b) * (a - b);
  }
  return {balance, width: mid + side > 0 ? side / (mid + side) : 0};
}

/** VU reading of a smoothed RMS: a sine at `referenceDbfs` (peak) reads 0 VU. */
export function vuFromRms(rms: number, referenceDbfs: number): number {
  return rms > 0 ? 20 * Math.log10(rms * Math.SQRT2) - referenceDbfs : -Infinity;
}

/** Needle deflection for a VU reading: linear in amplitude, +3 VU at full scale. */
export function vuDeflection(vu: number): number {
  if (!Number.isFinite(vu)) return 0;
  return clamp(Math.pow(10, (vu - 3) / 20), 0, 1);
}

/** PPM needle deflection of a reading `relative` dB from the reference: 0 at rest (2 dB under mark 1), 1 at mark 7. */
export function ppmDeflection(relative: number): number {
  if (!Number.isFinite(relative)) return 0;
  return clamp((relative + 14) / 26, 0, 1);
}

/** The deflection of a PPM mark, 1 to 7. */
export function ppmMarkDeflection(mark: number): number {
  return ppmDeflection((mark - 4) * 4);
}

/**
 * Band levels of one FFT frame: the power of the bins whose centres fall in
 * each band, in dB. A band too narrow to hold a bin — the lowest thirds of a
 * short window — takes its nearest bin's power, scaled by the band's share of
 * that bin's width.
 */
export function bandLevels(
  decibels: ArrayLike<number>,
  sampleRate: number,
  centers: readonly number[],
  resolution: AudioMeterBandResolution,
  out?: Float32Array,
): Float32Array {
  const result = out && out.length === centers.length ? out : new Float32Array(centers.length);
  const bins = decibels.length;
  const binHz = sampleRate > 0 && bins > 0 ? sampleRate / 2 / bins : 0;
  const half = resolution === 'octave' ? Math.SQRT2 : Math.pow(2, 1 / 6);
  centers.forEach((center, band) => {
    if (!(binHz > 0)) { result[band] = -Infinity; return; }
    const low = center / half;
    const high = center * half;
    let power = 0;
    let found = false;
    for (let bin = Math.max(1, Math.ceil(low / binHz)); bin < bins && bin * binHz < high; bin += 1) {
      const value = decibels[bin];
      if (value === undefined || !Number.isFinite(value)) continue;
      power += Math.pow(10, value / 10);
      found = true;
    }
    if (!found) {
      const nearest = Math.min(bins - 1, Math.max(1, Math.round(center / binHz)));
      const value = decibels[nearest];
      if (value !== undefined && Number.isFinite(value)) power = Math.pow(10, value / 10) * Math.min(1, (high - low) / binHz);
    }
    result[band] = power > 0 ? 10 * Math.log10(power) : -Infinity;
  });
  return result;
}

/**
 * K-weighting as a power ratio of a window's own magnitude spectrum: the
 * K-weighted energy divided by the unweighted energy. Multiplying a window's
 * time-domain mean square by it reproduces the two-stage filter's effect on
 * that window without the filter-state transient a restarted IIR would add
 * at the start of every polled window. Returns 1 for an empty spectrum.
 */
export function kWeightingRatio(spectrumDecibels: ArrayLike<number>, weights: ArrayLike<number>): number {
  let weighted = 0;
  let total = 0;
  const bins = Math.min(spectrumDecibels.length, weights.length);
  for (let bin = 0; bin < bins; bin += 1) {
    const decibels = spectrumDecibels[bin];
    if (decibels === undefined || !Number.isFinite(decibels)) continue;
    const power = Math.pow(10, decibels / 10);
    weighted += power * (weights[bin] ?? 0);
    total += power;
  }
  return total > 0 ? weighted / total : 1;
}


// --- level and bar reductions -------------------------------------------------

export interface LevelMeterOptions {
  previousPeak?: number;
  /** Peak retained per calculation, in [0, 1]. Default 0.96. */
  peakDecay?: number;
}

export interface LevelMeterFrame {
  rms: number;
  peak: number;
  peakHold: number;
}

export interface SpectrumBarsOptions {
  bars?: number;
  /** Convert byte FFT input (0..255) to [0, 1]. Default true. */
  normalizeBytes?: boolean;
}

/**
 * Calculate RMS, instantaneous peak and decaying peak hold from PCM samples.
 *
 * This is the offline/pull counterpart of {@link AudioMeterController}: it
 * reads a caller's sample buffer rather than an analyser, and its `peakDecay`
 * is a multiplicative retention factor, not the controller's absolute
 * per-read decay.
 */
export function calculateLevelMeter(
  samples: ArrayLike<number>,
  options: LevelMeterOptions = {},
): LevelMeterFrame {
  let sumSquares = 0;
  let peak = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = isSample(samples[index]!) ? samples[index]! : 0;
    sumSquares += sample * sample;
    const magnitude = Math.abs(sample);
    if (magnitude > peak) peak = magnitude;
  }
  const rms = samples.length > 0 ? Math.sqrt(sumSquares / samples.length) : 0;
  const decay = clamp(options.peakDecay ?? 0.96, 0, 1);
  const previous = options.previousPeak ?? 0;
  const held = isSample(previous) ? Math.max(0, previous) * decay : 0;
  return {rms, peak, peakHold: Math.max(peak, held)};
}

/** Aggregate an FFT vector into a requested number of normalized bars. */
export function calculateSpectrumBars(
  spectrum: ArrayLike<number>,
  options: SpectrumBarsOptions = {},
): Float32Array {
  return aggregateSpectrumBars(spectrum, {
    ...(options.bars === undefined ? {} : {bars: options.bars}),
    ...(options.normalizeBytes === undefined ? {} : {normalizeBytes: options.normalizeBytes}),
  });
}

