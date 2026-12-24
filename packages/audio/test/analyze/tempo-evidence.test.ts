// What a tempo is read from. Notes without a pattern keep the pulse that is
// played, figures are read at a level of their metre, beats and bars start on
// the low notes, the beats follow a tempo that moves, and a sound without a
// beat is told by its confidence.

import {describe, expect, it, vi} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import {matchTimes} from './beat-fixture';
import {GROOVES, playGroove, render} from './grooves';
import {midiToHz, rng, silence, whiteNoise} from './signals';

vi.setConfig({testTimeout: 30_000});
const RATE = 22050;

interface Note {
  time: number;
  midi: number;
  level: number;
  /** Share of noise in the stroke: a string has none, a woodblock some. */
  noise?: number;
  decay?: number;
}

/** Struck notes: four partials that die away, the higher the sooner. */
function strike(notes: readonly Note[]) {
  const out = silence(notes[notes.length - 1]!.time + 1, RATE), random = rng(7);
  for (const {time, midi, level, noise = 0, decay = .35} of notes) {
    const start = Math.round(time * RATE), step = 2 * Math.PI * midiToHz(midi) / RATE;
    for (let i = 0; i < 4 * decay * RATE && start + i < out.length; i++) {
      let tone = 0;
      for (let k = 1; k <= 4; k++) tone += Math.sin(k * step * i) / k * Math.exp(-k * i / (decay * RATE));
      if (noise) tone = (1 - noise) * tone + noise * (2 * random() - 1) * Math.exp(-i / (decay * RATE));
      out[start + i] += .25 * level * Math.min(1, i / 60) * tone;
    }
  }
  return out;
}

/** Someone who strikes no two notes alike and places none exactly. */
function player(seed: number) {
  const random = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return {level: (mean: number, spread = .1) => Math.max(.1 * mean, mean * (1 + spread * normal())), late: () => .005 * normal()};
}

const TUNE = [60, 64, 67, 65, 69, 67, 64, 62], CHORDS = [[48, 64, 67, 72], [45, 60, 64, 69], [41, 60, 65, 69], [43, 59, 62, 67]];
/** The note `step` places above `root` in its major scale. */
const scale = (root: number, step: number) => root + 12 * Math.floor(step / 7) + [0, 2, 4, 5, 7, 9, 11][step % 7]!;

