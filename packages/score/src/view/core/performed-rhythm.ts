import {Duration, Rational, type Note, type TimeSignature} from '../../core';
import type {StaffNotationHead, StaffNotationMeasure} from './staff-notation';

/** What the staff draws for some notes that begin together, or for a silence, inside one measure. */
export interface PerformedEvent {
  measure: number;
  /** For a silence, the rests of the source that lie in it, mostly none. */
  notes: readonly Note[];
  voice: string;
  onsetQuarters: Rational;
  duration: Duration;
  rest: boolean;
  tupletId?: string;
  continuedFromPrevious: boolean;
  continuesToNext: boolean;
  heads?: readonly StaffNotationHead[];
}

/** Units of a quarter note in which every subdivision below is a whole number. */
const Q = 6720;
/** The shortest value that is written, a 64th. */
const SHORTEST = Q / 16;
/** Onsets this close sound as one: a chord that is not struck quite together. */
const TOGETHER = Q / 32;
/** The fingers of a player fall further apart, but each note then goes on for many times the delay. */
const ROLLED = Q / 12;
const EPS = 1e-6;

/** Ways to divide a beat, with the notes a tuplet stands in place of, and how much evidence each one needs. */
interface Division {parts: number; instead?: number; cost: number}
const WHOLE: Division = {parts: 1, cost: 0};
const SIMPLE: readonly Division[] = [
  WHOLE, {parts: 2, cost: .5}, {parts: 4, cost: 1.5}, {parts: 3, instead: 2, cost: 2}, {parts: 6, instead: 4, cost: 7},
  {parts: 8, cost: 9}, {parts: 5, instead: 4, cost: 12}, {parts: 7, instead: 4, cost: 14},
];
const COMPOUND: readonly Division[] = [
  WHOLE, {parts: 3, cost: .5}, {parts: 6, cost: 1.5}, {parts: 2, instead: 3, cost: 4}, {parts: 4, instead: 6, cost: 7}, {parts: 12, cost: 9},
];
/** Half of a simple beat, or a third of a compound one, divided by itself. */
const PART: readonly Division[] = [
  WHOLE, {parts: 2, cost: .5}, {parts: 3, instead: 2, cost: 3}, {parts: 4, cost: 6}, {parts: 6, instead: 4, cost: 10}, {parts: 8, cost: 11},
];
const APART = 2;
/** How far from its place, in quarters, a performer's note is expected to fall. */
const SPREAD = .035;

interface Beat {start: number; length: number; compound: boolean; division: Division}
interface Bar {start: number; length: number; beats: Beat[]; /** The meter's own beats, also where one is divided part by part. */ meter: readonly Beat[]; /** Where a bar of an even number of beats divides. */ middle?: number}
/** A note with the length it sounds for, which ties can add to. */
type Lengths = ReadonlyMap<Note, number>;
interface Chord {start: number; end: number; notes: Note[]}
interface Voice {id: string; /** The voice of its notes in the source, which may be drawn as several. */ source: string; chords: Chord[]}

/** Marks that only a writer of music gives a note. */
function isEngraved(note: Note): boolean {
  return !!(note.beams || note.stem || note.dynamic || note.slur || note.articulations?.length);
}

/** Whether a length is none that music is written in, such as the 455 ticks a sequencer gives a quarter note of 480. */
function isUnwritten(duration: Duration): boolean {
  return duration.dots === 0 && 16 % duration.quarters.den !== 0 && !(duration.base.num === 1 && (duration.base.den === 32 || duration.base.den === 64));
}

/** Whether a voice begins a note while an earlier one still sounds, which one written voice cannot. */
function hasOverlaps(notes: readonly Note[]): boolean {
  const last = new Map<string, {onset: Rational; end: Rational}>();
  return [...notes].sort((a, b) => a.onsetQuarters.cmp(b.onsetQuarters)).some((note) => {
    const key = JSON.stringify([note.voice, note.staff ?? 1]);
    const onset = note.onsetQuarters;
    const end = note.offsetQuarters;
    const before = last.get(key);
    if (before && !before.onset.eq(onset) && onset.lt(before.end)) return true;
    last.set(key, {onset, end: before?.onset.eq(onset) && before.end.gt(end) ? before.end : end});
    return false;
  });
}

