// What a module holds is what its project says after saving and opening again:
// every type Kernel registers is opened with options and a host's own key,
// changed to its emptiest state, exported and opened in another runtime.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  GraphModule, ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry,
  modulePlugin, parseMessage, parseModuleProject,
  type GraphModuleOptions, type Message, type ModuleOptionsJson, type ProjectPluginFactory,
} from '../src/module';
import {TEXT_FIELD_SAVED, type ScriptWorkerLike, type TextField} from '../src/message';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext, FakeNode, FakeParam} from './processor-fakes';

class SignalContext extends FakeContext {
  createConstantSource() { return Object.assign(new FakeNode(this, 'constant'), {offset: new FakeParam(0, 'a-rate'), start() {}, stop() {}}); }
  createChannelMerger(channels: number) { return Object.assign(new FakeNode(this, 'merger'), {numberOfInputs: channels}); }
  createChannelSplitter(channels: number) { return Object.assign(new FakeNode(this, 'splitter'), {numberOfOutputs: channels}); }
}

const silentWorker = (): ScriptWorkerLike => ({onmessage: null, onerror: null, postMessage() {}, terminate() {}});
const runtimes: ModuleProjectRuntime[] = [];
beforeEach(() => { vi.stubGlobal('WebSocket', class { binaryType = ''; close() {} send() {} }); });
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); vi.unstubAllGlobals(); });

/** A runtime that keeps hold of the instances its plugins make. */
function setup(extra: readonly ProjectPluginFactory[] = []) {
  const audio = new SignalContext();
  audio.state = 'running';
  const clock = new ManualMessageClock(0);
  const errors: string[] = [];
  const made = new Map<string, GraphModule>();
  const plugins = new ProjectPluginRegistry();
  const environment = {clock: () => clock, print: () => {}, random: () => 0.5, createScriptWorker: silentWorker, onError: (error: unknown, id: string) => { errors.push(`${id}: ${(error as Error).message}`); }};
  for (const plugin of [...createKernelPlugins(environment), ...extra]) plugins.register({...plugin, create(request) {
    const instance = plugin.create(request);
    if (!(instance instanceof Promise)) made.set(request.record.id, instance.module as GraphModule);
    return instance;
  }});
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  runtimes.push(runtime);
  const send = (id: string, port: string, text: string) => (made.get(id)!.ports().find(item => item.id === port) as unknown as {receive(value: Message): void}).receive(parseMessage(text));
  const open = async (type: string, config: ModuleOptionsJson) => {
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}],
      modules: [{id: 'm', contextId: 'root', plugin: {id: type, version: '1.0.0'}, config}]}));
    expect(runtime.snapshot().unresolved).toEqual([]);
    return made.get('m')!;
  };
  const saved = () => runtime.exportProject().modules.find(module => module.id === 'm')!.config;
  return {runtime, made, errors, send, open, saved};
}

/** A type's options, and the messages that bring what it holds to its emptiest state: `port message`. */
interface Row { readonly config: ModuleOptionsJson; readonly clear?: readonly (readonly [port: string, message: string])[] }

