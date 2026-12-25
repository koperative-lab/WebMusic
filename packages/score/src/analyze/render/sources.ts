// ============================================================================
// What each Analyze display reads (DEC-173): a source made from a few options
// and memoised on the state's `revision`. <score-chord>, <score-interval>,
// <score-scale> and <score-rhythm> make theirs from their attributes; a page
// that draws a display itself makes one from the same options.
//
// Options are a value or a function read on demand, so a source can follow
// settings that change; bump the state's `revision` when they do, as the
// elements do when an attribute changes. A setting a source cannot use is
// reported, never thrown, and the display draws nothing for it.
// ============================================================================

import type {BeatGroups, IntervalPitchMode, Key, ScaleKind, ScoreChordGrouping, SpellingPreference} from '../core';
import {analyzeIntervals, inspectScoreRhythm} from '../core';
import {PitchTimeline, timedPitches} from '../core/display-timeline';
import {ChordTimeline, readHeld, type ChordReading, type ChordSource} from './chord-model';
import {IntervalTimeline, type IntervalSource} from './interval-displays';
import {RhythmTimeline, type RhythmSource} from './rhythm-displays';
import {scaleReference, type ScaleReference, type ScaleSource} from './scale-displays';
import type {DisplayState} from './types';

/** A setting given as a value or read from a function each time it is needed. */
export type SourceOptions<T> = T | (() => T);

/** Where a source reports a setting it cannot use. */
export type SourceReport = (message: string) => void;

/** What `createChordSource` reads and how it names the chord. */
export interface ChordSourceOptions {
  /** `score` names the chord under the playhead, `live` the notes held. Default `score`. */
  mode?: 'score' | 'live';
  /** Collect a beat's pitches, or inspect exact simultaneous spans. Default `beat`. */
  grouping?: ScoreChordGrouping;
  beatGroups?: BeatGroups;
  /** A chosen key: it adds Roman degrees and is never inferred. */
  key?: Key;
  /** How held MIDI notes are spelled; a score keeps its own spelling. Default `auto`. */
  spelling?: SpellingPreference;
  /** Written notation or concert pitch in score mode. Default `written`. */
  pitchMode?: IntervalPitchMode;
}

/** Which intervals of a score `createIntervalSource` reads. */
export interface IntervalSourceOptions {
  /** Melodic moves within a voice, harmonic pairs that sound together, or both. Default `melodic`. */
  kind?: 'melodic' | 'harmonic' | 'both';
  /** Restrict to one part or voice; otherwise the whole score. */
  part?: string;
  voice?: string;
  /** Written notation or concert pitch. Default `written`. */
  pitchMode?: IntervalPitchMode;
}

/** The reference scale `createScaleSource` compares with, and the notes it reads. */
export interface ScaleSourceOptions {
  /** The reference tonic without octave, such as `E` or `Bb`. Without one no scale is drawn. */
  tonic?: string;
  /** The reference scale. Default `major`. */
  scale?: ScaleKind;
  part?: string;
  voice?: string;
  /** Written notation or concert pitch. Default `written`. */
  pitchMode?: IntervalPitchMode;
}

/** Which part `createRhythmSource` reads, and how its beats group and divide. */
export interface RhythmSourceOptions {
  part?: string;
  /** How a measure's beats group, such as `3+3+2`; otherwise the meter's. */
  beatGroups?: BeatGroups;
  /** Equal divisions drawn inside each beat, 1 to 4. Default 2. */
  subdivision?: 1 | 2 | 3 | 4;
}

