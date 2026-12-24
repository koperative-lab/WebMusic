import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  AudioMessageClock, MAX_MESSAGE_DEPTH, MAX_WAITING_MESSAGES, ManualMessageClock, MessageInputPort, MessageOutputPort, MessageStackOverflowError, NoteMaker,
  bang, currentMessageDepth, floatAtom, intMessage, message, moduleControlOf, numberOf, parseMessage, symbolAtom,
} from '../src/module';
import {Delay, Line, MessageBox, Metro, Pipe, SessionControl, TEXT_FIELD_MOST, ValueList} from '../src/message';
import {SessionTransport} from '../src/session';
import {TempoMap, createMusicalTempo} from '../src/transport';

/** What would go on for good is stopped by the test itself after so many messages: it then fails by what it counts, and does not hang. */
const FUSE = 300_000;
/** Run `work` under so many calls, as a page between two modules does. */
const under = (calls: number, work: () => void): void => { if (calls) under(calls - 1, work); else work(); };
const limits = (errors: readonly unknown[]) => errors.map(error => error instanceof MessageStackOverflowError ? error.limit : String(error));
/** Let the page have turns of its own. */
const page = async (turns = 1) => { for (let turn = 0; turn < turns; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

describe('a message that sets off others', () => {
  it('ends a loop of two cords in a moment, says so once and delivers the next message', () => {
    const errors: unknown[] = [], after: number[] = [];
    const output = new MessageOutputPort({onListenerError: error => errors.push(error)});
    let calls = 0;
    const back = () => new MessageInputPort(value => { if (++calls < FUSE) output.send(value); }).connect(output);
    const cords = [back(), back()];
    output.send(bang());
    // Each cord doubles what the level above delivers: a limit on the depth alone would leave 2 to the 512th to go.
    expect(calls).toBeLessThan(5000);
    expect(limits(errors)).toEqual(['deliveries']);
    expect(currentMessageDepth()).toBe(0);
    for (const cord of cords) cord.release();
    new MessageInputPort(value => after.push(numberOf(value)!)).connect(output);
    output.send(intMessage(7));
    expect(after).toEqual([7]);
    expect(errors).toHaveLength(1);
  });

  it('ends a graph whose stages multiply without a loop', () => {
    const errors: unknown[] = [];
    const stages = Array.from({length: 30}, () => new MessageOutputPort({onListenerError: error => errors.push(error)}));
    let calls = 0;
    for (const [index, stage] of stages.entries()) for (let cord = 0; cord < 2; cord++) stage.subscribe(value => { if (++calls < FUSE * 2) stages[index + 1]?.send(value); });
    stages[0]!.send(bang());
    expect(calls).toBeGreaterThan(100_000);
    expect(calls).toBeLessThan(FUSE);
    expect(limits(errors)).toEqual(['deliveries']);
  });

  it('cuts a loop of one cord at its depth only: what else the message reaches still arrives', () => {
    const errors: unknown[] = [];
    const output = new MessageOutputPort({onListenerError: error => errors.push(error)}), beside = vi.fn();
    output.subscribe(value => output.send(value));
    output.subscribe(beside);
    output.send(bang());
    expect(beside).toHaveBeenCalledTimes(MAX_MESSAGE_DEPTH);
    expect(limits(errors)).toEqual(['depth']);
  });

  it('delivers heavy work whole: ten thousand messages through ten boxes, and a list of five thousand steps', () => {
    const errors: unknown[] = [], ports = Array.from({length: 11}, () => new MessageOutputPort({onListenerError: error => errors.push(error)}));
    for (let index = 1; index < 10; index++) ports[index - 1]!.subscribe(value => ports[index]!.send(value));
    const burst = new MessageInputPort(() => { for (let step = 0; step < 10_000; step++) ports[0]!.send(intMessage(step)); }), start = new MessageOutputPort();
    burst.connect(start);
    let last = -1, count = 0;
    ports[9]!.subscribe(value => { count++; last = numberOf(value)!; });
    start.send(bang());
    expect([count, last]).toEqual([10_000, 9999]);
    const steps = message('list', Array.from({length: 5000}, (_, index) => floatAtom(index / 2)));
    const lengths: number[] = [];
    ports[9]!.subscribe(value => lengths.push(value.atoms.length));
    ports[0]!.send(steps);
    expect(lengths).toEqual([5000]);
    expect(errors).toEqual([]);
  });

  it('counts a long list for the work it is', () => {
    const errors: unknown[] = [], output = new MessageOutputPort({onListenerError: error => errors.push(error)});
    let calls = 0;
    for (let index = 0; index < 1000; index++) output.subscribe(() => { calls++; });
    output.send(message('list', Array.from({length: 4000}, (_, index) => floatAtom(index))));
    expect(calls).toBeLessThan(250);
    expect(limits(errors)).toEqual(['deliveries']);
  });

  it('ends a text that grows each time around a loop long before it fills the memory', () => {
    const errors: unknown[] = [], box = new MessageBox({text: '$1$1', onError: error => errors.push(error)});
    let longest = 0;
    // Twice as long at each round, it is never more than one message: only what it holds tells that it has no end.
    box.outputs.message.subscribe(value => { longest = value.selector.length; if (longest < 2 ** 26) box.inputs.trigger.receive(value); });
    box.inputs.trigger.receive(parseMessage('ab'));
    expect(longest).toBeLessThan(2 ** 25);
    expect(limits(errors)).toEqual(['deliveries']);
    box.inputs.trigger.receive(parseMessage('set done'));
    box.inputs.trigger.receive(bang());
    expect(longest).toBe('done'.length);
  });

  it('writes nothing that is more than a message may be, however often a text says $1', () => {
    const errors: unknown[] = [], box = new MessageBox({text: '$1 '.repeat(100_000), onError: error => errors.push(error)}), heard = vi.fn();
    box.outputs.message.subscribe(heard);
    box.inputs.trigger.receive(message('symbol', [symbolAtom('x'.repeat(10_000))]));
    expect(heard).not.toHaveBeenCalled();
    expect(limits(errors)).toEqual(['deliveries']);
  });

  it('takes the longest text a field holds through a dozen boxes', () => {
    const errors: unknown[] = [], boxes = Array.from({length: 12}, () => new MessageBox({text: 'text $1', onError: error => errors.push(error)}));
    for (let index = 1; index < boxes.length; index++) boxes[index - 1]!.outputs.message.subscribe(value => boxes[index]!.inputs.trigger.receive({selector: 'symbol', atoms: value.atoms}));
    let whole = false;
    const text = 'a b '.repeat(TEXT_FIELD_MOST / 4);
    boxes.at(-1)!.outputs.message.subscribe(value => { whole = value.atoms[0]!.value === text; });
    boxes[0]!.inputs.trigger.receive(message('symbol', [symbolAtom(text)]));
    expect(errors).toEqual([]);
    expect(whole).toBe(true);
  });

  /** So many messages to one input, all set off by one. */
  const burst = (count: number, make: (step: number) => ReturnType<typeof bang>, to: MessageInputPort) => {
    const start = new MessageOutputPort(), feed = new MessageOutputPort();
    let delivered = 0;
    to.connect(feed);
    feed.subscribe(() => { delivered++; });
    start.subscribe(() => { for (let step = 0; step < count; step++) feed.send(make(step)); });
    start.send(bang());
    return delivered;
  };

  it('counts a list where it is made, though nobody takes it', () => {
    const errors: unknown[] = [], values = new ValueList({count: 128, onError: error => errors.push(error)});
    expect(burst(50_000, () => bang(), values.inputs.values)).toBeLessThan(10_000);
    expect(limits(errors)).toEqual(['deliveries']);
    // As many as that are no trouble where little is made.
    expect(burst(50_000, step => intMessage(step), new MessageBox({text: '$1'}).inputs.trigger)).toBe(50_000);
  });

  it('counts a failure for more than a message, since each is told to somebody', () => {
    const errors: unknown[] = [], session = new SessionControl({clock: new ManualMessageClock(0), onError: error => errors.push(error)});
    burst(90_000, () => parseMessage('sing'), session.inputs.command);
    expect(errors.length).toBeGreaterThan(5000);
    expect(errors.length).toBeLessThan(15_000);
    expect(limits(errors).filter(limit => limit === 'deliveries')).toHaveLength(1);
  });

  it('counts a command to the Session for more than a message, since it goes on after it', () => {
    const errors: unknown[] = [], session = new SessionTransport(() => 0);
    let asked = 0;
    session.subscribe(event => { if (event.type === 'invalidate') asked++; });
    const control = new SessionControl({clock: new ManualMessageClock(0), session, onError: error => errors.push(error)});
    burst(90_000, () => bang(), control.inputs.command);
    expect(asked).toBeGreaterThan(100);
    expect(asked).toBeLessThan(250);
    expect(limits(errors)).toEqual(['deliveries']);
    const before = asked;
    control.inputs.command.receive(bang());
    expect(asked).toBe(before + 1);
    // So does one that a page gives, of whatever it is made.
    const start = new MessageOutputPort({onListenerError: error => errors.push(error)}), feed = new MessageOutputPort();
    feed.subscribe(() => { void session.pause(); });
    start.subscribe(() => { for (let step = 0; step < 90_000; step++) feed.send(bang()); });
    start.send(bang());
    expect(asked - before).toBeLessThan(250);
    expect(limits(errors)).toEqual(['deliveries', 'deliveries']);
  });

  describe('and holds the page', () => {
    let time = 1000;
    beforeEach(() => { time = 1000; vi.spyOn(performance, 'now').mockImplementation(() => time); });
    afterEach(() => { vi.restoreAllMocks(); });
    const FEEDS_BACK = /probably feeding back into itself/;

    it('is over after two seconds where it goes round, however much one delivery costs', () => {
      for (const cost of [5, 20, 100, 400]) {
        const errors: unknown[] = [], output = new MessageOutputPort({onListenerError: error => errors.push(error)}), from = time;
        for (let cord = 0; cord < 2; cord++) new MessageInputPort(() => { time += cost; output.send(bang()); }).connect(output);
        output.send(bang());
        expect(time - from).toBeGreaterThanOrEqual(2000);
        // The deliveries under way when it is seen, and those before the time was looked at first.
        expect(time - from).toBeLessThanOrEqual(2000 + Math.max(3 * cost, 40));
        expect(limits(errors)).toEqual(['time']);
        expect(String(errors[0])).toMatch(FEEDS_BACK);
      }
    });

    it('is over after two seconds where it makes many deliveries, and does not say that it feeds back', () => {
      const errors: unknown[] = [];
      let cost = 1;
      /** A module that takes so many milliseconds for a message, as one does that builds an instrument's voice for it. */
      const slow = new MessageInputPort(() => { time += cost; }), output = new MessageOutputPort({onListenerError: error => errors.push(error)}), start = new MessageOutputPort();
      slow.connect(output);
      let sent = 0;
      start.subscribe(() => { for (let step = 0; step < 20_000; step++) { const before = time; output.send(bang()); if (time > before) sent++; } });
      start.send(bang());
      expect(time - 1000).toBeGreaterThanOrEqual(2000);
      expect(time - 1000).toBeLessThan(2050);
      expect(limits(errors)).toEqual(['time']);
      expect(String(errors[0])).toMatch(/held the page for 2 seconds/);
      expect(String(errors[0])).not.toMatch(FEEDS_BACK);
      // The next message has its own time, and one that costs little is delivered whole.
      cost = 0.01;
      sent = 0;
      start.send(bang());
      expect(sent).toBe(20_000);
      expect(errors).toHaveLength(1);
    });

    it('goes on where a few of its deliveries are slow: a long score laid out, a dialog', () => {
      const errors: unknown[] = [], output = new MessageOutputPort({onListenerError: error => errors.push(error)}), heard: number[] = [];
      for (let index = 0; index < 200; index++) output.subscribe(() => { heard.push(index); if (index === 40) time += 2100; else if (index > 150) time += 50; });
      output.send(parseMessage('open 1'));
      expect(heard).toHaveLength(200);
      expect(errors).toEqual([]);
    });
  });

  it('is all that a module sends for one message from outside, a click or a cord alike', () => {
    /** A box whose text is two hundred messages, each into a loop of two cords. */
    const looped = () => {
      const errors: unknown[] = [], box = new MessageBox({text: Array(200).fill('1').join(', '), onError: error => errors.push(error)}), relay = new MessageOutputPort();
      let calls = 0;
      box.outputs.message.subscribe(value => relay.send(value));
      for (let cord = 0; cord < 2; cord++) relay.subscribe(value => { if (++calls < FUSE) relay.send(value); });
      return {box, errors, calls: () => calls};
    };
    const byCord = looped(), byMessage = looped(), byHand = looped(), start = new MessageOutputPort();
    byCord.box.inputs.trigger.connect(start);
    start.send(bang());
    byMessage.box.inputs.trigger.receive(bang());
    moduleControlOf(byHand.box)!.interact(bang());
    for (const {calls, errors} of [byCord, byMessage, byHand]) {
      expect(limits(errors)).toEqual(['deliveries']);
      expect(calls()).toBeLessThan(1000);
    }
  });

  it('ends a loop whose calls fill the stack before it is too deep as one that is too deep', () => {
    for (const cords of [1, 2]) {
      const errors: unknown[] = [], output = new MessageOutputPort({onListenerError: error => errors.push(error)}), box = new MessageBox({text: '$1', onError: error => errors.push(error)}), heard: number[] = [];
      let calls = 0;
      box.outputs.message.subscribe(value => output.send(value));
      for (let cord = 0; cord < cords; cord++) output.subscribe(value => { if (++calls < FUSE) under(100, () => box.inputs.trigger.receive(value)); });
      output.send(intMessage(1));
      expect(calls).toBeGreaterThan(20);
      expect(calls).toBeLessThan(5000);
      expect(limits(errors)).toEqual([cords === 1 ? 'depth' : 'deliveries']);
      expect(currentMessageDepth()).toBe(0);
      const other = new MessageBox({text: '$1'});
      other.outputs.message.subscribe(value => heard.push(numberOf(value)!));
      other.inputs.trigger.receive(intMessage(7));
      expect(heard).toEqual([7]);
    }
  });

  it('nests as deep where code hands it on as where a cord does', () => {
    const errors: unknown[] = [], output = new MessageOutputPort({onListenerError: error => errors.push(error)}), depths: number[] = [];
    const input = new MessageInputPort(value => { depths.push(currentMessageDepth()); output.send(value); });
    input.receive(bang());
    expect(depths).toEqual([0]);
    output.subscribe(value => input.receive(value));
    input.receive(bang());
    expect(depths.slice(0, 5)).toEqual([0, 0, 2, 4, 6]);
    expect(depths).toHaveLength(2 + MAX_MESSAGE_DEPTH / 2);
    expect(limits(errors)).toEqual(['depth']);
  });

  it('tells the nearest port that listens for failures, once the cascade is over', () => {
    const told: string[] = [];
    const outer = new MessageOutputPort({onListenerError: () => told.push(`outer at ${currentMessageDepth()}`)}), relay = new MessageOutputPort();
    let calls = 0;
    outer.subscribe(value => relay.send(value));
    for (let cord = 0; cord < 2; cord++) relay.subscribe(value => { if (++calls < FUSE) relay.send(value); });
    outer.send(bang());
    expect(told).toEqual(['outer at 0']);
  });

  it('does not answer an answer: what a failure handler sends into the same loop is cut without a word', () => {
    const errors: unknown[] = [];
    const output = new MessageOutputPort({onListenerError: error => { errors.push(error); if (errors.length < 50) output.send(bang()); }});
    output.subscribe(value => output.send(value));
    output.send(bang());
    expect(limits(errors)).toEqual(['depth']);
    output.send(bang());
    expect(limits(errors)).toEqual(['depth', 'depth']);
  });
});

describe('a loop through a timer', () => {
  const looped = <T extends Delay | Pipe>(make: (options: {clock: ManualMessageClock; onError: (error: unknown) => void}) => T, cords: number) => {
    const clock = new ManualMessageClock(0), errors: unknown[] = [], module = make({clock, onError: error => errors.push(error)});
    const [input, output] = module instanceof Delay ? [module.inputs.trigger, module.outputs.bang] : [module.inputs.value, module.outputs.value];
    const relays = Array.from({length: cords}, () => { const relay = new MessageOutputPort(); input.connect(relay); return relay; });
    let sent = 0;
    output.subscribe(value => { if (++sent < FUSE) for (const relay of relays) relay.send(value); });
    return {clock, errors, module, input, sent: () => sent, cut: () => { relays.length = 0; }};
  };

  it('of no length ends, says so once and lets the next message through', () => {
    for (const cords of [1, 2]) for (const make of [Delay, Pipe]) {
      const loop = looped(options => new make({...options, time: 0}), cords);
      loop.input.receive(intMessage(make === Delay ? 0 : 1));
      loop.clock.advance(0.01);
      expect(loop.sent()).toBeLessThan(FUSE);
      expect(limits(loop.errors)).toEqual(['deliveries']);
      expect(loop.clock.pendingEvents).toBe(0);
      const before = loop.sent();
      loop.cut();
      loop.input.receive(intMessage(make === Delay ? 0 : 1));
      loop.clock.advance(0.02);
      expect(loop.sent()).toBe(before + 1);
      expect(loop.errors).toHaveLength(1);
    }
  });

  it('that multiplies ends when too many of its messages wait, and what else keeps time goes on', () => {
    const loop = looped(options => new Pipe({...options, time: 1}), 2);
    const metro = new Metro({clock: loop.clock, interval: 1, running: true});
    let ticks = 0;
    metro.outputs.ticks.subscribe(() => { ticks++; });
    metro.activate();
    loop.input.receive(intMessage(1));
    loop.clock.advance(0.1005);
    expect(loop.sent()).toBeLessThan(MAX_WAITING_MESSAGES + 1);
    expect(limits(loop.errors)).toEqual(['waiting']);
    expect(ticks).toBe(101);
    const before = loop.sent();
    loop.cut();
    loop.input.receive(intMessage(2));
    loop.clock.advance(0.2);
    expect(loop.sent()).toBe(before + 1);
    metro.dispose();
  }, 30_000);

  it('of a length goes round for good, as a loop of a script or of one delay does', () => {
    const loop = looped(options => new Delay({...options, time: 0.5}), 1);
    loop.input.receive(bang());
    loop.clock.advance(60);
    expect(loop.sent()).toBeGreaterThan(119_000);
    expect(loop.errors).toEqual([]);
    loop.module.dispose();
  });

  it('ends an event that sets itself for the same moment without sending', () => {
    const clock = new ManualMessageClock(0);
    let runs = 0;
    const again = (time: number) => { if (++runs < 2 * FUSE) clock.schedule(time, again); };
    clock.schedule(0, again);
    clock.advance(0.05);
    expect(runs).toBeLessThan(FUSE);
  });

  it('is told of a metronome tick, which goes on: the next tick finds the graph as it was', () => {
    const clock = new ManualMessageClock(0), errors: unknown[] = [];
    const metro = new Metro({clock, interval: 10, running: true, onError: error => errors.push(error)});
    let calls = 0, ticks = 0;
    const loop = new MessageOutputPort();
    metro.outputs.ticks.subscribe(value => { ticks++; loop.send(value); });
    for (let cord = 0; cord < 2; cord++) loop.subscribe(value => { if (++calls < FUSE) loop.send(value); });
    metro.activate();
    clock.advance(0.045);
    expect(ticks).toBe(5);
    expect(limits(errors)).toEqual(Array(5).fill('deliveries'));
    metro.dispose();
  });
});

describe('messages from outside', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('all arrive, however many come while the page is busy or without a turn for it', async () => {
    let now = 0, heard = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const errors: unknown[] = [], output = new MessageOutputPort({onListenerError: error => errors.push(error)});
    output.subscribe(() => { heard++; now += 5; });
    // A loop of the host whose promises are settled.
    for (let index = 0; index < 1000; index++) { await null; output.send(bang()); }
    expect([heard, errors]).toEqual([1000, []]);
    // Packets of a socket, or what a Worker of the host says: each is a task of its own, and all came while the page did something else.
    const {port1, port2} = new MessageChannel();
    port1.onmessage = () => output.send(bang());
    for (let index = 0; index < 1000; index++) port2.postMessage(index);
    now += 1500;
    for (let turn = 0; heard < 2000 && turn < 1000; turn++) await page();
    port1.close();
    expect([heard, errors]).toEqual([2000, []]);
  });

  it('do not count for each other, though each comes from a promise of the one before', async () => {
    const errors: unknown[] = [], output = new MessageOutputPort({onListenerError: error => errors.push(error)});
    let calls = 0;
    // The host's own loop: it ends when the host ends it.
    output.subscribe(value => { void Promise.resolve().then(() => { if (++calls < 5000) output.send(value); }); });
    output.send(bang());
    await page();
    expect([calls, errors]).toEqual([5000, []]);
  });
});

describe('a loop through promises', () => {
  /** A Session that starts when it is stopped and stops when it is started, by two controls of it, until `rounds` are over. */
  const looped = (session: SessionTransport, rounds = FUSE) => {
    const errors: unknown[] = [], clock = new ManualMessageClock(0);
    const [one, other] = ['one', 'other'].map(id => new SessionControl({id, clock, session, onError: error => errors.push(error)}));
    let starts = 0, looping = true;
    one!.outputs.start.subscribe(() => { starts++; if (looping && starts < rounds) other!.inputs.command.receive(parseMessage('pause')); });
    other!.outputs.stop.subscribe(() => { if (looping) one!.inputs.command.receive(parseMessage('play')); });
    one!.activate();
    other!.activate();
    return {errors, play: () => one!.inputs.command.receive(parseMessage('play')), starts: () => starts, end: () => { looping = false; }};
  };

  it('of the Session ends as one that takes no time, says so once and takes the next command', async () => {
    const session = new SessionTransport(() => 0), loop = looped(session);
    loop.play();
    await page(3);
    // A command counts as a thousand deliveries.
    expect(loop.starts()).toBeGreaterThan(80);
    expect(loop.starts()).toBeLessThan(110);
    expect(limits(loop.errors)).toEqual(['deliveries']);
    loop.end();
    await session.pause();
    const before = loop.starts();
    loop.play();
    await page(3);
    expect(loop.starts()).toBe(before + 1);
    expect(session.snapshot.paused).toBe(false);
    expect(loop.errors).toHaveLength(1);
  });

  it('of the Session is over after two seconds where each round takes long', async () => {
    let time = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => time);
    try {
      const session = new SessionTransport(() => 0);
      session.subscribe(event => { if (event.type === 'commit') time += 50; });
      const loop = looped(session);
      loop.play();
      await page(3);
      expect(time - 1000).toBeGreaterThanOrEqual(2000);
      expect(time - 1000).toBeLessThan(2300);
      expect(limits(loop.errors)).toEqual(['time']);
      expect(String(loop.errors[0])).toMatch(/feeding back into itself/);
    } finally { vi.restoreAllMocks(); }
  });

  it('of the Session goes on where it leaves the page a turn each time, as one through a timer does', async () => {
    const session = new SessionTransport(() => 0), loop = looped(session, 300);
    // An instrument that is ready a task later.
    session.register({play: () => {}, pause: () => {}, stop: () => {}, seek: () => {}, position: 0}, {axis: 'player-seconds', durationSeconds: null, activate: () => page()});
    loop.play();
    for (let turn = 0; loop.starts() < 300 && turn < 5000; turn++) await page();
    expect([loop.starts(), loop.errors]).toEqual([300, []]);
  });

  it('that a clock wakes each time leaves the page its turns', async () => {
    const clock = new AudioMessageClock({currentTime: 1} as BaseAudioContext);
    let runs = 0;
    const again = () => { runs++; void Promise.resolve().then(() => { if (runs < FUSE) clock.schedule(1, again); }); };
    clock.schedule(1, again);
    await page();
    expect(runs).toBeLessThan(1000);
    clock.dispose();
  });
});

