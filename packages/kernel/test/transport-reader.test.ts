// Reading a transport ahead of time (DEC-077, DEC-143): the passes a Session
// lends, the next place in them, and a reader that gives each line of a grid
// once, whatever moves the Session between giving it and the line's time.
import {afterEach, describe, expect, it} from 'vitest';
import {
  GridReader, MUSICAL_TIME, ManualMessageClock, ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, createMusicalTimeSource, nextPlace, parseMessage, passTimeAt, transportPasses,
  type GridLine, type Message, type MusicalTimeSource, type TransportChange, type TransportPass,
} from '../src/module';
import {GridWait, Metro, Quantizer, TimedCommands} from '../src/message';
import {musicalTimeOf} from '../src/message/session-time';
import {SequencePlayer, createSequence} from '../src/sequence';
import {whenDue} from '../src/module/transport-reader';
import {SessionTransport} from '../src/session';
import {createMusicalTempo} from '../src/transport';

const round = (value: number) => Math.round(value * 1e6) / 1e6;
const sessions: SessionTransport[] = [];
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); });

/** A Session at 120 on a clock moved by hand, that starts at once, and its musical time. */
function world() {
  const at = {now: 10}, tempo = {bpm: 120};
  const session = new SessionTransport(() => at.now, {leadInSeconds: 0, driftCheckIntervalMs: 0});
  sessions.push(session);
  const time = createMusicalTimeSource(session, () => createMusicalTempo(tempo));
  return {at, session, time, tempo(bpm: number) { tempo.bpm = bpm; time.notify(); }};
}

