// Time-indexed reductions the Score Analyze displays draw from (DEC-113).
// Internal: pure and DOM-free, built once per score and settings and queried
// every frame, so a frame costs a binary search rather than a scan.

import type {Score} from '../../core';
import {inspectionNotes} from './inspection-notes';
import {keyFromHistogram} from './key';
import {NOTE_NAMES} from './pitch-class';
import type {IntervalPitchMode, IntervalSelection} from './interval';

/** One pitched note on the quarter-note axis, spelled in the chosen pitch basis. */
export interface TimedPitch {
  readonly start: number;
  readonly end: number;
  readonly midi: number;
  /** Pitch class, 0 = C. */
  readonly pc: number;
  /** Spelled name without octave, such as `F#`. */
  readonly name: string;
  readonly noteId: string;
  readonly partId: string;
  readonly voiceId: string;
}

export interface TimedPitchOptions {
  readonly pitchMode?: IntervalPitchMode;
  readonly partId?: string;
  readonly voiceId?: string;
}

const pcOf = (midi: number) => ((midi % 12) + 12) % 12;

/** The pitched notes of a score in onset order. */
export function timedPitches(score: Score, options: TimedPitchOptions = {}): TimedPitch[] {
  const selection: IntervalSelection | undefined = options.partId !== undefined || options.voiceId !== undefined
    ? {partId: options.partId, voiceId: options.voiceId} : undefined;
  return inspectionNotes(score, options.pitchMode ?? 'written', selection)
    .map(({pitch, evidence}) => ({
      start: evidence.onsetQuarters, end: Math.max(evidence.offsetQuarters, evidence.onsetQuarters),
      midi: pitch.midi, pc: pcOf(pitch.midi), name: pitch.toString().replace(/-?\d+$/, ''),
      noteId: evidence.noteId, partId: evidence.partId, voiceId: evidence.voiceId,
    }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** The first index whose `key` is greater than `value`, in a list sorted by `key`. */
export function upperBound<T>(items: readonly T[], value: number, key: (item: T) => number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (key(items[middle]!) <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The span holding `quarters` in a list of half-open spans sorted by start, or the index before it. */
export function spanIndexAt<T extends {startQuarters: number; endQuarters: number}>(spans: readonly T[], quarters: number): {index: number; inside: boolean} {
  const index = upperBound(spans, quarters, (span) => span.startQuarters) - 1;
  return {index, inside: index >= 0 && quarters < spans[index]!.endQuarters};
}

/** Notes sorted by onset, answering what sounds at a moment and what sounded in a window. */
export class PitchTimeline {
  readonly notes: readonly TimedPitch[];
  /** The longest note, which bounds how far back a note sounding now may have begun. */
  readonly #longest: number;

  constructor(notes: readonly TimedPitch[]) {
    this.notes = notes;
    this.#longest = notes.reduce((longest, note) => Math.max(longest, note.end - note.start), 0);
  }

  /** Notes overlapping the half-open window `[from, to)`; a point window gives the notes sounding at it. */
  overlapping(from: number, to: number): TimedPitch[] {
    const found: TimedPitch[] = [];
    const last = upperBound(this.notes, to === from ? to : to - 1e-9, (note) => note.start);
    for (let index = last - 1; index >= 0; index -= 1) {
      const note = this.notes[index]!;
      if (note.start < from - this.#longest) break;
      if (to === from ? note.start <= from && from < note.end : note.start < to && note.end > from) found.push(note);
    }
    return found.reverse();
  }

  /** The notes sounding at `quarters`, lowest first. */
  soundingAt(quarters: number): TimedPitch[] {
    return this.overlapping(quarters, quarters).sort((a, b) => a.midi - b.midi);
  }

  /** How long each pitch class sounds within `[from, to)`, in quarters. */
  chroma(from: number, to: number): number[] {
    const weights = Array.from({length: 12}, () => 0);
    for (const note of this.overlapping(from, to)) weights[note.pc]! += Math.min(note.end, to) - Math.max(note.start, from);
    return weights;
  }

  /** How long each pitch class sounds across the whole score, in quarters. */
  total(): number[] {
    const weights = Array.from({length: 12}, () => 0);
    for (const note of this.notes) weights[note.pc]! += note.end - note.start;
    return weights;
  }

  /** The index of the last note begun at or before `quarters`, or -1. */
  lastOnset(quarters: number): number {
    return upperBound(this.notes, quarters, (note) => note.start) - 1;
  }
}

/** One window of a keyscape: the key its notes fit best and how well. */
export interface KeyscapeCell {
  readonly from: number;
  readonly to: number;
  readonly tonic: string;
  readonly mode: 'major' | 'minor';
  /** Pitch class of the tonic, 0 = C. */
  readonly pc: number;
  /** The Krumhansl–Schmuckler correlation of the best key, −1..1; 0 for a silent window. */
  readonly score: number;
}

/**
 * A keyscape after Craig Sapp: the piece cut into `rows` levels of windows,
 * the bottom level `rows` windows of one step each and every level above one
 * window fewer and one step longer, up to the whole piece at the top. Each
 * window holds the key estimated from its duration-weighted pitch classes.
 * These are estimates, the display's reading; nothing takes them as a key.
 */
export function keyscape(timeline: PitchTimeline, endQuarters: number, rows: number): KeyscapeCell[][] {
  const levels = Math.max(1, Math.floor(rows));
  const step = endQuarters / levels;
  const result: KeyscapeCell[][] = [];
  if (!(step > 0)) return result;
  for (let level = 0; level < levels; level += 1) {
    const row: KeyscapeCell[] = [];
    for (let index = 0; index < levels - level; index += 1) {
      const from = index * step;
      const to = from + (level + 1) * step;
      const weights = timeline.chroma(from, to);
      const total = weights.reduce((sum, value) => sum + value, 0);
      const key = keyFromHistogram(weights, total);
      const best = key.scores[0];
      row.push({from, to, tonic: key.tonic, mode: key.mode, pc: NOTE_NAMES.indexOf(key.tonic as typeof NOTE_NAMES[number]), score: total > 0 && best ? best.score : 0});
    }
    result.push(row);
  }
  return result;
}
