// A processor a project carries itself (DEC-100, PARAM-A11): its definition
// in the module's options and its worklet module in a project asset.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, createStructurePlugins, moduleControlOf, parseMessage, parseModuleProject, type ModuleProject, type ProjectAssetReference} from '../src/module';
import {createMessagePlugins} from '../src/message';
import {
  PROCESSOR_MODULE_TYPE, PROCESSOR_WASM_ROLE, PROCESSOR_WORKLET_ROLE, isProcessorPrepared, processorSourceVersion, projectProcessorPlugin,
  type ProcessorDefinition, type ProcessorNodeFactory,
} from '../src/processor';
import {FakeContext, FakeWorkletNode} from './processor-fakes';

const WORKLET = 'defineProcessor({id: "user.fold", version: "' + processorSourceVersion('fold source') + '"}, {create() {}, process() {}});';
const definition: ProcessorDefinition = {
  id: 'user.fold', version: processorSourceVersion('fold source'),
  audioInputs: [{id: 'input', channels: 2}],
  params: [{id: 'drive', unit: 'ratio', range: {min: 1, max: 20}, defaultValue: 2, modulation: 'audio-rate'}, {id: 'mix', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 1}],
};

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

function project(record: Record<string, unknown> = {}, assets: readonly ProjectAssetReference[] = [{id: 'fold-code', uri: 'processors/fold.js', mediaType: 'text/javascript'}]): ModuleProject {
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'authored', contexts: [{id: 'root'}], assets,
    modules: [{id: 'fold', contextId: 'root', plugin: {id: PROCESSOR_MODULE_TYPE, version: '1.0.0'},
      config: {definition: definition as never, options: {stages: 3}}, assets: {[PROCESSOR_WORKLET_ROLE]: 'fold-code'}, params: {drive: 6}, ...record}]});
}

function setup(resolve: (asset: ProjectAssetReference) => unknown = () => WORKLET, options: {failLoad?: boolean; noNode?: boolean; onError?: (error: Error, moduleId: string) => void} = {}) {
  const audio = new FakeContext();
  audio.state = 'running';
  const loaded: string[] = [];
  // The fake takes no argument; the real `addModule` is given the module's URL.
  (audio.audioWorklet as {addModule(url: string): Promise<void>}).addModule = url => { loaded.push(url); return options.failLoad ? Promise.reject(new Error('syntax error in module')) : Promise.resolve(); };
  const nodes: FakeWorkletNode[] = [];
  const createNode = vi.fn<ProcessorNodeFactory>((received, name, nodeOptions) => {
    if (options.noNode) throw new Error(`no processor named ${name}`);
    const node = new FakeWorkletNode(received as unknown as FakeContext, name, nodeOptions,
      (definition.params ?? []).map(param => ({id: param.id, rate: param.modulation === 'audio-rate' ? 'a-rate' : 'k-rate'})));
    nodes.push(node);
    return node as unknown as AudioWorkletNode;
  });
  const urls: string[] = [];
  const plugins = new ProjectPluginRegistry();
  plugins.register(projectProcessorPlugin({createNode, onError: options.onError, moduleUrl: text => { urls.push(text); return `blob:test/${urls.length}`; }}));
  const resolved: ProjectAssetReference[] = [];
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins,
    resolveAsset: asset => { resolved.push(asset); return resolve(asset); }});
  runtimes.push(runtime);
  return {audio, native: audio as unknown as BaseAudioContext, runtime, nodes, loaded, urls, resolved};
}