describe('the passes of a transport', () => {
  it('lends each pass of the loop whole, from the one a clock time lies in, and one without an end where none loops', async () => {
    const {at, session, time} = world();
    const read = (from: number, count: number) => {
      const found: TransportPass[] = [];
      for (const pass of time.passes!(from)) { found.push(pass); if (found.length === count) break; }
      return found.map(pass => [pass.iteration, pass.referenceStart, pass.referenceEnd, pass.positionStart, pass.positionEnd].map(round));
    };
    expect(read(10, 3)).toEqual([]);
    await session.play();
    expect(read(10, 3)).toEqual([[0, 10, Infinity, 0, Infinity]]);
    await session.setLoop({startSeconds: 1, endSeconds: 3});
    // The way into the loop belongs to its first pass.
    expect(read(10, 3)).toEqual([[0, 10, 13, 0, 3], [1, 13, 15, 1, 3], [2, 15, 17, 1, 3]]);
    at.now = 24.5;
    await session.setRate(2);
    // 14.5 s after the start: the seventh pass, a second and a half into it, at twice the pace from here on.
    expect(read(24.5, 2)).toEqual([[6, 24.5, 24.75, 2.5, 3], [7, 24.75, 25.75, 1, 3]]);
  });

  it('says when the pass now playing reaches a position, in any pass', async () => {
    const {at, session, time} = world();
    expect(time.timeAt(1)).toBeUndefined();
    await session.setLoop({startSeconds: 0, endSeconds: 2});
    await session.play();
    at.now = 15.25;
    expect(time.position()).toBeCloseTo(1.25, 9);
    expect([time.timeAt(1.25), time.timeAt(1.5), time.timeAt(1)].map(value => round(value!))).toEqual([15.25, 15.5, 15]);
  });

  it('tells what moved the Session, once for each command, and at a jump of the loop nothing', async () => {
    const {at, session, time, tempo} = world(), heard: (TransportChange | undefined)[] = [];
    const release = time.subscribe(change => heard.push(change));
    expect(heard).toEqual([]);
    await session.setLoop({startSeconds: 0, endSeconds: 1});
    await session.play();
    at.now = 14.5;
    await session.setRate(0.5);
    tempo(90);
    await session.seek(0.5);
    await session.pause();
    await session.stop();
    expect(heard).toEqual(['loop', 'play', 'rate', 'tempo', 'seek', 'pause', 'stop']);
    release();
    await session.play();
    expect(heard).toHaveLength(7);
  });

  it('tells the time a change is for: now, or the moment ahead or ago it came with, and never before the one it follows', async () => {
    const {at, session} = world(), heard: (string | number)[][] = [];
    let bpm = 120;
    const time = createMusicalTimeSource(session, () => createMusicalTempo({bpm}), tempo => { bpm = tempo.bpm!; time.notify(); });
    time.subscribe((change, when) => heard.push([change!, round(when!)]));
    // A module that was given a Session of its own is told the time of a tempo it was lent, too.
    const own: (string | number)[][] = [];
    musicalTimeOf(session, time, undefined).subscribe((change, when) => own.push([change!, round(when!)]));
    await session.play();
    at.now = 11;
    await session.pause(10.98);
    await session.play();
    at.now = 12;
    await session.setRate(2);
    await session.pause(12.02);
    at.now = 12.01;
    // The pause is still to come, and nothing acts before it.
    await session.setLoop({startSeconds: 0, endSeconds: 8});
    time.setTempo!({bpm: 100});
    // A seek leaves nothing of what was to come.
    await session.seek(4);
    time.setTempo!({bpm: 110}, 12.05);
    time.setTempo!({bpm: 120}, 11.99);
    // It is made now, whatever time further ahead it comes with.
    time.setTempo!({bpm: 100}, 12.2);
    await session.stop();
    expect(heard).toEqual([['play', 10], ['pause', 10.98], ['play', 11], ['rate', 12], ['pause', 12.02], ['loop', 12.02], ['tempo', 12.02], ['seek', 12.01], ['tempo', 12.05], ['tempo', 12.01], ['tempo', 12.01], ['stop', 12.01]]);
    expect(own).toEqual(heard);
  });

  it('ends the row of a loop that is too short to follow', async () => {
    const {at, session, time} = world(), count = () => { let count = 0; for (const pass of transportPasses(time, at.now)) if (pass && ++count === 5) break; return count; };
    await session.play();
    await session.setLoop({startSeconds: 0, endSeconds: 0.001});
    at.now += 0.0004;
    expect(count()).toBe(5);
    await session.setLoop({startSeconds: 0, endSeconds: 0.0009});
    at.now += 0.0002;
    expect(count()).toBe(1);
  });

  it('reckons one pass without an end for a source that lends none', () => {
    const source = {playing: () => true, position: () => 3, timeAt: (position: number) => 10 + (position - 3) / 2};
    const [pass, ...more] = transportPasses(source, 10);
    expect([pass!.positionStart, pass!.referenceStart, pass!.referenceEnd, pass!.rate, more.length]).toEqual([3, 10, Infinity, 2, 0]);
    expect(passTimeAt(pass!, 5)).toBe(11);
    expect([...transportPasses({...source, playing: () => false}, 10)]).toEqual([]);
  });
});

describe('the next place playback reaches', () => {
  /** Whole seconds. */
  const seconds = (position: number, inclusive: boolean) => ({position: inclusive ? Math.ceil(position) : Math.floor(position) + 1});

  it('is in the pass now or in the next one, with its time, and never at the end of a pass', async () => {
    const {at, session, time} = world();
    await session.setLoop({startSeconds: 0, endSeconds: 2});
    await session.play();
    at.now = 14.5; // The third pass, half a second in.
    const next = (options?: Parameters<typeof nextPlace>[2]) => { const place = nextPlace(transportPasses(time, at.now), seconds, options); return place && [round(place.position), round(place.time), place.jump ?? false]; };
    expect(next()).toEqual([1, 15, false]);
    // 2 s is where the next pass begins.
    expect(next({from: 1.2})).toEqual([0, 16, false]);
    expect(next({from: 1, inclusive: false})).toEqual([0, 16, false]);
    // With the jumps, the jump comes before the place it lands on.
    expect(next({from: 1.2, jumps: true})).toEqual([0, 16, true]);
  });

  it('is nowhere when no pass has one, or when they are too short to follow', async () => {
    const {at, session, time} = world();
    await session.setLoop({startSeconds: 0.2, endSeconds: 0.8});
    await session.seek(0.3);
    await session.play();
    expect(nextPlace(transportPasses(time, at.now), seconds)).toBeUndefined();
    await session.setLoop({startSeconds: 0, endSeconds: 0.0002});
    at.now += 0.00031;
    expect(nextPlace(transportPasses(time, at.now), seconds)).toBeUndefined();
  });
});

