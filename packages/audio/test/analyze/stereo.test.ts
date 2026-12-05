import {describe, expect, it} from 'vitest';
import {measureStereo, measureStereoBands, trackStereo} from '../../src/analyze/core/stereo';
import {beatFixture} from './beat-fixture';
import {silence, sine, whiteNoise} from './signals';

describe('measureStereo', () => {
  const sr = 44100;
  const tone = sine(440, 0.5, sr, 0.5);

  it('reads one signal on both channels as mono and centred', () => {
    const field = measureStereo(tone, tone);
    expect(field.correlation).toBeCloseTo(1, 6);
    expect(field.width).toBeCloseTo(0, 6);
    expect(field.balance).toBeCloseTo(0, 6);
    expect(field.leftRms).toBeCloseTo(0.5 * Math.SQRT1_2, 3);
    expect(field.midRms).toBeCloseTo(field.leftRms, 6);
    expect(field.sideRms).toBeCloseTo(0, 6);
  });

  it('reads opposite phase, one channel only and unrelated channels', () => {
    const inverted = tone.map((sample) => -sample);
    expect(measureStereo(tone, inverted)).toMatchObject({correlation: -1, width: 1});
    const leftOnly = measureStereo(tone, silence(0.5, sr));
    expect(leftOnly.balance).toBe(-1);
    expect(leftOnly.correlation).toBe(0);
    expect(leftOnly.width).toBeCloseTo(0.5, 6);
    expect(measureStereo(silence(0.5, sr), tone).balance).toBe(1);
    const unrelated = measureStereo(whiteNoise(1, sr, 0.5, 1), whiteNoise(1, sr, 0.5, 2));
    expect(Math.abs(unrelated.correlation)).toBeLessThan(0.05);
    expect(unrelated.width).toBeCloseTo(0.5, 1);
    expect(Math.abs(unrelated.balance)).toBeLessThan(0.05);
  });

  it('reads silence and empty windows as zeros and the shorter window as the length', () => {
    const zero = {correlation: 0, width: 0, balance: 0, leftRms: 0, rightRms: 0, midRms: 0, sideRms: 0};
    expect(measureStereo(silence(0.1, sr), silence(0.1, sr))).toEqual(zero);
    expect(measureStereo([], [])).toEqual(zero);
    expect(measureStereo(tone, tone.subarray(0, 100)).leftRms).toBeCloseTo(measureStereo(tone.subarray(0, 100), tone.subarray(0, 100)).leftRms, 9);
  });
});

describe('trackStereo', () => {
  const sr = 8000;

  it('follows the field over time', () => {
    // Two seconds of mono, then two seconds on the right channel only.
    const left = new Float32Array(4 * sr);
    const right = new Float32Array(4 * sr);
    const tone = sine(440, 4, sr, 0.5);
    left.set(tone.subarray(0, 2 * sr));
    right.set(tone);
    const track = trackStereo([left, right], sr);
    expect(track.times.length).toBe(track.correlation.length);
    expect(track.times.length).toBe(track.width.length);
    expect(track.times.length).toBe(track.balance.length);
    expect(track.times[0]).toBeCloseTo(0.2, 5);
    expect(track.times[1]! - track.times[0]!).toBeCloseTo(0.1, 5);
    const at = (seconds: number): number => track.times.findIndex((time) => time >= seconds);
    expect(track.correlation[at(1)]).toBeCloseTo(1, 4);
    expect(track.width[at(1)]).toBeCloseTo(0, 4);
    expect(track.balance[at(1)]).toBeCloseTo(0, 4);
    expect(track.balance[at(3)]).toBeCloseTo(1, 4);
    expect(track.width[at(3)]).toBeCloseTo(0.5, 4);
    expect(track.correlation[at(3)]).toBeCloseTo(0, 4);
  });

  it('reads one channel as mono, honours its options and rejects bad ones', () => {
    const mono = trackStereo([sine(440, 1, sr, 0.5)], sr, {windowSeconds: 0.2, hopSeconds: 0.05});
    expect(mono.times[1]! - mono.times[0]!).toBeCloseTo(0.05, 5);
    expect(Array.from(mono.correlation).every((value) => Math.abs(value - 1) < 1e-4)).toBe(true);
    expect(Array.from(mono.width).every((value) => Math.abs(value) < 1e-4)).toBe(true);
    expect(trackStereo([sine(440, 0.1, sr)], sr).times.length).toBe(0);
    expect(() => trackStereo([], sr)).toThrow(RangeError);
    expect(() => trackStereo([silence(1, sr)], sr, {hopSeconds: 0})).toThrow(RangeError);
    expect(() => trackStereo([silence(1, sr)], 0)).toThrow(RangeError);
  });
});

