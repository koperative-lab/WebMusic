import {describe, expect, it} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import {createTempoTracker} from '../../src/analyze/headless/tempo-tracker';
import {beatFixture, groove, matchTimes} from './beat-fixture';
import {clickTrain, silence} from './signals';

// The detector never receives the fixture tempo, bar length or start time.
// At half time every returned marker can still be a hit. Check both directions.
describe.each([44100, 48000])('mix at %i Hz', sampleRate => {
  it.each([70, 90, 137, 180])('keeps the beat layer and phase at %i BPM', async bpm => {
    const {left, right, firstDownbeat, beatSeconds, bars} = beatFixture({sampleRate, bpm});
    const expected = Array.from({length: bars * 4}, (_, i) => firstDownbeat + i * beatSeconds);
    const mono = left.map((x, i) => (x + right[i]) / 2);
    for (const channels of [[mono], [left, right]]) {
      const label = channels.length === 1 ? 'mono' : 'stereo';
      const result = await detectTempo(channels, sampleRate);
      expect.soft(Math.abs(result.bpm - bpm), label).toBeLessThan(1);
      expect.soft(result.confidence, label).toBeGreaterThan(0);
      expect.soft(matchTimes(result.grid.beats, expected), label).toMatchObject({misses: 0, extras: 0});
      expect.soft(matchTimes(result.grid.downbeats ?? [], expected.filter((_, i) => i % 4 === 0)), label)
        .toMatchObject({misses: 0, extras: 0});

      // Inspect forecasts through the main rhythm and its return after
      // the break. A correct final frame alone can hide an octave jump.
      const tracker = createTempoTracker({sampleRate});
      let frames = 0, accurate = 0, wrongLayer = 0;
      for (let i = 0; i < mono.length; i += 4096) {
        const state = tracker.push(channels.map(c => c.subarray(i, i + 4096)));
        const beat = (state.seconds - firstDownbeat) / beatSeconds;
        if (state.grid && Math.abs(state.bpm / bpm - 1) > .25) wrongLayer++;
        if (beat < 24 || (beat >= 48 && beat < 60) || beat >= 64) continue;
        frames++;
        if (state.status !== 'tracking') continue;
        const next = (state.nextBeat! - firstDownbeat) / beatSeconds;
        if (Math.abs(state.bpm / bpm - 1) < .04 && Math.abs(next - Math.round(next)) * beatSeconds < .035) accurate++;
      }
      expect.soft(wrongLayer, label).toBe(0);
      expect.soft(accurate / frames, label).toBeGreaterThan(.95);
    }
  }, 30000);
});

it.each([
  [24, 4, false], [320, 3, false], [360, 2, true], [420, 2, true],
  [62, 4, false], [83, 2, true], [107, 3, false], [141, 4, false], [179, 2, true], [223, 2, false],
  [30, 2, true], [33, 3, false], [43, 4, false], [234, 2, false], [250, 2, false],
  [260, 3, false], [275, 4, false], [290, 4, false], [292, 4, false], [300, 2, true],
] as const)('follows %i BPM under %i subdivisions with swing=%s', async (bpm, divisions, swing) => {
  const {samples, sampleRate, beats} = groove(bpm, divisions, swing);
  // The previous default band, if explicitly requested, must agree on these grooves.
  const limits = bpm >= 40 && bpm <= 240 ? [{}, {minBpm: 40, maxBpm: 240}] : [{}];
  for (const options of limits) {
    const {bpm: measured, grid} = await detectTempo(samples, sampleRate, options);
    expect(Math.abs(measured - bpm)).toBeLessThan(1);
    expect(matchTimes(grid.beats, beats)).toMatchObject({misses: 0, extras: 0});
  }
  const tracker = createTempoTracker({sampleRate});
  for (let i = 0; i < samples.length; i += 4096) {
    const state = tracker.push(samples.subarray(i, i + 4096));
    if (state.seconds >= beats[8]) expect(Math.abs(state.bpm / bpm - 1)).toBeLessThan(.1);
  }
});

