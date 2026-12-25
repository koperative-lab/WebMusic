// ============================================================================
// Stereo field — how two channels relate: correlation, width and balance, for
// one window, over time, and band by band.
//
//   correlation  Σl·r / √(Σl²·Σr²): 1 for one signal on both channels, 0 for
//                unrelated channels, −1 for the same signal in opposite phase.
//   width        side / (mid + side) in amplitude, mid = (l + r) / 2 and
//                side = (l − r) / 2: 0 for mono, 0.5 for unrelated channels of
//                one level or a signal on one channel only, 1 for opposite phase.
//   balance      (Σr² − Σl²) / (Σr² + Σl²): −1 left, 0 centre, 1 right.
//
// The same three numbers are what a goniometer, a width readout and a pan
// position draw. They are properties of the two channels, not of sources: a
// band two instruments share reports their sum.
// ============================================================================

import {isSample, numberOption, readable, windowOption} from '../../core/dsp/analysis-input';
import {binRange, nearestPowerOfTwo} from './signal';
import {scanSpectrum} from './spectrogram';

/** How two channels relate over one stretch of signal. */
export interface StereoField {
  /** −1…1; 0 for silence. */
  correlation: number;
  /** 0 (mono) … 1 (opposite phase); 0 for silence. */
  width: number;
  /** −1 (left) … 1 (right); 0 for silence. */
  balance: number;
  /** Linear RMS of each channel and of the mid and side signals. */
  leftRms: number;
  rightRms: number;
  midRms: number;
  sideRms: number;
}

/** The stereo field over time (see {@link trackStereo}). */
export interface StereoTrack {
  /** Window center times in seconds. */
  times: Float32Array;
  correlation: Float32Array;
  width: Float32Array;
  balance: Float32Array;
}

/** The windows `trackStereo` measures. */
export interface StereoTrackOptions {
  /** Window length in seconds. Default 0.4. */
  windowSeconds?: number;
  /** Seconds between windows. Default 0.1. */
  hopSeconds?: number;
}

/** The stereo field of one frequency band (see {@link measureStereoBands}). */
export interface StereoBand {
  minFreq: number;
  maxFreq: number;
  /** −1 (left) … 1 (right); 0 for a band without energy. */
  balance: number;
  /** 0 (mono) … 1 (opposite phase). */
  width: number;
  /** The band's share of the energy of all the bands measured, 0…1. */
  level: number;
  /** Energy-weighted mean frequency inside the band, in Hz; the band's geometric centre when it holds no energy. */
  centroid: number;
}

/** The bands and the stretch of time `measureStereoBands` measures. */
export interface StereoBandOptions {
  /** `[minFreq, maxFreq]` pairs in Hz. Default sub 20–60, low 60–250, mid 250–2000, high 2000–8000, air 8000–20000. */
  bands?: readonly (readonly [number, number])[];
  /** Start of the stretch to measure, in seconds. Default 0. */
  startSeconds?: number;
  /** End of the stretch to measure, in seconds. Default the end of the signal. */
  endSeconds?: number;
  /** STFT window size, a power of two of at least 8. Default the one nearest 93 ms (4096 at 44.1 and 48 kHz). */
  fftSize?: number;
}

const DEFAULT_BANDS: readonly (readonly [number, number])[] = [
  [20, 60],
  [60, 250],
  [250, 2000],
  [2000, 8000],
  [8000, 20000],
];

function fieldOf(leftSquares: number, rightSquares: number, cross: number, count: number): StereoField {
  if (count <= 0 || leftSquares + rightSquares <= 0) {
    return {correlation: 0, width: 0, balance: 0, leftRms: 0, rightRms: 0, midRms: 0, sideRms: 0};
  }
  // mid² = (l² + r² + 2lr) / 4 and side² = (l² + r² − 2lr) / 4.
  const midSquares = Math.max(0, (leftSquares + rightSquares + 2 * cross) / 4);
  const sideSquares = Math.max(0, (leftSquares + rightSquares - 2 * cross) / 4);
  const midRms = Math.sqrt(midSquares / count);
  const sideRms = Math.sqrt(sideSquares / count);
  const scale = Math.sqrt(leftSquares * rightSquares);
  return {
    correlation: scale > 0 ? Math.max(-1, Math.min(1, cross / scale)) : 0,
    width: midRms + sideRms > 0 ? sideRms / (midRms + sideRms) : 0,
    balance: (rightSquares - leftSquares) / (rightSquares + leftSquares),
    leftRms: Math.sqrt(leftSquares / count),
    rightRms: Math.sqrt(rightSquares / count),
    midRms,
    sideRms,
  };
}