describe('messages that wait', () => {
  it('are bounded in one module, which says so once and takes others when half of them have left', () => {
    const clock = new ManualMessageClock(0), errors: unknown[] = [];
    const pipe = new Pipe({clock, time: 1000, onError: error => errors.push(error)}), heard: number[] = [];
    pipe.outputs.value.subscribe(value => heard.push(numberOf(value)!));
    for (let index = 0; index < MAX_WAITING_MESSAGES + 500; index++) pipe.inputs.value.receive(intMessage(index));
    expect(clock.pendingEvents).toBe(MAX_WAITING_MESSAGES);
    expect(limits(errors)).toEqual(['waiting']);
    expect(String(errors[0])).toContain('webmusic.pipe');
    clock.advance(1);
    expect(heard).toHaveLength(MAX_WAITING_MESSAGES);
    pipe.inputs.value.receive(intMessage(-1));
    clock.advance(2);
    expect(heard.at(-1)).toBe(-1);
    pipe.dispose();
  });

  it('are bounded where a metronome begins a loop that multiplies at every tick, and what else hears the tick still does', () => {
    const clock = new ManualMessageClock(0), errors: unknown[] = [], metro = new Metro({clock, interval: 1, running: true});
    const pipe = new Pipe({clock, time: 1, onError: error => errors.push(error)});
    let sent = 0, ticks = 0;
    pipe.inputs.value.connect(metro.outputs.ticks);
    for (let cord = 0; cord < 2; cord++) pipe.outputs.value.subscribe(value => { if (++sent < 5 * FUSE) pipe.send(value); });
    metro.outputs.ticks.subscribe(() => { ticks++; });
    metro.activate();
    for (let step = 1; step <= 24; step++) clock.advance(step / 1000 + 0.0005);
    expect(ticks).toBe(25);
    expect(clock.pendingEvents).toBeLessThanOrEqual(MAX_WAITING_MESSAGES + 1);
    // Told where it is cut, once a moment at most: too many wait, or one moment brought too many.
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.length).toBeLessThan(25);
    expect(errors.every(error => error instanceof MessageStackOverflowError)).toBe(true);
    metro.dispose();
    pipe.dispose();
  }, 60_000);

  it('never leave a note without its end', () => {
    const clock = new ManualMessageClock(0), errors: unknown[] = [];
    const maker = new NoteMaker({clock, duration: 60_000, onError: error => errors.push(error)});
    let on = 0;
    maker.notes.subscribe(event => { if (event.gate === 'on') on++; });
    for (let index = 0; index < MAX_WAITING_MESSAGES + 5; index++) maker.inputs.pitch.receive(intMessage(60));
    expect(on).toBe(MAX_WAITING_MESSAGES);
    expect(limits(errors)).toEqual(['waiting']);
    maker.dispose();
  });

  it('cost a clock little: many are set, cancelled and run in time and then in the order they were set', () => {
    const clock = new ManualMessageClock(0), ran: [number, number][] = [];
    const started = performance.now();
    const cancels = Array.from({length: 40_000}, (_, index) => { const time = (index * 7919 % 1000) / 1000; return clock.schedule(time, () => ran.push([time, index])); });
    cancels.forEach((cancel, index) => { if (index % 4 === 0) { cancel(); cancel(); } });
    expect(clock.pendingEvents).toBe(30_000);
    clock.advance(1);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(ran).toHaveLength(30_000);
    expect(clock.pendingEvents).toBe(0);
    expect(ran.every((event, index) => !index || ran[index - 1]![0] < event[0] || (ran[index - 1]![0] === event[0] && ran[index - 1]![1] < event[1]))).toBe(true);
  }, 60_000);
});

