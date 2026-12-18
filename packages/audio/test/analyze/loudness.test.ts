import {describe, expect, it} from 'vitest';
import {measureLoudness} from '../../src/analyze/core/loudness';
import {applyBiquad, kWeightingFilters} from '../../src/core';
import {sine, silence, whiteNoise} from './signals';

describe('measureLoudness', () => {
  it('rejects unequal channel lengths and invalid sample rates before filtering', () => {
    const channel = new Float32Array(48000);
    expect(() => measureLoudness([channel, channel.subarray(1)], 48000)).toThrow(RangeError);
    for (const rate of [0, -1, NaN, Infinity]) expect(() => measureLoudness([channel], rate)).toThrow(RangeError);
  });

  it.each([22053, 44100, 48000])('matches direct overlapping K-weighted windows at %i Hz', rate => {
    const signal = sine(997, 1.9, rate, .125);
    signal.fill(0, Math.floor(rate / 2), rate);
    const [a, b] = kWeightingFilters(rate);
    const filtered = applyBiquad(applyBiquad(signal, a), b);
    const result = measureLoudness([signal, signal], rate);
    const block = Math.round(rate * .4), hop = Math.round(rate * .1);
    const expected: number[] = [];
    for (let start = 0; start + block <= signal.length; start += hop) {
      let power = 0;
      for (let i = start; i < start + block; i++) power += filtered[i] ** 2;
      expected.push(-.691 + 10 * Math.log10(2 * power / block));
    }
    expect(result.momentary).toEqual(Float32Array.from(expected));
    const mono = measureLoudness([signal], rate);
    expect(result.integratedLufs - mono.integratedLufs).toBeCloseTo(10 * Math.log10(2), 6);
  });

  it('measures a full-scale sine near 0 dBFS peak with the expected RMS', () => {
    const sr = 48000;
    const channel = sine(1000, 2, sr, 1.0);
    const {rms, truePeakDb, integratedLufs} = measureLoudness([channel], sr);

    // A unit sine has RMS = 1/sqrt(2) ≈ 0.707.
    expect(rms).toBeCloseTo(Math.SQRT1_2, 2);
    // Peak ~ 0 dBFS (just under, due to sampling).
    expect(truePeakDb).toBeGreaterThan(-0.2);
    expect(truePeakDb).toBeLessThanOrEqual(0.01);
    // A 0 dBFS 1 kHz sine sits around −3 LUFS (K-weighting boosts ~+0 at 1 kHz,
    // and LUFS of an RMS-0.707 signal ≈ -3.0). Allow a wide tolerance.
    expect(integratedLufs).toBeGreaterThan(-6);
    expect(integratedLufs).toBeLessThan(0);
  });

  it('reports silence as -Infinity loudness and zero RMS', () => {
    const {rms, truePeakDb, integratedLufs} = measureLoudness([silence(1, 48000)], 48000);
    expect(rms).toBe(0);
    expect(truePeakDb).toBe(-Infinity);
    expect(integratedLufs).toBe(-Infinity);
  });

  it('orders loud vs quiet signals correctly (monotonic in level)', () => {
    const sr = 48000;
    const loud = measureLoudness([sine(1000, 1, sr, 1.0)], sr).integratedLufs;
    const quiet = measureLoudness([sine(1000, 1, sr, 0.1)], sr).integratedLufs;
    // 20 dB lower amplitude → ~20 LU quieter.
    expect(loud).toBeGreaterThan(quiet);
    expect(loud - quiet).toBeGreaterThan(15);
    expect(loud - quiet).toBeLessThan(25);
  });

  it('produces a finite, sane LUFS for white noise', () => {
    const sr = 48000;
    const {integratedLufs, rms} = measureLoudness([whiteNoise(1, sr, 0.5)], sr);
    expect(Number.isFinite(integratedLufs)).toBe(true);
    expect(rms).toBeGreaterThan(0);
    expect(integratedLufs).toBeLessThan(0);
  });
});
