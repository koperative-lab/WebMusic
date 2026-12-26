// ============================================================================
// Chroma over time — the twelve pitch classes of each short-time spectrum.
//
// `computeChromagram` (in key.ts) folds a whole signal into one histogram for
// key detection. "Which notes sound now" and "which chord is this bar" need
// one histogram per frame. Both count only the spectral peaks. A partial is a
// local maximum of the magnitude spectrum; its frequency is refined by a
// parabola through the peak and its neighbours, and its magnitude goes to the
// one class that frequency belongs to. Folding every bin instead smears each
// partial over the classes its main lobe covers, which below about 250 Hz is
// three of them — enough to turn E major into A major on a piano recording.
//
// `chromaFromSpectrum` is that fold for one frame, so a live analyser frame
// and an offline one are read the same way.
// ============================================================================

import {frameCountOption, windowOption} from '../../core/dsp/analysis-input';
import {type AnalysisInput, monoMix, nearestPowerOfTwo, noteRange} from './signal';
import {scanSpectrum} from './spectrogram';

/** The windows and partials `computeChromaFrames` reads. */
export interface ChromaOptions {
  /** STFT window size, a power of two of at least 8. Default the one nearest 186 ms (8192 at 44.1 and 48 kHz). */
  fftSize?: number;
  /** Samples between frames. Default `fftSize / 2`. */
  hopSize?: number;
  /** Lowest partial (Hz) counted, with the whole note nearest to it. Default 82.4 (E2). */
  minFreq?: number;
  /** Highest partial (Hz) counted, with the whole note nearest to it. Default 2000. */
  maxFreq?: number;
}

/** The partials `chromaFromSpectrum` counts and the scale of its input. */
export interface ChromaSpectrumOptions {
  /** Lowest partial (Hz) counted, with the whole note nearest to it. Default 82.4 (E2). */
  minFreq?: number;
  /** Highest partial (Hz) counted, with the whole note nearest to it. Default 2000. */
  maxFreq?: number;
  /** Whether the frame holds decibels (as `AnalyserNode.getFloatFrequencyData` returns) instead of linear magnitudes. Default false. */
  decibels?: boolean;
}

/** Per-frame chroma (see {@link computeChromaFrames}). */
export interface ChromaFrames {
  /** Frame center times in seconds. */
  times: Float32Array;
  /** Row-major classes, C first: `chroma[frame * 12 + pitchClass]`. */
  chroma: Float32Array;
  /** Number of frames. */
  frames: number;
}

// From E2: the roots of guitar and piano chords count, the body of a kick drum does not.
const DEFAULT_MIN_FREQ = 82.4;
const DEFAULT_MAX_FREQ = 2000;

// The first four partials of a note, in semitones above it.
const PARTIALS = [0, 12, 19, 24];

/**
 * @internal The classes as they sound when each of `notes` is played: every
 * partial of a note `overtone` times as strong as the one below. A chroma holds the partials
 * of a sound and not its notes, and the third one of a note is the fifth above
 * it. Compared with the bare notes, music reads a fifth too high, F major as
 * C major, and a major chord as the minor one on its third.
 */
export function sounding(notes: ArrayLike<number>, overtone = 0.5): Float64Array {
  const classes = new Float64Array(12);
  for (let note = 0; note < 12; note++) {
    PARTIALS.forEach((above, partial) => { classes[(note + above) % 12] += notes[note]! * overtone ** partial; });
  }
  return classes;
}

function resolveRange(minFreq: number | undefined, maxFreq: number | undefined): {min: number; max: number} {
  const min = minFreq ?? DEFAULT_MIN_FREQ;
  const max = maxFreq ?? DEFAULT_MAX_FREQ;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= min) {
    throw new RangeError('chroma minFreq and maxFreq must be finite, with 0 < minFreq < maxFreq');
  }
  return {min, max};
}

/** @internal What the peaks of some frames weigh together, and the part of it that stands out of its surroundings. */
export interface PeakWeight {
  all: number;
  standing: number;
  count: number;
}

/**
 * @internal Whether the peaks are partials of notes. Noise is made of peaks as
 * well, and folded they always lean toward some key or chord. But next to none
 * of them reaches three times the level around it, as a partial of any note
 * does: at most 1.2% of the peaks' magnitude in white, pink and brown noise,
 * against 3.5% and more in music under louder noise. Few peaks scatter, so
 * they have four average ones to pass on top.
 */
export function holdsNotes({all, standing, count}: PeakWeight): boolean {
  return standing > all * Math.min(0.5, 0.02 + 4 / count);
}

/**
 * @internal Add one frame's spectral peaks to `out` (12 classes from
 * `offset`), and to `weight` when it is given: those of the notes from the one
 * nearest `min` to the one nearest `max`. `binHz` is the width of a bin.
 * Shared with `computeChromagram`.
 */
