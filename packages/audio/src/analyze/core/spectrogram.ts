// ============================================================================
// computeSpectrogram — a self-built STFT pipeline (framing → Hann window →
// hop → magnitude) over an `FFTBackend`. Kernel supplies the default FFT.
// Framing, windowing, hopping and magnitude extraction are all done here.
//
// Optional mel projection: a self-built triangular mel filterbank reduces the
// linear bins to `mel` mel bands (Slaney-style, HTK mel scale).
// ============================================================================

import {createFFT, hannWindow as periodicHann} from '@webmusic/kernel/processor-worklet';
import {channelLength, frameCountOption, readable, validateSampleRate} from '../../core/dsp/analysis-input';
import type {SpectrogramData} from './types';

/**
 * Pluggable FFT kernel. `forward(realInput)` returns the magnitude spectrum of
 * the first half + DC + Nyquist (`fftSize / 2 + 1` bins). Implementations may
 * keep internal buffers; callers must not retain the returned array across
 * calls (copy what you need).
 */
export interface FFTBackend {
  readonly size: number;
  /** Magnitude spectrum (length `size / 2 + 1`) of a real, windowed frame. */
  forward(frame: Float32Array): Float32Array;
}

/** Kernel's radix-2 FFT, retaining the original public factory name. */
export function createFftJsBackend(size: number): FFTBackend {
  if (!Number.isSafeInteger(size) || size < 2 || !Number.isInteger(Math.log2(size))) {
    throw new RangeError('FFT size must be a power of two');
  }
  const fft = createFFT(Math.min(size, 65536));
  const real = new Float32Array(size);
  const imag = new Float32Array(size);
  const bins = size / 2 + 1;
  const mags = new Float32Array(bins);

  // Preserve large offline windows. Split even and odd inputs only until
  // each transform fits Kernel's worklet limit, then combine in place.
  function transform(frame: Float32Array, re: Float32Array, im: Float32Array, start: number, stride: number) {
    if (re.length === fft.size) {
      if (stride === 1) {
        re.set(frame.length > size ? frame.subarray(0, size) : frame);
        if (frame.length < size) re.fill(0, frame.length);
      } else {
        for (let i = 0; i < re.length; i++) re[i] = frame[start + i * stride] ?? 0;
      }
      im.fill(0);
      fft.forward(re, im);
      return;
    }
    const half = re.length / 2;
    transform(frame, re.subarray(0, half), im.subarray(0, half), start, 2 * stride);
    transform(frame, re.subarray(half), im.subarray(half), start + stride, 2 * stride);
    for (let k = 0; k < half; k++) {
      const angle = -Math.PI * k / half;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const r = cos * re[k + half] - sin * im[k + half];
      const j = sin * re[k + half] + cos * im[k + half];
      re[k + half] = re[k] - r;
      im[k + half] = im[k] - j;
      re[k] += r;
      im[k] += j;
    }
  }

  return {
    size,
    forward(frame: Float32Array): Float32Array {
      transform(frame, real, imag, 0, 1);
      // Squared Float32 coefficients fit comfortably in a JS number.
      for (let b = 0; b < bins; b++) mags[b] = Math.sqrt(real[b] ** 2 + imag[b] ** 2);
      return mags;
    },
  };
}

export interface SpectrogramOptions {
  /** FFT window size. The default backend accepts powers of two from 2. Default 2048. */
  fftSize?: number;
  /** Samples between successive frames. Default floor(fftSize / 4), at least one. */
  hopSize?: number;
  /**
   * At most this many frames (DEC-094): a longer signal is analysed with a
   * larger hop, so a long recording costs the same as a short one and is
   * drawn coarser, not slower. The hop never shrinks below `hopSize`.
   */
  maxFrames?: number;
  /** Project onto 1–65536 mel bands. Omit or set to zero for linear bins. */
  mel?: number;
  /** Override the default Kernel FFT backend. */
  backend?: FFTBackend;
}

/** Close Kernel's periodic Hann with the second zero endpoint for analysis. */
export function analysisWindow(size: number): Float32Array {
  // A symmetric two-point Hann is [0, 0]. Preserve both samples instead.
  if (size <= 2) return new Float32Array(size).fill(1);
  const window = new Float32Array(size);
  window.set(periodicHann(size - 1));
  return window;
}

export {analysisWindow as hannWindow};

/** Sum the energies of a pair of real channels in one complex transform.
 * For Z = FFT(left + i right), the average power of bins k and -k is
 * |L[k]|² + |R[k]|². This also holds at DC and Nyquist. */
