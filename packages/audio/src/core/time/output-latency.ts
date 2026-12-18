function latency(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Context position of the sample that has reached the output device. */
export function outputTime(context: BaseAudioContext, now: number): number | undefined {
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

export function reportedOutputLatency(context: BaseAudioContext): number {
  const device = context as AudioContext;
  return latency(device.baseLatency) + latency(device.outputLatency);
}

/** Output delay in context seconds, shared by playback and live input timing. */
export function deviceLatency(context: BaseAudioContext, now: number): number {
  const at = outputTime(context, now);
  return at === undefined ? reportedOutputLatency(context) : now - at;
}
