// @vitest-environment jsdom
// A component as a Web Audio Module (DEC-100, PARAM-A12): its published
// parameters are the plugin's, and a WAM host feeds it audio and notes.
import {afterEach, describe, expect, it} from 'vitest';
import {
  ModuleAudioEnvironment, ModuleProjectRuntime, NoteOutputPort, ProjectPluginRegistry, PublishedParameter, parseModuleProject, wamPlugin,
  type NoteEvent,
} from '@webmusic/kernel/module';
import {SessionControl} from '@webmusic/kernel/message';
import {componentWamSource, projectManifest} from '../src/component';
import {createComponentWam, type ComponentWamInstance} from '../src/component/element';
import {FakeAudioContext} from '../../../test/web-audio';

const made: ComponentWamInstance[] = [];
afterEach(() => { for (const instance of made.splice(0)) instance.audioNode.destroy(); document.body.replaceChildren(); });

const edge = (id: string, type: 'inlet' | 'outlet', kind: string, index = 0) => ({id, contextId: 'root', plugin: {id: `webmusic.${type}`, version: '1.0.0'}, config: {kind, index}});
/** An effect with a published cutoff and a published mode: audio in, a filter, audio out. */
const effect = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arabesque-filter', contexts: [{id: 'root'}],
  modules: [
    edge('in', 'inlet', 'audio'), edge('out', 'outlet', 'audio'),
    {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200}}},
    {id: 'cutoff', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'},
      config: {name: 'cutoff', label: 'Cutoff', unit: 'Hz', min: 200, max: 3200, value: 800, targets: [{module: 'filter', parameter: 'frequency'}]}},
    {id: 'mode', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'mode', type: 'enum', choices: ['low', 'band', 'high'], value: 1}},
    {id: 'dial', contextId: 'root', label: 'cutoff', plugin: {id: 'webmusic.parameter-control', version: '1.0.0'}, config: {module: 'cutoff', parameter: 'cutoff'}},
  ],
  connections: [
    {id: 'a', kind: 'audio', from: {moduleId: 'in', port: 'output'}, to: {moduleId: 'filter', port: 'input'}, mode: 'replace'},
    {id: 'b', kind: 'audio', from: {moduleId: 'filter', port: 'output'}, to: {moduleId: 'out', port: 'input'}, mode: 'replace'},
  ],
  layout: {modules: [], presentation: [{moduleId: 'dial', x: 0, y: 0}]}});
/** An instrument: notes in, and nothing else declared. */
const instrument = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'keys', contexts: [{id: 'root'}],
  modules: [edge('notes', 'inlet', 'note')]});

/**
 * The same effect as an editor may keep it: every module in the context of the output bus, and beside them a nested
 * component that receives notes and publishes a level of its own.
 */
const boxed = () => {
  const flat = effect();
  return parseModuleProject({...flat,
    contexts: [{id: 'root'}, {id: 'component', parentId: 'root', ownerModuleId: 'bus'}, {id: 'inner', parentId: 'component', ownerModuleId: 'shell'}],
    modules: [
      {id: 'bus', contextId: 'root', plugin: {id: 'webmusic.audio-bus', version: '1.0.0'}, config: {gain: 1}},
      ...flat.modules.map(record => ({...record, contextId: 'component'})),
      {id: 'shell', contextId: 'component', plugin: {id: 'webmusic.nested', version: '1.0.0'}, config: {}},
      {id: 'inner-notes', contextId: 'inner', plugin: {id: 'webmusic.inlet', version: '1.0.0'}, config: {kind: 'note', index: 0}},
      {id: 'inner-level', contextId: 'inner', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'level', min: 0, max: 1, value: 0.5}},
    ]});
};

const context = () => new FakeAudioContext() as unknown as BaseAudioContext;
const create = async (project: unknown, options = {}, state?: unknown, audio = context()) => {
  const instance = await createComponentWam(project, {onError: () => {}, ...options}).createInstance('host-group', audio, state);
  made.push(instance);
  return instance;
};

