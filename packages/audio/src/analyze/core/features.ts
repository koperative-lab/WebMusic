import {createFFT} from '@webmusic/kernel/processor-worklet';
import {createBarkFeatures, createChroma, createMelFeatures} from './feature-bands';
import {frameCountOption, isSample, validateSampleRate} from '../../core/dsp/analysis-input';
import {analysisWindow} from './spectrogram';
import type {AudioFeatureFrames} from './types';

const spectralShape = [
  'spectralCentroid', 'spectralSpread', 'spectralSkewness', 'spectralKurtosis',
  'spectralFlatness', 'spectralCrest', 'spectralRolloff', 'spectralSlope',
] as const;
const vectors = [
  'buffer', 'amplitudeSpectrum', 'powerSpectrum', 'complexSpectrum', 'melBands', 'mfcc', 'chroma',
] as const;

/** Identifiers supported by the single-channel frame extractor. */
export const AUDIO_FEATURE_NAMES = /* @__PURE__ */ (() => Object.freeze([
  'rms', 'energy', 'zcr', ...spectralShape, 'spectralFlux',
  'loudness', 'perceptualSpread', 'perceptualSharpness', ...vectors,
] as const))();
/** One of `AUDIO_FEATURE_NAMES`. */
export type AudioFeatureName = typeof AUDIO_FEATURE_NAMES[number];

/** Default feature set: a compact timbral fingerprint. */
export const DEFAULT_FEATURES: readonly AudioFeatureName[] = [
  'rms', 'spectralCentroid', 'spectralRolloff', 'spectralFlatness', 'zcr', 'mfcc',
];

export interface ExtractFeaturesOptions {
  /** Power of two from 2 to 65536 samples. Default 512. */
  bufferSize?: number;
  /** Positive integer samples between successive frames. Default bufferSize. */
  hopSize?: number;
}

function measureShape(
  magnitude: Float32Array, sampleRate: number, frame: number, out: Record<string, Float32Array>,
) {
  const n = magnitude.length;
  let sum = 0, moment = 0, power = 0, logSum = 0, peak = 0;
  for (let k = 0; k < n; k++) {
    const value = magnitude[k];
    sum += value;
    moment += k * value;
    if (out.spectralFlatness) logSum += Math.log(value); // A zero bin makes the geometric mean zero.
    if (out.spectralCrest) {
      power += value * value;
      peak = Math.max(peak, value);
    }
  }
  if (sum === 0) return;
  const centre = moment / sum;
  if (out.spectralCentroid) out.spectralCentroid[frame] = centre;
  if (out.spectralFlatness) out.spectralFlatness[frame] = Math.exp(logSum / n) * n / sum;
  if (out.spectralCrest) out.spectralCrest[frame] = peak / Math.sqrt(power / n);
  if (out.spectralRolloff && n > 1) {
    // Preserve the historical rolloff scale, with the last bin at Nyquist.
    let k = n - 1, tail = 0;
    while (k > 0 && tail + magnitude[k] < .01 * sum) tail += magnitude[k--];
    out.spectralRolloff[frame] = k * (sampleRate / 2) / (n - 1);
  }
  if (out.spectralSlope && n > 1) {
    // Least-squares regression of magnitude on frequency. The sum of
    // squared distances of consecutive bins from their mean is n(n²-1)/12.
    const covariance = moment - sum * (n - 1) / 2;
    out.spectralSlope[frame] = 24 * covariance / ((n * n - 1) * sampleRate);
  }
  if (!out.spectralSpread && !out.spectralSkewness && !out.spectralKurtosis) return;

  // Central moments avoid cancellation for narrow peaks far from DC.
  let second = 0, third = 0, fourth = 0;
  for (let k = 0; k < n; k++) {
    const d = k - centre;
    const weighted = magnitude[k] * d * d;
    second += weighted;
    third += weighted * d;
    fourth += weighted * d * d;
  }
  const spread = Math.sqrt(second / sum);
  if (out.spectralSpread) out.spectralSpread[frame] = spread;
  if (spread === 0) return;
  if (out.spectralSkewness) out.spectralSkewness[frame] = third / second / spread;
  if (out.spectralKurtosis) out.spectralKurtosis[frame] = fourth / second / (spread * spread);
}

/**
 * One FFT per frame shared by the requested spectral features. The frame
 * is scratch space and may be overwritten once time-domain work is done.
 */
