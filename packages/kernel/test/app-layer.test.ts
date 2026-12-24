// What an app chooses from (DEC-141, DEC-147): a component's edge channels
// published by name with stable IDs, and the Session as a module that takes
// commands and sends its beats, bars and changes with the times they sound.
import {afterEach, describe, expect, it} from 'vitest';
import {
  InletModule, ManualMessageClock, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, NestedComponent, OutletModule,
  ProjectPluginRegistry, boundaryChannel, boundaryChannelJson, channelOrder, checkModuleConformance, edgeChannelOf, parseMessage, parseModuleProject,
  type Message, type MessageOutputPort, type ModuleProject,
} from '../src/module';
import {SessionControl, sessionPosition} from '../src/message';
import {createMusicalTempo} from '../src/transport';
import {moduleRecord, portOf} from '../../../test/module-text';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';
import {endRigs, quarters, sessionRig} from './session-rig';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

function setup() {
  const audio = new FakeContext();
  audio.state = 'running';
  audio.currentTime = 0;
  const clock = new ManualMessageClock(0);
  const printed: string[] = [];
  const errors: string[] = [];
  const plugins = new ProjectPluginRegistry();
  for (const plugin of createKernelPlugins({
    clock: () => clock, print: (name, text) => printed.push(`${name}: ${text}`), onError: error => errors.push((error as Error).message),
  })) plugins.register(plugin);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  runtimes.push(runtime);
  /** Advance audio time and the message clock together, in 5 ms steps. */
  const run = (to: number) => {
    for (let at = clock.now(); at < to - 1e-9;) { at = Math.min(to, at + 0.005); audio.currentTime = at; clock.advance(at); }
  };
  return {audio, clock, runtime, printed, errors, run};
}

