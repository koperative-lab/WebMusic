// ============================================================================
// A deterministic stereo beat with a known ground truth, for the estimators
// that read a mix: drum hits, bar phase, bass notes, chords, stereo and
// sections. Sixteen bars in 4/4 — intro (bars 1–4), main (5–12), break
// (13–14), main again (15–16) — in D major, I–I–IV–V.
//
//   kick   a sine swept from 150 Hz down to 45 Hz, centre
//   snare  a noise burst over a 190 Hz tone, slightly left
//   hat    noise above 8 kHz, half left
//   bass   a sustained sine with a second harmonic, gliding between notes
//   lead   five harmonics, a quarter note each, right
//   pad    the bar's triad, detuned apart on the two channels
//
// Test material only: every user-facing example plays Arabesque No. 1.
// ============================================================================

import {applyBiquad, designBiquad} from '../../src/core';
import {midiToHz, rng, silence} from './signals';

export interface FixtureHit {
  seconds: number;
  /** Sixteenth step inside the bar, 0–15. */
  step: number;
  bar: number;
  velocity: number;
}

export interface FixtureNote {
  bar: number;
  midi: number;
  startSeconds: number;
  endSeconds: number;
}

export interface BeatFixture {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  bpm: number;
  beatSeconds: number;
  barSeconds: number;
  firstDownbeat: number;
  bars: number;
  kicks: FixtureHit[];
  snares: FixtureHit[];
  hats: FixtureHit[];
  bass: FixtureNote[];
  /** Root of each bar's chord. */
  chords: string[];
  sections: {bar: number; name: 'intro' | 'main' | 'break'; startSeconds: number}[];
}

export interface BeatFixtureOptions {
  sampleRate?: number;
  bpm?: number;
  firstDownbeat?: number;
}

const BASS_NOTES = [26, 26, 31, 33]; // D1 D1 G1 A1: the root of each bar's chord
const CHORDS: readonly (readonly [number, number, number, string])[] = [
  [50, 54, 57, 'D'],
  [50, 54, 57, 'D'],
  [43, 47, 50, 'G'],
  [45, 49, 52, 'A'],
];
const LEAD: Record<string, readonly number[]> = {D: [62, 66, 69, 66], G: [67, 71, 74, 71], A: [69, 73, 76, 73]};

function sectionOf(bar: number): 'intro' | 'main' | 'break' {
  if (bar < 4) return 'intro';
  if (bar < 12) return 'main';
  return bar < 14 ? 'break' : 'main';
}

