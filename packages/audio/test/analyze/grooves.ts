// ============================================================================
// Ordinary grooves at their natural tempos, played by hand: every hit has a
// level of its own and lands some milliseconds beside its place, and the
// tempo breathes. In a free take hits are also left out and added, and every
// fourth bar ends in a fill. A take can be heard, or read as the attacks a
// detector finds in it, which is a hundred times faster.
//
// Test material only: every user-facing example plays Arabesque No. 1.
// ============================================================================

import type {Pulse} from '../../src/analyze/core/tempo-onsets';
import {rng, silence} from './signals';

/** Level, shares of low sound and of noise, decay in seconds, and pitch in hertz. */
const SOUNDS = {
  kick: {level: 1, bass: .75, noise: .05, decay: .08, hz: 52},
  snare: {level: .85, bass: .3, noise: .6, decay: .06, hz: 190},
  clap: {level: .45, bass: .05, noise: .8, decay: .03, hz: 900},
  rim: {level: .4, bass: .05, noise: .5, decay: .02, hz: 1100},
  brush: {level: .5, bass: 0, noise: 1, decay: .05, hz: 0},
  hat: {level: .15, bass: 0, noise: 1, decay: .02, hz: 0},
  ride: {level: .2, bass: 0, noise: 1, decay: .08, hz: 0},
  bass: {level: .5, bass: .65, noise: 0, decay: .3, hz: 65.4},
  chord: {level: .4, bass: .05, noise: 0, decay: .5, hz: 261.6},
} as const;
type Sound = keyof typeof SOUNDS;

interface Groove {
  /** Two tempos at which it is played. */
  bpm: readonly [number, number];
  /** Steps to a beat: 4 unless given. */
  steps?: number;
  /** Share of a beat by which every second step comes late. */
  swing?: number;
  /** One or two bars for each sound: x a hit, X an accent, o a ghost note. */
  bars: Partial<Record<Sound, string>>;
}

