/** Validate shape before allocating per-frame workspaces or reading channel zero. */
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
