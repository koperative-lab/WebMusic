import {describe, expect, it, vi} from 'vitest';
import {segmentPitchNotes, trackPitch} from '../../src/analyze/core/pitch';
import type {PitchTrackResult} from '../../src/analyze/core/types';
import {beatFixture} from './beat-fixture';
import {midiToHz, sine} from './signals';

// Whole recordings are analysed here, which takes seconds on a busy machine.
vi.setConfig({testTimeout: 40_000});

function monoOf(left: Float32Array, right: Float32Array): Float32Array {
  const mono = new Float32Array(left.length);
  for (let index = 0; index < mono.length; index++) mono[index] = (left[index]! + right[index]!) / 2;
  return mono;
}

/** A hand-made track: one frame every 10 ms. */
function trackOf(frequencies: number[]): PitchTrackResult {
  return {
    times: Float32Array.from(frequencies, (_, index) => 0.005 + index * 0.01),
    frequencies: Float32Array.from(frequencies),
    confidences: Float32Array.from(frequencies, (frequency) => (frequency > 0 ? 0.9 : 0.1)),
  };
}

describe('trackPitch with a register', () => {
  const fixture = beatFixture();
  const mono = monoOf(fixture.left, fixture.right);

  it('follows the bass line of a mix when given its register', async () => {
    const track = await trackPitch(mono, fixture.sampleRate, {minFreq: 30, maxFreq: 130});
    // The window grew to hold two and a half periods of 30 Hz: 4096 samples, hop 1024.
    expect(track.times[1]! - track.times[0]!).toBeCloseTo(1024 / fixture.sampleRate, 5);
    for (const note of fixture.bass) {
      const inBar: number[] = [];
      for (let frame = 0; frame < track.times.length; frame++) {
        const seconds = track.times[frame]!;
        if (seconds > note.startSeconds + 0.25 && seconds < note.endSeconds - 0.1 && track.frequencies[frame]! > 0) {
          inBar.push(track.frequencies[frame]!);
        }
      }
      expect(inBar.length).toBeGreaterThan(5);
      const median = inBar.sort((a, b) => a - b)[inBar.length >> 1]!;
      expect(Math.round(69 + 12 * Math.log2(median / 440))).toBe(note.midi);
    }
    // Nothing outside the register is reported.
    for (const frequency of track.frequencies) expect(frequency === 0 || (frequency >= 30 && frequency <= 130)).toBe(true);
  });

  it('reads a pitch outside the register as unvoiced, and keeps an explicit frame size', async () => {
    const sr = 44100;
    const above = await trackPitch(sine(440, 0.5, sr), sr, {minFreq: 30, maxFreq: 130});
    expect(Array.from(above.frequencies).every((frequency) => frequency === 0)).toBe(true);
    const below = await trackPitch(sine(110, 0.5, sr), sr, {minFreq: 300, maxFreq: 1000});
    expect(Array.from(below.frequencies).every((frequency) => frequency === 0)).toBe(true);
    const within = await trackPitch(sine(440, 0.5, sr), sr, {minFreq: 300, maxFreq: 1000});
    expect(Array.from(within.frequencies).filter((frequency) => Math.abs(frequency - 440) < 5).length).toBeGreaterThan(5);
    // minFreq 300 needs fewer than 2048 samples, so the default stays 2048.
    expect(within.times[1]! - within.times[0]!).toBeCloseTo(512 / sr, 5);
    const explicit = await trackPitch(sine(55, 1, sr), sr, {minFreq: 30, maxFreq: 130, frameSize: 8192, hopSize: 2048});
    expect(explicit.times[1]! - explicit.times[0]!).toBeCloseTo(2048 / sr, 5);
  });

  it.each([22050, 44100, 48000])('follows a note on either limit of its register, and none outside it, at %i Hz', async (sr) => {
    const cents = (a: number, b: number) => Math.abs(1200 * Math.log2(a / b));
    // Notes from E1 to A5, and round numbers, some of which lie on the quarter tone between two notes.
    for (const hz of [midiToHz(28), 55, midiToHz(40), 110, 220, 440, midiToHz(76), 880, 60, 100, 120, 240, 300, 480, 1000]) {
      const heard = async (frequency: number, limits: {minFreq?: number; maxFreq?: number}) =>
        Array.from((await trackPitch(sine(frequency, 0.5, sr, 0.5), sr, {...limits, hopSize: 2048})).frequencies.slice(1, -1));
      for (const limits of [{minFreq: hz}, {maxFreq: hz}]) {
        const frequencies = await heard(hz, limits), label = `${hz} in ${JSON.stringify(limits)}`;
        expect(frequencies.length, label).toBeGreaterThan(2);
        for (const frequency of frequencies) expect(cents(frequency, hz), label).toBeLessThan(5);
      }
      for (const [frequency, limits] of [[hz * 2 ** (-2 / 12), {minFreq: hz}], [hz * 2 ** (2 / 12), {maxFreq: hz}]] as const) {
        expect(new Set(await heard(frequency, limits)), `${frequency} in ${JSON.stringify(limits)}`).toEqual(new Set([0]));
      }
    }
  });

  it('rejects a register that is not one', async () => {
    await expect(trackPitch(sine(440, 0.1), 44100, {minFreq: 0})).rejects.toThrow(RangeError);
    await expect(trackPitch(sine(440, 0.1), 44100, {minFreq: 200, maxFreq: 100})).rejects.toThrow(RangeError);
    await expect(trackPitch(sine(440, 0.1), 44100, {maxFreq: Number.NaN})).rejects.toThrow(RangeError);
  });
});