describe('a clock that is far behind', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('works in turns, so that the page has time of its own, and drops nothing', async () => {
    vi.useFakeTimers();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const context = {currentTime: 1} as BaseAudioContext, clock = new AudioMessageClock(context), ran: number[] = [];
    // A thousand events of 5 ms each fall due at once.
    for (let index = 0; index < 1000; index++) clock.schedule(1, () => { now += 5; ran.push(index); });
    await Promise.resolve();
    expect(ran.length).toBeLessThanOrEqual(21);
    const turn = ran.length;
    // The timer's next call comes at once, as one that waited behind the turn does: the page is served first.
    await vi.advanceTimersByTimeAsync(15);
    expect(ran).toHaveLength(turn);
    for (let step = 0; step < 200 && ran.length < 1000; step++) { now += 15; await vi.advanceTimersByTimeAsync(15); }
    expect(ran).toEqual(Array.from({length: 1000}, (_, index) => index));
    clock.dispose();
  });

  it('runs all that is due for a renderer that moves the context itself', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const clock = new AudioMessageClock({currentTime: 1} as BaseAudioContext);
    let ran = 0;
    for (let index = 0; index < 1000; index++) clock.schedule(1, () => { now += 5; ran++; });
    clock.tick();
    expect(ran).toBe(1000);
    clock.dispose();
  });
});

