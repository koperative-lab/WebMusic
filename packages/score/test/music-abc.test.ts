import {describe, expect, it} from 'vitest';
import {musicFiles, musicReference, readMusic} from '../../../test/music';
import {tieChains, type Score} from '../src/core';
import {loadScore} from '../src/io';
import {parseABC, parseABCDetailed, serializeABCDetailed} from '../src/io/formats/abc';

/** The text of an ABC file; some collections keep theirs in ISO-8859-1. */
function abcText(file: string): string {
  const bytes = readMusic(file);
  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } catch {
    return new TextDecoder('iso-8859-1').decode(bytes);
  }
}

const load = (file: string) => file.startsWith('abc/') ? parseABC(abcText(file)) : loadScore(readMusic(file));

/** What sounds in every part, tied notes once: pitch, start and end in quarters. */
function sounding(score: Score): [midi: number, start: number, end: number][][] {
  return score.parts.map((part) => {
    const shift = (part.transpose?.chromatic ?? 0) + 12 * (part.transpose?.octaveChange ?? 0);
    return tieChains(part)
      .map((chain) => chain.filter((note) => !note.grace))
      .filter((chain) => chain.length > 0 && !chain[0].duration.quarters.isZero())
      .map((chain): [number, number, number] => [
        chain[0].pitch!.midi + shift, chain[0].onsetQuarters.toFloat(), chain[chain.length - 1].offsetQuarters.toFloat(),
      ])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  });
}

const graces = (score: Score) => score.parts.map((part) => part.notes.filter((note) => note.grace).length);

describe('ABC tunes as they are found', () => {
  it.each(musicFiles('abc'))('reads %s as other programs do', (file) => {
    const {score, diagnostics} = parseABCDetailed(abcText(file));
    const notes = sounding(score).flat();
    const pitches: Record<string, number> = {};
    for (const [midi] of notes) pitches[midi] = (pitches[midi] ?? 0) + 1;
    const {by: _by, ...expected} = musicReference[file];

    expect({
      notes: notes.length,
      graceNotes: graces(score).reduce((sum, count) => sum + count, 0),
      parts: score.parts.length,
      measures: score.measures.length,
      quarters: score.measures.reduce((sum, measure) => sum + measure.durationQuarters.toFloat(), 0),
      meters: score.measures.filter((measure) => measure.timeSignature)
        .map(({onsetQuarters, timeSignature}) => [onsetQuarters.toFloat(), `${timeSignature!.numerator}/${timeSignature!.denominator}`]),
      keys: score.measures.filter((measure) => measure.keySignature)
        .map(({onsetQuarters, keySignature}) => [onsetQuarters.toFloat(), keySignature!.fifths]),
      pitches,
    }).toEqual(expected);
    expect(diagnostics.map(({code}) => code)).not.toEqual(expect.arrayContaining(['abc-syntax-skipped']));
  });
});

/**
 * How far a note may be moved, in quarters. Music played live stands between
 * the times ABC can write. One MusicXML file rounds its tuplets to its own
 * divisions; they come back as true tuplets. All else stays where it was.
 */
function tolerance(file: string): {start: number; end: number} {
  if (file.startsWith('midi/')) return {start: 1 / 16, end: 1 / 8};
  if (file === 'mxl/weber-clarinet-concertino.mxl') return {start: 1 / 1024, end: 1 / 1024};
  return {start: 0, end: 0};
}

describe('music written as ABC and read again', () => {
  const files = ['abc', 'musicxml', 'mxl', 'midi'].flatMap(musicFiles);
  it.each(files)('keeps the sounding notes of %s', async (file) => {
    const score = await load(file);
    const {data, diagnostics} = serializeABCDetailed(score);
    const back = parseABC(data);
    const quantised = diagnostics.some(({code}) => code === 'abc-times-quantised');
    const before = sounding(score);
    const after = sounding(back);

    expect(diagnostics.map(({code}) => code)).not.toContain('abc-overlapping-notes-skipped');
    expect(after.map((part) => part.length)).toEqual(before.map((part) => part.length));
    expect(graces(back)).toEqual(graces(score));
    let starts = 0;
    let ends = 0;
    let otherPitches = 0;
    before.forEach((part, index) => part.forEach(([midi, start, end], note) => {
      const [otherMidi, otherStart, otherEnd] = after[index][note];
      if (midi !== otherMidi) otherPitches += 1;
      starts = Math.max(starts, Math.abs(start - otherStart));
      ends = Math.max(ends, Math.abs(end - otherEnd));
    }));
    expect(otherPitches).toBe(0);
    // Notes are moved only where the writer says so.
    const allowed = quantised ? tolerance(file) : {start: 0, end: 0};
    expect(starts).toBeLessThanOrEqual(allowed.start);
    expect(ends).toBeLessThanOrEqual(allowed.end);
  });
});
