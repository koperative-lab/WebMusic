import {dedicatedWorkerScope} from '@webmusic/kernel/worker';
import {attackWidth, stretchAttacks} from './stretch-attacks';
import {predictionLag} from './waveform-match';

// Nothing can correlate with an all-zero reference. Sparse drum parts
// often have a full silent window before every hit.
function silentReference(input: Float32Array[], start: number, width: number) {
  for (const data of input) {
    for (let i = start - 1; i >= start - width; i--) if (data[i] !== 0) return false;
  }
  return true;
}

// Sparse, source-rate metadata only. Each hit owns a disjoint interval,
// and prediction never reads through an earlier hit. Scanning can therefore
// finish on the original PCM before any player separates the residuals.
export function stretchPlan(samples: Float32Array[], sampleRate: number, progress?: () => void) {
  const width = attackWidth(sampleRate);
  const grains = stretchAttacks(samples, sampleRate, width, progress);
  const hits = new Uint32Array(grains.length);
  const lags = new Uint32Array(grains.length);
  const masks = new Uint32Array(grains.length);
  let quietFrames: Uint32Array | undefined;
  for (let i = 0; i < grains.length; i++) {
    if (progress && i % 64 === 0) progress();
    const {frame, channels} = grains[i];
    hits[i] = frame;
    const clean = i ? hits[i - 1] + width : 0;
    const active = channels.map(c => samples[c]);
    if (frame - clean >= width && !silentReference(active, frame, width)) {
      lags[i] = predictionLag(active, frame, width, clean);
    }
    for (const c of channels) {
      masks[i] |= 1 << c; // StretchEngine accepts at most 32 channels.
      if (lags[i]) continue;
      // Bound the rest by the preceding grain. Include very low background
      // noise only below both -80 dBFS and -66 dB relative to this attack.
      const data = samples[c];
      let peak = 0;
      for (let j = frame; j < Math.min(data.length, frame + width / 2); j++) {
        peak = Math.max(peak, Math.abs(data[j]));
        if (peak >= .2) break;
      }
      const floor = Math.max(1e-12, Math.min(.0001, peak * .0005));
      let first = frame;
      while (first > clean && Math.abs(data[first - 1]) < floor) first--;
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
      const plan = stretchPlan(samples, sampleRate, () => scope.postMessage('progress'));
      const transfer = [...samples.map(data => data.buffer), plan.hits.buffer, plan.lags.buffer, plan.masks.buffer];
      if (plan.quietFrames) transfer.push(plan.quietFrames.buffer);
      scope.postMessage({samples, plan}, transfer);
    } catch (error) {
      scope.postMessage({error: String(error)});
    }
  });
}
