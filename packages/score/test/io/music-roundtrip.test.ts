import {describe, expect, it} from 'vitest';
import {mergedTiedNotes, noteVelocity, soundingPitch, type Score} from '../../src/core';
import {loadScore, parseMIDI, parseMusicXML, parseMXL, serializeMIDI, serializeMXL, serializeMusicXML} from '../../src/io';
import {musicFiles, readMusic} from '../../../../test/music';

const FILES = ['midi', 'musicxml', 'mxl'].flatMap(musicFiles);
/** Where the bars of a score begin, as far as anything sounds. */
const bars = (score: Score) => {
  const last = Math.max(...score.parts.flatMap((part) => part.notes.map((note) => note.rest ? 0 : note.offsetQuarters.toFloat())));
  return score.measures.map(({onsetQuarters}) => onsetQuarters.toFloat()).filter((onset) => onset < last);
};

/** Every sound with its ties joined, by its exact place. */
function sounds(score: Score, withPart: boolean): string[] {
  return score.parts.flatMap((part, index) => mergedTiedNotes(part).filter(({first}) => !first.grace && !first.cue)
    .map(({first, onsetQuarters, durationQuarters}) => [withPart ? index : '', soundingPitch(first, part).midi, onsetQuarters, durationQuarters, noteVelocity(first)].join(' '))).sort();
}
const time = (score: Score) => score.timeMap.tempi.map(({atQuarters, bpm}) => `${atQuarters} ${bpm.toFixed(6)}`);
const keys = (score: Score) => score.measures.map(({keySignature}) => keySignature?.fifths);
/** All a score holds except the generated ids. */
const whole = (score: Score) => JSON.stringify({...score.toJSON(), id: ''}, (key, value) => key === 'id' || key === 'voice' || key === 'tupletId' ? undefined : value);

describe('written as MusicXML and MXL and read again', () => {
  it.each(FILES)('%s', async (file) => {
    const score = await loadScore(readMusic(file));
    const again = parseMusicXML(serializeMusicXML(score));
    expect(sounds(again, true)).toEqual(sounds(score, true));
    expect(time(again)).toEqual(time(score));
    expect(keys(again)).toEqual(keys(score));
    expect(again.measures).toHaveLength(score.measures.length);
    const packed = await parseMXL(serializeMXL(score).buffer as ArrayBuffer);
    expect(whole(packed)).toBe(whole(again));
    // What is written a second time is what was written the first time.
    expect(whole(parseMusicXML(serializeMusicXML(again)))).toBe(whole(again));
  });
});

/** Two equal keys at once on one channel: MIDI ends the first of them with the first release, so their lengths may change places. */
const SHARED_KEYS: Record<string, number> = {
  'musicxml/sor-op35-no7-guitar-study.musicxml': 2, 'mxl/boulanger-demain-fera-un-an.mxl': 22,
  'mxl/jung-lee-sujecheon-ensemble.mxl': 8, 'mxl/weber-clarinet-concertino.mxl': 5,
};

describe('written as MIDI and read again', () => {
  it.each(FILES)('%s', async (file) => {
    const score = await loadScore(readMusic(file));
    const again = parseMIDI(serializeMIDI(score).buffer as ArrayBuffer);
    const wanted = sounds(score, false), got = sounds(again, false);
    expect(got).toHaveLength(wanted.length);
    const left = new Map<string, number>();
    for (const line of got) left.set(line, (left.get(line) ?? 0) + 1);
    const lost = wanted.filter((line) => { const count = left.get(line) ?? 0; left.set(line, count - 1); return count <= 0; });
    expect(lost).toHaveLength(SHARED_KEYS[file] ?? 0);
    // MIDI counts the length of a quarter in whole microseconds.
    const beats = (one: Score) => one.timeMap.tempi.map(({atQuarters, bpm}) => [String(atQuarters), Math.round(60_000_000 / bpm)]);
    expect(beats(again)).toEqual(beats(score));
    expect(bars(again)).toEqual(bars(score));
  });

  it.each(musicFiles('abc'))('%s keeps its bars', async (file) => {
    const score = await loadScore(readMusic(file));
    expect(bars(parseMIDI(serializeMIDI(score).buffer as ArrayBuffer))).toEqual(bars(score));
  });
});
