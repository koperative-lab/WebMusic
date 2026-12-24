import {describe, expect, it} from 'vitest';
import {Rational} from '../../src/core';
import {centsToHz, compileRatioSequence, createTuning, hzToCents, pitchRatio} from '../../src/play';
import {MpeZone, PitchVoices} from '../../src/play/headless';

describe('pitch ratios and tuning', () => {
  it('reads typed and text fractions identically and measures signed cents from a given root', () => {
    for (const ratio of [11 / 9, ' 11 / 9 ', [11, 9] as const, new Rational(11, 9)]) {
      expect(pitchRatio(ratio)).toBe(11 / 9);
    }
    expect(hzToCents(220)).toBeCloseTo(-1200);
    expect(centsToHz(hzToCents(213, 180), 180)).toBeCloseTo(213);
    expect(centsToHz(1200)).toBeCloseTo(880);
    for (const ratio of [0, -1, NaN, Infinity, '-3/2', '3/0', '1/2/3', '1 + 2', '9007199254740992/3']) {
      expect(() => pitchRatio(ratio)).toThrow();
    }
    expect(() => hzToCents(0)).toThrow(RangeError);
    expect(() => centsToHz(Infinity)).toThrow(RangeError);
  });

  it('repeats equal and unequal scales below the tonic without octave folding', () => {
    const edo = createTuning({baseHz: 440, steps: 24});
    expect(hzToCents(edo.hzAt(1))).toBeCloseTo(50);
    expect(edo.hzAt(-24, 1200)).toBeCloseTo(440);
    const steps = [1, '5/4', '3/2'];
    const tuning = createTuning({baseHz: 240, steps, period: '3/1'});
    steps[1] = 9;
    expect(tuning.hzAt(-1)).toBe(120);
    expect(tuning.hzAt(1)).toBe(300);
    expect(tuning.hzAt(4)).toBe(900);
    expect(() => tuning.hzAt(0.5)).toThrow(RangeError);
    for (const bad of [0, 1.5, [], [2], [1, 2], [1, 1], [1, 1.5, 1.3]]) {
      expect(() => createTuning({baseHz: 200, steps: bad})).toThrow(RangeError);
    }
  });
});

describe('polyphonic log-pitch glissandi', () => {
  it('uses one eased step across voices, supports backward seeks and preserves the source tuning', () => {
    const chords = [[1, 2], [4, 1], [3, 3]], transitions = [1, 5], glideSeconds = [4, 0];
    const seq = compileRatioSequence({baseHz: 100, chords, transitions, glideSeconds});
    chords[0][0] = 0; transitions[0] = 4; glideSeconds[0] = 0;
    expect(seq.stepAt(-1)).toBe(0);
    expect(seq.hzAt(10, 0)).toBe(300);
    expect(seq.stepAt(5)).toBe(2);
    expect(seq.stepAt(2)).toBeCloseTo(0.15625);
    const mid = seq.stepAt(3);
    expect(mid).toBe(0.5);
    expect(seq.hzAtStep(mid, 0)).toBeCloseTo(200);
    expect(seq.hzAt(3, 1, -1200)).toBeCloseTo(50 * Math.SQRT2);
    expect(seq.ratioAtStep(1, 0)).toBe(4);
    expect(() => seq.stepAt(NaN)).toThrow(RangeError);
    expect(() => seq.hzAt(1, 2)).toThrow(RangeError);
    expect(() => seq.ratioAtStep(-1, 1)).toThrow(RangeError);
  });

  it('supports instantaneous and linear transitions, including a stationary single chord', () => {
    const fixed = compileRatioSequence({baseHz: 220, chords: [['3/2']], transitions: []});
    expect(fixed.hzAt(100, 0)).toBe(330);
    const glide = compileRatioSequence({baseHz: 220, chords: [[1], [2]], transitions: [0], glideSeconds: 4, curve: 'linear'});
    expect(hzToCents(glide.hzAt(1, 0), 220)).toBeCloseTo(300);
    const step = compileRatioSequence({baseHz: 220, chords: [[1], [2]], transitions: [1]});
    expect(step.hzAt(1, 0)).toBe(440);
  });

  it('takes glides that last until the next begins at every tempo, and joins them', () => {
    const chords = Array.from({length: 17}, (_, i) => [1 + i]);
    const compile = (transitions: number[], glideSeconds: number | number[]) =>
      compileRatioSequence({baseHz: 100, chords: chords.slice(0, transitions.length + 1), transitions, glideSeconds, curve: 'linear'});
    for (let bpm = 40; bpm <= 240; bpm++) {
      const beat = 60 / bpm, starts = Array.from({length: 16}, (_, i) => i * beat);
      const seq = compile(starts, beat);
      for (const i of [1, 7, 15]) expect(hzToCents(seq.hzAt(starts[i] - 1e-9, 0), 100 * (1 + i))).toBeCloseTo(0, 3);
    }
    // A glide that rounding made longer than its room still arrives where the next begins.
    expect(compile([0.1, 0.1 + 1e-6], [2e-6 - 1e-12, 0]).stepAt(0.1 + 1e-6 - 1e-12)).toBeCloseTo(1, 5);
    expect(() => compile([0.1, 0.3], 0.20001)).toThrow(RangeError);
  });

  it('rejects malformed chords, overlapping slides and inconsistent timing before rendering', () => {
    const valid = {baseHz: 200, chords: [[1], [2], [1]], transitions: [0, 1]};
    for (const bad of [{chords: []}, {chords: [[1], [2, 1], [2]]}, {glideSeconds: [1]}, {glideSeconds: -1},
      {glideSeconds: 1.5}, {transitions: [1, 1]}, {transitions: [-1, 2]}, {transitions: [0, Infinity]}]) {
      expect(() => compileRatioSequence({...valid, ...bad})).toThrow(RangeError);
    }
  });

  it('retargets a moving voice continuously while retaining its separate wheel ramp', () => {
    const voices = new PitchVoices({voices: 2});
    voices.setHz(0, 100, 0);
    voices.setHz(1, 330, 0);
    voices.setHz(0, 400, 1, 2);
    voices.bend(0, 1200, 1, 4, 'linear');
    expect(voices.hzAt(2, 0)).toBeCloseTo(200 * 2 ** 0.25);
    voices.setHz(0, 100, 2, 2);
    expect(voices.hzAt(2, 0)).toBeCloseTo(200 * 2 ** 0.25);
    expect(voices.hzAt(3, 0)).toBeCloseTo(200);
    expect(voices.hzAt(5, 0)).toBeCloseTo(200);
    expect(voices.hzAt(5, 1)).toBeCloseTo(330);
    expect(() => voices.bend(0, 0, 5, -1)).toThrow(RangeError);
    voices.release(0);
    expect(voices.hzAt(6, 0)).toBe(0);
    voices.setHz(0, 110, 6);
    expect(voices.hzAt(6, 0)).toBeCloseTo(110);
    voices.reset();
    expect(voices.hzAt(6, 1)).toBe(0);
  });
});

