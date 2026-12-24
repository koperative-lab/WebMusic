import type {TickSource} from './tick';

/** What makes the tick sources of a context that is rendered offline: its render ticks them, in rendered time. */
export const renderTicks = new WeakMap<BaseAudioContext, () => TickSource>();

/**
 * Whether a context belongs to an offline module environment (DEC-068).
 * Engines that otherwise require a live AudioContext accept these: the
 * environment presents them as live until rendering and ticks their
 * schedulers in rendered time.
 */
export function isOfflineModuleContext(context: BaseAudioContext | undefined): boolean {
  return !!context && renderTicks.has(context);
}
