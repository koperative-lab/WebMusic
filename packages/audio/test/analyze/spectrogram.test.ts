import {describe, expect, it} from 'vitest';
import {computeSpectrogram, createFftJsBackend} from '../../src/analyze/core/spectrogram';
import {sine, silence} from './signals';

describe('computeSpectrogram', () => {
  it('has the expected bin count and frame timing', () => {
    const sr = 16000;
    const fftSize = 1024;
    const hopSize = 256;
    const channel = sine(440, 1, sr); // 16000 samples
    const spec = computeSpectrogram(channel, sr, {fftSize, hopSize});

    // Linear bins = fftSize / 2 + 1.
    expect(spec.binsPerFrame).toBe(fftSize / 2 + 1);
    expect(spec.frequencies.length).toBe(fftSize / 2 + 1);

    // Frame count = 1 + floor((N - fftSize) / hop).
    const expectedFrames = 1 + Math.floor((16000 - fftSize) / hopSize);
    expect(spec.times.length).toBe(expectedFrames);
    expect(spec.magnitudes.length).toBe(expectedFrames * spec.binsPerFrame);

    // Bin center frequencies are evenly spaced by sr/fftSize.
    expect(spec.frequencies[1] - spec.frequencies[0]).toBeCloseTo(sr / fftSize, 4);
  });

  it('peaks at the bin nearest the tone frequency', () => {
    const sr = 16000;
    const fftSize = 2048;
    const freq = 1000;
    const channel = sine(freq, 0.5, sr, 1.0);
    const spec = computeSpectrogram(channel, sr, {fftSize, hopSize: 512});

    // Examine the middle frame; find its strongest bin.
    const frame = Math.floor(spec.times.length / 2);
    let bestBin = 0;
    let bestMag = -1;
    for (let b = 0; b < spec.binsPerFrame; b++) {
      const mag = spec.magnitudes[frame * spec.binsPerFrame + b];
      if (mag > bestMag) {
        bestMag = mag;
        bestBin = b;
      }
    }
    const expectedBin = Math.round(freq / (sr / fftSize));
    expect(Math.abs(bestBin - expectedBin)).toBeLessThanOrEqual(1);
  });

  it('supports a mel projection with the requested band count', () => {
    const sr = 16000;
    const channel = sine(500, 0.3, sr);
    const spec = computeSpectrogram(channel, sr, {fftSize: 1024, hopSize: 256, mel: 40});
    expect(spec.binsPerFrame).toBe(40);
    expect(spec.frequencies.length).toBe(40);
  });

  it('returns the unscaled half-spectrum including DC and Nyquist without changing the input', () => {
    const backend = createFftJsBackend(16);
    expect(backend.size).toBe(16);
    // A constant, a sine at bin 3, and alternating samples at Nyquist.
    const frame = Float32Array.from({length: 16}, (_, i) =>
      -0.25 + 0.5 * Math.sin(2 * Math.PI * 3 * i / 16) + (i % 2 ? -0.125 : 0.125));
    const original = frame.slice();
    const mags = backend.forward(frame);
    expect(frame).toEqual(original);
    expect(mags.length).toBe(9);
    const expected = [4, 0, 0, 4, 0, 0, 0, 0, 2];
    for (let i = 0; i < mags.length; i++) expect(mags[i]).toBeCloseTo(expected[i], 5);

    // A shorter frame is zero-padded and never inherits prior transform data.
    expect(backend.forward(Float32Array.of(1))).toEqual(new Float32Array(9).fill(1));
    expect(backend.forward(new Float32Array(16))).toEqual(new Float32Array(9));
  });

  it('keeps large spectrogram windows working across the Kernel transform limit', () => {
    const n = 131072;
    const data = Float32Array.from({length: n}, (_, i) =>
      Math.cos(2 * Math.PI * 42031 * i / n) + (i % 2 ? .25 : -.25));
    const backend = createFftJsBackend(n);
    const bins = backend.forward(data);
    expect(bins[42031]).toBeCloseTo(n / 2, 1);
    expect(bins[n / 2]).toBeCloseTo(n / 4, 1);
    expect(bins[42032]).toBeLessThan(.01);
    expect(backend.forward(Float32Array.of(1)).every(magnitude => magnitude === 1)).toBe(true);
  });

  it('requires powers of two only for the default FFT backend', () => {
    expect(() => createFftJsBackend(6)).toThrow(RangeError);
    expect(() => createFftJsBackend(131071)).toThrow(RangeError);
    const spec = computeSpectrogram(new Float32Array(6), 16000, {
      fftSize: 6,
      backend: {size: 6, forward: () => Float32Array.of(1, 2, 3, 4)},
    });
    expect(spec.magnitudes).toEqual(Float32Array.of(1, 2, 3, 4));
  });

  it('returns near-zero magnitudes for silence', () => {
    const spec = computeSpectrogram(silence(0.2, 16000), 16000, {fftSize: 512, hopSize: 256});
    let total = 0;
    for (const m of spec.magnitudes) total += m;
    expect(total).toBeCloseTo(0, 4);
  });

  it('projects fractional mel triangles without losing single-bin and empty bands', () => {
    const sampleRate = 16000, fftSize = 64, mel = 48;
    const input = Float32Array.from({length: 135}, (_, i) => Math.sin(i * 3.1) + .5 * Math.cos(i));
    const linear = computeSpectrogram(input, sampleRate, {fftSize});
    const projected = computeSpectrogram(input, sampleRate, {fftSize, mel});
    const points = [0, ...projected.frequencies, sampleRate / 2];
    for (let frame = 0; frame < linear.times.length; frame++) {
      for (let m = 0; m < mel; m++) {
        const [a, b, c] = points.slice(m, m + 3);
        let sum = 0;
        for (const [k, hz] of linear.frequencies.entries()) {
          const weight = Math.max(0, Math.min((hz - a) / (b - a), (c - hz) / (c - b)));
          sum += linear.magnitudes[frame * linear.binsPerFrame + k] * weight;
        }
        expect(projected.magnitudes[frame * mel + m]).toBeCloseTo(sum, 5);
      }
    }
  });
  it('bounds the frame count with maxFrames by widening the hop, never narrowing it', () => {
    const sr = 16000;
    const channel = silence(10, sr);
    const unbounded = computeSpectrogram(channel, sr, {fftSize: 512});
    expect(unbounded.times.length).toBeGreaterThan(1000);
    for (const maxFrames of [1, 2, 7, 100, 1000]) {
      const spec = computeSpectrogram(channel, sr, {fftSize: 512, maxFrames});
      expect(spec.times.length).toBeLessThanOrEqual(maxFrames);
      expect(spec.times.length).toBeGreaterThanOrEqual(Math.min(maxFrames, Math.floor(maxFrames / 2)));
    }
    // A short signal keeps its own hop.
    const short = computeSpectrogram(silence(0.2, sr), sr, {fftSize: 512, hopSize: 128, maxFrames: 1000});
    expect(short.times.length).toBe(computeSpectrogram(silence(0.2, sr), sr, {fftSize: 512, hopSize: 128}).times.length);
  });
});
