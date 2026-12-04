// What `<score-chord>` reads at a moment: the chord span under the playhead in
// a score, or the notes held in live mode (DEC-113). Every chord display draws
// from this one reading, so they agree on what the chord is.

import {Pitch, type Score} from '../../../../core';
import {
  inspectChordPitches, inspectScoreChords, spellChord,
  type BasicChordCandidate, type BeatGroups, type IntervalPitchMode, type Key, type ScoreChordGrouping,
  type ScoreChordSpan, type SpellingPreference,
} from '../../../core';
import {spanIndexAt} from '../../../core/display-timeline';
import type {DisplayState} from './types';

/** One chord as a display draws it. */
export interface ChordReading {
  /** The named chord, absent for an unnamed set or silence. */
  readonly chord?: BasicChordCandidate;
  /** Spelled pitches with octaves, lowest first. */
  readonly pitches: readonly string[];
  /** Their pitch classes, lowest pitch first, without repeats. */
  readonly pcs: readonly number[];
  /** The root's pitch class when named. */
  readonly root?: number;
  /** Where it begins and ends on the quarter axis; absent in live mode. */
  readonly startQuarters?: number;
  readonly endQuarters?: number;
}

export interface ChordSettings {
  readonly grouping: ScoreChordGrouping;
  readonly beatGroups?: BeatGroups;
  readonly key?: Key;
  readonly pitchMode: IntervalPitchMode;
  readonly spelling: SpellingPreference;
}

const STEP_PC: Record<string, number> = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11};