export function beatFixture(options: BeatFixtureOptions = {}): BeatFixture {
  const sampleRate = options.sampleRate ?? 44100;
  const bpm = options.bpm ?? 137;
  const firstDownbeat = options.firstDownbeat ?? 0.25;
  const beatSeconds = 60 / bpm;
  const stepSeconds = beatSeconds / 4;
  const barSeconds = beatSeconds * 4;
  const bars = 16;
  const length = Math.ceil((firstDownbeat + bars * barSeconds + 0.6) * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const random = rng(20261205);

  const mix = (buffer: Float32Array, seconds: number, pan: number, gain: number): void => {
    const angle = ((pan + 1) * Math.PI) / 4;
    const leftGain = Math.cos(angle) * gain;
    const rightGain = Math.sin(angle) * gain;
    const start = Math.round(seconds * sampleRate);
    for (let index = 0; index < buffer.length && start + index < length; index++) {
      left[start + index] += buffer[index]! * leftGain;
      right[start + index] += buffer[index]! * rightGain;
    }
  };
  const noise = (seconds: number, decay: number): Float32Array => {
    const buffer = new Float32Array(Math.round(seconds * sampleRate));
    for (let index = 0; index < buffer.length; index++) buffer[index] = (random() * 2 - 1) * Math.exp(-(index / sampleRate) / decay);
    return buffer;
  };
  const kick = (): Float32Array => {
    const buffer = new Float32Array(Math.round(0.3 * sampleRate));
    let phase = 0;
    for (let index = 0; index < buffer.length; index++) {
      const t = index / sampleRate;
      phase += (2 * Math.PI * (45 + 105 * Math.exp(-t / 0.03))) / sampleRate;
      buffer[index] = Math.sin(phase) * Math.exp(-t / 0.11);
    }
    return buffer;
  };
  const snare = (): Float32Array => {
    const buffer = noise(0.25, 0.055);
    for (let index = 0; index < buffer.length; index++) {
      const t = index / sampleRate;
      buffer[index] = buffer[index]! * 0.8 + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.04) * 0.5;
    }
    return buffer;
  };
  const hat = (): Float32Array => {
    const highpass = designBiquad('highpass', sampleRate, 8000);
    return applyBiquad(applyBiquad(noise(0.08, 0.014), highpass), highpass);
  };
  const tone = (seconds: number, hz: number, harmonics: readonly number[], attack: number, release: number, glideFrom?: number): Float32Array => {
    const buffer = new Float32Array(Math.round(seconds * sampleRate));
    let phase = 0;
    for (let index = 0; index < buffer.length; index++) {
      const t = index / sampleRate;
      const frequency = glideFrom === undefined ? hz : hz + (glideFrom - hz) * Math.exp(-t / 0.025);
      phase += (2 * Math.PI * frequency) / sampleRate;
      const envelope = Math.min(1, t / attack) * Math.min(1, (seconds - t) / release);
      let value = 0;
      for (let harmonic = 0; harmonic < harmonics.length; harmonic++) value += harmonics[harmonic]! * Math.sin(phase * (harmonic + 1));
      buffer[index] = value * envelope;
    }
    return buffer;
  };

  const fixture: BeatFixture = {
    left, right, sampleRate, bpm, beatSeconds, barSeconds, firstDownbeat, bars,
    kicks: [], snares: [], hats: [], bass: [], chords: [], sections: [],
  };
  let previousBass: number | undefined;
  for (let bar = 0; bar < bars; bar++) {
    const start = firstDownbeat + bar * barSeconds;
    const section = sectionOf(bar);
    const secondMain = section === 'main' && bar >= 14;
    const [first, third, fifth, name] = CHORDS[bar % 4]!;
    if (bar === 0 || sectionOf(bar - 1) !== section) fixture.sections.push({bar, name: section, startSeconds: start});
    fixture.chords.push(name);

    for (const midi of [first, third, fifth]) {
      mix(tone(barSeconds, midiToHz(midi) * 0.998, [1, 0, 0.3], 0.2, 0.2), start, -1, 0.05);
      mix(tone(barSeconds, midiToHz(midi) * 1.002, [1, 0, 0.3], 0.2, 0.2), start, 1, 0.05);
    }
    if (section !== 'break') {
      LEAD[name]!.forEach((midi, quarter) => {
        mix(tone(beatSeconds * 0.9, midiToHz(midi), [1, 0.5, 0.33, 0.25, 0.2], 0.01, 0.08), start + quarter * beatSeconds, 0.4, section === 'intro' ? 0.06 : 0.1);
      });
    }
    if (section !== 'intro') {
      const midi = section === 'main' && !secondMain ? BASS_NOTES[bar % 4]! : 26;
      const glide = previousBass !== undefined && previousBass !== midi ? midiToHz(previousBass) : undefined;
      mix(tone(barSeconds * 0.97, midiToHz(midi), [1, 0.15], 0.005, 0.03, glide), start, 0, 0.5);
      fixture.bass.push({bar, midi, startSeconds: start, endSeconds: start + barSeconds * 0.97});
      previousBass = midi;
    }
    const kickSteps = section !== 'main' ? [] : secondMain ? [0, 3, 6, 8, 11] : [0, 6, 8, 11];
    const snareSteps = section === 'main' ? [4, 12] : [];
    const hatSteps = section === 'intro' ? [0, 8] : section === 'break' ? [] : [0, 2, 6, 8, 10, 14];
    for (const step of kickSteps) {
      const velocity = step === 0 ? 1 : 0.6;
      mix(kick(), start + step * stepSeconds, 0, 0.85 * velocity);
      fixture.kicks.push({seconds: start + step * stepSeconds, step, bar, velocity});
    }
    for (const step of snareSteps) {
      mix(snare(), start + step * stepSeconds, -0.1, 0.45);
      fixture.snares.push({seconds: start + step * stepSeconds, step, bar, velocity: 1});
    }
    for (const step of hatSteps) {
      mix(hat(), start + step * stepSeconds, -0.5, 0.5);
      fixture.hats.push({seconds: start + step * stepSeconds, step, bar, velocity: 1});
    }
  }

  let peak = 0;
  for (let index = 0; index < length; index++) peak = Math.max(peak, Math.abs(left[index]!), Math.abs(right[index]!));
  const gain = 0.89 / peak;
  for (let index = 0; index < length; index++) {
    left[index] *= gain;
    right[index] *= gain;
  }
  return fixture;
}

