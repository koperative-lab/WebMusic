import {describe, expect, it} from 'vitest';
import {timeStretch} from '../../src/play';

const algorithm = 'hybrid';

describe('hybrid time stretching', () => {
  it.each([8000, 44100, 48000, 96000])('moves each hit once, including both clip edges at %i Hz', sr => {
    const input = new Float32Array(sr);
    const hits = [0, Math.round(sr * .1031), Math.round(sr * .1567), sr - 1];
    hits.forEach((frame, index) => { input[frame] = (index + 1) / 4; });
    const copy = input.slice();
    for (const rate of [.5, 1.5, 2]) {
      const [out, inverse] = timeStretch([input, input.map(x => -x)], sr, {algorithm, rate});
      expect(out).toHaveLength(Math.round(sr / rate));
      const expected = new Float32Array(out.length);
      for (const hit of hits) expected[Math.min(out.length - 1, Math.round(hit / rate))] = input[hit];
      expect(out.every((x, i) => Math.abs(x - expected[i]) < 1e-5)).toBe(true);
      expect(inverse.every((x, i) => x === -out[i])).toBe(true);
    }
    expect(input).toEqual(copy);
  });

  it('preserves native attack spacing across channels and maps fractional segment boundaries once', () => {
    const left = new Float32Array(24000), right = left.slice();
    left[9200] = .75;
    right[9211] = -.4;
    right[15894] = .625;
    const rate = [{frame: 0, rate: 1.9}, {frame: 7901, rate: .6}, {frame: 15894, rate: 1.3}];
    const [a, b] = timeStretch([left, right], 24000, {algorithm, rate});
    const hit = Math.round(7901 / 1.9 + (9200 - 7901) / .6);
    expect(a[hit]).toBe(.75);
    expect(b[hit + 11]).toBeCloseTo(-.4, 6);
    expect(b[Math.round(7901 / 1.9 + (15894 - 7901) / .6)]).toBe(.625);
    expect(a.filter(x => Math.abs(x) > .01)).toHaveLength(1);
    expect(b.filter(x => Math.abs(x) > .01)).toHaveLength(2);
  });

  it('keeps a quiet hit on a held note without interrupting the unrelated channel', () => {
    const sr = 16000;
    const tone = Float32Array.from({length: sr}, (_, i) => .6 * Math.sin(2 * Math.PI * 200 * i / sr));
    const hit = new Float32Array(sr);
    hit[7500] = .075;
    const [held, drum] = timeStretch([tone, hit], sr, {algorithm, rate: .75});
    expect(drum[10000]).toBeCloseTo(.075, 5);
    expect(drum.every((x, i) => i === 10000 || Math.abs(x) < 1e-5)).toBe(true);
    for (let i = 9520; i < 10480; i += 80) {
      const energy = held.subarray(i, i + 80).reduce((sum, x) => sum + x * x, 0);
      expect(energy / 80).toBeCloseTo(.18, 2);
    }
  });

  it('isolates a hard-panned hit from a louder, non-periodic chord', () => {
    const sr = 48000;
    const chord = Float32Array.from({length: sr}, (_, i) =>
      [110, 130.81, 164.81, 2200].reduce((sum, hz) => sum + .2 * Math.cos(2 * Math.PI * hz * i / sr), 0));
    const click = new Float32Array(sr);
    click[24410] = .05;
    const [left, right] = timeStretch([chord, click], sr, {algorithm, rate: .75});
    const [reference] = timeStretch([chord], sr, {algorithm: 'phase-vocoder', rate: .75});
    expect(right[Math.round(24410 / .75)]).toBe(click[24410]);
    expect(left.every((x, i) => Math.abs(x - reference[i]) < 1e-5)).toBe(true);
  });

  it('keeps the rest before a kick silent and preserves the first cycle at native speed', () => {
    const sr = 48000;
    const input = new Float32Array(sr / 2);
    const start = 10800;
    for (let i = start; i < input.length; i++) {
      const t = (i - start) / sr;
      input[i] = Math.cos(2 * Math.PI * (65 + 80 * Math.exp(-100 * t)) * t) * Math.exp(-20 * t);
    }
    for (const rate of [.75, 1.5, 2]) {
      const [out] = timeStretch([input], sr, {algorithm, rate});
      const anchor = Math.round(start / rate);
      expect(out.subarray(0, anchor).every(x => x === 0)).toBe(true);
      expect(out.subarray(anchor, anchor + 384)).toEqual(input.subarray(start, start + 384));
    }
  });

  it('separates close hits and recovers a much quieter one after a loud attack', () => {
    const input = new Float32Array(8000);
    input[0] = .75;
    input[400] = -.75;
    input[3280] = .025;
    const [out] = timeStretch([input], 16000, {algorithm, rate: 2});
    expect(out[0]).toBe(.75);
    expect(out[200]).toBe(-.75);
    expect(out[1640]).toBe(input[3280]);
    expect(out.filter(x => x !== 0)).toHaveLength(3);
  });

  it('keeps slow beating between sub-bass notes out of the attack detector', () => {
    const sr = 48000;
    const input = Float32Array.from({length: sr}, (_, i) =>
      [55, 65.4, 82.41].reduce((sum, hz) => sum + .2 * Math.cos(2 * Math.PI * hz * i / sr), 0));
    const [out] = timeStretch([input], sr, {algorithm, rate: .75});
    const [reference] = timeStretch([input], sr, {algorithm: 'phase-vocoder', rate: .75});
    expect(out.every((x, i) => x === reference[i])).toBe(true);
  });

  it('moves just the click out of a periodic waveform in the same channel', () => {
    const sr = 16000;
    const bass = Float32Array.from({length: sr}, (_, i) => .25 * Math.sin(2 * Math.PI * i / 100));
    const mixed = bass.slice();
    mixed[7512] += .5;
    const [out] = timeStretch([mixed], sr, {algorithm, rate: .75});
    const [plain] = timeStretch([bass], sr, {algorithm: 'phase-vocoder', rate: .75});
    plain[10016] += .5;
    expect(out.every((x, i) => Math.abs(x - plain[i]) < 1e-4)).toBe(true);
  });

  it.each([true, false])('leaves a steady bass chord to the phase vocoder with locking %s', phaseLocking => {
    const sr = 44100;
    const input = Float32Array.from({length: sr}, (_, i) =>
      [110, 130.81, 164.81].reduce((sum, hz) => sum + .2 * Math.cos(2 * Math.PI * hz * i / sr), 0));
    const options = {rate: 1.3, phaseLocking};
    const [out] = timeStretch([input], sr, {algorithm, ...options});
    const [reference] = timeStretch([input], sr, {algorithm: 'phase-vocoder', ...options});
    expect(out.every((x, i) => x === reference[i])).toBe(true);
  });

  it('keeps unity exact, covers silent and tiny clips, and checks limits before rendering', () => {
    const impulse = Float32Array.of(.875, 0, 0, 0, -.25);
    const [copy] = timeStretch([impulse], 8000, {algorithm, rate: 1});
    expect(copy).toEqual(impulse);
    expect(copy.buffer).not.toBe(impulse.buffer);
    for (const n of [0, 1, 3, 33, 4000]) {
      const [out] = timeStretch([new Float32Array(n)], 48000, {algorithm, rate: 2.5});
      expect(out).toHaveLength(Math.round(n / 2.5));
      expect(out.every(x => x === 0)).toBe(true);
      const [dc] = timeStretch([new Float32Array(n).fill(.25)], 48000, {algorithm, rate: .5});
      expect(dc.every(x => Math.abs(x - .25) < 1e-5)).toBe(true);
    }
    expect(() => timeStretch([impulse], 8000, {algorithm, rate: .1, maxDecodedFrames: 10}))
      .toThrow(/maxDecodedFrames/);
  });
});