it.each([
  [18, 32000, .327, true], [24, 32000, .327, true], [29, 32000, .327, true],
  [350, 32000, .327, true], [400, 32000, .327, false], [400, 32000, .327, true], [420, 32000, .327, true],
  [117, 44100, .183, false], [31, 32000, .152, true], [36, 32000, .152, false],
  [214, 32000, .152, true], [250, 32000, .152, false], [265, 32000, .152, true],
  [292, 32000, .152, false], [33, 44100, .327, true], [43, 44100, .327, true],
  [248, 44100, .327, false], [255, 48000, .327, true], [295, 48000, .327, true],
] as const)('keeps the backbeat through the break at %i BPM, %i Hz', async (bpm, sampleRate, start, stereo) => {
  const {left, right, bars, firstDownbeat, beatSeconds} = beatFixture({sampleRate, bpm, firstDownbeat: start});
  const channels = stereo ? [left, right] : [left.map((x, i) => (x + right[i]) / 2)];
  const expected = Array.from({length: bars * 4}, (_, i) => firstDownbeat + i * beatSeconds);
  const {grid} = await detectTempo(channels, sampleRate);
  expect(matchTimes(grid.beats, expected)).toMatchObject({misses: 0, extras: 0});
  expect(matchTimes(grid.downbeats ?? [], expected.filter((_, i) => i % 4 === 0))).toMatchObject({misses: 0, extras: 0});
  const tracker = createTempoTracker({sampleRate});
  let lastBeat = -1;
  for (let i = 0; i < left.length; i += 4096) {
    const state = tracker.push(channels.map(c => c.subarray(i, i + 4096)));
    if (!state.grid) continue;
    lastBeat = state.grid.beats.at(-1)!;
    expect(Math.abs(state.bpm / bpm - 1)).toBeLessThan(.25);
  }
  expect(Math.abs(lastBeat - expected.at(-1)!)).toBeLessThan(.035);
  // At the fastest tempi the trailing silence exhausts the forecast.
  if (left.length / sampleRate - lastBeat > 3.2 * beatSeconds) expect(tracker.flush().status).toBe('lost');
}, 30000);

it.each([
  [52, 44100, .183], [62, 44100, .183], [172, 44100, .183], [203, 96000, .391],
])('finds the pulse of a mix at %i BPM, %i Hz, starting at %f s', (bpm, sampleRate, firstDownbeat) => {
  const {left, right, beatSeconds} = beatFixture({sampleRate, bpm, firstDownbeat});
  const tracker = createTempoTracker({sampleRate, minBpm: 30, maxBpm: 300});
  const end = Math.floor((firstDownbeat + 16 * beatSeconds) * sampleRate);
  for (let i = 0; i < end; i += 4096) {
    const state = tracker.push([left.subarray(i, i + 4096), right.subarray(i, i + 4096)]);
    if (state.seconds > firstDownbeat + 8 * beatSeconds) expect(state.status).toBe('tracking');
    if (state.grid) expect(Math.abs(state.bpm / bpm - 1)).toBeLessThan(.1);
  }
});

it('keeps a short run of subdivisions separate from a sustained doubling', () => {
  const sampleRate = 16000;
  const tracker = createTempoTracker({sampleRate});
  tracker.push(clickTrain(120, 6, sampleRate));
  expect(tracker.push(clickTrain(240, 1.25, sampleRate)).bpm).toBeCloseTo(120, 0);
  expect(tracker.push(clickTrain(240, 2.75, sampleRate)).bpm).toBeCloseTo(240, 0);
});

it.each([34, 52, 169, 203, 258, 292])('allows an independent steady pulse at %i BPM across the full search', async bpm => {
  const sampleRate = 16000;
  const limits = {minBpm: 30, maxBpm: 300};
  const samples = clickTrain(bpm, 18, sampleRate);
  const offline = await detectTempo(samples, sampleRate, limits);
  const live = createTempoTracker({sampleRate, ...limits}).push(samples);
  for (const estimate of [offline, live]) {
    expect(estimate.confidence).toBeGreaterThan(0);
    expect(Math.abs(estimate.bpm - bpm)).toBeLessThan(1);
  }
});

it.each([[120, 240], [240, 48]])('allows a new pulse after a rest from %i to %i BPM', (from, to) => {
  const sampleRate = 16000;
  const tracker = createTempoTracker({sampleRate});
  tracker.push(clickTrain(from, 6, sampleRate));
  expect(tracker.push(silence(4, sampleRate)).status).toBe('lost');
  const result = tracker.push(clickTrain(to, 14, sampleRate));
  expect(result.bpm).toBeCloseTo(to, 0);
  expect(result.grid!.beats[0]).toBeGreaterThanOrEqual(10);
});
