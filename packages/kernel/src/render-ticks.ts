import type {TickSource} from './tick';

/** What makes the tick sources of a context that is rendered offline: its render ticks them, in rendered time. */
export const renderTicks = new WeakMap<BaseAudioContext, () => TickSource>();
