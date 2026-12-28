import {hannWindow, silenceBroken} from '@webmusic/kernel/processor-worklet';
import type {AudioClip} from '../../core';
import {stretchPlan, type StretchPlan} from './stretch-plan';
import type {StretchSource} from './stretch-worklet';

// The worklet owns all its buffers. Only the first consumer can take the
// returned Worker PCM. Later consumers apply the same plan to a fresh copy.
export function stretchSource(clip: AudioClip, samples = clip.channels(), plan?: StretchPlan): StretchSource {
  if (!samples) throw new TypeError('Stretch playback requires decoded PCM.');
  // In the formant filter one broken sample would silence the rest of the clip.
  for (const channel of samples) silenceBroken(channel);
  const {sampleRate} = clip;
  const {hits, width, masks, cores, lags, quietFrames} = plan ?? stretchPlan(samples, sampleRate);
  // Each attack is kept as recorded, with 5 ms more on either side for the
  // fades and for the filter of a transposed read. A held bass is elsewhere in
  // its cycle when the attack comes, and would click in a shorter fade.
  const margin = Math.round(width / 4), stride = width + 2 * margin, half = Math.floor(width / 2);
  const attacks = samples.map((data, c) => {
    const packed = new Float32Array(stride * hits.length);
    hits.forEach((frame, i) => {
      if (!(masks[i] >>> c & 1)) return;
      const from = Math.max(0, frame - margin);
      packed.set(data.subarray(from, frame + width + margin), i * stride + from - frame + margin);
    });
    return packed;
  });
  const rise = hannWindow(2 * margin), fall = hannWindow(width);
  hits.forEach((frame, i) => {
    const lag = lags[i], count = Math.min(width, clip.length - frame);
    samples.forEach((data, c) => {
      if (!(masks[i] >>> c & 1)) return;
      // At slow speeds the overlapping reads can cross the attack before it
      // is due. A sound with a clear period goes on underneath it.
      if (lag) {
        for (let j = -margin; j < count; j++) {
          const x = data[frame + j], share = j < 0 ? rise[margin + j] : j < half ? 1 : fall[j];
          data[frame + j] = x - share * (x - data[frame + j - lag]);
        }
        return;
      }
      // Any other sound turns back at the attack. Never turn back into what
      // was heard before a rest.
      const back = quietFrames?.[i * samples.length + c] ? 0 : frame;
      for (let j = 0; j < Math.min(half, count); j++) {
        const from = j % (2 * back || 1);
        data[frame + j] = back && data[from < back ? back - 1 - from : from - back];
      }
    });
  });
  return {
    sampleRate, samples, hits: hits.slice(), attacks, masks, cores, lags, quietFrames: quietFrames?.slice(), width, margin,
    grid: clip.beatGrid?.toJSON(),
  };
}
