import {describe, expect, it} from 'vitest';
import {createTempoCalibration} from '../../src/analyze/core/tempo-calibration';

// Simulate a speaker/microphone path. Generate the reference separately so
// that even a zero-latency return can be supplied in the current block.
function measure(rate: number, block: number, mic: (read: (delay: number) => number, t: number) => number) {
  const speaker = createTempoCalibration(rate), listen = createTempoCalibration(rate);
  const history = new Float32Array(rate * 4 + block);
  const output = new Float32Array(block), input = new Float32Array(block);
  let frame = 0;
  const read = (delay: number) => history[frame - Math.round(rate * delay)] ?? 0;
  while (frame < rate * 4) {
    speaker([input.fill(0)], output);
    history.set(output, frame);
    for (let j = 0; j < block; j++, frame++) input[j] = mic(read, frame / rate);
    const result = listen([input], output);
    if (result) return result;
  }
  throw new Error('The probe sequence did not terminate.');
}

describe('matched-filter round-trip estimate', () => {
  it.each([
    [8000, 73, 0], [16000, 64, .5], [44100, 128, .02731], [48000, 257, .14567],
    [96000, 192, .30528], [192000, 512, .49712],
  ])('measures inverted, attenuated returns at %i Hz in %i-sample blocks', (rate, block, delay) => {
    const result = measure(rate, block, read => -.009 * read(delay));
    if ('error' in result) throw new Error(result.error);
    expect(Math.abs(result.roundTripSeconds - delay)).toBeLessThan(.00015);
    expect(result.measurements).toBe(5);
    expect(result.confidence).toBeGreaterThan(.7);
    expect(result.confidence).toBeLessThanOrEqual(1);
  });

  it('prefers a direct return to a stronger reflection with broadband noise and filtering', () => {
    let seed = 77;
    const result = measure(48000, 128, read => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return .015 * (read(.085) + .4 * read(.08504) + 1.5 * read(.091)) + .001 * (seed / 2 ** 32 - .5);
    });
    if ('error' in result) throw new Error(result.error);
    expect(result.roundTripSeconds).toBeCloseTo(.085, 3);
  });

  it('rejects an outlier and a missing response while tolerating small changes in delay', () => {
    const result = measure(44100, 127, (read, t) => {
      if (t < .55) return 0;
      return read(t < 1.18 ? .31 : t < 1.8 ? .097 : t < 2.45 ? .099 : .098);
    });
    if ('error' in result) throw new Error(result.error);
    expect(result.measurements).toBe(3);
    expect(result.roundTripSeconds).toBeCloseTo(.098, 3);
    expect(result.confidence).toBeLessThanOrEqual(.6);
  });

  it('rejects silence, unrelated audio, unstable returns and echoes beyond the search span', () => {
    let seed = 0;
    expect(measure(48000, 128, () => 0)).toHaveProperty('error');
    expect(measure(8000, 32, (_, t) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return .3 * Math.sin(2 * Math.PI * 1520 * t) + seed / 2 ** 32 - .5;
    })).toHaveProperty('error');
    expect(measure(44100, 128, (read, t) => read(t < 1.2 ? .05 : t < 2.46 ? .08 : .11))).toHaveProperty('error');
    expect(measure(48000, 128, read => read(.8))).toHaveProperty('error');
  });
});