describe('a component publishes its edge by name (DEC-147, COMP-A1)', () => {
  it('reads a channel as a kind or as an object, and says what is wrong with one that does not read', () => {
    expect(boundaryChannel('audio')).toEqual({kind: 'audio'});
    expect(boundaryChannel({kind: 'message', name: 'result', description: ' What was graded ', words: ['hit <lane> <ms>', ' miss <lane>']}))
      .toEqual({kind: 'message', name: 'result', description: 'What was graded', words: ['hit <lane> <ms>', 'miss <lane>']});
    expect(() => boundaryChannel('video')).toThrow(/message, audio, note or source/);
    expect(() => boundaryChannel({kind: 'message', name: '2nd'})).toThrow(/name is a letter/);
    expect(() => boundaryChannel({kind: 'audio', words: ['loud']})).toThrow(/only a message channel has words/);
    expect(() => boundaryChannel({kind: 'message', description: 'x'.repeat(201)})).toThrow(/200 characters/);
    expect(boundaryChannelJson({kind: 'note'})).toBe('note');
    expect(boundaryChannelJson(boundaryChannel({kind: 'message', name: 'reset'}))).toEqual({kind: 'message', name: 'reset'});
  });

  it('names a nested component\'s ports, keeps their IDs, saves what it was given and refuses two of one name', async () => {
    const {runtime, printed} = setup();
    const inlets = [{kind: 'message', name: 'reset', words: ['reset']}, 'audio'];
    const outlets = [{kind: 'message', name: 'result', description: 'What was graded'}];
    const project: ModuleProject = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p',
      contexts: [{id: 'root'}, {id: 'inside', parentId: 'root', ownerModuleId: 'judge'}],
      modules: [
        moduleRecord('number', 'number ', undefined, {}, 'root'),
        {id: 'judge', contextId: 'root', plugin: {id: NestedComponent.type, version: '1.0.0'}, config: {inlets, outlets}},
        moduleRecord('log', 'print out', undefined, {}, 'root'),
        {id: 'in', contextId: 'inside', plugin: {id: InletModule.type, version: '1.0.0'}, config: {kind: 'message', index: 0, name: 'reset', words: ['reset']}},
        {id: 'out', contextId: 'inside', plugin: {id: OutletModule.type, version: '1.0.0'}, config: {kind: 'message', index: 0, name: 'result', description: 'What was graded'}},
      ],
      connections: [
        {id: 'a', kind: 'message', from: {moduleId: 'number', port: portOf('number', 'out0')}, to: {moduleId: 'judge', port: 'in0'}},
        {id: 'b', kind: 'message', from: {moduleId: 'judge', port: 'out0'}, to: {moduleId: 'log', port: portOf('log', 'in0')}},
        {id: 'c', kind: 'message', from: {moduleId: 'in', port: 'output'}, to: {moduleId: 'out', port: 'input'}},
      ],
    });
    expect((await runtime.restore(project)).status).toBe('committed');
    const judge = runtime.snapshot().modules.find(module => module.record.id === 'judge')!;
    expect(judge.ports.map(port => `${port.id}/${port.label}`)).toEqual(['in0/reset', 'in1/audio in 2', 'out0/result']);
    (runtime.getModule('number')!.ports!().find(port => port.id === portOf('number', 'in0')) as unknown as {receive(value: Message): void}).receive(parseMessage('7'));
    expect(printed).toEqual(['out: 7']);
    const saved = runtime.exportProject().modules.find(module => module.id === 'judge')!.config;
    expect(saved.inlets).toEqual([{kind: 'message', name: 'reset', words: ['reset']}, 'audio']);
    expect(saved.outlets).toEqual([{kind: 'message', name: 'result', description: 'What was graded'}]);
    expect(runtime.exportProject().modules.find(module => module.id === 'out')!.config).toEqual({kind: 'message', name: 'result', description: 'What was graded', index: 0});
    expect(edgeChannelOf({kind: 'message', name: 'reset', words: ['reset'], index: 0})).toEqual({kind: 'message', name: 'reset', words: ['reset']});
    expect(edgeChannelOf({index: 2})).toEqual({kind: 'message'});
    expect(edgeChannelOf({kind: 'message', name: '!'})).toBeUndefined();

    const context = new ModuleContext({id: 'c', audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext}), registry: runtime.context!.registry});
    expect(() => new NestedComponent({context, inlets: [{kind: 'message', name: 'go'}, {kind: 'note', name: 'go'}]})).toThrow(/two channels named go/);
    const plain = new NestedComponent({context, inlets: ['message'], outlets: ['note']});
    expect(plain.exportOptions()).toEqual({inlets: ['message'], outlets: ['note']});
    expect(plain.describePorts().map(port => port.label)).toEqual(['message in 1', 'note out 1']);
    plain.dispose();
  });

  it('lists a channel where its order puts it, its port keeping its number, so what is cabled or chosen to it holds (CE-3)', () => {
    const context = new ModuleContext({id: 'c', audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext})});
    expect(channelOrder([{}, {order: 0}, {}])).toEqual([0, 1, 2]);
    expect(channelOrder([{order: 2}, {order: 0}, {order: 1}])).toEqual([1, 2, 0]);
    expect(boundaryChannel({kind: 'message', name: 'reset', order: 2})).toEqual({kind: 'message', name: 'reset', order: 2});
    expect(() => boundaryChannel({kind: 'message', order: -1})).toThrow(/order is a whole number/);
    expect(boundaryChannelJson({kind: 'note', order: 1})).toEqual({kind: 'note', order: 1});
    const moved = new NestedComponent({context, inlets: [{kind: 'message', name: 'reset', order: 2}, {kind: 'note', name: 'expected', order: 0}, {kind: 'note', name: 'played', order: 1}]});
    expect(moved.describePorts().map(port => `${port.id} ${port.label}`)).toEqual(['in1 expected', 'in2 played', 'in0 reset']);
    expect(moved.boundary.inlet(0)!.kind).toBe('message');
    moved.dispose();
    // An inlet or outlet box keeps its channel's order, and saves it, so it is made again as it was.
    const inlet = new InletModule({context, kind: 'note', index: 1, name: 'played', order: 0});
    const outlet = new OutletModule({context, kind: 'message', index: 0, order: 3});
    expect([inlet.channel.order, inlet.exportOptions(), outlet.exportOptions()]).toEqual([0, {kind: 'note', name: 'played', order: 0, index: 1}, {kind: 'message', order: 3, index: 0}]);
    expect(new InletModule({context, ...inlet.exportOptions()} as never).channel).toEqual(inlet.channel);
    expect(() => new OutletModule({context, order: 1024})).toThrow(/order is a whole number from 0 to 1023/);
    inlet.dispose(); outlet.dispose();
  });
});

