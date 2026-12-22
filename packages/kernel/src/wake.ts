import {createTickSource, MAX_TIMER_DELAY_MS, type TickSource} from './tick';

/** The worker-backed tick of each cadence, shared by everything that wakes on it, and who it wakes. */
const sharedTicks = new Map<number, {readonly source: TickSource; readonly wakes: Set<() => void>}>();

/**
 * Call `onTick` every `intervalMs` until the returned function is called, also
 * while the page is hidden. Every caller of one cadence shares one worker, so
 * a clock per AudioContext costs no worker of its own. Where no worker can be
 * made, each caller has an ordinary main-thread interval.
 */
export function wakeEvery(intervalMs: number, onTick: () => void): () => void {
  const every = Math.min(MAX_TIMER_DELAY_MS, Math.max(1, Math.round(intervalMs)));
  let shared = sharedTicks.get(every);
  if (!shared) {
    const source = createTickSource({intervalMs: every});
    if (!source.workerBacked) {
      source.dispose();
      const timer = setInterval(onTick, every);
      return () => clearInterval(timer);
    }
    shared = {source, wakes: new Set()};
    sharedTicks.set(every, shared);
  }
  const {source, wakes} = shared;
  const wake = () => onTick();
  wakes.add(wake);
  source.start(() => { for (const each of [...wakes]) if (wakes.has(each)) each(); });
  return () => { if (wakes.delete(wake) && !wakes.size) source.stop(); };
}
