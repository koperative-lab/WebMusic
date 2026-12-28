import {readable} from '../../core/dsp/analysis-input';
import {resamplePitch} from '../core/pitch-resample';
import {formantRatio, pitchRatio, validatePreservesFormants} from '../core/stretch-config';
import {FormantFilter, onsetWeight, restoreOnset} from '../core/formants';
import {stretchAttacks} from '../core/stretch-attacks';
import {renderStretch} from '../core/time-stretch';
import {planTimeStretch, type TimeStretchOptions} from './time-stretch';

/** How far `pitchShift` moves a clip’s pitch, and whether its formants stay. */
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
  // Without options the pitch is what is missing, so let its check say so.
  options ??= {} as PitchShiftOptions;
  const ratio = pitchRatio(options.semitones);
  const {preservesFormants = false, formantSemitones = 0} = options;
  const target = (validatePreservesFormants(preservesFormants) ? 1 : ratio) * formantRatio(formantSemitones);
  const frames = channels[0]?.length ?? 0;
  // A single sample has no period and could round down to zero frames.
  // Use the validated identity path for it and for an unchanged pitch.
  const copy = frames < 2 || ratio === 1;
  // Compensate for the resampling speed before changing pitch. The hybrid
  // renderer places attacks on the stretched timeline across all channels.
  const plan = planTimeStretch(channels, sampleRate, {
    ...options, algorithm: 'hybrid', rate: copy ? 1 : 1 / ratio,
  });
  channels = channels.map(readable);
  // The final PCM is back on the source timeline. Use one onset scan for
  // both the hybrid render and the per-channel formant guard.
  const hits = frames > 1 && ratio !== target ? stretchAttacks(channels, sampleRate) : undefined;
  const stretched = renderStretch(channels, sampleRate, plan.algorithm, plan.segments, plan.frames, options.phaseLocking ?? true, hits);
  const output = copy ? stretched : resamplePitch(stretched, frames, ratio);
  if (hits) {
    const filter = new FormantFilter(channels, sampleRate, sampleRate);
    filter.configure(ratio, target, true);
    const onset = new Float32Array(output.length);
    let index = 0;
    for (let i = 0; i < frames; i++) {
      while (index < hits.length && i - hits[index].frame >= .005 * sampleRate) index++;
      const hit = hits[index];
      const dry = hit ? onsetWeight((i - hit.frame) / sampleRate) : 0;
      if (dry) {
        onset.fill(0);
        for (const c of hit.channels) {
          onset[c] = dry * output[c][i];
          output[c][i] *= 1 - dry;
        }
      }
      filter.process(output, i, i + filter.lookaheadFrames, 0, frames);
      if (dry) restoreOnset(output, i, onset);
    }
  }
  return output;
}
