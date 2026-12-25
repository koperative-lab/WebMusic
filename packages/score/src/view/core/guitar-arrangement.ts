// Where a guitarist would play each note of a score: one string and fret per
// note, chosen across the whole piece so the hand holds shapes and moves as
// little as it can (DEC-129). A geometry, not a teaching of fingers.

import {isPitchedNote, type GuitarTechnique, type Note, type Part, type Score, type SlurMark} from '../../core';
import {STANDARD_VIEW_TUNING} from './pitch-readout';

/** The instrument `arrangeForGuitar` arranges for. */
export interface GuitarArrangementOptions {
  /** Open strings, lowest-sounding first by convention; standard guitar by default. */
  readonly tuning?: readonly number[];
  /** The highest fret a note may take. Default 19. */
  readonly frets?: number;
  /** Move a note out of the guitar's range by octaves until it fits, as an arranger would. Default true. */
  readonly foldOctaves?: boolean;
}

/** One note's place on the neck. */
export interface GuitarPosition {
  readonly partId: string;
  readonly noteId: string;
  readonly string: number;
  readonly fret: number;
  /** The pitch played, after any octave fold. */
  readonly midi: number;
  /** Octaves the note was moved to fit the guitar; 0 when it plays as written. */
  readonly fold: number;
  readonly startQuarters: number;
  readonly endQuarters: number;
  /** The note's own technique (DEC-130), when the score gives one. */
  readonly technique?: GuitarTechnique;
  /**
   * Reached from the note before it on this string without striking: as the
   * score says, or a hammer-on or pull-off read from a slur joining two notes
   * the arrangement put on one string.
   */
  readonly from?: NonNullable<GuitarTechnique['from']>;
}

/** A run of the score the hand plays without moving: its notes and where it rests. */
export interface GuitarShape {
  readonly startQuarters: number;
  readonly endQuarters: number;
  /** The fret of the hand's first finger while it holds the shape; open strings alone keep the hand where it was. */
  readonly position: number;
  readonly positions: readonly GuitarPosition[];
}

/** A score laid out for the left hand: where each note is stopped, and the shape held at a position. `arrangeForGuitar` returns it. */
export interface GuitarArrangement {
  readonly tuning: readonly number[];
  /** Each placed note by `partId/noteId`. */
  readonly positions: ReadonlyMap<string, GuitarPosition>;
  /** Notes the guitar could not take with the others, by `partId/noteId`. */
  readonly omitted: readonly string[];
  /** The hand's shapes in time order, none longer than a bar. */
  readonly shapes: readonly GuitarShape[];
  /** The shape the hand holds at a quarter-note position, if any. */
  shapeAt(quarters: number): GuitarShape | undefined;
}

interface Placed {
  readonly key: string; readonly midi: number; readonly fold: number; readonly start: number; readonly end: number;
  /** The string and fret the score asks for, when the tuning can give them. */
  readonly authored?: {readonly string: number; readonly fret: number};
  readonly technique?: GuitarTechnique;
  /** The note it is hammered, pulled or slid from, by key. */
  readonly previous?: string;
}
interface Candidate {
  readonly choices: readonly ({string: number; fret: number} | undefined)[];
  /** Lowest and highest fretted frets, or undefined for open strings alone. */
  readonly low: number | undefined;
  readonly high: number | undefined;
  readonly cost: number;
}

/** Frets the hand covers without moving: the index finger's fret and the three above it. */
const HAND_WINDOW = 4;

/** Where the hand rests for a shape, as near `from` as the shape lets it: a window holding every fretted note. */
function handFor(candidate: Candidate, from: number): number {
  if (candidate.low === undefined || candidate.high === undefined) return from;
  const lowest = Math.max(1, candidate.high - (HAND_WINDOW - 1));
  const highest = Math.max(lowest, candidate.low);
  return Math.max(lowest, Math.min(highest, from));
}

