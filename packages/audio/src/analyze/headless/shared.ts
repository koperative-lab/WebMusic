// The clip, not a filename or a mutable player, is the revision. Each reader
// has its own promise and cancellation. Only the last reader stops the work.
import type {AudioClip} from '../../core';
import type {AudioAnalysisResult, AudioAnalysisTask} from '../core/types';
import {analyzeAudioClip} from '../core/analyze-clip';
import {ANALYSIS_KINDS} from '../core/analysis-messages';

/** A hold on an analysis that others may share; the work stops when its last holder releases it. */
export interface AudioAnalysisLease<T> {
  /** The same read-only result as other holders of the same analysis. */
  readonly ready: Promise<T>;
  /** Drop this reader. A pending promise rejects with AbortError. Safe to repeat. */
  release(): void;
}

interface Work<T> {
  readonly result: Promise<T>;
  readonly stop: AbortController;
  readers: number;
}

const aborted = () => Object.assign(new Error('The audio analysis was released.'), {name: 'AbortError'});

/** @internal Share work until all readers release it. Failed attempts leave the cache. */
export function acquireReading<K, T>(
  pool: Map<K, Work<T>>, key: K, compute: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal,
): AudioAnalysisLease<T> {
  if (signal?.aborted) return {ready: Promise.reject(aborted()), release() {}};
  let current = pool.get(key);
  if (!current) {
    const stop = new AbortController();
    const result = Promise.resolve().then(() => {
      if (stop.signal.aborted) throw aborted();
      return compute(stop.signal);
    });
    current = {result, stop, readers: 0};
    pool.set(key, current);
    result.catch(() => { if (pool.get(key) === current) pool.delete(key); });
  }
  const work = current;
  work.readers++;
  let active = true;
  let cancel: (reason: Error) => void;
  const ready = new Promise<T>((resolve, reject) => {
    cancel = reject;
    work.result.then(value => { if (active) resolve(value); }, reason => { release(); reject(reason); });
  });
  function release() {
    if (!active) return;
    active = false;
    signal?.removeEventListener('abort', cancelReader);
    if (--work.readers === 0) {
      if (pool.get(key) === work) pool.delete(key);
      work.stop.abort();
    }
  }
  function cancelReader() {
    if (!active) return;
    release();
    cancel(aborted());
  }
  signal?.addEventListener('abort', cancelReader, {once: true});
  return {ready, release: cancelReader};
}

interface Batch {
  readonly tasks: Set<AudioAnalysisTask>;
  started: boolean;
}

const analyses = new WeakMap<AudioClip, Map<Batch, Work<AudioAnalysisResult>>>();

/**
 * Acquire the Session's default estimates without owning a Session. Requests
 * in the same turn share one union of tasks, including a common tempo grid.
 * A later reader can reuse a superset while another lease still holds it.
 */
export function acquireAudioAnalysis(
  clip: AudioClip, tasks: readonly AudioAnalysisTask[] = ['peaks', 'loudness'], signal?: AbortSignal,
): AudioAnalysisLease<AudioAnalysisResult> {
  if (!Array.isArray(tasks) || tasks.some(task => !ANALYSIS_KINDS.includes(task))) throw new RangeError('Unknown audio analysis task.');
  if (signal?.aborted) return {ready: Promise.reject(aborted()), release() {}};
  let pool = analyses.get(clip);
  if (!pool) analyses.set(clip, pool = new Map());
  const batches = [...pool.keys()];
  const batch = batches.find(entry => tasks.every(task => entry.tasks.has(task)))
    ?? batches.find(entry => !entry.started)
    ?? {tasks: new Set<AudioAnalysisTask>(['peaks']), started: false}; // Every result carries the peaks.
  for (const task of tasks) batch.tasks.add(task);
  return acquireReading(pool, batch, async stop => {
    batch.started = true;
    return analyzeAudioClip(clip, {tasks: [...batch.tasks]}, stop);
  }, signal);
}

/** @internal A separate pool per clip keeps the key space small. */
export function readingPool<T>() {
  const clips = new WeakMap<AudioClip, Map<string, Work<T>>>();
  return (clip: AudioClip) => {
    let pool = clips.get(clip);
    if (!pool) clips.set(clip, pool = new Map());
    return pool;
  };
}
