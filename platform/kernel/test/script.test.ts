import vm from 'node:vm';
import {afterEach, describe, expect, it} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, NoteOutputPort, ProjectPluginRegistry, formatMessage, parseMessage, parseModuleProject, type Message, type NoteEvent} from '../src/module';
import {ScriptModule, ScriptSandbox, scriptMessage, type ScriptWorkerLike} from '../src/message';
import {moduleRecord} from '../../../test-support/module-text';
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

describe('ScriptSandbox', () => {
  it('runs REPL input in a persistent global scope and calls host functions', async () => {
    const calls: unknown[][] = [];
    const posted: string[] = [];
    const sandbox = new ScriptSandbox({createWorker: vmWorker, namespace: 'patch', onPost: text => posted.push(text),
      api: {add: (text: string) => { calls.push(['add', text]); return 'obj1'; }, fail: () => { throw new Error('no such object'); }}});
    expect((await sandbox.evaluate('var count = 2; count * 21')).text).toBe('42');
    expect((await sandbox.evaluate('const id = await patch.add("metro 4n"); post("made", id); id')).text).toBe('obj1');
    expect((await sandbox.evaluate('id + "!"')).text).toBe('obj1!');
    expect((await sandbox.evaluate('for (const x of [1]) { await patch.add("x" + x); }')).text).toBe('undefined');
    expect(calls).toEqual([['add', 'metro 4n'], ['add', 'x1']]);
    expect(posted).toEqual(['made obj1']);
    expect((await sandbox.evaluate('count + 1')).value).toBe(3);
    await expect(sandbox.evaluate('await patch.fail()')).rejects.toThrow('no such object');
    await expect(sandbox.evaluate('nope(')).rejects.toMatchObject({name: 'SyntaxError'});
    expect((await sandbox.evaluate('[typeof fetch, typeof WebSocket, typeof importScripts]')).value).toEqual(['undefined', 'undefined', 'undefined']);
    sandbox.terminate();
    await expect(sandbox.evaluate('1')).rejects.toThrow('stopped');
  });

  it('keeps live values separate from declarations when an editor inspects drawing code', async () => {
    const sandbox = new ScriptSandbox({createWorker: vmWorker});
    try {
      const read = async (code: string) => (await sandbox.evaluate(
        `(() => {\n${code}\n;return typeof parameters === 'undefined' ? null : parameters;\n})()`,
      )).value;
      sandbox.setParameters({size: 10});
      expect(await read('function draw(ctx, frame) {}')).toBeNull();
      expect(await read('const parameters = [{name: "size"}];')).toEqual([{name: 'size'}]);
      expect((await sandbox.evaluate('params.size')).value).toBe(10);
    } finally {
      sandbox.terminate();
    }
  });

  it('gives a script the notes of a cord, and no message of them (DEC-188)', async () => {
    const heard: unknown[] = [];
    const script = new ScriptModule({createWorker: vmWorker, print: text => heard.push(JSON.parse(text)),
      code: 'function noteEvent(event) { post([event.gate, event.pitch.midi, event.velocity, messagetime]); } function anything() { post(["message"]); }'});
    expect(script.describePorts().map(port => [port.id, port.kind, port.direction])).toEqual([['in0', 'message', 'input'], ['notes', 'note', 'input'], ['out0', 'message', 'output']]);
    const keys = new NoteOutputPort(), cord = script.notes.connect(keys);
    const on: NoteEvent = {gate: 'on', sourceId: 'keys', occurrenceId: 'a', pitch: {midi: 62}, velocity: 0.8, axis: 'audio-context-seconds', time: 2, epoch: 0};
    keys.emit(on);
    cord.release();
    await settle();
    expect(heard).toEqual([['on', 62, 0.8, 2], ['cancel', 62, 0.8, 2]]);
    script.dispose();
    // A script without the function takes the cord and does nothing with it.
    const deaf = new ScriptModule({createWorker: vmWorker, code: 'function bang() {}'});
    expect(() => deaf.notes.accept(on)).not.toThrow();
    deaf.dispose();
  });

  it('turns outlet values into messages', () => {
    expect(formatMessage(scriptMessage([3]))).toBe('3');
    expect(formatMessage(scriptMessage([0.5]))).toBe('0.5');
    expect(scriptMessage(['set', 2])).toMatchObject({selector: 'set'});
    expect(scriptMessage([1, 'a']).selector).toBe('list');
    expect(scriptMessage([]).selector).toBe('bang');
  });
});

describe('script module', () => {
  const runtimes: ModuleProjectRuntime[] = [];
  afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

  it('calls handlers by selector and sends from its outlets', async () => {
    const audio = new FakeContext();
    const printed: string[] = [];
    const failures: unknown[] = [];
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createKernelPlugins({clock: () => new ManualMessageClock(0), createScriptWorker: vmWorker, print: (name, text) => printed.push(`${name}: ${text}`), onError: error => failures.push(error)})) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    const code = `
      let total = 0;
      function msg_int(v) { total += v; outlet(0, total); }
      function bang() { outlet(1, 'reset', inlet); total = 0; }
      function anything(name, ...values) { post(name, messagename, values.length); }`;
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 's', contexts: [{id: 'root'}],
      modules: [
        moduleRecord('js', 'js 2 2', {code}),
        moduleRecord('sum', 'print sum'),
        moduleRecord('other', 'print other'),
      ],
      connections: [
        {id: 'a', kind: 'message', from: {moduleId: 'js', port: 'out0'}, to: {moduleId: 'sum', port: 'value'}},
        {id: 'b', kind: 'message', from: {moduleId: 'js', port: 'out1'}, to: {moduleId: 'other', port: 'value'}},
      ]}));
    const inlet = (index: number) => runtime.getModule('js')!.ports!().find(port => port.id === `in${index}`) as unknown as {receive(value: Message): void};
    await settle();
    inlet(0).receive(parseMessage('2'));
    inlet(0).receive(parseMessage('5'));
    inlet(1).receive(parseMessage('bang'));
    inlet(0).receive(parseMessage('color red 3'));
    // A text another script sent alone, with a space in it: it is that text, not the word symbol before it.
    inlet(0).receive(scriptMessage(['G major (V)']));
    // One word a script sends alone is the message of that name, as it is typed in a box.
    expect(scriptMessage(['play'])).toMatchObject({selector: 'play', atoms: []});
    expect(scriptMessage(['G major (V)'])).toMatchObject({selector: 'symbol'}); expect(scriptMessage([3])).toMatchObject({selector: 'int'});
    await settle(); await settle();
    expect(printed).toEqual(['sum: 2', 'sum: 7', 'other: reset 1', 'js: color color 2', 'js: G major (V) G major (V) 0']);
    expect(runtime.exportProject().modules[0]!.config).toEqual({inputs: 2, outputs: 2, code});
    expect(failures).toEqual([]);
  });

  it('reports a script that does not compile', async () => {
    const failures: unknown[] = [];
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createKernelPlugins({createScriptWorker: vmWorker, onError: error => failures.push(error)})) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'e', contexts: [{id: 'root'}],
      modules: [moduleRecord('js', 'js', {code: 'function ('})]}));
    await settle(); await settle();
    expect(String(failures[0])).toMatch(/SyntaxError/);
  });
});
