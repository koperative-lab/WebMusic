import {describe, expect, it, vi} from 'vitest';
import type {AudioAnalysisTask} from '../../src/analyze/api';
import {measureLoudness} from '../../src/analyze/core/loudness';
import {truePeak} from '../../src/analyze/core/true-peak';
import {acquireAudioAnalysis, createAudioAnalysisSession} from '../../src/analyze/headless';
import {applyBiquad, createAudioClip, kWeightingFilters} from '../../src/core';
import {sine, silence, whiteNoise} from './signals';

vi.mock('../../src/analyze/core/true-peak', async original => {
  const {truePeak} = await original<typeof import('../../src/analyze/core/true-peak')>();
  return {truePeak: vi.fn(truePeak)};
});

describe('measureLoudness', () => {
  it('rejects unequal channel lengths and invalid sample rates before filtering', () => {
    const channel = new Float32Array(48000);
    expect(() => measureLoudness([channel, channel.subarray(1)], 48000)).toThrow(RangeError);
    for (const rate of [0, -1, NaN, Infinity]) expect(() => measureLoudness([channel], rate)).toThrow(RangeError);
  });

  it.each([22053, 44100, 48000])('matches direct overlapping K-weighted windows at %i Hz', rate => {
    const signal = sine(997, 1.9, rate, .125);
    signal.fill(0, Math.floor(rate / 2), rate);
    const [a, b] = kWeightingFilters(rate);
    const filtered = applyBiquad(applyBiquad(signal, a), b);
    const result = measureLoudness([signal, signal], rate);
    const block = Math.round(rate * .4), hop = Math.round(rate * .1);
    const expected: number[] = [];
    for (let start = 0; start + block <= signal.length; start += hop) {
      let power = 0;
      for (let i = start; i < start + block; i++) power += filtered[i] ** 2;
      expected.push(-.691 + 10 * Math.log10(2 * power / block));
    }
    expect(result.momentary).toEqual(Float32Array.from(expected));
    const mono = measureLoudness([signal], rate);
    expect(result.integratedLufs - mono.integratedLufs).toBeCloseTo(10 * Math.log10(2), 6);
  });

  it('measures a full-scale sine near 0 dBFS peak with the expected RMS', () => {
    const sr = 48000;
    const channel = sine(1000, 2, sr, 1.0);
    const {rms, truePeakDb, integratedLufs} = measureLoudness([channel], sr);

    // A unit sine has RMS = 1/sqrt(2) ≈ 0.707.
    expect(rms).toBeCloseTo(Math.SQRT1_2, 2);
    // Peak ~ 0 dBFS (just under, due to sampling).
    expect(truePeakDb).toBeGreaterThan(-0.2);
    expect(truePeakDb).toBeLessThanOrEqual(0.01);
    // A 0 dBFS 1 kHz sine sits around −3 LUFS (K-weighting boosts ~+0 at 1 kHz,
    // and LUFS of an RMS-0.707 signal ≈ -3.0). Allow a wide tolerance.
    expect(integratedLufs).toBeGreaterThan(-6);
    expect(integratedLufs).toBeLessThan(0);
  });

  it('reports silence as -Infinity loudness and zero RMS', () => {
    const {rms, truePeakDb, integratedLufs} = measureLoudness([silence(1, 48000)], 48000);
    expect(rms).toBe(0);
    expect(truePeakDb).toBe(-Infinity);
    expect(integratedLufs).toBe(-Infinity);
  });

  it('orders loud vs quiet signals correctly (monotonic in level)', () => {
    const sr = 48000;
    const loud = measureLoudness([sine(1000, 1, sr, 1.0)], sr).integratedLufs;
    const quiet = measureLoudness([sine(1000, 1, sr, 0.1)], sr).integratedLufs;
    // 20 dB lower amplitude → ~20 LU quieter.
    expect(loud).toBeGreaterThan(quiet);
    expect(loud - quiet).toBeGreaterThan(15);
    expect(loud - quiet).toBeLessThan(25);
  });

  it('reads short-term loudness over 3 s windows, one value per 100 ms', () => {
    const sr = 48000;
    // Five seconds at one level, then five 20 dB lower.
    const channel = sine(1000, 10, sr, 0.5);
    for (let index = 5 * sr; index < channel.length; index++) channel[index] *= 0.1;
    const {shortTerm, momentary, integratedLufs} = measureLoudness([channel, channel], sr);
    // Windows of 3 s that fit in 10 s, every 0.1 s: 71.
    expect(shortTerm!.length).toBe(71);
    expect(shortTerm!.length).toBeLessThan(momentary!.length);
    const loud = shortTerm![0]!;
    const quiet = shortTerm![70]!;
    // A steady stretch reads as its momentary loudness does.
    expect(loud).toBeCloseTo(momentary![0]!, 1);
    expect(loud - quiet).toBeCloseTo(20, 1);
    // A window straddling the step lies between the two, and the curve only falls.
    expect(shortTerm![35]!).toBeLessThan(loud - 1);
    expect(shortTerm![35]!).toBeGreaterThan(quiet + 1);
    for (let index = 1; index < shortTerm!.length; index++) expect(shortTerm![index]!).toBeLessThanOrEqual(shortTerm![index - 1]! + 1e-3);
    expect(integratedLufs).toBeLessThanOrEqual(loud + 0.5);
  });

  it('gives a recording shorter than 3 s one short-term value, and silence none above minus infinity', () => {
    const sr = 48000;
    const brief = measureLoudness([sine(1000, 1, sr, 0.5)], sr);
    expect(brief.shortTerm!.length).toBe(1);
    expect(brief.shortTerm![0]!).toBeCloseTo(brief.momentary![0]!, 1);
    expect(Array.from(measureLoudness([silence(4, sr)], sr).shortTerm!).every((value) => value === -Infinity)).toBe(true);
    expect(measureLoudness([], sr).shortTerm!.length).toBe(0);
  });

  it('produces a finite, sane LUFS for white noise', () => {
    const sr = 48000;
    const {integratedLufs, rms} = measureLoudness([whiteNoise(1, sr, 0.5)], sr);
    expect(Number.isFinite(integratedLufs)).toBe(true);
    expect(rms).toBeGreaterThan(0);
    expect(integratedLufs).toBeLessThan(0);
  });
});

