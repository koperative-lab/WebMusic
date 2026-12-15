// What an analysis job finds, as data and as messages (DEC-144): its kinds,
// its result by kind, and the messages a result and its items are sent as.
// Stateless, so the API's (DEC-172); `AnalysisJob` in Headless sends them.

import {floatAtom, intAtom, message, symbolAtom, type Message} from '@webmusic/kernel/module';
import type {AudioAnalysisTask, AudioAnalysisResult} from './types';
import type {NoteOnset} from './note-onsets';

/** What a job analyzes. */
export type AnalysisKind = AudioAnalysisTask;
export const ANALYSIS_KINDS: readonly AnalysisKind[] = Object.freeze(['tempo', 'onsets', 'notes', 'key', 'loudness', 'peaks', 'pitch', 'spectrogram', 'features', 'drums', 'downbeats', 'chords', 'sections', 'stereo', 'bands', 'parts']);

/** A job's whole result, by kind. */
export type AnalysisResult =
  | {readonly kind: Exclude<AnalysisKind, 'tempo' | 'onsets' | 'notes' | 'key' | 'loudness'>; readonly report: AudioAnalysisResult}
  | {readonly kind: 'tempo'; readonly bpm: number; readonly confidence: number; readonly beats: readonly number[]; readonly downbeats?: readonly number[]}
  /** Each onset's time in seconds and, in the same order, its strength: the height of its rise against the largest, 0 to 1. */
  | {readonly kind: 'onsets'; readonly onsets: readonly number[]; readonly strengths: readonly number[]}
  /** The onsets of a pitched recording's notes, each with its strength and the note most likely beginning (`detectNoteOnsets`). */
  | {readonly kind: 'notes'; readonly notes: readonly NoteOnset[]}
  | {readonly kind: 'key'; readonly tonic: string; readonly mode: 'major' | 'minor'; readonly confidence: number}
  | {readonly kind: 'loudness'; readonly integratedLufs: number; readonly truePeakDb: number; readonly rms: number};

const level = (db: number) => floatAtom(Number.isFinite(db) ? round(db, 1) : -120);
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The message a result is sent as. */
export function analysisMessage(result: AnalysisResult, time?: number): Message {
  switch (result.kind) {
    case 'peaks': return message('peaks', [intAtom(result.report.peaks.levels.length), intAtom(result.report.peaks.channels)], time);
    case 'drums': return message('drums', [intAtom(result.report.drums!.length)], time);
    case 'downbeats': return message('downbeats', [intAtom(result.report.downbeats!.grid.downbeats?.length ?? 0)], time);
    case 'chords': return message('chords', [intAtom(result.report.chords!.length)], time);
    case 'sections': return message('sections', [intAtom(result.report.sections!.sections.length)], time);
    case 'pitch': return message('pitch', [intAtom(result.report.pitchTrack!.times.length)], time);
    case 'stereo': return message('stereo', [intAtom(result.report.stereo!.times.length)], time);
    case 'features': return message('features', [intAtom(result.report.features!.times.length), intAtom(result.report.features!.featureNames.length)], time);
    case 'spectrogram': return message('spectrogram', [intAtom(result.report.spectrogram!.times.length), intAtom(result.report.spectrogram!.binsPerFrame)], time);
    case 'bands': return message('bands', [intAtom(result.report.bands!.frames), intAtom(result.report.bands!.bands.length)], time);
    case 'parts': return message('parts', [intAtom(result.report.parts!.frames), intAtom(result.report.parts!.parts.length)], time);
    case 'tempo': return message('tempo', [floatAtom(round(result.bpm)), floatAtom(round(result.confidence)), intAtom(result.beats.length)], time);
    case 'onsets': return message('onsets', [intAtom(result.onsets.length)], time);
    case 'notes': return message('notes', [intAtom(result.notes.length)], time);
    case 'key': return message('key', [symbolAtom(result.tonic), symbolAtom(result.mode), floatAtom(round(result.confidence))], time);
    case 'loudness': return message('loudness', [level(result.integratedLufs), level(result.truePeakDb)], time);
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
  if (result.kind === 'drums') return result.report.drums!.map(hit => message('drum', [floatAtom(round(hit.seconds, 3)), symbolAtom(hit.kind), floatAtom(round(hit.strength))], time));
  if (result.kind === 'downbeats') return (result.report.downbeats!.grid.downbeats ?? []).map(at => message('downbeat', [floatAtom(round(at, 3))], time));
  if (result.kind === 'chords') return result.report.chords!.map(chord => message('chord', [floatAtom(round(chord.startSeconds, 3)), floatAtom(round(chord.endSeconds, 3)), symbolAtom(chord.name), floatAtom(round(chord.confidence))], time));
  if (result.kind === 'sections') return result.report.sections!.sections.map(section => message('section', [floatAtom(round(section.startSeconds, 3)), floatAtom(round(section.endSeconds, 3)), symbolAtom(section.role), floatAtom(round(section.energy))], time));
  return [];
}

/** @internal Query dense reports on demand. Each message starts with the
 * source frame's position. Its logical delivery time is on the graph clock. */
export function analysisFrame(result: AnalysisResult, seconds: number, time: number): Message | undefined {
  if (!('report' in result) || !Number.isFinite(seconds)) return undefined;
  const {kind, report} = result;
  const send = (at: number, values: ArrayLike<number>) => message(kind, [
    floatAtom(round(at, 6)), ...Array.from(values, value => floatAtom(Number.isFinite(value) ? value : 0)),
  ], time);
  if (kind === 'peaks') {
    const {levels, channels, sampleRate} = report.peaks;
    const finest = levels[0];
    if (!finest?.data.length) return undefined;
    const width = channels * 2;
    const index = Math.min(finest.data.length / width - 1, Math.max(0, Math.floor(seconds * sampleRate / finest.samplesPerPeak)));
    const values = finest.data.subarray(index * width, (index + 1) * width);
    return send(index * finest.samplesPerPeak / sampleRate, Array.from(values, n => n / 128));
  }
  if (kind === 'drums' || kind === 'downbeats' || kind === 'chords' || kind === 'sections') return undefined;
  const times = (kind === 'pitch' ? report.pitchTrack : report[kind])?.times;
  if (!times?.length) return undefined;
  let i = 0, end = times.length;
  while (i + 1 < end) {
    const pivot = Math.floor((i + end) / 2);
    if (times[pivot] <= seconds) i = pivot;
    else end = pivot;
  }
  const slice = (values: Float32Array, width: number) => values.subarray(i * width, (i + 1) * width);
  switch (kind) {
    case 'stereo': return send(times[i], [report.stereo!.correlation[i], report.stereo!.width[i], report.stereo!.balance[i]]);
    case 'pitch': return send(times[i], [report.pitchTrack!.frequencies[i], report.pitchTrack!.confidences[i]]);
    case 'parts': return send(times[i], slice(report.parts!.activity, report.parts!.parts.length));
    case 'bands': return send(times[i], slice(report.bands!.levels, report.bands!.bands.length));
    case 'spectrogram': return send(times[i], slice(report.spectrogram!.magnitudes, report.spectrogram!.binsPerFrame));
    case 'features': return send(times[i], report.features!.featureNames.flatMap(name => {
      const value = report.features!.features[name][i];
      return typeof value === 'number' ? [value] : Array.from(value);
    }));
  }
}
