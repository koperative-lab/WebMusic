// What is heard of notes that are given out ahead of their time, when a command
// moves the Session on the line where they begin, a moment before it or a moment
// after it. An instrument lets go of what it has at every command, so a player
// that only counted what it had given would leave holes in the music.
import {afterEach, describe, expect, it} from 'vitest';
import {ManualMessageClock, NoteOutputPort} from '../src/module';
import {createNoteSink, createSequence, type SequenceTrackInit} from '../src/sequence';
import {endRigs, hundredths, sessionRig} from './session-rig';

afterEach(endRigs);

/** Quarter notes from middle C up, each `duration` ticks long: at 120, 0.2 s of the half second to the next. */
const scale = (count = 16, duration = 192): SequenceTrackInit => ({id: 'lead', kind: 'note',
  events: Array.from({length: count}, (_, index) => ({time: index * 480, duration, value: {pitch: 60 + index, velocity: 0.8}}))});
/** The graph `from out, …, to in` of modules beside the rig's own. */
const cords = (...list: [string, string, string, string][]) => list
  .map(([from, out, to, into], index) => ({id: `c${index}`, kind: 'message', from: {moduleId: from, port: out}, to: {moduleId: to, port: into}}));
const box = (id: string, plugin: string, config: object) => ({id, contextId: 'root', plugin: {id: `webmusic.${plugin}`, version: '1.0.0'}, config});
/** A command that the message of bar 2 sends to the Session. */
const onBar2 = (text: string) => ({
  modules: [box('second', 'select', {matches: [2]}), box('say', 'message-box', {text})],
  connections: cords(['session', 'bar', 'second', 'in0'], ['second', 'out0', 'say', 'trigger'], ['say', 'message', 'session', 'command']),
});
const whole = ['60@0-0.2', '61@0.5-0.7', '62@1-1.2', '63@1.5-1.7'];