describe('the shortest interval of a timer', () => {
  it('is a millisecond for a metronome, whatever gives it a shorter one', () => {
    const ticksOf = (options: object, message?: string) => {
      const clock = new ManualMessageClock(0), metro = new Metro({clock, ...options});
      let ticks = 0;
      metro.outputs.ticks.subscribe(() => { if (++ticks > 10_000) metro.stop(); });
      if (message) metro.inputs.interval.receive(parseMessage(message));
      metro.start(0);
      clock.advance(0.1005);
      metro.dispose();
      return ticks;
    };
    for (const interval of [1e-6, 1e-12, 0.4, 1, '0.000001ms', '1000000hz']) expect(ticksOf({interval}), String(interval)).toBe(101);
    expect(ticksOf({interval: 20}, '0.000001')).toBe(101);
    expect(ticksOf({interval: 20})).toBe(6);
    expect(new Metro({clock: new ManualMessageClock(0), interval: 0.25}).exportOptions()).toEqual({interval: 1, running: false});
    expect(() => new Metro({interval: 0})).toThrow(RangeError);
  });

  it('is a millisecond for a time value too, at any tempo', () => {
    const clock = new ManualMessageClock(0), tempo = createMusicalTempo({bpm: 1000});
    for (const map of [undefined, new TempoMap(tempo)]) {
      const musicalTime = {playing: () => true, position: () => clock.now(), timeAt: (position: number) => position, tempo: () => tempo,
        barsBeatsTicks: () => ({bar: 1, beat: 1, tick: 0}), subscribe: () => () => {}, ...(map ? {map: () => map} : {})};
      const metro = new Metro({clock, interval: '1 ticks', running: true, musicalTime: musicalTime as never}), from = clock.now();
      let ticks = 0;
      metro.outputs.ticks.subscribe(() => { if (++ticks > 10_000) metro.stop(); });
      metro.activate();
      // Two steps: woken a tenth of a second late, a timer on the transport goes on from now.
      clock.advance(from + 0.05);
      clock.advance(from + 0.1005);
      // Its lines are an eighth of a millisecond apart.
      expect(ticks).toBe(101);
      metro.dispose();
    }
  });

  it('is a millisecond between the values of a ramp', () => {
    for (const make of [(clock: ManualMessageClock) => new Line({clock, grain: 1e-9, float: true}), (clock: ManualMessageClock) => { const line = new Line({clock, float: true}); line.inputs.grain.receive(parseMessage('0.0001')); return line; }]) {
      const clock = new ManualMessageClock(0), line = make(clock), values: number[] = [];
      line.outputs.value.subscribe(value => { values.push(numberOf(value)!); if (values.length > 10_000) line.stop(); });
      line.ramp(10, 100, 0);
      clock.advance(0.1);
      expect(values).toHaveLength(100);
      expect(values.at(-1)).toBe(10);
    }
  });
});