describe('even notes of one voice', () => {
  it.each([
    [72, .1], [100, .1], [120, .1], [144, .1], [84, .2], [126, .2],
  ])('are the beats at %i BPM when their levels vary by %f', async (tempo, spread) => {
    for (const seed of [1, 2, 3]) {
      const {level, late} = player(seed + tempo), beats = Array.from({length: 32}, (_, i) => .15 + i * 60 / tempo);
      const sound = strike(beats.map((time, i) => ({time: time + late(), midi: TUNE[i % 8]!, level: level(.65, spread)})));
      for (const limits of [{}, {minBpm: 40, maxBpm: 240}]) {
        const {bpm, grid, confidence} = await detectTempo(sound, RATE, limits);
        expect.soft(Math.abs(bpm / tempo - 1), `take ${seed}, ${JSON.stringify(limits)}: ${bpm}`).toBeLessThan(.01);
        expect.soft(matchTimes(grid.beats, beats)).toMatchObject({misses: 0, extras: 0});
        expect.soft(confidence).toBeGreaterThan(.5);
      }
    }
  });

  // The detector hears a drum as noise on one hit and as a tone on the next,
  // and a low note as more or less bass, although one voice plays them all.
  const lines: [string, (i: number) => number, Pick<Note, 'noise' | 'decay'>, number][] = [
    ['a kick drum', () => 33, {noise: .3, decay: .06}, 0], ['a tom', () => 45, {noise: .1, decay: .15}, 0],
    ['a ride cymbal', () => 90, {noise: .9, decay: .3}, 0], ['a bass on one note', () => 45, {decay: .3}, .1],
    ['a scale over three octaves', i => scale(36, i % 42 < 21 ? i % 42 : 42 - i % 42), {}, .1],
  ];
  it.each(lines)('are the beats of %s from 160 to 240 BPM', async (_, midi, sound, spread) => {
    for (const tempo of [160, 200, 240]) {
      const {level, late} = player(tempo), beats = Array.from({length: 48}, (_, i) => .15 + i * 60 / tempo);
      const {bpm, grid, confidence} = await detectTempo(strike(beats.map((time, i) =>
        ({time: time + (spread && late()), midi: midi(i), level: level(.65, spread), ...sound}))), RATE);
      expect.soft(Math.abs(bpm / tempo - 1), `${tempo} BPM: ${bpm}`).toBeLessThan(.01);
      expect.soft(matchTimes(grid.beats, beats), `${tempo} BPM`).toMatchObject({misses: 0, extras: 0});
      expect.soft(confidence, `${tempo} BPM`).toBeGreaterThan(.5);
    }
  });

  it('are the beats of a click up to 420 BPM', async () => {
    for (const [tempo, start] of [[300, .15], [360, .15], [420, .1], [420, .13], [420, .16]] as const) {
      const beats = Array.from({length: 40}, (_, i) => start + i * 60 / tempo);
      const {bpm, grid} = await detectTempo(strike(beats.map(time => ({time, midi: 84, level: .6, decay: .03}))), RATE);
      expect.soft(Math.abs(bpm / tempo - 1), `${tempo} BPM: ${bpm}`).toBeLessThan(.01);
      expect.soft(matchTimes(grid.beats, beats), `${tempo} BPM`).toMatchObject({misses: 0, extras: 0});
    }
  });

  it('are the beats of a cymbal that rings on between the hits', async () => {
    for (const [tempo, ring] of [[180, .2], [200, .23], [220, .26]] as const) {
      const beats = Array.from({length: 48}, (_, i) => .15 + i * 60 / tempo);
      const hit = (time: number, level: number): Note => ({time, midi: 90, level, noise: .9, decay: .05});
      const {bpm, grid} = await detectTempo(strike(beats.flatMap((time, i) =>
        [hit(time, .65), ...i % 3 ? [hit(time + 30 / tempo, ring)] : []])), RATE);
      expect.soft(Math.abs(bpm / tempo - 1), `${tempo} BPM: ${bpm}`).toBeLessThan(.01);
      expect.soft(matchTimes(grid.beats, beats), `${tempo} BPM`).toMatchObject({misses: 0, extras: 0});
    }
  });

  /** A tune whose notes follow each other at `gaps`, given in seconds. */
  const tune = (gaps: readonly number[], seed: number, loud: (i: number) => number = () => .6) => {
    const {level, late} = player(seed), starts = [.15];
    for (const gap of gaps) starts.push(starts[starts.length - 1]! + gap);
    return {starts, sound: strike(starts.map((time, i) => ({time: time + late(), midi: TUNE[i % 8]!, level: level(loud(i))})))};
  };

  it.each([[7, 1, 200], [6, 3, 160], [10, 2, 220]])('go on through the rests of phrases: %i notes and %i rests at %i BPM', async (notes, rests, tempo) => {
    const {starts, sound} = tune(Array.from({length: 6 * notes - 1}, (_, i) => (i % notes === notes - 1 ? 1 + rests : 1) * 60 / tempo), 3);
    const {bpm, grid, confidence} = await detectTempo(sound, RATE);
    expect(Math.abs(bpm / tempo - 1), `${bpm}`).toBeLessThan(.01);
    expect(matchTimes(grid.beats, starts)).toMatchObject({misses: 0, extras: 5 * rests});
    expect(confidence).toBeGreaterThan(.5);
  });

  // Phrases as short as these are too few notes to tell a strong place by.
  it.each([[5, 1, .7, .4], [6, 2, .8, .3]])('show their accents through the rests of phrases: %i notes and %i rests', async (notes, rests, strong, weak) => {
    const places = Array.from({length: 10 * notes}, (_, i) => i + rests * Math.floor(i / notes));
    const {starts, sound} = tune(places.slice(1).map((place, i) => (place - places[i]!) * .3), 3, i => places[i]! % 2 ? weak : strong);
    const {bpm, grid} = await detectTempo(sound, RATE);
    expect(Math.abs(bpm / 100 - 1), `${bpm}`).toBeLessThan(.01);
    expect(matchTimes(grid.beats, starts.filter((_, i) => places[i]! % 2 === 0)).misses).toBe(0);
  });

  it('are less certain when there are few of them', async () => {
    const [few, many] = await Promise.all([5, 12].map(count => detectTempo(tune(Array.from({length: count - 1}, () => .5), 1).sound, RATE)));
    expect(few!.confidence).toBeLessThan(.7);
    expect(many!.confidence).toBeGreaterThan(.75);
  });

  it('make a beat in the same number after a free pause', async () => {
    // Only the first phrase shows by its accents that three notes make a beat.
    const {starts, sound} = tune(Array.from({length: 71}, (_, i) => (i % 12 === 11 ? 1.4 : 1) * .23), 3, i => i < 12 && i % 3 === 0 ? .8 : .5);
    const {bpm, grid, confidence} = await detectTempo(sound, RATE);
    expect(Math.abs(bpm * .69 / 60 - 1), `${bpm}`).toBeLessThan(.01);
    expect(matchTimes(grid.beats, starts.filter((_, i) => i % 3 === 0)).misses).toBeLessThan(3);
    expect(confidence).toBeGreaterThan(.3);
  });

  it.each([[16, 8, 100], [16, 8, 120], [4, 2, 100], [4, 2, 120]])('are read at one level beside notes twice as long: %i eighths and %i quarters at %i BPM', async (eighths, quarters, tempo) => {
    const {starts, sound} = tune(Array.from({length: 71}, (_, i) => (i % (eighths + quarters) < eighths ? 30 : 60) / tempo), 3);
    const {bpm, grid, confidence} = await detectTempo(sound, RATE);
    expect(Math.abs(bpm / tempo - 1), `${bpm}`).toBeLessThan(.01);
    expect(matchTimes(grid.beats, starts.filter((_, i) => i % (eighths + quarters) >= eighths || i % 2 === 0))).toMatchObject({misses: 0, extras: 0});
    expect(confidence).toBeGreaterThan(.5);
  });

  it.each([90, 100, 112])('are told from a kick and a hat that share them, at %i BPM', async tempo => {
    // The kicks fall in no regular turn, so only their sound tells the two apart.
    const {level, late} = player(4), kick = (i: number) => [0, 2, 7, 9, 10].includes(i % 16);
    const {bpm} = await detectTempo(render(Array.from({length: 64}, (_, i) =>
      ({time: .15 + i * 30 / tempo + late(), sound: kick(i) ? 'kick' : 'hat', level: level(kick(i) ? .8 : .3)})), RATE), RATE);
    expect(Math.abs(bpm / tempo - 1), `${bpm}`).toBeLessThan(.01);
  });
});

