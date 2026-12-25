// What an analysis job finds, as data and as messages (DEC-144): its kinds,
// its result by kind, and the messages a result and its items are sent as.
// Stateless, so the API's (DEC-172); `AnalysisJob` in Headless sends them.

import {floatAtom, intAtom, message, symbolAtom, type Message} from '@webmusic/kernel/module';
import type {AudioAnalysisTask, AudioAnalysisResult} from './types';
import type {NoteOnset} from './note-onsets';
import {hasBeat, isFound} from './found';

/** What a job analyzes. */
export type AnalysisKind = AudioAnalysisTask;
/** Every analysis a clip can be given, by the name a session’s tasks and `AnalysisJob` know it under. */
export const ANALYSIS_KINDS: readonly AnalysisKind[] = Object.freeze(['tempo', 'onsets', 'notes', 'key', 'loudness', 'peaks', 'pitch', 'spectrogram', 'features', 'drums', 'downbeats', 'chords', 'sections', 'stereo', 'bands', 'parts']);

/** A job's whole result, by kind. */
export type AnalysisResult =
  | {readonly kind: Exclude<AnalysisKind, 'tempo' | 'onsets' | 'notes' | 'key' | 'loudness'>; readonly report: AudioAnalysisResult}
  /** The beats of a recording. One without a pulse has none: `bpm` and `confidence` are 0. Below a confidence of 0.3 they may be chance, and no message sends them. */
  | {readonly kind: 'tempo'; readonly bpm: number; readonly confidence: number; readonly beats: readonly number[]; readonly downbeats?: readonly number[]}
  /** Each onset's time in seconds and, in the same order, its strength: the height of its rise against the largest, 0 to 1. */
  | {readonly kind: 'onsets'; readonly onsets: readonly number[]; readonly strengths: readonly number[]}
  /** The onsets of a pitched recording's notes, each with its strength and the note most likely beginning (`detectNoteOnsets`). */
  | {readonly kind: 'notes'; readonly notes: readonly NoteOnset[]}
  /** The most likely key; a guess that found nothing, in silence or noise, when `confidence` is 0. */
  | {readonly kind: 'key'; readonly tonic: string; readonly mode: 'major' | 'minor'; readonly confidence: number}
  | {readonly kind: 'loudness'; readonly integratedLufs: number; readonly truePeakDb: number; readonly rms: number};

const level = (db: number) => floatAtom(Number.isFinite(db) ? round(db, 1) : -120);
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The message a result is sent as. What was not found is said with zeros, or `none` for a key; a tempo keeps its confidence. */
export function analysisMessage(result: AnalysisResult, time?: number): Message {
  switch (result.kind) {
    case 'peaks': return message('peaks', [intAtom(result.report.peaks.levels.length), intAtom(result.report.peaks.channels)], time);
    case 'drums': return message('drums', [intAtom(result.report.drums!.length)], time);
    case 'downbeats': return message('downbeats', [intAtom(downbeatsOf(result.report).length), floatAtom(round(result.report.downbeats!.confidence))], time);
    case 'chords': return message('chords', [intAtom(result.report.chords!.length)], time);
    case 'sections': return message('sections', [intAtom(result.report.sections!.sections.length)], time);
    case 'pitch': return message('pitch', [intAtom(result.report.pitchTrack!.times.length)], time);
    case 'stereo': return message('stereo', [intAtom(result.report.stereo!.times.length)], time);
    case 'features': return message('features', [intAtom(result.report.features!.times.length), intAtom(result.report.features!.featureNames.length)], time);
    case 'spectrogram': return message('spectrogram', [intAtom(result.report.spectrogram!.times.length), intAtom(result.report.spectrogram!.binsPerFrame)], time);
    case 'bands': return message('bands', [intAtom(result.report.bands!.frames), intAtom(result.report.bands!.bands.length)], time);
    case 'parts': return message('parts', [intAtom(result.report.parts!.frames), intAtom(result.report.parts!.parts.length)], time);
    case 'tempo': {
      const found = hasBeat(result.confidence);
      return message('tempo', [floatAtom(found ? round(result.bpm) : 0), floatAtom(round(result.confidence)), intAtom(found ? result.beats.length : 0)], time);
    }
    case 'onsets': return message('onsets', [intAtom(result.onsets.length)], time);
    case 'notes': return message('notes', [intAtom(result.notes.length)], time);
    case 'key': return !isFound(result.confidence) ? message('key', [symbolAtom('none')], time) : message('key', [symbolAtom(result.tonic), symbolAtom(result.mode), floatAtom(round(result.confidence))], time);
    case 'loudness': return message('loudness', [level(result.integratedLufs), level(result.truePeakDb)], time);
  }
}

/** The bar starts of a report, when its bars were found. */
function downbeatsOf({downbeats}: AudioAnalysisResult): readonly number[] {
  return downbeats && isFound(downbeats.confidence) ? downbeats.grid.downbeats ?? [] : [];
}

