// What an analysis job finds, as data and as messages (DEC-144): its kinds,
// its result by kind, and the messages a result and its items are sent as.
// Stateless, so the API's (DEC-172); `AnalysisJob` in Headless sends them.

import {floatAtom, intAtom, message, symbolAtom, type Message} from '@webmusic/kernel/module';
import type {NoteOnset} from './note-onsets';

/** What a job analyzes. */
export type AnalysisKind = 'tempo' | 'onsets' | 'notes' | 'key' | 'loudness';
export const ANALYSIS_KINDS: readonly AnalysisKind[] = Object.freeze(['tempo', 'onsets', 'notes', 'key', 'loudness']);

/** A job's whole result, by kind. */
export type AnalysisResult =
  | {readonly kind: 'tempo'; readonly bpm: number; readonly confidence: number; readonly beats: readonly number[]; readonly downbeats?: readonly number[]}
  /** Each onset's time in seconds and, in the same order, its strength: the height of its rise against the largest, 0 to 1. */
  | {readonly kind: 'onsets'; readonly onsets: readonly number[]; readonly strengths: readonly number[]}
  /** The onsets of a pitched recording's notes, each with its strength and the note most likely beginning (`detectNoteOnsets`). */
  | {readonly kind: 'notes'; readonly notes: readonly NoteOnset[]}
  | {readonly kind: 'key'; readonly tonic: string; readonly mode: 'major' | 'minor'; readonly confidence: number}
  | {readonly kind: 'loudness'; readonly integratedLufs: number; readonly truePeakDb: number; readonly rms: number};

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The message a result is sent as. */
export function analysisMessage(result: AnalysisResult, time?: number): Message {
  switch (result.kind) {
    case 'tempo': return message('tempo', [floatAtom(round(result.bpm)), floatAtom(round(result.confidence)), intAtom(result.beats.length)], time);
    case 'onsets': return message('onsets', [intAtom(result.onsets.length)], time);
    case 'notes': return message('notes', [intAtom(result.notes.length)], time);
    case 'key': return message('key', [symbolAtom(result.tonic), symbolAtom(result.mode), floatAtom(round(result.confidence))], time);
    case 'loudness': return message('loudness', [floatAtom(round(result.integratedLufs, 1)), floatAtom(round(result.truePeakDb, 1))], time);
  }
}

/**
 * What a result found, one message an item, in time order: `beat <seconds>`
 * for each beat of a tempo, `onset <seconds> <strength>` for each onset,
 * `note <seconds> <midi> <strength>` for each note's onset. A key or a
 * loudness is one finding, said by its result alone.
 */
export function analysisItems(result: AnalysisResult, time?: number): Message[] {
  if (result.kind === 'tempo') return result.beats.map(beat => message('beat', [floatAtom(round(beat, 3))], time));
  if (result.kind === 'onsets') return result.onsets.map((onset, index) => message('onset', [floatAtom(round(onset, 3)), floatAtom(round(result.strengths[index] ?? 1))], time));
  if (result.kind === 'notes') return result.notes.map(note => message('note', [floatAtom(round(note.seconds, 3)), intAtom(note.midi), floatAtom(round(note.strength))], time));
  return [];
}
