// A script reads and writes named buffers (DEC-144): copies under a size
// limit, through functions its host lends — no shared memory.
import vm from 'node:vm';
import {describe, expect, it} from 'vitest';
import {
  MODULE_PLUGIN_VERSION, ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, parseMessage, parseModuleProject, type Message,
} from '../src/module';
import {SCRIPT_BUFFER_LIMIT, ScriptModule, createMessagePlugins, type ScriptBuffers, type ScriptWorkerLike} from '../src/message';
import {FakeAudioContext} from '../../../test/web-audio';

function vmWorker(source: string): ScriptWorkerLike {
  const worker: ScriptWorkerLike = {onmessage: null, onerror: null, postMessage: data => { queueMicrotask(() => (global.onmessage as ((event: {data: unknown}) => void) | null)?.({data: structuredClone(data)})); }, terminate() {}};
  const global: Record<string, unknown> = {console, structuredClone, queueMicrotask, postMessage: (data: unknown) => queueMicrotask(() => worker.onmessage?.({data: structuredClone(data)}))};
  global.self = global;
  vm.runInContext(source, vm.createContext(global));
  return worker;
}
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

describe('a script\'s buffers (DEC-144)', () => {
  it('reads a named buffer as a copy, writes one back, and is refused what is too large', async () => {
    const store = new Map<string, {sampleRate: number; channels: Float32Array[]}>([['take', {sampleRate: 8000, channels: [Float32Array.from([0, 0.5, -0.5, 1])]}]]);
    const buffers: ScriptBuffers = {read: name => store.get(name), write: (name, sampleRate, channels) => void store.set(name, {sampleRate, channels: [...channels]})};
    const code = `async function bang() {
      const take = await buffers.read('take');
      const louder = take.channels.map(channel => channel.map(sample => sample * 2));
      await buffers.write('louder', take.sampleRate, louder);
      outlet(0, take.channels[0].length, (await buffers.read('nothing')) === null ? 'none' : 'some');
    }`;
    const heard: Message[] = [];
    const module = new ScriptModule({id: 'js', code, buffers, clock: new ManualMessageClock(0), createWorker: vmWorker, print: () => {}});
    module.outputs.out0!.subscribe(value => heard.push(value));
    module.inputs.in0!.receive(parseMessage('bang'));
    await settle();
    expect(heard.map(value => value.atoms.map(atom => atom.value))).toEqual([[4, 'none']]);
    // Written as a copy, each sample kept between -1 and 1.
    expect([...store.get('louder')!.channels[0]!]).toEqual([0, 1, -1, 1]);
    expect(SCRIPT_BUFFER_LIMIT).toBeGreaterThan(48000 * 2 * 10);
    module.dispose();
  });

  it('are those of its project, which a script that loads with it waits for', async () => {
    const store = new Map([['take', .25]]), printed: string[] = [];
    const buffers: ScriptBuffers = {
      read: name => ({sampleRate: 8000, channels: [Float32Array.of(store.get(name)!)]}),
      write: (name, _rate, channels) => void store.set(name, channels[0]![0]!),
    };
    const clock = new ManualMessageClock(0), plugins = new ProjectPluginRegistry();
    for (const plugin of createMessagePlugins({clock: () => clock, createScriptWorker: vmWorker, scriptBuffers: () => buffers, print: (_name, text) => printed.push(text)})) plugins.register(plugin);
    // A module that declares the buffer anew, and a file that takes its time.
    let end!: (failed?: Error) => void;
    plugins.register({id: 'samples', version: '1', create: ({record}) => new Promise((resolve, reject) => {
      end = failed => failed ? reject(failed) : resolve({module: {id: record.id}, takeOver: () => store.set('take', .75), dispose() {}});
    })});
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), plugins});
    const project = (code?: string) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}],
      modules: code ? [{id: 'js', contextId: 'root', plugin: {id: ScriptModule.type, version: MODULE_PLUGIN_VERSION}, config: {code}}, {id: 'file', contextId: 'root', plugin: {id: 'samples', version: '1'}, config: {}}] : []});
    const code = `buffers.read('take').then(({channels}) => { post(channels[0][0]); return buffers.write('take', 8000, [[.5]]); }).then(() => post('written'));`;
    await runtime.restore(project());
    for (const change of ['update', 'restore'] as const) {
      const failing = runtime[change](project(code));
      await settle();
      end(new Error('No such file.'));
      await expect(failing).rejects.toThrow('No such file.');
      await settle();
      // What plays on keeps its samples: the script never began.
      expect([store.get('take'), printed]).toEqual([.25, []]);
    }
    const changed = runtime.update(project(code));
    await settle();
    end();
    await changed;
    await settle();
    expect([store.get('take'), printed]).toEqual([.5, ['0.75', 'written']]);
    runtime.dispose();
  });
});
