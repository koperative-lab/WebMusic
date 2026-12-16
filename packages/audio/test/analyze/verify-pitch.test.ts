import {describe, expect, it} from 'vitest';
import {verifyPitchCurve} from '../../src/analyze';
import {silence, sine, whiteNoise} from './signals';

const sr = 24000;

describe('verifyPitchCurve', () => {
  it('measures a detuned partial series between FFT bins in linear amplitude', () => {
    const hz = 130.81278 * (11 / 14);
    const signal = Float32Array.from(sine(hz, 1, sr, .2), (first, i) => {
      const angle = 2 * Math.PI * hz * i / sr;
      return first + .06 * Math.cos(2 * angle) + .03 * Math.sin(3 * angle + .2);
    });
    const point = {time: .5, hz, harmonics: [1, .3, .15, 0]};
    const result = verifyPitchCurve(signal, sr, [point], {toleranceCents: 1, harmonicTolerance: .01});
    expect(result.pass).toBe(true);
    const check = result.checks[0]!;
    expect(check.measuredHz).toBeCloseTo(hz, 1);
    expect(check.amplitude).toBeCloseTo(.2, 3);
    expect(check.ratios[1]).toBeCloseTo(.3, 2);
    expect(check.ratios[2]).toBeCloseTo(.15, 2);
    expect(verifyPitchCurve(signal, sr, [{...point, harmonics: [1, .8]}]).checks[0]!.reason).toBe('harmonics');
  });

  it('rejects a wrong bend inside a phrase with the correct endpoints', () => {
    const pitch = (time: number) => 180 * 2 ** (time / 2);
    const tone = new Float32Array(2 * sr);
    let phase = 0;
    for (let i = 0; i < tone.length; i++) {
      tone[i] = Math.sin(phase);
      phase += 2 * Math.PI * pitch(i / sr) / sr;
    }
    const points = [.2, .6, 1, 1.4, 1.8].map(time => ({time, hz: pitch(time)}));
    const valid = verifyPitchCurve(tone, sr, points, {windowSeconds: .08, toleranceCents: 3});
    expect(valid.pass).toBe(true);
    points[2]!.hz *= 2 ** (45 / 1200);
    const bad = verifyPitchCurve(tone, sr, points, {windowSeconds: .08});
    expect(bad.pass).toBe(false);
    expect(bad.checks.map(check => check.pass)).toEqual([true, true, false, true, true]);
    expect(bad.checks[2]!.reason).toBe('pitch');
    expect(bad.checks[2]!.cents).toBeCloseTo(-45, 0);
  });

  it('checks simultaneous tones individually and does not count spectral leakage as a third tone', () => {
    const pair = Float32Array.from(sine(441, 1, sr), (value, i) => value + .12 * Math.cos(2 * Math.PI * 163 * i / sr));
    const points = [441, 163, 456].map(hz => ({time: .5, hz}));
    const result = verifyPitchCurve(pair, sr, points);
    expect(result.checks.map(check => check.pass)).toEqual([true, true, false]);
    expect(result.checks[1]!.amplitude).toBeCloseTo(.12, 3);
  });

  it('does not manufacture pitches from silence, noise, too little data, or missing frames', () => {
    for (const input of [silence(1, sr), whiteNoise(1, sr), sine(220, 1, sr, .00001), new Float32Array(0)]) {
      const readings = verifyPitchCurve(input, sr, [{time: .5, hz: 220}]);
      expect(readings.pass).toBe(false);
      expect(readings.checks[0]!.measuredHz).toBeNull();
    }
    const short = verifyPitchCurve(sine(70, .02, sr), sr, [{time: .01, hz: 70}]);
    expect(short.checks[0]!.reason).toBe('window');
  });

  it('validates target units, harmonic conventions, PCM and bounded FFT size', () => {
    const signal = silence(1, sr);
    const point = {time: .5, hz: 220};
    for (const bad of [{hz: 0}, {time: -1}, {hz: sr / 2}, {harmonics: [0, 1]}, {harmonics: [1, NaN]}, {harmonics: [1, .2], hz: sr / 3}]) {
      expect(() => verifyPitchCurve(signal, sr, [{...point, ...bad}])).toThrow(RangeError);
    }
    expect(() => verifyPitchCurve(signal, sr, [])).toThrow(RangeError);
    expect(() => verifyPitchCurve(signal, 0, [point])).toThrow(RangeError);
    for (const bad of [{windowSeconds: 1e9}, {windowSeconds: 0}, {minAmplitude: -1}, {toleranceCents: NaN}]) {
      expect(() => verifyPitchCurve(signal, sr, [point], bad)).toThrow(RangeError);
    }
    signal[sr / 2] = NaN;
    expect(() => verifyPitchCurve(signal, sr, [point])).toThrow(RangeError);
  });
});
