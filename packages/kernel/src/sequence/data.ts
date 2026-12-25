// Sequence data (DEC-095): timed events on tracks, as plain immutable JSON.
// A sequence says when things happen, not what plays them: a clip of notes,
// a lane of messages, a list of marks or parameter values are all tracks of
// events. Pure functions only; nothing here owns a clock or a resource.

import type {JsonValue} from '../module/message';
import {tickSeconds, type MusicalTempo} from '../transport';

/** The `schema` of a saved sequence. */
export const SEQUENCE_SCHEMA = 'webmusic.sequence';
/** The `version` of a saved sequence this Kernel writes and reads. */
export const SEQUENCE_VERSION = 1;

/** The axis event times are written on: musical ticks (480 per quarter note) or seconds. */
export type SequenceUnit = 'ticks' | 'seconds';

/** One event on a track: its ID, its start and length on the sequence's axis, and its value. */
export interface SequenceEvent {
  /** Unique within its track. */
  readonly id: string;
  /** Start, on the sequence's axis; finite and not negative. */
  readonly time: number;
  /** Length on the same axis; omitted for an instant. */
  readonly duration?: number;
  /** What the event carries. The track's `kind` says how to read it. */
  readonly value: JsonValue;
}

/** One track of a sequence: its ID, the kind its events' values are read as, and its events in time order. */
export interface SequenceTrack {
  /** Unique within its sequence. */
  readonly id: string;
  /**
   * How the events' values are read. `note` and `message` are understood by
   * the Kernel's sinks; any other kind is the application's own.
   */
  readonly kind: string;
  readonly label?: string;
  /** A muted track is kept and edited but not played. */
  readonly muted?: boolean;
  /** Ordered by time, then by ID. */
  readonly events: readonly SequenceEvent[];
}

/**
 * Timed events on tracks (DEC-095): the schema and version, the time unit, the
 * length a loop wraps at, and the tracks.
 */
export interface Sequence {
  readonly schema: typeof SEQUENCE_SCHEMA;
  readonly version: typeof SEQUENCE_VERSION;
  readonly unit: SequenceUnit;
  /** Where the sequence ends and a loop wraps; the end of its last event when omitted. */
  readonly length?: number;
  readonly tracks: readonly SequenceTrack[];
}

/** A note track's value: a MIDI pitch and a velocity from 0 to 1. A bare number is a pitch. */
export interface SequenceNote { readonly pitch: number; readonly velocity?: number }

/** An event before it has an ID; {@link insertEvents} gives it one. */
export type SequenceEventInit = Omit<SequenceEvent, 'id'> & {readonly id?: string};
/** A track as `createSequence` takes it: its events may be left out. */
export type SequenceTrackInit = Omit<SequenceTrack, 'events'> & {readonly events?: readonly SequenceEventInit[]};
/** What `createSequence` takes: the unit, the length and the tracks, each with a default. */
export interface SequenceInit {
  readonly unit?: SequenceUnit;
  readonly length?: number;
  readonly tracks?: readonly SequenceTrackInit[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function identifier(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) throw new TypeError(`${what} must be a nonempty trimmed string.`);
  return value;
}

function span(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new RangeError(`${what} must be a finite number that is not negative.`);
  return value;
}

function json(value: unknown, what: string, depth = 0): JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError(`${what} must hold finite numbers.`);
    return value;
  }
  if (depth > 32) throw new RangeError(`${what} is nested too deeply.`);
  if (Array.isArray(value)) return Object.freeze(value.map(item => json(item, what, depth + 1)));
  if (isObject(value)) {
    const copy: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(value)) if (item !== undefined) copy[key] = json(item, what, depth + 1);
    return Object.freeze(copy);
  }
  throw new TypeError(`${what} must be JSON.`);
}

