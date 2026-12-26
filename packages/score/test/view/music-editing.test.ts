import {describe, expect, it} from 'vitest';
import {musicFiles, readMusic} from '../../../../test/music';
import {NoteId, Rational, mergedTiedNotes, scoreFromJSON, type Note, type Part, type Score} from '../../src/core';
import type {ScoreEditOperation, ScoreQuarterValue} from '../../src/core/editing';
import {loadScore, serializeMIDI, serializeMusicXML} from '../../src/io';
import {sameScoreContent} from '../../src/view/core/edit-operations';
import {createScoreEditor} from '../../src/view/headless/score-editor';

/** Two files with notes that overlap others of their pitch and voice, which a MusicXML file cannot say. */
const OVERLAPPING = ['malandro-overture-2021', 'tozan-caribbean-steel-drums'];

const pair = (value: Rational) => value.toJSON() as ScoreQuarterValue;
const written = ({pitch: {step, alter, octave}}: Note) => ({step, alter, octave});
const pitched = (note: Note) => !note.rest && !note.unpitched;
const simple = (note: Note) => pitched(note) && !note.grace && !note.tie && note.tupletId === undefined &&
  !note.tupletMarks?.length && note.duration.tuplet[0] === note.duration.tuplet[1];
const all = (score: Score) => score.parts.flatMap((part) => [...part.notes]);
/** The notes that are attacked: one for each tie. */
const attacks = (score: Score) => score.parts.flatMap((part) => mergedTiedNotes(part).map(({first}) => first));
const ids = (score: Score, which: (note: Note) => boolean) => all(score).filter(which).map((note) => note.id);

/** What sounds: MIDI number, or -1 without a pitch, and start in seconds, by pitch and time. */
function heard(score: Score): Array<[midi: number, start: number]> {
  const shift = ({transpose}: Part) => transpose ? transpose.chromatic + 12 * (transpose.octaveChange ?? 0) : 0;
  return score.parts.flatMap((part) => mergedTiedNotes(part).filter(({first}) => !first.rest && !first.grace)
    .map(({first, onsetQuarters}): [number, number] =>
      [first.unpitched ? -1 : first.pitch.midi + shift(part), score.timeMap.quartersToSeconds(onsetQuarters)]))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** The same pitches at the same times, to a tick of the file; only the times where notes have no pitch. */
function expectHeard(saved: Score, edited: Score): void {
  const drums = all(edited).some((note) => note.unpitched);
  const [a, b] = [saved, edited].map((score) => drums ? heard(score).map(([, start]) => [0, start]).sort((x, y) => x[1] - y[1]) : heard(score));
  expect(a.length).toBe(b.length);
  expect(a.filter(([midi, start], index) => midi !== b[index][0] || Math.abs(start - b[index][1]) > 0.003)).toEqual([]);
}

describe('editing real music', () => {
  it.each(['midi', 'musicxml', 'mxl'].flatMap(musicFiles))('changes, undoes, saves and reads again: %s', async (file) => {
    const editor = createScoreEditor(await loadScore(readMusic(file)));
    const states = [editor.score];
    const apply = (label: string, ...operations: ScoreEditOperation[]) => {
      const {documentId, documentRevision} = editor.getSnapshot();
      const result = editor.execute({version: 1, label, documentId, expectedRevision: documentRevision, operations});
      expect(result.status === 'failed' ? `${label}: ${result.error.message}` : 'done').toBe('done');
      if (editor.score !== states[states.length - 1]) states.push(editor.score);
    };
    const {id: partId, notes: [{voice}]} = editor.score.parts.find((part) => part.notes.length)!;
    const pitch = {step: 'C', alter: 0, octave: 5} as const;

    // Every pitch, up a semitone with its ties and then two more without them, and down again.
    const before = heard(editor.score);
    apply('raise', {type: 'set-pitches', changes: attacks(editor.score).filter(pitched)
      .map((note) => ({noteId: note.id, pitch: written(note.with({pitch: note.pitch.transpose(1)}))}))});
    expect(heard(editor.score).map(([midi]) => midi)).toEqual(before.map(([midi]) => midi < 0 ? midi : midi + 1));
    const free = ids(editor.score, (note) => pitched(note) && !note.tie);
    apply('transpose', {type: 'transpose-notes', noteIds: free, semitones: 2});
    apply('transpose back', {type: 'transpose-notes', noteIds: free, semitones: -2});
    expect(heard(editor.score).map(([midi]) => midi)).toEqual(before.map(([midi]) => midi < 0 ? midi : midi + 1));

    const loose = ids(editor.score, simple);
    apply('quantize', {type: 'quantize-notes', noteIds: loose, grid: [1, 4]});
    expect(loose.every((id) => editor.score.getNote(id)!.onsetQuarters.mul(new Rational(4)).den === 1)).toBe(true);
    apply('velocity', {type: 'set-velocity', noteIds: attacks(editor.score).filter((note) => !note.rest).map((note) => note.id), velocity: 77});
    apply('insert', {type: 'insert-notes', notes: [0, 1].map((index) =>
      ({id: NoteId(`new-${index}`), partId, pitch, onsetQuarters: pair(new Rational(index, 2)), durationQuarters: [1, 2], voice}))});
    apply('tie', {type: 'tie-notes', noteIds: [NoteId('new-0')], tied: true});

    if (loose.length) {
      const note = editor.score.getNote(loose[loose.length >> 1])!;
      const half = note.duration.quarters.mul(new Rational(1, 2));
      apply('split',
        {type: 'resize-notes', noteIds: [note.id], durationQuarters: pair(half)},
        {type: 'insert-notes', notes: [{id: NoteId('half'), partId: editor.score.parts.find((part) => part.notes.some(({id}) => id === note.id))!.id,
          pitch: written(note), onsetQuarters: pair(note.onsetQuarters.add(half)), durationQuarters: pair(half), voice: note.voice}]});
    }
    // The first and every seventh sound becomes a rest or leaves its chord, and what stands alone in a bar goes.
    apply('rests', {type: 'notes-to-rests', noteIds: ids(editor.score, (note) => !note.rest && !note.grace && !note.tie).filter((_, index) => index % 7 === 0)});
    apply('delete', {type: 'delete-notes', noteIds: ids(editor.score, (note) => simple(note) && !note.slur && !note.beams?.length).filter((_, index) => index % 5 === 0)});

    const edited = editor.score;
    for (const state of states.slice(0, -1).reverse()) {
      expect(editor.undo().status).not.toBe('failed');
      expect(sameScoreContent(editor.score, state)).toBe(true);
    }
    for (const state of states.slice(1)) {
      expect(editor.redo().status).not.toBe('failed');
      expect(sameScoreContent(editor.score, state)).toBe(true);
    }

    // The key signature of this file has a mode that the reader of JSON does not take.
    if (!file.includes('stickflow')) {
      const text = JSON.stringify(edited);
      expect(JSON.stringify(scoreFromJSON(JSON.parse(text)))).toBe(text);
    }
    expectHeard(await loadScore(serializeMIDI(edited)), edited);
    if (!OVERLAPPING.some((name) => file.includes(name))) expectHeard(await loadScore(new TextEncoder().encode(serializeMusicXML(edited))), edited);
    editor.dispose();
  });
});
