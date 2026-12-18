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
  let quietFrames: Uint32Array | undefined;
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
      // Measure digital rests on the original signal. Stop at the previous
      // grain so each frame is visited at most once and a removed attack
      // cannot be mistaken for silence. Allow only numerical residue at
      // zero crossings (below -240 dBFS), not quiet backing voices.
      let first = frame;
      while (first > clean && Math.abs(data[first - 1]) < 1e-12) first--;
      if (!lag && frame - first >= width / 10) {
        quietFrames ??= new Uint32Array(grains.length * samples.length);
        quietFrames[i * samples.length + c] = frame - first;
      }
      for (let j = 0; j < count; j++) {
        const prediction = lag ? data[frame + j - lag] : 0;
        const residual = (data[frame + j] - prediction) * (j < half ? 1 : fall[j]);
        attacks[c][i * width + j] = residual;
        data[frame + j] -= residual;
      }
    }
  }
  return {sampleRate, samples, hits, attacks, quietFrames, width, grid: clip.beatGrid?.toJSON()};
}
