import {describe, expect, it} from 'vitest';
import {applyBiquad, biquadPowerResponse, designBiquad} from '../../src/core';

const SR = 48000;
const decibelsAt = (filter: ReturnType<typeof designBiquad>, hz: number): number =>
  10 * Math.log10(biquadPowerResponse(filter, (2 * Math.PI * hz) / SR));

describe('designBiquad', () => {
  it('designs a low-pass: flat below, −3 dB at the corner, 12 dB per octave above', () => {
    const filter = designBiquad('lowpass', SR, 1000);
    expect(decibelsAt(filter, 10)).toBeCloseTo(0, 2);
    expect(decibelsAt(filter, 1000)).toBeCloseTo(-3.01, 1);
    expect(decibelsAt(filter, 4000) - decibelsAt(filter, 8000)).toBeGreaterThan(11);
    expect(decibelsAt(filter, 8000)).toBeLessThan(-30);
  });

  it('designs a high-pass as its mirror image', () => {
    const filter = designBiquad('highpass', SR, 1000);
    expect(decibelsAt(filter, 20000)).toBeCloseTo(0, 1);
    expect(decibelsAt(filter, 1000)).toBeCloseTo(-3.01, 1);
    expect(decibelsAt(filter, 125)).toBeLessThan(-30);
  });

  it('designs a band-pass with unity gain at its centre and a width set by q', () => {
    const wide = designBiquad('bandpass', SR, 1000, 1);
    const narrow = designBiquad('bandpass', SR, 1000, 8);
    expect(decibelsAt(wide, 1000)).toBeCloseTo(0, 2);
    expect(decibelsAt(narrow, 1000)).toBeCloseTo(0, 2);
    expect(decibelsAt(narrow, 2000)).toBeLessThan(decibelsAt(wide, 2000) - 10);
  });

  it('gives coefficients applyBiquad runs: a tone above a low-pass is taken out', () => {
    const tone = (hz: number): Float32Array => Float32Array.from({length: SR / 2}, (_, index) => Math.sin((2 * Math.PI * hz * index) / SR));
    const rms = (signal: Float32Array): number => Math.sqrt(signal.subarray(SR / 4).reduce((sum, value) => sum + value * value, 0) / (SR / 4));
    const filter = designBiquad('lowpass', SR, 200);
    const twice = (signal: Float32Array): Float32Array => applyBiquad(applyBiquad(signal, filter), filter);
    expect(rms(twice(tone(50)))).toBeCloseTo(Math.SQRT1_2, 2);
    expect(rms(twice(tone(3200)))).toBeLessThan(1e-4);
  });

  it('holds the corner below Nyquist and rejects values that are not usable', () => {
    const filter = designBiquad('lowpass', SR, SR);
    for (const value of Object.values(filter)) expect(Number.isFinite(value)).toBe(true);
    expect(() => designBiquad('lowpass', 0, 100)).toThrow(RangeError);
    expect(() => designBiquad('lowpass', SR, 0)).toThrow(RangeError);
    expect(() => designBiquad('lowpass', SR, 100, 0)).toThrow(RangeError);
    expect(() => designBiquad('notch' as never, SR, 100)).toThrow(RangeError);
  });
});