const knob = {module: 'voice', parameter: 'level'};
const ROWS: Readonly<Record<string, Row>> = {
  select: {config: {matches: [1, 'a']}},
  route: {config: {keys: ['freq', 2]}},
  trigger: {config: {outputs: ['bang', {value: 3, float: false}]}},
  pack: {config: {slots: ['int', 'symbol']}},
  unpack: {config: {slots: ['float', {type: 'int', value: 2}]}},
  expr: {config: {expression: '$f1 * 2'}},
  scale: {config: {inLow: 0, inHigh: 10, outLow: 1, outHigh: 2, exponent: 2, float: true}},
  random: {config: {range: 12, seed: 3}},
  print: {config: {name: 'log'}},
  'load-bang': {config: {}},
  metro: {config: {interval: 250, running: true}, clear: [['control', '0'], ['interval', '4n']]},
  delay: {config: {time: 20}},
  pipe: {config: {time: 20}},
  line: {config: {value: 5, grain: 10, float: true}, clear: [['target', '0']]},
  counter: {config: {minimum: 0, maximum: 7, next: 3}, clear: [['trigger', 'reset']]},
  gate: {config: {count: 2, open: 2}, clear: [['open', '0']]},
  switch: {config: {count: 2, open: 2}, clear: [['in0', '0']]},
  'control-source': {config: {value: 0.5}, clear: [['value', '0']]},
  'control-ramp': {config: {value: 0.5}, clear: [['target', '0']]},
  button: {config: {}, clear: [['trigger', 'bang']]},
  toggle: {config: {value: true}, clear: [['value', '0']]},
  number: {config: {control: 'slider', min: -1, max: 1, float: true, value: 0.5, origin: 0}, clear: [['value', '0']]},
  choice: {config: {control: 'tab', items: ['a', 'b'], value: 1}, clear: [['index', '0']]},
  'message-box': {config: {text: 'note 60'}, clear: [['trigger', 'set']]},
  'value-list': {config: {count: 2, min: 0, max: 1, float: true, values: [0.5, 1]}, clear: [['values', '0 0']]},
  plot: {config: {mode: 'bars', min: 0, max: 4, values: [1, 2, 3]}, clear: [['values', 'clear'], ['values', 'mode line']]},
  'text-field': {config: {text: 'Arabesque No. 1', hint: 'Title', accept: ''}, clear: [['text', 'clear']]},
  matrix: {config: {columns: 2, rows: 1, cells: [1, 1]}, clear: [['cell', 'clear']]},
  span: {config: {min: 0, max: 127, float: false, low: 36, high: 60}, clear: [['span', '0 127']]},
  curve: {config: {points: [[0, 1], [0.5, 0, 0.3], [1, 1]]}, clear: [['curve', '0 0 0 1 0 0']]},
  'transport-readout': {config: {}},
  'session-control': {config: {}},
  quantize: {config: {grid: 'bar'}, clear: [['grid', 'beat']]},
  judge: {config: {windows: {perfect: 20, great: 40, good: 80}, match: 'lane', lanes: 6}},
  key: {config: {keys: ['KeyA', 'KeyS'], base: 48}},
  latency: {config: {clicks: 4, interval: 0.4}},
  gamepad: {config: {index: 1}},
  hid: {config: {}},
  'osc-in': {config: {url: 'ws://localhost:8080'}},
  'osc-out': {config: {url: 'ws://localhost:8080'}},
  script: {config: {inputs: 2, outputs: 1, code: 'function bang() {}', parameters: [{name: 'depth', unit: 'ratio', min: 0, max: 1, value: 0.5}]}},
  canvas: {config: {code: 'function draw() {}', width: 64, height: 32, data: {title: 'Arabesque No. 1'}, layers: [{id: 'notes'}]}},
  'note-maker': {config: {velocity: 90, duration: '8n'}},
  nested: {config: {inlets: ['message'], outlets: ['message'], parameters: [{name: 'depth', unit: 'ratio', min: 0, max: 1, value: 0.5}]}},
  poly: {config: {inlets: ['message'], outlets: [], voices: 3}},
  inlet: {config: {kind: 'note', index: 1}},
  outlet: {config: {kind: 'note', index: 1}},
  voice: {config: {}},
  preset: {config: {count: 4, slots: {1: {'voice.level': 0.5}}}, clear: [['control', 'clear 1']]},
  nodes: {config: {count: 2, nodes: [{x: 0, y: 0, radius: 0.5}, {x: 1, y: 1, radius: 0.5}], cursor: {x: 0.2, y: 0.2}}, clear: [['control', 'cursor 0 0'], ['control', 'node 0 0 0 0.1']]},
  'mc.pack': {config: {channels: 3}},
  'mc.unpack': {config: {channels: 3}},
  'parameter-control': {config: {...knob, control: 'dial'}},
  'parameter-envelope': {config: {module: 'voice', attack: 'rise', release: 'fall'}},
  'parameter-pad': {config: {module: 'voice', x: 'cutoff', y: 'resonance', type: 'shape', responses: ['lowpass', 'highpass']}},
  'parameter-wavetable': {config: {...knob, frames: [[0, 1, 0, -1]]}, clear: [['value', 'frames 1 1 0 0.5 0 -0.5']]},
  'modulation-depth': {config: {...knob, modulation: 'sweep', span: 2, control: 'dial'}},
  'modulation-edit': {config: {source: 'lfo'}},
  'modulation-matrix': {config: {sources: [{module: 'lfo', label: 'LFO'}], targets: [{...knob, label: 'Level', span: 1}]}},
  parameter: {config: {name: 'depth', unit: 'ratio', min: 0, max: 1, value: 0.5, targets: [knob]}},
  sequencer: {config: {sequence: {schema: 'webmusic.sequence', version: 1, unit: 'ticks', length: 480, tracks: [{id: 'lead', kind: 'note', events: [{id: 'a', time: 0, duration: 120, value: {pitch: 60}}]}]}, running: false, loop: true},
    clear: [['control', 'clear'], ['control', 'length'], ['control', 'loop 0'], ['control', 'start']]},
};

