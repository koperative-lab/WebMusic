import {describe, expect, it, vi} from 'vitest';
import {FakeAudioNode, fakeAudioBuffer} from '../../../test/web-audio';
import {ParamHandle, createOfflineModuleEnvironment, messageClockFor, renderModuleGraph, createMusicalTimeSource, holdOfflineRender, MessageOutputPort, connectMessageToParameter, floatMessage} from '../src/module';
import {SessionLFO, attachSessionAutomation, type ModuleSession} from '../src/session';
import {Metro} from '../src/message';
import {Sequencer, createSequence} from '../src/sequence';
import {createMusicalTempo} from '../src/transport';
import {TransitionInsertChain} from '../src/transition-insert-chain';

/** A fake OfflineAudioContext whose render runs its suspensions in time order. */
class FakeOffline {
  currentTime = 0;
  readonly destination = {connect: vi.fn(), disconnect: vi.fn()};
  readonly suspensions: Array<{at: number; resolve: () => void}> = [];
  resumed = 0;
  readonly buffer = {length: 0} as unknown as AudioBuffer;
  constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {}
  get state(): AudioContextState { return 'suspended'; }
  resume(): Promise<void> { this.resumed += 1; return Promise.resolve(); }
  suspend(at: number): Promise<void> {
    return new Promise((resolve) => { this.suspensions.push({at, resolve}); });
  }
  async startRendering(): Promise<AudioBuffer> {
    for (const suspension of [...this.suspensions].sort((a, b) => a.at - b.at)) {
      this.currentTime = suspension.at;
      suspension.resolve();
      await Promise.resolve(); await Promise.resolve();
    }
    this.currentTime = this.length / this.sampleRate;
    return this.buffer;
  }
}
Object.defineProperty(FakeOffline.prototype, 'state', {get() { return 'suspended'; }, configurable: true});

describe('offline module environment', () => {
  it('looks live before rendering and ticks its schedulers at each rendered step', async () => {
    let fake!: FakeOffline;
    const offline = createOfflineModuleEnvironment({sampleRate: 512, durationSeconds: 1, tickSeconds: 0.25,
      create: (channels, length, rate) => (fake = new FakeOffline(channels, length, rate)) as unknown as OfflineAudioContext});
    expect(offline.context.state).toBe('running');
    await offline.context.resume();
    expect(fake.resumed).toBe(0);
    const source = offline.environment.createTickSource!(25);
    const times: number[] = [];
    source.start(() => times.push(fake.currentTime));
    expect(source.running).toBe(true);
    expect(await offline.render()).toBe(fake.buffer);
    // One tick at the start, then one per step: 0.25, 0.5, 0.75 s.
    expect(times).toEqual([0, 0.25, 0.5, 0.75]);
    expect(fake.resumed).toBe(3);
    source.dispose();
    expect(source.running).toBe(false);
  });
});

/** One that a graph can be built in: its nodes remember when they were started and stopped. */
class FakeOfflineGraph extends FakeOffline {
  readonly sources: FakeAudioNode[] = [];
  readonly createGain = () => new FakeAudioNode(this as never);
  readonly createConstantSource = () => new FakeAudioNode(this as never);
  readonly createBufferSource = () => { const node = new FakeAudioNode(this as never); this.sources.push(node); return node; };
  readonly createBuffer = fakeAudioBuffer;
}

describe('what moves a parameter in an offline render', () => {
  it('follows an automation lane and a Session oscillator to the end, a step at a time', async () => {
    const level = new ParamHandle({id: 'gain', unit: 'ratio', defaultValue: 0, range: {min: 0, max: 4}, modulation: 'audio-rate', updateTiming: 'scheduled'});
    let fake!: FakeOfflineGraph, trajectory: readonly {time: number; value: number}[] = [];
    await renderModuleGraph({sampleRate: 1280, durationSeconds: 2, create: (channels, length, rate) => (fake = new FakeOfflineGraph(channels, length, rate)) as unknown as OfflineAudioContext,
      build(scope) {
        const context = scope.audio.prepare(), session = scope.session!;
        const lane = attachSessionAutomation(session.scheduling, context, level, [{type: 'set', timeSeconds: 0, value: 0}, {type: 'linear', timeSeconds: 2, value: 2}]);
        const swing = new SessionLFO(context, session.scheduling, {frequency: 1});
        level.subscribe(snapshot => { if (snapshot.automation?.length) trajectory = snapshot.automation; });
        return () => { lane.release(); swing.dispose(); };
      }});
    // Both are planned a quarter of a second ahead: the last plan reaches the end of the render.
    expect(trajectory.at(-1)!.time).toBeGreaterThanOrEqual(2);
    const played = fake.sources.map(node => [node.start.mock.calls[0]![0] as number, node.stop.mock.calls[0]![0] as number]);
    expect(played[0]![0]).toBeLessThan(0.1);
    expect(played.at(-1)![1]).toBeGreaterThanOrEqual(2);
    for (let index = 1; index < played.length; index++) expect(played[index]![0]).toBeCloseTo(played[index - 1]![1]!, 5);
    level.dispose();
  });
});

