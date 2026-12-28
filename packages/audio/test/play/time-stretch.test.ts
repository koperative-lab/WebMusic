import {describe, expect, it} from 'vitest';
import {AudioDecodeLimitError} from '../../src/io';
import {timeStretch} from '../../src/play';

function tone(hz: number, sampleRate: number, length = sampleRate): Float32Array {
  return Float32Array.from({length}, (_, i) => Math.sin(2 * Math.PI * i * hz / sampleRate));
}

// Locate the actual rising zero crossings. A rate-controlled resampler would
// multiply this frequency by the rate even if its output length were correct.
function frequency(signal: Float32Array, sampleRate: number, from: number, to: number): number {
  let first = -1, last = 0, intervals = 0;
  for (let i = Math.max(1, Math.floor(from * sampleRate)); i < Math.floor(to * sampleRate); i++) {
    if (signal[i - 1] >= 0 || signal[i] < 0) continue;
    last = i - signal[i] / (signal[i] - signal[i - 1]);
    if (first < 0) first = last;
    else intervals++;
  }
  return intervals * sampleRate / (last - first);
}

describe('timeStretch', () => {
  for (const algorithm of ['ola', 'wsola'] as const) {
    it(algorithm + ' returns independent PCM and keeps every sample at unity', () => {
      const a = tone(333, 8000, 1329);
      const [b] = timeStretch([a], 8000, {algorithm, rate: 1});
      expect(b).toEqual(a);
      expect(b.buffer).not.toBe(a.buffer);
    });

    it(algorithm + ' has complementary windows including the edges and fractional final hop', () => {
      const input = new Float32Array(2003).fill(.25);
      const silence = new Float32Array(input.length);
      for (const rate of [.5, 1.35, 2]) {
        const [a, b] = timeStretch([input, silence], 48000, {algorithm, rate});
        expect(a).toHaveLength(Math.round(input.length / rate));
        expect(a.every(x => x === .25)).toBe(true);
        expect(b.every(x => x === 0)).toBe(true);
      }
    });

    it(algorithm + ' keeps the start and end of a non-periodic clip', () => {
      const input = new Float32Array(44119);
      input[0] = .875;
      input[input.length - 1] = -.625;
      const [out] = timeStretch([input], 44100, {algorithm, rate: 1.6});
      expect(out[0]).toBe(.875);
      expect(out[out.length - 1]).toBe(-.625);
    });
  }

  it.each([[44100, .75, 440], [48000, 1.5, 440], [8000, 2, 233], [48000, .5, 110], [48000, .75, 30], [48000, 1.25, 33]])(
    'WSOLA at %i Hz and %f× preserves a %i Hz tone and stereo phase',
    (sampleRate, rate, hz) => {
      const left = tone(hz, sampleRate);
      const right = left.map(x => -x);
      const [a, b] = timeStretch([left, right], sampleRate, {rate});
      expect(a.length).toBe(Math.round(left.length / rate));
      expect(a.every((x, i) => x === -b[i])).toBe(true);
      expect(Math.abs(frequency(a, sampleRate, .06, a.length / sampleRate - .06) - hz)).toBeLessThan(.6);
      const rms = Math.sqrt(a.reduce((sum, x) => sum + x * x, 0) / a.length);
      expect(rms).toBeGreaterThan(.67);
      expect(rms).toBeLessThan(.74);
      expect(left).toEqual(tone(hz, sampleRate));
    },
  );

  it('integrates rates in input frames without restarting or transposing the tone', () => {
    const sr = 24000;
    const samples = tone(440, sr, sr * 2);
    const rate = [{frame: 0, rate: 2}, {frame: sr, rate: .5}];
    const [out] = timeStretch([samples], sr, {rate});
    expect(out.length).toBe(sr * 2.5);
    for (const [start, end] of [[.06, .45], [.4, .62], [.6, 2.4]]) {
      expect(Math.abs(frequency(out, sr, start, end) - 440)).toBeLessThan(.7);
    }
    const maxJump = out.slice(1, -sr * .05).reduce((max, x, i) => Math.max(max, Math.abs(out[i] - x)), 0);
    expect(maxJump).toBeLessThan(.14);
  });

  it('follows source time through many changes without rounding each segment', () => {
    const sr = 8000;
    const a = new Float32Array(sr * 3);
    a.fill(.5, sr, sr * 2);
    const rate = Array.from({length: 2400}, (_, i) => ({frame: i * 10, rate: i < 800 ? 1.5 : .75}));
    const [out] = timeStretch([a], sr, {rate});
    expect(out.length).toBe(Math.round(sr / 1.5 + sr * 2 / .75));
    expect(Math.abs(out.findIndex(x => x >= .25) - sr / 1.5)).toBeLessThan(.04 * sr);
    expect(Math.abs(out.lastIndexOf(.5) - sr * 2)).toBeLessThan(.04 * sr);
  });

  it('treats redundant rate markers exactly like a single speed', () => {
    const a = tone(400, 8000, 9);
    const rate = Array.from(a, (_, frame) => ({frame, rate: 1.2}));
    // Nine frames / 1.2 = 7.5. Summing nine rounded floating-point
    // intervals can land just below the half-frame boundary.
    const constant = timeStretch([a], 8000, {rate: 1.2});
    expect(constant[0]).toHaveLength(8);
    expect(timeStretch([a], 8000, {rate})).toEqual(constant);
  });

  it('handles empty, one-frame and sub-window material', () => {
    for (const n of [0, 1, 2, 3, 7, 19, 300]) {
      const data = new Float32Array(n).fill(.125);
      for (const rate of [1 / 3, 2]) {
        const [out] = timeStretch([data], 44100, {rate});
        expect(out).toHaveLength(Math.round(n / rate));
        expect(out.every(x => x === .125)).toBe(true);
      }
    }
  });

  it('rejects ambiguous time maps and invalid PCM before rendering', () => {
    const a = new Float32Array(8);
    for (const rate of [0, -1, NaN, Infinity, [], [{frame: 1, rate: 1}],
      ...[0, -.5, .5, 8, NaN].map(frame => [{frame: 0, rate: 1}, {frame, rate: 2}])]) {
      expect(() => timeStretch([a], 8000, {rate})).toThrow(RangeError);
    }
    expect(() => timeStretch([], 8000, {rate: 1})).toThrow();
    expect(() => timeStretch([a, a.subarray(1)], 8000, {rate: 1})).toThrow();
    expect(() => timeStretch([a], 0, {rate: 1})).toThrow(RangeError);
    expect(() => timeStretch([a], 8000, {rate: 1, algorithm: 'invalid' as 'ola'})).toThrow();
  });

  it('names the rate when it is missing or neither a number nor a list of points', () => {
    const a = tone(333, 8000, 100);
    // Plain JavaScript passes the string of a range input, misspells the
    // option or forgets the list around a single point.
    for (const options of [undefined, {}, {speed: 2}, {rate: null}, {rate: '2'}, {rate: {frame: 0, rate: 2}}]) {
      const render = () => timeStretch([a], 8000, options as unknown as {rate: number});
      expect(render).toThrow(RangeError);
      expect(render).toThrow(/rate must be a number or a list of {frame, rate} points/);
    }
    // A list keeps the errors that name what is wrong with its points.
    expect(() => timeStretch([a], 8000, {rate: []})).toThrow(/start at input frame zero/);
    expect(() => timeStretch([a], 8000, {rate: [{frame: 0, rate: '2' as unknown as number}]})).toThrow(/rate must be finite and positive/);
  });

  it('checks the expanded output size before allocating channel buffers', () => {
    const a = new Float32Array(8);
    expect(() => timeStretch([a], 8000, {rate: .5, maxDecodedFrames: 15})).toThrow(/maxDecodedFrames/);
    expect(() => timeStretch([a], 8000, {rate: .5, maxDecodedFrames: 15})).toThrow(AudioDecodeLimitError);
    expect(() => timeStretch([a, a], 8000, {rate: .5, maxDecodedBytes: 127})).toThrow(/maxDecodedBytes/);
    expect(() => timeStretch([a], 8000, {rate: 1e-30})).toThrow();
  });

  it.each(['ola', 'wsola', 'phase-vocoder', 'hybrid'] as const)('reads a broken sample as silence, and leaves the input alone (%s)', algorithm => {
    const clean = tone(333, 8000).map(x => x * .3), broken = clean.slice();
    clean.set([0, 0, 0], 4000);
    broken.set([NaN, Infinity, 1e30], 4000);
    const before = broken.slice();
    for (const rate of [1, 1.25]) expect(timeStretch([broken], 8000, {rate, algorithm})).toEqual(timeStretch([clean], 8000, {rate, algorithm}));
    expect(broken).toEqual(before);
  });
});
