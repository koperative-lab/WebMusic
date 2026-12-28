// Clip tracks (DEC-145): a sequence track of kind `clip` whose events are
// regions of something else — a named buffer or an asset with its offset,
// gain and fades, or a score with its range. A region is an event with a
// duration on a sequence in seconds; its value says what it plays from.
//
// What a region plays is a domain's: Audio plays buffer regions and Score
// plays score regions, each on the Session's anchor. The Kernel reads
// regions, finds those that sound at a position, and edits them: move,
// trim (keeping what is heard in place) and split.
//
// Pure: plain data in, plain data out.

import type {JsonValue} from '../module/message';
import {insertEvents, removeEvents, updateEvents, type Sequence, type SequenceEvent, type SequenceTrack} from './data';

/** The track kind whose events are regions. */
export const CLIP_TRACK = 'clip';

/** What a region plays from, and how. */
export interface ClipRegion {
  /** A named buffer, an asset by its ID, or a score by its ID. */
  readonly source: {readonly buffer: string} | {readonly asset: string} | {readonly score: string};
  /** Where in its source it starts, in seconds. Default 0. */
  readonly offset: number;
  /** 0–4, default 1. */
  readonly gain: number;
  /** Seconds of fade at each end. Default 0. */
  readonly fadeIn: number;
  readonly fadeOut: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const NAME = /^[\w.-]{1,128}$/;

/** A region's value read from untrusted data; undefined for one that is not a region. */
export function clipRegion(value: JsonValue): ClipRegion | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, JsonValue>;
  const from = item.source && typeof item.source === 'object' && !Array.isArray(item.source) ? item.source as Record<string, JsonValue> : undefined;
  const name = (key: string) => typeof from?.[key] === 'string' && NAME.test(from[key] as string) ? from[key] as string : undefined;
  const source = name('buffer') ? {buffer: name('buffer')!} : name('asset') ? {asset: name('asset')!} : name('score') ? {score: name('score')!} : undefined;
  if (!source) return undefined;
  const clamp = (key: string, low: number, high: number, fallback: number) => finite(item[key]) ? Math.max(low, Math.min(high, item[key] as number)) : fallback;
  return Object.freeze({source, offset: clamp('offset', 0, 1e6, 0), gain: clamp('gain', 0, 4, 1), fadeIn: clamp('fadeIn', 0, 60, 0), fadeOut: clamp('fadeOut', 0, 60, 0)});
}

/** A region's value as a sequence keeps it, leaving out what is at its default. */
export function clipRegionValue(region: ClipRegion): JsonValue {
  return {source: {...region.source}, ...(region.offset ? {offset: region.offset} : {}), ...(region.gain !== 1 ? {gain: region.gain} : {}),
    ...(region.fadeIn ? {fadeIn: region.fadeIn} : {}), ...(region.fadeOut ? {fadeOut: region.fadeOut} : {})};
}

/** One region of a clip track that sounds: its event, its value and where it is. */
export interface SoundingRegion {
  readonly track: SequenceTrack;
  readonly event: SequenceEvent;
  readonly region: ClipRegion;
  readonly start: number;
  readonly end: number;
}

/** The regions of unmuted clip tracks that sound anywhere in [from, to), in time order. */
export function regionsBetween(sequence: Sequence, from: number, to: number): SoundingRegion[] {
  const found: SoundingRegion[] = [];
  for (const track of sequence.tracks) {
    if (track.kind !== CLIP_TRACK || track.muted) continue;
    for (const event of track.events) {
      const end = event.time + (event.duration ?? 0);
      if (end <= from || event.time >= to) continue;
      const region = clipRegion(event.value);
      if (region) found.push({track, event, region, start: event.time, end});
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The sequence with a region moved to start at `start` (not before 0). */
export function moveRegion(sequence: Sequence, trackId: string, eventId: string, start: number): Sequence {
  return updateEvents(sequence, trackId, [eventId], () => ({time: Math.max(0, start)}));
}

/**
 * The sequence with a region trimmed to [start, end): moving its start moves
 * its offset with it, so what is heard stays where it was. A region is never
 * trimmed before its source's start or to nothing: a start behind the end
 * leaves its last moment.
 */
export function trimRegion(sequence: Sequence, trackId: string, eventId: string, start: number, end: number): Sequence {
  const event = sequence.tracks.find(track => track.id === trackId)?.events.find(item => item.id === eventId);
  const region = event ? clipRegion(event.value) : undefined;
  if (!event || !region) return sequence;
  const earliest = event.time - region.offset;
  const from = Math.max(earliest, 0, Math.min(start, end - 1e-3));
  const to = Math.max(from + 1e-3, end);
  return updateEvents(sequence, trackId, [eventId], () => ({time: from, duration: to - from, value: clipRegionValue({...region, offset: region.offset + (from - event.time)})}));
}

/** The sequence with a region cut in two at `at`; nothing when `at` is not inside it. */
export function splitRegion(sequence: Sequence, trackId: string, eventId: string, at: number): Sequence {
  const event = sequence.tracks.find(track => track.id === trackId)?.events.find(item => item.id === eventId);
  const region = event ? clipRegion(event.value) : undefined;
  const end = event ? event.time + (event.duration ?? 0) : 0;
  if (!event || !region || !(at > event.time + 1e-3 && at < end - 1e-3)) return sequence;
  const first = updateEvents(sequence, trackId, [eventId], () => ({duration: at - event.time, value: clipRegionValue({...region, fadeOut: 0})}));
  return insertEvents(first, trackId, [{time: at, duration: end - at, value: clipRegionValue({...region, offset: region.offset + (at - event.time), fadeIn: 0})}]);
}

/** The sequence without a region. */
export const removeRegion = (sequence: Sequence, trackId: string, eventId: string): Sequence => removeEvents(sequence, trackId, [eventId]);
