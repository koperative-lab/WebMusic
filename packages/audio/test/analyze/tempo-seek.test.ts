import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import {createTempoTracker} from '../../src/analyze/headless/tempo-tracker';
import {parseWav} from '../../src/io/wav';

// The uninterrupted tracker can coast on earlier beats through an ambiguous
// entrance. Start with no context, as after a seek in a player. The score
// supplies the reference pulse only for the assertions, never the detector.
const bytes = readFileSync(new URL('../../../../doc/public/wav/Arabesque No.1.wav', import.meta.url));
const {sampleRate, channelData} = parseWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const excerpt = (start: number) => channelData.map(channel => channel.subarray(start * sampleRate, (start + 16) * sampleRate));

describe.each([{}, {minBpm: 40, maxBpm: 240}])('Arabesque with limits %j', limits => {
  it.each([
    [23, 125], [25, 125], [28, 125], [30, 120], [71, 112], [75, 112],
    [32, 120], [37, 120], [42, 120], [174, 120], [175, 120],
    [109, 112], [113, 112], [161, 120], [168, 120], [181, 120],
  ])('keeps the played pulse after seeking to %i seconds', (start, reference) => {
    const audio = excerpt(start);
    const tracker = createTempoTracker({sampleRate, ...limits});
    tracker.reset(start);
    let frames = 0, tracked = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if (state.seconds < start + 4) continue;
      frames++;
      if (!state.grid) continue;
      tracked++;
      expect(state.grid.beats[0]).toBeGreaterThanOrEqual(start);
      expect(Math.abs(state.bpm / reference - 1)).toBeLessThan(.25);
    }
    expect(tracked / frames).toBeGreaterThan(.85);
  });

  it.each([[104, 112], [179, 120]])('does not lock to the opening subdivisions at %i seconds', (start, reference) => {
    const tracker = createTempoTracker({sampleRate, ...limits});
    tracker.reset(start);
    const audio = excerpt(start);
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      // The first entrance includes a rest. Allow time for a new pulse,
      // then require continuous coverage as well as the right beat layer.
      if (state.seconds < start + 4) continue;
      if (state.seconds >= start + 6) expect(state.status).toBe('tracking');
      if (state.grid) expect(Math.abs(state.bpm / reference - 1)).toBeLessThan(.1);
    }
  });

  it.each([137, 138, 140, 141])('regroups the triplets after the slowdown at %i seconds', start => {
    const tracker = createTempoTracker({sampleRate, ...limits});
    tracker.reset(start);
    const audio = excerpt(start);
    let matching = 0, frames = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if (state.seconds < 144 || state.seconds >= 149) continue;
      frames++;
      if (Math.abs(state.bpm - 120) < 8) matching++;
    }
    expect(matching / frames).toBeGreaterThan(.9);
  });

  it.each([69, 71, 80, 101, 156])('does not count intermittent subdivisions as beats from %i seconds', async start => {
    const {bpm, confidence, grid} = await detectTempo(excerpt(start), sampleRate, limits);
    expect(confidence).toBeGreaterThan(0);
    // The passage includes rubato. Check coverage as well as mean tempo.
    expect(Math.abs(bpm - 120)).toBeLessThan(24);
    expect(grid.beats.length).toBeGreaterThan(16);
    expect(grid.beats.length).toBeLessThan(40);
  });
});

describe('the recorded pulse at different playback rates', () => {
  // Read the same frames on a different clock. Both pitch and speed
  // change, without introducing another resampler or a tempo hint.
  it.each([[.4, 4], [.5, 8], [.75, 16], [1.5, 16], [2, 12], [2.875, 32]])(
    'recognises the opening triplets at %f speed from only %i seconds of the source',
    async (speed, length) => {
      const rate = Math.round(sampleRate * speed);
      const clip = channelData.map(c => c.subarray(0, length * sampleRate));
      const {bpm, confidence, grid} = await detectTempo(clip, rate);
      expect(confidence).toBeGreaterThan(0);
      expect(Math.abs(bpm * sampleRate / rate - 120)).toBeLessThan(12);
      expect(grid.beats.length).toBeGreaterThan(length * 1.5);
      expect(grid.beats.length).toBeLessThan(length * 2.5);
    },
  );

  it.each([.4, .5, .75, 1.5, 2, 3])('keeps the beat level at %f times the original speed', async speed => {
    const rate = Math.round(sampleRate * speed);
    const scale = rate / sampleRate;
    const result = await detectTempo(channelData, rate);
    expect(result.confidence).toBeGreaterThan(0);
    expect(Math.abs(result.bpm / scale - 120)).toBeLessThan(5);
    // A correct mean can hide an incomplete grid or a long octave jump.
    expect(Math.abs(result.grid.beats.length - 423)).toBeLessThan(20);
    expect(result.grid.beats[0] * scale).toBeLessThan(1);
    expect(result.grid.beats.at(-1)! * scale).toBeGreaterThan(205);

    const tracker = createTempoTracker({sampleRate: rate});
    const passages = [[4, 52], [52, 98], [145, 202]].map(([from, to]) => ({from, to, good: 0, frames: 0}));
    let run = 0, longest = 0;
    for (let i = 0; i < channelData[0].length; i += 4096) {
      const frame = tracker.push(channelData.map(channel => channel.subarray(i, i + 4096)));
      const at = frame.seconds * scale;
      if (at < 4 || at > 211) continue;
      const tempo = frame.bpm / scale;
      if (tempo && (tempo < 75 || tempo > 190)) run += 4096 / sampleRate;
      else run = 0;
      longest = Math.max(longest, run);
      // Include lost frames in the denominator. Check the reprise
      // separately so a good opening cannot mask an incorrect return.
      for (const passage of passages) {
        if (at < passage.from || at >= passage.to) continue;
        passage.frames++;
        if (Math.abs(tempo - 120) < 20) passage.good++;
      }
    }
    expect(longest).toBeLessThan(2);
    for (const {good, frames} of passages) expect(good / frames).toBeGreaterThan(.85);
  }, 60_000);
});
