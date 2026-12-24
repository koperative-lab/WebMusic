// ============================================================================
// Live columns (DEC-172): what one analyser frame becomes in a live drawing —
// a min/max band of the waveform, a normalized spectrum, or a MIDI pitch with
// its clarity. Stateless; `LiveAudioView` captures frames and keeps them.
// ============================================================================

import {frequencyToPitch} from '../../core/dsp/pitch';

/** The clarity below which a live frame is drawn as unpitched. */
export const PITCH_CLARITY = 0.8;

/** Reduce a time-domain frame, float samples or an analyser's bytes, to one min/max band, both normalized to -1..1. */
export function timeDomainColumn(frame: Float32Array | Uint8Array): [min: number, max: number] {
  // getByteTimeDomainData centres silence at 128. It ends at full scale, which float samples may pass.
  const bytes = frame instanceof Uint8Array;
  let min = 1;
  let max = -1;
  for (let index = 0; index < frame.length; index += 1) {
    const value = bytes ? (frame[index]! - 128) / 128 : Math.max(-1, Math.min(1, frame[index]!));
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min > max ? [0, 0] : [min, max];
}

/** One pitch column: the MIDI pitch, NaN below the clarity a live reading needs, and the clarity. */
export function pitchColumn(hz: number, clarity: number): Float32Array {
  const pitched = hz > 0 && Number.isFinite(hz) && clarity >= PITCH_CLARITY;
  return Float32Array.of(pitched ? frequencyToPitch(hz) : Number.NaN, Number.isFinite(clarity) ? clarity : 0);
}

/** Normalize a byte frequency frame to 0..1, in place into `out`. */
export function frequencyColumn(frame: Uint8Array, out: Float32Array): Float32Array {
  const limit = Math.min(frame.length, out.length);
  for (let index = 0; index < limit; index += 1) out[index] = frame[index]! / 255;
  for (let index = limit; index < out.length; index += 1) out[index] = 0;
  return out;
}
