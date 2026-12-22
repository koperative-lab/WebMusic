import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {
  computeChromagram, computePeaks, computeSpectrogram, detectAudioKey, detectOnsets,
  extractFeatures, keyFromChroma,
} from '../../src/analyze/api';
import {createAudioAnalysisSession} from '../../src/analyze/headless/session';
import {cMajorArpeggio, clickTrain} from './signals';

const rate = 22050;

describe('multichannel spectral analysis', () => {
  it('keeps opposite polarities and unpaired channels in the chromagram', () => {
    const music = cMajorArpeggio(1, rate), inverted = music.map(x => -x);
    const mono = computeChromagram([music], rate);
    const stereo = computeChromagram([music, inverted], rate);
    const odd = computeChromagram([music, inverted, music], rate);
    for (let i = 0; i < 12; i++) {
      expect(stereo[i] / mono[i]).toBeCloseTo(1, 4);
      expect(odd[i] / mono[i]).toBeCloseTo(1, 4);
    }
    expect(detectAudioKey([music, inverted], rate).tonic).toBe('C');
    expect(detectAudioKey([music, inverted], rate, {channelMode: 'mix'}).confidence).toBe(0);
  });

  it('preserves anti-phase attacks in direct analysis and after a session edit', async () => {
    const a = clickTrain(120, 3, rate), b = a.map(x => -x);
    const settings = {fftSize: 512, hopSize: 128};
    const expected = detectOnsets(a, rate, settings);
    expect(expected.length).toBeGreaterThanOrEqual(5);
    expect(detectOnsets([a, b], rate, settings)).toEqual(expected);
    expect(detectOnsets([a, b], rate, {...settings, channelMode: 'mix'})).toEqual([]);
    const clip = () => createAudioClip({sampleRate: rate, channelData: [a, b]});
    const session = createAudioAnalysisSession(clip(), {
      tasks: ['onsets', 'key'], loudness: {channelWeights: [0, 0]}, ...settings,
    });
    const result = await session.analyze();
    expect(result.onsets).toEqual(expected);
    expect(result.loudness.integratedLufs).toBe(-Infinity);
    expect(result.loudness.truePeakDb).toBeGreaterThanOrEqual(result.loudness.samplePeakDb);
    a.fill(0, rate, rate + 2048);
    b.fill(0, rate, rate + 2048);
    expect((await session.update(clip())).onsets).toEqual(detectOnsets(a, rate, settings));
  });

  it('rejects malformed channel layouts, frame settings and non-finite axes', () => {
    const x = Float32Array.of(.25, -.5);
    for (const channels of [[], [x, x.subarray(1)]]) {
      expect(() => computeChromagram(channels, rate)).toThrow(RangeError);
      expect(() => detectAudioKey(channels, rate)).toThrow(RangeError);
      expect(() => computePeaks(channels, rate)).toThrow(RangeError);
      expect(() => detectOnsets(channels, rate)).toThrow(RangeError);
    }
    for (const value of [NaN, Infinity, 0, -1]) {
      expect(() => computeSpectrogram(x, value)).toThrow(RangeError);
      expect(() => computeSpectrogram(x, rate, {hopSize: value})).toThrow(RangeError);
      expect(() => computeChromagram([x], value)).toThrow(RangeError);
      expect(() => detectOnsets(x, value)).toThrow(RangeError);
    }
    expect(() => keyFromChroma([1])).toThrow(RangeError);
    expect(() => keyFromChroma(new Float64Array(12).fill(NaN))).toThrow(RangeError);
    expect(() => computeSpectrogram(x, rate, {mel: Infinity})).toThrow(RangeError);
    expect(() => computeSpectrogram(x, rate, {maxFrames: NaN})).toThrow(RangeError);
  });

  it('uses both samples at the smallest legal analysis window', () => {
    const x = Float32Array.of(.75, -.25);
    const spec = computeSpectrogram(x, rate, {fftSize: 2});
    expect(spec.magnitudes).toEqual(Float32Array.of(.5, 1));
    const {features} = extractFeatures(x, rate, ['rms', 'buffer'], {bufferSize: 2});
    expect(features.rms[0]).toBeCloseTo(Math.sqrt(.3125));
    expect(features.buffer[0]).toEqual(x);
  });
});

describe('analysis option boundaries', () => {
  it('keeps a finite correlation for large externally supplied chroma values', () => {
    const bins = new Float64Array(12);
    bins[1] = Number.MAX_VALUE;
    bins[4] = Number.MAX_VALUE / 2;
    const result = keyFromChroma(bins);
    expect(result.scores?.every(({score}) => Number.isFinite(score))).toBe(true);
    expect(Number.isFinite(result.confidence)).toBe(true);
  });

  it('validates thresholds, frequency bounds, backend output and multi-channel options', () => {
    const x = new Float32Array(32);
    const invalid = x.slice();
    invalid[8] = NaN;
    expect(() => computeSpectrogram(invalid, rate)).toThrow(RangeError);
    expect(() => detectOnsets(invalid, rate, {fftSize: 16})).toThrow(RangeError);
    expect(() => detectAudioKey([x, invalid], rate)).toThrow(RangeError);
    expect(() => detectOnsets(x, rate, {thresholdFactor: NaN})).toThrow(RangeError);
    expect(() => detectOnsets(x, rate, {windowFrames: Infinity})).toThrow(RangeError);
    expect(() => computeChromagram([x], rate, {minFreq: 500, maxFreq: 100})).toThrow(RangeError);
    expect(() => computeSpectrogram(x, rate, {
      fftSize: 16, backend: {size: 16, forward: () => new Float32Array(8)},
    })).toThrow(RangeError);
    expect(() => detectAudioKey([x], rate, {channelMode: 'mean' as 'mix'})).toThrow(RangeError);
  });
});
