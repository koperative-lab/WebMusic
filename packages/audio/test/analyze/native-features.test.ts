import {describe, expect, it} from 'vitest';
import {
  AUDIO_FEATURE_NAMES, DEFAULT_FEATURES, extractFeatures, type AudioFeatureFrames, type AudioFeatureName,
} from '../../src/analyze';
import {sine, whiteNoise} from './signals';

function vector(result: AudioFeatureFrames, name: string, index = 0): Float32Array {
  const rows = result.features[name];
  if (!Array.isArray(rows)) throw new Error(`Expected a vector series for ${name}`);
  expect(rows).toHaveLength(result.times.length);
  expect(rows[index]).toBeInstanceOf(Float32Array);
  return rows[index];
}

describe('native feature framing', () => {
  it('keeps the default identifiers and centres complete windows at their nominal sample times', () => {
    const samples = whiteNoise(1337 / 16000, 16000);
    const input = samples.slice();
    const defaults = extractFeatures(samples, 16000);
    expect(DEFAULT_FEATURES).toEqual(['rms', 'spectralCentroid', 'spectralRolloff', 'spectralFlatness', 'zcr', 'mfcc']);
    expect(defaults.featureNames).toEqual(DEFAULT_FEATURES);
    expect(defaults.times).toEqual(Float32Array.of(256 / 16000, 768 / 16000));
    expect(extractFeatures(samples, 16000, [])).toEqual(defaults);

    const overlapping = extractFeatures(samples, 16000, ['energy', 'rms'], {bufferSize: 512, hopSize: 203});
    expect(overlapping.times).toEqual(Float32Array.from([256, 459, 662, 865, 1068], n => n / 16000));
    expect(overlapping.features.rms).toBeInstanceOf(Float32Array);
    expect(overlapping.features.rms).toHaveLength(5);
    const thirdWindow = extractFeatures(samples.slice(406, 918), 16000, ['energy']);
    expect(overlapping.features.energy[2]).toBe(thirdWindow.features.energy[0]);
    expect(samples).toEqual(input);
  });

  it('zero-pads short input once and applies a symmetric Hann to time-domain measurements', () => {
    const samples = Float32Array.of(1, 1, -1, -1, 1);
    const result = extractFeatures(samples, 8000, ['buffer', 'energy', 'rms', 'zcr'], {bufferSize: 8});
    expect(result.times).toEqual(Float32Array.of(4 / 8000));
    const expected = [0, .1882551, -.6112605, -.9504844, .9504844, 0, 0, 0];
    const windowed = vector(result, 'buffer');
    expect(windowed).toHaveLength(8);
    expected.forEach((x, i) => expect(windowed[i]).toBeCloseTo(x, 6));
    const energy = expected.reduce((sum, x) => sum + x * x, 0);
    expect(result.features.energy[0]).toBeCloseTo(energy, 5);
    expect(result.features.rms[0]).toBeCloseTo(Math.sqrt(energy / 8), 6);
    expect(result.features.zcr[0]).toBe(2);
  });

  it('does not share returned vector storage with later frames or extractions', () => {
    const samples = whiteNoise(1024 / 16000, 16000);
    const names = ['mfcc', 'amplitudeSpectrum'];
    const first = extractFeatures(samples, 16000, names);
    const second = extractFeatures(samples, 16000, names);
    for (const name of names) {
      const original = vector(first, name);
      const copy = original.slice();
      vector(first, name, 1).fill(0);
      vector(second, name).fill(0);
      expect(original).toEqual(copy);
    }
  });

  it('substitutes zero for each corrupt sample without discarding the rest of the frame', () => {
    const source = Float32Array.of(0, NaN, 1, Infinity, -1, -Infinity, .5, 0);
    const cleaned = Float32Array.of(0, 0, 1, 0, -1, 0, .5, 0);
    const names = ['rms', 'energy', 'zcr', 'amplitudeSpectrum'];
    const measure = (samples: Float32Array) => extractFeatures(samples, 16000, names, {bufferSize: 8});
    expect(measure(source)).toEqual(measure(cleaned));
    expect(source[1]).toBeNaN();
  });

  it('publishes all supported feature names and computes each independently of request order', () => {
    const names: AudioFeatureName[] = [
      'rms', 'zcr', 'energy', 'spectralCentroid', 'spectralSpread', 'spectralFlatness', 'spectralCrest',
      'spectralKurtosis', 'spectralSkewness', 'spectralSlope', 'spectralRolloff', 'spectralFlux',
      'loudness', 'perceptualSharpness', 'perceptualSpread',
      'chroma', 'mfcc', 'melBands', 'buffer', 'amplitudeSpectrum', 'complexSpectrum', 'powerSpectrum',
    ];
    expect([...AUDIO_FEATURE_NAMES].sort()).toEqual([...names].sort());
    const signal = whiteNoise(1024 / 44100, 44100);
    const result = extractFeatures(signal, 44100, [...names, 'rms', 'mfcc']);
    expect(result.featureNames).toEqual(names);
    for (const name of names) {
      const single = extractFeatures(signal, 44100, [name]);
      expect(single.features[name], name).toEqual(result.features[name]);
    }
  });

  it.each([2, 512])('returns a single all-zero frame on empty input at size %i', bufferSize => {
    const result = extractFeatures(new Float32Array(), 48000, AUDIO_FEATURE_NAMES, {bufferSize});
    expect(result.times).toEqual(Float32Array.of(bufferSize / 96000));
    for (const name of AUDIO_FEATURE_NAMES) {
      const data = result.features[name];
      const values = Array.isArray(data) ? vector(result, name) : data;
      expect(values.length, name).toBeGreaterThan(0);
      expect(values.every(x => x === 0), name).toBe(true);
    }
  });

  it('rejects invalid settings and unknown identifiers, including inherited names', () => {
    const input = new Float32Array(128);
    for (const name of ['not-a-feature', 'constructor', '__proto__']) {
      expect(() => extractFeatures(input, 48000, [name])).toThrow(RangeError);
    }
    for (const sampleRate of [0, -1, NaN, Infinity]) {
      expect(() => extractFeatures(input, sampleRate)).toThrow(RangeError);
    }
    for (const options of [
      {bufferSize: 1}, {bufferSize: 63}, {bufferSize: 131072}, {bufferSize: 64.5},
      {hopSize: 0}, {hopSize: .5}, {hopSize: Infinity}, {hopSize: NaN},
    ]) {
      expect(() => extractFeatures(input, 48000, ['rms'], options)).toThrow(RangeError);
    }
  });
});

