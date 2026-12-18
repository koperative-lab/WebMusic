// ============================================================================
// computeSpectrogram — a self-built STFT pipeline (framing → Hann window →
// hop → magnitude) over an `FFTBackend`. Kernel supplies the default FFT.
// Framing, windowing, hopping and magnitude extraction are all done here.
//
// Optional mel projection: a self-built triangular mel filterbank reduces the
// linear bins to `mel` mel bands (Slaney-style, HTK mel scale).
// ============================================================================

import {createFFT, hannWindow} from '@webmusic/kernel/processor-worklet';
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
  /** Samples between successive frames. Default `fftSize / 4`. */
  hopSize?: number;
  /**
   * At most this many frames (DEC-094): a longer signal is analysed with a
   * larger hop, so a long recording costs the same as a short one and is
   * drawn coarser, not slower. The hop never shrinks below `hopSize`.
   */
  maxFrames?: number;
  /** When set, project linear bins onto this many mel bands. */
  mel?: number;
  /** Override the default Kernel FFT backend. */
  backend?: FFTBackend;
}

/** Close Kernel's periodic Hann with the second zero endpoint for analysis. */
export function analysisWindow(size: number): Float32Array {
  if (size === 1) return Float32Array.of(1);
  const window = new Float32Array(size);
  window.set(hannWindow(size - 1));
  return window;
}

/** Read one window on the original sample axis. The next read reuses the
 * spectrum. Reductions such as chroma and flux never need a full STFT. */
export function spectrumReader(channels: Float32Array[], size: number, backend = createFftJsBackend(size)) {
  if (backend.size !== size) throw new Error(`FFT backend size ${backend.size} does not match fftSize ${size}`);
  const window = analysisWindow(size);
  const frame = new Float32Array(size);
  const first = channels[0];
  return (start: number) => {
    const count = Math.min(size, first.length - start);
    if (channels.length === 1) {
      for (let i = 0; i < count; i++) frame[i] = first[start + i] * window[i];
    } else {
      for (let i = 0; i < count; i++) {
        let sum = 0;
        for (let c = 0; c < channels.length; c++) sum += channels[c][start + i];
        frame[i] = Math.fround(sum / channels.length) * window[i];
      }
    }
    if (count < size) frame.fill(0, count);
    return backend.forward(frame);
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
  const fftSize = Math.max(2, Math.floor(options.fftSize ?? 2048));
  const length = channel.length;
  const maxFrames = options.maxFrames === undefined ? Infinity : Math.max(1, Math.floor(options.maxFrames));
  const span = Math.max(0, length - fftSize);
  const bounded = Number.isFinite(maxFrames) && span > 0 ? (maxFrames > 1 ? Math.ceil(span / (maxFrames - 1)) : span + 1) : 1;
  const hopSize = Math.max(1, Math.floor(options.hopSize ?? fftSize / 4), bounded);
  const read = spectrumReader([channel], fftSize, options.backend);
  const linearBins = fftSize / 2 + 1;

  // Number of frames: slide a full window with `hopSize` steps. At least one
  // frame even for short signals (zero-padded).
  const frameCount = length >= fftSize ? 1 + Math.floor((length - fftSize) / hopSize) : 1;

  const mel = options.mel && options.mel > 0 ? Math.floor(options.mel) : 0;
  const binsPerFrame = mel > 0 ? mel : linearBins;

  const melBank = mel > 0 ? melFilterbank(mel, linearBins, sampleRate) : null;

  const magnitudes = new Float32Array(frameCount * binsPerFrame);
  const times = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    times[f] = (start + fftSize / 2) / sampleRate;
    const spectrum = read(start);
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
