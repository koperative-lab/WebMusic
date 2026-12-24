import {describe, expect, it, vi} from 'vitest';
import {detectTempo} from '../../src/analyze/api';
import {trackBeats} from '../../src/analyze/core/offline-beats';
import * as onset from '../../src/analyze/core/tempo-onsets';
import {createTempoTracker} from '../../src/analyze/headless';
import {alternatingPulse, arpeggio, crossRhythm, limitsFor, matchTimes, pulsePassage, secondaryAccents} from './beat-fixture';
import {clickTrain, silence} from './signals';

const sampleRate = 16000;

function follow(pcm: Float32Array) {
  const tracker = createTempoTracker({sampleRate});
  const locks = [];
  for (let i = 0; i < pcm.length; i += 512) {
    const state = tracker.push(pcm.subarray(i, i + 512));
    if (state.status === 'tracking') locks.push(state);
  }
  return locks;
}

describe('streaming pulse hierarchy', () => {
  it.each([75, 120, 152, 180, 212, 228])('preserves the secondary accent in a four-beat bar at %i BPM', async bpm => {
    const pcm = secondaryAccents(bpm, sampleRate);
    const live = createTempoTracker({sampleRate}).push(pcm);
    for (const result of [live, await detectTempo(pcm, sampleRate)]) {
      expect(result.bpm).toBeCloseTo(bpm, 0);
      expect(result.grid!.beats).toHaveLength(24);
      expect(result.grid!.downbeats).toHaveLength(6);
    }
  });

  it.each([
    [43, 16000, .4, 0], [60, 16000, .45, 1], [70, 16000, .45, 0],
    [79, 16000, .4, 1], [80, 16000, .4, 0], [81, 16000, .4, 1],
    [96, 16000, .45, 0], [110, 16000, .35, 1], [119, 44100, .45, 1],
    [120, 48000, .45, 0], [121, 16000, .45, 0], [128, 48000, .45, 0], [135, 16000, .45, 1],
  ])('agrees with the offline grid from the first lock at %i BPM and %i Hz', async (bpm, rate, weak, pickup) => {
    const period = 60 / bpm;
    const pcm = alternatingPulse(bpm, rate, weak, pickup);
    const tracker = createTempoTracker({sampleRate: rate, historySize: 8});
    let locks = 0;
    for (let i = 0; i < pcm.length; i += 512) {
      const state = tracker.push(pcm.subarray(i, i + 512));
      if (!state.grid) continue;
      if (!locks++) expect(state.seconds).toBeLessThan(7 * period);
      expect(state.bpm).toBeCloseTo(bpm, 0);
      const last = state.grid.beats.at(-1)!;
      expect(last - state.grid.beats.at(-2)!).toBeCloseTo(period, 3);
      // While an onset awaits confirmation the next forecast can be two
      // periods from the last confirmed marker.
      expect(state.nextBeat! - state.seconds).toBeCloseTo((1 - state.phase!) * period, 3);
    }
    expect(locks).toBeGreaterThan(0);
    const {grid} = await detectTempo(pcm, rate);
    expect(grid.bpm).toBeCloseTo(bpm, 0);
    expect(grid.beats).toHaveLength(20);
    grid.beats.forEach((time, i) => expect(time).toBeCloseTo(.025 + (i + pickup / 2) * period, 3));
    expect(tracker.flush().grid!.beats).toEqual(grid.beats.slice(-8));
  });

  it.each([42, 58, 202, 220, 228])('keeps the secondary accent with the downbeat first at %i BPM', async bpm => {
    const pcm = alternatingPulse(bpm / 2, sampleRate, .3, 0, .6);
    const {grid} = await detectTempo(pcm, sampleRate);
    expect(grid.beats).toHaveLength(40);
    expect(grid.bpm).toBeCloseTo(bpm, 0);
    const locks = follow(pcm);
    expect(locks.length).toBeGreaterThan(0);
    for (const state of locks) expect(Math.abs(state.bpm - bpm)).toBeLessThan(1);
  });

  it.each([[250, 240], [128, 120]])('regroups a steady %i pulse above a %i BPM limit', async (input, maxBpm) => {
    const pcm = clickTrain(input, 9, sampleRate);
    const live = createTempoTracker({sampleRate, maxBpm}).push(pcm);
    for (const state of [live, await detectTempo(pcm, sampleRate, {maxBpm})]) {
      expect(state.bpm).toBeCloseTo(input / 2, 0);
      const beats = state.grid!.beats;
      expect(beats.at(-1)! - beats.at(-2)!).toBeCloseTo(60 / state.bpm, 3);
    }
  });

  it('changes layers when steady fast attacks acquire and then lose alternating accents', () => {
    const tracker = createTempoTracker({sampleRate, historySize: 8});
    const fast = clickTrain(240, 6, sampleRate);
    const alternating = fast.map((x, i) => Math.floor(i * 4 / sampleRate) % 2 ? x * .45 : x);
    const first = tracker.push(fast);
    expect(first.bpm).toBeCloseTo(240);
    const slow = tracker.push(alternating);
    expect(slow.bpm).toBeCloseTo(120);
    expect(slow.grid!.beats).toEqual([8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5]);
    expect(tracker.push(fast).bpm).toBeCloseTo(240);
    expect(first.grid!.beats.at(-1)).toBeCloseTo(5.75);
  });

  it('keeps the strong phase when a weak pickup is followed by a missing subdivision', () => {
    const bpm = 116;
    const period = 60 / bpm;
    const data = silence(8, sampleRate);
    const hit = clickTrain(bpm, .005, sampleRate);
    for (let i = 0; i < 30; i++) {
      if (i === 4) continue;
      data.set(hit.map(x => i % 2 ? x : x * .35), Math.round((.025 + i * period / 2) * sampleRate));
    }
    const locks = follow(data);
    expect(locks.length).toBeGreaterThan(0);
    expect(Math.max(...locks.map(s => Math.abs(s.bpm - bpm)))).toBeLessThan(1);
    expect(locks.at(-1)!.grid!.beats).toHaveLength(15);
  });

  it.each([18, 24, 29, 30, 36, 39, 241, 250, 300, 301, 320, 360, 420])('follows an unhinted %i BPM pulse without a preset band', async bpm => {
    const pcm = clickTrain(bpm, Math.round(60 * sampleRate / bpm) * 16 / sampleRate, sampleRate);
    const live = createTempoTracker({sampleRate}).push(pcm);
    for (const result of [live, await detectTempo(pcm, sampleRate)]) {
      expect(result.confidence).toBeGreaterThan(0);
      expect(result.bpm).toBeCloseTo(bpm, 0);
      expect(result.grid!.beats).toHaveLength(16);
    }
  });

  it.each([[{}, 250], [{maxBpm: 240}, 125]] as const)('only regroups a running pulse when an explicit limit requires it (%j)', (limits, expected) => {
    const tracker = createTempoTracker({sampleRate, ...limits});
    expect(tracker.push(clickTrain(240, 6, sampleRate)).bpm).toBeCloseTo(240);
    const frame = tracker.push(clickTrain(250, 6, sampleRate));
    expect(frame.bpm).toBeCloseTo(expected);
    expect(frame.grid!.beats.at(-1)! - frame.grid!.beats.at(-2)!).toBeCloseTo(60 / expected, 3);
  });

  it('does not clamp an unsupported steady beat to the nearest search limit', async () => {
    const pcm = clickTrain(112, 8, sampleRate);
    const limits = {minBpm: 115, maxBpm: 125};
    expect((await detectTempo(pcm, sampleRate, limits)).confidence).toBe(0);
    expect(createTempoTracker({sampleRate, ...limits}).push(pcm).confidence).toBe(0);
  });

  it.each([
    [120, 3, .30, 0],
    [96, 2, .20, 0],
    [112, 3, .24, .5],
    [72, 3, .5, 0],
    [88, 4, .3, 0],
    [105, 2, .5, 0],
  ])('locks to the %i BPM bass pulse under %i notes per beat', async (bpm, divisions, level, pickup) => {
    const period = 60 / bpm;
    const pcm = arpeggio(bpm, divisions, level, pickup);
    const offline = await detectTempo(pcm, sampleRate);
    expect(Math.abs(offline.bpm - bpm)).toBeLessThan(1);
    expect(offline.grid.beats).toHaveLength(16);
    offline.grid.beats.forEach((time, i) => expect(Math.abs(time - (i + pickup) * period)).toBeLessThan(.03));
    const locks = follow(pcm);
    // Inspect every published estimate. A correct final BPM can hide an
    // initial double-time lock or repeated switches between 120 and 180.
    expect(locks.length).toBeGreaterThan(0);
    expect(locks[0].seconds).toBeLessThan((8 + pickup) * period);
    expect(Math.max(...locks.map(s => Math.abs(s.bpm - bpm)))).toBeLessThan(5);
    const last = locks[locks.length - 1];
    expect(last.seconds).toBeGreaterThan(15 * period);
    const tail = last.grid!.beats.slice(-6);
    expect(tail).toHaveLength(6);
    tail.forEach((time, i) => expect(Math.abs(time - (10 + pickup + i) * period)).toBeLessThan(.03));
  });

  it.each([
    [33, 'together', .46, .5], [63, 'treble', .46, 0], [80, 'missing', .46, .5],
    [92, 'changing', .24, 0], [116, 'together', .24, .5], [132, 'treble', .46, .5],
    [161, 'missing', .24, 0], [178, 'treble', .46, 0], [178, 'treble', .46, .5],
    [192, 'changing', .46, .5],
    [216, 'treble', .24, .5], [283, 'treble', .46, .5], [315, 'missing', .46, 0],
  ] as const)('keeps the quarter note through %i BPM interleaved voices (%s, level %f, pickup %f)', async (bpm, kind, level, pickup) => {
    const pcm = crossRhythm(bpm, kind, level, pickup);
    const result = await detectTempo(pcm, sampleRate);
    const beats = Array.from({length: 20}, (_, i) => (pickup + i) * 60 / bpm);
    if (bpm === 33) {
      // Nobody taps this slowly under triplets. They are the beat then, and
      // every quarter note is one of them.
      expect(Math.abs(result.bpm / (3 * bpm) - 1)).toBeLessThan(.04);
      expect(matchTimes(result.grid.beats, beats, 6 / bpm).misses).toBe(0);
    } else {
      expect(Math.abs(result.bpm / bpm - 1)).toBeLessThan(.04);
      expect(matchTimes(result.grid.beats, beats, 6 / bpm)).toMatchObject({misses: 0, extras: 0});
    }

    // At 33 BPM the live tracker counts the notes themselves, three to a beat, once it has heard enough of
    // them. The two fastest pieces are over within four seconds. Until then 15 notes a second leave no quiet
    // moment to tell them from noise, so that it shows the right pulse or none.
    const notes = bpm < 50 ? 3 : 1, short = bpm > 240;
    const tracker = createTempoTracker({sampleRate});
    let frames = 0, counted = 1;
    for (let i = 0; i < pcm.length; i += 512) {
      const state = tracker.push(pcm.subarray(i, i + 512));
      if (state.seconds * bpm / 60 < pickup + 8 || short && state.status !== 'tracking') continue;
      expect(state.status).toBe('tracking');
      if (Math.abs(state.bpm / bpm / notes - 1) < .08) counted = notes;
      expect(Math.abs(state.bpm / bpm / counted - 1)).toBeLessThan(.08);
      const next = (state.nextBeat! * bpm / 60 - pickup) * counted;
      expect(Math.abs(next - Math.round(next))).toBeLessThan(.18);
      frames++;
    }
    expect(counted).toBe(notes);
    if (!short) expect(frames).toBeGreaterThan(0);
  });

  // A figure of notes to the beat, or voices that cross. The second may drop a bass note, or change from two notes to three.
  const layers = (bpm: number, kind: number | Parameters<typeof crossRhythm>[1], level: number, pickup: number) =>
    typeof kind === 'number' ? arpeggio(bpm, kind, level, pickup) : crossRhythm(bpm, kind, level, pickup);

  // Nobody would tap some of these. Limits still ask for the beat itself: a note before the
  // first one is none, and the last ones may be hidden behind the notes between them.
  it.each([
    [33, 2, .24, .5], [44, 3, .46, .5], [33, 4, .46, 0], [283, 3, .46, 0],
    [33, 'together', .46, .5], [44, 'missing', .46, 0], [33, 'changing', .24, .5],
    [192, 'treble', .24, 0], [192, 'treble', .46, .5], [315, 'treble', .46, 0],
    [245, 'missing', .46, .5], [283, 'missing', .46, 0], [315, 'missing', .46, .5],
  ] as const)('finds the written beat within limits around %i BPM (%s, level %f, pickup %f)', async (bpm, kind, level, pickup) => {
    const {bpm: measured, grid, confidence} = await detectTempo(layers(bpm, kind, level, pickup), sampleRate, {minBpm: bpm / 1.4, maxBpm: 1.4 * bpm});
    expect(confidence).toBeGreaterThan(0);
    expect(Math.abs(measured / bpm - 1)).toBeLessThan(.04);
    expect(grid.beats).toHaveLength(typeof kind === 'number' ? 16 : 20);
    grid.beats.forEach((time, i) => expect(Math.abs(time * bpm / 60 - pickup - i)).toBeLessThan(.15));
  });

  it.each([
    [33, 'changing', .46, .5], [192, 'treble', .46, .5], [283, 3, .46, 0],
  ] as const)('reads %i BPM at one of its levels without limits (%s, level %f, pickup %f)', async (bpm, kind, level, pickup) => {
    const {bpm: measured, confidence} = await detectTempo(layers(bpm, kind, level, pickup), sampleRate);
    expect(confidence).toBeGreaterThan(.3);
    expect(Math.min(...[1 / 4, 1 / 3, 1 / 2, 1, 2, 3, 4].map(ratio => Math.abs(measured / bpm / ratio - 1)))).toBeLessThan(.04);
  });

  it.each([
    [72, 4, .03, false],
    [166, 2, .03, true],
    [312, 3, 0, false],
  ] as const)('keeps the %i BPM accent through %i overlapping notes per beat', async (bpm, divisions, jitter, omit) => {
    const period = 60 / bpm;
    const pcm = silence(33 * period, sampleRate);
    // An upper octave subdivides the pulse. Omit every seventh accent
    // in one passage, including its last beat, but keep the offbeats.
    for (let beat = 0; beat < 32; beat++) {
      for (let j = 0; j < divisions; j++) {
        if (omit && !j && beat % 7 === 3) continue;
        const time = (beat + .25 + j / divisions + jitter * Math.sin(3 * beat + j)) * period;
        const start = Math.round(time * sampleRate);
        for (let k = 0; k < .2 * sampleRate && start + k < pcm.length; k++) {
          const t = k / sampleRate, angle = 2 * Math.PI * t * (j ? 440 : 220);
          pcm[start + k] += (j ? .36 : 1) * Math.exp(-t / .028) * (Math.sin(angle) + .4 * Math.sin(2 * angle));
        }
      }
    }
    const {bpm: measured, grid, confidence} = await detectTempo(pcm, sampleRate, limitsFor(bpm));
    expect(confidence).toBeGreaterThan(0);
    expect(Math.abs(measured / bpm - 1)).toBeLessThan(.04);
    expect(grid.beats).toHaveLength(omit ? 31 : 32);
    grid.beats.forEach((time, i) => expect(Math.abs(time / period - .25 - i)).toBeLessThan(.1));
  });

  it('reads a syncopated pulse with weak offbeats at either of its levels', async () => {
    const pcm = silence(16, sampleRate);
    // Four bars at 60 BPM. Leave out beat three and the first offbeat.
    for (let i = 0; i < 16; i++) {
      if (i % 4 !== 2) pcm[(i + .25) * sampleRate] = 1 + .3 * Math.sin(3 * i);
      if (i % 4 !== 0) pcm[(i + .75) * sampleRate] = .45 * (1 + .3 * Math.cos(i));
    }
    // Notes at every half make 120 BPM as good a reading as 60, and the more
    // ordinary one is reported. A limit chooses the other.
    const beats = Array.from({length: 16}, (_, i) => i + .25);
    const both = await detectTempo(pcm, sampleRate), slow = await detectTempo(pcm, sampleRate, {maxBpm: 90});
    expect(both.bpm).toBeCloseTo(120);
    expect(matchTimes(both.grid.beats, beats, .01).misses).toBe(0);
    expect(slow.bpm).toBeCloseTo(60);
    expect(slow.confidence).toBeGreaterThan(0);
    expect(matchTimes(slow.grid.beats, beats, .01)).toMatchObject({misses: 0, extras: 0});
  });

  it.each([178, 192, 216, 245, 283])('keeps a bass beat under rapid sixteenths at %i BPM', async bpm => {
    const pcm = arpeggio(bpm, 4, .46);
    const result = await detectTempo(pcm, sampleRate);
    expect(Math.abs(result.bpm / bpm - 1)).toBeLessThan(.035);
    expect(result.grid.beats).toHaveLength(16);
    const locks = follow(pcm).filter(s => s.seconds * bpm / 60 >= 8);
    for (const state of locks) {
      expect(Math.abs(state.bpm / bpm - 1)).toBeLessThan(.09);
    }
    // Three seconds with 19 notes in each are too short to tell them from noise.
    if (bpm > 250) return;
    expect(locks.length).toBeGreaterThan(0);
    const last = createTempoTracker({sampleRate}).push(pcm);
    expect(Math.abs(last.bpm / bpm - 1)).toBeLessThan(.06);
  });

  it('avoids binary/ternary jumps over dense unaccented triplets with timing jitter', () => {
    const pcm = silence(9, sampleRate);
    const hit = clickTrain(120, .005, sampleRate);
    for (let i = 0; i < 54; i++) {
      const time = .04 + i / 6 + .008 * Math.sin(4 * i);
      pcm.set(hit.map(x => x * (.75 + .18 * Math.cos(i))), Math.round(time * sampleRate));
    }
    const locks = follow(pcm);
    expect(locks[0].seconds).toBeLessThan(3.5);
    const first = locks[0].grid!.beats[0];
    for (const {bpm, grid} of locks) {
      expect(Math.abs(bpm - 120)).toBeLessThan(6);
      const elapsed = (grid!.beats.at(-1)! - first) / .5;
      expect(Math.abs(elapsed - Math.round(elapsed))).toBeLessThan(.08);
    }
  });

  it('keeps a genuinely fast pulse with no competing accents', () => {
    const bpm = 196;
    const locks = follow(clickTrain(bpm, 6, sampleRate));
    expect(locks.length).toBeGreaterThan(0);
    expect(locks[0].seconds).toBeLessThan(2);
    expect(Math.max(...locks.map(s => Math.abs(s.bpm - bpm)))).toBeLessThan(3);
  });
});

