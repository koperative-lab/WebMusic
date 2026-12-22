import {hannWindow} from '@webmusic/kernel/processor-worklet';
import type {AudioClip} from '../../core';
import {stretchPlan, type StretchPlan} from './stretch-plan';
import type {StretchSource} from './stretch-worklet';

// The worklet owns all its buffers. Only the first consumer can take the
// returned Worker PCM. Later consumers apply the same plan to a fresh copy.
export function stretchSource(clip: AudioClip, samples = clip.channels(), plan?: StretchPlan): StretchSource {
  if (!samples) throw new TypeError('Stretch playback requires decoded PCM.');
  const {sampleRate} = clip;
  const {hits, width, masks, lags, quietFrames} = plan ?? stretchPlan(samples, sampleRate);
  const attacks = samples.map(() => new Float32Array(width * hits.length));
  const fall = hannWindow(width);
  const half = Math.floor(width / 2);
  for (let i = 0; i < hits.length; i++) {
    const frame = hits[i], lag = lags[i];
    const count = Math.min(width, clip.length - frame);
    const clean = i ? hits[i - 1] + width : 0;
    for (let c = 0; c < samples.length; c++) {
      if (!(masks[i] & (1 << c))) continue;
      const data = samples[c];
      // At slow speeds both overlap reads can cross the attack before its
      // residual is due. When a chord has no reliable period, reflect its
      // preceding tail under the attack. Never reflect a rest or another hit.
      const reflect = !lag && frame - clean >= width && !quietFrames?.[i * samples.length + c];
      for (let j = 0; j < count; j++) {
        const prediction = lag ? data[frame + j - lag] : reflect ? data[frame - 1 - j] : 0;
        const residual = (data[frame + j] - prediction) * (j < half ? 1 : fall[j]);
        attacks[c][i * width + j] = residual;
        data[frame + j] -= residual;
      }
    }
  }
  return {sampleRate, samples, hits: hits.slice(), attacks, quietFrames: quietFrames?.slice(), width, grid: clip.beatGrid?.toJSON()};
}
