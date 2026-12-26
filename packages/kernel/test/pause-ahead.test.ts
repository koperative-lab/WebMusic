// A pause a moment before a line whose tick, beat or event has been sent, for a
// message is sent ahead of its time and is not taken back. What counts them must
// find one for each line, and what sounds from them, which the pause took back,
// is heard when playback comes to the line.
import {afterEach, describe, expect, it} from 'vitest';
import {createSequence, SequencePlayer, type SequenceTrackInit} from '../src/sequence';
import {MUSICAL_TIME, ManualMessageClock, ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, NoteMaker, parseMessage, type TransportChange} from '../src/module';
import {Counter, Metro} from '../src/message';
import {endRigs, hundredths, quarters, sessionRig, type SessionRigOptions} from './session-rig';

afterEach(endRigs);

const box = (id: string, plugin: string, config: object) => ({id, contextId: 'root', plugin: {id: `webmusic.${plugin}`, version: '1.0.0'}, config});
const cord = (id: string, from: [string, string], to: [string, string]) => ({id, kind: 'message', from: {moduleId: from[0], port: from[1]}, to: {moduleId: to[0], port: to[1]}});
/** The timer's ticks counted from 40, each count a note of 0.1 s. */
const counted = {
  modules: [box('count', 'counter', {minimum: 40}), box('maker', 'note-maker', {duration: 100})],
  connections: [cord('a', ['metro', 'ticks'], ['count', 'trigger']), cord('b', ['count', 'count'], ['maker', 'pitch'])],
};
type Rig = Awaited<ReturnType<typeof sessionRig>>;
/** Begins of the notes heard, as `pitch@seconds of music`, played on at `start` from `place`. */
const begins = (it: Rig, start = 0, place = 0) => it.heard().map(voice => { const [pitch, times] = voice.split('@'), from = Number(times!.split('-')[0]); return `${pitch}@${hundredths(from < start - 0.05 ? from : from - start + place)}`; });
const names = (it: Rig, name: string) => it.log(name).map(text => text.split('@')[0]);

