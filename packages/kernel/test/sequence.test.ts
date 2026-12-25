import {describe, expect, it} from 'vitest';
import {ManualMessageClock, NoteInputPort, NoteOutputPort, formatMessage, type NoteEvent} from '../src/module';
import {
  SequenceDocument, SequencePlayer, addTrack, createMessageSink, createNoteSink, createSequence, eventsBetween, insertEvents, parseSequence,
  quantizeEvents, removeEvents, removeTrack, sequenceEnd, sequenceNote, sequenceSeconds, sequenceTime, setSequenceLength, shiftEvents,
  sliceSequence, updateEvents, updateTrack,
  type Sequence, type SequencePlayedEvent, type SequenceSink, type SequenceTimeSource,
} from '../src/sequence';
import {createMusicalTempo, type MusicalTempo} from '../src/transport';

const notes = (events: {time: number; duration?: number; value: unknown}[], extra: object = {}) =>
  createSequence({tracks: [{id: 'lead', kind: 'note', events: events as never}], ...extra});

describe('sequence data', () => {
  it('orders events, numbers the ones without an ID and freezes the result', () => {
    const sequence = notes([{time: 480, value: 62}, {time: 0, value: 60}]);
    expect(sequence.tracks[0]!.events.map(event => [event.id, event.time])).toEqual([['e2', 0], ['e1', 480]]);
    expect(Object.isFrozen(sequence) && Object.isFrozen(sequence.tracks) && Object.isFrozen(sequence.tracks[0]!.events[0])).toBe(true);
    const more = insertEvents(sequence, 'lead', [{time: 240, value: 61}, {id: 'mine', time: 240, value: 64}]);
    expect(more.tracks[0]!.events.map(event => event.id)).toEqual(['e2', 'e3', 'mine', 'e1']);
    expect(sequence.tracks[0]!.events).toHaveLength(2);
  });

  it('rejects malformed input with a readable reason and changes nothing', () => {
    expect(() => parseSequence({schema: 'webmusic.sequence', version: 2, unit: 'ticks', tracks: []})).toThrow(/version 2 is not supported/);
    expect(() => parseSequence({schema: 'webmusic.sequence', version: 1, unit: 'beats', tracks: []})).toThrow(/ticks or seconds/);
    expect(() => notes([{time: -1, value: 60}])).toThrow(/time must be a finite number/);
    expect(() => notes([{time: 0, value: Number.NaN}])).toThrow(/finite numbers/);
    const sequence = notes([{time: 0, value: 60}]);
    expect(() => insertEvents(sequence, 'lead', [{id: 'e1', time: 1, value: 1}])).toThrow(/two events with the ID e1/);
    expect(() => insertEvents(sequence, 'bass', [])).toThrow(/no track bass/);
    // A number so high that no other follows it is a name like any other.
    for (const id of [`e${2 ** 53}`, `e${'9'.repeat(400)}`]) {
      const high = insertEvents(sequence, 'lead', [{id, time: 1, value: 1}]);
      expect(insertEvents(high, 'lead', [{time: 2, value: 1}]).tracks[0]!.events.map(event => event.id)).toEqual(['e1', id, 'e2']);
    }
    expect(() => addTrack(sequence, {id: 'lead', kind: 'note'})).toThrow(/two tracks with the ID lead/);
  });

  it('edits tracks and events without touching the original', () => {
    let sequence = notes([{time: 100, duration: 200, value: 60}, {time: 500, duration: 100, value: 62}]);
    sequence = addTrack(sequence, {id: 'fx', kind: 'message', label: 'Filter', events: [{time: 0, value: 'open'}]}, 0);
    expect(sequence.tracks.map(track => track.id)).toEqual(['fx', 'lead']);
    sequence = updateTrack(sequence, 'fx', {muted: true, label: 'Sweep'});
    expect(sequence.tracks[0]).toMatchObject({muted: true, label: 'Sweep', kind: 'message'});
    sequence = shiftEvents(sequence, 'lead', ['e1'], -300);
    expect(sequence.tracks[1]!.events[0]).toMatchObject({id: 'e1', time: 0});
    sequence = updateEvents(sequence, 'lead', ['e2'], event => ({duration: event.duration! * 2}));
    expect(sequence.tracks[1]!.events[1]).toMatchObject({id: 'e2', duration: 200});
    sequence = removeEvents(sequence, 'lead', ['e1', 'absent']);
    expect(sequence.tracks[1]!.events.map(event => event.id)).toEqual(['e2']);
    expect(removeTrack(sequence, 'fx').tracks.map(track => track.id)).toEqual(['lead']);
  });

  it('quantizes starts by strength and durations to at least one step', () => {
    const sequence = notes([{time: 130, duration: 50, value: 60}, {time: 350, duration: 400, value: 62}]);
    expect(quantizeEvents(sequence, 'lead', undefined, 120).tracks[0]!.events.map(event => event.time)).toEqual([120, 360]);
    expect(quantizeEvents(sequence, 'lead', ['e1'], 120, {strength: 0.5}).tracks[0]!.events.map(event => event.time)).toEqual([125, 350]);
    expect(quantizeEvents(sequence, 'lead', undefined, 120, {durations: true}).tracks[0]!.events.map(event => event.duration)).toEqual([120, 360]);
    expect(() => quantizeEvents(sequence, 'lead', undefined, 0)).toThrow(/positive/);
  });

  it('finds, slices and measures', () => {
    const sequence = notes([{time: 0, duration: 100, value: 60}, {time: 480, duration: 600, value: 62}, {time: 960, value: 64}]);
    expect(eventsBetween(sequence.tracks[0]!, 480, 960).map(event => event.id)).toEqual(['e2']);
    expect(sequenceEnd(sequence)).toBe(1080);
    expect(sequenceEnd(setSequenceLength(sequence, 1920))).toBe(1920);
    expect(setSequenceLength(setSequenceLength(sequence, 1920), undefined).length).toBeUndefined();
    const slice = sliceSequence(sequence, 480, 960);
    expect(slice.length).toBe(480);
    expect(slice.tracks[0]!.events).toEqual([{id: 'e2', time: 0, duration: 480, value: 62}]);
    const tempo = createMusicalTempo({bpm: 120});
    expect(sequenceSeconds(sequence, 480, tempo)).toBeCloseTo(0.5);
    expect(sequenceTime(sequence, 0.5, tempo)).toBeCloseTo(480);
    expect(sequenceSeconds({unit: 'seconds'}, 3, tempo)).toBe(3);
  });

  it('reads a note value as a pitch or a pitch with a velocity', () => {
    expect(sequenceNote(60)).toEqual({pitch: 60});
    expect(sequenceNote({pitch: 60, velocity: 0.5})).toEqual({pitch: 60, velocity: 0.5});
    expect(sequenceNote({pitch: 200})).toBeUndefined();
    expect(sequenceNote('c4')).toBeUndefined();
  });
});

