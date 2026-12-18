import {dedicatedWorkerScope} from '@webmusic/kernel/worker';
import {stretchAttacks} from './stretch-attacks';
import {predictionLag} from './waveform-match';

// Sparse, source-rate metadata only. Each hit owns a disjoint interval,
// and prediction never reads through an earlier hit. Scanning can therefore
// finish on the original PCM before any player separates the residuals.
export function stretchPlan(samples: Float32Array[], sampleRate: number) {
  const width = Math.max(8, Math.min(4096, Math.round(sampleRate * .02)));
  const grains = stretchAttacks(samples, sampleRate, width);
  const hits = new Uint32Array(grains.length);
  const lags = new Uint32Array(grains.length);
  const masks = new Uint32Array(grains.length);
  let quietFrames: Uint32Array | undefined;
  for (let i = 0; i < grains.length; i++) {
    const {frame, channels} = grains[i];
    hits[i] = frame;
    const clean = i ? hits[i - 1] + width : 0;
    lags[i] = predictionLag(channels.map(c => samples[c]), frame, width, clean);
    for (const c of channels) {
      masks[i] |= 1 << c; // StretchEngine accepts at most 32 channels.
      if (lags[i]) continue;
      // Bound each digital rest by the preceding grain. Allow numerical
      // residue below -240 dBFS at zero crossings, never a quiet backing voice.
      const data = samples[c];
      let first = frame;
      while (first > clean && Math.abs(data[first - 1]) < 1e-12) first--;
      if (frame - first >= width / 10) {
        quietFrames ??= new Uint32Array(grains.length * samples.length);
        quietFrames[i * samples.length + c] = frame - first;
      }
    }
  }
  return {width, hits, lags, masks, quietFrames};
}

export type StretchPlan = ReturnType<typeof stretchPlan>;

export function installStretchWorker() {
  const scope = dedicatedWorkerScope();
  if (!scope) return;
  scope.addEventListener('message', event => {
    const {samples, sampleRate} = event.data as {samples: Float32Array[]; sampleRate: number};
    try {
      const plan = stretchPlan(samples, sampleRate);
      const transfer = [...samples.map(data => data.buffer), plan.hits.buffer, plan.lags.buffer, plan.masks.buffer];
      if (plan.quietFrames) transfer.push(plan.quietFrames.buffer);
      scope.postMessage({samples, plan}, transfer);
    } catch (error) {
      scope.postMessage({error: String(error)});
    }
  });
}
