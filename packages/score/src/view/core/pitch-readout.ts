import {Pitch} from '../../core';

/** MIDI readouts choose a spelling; they do not infer a harmonic key. */
export type PitchReadoutSpelling = 'sharp' | 'flat';

/** One sounding pitch projected onto a single notation column. */
export interface CurrentStaffMark {
  midi: number;
  id: string;
  label: string;
  diatonic: number;
  accidental?: 'sharp' | 'flat';
  active: true;
  column: 0;
}

/** One exact-MIDI position on the caller's ordered strings. */
export interface CurrentFretMark {
  midi: number;
  stringIndex: number;
  fret: number;
  label: string;
  mark: string;
  active: true;
  id: string;
}

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export const STANDARD_VIEW_TUNING: readonly number[] = Object.freeze([40, 45, 50, 55, 59, 64]);

/** Return a written pitch. MIDI must be an integer in 0–127; no key is inferred. */
export function readoutPitch(midi: number, spelling: PitchReadoutSpelling = 'sharp'): Pitch {
  validateMidi(midi);
  validateSpelling(spelling);
  if (spelling === 'sharp') return Pitch.fromMidi(midi);
  return Pitch.parse(`${FLAT_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`);
}

/** Unique ascending pitches on one staff column, with exact spelling-derived steps. */
export function currentStaffMarks(midis: readonly number[], spelling: PitchReadoutSpelling = 'sharp'): CurrentStaffMark[] {
  validateSpelling(spelling);
  return uniqueMidis(midis).map((midi) => {
    const pitch = readoutPitch(midi, spelling);
    return {
      midi,
      id: `note-${midi}`,
      label: pitch.toString(),
      diatonic: pitch.octave * 7 + LETTERS.indexOf(pitch.step),
      accidental: pitch.alter > 0 ? 'sharp' as const : pitch.alter < 0 ? 'flat' as const : undefined,
      active: true,
      column: 0,
    };
  });
}

/** Open-string MIDI values in physical order, with no sorting or octave folding. */
export function parseViewTuning(raw: string | null): readonly number[] {
  if (!raw?.trim() || raw.trim().toLowerCase() === 'standard') return STANDARD_VIEW_TUNING;
  const values = raw.trim().split(/[\s,]+/).map(Number);
  return values.length >= 1 && values.length <= 12
    && values.every((midi) => Number.isSafeInteger(midi) && midi >= 0 && midi <= 127)
    ? values : STANDARD_VIEW_TUNING;
}

/** Every exact-MIDI location inside the selected fret window, not a chord fingering. */
export function currentFretMarks(
  midis: readonly number[],
  tuning: readonly number[] = STANDARD_VIEW_TUNING,
  firstFret = 0,
  frets = 12,
  spelling: PitchReadoutSpelling = 'sharp',
): CurrentFretMark[] {
  validateSpelling(spelling);
  if (tuning.length < 1 || tuning.length > 12) throw new RangeError('Pitch readout tuning requires 1–12 MIDI pitches.');
  tuning.forEach(validateMidi);
  if (!Number.isSafeInteger(firstFret) || firstFret < 0 || firstFret > 24
    || !Number.isSafeInteger(frets) || frets < 1 || frets > 24) {
    throw new RangeError('Pitch readout fret window requires integer firstFret in 0–24 and frets in 1–24.');
  }
  return uniqueMidis(midis).flatMap((midi) => {
    const pitch = readoutPitch(midi, spelling);
    const label = pitch.toString();
    const mark = `${pitch.step}${pitch.alter > 0 ? '#' : pitch.alter < 0 ? 'b' : ''}`;
    return tuning.flatMap((open, stringIndex) => {
      const fret = midi - open;
      return fret >= firstFret && fret <= firstFret + frets
        ? [{midi, stringIndex, fret, label, mark, active: true as const, id: `fret-${stringIndex}-${fret}`}]
        : [];
    });
  });
}

/** One playable fingering of the sounding notes: a mark per note placed, and the strings left silent. */
export interface CurrentFretFingering {
  /** One position per placed note, at most one note on a string; fret 0 is the open string. */
  readonly marks: readonly CurrentFretMark[];
  /** Strings that do not sound while anything does; empty in silence. */
  readonly muted: readonly number[];
  /** Notes no string could take within the window and the hand's span. */
  readonly unplaced: readonly number[];
}

/** The widest stretch between fretted notes a fingering allows, in frets. */
const HAND_SPAN = 4;
/** How many arrangements the search may weigh before it keeps the best so far. */
const SEARCH_BUDGET = 20000;

/**
 * Where a guitarist would play the sounding notes: each note on one string,
 * no string carrying two, the fretted notes within one hand's span of four
 * frets, open strings wherever they serve. Among the arrangements that place
 * the most notes it keeps the one with the narrowest span, then the lowest
 * position, then the fewest frets, and lower notes on lower strings. Fretted
 * positions stay inside the window `firstFret`…`firstFret + frets`; an open
 * string is always available. `keep` holds the places of notes already
 * down: a note still held stays there, and new notes fit around it. A
 * geometry, not a teaching of fingers.
 */
