// ============================================================================
// Analyser metering shared by both families' level meters: a transparent
// `input -> analyser -> output` tap plus the level and spectrum maths that read
// it. Numbers and Web Audio nodes only — no score, no clip, no presenter, and
// nothing here decides WHEN to read a frame (a framework, canvas renderer or
// presenter drives that).
//
// Whatever reads a live analyser reads it through this meter, so that a broken
// sample is silence in one place: it takes the window's samples alone from the
// node and computes the spectrum from them. The node's own frequency data keeps
// what is broken. Its smoothing adds each spectrum to the one before, and a NaN
// stays in that sum for good in Safari and Firefox, a huge number for seconds
// in every browser.
//
// Extracted because both families had grown their own copy of the same tap
// and the same RMS / peak-hold / bar-aggregation arithmetic, and the copies
// had begun to drift. Per-family differences that are genuinely editorial —
// the minimum bar count, the frame shape each family publishes, whether a
// failing disconnect is swallowed — stay with the families; only the
// mechanism lives here.
// ============================================================================

import {silenceBroken} from './processor/samples';
import {createFFT, type FFT} from './processor/spectral';

/** One time-domain reading, before a family decides what to publish. */
export interface AnalyserMeterFrame {
  /** Raw root-mean-square of the frame, unscaled and unclamped. */
  rms: number;
  /** `rms` scaled by `levelScale` and clamped to [0, 1] — the display value. */
  level: number;
  /** Instantaneous sample peak, scaled and clamped the same way. */
  peak: number;
  /** Decaying peak hold: `max(level, previousHold - peakDecay)`. */
  peakHold: number;
}

/**
 * Options of `aggregateSpectrumBars`: how many bars, the fewest there may be, and
 * whether the input is byte FFT data.
 */
export interface SpectrumBarOptions {
  /** Requested bar count, floored to a positive integer. Non-finite values use the default 28. */
  bars?: number;
  /** Floor applied to the requested count. Floored to an integer >= 1; non-finite values use 1. */
  minimumBars?: number;
  /** Treat the input as byte FFT data (0..255) and scale to [0, 1]. Default true. */
  normalizeBytes?: boolean;
}

/**
 * Options of `AnalyserMeter`: a context to build an owned tap in or a borrowed
 * analyser, its FFT size and smoothing, and how levels and peaks are read.
 */
export interface AnalyserMeterOptions {
  /** Build and own a transparent `input -> analyser -> output` tap. */
  context?: BaseAudioContext;
  /** Borrow an existing analyser. It is never connected or disconnected. */
  analyser?: AnalyserNode;
  /** FFT size assigned to an owned analyser. Default 1024. */
  fftSize?: number;
  /** Smoothing assigned to an owned analyser. Default 0.8. */
  smoothingTimeConstant?: number;
  /** Gain applied to RMS and peak for the display values. Default 1.8. */
  levelScale?: number;
  /** Absolute peak-hold decay applied on every read. Default 0.012. */
  peakDecay?: number;
  /** Floor applied to {@link AnalyserMeter.readSpectrum}'s bar count; non-finite values use 1. */
  minimumBars?: number;
}

/** Live configuration; omitted fields retain their current values. Sources never change. */
export type AnalyserMeterConfiguration = Omit<AnalyserMeterOptions, 'context' | 'analyser'>;

/**
 * Aggregate an FFT vector into a fixed number of normalized bars. Each bar is
 * the mean of its contiguous slice. When there are at least as many bins as
 * bars, the slices tile the input exactly. When there are fewer bins than
 * bars, bins are repeated to fill the requested display width.
 */