describe.each([['ahead', 0.005], ['due', 0.001]] as const)('a pause near a line, on a clock that calls %s', (clock, step) => {
  /** Played to `at`, paused, `between` done to it, and played on. */
  const world = async (at: number, options: SessionRigOptions = {}, between?: (it: Rig) => unknown) => {
    const it = await sessionRig({clock, ...counted, ...options});
    it.hear('maker');
    await it.play();
    await it.run(at, step);
    await it.session.pause();
    await it.step(1);
    await between?.(it);
    await it.step(0.1);
    const place = it.session.position;
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started();
    return {it, start, place, on: (seconds: number) => it.run(start + seconds, step)};
  };

  it.each([70, 52, 48, 40, 30, 20, 10, 5, 0, -5, -20, -60])('sends each tick, beat, bar and event once, %i ms before it, and loses no note', async before => {
    for (const [interval, every] of [['4n', 0.5], ['8n', 0.25], ['16n', 0.125]] as const) {
      const {it, start, place, on} = await world(2 - before / 1000, {metro: {interval}});
      await on(3.2 - place);
      const count = Math.floor(3.2 / every) + 1, lines = Array.from({length: count}, (_, index) => index);
      expect([it.log('ticks').length, names(it, 'beat').join(''), names(it, 'bar'), names(it, 'fx')]).toEqual([count, '1234123', ['1', '2'], lines.filter(index => index * every % 0.5 === 0).map(index => `q${index * every * 2}`)]);
      // One that had begun is cut there, and is not heard again.
      expect(begins(it, start, place), `${interval}`).toEqual(lines.map(index => `${40 + index}@${hundredths(index * every)}`));
      expect(it.errors).toEqual([]);
      endRigs();
    }
  });

  it('sends it once through several pauses, also one that comes before the start is heard', async () => {
    const {it, on} = await world(0.97, {metro: {interval: '16n'}}, async it => {
      for (const wait of [0.01, 0.03, 0.065]) { await it.session.play(); await it.step(wait); await it.session.pause(); await it.step(0.2); }
    });
    const start = it.session.scheduling.snapshot.originTime - it.started(), place = it.session.position;
    await on(0.6);
    expect(names(it, 'fx')).toEqual(['q0', 'q1', 'q2', 'q3']);
    expect(it.log('ticks')).toHaveLength(Math.floor((place + 0.6) / 0.125) + 1);
    expect(it.heard().map(voice => voice.slice(0, 2)).join()).toBe(Array.from({length: Math.floor((place + 0.6) / 0.125) + 1}, (_, index) => 40 + index).join());
    expect(start).toBeGreaterThan(1.5);
  });

  it.each([0.03, 0.01])('sends the lines and the jump of a pass once, paused %f s before that pass begins, and again in the next', async before => {
    const it = await sessionRig({clock, ...counted});
    it.hear('maker');
    await it.session.setLoop({startSeconds: 0, endSeconds: 1});
    await it.play();
    await it.run(2 - before, step);
    await it.session.pause();
    await it.step(1);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started();
    await it.run(start + 2.2, step);
    expect([names(it, 'fx').join(''), names(it, 'beat').join(''), it.log('ticks').length, it.log('loop').length]).toEqual(['q0q1q0q1q0q1q0q1q0', '121212121', 9, 4]);
    expect(begins(it, start, 2 - before)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map(index => `${40 + index}@${index / 2}`));
  });

  it('gives the line again after a seek in the pause, back over it or to the same place', async () => {
    for (const to of [0.8, 0.97]) {
      const {it, start, on} = await world(0.97, {}, it => it.session.seek(to));
      await on(1.6 - to);
      const again = clock === 'ahead' ? 1 : 0;
      expect(names(it, 'fx')).toEqual(['q0', 'q1', ...again ? ['q2'] : [], 'q2', 'q3']);
      expect([it.log('ticks').length, names(it, 'beat').length]).toEqual([4 + again, 4 + again]);
      expect(begins(it, start, to)).toEqual(['40@0', '41@0.5', `${42 + again}@1`, `${43 + again}@1.5`]);
      endRigs();
    }
  });

  it('begins anew after a stop, with what lies at the start', async () => {
    const {it, start, on} = await world(0.97, {}, it => it.session.stop());
    await on(1.1);
    const again = clock === 'ahead' ? 1 : 0;
    expect(names(it, 'fx')).toEqual(['q0', 'q1', ...again ? ['q2'] : [], 'q0', 'q1', 'q2']);
    expect(begins(it, start, 2)).toEqual(['40@0', '41@0.5', ...[0, 1, 2].map(index => `${42 + again + index}@${2 + index / 2}`)]);
  });

  it.each([[119, 1.008], [100, 1.2], [60, 1]])('begins anew with a tempo of %i set in the pause, and plays each note once', async (bpm, line) => {
    const {it, start, on} = await world(0.97, {}, it => it.send('session', `tempo ${bpm}`));
    await on(line - 0.97 + 0.1);
    const again = clock === 'ahead' ? 1 : 0;
    expect(it.log('ticks')).toHaveLength(3 + again);
    expect(begins(it, start, 0.97)).toEqual(['40@0', '41@0.5', `${42 + again}@${hundredths(line)}`]);
  });

  it.each([0.25, 0.5, 2, 4])('sends each once at a rate of %f set in the pause, and plays the note where its line lies then', async rate => {
    const {it, start, on} = await world(0.96, {}, it => it.session.setRate(rate));
    await on(0.6 / rate);
    expect([names(it, 'fx'), it.log('ticks').length]).toEqual([['q0', 'q1', 'q2', 'q3'], 4]);
    // A clock that calls when due calls up to a step late.
    const [, , line, next] = it.heard().map(voice => Number(voice.split('@')[1]!.split('-')[0]) - start);
    expect(it.heard().map(voice => voice.slice(0, 2))).toEqual(['40', '41', '42', '43']);
    expect([line, next]).toEqual([expect.closeTo(0.04 / rate, 1.7), expect.closeTo(0.54 / rate, 1.7)]);
  });

  it('sends each once with a loop round the place set in the pause, and what another way brings there', async () => {
    // Round it, the line comes as it was to.
    const round = await world(0.97, {}, it => it.session.setLoop({startSeconds: 0, endSeconds: 2}));
    await round.on(0.6);
    expect([names(round.it, 'fx'), begins(round.it, round.start, 0.97)]).toEqual([['q0', 'q1', 'q2', 'q3'], ['40@0', '41@0.5', '42@1', '43@1.5']]);
    endRigs();
    // With its end on the line that is not reached: the first line comes in its place, and one note.
    const short = await world(0.97, {}, it => it.session.setLoop({startSeconds: 0, endSeconds: 1})), again = clock === 'ahead' ? 1 : 0;
    await short.on(0.6);
    expect(names(short.it, 'fx')).toEqual(['q0', 'q1', ...again ? ['q2'] : [], 'q0', 'q1']);
    expect(begins(short.it, short.start, 0.97)).toEqual(['40@0', '41@0.5', `${42 + again}@1`, `${43 + again}@1.5`]);
  });

  it('gives a line past a jump again where the loop is taken away or changed in the pause', async () => {
    for (const loop of [null, {startSeconds: 0.5, endSeconds: 1}]) {
      const it = await sessionRig({clock, ...counted});
      it.hear('maker');
      await it.session.setLoop({startSeconds: 0, endSeconds: 1});
      await it.play();
      await it.run(0.97, step);
      await it.session.pause();
      await it.step(1);
      await it.session.setLoop(loop);
      await it.session.play();
      const start = it.session.scheduling.snapshot.originTime - it.started(), again = clock === 'ahead' ? 1 : 0;
      await it.run(start + 0.3, step);
      expect(names(it, 'fx')).toEqual(['q0', 'q1', ...again ? ['q0'] : [], loop ? 'q1' : 'q2']);
      expect(begins(it, start, 0.97)).toEqual(['40@0', '41@0.5', `${42 + again}@1`]);
      endRigs();
    }
  });

  it('is over for a note of a timer that runs free of the Session, and for one that was asked for long before', async () => {
    const free = await world(0.97, {metro: {interval: 500 as never}});
    const before = free.it.heard().length;
    await free.on(0.1);
    // The timer went on in the pause, and its notes with it.
    expect([free.it.heard().length - before, free.it.raw('ticks').every((tick, index, all) => !index || Math.abs(tick.time - all[index - 1]!.time - 0.5) < 1e-6)]).toEqual([0, true]);
    endRigs();
    const it = await sessionRig({clock, ...counted, metro: {running: false}});
    it.hear('maker');
    await it.play();
    await it.run(0.5, step);
    for (const at of [0.53, 1.2]) await it.send('maker', `${Math.round(at * 100)}`, at);
    await it.session.pause();
    await it.step(1);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started();
    await it.run(start + 1, step);
    expect(it.heard().map(voice => voice.slice(0, voice.indexOf('-')))).toEqual([`53@${hundredths(start + 0.03)}`]);
  });

  it.each([
    ['its interval set', ['interval 4n']], ['another interval set', ['interval 8n']], ['off and on', ['stop', 'start']], ['begun again', ['start']],
  ])('sends the line of a timer once with %s in the pause', async (_, messages) => {
    const {it, start, on} = await world(0.97, {}, async it => {
      for (const message of messages) {
        if (message.startsWith('interval ')) (it.runtime.getModule('metro')!.ports!().find(port => port.id === 'interval') as unknown as {receive(value: unknown): void}).receive(parseMessage(message.slice(9)));
        else await it.send('metro', message);
        await it.step(0.1);
      }
    });
    await on(0.6);
    const lines = messages[0] === 'interval 8n' ? [1, 1.25, 1.5] : [1, 1.5];
    expect([it.log('ticks').length, begins(it, start, 0.97)]).toEqual([2 + lines.length, ['40@0', '41@0.5', ...lines.map((line, index) => `${42 + index}@${line}`)]]);
  });

  it('reads a timer from where playback is that was off while it went on', async () => {
    // Off a moment before a line, on in a later pause; and off in the pause, on in one further on.
    for (const early of [true, false]) {
      const it = await sessionRig({clock, ...counted});
      it.hear('maker');
      await it.play();
      await it.run(0.97, step);
      if (early) await it.send('metro', 'stop');
      else { await it.session.pause(); await it.send('metro', 'stop'); await it.session.play(); }
      const place = it.session.position, from = it.session.scheduling.snapshot.originTime - it.started();
      await it.run((early ? 0 : from) + 3.2 - (early ? 0 : place), step);
      it.log('ticks');
      await it.session.pause();
      await it.step(0.5);
      await it.send('metro', 'start');
      const back = it.session.position;
      await it.session.play();
      const start = it.session.scheduling.snapshot.originTime - it.started();
      await it.run(start + 4.1 - back, step);
      expect([it.log('ticks').length, begins(it, start, back).slice(-2).map(note => note.split('@')[1])]).toEqual([2, ['3.5', '4']]);
      endRigs();
    }
  });

  it('gives an event once that was given ahead of a pause in which the sequence was stopped and started, and anew from another place', async () => {
    const tracks: SequenceTrackInit[] = [{id: 'fx', kind: 'message', events: [0, 1, 2, 3, 4, 5].map(index => ({time: index * 480, value: 60 + index}))}];
    const options = {tracks, connections: [cord('c', ['seq', 'events'], ['maker', 'pitch'])], modules: [box('maker', 'note-maker', {duration: 100})], metro: {running: false}};
    const same = await world(0.97, options, async it => { await it.send('seq', 'stop'); await it.step(0.1); await it.send('seq', 'start'); });
    await same.on(0.6);
    expect([names(same.it, 'fx'), begins(same.it, same.start, 0.97)]).toEqual([['60', '61', '62', '63'], ['60@0', '61@0.5', '62@1', '63@1.5']]);
    endRigs();
    // Stopped in the pause, it has nothing given once the transport went on without it, or was put elsewhere.
    const moved = await world(0.97, options, async it => { await it.send('seq', 'stop'); await it.session.seek(0.8); await it.send('seq', 'start'); });
    await moved.on(0.3);
    expect(names(moved.it, 'fx').slice(-1)).toEqual(['62']);
    expect(begins(moved.it, moved.start, 0.8)).toEqual(['60@0', '61@0.5', '62@1']);
    endRigs();
    const later = await world(0.97, options, it => it.send('seq', 'stop'));
    await later.on(0.5);
    await later.it.send('seq', 'start');
    await later.on(1.1);
    expect(names(later.it, 'fx').slice(-2)).toEqual(['63', '64']);
  });

  it('plays the notes and says the end of a sequence once', async () => {
    const lead: SequenceTrackInit = {id: 'lead', kind: 'note', events: [0, 1, 2].map(index => ({time: index * 480, duration: 96, value: {pitch: 60 + index}}))};
    const it = await sessionRig({clock, tracks: [lead, quarters(3)], length: 1440});
    await it.play();
    for (const at of [0.97, 1.47]) {
      await it.run(it.now() + at - it.session.position, step);
      await it.session.pause();
      await it.step(1);
      await it.session.play();
      await it.step(0.001);
    }
    await it.run(it.now() + 0.4, step);
    expect([it.heard().map(voice => voice.slice(0, 2)), names(it, 'fx'), it.log('done').length]).toEqual([['60', '61', '62'], ['q0', 'q1', 'q2'], 1]);
  });
});

