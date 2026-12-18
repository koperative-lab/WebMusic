import {createBiquadFilter, kWeightingFilters} from '../../core/dsp/k-weighting';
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

/**
 * Measure RMS, sample peak (dBFS) and integrated LUFS of decoded channels.
 * The retained `truePeakDb` field is not an oversampled inter-sample true peak.
 * Momentary readings use 400 ms windows at 100 ms intervals, or one reading
 * over the available samples for a shorter clip.
 */
export function measureLoudness(channels: Float32Array[], sampleRate: number): LoudnessResult {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Expected a positive sample rate.');
  if (!channels.length) return {rms: 0, truePeakDb: -Infinity, integratedLufs: -Infinity, momentary: new Float32Array(0)};
  const length = channels[0].length;
  if (channels.some(ch => ch.length !== length)) throw new RangeError('Expected equal channel lengths.');
  const block = Math.min(length, Math.max(1, Math.round(.4 * sampleRate)));
  const hop = Math.max(1, Math.round(.1 * sampleRate));
  const powers = new Float64Array(1 + Math.floor((length - block) / hop));
  const scratch = new Float32Array(Math.min(8192, length, hop));
  const [shelf, highPass] = kWeightingFilters(sampleRate);
  let squares = 0, peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const channel = channels[c];
    const pre = createBiquadFilter(shelf), rlb = createBiquadFilter(highPass);
    const weight = c < 3 ? 1 : 1.41;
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
  for (let i = 0; i < powers.length; i++) powers[i] /= Math.max(1, block);
  // The relative gate is 10 LU below the mean power above −70 LUFS.
  const absolute = 10 ** ((-70 + .691) / 10);
  const relative = gatedMean(powers, absolute) / 10;
  return {
    rms: length ? Math.sqrt(squares / (length * channels.length)) : 0,
    truePeakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
    integratedLufs: lufs(gatedMean(powers, Math.max(absolute, relative))),
    momentary: Float32Array.from(powers, lufs),
  };
}
