import {afterEach, describe, expect, it} from 'vitest';
import {
  MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, NestedComponent, PUBLISHED_PARAMETERS, ParamHandle, ParamSurface,
  ParameterControl, PublishedParameter, ProjectPluginRegistry, checkModuleConformance, createProjectEditorBinding, createStructurePlugins, floatMessage,
  parseMessage, parseModuleProject, publishedParameterDescriptor, publishedParameterDescriptors, publishedParameterSpec, publishedParametersOf,
  publishedTargetValue, publishedValueOf,
  type Message, type ModuleHandle, type ProjectFactoryRequest, type ProjectModuleInstance,
} from '../src/module';
import {FakeContext} from './processor-fakes';

const audio = () => new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext});
const CUTOFF = {name: 'cutoff', label: 'Cutoff', unit: 'Hz', min: 40, max: 18000, value: 2400, scale: 'logarithmic', step: 1} as const;
const voiceParams = () => new ParamSurface([
  new ParamHandle({id: 'cutoff', unit: 'Hz', range: {min: 20, max: 20000}, displayRange: {min: 40, max: 18000}, defaultValue: 1000, scale: 'logarithmic', modulation: 'control-rate'}),
  new ParamHandle({id: 'level', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0.2}),
]);
const numbers = (sent: readonly Message[]) => sent.map(value => (value.atoms[0] as {value: number}).value);
const disposables: {dispose(): void}[] = [];
afterEach(() => { for (const item of disposables.splice(0)) item.dispose(); });