describe('a sink of a sequence', () => {
  it('is given an event again after a pause only where it can take back what it has', async () => {
    const clock = new ManualMessageClock(0), given: string[] = [];
    let playing = true, anchor = 0, place = 0, tell: (change?: 'pause' | 'play') => void = () => {};
    const time = {tempo: () => ({bpm: 120, beatsPerBar: 4, beatUnit: 4}), playing: () => playing, position: () => playing ? place + clock.now() - anchor : place,
      timeAt: (position: number) => playing ? anchor + position - place : undefined, subscribe: (listener: typeof tell) => { tell = listener; return () => {}; }};
    const ahead = {now: () => clock.now(), schedule: (at: number, callback: (time: number) => void) => clock.schedule(at - 0.05, () => callback(at))};
    const sequence = createSequence({unit: 'seconds', tracks: ['keeps', 'returns'].map(id => ({id, kind: id, events: [{time: 1, value: 1}]}))});
    const player = new SequencePlayer({read: () => sequence, time: time as never, clock: ahead, sinks: {
      keeps: {event: ({time}) => given.push(`keeps@${hundredths(time)}`)}, returns: {event: ({time}) => given.push(`returns@${hundredths(time)}`), invalidate: () => {}},
    }});
    player.start();
    clock.advance(0.96);
    expect(given.splice(0)).toEqual(['keeps@1', 'returns@1']);
    place = time.position(); playing = false; tell('pause');
    clock.advance(3);
    anchor = 3; playing = true; tell('play');
    clock.advance(3.1);
    expect(given).toEqual(['returns@3.04']);
    player.dispose();
  });
});