function pairedSpectrum(channels: Float32Array[], size: number) {
  const fft = createFFT(size), window = analysisWindow(size);
  const re = new Float32Array(size), im = new Float32Array(size);
  const power = new Float64Array(size / 2 + 1), result = new Float32Array(power.length);
  return (start: number) => {
    power.fill(0);
    const first = Math.min(size, Math.max(0, -start));
    const count = Math.min(size, channels[0].length - start);
    for (let c = 0; c < channels.length; c += 2) {
      const left = channels[c], right = channels[c + 1];
      if (first) {
        re.fill(0, 0, first);
        im.fill(0, 0, first);
      }
      for (let i = first; i < count; i++) {
        re[i] = left[start + i] * window[i];
        im[i] = right ? right[start + i] * window[i] : 0;
      }
      if (count < size) {
        re.fill(0, count);
        im.fill(0, count);
      }
      fft.forward(re, im);
      for (let k = 0; k < power.length; k++) {
        const mirror = (size - k) & (size - 1);
        power[k] += re[k] ** 2 + im[k] ** 2 + re[mirror] ** 2 + im[mirror] ** 2;
      }
    }
    for (let k = 0; k < power.length; k++) result[k] = Math.sqrt(power[k] / (2 * channels.length));
    return result;
  };
}

/** Read a window, padding before and after the PCM with silence. The next read reuses the
 * spectrum. Reductions such as chroma and flux never need a full STFT. */
export function spectrumReader(
  input: Float32Array[], size: number,
  {backend, channelMode = 'energy'}: {backend?: FFTBackend; channelMode?: 'energy' | 'mix'} = {},
) {
  const length = channelLength(input);
  const channels = input.map(readable);
  if (channelMode !== 'energy' && channelMode !== 'mix') throw new RangeError('Unknown spectral channel mode.');
  const separate = channelMode === 'energy' && channels.length > 1;
  if (separate && !backend && size <= 65536) return pairedSpectrum(channels, size);
  const fft = backend ?? createFftJsBackend(size);
  if (fft.size !== size) throw new Error(`FFT backend size ${fft.size} does not match fftSize ${size}`);
  const window = analysisWindow(size);
  const frame = new Float32Array(size);
  const power = separate ? new Float64Array(size / 2 + 1) : null;
  const combined = power && new Float32Array(power.length);
  return (start: number) => {
    const begin = Math.min(size, Math.max(0, -start));
    if (begin) frame.fill(0, 0, begin);
    const count = Math.min(size, length - start);
    if (count < size) frame.fill(0, count);
    if (power && combined) {
      // Oversized offline windows are split by the backend. It owns its
      // reusable output, so accumulate each channel before the next FFT.
      power.fill(0);
      for (const data of channels) {
        for (let i = begin; i < count; i++) frame[i] = data[start + i] * window[i];
        const spectrum = fft.forward(frame);
        for (let k = 0; k < power.length; k++) power[k] += spectrum[k] ** 2;
      }
      for (let k = 0; k < power.length; k++) combined[k] = Math.sqrt(power[k] / channels.length);
      return combined;
    }
    if (channels.length === 1) {
      const first = channels[0];
      for (let i = begin; i < count; i++) frame[i] = first[start + i] * window[i];
    } else {
      for (let i = begin; i < count; i++) {
        let sum = 0;
        for (let c = 0; c < channels.length; c++) sum += channels[c][start + i];
        frame[i] = Math.fround(sum / channels.length) * window[i];
      }
    }
    return fft.forward(frame);
  };
}

/** Hz → mel (HTK formula). */
function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

/** mel → Hz (HTK formula). */
function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

/** Shared HTK mel spacing. Each pair of neighbouring triangles shares an edge. */
export function melEdges(bands: number, sampleRate: number): Float32Array {
  const top = hzToMel(sampleRate / 2);
  return Float32Array.from({length: bands + 2}, (_, i) => melToHz((i / (bands + 1)) * top));
}

/**
 * Build a triangular mel filterbank: `melBands` filters spanning [0, Nyquist],
 * with at most two nonzero weights per bin across all bands.
 */
function melFilterbank(
  melBands: number,
  binsPerFrame: number,
  sampleRate: number,
) {
  const nyquist = sampleRate / 2;
  const points = melEdges(melBands, sampleRate);
  const binHz = nyquist / (binsPerFrame - 1);
  const filters = [];
  for (let m = 1; m <= melBands; m++) {
    const left = points[m - 1];
    const center = points[m];
    const right = points[m + 1];
    const start = Math.ceil(left / binHz);
    const end = Math.min(binsPerFrame, 1 + Math.floor(right / binHz));
    const row = new Float32Array(end - start);
    for (let b = start; b < end; b++) {
      const f = b * binHz;
      if (f >= left && f <= center) row[b - start] = center > left ? (f - left) / (center - left) : 1;
      else if (f > center && f <= right) row[b - start] = right > center ? (right - f) / (right - center) : 1;
    }
    filters.push({start, row});
  }
  return {filters, centers: points.subarray(1, melBands + 1)};
}