/**
 * Whether the notes of a part only say when they sound, as those of a MIDI
 * file or a recording do, so that their rhythm must be read from their times.
 * Editing such a part writes a few of its notes (a dotted one, a rest, a tie)
 * and must not turn the others into written ones: what decides is whether the
 * part has times that nobody writes, and what its performed notes say.
 */
export function isPerformedTimeline(hasMeasures: boolean, notes: readonly Note[]): boolean {
  if (notes.every((note) => note.rest) || notes.some((note) => note.grace || note.tupletId || note.duration.tuplet[0] !== note.duration.tuplet[1])) return false;
  const performed = notes.filter((note) => note.performed);
  if (performed.length ? !performed.some((note) => isEngraved(note) || note.chord || note.duration.dots > 0)
    // Plain notes without bars; one that says more was written, with the silences around it.
    : !hasMeasures && !notes.some((note) => isEngraved(note) || note.chord || note.duration.dots > 0 || note.rest || note.tie)) return true;
  return (performed.length > 0 || !notes.some(isEngraved)) && (notes.some((note) => isUnwritten(note.duration)) || hasOverlaps(notes));
}

/**
 * Write down the rhythm of notes that only have times. The notes are placed on
 * the simplest division of each beat that explains them, held to the next note
 * when they nearly reach it, and the silences between them become rests. Music
 * that already falls on written values keeps every value. Only the drawing uses
 * the result: the Score keeps its exact times.
 */
export function writePerformedRhythm(
  notes: readonly Note[], measures: readonly StaffNotationMeasure[], options: {percussion?: boolean} = {},
): PerformedEvent[] {
  const bars = measures.map((measure): Bar => {
    const start = units(measure.startQuarters);
    const length = units(measure.endQuarters) - start;
    const beats = beatsOf(measure.timeSignature, length);
    return {start, length, beats, meter: [...beats], middle: beats.length >= 4 && beats.length % 2 === 0 ? length / 2 : undefined};
  });
  if (!bars.length) return [];
  const lengths = joinSlivers(notes.filter((note) => !note.rest));
  const sounding = [...lengths.keys()];
  const rests = notes.filter((note) => note.rest);
  const placed = placeChords(lengths, bars);
  const voices = [...new Set(sounding.map((note) => String(note.voice)))].flatMap((voice) => {
    const chords = placed.flatMap((chord) => {
      const own = chord.notes.filter((note) => String(note.voice) === voice);
      return own.length ? [{...chord, notes: own}] : [];
    });
    const silences = rests.filter((rest) => String(rest.voice) === voice).map((rest) => placeOf(rest.onsetQuarters.toFloat() * Q, bars)).sort((a, b) => a - b);
    return options.percussion ? [{id: voice, source: voice, chords: holdHits(chords, silences, bars)}] : separate(voice, chords, silences, lengths, bars);
  });
  const events: PerformedEvent[] = [];
  for (const voice of voices) for (const chord of voice.chords) write(chord, voice.id, bars, measures, events);
  writeRests(voices, rests, bars, measures, events);
  if (!options.percussion) return events;
  return events.map((event) => event.rest ? event : {...event, heads: event.notes.map((note) => drumHead(note.pitch.midi))});
}

function units(value: Rational): number { return Math.round(value.toFloat() * Q); }

