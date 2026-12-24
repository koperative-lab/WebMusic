import {describe, expect, it} from 'vitest';
import {detectTempo, type TempoEngine} from '../../src/analyze/core/tempo';
import {clickTrain, silence} from './signals';

function clicks(times: number[], sampleRate: number, accents: number[] = []) {
  const channel = silence(times[times.length - 1] + .2, sampleRate);
  const pulse = clickTrain(120, .005, sampleRate);
  for (const [index, time] of times.entries()) {
    const start = Math.round(time * sampleRate);
    const gain = accents[index] ?? 1;
    for (let i = 0; i < pulse.length; i++) channel[start + i] = gain * pulse[i];
  }
  return channel;
}

function expectMarkers(actual: readonly number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length);
  for (const [index, time] of expected.entries()) {
    expect(Math.abs(actual[index] - time), 'marker ' + index + ' in seconds').toBeLessThan(.025);
  }
}

describe('detectTempo', () => {
  it('refuses samples of another type by name', async () => {
    const samples = clickTrain(100, 6, 16000), wrong: [string, unknown][] = [
      ['a list of numbers', Array.from(samples)], ['integers', Int16Array.from(samples, x => 32767 * x)],
      ['integer channels', [Int16Array.from(samples, x => 32767 * x)]], ['double precision', Float64Array.from(samples)],
      ['a buffer', samples.buffer], ['nothing', undefined],
    ];
    for (const [name, input] of wrong) {
      await expect(detectTempo(input as Float32Array, 16000), name).rejects.toThrow(new TypeError('Expected Float32Array PCM.'));
    }
    await expect(detectTempo([], 16000)).rejects.toThrow(RangeError);
    await expect(detectTempo([samples, samples.subarray(1)], 16000)).rejects.toThrow(RangeError);
  });

  it.each([[80, 16000], [120, 44100], [160, 48000]])(
    'tracks %i BPM at %i Hz from a click on frame zero without folding the octave',
    async (tempo, sr) => {
      const expected = Array.from({length: 16}, (_, i) => i * 60 / tempo);
      const {bpm, grid, confidence} = await detectTempo(clickTrain(tempo, 16 * 60 / tempo, sr), sr);
      expect(Math.abs(bpm - tempo)).toBeLessThan(1);
      expect(grid.bpm).toBe(bpm);
      expectMarkers(grid.beats, expected);
      expect(grid.downbeats ?? []).toHaveLength(0);
      expect(confidence).toBeGreaterThan(0);
      expect(confidence).toBeLessThanOrEqual(1);
    },
  );

  it.each([[4, 2, 96, 48000], [3, 1, 132, 22050], [4, 3, 120, 44100]])(
    'finds bar starts in %i/4 after a %i-beat pickup at %i BPM and %i Hz',
    async (meter, pickup, tempo, sr) => {
      const expected = Array.from({length: 6 * meter + pickup}, (_, i) => .157 + i * 60 / tempo);
      const bars = expected.filter((_, i) => i % meter === pickup);
      const accents = expected.map(t => bars.includes(t) ? 1 : .35);
      const {bpm, grid} = await detectTempo(clicks(expected, sr, accents), sr);
      expect(Math.abs(bpm - tempo)).toBeLessThan(1);
      expectMarkers(grid.beats, expected);
      expectMarkers(grid.downbeats ?? [], bars);
      for (const time of grid.downbeats ?? []) expect(grid.beats).toContain(time);
    },
  );

  it('detects the pulse in opposite-polarity channels without changing their samples', async () => {
    const sr = 24000;
    const expected = Array.from({length: 16}, (_, i) => .081 + i * .6);
    const mono = clicks(expected, sr);
    const original = mono.slice();
    const inverse = mono.map(x => -x);
    const {bpm, grid} = await detectTempo([mono, inverse], sr);
    expect(Math.abs(bpm - 100)).toBeLessThan(1);
    expectMarkers(grid.beats, expected);
    expect(original.every((x, i) => mono[i] === x && inverse[i] === -x)).toBe(true);
  });

  it('retains the main pulse through quieter eighth notes and a missing beat', async () => {
    const sr = 44100;
    const expected = Array.from({length: 20}, (_, i) => .12 + i * .6);
    const events = expected.flatMap((t, i) => i === 9 ? [t + .3] : [t, t + .3]);
    const {bpm, grid} = await detectTempo(clicks(events, sr, events.map(t => expected.includes(t) ? 1 : .15)), sr);
    expect(Math.abs(bpm - 100)).toBeLessThan(1);
    expectMarkers(grid.beats, expected);
  });

  it('follows individual beat intervals through a gradual accelerando', async () => {
    const sr = 44100;
    const expected = [.12];
    for (let i = 0; i < 24; i++) expected.push(expected[i] + 60 / (110 + i * 20 / 23));
    const {bpm, grid} = await detectTempo(clicks(expected, sr), sr);
    expect(bpm).toBeGreaterThan(110);
    expect(bpm).toBeLessThan(130);
    expectMarkers(grid.beats, expected);
    const midway = (expected[12] + expected[13]) / 2;
    expect(grid.beatToSeconds(12.5)).toBeCloseTo(midway, 1);
    expect(grid.secondsToBeat(midway)).toBeCloseTo(12.5, 1);
  });

  it.each([[1.8, 4], [3, 6]])('retains both recorded sections across a %fs rest', async (gap, missing) => {
    const sr = 16000;
    const times = Array.from({length: 32}, (_, i) => i * .5 + (i >= 16 ? gap : 0));
    const accents = times.map((_, i) => i % 4 ? .35 : 1);
    const {grid, bpm, confidence} = await detectTempo(clicks(times, sr, accents), sr);
    expectMarkers(grid.beats.slice(0, 16), times.slice(0, 16));
    expectMarkers(grid.beats.slice(16 + missing), times.slice(16));
    const fill = Array.from({length: missing}, (_, i) => 7.5 + (i + 1) * (.5 + gap) / (missing + 1));
    expectMarkers(grid.beats.slice(16, 16 + missing), fill);
    // Each recorded section starts on a bar. A six-beat rest shifts
    // the second section out of phase with the first.
    if (missing === 4) expect(grid.downbeats).toEqual(grid.beats.filter((_, i) => i % 4 === 0));
    else expect(grid.downbeats).toBeUndefined();
    expect(bpm).toBeCloseTo(120);
    expect(grid.secondsToBeat(8 + gap)).toBeCloseTo(16 + missing);
    expect(grid.beatToSeconds(16.5 + missing)).toBeCloseTo(8.25 + gap);
    expect(confidence).toBeGreaterThan(0);
    expect(confidence).toBeLessThan(.9);
  });

  it.each([44100, 48000, 96000])('keeps the pulse and the last marker on the PCM axis at %i Hz', async sr => {
    const {bpm, grid} = await detectTempo(clickTrain(90, 12, sr), sr);
    expect(bpm).toBeCloseTo(90, 1);
    expect(grid.bpm).toBe(bpm);
    expectMarkers(grid.beats, Array.from({length: 18}, (_, i) => i * 60 / 90));
    expect(grid.beats.at(-1)).toBeLessThan(12);
    const span = (60 * (grid.beats.length - 1)) / (grid.beats[grid.beats.length - 1] - grid.beats[0]);
    expect(Math.abs(bpm - span)).toBeLessThan(2);
  });

  it('accepts identical stereo channels', async () => {
    const sr = 44100;
    const mono = clickTrain(120, 6, sr);
    const result = await detectTempo([mono, mono], sr);
    expect(result.bpm).toBeGreaterThan(0);
    expect(result.grid.beats.length).toBeGreaterThan(0);
  }, 20000);

  it('reacquires the local pulse across a sustained tempo change instead of tracking a shared subharmonic', async () => {
    const sr = 16000;
    const times = Array.from({length: 50}, (_, i) => i < 20 ? i * .5 : 10 + (i - 20) / 3);
    const {grid, bpm, confidence} = await detectTempo(clicks(times, sr), sr);
    expectMarkers(grid.beats, times);
    expect(bpm).toBeGreaterThan(120);
    expect(bpm).toBeLessThan(180);
    expect(confidence).toBeGreaterThan(0);
    expect(confidence).toBeLessThan(.9);
  });

  it('keeps the outgoing pulse when a rest ends in ambiguous cross-rhythms', async () => {
    const sr = 16000;
    const intro = Array.from({length: 16}, (_, i) => i / 2);
    // The incoming triplets are accented in pairs. Both 120 and 180
    // are supported, but only 120 continues the previous pulse.
    const triplets = Array.from({length: 24}, (_, i) => 12 + i / 6);
    const times = [...intro, ...triplets];
    const pcm = clicks(times, sr, times.map((_, i) => i >= 16 && i % 2 ? .6 : 1));
    const {grid, bpm} = await detectTempo(pcm, sr);
    expect(bpm).toBeCloseTo(120, 0);
    expect(grid.secondsToBeat(12)).toBeCloseTo(24, 2);
    expect(grid.beats.at(-1)).toBeCloseTo(15.5, 2);
  });

  it('uses local timing to identify a rest between sections that share a slower pulse', async () => {
    const sr = 16000;
    const times = Array.from({length: 40}, (_, i) => i < 20 ? i * .5 : 13 + (i - 20) / 3);
    const {grid, bpm} = await detectTempo(clicks(times, sr, times.map((_, i) => i % 4 ? .35 : 1)), sr);
    expectMarkers(grid.beats, [...times.slice(0, 20), 10, 10.5, 11, 11.5, 12, 12.5, ...times.slice(20)]);
    expect(grid.downbeats).toBeUndefined();
    expect(bpm).toBeCloseTo(144, 1);
  });

  it('keeps a slow passage when its steady spacing exceeds the initial fast search span', async () => {
    const sr = 16000;
    const times = Array.from({length: 52}, (_, i) => i < 40 ? i * .25 : 10 + (i - 40) * 60 / 45);
    const {grid} = await detectTempo(clicks(times, sr), sr);
    expectMarkers(grid.beats, times);
  });

  it('reduces confidence when a constrained tempo omits strong onsets', async () => {
    const sr = 16000;
    const {confidence, bpm} = await detectTempo(clickTrain(120, 12, sr), sr, {minBpm: 55, maxBpm: 65});
    expect(bpm).toBeCloseTo(60);
    expect(confidence).toBeGreaterThan(0);
    expect(confidence).toBeLessThan(.8);
  });

  it('discards isolated hits around sections and avoids imposing conflicting bar phases', async () => {
    const sr = 16000;
    const beats = Array.from({length: 31}, (_, i) => 4 + i * .5 + (i >= 15 ? 3.21 : 0));
    const accents = beats.map((_, i) => (i >= 15 ? i - 15 : i) % 4 ? .35 : 1);
    const {grid, bpm, confidence} = await detectTempo(clicks([0, ...beats, 26], sr, [1, ...accents, 1]), sr);
    expectMarkers(grid.beats.slice(0, 15), beats.slice(0, 15));
    expectMarkers(grid.beats.slice(21), beats.slice(15));
    expect(grid.secondsToBeat(beats[15])).toBeCloseTo(21);
    expect(grid.downbeats).toBeUndefined();
    expect(bpm).toBeCloseTo(120);
    expect(confidence).toBeGreaterThan(0);
    expect(confidence).toBeLessThan(.7);
  });

  it('returns the fallback grid without claiming evidence for beats or bar starts on silence', async () => {
    const sr = 22050;
    const {bpm, grid, confidence} = await detectTempo(silence(2, sr), sr);
    expect(bpm).toBe(120);
    expect(grid.bpm).toBe(bpm);
    expect(grid.beatToSeconds(1)).toBe(.5);
    expect(confidence).toBe(0);
    expect(grid.downbeats ?? []).toHaveLength(0);
  });

  it('falls back to the default analysis when the requested peer is unavailable', async () => {
    const sr = 44100;
    const result = await detectTempo(clickTrain(120, 5, sr), sr, {engine: 'essentia'});
    expect(result.bpm).toBeGreaterThan(0);
  });

  it('refuses an engine it does not know', async () => {
    const engine = 'essentia.js' as TempoEngine;
    await expect(detectTempo(clickTrain(120, 5, 22050), 22050, {engine})).rejects.toThrow(new RangeError('Unknown tempo engine: essentia.js'));
  });
});
