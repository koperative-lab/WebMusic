// What counts as a sample, for whatever reads PCM on either thread. A NaN never
// leaves a filter, a running sum or a smoothed spectrum, so one is taken out
// where the samples enter.

// Integer PCM of 32 bits, left unscaled, stops at 2^31. A number past 2^40 is
// a sample of no format, and its square summed over a spectrum leaves a Float32.
const LIMIT = 2 ** 40;

/** Whether a number can be a sample: finite, and within the range of any PCM format. */
export function isSample(value: number): boolean {
  return Math.abs(value) < LIMIT;
}

/** Write silence over every number of a buffer the caller owns that is no sample, from index `from` on. Returns the buffer. */
export function silenceBroken<T extends Float32Array>(pcm: T, from = 0): T {
  for (let i = from; i < pcm.length; i++) if (!isSample(pcm[i]!)) pcm[i] = 0;
  return pcm;
}