describe('a render in a browser that cannot stop one (Firefox)', () => {
  /** Without `suspend`, as Firefox's `OfflineAudioContext` is. */
  class Unstoppable extends FakeOfflineGraph { override readonly suspend = undefined as never; }
  const offline = (options: {onStep?: () => void; durationSeconds?: number} = {}) => {
    let fake!: Unstoppable;
    const made = createOfflineModuleEnvironment({sampleRate: 512, durationSeconds: 1, tickSeconds: 0.25, ...options,
      create: (channels, length, rate) => (fake = new Unstoppable(channels, length, rate)) as unknown as OfflineAudioContext});
    return {...made, fake, start: vi.spyOn(fake, 'startRendering')};
  };

  it('refuses one whose schedulers or steps would be left behind, and does not render it', async () => {
    const scheduler = offline(), source = scheduler.environment.createTickSource!(25), ticked = vi.fn();
    source.start(ticked);
    await expect(scheduler.render()).rejects.toThrow('This browser cannot stop an offline render on its way');
    expect(ticked).toHaveBeenCalledOnce();
    expect(scheduler.start).not.toHaveBeenCalled();
    const onStep = vi.fn(), steps = offline({onStep});
    await expect(steps.render()).rejects.toThrow('OfflineAudioContext.suspend');
    expect(onStep).not.toHaveBeenCalled();
  });

  it('refuses one with a message that waits for a later moment, also one that the first message of all asked for', async () => {
    const level = new ParamHandle({id: 'level', unit: 'ratio', defaultValue: 0, range: {min: 0, max: 1}});
    const waiting: readonly [string, (context: BaseAudioContext, played: () => void) => void][] = [
      ['the next bang of a metro', (context, played) => { const beat = (time: number) => { played(); messageClockFor(context).schedule(time + 0.5, beat); }; messageClockFor(context).schedule(0, beat); }],
      ['a value for a parameter', (context, played) => {
        const outlet = new MessageOutputPort();
        connectMessageToParameter(outlet, level, context);
        messageClockFor(context).schedule(0, () => { played(); outlet.send(floatMessage(1, 0.5)); });
      }],
    ];
    for (const [what, plan] of waiting) {
      const made = offline(), played = vi.fn();
      plan(made.context, played);
      await expect(made.render(), what).rejects.toThrow('This browser cannot stop an offline render on its way');
      expect([played.mock.calls.length, made.start.mock.calls.length, level.snapshot.baseValue], what).toEqual([1, 0, 0]);
    }
    level.dispose();
  });

  it('renders one that is scheduled whole, or that ends before the first step', async () => {
    const whole = offline(), source = whole.environment.createTickSource!(25);
    // A scheduler that has nothing left to schedule stops its ticks.
    source.start(() => source.stop());
    expect(await whole.render()).toBe(whole.fake.buffer);
    const short = offline({durationSeconds: 0.2}), onStep = vi.fn();
    short.environment.createTickSource!(25).start(onStep);
    expect(await short.render()).toBe(short.fake.buffer);
    expect(onStep).toHaveBeenCalledOnce();
    // Of the messages that wait, one is not wanted any more and one is for when the sound has ended.
    const said = offline(), clock = messageClockFor(said.context), heard = vi.fn();
    clock.schedule(0.02, heard);
    clock.schedule(0.5, heard)();
    clock.schedule(1, () => {});
    expect(await said.render()).toBe(said.fake.buffer);
    expect(heard.mock.calls).toEqual([[0.02]]);
  });

  it('renders an effect chain that was changed with a crossfade, for tidying up behind it is no part of the sound', async () => {
    const whole = offline(), chain = new TransitionInsertChain(whole.context);
    chain.replace([]);
    expect(await whole.render()).toBe(whole.fake.buffer);
    // What faded out is still there, silent, until the next change or the end of the chain.
    expect(chain.retiring).toHaveLength(1);
    chain.replace([]);
    expect(chain.retiring).toHaveLength(1);
    chain.dispose();
  });
});

