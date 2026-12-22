import {describe, expect, it} from 'vitest';
import {timeStretch} from '../../src/play';
import {lockToPeaks} from '../../src/play/core/phase-vocoder';

const algorithm = 'phase-vocoder';
const sr = 48000;
const tone = (hz: number, length = sr) => Float32Array.from(
  {length}, (_, i) => Math.sin(2 * Math.PI * hz * i / sr),
);

describe('phase vocoder', () => {
  it('shares phase corrections within each peak region while preserving distinct peaks', () => {
    const power = Float64Array.of(0, 3, 8, 6, 1, 2, 7, 2, 1, 5, 4);
    const offsets = Float64Array.from(power, (_, i) => i / 10);
    lockToPeaks(power, offsets);
    // Peaks at 2, 6 and 9. Bin 4 is the midpoint of 2 and 6.
    expect(Array.from(offsets)).toEqual([.2, .2, .2, .2, .2, .6, .6, .6, .9, .9, .9]);
  });

  it('preserves the input and makes an exact independent copy at unity', () => {
    const a = tone(328.1, 5000);
    const [b] = timeStretch([a], sr, {algorithm, rate: 1});
    expect(b).toEqual(a);
    expect(a.buffer).not.toBe(b.buffer);
  });

  it('defaults to identity locking only for the spectral algorithm', () => {
    const a = tone(429.7, 12000).map((x, i) => x * Math.exp(-i / 4000));
    const rate = .64;
    const [normal] = timeStretch([a], sr, {algorithm, rate});
    const [locked] = timeStretch([a], sr, {algorithm, rate, phaseLocking: true});
    const [free] = timeStretch([a], sr, {algorithm, rate, phaseLocking: false});
    expect(normal).toEqual(locked);
    expect(locked.some((x, i) => Math.abs(x - free[i]) > .001)).toBe(true);
    expect(timeStretch([a], sr, {rate})).toEqual(timeStretch([a], sr, {rate, algorithm: 'wsola'}));
    expect(() => timeStretch([a], sr, {rate, algorithm, phaseLocking: 1 as unknown as boolean})).toThrow(TypeError);
  });

  it.each([.5, 1.76, 2])('maintains off-bin pitch and level through fractional analysis hops at %f×', rate => {
    const hz = 443.37;
    const input = tone(hz);
    const [out] = timeStretch([input], sr, {algorithm, rate});
    expect(out.length).toBe(Math.round(input.length / rate));
    const body = out.subarray(.1 * sr, out.length - .1 * sr);
    const crossings: number[] = [];
    let energy = 0;
    for (let i = 1; i < body.length; i++) {
      const a = body[i - 1], b = body[i];
      if (a < 0 && b >= 0) crossings.push(i - b / (b - a));
      energy += b * b;
    }
    const frequency = (crossings.length - 1) * sr / (crossings[crossings.length - 1] - crossings[0]);
    expect(Math.abs(frequency - hz)).toBeLessThan(.15);
    expect(Math.sqrt(energy / body.length)).toBeCloseTo(Math.SQRT1_2, 2);
    expect(input).toEqual(tone(hz));
  });

  it.each([true, false])('reconstructs DC and alternating Nyquist samples, locking %s', phaseLocking => {
    const dc = new Float32Array(30011).fill(.25);
    const nyquist = dc.map((x, i) => i % 2 ? -x : x);
    const [a, b] = timeStretch([dc, nyquist], sr, {algorithm, rate: .731, phaseLocking});
    expect(a.every(x => Math.abs(x - .25) < .0001)).toBe(true);
    expect(b.every((x, i) => Math.abs(x - (i % 2 ? -.25 : .25)) < .0001)).toBe(true);
  });

  it('keeps a sustained note continuous across a rate change between window centres', () => {
    const hz = 443.37;
    const input = tone(hz);
    const change = 15667;
    const rate = [{frame: 0, rate: 1.71}, {frame: change, rate: .53}];
    const [out] = timeStretch([input], sr, {algorithm, rate});
    const join = Math.round(change / 1.71);
    // A sinusoid satisfies this sample recurrence at every phase.
    const factor = 2 * Math.cos(2 * Math.PI * hz / sr);
    let error = 0, energy = 0;
    for (let i = join - 3000; i <= join + 3000; i++) {
      error = Math.max(error, Math.abs(out[i] - factor * out[i - 1] + out[i - 2]));
      energy += out[i] * out[i];
    }
    expect(error).toBeLessThan(.0001);
    expect(energy / 6001).toBeCloseTo(.5, 2);
  });

  it('keeps fades to silence at both clip boundaries without a one-sample jump', () => {
    const a = tone(220).map((x, i) => x * Math.min(1, i / 480, (sr - 1 - i) / 480));
    for (const rate of [1 / 3, .75, 2]) {
      const [b] = timeStretch([a], sr, {algorithm, rate});
      expect(Math.abs(b[0])).toBeLessThan(.00001);
      expect(Math.abs(b[b.length - 1])).toBeLessThan(.00001);
      for (const edge of [b.subarray(0, 240), b.subarray(-240)]) {
        expect(edge.every((x, i) => !i || Math.abs(x - edge[i - 1]) < .06)).toBe(true);
      }
    }
  });

  it('keeps independent fades silent beside a channel held through the cut', () => {
    const faded = tone(220).map((x, i) => .33 * x * Math.min(1, i / 480, (sr - 1 - i) / 480));
    const held = new Float32Array(sr).fill(.25);
    for (const rate of [.75, 2]) {
      const [left, right, bed] = timeStretch([faded, faded.map(x => -x), held], sr, {algorithm, rate});
      expect(Math.abs(left[0])).toBeLessThan(.00001);
      expect(Math.abs(left[left.length - 1])).toBeLessThan(.00001);
      expect(right.every((x, i) => x === -left[i])).toBe(true);
      expect(bed.every(x => Math.abs(x - .25) < .00001)).toBe(true);
    }
  });

  it('handles tiny clips, zero frames, silence and successive windows at the same source sample', () => {
    for (const n of [0, 1, 2, 11, 4095]) {
      const [out] = timeStretch([new Float32Array(n)], 8000, {algorithm, rate: 1.6});
      expect(out).toHaveLength(Math.round(n / 1.6));
      expect(out.every(x => x === 0)).toBe(true);
    }
    const [held] = timeStretch([tone(380, 20)], sr, {algorithm, rate: .001});
    expect(held).toHaveLength(20000);
    expect(held.every(Number.isFinite)).toBe(true);
    const [tiny] = timeStretch([Float32Array.of(1, -1)], sr, {algorithm, rate: 1 / 3});
    expect(tiny.every((x, i) => Math.abs(x - (i % 2 ? -1 : 1)) < .0001)).toBe(true);
  });

  it('checks expanded size before rendering a spectral frame', () => {
    expect(() => timeStretch([tone(89, 1000)], sr, {algorithm, rate: .25, maxDecodedFrames: 3999}))
      .toThrow(/maxDecodedFrames/);
  });
});