/**
 * Correlation, width and balance of two windows of samples.
 *
 * ```ts
 * const {left, right} = meter.readStereo()!;            // a live pair
 * const {correlation, width, balance} = measureStereo(left, right);
 * ```
 *
 * The shorter window sets the length read.
 */
export function measureStereo(left: ArrayLike<number>, right: ArrayLike<number>): StereoField {
  const count = Math.min(left.length, right.length);
  let leftSquares = 0;
  let rightSquares = 0;
  let cross = 0;
  for (let index = 0; index < count; index++) {
    const l = isSample(left[index]!) ? left[index]! : 0;
    const r = isSample(right[index]!) ? right[index]! : 0;
    leftSquares += l * l;
    rightSquares += r * r;
    cross += l * r;
  }
  return fieldOf(leftSquares, rightSquares, cross, count);
}

/** Left and right of a clip's channels; one channel stands for both. */
function pairOf(channels: readonly Float32Array[]): {left: Float32Array; right: Float32Array} {
  if (channels.length === 0) throw new RangeError('a stereo measurement needs at least one channel');
  const left = readable(channels[0]!);
  return {left, right: channels[1] ? readable(channels[1]) : left};
}

/**
 * The stereo field of a clip over time, one value per window.
 *
 * ```ts
 * const {times, width} = trackStereo(clip.channels()!, clip.sampleRate);
 * ```
 *
 * A single channel reads as mono throughout: correlation 1, width 0,
 * balance 0. Channels beyond the second are ignored.
 */
export function trackStereo(channels: readonly Float32Array[], sampleRate: number, options: StereoTrackOptions = {}): StereoTrack {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('trackStereo sampleRate must be a positive finite number');
  }
  const windowSeconds = options.windowSeconds ?? 0.4;
  const hopSeconds = options.hopSeconds ?? 0.1;
  if (!Number.isFinite(windowSeconds) || !Number.isFinite(hopSeconds) || windowSeconds <= 0 || hopSeconds <= 0) {
    throw new RangeError('trackStereo windowSeconds and hopSeconds must be positive finite numbers');
  }
  const {left, right} = pairOf(channels);
  const length = Math.min(left.length, right.length);
  const hop = Math.max(1, Math.round(hopSeconds * sampleRate));
  // The window is a whole number of hops, so each is a sum of hop-sized blocks.
  const hopsPerWindow = Math.max(1, Math.round((windowSeconds * sampleRate) / hop));
  const blocks = Math.floor(length / hop);
  const count = Math.max(0, blocks - hopsPerWindow + 1);
  const times = new Float32Array(count);
  const correlation = new Float32Array(count);
  const width = new Float32Array(count);
  const balance = new Float32Array(count);
  if (count === 0) return {times, correlation, width, balance};

  const leftBlocks = new Float64Array(blocks);
  const rightBlocks = new Float64Array(blocks);
  const crossBlocks = new Float64Array(blocks);
  for (let block = 0; block < blocks; block++) {
    let leftSquares = 0;
    let rightSquares = 0;
    let cross = 0;
    for (let index = block * hop; index < (block + 1) * hop; index++) {
      const l = left[index]!;
      const r = right[index]!;
      leftSquares += l * l;
      rightSquares += r * r;
      cross += l * r;
    }
    leftBlocks[block] = leftSquares;
    rightBlocks[block] = rightSquares;
    crossBlocks[block] = cross;
  }
  let leftSquares = 0;
  let rightSquares = 0;
  let cross = 0;
  for (let block = 0; block < hopsPerWindow; block++) {
    leftSquares += leftBlocks[block]!;
    rightSquares += rightBlocks[block]!;
    cross += crossBlocks[block]!;
  }
  const windowSamples = hopsPerWindow * hop;
  for (let window = 0; window < count; window++) {
    if (window > 0) {
      leftSquares += leftBlocks[window + hopsPerWindow - 1]! - leftBlocks[window - 1]!;
      rightSquares += rightBlocks[window + hopsPerWindow - 1]! - rightBlocks[window - 1]!;
      cross += crossBlocks[window + hopsPerWindow - 1]! - crossBlocks[window - 1]!;
    }
    const field = fieldOf(Math.max(0, leftSquares), Math.max(0, rightSquares), cross, windowSamples);
    times[window] = (window * hop + windowSamples / 2) / sampleRate;
    correlation[window] = field.correlation;
    width[window] = field.width;
    balance[window] = field.balance;
  }
  return {times, correlation, width, balance};
}