describe('a processor restored from a project (DEC-100, PARAM-A11)', () => {
  it('gives each source text a version of its own', () => {
    const version = processorSourceVersion('fold source');
    expect(version).toMatch(/^h[0-9a-f]{16}$/);
    expect(processorSourceVersion('fold source')).toBe(version);
    expect(processorSourceVersion('fold source ')).not.toBe(version);
    expect(processorSourceVersion('')).toMatch(/^h[0-9a-f]{16}$/);
    expect(() => processorSourceVersion(undefined as never)).toThrow(TypeError);
  });

  it('loads its worklet from the asset, makes the module its definition describes and restores its values', async () => {
    const {native, runtime, nodes, loaded, urls, resolved} = setup();
    expect((await runtime.restore(project())).status).toBe('committed');
    const [module] = runtime.snapshot().modules;
    expect([module!.status, module!.ports.map(port => `${port.kind}/${port.direction}/${port.id}`)]).toEqual(['ready', ['audio/input/input', 'audio/output/output']]);
    // The asset was resolved by the host, and its text loaded once as a module.
    expect([resolved.map(asset => asset.uri), urls, loaded]).toEqual([['processors/fold.js'], [WORKLET], ['blob:test/1']]);
    expect(isProcessorPrepared(native, definition)).toBe(true);
    // The processor's own options, not the record's whole config, reach its `create`; the saved value its parameter.
    expect(nodes[0]!.options.processorOptions).toMatchObject({config: {stages: 3}});
    expect(nodes[0]!.name).toBe(`user.fold@${definition.version}`);
    expect([...runtime.getModule('fold')!.params!].map(handle => [handle.descriptor.id, handle.snapshot.baseValue])).toEqual([['drive', 6], ['mix', 1]]);
    // Saved as it was written: the definition and the asset travel with the project.
    const saved = runtime.exportProject();
    expect(saved.modules[0]).toMatchObject({config: {definition, options: {stages: 3}}, assets: {worklet: 'fold-code'}, params: {drive: 6, mix: 1}});
    // Opened again in the same audio context it is not loaded twice.
    await runtime.restore(saved);
    expect([loaded.length, runtime.snapshot().modules[0]!.status]).toEqual([1, 'ready']);
  });

  it('takes a Blob or a URL from the resolver as well as text', async () => {
    // Another text under the same name is another file to load; the same text is given its URL once for the page.
    const other = `${WORKLET}\n// from a Blob`;
    const blob = setup(() => new Blob([other], {type: 'text/javascript'}));
    await blob.runtime.restore(project());
    expect([blob.urls, blob.loaded.length, blob.runtime.snapshot().modules[0]!.status]).toEqual([[other], 1, 'ready']);
    const again = setup(() => other);
    await again.runtime.restore(project());
    expect([again.urls, again.loaded, again.runtime.snapshot().modules[0]!.status]).toEqual([[], blob.loaded, 'ready']);
    const url = setup(() => new URL('https://example.org/processors/fold.js'));
    await url.runtime.restore(project());
    expect([url.loaded, url.urls, url.runtime.snapshot().modules[0]!.status]).toEqual([['https://example.org/processors/fold.js'], [], 'ready']);
  });

  it('leaves the record unresolved, with the reason and all it holds, when it cannot be made', async () => {
    const reason = async (task: ReturnType<typeof setup>, input: ModuleProject) => {
      expect((await task.runtime.restore(input)).status).toBe('committed');
      const [module] = task.runtime.snapshot().modules;
      expect(module!.status).toBe('unresolved');
      // Nothing is lost: the next restore has the same record.
      expect(task.runtime.exportProject().modules[0]).toEqual(input.modules[0]);
      return module!.diagnostic ?? '';
    };
    expect(await reason(setup(), project({config: {definition: {id: 'user.fold'}}}))).toContain('definition that does not read');
    expect(await reason(setup(), project({config: {}}))).toContain('definition that does not read');
    expect(await reason(setup(), project({assets: {}}))).toContain('names no worklet asset');
    expect(await reason(setup(() => '   '), project())).toContain('worklet module is empty');
    expect(await reason(setup(() => 42), project())).toContain('source text, a Blob or a URL');
    expect(await reason(setup(() => { throw new Error('404 fold.js'); }), project())).toContain('404 fold.js');
    expect(await reason(setup(undefined, {failLoad: true}), project())).toContain('syntax error in module');
    // The module loaded and registered another name, or none.
    expect(await reason(setup(undefined, {noNode: true}), project())).toContain(`must register that name`);
    const wasm = {...definition, id: 'user.wasm', wasm: true};
    expect(await reason(setup(), project({config: {definition: wasm as never}}))).toContain(`names no ${PROCESSOR_WASM_ROLE} asset`);
  });

  it('tells the host once when the processor stops on the audio thread, and stays in the graph', async () => {
    const failures: string[] = [];
    const {runtime, nodes} = setup(() => WORKLET, {onError: (error, moduleId) => failures.push(`${moduleId}: ${error.message}`)});
    await runtime.restore(project());
    expect(failures).toEqual([]);
    // The author's `process` threw: the worklet says so once, and then the node itself.
    nodes[0]!.receive({type: 'error', message: 'x is not defined'});
    nodes[0]!.onprocessorerror?.();
    expect(failures).toEqual(['fold: Processor fold stopped on the audio thread: x is not defined']);
    // The record, its values and its place in the graph are kept: the branch is silent, the project still saves.
    expect(runtime.snapshot().modules[0]!.status).toBe('ready');
    expect(runtime.exportProject().modules[0]).toMatchObject({params: {drive: 6, mix: 1}});
    // Restored, it is another instance and may fail again.
    await runtime.restore(runtime.exportProject());
    nodes[1]!.receive({type: 'error', message: 'again'});
    expect(failures).toHaveLength(2);
  });

  it('recovers when the same project is restored after the fault is gone', async () => {
    let fail = true;
    const task = setup(() => { if (fail) throw new Error('offline'); return WORKLET; });
    await task.runtime.restore(project());
    expect(task.runtime.snapshot().modules[0]!.status).toBe('unresolved');
    fail = false;
    await task.runtime.retryMissing();
    expect(task.runtime.snapshot().modules[0]!.status).toBe('ready');
    expect(task.runtime.getModule('fold')!.params!.get('drive')!.snapshot.baseValue).toBe(6);
  });

  it('takes a curve cabled to its messages and sends the table it made on to a wavetable control (DEC-109)', async () => {
    const talking = {...definition, id: 'user.table', messageInput: true, messageOutput: true};
    const audio = new FakeContext();
    audio.state = 'running';
    const nodes: FakeWorkletNode[] = [];
    const plugins = new ProjectPluginRegistry();
    for (const plugin of [...createStructurePlugins(), ...createMessagePlugins()]) plugins.register(plugin);
    plugins.register(projectProcessorPlugin({moduleUrl: () => 'blob:test/table', createNode: (received, name, nodeOptions) => {
      const node = new FakeWorkletNode(received as unknown as FakeContext, name, nodeOptions, [{id: 'drive', rate: 'a-rate'}, {id: 'mix', rate: 'k-rate'}]);
      nodes.push(node);
      return node as unknown as AudioWorkletNode;
    }}));
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins, resolveAsset: () => WORKLET});
    runtimes.push(runtime);
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'drawn-table', contexts: [{id: 'root'}],
      assets: [{id: 'code', uri: 'processors/table.js', mediaType: 'text/javascript'}],
      modules: [
        {id: 'synth', contextId: 'root', plugin: {id: PROCESSOR_MODULE_TYPE, version: '1.0.0'}, config: {definition: talking as never}, assets: {[PROCESSOR_WORKLET_ROLE]: 'code'}},
        {id: 'shape', contextId: 'root', plugin: {id: 'webmusic.curve', version: '1.0.0'}, config: {points: [[0, 0], [0.5, 1], [1, 0]]}},
        {id: 'wave', contextId: 'root', plugin: {id: 'webmusic.parameter-wavetable', version: '1.0.0'}, config: {module: 'synth', parameter: 'mix', frames: [[0, 0]]}},
      ],
      connections: [
        {id: 'c1', kind: 'message', from: {moduleId: 'shape', port: 'curve'}, to: {moduleId: 'synth', port: 'messages'}},
        {id: 'c2', kind: 'message', from: {moduleId: 'synth', port: 'reports'}, to: {moduleId: 'wave', port: 'value'}},
      ]}));
    expect(runtime.snapshot().unresolved).toEqual([]);
    // The curve, sent, is posted to the processor as a list.
    moduleControlOf(runtime.getModule('shape'))!.interact(parseMessage('0 0 0 0.25 1 0 1 0 0'));
    expect(nodes[0]!.posted.at(-1)).toMatchObject({type: 'config', data: {selector: 'list', values: [0, 0, 0, 0.25, 1, 0, 1, 0, 0]}});
    // What the processor made of it comes back as a table, and the control shows that table from then on.
    nodes[0]!.receive({type: 'data', data: {selector: 'frames', values: [0, 2, 0, 1, 0, -1, 1, 1, -1, -1]}});
    expect((moduleControlOf(runtime.getModule('wave'))!.snapshot() as {frames: number[][]}).frames).toEqual([[0, 1, 0, -1], [1, 1, -1, -1]]);
    expect(runtime.exportProject().modules.find(record => record.id === 'wave')!.config).toMatchObject({frames: [[0, 1, 0, -1], [1, 1, -1, -1]]});
  });
});
