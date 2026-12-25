import {describe, expect, it} from 'vitest';
import {dominantPeriod} from '../../src/analyze/core/beat-tracking';
import {denseBassPattern, dividesInThirds, pairedReturn, tripletChange} from '../../src/analyze/core/pulse-pattern';
import {StreamingBeats} from '../../src/analyze/core/streaming-beats';
import {normalizePulseLevels} from '../../src/analyze/core/tempo-onsets';
import {createTempoTracker} from '../../src/analyze/headless';
import {clickTrain, silence} from './signals';

// Feed only the part of each recording available shortly after an attack.
// The next attack is still in the future when the prediction is read.
function forecast(times: number[]) {
  const sampleRate = 16000;
  const data = silence(times.at(-1)! + .2, sampleRate);
  const click = clickTrain(120, .005, sampleRate);
  for (const time of times) data.set(click, Math.round(time * sampleRate));
  const tracker = createTempoTracker({sampleRate});
  let offset = 0;
  return times.map(time => {
    const end = Math.round((time + .13) * sampleRate);
    const state = tracker.push(data.subarray(offset, end));
    offset = end;
    return state;
  });
}

describe('causal pulse prediction', () => {
  it.each([.2, .5, 1, 1.5])('keeps equally strong beats after slowing from a %s s interval', period => {
    const tracker = new StreamingBeats(0, Infinity, 128);
    const slower = 1.1 * period;
    for (let i = 0; i < 105; i++) {
      const time = i < 45 ? i * period : 45 * period + (i - 45) * slower;
      tracker.accept({time, strength: 1, bass: .5});
      if (i >= 54) expect(tracker.read(time + .125 * period).bpm).toBeCloseTo(60 / slower);
    }
  });

  it.each([35, 60, 90, 145, 185, 250])('leaves the subdivisions when pairs change to triplets at %i BPM', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 128);
    const period = 60 / bpm;
    // Delay the first subdivision in both groupings. The beat itself
    // stays in phase when the number of attacks per beat changes.
    let time = 0;
    for (let i = 0; i < 8; i++) {
      const count = i < 5 ? 2 : 3;
      for (let j = 0; j < count; j++) {
        time = (i + 1 + j / count + (j === 1 ? .04 : 0)) * period;
        tracker.accept({time, strength: j ? .8 : 1, bass: .03});
      }
    }
    const state = tracker.read(time);
    expect(state.bpm).toBeCloseTo(bpm);
    expect(state.nextBeat).toBeGreaterThan(time);
  });

  it.each([140, 180, 240])('keeps a quiet beat between alternating delayed attacks at %i BPM', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 128);
    const period = 60 / bpm;
    let time = 0;
    for (let i = 0; i < 9; i++) {
      const beat = (1 + i + (i % 2 ? .12 : 0)) * period;
      tracker.accept({time: beat, strength: i === 6 ? .08 : 1, bass: i % 2 ? .03 : .2});
      for (let j = 1; j <= 3; j++) {
        time = beat + j * period / 4;
        tracker.accept({time, strength: .04, bass: .02});
      }
    }
    const result = tracker.read(time + .001);
    expect(Math.abs(result.bpm / bpm - 1)).toBeLessThan(.05);
    expect(result.nextBeat).toBeGreaterThan(result.seconds);
  });

  it.each([60, 100, 150])('follows four triplets through a sparse ending at %i BPM', bpm => {
    const period = 60 / bpm;
    // Alternating strengths support pairs until the final accented notes.
    const notes = Array.from({length: 13}, (_, i) => ({
      time: i / 3 * period, strength: i === 7 ? .2 : i % 2 ? .8 : 1, bass: .03,
    }));
    for (const beat of [6, 9, 11]) notes.push({time: beat * period, strength: 1, bass: .03});
    const estimate = dominantPeriod(notes, 0, Infinity)!;
    expect(Math.abs(estimate.period / period - 1)).toBeLessThan(.05);
  });

  it.each([200, 240])('keeps quiet triplets but loses a real rest at %i BPM', bpm => {
    const period = 60 / bpm;
    for (const rest of [false, true]) {
      const tracker = new StreamingBeats(0, Infinity, 64);
      // Six loud beats followed by three soft beats or an equal rest.
      for (let i = 0; i < (rest ? 18 : 27); i++) {
        const level = i < 18 ? 1 : .08;
        tracker.accept({time: i / 3 * period, strength: i % 3 ? .5 * level : level, bass: i % 3 ? .03 : .05});
      }
      if (!rest) expect(tracker.read(8.75 * period).grid?.beats.at(-1)).toBeGreaterThan(6 * period);
      tracker.accept({time: 9 * period, strength: 1, bass: .05});
      const state = tracker.read(9.05 * period);
      expect(state.status).toBe(rest ? 'lost' : 'tracking');
      if (!rest) {
        expect(state.bpm).toBeCloseTo(bpm);
        expect(state.nextBeat).toBeCloseTo(10 * period);
      }
    }
  });

  it.each([41, 90, 140, 220])('keeps the played %i BPM pulse through a quiet beat and delayed accents', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 64);
    const period = 60 / bpm;
    for (let i = 0; i < 9; i++) {
      const strength = i === 7 ? .08 : i % 2 ? .8 : 1;
      tracker.accept({time: (1 + i + (i % 2 ? .1 : 0)) * period, strength, bass: .03});
      tracker.accept({time: (1 + i + .67) * period, strength: .2, bass: .03});
    }
    const result = tracker.read(9.67 * period + .001);
    expect(Math.abs(result.bpm / bpm - 1)).toBeLessThan(.05);
    expect(result.nextBeat).toBeGreaterThan(result.seconds);
  });

  it.each([32, 65, 113, 180, 220, 360, 520])('keeps the same beat layer when pairs and threes are scaled to %i BPM', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 64);
    const pulses = [];
    let locks = 0;
    for (let i = 0; i < 32; i++) {
      const divisions = i % 4 === 0 ? 3 : 2;
      for (let j = 0; j < divisions; j++) {
        const time = (1 + i + j / divisions) * 60 / bpm;
        const pulse = {time, strength: j ? .43 : 1, bass: j ? .02 : .08};
        pulses.push(pulse);
        tracker.accept(pulse);
        const result = tracker.read(time);
        if (result.status !== 'tracking') continue;
        expect(Math.abs(result.bpm / bpm - 1)).toBeLessThan(.03);
        expect(result.nextBeat).toBeGreaterThan(time);
        locks++;
      }
    }
    expect(locks).toBeGreaterThan(48);
    normalizePulseLevels(pulses);
    const estimate = dominantPeriod(pulses, 0, Infinity)!;
    expect(Math.abs(60 / estimate.period / bpm - 1)).toBeLessThan(.03);
  });

  it.each([65, 90, 115, 150])('recovers %i BPM when every other opening triplet note is missing', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 128);
    let time = 0;
    for (let i = 0; i < 42; i++) {
      const k = i + 1;
      if (k < 9 && k % 2) continue;
      time = (.1 + i / 3 + .02 * Math.sin(3.4 * i)) * 60 / bpm;
      tracker.accept({time, strength: [1, .35, .8][k % 3], bass: .03});
    }
    const result = tracker.read(time + .001);
    expect(result.status).toBe('tracking');
    expect(Math.abs(result.bpm / bpm - 1)).toBeLessThan(.1);
    expect(result.nextBeat).toBeGreaterThan(result.seconds);
  });

  it.each([32, 41, 127, 225, 319])('keeps triplets at %i BPM with periodic omissions and alternating accents', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 128);
    let time = 0;
    for (let i = 0; i < 42; i++) {
      const k = i + 2;
      if (k % 13 === 4) continue;
      time = (.1 + i / 3 + .02 * Math.sin(3.4 * i)) * 60 / bpm;
      tracker.accept({time, strength: [1, .45, .75, 1, .65, .45][k % 6], bass: .03});
    }
    const result = tracker.read(time + .001);
    // Single notes at 96 or 123 a minute are beats themselves.
    expect(Math.abs(result.bpm / bpm / (bpm < 50 ? 3 : 1) - 1)).toBeLessThan(.1);
    expect(result.nextBeat).toBeGreaterThan(result.seconds);
  });

  it('requires the lower accents and rejects a competing note between half beats', () => {
    const notes = [
      {time: 0, bass: .1, strength: 1}, {time: .2, bass: 0, strength: .6},
      {time: .4, bass: 0, strength: .7}, {time: .6, bass: .05, strength: .8},
      {time: .9, bass: 0, strength: .85}, {time: 1.2, bass: .12, strength: 1},
      {time: 1.5, bass: 0, strength: .7}, {time: 1.8, bass: .02, strength: .65},
      {time: 2.4, bass: .3, strength: .8},
    ];
    const line = pairedReturn(notes, .2);
    expect(line?.line.map(p => p.time)).toEqual([0, .6, 1.2, 1.8, 2.4]);
    expect(pairedReturn(notes.map(p => ({...p, bass: .01})), .2)).toBeUndefined();
    expect(pairedReturn(notes.map(p => p.time === 1.2 ? {...p, strength: .3} : p), .2)).toBeUndefined();
    const overlap = [...notes.slice(0, -1), {time: 1.95, bass: .02, strength: .75}, notes.at(-1)!];
    expect(pairedReturn(overlap, .2)).toBeUndefined();
  });

  it.each([24, 49, 83, 127, 152, 220, 320])('finds the shared beat under triplets and pairs at %i BPM', bpm => {
    const period = 60 / bpm;
    for (const mode of ['direct', 'delayed', 'missing', 'steady']) {
      const tracker = new StreamingBeats(0, Infinity, 48);
      const hit = (beat: number, bass: number, strength: number) =>
        tracker.accept({time: beat * period, bass, strength});
      for (let i = 0; i < 18; i++) hit(i / 3, .5, 1);
      expect(tracker.read(5.7 * period).bpm).toBeCloseTo(3 * bpm, 4);
      for (let i = 0; i <= 3; i++) hit(6 + i / 3, i % 3 ? .01 : .12, i % 3 ? .75 : 1);
      if (mode === 'steady') {
        for (let i = 1; i <= 9; i++) hit(7 + i / 3, i === 9 ? .3 : .12, 1);
        expect(tracker.read(10.03 * period).bpm).toBeCloseTo(3 * bpm, 4);
        continue;
      }
      const start = mode === 'direct' ? 7 : 8;
      if (start === 8) {
        hit(7.5, .01, .84);
        hit(8, .12, 1.1);
      }
      hit(start + .5, .01, .74);
      hit(start + 1, .03, .72);
      if (mode !== 'missing') hit(start + 1.5, .01, .76);
      hit(start + 2, .28, .8);
      const state = tracker.read((start + 2.03) * period);
      expect(state.bpm).toBeCloseTo(bpm, 4);
      expect(state.nextBeat).toBeCloseTo((start + 3) * period, 5);
      const tail = state.grid!.beats.slice(-3);
      tail.forEach((time, i) => expect(time).toBeCloseTo((start + i) * period, 5));
    }
  });

  it.each([32, 52, 90, 120, 220, 310])('follows slowing triplets through a missed attack at %i BPM', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 48);
    const period = 60 / bpm;
    for (let i = 0; i < 12; i++) tracker.accept({time: i * period, bass: .5, strength: 1});
    let time = 12 * period;
    for (const stretch of [1, 1.035, 1.086]) {
      for (const strength of [1.12, .62, .81]) {
        tracker.accept({time, bass: .035, strength});
        time += stretch * period / 3;
      }
    }
    tracker.accept({time, bass: .015, strength: 1.1});
    time += 1.2 * period;
    tracker.accept({time, bass: .015, strength: 1.15});
    const first = tracker.read(time + .01);
    expect(first.bpm / bpm).toBeGreaterThan(.72);
    expect(first.bpm / bpm).toBeLessThan(.86);
    const firstBeat = first.nextBeat!;
    const later = tracker.read(firstBeat + .01);
    expect(later.bpm).toBeLessThan(first.bpm);
    expect(later.grid!.beats).toEqual(first.grid!.beats);
    expect(later.nextBeat! - firstBeat).toBeCloseTo(60 / later.bpm, 6);
    expect(tracker.read(later.nextBeat!).bpm).toBe(later.bpm);
    expect(tracker.read(time + .01).grid).toBe(first.grid);
    const before = time;
    time += 2 * 1.32 * period;
    tracker.accept({time, bass: .015, strength: 1.1});
    const second = tracker.read(time + .01);
    expect(second.bpm).toBeLessThan(first.bpm);
    expect(second.grid!.beats.slice(-3)).toEqual([before, (before + time) / 2, time]);
    expect(second.nextBeat).toBeGreaterThan(time + 1.32 * period);
    expect(tracker.read(time + 5 * period).status).toBe('lost');
  });

  it.each([24, 76, 132, 250, 348])('distinguishes triplet accents from groups of four at %i BPM', bpm => {
    const beat = 60 / bpm;
    const onset = 14 * beat;
    for (const accents of [true, false]) {
      const tracker = new StreamingBeats(0, Infinity, 32);
      for (let i = 0; i < 14; i++) tracker.accept({time: i * beat, bass: .6, strength: 1});
      // Both performances play the same notes. In one of them a lower
      // voice marks the boundaries of two complete groups of three.
      for (let i = 0; i <= 18; i++) {
        const low = accents && (i === 12 || i === 18);
        const jitter = i % 3 ? .005 * Math.sin(i) : 0;
        tracker.accept({
          time: onset + beat * (i / 4 + jitter), bass: low ? .34 : .01,
          strength: low ? 1.6 : i % 3 ? .69 + .16 * Math.cos(i) : 1,
        });
      }
      const state = tracker.read(onset + 4.5 * beat + .01);
      expect(state.bpm / bpm).toBeCloseTo(accents ? 4 / 3 : 1, 1);
      expect(state.nextBeat).toBeGreaterThan(state.seconds);
    }
  });

  it.each([24, 76, 132, 250, 348])('checks a displaced subdivision against the whole triplet run at %i BPM', bpm => {
    const step = 60 / bpm / 4;
    function follow(first: number, second = 0, bass = true, extra = false) {
      const notes = Array.from({length: 19}, (_, i) => ({
        time: step * (i + (i === 14 ? first : i === 16 ? second : 0)),
        bass: bass && (i === 12 || i === 18) ? .32 : .01,
        strength: 1,
      }));
      if (extra) notes.splice(15, 0, {time: 14.5 * step, bass: .01, strength: .2});
      return tripletChange(notes, 4 * step);
    }
    for (const shift of [-.2, .2]) {
      const change = follow(shift);
      expect(change?.period).toBeCloseTo(3 * step);
      expect(change?.line.map(p => p.time)).toEqual([0, 3, 6, 9, 12, 15, 18].map(i => i * step));
      expect(follow(shift, -shift)).toBeUndefined();
      expect(follow(shift, 0, true, true)).toBeUndefined();
      expect(follow(0, 0, true, true)?.period).toBeCloseTo(3 * step);
      expect(follow(shift, 0, false)).toBeUndefined();
      expect(follow(shift * 1.5)).toBeUndefined();
    }
  });

  it.each([24, 72, 132, 250, 348])('recognizes a triplet spanning an observed beat at %i BPM', bpm => {
    const period = 60 / bpm, start = 7 * period, end = start + period;
    const attacks = (offsets: number[]) => [0, ...offsets, 1].map(fraction => ({
      time: start + fraction * period, strength: 1, bass: 0,
    }));
    expect(dividesInThirds(attacks([.32, .68]), start, end)).toBe(true);
    expect(dividesInThirds(attacks([1 / 3, .5, 2 / 3]), start, end)).toBe(true);
    for (const notes of [[.5], [.25, .5, .75], [.27, .73], [1 / 3, .42, 2 / 3], [.2, 1 / 3, .5, 2 / 3]]) {
      expect(dividesInThirds(attacks(notes), start, end)).toBe(false);
    }
    const noisy = attacks([1 / 3, 2 / 3]).map((p, i) => ({...p, broadband: i === 1}));
    expect(dividesInThirds(noisy, start, end)).toBe(false);
  });

  it('keeps the consensus phase when two attacks anticipate a slow beat', () => {
    const follower = new StreamingBeats(0, Infinity, 32);
    const period = 2.7;
    for (let i = 0; i <= 20; i++) {
      const early = i === 15 || i === 19;
      follower.accept({time: (i - (early ? .1 : 0)) * period, bass: .6, strength: 1});
    }
    const state = follower.read(20 * period + .04);
    expect(state.nextBeat).toBeCloseTo(21 * period, 4);
    expect(state.grid!.beats.at(-2)).toBeCloseTo(18.9 * period, 4);
  });

  it.each([true, false])('bridges one missing bass beat only on a repeated offbeat (repeats %s)', repeated => {
    const follower = new StreamingBeats(0, Infinity, 32);
    const period = .25;
    const upper = (beat: number) => follower.accept({time: (beat + 2 / 3) * period, bass: 0, strength: .85});
    for (let i = 0; i < 10; i++) {
      follower.accept({time: i * period, bass: .8, strength: 1});
      if (repeated) upper(i);
    }
    upper(10);
    const state = follower.read(10.8 * period);
    expect(state.grid!.beats.at(-1)).toBeCloseTo((repeated ? 10 : 9) * period, 6);
    expect(state.nextBeat).toBeCloseTo(11 * period, 6);
    expect(follower.read(12.3 * period).status).toBe(repeated ? 'tracking' : 'lost');
    expect(follower.read(13.25 * period).status).toBe('lost');
    expect(follower.predictAfter(13.25 * period)).toBeUndefined();
  });

  it('requires a distinct lower voice and respects explicit limits among dense peaks', () => {
    const notes = Array.from({length: 31}, (_, i) => ({
      time: i / 12, strength: i % 6 ? .25 : 1, bass: i % 6 ? .025 : .3, broadband: false,
    }));
    expect(denseBassPattern(notes, 0, Infinity)?.period).toBeCloseTo(.5, 5);
    expect(denseBassPattern(notes, .6, Infinity)).toBeUndefined();
    expect(denseBassPattern(notes, 0, .4)).toBeUndefined();
    for (const change of [{broadband: true}, {strength: 1}, {bass: .17}]) {
      const answers = notes.map((p, i) => i % 6 === 3 ? {...p, ...change} : p);
      expect(denseBassPattern(answers, 0, Infinity)).toBeUndefined();
    }
  });

  it.each([[35, 35 / 1.22], [95, 75], [170, 124], [244, 207], [284, 224], [337, 245]])(
    'follows a softer first beat when slowing from %i to %s BPM without slipping to half time',
    (from, to) => {
      const tracker = new StreamingBeats(0, Infinity, 32);
      const beat = 60 / from, start = 16 * beat, period = 60 / to;
      for (let i = 0; i <= 16; i++) {
        tracker.accept({time: i * beat, strength: i === 16 ? 2 : 1, bass: .025});
      }
      for (let i = 1; i <= 16; i++) {
        const time = start + i * period;
        tracker.accept({time, strength: i === 1 ? .35 : 1, bass: .025});
        if (i < 4) continue;
        const state = tracker.read(time + .035 * period);
        expect(state.bpm).toBeCloseTo(to, 3);
        expect(state.nextBeat).toBeCloseTo(time + period, 4);
      }
    },
  );

  it.each([26, 72, 139, 207, 340])('recovers a slower pulse through faint offbeats after %i BPM', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 48);
    const beat = 60 / bpm, period = 1.3 * beat, start = 28 * beat;
    for (let i = 0; i <= 28; i++) tracker.accept({time: i * beat, strength: 1, bass: .025});
    for (let i = 1; i <= 12; i++) {
      const offbeat = start + (i - 1 + .22) * period;
      tracker.accept({time: offbeat, strength: .1 + .05 * Math.sin(3 * i + .22), bass: .025});
      const time = start + (i + .012 * Math.sin(1.85 * i)) * period;
      tracker.accept({time, strength: .9 + .1 * Math.cos(i), bass: .025});
      if (i < 6) continue;
      const state = tracker.read(time + .02 * beat);
      expect(Math.abs(state.bpm * period / 60 - 1)).toBeLessThan(.1);
      expect(state.nextBeat).toBeGreaterThan(time);
    }
  });

  it('recovers a slower phrase even when the old clock filled a gap between the first three notes', () => {
    const tracker = new StreamingBeats(0, Infinity, 48);
    const beat = 60 / 170, period = beat * 1.42;
    for (let i = 0; i <= 16; i++) tracker.accept({time: i * beat, strength: i === 16 ? 2 : 1, bass: .025});
    for (let i = 1; i <= 20; i++) {
      const time = 16 * beat + (i + .025 * Math.sin(4.21 * i)) * period;
      tracker.accept({time, strength: i === 1 ? .24 : 1, bass: .025});
      if (i < 4) continue;
      const state = tracker.read(time + .035 * period);
      expect(Math.abs(state.bpm * period / 60 - 1)).toBeLessThan(.02);
      expect(state.nextBeat).toBeGreaterThan(time);
    }
  });

  it.each([64, 78, 210])('hears the common %i BPM pulse through overlapping pairs, threes and weak peaks', bpm => {
    const period = 60 / bpm;
    // Vary the separation of the lower register. A strong separation
    // gives a direct pulse. With less contrast, compare the two lag peaks.
    for (const bass of [.08, .13, .24, .33, .68]) {
      const tracker = new StreamingBeats(0, Infinity, 48);
      const notes = [
        [0, 1, bass], [.04, .05, .02], [.11, .07, .02], [.3, .05, .02],
        [1 / 3, .31, .03], [.5, .7, .015], [.55, .05, .02], [2 / 3, .31, .03], [.88, .04, .02],
      ];
      for (let i = 0; i < 22; i++) {
        for (const [phase, strength, low] of notes) {
          const time = (i + phase + .02 * Math.sin(i * 4.21)) * period;
          tracker.accept({time, strength, bass: low});
          if (phase || i < (bass >= .2 ? 8 : 12)) continue;
          const state = tracker.read(time + .005);
          expect(Math.abs(state.bpm / bpm - 1)).toBeLessThan(.1);
        }
      }
    }
  });

  it('finds three fresh accents after an isolated attack and a syncopated pickup', () => {
    const follower = new StreamingBeats(0, Infinity, 32);
    for (let i = 0; i <= 8; i++) follower.accept({time: i, bass: .6, strength: 1});
    for (const time of [12, 16, 16.75, 17, 17.5]) {
      follower.accept({time, bass: .6, strength: Number.isInteger(time) ? 1 : .47});
    }
    expect(follower.read(17.6).nextBeat).toBeUndefined();
    follower.accept({time: 18, bass: .6, strength: 1});
    const state = follower.read(18.05);
    expect(state.nextBeat).toBeCloseTo(19, 4);
    expect(state.grid!.beats).toEqual([16, 17, 18]);
  });

  it.each([
    [146, 292, 'pickup', .047], [203, 203, 'pickup', .047], [414, 207, 'pickup', .047],
    [146, 438, 'pickup', 0], [203, 406, 'pickup', .047], [414, 331.2, 'pickup', .015],
    [146, 438, 'noise', .047], [305, 305, 'noise', 0], [414, 331.2, 'noise', .047],
  ] as const)(
    'keeps the returning pulse from %i to %s BPM after %s with %s jitter',
    (from, to, lead, jitter) => {
      const tracker = new StreamingBeats(0, Infinity, 32);
      const outgoing = 60 / from, period = 60 / to;
      for (let i = 0; i < 16; i++) tracker.accept({time: i * outgoing, strength: 1, bass: .6});
      if (lead === 'pickup') {
        tracker.accept({time: 21.5 * outgoing, strength: .43, bass: .5});
      } else {
        for (let i = 0; i < 4; i++) tracker.accept({time: (20 + i * .038) * outgoing, strength: .04, bass: .5});
        for (const offset of [.092, .046]) {
          tracker.accept({time: 25 * outgoing - offset * period, strength: .045, bass: .1});
        }
      }
      for (let i = 0; i < 24; i++) {
        const time = 25 * outgoing + (i + jitter * Math.sin(9.33 * i)) * period;
        tracker.accept({time, strength: 1, bass: .8});
        if (i < 8) continue;
        const state = tracker.read(time + .04 * period);
        expect(state.status).toBe('tracking');
        expect(Math.abs(state.bpm / to - 1)).toBeLessThan(.1);
      }
    },
  );

  it.each([[22, 2], [41, 3], [70, .75], [99, .75]])(
    'keeps the returning bass through a noisy pickup at %i BPM and a %s period ratio',
    (bpm, ratio) => {
      const tracker = new StreamingBeats(0, Infinity, 32);
      const step = 60 / bpm, period = step * ratio;
      for (let i = 0; i < 16; i++) tracker.accept({time: i * step, strength: 1, bass: .6});
      for (let i = 0; i < 4; i++) tracker.accept({time: (20 + .038 * i) * step, strength: .04, bass: .5});
      for (let i = 0; i < 24; i++) {
        const time = 25 * step + (i + .047 * Math.sin(i * 9.33)) * period;
        for (const lead of [.092, .046]) tracker.accept({time: time - lead * period, strength: .045, bass: .1});
        tracker.accept({time, strength: 1, bass: .8});
        if (i < 9) continue;
        const state = tracker.read(time + .04 * period);
        expect(Math.abs(state.bpm * period / 60 - 1)).toBeLessThan(.2);
        expect(state.nextBeat).toBeGreaterThan(state.seconds);
      }
    },
  );

  it('uses the two pairs around a missed beat when returning from a break', () => {
    const tracker = new StreamingBeats(0, Infinity, 32);
    const hit = (time: number) => tracker.accept({time, bass: .7, strength: time % 4 ? 1 : 3});
    for (let i = 0; i < 10; i++) hit(i);
    for (const time of [16, 17, 19, 20]) hit(time);
    const state = tracker.read(20.05);
    expect(state.grid?.beats).toEqual([16, 17, 18, 19, 20]);
    expect(state.nextBeat).toBeCloseTo(21, 4);
  });

  it('keeps a slow pulse available through clustered attacks in a break', () => {
    const tracker = new StreamingBeats(0, Infinity, 32);
    const period = 60 / 18;
    const hit = (beat: number, strength = 1) => tracker.accept({time: beat * period, bass: .6, strength});
    for (let i = 0; i <= 12; i++) hit(i);
    for (const beat of [15.88, 15.91, 15.93, 16, 19.9, 19.93, 20, 20.75, 21, 21.5, 22]) {
      hit(beat, Number.isInteger(beat) ? 1 : .43);
    }
    const state = tracker.read(22 * period + .05);
    expect(state.grid?.beats).toHaveLength(3);
    expect(state.nextBeat).toBeCloseTo(23 * period, 3);
  });

  it.each([37, 53, 77, 113, 173, 237, 297, 361, 449])(
    'hears one pulse under alternating pairs and triplets with weak extra peaks at %i BPM', bpm => {
      const tracker = new StreamingBeats(0, Infinity, 64);
      const beat = 60 / bpm;
      // After five seconds the level is weighed too, and at 237 BPM half the beat is the ordinary one.
      let seed = 12, level = 1;
      const random = () => {
        seed = seed * 16807 % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < 27; i++) {
        const notes = [[0, 1]];
        if (i % 2) notes.push([1 / 3, .57], [2 / 3, .5]);
        else notes.push([.5, .55]);
        // Weak neighbours are not extra beats. Vary both attack time
        // and level, keeping the same relative pattern at every tempo.
        notes.push([.12, .12], [.81, .17], [.21, .09]);
        const attacks = notes.map(([phase, level]) => ({
          time: (i + phase + .012 * (random() - .5)) * beat,
          strength: level * (.65 + random() * .7),
          bass: phase ? .01 : .09,
        }));
        for (const attack of attacks.sort((a, b) => a.time - b.time)) {
          tracker.accept(attack);
          if (i < 8) continue;
          const state = tracker.read(attack.time + .001);
          if (bpm === 237 && attack.time > 5 && state.bpm < 130) level = 1 / 2;
          expect(Math.abs(state.bpm / bpm / level - 1)).toBeLessThan(.1);
          expect(state.nextBeat).toBeGreaterThan(state.seconds);
        }
      }
    },
  );

  it.each([192, 240, 320, 441])('tracks sparse backbeats at %i BPM until a sustained slowdown', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 32);
    const beat = 60 / bpm;
    for (let i = 0; i < 22; i++) {
      if (i === 7 || i === 13) continue;
      tracker.accept({time: i * beat, bass: .05, strength: 1, broadband: i % 2 === 0});
      if (i < 6) continue;
      const state = tracker.read((i + .6) * beat);
      expect(state.bpm).toBeCloseTo(bpm, 3);
      expect(state.nextBeat).toBeCloseTo((i + 1) * beat, 3);
    }
    for (let i = 23; i <= 43; i += 2) tracker.accept({time: i * beat, bass: .05, strength: 1});
    expect(tracker.read(43.4 * beat).bpm).toBeCloseTo(bpm / 2, 3);
  });

  it.each([200, 240, 300])('keeps the %i BPM pulse through a missing attack in a subdivided line', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 32);
    const beat = 60 / bpm;
    for (let i = 0; i <= 16; i++) {
      if (i === 7) continue;
      tracker.accept({time: i * beat, strength: 1, bass: .04});
      if ([1, 2, 5, 8].includes(i)) tracker.accept({time: (i + .5) * beat, strength: .42, bass: .03});
      if (i >= 6) {
        const state = tracker.read((i + .6) * beat);
        expect(state.bpm).toBeCloseTo(bpm, 3);
        expect(state.nextBeat).toBeCloseTo((i + 1) * beat, 3);
      }
    }
  });

  it.each([96, 144, 192, 216, 240, 320])('distinguishes isolated omissions at %i BPM from a lasting slowdown', bpm => {
    const tracker = new StreamingBeats(0, Infinity, 32);
    const step = 60 / bpm;
    const play = (beat: number) => {
      tracker.accept({time: beat * step, strength: 1, bass: .05});
      return tracker.read((beat + .4) * step);
    };
    for (let i = 0; i < 22; i++) {
      if (i === 3 || i === 7) continue;
      const state = play(i);
      if (i >= 6) expect(state.bpm).toBeCloseTo(bpm, 0);
    }
    for (let i = 23; i < 43; i += 2) play(i);
    expect(play(43).bpm).toBeCloseTo(bpm / 2, 0);
  });

  it('keeps a recovered pulse through a missing attack and follows sustained half time', () => {
    const tracker = new StreamingBeats(0, Infinity, 32);
    const step = .25;
    const play = (beat: number, strong = false) => {
      tracker.accept({time: beat * step, strength: strong ? 3 : 1, bass: strong ? .9 : .1});
    };
    for (let i = 0; i < 10; i++) play(i);
    // After a rest, the two holes put four softer notes on a plausible
    // half-time line. Both strong downbeats fall outside that line.
    for (const beat of [16, 17, 19, 20, 21, 23]) play(beat, beat % 4 === 0);
    const sparse = tracker.read(23 * step + .04);
    expect(sparse.bpm).toBeCloseTo(240, 0);
    expect(sparse.nextBeat).toBeCloseTo(24 * step, 3);
    for (let i = 25; i <= 43; i += 2) play(i);
    const slower = tracker.read(43 * step + .04);
    expect(slower.bpm).toBeCloseTo(120, 0);
    expect(slower.nextBeat).toBeCloseTo(45 * step, 3);
  });

  it('rejects onset jitter without quantizing the observed BeatGrid', () => {
    const times = Array.from({length: 32}, (_, i) => .1 + i * .5 + .018 * Math.sin(i * 2.4));
    const snapshots = forecast(times);
    const errors = snapshots.map((s, i) => Math.abs(s.nextBeat! - (.1 + (i + 1) * .5))).slice(8);
    expect(Math.max(...errors)).toBeLessThan(.014);
    const grid = snapshots.at(-1)!.grid!;
    expect(grid.beats).toHaveLength(times.length);
    grid.beats.forEach((time, i) => expect(time).toBeCloseTo(times[i], 3));
  });

  it('keeps one displaced accent from dragging the next prediction off beat', () => {
    const times = Array.from({length: 20}, (_, i) => .1 + i * .5 + (i === 12 ? .06 : 0));
    const snapshots = forecast(times);
    for (let i = 12; i < times.length; i++) {
      const {phase, nextBeat} = snapshots[i];
      expect(Math.abs(nextBeat! - (.1 + (i + 1) * .5))).toBeLessThan(.012);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(1);
    }
  });

  it.each([[100, 148], [148, 100]])('anticipates a sustained ramp from %i to %i BPM', (start, end) => {
    const times = [.1];
    for (let i = 0; i < 24; i++) times.push(times[i] + 60 / (start + (end - start) * i / 23));
    const snapshots = forecast(times);
    const errors = snapshots.slice(8, -1).map((s, i) => Math.abs(s.nextBeat! - times[i + 9]));
    expect(Math.max(...errors)).toBeLessThan(.008);
  });

  it('projects a ramp through a missing attack and stops at the third forecast', () => {
    const follower = new StreamingBeats(40, 240, 8);
    // Each interval is 8 ms shorter than the preceding one.
    const at = (i: number) => .6 * i - .004 * i * (i - 1);
    expect(follower.predictAfter(0)).toBeUndefined();
    for (let i = 0; i <= 16; i++) {
      if (i !== 13) follower.accept({time: at(i), bass: .5, strength: 1});
    }
    const frame = follower.read(at(16) + .1);
    expect(frame.nextBeat).toBeCloseTo(at(17), 6);
    const second = follower.predictAfter(frame.nextBeat!)!;
    const third = follower.predictAfter(second)!;
    expect(second).toBeCloseTo(at(18), 6);
    expect(third).toBeCloseTo(at(19), 6);
    expect(follower.read((second + third) / 2).phase).toBeCloseTo(.5);
    expect(follower.predictAfter(third)).toBeUndefined();
    expect(follower.read(third).status).toBe('lost');
    // Scheduling queries cannot consume a forecast or push it into history.
    expect(follower.read(frame.seconds)).toEqual(frame);
    expect(frame.grid!.beats.at(-1)).toBeCloseTo(at(16), 6);
  });

  it('does not extrapolate a previous tempo through a new steady section', () => {
    const times = Array.from({length: 26}, (_, i) => i < 12 ? .5 * i : 6 + (i - 12) * .54);
    const snapshots = forecast(times);
    for (let i = 16; i < snapshots.length; i++) {
      expect(snapshots[i].nextBeat).toBeCloseTo(times[i] + .54, 4);
    }
  });

  it('skips an overdue forecast once and suppresses predictions across a long gap', () => {
    const sampleRate = 16000;
    const tracker = createTempoTracker({sampleRate});
    const before = tracker.push(clickTrain(120, 4.9, sampleRate));
    expect(before.nextBeat).toBeCloseTo(5, 3);
    const after = tracker.push(silence(.1, sampleRate));
    expect(after.nextBeat).toBeCloseTo(5.5, 3);
    expect(after.grid).toBe(before.grid);
    const resumed = tracker.push(clickTrain(120, .2, sampleRate));
    expect(resumed.nextBeat).toBeCloseTo(5.5, 3);
    const lost = tracker.push(silence(2, sampleRate));
    expect(lost.status).toBe('lost');
    expect(lost.nextBeat).toBeUndefined();
    expect(lost.phase).toBeUndefined();
  });
});

