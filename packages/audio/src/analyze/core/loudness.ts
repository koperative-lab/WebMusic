import {createBiquadFilter, kWeightingFilters} from '../../core/dsp/k-weighting';
import {channelLength} from './analysis-input';
import {truePeak} from './true-peak';
import type {LoudnessResult} from './types';

function lufs(power: number) {
  return power > 0 ? -.691 + 10 * Math.log10(power) : -Infinity;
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
  channels: Float32Array[], sampleRate: number, options: LoudnessOptions = {},
): LoudnessResult {
  const {squares, peak, powers, integratedLufs} = measurePower(channels, sampleRate, options);
  return {
    rms: squares ? Math.sqrt(squares / (channels[0].length * channels.length)) : 0,
    samplePeakDb: 20 * Math.log10(peak),
    truePeakDb: 20 * Math.log10(truePeak(channels, peak)),
    integratedLufs,
    momentary: Float32Array.from(powers, lufs),
  };
}

/** Internal summary path skips the peak interpolation and momentary curve. */
export function measurePower(channels: Float32Array[], sampleRate: number, {channelWeights}: LoudnessOptions = {}) {
  const [shelf, highPass] = kWeightingFilters(sampleRate);
  const length = channels.length ? channelLength(channels) : 0;
  if (channelWeights !== undefined && (channelWeights.length !== channels.length ||
    Array.from(channelWeights).some(w => !Number.isFinite(w) || w < 0))) {
    throw new RangeError('Expected one finite nonnegative loudness weight per channel.');
  }
  if (!length) return {squares: 0, peak: 0, powers: new Float64Array(0), integratedLufs: -Infinity};
  const block = Math.min(length, Math.max(1, Math.round(.4 * sampleRate)));
  const hop = Math.max(1, Math.round(.1 * sampleRate));
  const powers = new Float64Array(1 + Math.floor((length - block) / hop));
  const scratch = new Float32Array(Math.min(8192, length, hop));
  let squares = 0, peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const channel = channels[c];
    const pre = createBiquadFilter(shelf), rlb = createBiquadFilter(highPass);
    const weight = channelWeights?.[c] ?? channelWeight(channels.length, c);
    if (!weight) {
      for (let i = 0; i < length; i++) {
        const x = channel[i];
        squares += x * x;
        peak = Math.max(peak, Math.abs(x));
      }
      continue;
    }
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
      for (let k = first; k < next && k < powers.length; k++) powers[k] += energy * weight;
      if (stop === end) first++;
      if (stop === start) next++;
    }
  }
  if (!Number.isFinite(peak)) throw new RangeError('Loudness requires finite PCM.');
  for (let i = 0; i < powers.length; i++) {
    if (!Number.isFinite(powers[i])) throw new RangeError('Loudness filter overflow.');
    powers[i] /= block;
  }
  // The relative gate is 10 LU below the mean power above −70 LUFS.
  const absolute = 10 ** ((-70 + .691) / 10);
  const relative = gatedMean(powers, absolute) / 10;
  return {squares, peak, powers, integratedLufs: lufs(gatedMean(powers, Math.max(absolute, relative)))};
}