/** How a list of detected times matches the expected ones within a tolerance. */
export function matchTimes(
  found: readonly number[],
  expected: readonly number[],
  toleranceSeconds = 0.035,
): {hits: number; misses: number; extras: number; meanOffset: number} {
  const used = new Set<number>();
  let hits = 0;
  let offsetSum = 0;
  for (const target of expected) {
    let best = -1;
    let bestDistance = toleranceSeconds;
    found.forEach((seconds, index) => {
      const distance = Math.abs(seconds - target);
      if (!used.has(index) && distance <= bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    if (best >= 0) {
      used.add(best);
      hits += 1;
      offsetSum += found[best]! - target;
    }
  }
  return {hits, misses: expected.length - hits, extras: found.length - hits, meanOffset: hits > 0 ? offsetSum / hits : Number.NaN};
}

/**
 * The limits with which a caller asks for a pattern's own tempo. Nobody taps
 * a pattern of several voices more slowly than about 50 or faster than about
 * 210 beats a minute, and the detector then prefers another level of it.
 */
export function limitsFor(bpm: number) {
  return bpm < 50 || bpm > 210 ? {minBpm: bpm / 1.4, maxBpm: 1.4 * bpm} : {};
}

export function secondaryAccents(bpm: number, sampleRate: number) {
  const period = 60 / bpm;
  const pcm = silence(24 * period, sampleRate);
  for (let i = 0; i < 24; i++) {
    pcm[Math.round((.035 + period * i) * sampleRate)] = [.3, 1, .3, .6][i % 4];
  }
  return pcm;
}

export function alternatingPulse(bpm: number, rate: number, weak: number, pickup: number, secondary = 1) {
  const period = 60 / bpm;
  const pcm = silence(20 * period, rate);
  for (let i = 0; i < 40; i++) {
    const start = Math.round((.025 + i * period / 2) * rate);
    const amplitude = (i + pickup) % 2 ? weak : (i + pickup) % 4 === 2 ? secondary : 1;
    for (let j = 0; j < rate * .01; j++) {
      pcm[start + j] = amplitude * Math.sin(2000 * Math.PI * j / rate) * Math.exp(-j / (.002 * rate));
    }
  }
  return pcm;
}

// An independent rhythm with played timing, a shifting level, a kick
// before the backbeat and a different number of high notes per beat.
export function groove(bpm: number, divisions: number, swing: boolean) {
  const sampleRate = 22050, period = 60 / bpm;
  const random = rng(123), beats: number[] = [];
  const samples = silence(.25 + 48 * period, sampleRate);
  function hit(time: number, hz: number, level: number, decay: number) {
    const start = Math.round(time * sampleRate);
    for (let i = 0; i < 5 * decay * sampleRate && start + i < samples.length; i++) {
      const value = hz ? Math.sin(2 * Math.PI * hz * i / sampleRate) : random() * 2 - 1;
      samples[start + i] += level * Math.exp(-i / (sampleRate * decay)) * value;
    }
  }
  for (let i = 0; i < 48; i++) {
    const time = .133 + i * period + (.5 - random()) * .014;
    beats.push(time);
    const level = (i < 8 ? .72 : i >= 32 ? .63 : 1) * (.94 + .1 * random());
    if (i % 2 === 0) hit(time, 92, level * (i % 4 ? .67 : .85), .058);
    else {
      hit(time, 192, level * .31, .04);
      hit(time, 0, level * .45, .043);
    }
    hit(time, 440 + 60 * (i % 4), .2 * level, .082);
    for (let j = 0; j < divisions; j++) {
      const phase = j === 1 && swing ? 2 / 3 : j / divisions;
      hit(time + phase * period, 0, level * (j ? .17 : .09), .009);
    }
    if (i % 4 === 2) hit(time + period * .75, 96, level * .52, .045);
  }
  return {samples, sampleRate, beats};
}

// Bass articulates the pulse under faster notes with overlapping tails.
export function arpeggio(bpm: number, divisions: number, level: number, pickup = 0) {
  const sampleRate = 16000, period = 60 / bpm;
  const pcm = silence(16 * period, sampleRate);
  function note(time: number, hz: number, gain: number, decay: number) {
    const start = Math.round(time * sampleRate);
    for (let i = 0; i < 6 * decay * sampleRate && start + i < pcm.length; i++) {
      const t = i / sampleRate;
      pcm[start + i] += gain * Math.exp(-t / decay) * Math.sin(2 * Math.PI * hz * t);
    }
  }
  if (pickup) note(.08, 880, .6, .05);
  for (let beat = 0; beat < 16; beat++) {
    const time = (beat + pickup) * period;
    note(time, beat % 2 ? 110 : 82, .5, .10);
    for (let i = 0; i < divisions; i++) {
      note(time + period * i / divisions, [330, 440, 554, 660][i], i ? level : .3, .08);
    }
    // Add a syncopated accent before the second beat in each bar.
    if (pickup && beat % 4 === 0) note(time + .75 * period, 660, .45, .05);
  }
  return pcm;
}

export type CrossRhythm = 'together' | 'treble' | 'missing' | 'changing';

// Jitter both onset time and level. The two voices meet on each pulse.
// A high-register version removes the bass cue entirely, and another
// omits an occasional bass note without interrupting the other voices.
export function crossRhythm(bpm: number, kind: CrossRhythm, level: number, pickup: number) {
  const rate = 16000, period = 60 / bpm;
  const pcm = silence((20 + pickup) * period, rate);
  let state = 73;
  const jitter = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296 - .5);

  function note(time: number, hz: number, gain: number, decay: number) {
    gain *= 1 + .26 * jitter();
    const start = Math.round(Math.max(0, time + period * .028 * jitter()) * rate);
    for (let i = 0; i < 6 * decay * rate && start + i < pcm.length; i++) {
      const t = i / rate, angle = 2 * Math.PI * hz * t;
      const wave = Math.sin(angle) + .3 * Math.sin(2.02 * angle) + .15 * Math.sin(3.015 * angle);
      pcm[start + i] += gain * Math.min(1, t / .002) * Math.exp(-t / decay) * wave;
    }
  }

  if (pickup) note(.02, 760, .38, .058);
  for (let i = 0; i < 20; i++) {
    const time = (pickup + i) * period;
    const hz = (kind === 'treble' ? [277, 329, 246, 294] : [83, 98, 110, 123])[i % 4];
    if (kind !== 'missing' || i % 8 !== 3) note(time, hz, .48 * (1 + .07 * Math.sin(3 * i)), .095);
    const divisions = kind === 'changing' && i % 8 < 4 ? 2 : 3;
    for (let j = 0; j < divisions; j++) {
      note(time + period * j / divisions, [554, 659, 831, 740, 493][(j + i) % 5], j ? level : .24, .08);
    }
    if (kind !== 'changing') {
      note(time + period / 2, 392, .9 * level, .056);
      note(time, 440, .18, .05);
    }
  }
  return pcm;
}

export type PassagePattern = 'pulse' | 'swing' | 'pairs' | 'anticipation' | 'missing' | 'secondary' | 'accent' | 'backbeat';

/**
 * A known 24-beat section, optionally after a different tempo. The connected
 * version changes clock rate, timbre, swing and gain and omits the separating
 * rest. The expected times come from this score, independent of the tracker.
 */
export function pulsePassage(bpm: number, pattern: PassagePattern, previous = 0, connected = false,
    jitter = connected ? .034 : .025) {
  const rate = connected ? 22050 : 16000;
  const period = 60 / bpm;
  const start = (connected ? .336 : .25) + (previous ? (connected ? 16 : 20) * 60 / previous : 0);
  const pcm = new Float32Array(Math.ceil((start + 24 * period) * rate));
  const noise = rng(3251334);
  function hit(time: number, strength: number, snare = false) {
    const offset = Math.round(time * rate);
    const level = connected ? strength * (1 + .105 * Math.cos(time * 4.789)) : strength;
    for (let i = 0; i < .035 * rate; i++) {
      const t = i / rate;
      const wave = snare ? 2 * noise() - 1 : Math.sin(2 * Math.PI * (connected ? 193 : 140) * t);
      pcm[offset + i] += level * wave * Math.exp(-t / .007);
    }
  }
  if (previous) {
    for (let i = 0; i < 16; i++) hit((connected ? .336 : .18) + i * 60 / previous, .5);
  }
  const bar = connected ? [.85, .36, .55, .36] : [.83, .34, .56, .34];
  for (let i = 0; i < 24; i++) {
    if (pattern === 'missing' && i % 4 === 2) continue;
    const drift = Math.sin(connected ? i * 5.36 + .1 : i * 9.33) * jitter;
    const at = start + (i + drift) * period;
    if (pattern === 'pairs' || pattern === 'swing' || pattern === 'pulse') {
      hit(at, connected ? .66 : .62);
      if (pattern === 'pairs') hit(at + .5 * period, .24);
      if (pattern === 'swing') hit(at + (connected ? .63 : 2 / 3) * period, .24);
    } else {
      const slot = i % 4;
      const level = pattern === 'secondary' || !slot ? bar[slot] : bar[1];
      hit(at, level, pattern === 'backbeat' && i % 2 === 1);
      if (pattern === 'anticipation' && !slot) hit(at + .75 * period, .255);
    }
  }
  return {pcm, start, period, rate};
}
