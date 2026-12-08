// The arrangement (DEC-145, APPS-A12): a region starts on its sample at the
// clock time of its Session position, a seek lets go of what was scheduled
// and starts again from there, and edits change the sequence, never the
// recording a region plays.
import {describe, expect, it} from 'vitest';
import {ManualMessageClock, MUSICAL_TIME, ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, type MusicalTimeSource} from '@webmusic/kernel/module';
import {createMusicalTempo} from '@webmusic/kernel/transport';
import {SessionTransport} from '@webmusic/kernel/session';
import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import {Arrangement} from '../src/arrangement';
import {FakeAudioContext, fakeAudioBuffer, type FakeAudioNode} from '../../../test-support/web-audio';

function setup() {
  const audio = new FakeAudioContext();
  const clock = new ManualMessageClock(0);
  const listeners = new Set<() => void>();
  // The Session started at clock time 10 from position `from`.
  const state = {playing: false, from: 0, started: 10};
  const position = () => state.playing ? state.from + clock.now() - state.started : state.from;
  const musical: MusicalTimeSource = {
    tempo: () => createMusicalTempo(), playing: () => state.playing, position,
    barsBeatsTicks: () => ({bar: 1, beat: 1, tick: 0}),
    timeAt: at => state.playing ? state.started + at - state.from : undefined,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  const tell = () => { for (const listener of [...listeners]) listener(); };
  const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native}),
    capabilities: new ModuleCapabilities().with(MUSICAL_TIME, musical)});
  const take = fakeAudioBuffer(1, 48_000 * 4, 48_000) as unknown as AudioBuffer;
  sharedBuffersFor(audio.native).set('take', take);
  const play = (from: number) => { state.from = from; state.started = clock.now(); state.playing = true; tell(); };
  const seek = (to: number) => { state.from = to; state.started = clock.now(); tell(); };
  const sources = () => audio.createBufferSource.mock.results.map(result => result.value as FakeAudioNode);
  return {audio, clock, context, take, play, seek, sources, stop: () => { state.from = position(); state.playing = false; tell(); }};
}