/** The beats of a bar, of which an additive meter has unequal ones. */
function beatsOf(meter: TimeSignature, length: number): Beat[] {
  const unit = 4 * Q / meter.denominator;
  const compound = meter.denominator >= 8 && meter.numerator % 3 === 0;
  // 5/8 and 7/8 count in quarters with one longer beat first, as their beams do.
  const sizes = compound ? [3] : meter.denominator >= 8 && meter.numerator > 3 && meter.numerator % 2 ? [3, ...Array<number>((meter.numerator - 3) / 2).fill(2)]
    : meter.denominator >= 8 && meter.numerator % 2 === 0 ? [2] : [1];
  const beats: Beat[] = [];
  for (let at = 0, index = 0; at < length - EPS; index += 1) {
    const size = sizes[index % sizes.length];
    beats.push({start: at, length: size * unit, compound: size === 3, division: WHOLE});
    at += size * unit;
  }
  return beats;
}

function lastAt<T>(list: readonly T[], at: number, start: (item: T) => number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (start(list[mid]) <= at + EPS) low = mid + 1; else high = mid;
  }
  return Math.max(0, low - 1);
}
const barAt = (bars: readonly Bar[], at: number): number => lastAt(bars, at, (bar) => bar.start);
function beatAt(bars: readonly Bar[], at: number): {bar: Bar; beat: Beat; start: number} {
  const bar = bars[barAt(bars, at)];
  const beat = bar.beats[lastAt(bar.beats, at - bar.start, (item) => item.start)];
  return {bar, beat, start: bar.start + beat.start};
}

/**
 * The notes in order, with their lengths. A file that ties a note over a bar
 * line it misses by a few ticks leaves a piece shorter than any written value:
 * such a piece belongs to the note it is tied to.
 */
function joinSlivers(notes: readonly Note[]): Lengths {
  const lengths = new Map<Note, number>();
  const tied = new Map<string, Note>();
  for (const note of [...notes].sort((a, b) => a.onsetQuarters.cmp(b.onsetQuarters))) {
    const key = JSON.stringify([note.voice, note.pitch.midi]);
    const length = note.duration.quarters.toFloat() * Q;
    const before = note.tie === 'stop' || note.tie === 'continue' ? tied.get(key) : undefined;
    const sounded = before && lengths.get(before)!;
    const joins = sounded !== undefined && Math.min(sounded, length) < SHORTEST - EPS && Math.abs(before!.onsetQuarters.toFloat() * Q + sounded - note.onsetQuarters.toFloat() * Q) < 1;
    const head = joins ? before! : note;
    lengths.set(head, joins ? sounded! + length : length);
    if (note.tie === 'start' || note.tie === 'continue') tied.set(key, head); else tied.delete(key);
  }
  return lengths;
}

/** Notes that begin together, each at its place on the division its beat was found to have. */
function placeChords(lengths: Lengths, bars: readonly Bar[]): Chord[] {
  const struck: Array<{at: number; notes: Note[]}> = [];
  for (const [note, length] of lengths) {
    const at = note.onsetQuarters.toFloat() * Q;
    const last = struck[struck.length - 1];
    const delay = last ? at - last.at : Infinity;
    const together = delay <= TOGETHER || delay <= ROLLED && length >= 4 * delay && last!.notes.every((other) => lengths.get(other)! >= 5 * delay);
    if (last && together && !last.notes.some((other) => other.pitch.midi === note.pitch.midi)) last.notes.push(note);
    else struck.push({at, notes: [note]});
  }
  const chords: Chord[] = [];
  for (let first = 0; first < struck.length;) {
    const {bar, beat, start} = beatAt(bars, struck[first].at);
    let next = first + 1;
    while (next < struck.length && struck[next].at < start + beat.length - EPS) next += 1;
    const offsets = struck.slice(first, next).map(({at}) => at - start);
    // The next beat's first note takes the place at the end of this one.
    const follower = struck[next] && struck[next].at - start - beat.length < TOGETHER ? beat.length : undefined;
    const beats = divide(beat, offsets, follower);
    bar.beats.splice(bar.beats.indexOf(beat), 1, ...beats);
    for (let index = first; index < next; index += 1) {
      const offset = struck[index].at - start;
      const own = beats[lastAt(beats, offset + beat.start, (item) => item.start)];
      const step = own.length / own.division.parts;
      const at = bar.start + own.start + Math.max(0, Math.round((offset + beat.start - own.start) / step)) * step;
      const previous = chords[chords.length - 1];
      if (previous && Math.abs(previous.start - at) < EPS) previous.notes.push(...struck[index].notes);
      else chords.push({start: at, end: at, notes: [...struck[index].notes]});
    }
    first = next;
  }
  return chords;
}

