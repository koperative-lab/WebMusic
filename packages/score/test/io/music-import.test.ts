import {createHash} from 'node:crypto';
import {describe, expect, it} from 'vitest';
import {mergedTiedNotes, noteVelocity, scoreFromJSON, soundingPitch, type Rational, type Score} from '../../src/core';
import {detectFormat, loadScore, loadScoreDetailed, serializeMIDI} from '../../src/io';
import {handleParseRequest} from '../../src/io/worker-protocol';
import {musicFiles, musicReference, readMusic} from '../../../../test/music';
import notesReference from './music-notes.json';

/**
 * What two independent readers found in the files: mido in the MIDI files, a
 * plain walk over the XML elements in the MusicXML files. A digest stands for
 * one line per note, sorted; the lines are written below as they were there.
 */
interface FileFacts {
  notes: number; digest: string; tempos: [string, number][]; meters: [string, string][];
  lyrics?: string; sounds?: string[]; bars?: number; barDigest?: string; until?: number;
}
const facts = notesReference as unknown as Record<string, FileFacts>;
const digest = (lines: string[]) => createHash('sha1').update(lines.sort().join('\n')).digest('hex').slice(0, 16);
const text = (value: Rational) => value.toString();
const tempos = (score: Score) => score.timeMap.tempi.map((tempo) => [text(tempo.atQuarters), tempo.bpm] as const);
const meters = (score: Score) => score.timeMap.meters.map(({atQuarters, timeSignature}) => [text(atQuarters), `${timeSignature.numerator}/${timeSignature.denominator}`]);
/** The generated ids are new at every reading. */
const withoutIds = (score: Score) => JSON.stringify(score, (key, value) => key === 'id' ? undefined : value);

describe('MIDI files, note by note', () => {
  it.each(musicFiles('midi'))('%s', async (file) => {
    const {score, diagnostics} = await loadScoreDetailed(readMusic(file));
    const expected = facts[file];
    const lines = (one: Score) => one.parts.flatMap((part) => part.notes.map((note) =>
      [text(note.onsetQuarters), soundingPitch(note, part).midi, text(note.duration.quarters), noteVelocity(note), part.midiChannel, part.midiProgram].join(' ')));
    expect(lines(score)).toHaveLength(expected.notes);
    expect(digest(lines(score))).toBe(expected.digest);
    // Written again, every note is still at its tick, on its channel and with its program.
    expect(digest(lines(await loadScore(serializeMIDI(score))))).toBe(expected.digest);
    // One part for every sound of a track, and none made up; the guitar of the blues is a named track without notes.
    expect(score.parts.filter((part) => part.notes.length === 0).map((part) => part.name)).toEqual(file.includes('shuffle') ? ['Electric Guitar'] : []);
    expect([...new Set(score.parts.filter((part) => part.notes.length > 0).map((part) => `${part.midiChannel}:${part.midiProgram}`))].sort()).toEqual(expected.sounds);
    expect(tempos(score).map(([at, bpm]) => [at, Math.round(60_000_000 / bpm)])).toEqual(expected.tempos.length ? expected.tempos : [['0', 500_000]]);
    if (expected.meters.length) expect(meters(score)).toEqual(expected.meters);
    if (expected.lyrics) expect(digest(score.parts.flatMap((part) => part.notes.filter((note) => note.lyric).map((note) => `${text(note.onsetQuarters)} ${note.lyric!.trim()}`)))).toBe(expected.lyrics);

    // Bars without a gap from the start to the last note.
    let at = 0;
    for (const measure of score.measures) { expect(measure.onsetQuarters.toFloat()).toBeCloseTo(at, 9); at += measure.durationQuarters.toFloat(); }
    expect(at).toBeGreaterThanOrEqual(musicReference[file].quarters - 1e-3);
    expect(diagnostics.map(({code}) => code)).not.toContain('midi-measure-grid-not-reconstructed');
  });
});

describe('MusicXML and MXL files, note by note', () => {
  it.each([...musicFiles('musicxml'), ...musicFiles('mxl')])('%s', async (file) => {
    const score = await loadScore(readMusic(file));
    const expected = facts[file];
    const inside = (at: Rational) => expected.until === undefined || at.toFloat() < expected.until;
    const notes = score.parts.flatMap((part, index) => part.notes.filter((note) => !note.rest && inside(note.onsetQuarters)).map((note) => ({part, index, note})));
    expect(notes).toHaveLength(expected.notes);
    expect(digest(notes.map(({part, index, note}) => [
      index, String(note.voice).slice(String(part.id).length + 1), text(note.onsetQuarters), text(note.duration.quarters),
      soundingPitch(note, part).midi, note.tie ?? '-', note.grace ? 'grace' : '-', note.staff ?? '-',
    ].join(' ')))).toBe(expected.digest);
    // With its ties joined every attack is there once, at the pitch that sounds.
    const attacks: Record<string, number> = {};
    for (const part of score.parts) for (const {first} of mergedTiedNotes(part)) if (!first.grace) {
      const key = first.unpitched ? 'unpitched' : soundingPitch(first, part).midi;
      attacks[key] = (attacks[key] ?? 0) + 1;
    }
    expect(attacks).toEqual(musicReference[file].pitches);
    expect(score.measures).toHaveLength(expected.bars!);
    expect(digest(score.measures.filter((measure) => inside(measure.onsetQuarters)).map((measure) => `${text(measure.onsetQuarters)} ${text(measure.durationQuarters)}`))).toBe(expected.barDigest);
    expect(tempos(score)).toEqual(expected.tempos.length ? expected.tempos : [['0', 120]]);
    expect(meters(score)).toEqual(expected.meters);
    if (expected.lyrics) expect(digest(notes.filter(({note}) => note.lyric).map(({part, index, note}) => `${index} ${text(note.onsetQuarters)} ${soundingPitch(note, part).midi} ${note.lyric}`))).toBe(expected.lyrics);
  });

  it('keeps the parts of the Weber together over three bars the piano writes at double length', async () => {
    // Bars 237 to 239 are 6/8; the clarinet fills them and the piano writes two dotted quarters for every one.
    const score = await loadScore(readMusic('mxl/weber-clarinet-concertino.mxl'));
    expect(score.measures.slice(236, 239).map((measure) => text(measure.durationQuarters))).toEqual(['3', '3', '3']);
  });
});

describe('every way to load a file', () => {
  it.each(['midi', 'musicxml', 'mxl'].flatMap(musicFiles))('%s', async (file) => {
    const bytes = readMusic(file);
    const buffer = bytes.slice().buffer;
    const format = file.split('/')[0] as 'midi' | 'musicxml' | 'mxl';
    const score = await loadScore(bytes);
    const wanted = withoutIds(score);
    expect(detectFormat(bytes)).toBe(format);
    expect(withoutIds(await loadScore(new File([buffer], file.split('/')[1])))).toBe(wanted);
    expect(withoutIds(scoreFromJSON(JSON.parse(JSON.stringify(score))))).toBe(wanted);
    expect(JSON.stringify(scoreFromJSON(JSON.parse(JSON.stringify(score))))).toBe(JSON.stringify(score));
    const answer = await handleParseRequest({id: 1, action: 'parse', data: buffer});
    if (!answer.ok) throw new Error(answer.error);
    expect(JSON.stringify(answer.score, (key, value) => key === 'id' ? undefined : value)).toBe(wanted);
  });
});