/** What {@link scanSpectrum} reports about the frames it visited. */
export interface SpectrumScan {
  /** Frames visited. */
  frames: number;
  /** Linear bins per frame, `fftSize / 2 + 1`. */
  bins: number;
  /** Width of one bin in hertz. */
  binHz: number;
  /** Seconds between successive frame centers. */
  hopSeconds: number;
}

/**
 * @internal Visit every Hann-windowed magnitude frame of one channel without
 * retaining the matrix. `computeSpectrogram` allocates `frames × bins` values,
 * which for a five-minute recording at a 6 ms hop is over 200 MB; the
 * estimators that only fold frames into band sums use this instead.
 *
 * Framing matches `computeSpectrogram`: a full window slides by `hopSize`, at
 * least one zero-padded frame, and `centerSeconds` is the middle of the
 * window. `magnitudes` is the backend's own buffer: read it inside the
 * callback and copy what must outlive it.
 */
export function scanSpectrum(
  channel: Float32Array,
  sampleRate: number,
  options: {fftSize: number; hopSize: number; backend?: FFTBackend},
  visit: (frame: number, magnitudes: Float32Array, centerSeconds: number) => void,
): SpectrumScan {
  validateSampleRate(sampleRate);
  const fftSize = frameCountOption(options.fftSize, 'fftSize', 2);
  const hopSize = frameCountOption(options.hopSize, 'hopSize');
  const read = spectrumReader([channel], fftSize, options);
  const frames = Math.max(1, 1 + Math.floor((channel.length - fftSize) / hopSize));
  for (let f = 0; f < frames; f++) {
    const start = f * hopSize;
    visit(f, read(start), (start + fftSize / 2) / sampleRate);
  }
  return {frames, bins: fftSize / 2 + 1, binHz: sampleRate / fftSize, hopSeconds: hopSize / sampleRate};
}

/**
 * Compute the magnitude spectrogram of one channel.
 *
 * ```ts
 * const spec = computeSpectrogram(clip.channelData(0)!, clip.sampleRate, {fftSize: 1024, hopSize: 256});
 * // spec.magnitudes[frame * spec.binsPerFrame + bin]
 * ```
 */
export function computeSpectrogram(
  channel: Float32Array,
  sampleRate: number,
  options: SpectrogramOptions = {},
): SpectrogramData {
  validateSampleRate(sampleRate);
  const fftSize = frameCountOption(options.fftSize ?? 2048, 'fftSize', 2);
  if (fftSize % 2) throw new RangeError('Spectrogram fftSize must be even.');
  const length = channel.length;
  const maxFrames = options.maxFrames === undefined ? Infinity : frameCountOption(options.maxFrames, 'maxFrames');
  const span = Math.max(0, length - fftSize);
  const bounded = Number.isFinite(maxFrames) && span > 0 ? (maxFrames > 1 ? Math.ceil(span / (maxFrames - 1)) : span + 1) : 1;
  const hop = options.hopSize ?? Math.max(1, Math.floor(fftSize / 4));
  const hopSize = Math.max(frameCountOption(hop, 'hopSize'), bounded);
  const mel = frameCountOption(options.mel ?? 0, 'mel', 0);
  if (mel > 65536) throw new RangeError('Expected at most 65536 mel bands.');
  const read = spectrumReader([channel], fftSize, options);
  const linearBins = fftSize / 2 + 1;

  // Number of frames: slide a full window with `hopSize` steps. At least one
  // frame even for short signals (zero-padded).
  const frameCount = length >= fftSize ? 1 + Math.floor((length - fftSize) / hopSize) : 1;

  const binsPerFrame = mel > 0 ? mel : linearBins;

  const melBank = mel > 0 ? melFilterbank(mel, linearBins, sampleRate) : null;

  const magnitudes = new Float32Array(frameCount * binsPerFrame);
  const times = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    times[f] = (start + fftSize / 2) / sampleRate;
    const spectrum = read(start);
    if (!Number.isFinite(spectrum[0])) throw new RangeError('Non-finite spectrum.');
    if (spectrum.length < linearBins) throw new RangeError('FFT backend returned too few magnitude bins.');
    if (melBank) {
      for (let m = 0; m < mel; m++) {
        const {start: first, row} = melBank.filters[m];
        let acc = 0;
        for (let b = 0; b < row.length; b++) acc += row[b] * spectrum[first + b];
        magnitudes[f * binsPerFrame + m] = acc;
      }
    } else {
      magnitudes.set(spectrum.length === linearBins ? spectrum : spectrum.subarray(0, linearBins), f * binsPerFrame);
    }
  }

  const frequencies = new Float32Array(binsPerFrame);
  if (melBank) {
    frequencies.set(melBank.centers);
  } else {
    const binHz = sampleRate / fftSize;
    for (let b = 0; b < binsPerFrame; b++) frequencies[b] = b * binHz;
  }

  return {times, frequencies, magnitudes, binsPerFrame};
}