describe('native spectral features', () => {
  it('reports unscaled FFT magnitudes, squared power and a centroid in bin units', () => {
    const signal = sine(512, 512 / 16384, 16384);
    const result = extractFeatures(signal, 16384, [
      'amplitudeSpectrum', 'powerSpectrum', 'spectralCentroid', 'spectralRolloff',
    ]);
    const amplitude = vector(result, 'amplitudeSpectrum');
    const power = vector(result, 'powerSpectrum');
    expect(amplitude).toHaveLength(256);
    expect(power).toHaveLength(256);
    expect(amplitude.indexOf(Math.max(...amplitude))).toBe(16);
    expect(amplitude[16]).toBeCloseTo(127.75, 2);
    for (const bin of [15, 16, 17]) expect(power[bin]).toBeCloseTo(amplitude[bin] ** 2, 2);
    expect(result.features.spectralCentroid[0]).toBeCloseTo(16, 2);
    expect(result.features.spectralRolloff[0]).toBeCloseTo(17 * 8192 / 255, 3);
  });

  it('includes DC at the largest supported FFT size', () => {
    const bufferSize = 65536;
    const dc = new Float32Array(bufferSize).fill(1);
    const result = extractFeatures(dc, 48000, ['amplitudeSpectrum'], {bufferSize});
    const amplitude = vector(result, 'amplitudeSpectrum');
    expect(amplitude).toHaveLength(bufferSize / 2);
    // Sum of the symmetric Hann coefficients applied to the constant frame.
    expect(amplitude[0]).toBeCloseTo((bufferSize - 1) / 2, 2);
  });

  it('interleaves every complex bin with the forward transform phase', () => {
    // A pulse at N/4 has phase -pi*k/2. Both mirrored and DC/Nyquist bins
    // are present in the full transform, regardless of the magnitude output.
    const impulse = new Float32Array(8);
    impulse[2] = 1;
    const result = extractFeatures(impulse, 16000, ['complexSpectrum'], {bufferSize: 8});
    const complex = vector(result, 'complexSpectrum');
    expect(complex).toHaveLength(16);
    for (let k = 0; k < 8; k++) {
      expect(complex[2 * k]).toBeCloseTo(.6112605 * Math.cos(-Math.PI * k / 2), 6);
      expect(complex[2 * k + 1]).toBeCloseTo(.6112605 * Math.sin(-Math.PI * k / 2), 6);
    }
  });

  it('measures a flat spectrum for a single impulse', () => {
    const impulse = new Float32Array(512);
    impulse[256] = 1;
    const {features} = extractFeatures(impulse, 44100, [
      'spectralCentroid', 'spectralSpread', 'spectralFlatness', 'spectralCrest', 'spectralSkewness',
      'spectralKurtosis', 'spectralSlope',
    ]);
    expect(features.spectralCentroid[0]).toBeCloseTo(127.5, 4);
    expect(features.spectralSpread[0]).toBeCloseTo(Math.sqrt((256 ** 2 - 1) / 12), 4);
    expect(features.spectralFlatness[0]).toBeCloseTo(1, 5);
    expect(features.spectralCrest[0]).toBeCloseTo(1, 5);
    expect(features.spectralSkewness[0]).toBeCloseTo(0, 5);
    // Standardized fourth central moment of a discrete uniform distribution.
    expect(features.spectralKurtosis[0]).toBeCloseTo(.6 * (3 * 256 ** 2 - 7) / (256 ** 2 - 1), 5);
    expect(features.spectralSlope[0]).toBeCloseTo(0, 6);
  });

  it('compares successive spectra for flux, with no history between calls', () => {
    const signal = new Float32Array(512 * 4);
    signal[512 + 256] = signal[1024 + 256] = 1;
    const {spectralFlux} = extractFeatures(signal, 44100, ['spectralFlux']).features;
    expect(spectralFlux[0]).toBe(0);
    expect(spectralFlux[1]).toBeCloseTo(256 * Math.sin(Math.PI * 256 / 511) ** 2, 3);
    expect(spectralFlux[2]).toBe(0);
    expect(spectralFlux[3]).toBe(0);
    expect(extractFeatures(signal.slice(512), 44100, ['spectralFlux']).features.spectralFlux[0]).toBe(0);
  });
});

