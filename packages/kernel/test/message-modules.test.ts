import {afterEach, describe, expect, it} from 'vitest';
import {
  ManualMessageClock, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ParamHandle, ParamSurface, ProjectPluginRegistry,
  formatMessage, message, parseMessage, parseModuleProject, symbolAtom, type Message, type MessageOutputPort, type ModuleProject, type ProjectPluginFactory,
} from '../src/module';
import {
  Counter, FunctionModule, Metro, NumberValue, TextField, Toggle, compileExpr, createMessagePlugins, expr, functionModule, pack, print, random, route,
  scale, seededRandom, select, trigger, unpack,
} from '../src/message';
import {NoteMaker, checkModuleConformance, createStructurePlugins, moduleControlOf} from '../src/module';
import {sequencerPlugin} from '../src/sequence';
import {inputOf, moduleRecord, outputOf} from '../../../test/module-text';
import {FakeContext, FakeNode, FakeParam} from './processor-fakes';

class ObjectContext extends FakeContext {
  readonly sources: {offset: FakeParam; started: boolean; stopped: boolean}[] = [];
  createConstantSource() {
    const node = Object.assign(new FakeNode(this, 'constant'), {offset: new FakeParam(0, 'a-rate'), started: false, stopped: false,
      start() { node.started = true; }, stop() { node.stopped = true; }});
    this.sources.push(node);
    return node;
  }
  createChannelMerger() { return new FakeNode(this, 'merger'); }
  createChannelSplitter() { return new FakeNode(this, 'splitter'); }
}

type Spec = readonly [id: string, text: string];
type Wire = readonly [from: string, to: string, kind?: 'message' | 'control'];

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

/** A project of modules in test notation: `[id, 'metro 250']`, cords as `'a:0'` → `'b:1'` (output, input, by position). */
function project(objects: readonly Spec[], wires: readonly Wire[], states: Record<string, unknown> = {}, extra: readonly object[] = []): ModuleProject {
  const text = new Map(objects);
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'component',
    contexts: [{id: 'root'}],
    modules: [...extra, ...objects.map(([id, words]) => moduleRecord(id, words, states[id]))],
    connections: wires.filter(wire => wire[2] !== 'control').map(([from, to], index) => {
      const [fromId, outlet] = from.split(':'), toId = to.slice(0, to.indexOf(':')), inlet = to.slice(to.indexOf(':') + 1);
      return {id: `c${index}`, kind: 'message', from: {moduleId: fromId, port: outputOf(text.get(fromId!)!, Number(outlet))},
        to: {moduleId: toId, port: inlet.startsWith('param') ? inlet : inputOf(text.get(toId)!, Number(inlet))}};
    }),
  });
}

function setup(extra: ProjectPluginFactory[] = []) {
  const audio = new ObjectContext();
  audio.state = 'running';
  audio.currentTime = 0;
  const clock = new ManualMessageClock(0);
  const printed: string[] = [];
  const errors: unknown[] = [];
  let seed = 0.5;
  const plugins = new ProjectPluginRegistry();
  const environment = {clock: () => clock, print: (name: string, text: string) => printed.push(`${name}: ${text}`),
    random: () => seed, onError: (error: unknown) => errors.push(error)};
  for (const plugin of [...createMessagePlugins(environment), ...createStructurePlugins(environment), sequencerPlugin(environment)]) plugins.register(plugin);
  for (const plugin of extra) plugins.register(plugin);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  runtimes.push(runtime);
  // Inputs come first in a module's ports, in the order it declares them.
  const send = (id: string, text: string, inlet = 0) => {
    const port = runtime.getModule(id)!.ports!().filter(item => item.direction === 'input')[inlet] as unknown as {receive(value: Message): void};
    port.receive(parseMessage(text));
  };
  const advance = (seconds: number) => { audio.currentTime = seconds; clock.advance(seconds); };
  return {audio, clock, runtime, printed, errors, send, advance, setSeed: (value: number) => { seed = value; }};
}

async function run(objects: readonly Spec[], wires: readonly Wire[], states?: Record<string, unknown>) {
  const harness = setup();
  expect((await harness.runtime.restore(project(objects, wires, states))).status).toBe('committed');
  return harness;
}

