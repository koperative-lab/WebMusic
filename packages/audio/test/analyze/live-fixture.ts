// ============================================================================
// Music as a microphone hears it, for the live tempo tracker: grooves with
// human timing, clicks with accents and swing, room noise, and the sounds that
// come before the music. Every signal is made from a seed, and its tempo is known.
//
// Test material only: every user-facing example plays Arabesque No. 1.
// ============================================================================

import {applyBiquad, designBiquad} from '../../src/core';
import {createTempoTracker, type TempoTrackerSnapshot} from '../../src/analyze/headless/tempo-tracker';
import {midiToHz, rng, silence} from './signals';

export const RATE = 22050;

/** Numbers around zero with a standard deviation of one. */
function normal(random: () => number) {
  return () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

function add(pcm: Float32Array, sound: Float32Array, time: number, level: number) {
  const start = Math.round(time * RATE);
  for (let i = Math.max(0, -start); i < sound.length && start + i < pcm.length; i++) pcm[start + i] += level * sound[i];
}

function render(seconds: number, sample: (t: number) => number) {
  const sound = silence(seconds, RATE);
  for (let i = 0; i < sound.length; i++) sound[i] = sample(i / RATE);
  return sound;
}

const tone = (hz: number, seconds: number, decay: number, partials = [1, .4, .2]) => render(seconds, t =>
  Math.min(1, t / .003) * Math.exp(-t / decay) * partials.reduce((sum, level, i) => sum + level * Math.sin(2 * Math.PI * hz * (i + 1) * t), 0));

/** One bar: `x` is a note, `o` a soft one. Sixteen steps are sixteenths, twelve are triplets. */
export interface Groove {
  kick: string;
  snare: string;
  hat: string;
  bass?: string;
  chords?: string;
}

export const GROOVES: Record<string, Groove> = {
  rock: {kick: 'x.......x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.'},
  house: {kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.'},
  sixteenths: {kick: 'x..x....x.x.....', snare: '....x.......x...', hat: 'xoxoxoxoxoxoxoxo'},
  funk: {kick: 'x.x.......x.....', snare: '....x..o.o..x..o', hat: 'x.x.x.x.x.x.x.x.'},
  'boom bap': {kick: 'x......x..x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.'},
  shuffle: {kick: 'x.....x.....', snare: '...x.....x..', hat: 'x.xx.xx.xx.x'},
  'rock band': {kick: 'x.......x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', bass: 'x.x.x.x.x.x.x.x.', chords: 'x.......x.......'},
  'pop band': {kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.', bass: 'x..x..x.x..x..x.', chords: 'x..x..x.........'},
  'soul band': {kick: 'x..x......x.....', snare: '....x.......x...', hat: 'xoxoxoxoxoxoxoxo', bass: 'x..x..x...x...x.', chords: '....x.......x...'},
  'shuffle band': {kick: 'x.....x.....', snare: '...x.....x..', hat: 'x.xx.xx.xx.x', bass: 'x..x..x..x..', chords: 'x.....x.....'},
};

/** The tempo at a beat, or one tempo for all of them. */
export type Tempo = number | ((beat: number) => number);

/** When the parts of a beat come, from the first one until the end. */
function timesOf(bpm: Tempo, seconds: number, parts: number) {
  const times = [.1];
  for (let i = 0; times[i] < seconds; i++) times.push(times[i] + 60 / parts / (typeof bpm === 'number' ? bpm : bpm(i / parts)));
  return times;
}

/** A groove as people play it: every note some milliseconds early or late, and no two at the same level. */
export function playGroove({kick, snare, hat, bass, chords}: Groove, bpm: Tempo, seconds: number, seed: number) {
  const random = rng(seed), some = normal(random), pcm = silence(seconds, RATE), times = timesOf(bpm, seconds, kick.length / 4);
  const noise = (length: number, decay: number) => render(length, t => (random() * 2 - 1) * Math.exp(-t / decay));
  const highpass = designBiquad('highpass', RATE, 6000);
  const drum = render(.3, t => Math.sin(2 * Math.PI * (48 * t + 3.2 * (1 - Math.exp(-t / .03)))) * Math.exp(-t / .1));
  const snares = [0, 1, 2].map(() => {
    const body = tone(190, .2, .04), rattle = noise(.2, .05);
    return rattle.map((x, i) => .7 * x + .5 * body[i]);
  });
  const hats = [0, 1, 2].map(() => applyBiquad(noise(.08, .015), highpass));
  const roots = [33, 33, 38, 40];
  const play = (line: string | undefined, bar: number, sound: (i: number) => Float32Array, level: number) => {
    for (let i = 0; line && i < line.length; i++) {
      if (line[i] === '.') continue;
      const time = times[bar * kick.length + i] + .006 * Math.max(-2.5, Math.min(2.5, some()));
      add(pcm, sound(i), time, level * (line[i] === 'o' ? .4 : 1) * (1 + .08 * some()));
    }
  };
  for (let bar = 0; bar * kick.length < times.length; bar++) {
    const root = roots[bar % 4];
    play(kick, bar, () => drum, .8);
    play(snare, bar, i => snares[(bar + i) % 3], .6);
    play(hat, bar, i => hats[(bar + i) % 3], .3);
    if (bass) play(bass, bar, i => tone(midiToHz(root + (i % 8 ? 7 : 0)), .3, .15), .4);
    if (chords) play(chords, bar, () => [0, 4, 7].map(n => tone(midiToHz(root + 24 + n), .8, .35)).reduce((a, b) => a.map((x, k) => x + b[k])), .12);
  }
  return pcm;
}

/**
 * Clicks at the given levels, one after the other. `swing` puts a softer click late between two of them.
 * `vary` is the standard deviation of the levels, and `loose` that of the times in seconds.
 */
export function clicks(bpm: number, seconds: number, {levels = [1], swing = 0, seed = 1, vary = 0, loose = 0} = {}) {
  const pcm = silence(seconds, RATE), period = 60 / bpm, some = normal(rng(seed)), off = normal(rng(seed + 1000));
  const click = render(.03, t => Math.sin(2 * Math.PI * 1500 * t) * Math.exp(-t / .004));
  for (let i = 0; .05 + i * period < seconds; i++) {
    add(pcm, click, .05 + i * period + loose * off(), .7 * levels[i % levels.length] * (1 + vary * some()));
    if (swing) add(pcm, click, .05 + (i + 2 / 3) * period + loose * off(), .7 * swing * (1 + vary * some()));
  }
  return pcm;
}

/** One or more low-pass filters of 6 dB for each octave, one after the other. */
function below(hz: number, filters: number, some: () => number) {
  const pass = 1 - Math.exp(-2 * Math.PI * hz / RATE), last = Array.from({length: filters}, () => 0);
  return () => last.reduce((x, y, i) => last[i] = y + pass * (x - y), some());
}

/**
 * Colours white noise. Few microphones deliver it as it is: `air` falls above 3 kHz, `pink` has the same
 * power in every octave, a `fan` has little above 400 Hz, and a `rumble` falls from the lowest tones on.
 */
const ROOMS = {
  white: (some: () => number) => some,
  air: (some: () => number) => below(3000, 2, some),
  fan: (some: () => number) => below(400, 2, some),
  rumble: (some: () => number) => below(30, 1, some),
  pink(some: () => number) {
    let low = 0, middle = 0, high = 0;
    return () => {
      const x = some();
      low = .99765 * low + .099046 * x;
      middle = .963 * middle + .2965164 * x;
      high = .57 * high + 1.0526913 * x;
      return low + middle + high + .1848 * x;
    };
  },
};

export type Room = keyof typeof ROOMS;

/** Adds the noise of a room, in dB relative to full scale. */
export function withNoise(pcm: Float32Array, decibels: number, room: Room = 'white', seed = 7) {
  const noise = Float32Array.from(pcm, ROOMS[room](normal(rng(seed))));
  const level = 10 ** (decibels / 20) / Math.sqrt(noise.reduce((sum, x) => sum + x * x, 0) / noise.length);
  return pcm.map((x, i) => x + level * noise[i]);
}

/** What goes on in a room before the music starts. */
export const BEFORE: Record<string, (seconds: number) => Float32Array> = {
  // Syllables of a voice, two to six a second, with pauses for breath.
  speech(seconds) {
    const random = rng(11), pcm = silence(seconds, RATE);
    for (let time = .2; time < seconds;) {
      const hz = 110 + 70 * random(), length = .08 + .16 * random(), buzz = [1, .8, .7, .3, .5, .2].map(x => x * random());
      add(pcm, render(length, t => Math.sin(Math.PI * t / length) * buzz.reduce((sum, x, i) => sum + x * Math.sin(2 * Math.PI * hz * (i + 1) * t), 0)),
        time, .1 + .2 * random());
      time += length + .05 + .25 * random() + (random() < .12 ? .7 : 0);
    }
    return pcm;
  },
  // Single strings, plucked again until they are in tune.
  tuning(seconds) {
    const random = rng(12), pcm = silence(seconds, RATE);
    for (let time = .1, i = 0; time < seconds; i++) {
      add(pcm, tone(midiToHz([40, 45, 50, 55, 59, 64][i >> 2] ?? 64) * (.985 + .015 * random()), 1.4, .5), time, .3);
      time += .5 + 1.1 * random();
    }
    return pcm;
  },
  // Another piece, at a tempo that has nothing to do with the next one.
  'another tempo': seconds => playGroove(GROOVES.rock, 97, seconds, 13),
};

/** Every reading of a live tracker, from blocks of about 46 ms. */
export function listen(pcm: Float32Array, options: {minBpm?: number; maxBpm?: number} = {}) {
  const tracker = createTempoTracker({sampleRate: RATE, ...options}), readings: TempoTrackerSnapshot[] = [];
  for (let i = 0; i + 1024 <= pcm.length; i += 1024) readings.push(tracker.push(pcm.subarray(i, i + 1024)));
  return readings;
}

/** How long the tempo was right from a time on, and how often the reading went to another level. */
export function judge(readings: TempoTrackerSnapshot[], bpm: Tempo, from: number, until = Infinity) {
  const span = readings.filter(r => r.seconds >= from && r.seconds < until);
  let changes = 0, last = 0;
  for (const {bpm: read} of span) {
    if (!read) continue;
    if (last && Math.abs(Math.log2(read / last)) > .2) changes++;
    last = read;
  }
  const times = timesOf(bpm, readings[readings.length - 1].seconds, 4);
  const at = (seconds: number) => typeof bpm === 'number' ? bpm : bpm((times.findIndex(time => time > seconds) - 1) / 4);
  return {right: span.filter(r => Math.abs(r.bpm / at(r.seconds) - 1) < .05).length / span.length, changes};
}
