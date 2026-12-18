function latency(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Context position of the sample that has reached the output device. */
function outputTime(context: BaseAudioContext, now: number): number | undefined {
  const device = context as AudioContext;
  try {
    const stamp = device.getOutputTimestamp?.();
    const at = stamp?.contextTime;
    // Before the first render some devices return an all-zero timestamp.
    if (at !== undefined && at >= 0 && at <= now && (at > 0 || (stamp.performanceTime ?? 0) > 0)) return at;
  } catch {
    // The estimate is also useful while the output device is changing.
  }
  return undefined;
}

function reportedOutputLatency(context: BaseAudioContext): number {
  const device = context as AudioContext;
  return latency(device.baseLatency) + latency(device.outputLatency);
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
  if (at === undefined) return reportedOutputLatency(context);
  // A frozen or regressing stamp carries no new information about delay.
  // Keep advancing on the render clock, including across suspend/resume.
  if (last && at <= last.at) return last.delay ?? reportedOutputLatency(context);
  const delay = now - at;
  // A first read may already be stale. Allow unusually long output paths
  // when the device also reports a correspondingly large buffer.
  if (delay > 1) {
    const reported = reportedOutputLatency(context);
    if (delay > 2 * reported) return reported;
  }
  if (last) {
    last.at = at;
    last.delay = delay;
  } else observed.set(context, {at, delay, sink});
  return delay;
}
