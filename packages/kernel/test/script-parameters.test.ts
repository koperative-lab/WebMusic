// A script with parameters and timed output (DEC-100, PARAM-A11).
import vm from 'node:vm';
import {afterEach, describe, expect, it} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, bang, floatMessage, formatMessage, parseModuleProject, type Message} from '../src/module';
import {ScriptModule, ScriptSandbox, scriptMessage, type ScriptWorkerLike} from '../src/message';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';

/** Runs the prelude in a fresh VM context, as a Worker would, with cloned messages between threads. */
function vmWorker(source: string): ScriptWorkerLike {
  const worker: ScriptWorkerLike = {onmessage: null, onerror: null, postMessage: data => { queueMicrotask(() => (global.onmessage as ((event: {data: unknown}) => void) | null)?.({data: structuredClone(data)})); }, terminate() {}};
  const global: Record<string, unknown> = {console, structuredClone, queueMicrotask, postMessage: (data: unknown) => queueMicrotask(() => worker.onmessage?.({data: structuredClone(data)}))};
  global.self = global;
  vm.runInContext(source, vm.createContext(global));
  return worker;
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const made: {dispose(): void}[] = [];
afterEach(() => { for (const item of made.splice(0)) item.dispose(); });

const CODE = `
function bang() { outlet(0, params.depth, params.mode, messagetime); }
function param(name, value) { outlet(1, name, value); }
function later(seconds) { outletAt(messagetime + seconds, 0, 'tick'); }
function msg_float(value) { outletAt(value, 0, value); }
`;
const PARAMETERS = [{name: 'depth', unit: 'ratio', min: 0, max: 2, value: 0.5}, {name: 'mode', type: 'enum', choices: ['up', 'down', 'random'], value: 1}] as const;

function setup(code = CODE, parameters: unknown = PARAMETERS) {
  const clock = new ManualMessageClock(10);
  const failures: unknown[] = [];
  const module = new ScriptModule({id: 'js', outputs: 2, code, parameters: parameters as never, clock, createWorker: vmWorker, print: () => {}, onError: error => failures.push(error)});
  made.push(module);
  const sent: Message[][] = [[], []];
  module.outputs.out0!.subscribe(value => sent[0]!.push(value));
  module.outputs.out1!.subscribe(value => sent[1]!.push(value));
  return {module, clock, sent, failures};
}

describe('a script\'s parameters (DEC-100)', () => {
  it('holds a handle for each parameter its options declare, and saves them as options', () => {
    const {module} = setup();
    expect([...module.params!].map(handle => [handle.descriptor.id, handle.descriptor.type, handle.snapshot.baseValue])).toEqual([['depth', undefined, 0.5], ['mode', 'enum', 1]]);
    expect(module.exportOptions()).toEqual({inputs: 1, outputs: 2, code: CODE, parameters: [
      {name: 'depth', unit: 'ratio', min: 0, max: 2, value: 0.5}, {name: 'mode', unit: 'value', min: 0, max: 2, value: 1, type: 'enum', choices: ['up', 'down', 'random']}]});
    // A script that declares none has no surface and saves none, as before.
    const plain = setup('function bang() { outlet(0, 1); }', []).module;
    expect([plain.params, plain.exportOptions()]).toEqual([undefined, {inputs: 1, outputs: 2, code: 'function bang() { outlet(0, 1); }'}]);
    // What does not describe a parameter is refused when the module is made.
    expect(() => new ScriptModule({parameters: [{name: 'a'}, {name: 'a'}], createWorker: vmWorker})).toThrow('twice');
  });

  it('gives the script every value from the start, and each change as it is made', async () => {
    const {module, sent, failures} = setup();
    await settle();
    module.inputs.in0!.receive(bang());
    await settle();
    expect(sent[0]!.map(formatMessage)).toEqual(['0.5 1 10']);
    module.params!.get('depth')!.setBaseValue(1.25);
    module.params!.get('mode')!.setBaseValue(2);
    await settle();
    // The script's own function hears each change, and `params` holds it afterwards.
    expect(sent[1]!.map(formatMessage)).toEqual(['depth 1.25', 'mode 2']);
    module.inputs.in0!.receive(bang());
    await settle();
    expect(sent[0]!.map(formatMessage)).toEqual(['0.5 1 10', '1.25 2 10']);
    expect(failures).toEqual([]);
  });

  it('does not break a script that names its own params or outletAt', async () => {
    const {module, sent, failures} = setup('let params = {depth: 7}; const outletAt = 3; function bang() { outlet(0, params.depth + outletAt); }');
    await settle();
    module.inputs.in0!.receive(bang());
    await settle();
    expect([sent[0]!.map(formatMessage), failures]).toEqual([['10'], []]);
  });
});

describe('a script that never returns', () => {
  it('reports nothing when its module is disposed while it is still loading', async () => {
    // A Worker busy in an endless loop answers nothing, as this one does.
    const silent = (): ScriptWorkerLike => ({onmessage: null, onerror: null, postMessage() {}, terminate() {}});
    const failures: unknown[] = [];
    const module = new ScriptModule({id: 'stuck', code: 'while (true) {}', clock: new ManualMessageClock(0), createWorker: silent, print: () => {}, onError: error => failures.push(error)});
    await settle();
    module.dispose();
    await settle();
    expect(failures).toEqual([]);
  });
});

describe('a script\'s timed output (DEC-100)', () => {
  it('tells the script the time of what it handles, and the clock\'s for an untimed message', async () => {
    const {module, sent} = setup();
    await settle();
    module.inputs.in0!.receive(bang(12.5));
    module.inputs.in0!.receive(bang());
    await settle();
    expect(sent[0]!.map(formatMessage)).toEqual(['0.5 1 12.5', '0.5 1 10']);
  });

  it('sends at a time on the module\'s clock: ahead of it, and carrying it', async () => {
    const {module, clock, sent} = setup();
    await settle();
    module.inputs.in0!.receive(parseMessageAt('later 0.25', 11));
    await settle();
    // Asked for, and not yet due.
    expect(sent[0]).toEqual([]);
    clock.advance(11.25);
    expect(sent[0]!.map(value => [formatMessage(value), value.time])).toEqual([['tick', 11.25]]);
    // An untimed outlet is still untimed.
    module.inputs.in0!.receive(bang());
    await settle();
    expect(sent[0]!.at(-1)!.time).toBeUndefined();
  });

  it('sends a time already past at once, and with no clock sends now with the time', async () => {
    const {module, sent} = setup();
    await settle();
    module.inputs.in0!.receive(floatMessage(3));
    await settle();
    expect(sent[0]!.map(value => value.time)).toEqual([3]);
    // Made with neither a clock nor a context: nothing to schedule on.
    const bare = new ScriptModule({code: CODE, outputs: 2, createWorker: vmWorker, print: () => {}});
    made.push(bare);
    const heard: Message[] = [];
    bare.outputs.out0!.subscribe(value => heard.push(value));
    await settle();
    bare.inputs.in0!.receive(floatMessage(99));
    await settle();
    expect(heard.map(value => [formatMessage(value), value.time])).toEqual([['99', 99]]);
  });

  it('keeps the sandbox\'s own surface: time on an outlet, and a message built at a time', () => {
    expect(scriptMessage(['tick'], 4).time).toBe(4);
    expect(scriptMessage([], 4)).toMatchObject({selector: 'bang', time: 4});
    expect(scriptMessage([1, 2]).time).toBeUndefined();
    const heard: unknown[][] = [];
    const sandbox = new ScriptSandbox({createWorker: vmWorker, onOutlet: (index, values, time) => heard.push([index, values, time])});
    sandbox.terminate();
    sandbox.setParameters({depth: 1});
    expect(heard).toEqual([]);
  });
});

describe('a script with parameters in a project', () => {
  const runtimes: ModuleProjectRuntime[] = [];
  afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

  it('restores the saved values, is set by a cord, and is saved with its options', async () => {
    const plugins = new ProjectPluginRegistry();
    const printed: string[] = [];
    for (const plugin of createKernelPlugins({clock: () => new ManualMessageClock(0), createScriptWorker: vmWorker, print: (name, text) => printed.push(`${name}: ${text}`), onError: () => {}})) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    const code = 'function param(name, value) { post(name, value); } function bang() { post("depth", params.depth); }';
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'scripted', contexts: [{id: 'root'}],
      modules: [{id: 'js', contextId: 'root', plugin: {id: 'webmusic.script', version: '1.0.0'}, config: {code, parameters: [...PARAMETERS]}, params: {depth: 1.5}}]}));
    const depth = runtime.getModule('js')!.params!.get('depth')!;
    // The saved value is the parameter's from the start; the script hears it as its first change.
    expect(depth.snapshot.baseValue).toBe(1.5);
    await settle();
    expect(printed).toEqual(['js: depth 1.5']);
    const input = runtime.getModule('js')!.ports!().find(port => port.direction === 'input') as unknown as {receive(value: Message): void};
    input.receive(bang());
    await settle();
    expect(printed).toEqual(['js: depth 1.5', 'js: depth 1.5']);
    depth.setBaseValue(0.25);
    await settle();
    expect(printed.at(-1)).toBe('js: depth 0.25');
    const saved = runtime.exportProject().modules[0]!;
    expect([saved.params, (saved.config.parameters as unknown[]).length]).toEqual([{depth: 0.25, mode: 1}, 2]);
  });
});

/** A message read from text, at a time. */
function parseMessageAt(text: string, time: number): Message {
  const [selector, ...rest] = text.split(' ');
  return {selector: selector!, atoms: rest.map(word => ({type: 'float' as const, value: Number(word)})), time};
}