export function aggregateSpectrumBars(
  spectrum: ArrayLike<number>,
  options: SpectrumBarOptions = {},
): Float32Array {
  const minimum = positiveBarCount(options.minimumBars, 1);
  const barCount = Math.max(minimum, positiveBarCount(options.bars, 28));
  const result = new Float32Array(barCount);
  if (spectrum.length === 0) return result;
  const byteScale = options.normalizeBytes ?? true;
  for (let bar = 0; bar < barCount; bar += 1) {
    const start = Math.floor((bar * spectrum.length) / barCount);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * spectrum.length) / barCount));
    let sum = 0;
    let count = 0;
    for (let index = start; index < end && index < spectrum.length; index += 1) {
      const raw = spectrum[index];
      sum += (Number.isFinite(raw) ? raw : 0) / (byteScale ? 255 : 1);
      count += 1;
    }
    result[bar] = clamp(count > 0 ? sum / count : 0, 0, 1);
  }
  return result;
}

/**
 * The spectrum of an analyser as the Web Audio specification defines it: each
 * window under a Blackman window, transformed, and smoothed with the one before.
 */
class AnalyserSpectrum {
  /** The smoothed magnitude of each bin, from 0 Hz up to half the sample rate. */
  readonly magnitudes: Float32Array;
  readonly #fft: FFT;
  readonly #window: Float32Array;
  readonly #real: Float32Array<ArrayBuffer>;
  readonly #imag: Float32Array;
  #time?: number;

  constructor(readonly size: number) {
    this.magnitudes = new Float32Array(size / 2);
    this.#fft = createFFT(size);
    this.#window = Float32Array.from({length: size}, (_, index) => {
      const turn = (2 * Math.PI * index) / size;
      return (0.42 - 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn)) / size;
    });
    this.#real = new Float32Array(size);
    this.#imag = new Float32Array(size);
  }

  /** Take in the newest window. At one time of the context there is one, however often it is asked for. */
  update(analyser: AnalyserNode): this {
    const time = analyser.context?.currentTime;
    if (time !== undefined && time === this.#time) return this;
    this.#time = time;
    const real = this.#real, imag = this.#imag, {magnitudes} = this;
    analyser.getFloatTimeDomainData(real);
    silenceBroken(real);
    for (let index = 0; index < real.length; index += 1) real[index]! *= this.#window[index]!;
    imag.fill(0);
    this.#fft.forward(real, imag);
    const memory = analyser.smoothingTimeConstant;
    for (let bin = 0; bin < magnitudes.length; bin += 1) {
      magnitudes[bin] = memory * magnitudes[bin]! + (1 - memory) * Math.sqrt(real[bin]! ** 2 + imag[bin]! ** 2);
    }
    return this;
  }
}

/** As in the node itself, one smoothing for all that read it. */
const spectra = new WeakMap<AnalyserNode, AnalyserSpectrum>();

function spectrumOf(analyser: AnalyserNode): Float32Array {
  let spectrum = spectra.get(analyser);
  if (spectrum?.size !== analyser.fftSize) spectra.set(analyser, spectrum = new AnalyserSpectrum(analyser.fftSize));
  return spectrum.update(analyser).magnitudes;
}

/**
 * Live analyser meter.
 *
 * Supplying `context` creates an owned pass-through tap; supplying `analyser`
 * borrows that node. The two modes are mutually exclusive so resource
 * ownership is never ambiguous.
 *
 * A sample that is NaN, infinite or past every PCM format reads as silence. It
 * costs the windows it stands in, and no reading after them.
 */
export class AnalyserMeter {
  #levelScale: number;
  #peakDecay: number;
  #minimumBars: number;
  #analyser?: AnalyserNode;
  #input?: GainNode;
  #output?: GainNode;
  #ownsGraph = false;
  #disposed = false;
  #samples?: Float32Array<ArrayBuffer>;
  #decibels?: Float32Array;
  #bytes?: Uint8Array;
  #peakHold = 0;

  constructor(options: AnalyserMeterOptions = {}) {
    if (options.context && options.analyser) {
      throw new TypeError('AnalyserMeter accepts either context or analyser, not both');
    }
    this.#levelScale = finiteNonNegative(options.levelScale, 1.8);
    this.#peakDecay = finiteNonNegative(options.peakDecay, 0.012);
    this.#minimumBars = positiveBarCount(options.minimumBars, 1);

    if (options.analyser) this.#analyser = options.analyser;
    else if (options.context) this.#buildOwnedGraph(options.context, options);
  }

