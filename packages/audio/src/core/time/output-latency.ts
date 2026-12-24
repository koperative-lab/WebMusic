// What a player is heard to play and when, behind what is rendered. What the
// browser says of its output is read by Kernel's `outputStampOf`, as the input
// clock reads it, so a player's position and a gesture's time agree.

import {outputStampOf, reportedOutputDelay} from '@webmusic/kernel/transport';

/** The context time that has reached the output device; undefined where the context cannot say. */
function outputTime(context: BaseAudioContext, now: number): number | undefined {
  const at = outputStampOf(context as AudioContext)?.contextTime;
  return at !== undefined && at <= now ? at : undefined;
}

// One observation per live context. Store only the uncalibrated device
// delay so starting another player or tracker during a stall cannot change it.
const observed = new WeakMap<BaseAudioContext, {at: number; delay?: number; sink: string | undefined}>();

/** Output delay in context seconds, shared by playback and live input timing. */
export function deviceLatency(context: BaseAudioContext, now: number): number {
  const id = (context as AudioContext & {sinkId?: unknown}).sinkId;
  const sink = typeof id === 'string' ? id : undefined;
  const last = observed.get(context);
  // Remember the old stamp only as a lower bound across output changes.
  if (last && last.sink !== sink) {
    last.sink = sink;
    last.delay = undefined;
  }
  const at = outputTime(context, now);
  if (at === undefined) return reportedOutputDelay(context as AudioContext);
  // A frozen or regressing stamp carries no new information about delay.
  // Keep advancing on the render clock, including across suspend/resume.
  if (last && at <= last.at) return last.delay ?? reportedOutputDelay(context as AudioContext);
  const delay = now - at;
  // A first read may already be stale. Allow unusually long output paths
  // when the device also reports a correspondingly large buffer.
  if (delay > 1) {
    const reported = reportedOutputDelay(context as AudioContext);
    if (delay > 2 * reported) return reported;
  }
  if (last) {
    last.at = at;
    last.delay = delay;
  } else observed.set(context, {at, delay, sink});
  return delay;
}
