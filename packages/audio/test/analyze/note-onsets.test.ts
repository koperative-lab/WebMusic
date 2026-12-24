// Note onsets (DEC-144's refinement): the onsets of a pitched recording's
// notes and the note most likely beginning at each — a fast legato run, a
// chord and a soft note under it, which the bin-wise detector does not keep
// apart from the beating of what still sounds.
import {describe, expect, it} from 'vitest';
import {detectNoteOnsets, noteOnsetSteps} from '../../src/analyze/core/note-onsets';
import {detectOnsetEvents} from '../../src/analyze/core/onsets';
import {openings, silence} from './signals';

const RATE = 48_000;

/** Piano-like notes: six harmonics, a 4 ms attack and a long decay, each left to ring under the next. */
function played(notes: readonly (readonly [midi: number, at: number, gain?: number])[], seconds = 3): Float32Array {
  const data = new Float32Array(RATE * seconds);
  for (const [midi, at, gain = 1] of notes) {
    const hz = 440 * 2 ** ((midi - 69) / 12), start = Math.round(at * RATE);
    for (let index = 0; start + index < data.length; index++) {
      const t = index / RATE, envelope = gain * Math.min(1, t / 0.004) * Math.exp(-t / 0.8);
      let sample = 0;
      for (let harmonic = 1; harmonic <= 6; harmonic++) sample += Math.sin(2 * Math.PI * hz * harmonic * t) / harmonic;
      data[start + index]! += envelope * sample * 0.2;
    }
  }
  return data;
}

const RUN = [[60, 0.3], [64, 0.425], [67, 0.55], [72, 0.675], [67, 0.8], [64, 0.925], [60, 1.05], [55, 1.175]] as const;

describe('note onsets', () => {
  it('finds each note of a fast legato run on its attack, and reads its note', () => {
    const found = detectNoteOnsets(played(RUN), RATE);
    expect(found).toHaveLength(RUN.length);
    found.forEach((note, index) => {
      expect(Math.abs(note.seconds - RUN[index]![1])).toBeLessThan(0.015);
      expect(Math.abs(note.midi - RUN[index]![0])).toBeLessThanOrEqual(1);
      expect(note.strength).toBeGreaterThan(0);
      expect(note.strength).toBeLessThanOrEqual(1);
    });
    expect(found.filter((note, index) => note.midi === RUN[index]![0]).length).toBeGreaterThanOrEqual(7);
    // The bin-wise detector hears the beating of the notes still sounding as onsets too.
    expect(detectOnsetEvents(played(RUN), RATE).length).toBeGreaterThan(RUN.length + 4);
  });

  it('finds a soft note under a loud chord, and one onset for the chord', () => {
    const found = detectNoteOnsets(played([[48, 0.6], [55, 0.6], [64, 0.6], [76, 0.95, 0.12]], 2), RATE);
    expect(found.map(note => Math.round(note.seconds * 100) / 100)).toEqual([0.6, 0.95]);
    expect(found[1]!.strength).toBeLessThan(found[0]!.strength);
  });

  it('can be read a slice at a time, with the same notes as at one go', () => {
    const data = played(RUN);
    const steps = noteOnsetSteps(data, RATE, {}, 40);
    let count = 0, step = steps.next();
    while (!step.done) { count++; step = steps.next(); }
    expect(count).toBeGreaterThan(5);
    expect(step.value).toEqual(detectNoteOnsets(data, RATE));
  });

  it('reads sound on the first sample as an onset unless told it is an excerpt, and keeps onsets apart by the gap', () => {
    const first = played([[69, 0]], 1);
    expect(detectNoteOnsets(first, RATE)[0]!.seconds).toBeLessThan(0.03);
    expect(detectNoteOnsets(first, RATE, {fromSilence: false})).toEqual([]);
    const close = played([[60, 0.3], [72, 0.32]], 1);
    expect(detectNoteOnsets(close, RATE, {minIntervalSeconds: 0.1})).toHaveLength(1);
    expect(detectNoteOnsets(new Float32Array(0), RATE)).toEqual([]);
    expect(detectNoteOnsets(new Float32Array(RATE), RATE)).toEqual([]);
  });

  it('puts a sound on the first sample at 0, however long the hop', () => {
    for (const [name, channel] of Object.entries(openings(22050))) {
      const found = [0.002, 0.005, 0.01, 0.015, 0.02, 0.03, 0.05, 0.1].map(hopSeconds => detectNoteOnsets(channel, 22050, {hopSeconds})[0]?.seconds);
      expect(found, name).toEqual(found.map(() => 0));
    }
  });

  it('refuses a number it cannot use, by the name of the option', () => {
    const say = (options: object, sampleRate = RATE) => {
      try { return JSON.stringify(detectNoteOnsets(silence(0.1), sampleRate, options)); } catch (error) { return String(error); }
    };
    for (const value of [NaN, Infinity, -1, 0]) {
      expect(say({}, value)).toMatch(/^RangeError: .*\bsampleRate\b/);
      expect(say({fftSize: value})).toMatch(/^RangeError: .*\bfftSize\b/);
      expect(say({hopSeconds: value})).toMatch(/^RangeError: .*\bhopSeconds\b/);
    }
    for (const value of [NaN, Infinity, -1]) {
      expect(say({delta: value})).toMatch(/^RangeError: .*\bdelta\b/);
      expect(say({minIntervalSeconds: value})).toMatch(/^RangeError: .*\bminIntervalSeconds\b/);
    }
    for (const value of [NaN, Infinity]) {
      expect(say({minMidi: value})).toMatch(/^RangeError: .*\bminMidi\b/);
      // An endless range of notes was searched to its end.
      expect(say({maxMidi: value})).toMatch(/^RangeError: .*\bmaxMidi\b/);
    }
    expect(say({fftSize: 1000})).toMatch(/^RangeError: .*\bfftSize\b/);
    expect(say({minMidi: 80, maxMidi: 60})).toMatch(/^RangeError: .*\bminMidi\b/);
    expect(say({delta: 0, minIntervalSeconds: 0, minMidi: 0, maxMidi: 127, fftSize: 256, hopSeconds: 0.5})).toBe('[]');
  });
});
