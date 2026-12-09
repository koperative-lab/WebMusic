// @vitest-environment jsdom
// The control devices a component follows (DEC-100): a MIDI controller a
// project's bindings and mappings name is heard by the mounted component
// itself, and handed over by the host of a plugin.
import {afterEach, describe, expect, it} from 'vitest';
import {CONTROL_VALUE, ModuleAudioEnvironment, PublishedParameter, moduleControlOf, parseModuleProject} from '@webmusic/kernel/module';
import {MidiAccessSource, type MidiDeviceInput} from '@webmusic/score/play/headless';
import {listenToMidiControls, midiControlEvent, projectFollowsMidi} from '../src/component';
import {createComponentWam, mountComponent, type ComponentHandle, type ComponentWamInstance} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
const plugins: ComponentWamInstance[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.destroy();
  for (const plugin of plugins.splice(0)) plugin.audioNode.destroy();
  document.body.replaceChildren();
});

/** A filter whose cutoff follows controller 74, whose resonance follows a bend, and a dial of its own that follows controller 21. */
const project = (extra: Record<string, unknown> = {}) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arabesque-wah', contexts: [{id: 'root'}],
  modules: [
    {id: 'in', contextId: 'root', plugin: {id: 'webmusic.inlet', version: '1.0.0'}, config: {kind: 'audio', index: 0}},
    {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200}}},
    {id: 'cutoff', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'},
      config: {name: 'cutoff', unit: 'Hz', min: 200, max: 3200, value: 800, targets: [{module: 'filter', parameter: 'frequency'}]}},
    {id: 'amount', contextId: 'root', label: 'amount', plugin: {id: 'webmusic.number', version: '1.0.0'}, config: {control: 'dial', min: 0, max: 10}},
  ],
  bindings: [
    {id: 'wah', source: {kind: 'cc', controller: 74}, target: {moduleId: 'cutoff', param: 'cutoff'}},
    {id: 'q', source: {kind: 'expression', expression: '1 + $f1 * 8', inputs: [{kind: 'pitchbend'}]}, target: {moduleId: 'filter', param: 'Q'}},
  ],
  mappings: [{id: 'map1', source: {kind: 'cc', controller: 21}, target: {moduleId: 'amount', param: CONTROL_VALUE}}],
  layout: {modules: [], presentation: [{moduleId: 'amount', x: 0, y: 0}]},
  ...extra});

