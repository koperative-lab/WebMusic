import {
  isPitchedNote,
  noteMidi,
  notesOverlapping,
  Rational,
  scoreDurationSeconds,
  type Note,
  type Score,
} from '../../core';
import {identifyChord} from './chords';
import {concertScore, writtenNote} from './concert-score';
import {parseChordSymbol} from './chord-spelling';
import {pitchClass} from './pitch-class';

export interface ScoreSummary {
  title?: string;
  composer?: string;
  parts: number;
  measures: number;
  notes: number;
  durationQuarters: number;
  durationSeconds: number;
  tempoBpm: number;
  timeSignature: string;
  keySignature?: string;
  /** Lowest and highest sounding pitch; percussion has none. */
  pitchRange?: {low: string; high: string};
}

export interface ChordTimelineOptions {
  /** Finite quarter-note window, default 1; values below 0.125 clamp to 0.125. */
  windowQuarters?: number;
  /** Finite distinct pitch-class threshold, default 2; values below 1 clamp to 1. */
  minNotes?: number;
  /** Merge equal adjacent labels and union their note/pitch-class evidence. Default true. */
  mergeAdjacent?: boolean;
}

export interface ChordTimelineSegment {
  startQuarters: number;
  endQuarters: number;
  startSeconds: number;
  endSeconds: number;
  notes: ReadonlyArray<Note>;
  pitchClasses: ReadonlyArray<number>;
  chord: string;
  root?: string;
  quality?: string;
}

export function summarizeScore(score: Score): ScoreSummary {
  const pitches = concertScore(score).notes.filter(isPitchedNote).map((note) => note.pitch).sort((a, b) => a.midi - b.midi);
  const firstTempo = score.timeMap.tempi[0]?.bpm ?? 120;
  const firstMeter = score.timeMap.meters[0]?.timeSignature;
  const firstKey = score.measures.find((measure) => measure.keySignature)?.keySignature;

  return {
    title: score.metadata.title,
    composer: score.metadata.composer,
    parts: score.parts.length,
    measures: score.measures.length,
    notes: score.notes.length,
    durationQuarters: score.durationQuarters.toFloat(),
    durationSeconds: scoreDurationSeconds(score),
    tempoBpm: firstTempo,
    timeSignature: firstMeter ? `${firstMeter.numerator}/${firstMeter.denominator}` : '4/4',
    keySignature: firstKey ? `${firstKey.fifths} fifths ${firstKey.mode ?? ''}`.trim() : undefined,
    pitchRange: pitches.length
      ? {
          low: pitches[0].toString(),
          high: pitches[pitches.length - 1].toString(),
        }
      : undefined,
  };
}

/**
 * Windowed chord timeline, named and counted at concert pitch without
 * percussion; `notes` are the score's own. Chord naming is the same Tonal-backed
 * `identifyChord` used by `segmentChords`, so labels are consistent across
 * both APIs (e.g. `CM`, `G7`). When the pitches of a window form no chord, the
 * ones that only pass through it are left out; `pitchClasses` still lists them.
 */
export function chordTimeline(score: Score, options: ChordTimelineOptions = {}): ChordTimelineSegment[] {
  if (options.windowQuarters !== undefined && !Number.isFinite(options.windowQuarters)) {
    throw new RangeError('Chord timeline windowQuarters must be a finite number');
  }
  if (options.minNotes !== undefined && !Number.isFinite(options.minNotes)) {
    throw new RangeError('Chord timeline minNotes must be a finite number');
  }
  const windowQuarters = Math.max(0.125, options.windowQuarters ?? 1);
  const minNotes = Math.max(1, options.minNotes ?? 2);
  const mergeAdjacent = options.mergeAdjacent ?? true;
  const duration = score.durationQuarters.toFloat();
  const concert = concertScore(score);
  const segments: ChordTimelineSegment[] = [];
  let mergedNotes: Note[] = [];
  let seenNotes = new Set<Note>();

  for (let start = 0; start < duration; start += windowQuarters) {
    const end = Math.min(duration, start + windowQuarters);
    const sounding = notesOverlapping(concert, Rational.from(start), Rational.from(end)).filter(isPitchedNote);
    const notes = sounding.map(writtenNote);
    const pitchClasses = uniquePitchClasses(sounding);
    const detected = pitchClasses.length >= minNotes ? nameChord(sounding) ?? nameWithoutPassing(sounding, pitchClasses.length, start, end) : undefined;
    const chord = detected?.name ?? (pitchClasses.length ? 'N.C.' : 'rest');

    const segment: ChordTimelineSegment = {
      startQuarters: start,
      endQuarters: end,
      startSeconds: score.timeMap.quartersToSeconds(Rational.from(start)),
      endSeconds: score.timeMap.quartersToSeconds(Rational.from(end)),
      notes,
      pitchClasses,
      chord,
      root: detected?.root,
      quality: detected?.quality,
    };

    const previous = segments[segments.length - 1];
    if (mergeAdjacent && previous && previous.chord === segment.chord) {
      previous.endQuarters = segment.endQuarters;
      previous.endSeconds = segment.endSeconds;
      for (const note of notes) {
        if (!seenNotes.has(note)) {
          seenNotes.add(note);
          mergedNotes.push(note);
        }
      }
      previous.pitchClasses = [...new Set([...previous.pitchClasses, ...pitchClasses])].sort((a, b) => a - b);
    } else {
      mergedNotes = notes;
      seenNotes = new Set(notes);
      segments.push(segment);
    }
  }

  return segments;
}

/** Passing notes may take up this share of what sounds in a window. */
const PASSING_SHARE = 0.15;

/** Name what is left when the pitch classes that sound shortest are taken out, one by one. */
function nameWithoutPassing(notes: ReadonlyArray<Note>, count: number, start: number, end: number): ReturnType<typeof nameChord> {
  if (count <= 3) return undefined;
  const time = new Map<number, number>();
  let total = 0;
  for (const note of notes) {
    const sounding = Math.min(end, note.offsetQuarters.toFloat()) - Math.max(start, note.onsetQuarters.toFloat());
    const pc = pitchClass(noteMidi(note));
    time.set(pc, (time.get(pc) ?? 0) + sounding);
    total += sounding;
  }
  const shortestFirst = [...time].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  let left = notes;
  let passing = 0;
  for (const [pc, sounding] of shortestFirst.slice(0, -3)) {
    passing += sounding;
    if (passing > total * PASSING_SHARE) return undefined;
    left = left.filter((note) => pitchClass(noteMidi(note)) !== pc);
    const named = nameChord(left);
    if (named) return named;
  }
  return undefined;
}

function uniquePitchClasses(notes: ReadonlyArray<Note>): number[] {
  return [...new Set(notes.map((note) => pitchClass(noteMidi(note))))].sort((a, b) => a - b);
}

/**
 * Name a chord with `identifyChord` and parse root/quality back out with
 * Tonal. Returns undefined when no chord is recognised (the pitch-class-list
 * fallback contains a space and is not a parsable symbol).
 */
function nameChord(notes: ReadonlyArray<Note>): {name: string; root: string; quality: string} | undefined {
  const name = identifyChord(notes);
  if (!name || name.includes(' ')) return undefined;
  const parsed = parseChordSymbol(name);
  if (!parsed.tonic) return undefined;
  return {
    name,
    root: parsed.tonic,
    quality: parsed.type || parsed.quality,
  };
}