/** The pitch class of a spelled name such as `F#`, `Bb4` or `E`. */
export function pcOfName(name: string): number | undefined {
  const match = /^([A-G])(#{1,2}|b{1,2})?/.exec(name);
  if (!match) return undefined;
  const alter = match[2] ? (match[2][0] === '#' ? 1 : -1) * match[2].length : 0;
  return (((STEP_PC[match[1]!]! + alter) % 12) + 12) % 12;
}

function reading(chord: BasicChordCandidate | undefined, pitches: readonly string[], span?: {startQuarters: number; endQuarters: number}): ChordReading {
  const pcs: number[] = [];
  for (const pitch of pitches) {
    const pc = pcOfName(pitch);
    if (pc !== undefined && !pcs.includes(pc)) pcs.push(pc);
  }
  return {
    ...(chord ? {chord, root: pcOfName(chord.root)} : {}),
    pitches, pcs,
    ...(span ? {startQuarters: span.startQuarters, endQuarters: span.endQuarters} : {}),
  };
}

/** The chord spans of one score and settings, read at a moment. */
export class ChordTimeline {
  readonly spans: readonly ScoreChordSpan[];
  readonly readings: readonly ChordReading[];

  constructor(score: Score, settings: ChordSettings) {
    this.spans = inspectScoreChords(score, {
      pitchMode: settings.pitchMode, grouping: settings.grouping, key: settings.key,
      beatGroups: settings.grouping === 'beat' ? settings.beatGroups : undefined,
    }).spans;
    this.readings = this.spans.map((span) => reading(span.primary, span.pitches, span));
  }

  /** The reading under `quarters`, with the index of the span holding it or the one before. */
  at(quarters: number): {index: number; current?: ChordReading} {
    const {index, inside} = spanIndexAt(this.spans, quarters);
    return {index, ...(inside ? {current: this.readings[index]} : {})};
  }

  /** The named readings before `index`, nearest last, at most `count`. */
  before(index: number, count: number): ChordReading[] {
    const found: ChordReading[] = [];
    for (let at = index - 1; at >= 0 && found.length < count; at -= 1) {
      const candidate = this.readings[at]!;
      if (candidate.chord && candidate.chord.symbol !== found[0]?.chord?.symbol) found.unshift(candidate);
    }
    return found;
  }

  /** The next named reading after `index` that differs from `symbol`. */
  after(index: number, symbol: string | undefined): ChordReading | undefined {
    for (let at = index + 1; at < this.readings.length; at += 1) {
      const candidate = this.readings[at]!;
      if (candidate.chord && candidate.chord.symbol !== symbol) return candidate;
    }
    return undefined;
  }
}

/** Name the notes held, spelled by the key and preference since MIDI carries no spelling. */
export function readHeld(midis: readonly number[], key: Key | undefined, spelling: SpellingPreference): ChordReading {
  if (midis.length === 0) return {pitches: [], pcs: []};
  const spelled = spellChord(midis, {key, spelling});
  const names = spelled.pitches.map((pitch) => pitch.name);
  const inspection = inspectChordPitches(names.map((name) => Pitch.parse(name)), key);
  return reading(inspection.primary, names);
}

/** What the chord displays read: the Element's memoised timeline and held-note reading. */
export interface ChordSource {
  /** The score's chord spans, or `undefined` in live mode or without a score. */
  timeline(state: DisplayState): ChordTimeline | undefined;
  /** The notes held now, named (live mode). */
  held(state: DisplayState): ChordReading;
  /** Live mode reads the notes held instead of the score. */
  readonly live: boolean;
  readonly key?: Key;
}

/** The current reading and its neighbours, as every chord display needs them. */
export interface ChordMoment {
  readonly current?: ChordReading;
  /** Named chords before this one, nearest last. */
  readonly previous: readonly ChordReading[];
  readonly next?: ChordReading;
  /** How far through its span the playhead is, 0..1, in score mode. */
  readonly progress?: number;
}

/** Live mode keeps a short history of what was named, for the chords before. */
export class HeldHistory {
  #items: {reading: ChordReading; at: number}[] = [];
  #last?: string;

  push(reading: ChordReading, at: number): void {
    const symbol = reading.chord?.symbol;
    if (!symbol || symbol === this.#last) return;
    this.#last = symbol;
    this.#items.push({reading, at});
    if (this.#items.length > 16) this.#items.shift();
  }

  /** Named chords before the current one, nearest last, at most `count`. */
  before(current: string | undefined, count: number): {reading: ChordReading; at: number}[] {
    const items = this.#items[this.#items.length - 1]?.reading.chord?.symbol === current ? this.#items.slice(0, -1) : this.#items;
    return items.slice(-count);
  }

  clear(): void {
    this.#items = [];
    this.#last = undefined;
  }
}

export function chordMoment(source: ChordSource, state: DisplayState, history: HeldHistory): ChordMoment {
  if (source.live) {
    const current = source.held(state);
    history.push(current, state.soundingAt);
    return {current: current.pitches.length ? current : undefined,
      previous: history.before(current.chord?.symbol, 3).map((item) => item.reading)};
  }
  const timeline = source.timeline(state);
  if (!timeline) return {previous: []};
  const {index, current} = timeline.at(state.quarters);
  const symbol = current?.chord?.symbol;
  const span = current && current.startQuarters !== undefined && current.endQuarters !== undefined
    ? Math.max(1e-9, current.endQuarters - current.startQuarters) : undefined;
  return {
    current,
    previous: timeline.before(current ? index : index + 1, 3).filter((item) => item.chord?.symbol !== symbol),
    next: timeline.after(index, symbol),
    ...(span ? {progress: Math.max(0, Math.min(1, (state.quarters - current!.startQuarters!) / span))} : {}),
  };
}

/** An unnamed set's pitch names without octaves, each once, lowest first. */
export function setNames(reading: ChordReading): string {
  return [...new Set(reading.pitches.map((pitch) => pitch.replace(/-?\d+$/, '')))].join(' ');
}

/** A pitch class spelled as the key's signature would: sharps in a sharp key, flats in a flat one. */
export function spellPc(pc: number, key: Key | undefined): string {
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MIXED = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const value = (((pc % 12) + 12) % 12);
  if (!key) return MIXED[value]!;
  const tonic = pcOfName(key.tonic) ?? 0;
  const major = key.mode === 'major' ? tonic : (tonic + 3) % 12;
  const steps = (major * 7) % 12;
  const sharp = key.tonic.includes('#') || (steps >= 1 && steps <= 6 && !key.tonic.includes('b'));
  return (steps === 0 ? MIXED : sharp ? SHARP : FLAT)[value]!;
}

/** The reading in words: `C major, I6` or the pitches of an unnamed set. */
export function describeReading(reading: ChordReading | undefined): string {
  if (!reading) return 'no notes';
  const chord = reading.chord;
  if (!chord) return reading.pitches.join(' ');
  return [`${chord.symbol} ${chord.quality.replace(/-/g, ' ')}`, chord.roman, chord.inversion ? `bass ${chord.bass}` : ''].filter(Boolean).join(', ');
}