describe('native perceptual features', () => {
  it('includes the last magnitude bin in the highest Bark band, excluding Nyquist', () => {
    // The first window cancels DC. The second has equal DC and top-bin
    // magnitudes, so exactly half its loudness lies outside the strongest band.
    const samples = Float32Array.of(0, 1, -1, 0, 0, 1, 0, 0);
    const result = extractFeatures(samples, 16000, [
      'amplitudeSpectrum', 'loudness', 'perceptualSpread', 'perceptualSharpness',
    ], {bufferSize: 4});
    const {loudness, perceptualSpread, perceptualSharpness} = result.features;
    expect(vector(result, 'amplitudeSpectrum')).toEqual(Float32Array.of(0, .75 * Math.SQRT2));
    expect(loudness[0]).toBeCloseTo((.75 * Math.SQRT2) ** .23, 6);
    expect(perceptualSpread[0]).toBe(0);
    expect(perceptualSharpness[0]).toBeCloseTo(.11 * 24 * .066 * Math.exp(.171 * 24), 5);
    expect(loudness[1]).toBeCloseTo(2 * .75 ** .23, 6);
    expect(perceptualSpread[1]).toBeCloseTo(.25, 6);
  });

  it('retains the reference log-mel bands and cepstrum on a seeded broadband frame', () => {
    const samples = whiteNoise(512 / 44100, 44100, .25);
    const result = extractFeatures(samples, 44100, [
      'mfcc', 'melBands', 'loudness', 'perceptualSharpness', 'perceptualSpread',
    ]);
    const bands = vector(result, 'melBands');
    const mfcc = vector(result, 'mfcc');
    expect(bands).toHaveLength(26);
    expect(mfcc).toHaveLength(13);
    // Independent reference values from the previous 512-sample analyzer.
    expect(bands[0]).toBeCloseTo(.82185, 4);
    expect(bands[15]).toBeCloseTo(3.96544, 4);
    expect(bands[25]).toBeCloseTo(4.68586, 4);
    expect(mfcc[0]).toBeCloseTo(159.034, 3);
    expect(mfcc[1]).toBeCloseTo(-41.85081, 3);
    expect(mfcc[12]).toBeCloseTo(-3.87577, 3);
    // Direct DFT reference with all 256 magnitude bins grouped by Bark band.
    expect(result.features.loudness[0]).toBeCloseTo(39.70019, 3);
    expect(result.features.perceptualSpread[0]).toBeCloseTo(.84258, 4);
    const bass = extractFeatures(sine(120, 512 / 44100, 44100), 44100, ['perceptualSharpness']);
    expect(result.features.perceptualSharpness[0]).toBeGreaterThan(bass.features.perceptualSharpness[0] as number);
  });

  it('maps A across octaves and rebuilds frequency-dependent bands when the rate changes', () => {
    const samples = sine(440, 4096 / 44100, 44100);
    const measure = (rate: number) => extractFeatures(samples, rate, ['chroma', 'melBands'], {bufferSize: 4096});
    const original = measure(44100);
    const peak = (frame: Float32Array) => frame.indexOf(Math.max(...frame));
    const chroma = vector(original, 'chroma');
    expect(chroma).toHaveLength(12);
    expect(chroma[9]).toBeCloseTo(1, 5);
    // Reading identical samples at 1.5x gives 660 Hz (E), at 2x gives A again.
    const fifth = measure(66150);
    expect(peak(vector(fifth, 'chroma'))).toBe(4);
    expect(peak(vector(measure(88200), 'chroma'))).toBe(9);
    expect(peak(vector(fifth, 'melBands'))).toBeGreaterThan(peak(vector(original, 'melBands')));
    expect(measure(44100)).toEqual(original);
  });
});