describe('a grid read ahead of time', () => {
  /** Reads what comes up to `ahead` seconds from now, as something that schedules sound does. */
  function reading(time: MusicalTimeSource, now: () => number, ahead: number, jumps = false) {
    const heard: string[] = [];
    const reader = new GridReader<GridLine>(time, now, () => 'beat', {jumps});
    reader.start();
    const read = () => {
      for (let line = reader.next(); line && line.time < now() + ahead; line = reader.next()) {
        reader.take(line);
        heard.push(`${line.jump ? 'jump' : `${line.bar}.${line.beat}`}@${round(line.time)}`);
      }
    };
    time.subscribe(change => { reader.changed(change); read(); });
    return {heard, reader, read};
  }
  const until = (at: {now: number}, to: number, read: () => void, step = 0.01) => { while (at.now < to - 1e-9) { at.now = Math.min(to, at.now + step); read(); } };

  it('gives each line once in every pass, and the jumps before the lines they land on', async () => {
    const {at, session, time} = world(), {heard, read} = reading(time, () => at.now, 0.05, true);
    await session.setLoop({startSeconds: 0, endSeconds: 1});
    await session.play();
    until(at, 12.6, read);
    expect(heard).toEqual(['1.1@10', '1.2@10.5', 'jump@11', '1.1@11', '1.2@11.5', 'jump@12', '1.1@12', '1.2@12.5']);
  });

  it('does not give again what a change finds still ahead, and goes on after it', async () => {
    const {at, session, time, tempo} = world(), {heard, read} = reading(time, () => at.now, 0.05);
    await session.play();
    until(at, 10.46, read);
    expect(heard).toEqual(['1.1@10', '1.2@10.5']);
    // The second beat is given, and 40 ms away: at half the pace it is 80 ms away, and is not given twice.
    await session.setRate(0.5);
    // Two changes on each other's heels are no other case.
    await session.setRate(0.6);
    until(at, 11.5, read);
    expect(heard.slice(2)).toEqual([`1.3@${round(10.46 + 0.54 / 0.6)}`]);
    // Another tempo puts the third beat, which was given, elsewhere in the seconds; the fourth comes next.
    tempo(119);
    until(at, 12.4, read);
    expect(heard.slice(3)).toEqual([`1.4@${round(10.46 + (3 * 60 / 119 - 0.46) / 0.6)}`]);
  });

  it('gives a line late, and not never, when another tempo puts it a moment behind', async () => {
    const {at, session, time, tempo} = world(), {heard, read} = reading(time, () => at.now, 0.01);
    await session.play();
    // At 1.96 s the fifth beat is 40 ms away; at 125 to the quarter it lies at 1.92 s.
    until(at, 11.96, read);
    tempo(125);
    until(at, 12.5, read);
    expect(heard.slice(3)).toEqual(['1.4@11.5', '2.1@11.92', '2.2@12.4']);
  });

  it('gives only what lies ahead when a tempo carries playback past more than a moment', async () => {
    const {at, session, time, tempo} = world(), {heard, read} = reading(time, () => at.now, 0.01);
    await session.play();
    until(at, 11.7, read);
    // From beat 4 of bar 1 to beat 3 of bar 2, at 240: the beats between were passed over.
    tempo(240);
    until(at, 12, read);
    expect(heard.slice(4)).toEqual(['2.4@11.75', '3.1@12']);
  });

  it('goes on through a jump though something changes a hair before it, and gives the jump once', async () => {
    const wrong: string[] = [];
    for (const period of [0.7, 1 / 3, 1.1]) for (const rate of [1, 0.7, 1.3]) for (const pass of [1, 2, 5, 9]) for (const before of [0, 1e-12, 1e-9, 5e-8, 2e-6]) for (const change of ['tempo', 'rate', 'loop']) {
      const {at, session, time, tempo} = world(), heard: string[] = [];
      tempo(300);
      const reader = new GridReader<GridLine>(time, () => at.now, () => '16n', {jumps: true});
      const read = () => { for (let line = reader.next(); line && line.time < at.now + 0.05; line = reader.next()) { reader.take(line); if (line.jump) heard.push(`${line.pass.iteration}`); } };
      time.subscribe(kind => { reader.changed(kind); read(); });
      reader.start();
      await session.setLoop({startSeconds: 0, endSeconds: period});
      await session.setRate(rate);
      await session.play();
      const jump = 10 + pass * period / rate;
      while (at.now < jump - 0.02) { at.now += 0.01; read(); }
      at.now = jump - before;
      read();
      if (change === 'tempo') tempo(299);
      if (change === 'rate') await session.setRate(rate * 1.001);
      if (change === 'loop') await session.setLoop({startSeconds: 0.01, endSeconds: period});
      // On through the next jump as well.
      for (const end = jump + period / rate + 0.02; at.now < end;) { at.now += 0.01; read(); }
      if (heard.length !== pass + 1 || !reader.next()) wrong.push(`${change} ${before} s before the end of pass ${pass} of ${period} s at ${rate}: ${heard.length - pass - 1} too many`);
      session.dispose();
    }
    expect(wrong).toEqual([]);
  }, 30_000);

  it('goes on after a line it was paused on, and begins with it after a seek there', async () => {
    const {at, session, time} = world(), {heard, read} = reading(time, () => at.now, 0.05);
    await session.play();
    until(at, 10.5, read);
    await session.pause();
    expect(session.position).toBeCloseTo(0.5, 9);
    at.now = 20;
    await session.play();
    until(at, 20.6, read);
    expect(heard).toEqual(['1.1@10', '1.2@10.5', '1.3@20.5']);
    await session.seek(1);
    until(at, 20.7, read);
    expect(heard.slice(3)).toEqual(['1.3@20.6']);
  });

  it('gives again after a pause what was given ahead of it only where that is taken back', async () => {
    for (const back of [false, true]) {
      const {at, session, time} = world(), {heard, reader, read} = reading(time, () => at.now, 0.05);
      await session.play();
      until(at, 10.46, read);
      // The second beat is on its way when playback stops 40 ms short of it. A sound is silenced, and sounds when playback comes to it; a message has been sent.
      await session.pause();
      if (back) reader.back();
      at.now = 20;
      await session.play();
      until(at, 20.6, read);
      expect(heard).toEqual(['1.1@10', '1.2@10.5', ...back ? ['1.2@20.04'] : [], '1.3@20.54']);
    }
  });

  it('goes on from now when it wakes long after its time, with no backlog', async () => {
    const {at, session, time} = world(), {heard, read} = reading(time, () => at.now, 0.01);
    await session.setLoop({startSeconds: 0, endSeconds: 2});
    await session.play();
    until(at, 10.6, read);
    at.now = 21.51;
    read();
    until(at, 22.1, read);
    expect(heard).toEqual(['1.1@10', '1.2@10.5', '1.4@21.5', '1.1@22']);
  });

  it('follows a loop cleared, set and moved with a line on its way', async () => {
    const {at, session, time} = world(), {heard, read} = reading(time, () => at.now, 0.05, true);
    await session.setLoop({startSeconds: 0, endSeconds: 1});
    await session.play();
    until(at, 10.96, read);
    expect(heard).toEqual(['1.1@10', '1.2@10.5', 'jump@11', '1.1@11']);
    // Without the loop the third beat comes at that moment. One has been given for it.
    await session.setLoop(null);
    until(at, 11.96, read);
    expect(heard.slice(4)).toEqual(['1.4@11.5', '2.1@12']);
    // A loop of a second and a half puts playback at 0.46 s, and its second beat at the moment the bar was given for.
    await session.setLoop({startSeconds: 0, endSeconds: 1.5});
    until(at, 12.6, read);
    expect(heard.slice(6)).toEqual(['1.3@12.5']);
  });
});