describe('SequenceDocument', () => {
  it('commits validated content, counts revisions and undoes within its limit', () => {
    const document = new SequenceDocument(undefined, {historyLimit: 2});
    const seen: number[] = [];
    document.subscribe(() => seen.push(document.snapshot.revision));
    const first = document.snapshot;
    expect(document.commit(current => current)).toBe(0);
    expect(document.snapshot).toBe(first);
    document.commit(current => addTrack(current, {id: 'a', kind: 'note'}));
    document.commit(current => addTrack(current, {id: 'b', kind: 'note'}));
    document.commit(current => addTrack(current, {id: 'c', kind: 'note'}));
    expect(seen).toEqual([1, 2, 3]);
    expect(() => document.commit({...document.snapshot.sequence, unit: 'beats'} as never)).toThrow(/ticks or seconds/);
    expect(document.snapshot.revision).toBe(3);
    expect(document.undo()).toBe(true);
    expect(document.undo()).toBe(true);
    expect(document.undo()).toBe(false);
    expect(document.snapshot.sequence.tracks.map(track => track.id)).toEqual(['a']);
    expect(document.snapshot).toMatchObject({canUndo: false, canRedo: true, revision: 5});
    expect(document.redo()).toBe(true);
    document.commit(current => removeTrack(current, 'a'));
    expect(document.snapshot.canRedo).toBe(false);
  });

  it('keeps committing when a listener throws, and refuses changes once disposed', () => {
    const errors: unknown[] = [];
    const document = new SequenceDocument(notes([]), {onListenerError: error => errors.push(error)});
    let heard = 0;
    document.subscribe(() => { throw new Error('listener'); });
    document.subscribe(() => { heard++; });
    document.commit(current => setSequenceLength(current, 10));
    expect([heard, errors.length, document.snapshot.sequence.length]).toEqual([1, 1, 10]);
    document.dispose();
    document.dispose();
    expect(() => document.commit(current => current)).toThrow(/disposed/);
    expect(document.snapshot.sequence.length).toBe(10);
  });
});