/** The place nearest to a time on the division its beat was found to have. */
function placeOf(time: number, bars: readonly Bar[]): number {
  const {beat, start} = beatAt(bars, time);
  const step = beat.length / beat.division.parts;
  return start + Math.max(0, Math.round((time - start) / step)) * step;
}

/** The simplest division of a beat, or of its parts one by one, that explains where its notes fall. */
function divide(beat: Beat, offsets: readonly number[], follower?: number): Beat[] {
  const whole = bestDivision(beat.length, offsets, beat.compound ? COMPOUND : SIMPLE, follower);
  const count = beat.compound ? 3 : 2;
  const length = beat.length / count;
  if (whole.cost <= APART || length < Q / 4) return [{...beat, division: whole.division}];
  const parts = Array.from({length: count}, (_, index) => bestDivision(length,
    offsets.filter((offset) => Math.min(count - 1, Math.floor((offset + EPS) / length)) === index).map((offset) => offset - index * length), PART,
    index < count - 1 ? offsets.some((offset) => offset >= (index + 1) * length && offset - (index + 1) * length < TOGETHER) ? length : undefined : follower === undefined ? undefined : length));
  if (whole.cost <= APART + parts.reduce((sum, part) => sum + part.cost, 0)) return [{...beat, division: whole.division}];
  return parts.map(({division}, index) => ({start: beat.start + index * length, length, compound: false, division}));
}

function bestDivision(length: number, offsets: readonly number[], divisions: readonly Division[], follower?: number): {division: Division; cost: number} {
  let best = {division: WHOLE, cost: Infinity};
  for (const division of divisions) {
    const step = length / division.parts;
    if (length / (division.instead ?? division.parts) < SHORTEST - EPS) continue;
    let cost = division.cost;
    let previous = -1;
    for (const offset of offsets) {
      const slot = Math.round(offset / step);
      cost += ((offset - slot * step) / Q / SPREAD) ** 2;
      // Two notes in one place would read as a chord.
      if (slot === previous) cost += 14;
      previous = slot;
    }
    if (follower !== undefined && previous === division.parts) cost += 14;
    if (cost < best.cost - EPS) best = {division, cost};
  }
  return best;
}

const PLAIN = [8, 4, 2, 1, 1 / 2, 1 / 4, 1 / 8, 1 / 16].map((quarters) => quarters * Q);
/** A length that is, or was meant to be, a written value: files often stop a note a tick or two early. */
function plainLength(length: number): number | undefined {
  for (const value of PLAIN) {
    if (Math.abs(length - value) <= Math.min(Q * .022, value * .045)) return value;
    // Nothing plays a dotted value by accident as often as a shortened plain one.
    if (Math.abs(length - value * 1.5) <= Q * .003) return value * 1.5;
  }
  // Longer notes may be tied values, such as five quarters.
  const halves = Math.round(length / Q * 2);
  return halves > 2 && Math.abs(length - halves * Q / 2) < Q * .005 ? halves * Q / 2 : undefined;
}