describe('waiting for a time to have come', () => {
  /** A clock that calls 50 ms ahead and says the time asked for, as the audio clock does. */
  const early = (clock: ManualMessageClock) => ({now: () => clock.now(), schedule: (time: number, callback: (at: number) => void) => clock.schedule(Math.max(clock.now(), time - 0.05), () => callback(time))});

  it('calls once the clock is there, on one that calls ahead and does not say by how much', () => {
    const clock = new ManualMessageClock(0), called: number[][] = [];
    const run = (to: number) => { for (let at = clock.now(); at < to - 1e-9;) clock.advance(at = Math.min(to, at + 0.005)); };
    whenDue(early(clock), 1, time => called.push([time, round(clock.now())]));
    const cancel = whenDue(early(clock), 1.2, time => called.push([time, clock.now()]));
    run(1.1);
    expect(called).toEqual([[1, 1]]);
    cancel();
    run(2);
    expect(called).toHaveLength(1);
  });

  it('waits as long as the clock was held, and does it when the clock is stepped', () => {
    const clock = new ManualMessageClock(0), called: number[] = [];
    whenDue(clock, 1, time => called.push(round(time)));
    clock.advance(0.4);
    clock.hold();
    clock.advance(3);
    expect(called).toEqual([]);
    clock.resume();
    clock.advance(3.5);
    expect(called).toEqual([]);
    clock.advance(3.7);
    expect(called).toEqual([3.6]);
    whenDue(clock, 9, time => called.push(round(time)));
    clock.hold();
    clock.step();
    expect(called).toHaveLength(2);
  });
});

