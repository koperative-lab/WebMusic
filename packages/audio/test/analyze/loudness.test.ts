import {describe, expect, it} from 'vitest';
import {measureLoudness} from '../../src/analyze/core/loudness';
import {sine, silence, whiteNoise} from './signals';

describe('measureLoudness', () => {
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

  it('reads short-term loudness over 3 s windows, one value per 100 ms', () => {
    const sr = 48000;
    // Five seconds at one level, then five 20 dB lower.
    const channel = sine(1000, 10, sr, 0.5);
    for (let index = 5 * sr; index < channel.length; index++) channel[index] *= 0.1;
    const {shortTerm, momentary, integratedLufs} = measureLoudness([channel, channel], sr);
    // Windows of 3 s that fit in 10 s, every 0.1 s: 71.
    expect(shortTerm!.length).toBe(71);
    expect(shortTerm!.length).toBeLessThan(momentary!.length);
    const loud = shortTerm![0]!;
    const quiet = shortTerm![70]!;
    // A steady stretch reads as its momentary loudness does.
    expect(loud).toBeCloseTo(momentary![0]!, 1);
    expect(loud - quiet).toBeCloseTo(20, 1);
    // A window straddling the step lies between the two, and the curve only falls.
    expect(shortTerm![35]!).toBeLessThan(loud - 1);
    expect(shortTerm![35]!).toBeGreaterThan(quiet + 1);
    for (let index = 1; index < shortTerm!.length; index++) expect(shortTerm![index]!).toBeLessThanOrEqual(shortTerm![index - 1]! + 1e-3);
    expect(integratedLufs).toBeLessThanOrEqual(loud + 0.5);
  });

  it('gives a recording shorter than 3 s one short-term value, and silence none above minus infinity', () => {
    const sr = 48000;
    const brief = measureLoudness([sine(1000, 1, sr, 0.5)], sr);
    expect(brief.shortTerm!.length).toBe(1);
    expect(brief.shortTerm![0]!).toBeCloseTo(brief.momentary![0]!, 1);
    expect(Array.from(measureLoudness([silence(4, sr)], sr).shortTerm!).every((value) => value === -Infinity)).toBe(true);
    expect(measureLoudness([], sr).shortTerm!.length).toBe(0);
  });

  it('produces a finite, sane LUFS for white noise', () => {
    const sr = 48000;
    const {integratedLufs, rms} = measureLoudness([whiteNoise(1, sr, 0.5)], sr);
    expect(Number.isFinite(integratedLufs)).toBe(true);
    expect(rms).toBeGreaterThan(0);
    expect(integratedLufs).toBeLessThan(0);
  });
});
