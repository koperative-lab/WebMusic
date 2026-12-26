import {expect, it} from 'vitest';
import {musicFiles, readMusic} from '../../../test/music';
import type {Score, ScoreEditOperation} from '../src/core';
import {loadScoreDetailed, serializeMusicXML} from '../src/io';
import {applyScoreOperations} from '../src/view/core/edit-operations';
import {projectStaffNotation} from '../src/view/core/staff-notation';

// The MIDI files of `test/music/` as the staff writes them after an edit, and after a way through MusicXML.

/** What each bar of each staff has, without the clef and the names of the voices. */
function barsOf(score: Score): {bars: Map<string, string>; unwritten: number} {
  const {layers, diagnostics} = projectStaffNotation(score);
  const bars = new Map(layers.flatMap((layer) => layer.measures.map((measure, index) => [`${layer.partIndex}/${layer.staff}/${index}`,
    measure.voices.flatMap((voice) => voice.events).map((event) => `${event.onsetQuarters}+${event.duration.quarters}${event.rest ? 'r' : event.notes.map((note) => note.id).sort()}`).sort().join(' ')] as const)));
  return {bars, unwritten: diagnostics.filter(({code}) => code === 'unsupported-duration').length};
}

it.each(musicFiles('midi'))('writes the other bars of %s as before when a note is edited, and the lengths MusicXML keeps', async (file) => {
  const {score} = await loadScoreDetailed(readMusic(file));
  const before = barsOf(score);
  expect(before.unwritten).toBe(0);
  const part = score.parts.reduce((most, item) => item.notes.length > most.notes.length ? item : most);
  const note = part.notes[part.notes.length >> 1];
  const edits: ScoreEditOperation[] = [
    {type: 'resize-notes', noteIds: [note.id], durationQuarters: [3, 4]},
    {type: 'notes-to-rests', noteIds: [note.id]},
  ];
  for (const edit of edits) {
    const after = barsOf(applyScoreOperations(score, [edit]).score);
    expect(after.unwritten, edit.type).toBe(0);
    expect([...after.bars.keys()], edit.type).toEqual([...before.bars.keys()]);
    // The note's own bar, and the next one into which it may have been held.
    expect([...before.bars].filter(([key, bar]) => after.bars.get(key) !== bar).length, edit.type).toBeLessThanOrEqual(2);
  }
  const {score: returned} = await loadScoreDetailed(new TextEncoder().encode(serializeMusicXML(score)));
  expect(barsOf(returned).unwritten).toBe(0);
});
