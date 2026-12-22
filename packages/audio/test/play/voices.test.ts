import {describe, expect, it} from 'vitest';
import {AdditiveVoice, StringVoice} from '../../src/play/headless';
import type {AdditiveVoiceOptions, StringVoiceOptions} from '../../src/play';

const sampleRate = 8000;
const turns = 2 * Math.PI;

describe('sample voices', () => {
  it('integrates the frequency of every sample, including a continuous bend through a wrap', () => {
    const harmonics = [1, .3, -.1];
    const options: AdditiveVoiceOptions = {sampleRate, harmonics, phase: -.25};
    const voice = new AdditiveVoice(options);
    harmonics[0] = 0;
    let cycles = -.25;
    for (let i = 0; i < 2000; i++) {
      const hz = 210 * 2 ** (i / 2000);
      const phase = turns * cycles;
      const expected = Math.sin(phase) + .3 * Math.sin(2 * phase) - .1 * Math.sin(3 * phase);
      expect(voice.sample(hz)).toBeCloseTo(expected, 8);
      cycles += hz / sampleRate;
    }
    expect(voice.phase).toBeCloseTo(cycles % 1);
    voice.reset();
    expect(voice.sample(440)).toBe(0);
  });

  it('drops modes at and above Nyquist and reads the shape without advancing phase', () => {
    const voice = new AdditiveVoice({sampleRate, harmonics: [1, .8, .3], phase: .125});
    const first = voice.sample(2000);
    expect(first).toBeCloseTo(Math.SQRT1_2);
    const phase = voice.phase;
    const out = new Float32Array(5);
    voice.sampleShape(out);
    expect([...out]).toEqual([0, .5, Math.fround(first), .5, 0]);
    expect(voice.phase).toBe(phase);
    voice.reset(.125);
    expect(voice.sample(500)).toBeCloseTo(1.3 * Math.SQRT1_2 + .8);
  });

  it('reconstructs a triangular pluck between two fixed ends and reads it at the pickup', () => {
    const options: StringVoiceOptions = {sampleRate, modes: 128, pickup: .25};
    const string = new StringVoice(options);
    expect(string.sample(25)).toBe(0);
    string.pluck(.25, .8);
    const shape = new Float32Array(9);
    string.sampleShape(shape);
    expect(shape[0]).toBe(0);
    expect(shape[1]).toBeCloseTo(.4, 2);
    expect(shape[2]).toBeCloseTo(.8, 2);
    expect(shape[5]).toBeCloseTo(.4, 2);
    expect(shape[8]).toBe(0);
    expect(string.sample(25)).toBeCloseTo(shape[2]!);
    string.reset();
    expect(string.displacement(.25)).toBe(0);
    expect(string.sample(50)).toBe(0);
  });

  it('matches modal frequencies, dispersion, T60 decay and node positions across a retuning', () => {
    const string = new StringVoice({sampleRate, modes: 2, pickup: .25, stiffness: .08, decaySeconds: .5, damping: .2});
    string.pluck(.25);
    let turnsPlayed = 0;
    for (let i = 0; i <= 4000; i++) {
      const hz = i < 1200 ? 100 : 175;
      const value = string.sample(hz);
      const decay = i / (sampleRate * .5);
      const normal = 2 / (Math.PI ** 2 * .25 * .75);
      const one = normal * Math.SQRT1_2 * Math.cos(turns * turnsPlayed) * .001 ** decay;
      const two = normal / 4 * Math.cos(2 * turns * turnsPlayed * Math.sqrt(1.32 / 1.08)) * .001 ** (decay * 1.6);
      expect(string.displacement(.5)).toBeCloseTo(one, 8);
      expect(value).toBeCloseTo(one * Math.SQRT1_2 + two, 8);
      turnsPlayed += hz / sampleRate;
    }
  });

  it('rejects invalid parameters and inputs before corrupting oscillator state', () => {
    for (const bad of [{modes: 0}, {modes: 257}, {pickup: 1}, {decaySeconds: 0}, {damping: -1}, {stiffness: NaN}]) {
      expect(() => new StringVoice({sampleRate, ...bad})).toThrow(RangeError);
    }
    for (const bad of [{sampleRate: 0}, {phase: NaN}, {harmonics: []}, {harmonics: [1, Infinity]}]) {
      expect(() => new AdditiveVoice({sampleRate, ...bad})).toThrow(RangeError);
    }
    const string = new StringVoice({sampleRate});
    expect(() => string.pluck(0)).toThrow(RangeError);
    const voice = new AdditiveVoice({sampleRate});
    expect(() => voice.sample(NaN)).toThrow(RangeError);
    expect(() => voice.sampleShape(new Float32Array(1))).toThrow(RangeError);
    expect(() => voice.displacement(2)).toThrow(RangeError);
    expect(voice.sample(100)).toBe(0);
  });
});