function read<T extends object>(options: SourceOptions<T>): T {
  return typeof options === 'function' ? (options as () => T)() : options;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The chord source the four chord displays read: the score's chord spans, or the notes held. */
export function createChordSource(options: SourceOptions<ChordSourceOptions> = {}, report?: SourceReport): ChordSource {
  let timeline: {revision: number; value?: ChordTimeline} | undefined;
  let held: {signature: string; value: ChordReading} | undefined;
  return {
    get live() { return read(options).mode === 'live'; },
    get key() { return read(options).key; },
    timeline(state: DisplayState): ChordTimeline | undefined {
      if (!state.score) return undefined;
      if (timeline?.revision === state.revision) return timeline.value;
      const settings = read(options);
      try {
        const value = new ChordTimeline(state.score, {
          grouping: settings.grouping ?? 'beat',
          beatGroups: settings.beatGroups,
          key: settings.key,
          pitchMode: settings.pitchMode ?? 'written',
          spelling: settings.spelling ?? 'auto',
        });
        timeline = {revision: state.revision, value};
        return value;
      } catch (error) {
        report?.(messageOf(error));
        timeline = {revision: state.revision};
        return undefined;
      }
    },
    held(state: DisplayState): ChordReading {
      const {key, spelling = 'auto'} = read(options);
      const signature = `${state.sounding.join(',')}|${key ? `${key.tonic} ${key.mode}` : ''}|${spelling}`;
      if (held?.signature !== signature) held = {signature, value: readHeld(state.sounding, key, spelling)};
      return held.value;
    },
  };
}

/** The interval source the three interval displays read: the score's spelled intervals. */
export function createIntervalSource(options: SourceOptions<IntervalSourceOptions> = {}, report?: SourceReport): IntervalSource {
  let timeline: {revision: number; value?: IntervalTimeline} | undefined;
  return {
    get kind() { return read(options).kind ?? 'melodic'; },
    timeline(state: DisplayState): IntervalTimeline | undefined {
      const score = state.score;
      if (!score) return undefined;
      if (timeline?.revision !== state.revision) {
        const {part: partId, voice: voiceId, pitchMode = 'written'} = read(options);
        try {
          const selection = partId || voiceId ? {partId, voiceId} : {fromQuarters: 0, toQuarters: score.durationQuarters.toFloat()};
          timeline = {revision: state.revision, value: new IntervalTimeline(analyzeIntervals(score, selection, {pitchMode}).intervals)};
        } catch (error) {
          report?.(messageOf(error));
          timeline = {revision: state.revision};
        }
      }
      return timeline.value;
    },
  };
}

/** The scale source the three scale displays read: the score's timed pitches and a chosen reference. */
export function createScaleSource(options: SourceOptions<ScaleSourceOptions> = {}, report?: SourceReport): ScaleSource {
  let timeline: {revision: number; value?: PitchTimeline} | undefined;
  let reference: {signature: string; value?: ScaleReference} | undefined;
  return {
    timeline(state: DisplayState): PitchTimeline | undefined {
      if (!state.score) return undefined;
      if (timeline?.revision !== state.revision) {
        const {part: partId, voice: voiceId, pitchMode = 'written'} = read(options);
        try {
          timeline = {revision: state.revision, value: new PitchTimeline(timedPitches(state.score, {pitchMode, partId: partId || undefined, voiceId: voiceId || undefined}))};
        } catch (error) {
          report?.(messageOf(error));
          timeline = {revision: state.revision};
        }
      }
      return timeline.value;
    },
    reference(): ScaleReference | undefined {
      const settings = read(options);
      const tonic = settings.tonic?.trim();
      const scale = settings.scale ?? 'major';
      const signature = `${tonic ?? ''}|${scale}`;
      if (reference?.signature !== signature) {
        let value: ScaleReference | undefined;
        if (tonic) {
          try {
            value = scaleReference(tonic, scale);
          } catch {
            report?.(`tonic="${tonic}" is not a pitch name without octave (C, F#, Bb) — no scale drawn.`);
          }
        }
        reference = {signature, value};
      }
      return reference.value;
    },
  };
}

/** The rhythm source the three rhythm displays read: where the score's written attacks fall against its beats. */
export function createRhythmSource(options: SourceOptions<RhythmSourceOptions> = {}, report?: SourceReport): RhythmSource {
  let timeline: {revision: number; value?: RhythmTimeline} | undefined;
  return {
    timeline(state: DisplayState): RhythmTimeline | undefined {
      if (!state.score) return undefined;
      if (timeline?.revision !== state.revision) {
        const {part: partId, beatGroups, subdivision = 2} = read(options);
        try {
          timeline = {revision: state.revision, value: new RhythmTimeline(inspectScoreRhythm(state.score, {
            beatUnit: 'meter', beatGroups, subdivision, partId: partId || undefined}))};
        } catch (error) {
          report?.(messageOf(error));
          timeline = {revision: state.revision};
        }
      }
      return timeline.value;
    },
  };
}