/** Where notes that begin at `start` and sound for `length` are written to end, at most at `limit`, where the next one begins. */
function writtenEnd(start: number, length: number, limit: number, bars: readonly Bar[]): number {
  const gap = limit - start;
  if (Math.abs(gap - length) <= Math.min(Q * .06, gap * .15)) return limit;
  const plain = plainLength(length);
  if (plain !== undefined && plain <= gap + EPS) {
    const end = start + plain;
    const {beat, start: beatStart} = beatAt(bars, end - EPS);
    // A plain value that ends inside a tuplet belongs to the tuplet instead.
    if (!beat.division.instead || end >= beatStart + beat.length - EPS) return end;
  }
  // A rest of a beat or more is heard as one, however long the note before it.
  if (length >= gap * .55 && gap - length < Q || gap <= Q / 2 + EPS && length >= gap * .25) return limit;
  const {beat, start: beatStart} = beatAt(bars, start);
  const beatEnd = beatStart + beat.length;
  if (start + length < beatEnd && beatEnd <= limit + EPS && length >= .4 * (beatEnd - start)) return beatEnd;
  const last = beatAt(bars, start + length);
  const natural = last.beat.compound ? 3 : 2;
  const parts = Math.max(last.beat.division.parts, natural);
  const step = last.beat.length / parts;
  let end = last.start + Math.round((start + length - last.start) / step) * step;
  // Never shorter than one step of the division the note stands on.
  end = Math.max(end, start + beat.length / Math.max(beat.division.parts, beat.compound ? 3 : 2));
  return Math.min(end, limit);
}

/** Where the first rest of a voice after a note begins, up to which the note can be held. */
const after = (silences: readonly number[], start: number): number => silences.find((at) => at > start + EPS) ?? Infinity;

/** A drum hit has no length of its own: it is written up to the next hit or the end of its beat. */
function holdHits(chords: Chord[], silences: readonly number[], bars: readonly Bar[]): Chord[] {
  chords.forEach((chord, index) => {
    const {beat, start} = beatAt(bars, chord.start);
    chord.end = Math.min(start + beat.length, chords[index + 1]?.start ?? Infinity, after(silences, chord.start));
  });
  return chords;
}

/**
 * Notes held while others begin need a voice of their own. A chord goes to the
 * free voice nearest to it in pitch; with none free, the nearest held note is
 * written up to here, because more voices than a staff has room for cannot be read.
 */
function separate(voice: string, chords: readonly Chord[], silences: readonly number[], lengths: Lengths, bars: readonly Bar[]): Voice[] {
  const lengthOf = (note: Note): number => lengths.get(note)!;
  const voices: Voice[] = [];
  const last = (item: Voice): Chord => item.chords[item.chords.length - 1];
  const pitch = (chord: Chord): number => chord.notes.reduce((sum, note) => sum + note.pitch.midi, 0) / chord.notes.length;
  const scoreEnd = bars[bars.length - 1].start + bars[bars.length - 1].length;
  chords.forEach((chord, index) => {
    const next = Math.min(chords[index + 1]?.start ?? scoreEnd, after(silences, chord.start));
    const reach = next - chord.start;
    const isHeld = (note: Note) => lengthOf(note) - reach > Math.max(Q * .12, Math.min(lengthOf(note) * .2, Q / 2));
    const parts = [chord.notes.filter((note) => !isHeld(note)), chord.notes.filter(isHeld)].filter((own) => own.length);
    if (index === chords.length - 1 && parts.length > 1) parts.splice(0, parts.length, chord.notes);
    for (const own of parts) {
      const length = Math.max(...own.map(lengthOf));
      let end: number;
      if (own.some(isHeld)) {
        end = chord.start + length;
        // Held up to a later chord: end where that one begins.
        let near = lastAt(chords, end, (item) => item.start);
        if (chords[near + 1] && chords[near + 1].start - end < end - chords[near].start) near += 1;
        const target = chords[near].start;
        end = target > chord.start && Math.abs(target - end) <= Math.max(Q * .12, Math.min(length * .15, Q / 2)) ? target : writtenEnd(chord.start, length, scoreEnd, bars);
      } else end = writtenEnd(chord.start, length, next, bars);
      const part: Chord = {start: chord.start, end: Math.min(end, scoreEnd), notes: own};
      const room = plainLength(length) !== undefined ? 3 : 2;
      const free = voices.filter((item) => last(item).end <= chord.start + EPS);
      const nearest = (list: readonly Voice[]): Voice => list.reduce((best, item) => Math.abs(pitch(last(item)) - pitch(part)) < Math.abs(pitch(last(best)) - pitch(part)) ? item : best);
      // The voice that has just ended goes on.
      const latest = Math.max(...free.map((item) => last(item).end));
      let target = free.length ? nearest(free.filter((item) => last(item).end >= latest - EPS)) : undefined;
      if (!target && voices.length < room) { target = {id: voices.length ? `${voice}+${voices.length}` : voice, source: voice, chords: []}; voices.push(target); }
      if (!target) {
        const open = voices.filter((item) => last(item).start < chord.start - EPS);
        if (open.length) { target = nearest(open); last(target).end = chord.start; }
      }
      // Every voice begins here already: the notes join the nearest one.
      if (target) target.chords.push(part); else last(nearest(voices)).notes.push(...own);
    }
  });
  return voices;
}

