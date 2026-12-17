import {hannWindow} from '@webmusic/kernel/processor-worklet';
import type {AudioClip} from '../../core';
import {predictionLag} from './hybrid-stretch';
import {stretchAttacks} from './stretch-attacks';
import type {StretchSource} from './stretch-worklet';

// Only preparation scans the input. The worklet receives one owned PCM copy
// and packed residuals, disjoint in source time. No buffers retained by
// the clip are transferred. The output rate does not enter this analysis.
export function stretchSource(clip: AudioClip): StretchSource {
  const samples = clip.channels();
  if (!samples) throw new TypeError('Stretch playback requires decoded PCM.');
  const {sampleRate} = clip;
  const width = Math.max(8, Math.min(4096, Math.round(sampleRate * .02)));
  const grains = stretchAttacks(samples, sampleRate, width);
  const hits = new Uint32Array(grains.length);
  const attacks = samples.map(() => new Float32Array(width * grains.length));
  const fall = hannWindow(width);
  const half = Math.floor(width / 2);
  for (let i = 0; i < grains.length; i++) {
    const {frame, channels} = grains[i];
    hits[i] = frame;
    const clean = i ? hits[i - 1] + width : 0;
    const lag = predictionLag(channels.map(c => samples[c]), frame, width, clean);
    const count = Math.min(width, clip.length - frame);
    for (const c of channels) {
      const data = samples[c];
      for (let j = 0; j < count; j++) {
        const prediction = lag ? data[frame + j - lag] : 0;
        const residual = (data[frame + j] - prediction) * (j < half ? 1 : fall[j]);
        attacks[c][i * width + j] = residual;
        data[frame + j] -= residual;
      }
    }
  }
  return {sampleRate, samples, hits, attacks, width, grid: clip.beatGrid?.toJSON()};
}