const byTime = (a: SequenceEvent, b: SequenceEvent) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function event(input: unknown, where: string): SequenceEvent {
  if (!isObject(input)) throw new TypeError(`${where} must be an object.`);
  const id = identifier(input.id, `${where} ID`);
  const time = span(input.time, `${where} time`);
  const value = json(input.value === undefined ? null : input.value, `${where} value`);
  return Object.freeze(input.duration === undefined ? {id, time, value} : {id, time, duration: span(input.duration, `${where} duration`), value});
}

function track(input: unknown, where: string): SequenceTrack {
  if (!isObject(input)) throw new TypeError(`${where} must be an object.`);
  const id = identifier(input.id, `${where} ID`);
  const kind = identifier(input.kind, `${where} kind`);
  if (input.label !== undefined && typeof input.label !== 'string') throw new TypeError(`${where} label must be text.`);
  if (input.muted !== undefined && typeof input.muted !== 'boolean') throw new TypeError(`${where} muted must be true or false.`);
  if (input.events !== undefined && !Array.isArray(input.events)) throw new TypeError(`${where} events must be a list.`);
  const events = ((input.events as unknown[] | undefined) ?? []).map((item, index) => event(item, `${where} event ${index}`));
  const seen = new Set<string>();
  for (const item of events) {
    if (seen.has(item.id)) throw new Error(`${where} has two events with the ID ${item.id}.`);
    seen.add(item.id);
  }
  return Object.freeze({
    id, kind,
    ...(input.label === undefined ? {} : {label: input.label as string}),
    ...(input.muted ? {muted: true} : {}),
    events: Object.freeze(events.sort(byTime)),
  });
}

/**
 * Read a sequence from untrusted JSON: validate it, order its events and
 * freeze the result. Throws a readable TypeError, RangeError or Error and
 * never returns a partly valid sequence.
 */
export function parseSequence(input: unknown): Sequence {
  if (!isObject(input)) throw new TypeError('A sequence must be an object.');
  if (input.schema !== SEQUENCE_SCHEMA) throw new TypeError(`A sequence's schema must be ${SEQUENCE_SCHEMA}.`);
  if (input.version !== SEQUENCE_VERSION) throw new RangeError(`Sequence version ${String(input.version)} is not supported; this build reads version ${SEQUENCE_VERSION}.`);
  if (input.unit !== 'ticks' && input.unit !== 'seconds') throw new TypeError('A sequence\'s unit must be ticks or seconds.');
  if (!Array.isArray(input.tracks)) throw new TypeError('A sequence\'s tracks must be a list.');
  const tracks = input.tracks.map((item, index) => track(item, `Track ${index}`));
  const seen = new Set<string>();
  for (const item of tracks) {
    if (seen.has(item.id)) throw new Error(`A sequence has two tracks with the ID ${item.id}.`);
    seen.add(item.id);
  }
  return Object.freeze({
    schema: SEQUENCE_SCHEMA, version: SEQUENCE_VERSION, unit: input.unit,
    ...(input.length === undefined ? {} : {length: span(input.length, 'A sequence\'s length')}),
    tracks: Object.freeze(tracks),
  });
}

/** An ID counted past this may be one that is not a number of its own any more, and no count comes past that. */
const HIGHEST_ID = 1e15;

/** Events without an ID get `e1`, `e2`… above the highest such ID already used. */
function withIds(existing: readonly SequenceEvent[], added: readonly SequenceEventInit[]): unknown[] {
  let next = 0;
  const used = new Set<string>();
  const note = (id: string) => {
    used.add(id);
    const count = Number(/^e(\d+)$/.exec(id)?.[1] ?? 0);
    if (count < HIGHEST_ID) next = Math.max(next, count);
  };
  for (const item of existing) note(item.id);
  for (const item of added) if (item.id !== undefined) note(item.id);
  return added.map(item => {
    if (item.id !== undefined) return item;
    let id: string;
    do { id = `e${++next}`; } while (used.has(id));
    used.add(id);
    return {...item, id};
  });
}