interface Piece {start: number; end: number; duration: Duration; tupletId?: string}

function push(piece: Piece, bar: Bar, index: number, measures: readonly StaffNotationMeasure[], event: Omit<PerformedEvent, 'measure' | 'onsetQuarters' | 'duration'>, events: PerformedEvent[]): void {
  const offset = Math.round(piece.start);
  events.push({...event, measure: index, onsetQuarters: offset === 0 ? measures[index].startQuarters : measures[index].startQuarters.add(new Rational(offset, Q)),
    duration: piece.duration, ...(piece.tupletId ? {tupletId: `${event.voice}:${index}:${piece.tupletId}`} : {})});
}

function write(chord: Chord, voice: string, bars: readonly Bar[], measures: readonly StaffNotationMeasure[], events: PerformedEvent[]): void {
  for (let index = barAt(bars, chord.start); index < bars.length; index += 1) {
    const bar = bars[index];
    if (bar.start >= chord.end - EPS) return;
    const from = Math.max(0, chord.start - bar.start);
    const to = Math.min(bar.length, chord.end - bar.start);
    for (const piece of spell(bar, from, to, false)) push(piece, bar, index, measures, {
      notes: chord.notes, voice, rest: false,
      continuedFromPrevious: bar.start + piece.start > chord.start + 1,
      continuesToNext: bar.start + piece.end < chord.end - 1,
    }, events);
  }
}

/**
 * Rests where no voice of the staff sounds; a voice's own silences are clear
 * from what the others play. A rest of the source that lies there is drawn by
 * them, and one that others sound over by itself, where its voice has room.
 */