export function foldPeaks(
  magnitudes: ArrayLike<number>,
  count: number,
  binHz: number,
  min: number,
  max: number,
  decibels: boolean,
  out: Float32Array | Float64Array,
  offset: number,
  weight?: PeakWeight,
): void {
  const linear = (index: number): number => {
    const value = magnitudes[index]!;
    if (!decibels) return value > 0 ? value : 0;
    return Number.isFinite(value) ? 10 ** (value / 20) : 0;
  };
  const mean = (from: number, to: number): number => {
    let sum = 0, bins = 0;
    for (let bin = Math.max(0, from); bin <= to && bin < count; bin++, bins++) sum += linear(bin);
    return bins ? sum / bins : 0;
  };
  const [low, high] = noteRange(min, max);
  const first = Math.max(1, Math.floor(low / binHz));
  const last = Math.min(count - 2, Math.ceil(high / binHz));
  // What lies 120 dB under the loudest bin is the rounding of the transform. A
  // frame with no peak above that, such as a constant sample, holds no notes.
  let loudest = -Infinity;
  for (let bin = 0; bin < count; bin++) if (magnitudes[bin]! > loudest && magnitudes[bin]! < Infinity) loudest = magnitudes[bin]!;
  const floor = decibels ? loudest - 120 : loudest * 1e-6;
  let peak = first;
  while (peak <= last && !(magnitudes[peak]! > floor && magnitudes[peak]! > magnitudes[peak - 1]! && magnitudes[peak]! >= magnitudes[peak + 1]!)) peak++;
  if (peak > last) return;
  let below = first > 0 ? linear(first - 1) : 0;
  let here = first <= last ? linear(first) : 0;
  for (let bin = first; bin <= last; bin++) {
    const above = linear(bin + 1);
    if (here > below && here >= above && here > 0) {
      // Vertex of the parabola through the three points: the partial's own frequency.
      const curvature = below - 2 * here + above;
      const shift = curvature !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (below - above)) / curvature)) : 0;
      const frequency = (bin + shift) * binHz;
      if (frequency >= low && frequency <= high) {
        const pitch = Math.round(69 + 12 * Math.log2(frequency / 440));
        out[offset + (((pitch % 12) + 12) % 12)] += here;
        // The louder side of the peak, its own lobe left out, so that the slope of a
        // dark noise is no partial. Under the fourth bin the slope is all there is.
        if (weight && bin >= 4) {
          weight.all += here;
          weight.count++;
          if (here > 3 * Math.max(mean(bin - 24, bin - 2), mean(bin + 2, bin + 24))) weight.standing += here;
        }
      }
    }
    below = here;
    here = above;
  }
}

/**
 * Fold one magnitude spectrum into twelve pitch classes, C first.
 *
 * ```ts
 * const meter = new AnalyserMeter({analyser});
 * const now = chromaFromSpectrum(meter.readFrequencyDecibels(), analyser.context.sampleRate, {decibels: true});
 * const chord = chordFromChroma(now)?.name;
 * ```
 *
 * Bin `k` is read at `k × sampleRate / fftSize`, where `fftSize` is
 * `2 × (length − 1)` for a frame of odd length (one that includes its Nyquist
 * bin, as `FFTBackend.forward` returns) and `2 × length` for an even one (as an
 * `AnalyserNode` returns).
 */
export function chromaFromSpectrum(
  magnitudes: ArrayLike<number>,
  sampleRate: number,
  options: ChromaSpectrumOptions = {},
): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('chromaFromSpectrum sampleRate must be a positive finite number');
  }
  const out = new Float32Array(12);
  const count = magnitudes.length;
  if (count < 3) return out;
  const fftSize = count % 2 === 1 ? 2 * (count - 1) : 2 * count;
  const {min, max} = resolveRange(options.minFreq, options.maxFreq);
  foldPeaks(magnitudes, count, sampleRate / fftSize, min, max, options.decibels ?? false, out, 0);
  return out;
}

/**
 * The twelve pitch classes of each frame of a signal (channels are mixed to
 * mono).
 *
 * ```ts
 * const {times, chroma, frames} = computeChromaFrames(clip.channels()!, clip.sampleRate);
 * const classAt = (frame: number, pitchClass: number) => chroma[frame * 12 + pitchClass]; // C = 0
 * ```
 */
export function computeChromaFrames(input: AnalysisInput, sampleRate: number, options: ChromaOptions = {}): ChromaFrames {
  return weighChromaFrames(input, sampleRate, options);
}

/** @internal {@link computeChromaFrames}, telling `weigh` what each frame's peaks weigh. */
export function weighChromaFrames(
  input: AnalysisInput, sampleRate: number, options: ChromaOptions, weigh?: (frame: number, weight: PeakWeight) => void,
): ChromaFrames {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('computeChromaFrames sampleRate must be a positive finite number');
  }
  const fftSize = windowOption(options.fftSize ?? nearestPowerOfTwo(0.186 * sampleRate, 256), 'chroma fftSize', 8);
  const hopSize = frameCountOption(options.hopSize ?? fftSize / 2, 'chroma hopSize');
  const {min, max} = resolveRange(options.minFreq, options.maxFreq);
  const mono = monoMix(input);
  if (mono.length === 0) return {times: new Float32Array(0), chroma: new Float32Array(0), frames: 0};
  const frames = mono.length >= fftSize ? 1 + Math.floor((mono.length - fftSize) / hopSize) : 1;
  const times = new Float32Array(frames);
  const chroma = new Float32Array(frames * 12);
  const bins = fftSize / 2 + 1;
  const binHz = sampleRate / fftSize;
  scanSpectrum(mono, sampleRate, {fftSize, hopSize}, (frame, magnitudes, seconds) => {
    times[frame] = seconds;
    const weight = weigh && {all: 0, standing: 0, count: 0};
    foldPeaks(magnitudes, bins, binHz, min, max, false, chroma, frame * 12, weight);
    if (weight) weigh(frame, weight);
  });
  return {times, chroma, frames};
}