describe('segmentPitchNotes', () => {
  it('groups frames into notes, drops the glide between them and bridges a dropout', () => {
    const a1 = midiToHz(33);
    const fSharp1 = midiToHz(30);
    const glide = [0.75, 0.5, 0.25].map((mix) => fSharp1 + (a1 - fSharp1) * mix);
    const frequencies = [
      ...new Array<number>(50).fill(a1 * 1.004),        // 0.5 s of A1, 7 cents sharp
      ...glide,                                          // 30 ms sliding down
      ...new Array<number>(20).fill(fSharp1),           // F#1
      0, 0, 0,                                           // a 30 ms dropout
      ...new Array<number>(27).fill(fSharp1),           // the same note continues
      ...new Array<number>(40).fill(0),                 // silence
      midiToHz(45), midiToHz(45),                        // a 20 ms blip
      ...new Array<number>(10).fill(0),
    ];
    const notes = segmentPitchNotes(trackOf(frequencies));
    expect(notes.map((note) => note.midi)).toEqual([33, 30]);
    expect(notes[0]!.startSeconds).toBeCloseTo(0, 5);
    expect(notes[0]!.endSeconds).toBeCloseTo(0.5, 5);
    expect(notes[0]!.cents).toBe(7);
    expect(notes[0]!.frequency).toBeCloseTo(a1 * 1.004, 2);
    expect(notes[0]!.confidence).toBeCloseTo(0.9, 5);
    expect(notes[1]!.startSeconds).toBeCloseTo(0.53, 5);
    expect(notes[1]!.endSeconds).toBeCloseTo(1.03, 5);
    expect(notes[1]!.cents).toBe(0);
  });

  it('honours its options and an empty track', () => {
    // Two 50 ms runs of one pitch, 100 ms apart.
    const blip = [...new Array<number>(5).fill(220), ...new Array<number>(10).fill(0), ...new Array<number>(5).fill(220)];
    // By default the rest is bridged: one note from the first frame to the last.
    expect(segmentPitchNotes(trackOf(blip))).toMatchObject([{midi: 57}]);
    expect(segmentPitchNotes(trackOf(blip))[0]!.endSeconds).toBeCloseTo(0.2, 5);
    // With a short gap they are two runs, each too short to be a note …
    expect(segmentPitchNotes(trackOf(blip), {maxGapSeconds: 0.05})).toEqual([]);
    // … unless a note may be that short.
    expect(segmentPitchNotes(trackOf(blip), {maxGapSeconds: 0.05, minNoteSeconds: 0.04}).length).toBe(2);
    // A quarter tone apart: one note at a wide tolerance, two at the default.
    const wobble = [...new Array<number>(20).fill(220), ...new Array<number>(20).fill(220 * 2 ** (0.8 / 12))];
    expect(segmentPitchNotes(trackOf(wobble)).length).toBe(2);
    expect(segmentPitchNotes(trackOf(wobble), {toleranceCents: 100}).length).toBe(1);
    expect(segmentPitchNotes(trackOf([]))).toEqual([]);
  });

  it('does not write a few stray frames spread over a dropout as a note', () => {
    // D1 held for two seconds. Half-way a kick pulls the pitch most of a
    // semitone flat for three frames, with unvoiced frames between them.
    const d1 = midiToHz(26);
    const flat = (cents: number): number => d1 * 2 ** (-cents / 1200);
    const frequencies = [
      ...new Array<number>(94).fill(d1),
      flat(82), 0, flat(70), 0, 0, 0, 0, 0, 0, 0, 0, flat(65), // 120 ms from first to last, 30 ms of it voiced
      ...new Array<number>(94).fill(d1),
    ];
    const notes = segmentPitchNotes(trackOf(frequencies));
    // One D1 from the first frame to the last, not D1, C♯1, D1.
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({midi: 26, cents: 0});
    expect(notes[0]!.startSeconds).toBeCloseTo(0, 5);
    expect(notes[0]!.endSeconds).toBeCloseTo(2, 5);
    // The same frames held for long enough are a note.
    const held = [...new Array<number>(95).fill(d1), ...new Array<number>(12).fill(flat(82)), ...new Array<number>(93).fill(d1)];
    expect(segmentPitchNotes(trackOf(held)).map((note) => note.midi)).toEqual([26, 25, 26]);
  });

  it('writes the bass line of a mix as notes', async () => {
    const fixture = beatFixture();
    const track = await trackPitch(monoOf(fixture.left, fixture.right), fixture.sampleRate, {minFreq: 30, maxFreq: 130});
    const notes = segmentPitchNotes(track);
    // The intro has no bass: the pad's triads imply D1 two octaves below, and that is not a note.
    const firstBass = fixture.firstDownbeat + 4 * fixture.barSeconds;
    expect(notes[0]!.startSeconds).toBeGreaterThan(firstBass - 0.05);
    // D1 for two bars, G1, A1, twice; then D1 to the end. Where two kicks in a
    // row mask the bass for longer than the gap, one pitch is written as two notes.
    const pitches = notes.map((note) => note.midi).filter((midi, index, list) => index === 0 || midi !== list[index - 1]);
    expect(pitches).toEqual([26, 31, 33, 26, 31, 33, 26]);
    // No glide survives as a note between D1, G1 and A1.
    expect(notes.every((note) => [26, 31, 33].includes(note.midi))).toBe(true);
    // Each bar's note is covered for most of the bar.
    for (const bar of fixture.bass) {
      let covered = 0;
      for (const note of notes) {
        if (note.midi !== bar.midi) continue;
        covered += Math.max(0, Math.min(note.endSeconds, bar.endSeconds) - Math.max(note.startSeconds, bar.startSeconds));
      }
      expect(covered / (bar.endSeconds - bar.startSeconds)).toBeGreaterThan(0.6);
    }
    for (const note of notes) expect(Math.abs(note.cents)).toBeLessThan(25);
  });
});