function writeRests(voices: readonly Voice[], sources: readonly Note[], bars: readonly Bar[], measures: readonly StaffNotationMeasure[], events: PerformedEvent[]): void {
  const sounding = voices.flatMap((voice) => voice.chords.map((chord) => ({start: chord.start, end: chord.end, voice: voice.id}))).sort((a, b) => a.start - b.start);
  const written = sources.map((note) => ({note, start: units(note.onsetQuarters), end: units(note.offsetQuarters)})).sort((a, b) => a.start - b.start);
  const drawn = new Set<Note>();
  const covered = (start: number, end: number): Note[] => written.filter((rest) => Math.min(rest.end, end) - Math.max(rest.start, start) > Math.min(end - start, rest.end - rest.start) / 2)
    .map(({note}) => { drawn.add(note); return note; });
  let cursor = 0;
  let reached = -Infinity;
  bars.forEach((bar, index) => {
    const end = bar.start + bar.length;
    const gaps: Array<[number, number]> = [];
    let at = Math.max(bar.start, Math.min(reached, end));
    let voice: string | undefined;
    while (cursor < sounding.length && sounding[cursor].start < end - EPS) {
      const span = sounding[cursor++];
      voice ??= span.voice;
      if (span.start > at + EPS) gaps.push([at, span.start]);
      at = Math.max(at, Math.min(span.end, end));
      reached = Math.max(reached, span.end);
    }
    if (at < end - EPS) gaps.push([at, end]);
    const rest = {voice: voice ?? voices[0]?.id ?? '1', rest: true, continuedFromPrevious: false, continuesToNext: false};
    for (const [from, to] of gaps) {
      if (from === bar.start && to === end) {
        const length = measures[index].endQuarters.sub(measures[index].startQuarters);
        push({start: 0, end: bar.length, duration: new Duration({base: length})}, bar, index, measures, {...rest, notes: covered(from, to)}, events);
      } else for (const piece of spell(bar, from - bar.start, to - bar.start, true)) push(piece, bar, index, measures,
        {...rest, notes: covered(bar.start + piece.start, bar.start + piece.end)}, events);
    }
  });
  for (const {note, start, end} of written) {
    if (drawn.has(note)) continue;
    const source = String(note.voice);
    const from = placeOf(start, bars);
    const to = Math.max(placeOf(end, bars), from + SHORTEST);
    const own = voices.filter((item) => item.source === source);
    const free = own.find((item) => !item.chords.some((chord) => chord.start < to - EPS && chord.end > from + EPS));
    if (own.length && !free) continue;
    for (let index = barAt(bars, from); index < bars.length && bars[index].start < to - EPS; index += 1) {
      const bar = bars[index];
      for (const piece of spell(bar, Math.max(0, from - bar.start), Math.min(bar.length, to - bar.start), true)) push(piece, bar, index, measures,
        {notes: [note], voice: free?.id ?? source, rest: true, continuedFromPrevious: false, continuesToNext: false}, events);
    }
  }
}

/** Written values for a span of a bar that show its beats, tied together by the caller. */
function spell(bar: Bar, from: number, to: number, rest: boolean): Piece[] {
  const pieces: Piece[] = [];
  let at = from;
  while (at < to - EPS) {
    const index = lastAt(bar.beats, at, (beat) => beat.start);
    const beat = bar.beats[index];
    const beatEnd = Math.min(beat.start + beat.length, bar.length);
    // A tuplet is written out, unless one value fills the whole beat.
    if (beat.division.instead && (at > beat.start + EPS || to < beatEnd - EPS)) {
      const end = Math.min(to, beatEnd);
      const {parts, instead} = beat.division;
      const step = beat.length / parts;
      let left = Math.max(1, Math.round((end - at) / step));
      let start = at;
      while (left > 0) {
        const count = [6, 4, 3, 2, 1].find((value) => value <= left)!;
        const dotted = count % 3 === 0;
        const base = new Rational(Math.round(beat.length / instead * (dotted ? count / 3 * 2 : count)), Q);
        pieces.push({start, end: start + count * step, tupletId: String(index), duration: new Duration({base, dots: dotted ? 1 : 0, tuplet: [parts, instead]})});
        start += count * step; left -= count;
      }
      at = end;
      continue;
    }
    // Up to the next beat that is written as a tuplet and not filled.
    let end = to;
    for (let next = index + 1; next < bar.beats.length && bar.beats[next].start < to - EPS; next += 1) {
      const other = bar.beats[next];
      if (other.division.instead && to < other.start + other.length - EPS) { end = other.start; break; }
    }
    let start = at;
    while (start < end - EPS) {
      const length = nextValue(bar, start, end, rest);
      const dotted = PLAIN.every((value) => Math.abs(value - length) > .5);
      const written = PLAIN.some((value) => Math.abs((dotted ? value * 1.5 : value) - length) < .5);
      pieces.push({start, end: start + length, duration: written
        ? new Duration({base: new Rational(Math.round(dotted ? length / 1.5 : length), Q), dots: dotted ? 1 : 0})
        : new Duration({base: new Rational(Math.max(1, Math.round(length)), Q)})});
      start += length;
    }
    at = end;
  }
  return pieces;
}

