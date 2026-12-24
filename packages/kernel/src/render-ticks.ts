import type {TickSource} from './tick';

/** What makes the tick sources of a context that is rendered offline: its render ticks them, in rendered time. */
export const renderTicks = new WeakMap<BaseAudioContext, () => TickSource>();

/** What the offline render of a context waits for before it starts or goes on. */
export const renderHolds = new WeakMap<BaseAudioContext, Set<Promise<unknown>>>();

/**
 * Whether a context belongs to an offline module environment (DEC-068).
 * Engines that otherwise require a live AudioContext accept these: the
 * environment presents them as live until rendering and ticks their
 * schedulers in rendered time.
 */
export function isOfflineModuleContext(context: BaseAudioContext | undefined): boolean {
  return !!context && renderTicks.has(context);
}

/**
 * Let the offline render of a context wait for `arrival` before it starts or
 * goes on (DEC-068). A message to an audio worklet takes real time, and a
 * render that does not wait for it passes the moment it was meant for: pass
 * the promise of the worklet's answer, and settle it too when none can come
 * any more. Without effect in a context that sounds live.
 */
export function holdOfflineRender(context: BaseAudioContext, arrival: Promise<unknown>): void {
  const holds = renderHolds.get(context);
  if (!holds) return;
  holds.add(arrival);
  const arrived = () => { holds.delete(arrival); };
  arrival.then(arrived, arrived);
}
