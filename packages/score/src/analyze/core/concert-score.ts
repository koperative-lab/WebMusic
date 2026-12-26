import {Part, Score, type Note} from '../../core';
import {inspectedPitch} from './inspection-notes';
import {isPercussionPart} from '../../core/query/note-kind';

const concertParts = new WeakMap<Part, Part>();
const concertScores = new WeakMap<Score, Score>();
const writtenNotes = new WeakMap<Note, Note>();

/**
 * @internal The part as it sounds: a transposing instrument at concert pitch, and
 * percussion and silent cue notes without a pitch. Notes keep their number, order
 * and ids, and a part that needs none of this is returned as it is. The copy is
 * made once per part, so caches keyed on it survive an edit of another part.
 */
export function concertPart(part: Part): Part {
  let concert = concertParts.get(part);
  if (!concert) {
    const percussion = isPercussionPart(part);
    let changed = false;
    const notes = part.notes.map((note) => {
      if (note.rest || note.pitch == null) return note;
      const pitchless = percussion || note.cue;
      const pitch = pitchless ? note.pitch : inspectedPitch(note.pitch, part, 'sounding').pitch;
      if (pitchless ? note.unpitched : pitch === note.pitch) return note;
      const sounding = pitchless ? note.with({unpitched: true}) : note.with({pitch});
      writtenNotes.set(sounding, note);
      changed = true;
      return sounding;
    });
    concert = changed ? new Part({...part, notes}) : part;
    concertParts.set(part, concert);
  }
  return concert;
}

/** @internal Whether the same note would sound the same in both parts. */
export function samePitchReading(a: Part, b: Part): boolean {
  return isPercussionPart(a) === isPercussionPart(b)
    && a.transpose?.chromatic === b.transpose?.chromatic
    && a.transpose?.diatonic === b.transpose?.diatonic
    && (a.transpose?.octaveChange ?? 0) === (b.transpose?.octaveChange ?? 0);
}

/** @internal Every part as it sounds. The analyses read this, so all of them mean the same pitches. */
export function concertScore(score: Score): Score {
  let concert = concertScores.get(score);
  if (!concert) {
    const parts = score.parts.map(concertPart);
    concert = parts.every((part, index) => part === score.parts[index])
      ? score
      : new Score({id: score.id, metadata: score.metadata, measures: score.measures, timeMap: score.timeMap, parts});
    concertScores.set(score, concert);
  }
  return concert;
}

/** @internal The note of the score behind one of its concert copy. */
export function writtenNote(note: Note): Note {
  return writtenNotes.get(note) ?? note;
}
