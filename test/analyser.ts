// An AnalyserNode over samples a test gives (DEC-094), with the arithmetic
// the Web Audio specification writes down: a Blackman window, a Fourier sum
// and smoothing over the reads. Its frequency data is the browser's in what a
// broken sample does to it too: the smoothing keeps a NaN or an infinity for
// good, as in Safari and Firefox, so whoever reads that data for a signal that
// may break is found out.
//
// Import it by relative path from a test (`../../../test/analyser`). It is
// test code: no package source imports it and it is never published.
import {vi} from 'vitest';

export interface PcmAnalyserOptions {
  fftSize?: number;
  sampleRate?: number;
  smoothingTimeConstant?: number;
}

/** An analyser that hears `signal`, silence before and after it, up to where `advance` has moved it. */
export function pcmAnalyser(signal: ArrayLike<number>, {fftSize = 64, sampleRate = 48_000, smoothingTimeConstant = 0}: PcmAnalyserOptions = {}) {
  let heard = 0, taken = -1;
  let smoothed = new Float64Array(0);
  const window = (length: number) => Float32Array.from({length}, (_, i) => signal[heard - length + i] ?? 0);
  function spectrum(): Float64Array {
    const size = node.fftSize, tau = node.smoothingTimeConstant;
    if (smoothed.length !== size / 2) { smoothed = new Float64Array(size / 2); taken = -1; }
    if (taken === heard) return smoothed;
    taken = heard;
    const samples = window(size);
    smoothed = smoothed.map((before, bin) => {
      let real = 0, imag = 0;
      for (let i = 0; i < size; i++) {
        const turn = 2 * Math.PI * i / size;
        const sample = samples[i]! * (.42 - .5 * Math.cos(turn) + .08 * Math.cos(2 * turn)) / size;
        real += sample * Math.cos(turn * bin);
        imag += sample * Math.sin(turn * bin);
      }
      return tau * before + (1 - tau) * Math.sqrt(real * real + imag * imag);
    });
    return smoothed;
  }
  const byte = (value: number) => Math.max(0, Math.min(255, Math.floor(value)));
  const node = {
    context: {sampleRate, get currentTime() { return heard / sampleRate; }},
    fftSize, smoothingTimeConstant, minDecibels: -100, maxDecibels: -30,
    get frequencyBinCount() { return node.fftSize / 2; },
    connect: vi.fn(), disconnect: vi.fn(),
    getFloatTimeDomainData: vi.fn((data: Float32Array) => { data.set(window(data.length)); }),
    // A NaN is an end of the scale here, as it is in every browser.
    getByteTimeDomainData: vi.fn((data: Uint8Array) => { data.set(window(data.length).map(value => byte(128 * (1 + value)))); }),
    getFloatFrequencyData: vi.fn((data: Float32Array) => { data.set(Float32Array.from(spectrum(), value => 20 * Math.log10(value))); }),
    getByteFrequencyData: vi.fn((data: Uint8Array) => {
      data.set(Array.from(spectrum(), value => byte(255 * (20 * Math.log10(value) - node.minDecibels) / (node.maxDecibels - node.minDecibels))));
    }),
  };
  return {
    node: node as typeof node & AnalyserNode,
    /** Let the signal play on by `samples`. Reads between two calls are reads at one time. */
    advance(samples: number) { heard += samples; },
  };
}
