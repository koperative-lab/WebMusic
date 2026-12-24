import {prepareProcessor, processorName} from '@webmusic/kernel/processor';
import type {AudioClip} from '../../../core';
import {loadWorklet} from '../../../core/utils/worklet';
import {stretchDefinition} from '../../core/stretch-config';
import {stretchPlan, type StretchPlan} from '../../core/stretch-plan';
import {stretchSource} from '../../core/stretch-source';

declare const __WM_STRETCH_WORKLET__: string;
declare const __WM_STRETCH_WORKER__: string;

export function prepareStretchProcessor(context: BaseAudioContext) {
  return prepareProcessor(context, stretchDefinition, {register: () => loadWorklet(context, 'stretch', __WM_STRETCH_WORKLET__)});
}

export const stretchProcessorName = processorName(stretchDefinition);

interface Scan {
  plan: StretchPlan;
  samples?: Float32Array[];
}

interface Pending {
  result: Promise<Scan | undefined>;
  controller: AbortController;
  users: number;
}

// Weak identity avoids conflating revisions with the same clip id. Completed
// entries contain neither PCM nor contexts, ports, players or promises.
const plans = new WeakMap<AudioClip, StretchPlan>();
const pending = new WeakMap<AudioClip, Pending>();

async function scanInWorker(samples: Float32Array[], sampleRate: number, signal: AbortSignal) {
  let url: string | undefined, worker: Worker | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    try {
      url = URL.createObjectURL(new Blob([__WM_STRETCH_WORKER__], {type: 'text/javascript'}));
      worker = new Worker(url);
    } catch { return; } // Worker creation can be blocked by page policy.
    const job = worker;
    return await new Promise<Scan | undefined>((resolve, reject) => {
      // A long recording on a slow device has no time limit. Give up only
      // two minutes after the last sign of progress. Count silent intervals,
      // since a device that wakes from sleep fires no more than one of them.
      const watch = () => {
        let silent = 0;
        clearInterval(timer);
        timer = setInterval(() => { if (++silent === 4) reject(new Error('Stretch analysis timed out.')); }, 30000);
      };
      signal.onabort = () => resolve(undefined);
      job.onmessage = ({data}: MessageEvent<Scan | {error: string} | 'progress'>) => {
        if (data === 'progress') watch();
        else if ('error' in data) reject(new Error(data.error));
        else resolve(data);
      };
      job.onerror = event => { event.preventDefault(); resolve(undefined); };
      job.onmessageerror = () => reject(new Error('Cannot read the stretch analysis result.'));
      watch();
      job.postMessage({samples, sampleRate}, samples.map(channel => channel.buffer));
    });
  } finally {
    signal.onabort = null;
    clearInterval(timer);
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
  }
}

async function scan(clip: AudioClip, signal: AbortSignal): Promise<Scan | undefined> {
  let samples = clip.channels()!;
  // Budget by actual FFT input, so multichannel clips offload sooner.
  if (clip.length * clip.numberOfChannels >= 96000 && typeof Worker !== 'undefined') {
    const result = await scanInWorker(samples, clip.sampleRate, signal);
    if (signal.aborted || result) return result;
    // A failed script load can happen after ownership already changed.
    if (!samples[0].length) samples = clip.channels()!;
  }
  return {samples, plan: stretchPlan(samples, clip.sampleRate)};
}

// A mixer preloads its tracks together. Wait for a slot before copying PCM
// or watching the Worker. Set iteration gives FIFO with cheap removal.
const waiting = new Set<() => void>();
let active = 0;
function schedule(clip: AudioClip, signal: AbortSignal): Promise<Scan | undefined> {
  return new Promise((resolve, reject) => {
    const start = () => {
      waiting.delete(start);
      signal.onabort = null;
      active++;
      scan(clip, signal).then(resolve, reject).finally(() => {
        active--;
        waiting.values().next().value?.();
      });
    };
    if (active < 2) start();
    else {
      waiting.add(start);
      signal.onabort = () => { waiting.delete(start); resolve(undefined); };
    }
  });
}

export async function prepareStretchSource(clip: AudioClip, signal: AbortSignal) {
  const cached = plans.get(clip);
  if (cached) return stretchSource(clip, undefined, cached);
  let job = pending.get(clip);
  if (!job) {
    const controller = new AbortController();
    job = {controller, result: schedule(clip, controller.signal), users: 0};
    pending.set(clip, job);
  }
  job.users++;
  const release = () => {
    if (--job.users === 0) {
      pending.delete(clip);
      job.controller.abort();
    }
  };
  signal.addEventListener('abort', release, {once: true});
  try {
    const result = await job.result;
    if (signal.aborted || !result) return;
    plans.set(clip, result.plan);
    const samples = result.samples;
    result.samples = undefined;
    return stretchSource(clip, samples, result.plan);
  } finally {
    signal.removeEventListener('abort', release);
    if (!signal.aborted) release();
  }
}
