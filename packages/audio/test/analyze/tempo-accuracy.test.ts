// How often a tempo is read right: ordinary grooves at their natural tempos,
// and parts of the recorded Arabesque against its MIDI. The floors
// lie a little below what is reached, so a change that loses accuracy fails
// here even while every single case elsewhere passes. Move them up with the
// results. To see these, print what `rate` returns.

import {readFileSync} from 'node:fs';
import {describe, expect, it, vi} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import type {Pulse} from '../../src/analyze/core/tempo-onsets';
import {parseWav} from '../../src/io/wav';
import {matchTimes} from './beat-fixture';
import {attacksOf, GROOVES, playGroove, render, type Take} from './grooves';

// Most takes are given to the detector as their attacks, which leaves out
// only the search for these in the sound.
const given = vi.hoisted(() => new Map<Float32Array, Pulse[]>());
vi.mock('../../src/analyze/core/tempo-onsets', async load => {
  const module = await load<typeof import('../../src/analyze/core/tempo-onsets')>();
  return {...module, tempoOnsets: (channels: readonly Float32Array[], rate: number) =>
    given.get(channels[0]!) ?? module.tempoOnsets(channels, rate)};
});

const recording = (name: string) => readFileSync(new URL(`../../../../doc/public/${name}`, import.meta.url));

/** Beats per minute of the most usual distance between two beats. */
function pace(beats: readonly number[]) {
  const gaps = beats.slice(1).map((time, i) => time - beats[i]!).sort((a, b) => a - b);
  return 60 / gaps[gaps.length >> 1]!;
}

/** Share of the beats of both lists that meet one of the other within 70 ms. */
function agreement(found: readonly number[], beats: readonly number[]) {
  const {hits, misses, extras} = matchTimes(found, beats, .07);
  return 2 * hits / (2 * hits + misses + extras);
}

/** What share of the readings has the right tempo, that or its half or double, and how well the beats agree. */
function rate(readings: {found: readonly number[]; beats: readonly number[]}[]) {
  const near = (ratio: number) => Math.abs(ratio - 1) < .04;
  const ratios = readings.map(({found, beats}) => pace(found) / pace(beats));
  return {
    right: ratios.filter(near).length / ratios.length,
    octave: ratios.filter(ratio => near(ratio) || near(2 * ratio) || near(ratio / 2)).length / ratios.length,
    beats: readings.reduce((sum, {found, beats}) => sum + agreement(found, beats), 0) / readings.length,
  };
}

/** The quarter notes of a MIDI file in seconds, from its tempo changes. */
function quarterNotes(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), division = view.getUint16(12);
  const changes = [{tick: 0, seconds: 500_000 / 1e6 / division}];
  let last = 0;
  for (let at = 14; at < bytes.length;) {
    const end = at + 8 + view.getUint32(at + 4);
    let tick = 0, status = 0;
    at += 8;
    const number = () => {
      for (let value = 0; ;) {
        const byte = bytes[at++]!;
        value = value * 128 + (byte & 127);
        if (byte < 128) return value;
      }
    };
    while (at < end) {
      tick += number();
      if (bytes[at]! >= 128) status = bytes[at++]!;
      const type = status === 0xff ? bytes[at++] : undefined;
      const size = status >= 0xf0 ? number() : status >> 5 === 6 ? 1 : 2;
      if (type === 0x51) changes.push({tick, seconds: (view.getUint32(at - 1) & 0xffffff) / 1e6 / division});
      at += size;
    }
    last = Math.max(last, tick);
  }
  changes.sort((a, b) => a.tick - b.tick);
  const quarters: number[] = [];
  for (let tick = 0, change = 0, from = 0, seconds = 0; tick <= last; tick += division) {
    while (change + 1 < changes.length && changes[change + 1]!.tick <= tick) {
      seconds += (changes[change + 1]!.tick - from) * changes[change]!.seconds;
      from = changes[++change]!.tick;
    }
    quarters.push(seconds + (tick - from) * changes[change]!.seconds);
  }
  return quarters;
}

describe('the share of tempos read right', {timeout: 120_000}, () => {
  const songs = Object.entries(GROOVES).flatMap(([name, {bpm}]) => bpm.map(tempo => ({name, tempo})));

  it.each<Take>(['drums', 'band', 'free'])('in ordinary grooves, as %s', async take => {
    const readings = await Promise.all(songs.map(async ({name, tempo}, i) => {
      const {hits, beats} = playGroove(name, tempo, take, i + 1), token = new Float32Array(1);
      given.set(token, attacksOf(hits));
      const {grid, confidence} = await detectTempo(token, 8000);
      return {found: grid.beats, beats, confidence};
    }));
    const {right, octave, beats} = rate(readings);
    expect(right).toBeGreaterThan(.8);
    expect(octave).toBeGreaterThan(.96);
    expect(beats).toBeGreaterThan(.85);
    expect(Math.min(...readings.map(r => r.confidence))).toBeGreaterThan(.3);
  });

  it.each<[string, number, Take]>([
    ['rock', 126, 'drums'], ['shuffle', 116, 'drums'], ['waltz', 126, 'band'], ['funk', 98, 'free'],
  ])('in the sound of %s at %i BPM, as %s', async (name, tempo, take) => {
    const {hits, beats} = playGroove(name, tempo, take, 5), {grid} = await detectTempo(render(hits, 22050), 22050);
    expect(rate([{found: grid.beats, beats}])).toMatchObject({right: 1});
    expect(agreement(grid.beats, beats)).toBeGreaterThan(.9);
  });

  describe('in the recording', () => {
    const {channelData, sampleRate} = parseWav(recording('wav/Arabesque No.1.wav').buffer as ArrayBuffer);
    // The recording begins 60 ms after its MIDI.
    const quarters = quarterNotes(recording('midi/Arabesque No.1.mid')).map(time => time + .06);
    const read = async (start: number, end: number) => {
      const window = channelData.map(c => c.subarray(start * sampleRate, end * sampleRate));
      const beats = quarters.filter(time => time >= start && time < end).map(time => time - start);
      return {found: (await detectTempo(window, sampleRate)).grid.beats, beats};
    };

    it('in thirty windows of twelve seconds', async () => {
      const readings = [];
      for (let start = 0; start < 210; start += 7) readings.push(await read(start, start + 12));
      const {right, octave, beats} = rate(readings);
      expect(right).toBeGreaterThan(.85);
      expect(octave).toBeGreaterThan(.85);
      expect(beats).toBeGreaterThan(.7);
    });

    // Taken over eight beats the pace moves from about 110 to 140 BPM and back
    // in each of these, so that no single tempo fits.
    it.each([[45, 90], [65, 125], [50, 140]])('from %i to %i seconds, where the pace changes', async (start, end) => {
      const {found, beats} = await read(start, end);
      expect(rate([{found, beats}])).toMatchObject({right: 1});
      expect(agreement(found, beats)).toBeGreaterThan(.93);
    });
  });
});