export function currentFretFingering(
  midis: readonly number[],
  tuning: readonly number[] = STANDARD_VIEW_TUNING,
  firstFret = 0,
  frets = 12,
  spelling: PitchReadoutSpelling = 'sharp',
  options: {readonly keep?: readonly Pick<CurrentFretMark, 'midi' | 'stringIndex' | 'fret'>[]} = {},
): CurrentFretFingering {
  // Validates the arguments as the every-position readout does.
  currentFretMarks([], tuning, firstFret, frets, spelling);
  const notes = uniqueMidis(midis);
  if (!notes.length) return {marks: [], muted: [], unplaced: []};
  const candidates = notes.map((midi) => tuning.flatMap((open, stringIndex) => {
    const fret = midi - open;
    return fret === 0 || (fret >= Math.max(1, firstFret) && fret <= firstFret + frets) ? [{stringIndex, fret}] : [];
  }));
  type Choice = {stringIndex: number; fret: number} | undefined;
  let best: {choices: Choice[]; score: number[]} | undefined;
  const chosen: Choice[] = [];
  const used = new Set<number>();
  let budget = SEARCH_BUDGET;
  const scoreOf = (choices: Choice[]): number[] => {
    const placed = choices.filter((choice): choice is NonNullable<Choice> => choice !== undefined);
    const fretted = placed.filter((choice) => choice.fret > 0).map((choice) => choice.fret);
    const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
    const position = fretted.length ? Math.min(...fretted) : 0;
    const total = placed.reduce((sum, choice) => sum + choice.fret, 0);
    // A higher note on a lower-sounding string than a lower note crosses the hand.
    let crossings = 0;
    for (let a = 0; a < choices.length; a += 1) for (let b = a + 1; b < choices.length; b += 1) {
      const first = choices[a];
      const second = choices[b];
      if (first && second && tuning[second.stringIndex]! < tuning[first.stringIndex]!) crossings += 1;
    }
    // A note still held stays where it was: a hand does not move a finger already down.
    const moved = choices.reduce((sum, choice, index) => {
      const kept = options.keep?.find((mark) => mark.midi === notes[index]);
      return sum + (kept && (!choice || choice.stringIndex !== kept.stringIndex || choice.fret !== kept.fret) ? 1 : 0);
    }, 0);
    return [-placed.length, moved, crossings, span, position, total];
  };
  const better = (a: number[], b: number[]) => {
    for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return a[index]! < b[index]!;
    return false;
  };
  const search = (index: number): void => {
    if (budget-- <= 0) return;
    if (index === notes.length) {
      const score = scoreOf(chosen);
      if (!best || better(score, best.score)) best = {choices: [...chosen], score};
      return;
    }
    for (const candidate of candidates[index]!) {
      if (used.has(candidate.stringIndex)) continue;
      const fretted = chosen.filter((choice): choice is NonNullable<Choice> => choice !== undefined && choice.fret > 0).map((choice) => choice.fret);
      if (candidate.fret > 0 && fretted.length && Math.max(...fretted, candidate.fret) - Math.min(...fretted, candidate.fret) > HAND_SPAN) continue;
      used.add(candidate.stringIndex);
      chosen.push(candidate);
      search(index + 1);
      chosen.pop();
      used.delete(candidate.stringIndex);
    }
    // Leaving a note out is allowed, and costs it the place it would have had.
    chosen.push(undefined);
    search(index + 1);
    chosen.pop();
  };
  search(0);
  const choices = best?.choices ?? [];
  const marks: CurrentFretMark[] = [];
  const unplaced: number[] = [];
  notes.forEach((midi, index) => {
    const choice = choices[index];
    if (!choice) { unplaced.push(midi); return; }
    const pitch = readoutPitch(midi, spelling);
    marks.push({midi, stringIndex: choice.stringIndex, fret: choice.fret, label: pitch.toString(),
      mark: `${pitch.step}${pitch.alter > 0 ? '#' : pitch.alter < 0 ? 'b' : ''}`, active: true, id: `fret-${choice.stringIndex}-${choice.fret}`});
  });
  const sounding = new Set(marks.map((mark) => mark.stringIndex));
  return {marks, muted: marks.length ? tuning.map((_open, index) => index).filter((index) => !sounding.has(index)) : [], unplaced};
}

function validateMidi(midi: number): void {
  if (!Number.isSafeInteger(midi) || midi < 0 || midi > 127) throw new RangeError('Pitch readout MIDI must be an integer between 0 and 127.');
}

function validateSpelling(spelling: PitchReadoutSpelling): void {
  if (spelling !== 'sharp' && spelling !== 'flat') throw new RangeError('Pitch readout spelling must be sharp or flat.');
}

function uniqueMidis(midis: readonly number[]): number[] {
  midis.forEach(validateMidi);
  return [...new Set(midis)].sort((a, b) => a - b);
}