/** MIDI access as a browser gives it: inputs with one handler each, and an event when one is plugged in. */
function fakeMidi(names: readonly string[] = ['Pad']) {
  const inputs = names.map(name => ({id: name.toLowerCase(), name, onmidimessage: null} as MidiDeviceInput));
  const listeners = new Set<() => void>();
  let asked = 0;
  const access = {
    inputs: {values: () => inputs.values()}, outputs: {values: () => [][Symbol.iterator]()},
    addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
  };
  return {
    source: new MidiAccessSource(() => { asked++; return Promise.resolve(access); }),
    get asked() { return asked; },
    inputs, listeners,
    send: (bytes: number[], at = 0) => inputs[at]!.onmidimessage?.({data: bytes}),
    plug(name: string) { const input = {id: name.toLowerCase(), name, onmidimessage: null} as MidiDeviceInput; inputs.push(input); for (const listener of [...listeners]) listener(); return inputs.length - 1; },
  };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

describe('the devices a project follows', () => {
  it('says which projects follow a MIDI device', () => {
    expect(projectFollowsMidi(project())).toBe(true);
    // A key, a parameter and a message outlet are no MIDI device.
    expect(projectFollowsMidi(project({mappings: [], bindings: [
      {id: 'key', source: {kind: 'key', key: 'q'}, target: {moduleId: 'filter', param: 'Q'}},
      {id: 'own', source: {kind: 'message', moduleId: 'amount', port: 'value'}, target: {moduleId: 'filter', param: 'frequency'}},
    ]}))).toBe(false);
    // One input of an expression is enough; a binding switched off is not.
    expect(projectFollowsMidi(project({mappings: [], bindings: [project().bindings![1]]}))).toBe(true);
    expect(projectFollowsMidi(project({mappings: [], bindings: [{...project().bindings![0]!, enabled: false}]}))).toBe(false);
    expect(projectFollowsMidi(project({bindings: []}))).toBe(true);
    expect(projectFollowsMidi({})).toBe(false);
  });

  it('reads a control event off MIDI bytes as an input source does', () => {
    expect(midiControlEvent([0xb2, 74, 100])).toEqual({kind: 'cc', controller: 74, value: 100, channel: 2});
    expect(midiControlEvent([0xe0, 0, 64])).toEqual({kind: 'pitchbend', value: 0, channel: 0});
    expect(midiControlEvent([0xe1, 127, 127])).toEqual({kind: 'pitchbend', value: 8191, channel: 1});
    expect(midiControlEvent([0xc3, 5])).toEqual({kind: 'program', value: 5, channel: 3});
    expect(midiControlEvent([0xd0, 90])).toEqual({kind: 'pressure', value: 90, channel: 0});
    // A note, a polyphonic pressure, a clock and a short message are none.
    for (const bytes of [[0x90, 60, 100], [0x80, 60, 0], [0xa0, 60, 10], [0xf8], [0xb0, 74], []]) expect(midiControlEvent(bytes)).toBeUndefined();
  });

  it('hears every input, one plugged in later, and gives each back', async () => {
    const midi = fakeMidi(['Pad', 'Keys']);
    const heard: unknown[] = [];
    const stop = listenToMidiControls(midi.source, event => heard.push(event));
    await settled();
    midi.send([0xb0, 1, 2]);
    midi.send([0xb0, 3, 4], 1);
    midi.send([0x90, 60, 100]);
    expect(heard).toEqual([{kind: 'cc', controller: 1, value: 2, channel: 0}, {kind: 'cc', controller: 3, value: 4, channel: 0}]);
    const later = midi.plug('Wheel');
    midi.send([0xe0, 0, 0], later);
    expect(heard).toHaveLength(3);
    stop();
    stop();
    expect([midi.inputs.map(input => input.onmidimessage), midi.listeners.size]).toEqual([[null, null, null], 0]);
    midi.send([0xb0, 1, 2]);
    expect(heard).toHaveLength(3);
    // No Web MIDI, or a user who says no: nothing is heard and the reason is told once.
    const reasons: unknown[] = [];
    listenToMidiControls(new MidiAccessSource(() => Promise.reject(new Error('denied'))), () => {}, reason => reasons.push((reason as Error).message));
    await settled();
    expect(reasons).toEqual(['MIDI access was not granted: denied']);
    // Stopped before access arrives: nothing is ever attached.
    const slow = fakeMidi();
    listenToMidiControls(slow.source, event => heard.push(event))();
    await settled();
    expect(slow.inputs[0]!.onmidimessage).toBeNull();
  });
});

describe('a mounted component and its MIDI controller (DEC-100)', () => {
  const mount = async (input: unknown, options: Record<string, unknown> = {}) => {
    const host = document.createElement('div');
    document.body.append(host);
    const errors: unknown[] = [];
    const handle = mountComponent(host, input, {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: error => errors.push(error), ...options});
    handles.push(handle);
    await handle.ready;
    await settled();
    const value = (module: string, parameter: string) => handle.runtime.getModule(module)!.params!.get(parameter)!.snapshot.baseValue;
    return {handle, errors, value};
  };

  it('hears the controller its bindings and mappings name, with no host code', async () => {
    const midi = fakeMidi();
    const {handle, errors, value} = await mount(project(), {midi: midi.source});
    expect(midi.asked).toBe(1);
    // The controller sweeps the published cutoff over its range, and the filter follows it.
    midi.send([0xb0, 74, 127]);
    expect([value('cutoff', 'cutoff'), value('filter', 'frequency')]).toEqual([3200, 3200]);
    midi.send([0xb0, 74, 0]);
    expect(value('filter', 'frequency')).toBe(200);
    // A bend through an expression, and a mapping onto a dial's own value.
    midi.send([0xe0, 127, 127]);
    expect(value('filter', 'Q')).toBeCloseTo(9);
    midi.send([0xb0, 21, 127]);
    expect((moduleControlOf(handle.runtime.getModule('amount'))!.snapshot() as {value: number}).value).toBe(10);
    expect(errors).toEqual([]);
    // Gone with the component.
    handle.destroy();
    expect(midi.inputs[0]!.onmidimessage).toBeNull();
    midi.send([0xb0, 74, 127]);
  });

  it('asks for no MIDI where the project follows none, or the host hands the events over', async () => {
    const quiet = fakeMidi();
    await mount(project({bindings: [], mappings: []}), {midi: quiet.source});
    expect(quiet.asked).toBe(0);
    const hosted = fakeMidi();
    const {handle, value} = await mount(project(), {midi: hosted.source, midiControls: false});
    expect(hosted.asked).toBe(0);
    handle.runtime.control({kind: 'cc', controller: 74, value: 127, channel: 0});
    expect(value('filter', 'frequency')).toBe(3200);
  });

  it('is left as it is by a browser with no Web MIDI', async () => {
    // jsdom has none: the component mounts, reports nothing, and its other sources still work.
    const {handle, errors, value} = await mount(project());
    expect(errors).toEqual([]);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    handle.runtime.control({kind: 'cc', controller: 74, value: 0, channel: 0});
    expect(value('filter', 'frequency')).toBe(200);
  });
});

describe('a plugin and its host\'s MIDI (DEC-100)', () => {
  it('takes controllers from the host and listens to no input itself', async () => {
    const midi = fakeMidi();
    const instance = await createComponentWam(project(), {midi: midi.source, onError: () => {}}).createInstance('host-group', new FakeAudioContext() as unknown as BaseAudioContext);
    plugins.push(instance);
    await settled();
    expect(midi.asked).toBe(0);
    const node = instance.audioNode;
    const frequency = node.component.runtime.getModule('filter')!.params!.get('frequency')!;
    node.scheduleEvents({type: 'wam-midi', time: 0, data: {bytes: [0xb0, 74, 127]}});
    expect(frequency.snapshot.baseValue).toBe(3200);
    expect((await node.getParameterValues()).cutoff).toEqual({id: 'cutoff', value: 3200, normalized: false});
    // A controller nothing follows, and a note with no note inlet, change nothing and fail nothing.
    node.scheduleEvents({type: 'wam-midi', time: 0, data: {bytes: [0xb0, 7, 1]}}, {type: 'wam-midi', time: 0, data: {bytes: [0x90, 60, 100]}});
    expect(frequency.snapshot.baseValue).toBe(3200);
  });

  it('has the parameters of the one context it is told to be', async () => {
    const boxed = parseModuleProject({...project({bindings: [], mappings: []}),
      contexts: [{id: 'root'}, {id: 'side', parentId: 'root', ownerModuleId: 'bus'}],
      modules: [...project().modules,
        {id: 'bus', contextId: 'root', plugin: {id: 'webmusic.audio-bus', version: '1.0.0'}, config: {gain: 1}},
        {id: 'level', contextId: 'side', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'level', min: 0, max: 1, value: 0.5}}]});
    const all = await createComponentWam(boxed, {onError: () => {}}).createInstance('host-group', new FakeAudioContext() as unknown as BaseAudioContext);
    const side = await createComponentWam(boxed, {context: 'side', onError: () => {}}).createInstance('host-group', new FakeAudioContext() as unknown as BaseAudioContext);
    plugins.push(all, side);
    expect(Object.keys(await all.audioNode.getParameterInfo())).toEqual(['cutoff', 'level']);
    // Only what that context publishes: listed, read, saved and written.
    expect(Object.keys(await side.audioNode.getParameterInfo())).toEqual(['level']);
    expect(await side.audioNode.getState()).toEqual({params: {level: 0.5}});
    await side.audioNode.setParameterValues({cutoff: {id: 'cutoff', value: 3200, normalized: false}, level: {id: 'level', value: 1, normalized: false}});
    expect(await side.audioNode.getParameterValues()).toEqual({level: {id: 'level', value: 1, normalized: false}});
    expect(side.audioNode.component.runtime.getModule('filter')!.params!.get('frequency')!.snapshot.baseValue).toBe(800);
    expect([all.descriptor.hasAudioInput, side.descriptor.hasAudioInput]).toEqual([true, false]);
  });
});
