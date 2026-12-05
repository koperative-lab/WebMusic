// ============================================================================
// Second-order filter design — the coefficients `applyBiquad` runs.
//
// The loudness readings need only the two K-weighting stages, which live in
// `k-weighting.ts`. Band-limiting a signal before an analysis (a bass line
// before a pitch tracker, the low end before a bar-phase estimate) needs the
// three ordinary responses, designed here from the Audio EQ Cookbook
// (R. Bristow-Johnson). Pure arithmetic: no state, no audio globals.
// ============================================================================

import type {Biquad} from './k-weighting';

/** The responses {@link designBiquad} produces. */
export type BiquadKind = 'lowpass' | 'highpass' | 'bandpass';

/**
 * Design one biquad for {@link applyBiquad}.
 *
 * `frequency` is the −3 dB corner of a low-pass or high-pass and the centre
 * of a band-pass, in hertz; it is held below Nyquist. `q` defaults to
 * 1/√2, the maximally flat (Butterworth) second-order response; a band-pass
 * has unity gain at its centre and a −3 dB width of `frequency / q`. Apply the
 * same filter twice for a fourth-order slope.
 *
 * ```ts
 * const lowpass = designBiquad('lowpass', clip.sampleRate, 120);
 * const lowEnd = applyBiquad(applyBiquad(mono, lowpass), lowpass);
 * ```
 */
export function designBiquad(kind: BiquadKind, sampleRate: number, frequency: number, q = Math.SQRT1_2): Biquad {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('designBiquad sampleRate must be a positive finite number');
  }
  if (!Number.isFinite(frequency) || frequency <= 0) {
    throw new RangeError('designBiquad frequency must be a positive finite number');
  }
  if (!Number.isFinite(q) || q <= 0) {
    throw new RangeError('designBiquad q must be a positive finite number');
  }
  const omega = (2 * Math.PI * Math.min(frequency, sampleRate * 0.499)) / sampleRate;
  const cosine = Math.cos(omega);
  const alpha = Math.sin(omega) / (2 * q);
  const a0 = 1 + alpha;
  let b0: number;
  let b1: number;
  let b2: number;
  if (kind === 'lowpass') {
    b0 = (1 - cosine) / 2;
    b1 = 1 - cosine;
    b2 = (1 - cosine) / 2;
  } else if (kind === 'highpass') {
    b0 = (1 + cosine) / 2;
    b1 = -(1 + cosine);
    b2 = (1 + cosine) / 2;
  } else if (kind === 'bandpass') {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  } else {
    throw new RangeError(`designBiquad kind must be lowpass, highpass or bandpass, got ${String(kind)}`);
  }
  return {b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: (-2 * cosine) / a0, a2: (1 - alpha) / a0};
}