describe('a component as a Web Audio Module (DEC-100, PARAM-A12)', () => {
  it('describes itself from the project: its name, and the ports its inlets and outlets give it', () => {
    const Effect = createComponentWam(effect(), {vendor: 'Debussy & Co.', version: '0.5.0'});
    expect(Effect.isWebAudioModuleConstructor).toBe(true);
    expect(Effect.descriptor).toMatchObject({name: 'arabesque-filter', vendor: 'Debussy & Co.', version: '0.5.0', apiVersion: '2.0.0', identifier: 'webmusic.component.arabesque-filter',
      isInstrument: false, hasAudioInput: true, hasAudioOutput: true, hasMidiInput: false, hasAutomationInput: true});
    expect(createComponentWam(instrument(), {name: 'Keys'}).descriptor).toMatchObject({name: 'Keys', isInstrument: true, hasAudioInput: false, hasMidiInput: true, hasAutomationInput: false});
    // Another context's edges, for a project whose component is not at its top.
    expect(createComponentWam(effect(), {context: 'elsewhere'}).descriptor).toMatchObject({hasAudioInput: false, hasMidiInput: false});
    expect(() => createComponentWam({})).toThrow();
  });

  it('takes a project\'s own level to reach into the context of a bus, and to stop at a nested component', async () => {
    // The ports and parameters of the project are those of its own level, wherever a bus holds them.
    const manifest = projectManifest(boxed());
    expect(manifest.ports).toEqual([{id: 'in0', family: 'audio', direction: 'input'}, {id: 'out0', family: 'audio', direction: 'output'}]);
    expect(manifest.parameters.map(parameter => parameter.name)).toEqual(['cutoff', 'mode']);
    // What the nested component receives and publishes is its own, read by naming its context.
    expect(projectManifest(boxed(), 'inner').ports).toEqual([{id: 'in0', family: 'note', direction: 'input'}]);
    expect(projectManifest(boxed(), 'inner').parameters.map(parameter => parameter.name)).toEqual(['level']);
    expect(createComponentWam(boxed()).descriptor).toMatchObject({isInstrument: false, hasAudioInput: true, hasMidiInput: false, hasAutomationInput: true});
    // The plugin's parameters are the same two, and turning one turns the filter in the bus's context.
    const instance = await create(boxed());
    const node = instance.audioNode;
    expect(Object.keys(await node.getParameterInfo())).toEqual(['cutoff', 'mode']);
    expect(node.component.params.handles.map(handle => handle.descriptor.id)).toEqual(['cutoff', 'mode']);
    const frequency = node.component.runtime.getModule('filter')!.params!.get('frequency')!;
    await node.setParameterValues({cutoff: {id: 'cutoff', value: 2400, normalized: false}});
    expect(frequency.snapshot.baseValue).toBe(2400);
    expect(node.component.runtime.snapshot().unresolved).toEqual([]);
  });

  it('offers its published parameters as the plugin\'s, with their range, unit, type and choices', async () => {
    const instance = await create(effect());
    expect([instance.isWebAudioModule, instance.initialized, instance.groupId, instance.moduleId, instance.name]).toEqual([true, true, 'host-group', 'webmusic.component.arabesque-filter', 'arabesque-filter']);
    const node = instance.audioNode;
    const info = await node.getParameterInfo();
    expect(Object.keys(info)).toEqual(['cutoff', 'mode']);
    expect(info.cutoff).toMatchObject({id: 'cutoff', label: 'Cutoff', type: 'float', defaultValue: 800, minValue: 200, maxValue: 3200, units: 'Hz', exponent: 1, discreteStep: 0});
    expect(info.mode).toMatchObject({type: 'choice', minValue: 0, maxValue: 2, discreteStep: 1, choices: ['low', 'band', 'high']});
    expect([info.cutoff!.normalize(1700), info.cutoff!.denormalize(0.5)]).toEqual([0.5, 1700]);
    expect(Object.keys(await node.getParameterInfo('mode'))).toEqual(['mode']);
    expect(await node.getParameterValues()).toEqual({cutoff: {id: 'cutoff', value: 800, normalized: false}, mode: {id: 'mode', value: 1, normalized: false}});
    expect(await node.getParameterValues(true, 'cutoff')).toEqual({cutoff: {id: 'cutoff', value: 0.2, normalized: true}});
  });

  it('is turned by its host, and the parameter inside follows', async () => {
    const instance = await create(effect());
    const node = instance.audioNode;
    const frequency = node.component.runtime.getModule('filter')!.params!.get('frequency')!;
    expect(frequency.snapshot.baseValue).toBe(800);
    await node.setParameterValues({cutoff: {id: 'cutoff', value: 2400, normalized: false}, nothing: {id: 'nothing', value: 1, normalized: false}});
    expect(frequency.snapshot.baseValue).toBe(2400);
    await node.setParameterValues({cutoff: {id: 'cutoff', value: 0, normalized: true}, mode: {id: 'mode', value: 1.6, normalized: false}});
    expect([frequency.snapshot.baseValue, (await node.getParameterValues()).mode!.value]).toEqual([200, 2]);
    // A host's automation event, and a value past the range.
    node.scheduleEvents({type: 'wam-automation', time: 0, data: {id: 'cutoff', value: 99999, normalized: false}} as never);
    expect(frequency.snapshot.baseValue).toBe(3200);
    // Its state is those values; a new instance starts from a saved one.
    const state = await node.getState();
    expect(state).toEqual({params: {cutoff: 3200, mode: 2}});
    const again = await create(effect(), {}, {params: {cutoff: 500, gone: 3}});
    expect(await again.audioNode.getState()).toEqual({params: {cutoff: 500, mode: 1}});
    await again.audioNode.setState(state);
    expect((await again.audioNode.getParameterValues()).cutoff!.value).toBe(3200);
    await again.audioNode.setState('not a state');
  });

  it('keeps whether it plays out of the host\'s session: one saved while it played opens paused', async () => {
    const player = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'player', contexts: [{id: 'root'}], modules: [
      {id: 'play', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'play', type: 'boolean', targets: [{module: 'session', parameter: 'playing'}]}},
      {id: 'speed', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'speed', min: 0.5, max: 2, value: 1, targets: [{module: 'session', parameter: 'rate'}]}},
      {id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}},
    ]});
    const settled = () => new Promise(resolve => setTimeout(resolve, 0));
    const {audioNode: node} = await create(player);
    const paused = (of: typeof node) => of.component.runtime.session!.snapshot.paused;
    await node.setParameterValues({play: {id: 'play', value: 1, normalized: false}, speed: {id: 'speed', value: 1.5, normalized: false}});
    await settled();
    expect(paused(node)).toBe(false);
    expect(await node.getState()).toEqual({params: {speed: 1.5}});
    // A state an earlier version wrote holds it.
    const {audioNode: opened} = await create(player, {}, {params: {play: 1, speed: 1.5}});
    await settled();
    expect([paused(opened), opened.component.runtime.session!.snapshot.rate]).toEqual([true, 1.5]);
  });

  it('passes the host\'s audio through the project and out of its node', async () => {
    const audio = new FakeAudioContext();
    const instance = await create(effect(), {}, undefined, audio as unknown as BaseAudioContext);
    const node = instance.audioNode;
    // What the host connects the plugin to is reached from the plugin's output, not from the node it feeds.
    const destination = (audio as unknown as BaseAudioContext).createGain();
    expect(node.connect(destination)).toBe(destination);
    expect(await node.getCompensationDelay()).toBe(0);
    expect(node.component.runtime.snapshot().unresolved).toEqual([]);
    node.disconnect(destination);
  });

  it('plays the notes its host schedules into the project\'s note inlets', async () => {
    const instance = await create({...instrument(), modules: [...instrument().modules,
      {id: 'through', contextId: 'root', plugin: {id: 'webmusic.outlet', version: '1.0.0'}, config: {kind: 'note', index: 0}}],
      connections: [{id: 'n', kind: 'note', from: {moduleId: 'notes', port: 'output'}, to: {moduleId: 'through', port: 'input'}}]});
    const heard: NoteEvent[] = [];
    const inlet = instance.audioNode.component.runtime.getModule('notes')!.ports!().find(port => port.family === 'note') as unknown as NoteOutputPort;
    inlet.subscribe(event => heard.push(event));
    const midi = (bytes: [number, number, number], time: number) => instance.audioNode.scheduleEvents({type: 'wam-midi', time, data: {bytes}});
    midi([0x90, 60, 127], 1);
    midi([0x91, 64, 64], 1.5);
    midi([0x80, 60, 0], 2);
    // A note-on with no velocity is a note-off, and one that was never on is nothing.
    midi([0x91, 64, 0], 2.5);
    midi([0x80, 72, 0], 3);
    expect(heard.map(event => [event.gate, event.pitch.midi, Math.round(event.velocity * 127), event.time, event.axis])).toEqual([
      ['on', 60, 127, 1, 'audio-context-seconds'], ['on', 64, 64, 1.5, 'audio-context-seconds'], ['off', 60, 0, 2, 'audio-context-seconds'], ['off', 64, 0, 2.5, 'audio-context-seconds']]);
    expect(heard[2]!.occurrenceId).toBe(heard[0]!.occurrenceId);
    // A key struck twice is let go before it sounds again, and what is held is let go when the host clears its events.
    midi([0x90, 67, 100], 4);
    midi([0x90, 67, 100], 4.5);
    instance.audioNode.clearEvents();
    expect(heard.slice(4).map(event => [event.gate, event.pitch.midi])).toEqual([['on', 67], ['off', 67], ['on', 67], ['off', 67]]);
    // After a seek inside the project its notes still count as current ones (DEC-192).
    const {session} = instance.audioNode.component.runtime;
    await session!.seek(1);
    midi([0x90, 72, 100], 5);
    instance.audioNode.clearEvents();
    expect(session!.scheduling.epoch).toBeGreaterThan(0);
    expect(heard.slice(-2).map(event => event.epoch)).toEqual([session!.scheduling.epoch, session!.scheduling.epoch]);
  });

  it('shows the component\'s own interface as the plugin\'s, and releases everything when it is destroyed', async () => {
    const instance = await create(effect());
    const gui = await instance.createGui();
    expect(await instance.createGui()).toBe(gui);
    document.body.append(gui);
    // The dial the component presents turns the published parameter the host reads.
    const dial = gui.querySelector<HTMLElement>('[role="slider"]')!;
    dial.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true, cancelable: true}));
    expect((await instance.audioNode.getParameterValues()).cutoff!.value).toBe(3200);
    instance.destroyGui(gui);
    expect(gui.isConnected).toBe(false);
    // Off the page it still runs.
    await instance.audioNode.setParameterValues({cutoff: {id: 'cutoff', value: 400, normalized: false}});
    expect((await instance.audioNode.getParameterValues()).cutoff!.value).toBe(400);
    instance.audioNode.destroy();
    instance.audioNode.destroy();
    expect(await instance.audioNode.getParameterValues()).toEqual({});
    instance.audioNode.scheduleEvents({type: 'wam-midi', time: 0, data: {bytes: [0x90, 60, 100]}});
  });

  it('loads in a WAM host: Kernel\'s own, with its parameters, its audio ports and its interface', async () => {
    const plugins = new ProjectPluginRegistry();
    plugins.register(wamPlugin({hostGroup: () => 'kernel-host', load: async () => createComponentWam(effect(), {onError: () => {}})}));
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: context()}), plugins});
    try {
      await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'host', contexts: [{id: 'root'}],
        modules: [{id: 'plugin', contextId: 'root', plugin: {id: 'webmusic.wam', version: '1.0.0'}, config: {url: 'https://example.org/arabesque-filter.js'}}]}));
      const [hosted] = runtime.snapshot().modules;
      expect([hosted!.status, hosted!.ports.map(port => `${port.kind}/${port.direction}/${port.id}`)]).toEqual(['ready', ['audio/input/input', 'audio/output/output']]);
      const params = runtime.getModule('plugin')!.params!;
      expect([...params].map(handle => [handle.descriptor.id, handle.descriptor.range, handle.descriptor.unit, handle.snapshot.baseValue])).toEqual([
        ['cutoff', {min: 200, max: 3200}, 'Hz', 800], ['mode', {min: 0, max: 2}, 'value', 1]]);
      // The host turns its own parameter, which reaches the component inside the plugin.
      params.get('cutoff')!.setBaseValue(1600);
      await Promise.resolve();
      const saved = runtime.exportProject();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(runtime.exportProject().modules[0]!.config.state ?? saved.modules[0]!.config.state).toEqual({params: {cutoff: 1600, mode: 1}});
    } finally { runtime.dispose(); }
  });
});

describe('a component exported as a Web Audio Module', () => {
  it('writes a module whose default export is the plugin, for a project that installs the packages', () => {
    const source = componentWamSource(effect(), {name: 'Arabesque filter', vendor: 'WebMusic'});
    expect(source).toContain(`import {createComponentWam} from '@webmusic/bridge/component/element';`);
    expect(source).toContain(`export default createComponentWam(project, {"name":"Arabesque filter","vendor":"WebMusic"});`);
    expect(source).toContain('"id": "arabesque-filter"');
    // With nothing to name, the project's own ID names it.
    expect(componentWamSource(effect())).toContain('export default createComponentWam(project);');
    // A project that loads a file or needs a plugin says so at the top, as the other exports do.
    const withAsset = parseModuleProject({...effect(), assets: [{id: 'midi', uri: 'midi/Arabesque%20No.1.mid'}]});
    expect(componentWamSource(withAsset)).toContain('//   midi/Arabesque%20No.1.mid');
  });
});