describe.each([['ahead', 0.005], ['due', 0.001]] as const)('the notes of a sequence, on a clock that calls %s', (clock, step) => {
  it.each([
    ['rate 1.25', ['64@2-2.16', '65@2.4-2.56', '66@2.8-2.96', '67@3.2-3.36', '68@3.6-3.76']],
    ['loop 0 3', ['64@2-2.2', '65@2.5-2.7', '60@3-3.2', '61@3.5-3.7']],
    // Two seconds are the third beat of the slower tempo.
    ['tempo 60', ['62@2-2.4', '63@3-3.4']],
  ])('are heard whole, and nothing beside them, when the message of a bar says %s', async (text, heard) => {
    const it = await sessionRig({clock, tracks: [scale()], ...onBar2(text)});
    await it.play();
    await it.run(3.9, step);
    expect(it.heard()).toEqual([...whole, ...heard]);
    expect(it.errors).toEqual([]);
  });

  it('are silent from the bar whose message pauses the Session, and begin with that bar when it plays on', async () => {
    const it = await sessionRig({clock, tracks: [scale(), {id: 'fx', kind: 'message', events: [{time: 1920, value: 'bar'}]}], ...onBar2('pause')});
    await it.play();
    await it.run(2.5, step);
    expect([it.session.position, it.heard()]).toEqual([expect.closeTo(2, 9), whole]);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started(), at = (seconds: number) => hundredths(start + seconds);
    await it.run(start + 0.9, step);
    expect(it.heard().slice(4)).toEqual([`64@${at(0)}-${at(0.2)}`, `65@${at(0.5)}-${at(0.7)}`]);
    // What cannot be taken back is sent once: before the pause, or, from a clock that had come to the pause first, after it.
    expect(it.log('fx')).toEqual([clock === 'ahead' ? 'bar@2' : `bar@${at(0)}`]);
  });

  it.each([
    [0.97, 'loop 0 2', ['62@1-1.2', '63@1.5-1.7', '60@2-2.2']],
    [0.97, 'rate 1', ['62@1-1.2', '63@1.5-1.7', '64@2-2.2']],
    [0.97, 'rate 1.25', ['62@0.99-1.15', '63@1.39-1.55', '64@1.79-1.95', '65@2.19-2.35']],
    // An instrument has cut the note that began a hundredth before: it begins again, and ends where it was to end.
    [1.01, 'loop 0 2', ['62@1-1.01', '62@1.01-1.2', '63@1.5-1.7', '60@2-2.2']],
    [1.01, 'rate 1.25', ['62@1-1.01', '62@1.01-1.16', '63@1.4-1.56', '64@1.8-1.96', '65@2.2-2.36']],
    // It has cut the one of a twentieth as well, which was heard, and does not begin again.
    [1.05, 'loop 0 2', ['62@1-1.05', '63@1.5-1.7', '60@2-2.2']],
  ])('are heard when, at %f s, somebody says %s', async (at, command, heard) => {
    const it = await sessionRig({clock, tracks: [scale()]});
    await it.play();
    await it.run(at, step);
    await it.send('session', command);
    await it.run(2.45, step);
    expect(it.heard()).toEqual([...whole.slice(0, 2), ...heard]);
    expect(it.errors).toEqual([]);
  });

  it.each([[0.99, [], '62', 1], [1.01, ['62@1-1.01'], '63', 1.5]] as const)('go on from a pause at %f s with what begins after it', async (at, cut, note, place) => {
    const it = await sessionRig({clock, tracks: [scale()]});
    await it.play();
    await it.run(at, step);
    await it.session.pause();
    await it.run(at + 0.4, step);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started() - it.session.position;
    await it.run(start + place + 0.3, step);
    expect(it.heard()).toEqual([...whole.slice(0, 2), ...cut, `${note}@${hundredths(start + place)}-${hundredths(start + place + 0.2)}`]);
  });

  it('sound on, each once and whole, while the tempo is dragged', async () => {
    const it = await sessionRig({clock, tracks: [scale(16, 432)]});
    await it.play();
    await it.run(0.6, step);
    for (let bpm = 119; bpm >= 110; bpm--) { await it.send('session', `tempo ${bpm}`); await it.run(it.now() + 0.02, step); }
    await it.run(3.22, step);
    // The second quarter began at half a second, and ends where 110 puts its end.
    const beat = 60 / 110, voice = (index: number) => `${60 + index}@${hundredths(index * beat)}-${hundredths((index + 0.9) * beat)}`;
    expect(it.heard()).toEqual(['60@0-0.45', `61@0.5-${hundredths(1.9 * beat)}`, voice(2), voice(3), voice(4), voice(5)]);
    expect(it.errors).toEqual([]);
  });

  it('are heard once where a note is so short that it was given out whole before the tempo changed', async () => {
    const it = await sessionRig({clock, tracks: [scale(16, 10)]});
    await it.play();
    await it.run(0.97, step);
    await it.send('session', 'tempo 119');
    await it.run(1.6, step);
    // From a clock that calls when due, the change comes before the note.
    expect(it.heard()).toEqual(['60@0-0.01', '61@0.5-0.51', clock === 'ahead' ? '62@1-1.01' : '62@1.01-1.02', '63@1.51-1.52']);
  });

  it.each([['rate 2', 2.09], ['rate 0.5', 2.38]])('are as long as they were up to the bar whose message says %s, where they begin a moment before it', async (text, end) => {
    // One is over 10 ms before the bar, and one goes on through it: taken back before it begins, or cut on the bar and begun again there.
    const near = [{time: 1901, duration: 10, value: {pitch: 70, velocity: 0.8}}, {time: 1910, duration: 192, value: {pitch: 71, velocity: 0.8}}];
    const it = await sessionRig({clock, tracks: [{id: 'lead', kind: 'note', events: near}], ...onBar2(text)});
    await it.play();
    await it.run(2.6, step);
    expect(it.heard()).toEqual(['70@1.98-1.99', ...clock === 'ahead' ? [`71@1.99-${end}`] : ['71@1.99-2', `71@2-${end}`]]);
  });

  it('begin again where a slower tempo put them ahead of playback again and a command cut them', async () => {
    const it = await sessionRig({clock, tracks: [scale()]});
    await it.play();
    await it.run(1.005, step);
    // The third beat has begun, and lies at 1.071 now: it sounds on, until a command cuts it.
    await it.send('session', 'tempo 112');
    await it.run(1.05, step);
    await it.send('session', 'rate 1');
    await it.run(1.5, step);
    expect(it.heard()).toEqual([...whole.slice(0, 2), '62@1-1.05', '62@1.07-1.29']);
  });

  it('end where a jump came while the page was held, and begin again after it, though the tempo changes before the clock calls', async () => {
    const it = await sessionRig({clock, tracks: [{id: 'lead', kind: 'note', events: [{time: 1440, duration: 1920, value: {pitch: 70, velocity: 0.8}}]}]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(1.94, step);
    it.audio.currentTime = it.started() + 2.01;
    await it.send('session', 'tempo 121');
    await it.run(3.8, step);
    expect(it.heard()).toEqual(['70@1.5-2.01', expect.stringMatching(/^70@3\.49-/)]);
  });

  it('end where a faster tempo puts their end, though the page was held as they began and a loop of their own is further on then', async () => {
    const it = await sessionRig({clock, tracks: [scale(4, 384)], length: 1920, sequence: {loop: true}});
    await it.play();
    await it.run(3.94, step);
    it.audio.currentTime = it.started() + 4.01;
    await it.send('session', 'tempo 240');
    await it.run(4.6, step);
    expect(it.heard().slice(8)).toEqual(['60@4.01-4.2', '61@4.25-4.45', expect.stringMatching(/^62@4\.5-/)]);
  });

  it.each([
    ['loop 0 3', ['70@1.48-1.53', '63@1.5-1.7']],
    // A rate set anew is a command as any other.
    ['rate 1', ['70@1.48-1.5', '60@1.5-1.7']],
  ])('are heard up to the end of a loop when somebody says %s right before its jump', async (text, heard) => {
    const {events} = scale(), it = await sessionRig({clock, tracks: [{...scale(), events: [...events, {time: 1421, duration: 48, value: {pitch: 70, velocity: 0.8}}]}]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 1.5});
    await it.play();
    await it.run(1.465, step);
    await it.send('session', text);
    await it.run(1.8, step);
    expect(it.heard()).toEqual([...whole.slice(0, 3), ...heard]);
  });

  it('are never heard over themselves, where a slower tempo goes back to one that sounds', async () => {
    const it = await sessionRig({clock, tracks: [scale(16, 960)]});
    await it.play();
    await it.run(1.51, step);
    await it.send('session', 'tempo 80');
    await it.run(3.1, step);
    // The third beat was half a second ago, and at the slower tempo it is now.
    expect(it.heard().filter(voice => /^6[23]/.test(voice))).toEqual(['62@1-1.51', '63@1.5-1.51', '62@1.51-3', expect.stringMatching(/^63@2\.25-/)]);
  });

  it('sound on where a loop of its own goes twice as fast from the beat on, and are not begun again', async () => {
    const it = await sessionRig({clock, tracks: [scale(4, 384)], length: 1920, sequence: {loop: true}});
    await it.play();
    await it.run(4.01, step);
    await it.send('session', 'tempo 240');
    await it.run(4.6, step);
    expect(it.heard().slice(8)).toEqual(['60@4-4.2', '61@4.25-4.45', expect.stringMatching(/^62@4\.5-/)]);
  });
});

describe('the sink of a note track', () => {
  const sink = () => {
    const clock = new ManualMessageClock(10), port = new NoteOutputPort({id: 'notes'}), sent: string[] = [], notes = createNoteSink({port, clock, sourceId: 'seq'});
    port.subscribe(event => sent.push(`${event.gate} ${event.pitch.midi}@${hundredths(event.time)}`));
    const track = createSequence({unit: 'seconds', tracks: [{id: 'a', kind: 'note', events: [60, 61, 62, 63].map(value => ({id: `${value}`, time: 0, value}))}]}).tracks[0]!;
    const play = (pitch: number, time: number, duration?: number) => notes.event({track, event: track.events[pitch - 60]!, time, pass: 0, ...(duration === undefined ? {} : {duration})});
    return {clock, port, notes, play, sent: () => sent.splice(0)};
  };

  it('ends what sounds and withdraws what has not begun when the timeline breaks', () => {
    const {port, notes, play, sent} = sink();
    play(60, 9.9, 1); play(61, 10.04, 1); sent();
    notes.invalidate!(10);
    expect([sent(), port.held]).toEqual([['off 60@10', 'cancel 61@10.04'], []]);
  });

  it('moves the end of what sounds on at another tempo, and leaves one without a duration the end it gave it', () => {
    const {clock, port, notes, play, sent} = sink();
    play(60, 9.9, 1); play(61, 9.95); play(62, 9.8, 1); play(63, 10.03, 1); sent();
    notes.invalidate!(10, ({event}) => event.id === '60' ? 11.4 : event.id === '61' ? Infinity : undefined);
    // Playback is no longer in the third, and the fourth is still to come.
    expect(sent()).toEqual(['off 62@10', 'cancel 63@10.03']);
    clock.advance(11.3);
    expect(sent()).toEqual(['off 61@10.05']);
    clock.advance(11.5);
    expect([sent(), port.held]).toEqual([['off 60@11.4'], []]);
  });

  it('gives a note once that went out whole before the timeline broke, and again where its instrument dropped it', () => {
    let epoch = 0;
    const clock = new ManualMessageClock(10), port = new NoteOutputPort({id: 'notes'}), sent: string[] = [];
    port.subscribe(event => sent.push(`${event.gate}@${hundredths(event.time)}`));
    const notes = createNoteSink({port, clock: {now: () => clock.now(), schedule: (time, callback) => clock.schedule(time - 0.05, () => callback(time))}, epoch: () => epoch});
    const track = createSequence({unit: 'seconds', tracks: [{id: 'a', kind: 'note', events: [{time: 0, duration: 0.01, value: 60}]}]}).tracks[0]!;
    const play = (time: number) => notes.event({track, event: track.events[0]!, time, duration: 0.01, pass: 0});
    play(10.04); clock.advance(10.01);
    expect(sent.splice(0)).toEqual(['on@10.04', 'off@10.05']);
    notes.invalidate!(10.01, () => undefined); play(10.045);
    expect(sent.splice(0)).toEqual([]);
    epoch = 1;
    notes.invalidate!(10.02); play(10.04);
    expect(sent.splice(0)).toEqual(['on@10.04']);
  });
});

describe.each([['ahead', 0.005], ['due', 0.001]] as const)('the notes a timer plays, on a clock that calls %s', (clock, step) => {
  /** Quarter notes of 0.2 s from the rig's timer, through a message box and a note maker. */
  const played = async (command?: string) => {
    const bar = command === undefined ? {modules: [], connections: []} : onBar2(command);
    const it = await sessionRig({clock, modules: [box('tick', 'message-box', {text: '72 100 200'}), box('maker', 'note-maker', {}), ...bar.modules],
      connections: [...cords(['metro', 'ticks', 'tick', 'trigger'], ['tick', 'message', 'maker', 'pitch']).map(cord => ({...cord, id: `t${cord.id}`})), ...bar.connections]});
    it.hear('maker');
    await it.play();
    return it;
  };
  const four = ['72@0-0.2', '72@0.5-0.7', '72@1-1.2', '72@1.5-1.7'];

  it('are heard though the loop is set, or the rate changed, between a tick and its time', async () => {
    const it = await played();
    await it.run(0.97, step);
    await it.send('session', 'loop 0 2');
    await it.run(1.48, step);
    await it.send('session', 'rate 1');
    await it.run(1.8, step);
    expect(it.heard()).toEqual(four);
    expect(it.times('ticks')).toEqual([0, 0.5, 1, 1.5]);
  });

  it('begin with the bar whose message pauses the Session when it plays on, unless it is put somewhere else', async () => {
    const it = await played('pause');
    await it.run(2.4, step);
    expect([it.session.position, it.heard()]).toEqual([expect.closeTo(2, 9), four]);
    // A loop set while it stands there changes nothing in that.
    await it.session.setLoop({startSeconds: 0, endSeconds: 4});
    let start = 0;
    const on = async (seconds: number) => { await it.session.play(); start = it.session.scheduling.snapshot.originTime - it.started(); await it.run(start + seconds, step); };
    const at = (seconds: number) => hundredths(start + seconds);
    await on(0.8);
    expect(it.heard().slice(4)).toEqual([`72@${at(0)}-${at(0.2)}`, `72@${at(0.5)}-${at(0.7)}`]);
    expect(it.raw('ticks')).toHaveLength(6);
    // Back to a moment before that bar, which pauses it again, and on from the middle of its first beat.
    await it.session.seek(1.9);
    await it.run(it.now() + 0.4, step);
    expect([it.session.position, it.heard().length, it.raw('ticks').length]).toEqual([expect.closeTo(2, 9), 6, 7]);
    await it.session.seek(2.2);
    await on(0.6);
    expect(it.heard().slice(6)).toEqual([`72@${at(0.3)}-${at(0.5)}`]);
    expect(it.errors).toEqual([]);
  });
});
