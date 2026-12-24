// Integer PCM of 32 bits, left unscaled, stops at 2^31. A number past 2^40 is
// a sample of no format, and its square summed over a spectrum leaves a Float32.
const LIMIT = 2 ** 40;

/** Whether a recording can hold this number: finite, and within the range of any PCM format. */
export function isSample(value: number): boolean {
  return Math.abs(value) < LIMIT;
}

/** Write silence over every number of a buffer the caller owns that is no sample. Returns the buffer. */
export function silenceBroken<T extends Float32Array>(pcm: T, from = 0): T {
  for (let i = from; i < pcm.length; i++) if (!isSample(pcm[i]!)) pcm[i] = 0;
  return pcm;
}

/**
 * A channel as every analysis reads it: a broken sample — NaN, infinite or
 * past any PCM format — counts as silence, so it costs the moment it stands in
 * and not the filter, the spectrum or the running sum it would spread through.
 * The caller's samples stay as they are: a channel that holds one is copied,
 * and one that holds none, which is nearly always, is returned itself.
 */
export function readable(channel: Float32Array): Float32Array {
  for (let i = 0; i < channel.length; i++) {
    if (!isSample(channel[i]!)) return silenceBroken(channel.slice(), i);
  }
  return channel;
}

/** Validate PCM shape before allocating workspaces or reading channel zero. */
export function channelLength(channels: Float32Array[]): number {
  if (!Array.isArray(channels) || !channels.length) throw new RangeError('Expected at least one channel.');
  for (const channel of channels) {
    if (!(channel instanceof Float32Array)) throw new TypeError('Expected Float32Array PCM.');
    if (channel.length !== channels[0].length) throw new RangeError('Expected equal channel lengths.');
  }
  return channels[0].length;
}

export function validateSampleRate(sampleRate: number) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Sample rate must be positive and finite.');
}

export function frameCountOption(value: number, name: string, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer of at least ${minimum}.`);
  }
  return value;
}

/** A window's length as the Fourier transform takes it. */
export function windowOption(value: number, name: string, minimum = 2) {
  if (!Number.isSafeInteger(value) || value < minimum || !Number.isInteger(Math.log2(value))) {
    throw new RangeError(`${name} must be a power of two of at least ${minimum}`);
  }
  return value;
}

/** A setting that is held to its range, so that every number has a meaning, and NaN none. */
export function numberOption(value: number, name: string) {
  if (typeof value !== 'number' || Number.isNaN(value)) throw new RangeError(`${name} must be a number`);
  return value;
}

export function positiveOption(value: number, name: string) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`);
  return value;
}

export function nonNegativeOption(value: number, name: string) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be finite and not negative`);
  return value;
}
