import {resamplePitch} from '../core/pitch-resample';
import {formantRatio, pitchRatio, validatePreservesFormants} from '../core/stretch-config';
import {FormantFilter} from '../core/formants';
import {timeStretch, type TimeStretchOptions} from './time-stretch';

export interface PitchShiftOptions extends Omit<TimeStretchOptions, 'rate' | 'algorithm'> {
  /** Equal-tempered semitones, including fractional values from -24 to 24. */
  readonly semitones: number;
  /** Anchor the spectral envelope to the original voice. Default false. */
  readonly preservesFormants?: boolean;
  /** Offset the protected or transposed envelope by -12 to 12 semitones. */
  readonly formantSemitones?: number;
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
  const {preservesFormants = false, formantSemitones = 0} = options;
  const target = (validatePreservesFormants(preservesFormants) ? 1 : ratio) * formantRatio(formantSemitones);
  const frames = channels[0]?.length ?? 0;
  // A single sample has no period and could round down to zero frames.
  // Use the validated identity path for it and for an unchanged pitch.
  const copy = frames < 2 || ratio === 1;
  // Compensate for the resampling speed before changing pitch. The hybrid
  // renderer places attacks on the stretched timeline across all channels.
  const stretched = timeStretch(channels, sampleRate, {
    ...options, algorithm: 'hybrid', rate: copy ? 1 : 1 / ratio,
  });
  const output = copy ? stretched : resamplePitch(stretched, frames, ratio);
  if (frames > 1 && ratio !== target) {
    const filter = new FormantFilter(channels, sampleRate, sampleRate);
    filter.configure(ratio, target, true);
    for (let i = 0; i < frames; i++) filter.process(output, i, i, 0, frames);
  }
  return output;
}