describe('tempo from the attacks without search limits', () => {
  it.each([35, 80, 135])('recovers %i BPM when every fifth main attack is absent', bpm => {
    const period = 60 / bpm;
    const notes = [];
    for (let beat = 0; beat < 16; beat++) {
      if ((beat + 1) % 5) notes.push({time: beat * period, strength: 1, bass: .05});
      notes.push({time: (beat + .5) * period, strength: .4, bass: .03});
    }
    onset.normalizePulseLevels(notes);
    const detected = vi.spyOn(onset, 'tempoOnsets').mockReturnValueOnce(notes);
    try {
      const {minBpm = 0, maxBpm = Infinity} = limitsFor(bpm);
      expect(trackBeats([new Float32Array(1)], 16000, minBpm, maxBpm)?.bpm).toBeCloseTo(bpm);
    } finally {
      detected.mockRestore();
    }
  });

  it.each([
    [49, 'pairs'], [99, 'secondary'], [151, 'accent'], [198, 'missing'],
    [244, 'anticipation'], [310, 'swing'],
  ] as const)('finds the %i BPM pulse with %s', async (bpm, pattern) => {
    const {pcm, start, period} = pulsePassage(bpm, pattern);
    const result = await detectTempo(pcm, sampleRate, bpm === 310 ? limitsFor(bpm) : {});
    expect(Math.abs(result.bpm / bpm - 1)).toBeLessThan(.04);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.grid.beats).toHaveLength(24);
    result.grid.beats.forEach((at, i) => expect(Math.abs((at - start) / period - i)).toBeLessThan(.05));
  });

  it.each([
    [49, 'missing', 98], [99, 'secondary', 198], [151, 'accent', 75.5],
    [198, 'pairs', 99], [244, 'anticipation', 488], [310, 'swing', 620],
    [99, 'missing', 0], [198, 'anticipation', 0], [310, 'swing', 0],
  ] as const)('stays on %i BPM through %s (previous tempo %s, zero for a cold start)', (bpm, pattern, previous) => {
    const {pcm, start, period} = pulsePassage(bpm, pattern, previous);
    const tracker = createTempoTracker({sampleRate});
    const readings = [];
    for (let i = 0; i < pcm.length; i += 768) {
      const state = tracker.push(pcm.subarray(i, i + 768));
      if (state.seconds >= start + 9 * period) readings.push(state);
    }
    // Include gaps and every intermediate estimate, even if the final
    // estimate would eventually be correct.
    expect(readings.length).toBeGreaterThan(30);
    expect(Math.max(...readings.map(s => Math.abs(s.bpm / bpm - 1)))).toBeLessThan(.04);
    for (const state of readings) {
      const beat = (state.nextBeat! - start) / period;
      expect(Math.abs(beat - Math.round(beat))).toBeLessThan(.06);
    }
  });

  // No pause announces the new tempo. The last beats of the old section
  // are still in the tracker when the next section omits a beat or adds
  // a secondary accent. Vary both level and timing independently.
  // At exactly twice the tempo, accents on every second note go on with
  // the old beat. The live tracker keeps it where the new one is too
  // quick to tap.
  it.each([
    [215, 430, 'pairs', .012], [215, 430, 'pairs', .034],
    [215, 430, 'missing', .034], [73, 146, 'missing', .034], [108, 54, 'secondary', .034],
    // The pulse doubles and every fourth beat is missing. The earlier
    // half-time accents remain in the long window after the new lock.
    [47, 23.5, 'missing', .034],
    [249, 124.5, 'secondary', .034], [272, 136, 'anticipation', .034],
    // A very steady first section and its half-speed continuation
    // also support a false lag of three of the original beats.
    [174, 348, 'pulse', .012], [174, 348, 'pairs', .012], [174, 348, 'secondary', .012],
    [174, 348, 'accent', .012], [174, 348, 'anticipation', .012],
  ] as const)('recovers the %s BPM pulse directly after %s BPM with %s', (bpm, previous, pattern, jitter) => {
    const {pcm, start, period, rate} = pulsePassage(bpm, pattern, previous, true, jitter);
    const tracker = createTempoTracker({sampleRate: rate});
    for (let i = 0; i < pcm.length; i += 768) {
      const state = tracker.push(pcm.subarray(i, i + 768));
      if (state.seconds < start + 9 * period) continue;
      expect(state.status).toBe('tracking');
      const level = bpm > 240 ? 1 / 2 : 1;
      expect(Math.abs(state.bpm / bpm / level - 1)).toBeLessThan(.04);
      const beat = (state.nextBeat! - start) / period * level;
      expect(Math.abs(beat - Math.round(beat))).toBeLessThan(.12);
    }
  });
});