describe('MPE member expression', () => {
  it('keeps equal notes distinct and responds to bends before and during a note plus a zone wheel', () => {
    const zone = new MpeZone({members: 2});
    zone.receive([0xe1, 0, 80], 0);
    zone.receive(new Uint8Array([0x91, 69, 127]), 0);
    zone.receive([0x92, 69, 32], 0);
    const first = zone.voice(1);
    expect(first.occurrence).not.toBe(zone.voice(2).occurrence);
    expect(zone.hzAt(0, 1)).toBeCloseTo(880);
    expect(zone.hzAt(0, 2)).toBeCloseTo(440);
    zone.receive([0xe1, 0, 48], 1);
    zone.receive([0xd1, 127], 1);
    zone.receive([0xb1, 74, 40], 1);
    expect(first).toMatchObject({pressure: 1, timbre: 40 / 127, bendCents: -1200});
    expect(zone.voice(2).pressure).toBe(0);
    zone.receive([0xe0, 0, 96], 1);
    expect(hzToCents(zone.hzAt(1, 1))).toBeCloseTo(-1100);
    expect(hzToCents(zone.hzAt(1, 2))).toBeCloseTo(100);
    zone.receive([0x81, 69, 42], 2);
    expect(first).toMatchObject({active: false, releaseVelocity: 42 / 127});
    expect(zone.hzAt(2, 1)).toBe(0);
    zone.receive([0x91, 69, 100], 3);
    expect(first).toMatchObject({pressure: 0, bendCents: 0});
    zone.reset();
    expect(zone.hzAt(3, 2)).toBe(0);
  });

  it('decodes the upper zone, per-channel RPN sensitivity, member reuse, sustain and panic', () => {
    const zone = new MpeZone({zone: 'upper', members: 2, glideSeconds: 0.5,
      tuning: createTuning({baseHz: 200, steps: [1, '3/2']}), baseMidi: 60});
    expect(zone.receive([0x9c, 61, 127], 0)).toBe(false);
    expect(zone.receive([0x9f, 61, 127], 0)).toBe(false);
    zone.receive([0x9e, 60, 127], 0);
    zone.receive([0x9e, 61, 127], 1);
    expect(zone.receive([0x8e, 60, 64], 1)).toBe(false);
    expect(zone.hzAt(1, 14)).toBeCloseTo(300);
    for (const bytes of [[0xbe, 101, 0], [0xbe, 100, 0], [0xbe, 6, 12], [0xee, 0, 0]]) zone.receive(bytes, 1);
    expect(zone.hzAt(1.25, 14)).toBeCloseTo(300 / Math.SQRT2);
    expect(zone.hzAt(1.5, 14)).toBeCloseTo(150);
    zone.receive([0xbe, 121, 0], 2);
    expect(zone.hzAt(2, 14)).toBeCloseTo(300);
    zone.receive([0xbf, 64, 127], 2);
    zone.receive([0x9e, 61, 0], 2);
    expect(zone.voice(14).sustained).toBe(true);
    zone.receive([0xbf, 64, 0], 3);
    expect(zone.hzAt(3, 14)).toBe(0);
    zone.receive([0x9d, 64, 90], 3);
    zone.receive([0xbf, 120, 0], 4);
    expect(zone.hzAt(4, 13)).toBe(0);
  });

  it('ignores malformed messages and rejects impossible configuration', () => {
    expect(() => new MpeZone({members: 16})).toThrow(RangeError);
    expect(() => new MpeZone({bendRange: 0})).toThrow(RangeError);
    const zone = new MpeZone({members: 1});
    for (const bad of [[0x91], [0x91, 60], [0x91, -1, 0], [0x91, 129, 80], [0xe1, 3.5, 1], [0xf8], [0xd1, 128]]) {
      expect(zone.receive(bad, 0)).toBe(false);
    }
    expect(zone.voice(1).active).toBe(false);
    expect(() => zone.voice(2)).toThrow(RangeError);
  });
});