/** Let the Session's commands settle: each is a few promise turns. */
const settle = async () => { for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

describe('the Session as a module (DEC-141, APPS-A3)', () => {
  const project = (bpm = 120, extra: object = {}) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}],
    session: {positionSeconds: 0, rate: 1, tempo: {bpm, beatsPerBar: 4, beatUnit: 4}, ...extra},
    modules: [{id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}}]});

  function listen(runtime: ModuleProjectRuntime) {
    const heard: string[] = [];
    // Where position 0 played, read once: a paused clock has no time for a position.
    let origin: number | undefined;
    const start = () => origin ??= runtime.session!.clock.timeAt(0);
    const handle = runtime.getModule('session')!;
    const port = <T>(id: string) => handle.ports!().find(item => item.id === id) as T;
    const module = {
      inputs: {command: port<{receive(value: Message): void}>('command')},
      params: handle.params!,
    };
    for (const name of ['bar', 'beat', 'start', 'stop', 'end', 'loop'] as const) {
      port<MessageOutputPort>(name).subscribe(value => {
        const number = value.atoms[0]?.type === 'int' ? ` ${value.atoms[0].value}` : '';
        heard.push(`${name}${number}@${Number(((value.time ?? Number.NaN) - start()).toFixed(3))}`);
      });
    }
    return {heard, module};
  }

  it('is a class a program constructs, with typed ports and three parameters (FORM-A2)', async () => {
    const clock = new ManualMessageClock(0);
    const report = await checkModuleConformance(() => { const module = new SessionControl({id: 's', clock}); return {module, dispose: () => module.dispose()}; }, {expectedId: 's'});
    expect(report.failures).toEqual([]);
    const module = new SessionControl({clock});
    expect(module.describePorts().map(port => `${port.kind}/${port.direction}/${port.id}`)).toEqual([
      'message/input/command', 'message/output/bar', 'message/output/beat', 'message/output/start', 'message/output/stop', 'message/output/end', 'message/output/loop']);
    expect(module.params.handles.map(handle => [handle.descriptor.id, handle.snapshot.baseValue])).toEqual([['tempo', 120], ['playing', 0], ['rate', 1]]);
    expect(module.exportOptions()).toEqual({});
    // Without a Session it takes commands and does nothing.
    module.inputs.command.receive(parseMessage('play'));
    expect(module.playing).toBe(false);
    module.dispose();
  });

  it('sends each bar and beat with the time it sounds, and start and stop as the Session does them', async () => {
    const {runtime, run} = setup();
    await runtime.restore(project(120));
    const {heard, module} = listen(runtime);
    module.inputs.command.receive(parseMessage('play'));
    await Promise.resolve();
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    run(start + 2.1);
    expect(heard).toEqual(['start@0', 'bar 1@0', 'beat 1@0', 'beat 2@0.5', 'beat 3@1', 'beat 4@1.5', 'bar 2@2', 'beat 1@2']);
    expect(module.params.get('playing')!.snapshot.baseValue).toBe(1);
    heard.length = 0;
    module.inputs.command.receive(parseMessage('pause'));
    await settle();
    run(start + 3);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^stop@2\.1/);
    expect(module.params.get('playing')!.snapshot.baseValue).toBe(0);
  });

  it('seeks by bar and beat, follows a tempo change, and marks each loop pass', async () => {
    const {runtime, run, errors} = setup();
    await runtime.restore(project(120));
    const {heard, module} = listen(runtime);
    module.inputs.command.receive(parseMessage('seek 3 1'));
    await settle();
    expect(runtime.session!.position).toBeCloseTo(4, 6);
    module.inputs.command.receive(parseMessage('loop 1.1.0 1.3.0'));
    module.inputs.command.receive(parseMessage('seek 0'));
    await settle();
    expect(runtime.session!.snapshot.loop).toEqual({startSeconds: 0, endSeconds: 1});
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    run(start + 2.2);
    expect(heard.filter(item => !item.startsWith('start'))).toEqual([
      'bar 1@0', 'beat 1@0', 'beat 2@0.5', 'loop@1', 'bar 1@1', 'beat 1@1', 'beat 2@1.5', 'loop@2', 'bar 1@2', 'beat 1@2']);
    // The tempo parameter commands the Session's tempo.
    module.params.get('tempo')!.setBaseValue(90);
    expect(runtime.exportProject().session.tempo?.bpm).toBe(90);
    module.inputs.command.receive(parseMessage('tempo 60'));
    expect(runtime.exportProject().session.tempo?.bpm).toBe(60);
    expect(module.params.get('tempo')!.snapshot.baseValue).toBe(60);
    module.inputs.command.receive(parseMessage('loop 0'));
    await settle();
    expect(runtime.session!.snapshot.loop).toBeNull();
    expect(errors).toEqual([]);
  });

  it('plays faster and slower by its rate, and keeps the tempo its content is written in', async () => {
    const {runtime, run, errors} = setup();
    await runtime.restore(project(120));
    const {heard, module} = listen(runtime);
    const rate = module.params.get('rate')!;
    module.inputs.command.receive(parseMessage('rate 2'));
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    run(start + 1.1);
    // Four beats of 120 bpm in one second.
    expect(heard).toEqual(['start@0', 'bar 1@0', 'beat 1@0', 'beat 2@0.25', 'beat 3@0.5', 'beat 4@0.75', 'bar 2@1', 'beat 1@1']);
    expect(rate.snapshot.baseValue).toBe(2);
    expect(module.params.get('tempo')!.snapshot.baseValue).toBe(120);
    expect(runtime.exportProject().session).toMatchObject({rate: 2, tempo: {bpm: 120}});
    // The parameter commands the Session, from where it is; a rate set elsewhere reaches the parameter.
    const position = runtime.session!.position;
    rate.setBaseValue(0.5);
    await settle();
    expect(runtime.session!.snapshot.rate).toBe(0.5);
    expect(runtime.session!.position).toBeCloseTo(position, 6);
    run(start + 2.1);
    expect(runtime.session!.position).toBeCloseTo(position + 0.5, 2);
    await runtime.session!.setRate(1.25);
    expect(rate.snapshot.baseValue).toBe(1.25);
    expect(errors).toEqual([]);
    module.inputs.command.receive(parseMessage('rate 8'));
    module.inputs.command.receive(parseMessage('rate fast'));
    await settle();
    expect(errors).toEqual(['A playback rate is a number from 0.25 to 4; 1 plays as written.', 'rate takes a number of times as written, such as 0.5 or 2.']);
    expect(runtime.session!.snapshot.rate).toBe(1.25);
  });

  it('takes its first rate from the project, and a control turned quickly never sees an older rate come back', async () => {
    const {runtime, errors} = setup();
    await runtime.restore(project(120, {rate: 1.5}));
    const rate = runtime.getModule('session')!.params!.get('rate')!;
    expect(rate.snapshot.baseValue).toBe(1.5);
    const seen: number[] = [];
    rate.subscribe(snapshot => seen.push(snapshot.baseValue));
    seen.length = 0;
    void runtime.session!.play();
    for (const value of [1.6, 1.7, 1.8, 1.9, 2]) rate.setBaseValue(value);
    await settle();
    expect(seen).toEqual([1.6, 1.7, 1.8, 1.9, 2]);
    expect(runtime.session!.snapshot.rate).toBe(2);
    expect(errors).toEqual([]);
  });

  it('sends a beat once though the Session is anchored again after the clock called it early', async () => {
    // A clock that calls every event 50 ms early, as the audio clock's lookahead does.
    const audio = new FakeContext();
    audio.state = 'running';
    audio.currentTime = 0;
    const manual = new ManualMessageClock(0);
    const early = {now: () => manual.now(), schedule: (time: number, callback: (at: number) => void) => manual.schedule(Math.max(manual.now(), time - 0.05), () => callback(time))};
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createKernelPlugins({clock: () => early as never})) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    const run = (to: number) => { for (let at = manual.now(); at < to - 1e-9;) { at = Math.min(to, at + 0.005); audio.currentTime = at; manual.advance(at); } };
    await runtime.restore(project(120));
    const {heard} = listen(runtime);
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    // The first beat is called before it sounds; the Session is then anchored again at the same origin.
    run(start - 0.02);
    expect(heard.filter(item => item.startsWith('beat'))).toEqual(['beat 1@0']);
    await runtime.session!.setRate(1);
    await settle();
    run(start + 1.1);
    expect(heard.filter(item => item.startsWith('bar') || item.startsWith('beat'))).toEqual(['bar 1@0', 'beat 1@0', 'beat 2@0.5', 'beat 3@1']);
  });

  it('reads a position as seconds, bar beat tick or bar.beat.tick, and refuses a word it does not know', () => {
    const tempo = createMusicalTempo({bpm: 120, beatsPerBar: 4, beatUnit: 4});
    const atoms = (text: string) => parseMessage(`seek ${text}`).atoms;
    expect(sessionPosition(atoms('1.5'), tempo)).toBe(1.5);
    expect(sessionPosition(atoms('2 3'), tempo)).toBe(3);
    expect(sessionPosition(atoms('2.3.240'), tempo)).toBe(3.25);
    expect(sessionPosition(atoms('250ms'), tempo)).toBe(0.25);
    expect(sessionPosition(atoms('soon'), tempo)).toBeUndefined();
    const {errors} = setup();
    const module = new SessionControl({clock: new ManualMessageClock(0), onError: error => errors.push((error as Error).message)});
    module.inputs.command.receive(parseMessage('rewind'));
    module.inputs.command.receive(parseMessage('seek soon'));
    expect(errors).toEqual(['The Session does not take rewind.', 'seek takes seconds, bar beat [tick], or bar.beat.tick.']);
    // A text sent whole, as a script does with outlet(0, 'seek 0'), is named with how to send it.
    module.inputs.command.receive({selector: 'symbol', atoms: [{type: 'symbol', value: 'seek 0'}]} as never);
    expect(errors.at(-1)).toBe('The Session does not take the text “seek 0” as one value: send the word and its values apart, as "seek", "0".');
    // A long text is quoted by its beginning.
    module.inputs.command.receive({selector: 'symbol', atoms: [{type: 'symbol', value: 'seek 10 '.repeat(100_000)}]});
    expect(errors.at(-1)).toMatch(/^The Session does not take the text “seek 10 seek .*…” as one value/);
    expect(errors.at(-1)!.length).toBeLessThan(400);
    module.dispose();
  });
});