describe('a transport that stands further back than it was read to', () => {
  /** A timer counted into notes, on a transport that pauses at 0.97 s and says then that it is `back` seconds before that, as one that a stream keeps waiting may. */
  it.each([[0, 3, '42@0.03'], [0.02, 3, '42@0.05'], [0.25, 4, '43@0.28']] as const)('plays one note for the line, %f s back', (back, ticks, last) => {
    const clock = new ManualMessageClock(0), ahead = {now: () => clock.now(), schedule: (at: number, callback: (time: number) => void) => clock.schedule(at - 0.05, () => callback(at)), lookahead: 0.05};
    let playing = true, anchor = 0, place = 0;
    const listeners = new Set<(change?: TransportChange, at?: number) => void>(), tell = (change: TransportChange) => { for (const listener of [...listeners]) listener(change, clock.now()); };
    const time = {
      tempo: () => ({bpm: 120, beatsPerBar: 4, beatUnit: 4}), playing: () => playing, position: () => playing ? place + clock.now() - anchor : place, barsBeatsTicks: () => ({bar: 1, beat: 1, tick: 0}),
      timeAt: (position: number) => playing ? anchor + position - place : undefined,
      passes: (from: number) => playing ? [{iteration: 0, referenceStart: from, referenceEnd: Infinity, positionStart: place + from - anchor, positionEnd: Infinity, rate: 1}] : [],
      subscribe: (listener: (change?: TransportChange, at?: number) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    };
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({create() { throw new Error('No sound here.'); }}), capabilities: new ModuleCapabilities().with(MUSICAL_TIME, time)});
    const options = {context, clock: ahead}, metro = new Metro({...options, interval: '4n', running: true}), counter = new Counter({...options, minimum: 40}), maker = new NoteMaker(options), notes = new Map<string, string>();
    let count = 0;
    metro.outputs.ticks.subscribe(value => { count++; counter.inputs.trigger.receive(value); });
    counter.outputs.count.subscribe(value => maker.inputs.pitch.receive(value));
    maker.notes.subscribe(({gate, occurrenceId, pitch, time}) => { if (gate === 'on') notes.set(occurrenceId, `${pitch.midi}@${hundredths(time - anchor)}`); else if (gate === 'cancel') notes.delete(occurrenceId); });
    metro.activate();
    const run = (to: number) => { while (clock.now() < to - 1e-9) clock.advance(Math.min(to, clock.now() + 0.005)); };
    run(0.97);
    place = 0.97 - back; playing = false; tell('pause');
    run(2);
    anchor = 2; playing = true; tell('play');
    run(2.4);
    expect([count, [...notes.values()]]).toEqual([ticks, ['40@0', '41@0.5', last]]);
    for (const module of [metro, counter, maker]) module.dispose();
  });
});