describe('a metronome', () => {
  // The levels of one bar, and the notes to a beat.
  const bars: [string, number[], number, number[]][] = [
    ['with a louder first beat', [1, .6, .6, .6], 1, [40, 100, 184, 260]],
    ['with a louder first and third beat', [1, .5, .75, .5], 1, [72, 138, 208]],
    ['in three', [1, .6, .6], 1, [50, 120, 160]],
    ['with a much louder first of two', [1, .4], 1, [50, 72]],
    ['with quiet offbeats', [1, .3, .6, .3, .6, .3, .6, .3], 2, [60, 100, 140]],
    ['with quiet offbeats in three', [1, .3, .6, .3, .6, .3], 2, [60, 96, 132]],
    ['with four to a beat', [1, .35, .5, .35, .75, .35, .5, .35], 4, [84, 120]],
  ];
  it.each(bars)('keeps its beat %s', async (_, levels, parts, tempos) => {
    for (const tempo of tempos) {
      const {level, late} = player(tempo), beats = Array.from({length: 24}, (_, i) => .15 + i * 60 / tempo);
      const {bpm, grid} = await detectTempo(strike(Array.from({length: 24 * parts}, (_, i) =>
        ({time: .15 + i * 60 / tempo / parts + .2 * late(), midi: 84, level: level(levels[i % levels.length]!, .03), decay: .03}))), RATE);
      expect.soft(Math.abs(bpm / tempo - 1), `${tempo} BPM: ${bpm}`).toBeLessThan(.01);
      expect.soft(matchTimes(grid.beats, beats), `${tempo} BPM`).toMatchObject({misses: 0, extras: 0});
    }
  });

  it('keeps its beat while it grows louder', async () => {
    const beats = Array.from({length: 40}, (_, i) => .15 + i * .3);
    const {bpm} = await detectTempo(strike(beats.map((time, i) => ({time, midi: 84, level: .2 + .8 * i / 40, decay: .03}))), RATE);
    expect(bpm).toBeCloseTo(200, 0);
  });
});

