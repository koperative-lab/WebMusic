// Tap tempo arithmetic. Stateless, so it is the API's (DEC-165);
// `TempoController` in Headless computes with it.

/** Taps further apart than this many seconds start a fresh measurement. */
export const TAP_RESET_GAP = 2;

/** Average over at most this many recent intervals. */
export const TAP_WINDOW = 6;

/**
 * Append a tap timestamp to a history, applying the reset gap and rolling
 * window. Pure: the input is never mutated.
 */
export function appendTap(
  taps: readonly number[],
  time: number,
  resetGap = TAP_RESET_GAP,
  windowSize = TAP_WINDOW,
): number[] {
  const last = taps[taps.length - 1];
  const next = last != null && time - last > resetGap ? [time] : [...taps, time];
  return next.length > windowSize + 1
    ? next.slice(next.length - (windowSize + 1))
    : next;
}

/** Return the rounded BPM implied by a tap history, or null if invalid. */
export function tapBpm(taps: readonly number[]): number | null {
  if (taps.length < 2) return null;
  let sum = 0;
  for (let index = 1; index < taps.length; index += 1) {
    sum += taps[index] - taps[index - 1];
  }
  const average = sum / (taps.length - 1);
  if (!(average > 0) || !Number.isFinite(average)) return null;
  return Math.round(60 / average);
}