describe('the beat of clear attacks', () => {
  type Hit = {strength?: number; bass?: number; broadband?: boolean};
  function read(times: number[], hit: (i: number) => Hit, minBpm = 0, maxBpm = Infinity) {
    const tracker = new StreamingBeats(minBpm, maxBpm, 128);
    times.forEach((time, i) => tracker.accept({time, strength: 1, bass: .1, broadband: false, aboveFloor: 20, ...hit(i)}));
    return tracker.read(times.at(-1)! + .1);
  }
  const every = (step: number, count: number) => Array.from({length: count}, (_, i) => .5 + i * step);

  // Notes 2.5 s apart. A narrow search needs as much patience as an open one.
  it.each([[[0, 1, 3, 4], 0, Infinity], [[0, 1, 2, 4], 19.2, 31.2], [[0, 2, 3, 4], 19.2, 31.2]])(
    'takes a note that a slow line leaves out for no rest (notes %j, from %d to %d BPM)', (played, minBpm, maxBpm) => {
      const {status, bpm} = read(played.map(i => .5 + 2.5 * i), () => ({}), minBpm, maxBpm);
      expect(status).toBe('tracking');
      expect(bpm).toBeCloseTo(24);
    });

  it('counts even notes in the groups of their low notes', () => {
    // As strong on two and on three of them as on the four between one bass note and the next.
    const {bpm} = read(every(60 / 440, 176), i => i % 4 ? {strength: .6, bass: .02} : {strength: .7, bass: .5});
    expect(bpm).toBeCloseTo(110, 0);
  });

  it.each([[86, 'a hat', (i: number) => i % 3 ? {strength: .6, bass: .03} : {strength: .7, bass: .5, broadband: true}],
    [66, 'kick and snare', (i: number) => i % 3 ? {strength: .6, bass: .03} : i % 6 ? {bass: .3, broadband: true} : {bass: .6}]] as const)(
    'keeps the beat of triplets over a bass at %d BPM with %s on it', (beat, _, hit) => {
      expect(read(every(20 / beat, 120), hit).bpm).toBeCloseTo(beat, 0);
    });

  it('keeps the beat of a fast waltz on drums, whose kick comes once in a bar', () => {
    const {bpm} = read(every(1 / 6, 150), i => i % 6 ? {strength: i % 2 ? .1 : .5, bass: .05, broadband: true} : {bass: .9});
    expect(bpm).toBeCloseTo(180, 0);
  });
});