describe('measureStereoBands', () => {
  const fixture = beatFixture();
  const channels = [fixture.left, fixture.right];
  const main = {startSeconds: fixture.firstDownbeat + 4 * fixture.barSeconds, endSeconds: fixture.firstDownbeat + 12 * fixture.barSeconds};

  it('places each register of a mix between the channels', () => {
    const bands = measureStereoBands(channels, fixture.sampleRate, main);
    expect(bands.map((band) => [band.minFreq, band.maxFreq])).toEqual([[20, 60], [60, 250], [250, 2000], [2000, 8000], [8000, 20000]]);
    const [sub, low, mid, , air] = bands;
    // Kick and bass are centred, the lead leans right, the hats lean left.
    expect(Math.abs(sub!.balance)).toBeLessThan(0.05);
    expect(sub!.width).toBeLessThan(0.05);
    expect(Math.abs(low!.balance)).toBeLessThan(0.1);
    expect(mid!.balance).toBeGreaterThan(0.2);
    expect(air!.balance).toBeLessThan(-0.3);
    // The detuned pad makes the mids wider than the low end.
    expect(mid!.width).toBeGreaterThan(sub!.width);
    for (const band of bands) {
      expect(band.centroid).toBeGreaterThanOrEqual(band.minFreq);
      expect(band.centroid).toBeLessThanOrEqual(band.maxFreq);
      expect(band.level).toBeGreaterThanOrEqual(0);
    }
    expect(bands.reduce((sum, band) => sum + band.level, 0)).toBeCloseTo(1, 6);
    // The energy of the sub band centres near the bass and the kick tail.
    expect(sub!.centroid).toBeGreaterThan(30);
    expect(sub!.centroid).toBeLessThan(60);
  });

  it('measures the bands and the stretch it is given', () => {
    // `level` is a share of the bands measured: here everything below 90 Hz against everything above.
    const bands: [number, number][] = [[20, 90], [90, 20000]];
    const intro = measureStereoBands(channels, fixture.sampleRate, {bands, endSeconds: fixture.firstDownbeat + 2 * fixture.barSeconds});
    const drop = measureStereoBands(channels, fixture.sampleRate, {bands, ...main});
    expect(intro.length).toBe(2);
    expect(intro[0]!.level + intro[1]!.level).toBeCloseTo(1, 6);
    // The first bars have no kick and no bass; in the main part they hold most of the energy.
    expect(intro[0]!.level).toBeLessThan(0.05);
    expect(drop[0]!.level).toBeGreaterThan(0.5);
  });

  it('reads one channel as centred and mono, and silence as empty bands', () => {
    const mono = measureStereoBands([fixture.left], fixture.sampleRate, main);
    for (const band of mono) {
      expect(band.balance).toBe(0);
      expect(band.width).toBe(0);
    }
    const quiet = measureStereoBands([silence(1), silence(1)], 44100, {bands: [[100, 400]]});
    expect(quiet).toEqual([{minFreq: 100, maxFreq: 400, balance: 0, width: 0, level: 0, centroid: 200}]);
    expect(() => measureStereoBands([silence(1)], 44100, {bands: [[400, 100]]})).toThrow(RangeError);
    expect(() => measureStereoBands([], 44100)).toThrow(RangeError);
  });
});