/**
 * Weights a guitarist would give. Shifting the hand costs most, for moving at
 * all and per fret moved, so a passage stays in one position and crosses
 * strings rather than climbing one; the hand's height on the neck and an open
 * string's ease only break near-ties.
 */
const COST = {position: 0.1, shift: 2, shiftAny: 4, open: 0.3};

/** How far apart fretted notes may be in one shape. */
const HAND_SPAN = 4;
/** Candidate shapes kept for each moment. */
const KEEP = 8;

const keyOf = (part: Part, note: Note) => `${part.id}/${note.id}`;

function soundingMidi(part: Part, note: Note): number {
  const transpose = part.transpose;
  return note.pitch!.midi + (transpose ? transpose.chromatic + 12 * (transpose.octaveChange ?? 0) : 0);
}

/** The shapes one moment's notes can take, cheapest first. */
function candidatesFor(notes: readonly Placed[], tuning: readonly number[], frets: number): Candidate[] {
  const options = notes.map((note) => note.authored ? [note.authored] : tuning.flatMap((open, string) => {
    const fret = note.midi - open;
    return fret >= 0 && fret <= frets ? [{string, fret}] : [];
  }));
  const found: Candidate[] = [];
  const chosen: ({string: number; fret: number} | undefined)[] = [];
  const used = new Set<number>();
  let budget = 6000;
  const lowest = notes.length ? 0 : -1;
  const highest = notes.length - 1;
  const finish = (): void => {
    const placed = chosen.filter((choice): choice is {string: number; fret: number} => choice !== undefined);
    const fretted = placed.filter((choice) => choice.fret > 0).map((choice) => choice.fret);
    const position = fretted.length ? Math.min(...fretted) : undefined;
    const high = fretted.length ? Math.max(...fretted) : undefined;
    const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
    let crossings = 0;
    for (let a = 0; a < chosen.length; a += 1) for (let b = a + 1; b < chosen.length; b += 1) {
      if (chosen[a] && chosen[b] && tuning[chosen[b]!.string]! < tuning[chosen[a]!.string]!) crossings += 1;
    }
    // Leaving out the bass or the top costs most; an inner voice less.
    const dropped = chosen.reduce((sum, choice, index) => sum + (choice ? 0 : index === lowest || index === highest ? 30 : 12), 0);
    const opens = placed.length - fretted.length;
    const cost = dropped + crossings * 4 + span * 1.5 + (position ?? 0) * COST.position - opens * COST.open;
    found.push({choices: [...chosen], low: position, high, cost});
  };
  const search = (index: number): void => {
    if (budget-- <= 0) return;
    if (index === notes.length) { finish(); return; }
    const fretted = chosen.filter((choice) => choice && choice.fret > 0).map((choice) => choice!.fret);
    for (const option of options[index]!) {
      if (used.has(option.string)) continue;
      if (option.fret > 0 && !notes[index]!.authored && fretted.length && Math.max(...fretted, option.fret) - Math.min(...fretted, option.fret) > HAND_SPAN) continue;
      used.add(option.string);
      chosen.push(option);
      search(index + 1);
      chosen.pop();
      used.delete(option.string);
    }
    // A note the score places is played, unless another note here already holds its string.
    const authored = notes[index]!.authored;
    if (authored && !used.has(authored.string)) return;
    chosen.push(undefined);
    search(index + 1);
    chosen.pop();
  };
  search(0);
  return found.sort((a, b) => a.cost - b.cost).slice(0, KEEP);
}

/** The string and fret a technique names, as a tuning index and fret, if the tuning has them within `frets`. */
function authoredPlace(technique: GuitarTechnique | undefined, midi: number, tuning: readonly number[], frets: number): {string: number; fret: number} | undefined {
  if (technique?.string === undefined) return undefined;
  const string = tuning.length - technique.string;
  if (string < 0 || string >= tuning.length) return undefined;
  const fret = technique.fret ?? midi - tuning[string]!;
  return fret >= 0 && fret <= Math.max(frets, technique.fret ?? 0) ? {string, fret} : undefined;
}

