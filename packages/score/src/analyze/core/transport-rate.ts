// A transport's rate from two durations. Stateless, so it is the API's
// (DEC-165); the transport clock in Headless and the Analyze components'
// frame read it.

/**
 * The rate, read rather than differenced.
 *
 * `webscore:timeupdate` carries the rate-scaled transport duration, and the
 * nominal duration is the score's own. Their ratio is exact and — unlike
 * `nominalSeconds / transportSeconds` — is defined at position `0`, where both
 * positions are `0` and the quotient is not.
 *
 * Anything unusable answers `1`, which is the only safe guess: it makes a
 * rate-aware caller behave exactly like the rate-unaware one it replaced.
 */
export function rateFromDurations(
  nominalDurationSeconds: number,
  transportDurationSeconds: number,
): number {
  if (!isFiniteNumber(nominalDurationSeconds) || !isFiniteNumber(transportDurationSeconds)) return 1;
  if (nominalDurationSeconds <= 0 || transportDurationSeconds <= 0) return 1;
  const rate = nominalDurationSeconds / transportDurationSeconds;
  return isFiniteNumber(rate) && rate > 0 ? rate : 1;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