describe('message modules in a project', () => {
  it('registers every module type by a name that carries no layer word (FORM-A1)', () => {
    const ids = [...createMessagePlugins(), ...createStructurePlugins(), sequencerPlugin()].map(plugin => plugin.id);
    expect(ids).toEqual(['webmusic.select', 'webmusic.route', 'webmusic.trigger', 'webmusic.pack', 'webmusic.unpack', 'webmusic.expr',
      'webmusic.scale', 'webmusic.random', 'webmusic.print', 'webmusic.load-bang', 'webmusic.metro', 'webmusic.delay', 'webmusic.pipe',
      'webmusic.line', 'webmusic.counter', 'webmusic.gate', 'webmusic.switch', 'webmusic.control-source', 'webmusic.control-ramp',
      'webmusic.button', 'webmusic.toggle', 'webmusic.number', 'webmusic.choice', 'webmusic.message-box', 'webmusic.value-list', 'webmusic.plot', 'webmusic.text-field',
      'webmusic.matrix', 'webmusic.span', 'webmusic.curve', 'webmusic.transport-readout', 'webmusic.session-control', 'webmusic.quantize', 'webmusic.judge', 'webmusic.key', 'webmusic.latency', 'webmusic.gamepad', 'webmusic.hid', 'webmusic.osc-in', 'webmusic.osc-out',
      'webmusic.script', 'webmusic.canvas', 'webmusic.note-maker', 'webmusic.nested', 'webmusic.poly', 'webmusic.inlet', 'webmusic.outlet', 'webmusic.voice',
      'webmusic.preset', 'webmusic.nodes', 'webmusic.mc.pack', 'webmusic.mc.unpack', 'webmusic.parameter-control', 'webmusic.parameter-envelope', 'webmusic.parameter-pad', 'webmusic.parameter-wavetable', 'webmusic.modulation-depth', 'webmusic.modulation-edit', 'webmusic.modulation-matrix',
      'webmusic.parameter', 'webmusic.sequencer']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some(id => id.includes('object'))).toBe(false);
  });

  it('counts metro ticks, selects zero and flashes a button at the tick time (MSG-A1)', async () => {
    const {advance, printed, runtime} = await run(
      [['go', 'loadbang'], ['tick', 'metro 250'], ['count', 'counter 7'], ['zero', 'select 0'], ['flash', 'button'], ['log', 'print n']],
      [['go:0', 'tick:0'], ['tick:0', 'count:0'], ['count:0', 'zero:0'], ['zero:0', 'flash:0'], ['count:0', 'log:0']]);
    const button = moduleControlOf(runtime.getModule('flash'))!;
    expect(printed).toEqual(['n: 0']);
    expect(button.snapshot()).toEqual({flashes: 1});
    advance(2.05);
    expect(printed.slice(-1)).toEqual(['n: 0']);
    expect(printed).toHaveLength(9);
    expect(button.snapshot()).toEqual({flashes: 2});
  });

  it('does nothing until its graph commits, and keeps state across a rebuild (MSG-A5)', async () => {
    const harness = setup();
    const objects: Spec[] = [['tick', 'metro 100'], ['count', 'counter'], ['log', 'print']];
    const wires: Wire[] = [['tick:0', 'count:0'], ['count:0', 'log:0']];
    await harness.runtime.restore(project(objects, wires));
    harness.send('tick', '1');
    harness.advance(0.25);
    expect(harness.printed).toEqual(['print: 0', 'print: 1', 'print: 2']);
    const saved = harness.runtime.exportProject();
    expect(saved.modules.find(module => module.id === 'tick')?.config).toEqual({running: true, interval: 100});
    expect(saved.modules.find(module => module.id === 'count')?.config).toEqual({minimum: 0, next: 3});
    await harness.runtime.restore(saved);
    expect(harness.printed).toEqual(['print: 0', 'print: 1', 'print: 2', 'print: 3']);
    harness.advance(0.36);
    expect(harness.printed.slice(-1)).toEqual(['print: 4']);
  });

  it('tells a listener of a restored project before anything in it acts, so it hears what is sent as it loads', async () => {
    const harness = setup(), {runtime} = harness;
    const heard: string[] = [];
    let followed: unknown;
    runtime.subscribe(() => {
      const output = runtime.getModule('go')?.ports!().find(port => port.direction === 'output') as MessageOutputPort | undefined;
      if (!output || output === followed) return;
      followed = output;
      output.subscribe(value => { heard.push(value.selector); });
    });
    const loading = project([['go', 'loadbang'], ['log', 'print n']], [['go:0', 'log:0']]);
    await runtime.restore(loading);
    expect([heard, harness.printed]).toEqual([['bang'], ['n: bang']]);
    // Each time it is built again, the listener is told in time.
    await runtime.restore(loading);
    expect(heard).toEqual(['bang', 'bang']);
  });

  it('tells it of a module an edit adds or makes again before that acts, and follows it with the project\'s bindings first', async () => {
    const {runtime} = setup();
    const heard: string[] = [];
    let followed: unknown;
    runtime.subscribe(() => {
      const output = runtime.getModule('go')?.ports!().find(port => port.direction === 'output') as MessageOutputPort | undefined;
      if (output) heard.push('told');
      if (!output || output === followed) return;
      followed = output;
      output.subscribe(value => { heard.push(value.selector); });
    });
    await runtime.restore(project([['log', 'print n']], []));
    await runtime.addModule({id: 'go', contextId: 'root', plugin: {id: 'webmusic.load-bang', version: '1.0.0'}, config: {}});
    // And again once it has, for a listener that reads what came of it.
    expect(heard).toEqual(['told', 'bang', 'told']);
    // Made again beside a dial that is bound to what its bang sends on.
    const now = runtime.exportProject(), box = 'message 7';
    await runtime.update({...now, modules: [...now.modules.map(record => ({...record, config: {...record.config, again: true}})), moduleRecord('box', box),
      {id: 'dial', contextId: 'root', plugin: {id: 'webmusic.parameter', version: '1.0.0'}, config: {name: 'dial', min: 0, max: 10}}],
    connections: [{id: 'sent', kind: 'message', from: {moduleId: 'go', port: outputOf('loadbang', 0)}, to: {moduleId: 'box', port: inputOf(box, 0)}}],
    bindings: [{id: 'turn', source: {kind: 'message', moduleId: 'box', port: outputOf(box, 0)}, target: {moduleId: 'dial', param: 'dial'}}]});
    expect([heard.filter(item => item === 'bang'), runtime.getModule('dial')!.params!.get('dial')!.snapshot.baseValue]).toEqual([['bang', 'bang'], 7]);
  });

  it('lets nothing act in a project its listener has let go of', async () => {
    const harness = setup(), {runtime} = harness;
    runtime.subscribe(snapshot => { if (snapshot.project && !snapshot.disposed) runtime.dispose(); });
    await runtime.restore(project([['go', 'loadbang'], ['log', 'print n']], [['go:0', 'log:0']]));
    expect([runtime.snapshot().disposed, harness.printed]).toEqual([true, []]);
  });

  it('fires trigger right to left and fans out in connection order (MSG-A2)', async () => {
    const {send, printed} = await run(
      [['t', 'trigger b i f s'], ['a', 'print a'], ['b', 'print b'], ['c', 'print c'], ['d', 'print d']],
      [['t:0', 'a:0'], ['t:1', 'b:0'], ['t:2', 'c:0'], ['t:3', 'd:0']]);
    send('t', '2.7 x');
    expect(printed).toEqual(['d: x', 'c: 2.7', 'b: 2', 'a: bang']);
  });

  it('routes, gates, switches, packs and unpacks', async () => {
    const {send, printed} = await run(
      [['r', 'route freq amp'], ['g', 'gate 2'], ['s', 'switch 2 1'], ['p', 'pack 0 0.5 s'], ['u', 'unpack 0 0.'], ['log', 'print']],
      [['r:0', 'log:0'], ['r:2', 'log:0'], ['g:1', 'log:0'], ['s:0', 'log:0'], ['p:0', 'log:0'], ['u:0', 'log:0'], ['u:1', 'log:0']]);
    send('r', 'freq 440'); send('r', 'other 1');
    send('g', '9', 1); send('g', '2'); send('g', 'hello', 1);
    send('s', 'a', 1); send('s', 'b', 2);
    send('p', '7', 1); send('p', 'name', 2); send('p', '3');
    send('u', '1 2 3');
    expect(printed).toEqual(['print: 440', 'print: other 1', 'print: hello', 'print: a', 'print: 3 7. name', 'print: 2.', 'print: 1']);
  });

  it('evaluates expr with Max typing, scales and draws seeded randoms', async () => {
    const {send, printed, setSeed} = await run(
      [['e', 'expr $i1 / $i2 + $f3'], ['sc', 'scale 0 127 0. 1.'], ['rnd', 'random 10'], ['log', 'print']],
      [['e:0', 'log:0'], ['sc:0', 'log:0'], ['rnd:0', 'log:0']]);
    send('e', '2', 1); send('e', '0.25', 2); send('e', '7');
    send('sc', '127');
    setSeed(0.75); send('rnd', 'bang');
    expect(printed).toEqual(['print: 3.25', 'print: 1.', 'print: 7']);
    expect(compileExpr('$i1 > 2 ? 10 : max($i1, -3)').evaluate([1]).value).toBe(1);
    expect(compileExpr('7 / 2').evaluate([])).toEqual({value: 3, float: false});
    expect(() => compileExpr('foo(1)')).toThrow(/no function/);
    expect(() => compileExpr('1 +')).toThrow(SyntaxError);
  });

  it('times delay, pipe and line on the clock', async () => {
    const {send, advance, printed} = await run(
      [['d', 'delay 100'], ['p', 'pipe 50'], ['l', 'line 0. 50'], ['log', 'print']],
      [['d:0', 'log:0'], ['p:0', 'log:0'], ['l:0', 'log:0'], ['l:1', 'log:0']]);
    send('d', 'bang'); send('p', '1 2');
    advance(0.06);
    expect(printed).toEqual(['print: 1 2']);
    advance(0.11);
    expect(printed).toEqual(['print: 1 2', 'print: bang']);
    send('l', '1 100');
    advance(0.4);
    expect(printed.slice(2)).toEqual(['print: 0.5', 'print: 1.', 'print: bang']);
  });

  it('sets a parameter from a message cord (MSG-A3)', async () => {
    const handle = new ParamHandle({id: 'frequency', unit: 'Hz', range: {min: 20, max: 20000}, defaultValue: 1000});
    const filter: ProjectPluginFactory = {id: 'test.filter', version: '1', create: ({record}) => ({
      module: {id: record.id, params: new ParamSurface([handle])}, ports: [], dispose: () => {}})};
    const harness = setup([filter]);
    await harness.runtime.restore(project([['n', 'number']], [['n:0', 'f:param:frequency']], {},
      [{id: 'f', contextId: 'root', plugin: {id: 'test.filter', version: '1'}, config: {}}]));
    moduleControlOf(harness.runtime.getModule('n'))!.interact(parseMessage('440'));
    expect(handle.snapshot.baseValue).toBe(440);
  });

  it('drives sig and ramp control outputs on the scheduled time (MSG-A4)', async () => {
    const {audio, send, runtime} = await run([['s', 'sig 0.5'], ['r', 'ramp']], []);
    expect(runtime.snapshot().modules[0]!.ports.map(port => `${port.kind}/${port.id}`)).toEqual(['message/value', 'control/output']);
    const [sig, ramp] = audio.sources;
    expect(sig!.started).toBe(true);
    const timed = parseMessage('0.25', 0.5);
    (runtime.getModule('s')!.ports!()[0] as {receive(value: Message): void}).receive(timed);
    expect(sig!.offset.writes.at(-1)).toEqual({value: 0.25, time: 0.5});
    send('r', '1 100 0 50');
    expect(ramp!.offset.writes.map(write => write.value)).toEqual([0, 1, 0]);
    expect(ramp!.offset.writes.at(-1)!.time).toBeCloseTo(0.15);
    runtime.dispose();
    expect(sig!.stopped).toBe(true);
  });

  it('holds interface values, with set changing them silently', async () => {
    const {send, printed, runtime} = await run(
      [['t', 'toggle'], ['n', 'number 0 10'], ['f', 'slider 0. 1.'], ['m', 'message $1 times, done'], ['menu', 'menu low mid high'],
        ['ms', 'multislider 3 0 10'], ['x', 'matrix 2 2'], ['l', 'list intro theme coda'], ['log', 'print']],
      [['t:0', 'log:0'], ['n:0', 'log:0'], ['f:0', 'log:0'], ['m:0', 'log:0'], ['menu:0', 'log:0'], ['menu:1', 'log:0'], ['ms:0', 'log:0'], ['x:0', 'log:0'], ['l:1', 'log:0']]);
    const view = (id: string) => moduleControlOf(runtime.getModule(id))!;
    view('t').interact(parseMessage('bang'));
    send('t', 'set 0');
    send('n', '99');
    view('f').interact(parseMessage('0.25'));
    send('m', '3');
    view('menu').interact(parseMessage('2'));
    view('ms').interact(parseMessage('1 20 3'));
    view('x').interact(parseMessage('1 0 1'));
    // A list (DEC-114) is a choice shown as rows: it sends the item it is set to.
    view('l').interact(parseMessage('1'));
    expect(view('l').kind).toBe('list');
    expect(view('l').snapshot()).toEqual({items: ['intro', 'theme', 'coda'], index: 1});
    expect(printed).toEqual(['print: 1', 'print: 10', 'print: 0.25', 'print: 3 times', 'print: done', 'print: high', 'print: 2',
      'print: 1 10 3', 'print: 1 0 1', 'print: theme']);
    expect([view('t').snapshot(), view('n').snapshot(), view('menu').snapshot(), view('x').snapshot()]).toEqual([
      {on: false}, {value: 10, min: 0, max: 10, float: false}, {items: ['low', 'mid', 'high'], index: 2}, {columns: 2, rows: 2, cells: [0, 1, 0, 0]}]);
    expect(formatMessage(parseMessage('3 times'))).toBe('3 times');
  });

  it('keeps a module with bad options as an unresolved module with the reason', async () => {
    const harness = setup();
    expect((await harness.runtime.restore(project([['s', 'select'], ['e', 'expr 1 +'], ['log', 'print']], [['s:0', 'log:0']]))).status).toBe('committed');
    const modules = harness.runtime.snapshot().modules;
    expect(modules.map(module => module.status)).toEqual(['unresolved', 'unresolved', 'ready']);
    expect(harness.runtime.snapshot().unresolved.map(item => item.reason).join(' ')).toMatch(/select needs at least one value.*expr: expected a value/s);
  });

  it('refuses a record that carries argument text, with a readable reason (FORM-A5)', async () => {
    const harness = setup();
    const saved = {schema: 'webmusic.module-project', version: 1, id: 'old', contexts: [{id: 'root'}],
      modules: [{id: 'tick', contextId: 'root', plugin: {id: 'webmusic.metro', version: '1.0.0'}, config: {args: '250'}}]};
    expect((await harness.runtime.restore(parseModuleProject(saved))).status).toBe('committed');
    expect(harness.runtime.snapshot().modules[0]!.status).toBe('unresolved');
    expect(harness.runtime.snapshot().unresolved[0]!.reason).toMatch(/argument text.*options by name/);
    expect(harness.runtime.exportProject().modules[0]!.config).toEqual({args: '250'});
  });
});