/** A note's slur endpoints, each with its number. */
function slurMarks(note: Note): {type: string; number: number}[] {
  const value = note.slur;
  if (!value) return [];
  if (typeof value === 'string') return [{type: value, number: 1}];
  return (Array.isArray(value) ? value : [value as SlurMark]).map((mark) => ({type: mark.type, number: mark.number ?? 1}));
}

/** Each voice's notes in time order, grouped by onset, pitched and struck. */
function voicesOf(score: Score): {part: Part; groups: Note[][]}[] {
  const voices: {part: Part; groups: Note[][]}[] = [];
  for (const part of score.parts) {
    const byVoice = new Map<string, Note[]>();
    for (const note of part.notes) if (isPitchedNote(note) && !note.grace) byVoice.set(String(note.voice), [...byVoice.get(String(note.voice)) ?? [], note]);
    for (const list of byVoice.values()) {
      list.sort((a, b) => a.onsetQuarters.cmp(b.onsetQuarters));
      const groups: Note[][] = [];
      for (const note of list) {
        const group = groups[groups.length - 1];
        if (group && group[0]!.onsetQuarters.eq(note.onsetQuarters)) group.push(note);
        else groups.push([note]);
      }
      voices.push({part, groups});
    }
  }
  return voices;
}

/** For each note the score hammers, pulls or slides to, the note it leaves: the voice's note before, on its string or nearest in pitch. */
function notesLeftBy(score: Score): Map<string, string> {
  const found = new Map<string, string>();
  for (const {part, groups} of voicesOf(score)) groups.forEach((group, index) => {
    const before = groups[index - 1];
    if (!before) return;
    for (const note of group) {
      if (!note.guitar?.from) continue;
      const leaves = before.find((other) => note.guitar?.string !== undefined && other.guitar?.string === note.guitar.string)
        ?? before.reduce((best, other) => Math.abs(other.pitch.midi - note.pitch.midi) < Math.abs(best.pitch.midi - note.pitch.midi) ? other : best);
      found.set(keyOf(part, note), keyOf(part, leaves));
    }
  });
  return found;
}

/** Pairs of single notes, one after the other in a voice, that a slur joins. */
function slurredPairs(score: Score): [string, string][] {
  const pairs: [string, string][] = [];
  for (const {part, groups} of voicesOf(score)) {
    const open = new Set<number>();
    groups.forEach((group, index) => {
      const before = groups[index - 1];
      if (before && open.size && before.length === 1 && group.length === 1) pairs.push([keyOf(part, before[0]!), keyOf(part, group[0]!)]);
      const marks = group.flatMap(slurMarks);
      for (const mark of marks) if (mark.type === 'stop') open.delete(mark.number);
      for (const mark of marks) if (mark.type === 'start') open.add(mark.number);
    });
  }
  return pairs;
}

/**
 * Arrange a score for guitar. Notes that start together are one moment; each
 * moment's candidate shapes are weighed by how many notes they leave out,
 * crossed strings, the hand's stretch and its height on the neck, and the
 * path through them by whether and how far the hand shifts and whether a new
 * note cuts off one still ringing on its string. Notes beyond the guitar's range move
 * by octaves when `foldOctaves` allows. A note whose technique names a string
 * (DEC-130) is played there; one hammered, pulled or slid from the note before
 * is kept on that note's string; and a slur joining two notes the arrangement
 * puts on one string becomes a hammer-on or pull-off.
 */
