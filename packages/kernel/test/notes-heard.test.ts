// What is heard of notes that are given out ahead of their time, when a command
// moves the Session on the line where they begin, a moment before it or a moment
// after it. Where playback goes on, the player is in charge of its notes: what
// it leaves out is a hole in the music, and what it gives again is struck twice.
import {afterEach, describe, expect, it} from 'vitest';
import {ManualMessageClock, NoteOutputPort} from '../src/module';
import {createNoteSink, createSequence, type SequenceTrackInit} from '../src/sequence';
import {endRigs, hundredths, sessionRig, type SessionRigOptions} from './session-rig';

afterEach(endRigs);

/** Quarter notes from middle C up, each `duration` ticks long: at 120, 0.2 s of the half second to the next. */
const scale = (count = 16, duration = 192): SequenceTrackInit => ({id: 'lead', kind: 'note',
  events: Array.from({length: count}, (_, index) => ({time: index * 480, duration, value: {pitch: 60 + index, velocity: 0.8}}))});
/** A chord on bar 2 as a hand plays it: a note 30 ms before the bar, one 12 ms before it, and one on it. */
const chord: SequenceTrackInit = {id: 'lead', kind: 'note', events: [30, 12, 0].map((early, index) => ({time: 1920 - early * 0.96, duration: 192, value: {pitch: 70 + index, velocity: 0.8}}))};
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

  it('lose nothing that was to begin a moment before the bar whose message pauses the Session', async () => {
    const it = await sessionRig({clock, tracks: [chord], ...onBar2('pause')});
    await it.play();
    await it.run(2.5, step);
    const before = it.heard();
    // Told ahead, they are taken back; told on the bar, the two before it have begun.
    expect([it.session.position, before]).toEqual([expect.closeTo(2, 9), clock === 'ahead' ? [] : ['70@1.97-2', '71@1.99-2']]);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started(), at = (seconds: number) => hundredths(start + seconds);
    await it.run(start + 0.5, step);
    // They begin as they would have, before the place itself as far as they lie before it.
    expect(it.heard().slice(before.length)).toEqual([...clock === 'ahead' ? [`70@${at(-0.03)}-${at(0.17)}`, `71@${at(-0.012)}-${at(0.188)}`] : [], `72@${at(0)}-${at(0.2)}`]);
    expect(it.errors).toEqual([]);
  });

  it.each([
    [0.97, 'loop 0 2', ['62@1-1.2', '63@1.5-1.7', '60@2-2.2']],
    [0.97, 'rate 1', ['62@1-1.2', '63@1.5-1.7', '64@2-2.2']],
    // Given out before that, it begins as it was to, six thousandths later than it would now.
    [0.97, 'rate 1.25', [clock === 'ahead' ? '62@1-1.15' : '62@0.99-1.15', '63@1.39-1.55', '64@1.79-1.95', '65@2.19-2.35']],
    // At half the rate it lies 30 ms further on, and is not on its way yet.
    [0.97, 'rate 0.5', ['62@1.03-1.43', '63@2.03-2.43']],
    // One that sounds goes on, however long ago it began, and ends where its end lies now.
    [1.01, 'loop 0 2', ['62@1-1.2', '63@1.5-1.7', '60@2-2.2']],
    [1.01, 'rate 1.25', ['62@1-1.16', '63@1.4-1.56', '64@1.8-1.96', '65@2.2-2.36']],
    [1.15, 'loop 0 2', ['62@1-1.2', '63@1.5-1.7', '60@2-2.2']],
  ])('are heard once and whole when, at %f s, somebody says %s', async (at, command, heard) => {
    const it = await sessionRig({clock, tracks: [scale()]});
    await it.play();
    await it.run(at, step);
    await it.send('session', command);
    await it.run(2.45, step);
    expect(it.heard()).toEqual([...whole.slice(0, 2), ...heard]);
    expect(it.errors).toEqual([]);
  });

  it.each([
    // Four seconds end where the second pass of two does.
    ['loop 0 4', 1.2, 'loop 0 2', ['62@1-1.2', '63@1.5-1.7', '60@2-2.2', '61@2.5-2.7', '62@3-3.2']],
    // A jump that is no longer to come takes the note with it that was given for it.
    ['loop 0 2', 1.97, 'loop 0 3', ['62@1-1.2', '63@1.5-1.7', '64@2-2.2', '65@2.5-2.7', '60@3-3.2']],
    ['loop 0 2', 1.97, 'loop 1 2', ['62@1-1.2', '63@1.5-1.7', '62@2-2.2', '63@2.5-2.7', '62@3-3.2']],
    // One that comes a moment later, or sooner, brings its notes once.
    ['loop 0 2', 1.97, 'rate 0.9', ['62@1-1.2', '63@1.5-1.7', '60@2-2.23', '61@2.56-2.78', '62@3.11-3.34']],
    ['loop 0 2', 1.97, 'tempo 119', ['62@1-1.2', '63@1.5-1.7', '60@2-2.2', '61@2.5-2.71', '62@3.01-3.21']],
  ])('are heard once in every pass where %s plays, at %f s, and somebody says %s', async (loop, at, command, heard) => {
    const it = await sessionRig({clock, tracks: [scale()]});
    await it.send('session', loop);
    await it.play();
    await it.run(at, step);
    await it.send('session', command);
    await it.run(3.4, step);
    expect(it.heard()).toEqual([...whole.slice(0, 2), ...heard]);
    expect(it.errors).toEqual([]);
  });

  it('are as long as they are where they end just before a jump', async () => {
    const it = await sessionRig({clock, tracks: [{id: 'lead', kind: 'note', events: [{time: 1882, duration: 10, value: {pitch: 70, velocity: 0.8}}]}]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(4.2, step);
    expect(it.heard()).toEqual(['70@1.96-1.97', '70@3.96-3.97']);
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

  it('are heard once where they are so short that both ends of one lie within a moment of the change', async () => {
    const it = await sessionRig({clock, tracks: [scale(16, 10)]});
    await it.play();
    await it.run(0.97, step);
    await it.send('session', 'tempo 119');
    await it.run(1.6, step);
    // From a clock that calls when due, the change comes before the note.
    expect(it.heard()).toEqual(['60@0-0.01', '61@0.5-0.51', clock === 'ahead' ? '62@1-1.02' : '62@1.01-1.02', '63@1.51-1.52']);
    // At 110 the next beat lies 0.13 s further on, and is taken back whole.
    await it.run(1.99, step);
    await it.send('session', 'tempo 110');
    await it.run(2.3, step);
    expect(it.heard().slice(4)).toEqual(['64@2.18-2.19']);
  });

  // The rate changes within a step of the clock after the bar.
  it.each([['rate 2', /^71@1\.99-2\.(09|1)$/], ['rate 0.5', /^71@1\.99-2\.3[78]$/]])('sound on through the bar whose message says %s, and what is over by then is as long as it was', async (text, through) => {
    // One is over 10 ms before the bar, and one goes on through it.
    const near = [{time: 1901, duration: 10, value: {pitch: 70, velocity: 0.8}}, {time: 1910, duration: 192, value: {pitch: 71, velocity: 0.8}}];
    const it = await sessionRig({clock, tracks: [{id: 'lead', kind: 'note', events: near}], ...onBar2(text)});
    await it.play();
    await it.run(2.6, step);
    expect(it.heard()).toEqual(['70@1.98-1.99', expect.stringMatching(through)]);
  });

  it('let a key go before they strike it again, at any rate, and never at a later time', async () => {
    const again = Array.from({length: 4}, (_, index) => ({time: index * 480, duration: 480, value: {pitch: 60, velocity: 0.8}}));
    const it = await sessionRig({clock, tracks: [{id: 'lead', kind: 'note', events: again}], length: 1920, sequence: {running: true, loop: true}});
    await it.play();
    await it.run(9.7, step);
    await it.send('session', 'rate 1.05');
    await it.run(20, step);
    const gates = it.raw('notes');
    expect(gates.length).toBeGreaterThan(80);
    // A receiver that knows only the key, as a MIDI device, would let go of the note that has just begun.
    expect(gates.filter(({text}, index) => text === (index % 2 ? 'on 60' : 'off 60'))).toEqual([]);
    expect(gates.filter(({time}, index) => index && time < gates[index - 1]!.time)).toEqual([]);
  });

  it('are given once where a loop is switched off and the rate changes just before they begin', async () => {
    const it = await sessionRig({clock, tracks: [scale(16, 240)]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 4});
    await it.play();
    await it.run(2.465, step);
    await it.send('session', 'loop 0');
    await it.send('session', 'rate 1.05');
    await it.run(2.9, step);
    expect(it.log('notes').filter(text => text.startsWith('on 65'))).toEqual([expect.stringMatching(/^on 65@2\.(5|498)$/)]);
    expect(it.heard().filter(voice => voice.startsWith('65'))).toEqual(['65@2.5-2.74']);
    expect(it.errors).toEqual([]);
  });

  it('sound on where a slower tempo puts them ahead of playback again, also when a command comes before it is there', async () => {
    const it = await sessionRig({clock, tracks: [scale()]});
    await it.play();
    await it.run(1.005, step);
    // The third beat has begun, and lies at 1.071 now.
    await it.send('session', 'tempo 112');
    await it.run(1.05, step);
    await it.send('session', 'rate 1');
    await it.run(1.5, step);
    expect(it.heard()).toEqual([...whole.slice(0, 2), '62@1-1.29']);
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
    // Given once: none that ends as it begins comes before it.
    expect(it.log('notes').filter(text => text.startsWith('on 60@4'))).toEqual(['on 60@4']);
  });

  it.each([
    // The end that the jump gives the note was told already, by a clock that calls ahead of it.
    ['loop 0 3', [clock === 'ahead' ? '70@1.48-1.5' : '70@1.48-1.53', '63@1.5-1.7']],
    // A rate set anew is a command as any other.
    ['rate 1', ['70@1.48-1.5', '60@1.5-1.7']],
  ])('are heard up to the end of a loop when somebody says %s right before its jump', async (text, heard) => {
    const {events = []} = scale(), it = await sessionRig({clock, tracks: [{...scale(), events: [...events, {time: 1421, duration: 48, value: {pitch: 70, velocity: 0.8}}]}]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 1.5});
    await it.play();
    await it.run(1.465, step);
    await it.send('session', text);
    await it.run(1.8, step);
    expect(it.heard()).toEqual([...whole.slice(0, 3), ...heard]);
  });

  // The third beat, at 1 s, lies at 1.5 s at the slower tempo.
  it.each([
    ['before a note that sounds: it is ended, and begins again', 1.49, ['62@1-1.49', '62@1.5-3']],
    ['into a note that sounds: it sounds on', 1.51, ['62@1-3', '63@1.5-1.51']],
  ])('are never heard over themselves, where a slower tempo goes back to a moment %s', async (_, at, heard) => {
    const it = await sessionRig({clock, tracks: [scale(16, 960)]});
    await it.play();
    await it.run(at, step);
    await it.send('session', 'tempo 80');
    await it.run(3.1, step);
    expect(it.heard().filter(voice => /^6[23]/.test(voice))).toEqual([...heard, expect.stringMatching(/^63@2\.25-/)]);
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

describe.each([['a sequence', false], ['a note maker', true]])('a chord of %s that a pause for the bar takes back before it sounds', (_, made) => {
  /** The chord as notes of the sequence, or as messages to a module that makes notes of them. */
  const played = async (track = chord) => {
    const it = await sessionRig({clock: 'ahead', ...(made ? {tracks: [{...track, kind: 'message', events: track.events!.map(({value, ...event}) => ({...event, value: String((value as {pitch: number}).pitch)}))}],
      modules: [box('maker', 'note-maker', {duration: 200})], connections: cords(['seq', 'events', 'maker', 'pitch'])} : {tracks: [track]})});
    if (made) it.hear('maker');
    return it;
  };
  /** Paused on bar 2, told 35 ms before it, and playing on from there; `between` and `after` are done while it stands and once it plays on. */
  const heard = async (between?: (it: Awaited<ReturnType<typeof sessionRig>>) => unknown, after?: typeof between, seconds = 0.5) => {
    const it = await played();
    await it.play();
    await it.run(1.965);
    await it.session.pause(it.started() + 2);
    await it.run(2.4);
    expect([it.session.position, it.heard()]).toEqual([expect.closeTo(2, 9), []]);
    await between?.(it);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started();
    await after?.(it);
    await it.run(start + seconds);
    expect(it.errors).toEqual([]);
    return it.heard().map(voice => { const [pitch, times] = voice.split('@'); return `${pitch}@${hundredths(Number(times!.split('-')[0]) - start)}`; });
  };

  it('is heard when playback goes on, as it was played', async () => {
    expect(await heard()).toEqual(['70@-0.03', '71@-0.01', '72@0']);
  });

  it('is heard once, also where another command comes before it sounds', async () => {
    // A note that a message asked for keeps the time of the message.
    expect(await heard(undefined, async it => { await it.step(0.01); await it.session.setRate(1.25); })).toEqual(['70@-0.03', '71@-0.01', '72@0']);
    expect(await heard(undefined, async it => { await it.step(0.01); await it.send('session', 'tempo 119'); })).toEqual(['70@-0.03', '71@-0.01', made ? '72@0' : '72@0.02']);
    // At 100 the bar begins 0.4 s further on, and playback is not there yet.
    if (!made) expect(await heard(undefined, async it => { await it.step(0.01); await it.send('session', 'tempo 100'); })).toEqual(['70@0.36', '71@0.39', '72@0.4']);
    // Paused again before it, and played on 0.11 s after the first time.
    expect(await heard(undefined, async it => { await it.step(0.01); await it.session.pause(); await it.step(0.1); await it.session.play(); }, 0.7)).toEqual(['70@0.08', '71@0.1', '72@0.11']);
  });

  it('comes where another tempo puts it, and not at all where playback is put somewhere else', async () => {
    // At 119 the bar begins 17 ms further on, and at 60 two seconds.
    expect(await heard(it => it.send('session', 'tempo 119'))).toEqual(['70@-0.01', '71@0', '72@0.02']);
    expect(await heard(it => it.send('session', 'tempo 60'), undefined, 2.5)).toEqual(['70@1.94', '71@1.98', '72@2']);
    // At 240 it lies a second behind.
    expect(await heard(it => it.send('session', 'tempo 240'))).toEqual([]);
    expect(await heard(it => it.session.seek(2.1))).toEqual([]);
  });

  it('is of the pass before where a loop jumps there, and over', async () => {
    const it = await played({...chord, events: [{time: 0, duration: 192, value: {pitch: 60}}, ...chord.events!.slice(0, 2)]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(1.965);
    await it.session.pause(it.started() + 2);
    await it.run(2.4);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started();
    await it.run(start + 0.5);
    expect(it.heard()).toEqual(['60@0-0.2', `60@${hundredths(start)}-${hundredths(start + 0.2)}`]);
  });
});

describe('a note whose sound is on its way when the tempo changes', () => {
  // The instrument has sounded the next 12 ms already, as in a browser: what it takes back before that is heard for a moment.
  const heardAt = async (at: number, text: string, options: Partial<SessionRigOptions> = {}) => {
    const it = await sessionRig({clock: 'ahead', tracks: [scale()], sounded: 0.012, ...options});
    await it.play();
    await it.run(at);
    await it.send('session', text);
    await it.run(1.4);
    expect(it.errors).toEqual([]);
    return it.heard().slice(2);
  };

  it.each([
    // The third note comes 8 ms later at 119, as much sooner at 121, and 91 ms later at 110: the same beat to the ear.
    ['tempo 119', '62@1-1.21'],
    ['tempo 121', '62@1-1.19'],
    ['tempo 110', '62@1-1.31'],
  ])('begins as it was to, once, and lasts to its new end: %s', async (text, heard) => {
    for (const at of [0.985, 0.99, 0.995]) expect(await heardAt(at, text), `at ${at}`).toEqual([heard]);
  });

  it('is taken back while there is time for that, where the change moves it so far that one hears it', async () => {
    expect(await heardAt(0.97, 'tempo 117')).toEqual(['62@1.03-1.23']);
    expect(await heardAt(0.97, 'tempo 119')).toEqual(['62@1-1.21']);
  });

  it('is heard where it is so short that the other tempo has passed over all of it', async () => {
    // At 130 it lies 62 ms behind playback, and lasts 55: half of a twentieth of a second is heard of it.
    expect(await heardAt(0.985, 'tempo 130', {tracks: [scale(16, 58)]})).toEqual([expect.stringMatching(/^62@1-1\.0[23]$/), '63@1.38-1.44']);
  });
});

describe('a note that is over', () => {
  it.each([['rate 1.01', 0.516], ['loop 0 8', 0.516], ['tempo 121', 0.52]])('is not heard again: %s', async (text, at) => {
    // Ten milliseconds long, and over for a moment.
    const it = await sessionRig({clock: 'ahead', tracks: [scale(16, 10)]});
    await it.play();
    await it.run(at);
    await it.send('session', text);
    await it.run(0.9);
    expect(it.heard()).toEqual(['60@0-0.01', '61@0.5-0.51']);
  });
});

describe('a note that comes late', () => {
  it.each([[0.07, 0.94], [0.08, 0.93], [0.12, 0.93]])('comes again at its new place, where a slower tempo ends it before it is heard: a page held for %f s', async (held, from) => {
    const it = await sessionRig({clock: 'ahead', tracks: [scale(16, 240)]});
    await it.play();
    await it.run(from);
    it.audio.currentTime += held;
    await it.send('session', 'tempo 60');
    await it.run(4.5);
    expect(it.heard()).toEqual(['60@0-0.25', '61@0.5-0.75', '62@2-2.5', '63@3-3.5', expect.stringMatching(/^64@4-/)]);
  });

  it.each([
    // Half of a short one is heard at least, from when it comes.
    [0.04, '61@0.54-0.56'],
    [0.08, '61@0.54-0.58'],
    [0.2, '61@0.54-0.7'],
  ])('is heard, however short: %f s', async (seconds, heard) => {
    const it = await sessionRig({clock: 'ahead', tracks: [scale(16, seconds * 960)]});
    await it.play();
    await it.run(0.44);
    await it.step(0.1);
    await it.run(0.9);
    expect(it.heard().slice(1)).toEqual([heard]);
  });

  it('is not heard past the jump of a loop that has come by then', async () => {
    const it = await sessionRig({clock: 'ahead', tracks: [{id: 'lead', kind: 'note', events: [{time: 0, duration: 48, value: 60}, {time: 912, duration: 24, value: 61}]}]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 1});
    await it.play();
    await it.run(0.89);
    // The second note was for 0.95 s, and the pass is over.
    await it.step(0.12);
    await it.run(1.5);
    expect(it.heard()).toEqual(['60@0-0.05', '60@1.01-1.05']);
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
    notes.retime!(10, ({event}) => event.id === '60' ? 11.4 : event.id === '61' ? Infinity : undefined);
    // Playback is no longer in the third, and the fourth is still to come.
    expect(sent()).toEqual(['off 62@10', 'cancel 63@10.03']);
    clock.advance(11.3);
    expect(sent()).toEqual(['off 61@10.05']);
    clock.advance(11.5);
    expect([sent(), port.held]).toEqual([['off 60@11.4'], []]);
  });

  it('takes back a note whole however short it is, for it tells its end no sooner than its sound is on its way', () => {
    const clock = new ManualMessageClock(10), port = new NoteOutputPort({id: 'notes'}), sent: string[] = [];
    port.subscribe(event => sent.push(`${event.gate}@${hundredths(event.time)}`));
    const notes = createNoteSink({port, clock: {now: () => clock.now(), schedule: (time, callback) => clock.schedule(time - 0.05, () => callback(time))}});
    const track = createSequence({unit: 'seconds', tracks: [{id: 'a', kind: 'note', events: [{time: 0, duration: 0.01, value: 60}]}]}).tracks[0]!;
    const play = (time: number) => notes.event({track, event: track.events[0]!, time, duration: 0.01, pass: 0});
    play(10.04); clock.advance(10.01);
    expect(sent.splice(0)).toEqual(['on@10.04']);
    notes.retime!(10.01, () => undefined); play(10.09);
    expect(sent.splice(0)).toEqual(['cancel@10.04', 'on@10.09']);
    clock.advance(10.06);
    expect(sent).toEqual([]);
    clock.advance(10.075);
    expect([sent.splice(0), port.held]).toEqual([['off@10.1'], []]);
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