describe('message functions on plain values (FORM-A3)', () => {
  const message = (text: string, time?: number) => parseMessage(text, time);

  it('computes without a graph', () => {
    expect(scale(0.5, {inLow: 0, inHigh: 1, outLow: 200, outHigh: 4000})).toBe(2100);
    expect(scale(64, {inLow: 0, inHigh: 127, outLow: 0, outHigh: 1, exponent: 2})).toBeCloseTo((64 / 127) ** 2);
    expect(select(3, [1, 3, 'x'])).toBe(1);
    expect(select('x', [1, 3, 'x'])).toBe(2);
    expect(select(9, [1, 3])).toBe(-1);
    expect(route(message('freq 440'), ['amp', 'freq'])).toEqual({index: 1, message: message('440')});
    expect(route(message('other 1'), ['amp']).index).toBe(-1);
    expect(trigger(message('2.7 x'), ['bang', 'int', 'float', 'symbol', {value: 5}]).map(formatMessage)).toEqual(['bang', '2', '2.7', 'x', '5']);
    expect(formatMessage(pack(['int', {type: 'float', value: 0.5}, 'symbol'], [3, 7, 'name']))).toBe('3 7. name');
    expect(unpack(message('1 2 3'), ['int', 'float']).map(part => part && formatMessage(part))).toEqual(['1', '2.']);
    expect(unpack(message('1'), ['int', 'float'])[1]).toBeUndefined();
    expect(expr('$i1 / $i2 + $f3', [7, 2, 0.25])).toBe(3.25);
    expect(random(10, () => 0.75)).toBe(7);
    const first = seededRandom(42), second = seededRandom(42);
    expect([first(), first()]).toEqual([second(), second()]);
    const lines: string[] = [];
    expect(print(message('freq 440'), 'log', line => lines.push(line))).toBe('log: freq 440');
    expect(lines).toEqual(['log: freq 440']);
  });

  it('does the same through the function adapter, with ports', () => {
    const sent: string[] = [];
    const module = functionModule(scale, {id: 'cutoff', options: {inLow: 0, inHigh: 1, outLow: 200, outHigh: 4000, float: true}});
    expect(module).toBeInstanceOf(FunctionModule);
    expect(module.describePorts().map(port => `${port.direction}/${port.id}`)).toEqual(
      ['input/value', 'input/inLow', 'input/inHigh', 'input/outLow', 'input/outHigh', 'output/result']);
    module.outputs.result!.subscribe(value => sent.push(`${formatMessage(value)}@${value.time}`));
    module.inputs.value!.receive(message('0.5', 2));
    module.inputs.outHigh!.receive(message('1000'));
    module.inputs.value!.receive(message('1'));
    expect(sent).toEqual(['2100.@2', '1000.@undefined']);
    // An operand stored through an input is not an authored option.
    expect(module.exportOptions()).toEqual({inLow: 0, inHigh: 1, outLow: 200, outHigh: 4000, exponent: 1, float: true});
    expect(() => functionModule(scale, {options: {inLow: 0}})).toThrow(/scale needs inLow, inHigh, outLow and outHigh/);
    module.dispose();
    module.dispose();
    expect(module.ports().every(port => port.readiness === 'detached')).toBe(true);
  });
});