describe('figures without an accent', () => {
  // Notes to a beat, and the note of the chord that each of them plays.
  const figures: [string, number, number[], number][] = [
    ['Alberti eighths', 2, [1, 3, 2, 3], 112], ['Alberti sixteenths', 4, [1, 3, 2, 3], 72],
    ['broken chords in eighths', 2, [0, 1, 2, 3, 2, 1], 120], ['broken chords in sixteenths', 4, [0, 1, 2, 3], 84],
    ['a rising and falling scale', 2, [], 96],
    ['chords up and down in triplets', 3, [0, 1, 2, 3, 2, 1], 60], ['the same, faster', 3, [0, 1, 2, 3, 2, 1], 69],
  ];
  it.each(figures)('are read at a level of their metre: %s', async (_, parts, figure, tempo) => {
    for (const seed of [1, 2]) {
      const {level, late} = player(seed), notes = Array.from({length: 48 * parts}, (_, i) => {
        const chord = CHORDS[Math.floor(i / parts / 4) % 4]!, step = i % 14;
        const midi = figure.length ? chord[figure[i % figure.length]!]! : scale(60, step < 8 ? step : 14 - step);
        return {time: .15 + i * 60 / tempo / parts + late(), midi, level: level(.6)};
      });
      const {bpm, grid} = await detectTempo(strike(notes), RATE);
      const levels = (parts === 3 ? [.5, 1, 3] : [.5, 1, 2, 4]).map(ratio => Math.abs(bpm / tempo / ratio - 1));
      expect.soft(Math.min(...levels), `take ${seed}: ${bpm}`).toBeLessThan(.02);
      expect.soft(matchTimes(grid.beats, notes.map(note => note.time)).extras, `take ${seed}`).toBeLessThan(3);
    }
  });

  it('are read at a level of their metre: triplets under a melody on every second beat', async () => {
    for (const seed of [1, 2]) {
      const {level, late} = player(seed), notes = Array.from({length: 24}, (_, b) => {
        const time = .15 + b, chord = CHORDS[b >> 2 & 3]!;
        return [...b % 2 ? [] : [{time: time + late(), midi: TUNE[b >> 1 & 7]! + 12, level: level(.7), decay: .8}],
          ...[0, 1, 2].map(k => ({time: time + k / 3 + late(), midi: chord[k]!, level: level(k ? .45 : .8)}))];
      }).flat().sort((a, b) => a.time - b.time);
      const {bpm} = await detectTempo(strike(notes), RATE);
      expect.soft(Math.min(...[.5, 1, 3].map(ratio => Math.abs(bpm / 60 / ratio - 1))), `take ${seed}: ${bpm}`).toBeLessThan(.02);
    }
  });
});