describe('published parameter options', () => {
  it('reads a descriptor from options, with defaults, and writes the same options back', () => {
    expect(publishedParameterDescriptor({name: 'depth'})).toEqual({id: 'depth', unit: 'value', range: {min: 0, max: 1}, defaultValue: 0, updateTiming: 'synchronous', modulation: 'none'});
    const descriptor = publishedParameterDescriptor(CUTOFF);
    expect(descriptor).toEqual({id: 'cutoff', label: 'Cutoff', unit: 'Hz', range: {min: 40, max: 18000}, defaultValue: 2400, scale: 'logarithmic', step: 1,
      updateTiming: 'synchronous', modulation: 'none'});
    expect(publishedParameterSpec(descriptor)).toEqual(CUTOFF);
    expect(publishedParameterSpec(publishedParameterDescriptor({name: 'depth'}))).toEqual({name: 'depth', unit: 'value', min: 0, max: 1, value: 0});
  });

  it('says what is wrong with options that describe no parameter', () => {
    expect(() => publishedParameterDescriptor({name: ''})).toThrow(TypeError);
    expect(() => publishedParameterDescriptor({name: 'two words'})).toThrow('needs a name');
    expect(() => publishedParameterDescriptor({name: 'a', min: 2, max: 1})).toThrow(RangeError);
    expect(() => publishedParameterDescriptor({name: 'a', value: 5})).toThrow('starts outside its range');
    expect(() => publishedParameterDescriptor({name: 'a', scale: 'logarithmic'})).toThrow('above zero');
    expect(() => publishedParameterDescriptor({name: 'a', step: 0})).toThrow(RangeError);
    expect(() => publishedParameterDescriptor({name: 'a', min: '1' as never})).toThrow(TypeError);
    expect(() => publishedParameterDescriptors([{name: 'a'}, {name: 'a'}])).toThrow('publishes a twice');
    expect(() => publishedParameterDescriptors({} as never)).toThrow(TypeError);
    expect(publishedParameterDescriptors(undefined)).toEqual([]);
  });

  it('lists what a set of records publishes, in order, once a name', () => {
    const plugin = {id: PublishedParameter.type, version: '1.0.0'};
    expect(publishedParametersOf([
      {plugin, config: {...CUTOFF, targets: [{module: 'voice', parameter: 'cutoff'}]}},
      {plugin: {id: 'webmusic.metro', version: '1.0.0'}, config: {name: 'tick'}},
      {plugin, config: {name: 'depth'}}, {plugin, config: {name: 'cutoff', max: 5}}, {plugin, config: {}},
    ])).toEqual([CUTOFF, {name: 'depth', unit: 'value', min: 0, max: 1, value: 0}]);
  });

  it('maps a published value onto a target: itself, or its position between two ends', () => {
    const published = publishedParameterDescriptor({name: 'macro'});
    const [cutoff, level] = voiceParams().handles;
    // No ends: the value itself, moved into the target's legal range.
    expect(publishedTargetValue(publishedParameterDescriptor(CUTOFF), 30000, {module: 'v', parameter: 'cutoff'}, cutoff!.descriptor)).toBe(20000);
    // Both ends: the position, linear on a linear target and reversible.
    expect(publishedTargetValue(published, 0.25, {module: 'v', parameter: 'level', min: 1, max: 0}, level!.descriptor)).toBe(0.75);
    // By ratio on a logarithmic target; an end left out is the target's display range.
    expect(publishedTargetValue(published, 0.5, {module: 'v', parameter: 'cutoff', min: 100}, cutoff!.descriptor)).toBeCloseTo(Math.sqrt(100 * 18000), 6);
    // A logarithmic published parameter gives its position by ratio.
    expect(publishedTargetValue(publishedParameterDescriptor(CUTOFF), Math.sqrt(40 * 18000), {module: 'v', parameter: 'level', min: 0, max: 1}, level!.descriptor)).toBeCloseTo(0.5, 9);
  });

  it('reads a target\'s value back as the published value it stands for, the inverse of the map', () => {
    const published = publishedParameterDescriptor({name: 'macro'});
    const [cutoff, level] = voiceParams().handles;
    expect(publishedValueOf(publishedParameterDescriptor(CUTOFF), 30000, {module: 'v', parameter: 'cutoff'}, cutoff!.descriptor)).toBe(18000);
    expect(publishedValueOf(published, 0.75, {module: 'v', parameter: 'level', min: 1, max: 0}, level!.descriptor)).toBeCloseTo(0.25, 9);
    expect(publishedValueOf(published, Math.sqrt(100 * 18000), {module: 'v', parameter: 'cutoff', min: 100}, cutoff!.descriptor)).toBeCloseTo(0.5, 9);
    for (const value of [0, 0.3, 1]) {
      const target = {module: 'v', parameter: 'level', min: 0.2, max: 0.8};
      expect(publishedValueOf(published, publishedTargetValue(published, value, target, level!.descriptor), target, level!.descriptor)).toBeCloseTo(value, 9);
    }
  });
});