describe('an arrangement (DEC-145, APPS-A12)', () => {
  it('starts a region at the clock time of its place, from its offset, and joins one part-way at the sample it reached', () => {
    const {clock, context, take, play, seek, sources} = setup();
    const arrangement = new Arrangement({context, clock});
    const region = arrangement.place('track1', {source: {buffer: 'take'}, start: 2, offset: 0.5});
    expect(arrangement.sequence.tracks[0]!.events[0]).toMatchObject({id: region, time: 2, duration: 3.5});
    clock.advance(5);
    play(0);
    // Nothing starts before it is within the lookahead.
    expect(sources()).toHaveLength(0);
    clock.advance(6.25);
    expect(sources()).toHaveLength(1);
    const [first] = sources();
    expect(first!.buffer).toBe(take);
    // Position 2 is clock time 5 + 2; the recording is read from its offset, for the region's length.
    expect(first!.start).toHaveBeenCalledWith(7, 0.5, 3.5);
    // A Session that moves inside the region joins it where it is: 1 s in, 1.5 s into the recording, now.
    seek(3);
    expect(first!.stop).toHaveBeenCalled();
    expect(sources()[1]!.start).toHaveBeenCalledWith(6.25, 1.5, 2.5);
    arrangement.dispose();
  });

  it('lets go of what was scheduled when the Session seeks, and starts again from there', () => {
    const {clock, context, play, seek, sources} = setup();
    const arrangement = new Arrangement({context, clock});
    arrangement.place('track1', {source: {buffer: 'take'}, start: 0, duration: 4});
    play(0);
    expect(sources()).toHaveLength(1);
    expect(sources()[0]!.start).toHaveBeenCalledWith(0, 0, 4);
    clock.advance(1);
    seek(3);
    // The first is stopped; the region starts again 3 s in, at the clock time of the seek.
    expect(sources()[0]!.stop).toHaveBeenCalled();
    expect(sources()).toHaveLength(2);
    expect(sources()[1]!.start).toHaveBeenCalledWith(1, 3, 1);
    expect(arrangement.sounding).toBe(1);
    arrangement.dispose();
    expect(sources()[1]!.stop).toHaveBeenCalled();
  });

  it('plays the next pass of a loop from the loop\'s start at the moment it wraps, so the loop has no gap', async () => {
    const audio = new FakeAudioContext();
    const clock = new ManualMessageClock(0);
    const session = new SessionTransport(() => clock.now(), {leadInSeconds: 0, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native}), session});
    sharedBuffersFor(audio.native).set('take', fakeAudioBuffer(1, 48_000 * 4, 48_000) as unknown as AudioBuffer);
    const arrangement = new Arrangement({context, clock});
    arrangement.place('track1', {source: {buffer: 'take'}, start: 0, duration: 4});
    await session.setLoop({startSeconds: 0, endSeconds: 2});
    await session.play();
    const started = () => audio.createBufferSource.mock.results.map(result => (result.value as FakeAudioNode).start.mock.calls[0]);
    const origin = started()[0]![0] as number;
    // The first pass is cut where the loop ends.
    expect(started()[0]!.slice(1)).toEqual([0, 2]);
    clock.advance(origin + 1.5);
    // Within a second of the wrap, the second pass is already scheduled at the boundary, from the region's start.
    expect(started()).toHaveLength(2);
    expect(started()[1]).toEqual([origin + 2, 0, 2]);
    clock.advance(origin + 3.6);
    expect(started()[2]).toEqual([origin + 4, 0, 2]);
    arrangement.dispose();
    session.dispose();
  });

  it('moves, trims, splits and undoes without touching the recording, and saves its sequence', () => {
    const {context, take} = setup();
    const before = Array.from(take.getChannelData(0).subarray(0, 8));
    const arrangement = new Arrangement({context});
    const id = arrangement.place('track1', {source: {buffer: 'take'}, start: 1});
    arrangement.trim('track1', id, 2, 4);
    expect(arrangement.sequence.tracks[0]!.events[0]).toMatchObject({time: 2, duration: 2, value: {source: {buffer: 'take'}, offset: 1}});
    arrangement.split('track1', id, 3);
    expect(arrangement.sequence.tracks[0]!.events.map(event => [event.time, event.duration, (event.value as {offset?: number}).offset])).toEqual([[2, 1, 1], [3, 1, 2]]);
    arrangement.move('track1', id, 0);
    expect(arrangement.sequence.tracks[0]!.events[0]!.time).toBe(0);
    expect(arrangement.undo()).toBe(true);
    expect(arrangement.sequence.tracks[0]!.events[0]!.time).toBe(2);
    expect(Array.from(take.getChannelData(0).subarray(0, 8))).toEqual(before);
    // What it saves is its sequence; another arrangement made from it is the same.
    const again = new Arrangement({context, sequence: JSON.parse(JSON.stringify(arrangement.sequence))});
    expect(again.sequence).toEqual(arrangement.sequence);
    expect(() => arrangement.place('track1', {source: {score: 'source'}, start: 0})).toThrow(/length/);
    arrangement.dispose();
    again.dispose();
  });

  it('plays one mix through its context, or each track from an output of its own', () => {
    const {audio, context} = setup();
    const mixed = new Arrangement({context});
    expect(mixed.getPort('output')).toBeDefined();
    expect(mixed.getPort('track1')).toBeUndefined();
    mixed.dispose();
    const split = new Arrangement({context, outputs: 2});
    split.addTrack();
    split.addTrack();
    expect([split.getPort('output'), split.getPort('track1'), split.getPort('track2'), split.getPort('track3')].map(Boolean)).toEqual([false, true, true, false]);
    expect(split.tracks.map(track => track.id)).toEqual(['track1', 'track2', 'track3']);
    split.dispose();
    void audio;
  });
});
