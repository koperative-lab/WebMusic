import {readable} from '../../core/dsp/analysis-input';
import {createBiquadFilter, kWeightingFilters, supportsKWeighting} from '../../core/dsp/k-weighting';
import {truePeak} from './true-peak';
import type {LoudnessResult} from './types';

function lufs(power: number) {
  return -.691 + 10 * Math.log10(power);
}

function gatedMean(powers: Float64Array, threshold: number) {
  let sum = 0, count = 0;
  for (const power of powers) {
    if (power <= threshold) continue;
    sum += power;
    count++;
  }
  return count ? sum / count : 0;
}

/** How channels are weighted in a loudness measurement. */
export interface LoudnessOptions {
  /** Power multipliers in PCM order. Zero excludes a channel from LUFS only. */
  channelWeights?: readonly number[];
}

// Default speaker order for quad, 5.1 and 7.1 (rear pair before side pair).
// Other layouts keep the original front-three / surround convention.
function channelWeight(count: number, c: number) {
  if (count === 4) return c < 2 ? 1 : 1.41;
  if ((count === 6 || count === 8) && c === 3) return 0;
  if (count === 8 && (c === 4 || c === 5)) return 1;
  return c < 3 ? 1 : 1.41;
}

/** Measure one decoded clip. Filter and gate on the PCM timeline. Only the
 * peak detector interpolates, so it cannot change RMS or integrated LUFS. */
export function measureLoudness(
  channels: Float32Array[], sampleRate: number, options?: LoudnessOptions,
): LoudnessResult {
  kWeightingFilters(sampleRate); // Refuses a rate the filters do not exist for.
  return measureLevels(channels, sampleRate, options, true);
}

/**
 * @internal The levels a result carries beside other analyses, which they may
 * neither fail nor slow down. A sample rate too low for the K-weighting filter
 * leaves the loudness unmeasured: NaN and two empty curves. The search for a
 * peak between the samples costs several times the rest on loud material, so
 * it runs only when it is asked for and `truePeakDb` is NaN otherwise.
 */
export function measureLevels(
  input: Float32Array[], sampleRate: number, options: LoudnessOptions | undefined, searchTruePeak: boolean,
): LoudnessResult {
  const {channels, squares, peak, powers, integratedLufs, shortTerm} = measurePower(input, sampleRate, options, true);
  return {
    rms: squares ? Math.sqrt(squares / (channels[0].length * channels.length)) : 0,
    samplePeakDb: 20 * Math.log10(peak),
    truePeakDb: searchTruePeak ? 20 * Math.log10(truePeak(channels, peak)) : NaN,
    integratedLufs,
    momentary: Float32Array.from(powers, lufs),
    shortTerm,
  };
}

const badWeights = 'Loudness channelWeights must be one finite, nonnegative number per channel.';

function check(valid: boolean, message: string) {
  if (!valid) throw new RangeError(message);
}

/** Internal summary path skips the peak interpolation and momentary curve. */
export function measurePower(
  input: Float32Array[], sampleRate: number, {channelWeights}: LoudnessOptions = {}, includeShortTerm = false,
) {
  check(Array.isArray(input) && [...input].every(channel => channel instanceof Float32Array && channel.length === input[0].length),
    'Loudness needs Float32Array channels of one length.');
  const length = input[0]?.length ?? 0;
  check(channelWeights === undefined || channelWeights?.length === input.length
    && [...channelWeights].every(weight => Number.isFinite(weight) && weight >= 0), badWeights);
  const channels = input.map(readable);
  if (!supportsKWeighting(sampleRate)) {
    return {channels, ...levelsOf(channels), powers: new Float64Array(0), shortTerm: includeShortTerm ? new Float32Array(0) : undefined, integratedLufs: NaN};
  }
  const [shelf, highPass] = kWeightingFilters(sampleRate);
  const block = Math.min(length, Math.round(.4 * sampleRate));
  const hop = Math.round(.1 * sampleRate);
  const powers = new Float64Array(length ? 1 + Math.floor((length - block) / hop) : 0);
  // Short-term windows use 30 complete 100 ms hops, or the entire
  // recording when it is shorter. Keep energies, not another PCM copy.
  const hops = includeShortTerm ? new Float64Array(Math.ceil(length / hop)) : undefined;
  const scratch = new Float32Array(Math.min(8192, length, hop));
  let squares = 0, peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const channel = channels[c];
    const weight = channelWeights?.[c] ?? channelWeight(channels.length, c);
    if (!weight) {
      const level = levelsOf([channel]);
      squares += level.squares;
      peak = Math.max(peak, level.peak);
      continue;
    }
    const pre = createBiquadFilter(shelf), rlb = createBiquadFilter(highPass);
    // Accumulate the energy between consecutive block edges once. No
    // filtered PCM copies, no rolling subtraction after a loud passage.
    // Block and hop lengths round independently at odd sample rates.
    let first = 0, next = 1, i = 0;
    while (i < length) {
      const end = first * hop + block;
      const start = next * hop;
      const stop = Math.min(length, start, end, i + scratch.length);
      pre(channel, i, stop - i, scratch);
      rlb(scratch, 0, stop - i, scratch);
      let energy = 0;
      for (let j = 0; i < stop; i++, j++) {
        const x = channel[i], y = scratch[j];
        squares += x * x;
        peak = Math.max(peak, Math.abs(x));
        energy += y * y;
      }
      if (hops) hops[next - 1] += energy * weight;
      for (let k = first; k < next && k < powers.length; k++) powers[k] += energy * weight;
      if (stop === end) first++;
      if (stop === start) next++;
    }
  }
  for (let i = 0; i < powers.length; i++) {
    check(Number.isFinite(powers[i]), badWeights);
    powers[i] /= block;
  }
  // The relative gate is 10 LU below the mean power above −70 LUFS.
  const absolute = 10 ** ((-70 + .691) / 10);
  const relative = gatedMean(powers, absolute) / 10;
  const shortTerm = hops ? shortTermLoudness(hops, hop, length) : undefined;
  return {channels, squares, peak, powers, shortTerm, integratedLufs: lufs(gatedMean(powers, Math.max(absolute, relative)))};
}

/** Sum of the squares and largest magnitude of channels no filter reads. */
function levelsOf(channels: readonly Float32Array[]) {
  let squares = 0, peak = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const x = channel[i];
      squares += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
  }
  return {squares, peak};
}

function shortTermLoudness(energy: Float64Array, hop: number, length: number): Float32Array {
  if (!length) return new Float32Array(0);
  const width = 30;
  const samples = Math.min(length, width * hop);
  const curve = new Float32Array(Math.max(1, Math.floor(length / hop) - width + 1));
  for (let start = 0; start < curve.length; start++) {
    let sum = 0;
    for (let i = start; i < Math.min(energy.length, start + width); i++) sum += energy[i];
    curve[start] = lufs(sum / samples);
  }
  return curve;
}
