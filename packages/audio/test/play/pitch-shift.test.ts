import {describe, expect, it} from 'vitest';
import {pitchShift, type PitchShiftOptions} from '../../src/play';

function tone(hz: number, sampleRate: number, length = sampleRate) {
  return Float32Array.from({length}, (_, i) => Math.sin(2 * Math.PI * hz * i / sampleRate));
}

// Measure the rendered PCM in the steady portion, away from the boundaries
// of the vocoder's analysis windows. No renderer clocks enter this estimate.
function frequency(body: Float32Array, sampleRate: number) {
  const crossings: number[] = [];
  for (let i = 1; i < body.length; i++) {
    const a = body[i - 1], b = body[i];
    if (a < 0 && b >= 0) crossings.push(i - b / (b - a));
  }
  return (crossings.length - 1) * sampleRate / (crossings[crossings.length - 1] - crossings[0]);
}

function rms(samples: Float32Array) {
  return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
}

describe('offline pitch shifting', () => {
  it.each([
    [-24, 110, 24000], [-12, 220, 44100], [-5.5, 320.2437, 48000],
    [7.25, 668.8442, 44100], [12, 880, 24000], [24, 1760, 16000],
  ])('moves A4 by %f semitones to %f Hz at %i Hz with the exact original duration', (semitones, hz, sr) => {
    const a = tone(440, sr, sr * 2 + 17);
    const copy = a.slice();
    const [left, right] = pitchShift([a, a.map(x => -x)], sr, {semitones});
    expect(left).toHaveLength(a.length);
    expect(right).toHaveLength(a.length);
    expect(left.every((x, i) => x === -right[i])).toBe(true);
    expect(a.every((x, i) => x === copy[i])).toBe(true);
    const body = left.subarray(sr / 2, sr * 1.5);
    expect(Math.abs(frequency(body, sr) - hz)).toBeLessThan(.15);
    expect(rms(body)).toBeCloseTo(Math.SQRT1_2, 2);
  });

  it.each([-12, 7.25, 24])('keeps distinct attacks on the source timeline at %f semitones', semitones => {
    const sr = 24000;
    const input = new Float32Array(sr + 31);
    const hits = [933, 5201, 10247, 20023];
    for (const frame of hits) input[frame] = 1;
    const [out] = pitchShift([input], sr, {semitones});
    expect(out).toHaveLength(input.length);
    for (const frame of hits) {
      let peak = frame - 64;
      for (let i = peak + 1; i <= frame + 64; i++) if (Math.abs(out[i]) > Math.abs(out[peak])) peak = i;
      expect(Math.abs(peak - frame)).toBeLessThanOrEqual(1);
      expect(Math.abs(out[peak])).toBeGreaterThan(.1);
    }
    expect(out.every((x, i) => Math.abs(x) < .01 || hits.some(frame => Math.abs(i - frame) < 64))).toBe(true);
  });

  it('rejects components that would fold below Nyquist when shifting up', () => {
    const sr = 24000;
    // Doubling an 8 kHz tone without filtering would alias back to 8 kHz.
    const [out] = pitchShift([tone(8000, sr)], sr, {semitones: 12});
    expect(rms(out.subarray(sr / 4, sr * .75))).toBeLessThan(.005);
  });

  it('preserves zero-shift samples exactly on newly owned channels', () => {
    const input = tone(379.3, 8000, 300);
    const [a, b] = pitchShift([input, input], 8000, {semitones: 0});
    expect(a).toEqual(input);
    expect(b).toEqual(input);
    expect(a.buffer).not.toBe(input.buffer);
    expect(b.buffer).not.toBe(a.buffer);
  });

  it('handles empty PCM and silence without losing frames', () => {
    for (const semitones of [-24, 7.5, 24]) {
      for (const n of [0, 1, 2, 13, 1027]) {
        const input = new Float32Array(n);
        const [out] = pitchShift([input], 8000, {semitones});
        expect(out).toEqual(input);
        expect(out.buffer).not.toBe(input.buffer);
      }
    }
  });

  it('preserves a constant signal when the temporary render rounds to one frame or less', () => {
    for (const semitones of [-24, -23.99]) {
      for (const n of [1, 2, 3, 4, 5]) {
        const input = new Float32Array(n).fill(.375);
        const [out] = pitchShift([input], 48000, {semitones});
        expect(out).toHaveLength(n);
        expect(out.every(x => Math.abs(x - .375) < 1e-6)).toBe(true);
        expect(out.buffer).not.toBe(input.buffer);
      }
    }
  });

  it('locks phases by default and lets a caller opt out', () => {
    const a = tone(429.7, 16000).map((x, i) => x * Math.exp(-i / 4000));
    const [normal] = pitchShift([a], 16000, {semitones: 6});
    const [locked] = pitchShift([a], 16000, {semitones: 6, phaseLocking: true});
    const [free] = pitchShift([a], 16000, {semitones: 6, phaseLocking: false});
    expect(normal.every((x, i) => x === locked[i])).toBe(true);
    expect(normal.some((x, i) => Math.abs(x - free[i]) > .001)).toBe(true);
  });

  it('validates ratios, PCM and both original and temporary render limits', () => {
    const a = new Float32Array(100);
    const shift = (options: PitchShiftOptions) => pitchShift([a], 8000, options);
    for (const semitones of [NaN, Infinity, -Infinity, 24.01, -24.01]) {
      expect(() => shift({semitones})).toThrow(RangeError);
    }
    // Without a pitch there is nothing to shift by, with or without options.
    for (const options of [undefined, {}, {pitch: 3}, {semitones: '3'}]) {
      expect(() => pitchShift([a], 8000, options as unknown as {semitones: number})).toThrow(/^Pitch must be finite/);
    }
    expect(() => pitchShift([], 8000, {semitones: 0})).toThrow(TypeError);
    expect(() => pitchShift([a, a.subarray(1)], 8000, {semitones: 0})).toThrow(TypeError);
    expect(() => pitchShift([a], 0, {semitones: 0})).toThrow(RangeError);
    expect(() => shift({semitones: 0, phaseLocking: 1 as unknown as boolean})).toThrow(TypeError);
    expect(() => pitchShift([a, a], 8000, {semitones: 1, maxChannels: 1})).toThrow(/maxChannels/);
    expect(() => shift({semitones: -12, maxDecodedFrames: 99})).toThrow(/maxDecodedFrames/);
    expect(() => shift({semitones: 12, maxDecodedFrames: 199})).toThrow(/maxDecodedFrames/);
    expect(() => shift({semitones: 12, maxDecodedBytes: 799})).toThrow(/maxDecodedBytes/);
  });

  it('reads a broken sample as silence in the render, the onsets and the formants', () => {
    // Four strokes over a tone: the later ones have to be found as well.
    const clean = tone(333, 16000).map((x, i) => x * .2 + .6 * Math.exp(-(i % 4000) / 150) * Math.sin(i * .9)), broken = clean.slice();
    clean[6000] = 0;
    broken[6000] = NaN;
    for (const options of [{semitones: 3}, {semitones: 3, preservesFormants: true}, {semitones: 0, formantSemitones: 2}, {semitones: 0}]) {
      const [output] = pitchShift([broken], 16000, options);
      expect(output.every(Number.isFinite)).toBe(true);
      expect(output).toEqual(pitchShift([clean], 16000, options)[0]);
    }
  });
});
