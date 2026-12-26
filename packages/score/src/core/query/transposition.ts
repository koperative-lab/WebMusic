import type {Note} from '../model/Note';
import type {Part, Transpose} from '../model/Part';
import {Pitch} from '../primitives/Pitch';
import type {KeySignature} from '../types/meta';
import {assert} from '../utils/invariants';

/**
 * Total transposition of a part in semitones (sounding − written), per
 * MusicXML semantics: chromatic + 12 * octaveChange. 0 for concert-pitch
 * parts (no `transpose` field).
 */
export function transpositionSemitones(part: Part): number {
  return transposeSemitones(part.transpose);
}

/** @internal */
export function transposeSemitones(transpose: Transpose | undefined): number {
  return transpose ? transpose.chromatic + 12 * (transpose.octaveChange ?? 0) : 0;
}

/**
 * A key signature moved by semitones: the key that sounds where a transposing
 * part writes one, or with the opposite sign the key it writes. Of two names
 * for a key it takes the one with fewer signs.
 * @internal
 */
export function transposedKey(key: KeySignature, semitones: number): KeySignature {
  // Seven fifths to a semitone, by way of the nearest key.
  const steps = (((semitones * 7) % 12) + 12) % 12;
  if (steps === 0) return key;
  const fifths = key.fifths + (steps > 6 ? steps - 12 : steps);
  return {...key, fifths: Math.abs(fifths) > 6 ? fifths - 12 * Math.sign(fifths) : fifths};
}

/**
 * Concert (sounding) pitch of a written note in a possibly-transposing part.
 * An unpitched note stands on a line of the staff and sounds its `percussion`
 * key, which no transposition moves; without one it sounds its place.
 *
 * SPELLING CAVEAT: the conversion is MIDI-based via `Pitch.transpose`, so the
 * result uses the default sharp-preferring spelling — the `diatonic` hint is
 * not consulted. Written D4 in a Bb clarinet part (chromatic −2) sounds C4;
 * written E4 sounds D4, but written F4 sounds D#4 (not Eb4).
 *
 * Throws for rest notes (no pitch).
 */
export function soundingPitch(note: Note, part: Part): Pitch {
  assert(note.pitch != null, `soundingPitch: note ${note.id} has no pitch (rest?)`);
  if (note.unpitched) return note.percussion === undefined ? note.pitch : Pitch.fromMidi(note.percussion);
  const semis = transpositionSemitones(part);
  return semis === 0 ? note.pitch : note.pitch.transpose(semis);
}

/**
 * Inverse of `soundingPitch`: the written pitch a transposing instrument
 * reads so that `note.pitch` (taken as the concert/sounding pitch) results.
 * Same MIDI-based spelling caveat as `soundingPitch`. Throws for rest notes.
 */
export function writtenPitch(note: Note, part: Part): Pitch {
  assert(note.pitch != null, `writtenPitch: note ${note.id} has no pitch (rest?)`);
  const semis = transpositionSemitones(part);
  return semis === 0 ? note.pitch : note.pitch.transpose(-semis);
}
