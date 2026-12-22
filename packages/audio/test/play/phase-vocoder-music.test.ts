import {describe, expect, it} from 'vitest';
import {timeStretch} from '../../src/play';

const sr = 24000;
const tau = 2 * Math.PI;
const rate = [{frame: 0, rate: 1.25}, {frame: sr, rate: .8}];

// Project onto the requested frequency directly, independent of the renderer's
// FFT size and bin centres. A detuned partial rotates against this reference.
function partial(data: Float32Array, hz: number, start: number) {
  const count = sr / 4;
  let real = 0, imag = 0;
  for (let i = 0; i < count; i++) {
    const angle = tau * hz * (start + i) / sr;
    const sample = data[start + i] * (1 - Math.cos(tau * i / count));
    real += sample * Math.cos(angle);
    imag -= sample * Math.sin(angle);
  }
  return {amplitude: 2 * Math.hypot(real, imag) / count, phase: Math.atan2(imag, real)};
}

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

describe('phase vocoder musical content', () => {
  it('resolves neighbouring bass notes as distinct peaks during slowdown', () => {
    const notes = [110, 130.81, 164.81];
    const bass = Float32Array.from({length: sr}, (_, i) =>
      notes.reduce((sum, hz) => sum + .2 * Math.sin(tau * hz * i / sr), 0));
    for (const rate of [.75, 1 / 3]) {
      const [out] = timeStretch([bass], sr, {algorithm: 'phase-vocoder', rate});
      for (const hz of notes) {
        expect(partial(out, hz, Math.floor(out.length / 2)).amplitude).toBeGreaterThan(.16);
      }
    }
  });

  it.each([true, false])('keeps all chord pitches and their stereo offsets, locking %s', phaseLocking => {
    const notes = [220, 329.63, 554.37];
    const offsets = [Math.PI, Math.PI / 2, -.4];
    const chord = (right: boolean) => Float32Array.from({length: 2 * sr}, (_, i) =>
      notes.reduce((sum, hz, k) => sum + .2 * Math.sin(tau * hz * i / sr + (right ? offsets[k] : 0)), 0));
    const [left, right] = timeStretch([chord(false), chord(true)], sr, {algorithm: 'phase-vocoder', rate, phaseLocking});
    expect(left).toHaveLength(sr * .8 + sr / .8);
    // Compare adjacent quarter-second windows within each speed region.
    for (const start of [sr / 8, sr * 1.25]) {
      for (const [k, hz] of notes.entries()) {
        const a = partial(left, hz, start);
        const b = partial(right, hz, start);
        const next = partial(left, hz, start + sr / 4);
        expect(Math.min(a.amplitude, b.amplitude, next.amplitude)).toBeGreaterThan(.12);
        const driftHz = wrap(next.phase - a.phase) / (tau * .25);
        expect(Math.abs(driftHz)).toBeLessThan(.25);
        expect(Math.abs(wrap(b.phase - a.phase - offsets[k]))).toBeLessThan(.12);
      }
    }
  });

  it('moves a channel handoff to the rate boundary without leaking into silence', () => {
    const tone = Float32Array.from({length: sr}, (_, i) => Math.sin(tau * 440 * i / sr));
    const left = new Float32Array(2 * sr), right = new Float32Array(2 * sr);
    left.set(tone);
    right.set(tone, sr);
    const [a, b] = timeStretch([left, right], sr, {algorithm: 'phase-vocoder', rate});
    // Input frame sr moves to 0.8 seconds. A 4096-frame window can straddle
    // the change on both the input and output clocks (up to 192 ms here).
    const split = sr * .8;
    expect(partial(a, 440, split - sr * .35).amplitude).toBeGreaterThan(.6);
    expect(partial(b, 440, split + sr * .1).amplitude).toBeGreaterThan(.6);
    expect(a.subarray(split + sr * .1).every(x => Math.abs(x) < .001)).toBe(true);
    expect(b.subarray(0, split - sr * .1).every(x => Math.abs(x) < .001)).toBe(true);
    expect(a.subarray(split + sr * .2).every(x => x === 0)).toBe(true);
    expect(b.subarray(0, split - sr * .2).every(x => x === 0)).toBe(true);
  });
});
