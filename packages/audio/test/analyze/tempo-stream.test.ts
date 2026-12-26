import {describe, expect, it} from 'vitest';
import {BeatGrid} from '../../src/core';
import {StreamingBeats} from '../../src/analyze/core/streaming-beats';
import {StreamingTempoOnsets, type Pulse} from '../../src/analyze/core/tempo-onsets';
import {createTempoTracker, type TempoTrackerSnapshot} from '../../src/analyze/headless';
import {beatFixture} from './beat-fixture';
import {clickTrain, silence, sine, whiteNoise} from './signals';

const sampleRate = 16000;

function clicks(times: number[], accents?: number[]) {
  const data = silence(times[times.length - 1] + .2, sampleRate);
  const hit = clickTrain(120, .005, sampleRate);
  times.forEach((time, i) => {
    const start = Math.round(time * sampleRate);
    for (let j = 0; j < hit.length; j++) data[start + j] = hit[j] * (accents?.[i] ?? 1);
  });
  return data;
}

describe('streaming tempo and beat tracking', () => {
  it('reports phase and the next beat from the sample clock before the stream ends', () => {
    const tracker = createTempoTracker({sampleRate});
    expect(tracker.snapshot).toMatchObject({status: 'listening', seconds: 0, bpm: 0, confidence: 0});
    expect(tracker.snapshot.nextBeat).toBeUndefined();
    const data = clickTrain(120, 5.25, sampleRate);
    for (let i = 0; i < data.length; i += 128) tracker.push(data.subarray(i, i + 128));
    const state = tracker.snapshot;
    expect(state.status).toBe('tracking');
    expect(state.seconds).toBe(5.25);
    expect(state.bpm).toBeCloseTo(120, 0);
    expect(state.phase).toBeCloseTo(.5, 1);
    expect(state.nextBeat).toBeCloseTo(5.5, 2);
    expect(state.confidence).toBeGreaterThan(0);
    expect(state.confidence).toBeLessThanOrEqual(1);
    expect(state.grid).toBeInstanceOf(BeatGrid);
    expect(state.grid!.bpm).toBe(state.bpm);
    expect(state.grid!.beats.at(-1)).toBeCloseTo(5, 2);
  });

  it('is independent of chunk boundaries and caller buffer reuse, including the final attack', () => {
    const rate = 44100;
    const data = clickTrain(100, 6.01, rate);
    const whole = createTempoTracker({sampleRate: rate});
    const stream = createTempoTracker({sampleRate: rate});
    whole.push(data);
    const lengths = [1, 127, 4096, 29, 511, 7, 8192];
    const buffer = new Float32Array(Math.max(...lengths));
    for (let i = 0, n = 0; i < data.length; n++) {
      const block = buffer.subarray(0, Math.min(data.length - i, lengths[n % lengths.length]));
      block.set(data.subarray(i, i + block.length));
      stream.push(block);
      block.fill(0);
      i += block.length;
    }
    expect(stream.snapshot).toEqual(whole.snapshot);
    const end = stream.flush();
    expect(end).toEqual(whole.flush());
    expect(end.seconds).toBeCloseTo(6.01, 9);
    expect(end.grid!.beats.at(-1)).toBeCloseTo(6, 2);
    expect(stream.flush()).toEqual(end);
    expect(() => stream.push(data)).toThrow();
  });

  it.each([[3, 1], [5, 2]])('locates bar starts in %i despite a pickup and opposite polarity', (meter, pickup) => {
    // Infer simple triple meter. Five-beat bars require an explicit constraint.
    const tracker = createTempoTracker({sampleRate, beatsPerBar: meter === 3 ? undefined : meter});
    const beats = Array.from({length: 6 * meter + pickup}, (_, i) => .09 + i * .5);
    const bars = beats.filter((_, i) => i % meter === pickup);
    const left = clicks(beats, beats.map(t => bars.includes(t) ? 1 : .35));
    const right = left.map(x => -x);
    const {grid, beatsPerBar} = tracker.push([left, right]);
    expect(beatsPerBar).toBe(meter);
    expect(grid!.downbeats).toHaveLength(bars.length);
    grid!.downbeats!.forEach((time, i) => {
      expect(time).toBeCloseTo(bars[i], 2);
      expect(grid!.beats).toContain(time);
    });
  });

  it('follows a gradual acceleration while keeping nonuniform intervals in the beat map', () => {
    const tracker = createTempoTracker({sampleRate});
    const beats = [.1];
    for (let i = 0; i < 25; i++) beats.push(beats[i] + 60 / (100 + 40 * i / 24));
    const {bpm, grid} = tracker.push(clicks(beats));
    expect(bpm).toBeGreaterThan(130);
    expect(bpm).toBeLessThan(145);
    expect(grid!.beats).toHaveLength(beats.length);
    expect(grid!.beatToSeconds(2.5)).toBeCloseTo((beats[2] + beats[3]) / 2, 2);
    expect(grid!.secondsToBeat(beats[24])).toBeCloseTo(24, 1);
  });

  it('recovers from abrupt changes in both directions without a restart', () => {
    const rate = 24000;
    const tracker = createTempoTracker({sampleRate: rate});
    for (const bpm of [120, 180, 100]) {
      const current = tracker.push(clickTrain(bpm, 6, rate));
      expect(current.status).toBe('tracking');
      expect(current.bpm).toBeCloseTo(bpm, 0);
      expect(current.grid!.beats.at(-1)).toBeCloseTo(current.seconds - 60 / bpm, 2);
    }
  });

  it('distinguishes recurring weak offbeats from a sustained doubling of tempo', () => {
    const tracker = createTempoTracker({sampleRate});
    const times = Array.from({length: 40}, (_, i) => i * .25);
    const weak = clicks(times, times.map((_, i) => i % 2 ? .2 : 1));
    const state = tracker.push(weak.subarray(0, 8 * sampleRate));
    expect(state.bpm).toBeCloseTo(120);
    expect(state.grid!.beats).toHaveLength(16);
    expect(state.grid!.beats.every(t => Math.abs(t * 2 - Math.round(t * 2)) < .01)).toBe(true);
    const faster = tracker.push(clickTrain(240, 4, sampleRate));
    expect(faster.bpm).toBeCloseTo(240);
    expect(faster.grid!.beats.at(-1)).toBeCloseTo(11.75, 2);
  });

  it('keeps the pulse through acceleration with quiet eighth notes between beats', () => {
    const tracker = createTempoTracker({sampleRate});
    const times: number[] = [];
    let start = 0;
    for (let i = 0; i < 40; i++) {
      const period = 60 / (80 + i);
      times.push(start, start + period / 2);
      start += period;
    }
    const data = clicks(times, times.map((_, i) => i % 2 ? .2 : 1));
    for (let i = 0; i < data.length; i += 1024) {
      const state = tracker.push(data.subarray(i, i + 1024));
      expect(state.bpm).toBeLessThan(125);
    }
    const {bpm, grid} = tracker.flush();
    expect(bpm).toBeGreaterThan(115);
    expect(grid!.beats).toHaveLength(40);
    grid!.beats.forEach((beat, i) => expect(beat).toBeCloseTo(times[2 * i], 2));
  });

  it('keeps old markers when a continuous rhythm slows down', () => {
    const tracker = createTempoTracker({sampleRate});
    const times = Array.from({length: 24}, (_, i) => i < 12 ? i / 2 : 6 + (i - 12) * 2 / 3);
    const {grid, bpm} = tracker.push(clicks(times));
    expect(bpm).toBeCloseTo(90, 1);
    expect(grid!.beats).toHaveLength(times.length);
    grid!.beats.forEach((time, i) => expect(time).toBeCloseTo(times[i], 2));
  });

  it('waits for evidence on both sides of a missing beat before filling it', () => {
    const tracker = createTempoTracker({sampleRate});
    const first = tracker.push(clickTrain(120, 4, sampleRate));
    const pending = tracker.push(silence(.5, sampleRate));
    expect(pending.grid).toBe(first.grid);
    expect(pending.confidence).toBeLessThan(first.confidence);
    const resumed = tracker.push(clickTrain(120, .2, sampleRate));
    expect(resumed.grid!.beats.slice(-3)).toEqual([3.5, 4, 4.5]);
  });

  it('respects search limits without reporting full confidence when strong attacks fall between beats', () => {
    const tracker = createTempoTracker({sampleRate, minBpm: 55, maxBpm: 65});
    const state = tracker.push(clickTrain(120, 10, sampleRate));
    expect(state.bpm).toBeCloseTo(60);
    expect(state.confidence).toBeGreaterThan(0);
    expect(state.confidence).toBeLessThan(.85);
  });

  it('drops an unsupported pulse during silence and reacquires on the same time axis', () => {
    const tracker = createTempoTracker({sampleRate});
    const data = silence(17, sampleRate);
    data.set(clickTrain(120, 8, sampleRate));
    data.set(clickTrain(100, 6, sampleRate), 11 * sampleRate);
    const first = tracker.push(data.subarray(0, 8 * sampleRate));
    const lost = tracker.push(data.subarray(8 * sampleRate, 11 * sampleRate));
    expect(lost).toMatchObject({status: 'lost', seconds: 11, bpm: 0, confidence: 0});
    expect(lost.nextBeat).toBeUndefined();
    expect(lost.phase).toBeUndefined();
    const resumed = tracker.push(data.subarray(11 * sampleRate));
    expect(resumed.status).toBe('tracking');
    expect(resumed.bpm).toBeCloseTo(100, 0);
    expect(resumed.grid!.beats.some(t => t > 7.55 && t < 10.95)).toBe(false);
    expect(resumed.grid!.beats.at(-1)).toBeCloseTo(16.4, 2);
    expect(first.grid!.beats.at(-1)).toBeCloseTo(7.5, 2);
    expect(resumed).toEqual(createTempoTracker({sampleRate}).push(data));
  });

  it('stays on a level whose beats are struck only now and then', () => {
    // The bar has no attack for more than three quarters of its slow beat, and that is how it always goes.
    const {left, right, sampleRate, bpm, firstDownbeat, beatSeconds} = beatFixture({sampleRate: 32000, bpm: 18, firstDownbeat: .327});
    const tracker = createTempoTracker({sampleRate}), to = Math.round((firstDownbeat + 36 * beatSeconds) * sampleRate), seen = [];
    for (let i = 0; i < to; i += 4096) {
      const state = tracker.push([left.subarray(i, i + 4096), right.subarray(i, i + 4096)]);
      if (state.seconds > firstDownbeat + 20 * beatSeconds) seen.push(state);
    }
    expect(seen.filter(s => s.status !== 'tracking')).toEqual([]);
    for (const s of seen) {
      expect([1, 2, 4].some(level => Math.abs(s.bpm / bpm / level - 1) < .05)).toBe(true);
      expect(s.nextBeat).toBeGreaterThan(s.seconds);
    }
    // It does come to an end: four more seconds than the longest gap are silence.
    const after = tracker.push([silence(9, sampleRate), silence(9, sampleRate)]);
    expect(after.status).toBe('lost');
  });

  it('is lost soon after a single long pause, which is no habit of the music', () => {
    // Eight bars of kick and snare, a pause of ten beats, then four beats more.
    const tracker = new StreamingBeats(0, Infinity, 128), beats = [...Array.from({length: 32}, (_, i) => i), 42, 43, 44, 45];
    for (const i of beats) for (const half of [0, .5]) {
      tracker.accept({time: .5 + (i + half) * .5, strength: half ? .4 : 1, bass: half ? 0 : i % 2 ? .1 : .9, broadband: !!half || i % 2 === 1, aboveFloor: 20});
    }
    const last = .5 + 45.5 * .5;
    expect(tracker.read(last + .1).status).toBe('tracking');
    expect(tracker.read(last + 2.5).status).toBe('lost');
  });

  it('keeps the beat through a fill whose beats are only touched', () => {
    // Four beats of loud off-beats over ghost notes, then the kit goes on as before.
    const tracker = new StreamingBeats(0, Infinity, 128);
    for (let i = 0; i < 48; i++) for (const half of [0, .5]) {
      const fill = i >= 33 && i < 37, time = .5 + (i + half) * .5;
      tracker.accept(fill
        ? {time, strength: half ? 1 : .05, bass: half ? .5 : .1, broadband: true, aboveFloor: half ? 20 : 2.5}
        : {time, strength: half ? .4 : 1, bass: half ? 0 : i % 2 ? .1 : .9, broadband: !!half || i % 2 === 1, aboveFloor: 20});
      if (i >= 33 && !half) expect(tracker.read(time + .05).nextBeat, `beat ${i}`).toBeCloseTo(time + .5, 1);
    }
  });

  it('counts the last beat of very fast music, a sixth of whose beat is the jitter of its attacks', () => {
    const {left, right, sampleRate, bpm, firstDownbeat, beatSeconds} = beatFixture({sampleRate: 32000, bpm: 420, firstDownbeat: .327});
    const tracker = createTempoTracker({sampleRate, minBpm: bpm / 1.4, maxBpm: bpm * 1.4});
    let last = 0;
    for (let i = 0; i < left.length; i += 4096) {
      const {grid} = tracker.push([left.subarray(i, i + 4096), right.subarray(i, i + 4096)]);
      if (grid) last = grid.beats[grid.beats.length - 1];
    }
    expect(Math.abs(last - (firstDownbeat + 63 * beatSeconds))).toBeLessThan(.035);
  });

  it('bounds marker history without rebasing timestamps or modifying published snapshots', () => {
    const tracker = createTempoTracker({sampleRate, historySize: 8});
    const first = tracker.push(clickTrain(120, 6, sampleRate));
    const previous = first.grid!.toJSON();
    const latest = tracker.push(clickTrain(120, 8, sampleRate));
    expect(latest.grid!.beats).toHaveLength(8);
    expect(latest.grid!.beats[0]).toBeCloseTo(10, 2);
    expect(latest.grid!.beats.at(-1)).toBeCloseTo(13.5, 2);
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.grid!.toJSON()).toEqual(previous);
    expect(first.seconds).toBe(6);
  });

  it('resets the analysis, timestamp and channel layout after a flush', () => {
    const tracker = createTempoTracker({sampleRate});
    const mono = clickTrain(120, 5, sampleRate);
    tracker.push([mono, mono]);
    tracker.flush();
    tracker.reset(13.25);
    expect(tracker.snapshot).toMatchObject({status: 'listening', seconds: 13.25, bpm: 0});
    expect(tracker.snapshot.grid).toBeUndefined();
    const next = tracker.push(mono);
    expect(next.seconds).toBe(18.25);
    expect(next.grid!.beats[0]).toBeCloseTo(13.25, 2);
    expect(next.nextBeat).toBeGreaterThanOrEqual(next.seconds - .005);
    tracker.reset();
    tracker.push(sine(440, 3, sampleRate));
    expect(tracker.flush().bpm).toBe(0);
  });

  it('counts a broken sample as silence, and the beats and the noise after it as they are', () => {
    const music = clickTrain(120, 9, sampleRate), noise = whiteNoise(9, sampleRate, .3);
    const at = Math.round(2.2 * sampleRate);
    const follow = (signal: Float32Array, sample: number) => {
      const tracker = createTempoTracker({sampleRate}), heard: Pulse[] = [], states: TempoTrackerSnapshot[] = [];
      const onsets = new StreamingTempoOnsets(sampleRate, 1, pulse => heard.push(pulse));
      const damaged = signal.slice(), given = damaged.fill(sample, at, at + 1).slice();
      for (let i = 0; i < damaged.length; i += 1600) {
        const block = damaged.subarray(i, i + 1600);
        onsets.push([block]);
        states.push(tracker.push(block));
      }
      expect(damaged).toEqual(given);
      return {heard, states};
    };
    for (const broken of [NaN, Infinity, 1e30]) {
      const beats = follow(music, broken);
      expect(beats, String(broken)).toEqual(follow(music, 0));
      expect(beats.states.at(-1)!).toMatchObject({status: 'tracking', bpm: expect.closeTo(120, 0)});
      // Steady noise has no attacks, and has none after the broken sample either.
      expect(follow(noise, broken).heard.filter(({time}) => time > 3), String(broken)).toEqual([]);
    }
  });

  it('rejects malformed input before changing the sample clock or pending analysis', () => {
    for (const options of [{sampleRate: 0}, {sampleRate: NaN}, {historySize: 7}, {historySize: 4097},
      {minBpm: 130, maxBpm: 110}, {maxBpm: Infinity}, {beatsPerBar: 2.5}]) {
      expect(() => createTempoTracker({sampleRate, ...options})).toThrow();
    }
    const control = createTempoTracker({sampleRate});
    const stream = createTempoTracker({sampleRate});
    const pcm = clickTrain(120, 7, sampleRate);
    const cut = 3 * sampleRate + 17;
    expect(() => stream.push([])).toThrow();
    expect(() => stream.push([pcm, pcm.subarray(1)])).toThrow();
    const before = stream.push(pcm.subarray(0, cut));
    expect(() => stream.push([pcm, pcm])).toThrow();
    expect(() => stream.reset(NaN)).toThrow();
    expect(stream.snapshot).toEqual(before);
    expect(stream.push(pcm.subarray(cut))).toEqual(control.push(pcm));
  });

  it('tells a wrong kind of input from a wrong layout or value', () => {
    const tracker = createTempoTracker({sampleRate}), pcm = silence(1, sampleRate);
    const push = (input: unknown) => () => tracker.push(input as Float32Array);
    for (const input of [null, undefined, 'pcm', 0, [0, .1], new ArrayBuffer(32), new Float64Array(8), new Int16Array(8),
      {numberOfChannels: 1, getChannelData: () => pcm}, [new Float64Array(8)], [[0, .1]], [pcm, null], [null]]) {
      expect(push(input)).toThrow(TypeError);
    }
    for (const input of [[], [pcm, pcm.subarray(1)]]) {
      expect(push(input)).toThrow(RangeError);
    }
    tracker.push(pcm);
    expect(push([pcm, pcm])).toThrow(RangeError);
    expect(tracker.snapshot.seconds).toBe(1);
  });
});
