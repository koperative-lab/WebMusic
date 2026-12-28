// Clip tracks (DEC-145, APPS-A12): regions of a buffer or a score on a
// sequence in seconds, the ones that sound at a place, and their edits —
// moved, trimmed with what is heard kept in place, split in two.
import {describe, expect, it} from 'vitest';
import {CLIP_TRACK, clipRegion, createSequence, moveRegion, regionsBetween, splitRegion, trimRegion} from '../src/sequence';

const song = () => createSequence({unit: 'seconds', tracks: [
  {id: 'audio', kind: CLIP_TRACK, events: [{time: 2, duration: 4, value: {source: {buffer: 'arabesque'}, offset: 1, fadeIn: 0.1, fadeOut: 0.2}}]},
  {id: 'notes', kind: CLIP_TRACK, events: [{time: 0, duration: 8, value: {source: {score: 'arabesque'}}}]},
  {id: 'off', kind: CLIP_TRACK, muted: true, events: [{time: 0, duration: 8, value: {source: {buffer: 'x'}}}]},
]});

describe('clip tracks (DEC-145, APPS-A12)', () => {
  it('reads regions and finds those that sound in a stretch, muted tracks left out', () => {
    expect(clipRegion({source: {buffer: 'take'}, gain: 9})).toEqual({source: {buffer: 'take'}, offset: 0, gain: 4, fadeIn: 0, fadeOut: 0});
    expect(clipRegion({source: {script: 'x'}})).toBeUndefined();
    expect(regionsBetween(song(), 5, 7).map(item => `${item.track.id} ${item.start}-${item.end}`)).toEqual(['notes 0-8', 'audio 2-6']);
    expect(regionsBetween(song(), 6, 7).map(item => item.track.id)).toEqual(['notes']);
  });

  it('moves, trims and splits a region, keeping what is heard in place', () => {
    const id = song().tracks[0]!.events[0]!.id;
    const moved = moveRegion(song(), 'audio', id, -3);
    expect(moved.tracks[0]!.events[0]!.time).toBe(0);
    // Trimming the start later moves the offset with it: the same sound plays at the same place.
    const trimmed = trimRegion(song(), 'audio', id, 3, 5.5);
    expect([trimmed.tracks[0]!.events[0]!.time, trimmed.tracks[0]!.events[0]!.duration, clipRegion(trimmed.tracks[0]!.events[0]!.value)!.offset]).toEqual([3, 2.5, 2]);
    // Never before the source's start.
    expect(trimRegion(song(), 'audio', id, 0, 6).tracks[0]!.events[0]!.time).toBe(1);
    // A start behind the end leaves the last moment, where it was.
    const last = trimRegion(song(), 'audio', id, 9, 6).tracks[0]!.events[0]!;
    expect([last.time, last.duration, clipRegion(last.value)!.offset].map(value => Math.round(value! * 1000) / 1000)).toEqual([5.999, 0.001, 4.999]);
    const split = splitRegion(song(), 'audio', id, 4);
    const [left, right] = split.tracks[0]!.events;
    expect([left!.time, left!.duration, right!.time, right!.duration]).toEqual([2, 2, 4, 2]);
    expect([clipRegion(left!.value)!.fadeOut, clipRegion(right!.value)!.offset, clipRegion(right!.value)!.fadeIn]).toEqual([0, 3, 0]);
    expect(splitRegion(song(), 'audio', id, 7)).toEqual(song());
  });
});