  /** The owned or borrowed analyser currently read. */
  get analyser(): AnalyserNode | undefined {
    return this.#analyser;
  }

  /** Input of an owned tap; absent when borrowing an analyser. */
  get input(): AudioNode | undefined {
    return this.#input;
  }

  /** Output of an owned tap; absent when borrowing an analyser. */
  get output(): AudioNode | undefined {
    return this.#output;
  }

  /** Whether this meter created and owns its tap graph. */
  get ownsGraph(): boolean {
    return this.#ownsGraph;
  }

  /**
   * Update tuning without replacing the graph or its public input/output ports.
   * Owned analyser settings are validated together and rolled back on failure;
   * borrowed analysers are never reconfigured. Omitted fields stay unchanged.
   */
  configure(options: AnalyserMeterConfiguration = {}): void {
    if (this.#disposed) throw new Error('AnalyserMeter has been disposed');
    const analyser = this.#ownsGraph ? this.#analyser : undefined;
    if (analyser) {
      const fftSize = options.fftSize ?? analyser.fftSize;
      const smoothing = options.smoothingTimeConstant ?? analyser.smoothingTimeConstant;
      if (options.fftSize !== undefined &&
          (!Number.isInteger(fftSize) || fftSize < 32 || fftSize > 32_768 ||
           (fftSize & (fftSize - 1)) !== 0)) {
        throw new RangeError('fftSize must be a power of two from 32 to 32768');
      }
      if (options.smoothingTimeConstant !== undefined &&
          (!Number.isFinite(smoothing) || smoothing < 0 || smoothing > 1)) {
        throw new RangeError('smoothingTimeConstant must be between 0 and 1');
      }
      const previousFft = analyser.fftSize;
      const previousSmoothing = analyser.smoothingTimeConstant;
      try {
        if (options.fftSize !== undefined) analyser.fftSize = fftSize;
        if (options.smoothingTimeConstant !== undefined) analyser.smoothingTimeConstant = smoothing;
      } catch (error) {
        try { analyser.fftSize = previousFft; } catch { /* preserve configuration failure */ }
        try { analyser.smoothingTimeConstant = previousSmoothing; } catch { /* preserve configuration failure */ }
        throw error;
      }
    }
    if (options.levelScale !== undefined) this.#levelScale = finiteNonNegative(options.levelScale, 1.8);
    if (options.peakDecay !== undefined) this.#peakDecay = finiteNonNegative(options.peakDecay, 0.012);
    if (options.minimumBars !== undefined) this.#minimumBars = positiveBarCount(options.minimumBars, 1);
  }

  /** Read one time-domain frame and derive its level, peak and peak hold. */
  readLevel(): AnalyserMeterFrame {
    const samples = this.readTimeDomain();
    let sumSquares = 0;
    let samplePeak = 0;
    for (const sample of samples) {
      sumSquares += sample * sample;
      samplePeak = Math.max(samplePeak, Math.abs(sample));
    }
    const rms = Math.sqrt(sumSquares / samples.length);
    const level = clamp(rms * this.#levelScale, 0, 1);
    const peak = clamp(samplePeak * this.#levelScale, 0, 1);
    this.#peakHold = Math.max(level, this.#peakHold - this.#peakDecay);
    return {rms, level, peak, peakHold: this.#peakHold};
  }

  /** Read one frequency-domain frame, aggregated into normalized bars. */
  readSpectrum(bars = 28): Float32Array {
    return aggregateSpectrumBars(this.readFrequencyBytes(), {
      bars,
      minimumBars: this.#minimumBars,
      normalizeBytes: true,
    });
  }

  /** Read the newest `fftSize` samples. The array is a scratch buffer the next read fills again; copy it to retain it. */
  readTimeDomain(): Float32Array {
    const analyser = this.#assertReadable();
    if (this.#samples?.length !== analyser.fftSize) this.#samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(this.#samples);
    return silenceBroken(this.#samples);
  }

  /** Read each frequency bin in decibels, the numbers of `getFloatFrequencyData`. Scratch buffer; copy to retain. */
  readFrequencyDecibels(): Float32Array {
    const magnitudes = spectrumOf(this.#assertReadable());
    if (this.#decibels?.length !== magnitudes.length) this.#decibels = new Float32Array(magnitudes.length);
    for (let bin = 0; bin < magnitudes.length; bin += 1) this.#decibels[bin] = 20 * Math.log10(magnitudes[bin]!);
    return this.#decibels;
  }

  /**
   * Read each frequency bin as a byte, 0 at the analyser's `minDecibels` and 255
   * at its `maxDecibels`, the numbers of `getByteFrequencyData`. Scratch buffer;
   * copy to retain.
   */
  readFrequencyBytes(): Uint8Array {
    const {minDecibels, maxDecibels} = this.#assertReadable();
    const decibels = this.readFrequencyDecibels();
    if (this.#bytes?.length !== decibels.length) this.#bytes = new Uint8Array(decibels.length);
    const scale = 255 / (maxDecibels - minDecibels);
    for (let bin = 0; bin < decibels.length; bin += 1) this.#bytes[bin] = clamp(Math.floor(scale * (decibels[bin]! - minDecibels)), 0, 255);
    return this.#bytes;
  }

  /**
   * Release an owned graph; a borrowed analyser is never disconnected. Every
   * owned node is attempted even when an earlier disconnect throws, and the
   * meter has reached its disposed state before the first error is rethrown.
   * Repeated calls are safe.
   */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const analyser = this.#analyser;
    const input = this.#input;
    const output = this.#output;
    const ownsGraph = this.#ownsGraph;

    this.#analyser = undefined;
    this.#input = undefined;
    this.#output = undefined;
    this.#ownsGraph = false;
    this.#samples = undefined;
    this.#decibels = undefined;
    this.#bytes = undefined;
    this.#peakHold = 0;

    if (!ownsGraph) return;
    let failed = false;
    let firstError: unknown;
    for (const node of [input, analyser, output]) {
      try {
        node?.disconnect();
      } catch (error) {
        if (!failed) firstError = error;
        failed = true;
      }
    }
    if (failed) throw firstError;
  }

  #buildOwnedGraph(context: BaseAudioContext, options: AnalyserMeterOptions): void {
    let input: GainNode | undefined;
    let output: GainNode | undefined;
    let analyser: AnalyserNode | undefined;
    try {
      input = context.createGain();
      output = context.createGain();
      analyser = context.createAnalyser();
      analyser.fftSize = options.fftSize ?? 1024;
      analyser.smoothingTimeConstant = options.smoothingTimeConstant ?? 0.8;
      input.connect(analyser);
      analyser.connect(output);
    } catch (error) {
      for (const node of [input, analyser, output]) {
        try {
          node?.disconnect();
        } catch {
          // Preserve the construction failure after a best-effort rollback.
        }
      }
      throw error;
    }
    this.#input = input;
    this.#output = output;
    this.#analyser = analyser;
    this.#ownsGraph = true;
  }

  #assertReadable(): AnalyserNode {
    if (this.#disposed) throw new Error('AnalyserMeter has been disposed');
    if (!this.#analyser) throw new Error('AnalyserMeter has no analyser');
    return this.#analyser;
  }
}

/** Build an {@link AnalyserMeter} (the `createX` convention). */
export function createAnalyserMeter(options?: AnalyserMeterOptions): AnalyserMeter {
  return new AnalyserMeter(options);
}

function finiteNonNegative(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) ? fallback : Math.max(0, value);
}

function positiveBarCount(value: number | undefined, fallback: number): number {
  return Math.max(1, Math.floor(finiteNonNegative(value, fallback)));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