describe('PublishedParameter on its own', () => {
  function scope() {
    const context = new ModuleContext({id: 'root', audio: audio()});
    const params = voiceParams();
    const voice: ModuleHandle = {id: 'voice', params};
    const lease = context.registry.register(voice);
    disposables.push({dispose: () => { lease.release(); for (const handle of params) handle.dispose(); }});
    const make = (options: Partial<ConstructorParameters<typeof PublishedParameter>[0]> = {}) => {
      const module = new PublishedParameter({...CUTOFF, context, ...options});
      disposables.push(module);
      const sent: Message[] = [];
      module.outputs.value.subscribe(value => sent.push(value));
      return {module, sent};
    };
    return {context, params, make};
  }

  it('owns its parameter and offers it as its own surface', () => {
    const {make} = scope();
    const {module} = make();
    expect(module.lent).toBe(false);
    expect(module.params!.get('cutoff')).toBe(module.handle);
    expect(module.value).toBe(2400);
    expect(module.handle.descriptor).toMatchObject({id: 'cutoff', label: 'Cutoff', unit: 'Hz', range: {min: 40, max: 18000}, scale: 'logarithmic'});
    expect(module.exportOptions()).toEqual(CUTOFF);
  });

  it('sends its value at activation and on every change, and sets the targets it names', () => {
    const {make, params} = scope();
    const {module, sent} = make({targets: [{module: 'voice', parameter: 'cutoff'}, {module: 'voice', parameter: 'level', min: 0, max: 1}]});
    // Nothing moves before the graph is whole.
    module.handle.setBaseValue(100);
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(1000);
    expect(sent).toEqual([]);
    module.activate();
    expect(numbers(sent)).toEqual([100]);
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(100);
    module.set(50000);
    expect(module.value).toBe(18000);
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(18000);
    expect(params.get('level')!.snapshot.baseValue).toBe(1);
    module.inputs.value.receive(floatMessage(40, 2));
    module.inputs.value.receive(parseMessage('set 400'));
    module.inputs.value.receive(parseMessage('bang'));
    expect(numbers(sent)).toEqual([100, 18000, 40, 400]);
    expect(sent[2]!.time).toBe(2);
    // A silent write still reaches the targets.
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(400);
    expect(module.exportOptions()).toEqual({...CUTOFF, targets: [{module: 'voice', parameter: 'cutoff'}, {module: 'voice', parameter: 'level', min: 0, max: 1}]});
  });

  it('reads its first target back when it changes by itself, so a value a module computes is what is published (DEC-100)', () => {
    const {make, params} = scope();
    const {module, sent} = make({name: 'level', label: 'Level', unit: '%', scale: 'linear', min: 0, max: 100, value: 0, targets: [{module: 'voice', parameter: 'level', min: 0, max: 1}, {module: 'voice', parameter: 'cutoff'}]});
    module.activate();
    // The module sets its own level, as a judge sets its accuracy: the published value follows, mapped back, and is sent.
    params.get('level')!.setBaseValue(0.5);
    expect(module.value).toBeCloseTo(50, 9);
    expect(numbers(sent).at(-1)).toBeCloseTo(50, 9);
    // What it reads back is not written to the first target again; the others follow it.
    expect(params.get('level')!.snapshot.baseValue).toBe(0.5);
    expect(params.get('cutoff')!.snapshot.baseValue).toBeCloseTo(50, 9);
    // Its own write is not read back as the target's: no loop, one value sent.
    const before = sent.length;
    module.set(20);
    expect([params.get('level')!.snapshot.baseValue, module.value, sent.length - before]).toEqual([0.2, 20, 1]);
    // A second target that changes by itself is not read back.
    params.get('cutoff')!.setBaseValue(900);
    expect(module.value).toBe(20);
  });

  it('ends a ring of published parameters whose ranges do not undo one another', () => {
    const context = new ModuleContext({id: 'root', audio: audio()}), errors: unknown[] = [];
    const make = (name: string, max: number, target: object) => {
      const module = new PublishedParameter({id: name, name, max, context, onError: error => errors.push(error), targets: [target as never]});
      context.registry.register(module);
      disposables.push(module);
      return module;
    };
    const a = make('a', 1, {module: 'b', parameter: 'b', min: 0, max: 100}), b = make('b', 100, {module: 'a', parameter: 'a', min: 0, max: 0.5});
    a.activate(); b.activate();
    a.set(0.8);
    // Each sets the other once more for what came back, and the ring stops there.
    expect([a.value, b.value, errors]).toEqual([0.2, 40, []]);
  });

  it('gives its targets a value that a target\'s own change sets while it is written, and sends the last one last', () => {
    const {make, params} = scope();
    const {module, sent} = make({name: 'level', label: 'Level', unit: 'gain', scale: 'linear', min: 0, max: 1, step: 0.01, value: 0, targets: [{module: 'voice', parameter: 'level'}]});
    module.activate();
    // A graph that rounds what the target has, and hands it back.
    params.get('level')!.subscribe(snapshot => { module.set(Math.round(snapshot.baseValue * 2) / 2); });
    sent.length = 0;
    module.set(0.6);
    expect([module.value, params.get('level')!.snapshot.baseValue, numbers(sent)]).toEqual([0.5, 0.5, [0.5]]);
  });

  it('sets a target that appears after it', () => {
    const context = new ModuleContext({id: 'root', audio: audio()});
    const module = new PublishedParameter({...CUTOFF, context, targets: [{module: 'late', parameter: 'cutoff'}]});
    disposables.push(module);
    module.activate();
    const params = voiceParams();
    context.registry.register({id: 'late', params});
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(2400);
    module.set(800);
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(800);
  });

  it('reports a target that refuses a write and still sets the others', () => {
    const context = new ModuleContext({id: 'root', audio: audio()});
    const errors: unknown[] = [];
    const stubborn = new ParamHandle({id: 'cutoff', unit: 'Hz', range: {min: 0, max: 20000}, defaultValue: 0}, {apply: () => { throw new Error('busy'); }});
    const params = voiceParams();
    context.registry.register({id: 'a', params: new ParamSurface([stubborn])});
    context.registry.register({id: 'b', params});
    const module = new PublishedParameter({...CUTOFF, context, onError: error => errors.push(error), targets: [{module: 'a', parameter: 'cutoff'}, {module: 'b', parameter: 'cutoff'}]});
    disposables.push(module);
    module.activate();
    expect(errors).toHaveLength(1);
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(2400);
  });

  it('refuses malformed targets and disposes only what it owns', () => {
    const {make, params} = scope();
    expect(() => make({targets: [{module: 'voice'} as never]})).toThrow(TypeError);
    expect(() => make({targets: {} as never})).toThrow(TypeError);
    const {module, sent} = make({targets: [{module: 'voice', parameter: 'level'}]});
    module.activate();
    const handle = module.handle;
    module.dispose(); module.dispose();
    expect(handle.snapshot.disposed).toBe(true);
    expect(params.get('level')!.snapshot.disposed).toBe(false);
    expect(module.set(1)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('passes module conformance', async () => {
    const report = await checkModuleConformance(() => {
      const module = new PublishedParameter({id: 'm', name: 'depth', context: new ModuleContext({id: 'root', audio: audio()})});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'm'});
    expect(report.failures).toEqual([]);
  });
});

describe('a component publishes its parameters', () => {
  it('declares them on its shell, which owns their handles and lends them inside', () => {
    const context = new ModuleContext({id: 'root', audio: audio()});
    const shell = new NestedComponent({id: 'shell', context, parameters: [CUTOFF, {name: 'depth'}]});
    disposables.push(shell);
    expect(shell.params!.handles.map(handle => handle.descriptor.id)).toEqual(['cutoff', 'depth']);
    expect(shell.exportOptions()).toEqual({inlets: [], outlets: [], parameters: [CUTOFF, {name: 'depth', unit: 'value', min: 0, max: 1, value: 0}]});
    const inner = shell.childContext(new ModuleContext({id: 'inner', audio: audio()}));
    expect(inner.capabilities.get(PUBLISHED_PARAMETERS)!('cutoff')).toBe(shell.params!.get('cutoff'));
    const module = new PublishedParameter({...CUTOFF, context: inner});
    disposables.push(module);
    expect(module.lent).toBe(true);
    expect(module.handle).toBe(shell.params!.get('cutoff'));
    expect(module.params).toBeUndefined();
    // A name the shell does not declare is the module's own.
    const stray = new PublishedParameter({name: 'other', context: inner});
    disposables.push(stray);
    expect(stray.lent).toBe(false);
    module.dispose();
    expect(shell.params!.get('cutoff')!.snapshot.disposed).toBe(false);
    shell.dispose();
    expect(shell.params!.get('cutoff')!.snapshot.disposed).toBe(true);
    // A component that publishes nothing has no surface and exports as before.
    const plain = new NestedComponent({id: 'plain', context});
    disposables.push(plain);
    expect(plain.params).toBeUndefined();
    expect(plain.exportOptions()).toEqual({inlets: [], outlets: []});
    expect(() => new NestedComponent({id: 'bad', context, parameters: [{name: 'a'}, {name: 'a'}]})).toThrow(TypeError);
  });

  const runtimes: ModuleProjectRuntime[] = [];
  afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });
  function setup() {
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createStructurePlugins()) plugins.register(plugin);
    plugins.register({id: 'voice', version: '1', create: (request: ProjectFactoryRequest): ProjectModuleInstance => {
      const params = voiceParams();
      return {module: {id: request.record.id, params}, dispose: () => { for (const param of params) param.dispose(); }};
    }});
    const runtime = new ModuleProjectRuntime({audio: audio(), plugins});
    runtimes.push(runtime);
    return runtime;
  }
  const version = '1.0.0';
  const inside = (context: string, suffix = '') => [
    {id: `publish${suffix}`, contextId: context, plugin: {id: PublishedParameter.type, version}, config: {...CUTOFF, targets: [{module: `voice${suffix}`, parameter: 'cutoff'}]}},
    {id: `voice${suffix}`, contextId: context, plugin: {id: 'voice', version: '1'}, config: {}},
  ];

  it('turns the inner parameter from the shell, saves the value once and restores it', async () => {
    const runtime = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p',
      contexts: [{id: 'root'}, {id: 'inner', parentId: 'root', ownerModuleId: 'shell'}],
      modules: [
        {id: 'knob', contextId: 'root', plugin: {id: ParameterControl.type, version}, config: {module: 'shell', parameter: 'cutoff'}},
        {id: 'shell', contextId: 'root', plugin: {id: NestedComponent.type, version}, config: {parameters: [CUTOFF]}, params: {cutoff: 5000}},
        ...inside('inner'),
      ]}));
    expect(runtime.snapshot().unresolved).toEqual([]);
    const shell = runtime.getModule('shell')!, voice = runtime.getModule('voice')!;
    // The saved value reached the shell, and the inner parameter at activation.
    expect(shell.params!.get('cutoff')!.snapshot.baseValue).toBe(5000);
    expect(voice.params!.get('cutoff')!.snapshot.baseValue).toBe(5000);
    // The component is turned like any module: by a control beside it, and it has an inlet for a cord.
    const knob = runtime.getModule('knob')!.capabilities!.get(MODULE_CONTROL)!;
    expect(knob.snapshot()).toMatchObject({value: 5000, min: 40, max: 18000, unit: 'Hz', scale: 'logarithmic', label: 'Cutoff'});
    knob.interact(floatMessage(900));
    expect(voice.params!.get('cutoff')!.snapshot.baseValue).toBe(900);
    const ports = createProjectEditorBinding(runtime).snapshot().modules.find(module => module.id === 'shell')!.ports;
    expect(ports.map(port => [port.id, port.kind, port.accepts])).toEqual([['param:cutoff', 'message', ['message']]]);
    // Saved once, on the shell; the module inside keeps its options and no value.
    const saved = runtime.exportProject();
    expect(saved.modules.find(module => module.id === 'shell')!.params).toEqual({cutoff: 900});
    expect(saved.modules.find(module => module.id === 'shell')!.config).toEqual({inlets: [], outlets: [], parameters: [CUTOFF]});
    expect(saved.modules.find(module => module.id === 'publish')!.params).toEqual({});
    expect(saved.modules.find(module => module.id === 'publish')!.config).toEqual({...CUTOFF, targets: [{module: 'voice', parameter: 'cutoff'}]});
    await runtime.restore(parseModuleProject(JSON.parse(JSON.stringify(saved))));
    expect(runtime.getModule('voice')!.params!.get('cutoff')!.snapshot.baseValue).toBe(900);
  });

  it('has the value its shell was given, whatever the module inside was saved with, and keeps it while an edit is made', async () => {
    const runtime = setup();
    const project = (shell: number, voice: object, step = 1) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p',
      contexts: [{id: 'root'}, {id: 'inner', parentId: 'root', ownerModuleId: 'shell'}],
      modules: [{id: 'shell', contextId: 'root', plugin: {id: NestedComponent.type, version}, config: {parameters: [CUTOFF]}, params: {cutoff: shell}},
        ...inside('inner').map(record => record.id === 'voice' ? {...record, ...voice} : {...record, config: {...record.config, step}})]});
    const cutoffs = () => ['shell', 'voice'].map(id => runtime.getModule(id)!.params!.get('cutoff')!.snapshot.baseValue);
    // The shell's value was edited in the file; the module inside still says what it was before.
    await runtime.restore(project(5000, {params: {cutoff: 1000}}));
    expect(cutoffs()).toEqual([5000, 5000]);
    // Made again beside the graph with the value it is saved with, the module inside does not turn what plays.
    const turned: number[] = [], stop = runtime.getModule('shell')!.params!.get('cutoff')!.subscribe(({baseValue}) => turned.push(baseValue));
    turned.length = 0;
    expect((await runtime.update(project(5000, {params: {cutoff: 300}, config: {sample: 'grand.wav'}})))?.made).toEqual(['voice']);
    expect([cutoffs(), turned.filter(value => value !== 5000)]).toEqual([[5000, 5000], []]);
    // The published parameter itself, made again beside the module it turns.
    expect((await runtime.update(project(5000, {params: {cutoff: 300}, config: {sample: 'grand.wav'}}, 10)))?.made).toEqual(['publish']);
    expect([cutoffs(), turned.filter(value => value !== 5000)]).toEqual([[5000, 5000], []]);
    stop();
    runtime.getModule('shell')!.params!.get('cutoff')!.setBaseValue(900);
    expect(cutoffs()).toEqual([900, 900]);
  });

  it('keeps its own value where no shell declares it, saved with the module itself', async () => {
    const runtime = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}],
      modules: inside('root').map(record => record.id === 'publish' ? {...record, params: {cutoff: 700}} : record)}));
    expect(runtime.getModule('publish')!.params!.get('cutoff')!.snapshot.baseValue).toBe(700);
    expect(runtime.getModule('voice')!.params!.get('cutoff')!.snapshot.baseValue).toBe(700);
    expect(runtime.exportProject().modules.find(module => module.id === 'publish')!.params).toEqual({cutoff: 700});
  });

  it('sets the same parameter in every voice of a poly', async () => {
    const runtime = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p',
      contexts: [{id: 'root'}, {id: 'v1', parentId: 'root', ownerModuleId: 'poly'}, {id: 'v2', parentId: 'root', ownerModuleId: 'poly'}],
      modules: [
        {id: 'poly', contextId: 'root', plugin: {id: 'webmusic.poly', version}, config: {voices: 2, parameters: [CUTOFF]}},
        ...inside('v1', '1'), ...inside('v2', '2'),
      ]}));
    expect(runtime.snapshot().unresolved).toEqual([]);
    runtime.getModule('poly')!.params!.get('cutoff')!.setBaseValue(1234);
    expect(['voice1', 'voice2'].map(id => runtime.getModule(id)!.params!.get('cutoff')!.snapshot.baseValue)).toEqual([1234, 1234]);
    expect(runtime.exportProject().modules.find(module => module.id === 'poly')!.params).toEqual({cutoff: 1234});
  });

  it('leaves a shell with malformed parameters unresolved, with the reason', async () => {
    const runtime = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}],
      modules: [{id: 'shell', contextId: 'root', plugin: {id: NestedComponent.type, version}, config: {parameters: [{name: 'a', min: 2, max: 1}]}}]}));
    expect(runtime.snapshot().unresolved).toEqual([{kind: 'module', id: 'shell', reason: 'Published parameter a needs min no greater than max.'}]);
  });
});
