import {describe, expect, it} from 'vitest';
import {BAND_FLOOR_DECIBELS, computeBandEnvelopes} from '../../src/analyze/api';

const RATE = 48000;

/** A sine of `amplitude` at `hz`, `seconds` long. */
function sine(hz: number, seconds: number, amplitude = 1, rate = RATE): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let index = 0; index < out.length; index++) out[index] = amplitude * Math.sin((2 * Math.PI * hz * index) / rate);
  return out;
}

const level = (envelopes: ReturnType<typeof computeBandEnvelopes>, frame: number, band: number) =>
  envelopes.levels[frame * envelopes.bands.length + band]!;

describe('computeBandEnvelopes', () => {
  it('reads a full-scale sine as 0 dB in its band, whatever the window, and half its amplitude as −6 dB', () => {
    for (const fftSize of [1024, 2048, 8192]) {
      const envelopes = computeBandEnvelopes(sine(1000, 1), RATE, {bands: [[500, 2000], [4000, 8000]], fftSize});
      const middle = Math.floor(envelopes.frames / 2);
      expect(level(envelopes, middle, 0)).toBeCloseTo(0, 1);
      // A sine in one band leaves the other far below it.
      expect(level(envelopes, middle, 1)).toBeLessThan(-60);
    }
    const half = computeBandEnvelopes(sine(1000, 1, 0.5), RATE, {bands: [[500, 2000]]});
    expect(level(half, Math.floor(half.frames / 2), 0)).toBeCloseTo(-6.02, 1);
  });

  it('follows a level that moves from one band to another, at frame times on its hop', () => {
    const low = sine(100, 1);
    const high = sine(5000, 1);
    const signal = new Float32Array(low.length + high.length);
    signal.set(low);
    signal.set(high, low.length);
    const envelopes = computeBandEnvelopes(signal, RATE, {bands: [[50, 200], [2000, 8000]], hopSeconds: 0.01});
    expect(envelopes.hopSeconds).toBeCloseTo(0.01, 9);
    for (let frame = 1; frame < envelopes.frames; frame++) {
      expect(envelopes.times[frame]! - envelopes.times[frame - 1]!).toBeCloseTo(0.01, 5);
    }
    const at = (seconds: number) => envelopes.times.findIndex(time => time >= seconds);
    expect(level(envelopes, at(0.5), 0)).toBeGreaterThan(-1);
    expect(level(envelopes, at(0.5), 1)).toBeLessThan(-60);
    expect(level(envelopes, at(1.5), 0)).toBeLessThan(-60);
    expect(level(envelopes, at(1.5), 1)).toBeGreaterThan(-1);
    // The change is seen within a window of the switch.
    const changed = envelopes.times[[...envelopes.times.keys()].find(frame => level(envelopes, frame, 1) > level(envelopes, frame, 0))!]!;
    expect(Math.abs(changed - 1)).toBeLessThan(2048 / RATE);
  });

  it('splits 40 Hz–16 kHz into eight log-spaced bands by default, and the top stops at the Nyquist frequency', () => {
    const {bands} = computeBandEnvelopes(sine(440, 0.2), RATE);
    expect(bands).toHaveLength(8);
    expect(bands[0]![0]).toBe(40);
    expect(bands[7]![1]).toBe(16000);
    for (let band = 1; band < bands.length; band++) {
      expect(bands[band]![0]).toBe(bands[band - 1]![1]);
      expect(bands[band]![1] / bands[band]![0]).toBeCloseTo(bands[0]![1] / bands[0]![0], 9);
    }
    const narrow = computeBandEnvelopes(sine(440, 0.2, 1, 22050), 22050, {count: 4});
    expect(narrow.bands.at(-1)![1]).toBe(11025);
    expect(computeBandEnvelopes(sine(440, 0.2), RATE, {bands: [[100, 30000]]}).bands).toEqual([[100, 24000]]);
  });

  it('reads silence as the floor and a stereo pair as its mono mix', () => {
    const silent = computeBandEnvelopes(new Float32Array(RATE / 2), RATE, {count: 3});
    expect([...silent.levels].every(value => value === BAND_FLOOR_DECIBELS)).toBe(true);
    const tone = sine(1000, 0.5);
    const opposite = tone.map(value => -value);
    const cancelled = computeBandEnvelopes([tone, opposite], RATE, {bands: [[500, 2000]]});
    expect(Math.max(...cancelled.levels)).toBe(BAND_FLOOR_DECIBELS);
    const both = computeBandEnvelopes([tone, tone], RATE, {bands: [[500, 2000]]});
    expect(level(both, 5, 0)).toBeCloseTo(0, 1);
    const empty = computeBandEnvelopes(new Float32Array(0), RATE);
    expect(empty).toMatchObject({frames: 0, times: new Float32Array(0), levels: new Float32Array(0)});
  });

  it('reads a band too narrow to hold a bin from the bin nearest its middle', () => {
    // At 2048 points and 48 kHz a bin is 23.4 Hz wide: 44–46 Hz holds no bin centre; 46.9 Hz is nearest.
    const envelopes = computeBandEnvelopes(sine(46.875, 1), RATE, {bands: [[44, 46], [500, 1000]], fftSize: 2048});
    expect(level(envelopes, 10, 0)).toBeGreaterThan(-3);
    expect(level(envelopes, 10, 1)).toBeLessThan(-60);
  });

  it('refuses what it cannot read', () => {
    const signal = sine(440, 0.1);
    expect(() => computeBandEnvelopes(signal, 0)).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {count: 0})).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {count: 2.5})).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {hopSeconds: 0})).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {fftSize: 1000})).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {bands: []})).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {bands: [[200, 100]]})).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {bands: [[25000, 30000]]})).toThrow(RangeError);
    expect(() => computeBandEnvelopes(signal, RATE, {minFreq: 1000, maxFreq: 500})).toThrow(RangeError);
  });
});
