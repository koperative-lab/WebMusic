import {pitchRatio, resamplePitch} from '../core/pitch-resample';
import {timeStretch, type TimeStretchOptions} from './time-stretch';

export interface PitchShiftOptions extends Omit<TimeStretchOptions, 'rate' | 'algorithm'> {
  /** Equal-tempered semitones, including fractional values from -24 to 24. */
  readonly semitones: number;
}

/**
 * Shift planar PCM offline at the original sample rate and frame count.
 * Resource limits apply to both the original and intermediate render.
 * The caller owns the returned arrays. Input channels are never modified.
 */
export function pitchShift(
  channels: readonly Float32Array[], sampleRate: number, options: PitchShiftOptions,
): Float32Array[] {
  const ratio = pitchRatio(options.semitones);
  const frames = channels[0]?.length ?? 0;
  // A single sample has no period and could round down to zero frames.
  // Use the validated identity path for it and for an unchanged pitch.
  const copy = frames < 2 || ratio === 1;
  // Compensate for the resampling speed before changing pitch. The hybrid
  // renderer places attacks on the stretched timeline across all channels.
  const stretched = timeStretch(channels, sampleRate, {
    ...options, algorithm: 'hybrid', rate: copy ? 1 : 1 / ratio,
  });
  return copy ? stretched : resamplePitch(stretched, frames, ratio);
}