describe('intersample peaks and channel layouts', () => {
  it.each([44100, 48000, 96000, 192000])('finds peaks above full scale on a quarter-rate tone at %i Hz', rate => {
    const pcm = Float32Array.from({length: 2048}, (_, i) =>
      1.2 * Math.sin(Math.PI / 2 * (i + .5)) * Math.min(1, i / 128, (2047 - i) / 128));
    const {samplePeakDb, truePeakDb} = measureLoudness([pcm], rate);
    expect(samplePeakDb).toBeCloseTo(20 * Math.log10(1.2 / Math.SQRT2), 5);
    expect(truePeakDb).toBeCloseTo(20 * Math.log10(1.2), 1);
  });

  it('resolves quarter-sample and three-quarter-sample peaks beyond the first channel', () => {
    for (const offset of [.25, .75]) {
      const tone = Float32Array.from({length: 4096}, (_, i) =>
        .7 * Math.cos(Math.PI / 2 * (i - offset)) * Math.min(1, i / 256, (4095 - i) / 256));
      const levels = measureLoudness([new Float32Array(tone.length), tone], 48000);
      expect(levels.truePeakDb - levels.samplePeakDb).toBeGreaterThan(.6);
      expect(levels.truePeakDb).toBeCloseTo(20 * Math.log10(.7), 1);
    }
  });

  it('are searched for only where loudness is asked for, and every other level is there without them', async () => {
    // Steady and loud, as a limited master is: every block has to be interpolated.
    const pcm = Float32Array.from({length: 24000}, (_, i) => .9 * Math.sin(Math.PI / 2 * (i + .5)));
    const clip = () => createAudioClip({sampleRate: 48000, channelData: [pcm, pcm]});
    const measured = measureLoudness([pcm, pcm], 48000);
    expect(measured.truePeakDb - measured.samplePeakDb).toBeGreaterThan(2.5);
    for (const tasks of [undefined, ['loudness'], ['peaks', 'loudness']] satisfies (AudioAnalysisTask[] | undefined)[]) {
      expect((await createAudioAnalysisSession(clip(), {tasks}).analyze()).loudness).toEqual(measured);
    }
    vi.mocked(truePeak).mockClear();
    for (const tasks of [[], ['peaks'], ['stereo'], ['onsets', 'key']] satisfies AudioAnalysisTask[][]) {
      const session = createAudioAnalysisSession(clip(), {tasks});
      const edited = createAudioClip({sampleRate: 48000, channelData: [pcm.slice(100), pcm.slice(100)]});
      for (const {loudness} of [await session.analyze(), await session.update(edited)]) {
        expect(loudness.truePeakDb, String(tasks)).toBeNaN();
        expect(loudness.integratedLufs).toBeCloseTo(measured.integratedLufs, 2);
        expect(loudness.samplePeakDb).toBe(measured.samplePeakDb);
      }
      expect({...(await session.analyze()).loudness, truePeakDb: 0}).toEqual({...measureLoudness([pcm.slice(100), pcm.slice(100)], 48000), truePeakDb: 0});
      vi.mocked(truePeak).mockClear();
    }
    // The requests of one task share an analysis: the peak is there when one of them asks for it.
    const only = acquireAudioAnalysis(clip(), ['peaks']);
    expect((await only.ready).loudness.truePeakDb).toBeNaN();
    expect(truePeak).not.toHaveBeenCalled();
    only.release();
    const shared = clip(), peaks = acquireAudioAnalysis(shared, ['peaks']), loudness = acquireAudioAnalysis(shared, ['loudness']);
    expect((await peaks.ready).loudness.truePeakDb).toBe(measured.truePeakDb);
    expect((await loudness.ready).loudness).toEqual(measured);
    peaks.release();
    loudness.release();
  });

  it('checks boundary intervals and excludes samples outside a typed array view', () => {
    const pair = Float32Array.of(20, .9, .9, 20).subarray(1, 3);
    const reading = measureLoudness([pair], 48000);
    expect(reading.truePeakDb).toBeGreaterThan(1);
    expect(reading.truePeakDb).toBeLessThan(1.3);
    for (const index of [0, 63, 127, 4799, 8191, 9998]) {
      const pcm = new Float32Array(10000);
      pcm.set(pair, index);
      expect(measureLoudness([pcm], 48000).truePeakDb).toBeCloseTo(reading.truePeakDb, 6);
    }
    const single = measureLoudness([Float32Array.of(-1)], 48000);
    expect(single.truePeakDb).toBe(0);
    expect(single.samplePeakDb).toBe(0);
    for (const channels of [[], [new Float32Array(0)]]) {
      expect(measureLoudness(channels, 48000)).toEqual({
        rms: 0, samplePeakDb: -Infinity, truePeakDb: -Infinity, integratedLufs: -Infinity,
        momentary: new Float32Array(0), shortTerm: new Float32Array(0),
      });
    }
  });

  it('keeps LFE energy in both peaks and RMS, excluding it only from 5.1 and 7.1 loudness', () => {
    const s = sine(80, .5, 48000, .8), z = new Float32Array(s.length);
    const mono = measureLoudness([s], 48000);
    for (const n of [6, 8]) {
      const channels = Array<Float32Array>(n).fill(z);
      channels[3] = s;
      const lfe = measureLoudness(channels, 48000);
      expect(lfe.integratedLufs).toBe(-Infinity);
      expect(lfe.momentary?.every(v => v === -Infinity)).toBe(true);
      expect(lfe.shortTerm?.every(v => v === -Infinity)).toBe(true);
      expect(lfe.samplePeakDb).toBe(mono.samplePeakDb);
      expect(lfe.truePeakDb).toBe(mono.truePeakDb);
      expect(lfe.rms).toBeCloseTo(mono.rms / Math.sqrt(n), 6);
      const weights = Array<number>(n).fill(1);
      expect(measureLoudness(channels, 48000, {channelWeights: weights}).integratedLufs).toBe(mono.integratedLufs);
    }
    const rear = measureLoudness([z, z, z, z, s, z, z, z], 48000);
    expect(rear.integratedLufs).toBe(mono.integratedLufs);
    for (const channels of [[z, z, s, z], [z, z, z, z, s], [z, z, z, z, z, s], [z, z, z, z, z, z, z, s]]) {
      const surround = measureLoudness(channels, 48000);
      expect(surround.integratedLufs - mono.integratedLufs).toBeCloseTo(10 * Math.log10(1.41), 6);
    }
  });

  it('rejects unsupported K-weighting rates and malformed weights', () => {
    const pcm = new Float32Array(4);
    for (const rate of [2000, 3000, 3363]) expect(() => measureLoudness([pcm], rate)).toThrow(RangeError);
    for (const channelWeights of [[], [1, 2], [NaN], [Infinity], [-1], new Array<number>(1)]) {
      expect(() => measureLoudness([pcm], 44100, {channelWeights})).toThrow(RangeError);
    }
    expect(() => measureLoudness([Float32Array.of(1)], 44100, {channelWeights: [Number.MAX_VALUE]})).toThrow(RangeError);
  });
});
