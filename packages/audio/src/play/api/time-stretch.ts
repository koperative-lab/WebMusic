import {renderStretch, stretchMap, type TimeStretchAlgorithm, type TimeStretchPoint} from '../core/time-stretch';
import {assertDecodedDimensions, type AudioResourceLimits} from '../../io/resource-limits';

/** The speed `timeStretch` plays at and the algorithm it uses. */
export interface TimeStretchOptions extends Pick<AudioResourceLimits, 'maxDecodedFrames' | 'maxDecodedBytes' | 'maxChannels'> {
  /** Constant speed or step changes indexed by source frame, from frame zero. */
  readonly rate: number | readonly TimeStretchPoint[];
  /** Defaults to WSOLA. Hybrid preserves detected attacks at native speed. */
  readonly algorithm?: TimeStretchAlgorithm;
  /** Lock neighbouring bins to spectral peaks in phase-vocoder and hybrid modes. Default true. */
  readonly phaseLocking?: boolean;
}

/**
 * Render planar PCM at a new tempo without changing the sample rate.
 * Synchronous and offline. Channels share a timing map and alignment offsets.
 * The caller owns the returned arrays. No input buffer is modified or retained.
 */
export function timeStretch(
  channels: readonly Float32Array[], sampleRate: number, options: TimeStretchOptions,
): Float32Array[] {
  const {algorithm, segments, frames} = planTimeStretch(channels, sampleRate, options);
  return renderStretch(channels, sampleRate, algorithm, segments, frames, options.phaseLocking ?? true);
}

/** Validate before allocating intermediate PCM or analysing a pitched render. */
export function planTimeStretch(
  channels: readonly Float32Array[], sampleRate: number, options: TimeStretchOptions,
): ReturnType<typeof stretchMap> & {algorithm: TimeStretchAlgorithm} {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Sample rate must be finite and positive');
  // Without options the rate is what is missing, so let its check say so.
  options ??= {} as TimeStretchOptions;
  const algorithm = options.algorithm ?? 'wsola';
  if (algorithm !== 'ola' && algorithm !== 'wsola' && algorithm !== 'phase-vocoder' && algorithm !== 'hybrid') {
    throw new RangeError('Unknown time stretch algorithm');
  }
  if (options.phaseLocking !== undefined && typeof options.phaseLocking !== 'boolean') {
    throw new TypeError('phaseLocking must be a boolean');
  }
  const length = channels[0]?.length ?? 0;
  assertDecodedDimensions(channels.length, length, options);
  for (const channel of channels) {
    if (!(channel instanceof Float32Array) || channel.length !== length) {
      throw new TypeError('Expected equal-length Float32Array channels');
    }
  }
  const {segments, frames} = stretchMap(length, options.rate);
  assertDecodedDimensions(channels.length, frames, options);
  return {algorithm, segments, frames};
}