describe('message classes without a project runtime (FORM-A2)', () => {
  it('a metronome ticks into a counter that a program reads', () => {
    const clock = new ManualMessageClock(0);
    const metro = new Metro({interval: 250, clock});
    const counter = new Counter({maximum: 2, clock});
    const counts: number[] = [];
    counter.inputs.trigger.connect(metro.outputs.ticks);
    counter.outputs.count.subscribe(value => counts.push(value.atoms[0]!.value as number));
    expect(metro.running).toBe(false);
    metro.start();
    clock.advance(0.8);
    expect(counts).toEqual([0, 1, 2, 0]);
    expect(counter.next).toBe(1);
    metro.stop();
    clock.advance(2);
    expect(counts).toHaveLength(4);
    expect(metro.exportOptions()).toEqual({interval: 250, running: false});
    expect(counter.exportOptions()).toEqual({minimum: 0, maximum: 2, next: 1});
    metro.dispose(); counter.dispose();
  });

  it('a metronome started again where it ticked does not send that tick twice (DEC-191)', () => {
    const clock = new ManualMessageClock(0), ticks: number[] = [];
    // Saved running, and started by a load bang as well.
    const metro = new Metro({interval: 250, running: true, clock});
    metro.outputs.ticks.subscribe(value => ticks.push(value.time ?? clock.now()));
    metro.activate(); metro.inputs.control.receive(parseMessage('bang'));
    clock.advance(0.6);
    expect(ticks).toEqual([0, 0.25, 0.5]);
    // Later, a bang begins it anew from that moment.
    metro.inputs.control.receive(parseMessage('bang'));
    clock.advance(0.9);
    expect(ticks.slice(3)).toEqual([expect.closeTo(0.6, 6), expect.closeTo(0.85, 6)]);
    metro.dispose();
    const beats: number[] = [];
    const musicalTime = {playing: () => true, position: () => clock.now(), tempo: () => ({bpm: 120, beatsPerBar: 4, beatUnit: 4}), timeAt: (seconds: number) => seconds, subscribe: () => () => {}};
    const locked = new Metro({interval: '16n', running: true, clock, musicalTime: musicalTime as never});
    locked.outputs.ticks.subscribe(value => beats.push(value.time ?? clock.now()));
    clock.advance(1); // A line of the grid.
    locked.activate(); clock.advance(1);
    locked.inputs.control.receive(parseMessage('bang'));
    for (const time of [1.125, 1.25, 1.3]) clock.advance(time);
    expect(beats.map(time => Math.round(time * 1000))).toEqual([1000, 1125, 1250]);
    locked.dispose();
  });

  it('a note maker gives and ends very many notes of one moment, and none costs more for those that sound beside it', () => {
    const clock = new ManualMessageClock(0), maker = new NoteMaker({clock, duration: 100}), gates = {on: 0, off: 0, cancel: 0};
    maker.notes.subscribe(event => { gates[event.gate]++; });
    for (let index = 0; index < 40_000; index++) maker.play(60);
    clock.advance(1);
    expect([gates, maker.notes.held.length]).toEqual([{on: 40_000, off: 40_000, cancel: 0}, 0]);
    maker.dispose();
  });

  it('a value with a control is read, set and watched', () => {
    const dial = new NumberValue({control: 'dial', min: 0, max: 10, value: 4});
    const toggle = new Toggle();
    const seen: unknown[] = [];
    dial.watch(() => seen.push(dial.value));
    dial.outputs.value.subscribe(value => seen.push(formatMessage(value)));
    dial.set(99);
    dial.set(3, {silent: true});
    expect(seen).toEqual([10, '10', 3]);
    expect(moduleControlOf(dial)!.kind).toBe('dial');
    expect(moduleControlOf(dial)!.snapshot()).toEqual({value: 3, min: 0, max: 10, float: false});
    toggle.set(true);
    expect(new Toggle(toggle.exportOptions()).value).toBe(true);
    expect(new NumberValue(dial.exportOptions()).snapshot()).toEqual(dial.snapshot());
    expect(() => new Metro({interval: 0})).toThrow(RangeError);
  });

  it('every class passes module conformance', async () => {
    const audio = new ObjectContext();
    const environment = {clock: () => new ManualMessageClock(0)};
    const plugins = [...createMessagePlugins(environment), ...createStructurePlugins(environment)];
    const needs: Record<string, object> = {
      'webmusic.select': {matches: [1]}, 'webmusic.route': {keys: ['a']}, 'webmusic.expr': {expression: '$i1 + 1'},
      'webmusic.scale': {inLow: 0, inHigh: 1, outLow: 0, outHigh: 1}, 'webmusic.choice': {items: ['a', 'b']},
      'webmusic.osc-in': {url: 'ws://localhost:1'}, 'webmusic.osc-out': {url: 'ws://localhost:1'},
      'webmusic.nested': {inlets: ['message', 'note'], outlets: ['message', 'note']}, 'webmusic.poly': {voices: 2},
      'webmusic.parameter': {name: 'depth'},
    };
    // A script needs a Worker, which the script tests supply.
    // A script and a drawing need a Worker, which this environment has not: their own tests run them in a VM.
    for (const plugin of plugins.filter(item => item.id !== 'webmusic.script' && item.id !== 'webmusic.canvas')) {
      const environmentAudio = new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext});
      const report = await checkModuleConformance(async () => {
        const context = new ModuleContext({id: 'root', audio: environmentAudio});
        const instance = await plugin.create({record: {id: 'm', contextId: 'root', plugin, config: (needs[plugin.id] ?? {}) as never}, context,
          signal: new AbortController().signal, asset: () => undefined, resolveAsset: async () => undefined});
        return {module: instance.module, dispose: () => instance.dispose()};
      }, {expectedId: 'm'});
      expect(report.failures, plugin.id).toEqual([]);
    }
  });

  it('takes a text whole, and offers a file only as data with a name (DEC-186)', async () => {
    const field = new TextField({id: 'data', hint: 'time,value'}), heard: Message[] = [];
    field.outputs.text.subscribe(value => heard.push(value));
    field.inputs.text.receive(message('text', [symbolAtom('time,value\n0,1')]));
    expect(heard.map(value => [value.selector, value.atoms[0]!.value])).toEqual([['text', 'time,value\n0,1']]);
    field.inputs.text.receive(parseMessage('set quiet now'));
    expect([field.text, heard.length]).toEqual(['quiet now', 1]);
    field.inputs.text.receive(parseMessage('offer ../tune.mid 77 84 300'));
    expect(field.offered).toEqual({name: '..-tune.mid', bytes: [77, 84, 44]});
    field.inputs.text.receive(message('offer', [symbolAtom('notes.csv'), symbolAtom('a,b')]));
    expect(field.offered).toEqual({name: 'notes.csv', text: 'a,b'});
    field.inputs.text.receive(message('offer'));
    expect(field.offered).toBeUndefined();
    expect(field.exportOptions()).toMatchObject({text: 'quiet now', hint: 'time,value'});
    field.dispose();
  });
});