it('lets a chain go of what it has faded out while a render can be stopped', async () => {
  const made = createOfflineModuleEnvironment({sampleRate: 512, durationSeconds: 1, tickSeconds: 0.25,
    create: (channels, length, rate) => new FakeOfflineGraph(channels, length, rate) as unknown as OfflineAudioContext});
  const chain = new TransitionInsertChain(made.context);
  chain.replace([]);
  await made.render();
  expect(chain.retiring).toHaveLength(0);
  chain.dispose();
});

describe('what is done while a render stands still (DEC-186)', () => {
  const offline = (onStep: (seconds: number) => void | Promise<void>) => createOfflineModuleEnvironment({sampleRate: 512, durationSeconds: 1, tickSeconds: 0.25, onStep,
    create: (channels, length, rate) => new FakeOffline(channels, length, rate) as unknown as OfflineAudioContext});

  it('calls each step with the rendered time and delivers timed messages by it', async () => {
    const steps: number[] = [], heard: [number, number][] = [];
    const made = offline(seconds => { steps.push(seconds); if (seconds === 0) messageClockFor(made.context).schedule(0.5, at => { heard.push([at, made.context.currentTime]); }); });
    await made.render();
    expect(steps).toEqual([0, 0.25, 0.5, 0.75]);
    expect(heard).toEqual([[0.5, 0.5]]);
  });

  it('rejects with what a step threw, after the render has ended', async () => {
    const seen: number[] = [];
    await expect(offline(seconds => { seen.push(seconds); if (seconds === 0.25) throw new Error('no such key'); }).render()).rejects.toThrow('no such key');
    expect(seen).toEqual([0, 0.25]);
  });
});