describe('what a module saves', () => {
  it('has a row for every type Kernel registers', () => {
    expect(Object.keys(ROWS).map(name => `webmusic.${name}`).sort()).toEqual(createKernelPlugins().map(plugin => plugin.id).sort());
  });

  it.each(Object.entries(ROWS))('%s: opened again it holds what it held when it was saved', async (name, {config, clear = []}) => {
    const type = `webmusic.${name}`, host = {look: {tint: 'warm'}};
    const first = setup();
    const module = await first.open(type, {...config, ...host});
    for (const [port, text] of clear) first.send('m', port, text);
    const held = structuredClone(module.exportOptions()), saved = first.saved();
    // The module's options and the host's own key, and nothing the module no longer holds.
    expect(saved).toEqual({...held, ...host});
    const second = setup();
    expect((await second.open(type, saved)).exportOptions()).toEqual(held);
    expect(second.saved()).toEqual(saved);
    expect([...first.errors, ...second.errors]).toEqual([]);
  });

  it('keeps what was cleared out of the project for a module of a host that leaves out an empty option', async () => {
    class Label extends GraphModule {
      words: string;
      constructor(options: GraphModuleOptions & {words?: string} = {}) { super('host.label', options); this.words = options.words ?? ''; }
      exportOptions(): ModuleOptionsJson { return this.words ? {words: this.words} : {}; }
    }
    const plugin = modulePlugin<{words?: string}>('host.label', options => new Label(options));
    const {open, saved, runtime} = setup([plugin]);
    const label = await open('host.label', {words: 'Coda', look: 'plain'}) as Label;
    expect(saved()).toEqual({words: 'Coda', look: 'plain'});
    label.words = '';
    expect(saved()).toEqual({look: 'plain'});
    await runtime.restore(runtime.exportProject());
    expect(saved()).toEqual({look: 'plain'});
    label.words = 'da capo';
  });

  it('says that a text too long for a project is not saved, once, and does not save the one before it', async () => {
    const {open, saved, errors, runtime} = setup();
    const field = await open('webmusic.text-field', {text: 'first', accept: ''}) as TextField;
    field.enter('x'.repeat(TEXT_FIELD_SAVED), true);
    expect([(saved() as {text: string}).text.length, errors]).toEqual([65_536, []]);
    field.enter('x'.repeat(TEXT_FIELD_SAVED + 1), true);
    expect(saved()).toEqual({text: '', accept: ''});
    runtime.exportProject();
    await Promise.resolve();
    const said = 'm: This text field holds 65537 characters and a project saves at most 65536: it is saved empty.';
    expect(errors).toEqual([said]);
    // The field itself still holds it. A letter typed into it is not another report, a text that is saved ends the matter.
    expect(field.text).toHaveLength(65_537);
    field.enter('x'.repeat(65_538), true);
    saved();
    await Promise.resolve();
    expect(errors).toEqual([said]);
    field.enter('second', true);
    expect(saved()).toEqual({text: 'second', accept: ''});
    field.enter('x'.repeat(65_537), true);
    saved();
    await Promise.resolve();
    expect(errors).toEqual([said, said]);
  });
});