/** A new sequence, in ticks unless `unit` says seconds. */
export function createSequence(init: SequenceInit = {}): Sequence {
  return parseSequence({
    schema: SEQUENCE_SCHEMA, version: SEQUENCE_VERSION, unit: init.unit ?? 'ticks',
    ...(init.length === undefined ? {} : {length: init.length}),
    tracks: (init.tracks ?? []).map(item => ({...item, events: withIds([], item.events ?? [])})),
  });
}

function trackOf(sequence: Sequence, trackId: string): SequenceTrack {
  const found = sequence.tracks.find(item => item.id === trackId);
  if (!found) throw new Error(`The sequence has no track ${trackId}.`);
  return found;
}

function replaceTrack(sequence: Sequence, trackId: string, change: (track: SequenceTrack) => unknown): Sequence {
  trackOf(sequence, trackId);
  return parseSequence({...sequence, tracks: sequence.tracks.map(item => item.id === trackId ? change(item) : item)});
}

/** Add a track at `index`, or at the end. */
export function addTrack(sequence: Sequence, init: SequenceTrackInit, index = sequence.tracks.length): Sequence {
  const tracks: unknown[] = [...sequence.tracks];
  tracks.splice(Math.max(0, Math.min(tracks.length, Math.trunc(index))), 0, {...init, events: withIds([], init.events ?? [])});
  return parseSequence({...sequence, tracks});
}

/** The sequence without the track `trackId`. Throws when it has no such track. */
export function removeTrack(sequence: Sequence, trackId: string): Sequence {
  trackOf(sequence, trackId);
  return parseSequence({...sequence, tracks: sequence.tracks.filter(item => item.id !== trackId)});
}

/** Change a track's label, kind or muted state; its ID and events stay. */
export function updateTrack(sequence: Sequence, trackId: string, change: Partial<Pick<SequenceTrack, 'kind' | 'label' | 'muted'>>): Sequence {
  return replaceTrack(sequence, trackId, item => ({...item, ...change}));
}

/** Add events to a track. An event without an ID is given the next free `e<n>`. */
export function insertEvents(sequence: Sequence, trackId: string, events: readonly SequenceEventInit[]): Sequence {
  return replaceTrack(sequence, trackId, item => ({...item, events: [...item.events, ...withIds(item.events, events)]}));
}

/** Remove the named events; IDs the track does not hold are ignored. */
export function removeEvents(sequence: Sequence, trackId: string, ids: Iterable<string>): Sequence {
  const gone = new Set(ids);
  return replaceTrack(sequence, trackId, item => ({...item, events: item.events.filter(entry => !gone.has(entry.id))}));
}

/** Rewrite the named events (every event when `ids` is omitted); the ID of each is kept. */
export function updateEvents(
  sequence: Sequence, trackId: string, ids: Iterable<string> | undefined,
  change: Partial<Omit<SequenceEvent, 'id'>> | ((event: SequenceEvent) => Partial<Omit<SequenceEvent, 'id'>>),
): Sequence {
  const chosen = ids === undefined ? undefined : new Set(ids);
  return replaceTrack(sequence, trackId, item => ({...item, events: item.events.map(entry => {
    if (chosen && !chosen.has(entry.id)) return entry;
    return {...entry, ...(typeof change === 'function' ? change(entry) : change), id: entry.id};
  })}));
}

/** Move the named events by `delta`; an event never starts before 0. */
export function shiftEvents(sequence: Sequence, trackId: string, ids: Iterable<string> | undefined, delta: number): Sequence {
  if (!Number.isFinite(delta)) throw new RangeError('A shift must be a finite number.');
  return updateEvents(sequence, trackId, ids, entry => ({time: Math.max(0, entry.time + delta)}));
}

/** Options of `quantizeEvents`: how far each start moves toward the grid, and whether lengths are rounded too. */
export interface QuantizeOptions {
  /** How far each start moves toward the grid, 0 to 1. Default 1. */
  readonly strength?: number;
  /** Also round durations to the grid, never below one grid step. Default false. */
  readonly durations?: boolean;
}