export const GROOVES: Record<string, Groove> = {
  rock: {bpm: [84, 126], bars: {kick: 'X.......X.x.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.'}},
  funk: {bpm: [98, 110], bars: {kick: 'X.x...x...x..x..', snare: '....X..o.o..X..o', hat: 'x.x.x.x.x.x.x.x.'}},
  'hip hop': {bpm: [86, 94], swing: .08, bars: {kick: 'X......xx.x.....', snare: '....X.......X..o', hat: 'x.x.x.x.x.x.x.x.'}},
  disco: {bpm: [112, 122], bars: {kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xoXoxoXoxoXoxoXo'}},
  house: {bpm: [120, 127], bars: {kick: 'X...X...X...X...', clap: '....x.......x...', ride: '..X...X...X...X.'}},
  techno: {bpm: [130, 138], bars: {kick: 'X...X...X...X...', hat: 'ooXoooXoooXoooXo'}},
  'drum and bass': {bpm: [168, 175], bars: {kick: 'X.........x.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.'}},
  reggae: {bpm: [72, 80], bars: {kick: '........X.......', snare: '........X.......', hat: 'x.x.x.x.x.x.x.x.'}},
  bossa: {bpm: [120, 136], bars: {kick: 'X.....x.X.....x.', rim: 'x.....x.....x...x.....x...x.....', hat: 'x.x.x.x.x.x.x.x.'}},
  samba: {bpm: [100, 112], bars: {kick: 'X..xX..xX..xX..x', rim: 'x.x..x.x.x.xx.x.', hat: 'xoxoxoxoxoxoxoxo'}},
  shuffle: {bpm: [96, 116], steps: 3, bars: {kick: 'X.....X.....', snare: '...X.....X..', hat: 'x.xx.xx.xx.x'}},
  'jazz ride': {bpm: [126, 160], steps: 3, bars: {kick: 'o..o..o..o..', ride: 'X..x.xX..x.x', hat: '...x.....x..'}},
  waltz: {bpm: [126, 152], steps: 2, bars: {kick: 'X.....', snare: '..x.x.', hat: 'x.x.x.'}},
  'six eight ballad': {bpm: [50, 60], steps: 3, bars: {kick: 'X.....', snare: '...X..', hat: 'xxxxxx'}},
  brushes: {bpm: [72, 88], bars: {kick: 'o.......o.......', brush: 'x...X...x...X...', ride: 'x...x.oxx...x.ox'}},
};

export type Take = 'drums' | 'band' | 'free';

interface Hit {
  time: number;
  sound: Sound;
  level: number;
}

/** Thirty seconds of a groove and the times of its beats. */
export function playGroove(name: string, bpm: number, take: Take, seed: number) {
  const {bars, steps = 4, swing = 0} = GROOVES[name]!, random = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const wrong = take === 'free' ? .15 : 0, late = take === 'free' ? .015 : .008;
  // The tempo wanders by up to a hundredth and a half in waves of ten seconds.
  const beats = [.15], count = Math.ceil(bpm / 2), phase = 6.28 * random();
  for (let i = 0; i < count; i++) beats.push(beats[i]! + 60 / bpm * (1 + .015 * Math.sin(phase + beats[i]! * .63)));
  const at = (beat: number) => {
    const i = Math.min(count - 1, Math.floor(beat));
    return beats[i]! + (beat - i) * (beats[i + 1]! - beats[i]!);
  };
  const hits: Hit[] = [];
  const hit = (beat: number, sound: Sound, level: number) => {
    if (beat < count) hits.push({time: Math.max(.02, at(beat) + late * normal()), sound, level: SOUNDS[sound].level * level * Math.max(.3, 1 + .1 * normal())});
  };
  for (const [sound, bar] of Object.entries(bars) as [Sound, string][]) {
    for (let i = 0; i < count * steps; i++) {
      let mark = bar[i % bar.length]!;
      if (mark !== '.' && random() < wrong) mark = '.';
      else if (mark === '.' && random() < wrong / 3) mark = 'o';
      // A fill on the snare for the last two beats of every sixteen.
      if (take === 'free' && Math.floor(i / steps) % 16 >= 14) mark = sound === 'snare' || sound === 'rim' ? 'xoX'[Math.floor(3 * random())]! : '.';
      if (mark !== '.') hit((i + (i % 2 ? 2 * swing : 0)) / steps, sound, mark === 'X' ? 1.3 : mark === 'x' ? 1 : .4);
    }
  }
  if (take === 'band') {
    for (let beat = 0; beat < count; beat++) {
      hit(beat, 'bass', 1);
      if (steps === 4 && beat % 2) hit(beat + .5, 'bass', .7);
      if (beat % 4 === 0) hit(beat, 'chord', 1);
      if (steps === 4 && beat % 4 === 2) hit(beat + .5, 'chord', .8);
    }
  }
  return {beats: beats.slice(0, count), hits: hits.sort((a, b) => a.time - b.time)};
}

/** The attacks a detector finds: hits within 30 ms are one, and its sound is theirs by their energy. */
export function attacksOf(hits: readonly Hit[]): Pulse[] {
  const pulses: Pulse[] = [];
  for (let i = 0; i < hits.length;) {
    let energy = 0, bass = 0, noise = 0, time = 0, j = i;
    for (; j < hits.length && hits[j]!.time - hits[i]!.time < .03; j++) {
      const {sound, level} = hits[j]!, power = level * level;
      energy += power;
      time += power * hits[j]!.time;
      bass += power * SOUNDS[sound].bass;
      noise += power * SOUNDS[sound].noise;
    }
    const strength = Math.min(3, 1.4 * Math.sqrt(energy));
    pulses.push({time: time / energy, strength, rawStrength: strength, bass: bass / energy, broadband: noise / energy > .3});
    i = j;
  }
  return pulses;
}

/** The same hits as sound. */
export function render(hits: readonly Hit[], sampleRate: number) {
  const random = rng(99), pcm = silence(hits[hits.length - 1]!.time + 1, sampleRate);
  for (const {time, sound, level} of hits) {
    const {noise, decay, hz} = SOUNDS[sound], sweep = sound === 'kick' ? 2.6 : 0;
    const start = Math.round(time * sampleRate), tones = sound === 'chord' ? [1, 1.26, 1.5] : [1];
    let before = 0;
    for (let i = 0; i < 5 * decay * sampleRate && start + i < pcm.length; i++) {
      const t = i / sampleRate, value = 2 * random() - 1;
      // Two neighbouring samples of noise, one from the other, sound like metal.
      const hiss = hz ? value : value - before;
      before = value;
      let tone = 0;
      for (const ratio of tones) tone += Math.sin(2 * Math.PI * (hz * ratio * t + sweep * (1 - Math.exp(-t / .02)))) / tones.length;
      pcm[start + i] += .4 * level * Math.exp(-t / decay) * Math.min(1, t * 1000) * (noise * hiss + (1 - noise) * tone);
    }
  }
  return pcm;
}