describe('low notes', () => {
  it.each([96, 112, 132])('are on the beat of a march at %i BPM, not the louder chords after them', async tempo => {
    for (const seed of [1, 2]) {
      const {level, late} = player(seed), beats = Array.from({length: 48}, (_, i) => .15 + i * 60 / tempo);
      const {bpm, grid, confidence} = await detectTempo(strike(beats.flatMap((time, b) => {
        const chord = CHORDS[(b >> 2) % 4]!, hand = time + 30 / tempo + late();
        return [{time: time + late(), midi: chord[0]! - (b % 2 ? 5 : 0), level: level(.7)},
          ...chord.slice(1).map(midi => ({time: hand, midi, level: level(.45)}))];
      })), RATE);
      expect.soft(Math.abs(bpm / tempo - 1), `take ${seed}: ${bpm}`).toBeLessThan(.01);
      expect.soft(matchTimes(grid.beats, beats).extras, `take ${seed}`).toBeLessThan(3);
      expect.soft(confidence, `take ${seed}`).toBeGreaterThan(.3);
    }
  });

  it.each([120, 132])('do not draw the beat away from the drum that marks it, at %i BPM', async tempo => {
    const {level, late} = player(tempo), beats = Array.from({length: 40}, (_, i) => .15 + i * 60 / tempo);
    const {bpm, grid} = await detectTempo(strike(beats.flatMap((time, b) => [
      {time: time + late(), midi: b % 2 ? 62 : 80, level: level(.8), noise: .9, decay: .06},
      {time: time + 30 / tempo + late(), midi: CHORDS[b >> 2 & 3]![0]! - 8, level: level(.4), decay: .2}])), RATE);
    expect(Math.abs(bpm / tempo - 1), `${bpm}`).toBeLessThan(.01);
    expect(matchTimes(grid.beats, beats)).toMatchObject({misses: 0, extras: 0});
  });

  it.each([
    ['funk', [0]], ['hip hop', [0]], ['rock', [0, 2]], ['shuffle', [0, 2]], ['waltz', [0]],
  ])('start the bars under a louder snare: %s', async (name, starts) => {
    for (const tempo of GROOVES[name]!.bpm) {
      const {hits, beats} = playGroove(name, tempo, 'drums', 1);
      const {grid} = await detectTempo(render(hits.map(hit => hit.sound === 'snare' ? {...hit, level: 2 * hit.level} : hit), RATE), RATE);
      const places = grid.downbeats?.map(time => beats.findIndex(beat => Math.abs(beat - time) < .05) % (name === 'waltz' ? 3 : 4));
      expect.soft([...new Set(places)].sort(), `${tempo} BPM`).toEqual(starts);
    }
  });
});

describe('a tempo that moves', () => {
  /** Beat times under a tempo given at each moment. */
  const beatsAt = (tempo: (time: number) => number, seconds: number) => {
    const beats = [.2];
    while (beats[beats.length - 1]! < seconds) beats.push(beats[beats.length - 1]! + 60 / tempo(beats[beats.length - 1]!));
    return beats;
  };
  /** Bass on the beat, a chord note with it and one or two notes before the next beat. */
  const accompany = (beats: readonly number[], parts: number, seed: number) => {
    const {level, late} = player(seed);
    return beats.slice(0, -1).flatMap((time, b) => {
      const chord = CHORDS[(b >> 2) % 4]!, gap = beats[b + 1]! - time;
      return [{time: time + late(), midi: chord[0]! - (b % 2 ? 5 : 12), level: level(.8)},
        ...Array.from({length: parts}, (_, k) => ({time: time + k * gap / parts + late(), midi: chord[1 + k]! + 12, level: level(k ? .45 : .6)}))];
    }).sort((a, b) => a.time - b.time);
  };
  const follows = async (beats: readonly number[], notes: readonly Note[]) => {
    const {grid, confidence} = await detectTempo(strike(notes), RATE), {hits, misses, extras} = matchTimes(grid.beats, beats.slice(0, -1), .07);
    expect.soft(2 * hits / (2 * hits + misses + extras)).toBeGreaterThan(.93);
    expect.soft(confidence).toBeGreaterThan(.3);
  };

  it.each([
    [96, .15, 10, 3], [122, .15, 20, 3], [96, .18, 20, 2], [122, .18, 30, 2],
  ])('keeps its beats around %i BPM, give or take %f in waves of %i seconds, with %i notes to a beat', async (tempo, depth, wave, parts) => {
    const beats = beatsAt(time => tempo * (1 + depth * Math.sin(2 * Math.PI * time / wave)), 50);
    await follows(beats, accompany(beats, parts, tempo + wave));
  });

  it.each([
    [100, 115, 2], [100, 85, 2], [92, 115, 3], [120, 96, 3],
  ])('goes from %i to %i BPM and back, with %i notes to a beat', async (tempo, other, parts) => {
    const beats = beatsAt(time => time < 24 || time > 48 ? tempo : other, 72);
    await follows(beats, accompany(beats, parts, tempo));
  });

  it.each([[84, 1.16], [100, 1.16], [120, 1.16], [100, 1.25]])(
    'keeps every beat of accented clicks at %i BPM through a middle part %f times as fast', async (tempo, faster) => {
      const beats = beatsAt(time => time < 32 || time > 70 ? tempo : tempo * faster, 100), {level, late} = player(tempo);
      const click = (time: number, loud: number): Note => ({time: time + late(), midi: 88, level: level(loud), noise: .15, decay: .03});
      await follows(beats, beats.slice(0, -1).flatMap((time, b) =>
        [click(time, b % 4 ? .55 : .95), click((time + beats[b + 1]!) / 2, .28)]));
    });

  it('keeps the beat level on both sides of a rest and a change of tempo', async () => {
    const before = beatsAt(() => 108, 20), after = beatsAt(() => 92, 20).map(time => time + before[before.length - 1]! + 2.5);
    const {grid} = await detectTempo(strike([...accompany(before, 2, 1), ...accompany(after, 2, 2)]), RATE);
    const part = (beats: readonly number[]) => matchTimes(grid.beats.filter(time => time > beats[0]! - .1 && time < beats[beats.length - 2]! + .1), beats.slice(0, -1), .07);
    expect(part(before)).toMatchObject({misses: 0, extras: 0});
    expect(part(after)).toMatchObject({misses: 0, extras: 0});
  });
});