/**
 * What a result found, one message an item, in time order: `beat <seconds>`
 * for each beat of a tempo, `onset <seconds> <strength>` for each onset,
 * `note <seconds> <midi> <strength>` for each note's onset. A tempo below the
 * confidence of a beat, and bars without one, have no items. A key or a
 * loudness is one finding, said by its result alone.
 */
export function analysisItems(result: AnalysisResult, time?: number): Message[] {
  if (result.kind === 'tempo') return !hasBeat(result.confidence) ? [] : result.beats.map(beat => message('beat', [floatAtom(round(beat, 3))], time));
  if (result.kind === 'onsets') return result.onsets.map((onset, index) => message('onset', [floatAtom(round(onset, 3)), floatAtom(round(result.strengths[index] ?? 1))], time));
  if (result.kind === 'notes') return result.notes.map(note => message('note', [floatAtom(round(note.seconds, 3)), intAtom(note.midi), floatAtom(round(note.strength))], time));
  if (result.kind === 'drums') return result.report.drums!.map(hit => message('drum', [floatAtom(round(hit.seconds, 3)), symbolAtom(hit.kind), floatAtom(round(hit.strength))], time));
  if (result.kind === 'downbeats') return downbeatsOf(result.report).map(at => message('downbeat', [floatAtom(round(at, 3))], time));
  if (result.kind === 'chords') return result.report.chords!.map(chord => message('chord', [floatAtom(round(chord.startSeconds, 3)), floatAtom(round(chord.endSeconds, 3)), symbolAtom(chord.name), floatAtom(round(chord.confidence))], time));
  if (result.kind === 'sections') return result.report.sections!.sections.map(section => message('section', [floatAtom(round(section.startSeconds, 3)), floatAtom(round(section.endSeconds, 3)), symbolAtom(section.role), floatAtom(round(section.energy))], time));
  return [];
}

/** The shortest number that reads back as this Float32: what a message says of a time a host may send back. */
function shortest(value: number): number {
  for (let digits = 1; digits < 13; digits++) {
    const short = round(value, digits);
    if (Math.fround(short) === value) return short;
  }
  return value;
}

/** @internal Query dense reports on demand: the frame at or before `seconds`.
 * Each message starts with the frame's position, which asked again gives the
 * same frame. Its logical delivery time is on the graph clock. */
export function analysisFrame(result: AnalysisResult, seconds: number, time: number): Message | undefined {
  if (!('report' in result) || !Number.isFinite(seconds)) return undefined;
  const {kind, report} = result;
  // Reports keep their frame times in Float32, 0.3 as 0.300000012, so a
  // request is compared as one too: as a double it would miss that frame.
  const asked = Math.fround(seconds);
  const send = (count: number, secondsAt: (index: number) => number, valuesAt: (index: number) => ArrayLike<number>) => {
    if (!count) return undefined;
    let i = 0, end = count;
    while (i + 1 < end) {
      const pivot = Math.floor((i + end) / 2);
      if (secondsAt(pivot) <= asked) i = pivot;
      else end = pivot;
    }
    return message(kind, [
      floatAtom(shortest(secondsAt(i))), ...Array.from(valuesAt(i), value => floatAtom(Number.isFinite(value) ? value : 0)),
    ], time);
  };
  const sendRows = (times: Float32Array, values: Float32Array, width: number) =>
    send(times.length, i => times[i], i => values.subarray(i * width, (i + 1) * width));
  switch (kind) {
    case 'peaks': {
      const {levels: [finest], channels, sampleRate} = report.peaks;
      if (!finest) return undefined;
      const {data, samplesPerPeak} = finest, width = channels * 2;
      return send(data.length / width, i => Math.fround(i * samplesPerPeak / sampleRate),
        i => Array.from(data.subarray(i * width, (i + 1) * width), value => value / 128));
    }
    case 'stereo': {
      const {times, correlation, width, balance} = report.stereo!;
      return send(times.length, i => times[i], i => [correlation[i], width[i], balance[i]]);
    }
    case 'pitch': {
      const {times, frequencies, confidences} = report.pitchTrack!;
      return send(times.length, i => times[i], i => [frequencies[i], confidences[i]]);
    }
    case 'features': {
      const {times, featureNames, features} = report.features!;
      return send(times.length, i => times[i], i => featureNames.flatMap(name => {
        const value = features[name][i];
        return typeof value === 'number' ? [value] : Array.from(value);
      }));
    }
    case 'parts': return sendRows(report.parts!.times, report.parts!.activity, report.parts!.parts.length);
    case 'bands': return sendRows(report.bands!.times, report.bands!.levels, report.bands!.bands.length);
    case 'spectrogram': return sendRows(report.spectrogram!.times, report.spectrogram!.magnitudes, report.spectrogram!.binsPerFrame);
    default: return undefined; // Drums, downbeats, chords and sections have sent every item.
  }
}