describe('a line given just before a pause', () => {
  /** Paused at 1.03 s, 30 ms after a beat, and played on a second later, once `between` was done to it: the beats of the next 0.2 s, from there. */
  const beats = async (between: (it: ReturnType<typeof world>) => unknown) => {
    const it = world(), {at, session, time} = it, reader = new GridReader(time, () => at.now, () => 'beat'), given: number[] = [];
    const read = () => { for (let line = reader.next(); line && line.time < at.now + 0.05; line = reader.next()) { reader.take(line); given.push(round(line.time - 12.03)); } };
    const run = (to: number) => { while (at.now < to - 1e-9) { at.now = Math.min(to, at.now + 0.005); read(); } };
    time.subscribe((change, when) => { reader.changed(change, when); read(); });
    await session.play();
    reader.start(); read(); run(11.03);
    await session.pause();
    run(12.03);
    given.length = 0;
    await between(it);
    await session.play();
    run(12.18);
    return given;
  };

  it('is not given again where another tempo puts it ahead by a moment, and is where that is more', async () => {
    // At 115 the beat lies at 1.043 s, and at 100 at 1.2 s.
    expect(await beats(it => it.tempo(115))).toEqual([]);
    expect(await beats(it => it.tempo(100))).toEqual([0.17]);
  });

  it('is given where a loop, set in the pause, puts playback before it', async () => {
    // From 1.03 to 0.48 s, and the beat to half a second.
    expect(await beats(async ({session, tempo}) => { await session.setLoop({startSeconds: 0, endSeconds: 0.55}); tempo(240); })).toEqual([0.02, 0.07]);
  });
});

describe('a line that a held page has not called for yet', () => {
  it('is still to come where a pause for its own time takes it before it is given', async () => {
    const {at, session, time, tempo} = world(), reader = new GridReader(time, () => at.now, () => 'beat');
    time.subscribe((change, when) => reader.changed(change, when));
    await session.play();
    reader.start();
    for (let line = reader.next()!; line.time < 10.9; line = reader.next()!) { at.now = line.time; reader.take(line); }
    // The third beat was at 11 s. The page wakes, and someone slows the tempo before the clock calls for it.
    at.now = 11.02;
    tempo(119);
    expect(round(reader.next()!.time - 10)).toBe(1);
    await session.pause(11);
    expect(reader.next()).toBeUndefined();
    at.now = 12;
    await session.play();
    expect(reader.next()!.time - 12).toBeCloseTo(120 / 119 - 1, 9);
  });
});