function createSpectralAnalysis(
  size: number, sampleRate: number,
  scalar: Record<string, Float32Array>, vector: Record<string, Float32Array[]>,
) {
  const shape = spectralShape.some(name => scalar[name]);
  const bark = scalar.loudness || scalar.perceptualSpread || scalar.perceptualSharpness
    ? createBarkFeatures(size, sampleRate) : undefined;
  const mel = vector.mfcc || vector.melBands ? createMelFeatures(size, sampleRate, !!vector.mfcc) : undefined;
  const chroma = vector.chroma ? createChroma(size, sampleRate) : undefined;
  const needMagnitude = Boolean(shape || bark || mel || chroma || vector.amplitudeSpectrum ||
    vector.powerSpectrum || scalar.spectralFlux);
  if (!needMagnitude && !vector.complexSpectrum) return;

  const fft = createFFT(size);
  const imag = new Float32Array(size);
  const magnitude = needMagnitude ? new Float32Array(size / 2) : undefined;
  const power = mel || vector.powerSpectrum ? new Float32Array(size / 2) : undefined;
  const previous = scalar.spectralFlux ? new Float32Array(size / 2) : undefined;
  return (real: Float32Array, f: number) => {
    imag.fill(0);
    fft.forward(real, imag);
    if (vector.complexSpectrum) {
      const row = new Float32Array(2 * size);
      for (let k = 0; k < size; k++) {
        row[2 * k] = real[k];
        row[2 * k + 1] = imag[k];
      }
      vector.complexSpectrum.push(row);
    }
    if (!magnitude) return;
    let flux = 0;
    for (let k = 0; k < magnitude.length; k++) {
      const squared = real[k] ** 2 + imag[k] ** 2;
      magnitude[k] = Math.sqrt(squared);
      if (power) power[k] = squared;
      if (previous) flux += Math.max(0, magnitude[k] - previous[k]);
    }
    if (previous) {
      if (f) scalar.spectralFlux[f] = flux;
      previous.set(magnitude);
    }
    if (shape) measureShape(magnitude, sampleRate, f, scalar);
    if (bark) bark(magnitude, f, scalar);
    if (chroma) vector.chroma.push(chroma(magnitude));
    if (mel && power) mel(power, vector);
    if (vector.amplitudeSpectrum) vector.amplitudeSpectrum.push(magnitude.slice());
    if (vector.powerSpectrum && power) vector.powerSpectrum.push(power.slice());
  };
}

/**
 * Extract single-channel features from symmetric Hann windows. Scalar
 * results have one value per frame. Vector rows belong to the caller.
 *
 * ```ts
 * const f = extractFeatures(clip.channelData(0)!, clip.sampleRate, ['rms', 'mfcc']);
 * f.features.rms;     // Float32Array, one value per frame
 * f.features.mfcc;    // Float32Array[], one MFCC vector per frame
 * ```
 */
export function extractFeatures(
  channel: Float32Array,
  sampleRate: number,
  featureNames: readonly string[] = DEFAULT_FEATURES,
  options: ExtractFeaturesOptions = {},
): AudioFeatureFrames {
  if (!(channel instanceof Float32Array)) throw new TypeError('Frame features require Float32Array PCM.');
  validateSampleRate(sampleRate);
  const {bufferSize: size = 512, hopSize = size} = options;
  if (!Number.isInteger(size) || size < 2 || size > 65536 || (size & (size - 1)) !== 0) {
    throw new RangeError('Feature bufferSize must be a power of two from 2 to 65536.');
  }
  frameCountOption(hopSize, 'Feature hopSize');
  const names = [...new Set(featureNames.length ? featureNames : DEFAULT_FEATURES)];
  const supported: readonly string[] = AUDIO_FEATURE_NAMES;
  const vectorNames: readonly string[] = vectors;
  const frameCount = Math.max(1, 1 + Math.floor((channel.length - size) / hopSize));
  const scalar: Record<string, Float32Array> = {};
  const vector: Record<string, Float32Array[]> = {};
  const features: AudioFeatureFrames['features'] = {};
  for (const name of names) {
    if (!supported.includes(name)) throw new RangeError('Unknown audio feature: ' + name);
    if (vectorNames.includes(name)) features[name] = vector[name] = [];
    else features[name] = scalar[name] = new Float32Array(frameCount);
  }

  const analyzeSpectrum = createSpectralAnalysis(size, sampleRate, scalar, vector);
  const needEnergy = Boolean(scalar.rms || scalar.energy);
  const window = analysisWindow(size);
  const frame = new Float32Array(size);
  const times = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    times[f] = (start + size / 2) / sampleRate;
    let energy = 0, crossings = 0;
    for (let i = 0; i < size; i++) {
      const sample = channel[start + i];
      frame[i] = isSample(sample) ? sample * window[i] : 0; // Past the end there is none either.
      if (needEnergy) energy += frame[i] ** 2;
      if (scalar.zcr && i && (frame[i] < 0) !== (frame[i - 1] < 0)) crossings++;
    }
    if (scalar.energy) scalar.energy[f] = energy;
    if (scalar.rms) scalar.rms[f] = Math.sqrt(energy / size);
    if (scalar.zcr) scalar.zcr[f] = crossings;
    if (vector.buffer) vector.buffer.push(frame.slice());
    analyzeSpectrum?.(frame, f);
  }
  return {times, featureNames: names, features};
}
