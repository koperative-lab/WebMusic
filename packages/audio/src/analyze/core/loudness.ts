import {createBiquadFilter, kWeightingFilters} from '../../core/dsp/k-weighting';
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
  const {squares, peak, powers, integratedLufs, shortTerm} = measurePower(channels, sampleRate, options, true);
  return {
    rms: squares ? Math.sqrt(squares / (channels[0].length * channels.length)) : 0,
    samplePeakDb: 20 * Math.log10(peak),
    truePeakDb: 20 * Math.log10(truePeak(channels, peak)),
    integratedLufs,
    momentary: Float32Array.from(powers, lufs),
    shortTerm,
  };
}

function check(valid: boolean) {
  if (!valid) throw new RangeError('Invalid loudness input.');
}

/** Internal summary path skips the peak interpolation and momentary curve. */
export function measurePower(
  channels: Float32Array[], sampleRate: number, {channelWeights}: LoudnessOptions = {}, includeShortTerm = false,
) {
  const [shelf, highPass] = kWeightingFilters(sampleRate);
  check(Array.isArray(channels));
  const length = channels[0]?.length ?? 0;
  if (channelWeights !== undefined) {
    check(channelWeights?.length === channels.length);
    for (const weight of channelWeights) check(Number.isFinite(weight) && weight >= 0);
  }
  for (const channel of channels) check(channel instanceof Float32Array && channel.length === length);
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
      for (let i = 0; i < length; i++) {
        const x = channel[i];
        squares += x * x;
        peak = Math.max(peak, Math.abs(x));
      }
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
  check(Number.isFinite(peak));
  for (let i = 0; i < powers.length; i++) {
    check(Number.isFinite(powers[i]));
    powers[i] /= block;
  }
  // The relative gate is 10 LU below the mean power above −70 LUFS.
  const absolute = 10 ** ((-70 + .691) / 10);
  const relative = gatedMean(powers, absolute) / 10;
  const shortTerm = hops ? shortTermLoudness(hops, hop, length) : undefined;
  return {squares, peak, powers, shortTerm, integratedLufs: lufs(gatedMean(powers, Math.max(absolute, relative)))};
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
