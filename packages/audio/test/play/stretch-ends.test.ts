import {describe, expect, it} from 'vitest';
import {pitchShift, timeStretch, type TimeStretchAlgorithm} from '../../src/play';
import {level} from './stretch-music';

const sr = 24000;
const algorithms: TimeStretchAlgorithm[] = ['phase-vocoder', 'hybrid'];
const reed = [1, 3, 5, 7].map(k => [k, 1 / k] as const);

/** A note of half a second whose last sample is at `degrees` of its cycle, with straight fades of `fade` seconds at both ends. */
function held(hz: number, degrees: number, {fade = 0, partials = [[1, 1]] as readonly (readonly [number, number])[]} = {}) {
  const length = .5 * sr, last = length - 1;
  return Float32Array.from({length}, (_, i) => {
    const phase = 2 * Math.PI * (hz * (i - last) / sr + degrees / 360);
    const gain = fade ? Math.min(1, i / fade / sr, (last - i) / fade / sr) : 1;
    return .3 * gain * partials.reduce((sum, [k, a]) => sum + a * Math.sin(k * phase), 0);
  });
}

/** The highest sample of a stretch of `data`, in decibels. */
const peak = (data: Float32Array) => 20 * Math.log10(data.reduce((most, x) => Math.max(most, Math.abs(x)), 0));

/**
 * How far the first and last 100 ms of `out` rise above and fall below the
 * source at the same places, and how far their highest sample exceeds the
 * highest one in the middle, in decibels.
 */
function ends(source: Float32Array, out: Float32Array, rate: number) {
  const size = .012 * sr, span = .1 * sr;
  const full = level([source], .2 * sr, .3 * sr);
  let rise = -Infinity, fall = Infinity;
  for (const from of [0, out.length - span]) {
    for (let at = from; at + size <= from + span; at += size / 8) {
      const own = level([source], at * rate, (at + size) * rate);
      if (own < full - 30) continue;
      const change = level([out], at, at + size) - own;
      rise = Math.max(rise, change);
      fall = Math.min(fall, change);
    }
  }
  const middle = peak(out.subarray(out.length * .4, out.length * .6));
  const swell = Math.max(peak(out.subarray(0, span)), peak(out.subarray(-span))) - middle;
  return {rise, fall, swell};
}

describe('the ends of a clip', () => {
  it.each(algorithms)('hold a note that is cut anywhere in its cycle, stretched with %s', algorithm => {
    for (const rate of [.5, .75, 1.25]) for (const degrees of [0, 45, 90]) for (const partials of [undefined, reed]) {
      const source = held(440, degrees, {partials});
      const {rise, fall, swell} = ends(source, timeStretch([source], sr, {algorithm, rate})[0], rate);
      const label = `${rate}x, cut at ${degrees} degrees${partials ? ', odd partials' : ''}`;
      expect.soft(swell, label).toBeLessThan(.3);
      expect.soft(rise, label).toBeLessThan(1);
      expect.soft(fall, label).toBeGreaterThan(-1.5);
    }
  });

  it.each([12, 7, -5])('hold a note that is cut anywhere in its cycle, moved by %i semitones', semitones => {
    for (const degrees of [0, 45, 90]) {
      const source = held(440, degrees);
      const {rise, fall, swell} = ends(source, pitchShift([source], sr, {semitones})[0], 1);
      expect.soft(swell, `${degrees} degrees`).toBeLessThan(.3);
      expect.soft(rise, `${degrees} degrees`).toBeLessThan(1);
      expect.soft(fall, `${degrees} degrees`).toBeGreaterThan(-1.5);
    }
  });

  it('let a note fade out without swelling again', () => {
    for (const rate of [.5, .75]) for (const fade of [.005, .02]) for (const degrees of [0, 90]) {
      const source = held(392, degrees, {fade});
      const [out] = timeStretch([source], sr, {algorithm: 'phase-vocoder', rate});
      expect.soft(ends(source, out, rate).rise, `${rate}x, ${fade * 1000} ms, ${degrees} degrees`).toBeLessThan(1);
    }
  });
});
