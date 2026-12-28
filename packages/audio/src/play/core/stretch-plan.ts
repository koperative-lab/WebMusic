import {dedicatedWorkerScope} from '@webmusic/kernel/worker';
import {readable} from '../../core/dsp/analysis-input';
import {attackCore, attackWidth, stretchAttacks} from './stretch-attacks';
import {predictionLag} from './waveform-match';

// Nothing can correlate with an all-zero reference. Sparse drum parts
// often have a full silent window before every hit.
function silentReference(input: Float32Array[], start: number, width: number) {
  for (const data of input) {
    for (let i = start - 1; i >= start - width; i--) if (data[i] !== 0) return false;
  }
  return true;
}

// Whether an attack only adds to a held sound. One that is as strong hides
// where the period of that sound begins anew, but the two would not add up to
// the recorded level. A sound that ends with the attack is not held at all: it
// changes by as much as there was of it.
function adds(input: Float32Array[], start: number, width: number, lag: number) {
  let change = 0, held = 0;
  for (const data of input) {
    for (let i = start; i < Math.min(data.length, start + width / 2); i++) {
      change += (data[i] - data[i - lag]) ** 2;
      held += data[i - lag] ** 2;
    }
  }
  return 2 * change < held;
}

// The rest that a channel has before an attack, if it takes up 2 ms or more
// since the preceding one. Include very low background noise only below both
// -80 dBFS and -66 dB relative to this attack.
function restBefore(data: Float32Array, frame: number, width: number, clean: number) {
  let peak = 0;
  for (let j = frame; j < Math.min(data.length, frame + width / 2); j++) {
    peak = Math.max(peak, Math.abs(data[j]));
    if (peak >= .2) break;
  }
  const floor = Math.max(1e-12, Math.min(.0001, peak * .0005));
  let end = frame;
  while (end > Math.max(clean, frame - width / 40) && Math.abs(data[end - 1]) >= floor) end--;
  let start = end;
  while (start > clean && Math.abs(data[start - 1]) < floor) start--;
  return end - start >= width / 10 ? {start, end} : undefined;
}

// Sparse, source-rate metadata only. Each hit owns a disjoint interval,
// and prediction never reads through an earlier hit. Scanning can therefore
// finish on the original PCM before any player separates the residuals.
export function stretchPlan(samples: Float32Array[], sampleRate: number, progress?: () => void) {
  const width = attackWidth(sampleRate);
  samples = samples.map(readable);
  const grains = stretchAttacks(samples, sampleRate, width, progress);
  const hits = new Uint32Array(grains.length);
  const lags = new Uint32Array(grains.length);
  const masks = new Uint32Array(grains.length);
  const cores = new Uint32Array(grains.length);
  let quietFrames: Uint32Array | undefined;
  for (let i = 0; i < grains.length; i++) {
    if (progress && i % 64 === 0) progress();
    const {frame, channels} = grains[i];
    hits[i] = frame;
    const clean = i ? hits[i - 1] + width : 0;
    const active = channels.map(c => samples[c]);
    cores[i] = attackCore(active, frame, width);
    // StretchEngine accepts at most 32 channels.
    for (const c of channels) masks[i] |= 1 << c;
    // What an attack adds to a sound that goes on dies away from its middle on,
    // which is too soon for a second onset.
    if (cores[i] <= width / 2 && frame - clean >= width && !silentReference(active, frame, width)) {
      const lag = predictionLag(active, frame, width, clean);
      if (lag && adds(active, frame, width, lag)) lags[i] = lag;
    }
    if (lags[i]) continue;
    const rests = active.map(data => restBefore(data, frame, width, clean));
    // After a rest the attack begins where its sound sets in, which can be a
    // few frames before the one that marks it.
    const first = Math.min(frame, ...rests.map(rest => rest ? rest.end : frame));
    if (first < frame) {
      hits[i] = first;
      cores[i] = attackCore(active, first, width);
    }
    rests.forEach((rest, k) => {
      if (!rest) return;
      quietFrames ??= new Uint32Array(grains.length * samples.length);
      quietFrames[i * samples.length + channels[k]] = first - rest.start;
    });
  }
  return {width, hits, lags, masks, cores, quietFrames};
}

export type StretchPlan = ReturnType<typeof stretchPlan>;

export function installStretchWorker() {
  const scope = dedicatedWorkerScope();
  if (!scope) return;
  scope.addEventListener('message', event => {
    const {samples, sampleRate} = event.data as {samples: Float32Array[]; sampleRate: number};
    try {
      const plan = stretchPlan(samples, sampleRate, () => scope.postMessage('progress'));
      const transfer = [...samples, plan.hits, plan.lags, plan.masks, plan.cores].map(data => data.buffer);
      if (plan.quietFrames) transfer.push(plan.quietFrames.buffer);
      scope.postMessage({samples, plan}, transfer);
    } catch (error) {
      scope.postMessage({error: String(error)});
    }
  });
}