/**
 * Where each frequency band of a clip sits between the channels, how wide it
 * is, how much of the energy it holds and where inside the band that energy
 * centres.
 *
 * ```ts
 * const [sub, low, mid, high, air] = measureStereoBands(clip.channels()!, clip.sampleRate, {startSeconds: 30, endSeconds: 38});
 * high.balance; // −0.4: the hats lean left
 * ```
 *
 * A single channel reads as centred and mono in every band.
 */
export function measureStereoBands(
  channels: readonly Float32Array[],
  sampleRate: number,
  options: StereoBandOptions = {},
): StereoBand[] {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('measureStereoBands sampleRate must be a positive finite number');
  }
  const bands = options.bands ?? DEFAULT_BANDS;
  for (const [low, high] of bands) {
    if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high <= low) {
      throw new RangeError('measureStereoBands bands must be [minFreq, maxFreq] pairs with 0 <= minFreq < maxFreq');
    }
  }
  const {left: fullLeft, right: fullRight} = pairOf(channels);
  const mono = channels.length < 2;
  const length = Math.min(fullLeft.length, fullRight.length);
  const sampleAt = (seconds: number, name: string) => Math.max(0, Math.min(length, Math.round(numberOption(seconds, `measureStereoBands ${name}`) * sampleRate)));
  const start = sampleAt(options.startSeconds ?? 0, 'startSeconds');
  const end = Math.max(start, sampleAt(options.endSeconds ?? length / sampleRate, 'endSeconds'));
  const left = fullLeft.subarray(start, end);
  const right = fullRight.subarray(start, end);
  const fftSize = windowOption(options.fftSize ?? nearestPowerOfTwo(0.093 * sampleRate, 256), 'measureStereoBands fftSize', 8);
  const hopSize = fftSize / 2;
  const bins = fftSize / 2 + 1;
  const binHz = sampleRate / fftSize;
  const ranges = bands.map(([low, high]) => binRange(low, Math.min(high, sampleRate / 2), binHz, bins));

  const leftEnergy = new Float64Array(bands.length);
  const rightEnergy = new Float64Array(bands.length);
  const midEnergy = new Float64Array(bands.length);
  const sideEnergy = new Float64Array(bands.length);
  const weighted = new Float64Array(bands.length);
  const fold = (signal: Float32Array, into: Float64Array, centroid: boolean): void => {
    scanSpectrum(signal, sampleRate, {fftSize, hopSize}, (_frame, magnitudes) => {
      ranges.forEach((range, band) => {
        if (!range) return;
        for (let bin = range.low; bin <= range.high; bin++) {
          const power = magnitudes[bin]! * magnitudes[bin]!;
          into[band] += power;
          if (centroid) weighted[band] += power * bin * binHz;
        }
      });
    });
  };
  if (left.length > 0) {
    fold(left, leftEnergy, true);
    if (mono) {
      rightEnergy.set(leftEnergy);
      midEnergy.set(leftEnergy);
      for (let band = 0; band < bands.length; band++) weighted[band] *= 2;
    } else {
      fold(right, rightEnergy, true);
      const mid = new Float32Array(left.length);
      const side = new Float32Array(left.length);
      for (let index = 0; index < left.length; index++) {
        mid[index] = (left[index]! + right[index]!) / 2;
        side[index] = (left[index]! - right[index]!) / 2;
      }
      fold(mid, midEnergy, false);
      fold(side, sideEnergy, false);
    }
  }

  let total = 0;
  for (let band = 0; band < bands.length; band++) total += leftEnergy[band]! + rightEnergy[band]!;
  return bands.map(([low, high], band) => {
    const energy = leftEnergy[band]! + rightEnergy[band]!;
    const midAmplitude = Math.sqrt(midEnergy[band]!);
    const sideAmplitude = Math.sqrt(sideEnergy[band]!);
    return {
      minFreq: low,
      maxFreq: high,
      balance: energy > 0 ? (rightEnergy[band]! - leftEnergy[band]!) / energy : 0,
      width: midAmplitude + sideAmplitude > 0 ? sideAmplitude / (midAmplitude + sideAmplitude) : 0,
      level: total > 0 ? energy / total : 0,
      centroid: energy > 0 ? weighted[band]! / energy : Math.sqrt(Math.max(1, low) * high),
    };
  });
}