describe('a clock time that lies any number of passes ahead', () => {
  /** A beat of the Session far from now, as a time given in milliseconds is. */
  const FAR = 1e9 + 0.5;
  /** A Session that plays a loop of a second, with a count of the passes that are read of it: one who goes through them all is stopped. */
  async function looping() {
    const {at, session, time: own} = world(), clock = new ManualMessageClock(at.now), heard: number[] = [];
    let bpm = 120, read = 0;
    const lent = createMusicalTimeSource(session, () => createMusicalTempo({bpm}), tempo => { bpm = tempo.bpm!; lent.notify(); });
    const time: MusicalTimeSource = {...lent, *passes(from) { for (const pass of own.passes!(from)) { if (++read > 500) throw new Error('It goes through every pass.'); yield pass; } }};
    await session.setLoop({startSeconds: 0, endSeconds: 1});
    await session.play();
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({create() { throw new Error('No sound here.'); }}), session, capabilities: new ModuleCapabilities().with(MUSICAL_TIME, time)});
    return {at, session, time, clock, heard, options: {clock, context}, advance(to: number) { at.now = to; clock.advance(to); }};
  }
  type World = Awaited<ReturnType<typeof looping>>;
  const ticks = (value: Message) => value.time!;

  it.each<[string, (world: World) => void]>([
    ['a timer', ({options, heard}) => { const metro = new Metro({...options, interval: '4n'}); metro.outputs.ticks.subscribe!((value: Message) => heard.push(ticks(value))); metro.activate(); metro.start(FAR - 0.2); }],
    ['what waits for a line', ({time, clock, heard}) => { const wait = new GridWait(time, clock); expect(wait.landing('beat', FAR - 0.2)).toBeCloseTo(FAR, 5); wait.add('beat', at => heard.push(at), {from: FAR - 0.2}); }],
    ['a quantizer', ({options, heard}) => { const quantizer = new Quantizer(options); quantizer.outputs.message.subscribe!((value: Message) => heard.push(ticks(value))); quantizer.activate(); quantizer.inputs.message.receive({...parseMessage('now'), time: FAR - 0.2}); }],
    ['a sequence', ({time, clock, heard}) => {
      const sequence = createSequence({unit: 'seconds', length: 1, tracks: [{id: 'fx', kind: 'message', events: [{time: 0.5, value: 'x'}]}]});
      new SequencePlayer({read: () => sequence, time, clock, sinks: {message: {event: ({time}) => heard.push(time)}}}).start(FAR - 0.2);
    }],
  ])('is found by %s without going through those before it, whatever changes meanwhile', async (_, start) => {
    const far = await looping(), {session, time, heard, advance} = far;
    start(far);
    advance(12);
    expect(heard).toEqual([]);
    await session.setRate(1);
    time.setTempo!({bpm: 120}, 1e6);
    advance(FAR);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toBeCloseTo(FAR, 5);
  });

  it('is found by a reader of its own, and nothing comes at a time that no clock can count to', async () => {
    const {at, time} = await looping(), reader = new GridReader(time, () => at.now, () => 'beat');
    reader.start(FAR - 0.2);
    expect(reader.next()!.time).toBeCloseTo(FAR, 5);
    for (const never of [1e300, Infinity]) { reader.start(never); expect(reader.next()).toBeUndefined(); }
    reader.start();
    expect(reader.next()!.time).toBe(10);
  });
});