export function arrangeForGuitar(score: Score, options: GuitarArrangementOptions = {}): GuitarArrangement {
  const tuning = [...(options.tuning ?? STANDARD_VIEW_TUNING)];
  const frets = Math.max(1, Math.min(24, Math.round(options.frets ?? 19)));
  const fold = options.foldOctaves ?? true;
  const low = Math.min(...tuning);
  const high = Math.max(...tuning) + frets;
  const notes: Placed[] = [];
  const omitted: string[] = [];
  const previous = notesLeftBy(score);
  for (const part of score.parts) {
    for (const note of part.notes) {
      if (!isPitchedNote(note) || note.grace) continue;
      const key = keyOf(part, note);
      const start = note.onsetQuarters.toFloat();
      const end = Math.max(start, note.offsetQuarters.toFloat());
      const technique = note.guitar;
      const extra = {...(technique ? {technique} : {}), ...(previous.has(key) ? {previous: previous.get(key)} : {})};
      // The score's own string and fret, when this tuning has that string and the fret is in reach.
      const authored = authoredPlace(technique, soundingMidi(part, note), tuning, frets);
      if (authored) {
        notes.push({key, midi: tuning[authored.string]! + authored.fret, fold: 0, start, end, authored, ...extra});
        continue;
      }
      let midi = soundingMidi(part, note);
      let moved = 0;
      while (fold && midi < low) { midi += 12; moved += 1; }
      while (fold && midi > high) { midi -= 12; moved -= 1; }
      if (midi < low || midi > high) { omitted.push(key); continue; }
      notes.push({key, midi, fold: moved, start, end, ...extra});
    }
  }
  // Moments: notes starting together, a pitch taken once (a doubled unison is one string).
  const byStart = new Map<number, Placed[]>();
  for (const note of notes) {
    const list = byStart.get(note.start) ?? [];
    if (!list.some((other) => other.midi === note.midi)) list.push(note);
    else omitted.push(note.key);
    byStart.set(note.start, list);
  }
  const moments = [...byStart.entries()].sort(([a], [b]) => a - b).map(([start, list]) => ({start, notes: list.sort((a, b) => a.midi - b.midi)}));
  // Where each note sits: its moment and its index there, for notes hammered, pulled or slid from it.
  const where = new Map<string, {moment: number; index: number}>();
  moments.forEach((moment, index) => moment.notes.forEach((note, n) => where.set(note.key, {moment: index, index: n})));
  const candidates = moments.map((moment) => candidatesFor(moment.notes, tuning, frets));
  // Viterbi: the cheapest path of shapes, the hand's place carried through open-string moments.
  type Step = {total: number; from: number; hand: number};
  const steps: Step[][] = [];
  moments.forEach((moment, index) => {
    const row: Step[] = candidates[index]!.map((candidate) => {
      if (index === 0 || !steps[index - 1]!.length) return {total: candidate.cost, from: -1, hand: handFor(candidate, 1)};
      let best: Step = {total: Infinity, from: -1, hand: 0};
      steps[index - 1]!.forEach((previous, from) => {
        const hand = handFor(candidate, previous.hand);
        let cost = previous.total + candidate.cost + Math.abs(hand - previous.hand) * COST.shift + (hand !== previous.hand ? COST.shiftAny : 0);
        // A new note on a string whose last note still rings cuts it off.
        const before = candidates[index - 1]![from]!;
        moments[index - 1]!.notes.forEach((note, n) => {
          const place = before.choices[n];
          if (!place || note.end <= moment.start + 1e-9) return;
          if (candidate.choices.some((choice) => choice?.string === place.string)) cost += 1.5;
        });
        // A note the score hammers, pulls or slides from the one before has to be on its string.
        moment.notes.forEach((note, n) => {
          const leaves = note.previous === undefined ? undefined : where.get(note.previous);
          if (!leaves || leaves.moment !== index - 1) return;
          if (candidate.choices[n]?.string !== before.choices[leaves.index]?.string) cost += 6;
        });
        if (cost < best.total) best = {total: cost, from, hand};
      });
      return best;
    });
    steps.push(row);
  });
  const picks: number[] = Array(moments.length).fill(-1);
  if (moments.length) {
    let at = steps[moments.length - 1]!.reduce((best, step, index, row) => (step.total < row[best]!.total ? index : best), 0);
    for (let index = moments.length - 1; index >= 0; index -= 1) {
      picks[index] = at;
      at = steps[index]![at]?.from ?? -1;
    }
  }
  const positions = new Map<string, GuitarPosition>();
  const placedMoments: {start: number; hand: number; positions: GuitarPosition[]}[] = [];
  moments.forEach((moment, index) => {
    const candidate = candidates[index]![picks[index]!];
    const hand = steps[index]![picks[index]!]?.hand ?? 0;
    const placed: GuitarPosition[] = [];
    moment.notes.forEach((note, n) => {
      const choice = candidate?.choices[n];
      if (!choice) { omitted.push(note.key); return; }
      const [partId, noteId] = note.key.split('/') as [string, string];
      const position: GuitarPosition = {partId, noteId, string: choice.string, fret: choice.fret, midi: note.midi, fold: note.fold,
        startQuarters: note.start, endQuarters: note.end,
        ...(note.technique ? {technique: note.technique} : {}), ...(note.technique?.from ? {from: note.technique.from} : {})};
      positions.set(note.key, position);
      placed.push(position);
    });
    placedMoments.push({start: moment.start, hand, positions: placed});
  });
  // A slur joining two notes on one string is played legato: hammered on going up, pulled off coming down.
  for (const [leaves, reaches] of slurredPairs(score)) {
    const from = positions.get(leaves);
    const to = positions.get(reaches);
    if (!from || !to || to.from || from.string !== to.string || Math.abs(to.startQuarters - from.endQuarters) > 1e-6) continue;
    const step = to.fret - from.fret;
    if (step === 0 || Math.abs(step) > HAND_SPAN || from.technique?.harmonic || to.technique?.harmonic) continue;
    const legato: GuitarPosition = {...to, from: step > 0 ? 'hammer-on' : 'pull-off'};
    positions.set(reaches, legato);
    for (const moment of placedMoments) {
      const at = moment.positions.indexOf(to);
      if (at >= 0) moment.positions[at] = legato;
    }
  }
  // Shapes: moments the hand plays at one place, never across a barline.
  const barOf = (quarters: number) => {
    let found = 0;
    for (const measure of score.measures) if (measure.onsetQuarters.toFloat() <= quarters + 1e-9) found = measure.onsetQuarters.toFloat();
    return found;
  };
  const shapes: GuitarShape[] = [];
  for (const moment of placedMoments) {
    if (!moment.positions.length) continue;
    const last = shapes[shapes.length - 1] as (GuitarShape & {positions: GuitarPosition[]}) | undefined;
    if (last && last.position === moment.hand && barOf(last.startQuarters) === barOf(moment.start)) {
      last.positions.push(...moment.positions);
      (last as {endQuarters: number}).endQuarters = Math.max(last.endQuarters, ...moment.positions.map((position) => position.endQuarters));
    } else {
      shapes.push({startQuarters: moment.start, endQuarters: Math.max(...moment.positions.map((position) => position.endQuarters)),
        position: moment.hand, positions: [...moment.positions]});
    }
  }
  // A shape lasts until the next begins.
  shapes.forEach((shape, index) => {
    const next = shapes[index + 1];
    if (next) (shape as {endQuarters: number}).endQuarters = next.startQuarters;
  });
  return {
    tuning,
    positions,
    omitted,
    shapes,
    shapeAt(quarters) {
      let low = 0;
      let high = shapes.length - 1;
      let found: GuitarShape | undefined;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (shapes[middle]!.startQuarters <= quarters + 1e-9) { found = shapes[middle]; low = middle + 1; } else high = middle - 1;
      }
      return found && quarters < found.endQuarters ? found : undefined;
    },
  };
}
