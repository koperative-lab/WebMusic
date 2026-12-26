import {describe, expect, it, vi} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import {createTempoTracker} from '../../src/analyze/headless/tempo-tracker';
import {beatFixture, groove, limitsFor, matchTimes} from './beat-fixture';
import {clickTrain, silence} from './signals';

// Some of these read minutes of sound, on a machine shared with other tests.
vi.setConfig({testTimeout: 120_000});

// The detector never receives the fixture tempo, bar length or start time.
// At half time every returned marker can still be a hit. Check both directions.
describe.each([44100, 48000])('mix at %i Hz', sampleRate => {
  it.each([70, 90, 137, 180])('keeps the beat layer and phase at %i BPM', async bpm => {
    const {left, right, firstDownbeat, beatSeconds, bars} = beatFixture({sampleRate, bpm});
    const expected = Array.from({length: bars * 4}, (_, i) => firstDownbeat + i * beatSeconds);
    const mono = left.map((x, i) => (x + right[i]) / 2);
    for (const channels of [[mono], [left, right]]) {
      const label = channels.length === 1 ? 'mono' : 'stereo';
      // A full kit at 180 BPM is as well a kit at 90 with twice the notes.
      const result = await detectTempo(channels, sampleRate, bpm === 180 ? {minBpm: 120} : {});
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
  });
});

// Nobody taps 24 or 300 times a minute. The live tracker begins such a groove with the beat and then
// settles on a level nearer to the usual tempos. The last column gives it as a multiple of the beat.
// From about 290 BPM the beats are too much alike to tell groups of three from groups of two.
it.each([
  [24, 4, false, 4], [320, 3, false, 1 / 2], [360, 2, true, 1 / 4], [420, 2, true, 1 / 4],
  [62, 4, false, 1], [83, 2, true, 1], [107, 3, false, 1], [141, 4, false, 1], [179, 2, true, 1], [223, 2, false, 1 / 2],
  [30, 2, true, 1], [33, 3, false, 1], [43, 4, false, 1], [234, 2, false, 1 / 2], [250, 2, false, 1 / 2],
  [260, 3, false, 1 / 2], [275, 4, false, 1 / 2], [290, 4, false, 1 / 2], [292, 4, false, 1 / 3], [300, 2, true, 1 / 2],
] as const)('follows %i BPM under %i subdivisions with swing=%s', async (bpm, divisions, swing, level) => {
  const {samples, sampleRate, beats} = groove(bpm, divisions, swing);
  // A wide band, if explicitly requested, must agree with the default.
  const limits = bpm >= 50 && bpm <= 210 ? [{}, {minBpm: 40, maxBpm: 240}] : [limitsFor(bpm)];
  for (const options of limits) {
    const {bpm: measured, grid} = await detectTempo(samples, sampleRate, options);
    expect(Math.abs(measured - bpm)).toBeLessThan(1);
    expect(matchTimes(grid.beats, beats)).toMatchObject({misses: 0, extras: 0});
  }
  const tracker = createTempoTracker({sampleRate});
  let settled = false;
  for (let i = 0; i < samples.length; i += 4096) {
    const state = tracker.push(samples.subarray(i, i + 4096));
    if (state.seconds < beats[8]) continue;
    settled ||= Math.abs(state.bpm / bpm / level - 1) < .1;
    expect(Math.abs(state.bpm / bpm / (settled ? level : 1) - 1)).toBeLessThan(.1);
  }
  expect(settled).toBe(true);
});

// The default is a tempo people would tap, and its beats are those of the
// pattern: all of them and some between, or every second or fourth.
it.each([
  [24, 4, false], [30, 2, true], [33, 3, false],
  [234, 2, false], [260, 3, false], [290, 4, false], [320, 3, false], [420, 2, true],
] as const)('reads a groove written at %i BPM with %i subdivisions at an ordinary level', async (bpm, divisions, swing) => {
  const {samples, sampleRate, beats} = groove(bpm, divisions, swing);
  const {bpm: measured, grid, confidence} = await detectTempo(samples, sampleRate);
  expect(measured).toBeGreaterThan(50);
  expect(measured).toBeLessThan(210);
  expect(confidence).toBeGreaterThan(.3);
  const {hits, misses, extras} = matchTimes(grid.beats, beats);
  expect(bpm < 50 ? misses : extras).toBe(0);
  expect(hits).toBeGreaterThanOrEqual(12);
});

// A bar also comes back after three of its twelfths, and a kick and a snare in turn after three beats. Nobody
// plays the first, and the second leaves the turn of the drums between its beats.
it.each([
  ...[24, 27, 29, 33].map(bpm => [bpm, 'a kit', () => beatFixture({sampleRate: 32000, bpm})] as const),
  ...([[292, 4, false], [300, 2, true], [320, 3, false], [350, 2, false], [420, 2, true]] as const)
    .map(([bpm, divisions, swing]) => [bpm, `a groove with ${divisions} subdivisions`, () => groove(bpm, divisions, swing)] as const),
])('counts no groups of three at %i BPM in %s that has none', async (bpm, _, make) => {
  const music = make(), channels = 'left' in music ? [music.left, music.right] : [music.samples];
  const {bpm: measured, confidence} = await detectTempo(channels, music.sampleRate);
  expect(confidence).toBeGreaterThan(.3);
  expect([1 / 4, 1 / 2, 1, 2, 4].filter(level => Math.abs(measured / bpm / level - 1) < .03)).toHaveLength(1);
});

it('reads a full kit at 180 BPM at half its tempo, with the bars in place', async () => {
  const {left, right, sampleRate, beatSeconds, firstDownbeat, bars} = beatFixture({sampleRate: 48000, bpm: 180});
  const {bpm, grid} = await detectTempo([left, right], sampleRate);
  expect(bpm).toBeCloseTo(90, 0);
  const every = (beats: number) => Array.from({length: bars * 4 / beats}, (_, i) => firstDownbeat + i * beats * beatSeconds);
  expect(matchTimes(grid.beats, every(2))).toMatchObject({misses: 0, extras: 0});
  expect(matchTimes(grid.downbeats!, every(4))).toMatchObject({misses: 0, extras: 0});
});

// The live tracker may also count the other levels in the last column, as multiples of the beat. The
// hats show themselves in a slow piece, and beats that are too quick to tap are counted in groups.
it.each([
  [18, 32000, .327, true, [4]], [24, 32000, .327, true, [2, 4]], [29, 32000, .327, true, [2]],
  [350, 32000, .327, true, [1 / 4]], [400, 32000, .327, false, [1 / 4]], [400, 32000, .327, true, [1 / 4]],
  [420, 32000, .327, true, [1 / 4]], [117, 44100, .183, false, []], [31, 32000, .152, true, []],
  [36, 32000, .152, false, [2]], [214, 32000, .152, true, [1 / 2]], [250, 32000, .152, false, [1 / 2]],
  [265, 32000, .152, true, [1 / 2]], [292, 32000, .152, false, [1 / 3, 1 / 2]], [33, 44100, .327, true, []],
  [43, 44100, .327, true, []], [248, 44100, .327, false, [1 / 2]], [255, 48000, .327, true, [1 / 2]],
  [295, 48000, .327, true, [1 / 2]],
])('keeps the backbeat through the break at %i BPM, %i Hz', async (bpm, sampleRate, start, stereo, others) => {
  const {left, right, bars, firstDownbeat, beatSeconds} = beatFixture({sampleRate, bpm, firstDownbeat: start});
  const channels = stereo ? [left, right] : [left.map((x, i) => (x + right[i]) / 2)];
  const expected = Array.from({length: bars * 4}, (_, i) => firstDownbeat + i * beatSeconds);
  const {grid, confidence} = await detectTempo(channels, sampleRate, limitsFor(bpm));
  expect(confidence).toBeGreaterThan(0);
  const {misses, extras} = matchTimes(grid.beats, expected);
  // The slowest beats may be taken for a note beside them, and beats 150 ms
  // apart slip in places. Then the bars are not promised either.
  const loose = bpm === 24 || (bpm >= 400 && stereo);
  expect(Math.max(misses, extras)).toBeLessThanOrEqual(loose ? 6 : 0);
  if (!loose) expect(matchTimes(grid.downbeats ?? [], expected.filter((_, i) => i % 4 === 0))).toMatchObject({misses: 0, extras: 0});
  const tracker = createTempoTracker({sampleRate});
  let lastBeat = -1, level: number | undefined;
  for (let i = 0; i < left.length; i += 4096) {
    const state = tracker.push(channels.map(c => c.subarray(i, i + 4096)));
    if (!state.grid) continue;
    lastBeat = state.grid.beats.at(-1)!;
    level = [1, ...others].find(x => Math.abs(state.bpm / bpm / x - 1) < .1);
    expect(level, `${state.bpm} BPM at ${state.seconds} s`).toBeDefined();
  }
  // Every reading is a beat of the piece, and the last one is within a period of its end.
  const ends = expected.slice(-Math.max(1, 1 / level!));
  expect(Math.min(...ends.map(time => Math.abs(lastBeat - time)))).toBeLessThan(.035);
  // At the fastest tempi the trailing silence exhausts the forecast. Counted in quarters, the kit
  // leaves out three beats after every strike, and the forecast is as long as that.
  if (left.length / sampleRate - lastBeat > (level === 4 ? 5.2 : 3.2) * beatSeconds / level!) expect(tracker.flush().status).toBe('lost');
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