describe('commands that come with a time (DEC-141)', () => {
  /** A clock that calls 50 ms ahead, as the audio clock does, or as told, and the commands run on it. */
  function commands(lead?: number, {lookahead = 0.05, says = false} = {}) {
    const done: string[] = [], clock = new ManualMessageClock(10, error => done.push(String(error)));
    const ahead = {now: () => clock.now(), schedule: (time: number, callback: (at: number) => void) => clock.schedule(time - lookahead, () => callback(time)), ...(says ? {lookahead} : {})};
    const queue = new TimedCommands(ahead, lead);
    const command = (name: string, start = false) => ({start, run: (time?: number) => { done.push(`${name}${time === undefined ? '' : `@${round(time)}`} at ${round(clock.now())}`); }});
    const run = (to: number) => { while (clock.now() < to - 1e-9) clock.advance(Math.min(to, clock.now() + 0.005)); };
    return {queue, command, run, done, ahead};
  }

  it('act a hair before their time and are told it, in order, and at once where it has passed or there is none', () => {
    const {queue, command, run, done} = commands();
    queue.run(command('now'));
    queue.run(command('a moment ago'), 9.98);
    queue.run(command('long ago'), 9);
    expect(done).toEqual(['now at 10', 'a moment ago@9.98 at 10', 'long ago at 10']);
    done.length = 0;
    queue.run(command('second'), 10.2);
    queue.run(command('first'), 10.1);
    queue.run(command('third'), 10.2);
    expect([done, queue.size]).toEqual([[], 3]);
    run(10.3);
    expect([done, queue.size]).toEqual([['first@10.1 at 10.06', 'second@10.2 at 10.16', 'third@10.2 at 10.16'], 0]);
  });

  it.each([[0.05, 10.16], [0.01, 10.19], [0, 10.2]])('act no earlier than their clock calls: %f s ahead', (lookahead, at) => {
    for (const says of [true, false]) {
      const {queue, command, run, done, ahead} = commands(undefined, {lookahead, says});
      queue.run(command('pause'), 10.2);
      // What is for a time before the command goes out before it, also what is only scheduled now.
      for (const time of [10.198, 10.19, 10.1]) ahead.schedule(time, () => { done.push(`${time}`); });
      run(10.3);
      expect(done, `says ${says}`).toEqual(['10.1', '10.19', '10.198', `pause@10.2 at ${at}`]);
    }
  });

  it('never act before their time where they are told to wait for it', () => {
    const {queue, command, run, done} = commands(0);
    queue.run(command('first'), 10.02);
    run(10.05);
    expect(done).toEqual(['first@10.02 at 10.02']);
  });

  it('tell a start ahead of its time, but not past what waits, and forget what is cleared', () => {
    const {queue, command, run, done} = commands();
    queue.run(command('start', true), 10.1);
    expect(done).toEqual(['start@10.1 at 10']);
    queue.run(command('stop'), 10.1);
    queue.run(command('start', true), 10.1);
    run(10.15);
    expect(done.slice(1)).toEqual(['stop@10.1 at 10.06', 'start@10.1 at 10.06']);
    queue.run(command('never'), 10.3);
    queue.clear();
    run(10.5);
    expect([done.length, queue.size]).toEqual([3, 0]);
  });

  it('come with the time itself where playback goes on through them, and after a pause that came later for the same time', () => {
    const {queue, command, run, done} = commands();
    let playing = true;
    const rate = (name: string) => ({...command(name), waits: () => playing});
    queue.run(rate('rate'), 10.1);
    queue.run(command('pause'), 10.1);
    run(10.2);
    expect(done.splice(0)).toEqual(['pause@10.1 at 10.06', 'rate@10.1 at 10.1']);
    // It is asked when it is told: where nothing plays by then, it need not wait.
    queue.run(rate('rate'), 10.3);
    playing = false;
    run(10.4);
    expect(done).toEqual(['rate@10.3 at 10.26']);
  });

  it('that put playback elsewhere are told after all that came before them for that time, whatever it waits for or throws', () => {
    const {queue, command, run, done} = commands();
    const waits = () => true, moves = true;
    queue.run({...command('rate'), waits}, 10.1);
    queue.run({waits, run: () => { throw new Error('refused'); }}, 10.09);
    queue.run({...command('later'), waits}, 10.11);
    queue.run({...command('seek'), moves}, 10.1);
    queue.run({...command('next'), waits}, 10.1);
    run(10.2);
    expect([done, queue.size]).toEqual([['rate@10.1 at 10.06', 'seek@10.1 at 10.06', 'Error: refused', 'next@10.1 at 10.1', 'later@10.11 at 10.11'], 0]);
  });

  it('are not told where one that came before them has cleared what waits', () => {
    const {queue, command, run, done} = commands();
    queue.run({waits: () => true, run: () => { done.push('rate'); queue.clear(); }}, 10.1);
    queue.run({...command('seek'), moves: true}, 10.1);
    run(10.2);
    expect([done, queue.size]).toEqual([['rate'], 0]);
  });
});
