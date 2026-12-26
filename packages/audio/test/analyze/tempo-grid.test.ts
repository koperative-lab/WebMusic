import {describe, expect, it} from 'vitest';
import {BeatGrid, createAudioClip} from '../../src/core';
import {detectTempo} from '../../src/analyze/api';
import {StretchClock} from '../../src/play/core/stretch-clock';
import {clickTrain, sine, whiteNoise} from './signals';

const rate = 24000;

function accented(pattern: number[], count: number, spacing = .5) {
  const pcm = new Float32Array(Math.round(count * spacing * rate));
  for (let i = 0; i < count; i++) {
    pcm[Math.round((i * spacing + .035) * rate)] = pattern[i % pattern.length];
  }
  return pcm;
}

describe('tempo analysis to playback', () => {
  it('keeps the tempo of steady music when a beat is played off its place', async () => {
    const pcm = accented([1, .5, .5, .5], 40);
    pcm.fill(0, 39 * rate / 2);
    pcm[Math.round((39 * .5 + .035 - .07) * rate)] = 1; // The last beat comes 70 ms early.
    const {bpm, grid} = await detectTempo(pcm, rate);
    expect(grid.beats.at(-1)! - grid.beats.at(-2)!).toBeCloseTo(.43, 1);
    expect(bpm).toBeCloseTo(120, 1);
  });

  it('counts every interval of a fast beat that differs by a few milliseconds', async () => {
    // One interval in eight is 25 ms long, and the next five are 5 ms short.
    const late = [0, .025, .02, .015, .01, .005, 0, 0], pcm = new Float32Array(Math.round(64 * .2 * rate));
    for (let i = 0; i < 64; i++) pcm[Math.round((i * .2 + .035 + late[i % 8]) * rate)] = i % 4 ? .5 : 1;
    const {bpm, grid} = await detectTempo(pcm, rate, {minBpm: 220, maxBpm: 420});
    expect(grid.beats).toHaveLength(64);
    expect(Math.abs(bpm - 300)).toBeLessThan(3);
  });

  it.each([[4, 8], [3, 7], [5, 13]])('keeps elapsed beats and bar phase over rests in %i', async (meter, missed) => {
    const count = 12 * meter;
    const start = 5 * meter;
    const pattern = Array.from({length: meter}, (_, i) => i ? .35 : 1);
    const pcm = accented(pattern, count);
    pcm.fill(0, start * rate / 2, (start + missed) * rate / 2);
    const {grid, bpm, confidence} = await detectTempo(pcm, rate, {beatsPerBar: meter});
    expect(bpm).toBeCloseTo(120);
    expect(confidence).toBeGreaterThan(0);
    expect(confidence).toBeLessThan(.9);
    expect(grid.beats).toHaveLength(count);
    grid.beats.forEach((time, i) => expect(time).toBeCloseTo(.035 + i / 2, 4));
    expect(grid.downbeats).toEqual(grid.beats.filter((_, i) => i % meter === 0));
    const copy = BeatGrid.fromJSON(grid.toJSON());
    const clock = new StretchClock({currentTime: 0} as AudioContext, count / 2, copy);
    clock.commit({time: 0, position: .035, rate: 90 / bpm, playing: true, loop: null});
    for (const beat of [start, start + missed / 2, start + missed, count - 1]) {
      const seconds = .035 + beat / 2;
      expect(copy.secondsToBeat(seconds)).toBeCloseTo(beat, 4);
      expect(clock.reader.positionAt(beat * 60 / 90)).toBeCloseTo(seconds, 4);
      expect(clock.reader.timeAt(seconds)).toBeCloseTo(beat * 60 / 90, 4);
    }
    expect(clock.tempoClock!.positionAt(8 * meter * 60 / 90 + .001)).toMatchObject({bar: 8});
  });

  it('preserves the position after eight silent beats on the original sample clock', async () => {
    const pcm = clickTrain(120, 20, 48000);
    pcm.fill(0, 8 * 48000, 12 * 48000);
    const {grid} = await detectTempo(pcm, 48000);
    expect(grid.secondsToBeat(12)).toBeCloseTo(24, 3);
    expect(grid.beatToSeconds(16)).toBeCloseTo(8, 3);
    expect(grid.downbeats).toBeUndefined();
  });

  it('distinguishes bar starts from secondary accents and passes exact markers to the stretch clock', async () => {
    const pcm = accented([.3, 1, .3, .6], 24);
    const {grid, bpm} = await detectTempo(pcm, rate, {engine: 'native'});
    expect(bpm).toBeCloseTo(120);
    const expected = grid.beats.filter((_, index) => index % 4 === 1);
    expect(grid.downbeats).toEqual(expected);
    expect(BeatGrid.fromJSON(grid.toJSON()).downbeats).toEqual(expected);
    const clip = createAudioClip({sampleRate: rate, channelData: [pcm]}).withBeatGrid(grid);
    const clock = new StretchClock({currentTime: 0} as AudioContext, clip.duration, clip.beatGrid);
    clock.commit({time: 1, position: expected[0], rate: 90 / bpm, playing: true, loop: null});
    expect(clock.tempoClock?.timeAtBeat(0)).toBeCloseTo(1);
    expect(clock.tempoClock?.timeAtBeat(4)).toBeCloseTo(1 + 4 * 60 / 90);
    expect(clock.reader.positionAt(1 + 4 * 60 / 90)).toBeCloseTo(expected[1]);
  });

  it('resolves groups of three subdivisions without defaulting to the longest shared multiple', async () => {
    const result = await detectTempo(accented([1, .38, .32], 96, 1 / 6), rate);
    expect(result.bpm).toBeCloseTo(120);
    expect(result.grid.beats).toHaveLength(32);
    expect(result.grid.beats[0]).toBeCloseTo(.035, 4);
  });

  it('can constrain a five-beat pattern and leaves the bar phase unknown on unaccented audio', async () => {
    const pattern = [.4, .4, .4, 1, .4];
    const {grid} = await detectTempo(accented(pattern, 25), rate, {beatsPerBar: 5});
    expect(grid.downbeats).toEqual(grid.beats.filter((_, i) => i % 5 === 3));
    const clock = new StretchClock({currentTime: 0} as AudioContext, 12.5, BeatGrid.fromJSON(grid.toJSON()));
    clock.commit({time: 0, position: grid.downbeats![0], rate: 1, playing: true, loop: null});
    expect(clock.tempoClock!.positionAt(2.5)).toMatchObject({bar: 1, beatInBar: 0});
    expect((await detectTempo(clickTrain(100, 12, rate), rate, {beatsPerBar: 5})).grid.downbeats).toBeUndefined();
  });

  it('honours actual sample rates and keeps legacy and offline fallback selectors on the native path', async () => {
    const sr = 96000;
    const input = clickTrain(144, 4, sr);
    const result = await detectTempo(input, sr);
    expect(result.bpm).toBeCloseTo(144);
    for (const engine of ['music-tempo', 'realtime'] as const) {
      expect(await detectTempo(input, sr, {engine})).toEqual(result);
    }
  });

  it('does not claim periodic evidence in a sustained tone, uniform noise or short recording', async () => {
    for (const samples of [sine(440, 4, rate), whiteNoise(4, rate), accented([1], 2), new Float32Array()]) {
      const {bpm, confidence, grid} = await detectTempo(samples, rate);
      expect(confidence).toBe(0);
      expect(bpm).toBe(120);
      expect(grid.downbeats).toBeUndefined();
      expect(grid.beats[0]).toBe(0);
    }
  });

  it('rejects invalid units, channel shape and contradictory analysis bounds', async () => {
    const pcm = new Float32Array(32);
    for (const sr of [0, -1, NaN, Infinity]) await expect(detectTempo(pcm, sr)).rejects.toThrow(RangeError);
    await expect(detectTempo([], rate)).rejects.toThrow(RangeError);
    await expect(detectTempo([pcm, pcm.subarray(1)], rate)).rejects.toThrow(RangeError);
    for (const options of [{beatsPerBar: 2.5}, {minBpm: 150, maxBpm: 90}, {maxBpm: Infinity}, {minBpm: 0}]) {
      await expect(detectTempo(pcm, rate, options)).rejects.toThrow(RangeError);
    }
  });
});

it('hears repeating bass changes below equally strong drum hits', async () => {
  const pcm = accented([1], 24);
  let phase = 0;
  for (let i = 0; i < pcm.length; i++) {
    const bar = Math.floor((i / rate - .535) / 2);
    phase += 2 * Math.PI * (bar % 2 ? 98 : 147) / rate;
    pcm[i] += .08 * Math.sin(phase);
  }
  const {grid} = await detectTempo(pcm, rate);
  expect(grid.beats).toHaveLength(24);
  expect(grid.downbeats).toHaveLength(6);
  for (let i = 0; i < 6; i++) expect(grid.downbeats![i]).toBeCloseTo(.535 + 2 * i, 2);
});
