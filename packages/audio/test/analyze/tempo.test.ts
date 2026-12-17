import {describe, expect, it} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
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
});
