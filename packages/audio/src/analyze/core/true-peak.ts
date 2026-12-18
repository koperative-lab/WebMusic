import {hannWindow} from '@webmusic/kernel/processor-worklet';

// Four samples per input interval, including the original sample. Windowed
// sinc phases at 1/4 and 3/4 are mirror images. The half phase is symmetric.
const radius = 16;
const quarter = new Float64Array(2 * radius);
const half = new Float64Array(radius);
let gainBound = 0;

function preparePhases() {
  const window = hannWindow(8 * radius);
  for (const phase of [1, 2]) {
    const taps = phase === 1 ? quarter : half;
    let sum = 0, absolute = 0;
    for (let k = 0; k < taps.length; k++) {
      const offset = 4 * (radius - k - 1) + phase;
      const x = Math.PI * offset / 4;
      const weight = Math.sin(x) / x * window[4 * radius + offset];
      taps[k] = weight;
      sum += weight;
      absolute += Math.abs(weight);
    }
    // Unity DC response. Only the left half of the symmetric phase is stored.
    gainBound = Math.max(gainBound, absolute / sum);
    for (let k = 0; k < taps.length; k++) taps[k] /= phase === 1 ? sum : 2 * sum;
  }
}

/** Largest magnitude across the original samples and the three new phases.
 * No full-rate copy. Bound each block by max |sample| times the filter L1
 * norm, including both halos, to avoid convolving quiet stretches. */
export function truePeak(channels: Float32Array[], peak: number) {
  if (!peak) return 0;
  if (!gainBound) preparePhases();
  for (const pcm of channels) {
    const last = pcm.length - 1;
    for (let start = 0; start < last; start += 64) {
      const end = Math.min(last, start + 64);
      let local = 0;
      const stop = Math.min(pcm.length, end + radius);
      for (let i = Math.max(0, start + 1 - radius); i < stop; i++) {
        local = Math.max(local, Math.abs(pcm[i]));
      }
      if (local * gainBound <= peak) continue;
      for (let i = start; i < end; i++) {
        let a = 0, b = 0, c = 0;
        for (let k = 0; k < radius; k++) {
          const left = pcm[i + 1 - radius + k] ?? 0, right = pcm[i + radius - k] ?? 0;
          const q = quarter[k], r = quarter[2 * radius - 1 - k];
          a += left * q + right * r;
          b += (left + right) * half[k];
          c += left * r + right * q;
        }
        peak = Math.max(peak, Math.abs(a), Math.abs(b), Math.abs(c));
      }
    }
  }
  return peak;
}