describe('what an offline render waits for', () => {
  /** One whose render stands still at each suspension until it is resumed, as a browser's does. */
  class Standing extends FakeOffline {
    readonly log: string[] = [];
    #go?: () => void;
    override resume(): Promise<void> { this.#go?.(); return Promise.resolve(); }
    override async startRendering(): Promise<AudioBuffer> {
      this.log.push('starts');
      for (const suspension of [...this.suspensions].sort((a, b) => a.at - b.at)) {
        this.currentTime = suspension.at;
        const resumed = new Promise<void>(go => { this.#go = go; });
        suspension.resolve();
        await resumed;
        this.log.push(`goes on from ${suspension.at}`);
      }
      return this.buffer;
    }
  }
  const later = (context: Standing, name: string, settle: 'resolve' | 'reject' = 'resolve') => new Promise<void>((resolve, reject) => {
    setTimeout(() => { context.log.push(name); if (settle === 'resolve') resolve(); else reject(new Error(name)); }, 5);
  });

  it('starts and goes on once all that was sent to a worklet is there, also what is sent meanwhile', async () => {
    let fake!: Standing;
    const made = createOfflineModuleEnvironment({sampleRate: 512, durationSeconds: 0.75, tickSeconds: 0.25,
      create: (channels, length, rate) => (fake = new Standing(channels, length, rate)) as unknown as OfflineAudioContext});
    const send = (name: string, settle?: 'reject') => { const arrival = later(fake, name, settle); holdOfflineRender(made.context, arrival); return arrival; };
    const source = made.environment.createTickSource!(25);
    source.start(() => { if (fake.currentTime > 0) void send(`the message of ${fake.currentTime}`).then(() => { if (fake.currentTime === 0.5) void send('its successor'); }); });
    void send('the first message');
    send('one that fails', 'reject').catch(() => {});
    expect(await made.render()).toBe(fake.buffer);
    expect(fake.log).toEqual(['the first message', 'one that fails', 'starts', 'the message of 0.25', 'goes on from 0.25', 'the message of 0.5', 'its successor', 'goes on from 0.5']);
    source.dispose();
  });

  it('holds back nothing else: neither a live context nor another render', async () => {
    const live = {currentTime: 0} as unknown as BaseAudioContext, never = new Promise<void>(() => {});
    holdOfflineRender(live, never);
    const make = () => createOfflineModuleEnvironment({sampleRate: 512, durationSeconds: 0.5, create: (channels, length, rate) => new FakeOffline(channels, length, rate) as unknown as OfflineAudioContext});
    holdOfflineRender(make().context, never);
    await expect(make().render()).resolves.toEqual({length: 0});
  });
});

describe('renderModuleGraph', () => {
  it('plays a Session that loops as it plays live: each pass has its events and ticks, at their times', async () => {
    const heard: string[] = [];
    await renderModuleGraph({
      sampleRate: 1280, durationSeconds: 3, tickSeconds: 0.05,
      create: (channels, length, rate) => new FakeOffline(channels, length, rate) as unknown as OfflineAudioContext,
      async build(scope) {
        const session = scope.session!, musicalTime = createMusicalTimeSource(session, () => createMusicalTempo({bpm: 120}));
        const sequence = createSequence({tracks: [{id: 'fx', kind: 'message', events: [{time: 0, value: 'a'}, {time: 480, value: 'b'}, {time: 960, value: 'c'}]}]});
        const modules = [new Sequencer({context: scope, musicalTime, sequence}), new Metro({context: scope, musicalTime, interval: '8n', running: true})] as const;
        let origin: number | undefined;
        const note = (text: string, time: number) => heard.push(`${text}@${Math.round((time - (origin ??= session.scheduling.snapshot.originTime)) * 1000) / 1000}`);
        modules[0].outputs.events.subscribe(value => note(String(value.atoms[0]!.value), value.time!));
        modules[1].outputs.ticks.subscribe(value => note('tick', value.time!));
        for (const module of modules) module.activate();
        await session.setLoop({startSeconds: 0, endSeconds: 1});
        return () => { for (const module of modules) module.dispose(); };
      },
    });
    const of = (text: string) => heard.filter(item => item.startsWith(text)).map(item => Number(item.split('@')[1]));
    expect(of('a')).toEqual([0, 1, 2]);
    expect(of('b')).toEqual([0.5, 1.5, 2.5]);
    expect(of('c')).toEqual([]);
    expect(of('tick')).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75]);
  });

  it('builds in an offline scope, plays its Session, renders and cleans up', async () => {
    let fake!: FakeOffline;
    const order: string[] = [];
    const cleanup = vi.fn(() => order.push('cleanup'));
    let sessionDisposed: (() => boolean) | undefined;
    const buffer = await renderModuleGraph({
      sampleRate: 1280, durationSeconds: 0.5,
      create: (channels, length, rate) => (fake = new FakeOffline(channels, length, rate)) as unknown as OfflineAudioContext,
      build(scope) {
        expect(scope.audio.prepare()).toBe(fake);
        const session = scope.session!;
        let playing = false;
        session.register({
          play: () => { order.push('play'); playing = true; },
          pause: () => { playing = false; }, stop: () => { order.push('stop'); playing = false; },
          seek: () => {}, get position() { return 0; }, get running() { return playing; },
        }, {axis: 'test-seconds', durationSeconds: 0.5});
        const original = fake.startRendering.bind(fake);
        fake.startRendering = async () => { order.push('render'); return original(); };
        sessionDisposed = () => { try { session.subscribe(() => {}); return false; } catch { return true; } };
        return cleanup;
      },
    });
    expect(buffer).toBe(fake.buffer);
    expect(order.slice(0, 2)).toEqual(['play', 'render']);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(sessionDisposed!()).toBe(true);
  });

  /** A member that is over after `seconds`. */
  const member = (session: ModuleSession, seconds: number) => {
    let running = false;
    session.register({play: () => { running = true; }, pause: () => { running = false; }, stop: () => { running = false; }, seek: () => {}, position: 0, get running() { return running; }},
      {axis: 'test-seconds', durationSeconds: seconds, endPolicy: 'position'});
  };

  it('brings its Session to the end in rendered time, not by a timer of the page', async () => {
    const ended: number[] = [];
    let session!: ModuleSession;
    await renderModuleGraph({
      sampleRate: 1280, durationSeconds: 2, tickSeconds: 0.25,
      create: (channels, length, rate) => new FakeOffline(channels, length, rate) as unknown as OfflineAudioContext,
      build: (scope) => { session = scope.session!; member(session, 1); },
      onStep: (seconds) => { if (session.snapshot.ended) ended.push(seconds); },
    });
    expect(ended).toEqual([1.25, 1.5, 1.75].map(time => expect.closeTo(time, 1)));
  });

  it('renders a graph that is scheduled whole where the browser cannot stop a render, whatever its Session watches for', async () => {
    let fake!: FakeOffline;
    const buffer = await renderModuleGraph({
      sampleRate: 1280, durationSeconds: 2,
      create: (channels, length, rate) => { fake = new FakeOffline(channels, length, rate); fake.suspend = undefined as never; return fake as unknown as OfflineAudioContext; },
      build: (scope) => member(scope.session!, 1),
    });
    expect(buffer).toBe(fake.buffer);
  });
});