const isMultiple = (value: number, of: number): boolean => Math.abs(value / of - Math.round(value / of)) < 1e-4;

/** The longest value that begins at `start`, ends by `end` and does not hide a beat. */
function nextValue(bar: Bar, start: number, end: number, rest: boolean): number {
  const beat = bar.meter[lastAt(bar.meter, start, (item) => item.start)];
  const inBeat = start - beat.start;
  const beatEnd = beat.start + beat.length;
  const onBeat = inBeat < EPS;
  const room = end - start;
  const {middle} = bar;
  const isBeat = (at: number): boolean => bar.meter.some((item) => Math.abs(item.start - at) < 1) || Math.abs(at - bar.length) < 1;
  for (const value of PLAIN) for (const length of [value * 1.5, value]) {
    if (length > room + .5) continue;
    const to = start + length;
    const dotted = length !== value;
    if (onBeat) {
      if (to <= beatEnd + .5) {
        if (rest && dotted && !(beat.compound && Math.abs(length - beat.length) < 1)) continue;
        return length;
      }
      // A dotted beat, such as a dotted quarter in 4/4, is read as easily as the beat itself.
      const dottedBeat = !rest && dotted && !beat.compound && Math.abs(length - 1.5 * beat.length) < 1;
      if (!isBeat(to) && !dottedBeat) continue;
      // A rest shows the halves of the bar; in a bar of three it shows every beat.
      if (rest && (middle === undefined || dotted && !beat.compound || !isMultiple(start, middle) || length > middle + 1)) continue;
      if (rest || middle === undefined || to <= middle + 1 || start >= middle - 1 || start < EPS || isBeat(to) && !dotted && length <= 2 * beat.length + 1) return length;
      continue;
    }
    if (to <= beatEnd + .5) {
      if (rest && (dotted || !isMultiple(inBeat, length))) continue;
      return length;
    }
    // A note may cross one beat as a syncopation, never the middle of the bar.
    if (!rest && !dotted && !beat.compound && length <= beat.length + .5 && isMultiple(inBeat, beat.length / 2) &&
      !(middle !== undefined && start < middle - 1 && to > middle + 1)) return length;
  }
  return Math.min(room, Math.max(1, beatEnd - start));
}

/** Where a General MIDI drum kit's instruments stand on a staff with a percussion clef; `x` marks cymbals and other unpitched heads. */
const DRUMS: Readonly<Record<number, string>> = {
  35: 'F4', 36: 'F4', 37: 'C5x', 38: 'C5', 39: 'D5x', 40: 'C5', 41: 'G4', 42: 'G5x', 43: 'A4', 44: 'D4x', 45: 'B4', 46: 'G5x', 47: 'D5', 48: 'E5', 49: 'A5x', 50: 'F5',
  51: 'F5x', 52: 'B5x', 53: 'F5x', 54: 'B4x', 55: 'B5x', 56: 'E5x', 57: 'A5x', 58: 'A4x', 59: 'F5x', 60: 'E5', 61: 'C5', 62: 'D5x', 63: 'D5', 64: 'B4', 65: 'E5', 66: 'C5',
  67: 'F5', 68: 'D5', 69: 'A5x', 70: 'A5x', 71: 'B5', 72: 'B5', 73: 'B4x', 74: 'B4x', 75: 'A4x', 76: 'E5', 77: 'C5', 78: 'D5x', 79: 'D5', 80: 'C6x', 81: 'C6x',
};
function drumHead(midi: number): StaffNotationHead {
  const place = DRUMS[midi] ?? 'C5x';
  return {step: place[0] as StaffNotationHead['step'], octave: Number(place[1]), ...(place[2] ? {shape: 'x' as const} : {})};
}