describe.each(['ahead', 'due'] as const)('a command that comes with a time (DEC-141), on a clock that calls %s', clock => {
  afterEach(endRigs);
  /** `select 3` on the bars, and messages sent in turn when it is: what the graph `bar, select 3, pause` does. */
  const onBar = (bar: number, ...texts: string[]) => ({
    modules: [{id: 'which', contextId: 'root', plugin: {id: 'webmusic.select', version: '1.0.0'}, config: {matches: [bar]}},
      ...texts.map((text, index) => ({id: `say${index}`, contextId: 'root', plugin: {id: 'webmusic.message-box', version: '1.0.0'}, config: {text}}))],
    connections: [['session', 'bar', 'which', 'in0'], ...texts.flatMap((_, index) => [['which', 'out0', `say${index}`, 'trigger'], [`say${index}`, 'message', 'session', 'command']])]
      .map(([from, out, to, into], index) => ({id: `c${index}`, kind: 'message', from: {moduleId: from, port: out}, to: {moduleId: to, port: into}})),
  });
  const onThird = (...texts: string[]) => onBar(3, ...texts);

  it('stands on the bar that paused it, and plays on past it', async () => {
    const it = await sessionRig({clock, tracks: [quarters(20)], ...onThird('pause')});
    await it.play();
    await it.run(5);
    expect(it.session.snapshot.paused).toBe(true);
    expect(it.session.position).toBeCloseTo(4, 9);
    expect(it.log('bar')).toEqual(['1@0', '2@2', '3@4']);
    expect(it.log('beat').slice(-2)).toEqual(['4@3.5', '1@4']);
    const events = it.log('fx'), ticks = it.times('ticks');
    // Bar 3 was given: played on from it, it neither comes again nor pauses again. What had not been given there yet comes now.
    await it.play();
    await it.run(2.6);
    expect(it.session.position).toBeCloseTo(6.6, 6);
    expect(it.log('bar')).toEqual(['4@2']);
    expect(it.log('beat')).toEqual(['2@0.5', '3@1', '4@1.5', '1@2', '2@2.5']);
    expect([...events, ...it.log('fx')].map(text => text.split('@')[0])).toEqual(Array.from({length: 14}, (_, index) => `q${index}`));
    expect([...ticks, ...it.times('ticks')]).toHaveLength(14);
    // A seek to just before it comes to it again.
    await it.session.seek(3.9);
    await it.run(it.now() + 0.3);
    expect([it.session.snapshot.paused, it.session.position]).toEqual([true, expect.closeTo(4, 9)]);
    expect(it.errors).toEqual([]);
  });

  it('plays on where a bar says `play` and it plays already, and stands on the bar where that says `pause` as well', async () => {
    const on = await sessionRig({clock, tracks: [quarters(20)], ...onThird('play')});
    await on.play();
    await on.run(5.2);
    expect(on.session.position).toBeCloseTo(5.2, 6);
    expect(on.log('fx').slice(7)).toEqual(['q7@3.5', 'q8@4', 'q9@4.5', 'q10@5']);

    const both = await sessionRig({clock, tracks: [quarters(20)], ...onThird('play', 'pause')});
    await both.play();
    await both.run(5);
    expect([both.session.snapshot.paused, both.session.position]).toEqual([true, expect.closeTo(4, 9)]);
    await both.play();
    await both.run(1.2);
    expect([both.session.snapshot.paused, both.session.position]).toEqual([false, expect.closeTo(5.2, 6)]);

    // In the other order it pauses, and starts again from there.
    const again = await sessionRig({clock, tracks: [quarters(20)], ...onThird('pause', 'play')});
    await again.play();
    await again.run(5);
    expect([again.session.snapshot.paused, again.session.position > 4.9, again.log('bar')]).toEqual([false, true, ['1@0', '2@2', '3@4']]);
  });

  it.each([-0.1, 0, 0.03, 0.08])('is not paused by that bar again when the tempo is slowed %f s after it plays on', async after => {
    const it = await sessionRig({clock, tracks: [quarters(20)], ...onThird('pause')});
    await it.play();
    await it.run(5);
    const count = () => [it.log('fx').length, it.times('ticks').length] as const, [events, ticks] = count();
    for (const name of ['bar', 'beat']) it.log(name);
    // At 119 bar 3 begins 34 ms further on: ahead of playback once more, and the same beat to the ear.
    if (after < 0) await it.send('session', 'tempo 119');
    await it.play();
    await it.run(after);
    if (after >= 0) await it.send('session', 'tempo 119');
    await it.run(1.2);
    expect([it.session.snapshot.paused, it.log('bar'), it.log('beat').map(text => text.split('@')[0])]).toEqual([false, [], ['2', '3']]);
    // The sequence and the timer give theirs of that bar once, before the pause or after it.
    const [more, others] = count();
    expect([events + more, ticks + others]).toEqual([11, 11]);
  });

  // At the slower tempo bar 3 lies 34 ms further on, and bar 1 where it did.
  it.each([[3, 4, 8, 0.034, 0.538], [1, 0, 0, 0, 0.504]])('gives what lies on bar %i when it plays on, where a held page came to the bar first and the tempo had changed meanwhile', async (bar, place, first, at, next) => {
    const it = await sessionRig({clock, tracks: [quarters(20)], ...onBar(bar, 'pause')});
    await it.play();
    await it.run(place - 0.055);
    it.log('fx'); it.log('ticks');
    // The page calls again 25 ms after the bar, when someone has just slowed the tempo.
    it.audio.currentTime += 0.08;
    await it.send('session', 'tempo 119');
    await it.run(place + 0.5);
    expect([it.session.snapshot.paused, it.session.position, it.log('bar').at(-1)]).toEqual([true, expect.closeTo(place, 9), `${bar}@${place}`]);
    const given = [it.log('fx'), it.times('ticks')];
    it.log('beat');
    await it.play();
    await it.run(next + 0.05);
    // The bar was sent. An event and a tick there were not, unless they came before its message.
    expect([it.log('fx'), it.times('ticks'), it.log('bar'), it.log('beat')]).toEqual([
      given[0]!.length ? [`q${first + 1}@${next}`] : [`q${first}@${at}`, `q${first + 1}@${next}`], given[1]!.length ? [next] : [at, next], [], [`2@${next}`]]);
  });

  it('tells the end of a sequence that lies on the bar when it plays on, where a held page came to the bar first', async () => {
    const it = await sessionRig({clock, tracks: [quarters(8)], length: 3840, ...onThird('pause')});
    await it.play();
    await it.run(3.945);
    it.audio.currentTime += 0.08;
    await it.send('session', 'tempo 119');
    await it.run(4.5);
    expect([it.session.position, it.log('done')]).toEqual([expect.closeTo(4, 9), []]);
    await it.play();
    await it.run(0.6);
    expect(it.log('done')).toEqual(['bang@0.034']);
  });

  it('gives the lines of the loop it is put in when it plays on, not only those after the line that paused it', async () => {
    const it = await sessionRig({clock, tracks: [quarters(20)], ...onThird('pause')});
    await it.play();
    await it.run(5);
    for (const name of ['bar', 'beat', 'fx', 'ticks']) it.log(name);
    // It stands on bar 3, and a loop set right after the start lets it begin with bar 1.
    await it.play();
    await it.session.setLoop({startSeconds: 0, endSeconds: 4});
    await it.run(0.7);
    expect([it.log('bar'), it.log('beat'), it.log('fx'), it.times('ticks')]).toEqual([['1@0'], ['1@0', '2@0.5'], ['q0@0', 'q1@0.5'], [0, 0.5]]);
  });

  it('lets everything before its time go out first', async () => {
    // An event every 12.5 ms.
    const it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: Array.from({length: 120}, (_, index) => ({time: index * 12, value: `${index}`}))}]});
    await it.play();
    await it.run(0.5);
    await it.send('session', 'pause', 1);
    await it.run(1.2);
    expect(it.session.position).toBeCloseTo(1, 9);
    const events = it.log('fx').map(text => Number.parseInt(text));
    expect(events.filter(event => event < 80)).toEqual(Array.from({length: 80}, (_, index) => index));
    await it.play();
    await it.run(0.3);
    expect([events.includes(80), it.log('fx')[0]]).toEqual(events.includes(80) ? [true, '81@0.012'] : [false, '80@0']);
  });

  it.each([[0.5, null], [2, null], [0.5, {startSeconds: 4, endSeconds: 6}]])('changes the rate to %f at the bar that says so and loses nothing there, however late the clock calls, with loop %j', async (rate, loop) => {
    // An event every 12.5 ms and a tick every 62.5 ms, in calls 40 ms apart: most of a call lies past the bar.
    const it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: Array.from({length: 400}, (_, index) => ({time: index * 12, value: `${index}`}))}], metro: {interval: '32n'}, ...onThird(`rate ${rate}`)});
    await it.session.setLoop(loop);
    await it.play();
    await it.run(5, 0.04);
    const at = (place: number) => Math.round((place < 4 ? place : 4 + (place - 4) / rate) * 1000) / 1000, count = (each: number) => Array.from({length: 400}, (_, index) => at(index * each)).filter(time => time < 4.9);
    const given = (times: number[]) => times.filter(time => time < 4.9);
    // What a clock that calls ahead gave out before the bar's message stays given, for the time it had.
    const near = (times: number[], each: number) => { const due = count(each); expect(times).toHaveLength(due.length); for (const [index, time] of times.entries()) expect(Math.abs(time - due[index]!)).toBeLessThan(clock === 'ahead' && time > 4 && time < 4.06 ? 0.03 : 0.0011); };
    near(given(it.times('fx')), 0.0125);
    near(given(it.times('ticks')), 0.0625);
    expect(it.errors).toEqual([]);
  });

  it('begins each pass with its first event, though its own loop gave that a moment before and the bar says a tempo there', async () => {
    // One event on every beat of its own, and a loop that ends 50 ms after a beat. With a change of tempo far ahead, each command makes the map anew.
    const first = onThird('tempo 120'), it = await sessionRig({clock, tempo: {changes: [{at: 60, bpm: 90}]}, tracks: [quarters(1)], length: 480, sequence: {loop: true}, modules: [{...first.modules[0]!, config: {matches: [1]}}, first.modules[1]!], connections: first.connections});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2.05});
    await it.play();
    await it.run(4.4);
    expect(it.log('fx')).toEqual([0, 0.5, 1, 1.5, 2, 2.05, 2.55, 3.05, 3.55, 4.05, 4.1].map(time => `q0@${time}`));
    expect(it.errors).toEqual([]);
  });

  it.each([['loop 2.1.0 3.1.0', 2, 0.005], ['loop 2.1.0 3.1.0', 2, 0.09], ['loop 1.3.0 3.3.0', 4, 0.005], ['loop 1.3.0 3.3.0', 4, 0.04], ['loop 1.3.0 3.3.0', 4, 0.09]])('begins right on the bar that says %s with what lies there, in a pass of %i s, though the clock calls only every %f s', async (text, length, step) => {
    // Playback is at 6 s when the fourth bar begins, and 2 s in either loop: where the one begins, and inside the other. An event every 25 ms.
    const third = onThird(text), it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: Array.from({length: 400}, (_, index) => ({time: index * 24, value: `${index}`}))}],
      modules: [{...third.modules[0]!, config: {matches: [4]}}, third.modules[1]!], connections: third.connections});
    await it.play();
    await it.run(9.8, step);
    const from = length === 2 ? 80 : 40, all = it.log('fx').map(entry => entry.split('@').map(Number) as [number, number]), there = all.filter(([event, time]) => event < 230 && time > 5.9);
    expect(there.filter(([, time]) => time < 9.7)).toEqual(Array.from({length: 148}, (_, index) => [from + (index + 80 - from) % (length * 40), Math.round(6000 + index * 25) / 1000]));
    const lines = (name: string) => it.times(name).filter(time => time > 5.9 && time < 9.7);
    expect([lines('ticks'), lines('beat')]).toEqual([1, 2].map(() => [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5]));
    expect(it.errors).toEqual([]);
  });

  it('plays on up to its own time when it says a loop that ends a hair before that', async () => {
    // Bar 3 is at 4 s, and the loop it says ends 10 ms sooner. An event lies between the two.
    const it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: [{time: 3835, value: 'near'}, {time: 4320, value: 'far'}]}], ...onThird('loop 2 3.99')});
    await it.play();
    await it.run(4.6);
    expect([it.log('fx'), it.log('loop')]).toEqual([['near@3.995'], []]);
    // Playback was a hundredth past that end at its time, and is as far into the loop from then on.
    expect(it.session.position).toBeCloseTo(2.61, 6);
    await it.run(6.1);
    expect(it.log('loop')).toEqual(['bang@5.98']);
  });

  it('gives a jump, and each line there, once, though the tempo changes between the telling of a command and its time', async () => {
    // The rate is for the jump at 4 s, and a hand moves the tempo in the 40 ms before it.
    const it = await sessionRig({clock, tracks: [quarters(20)]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(3.9);
    await it.send('session', 'rate 0.5', 4);
    await it.run(3.985);
    await it.send('session', 'tempo 119.5');
    await it.run(4.6);
    const near = (name: string) => it.log(name).filter(text => Number(text.split('@')[1]) > 3.8);
    expect([near('loop'), near('bar'), near('beat'), near('ticks'), near('fx')]).toEqual([['bang@4'], ['1@4'], ['1@4'], ['bang@4'], ['q0@4']]);
    expect(it.errors).toEqual([]);
  });

  it('seeks, loops and changes the tempo when its time has come, each on its own and in the order they came', async () => {
    const it = await sessionRig({clock, tracks: [quarters(20)], ...onThird('loop 3.1.0 4.1.0, seek 3.3.0, tempo 60')});
    await it.play();
    await it.run(3.95);
    expect([it.session.snapshot.loop, it.runtime.exportProject().session.tempo?.bpm]).toEqual([null, 120]);
    await it.run(4.02);
    expect(it.session.snapshot.loop).toEqual({startSeconds: 4, endSeconds: 6});
    expect(it.session.position).toBeCloseTo(5, 6);
    expect(it.runtime.exportProject().session.tempo?.bpm).toBe(60);
    // One given for later waits longer, though it was given first.
    await it.send('session', 'rate 2', 4.9);
    await it.send('session', 'rate 0.5', 4.6);
    await it.run(4.55);
    expect(it.session.snapshot.rate).toBe(1);
    await it.run(4.62);
    expect(it.session.snapshot.rate).toBe(0.5);
    await it.run(4.92);
    expect(it.session.snapshot.rate).toBe(2);
    expect(it.errors).toEqual([]);
  });

  it.each([[2832, 2846.4], [2300, 2400]])('ends a sequence on the bar whose tempo passes over its end, and plays nothing from before it, at %d and %d', async (last, end) => {
    // At 180 the last event is 33 ms and the end 23 ms before bar 2, at 2 s, or both are a good deal before it. At 120 they are still ahead.
    const it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: [{time: 0, value: 'first'}, {time: last, value: 'last'}]}], length: end, ...onBar(2, 'tempo 180')});
    await it.play();
    await it.run(3.5);
    expect([it.log('fx'), it.log('done'), it.log('bar'), it.errors]).toEqual([['first@0'], ['bang@2'], ['1@0', '2@2', '3@2.667'], []]);
  });

  it('says at once what it does not take, and nothing it was told waits for a module that is gone', async () => {
    const it = await sessionRig({clock, tracks: [quarters(20)]});
    await it.play();
    await it.run(1);
    await it.send('session', 'seek soon', 1.5);
    expect(it.errors).toEqual(['seek takes seconds, bar beat [tick], or bar.beat.tick.']);
    await it.send('session', 'pause', 1.5);
    it.runtime.removeModule('session');
    await it.run(1.8);
    expect(it.session.snapshot.paused).toBe(false);
  });

  it('starts no earlier than the time a start comes with', async () => {
    const it = await sessionRig({clock, tracks: [quarters(20)]});
    await it.send('session', 'play', 1.25);
    expect(it.session.scheduling.snapshot.originTime).toBe(1.25);
    await it.run(1.8);
    expect(it.log('fx')).toEqual(['q0@1.25', 'q1@1.75']);
    // Given after a pause that has yet to come, for the same time, it waits for that pause.
    await it.send('session', 'pause', 2);
    await it.send('session', 'play', 2);
    await it.run(1.95);
    expect(it.session.position).toBeCloseTo(0.7, 6);
    await it.run(2.7);
    // It stood at 0.75 s, and began again after the lead-in.
    const [first, ...more] = it.exact('fx');
    expect([it.session.snapshot.paused, more]).toEqual([false, []]);
    expect(first! - it.session.scheduling.snapshot.originTime).toBeCloseTo(0.25, 6);
  });
});
