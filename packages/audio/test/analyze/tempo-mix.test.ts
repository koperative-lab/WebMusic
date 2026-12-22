import {describe, expect, it} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import {createTempoTracker} from '../../src/analyze/headless/tempo-tracker';
import {beatFixture, matchTimes} from './beat-fixture';
import {clickTrain, rng, silence} from './signals';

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

// An independent rhythm with played timing, a shifting level, a kick
// before the backbeat and a different number of high notes per beat.
function groove(bpm: number, divisions: number, swing: boolean) {
  const sampleRate = 22050, period = 60 / bpm;
  const random = rng(123), beats: number[] = [];
  const samples = silence(.25 + 48 * period, sampleRate);
  function hit(time: number, hz: number, level: number, decay: number) {
    const start = Math.round(time * sampleRate);
    for (let i = 0; i < 5 * decay * sampleRate && start + i < samples.length; i++) {
      const value = hz ? Math.sin(2 * Math.PI * hz * i / sampleRate) : random() * 2 - 1;
      samples[start + i] += level * Math.exp(-i / (sampleRate * decay)) * value;
    }
  }
  for (let i = 0; i < 48; i++) {
    const time = .133 + i * period + (.5 - random()) * .014;
    beats.push(time);
    const level = (i < 8 ? .72 : i >= 32 ? .63 : 1) * (.94 + .1 * random());
    if (i % 2 === 0) hit(time, 92, level * (i % 4 ? .67 : .85), .058);
    else {
      hit(time, 192, level * .31, .04);
      hit(time, 0, level * .45, .043);
    }
    hit(time, 440 + 60 * (i % 4), .2 * level, .082);
    for (let j = 0; j < divisions; j++) {
      const phase = j === 1 && swing ? 2 / 3 : j / divisions;
      hit(time + phase * period, 0, level * (j ? .17 : .09), .009);
    }
    if (i % 4 === 2) hit(time + period * .75, 96, level * .52, .045);
  }
  return {samples, sampleRate, beats};
}

it.each([
  [62, 4, false], [83, 2, true], [107, 3, false], [141, 4, false], [179, 2, true], [223, 2, false],
] as const)('follows %i BPM under %i subdivisions with swing=%s', async (bpm, divisions, swing) => {
  const {samples, sampleRate, beats} = groove(bpm, divisions, swing);
  // The broadest supported search must agree with the automatic choice.
  for (const options of [{}, {minBpm: 30, maxBpm: 300}]) {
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