/** A transport on the test clock: position advances with clock time while playing. */
function transport(clock: {now(): number}, tempo: MusicalTempo = createMusicalTempo({bpm: 120})) {
  const listeners = new Set<() => void>();
  let playing = false, originTime = 0, originPosition = 0, current = tempo;
  const position = () => playing ? originPosition + clock.now() - originTime : originPosition;
  const notify = () => { for (const listener of [...listeners]) listener(); };
  const source: SequenceTimeSource = {
    tempo: () => current,
    playing: () => playing,
    position,
    timeAt: at => playing ? originTime + at - originPosition : undefined,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return {
    source, listeners,
    play() { originPosition = position(); originTime = clock.now(); playing = true; notify(); },
    pause() { originPosition = position(); playing = false; notify(); },
    seek(to: number) { originPosition = to; originTime = clock.now(); notify(); },
    setTempo(bpm: number) { current = createMusicalTempo({bpm}); notify(); },
  };
}

function rig(sequence: Sequence, options: {loop?: boolean; offset?: number; catchUp?: number} = {}) {
  const clock = new ManualMessageClock(0);
  const time = transport(clock);
  const played: SequencePlayedEvent[] = [];
  const invalidated: number[] = [];
  const ends: number[] = [];
  const holder = {sequence};
  const player = new SequencePlayer({
    read: () => holder.sequence, time: time.source, clock, ...options,
    sinks: {'*': {event: event => played.push(event), invalidate: at => invalidated.push(at)}},
    onEnd: at => ends.push(at),
  });
  const log = () => played.splice(0).map(event => [event.event.id, Number(event.time.toFixed(4))]);
  /** Advance as a running clock does, in 5 ms steps. */
  const run = (to: number) => { for (let at = clock.now(); at < to - 1e-9;) { at = Math.min(to, at + 0.005); clock.advance(at); } };
  return {clock, time, player, played, invalidated, ends, holder, log, run};
}

describe('SequencePlayer', () => {
  // At 120 bpm one tick is 1/960 s: 480 ticks are half a second.
  const line = notes([{time: 0, duration: 240, value: 60}, {time: 480, duration: 240, value: 62}, {time: 960, value: 64}]);

  it('hands out each event at its exact clock time while the transport plays', () => {
    const {time, player, log, played, run} = rig(line);
    player.start();
    run(1);
    expect(log()).toEqual([]);
    time.play();
    run(1.2);
    expect(log()).toEqual([['e1', 1]]);
    run(1.6);
    expect(log()).toEqual([['e2', 1.5]]);
    run(3);
    expect(played[0]).toMatchObject({time: 2, pass: 0});
    expect(played[0]!.duration).toBeUndefined();
  });

  it('gives durations in clock seconds and reports the end once', () => {
    const {time, player, played, ends, run} = rig(setSequenceLength(line, 1920));
    player.start();
    time.play();
    run(5);
    expect(played.map(event => event.duration)).toEqual([0.25, 0.25, undefined]);
    expect(ends).toEqual([2]);
  });

  it('says the end again only when playback comes to it again', () => {
    const {time, player, ends, holder, run} = rig(setSequenceLength(line, 1920));
    player.start();
    time.play();
    run(2.5);
    // Paused and played again past it, and edited behind playback, it has ended already.
    time.pause();
    time.play();
    holder.sequence = setSequenceLength(line, 1900);
    player.refresh();
    run(2.6);
    expect(ends).toEqual([2]);
    // Moved ahead of playback, or gone back to, it is still to come.
    holder.sequence = setSequenceLength(line, 2880);
    player.refresh();
    run(3.4);
    time.seek(2.9);
    run(3.6);
    expect(ends.map(at => Math.round(at * 1000) / 1000)).toEqual([2, 3, 3.5]);
    // And playback that begins past it has it behind already.
    time.seek(9);
    run(3.8);
    expect(ends.slice(3).map(at => Math.round(at * 1000) / 1000)).toEqual([3.6]);
  });

  it('plays what lies further back than a moment only where it is told to catch up that far', () => {
    const {time, player, log, run} = rig(line, {catchUp: 0.5});
    player.start();
    time.play();
    run(0.1);
    log();
    // 0.4 s after e2, and later 0.2 s after e3: what lies that far back plays, with the time it would have come at.
    time.seek(0.9);
    run(0.11);
    expect(log()).toEqual([['e2', -0.3]]);
    run(0.8);
    expect(log()).toEqual([['e3', 0.2]]);
    time.seek(1.2);
    run(0.81);
    expect(log()).toEqual([['e3', 0.6]]);
  });

  it('passes over an event that an edit puts behind playback, and loses none after it', () => {
    const {time, player, log, holder, invalidated, run} = rig(line);
    player.start();
    time.play();
    run(0.8);
    expect(log()).toEqual([['e1', 0], ['e2', 0.5]]);
    // At tick 768: one at tick 576, 0.2 s back, has gone by.
    holder.sequence = notes([{time: 0, value: 60}, {time: 480, value: 62}, {time: 576, value: 63}, {time: 960, value: 64}]);
    player.refresh();
    run(1.5);
    expect([log(), invalidated]).toEqual([[['e4', 1]], []]);
  });

  it('pauses without repeating on resume, and tells its sinks when the timeline breaks', () => {
    const {time, player, log, invalidated, run} = rig(line);
    player.start();
    time.play();
    run(0.005);
    expect(log()).toEqual([['e1', 0]]);
    time.pause();
    expect(invalidated).toEqual([0.005]);
    run(2);
    time.play();
    run(2.6);
    expect(log()).toEqual([['e2', 2.495]]);
  });

  it('restarts from a seek and plays an event that began a moment before it', () => {
    const {time, player, log, run} = rig(line);
    player.start();
    time.play();
    run(0.7);
    log();
    time.seek(0.505);
    run(0.71);
    // Tick 480 was due 5 ms before the new position: it plays, stamped with when it was due.
    expect(log()).toEqual([['e2', 0.695]]);
    time.seek(0.6);
    run(1.5);
    expect(log()).toEqual([['e3', 1.11]]);
  });

  it('loops by its length and counts passes', () => {
    const {time, player, played, run} = rig(setSequenceLength(line, 1440), {loop: true});
    player.start();
    time.play();
    run(3.2);
    expect(played.map(event => [event.event.id, event.pass, Number(event.time.toFixed(3))])).toEqual([
      ['e1', 0, 0], ['e2', 0, 0.5], ['e3', 0, 1], ['e1', 1, 1.5], ['e2', 1, 2], ['e3', 1, 2.5], ['e1', 2, 3],
    ]);
  });

  it('rejoins the transport instead of playing a backlog when the clock falls behind', () => {
    const {clock, time, player, log} = rig(setSequenceLength(line, 1440), {loop: true});
    player.start();
    time.play();
    clock.advance(0);
    expect(log()).toEqual([['e1', 0]]);
    // The page slept for three seconds: only what is due from now on plays.
    clock.advance(3.0);
    expect(log()).toEqual([['e1', 3]]);
  });

  it('goes on from what it handed out, whatever a source says when it is asked again', () => {
    // A source whose rate comes out a little different at every call, on a clock that calls 50 ms ahead.
    const clock = new ManualMessageClock(0), played: string[] = [];
    let calls = 0, asked = 0;
    const source: SequenceTimeSource = {
      tempo: () => createMusicalTempo({bpm: 120}), playing: () => true, position: () => clock.now(), subscribe: () => () => {},
      timeAt: at => clock.now() + (at - clock.now()) * (1 + (++calls % 7) * 1e-4),
    };
    const player = new SequencePlayer({read: () => line, time: source, sinks: {'*': {event: event => { played.push(event.event.id); }, invalidate: () => {}}}, clock: {
      now: () => clock.now(),
      schedule(time, callback) { if (++asked > 100) throw new Error('Scheduled without end.'); return clock.schedule(Math.max(clock.now(), time - 0.05), () => callback(time)); },
    }});
    player.start();
    for (let at = 0; at < 1.5; at += 0.005) clock.advance(Math.max(clock.now(), at));
    expect([played, asked < 10]).toEqual([['e1', 'e2', 'e3'], true]);
  });

  it('starts at its offset, skips muted tracks and follows edits and tempo', () => {
    const {time, player, log, holder, run} = rig(line, {offset: 1});
    player.start();
    time.play();
    run(1.2);
    expect(log()).toEqual([['e1', 1]]);
    holder.sequence = updateTrack(line, 'lead', {muted: true});
    player.refresh();
    run(1.6);
    expect(log()).toEqual([]);
    holder.sequence = line;
    player.refresh();
    // Half as fast at 1.6 s: the transport is 288 ticks past the offset, so tick 480 is 0.4 s away.
    time.setTempo(60);
    run(2.5);
    expect(log()).toEqual([['e2', 2]]);
  });

  it('gives nothing again that a slower tempo leaves behind playback, a moment back, where it puts what came after it ahead again', () => {
    // Beats 11 and 11.2: at the slower tempo playback is 10 ms past the first, and 94 ms before the second.
    const {time, player, log, run} = rig(notes([{time: 4800, value: 60}, {time: 4896, value: 62}]));
    player.start();
    time.play();
    run(5.2);
    expect(log()).toEqual([['e1', 5], ['e2', 5.1]]);
    time.setTempo(600 / 5.19);
    run(6);
    expect(log()).toEqual([['e2', 5.2938]]);
  });

  it.each([
    // It lets go of all it has.
    ['can only do that', 0.5042, {}],
    ['can keep what goes on', 0.5, {retimes: true}],
  ])('gives an event that is about to begin when the tempo changes once: to a sink that %s, at %f s', (_, at, {retimes}: {retimes?: boolean}) => {
    // A clock that calls 50 ms ahead, and what the sink has of the events it was given.
    const inner = new ManualMessageClock(0), clock = {now: () => inner.now() - 0.05, schedule: (time: number, call: (time: number) => void) => inner.schedule(time, call)};
    const time = transport(clock), sink: SequenceSink = {event: played => { has.push(played); }}, run = (to: number) => { while (clock.now() < to - 1e-9) inner.advance(inner.now() + 0.005); };
    let has: SequencePlayedEvent[] = [];
    sink.invalidate = from => { has = has.filter(played => played.time < from); };
    if (retimes) sink.retime = (_time, until) => { has = has.filter(played => until(played) !== undefined); };
    const player = new SequencePlayer({read: () => line, time: time.source, clock, sinks: {'*': sink}});
    inner.advance(0.05);
    player.start();
    time.play();
    run(0.49);
    expect(has.map(({event}) => event.id)).toEqual(['e1', 'e2']);
    time.setTempo(119);
    run(0.8);
    expect(has.filter(({event}) => event.id === 'e2').map(played => Number(played.time.toFixed(4)))).toEqual([at]);
    player.dispose();
  });

  it('lets each sink keep what it can: one that can retime what goes on, and one that can only let go of everything', () => {
    const clock = new ManualMessageClock(0), time = transport(clock), log: string[] = [];
    const say = (name: string) => ({event: ({event, time: at}: SequencePlayedEvent) => { log.push(`${name} ${event.id}@${at.toFixed(3)}`); }});
    const player = new SequencePlayer({
      read: () => createSequence({tracks: ['note', 'fx', 'text'].map(kind => ({id: kind, kind, events: [{id: `${kind}1`, time: 480, duration: 960, value: 60}, {id: `${kind}2`, time: 960, value: 62}]}))}),
      time: time.source, clock,
      sinks: {
        note: {...say('note'), invalidate: at => { log.push(`note ends@${at.toFixed(3)}`); },
          retime: (at, until) => { log.push(`note goes on@${at.toFixed(3)} to ${until({track: undefined as never, event: {id: 'note1', time: 480, duration: 960, value: 60}, time: 0.5, duration: 1, pass: 0})?.toFixed(3)}`); }},
        fx: {...say('fx'), invalidate: at => { log.push(`fx ends@${at.toFixed(3)}`); }},
        text: say('text'),
      },
    });
    const run = (to: number) => { while (clock.now() < to - 1e-9) clock.advance(Math.min(to, clock.now() + 0.005)); };
    player.start();
    time.play();
    run(0.51);
    expect(log.splice(0)).toEqual(['note note1@0.500', 'fx fx1@0.500', 'text text1@0.500']);
    // A hundredth after they began: the second is given its own again, and nothing is struck twice.
    time.setTempo(119);
    expect(log.splice(0)).toEqual(['note goes on@0.510 to 1.513', 'fx ends@0.510']);
    run(1.2);
    expect(log.splice(0)).toEqual(['fx fx1@0.500', 'note note2@1.008', 'fx fx2@1.008', 'text text2@1.008']);
    time.pause();
    expect(log.splice(0)).toEqual(['note ends@1.200', 'fx ends@1.200']);
    player.dispose();
  });

  it('stops, releases its subscription and survives a failing sink', () => {
    const clock = new ManualMessageClock(0);
    const time = transport(clock);
    const errors: unknown[] = [];
    const seen: string[] = [];
    const player = new SequencePlayer({
      read: () => line, time: time.source, clock, onError: error => errors.push(error),
      sinks: {note: {event: event => { seen.push(event.event.id); if (event.event.id === 'e1') throw new Error('sink'); }}},
    });
    player.start();
    player.start();
    expect(time.listeners.size).toBe(1);
    time.play();
    for (let at = 0; at <= 0.6; at += 0.005) clock.advance(Math.max(clock.now(), at));
    expect([seen, errors.length]).toEqual([['e1', 'e2'], 1]);
    player.stop();
    expect(time.listeners.size).toBe(0);
    clock.advance(3);
    expect(seen).toEqual(['e1', 'e2']);
    player.dispose();
    player.dispose();
    expect(() => player.start()).toThrow(/disposed/);
  });
});

describe('sequence sinks', () => {
  it('plays and releases notes it owns, and releases the held ones when invalidated', () => {
    const clock = new ManualMessageClock(0);
    const port = new NoteOutputPort({id: 'notes'});
    const heard: NoteEvent[] = [];
    new NoteInputPort({accept: event => heard.push(event)}).connect(port);
    const sink = createNoteSink({port, clock, sourceId: 'seq'});
    const track = notes([]).tracks[0]!;
    const play = (id: string, value: unknown, time: number, duration?: number) =>
      sink.event({track, event: {id, time: 0, value: value as never}, time, pass: 0, ...(duration === undefined ? {} : {duration})});
    play('a', {pitch: 60, velocity: 0.5}, 0.1, 0.4);
    play('b', 64, 0.2, 5);
    play('c', 'not a note', 0.3);
    clock.advance(1);
    expect(heard.map(event => [event.gate, event.pitch.midi, event.time, event.velocity])).toEqual([
      ['on', 60, 0.1, 0.5], ['on', 64, 0.2, 0.8], ['off', 60, expect.closeTo(0.5, 6), 0],
    ]);
    sink.invalidate!(1);
    expect(heard.at(-1)).toMatchObject({gate: 'off', pitch: {midi: 64}, time: 1});
    expect(port.held).toEqual([]);
    clock.advance(10);
    expect(heard).toHaveLength(4);
    // One handed out ahead of its time that has not begun is taken back, not ended.
    play('d', 65, 10.05, 1);
    sink.invalidate!(10.01);
    expect(heard.slice(4).map(event => [event.gate, event.pitch.midi, event.time])).toEqual([['on', 65, 10.05], ['cancel', 65, 10.05]]);
    expect(port.held).toEqual([]);
    sink.dispose();
  });

  it('does not begin a note whose end the clock refuses', () => {
    const port = new NoteOutputPort({id: 'notes'}), full = {now: () => 0, schedule: () => { throw new Error('full'); }};
    const heard: NoteEvent[] = [];
    new NoteInputPort({accept: event => heard.push(event)}).connect(port);
    const sink = createNoteSink({port, clock: full});
    expect(() => sink.event({track: notes([]).tracks[0]!, event: {id: 'a', time: 0, value: 60}, time: 0, pass: 0})).toThrow('full');
    expect([heard, port.held]).toEqual([[], []]);
    sink.dispose();
  });

  it('names a note by its track, its event and the pass, the same whenever it is played there', () => {
    const clock = new ManualMessageClock(0), port = new NoteOutputPort({id: 'notes'}), sink = createNoteSink({port, clock, sourceId: 'seq'});
    const heard: NoteEvent[] = [];
    port.subscribe(event => { if (event.gate === 'on') heard.push(event); });
    const {tracks} = createSequence({tracks: ['lead', 'bass'].map(id => ({id, kind: 'note', events: [{time: 0, value: 60}, {time: 1, value: 60}]}))});
    const [lead, bass] = tracks as [typeof tracks[number], typeof tracks[number]], [first, second] = lead.events as [typeof lead.events[number], typeof lead.events[number]];
    const play = (track: typeof lead, event: typeof first, pass: number, time: number) => sink.event({track, event, time, pass});
    play(lead, first, 0, 0.1);
    sink.invalidate!(0.05);
    play(lead, first, 0, 0.7); // taken back and played later, as a slower tempo does
    play(lead, second, 0, 1.2); play(lead, first, 1, 1.7); play(bass, bass.events[0]!, 0, 1.7);
    expect(new Set(heard.map(event => event.occurrenceId)).size).toBe(5);
    const names = heard.map(event => event.noteId);
    expect(names[0]).toEqual(expect.any(String));
    expect(names[1]).toBe(names[0]);
    expect(new Set(names).size).toBe(4);
    sink.dispose();
  });

  it('turns message values into timed messages and skips what is neither text nor number', () => {
    const sent: string[] = [];
    const sink = createMessageSink((track, value) => sent.push(`${track.id} @${value.time}: ${formatMessage(value)}`));
    const track = createSequence({tracks: [{id: 'fx', kind: 'message'}]}).tracks[0]!;
    for (const value of ['cutoff 800', 0.5, {a: 1}, '  ']) sink.event({track, event: {id: 'x', time: 0, value: value as never}, time: 2, pass: 0});
    expect(sent).toEqual(['fx @2: cutoff 800', 'fx @2: 0.5']);
  });
});
