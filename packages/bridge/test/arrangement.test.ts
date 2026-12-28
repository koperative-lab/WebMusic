// The arrangement (DEC-145, APPS-A12): a region starts on its sample at the
// clock time of its Session position, a seek lets go of what was scheduled
// and starts again from there, and edits change the sequence, never the
// recording a region plays.
import {describe, expect, it} from 'vitest';
import {ManualMessageClock, MUSICAL_TIME, ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, createMusicalTimeSource, type MusicalTimeSource} from '@webmusic/kernel/module';
import {CLIP_TRACK, addTrack, clipRegionValue, removeTrack, type Sequence} from '@webmusic/kernel/sequence';
import {createMusicalTempo} from '@webmusic/kernel/transport';
import {SessionTransport} from '@webmusic/kernel/session';
import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import {Arrangement} from '../src/arrangement';
import {FakeAudioContext, fakeAudioBuffer, type FakeAudioNode} from '../../../test/web-audio';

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

  it('goes on with the new samples where a project declares a buffer anew, and with the old ones where one is recorded into', () => {
    const {audio, clock, context, take, play, sources} = setup();
    const store = sharedBuffersFor(audio.native), samples = (seconds: number) => fakeAudioBuffer(1, 48_000 * seconds, 48_000) as unknown as AudioBuffer;
    const [drums, other, recorded] = [samples(8), samples(4), samples(4)], graph = {};
    store.set('other', other!);
    const arrangement = new Arrangement({context, clock});
    arrangement.place(arrangement.addTrack(), {source: {buffer: 'other'}, start: 0, duration: 4});
    arrangement.place('track1', {source: {buffer: 'take'}, start: 0, duration: 4});
    play(0);
    expect(sources().map(({buffer}) => buffer)).toEqual([take, other]);
    clock.advance(1);
    // As the graph of a project that is opened already playing: it takes the name when its Session runs.
    store.claim('take', graph, 'drums.wav', () => drums!);
    expect(sources().map(({stop}) => stop.mock.calls.length)).toEqual([1, 0, 0]);
    expect([sources()[2]!.buffer, ...sources()[2]!.start.mock.calls]).toEqual([drums, [1, 1, 3]]);
    // What is recorded, or a name that is let go of, is for the next time a region starts.
    store.set('take', recorded!);
    store.release('take', graph);
    clock.advance(3);
    expect([sources().length, arrangement.sounding]).toEqual([3, 2]);
    arrangement.dispose();
    store.claim('take', {}, 'late.wav', () => samples(1));
    expect(sources()).toHaveLength(3);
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

  /** An arrangement of one region from 0.5 s to 3 s on a real Session: `lent` gives it the Session's musical time alone, as a scope of another's making may. */
  function looped({lent = false}: {lent?: boolean} = {}) {
    const audio = new FakeAudioContext(), clock = new ManualMessageClock(0);
    const session = new SessionTransport(() => clock.now(), {leadInSeconds: 0, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
    const musical = createMusicalTimeSource(session, () => createMusicalTempo());
    const environment = new ModuleAudioEnvironment({context: audio.native});
    const context = lent ? new ModuleContext({id: 'root', audio: environment, capabilities: new ModuleCapabilities().with(MUSICAL_TIME, musical)}) : new ModuleContext({id: 'root', audio: environment, session});
    sharedBuffersFor(audio.native).set('take', fakeAudioBuffer(1, 48_000 * 4, 48_000) as unknown as AudioBuffer);
    const arrangement = new Arrangement({context, clock});
    arrangement.place('track1', {source: {buffer: 'take'}, start: 0.5, duration: 2.5});
    let read = 0;
    const round = (value: unknown) => Math.round(Number(value) * 1000) / 1000;
    return {audio, clock, session, musical, arrangement,
      /** What was started since the last call, and is not stopped: when, from where in the recording, how long. */
      started: () => audio.createBufferSource.mock.results.slice(read, read = audio.createBufferSource.mock.results.length).map(result => result.value as FakeAudioNode)
        .filter(node => !node.stop.mock.calls.length).map(node => node.start.mock.calls[0]!.map(round)),
      run(to: number) { while (clock.now() < to - 1e-9) clock.advance(Math.min(to, clock.now() + 0.05)); },
      end() { arrangement.dispose(); session.dispose(); },
    };
  }

  it('plays every pass of the loop where a scope lends it the Session\'s time alone, as it does with the Session', async () => {
    for (const lent of [false, true]) {
      const it = looped({lent});
      await it.session.setLoop({startSeconds: 0, endSeconds: 2});
      await it.session.play();
      it.run(4.2);
      // From 0.5 s in each pass to the end of the loop, a second and a half of the recording.
      expect(it.started(), `lent alone: ${lent}`).toEqual([[0.5, 0, 1.5], [2.5, 0, 1.5], [4.5, 0, 1.5]]);
      // In the third pass, twice as fast from 0.2 s into it, which is what the region is started at as well.
      it.session.setRate(2);
      await Promise.resolve();
      expect(it.started()[0]).toEqual([4.35, 0, 1.5]);
      it.end();
    }
  });

  it('goes on from where playback is when the loop changes in a later pass, and lets a tempo change pass by', async () => {
    for (const lent of [false, true]) {
      const it = looped({lent}), alone = `lent alone: ${lent}`;
      await it.session.setLoop({startSeconds: 0, endSeconds: 2});
      await it.session.play();
      it.run(5);
      it.started();
      // A second into the third pass; without a loop the region goes on to its own end.
      await it.session.setLoop(null);
      expect(it.started(), alone).toEqual([[5, 0.5, 2]]);
      await it.session.setLoop({startSeconds: 0.75, endSeconds: 1.25});
      it.run(5.3);
      // The loop's end is a quarter of a second ahead: half a second of the recording is played again from there on.
      expect(it.started().slice(0, 3), alone).toEqual([[5, 0.5, 0.25], [5.25, 0.25, 0.5], [5.75, 0.25, 0.5]]);
      const {sounding} = it.arrangement;
      it.musical.notify();
      expect([it.started(), it.arrangement.sounding], alone).toEqual([[], sounding]);
      it.end();
    }
  });

  it('starts a region once in each pass of a loop shorter than the time it looks ahead, and does not follow one too short to hear', async () => {
    const it = looped();
    await it.session.seek(1);
    await it.session.setLoop({startSeconds: 1, endSeconds: 1.02});
    await it.session.play();
    it.run(2);
    const times = it.started().map(([when]) => when!);
    // Fifty passes a second, over the two seconds played and most of the one looked ahead, and none of them twice.
    expect(times[0]).toBe(0);
    for (let index = 1; index < times.length; index++) expect(times[index]! - times[index - 1]!).toBeCloseTo(0.02, 6);
    expect(times[times.length - 1]).toBeGreaterThan(2.5);
    expect(times[times.length - 1]).toBeLessThan(3);
    await it.session.setLoop({startSeconds: 1, endSeconds: 1.0001});
    it.run(3);
    expect(it.started().length).toBeLessThan(20);
    it.end();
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

  /** An arrangement of `outputs` outputs whose tracks each play a recording named as they are, for as long as the test runs. */
  /** `early` is by how much its clock calls before the time it is asked for, as one of an audio context does. */
  function voices(outputs: number, names: readonly string[], early = 0) {
    const it = setup(), clock = {now: () => it.clock.now(), schedule: (time: number, callback: (time: number) => void) => it.clock.schedule(time - early, callback), lookahead: early}, store = sharedBuffersFor(it.audio.native), buffers = new Map<unknown, string>();
    const init = (name: string) => {
      const buffer = fakeAudioBuffer(1, 48_000 * 60, 48_000) as unknown as AudioBuffer;
      buffers.set(buffer, name);
      store.set(name, buffer);
      return {id: name, kind: CLIP_TRACK, events: [{id: 'r', time: 0, duration: 60, value: clipRegionValue({source: {buffer: name}, offset: 0, gain: 1, fadeIn: 0, fadeOut: 0})}]};
    };
    const open = (sequence?: unknown) => new Arrangement({context: it.context, clock, outputs, ...(sequence ? {sequence} : {})});
    const first = open(), empty = first.sequence;
    first.dispose();
    const sequenceOf = (list: readonly string[]): Sequence => list.reduce((sequence, name) => addTrack(sequence, init(name)), removeTrack(empty, 'track1'));
    /** Which recordings reach each output now: those that were started, are not stopped and have a way there that is not on its way to silence. */
    const heard = (arrangement: Arrangement) => {
      const ports = Array.from({length: outputs}, (_, index) => arrangement.getPort(`track${index + 1}`)!.node as unknown);
      const found = ports.map((): string[] => []);
      const walk = (node: FakeAudioNode, name: string): void => {
        const port = ports.indexOf(node);
        if (port >= 0) { found[port]!.push(name); return; }
        if (node.gain.value > 0) for (const next of node.connections) walk(next as FakeAudioNode, name);
      };
      for (const source of it.sources()) if (!source.stop.mock.calls.length) for (const next of source.connections) walk(next as FakeAudioNode, buffers.get(source.buffer)!);
      return found;
    };
    return {...it, init, heard, arrangement: open(sequenceOf(names)), anew(sequence: Sequence) {
      const other = open(JSON.parse(JSON.stringify(sequence))), result = heard(other);
      other.dispose();
      return result;
    }};
  }
  const reordered = (sequence: Sequence, names: readonly string[]): Sequence => ({...sequence, tracks: names.map(name => sequence.tracks.find(track => track.id === name)!)});

  it('plays each track from the output of its place after a removal, an insertion, a move and their undoing, and starts none again', () => {
    const {arrangement, play, clock, init, heard, anew, sources} = voices(3, ['a', 'b', 'c', 'd']);
    play(0);
    clock.advance(1);
    expect(heard(arrangement)).toEqual([['a'], ['b'], ['c', 'd']]);
    const began = new Map(sources().map(source => [source.buffer, source.start.mock.calls.length]));
    const edits: [what: string, edit: () => unknown, outputs: string[][]][] = [
      ['removed', () => arrangement.document.commit(sequence => removeTrack(sequence, 'b')), [['a'], ['c'], ['d']]],
      ['inserted', () => arrangement.document.commit(sequence => addTrack(sequence, init('e'), 0)), [['e'], ['a'], ['c', 'd']]],
      ['moved', () => arrangement.document.commit(sequence => reordered(sequence, ['d', 'c', 'a', 'e'])), [['d'], ['c'], ['a', 'e']]],
      ['move undone', () => arrangement.undo(), [['e'], ['a'], ['c', 'd']]],
      ['insertion undone', () => arrangement.undo(), [['a'], ['c'], ['d']]],
      ['removal undone', () => arrangement.undo(), [['a'], ['b'], ['c', 'd']]],
      // Two at once: the second comes before the first is carried over.
      ['redone at once', () => { arrangement.redo(); arrangement.redo(); }, [['e'], ['a'], ['c', 'd']]],
    ];
    for (const [what, edit, outputs] of edits) {
      edit();
      clock.advance(clock.now() + 0.05);
      const now = heard(arrangement).map(names => names.sort());
      expect(now, what).toEqual(outputs);
      const fresh = anew(arrangement.sequence).map(names => names.sort());
      expect(now, `${what}, opened anew`).toEqual(fresh);
    }
    // Those that stayed throughout sound on as they began: none was stopped or started again.
    const kept = sources().filter(source => began.has(source.buffer) && !source.stop.mock.calls.length).map(source => source.start.mock.calls[0]);
    expect(kept).toHaveLength(3);
    expect(kept.every(call => call![0] === 0)).toBe(true);
    arrangement.dispose();
    expect(heard(arrangement).flat()).toEqual([]);
  });

  it('carries a track over to its new output and fades a removed one out before it is let go of', () => {
    const {audio, arrangement, play, clock} = voices(2, ['a', 'b']);
    play(0);
    clock.advance(1);
    const [a, b] = audio.createBufferSource.mock.results.map(result => result.value as FakeAudioNode);
    const next = (node: FakeAudioNode) => [...node.connections] as FakeAudioNode[];
    /** What a source plays through: its own gain, its track's, and that one's ways out. */
    const path = (source: FakeAudioNode) => { const [input] = next(next(source)[0]!); return {input: input!, sends: next(input!)}; };
    const gone = path(a!), moved = path(b!), [from] = moved.sends;
    arrangement.document.commit(sequence => removeTrack(sequence, 'a'));
    const ramps = (node: FakeAudioNode) => node.gain.linearRampToValueAtTime.mock.calls.map(call => (call as unknown[]).map(value => Math.round(Number(value) * 1000) / 1000));
    // The removed one still sounds, on its way to silence; the other goes from one output as it comes to the next.
    expect([a!.stop.mock.calls.length, ramps(gone.sends[0]!)]).toEqual([0, [[1, 1.02], [0, 1.03]]]);
    const sends = next(moved.input), to = sends.find(node => node !== from)!;
    expect([sends.length, ramps(from!), ramps(to)]).toEqual([2, [[1, 1.02], [0, 1.03]], [[1, 1.03]]]);
    expect([next(from!), next(to)]).toEqual([[arrangement.getPort('track2')!.node], [arrangement.getPort('track1')!.node]]);
    clock.advance(1.05);
    expect([a!.stop.mock.calls.length, next(gone.input), next(gone.sends[0]!)]).toEqual([1, [], []]);
    expect([b!.stop.mock.calls.length, next(moved.input), next(from!)]).toEqual([0, [to], []]);
    // One that comes back part-way through its region comes in the same way.
    arrangement.document.undo();
    const back = audio.createBufferSource.mock.results.at(-1)!.value as FakeAudioNode;
    expect([back.start.mock.calls[0]!.slice(0, 2), ramps(path(back).sends[0]!)]).toEqual([[1.05, 1.05], [[1, 1.08]]]);
    // With nothing playing there is nothing to fade: it is let go of at once.
    arrangement.document.commit(sequence => sequence);
    arrangement.dispose();
    const still = voices(1, ['a', 'b']);
    still.play(0);
    still.clock.advance(1);
    const {input} = path(still.sources()[0]!);
    still.stop();
    still.arrangement.document.commit(sequence => removeTrack(sequence, 'a'));
    expect(next(input)).toEqual([]);
    still.arrangement.dispose();
    expect([...audio.nodes, ...still.audio.nodes].filter(node => node.connections.size && node.start.mock.calls.length)).toEqual([]);
  });

  it('lets go of a track that leaves an output no sooner than it is silent there, on a clock that calls early', () => {
    const {arrangement, play, clock, sources} = voices(2, ['a', 'b'], 0.05);
    play(0);
    clock.advance(1);
    const [a, b] = sources(), ways = (source: FakeAudioNode) => ([...source.connections] as FakeAudioNode[]).flatMap(gain => [...gain.connections] as FakeAudioNode[]).flatMap(input => [...input.connections]).length;
    arrangement.document.commit(sequence => removeTrack(sequence, 'a'));
    clock.advance(1.029);
    expect([a!.stop.mock.calls.length, ways(a!), ways(b!)]).toEqual([0, 1, 2]);
    clock.advance(1.031);
    expect([a!.stop.mock.calls.length, ways(a!), ways(b!)]).toEqual([1, 0, 1]);
    arrangement.dispose();
  });

  it('starts again only the regions an edit changed, and stops those it took or muted', () => {
    const {clock, context, play, sources} = setup();
    const arrangement = new Arrangement({context, clock});
    const first = arrangement.place('track1', {source: {buffer: 'take'}, start: 0, duration: 4}), other = arrangement.addTrack();
    const second = arrangement.place(other, {source: {buffer: 'take'}, start: 0, duration: 4});
    play(0);
    clock.advance(1);
    const state = () => sources().map(source => [source.start.mock.calls[0]![0], source.stop.mock.calls.length]);
    expect(state()).toEqual([[0, 0], [0, 0]]);
    arrangement.addTrack();
    expect(state()).toEqual([[0, 0], [0, 0]]);
    arrangement.trim(other, second, 0, 3);
    expect(state()).toEqual([[0, 0], [0, 1], [1, 0]]);
    arrangement.muteTrack('track1', true);
    expect(state()).toEqual([[0, 1], [0, 1], [1, 0]]);
    arrangement.muteTrack('track1', false);
    expect(state()).toEqual([[0, 1], [0, 1], [1, 0], [1, 0]]);
    arrangement.remove('track1', first);
    expect([state(), arrangement.sounding]).toEqual([[[0, 1], [0, 1], [1, 0], [1, 1]], 1]);
    arrangement.dispose();
  });
});
