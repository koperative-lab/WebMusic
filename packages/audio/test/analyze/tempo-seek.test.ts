import {readFileSync} from 'node:fs';
import {describe, expect, it, vi} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import {createTempoTracker} from '../../src/analyze/headless/tempo-tracker';
import {parseWav} from '../../src/io/wav';
import {resamplePitch} from '../../src/play/core/pitch-resample';

// Some of these read minutes of sound, on a machine shared with other tests.
vi.setConfig({testTimeout: 120_000});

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
    [109, 112], [113, 112], [161, 120], [162, 120], [168, 120], [181, 120],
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
  // A seek just before the repeating bass line, at the same sample as
  // the live regression. Rounding to a whole second masks the octave slip.
  const bassLine = 5330334 / sampleRate;
  // Approximate mean quarter-note rates from the score. Each excerpt
  // starts on a fresh input clock. The score never enters the detector.
  it.each([
    [.4, 8, 117], [.45, 8, 117], [.55, 6, 117],
    [.875, 117, 120], [.9, 117, 120], [.9, 121, 122], [1.5, 121, 122],
    // Off-grid entrances where a strong path through every other note
    // used to replace a steady pulse, or paired notes doubled it.
    [1, 7173865 / sampleRate, 122], [1, 5345909 / sampleRate, 123],
    [1.16, 5241704 / sampleRate, 121],
    [.734, bassLine, 122], [.891, bassLine, 122], [1.054, bassLine, 122],
    [1.19, bassLine, 122], [1.5, bassLine, 122], [2, bassLine, 122],
    [.41, 23, 124], [.45, 31, 120], [.45, 41, 120], [.45, 112, 116], [.45, 162, 122],
    [.48, 36, 117], [.5, 25, 123], [.5, 36, 117], [.5, 53, 128], [.5, 152, 120], [.5, 168, 122],
    [.5, 7, 117], [.5, 23, 124], [.5, 104, 115], [.5, 113, 117], [.5, 179, 120],
    [.55, 169, 121], [.6, 169, 121],
    [.625, 24, 124], [.661, 24, 124], [.666667, 24, 124],
    [.68, 168, 121], [.68, 169, 121], [.7, 181, 120],
    [1, 157, 122], [1.125, 117, 120], [1.25, 50, 124], [1.25, 107, 112],
    [1.375, 22, 124], [1.375, 73, 113], [1.414, 22, 124], [1.5, 22, 124], [1.8, 79, 117],
    [2, 23, 124], [2, 104, 115], [2, 113, 117], [2, 179, 120], [2, 181, 120],
    [2, 11, 121], [2, 154, 121], [2.25, 154, 121], [2.333, 154, 121],
    [2.5, 16, 124], [2.5, 17, 124], [2.5, 155, 122], [2.5, 157, 122],
    [2.75, 61, 127], [3, 61, 127],
    [3, 7, 117], [3, 23, 124], [3, 104, 115], [3, 113, 117], [3, 179, 120],
  ])('recovers the pulse at %f speed after a cold seek to %f seconds', async (speed, start, reference) => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const audio = excerpt(start);
    const result = await detectTempo(audio, rate);
    expect(result.confidence).toBeGreaterThan(0);
    expect(Math.abs(result.bpm / (scale * reference) - 1)).toBeLessThan(.07);
    const tracker = createTempoTracker({sampleRate: rate});
    tracker.reset(start / scale);
    let frames = 0, tracking = 0, close = 0, run = 0, longest = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if (state.seconds * scale < start + 4) continue;
      frames++;
      const ratio = state.bpm / (scale * reference);
      if (state.grid) {
        tracking++;
        expect(state.grid.beats[0]).toBeGreaterThanOrEqual(start / scale);
        expect(state.nextBeat).toBeGreaterThan(state.seconds);
        if (Math.abs(ratio - 1) < .15) close++;
      }
      if (state.grid && (ratio < .64 || ratio > 1.65)) run += 4096 / sampleRate;
      else run = 0;
      longest = Math.max(longest, run);
    }
    expect(longest).toBeLessThan(2);
    expect(tracking / frames).toBeGreaterThan(.5);
    // Count missing forecasts, including the quiet entrance near 50 s,
    // the partially cut chord at 61 s and rests at 104–113 s. Keep the
    // same limit on sustained wrong levels through all three.
    const minimum = start === 104 || start === 113 ? .3 : start === 50 ? .65 : start === 61 ? .5 : .75;
    expect(close / frames).toBeGreaterThan(minimum);
  });

  it.each([
    [2, 2700415 / sampleRate, 127],
    [.4, 169, 121], [.625, 29, 121], [.625, 107, 112], [.68, 24, 124], [.82, 21, 124], [2.4, 159, 122],
  ])('recovers from competing accents at %f speed from %f s', (speed, start, reference) => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const tracker = createTempoTracker({sampleRate: rate});
    // A reset to a different origin cannot reveal the source position.
    tracker.reset(3.25);
    const audio = excerpt(start);
    let total = 0, matching = 0, wrong = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if ((state.seconds - 3.25) * scale < 4) continue;
      total++;
      const ratio = state.bpm / (reference * scale);
      if (Math.abs(ratio - 1) < .15) matching++;
      wrong = state.grid && (ratio < .64 || ratio > 1.65) ? wrong + 4096 / sampleRate : 0;
      expect(wrong).toBeLessThanOrEqual(2);
      if (state.grid) expect(state.nextBeat).toBeGreaterThan(state.seconds);
    }
    expect(matching / total).toBeGreaterThan(.65);
  });

  it.each([
    [.41, 14, 122], [.7, 79, 117], [1.1, 108, 112], [1.375, 69, 117], [2.875, 119, 122],
    // A third, twice and half of the beat explain these almost as well.
    [1, 48, 121], [1, 70, 115], [1, 119, 122], [1, 188, 121],
  ])('checks the offline pulse over the full excerpt at %f speed from %i s', async (speed, start, reference) => {
    const rate = Math.round(sampleRate * speed);
    const {bpm, grid, confidence} = await detectTempo(excerpt(start), rate);
    expect(confidence).toBeGreaterThan(0);
    expect(Math.abs(bpm * sampleRate / (rate * reference) - 1)).toBeLessThan(.1);
    expect(Math.abs(grid.beats.length / (16 * reference / 60) - 1)).toBeLessThan(.15);
  });

  it.each([1.6, 1.75, 2, 2.1, 2.25])('keeps all eight opening quarters under triplets at %f speed', async speed => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const {grid} = await detectTempo(excerpt(11), rate);
    // The first two bars play at 120 BPM. Counting every other note of
    // each triplet inflates the excerpt average and shifts the markers.
    expect(grid.beats.length).toBeGreaterThanOrEqual(8);
    for (let i = 0; i < 8; i++) expect(Math.abs(grid.beats[i] * scale - i / 2)).toBeLessThan(.05);
  });

  it.each([.875, .9, .925, 1])('keeps the quarter through a change of subdivision at %f speed', speed => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const audio = excerpt(81);
    const tracker = createTempoTracker({sampleRate: rate});
    tracker.reset(81 / scale);
    let frames = 0, close = 0, after = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      const position = state.seconds * scale;
      if (position < 85) continue;
      // The score holds 112 until 92.32 s, then jumps to 142. Allow
      // the causal estimate to lag that jump, but never halve the pulse.
      if (position < 92.32) {
        frames++;
        if (state.grid && Math.abs(state.bpm / (112 * scale) - 1) < .1) close++;
      } else if (state.grid) {
        after++;
        expect(state.bpm / (142 * scale)).toBeGreaterThan(.64);
      }
      // Once the lower accents have closed two triplets, the last
      // second should follow the faster pulse without losing the grid.
      if (position >= 96) {
        expect(state.status).toBe('tracking');
        expect(Math.abs(state.bpm / (142 * scale) - 1)).toBeLessThan(.1);
      }
    }
    expect(close / frames).toBeGreaterThan(.85);
    expect(after).toBeGreaterThan(25);
  });

  it.each([.875, .9, .925, 1])('returns to the slower pulse through weak extra attacks at %f speed', speed => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const tracker = createTempoTracker({sampleRate: rate});
    tracker.reset(81 / scale);
    // Retain the fast phrase in the history. Restarting at the return
    // would leave the slow pulse uncontested. Use the player block size.
    const audio = channelData.map(channel => channel.subarray(81 * sampleRate, 123 * sampleRate));
    let frames = 0;
    for (let i = 0; i < audio[0].length; i += 1024) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 1024)));
      if (state.seconds * scale < 111) continue;
      expect(state.status).toBe('tracking');
      expect(Math.abs(state.bpm / (112 * scale) - 1)).toBeLessThan(.1);
      expect(state.nextBeat).toBeGreaterThan(state.seconds);
      frames++;
    }
    expect(frames).toBeGreaterThan(500);
  });

  it.each([
    [.6, 164], [.72, 27], [.78, 27], [.925, 26], [.95, 26], [.95, 27], [1, 26],
    [1.375, 28], [2.333, 28], [2.4, 29], [2.5, 28],
  ])('keeps a shared pulse through pairs and triplets at %f speed from %i s', (speed, start) => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const audio = excerpt(start);
    // Exercise both the player and the batch analysis block sizes.
    for (const size of [1024, 4096]) {
      const tracker = createTempoTracker({sampleRate: rate});
      tracker.reset(start / scale);
      let frames = 0, tracked = 0, consecutive = 0, longest = 0;
      for (let i = 0; i < audio[0].length; i += size) {
        const state = tracker.push(audio.map(c => c.subarray(i, i + size)));
        if (state.seconds * scale < start + 4) continue;
        frames++;
        // Compare against the local quarters only after reading the estimate.
        const ratio = state.bpm / (125 * scale);
        if (state.status === 'tracking') {
          tracked++;
          expect(ratio).toBeGreaterThan(.64);
          expect(ratio).toBeLessThan(1.65);
          expect(state.nextBeat).toBeGreaterThan(state.seconds);
          if (Math.abs(ratio - 1) < .15) {
            longest = Math.max(longest, ++consecutive);
            continue;
          }
        }
        consecutive = 0;
      }
      expect(tracked / frames).toBeGreaterThan(.75);
      expect(longest * size / sampleRate).toBeGreaterThan(start === 26 ? 11 : 1);
    }
  });

  it.each([
    [.82, 74, 112], [.82, 76, 112], [.875, 76, 112], [.875, 78, 112],
    [.9, 76, 112], [.925, 50, 124], [.925, 76, 112], [.925, 77, 112],
  ])('retains the intervening beats after a missed attack at %f speed from %i s', (speed, start, reference) => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const audio = excerpt(start);
    for (const size of [1024, 4096]) {
      const tracker = createTempoTracker({sampleRate: rate});
      tracker.reset(start / scale);
      let frames = 0, near = 0, wrong = 0, worst = 0;
      for (let i = 0; i < audio[0].length; i += size) {
        const state = tracker.push(audio.map(c => c.subarray(i, i + size)));
        if (state.seconds * scale < start + 4) continue;
        frames++;
        if (state.status !== 'tracking') {
          wrong = 0;
          continue;
        }
        expect(state.nextBeat).toBeGreaterThan(state.seconds);
        const ratio = state.bpm / (reference * scale);
        if (Math.abs(ratio - 1) < .15) near++;
        wrong = ratio < .64 || ratio > 1.65 ? wrong + 1 : 0;
        worst = Math.max(worst, wrong);
      }
      // Lost estimates count against coverage even if no wrong tempo is reported.
      expect(near / frames).toBeGreaterThan(.75);
      expect(worst * size / sampleRate).toBeLessThan(2);
    }
  });

  it.each([[.52, 17], [.58, 166]])('keeps the beat at %f speed with extra attacks after %i seconds', (speed, start) => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const tracker = createTempoTracker({sampleRate: rate});
    const audio = excerpt(start);
    tracker.reset(start / scale);
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if (state.seconds * scale < start + 4) continue;
      // The score moves between 117 and 134 BPM in these two passages.
      expect(state.status).toBe('tracking');
      expect(Math.abs(state.bpm / (125 * scale) - 1)).toBeLessThan(.2);
    }
  });

  it.each([.48, .5, .52])('drops the doubled opening before the slowdown at %f speed', speed => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const tracker = createTempoTracker({sampleRate: rate});
    tracker.reset(103 / scale);
    const audio = excerpt(103);
    let close = 0, longest = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const frame = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if (frame.seconds * scale < 107) continue;
      expect(frame.status).toBe('tracking');
      const ratio = frame.bpm / (112 * scale);
      expect(ratio).toBeGreaterThan(.64);
      expect(ratio).toBeLessThan(1.65);
      close = Math.abs(ratio - 1) < .15 ? close + 4096 / sampleRate : 0;
      longest = Math.max(longest, close);
    }
    expect(longest).toBeGreaterThan(4);
  });

  it('returns from triplets to pairs after a break in the lower voice', () => {
    const rate = Math.round(sampleRate * .661), scale = rate / sampleRate;
    const tracker = createTempoTracker({sampleRate: rate});
    const audio = excerpt(72);
    tracker.reset(72 / scale);
    let near = 0, frames = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const frame = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if (frame.seconds * scale < 78) continue;
      frames++;
      const ratio = frame.bpm / (112 * scale);
      expect(ratio).toBeLessThan(1.65);
      if (Math.abs(ratio - 1) < .15) near++;
    }
    expect(near / frames).toBeGreaterThan(.85);
  });

  it.each([
    [1.375, 59, 129], [1.375, 60, 128], [1.414, 60, 128],
    [1.414, 61, 127], [1.42, 61, 127], [1.5, 60, 128],
  ])('keeps the faster supported grid at %f speed from %i seconds', async (speed, start, reference) => {
    const rate = Math.round(sampleRate * speed);
    const {bpm, grid, confidence} = await detectTempo(excerpt(start), rate);
    expect(confidence).toBeGreaterThan(0);
    expect(Math.abs(bpm / (rate / sampleRate * reference) - 1)).toBeLessThan(.07);
    expect(grid.beats.length).toBeGreaterThan(25);
    expect(grid.beats.length).toBeLessThan(42);
  });

  it.each([
    3551512, 3575123, 3599426, 3645974, 3669352, 3693516, 3717158, 3740638, 3787509,
  ])('follows the faster triplet pulse after sample %i', sample => {
    const tracker = createTempoTracker({sampleRate});
    tracker.reset(sample / sampleRate);
    let measured = 0, close = 0;
    for (let i = sample; i < sample + 16 * sampleRate && i < 98 * sampleRate; i += 1024) {
      const frame = tracker.push(channelData.map(c => c.subarray(i, i + 1024)));
      // The preceding section is at 112 BPM. Two groups of three
      // resolve the new pulse on the low attack near 95.27 s.
      if (frame.seconds < 95.5) continue;
      measured++;
      if (frame.grid && Math.abs(frame.bpm / 142 - 1) < .1) close++;
    }
    expect(measured).toBeGreaterThan(40);
    expect(close / measured).toBeGreaterThan(.8);
  });

  it('keeps the established pulse through a quiet anticipation after a seek', () => {
    const sample = 5747116;
    const tracker = createTempoTracker({sampleRate});
    tracker.reset(sample / sampleRate);
    let before = 0, after = 0;
    for (let i = sample; i < 137.27 * sampleRate; i += 1024) {
      const frame = tracker.push(channelData.map(c => c.subarray(i, i + 1024)));
      if (frame.seconds < 137.1) before = frame.bpm;
      else after = frame.bpm;
    }
    expect(before).toBeGreaterThan(110);
    expect(Math.abs(after / before - 1)).toBeLessThan(.04);
  });

  it.each([
    8887904, 8915250, 8938848, 8961433, 8983246,
    9006205, 9027019, 9049202, 9071630, 9093435,
  ])('follows the final ritardando after a seek to sample %i', sample => {
    const tracker = createTempoTracker({sampleRate});
    tracker.reset(sample / sampleRate);
    let first = 0, last = 0, outside = 0;
    for (let i = sample; i < 211.25 * sampleRate; i += 1024) {
      const frame = tracker.push(channelData.map(c => c.subarray(i, i + 1024)));
      if (frame.seconds < 209.5) continue;
      const early = frame.seconds < 210.568;
      if (early) first++;
      else last++;
      expect(frame.status).toBe('tracking');
      if (Math.abs(frame.bpm / (early ? 88 : 72) - 1) >= .15) outside += 1024 / sampleRate;
      expect(frame.nextBeat).toBeGreaterThan(frame.seconds);
    }
    expect(outside).toBeLessThan(.15);
    expect(first).toBeGreaterThan(35);
    expect(last).toBeGreaterThan(15);
  });

  // Freeze the exact sample positions from a playback ruler. Rounding
  // to whole seconds can include an earlier chord or drop a pickup.
  it.each([
    [333824, 120], [355819, 120], [470195, 120], [1102308, 123],
    [2487908, 125], [2510757, 130], [3060106, 116], [3139221, 112],
    [3249194, 112], [3480825, 112], [4619871, 114], [4841418, 112],
    [5266527, 122], [5337773, 123], [5453505, 118], [5601280, 117],
    [6056203, 120], [6080559, 120], [6475519, 120], [6935531, 122],
    [7156015, 122], [7201353, 122], [7244026, 120], [7438554, 121],
  ])('separates pairs and triplets after a seek to sample %i', (sample, pulse) => {
    const tracker = createTempoTracker({sampleRate});
    tracker.reset(sample / sampleRate);
    let measured = 0, close = 0, run = 0, worst = 0;
    for (let i = sample; i < sample + 16 * sampleRate; i += 1024) {
      const frame = tracker.push(channelData.map(c => c.subarray(i, i + 1024)));
      if (frame.seconds < sample / sampleRate + 4) continue;
      measured++;
      const ratio = frame.bpm / pulse;
      if (frame.grid) {
        expect(frame.grid.beats[0]).toBeGreaterThanOrEqual(sample / sampleRate);
        expect(frame.nextBeat).toBeGreaterThan(frame.seconds);
        if (Math.abs(ratio - 1) < .15) close++;
      }
      if (frame.grid && (ratio < .75 || ratio > 1.3)) run += 1024 / sampleRate;
      else run = 0;
      worst = Math.max(worst, run);
    }
    expect(worst).toBeLessThan(2);
    expect(close / measured).toBeGreaterThan(.5);
  });

  it('keeps the played triplets when adjacent attacks merge at triple speed', async () => {
    const rate = sampleRate * 3;
    const audio = excerpt(137);
    const {bpm, grid} = await detectTempo(audio, rate);
    // The recording slows down and recovers. Check the full grid,
    // then the steady part of the return on the live input clock.
    expect(Math.abs(bpm / 3 - 120)).toBeLessThan(10);
    expect(grid.beats.length).toBeGreaterThanOrEqual(26);
    expect(grid.beats.length).toBeLessThan(36);
    const tracker = createTempoTracker({sampleRate: rate});
    tracker.reset(137 / 3);
    let frames = 0, good = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      const at = state.seconds * 3;
      if (at < 144 || at >= 149) continue;
      frames++;
      if (state.grid && Math.abs(state.bpm / 360 - 1) < .1) good++;
    }
    expect(good / frames).toBeGreaterThan(.85);
  });

  it.each([.625, 2 / 3])('does not promote weak triplets over an established pulse at %f speed', speed => {
    const rate = Math.round(sampleRate * speed), scale = rate / sampleRate;
    const tracker = createTempoTracker({sampleRate: rate});
    const audio = excerpt(0);
    let tracked = 0, frames = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      if (state.seconds * scale < 8) continue;
      frames++;
      if (!state.grid) continue;
      expect(Math.abs(state.bpm / (120 * scale) - 1)).toBeLessThan(.2);
      tracked++;
    }
    expect(tracked / frames).toBeGreaterThan(.85);
  });

  it('checks a weak register change against the pulse before a rest at a fixed sample rate', () => {
    const speed = .75;
    // Align the excerpt with the same block boundaries as the full replay.
    const start = Math.floor(96 * sampleRate / (speed * 4096)) * 4096;
    const clip = channelData.map(c => c.subarray(start * speed, 119 * sampleRate));
    const audio = resamplePitch(clip, Math.ceil(clip[0].length / speed), speed);
    const tracker = createTempoTracker({sampleRate});
    tracker.reset(start / sampleRate);
    let frames = 0, tracked = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      const at = state.seconds * speed;
      if (at < 109 || at > 118) continue;
      frames++;
      if (!state.grid) continue;
      expect(Math.abs(state.bpm / (speed * 112) - 1)).toBeLessThan(.2);
      tracked++;
    }
    expect(tracked / frames).toBeGreaterThan(.75);
  });

  it('follows the pulse after a sample-aligned jump to the next downbeat', async () => {
    const audio = channelData.map(c => c.subarray(0, 12 * sampleRate));
    const {grid} = await detectTempo(audio, sampleRate);
    const target = grid.downbeats![1];
    expect(target).toBeCloseTo(2.066, 2);
    const tracker = createTempoTracker({sampleRate});
    const from = Math.floor(target * sampleRate);
    tracker.reset(from / sampleRate);
    let good = 0, frames = 0;
    for (let i = from; i < audio[0].length; i += 1024) {
      const state = tracker.push(audio.map(c => c.subarray(i, i + 1024)));
      // Two notes of each triplet give a convincing 3:2 reading. Check
      // the steady passage before the change around ten seconds.
      if (state.seconds < target + 3 || state.seconds >= 9.5) continue;
      frames++;
      if (state.grid && Math.abs(state.bpm / 120 - 1) < .1) good++;
    }
    expect(good / frames).toBeGreaterThan(.9);
  });

  // Read the same frames on a different clock. Both pitch and speed
  // change, without introducing another resampler or a tempo hint.
  it.each([
    [.4, 4], [.48, 4], [.5, 8], [.55, 4], [.6, 4], [.6, 8], [.625, 12], [2 / 3, 12], [.75, 16],
    [1.375, 4], [1.5, 4], [1.5, 16], [2, 12], [2.5, 4], [2.75, 4], [2.875, 32],
  ])(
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

  it.each([.4, .45, .5, .75, 1.5, 2, 3])('keeps the beat level at %f times the original speed', async speed => {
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
  });

  // The pianist slows down and stands almost still before the reprise, and for some bars nothing comes back.
  it.each([[1.07, false], [1.09, false], [.875, true]])('does not halve the beat at the slowdown before the reprise at %f times the speed', (speed, resampled) => {
    const music = channelData.map(c => c.subarray(0, 152 * sampleRate));
    const rate = resampled ? sampleRate : Math.round(sampleRate * speed);
    const audio = resampled ? resamplePitch(music, Math.ceil(music[0].length / speed), speed) : music;
    const tracker = createTempoTracker({sampleRate: rate});
    let run = 0, longest = 0;
    for (let i = 0; i < audio[0].length; i += 4096) {
      const {bpm} = tracker.push(audio.map(c => c.subarray(i, i + 4096)));
      run = bpm && bpm / speed < 75 ? run + 4096 / rate : 0;
      longest = Math.max(longest, run);
    }
    expect(longest).toBeLessThan(2);
  });
});
