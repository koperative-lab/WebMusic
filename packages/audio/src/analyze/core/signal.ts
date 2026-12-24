// ============================================================================
// Small signal helpers the estimators share. Internal: nothing here is part of
// the public surface, and none of it holds state.
// ============================================================================

import {applyBiquad, designBiquad, type BiquadKind} from '../../core';
import {readable} from '../../core/dsp/analysis-input';
import {createBiquadFilter} from '../../core/dsp/k-weighting';

/** One channel, or the channels of a clip. */
export type AnalysisInput = Float32Array | readonly Float32Array[];

/** The channels of an input, whichever form it took, with a broken sample read as silence. */
export function channelsOf(input: AnalysisInput): readonly Float32Array[] {
  return (input instanceof Float32Array ? [input] : input).map(readable);
}

/** Equal-weight mono mix; a single channel is returned as it is, not copied. */
export function monoMix(input: AnalysisInput): Float32Array {
  const channels = channelsOf(input);
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0]!;
  const length = channels[0]!.length;
  const out = new Float32Array(length);
  for (const channel of channels) {
    const count = Math.min(length, channel.length);
    for (let index = 0; index < count; index++) out[index] += channel[index]!;
  }
  const gain = 1 / channels.length;
  for (let index = 0; index < length; index++) out[index] *= gain;
  return out;
}

/** Apply a fourth-order filter, optionally repeating it backwards for zero phase. */
export function filterTwice(
  signal: Float32Array, kind: BiquadKind, sampleRate: number, frequency: number, forwardBackward = false,
): Float32Array {
  const section = designBiquad(kind, sampleRate, frequency);
  const out = applyBiquad(signal, section);
  createBiquadFilter(section)(out, 0, out.length, out);
  if (forwardBackward) {
    out.reverse();
    createBiquadFilter(section)(out, 0, out.length, out);
    createBiquadFilter(section)(out, 0, out.length, out);
    out.reverse();
  }
  return out;
}

/**
 * The span in hertz that two limits take in: the whole note nearest each. A
 * note on a limit reads a little to either side of it, up to 40 cents in a
 * short window. A limit near the quarter tone between two notes has an eighth
 * tone of room, so that a tone on the limit itself is in the span too.
 */
export function noteRange(min: number, max: number): [low: number, high: number] {
  const note = (hz: number) => 440 * 2 ** (Math.round(12 * Math.log2(hz / 440)) / 12);
  return [
    Math.min(note(min) * 2 ** (-1 / 24), min * 2 ** (-1 / 48)),
    Math.max(note(max) * 2 ** (1 / 24), max * 2 ** (1 / 48)),
  ];
}

/** The power of two nearest `value` on a log scale, at least `minimum`. */
export function nearestPowerOfTwo(value: number, minimum = 64): number {
  return Math.max(minimum, 2 ** Math.round(Math.log2(Math.max(1, value))));
}

/** The smallest power of two not below `value`, at least `minimum`. */
export function nextPowerOfTwo(value: number, minimum = 64): number {
  return Math.max(minimum, 2 ** Math.ceil(Math.log2(Math.max(1, value))));
}

/** The value at a quantile (0..1) of an unsorted list; `NaN` for an empty one. */
export function quantile(values: ArrayLike<number>, fraction: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = Float64Array.from(values).sort();
  const position = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))));
  return sorted[position]!;
}

/** Middle value of an unsorted list; `NaN` for an empty one. */
export function median(values: ArrayLike<number>): number {
  return quantile(values, 0.5);
}

/** Frame index range `[low, high]` of the FFT bins inside a frequency band, or `undefined` when none is. */
export function binRange(
  minFreq: number,
  maxFreq: number,
  binHz: number,
  bins: number,
): {low: number; high: number} | undefined {
  const low = Math.max(0, Math.ceil(minFreq / binHz - 1e-9));
  const high = Math.min(bins - 1, Math.floor(maxFreq / binHz + 1e-9));
  return high >= low ? {low, high} : undefined;
}