/** Move the named events' starts toward the nearest multiple of `grid`. */
export function quantizeEvents(sequence: Sequence, trackId: string, ids: Iterable<string> | undefined, grid: number, options: QuantizeOptions = {}): Sequence {
  if (!(grid > 0) || !Number.isFinite(grid)) throw new RangeError('A quantize grid must be a positive number.');
  const strength = options.strength ?? 1;
  if (!(strength >= 0 && strength <= 1)) throw new RangeError('Quantize strength must be from 0 to 1.');
  return updateEvents(sequence, trackId, ids, entry => {
    const time = Math.max(0, entry.time + (Math.round(entry.time / grid) * grid - entry.time) * strength);
    return options.durations && entry.duration !== undefined ? {time, duration: Math.max(grid, Math.round(entry.duration / grid) * grid)} : {time};
  });
}

/** Set where the sequence ends, or let it end with its last event again. */
export function setSequenceLength(sequence: Sequence, length: number | undefined): Sequence {
  const {length: _previous, ...rest} = sequence;
  return parseSequence(length === undefined ? rest : {...rest, length});
}

/** Where a sequence ends: its `length`, or the end of its last event. */
export function sequenceEnd(sequence: Sequence): number {
  if (sequence.length !== undefined) return sequence.length;
  let end = 0;
  for (const item of sequence.tracks) for (const entry of item.events) end = Math.max(end, entry.time + (entry.duration ?? 0));
  return end;
}

/** Index of the first event at or after `time` (after it, when `inclusive` is false). */
export function eventIndexAt(events: readonly SequenceEvent[], time: number, inclusive = true): number {
  let low = 0, high = events.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const before = inclusive ? events[middle]!.time < time : events[middle]!.time <= time;
    if (before) low = middle + 1; else high = middle;
  }
  return low;
}

/** The events of a track that start in `[start, end)`. */
export function eventsBetween(track: SequenceTrack, start: number, end: number): readonly SequenceEvent[] {
  return track.events.slice(eventIndexAt(track.events, start), eventIndexAt(track.events, end));
}

/**
 * The part of a sequence in `[start, end)` as a sequence of its own: events
 * that start there, moved to begin at 0, with durations cut at the end.
 */
export function sliceSequence(sequence: Sequence, start: number, end: number): Sequence {
  if (!(end >= start) || !(start >= 0) || !Number.isFinite(end)) throw new RangeError('A slice needs 0 <= start <= end.');
  return parseSequence({
    ...sequence, length: end - start,
    tracks: sequence.tracks.map(item => ({...item, events: eventsBetween(item, start, end).map(entry => ({
      ...entry, time: entry.time - start,
      ...(entry.duration === undefined ? {} : {duration: Math.min(entry.duration, end - entry.time)}),
    }))})),
  });
}

/** A span of the sequence's axis in seconds; ticks follow `tempo`. */
export function sequenceSeconds(sequence: Pick<Sequence, 'unit'>, time: number, tempo: MusicalTempo): number {
  return sequence.unit === 'ticks' ? time * tickSeconds(tempo) : time;
}

/** Seconds as a span of the sequence's axis; ticks follow `tempo`. */
export function sequenceTime(sequence: Pick<Sequence, 'unit'>, seconds: number, tempo: MusicalTempo): number {
  return sequence.unit === 'ticks' ? seconds / tickSeconds(tempo) : seconds;
}

/** Read a note track's value: `{pitch, velocity}` or a bare pitch. Undefined when it is neither. */
export function sequenceNote(value: JsonValue): SequenceNote | undefined {
  if (typeof value === 'number') return value >= 0 && value <= 127 ? {pitch: value} : undefined;
  if (!isObject(value)) return undefined;
  const {pitch, velocity} = value as {pitch?: unknown; velocity?: unknown};
  if (typeof pitch !== 'number' || !(pitch >= 0 && pitch <= 127)) return undefined;
  if (velocity === undefined) return {pitch};
  return typeof velocity === 'number' && velocity >= 0 && velocity <= 1 ? {pitch, velocity} : undefined;
}