describe('confidence', () => {
  /** Sounds at random moments, `rate` of them in a second. */
  const scattered = (seed: number, rate: number, seconds: number, note: (random: () => number) => Omit<Note, 'time'>) => {
    const random = rng(seed), notes: Note[] = [];
    for (let time = .3; time < seconds; time -= Math.log(1 - random()) / rate) notes.push({time, ...note(random)});
    return strike(notes);
  };
  const held = (midis: readonly number[]) => Float32Array.from({length: 20 * RATE}, (_, i) =>
    Math.min(1, i / 400) * midis.reduce((sum, midi) => sum + .6 / midis.length * Math.sin(2 * Math.PI * midiToHz(midi) * i / RATE), 0));
  const rain = (seed: number) => {
    const drops = scattered(seed, 6, 20, random => ({midi: 84 + 20 * random(), level: .3 + .7 * random(), noise: .5, decay: .01}));
    const hiss = whiteNoise(drops.length / RATE, RATE, .02, seed);
    return drops.map((x, i) => x + (hiss[i] ?? 0));
  };
  // Syllables come at an uneven four or so in a second, in phrases.
  const speech = (seed: number) => {
    const random = rng(seed), notes: Note[] = [];
    for (let time = .2; time < 25; time += .4 + .8 * random()) {
      for (let k = 3 + 9 * random(); k > 0; k--) {
        notes.push({time, midi: 48 + 7 * random(), level: .4 + .6 * random(), noise: .5 * random(), decay: .04 + .06 * random()});
        time += .13 + .2 * random();
      }
    }
    return strike(notes);
  };

  const without: [string, (seed: number) => Float32Array][] = [
    ['rain', rain], ['syllables', speech],
    ['knocks at random', seed => scattered(seed, 3, 25, random => ({midi: 45 + 12 * random(), level: .3 + .7 * random(), noise: .3, decay: .03}))],
    ['typing', seed => scattered(seed, 7, 25, random => ({midi: 90, level: .3 + .5 * random(), noise: .9, decay: .006}))],
    ['notes at random', seed => scattered(seed, 2, 25, random => ({midi: 57 + 24 * random(), level: .3 + .5 * random()}))],
    ['a held major chord', () => held([57, 61, 64])], ['a held minor seventh', () => held([57, 60, 64, 67])], ['a held octave', () => held([45, 57, 69])],
    ['four chords, each held for six seconds', () => strike([0, 6, 12, 18].flatMap((time, i) =>
      CHORDS[i]!.map(midi => ({time: time + .2, midi, level: .5, decay: 3}))))],
  ];
  it.each(without)('stays below .3 for %s', async (_, sound) => {
    for (const seed of [1, 2, 3]) {
      const {confidence} = await detectTempo(sound(seed), RATE);
      expect.soft(confidence, `take ${seed}`).toBeLessThan(.3);
    }
  });

  it.each(['rock', 'waltz', 'shuffle', 'jazz ride', 'bossa'])('is well above .3 for music with a beat: %s', async name => {
    const {hits} = playGroove(name, 126, 'band', 3), {confidence} = await detectTempo(render(hits, RATE), RATE);
    expect(confidence).toBeGreaterThan(.4);
  });
});
