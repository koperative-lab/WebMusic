// Parameter types (DEC-100): an integer, an enum, a switch and a trigger over
// the one numeric base value every parameter has.
import {afterEach, describe, expect, it} from 'vitest';
import {
  MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ParamHandle, ParamSurface, ParameterControl, ProjectPluginRegistry,
  assertParamDescriptor, bang, createStructurePlugins, floatMessage, intMessage, isWholeParameter, parseModuleProject, publishedParameterDescriptor, publishedParameterSpec,
  type Message, type ParamDescriptor, type ParamSnapshot, type ProjectFactoryRequest, type ProjectModuleInstance,
} from '../src/module';
import {FakeContext} from './processor-fakes';

const base: ParamDescriptor = {id: 'p', unit: 'value', range: {min: 0, max: 1}, defaultValue: 0};
const WAVES = ['sine', 'triangle', 'sawtooth', 'square'];
const wave = (): ParamDescriptor => ({id: 'wave', unit: 'choice', range: {min: 0, max: 3}, defaultValue: 2, type: 'enum', choices: WAVES});

describe('a parameter\'s type (DEC-100)', () => {
  it('holds a whole number for every type but number, and rounds what is written', () => {
    const steps = new ParamHandle({id: 'steps', unit: 'steps', range: {min: 1, max: 16}, defaultValue: 8, type: 'integer'});
    steps.setBaseValue(3.6);
    expect(steps.snapshot.baseValue).toBe(4);
    // The start value is rounded too, and a value past the range is refused as for any parameter.
    expect(new ParamHandle({id: 'steps', unit: 'steps', range: {min: 1, max: 16}, defaultValue: 8, type: 'integer'}, {baseValue: 2.4}).snapshot.baseValue).toBe(2);
    expect(() => steps.setBaseValue(16.6)).toThrow(RangeError);
    const shape = new ParamHandle(wave());
    shape.setBaseValue(0.4);
    expect(shape.snapshot.baseValue).toBe(0);
    expect(Object.isFrozen(shape.descriptor.choices)).toBe(true);
    const on = new ParamHandle({...base, type: 'boolean'});
    on.setBaseValue(0.7);
    expect(on.snapshot.baseValue).toBe(1);
    // A plain number is left as it is written.
    const plain = new ParamHandle(base);
    plain.setBaseValue(0.7);
    expect(plain.snapshot.baseValue).toBe(0.7);
    expect([isWholeParameter(base), isWholeParameter({type: 'number'}), isWholeParameter({type: 'integer'}), isWholeParameter({type: 'trigger'})]).toEqual([false, false, true, true]);
  });

  it('writes its backend the settled value, and says nothing of a write that settles where it was', () => {
    const applied: number[] = [];
    const heard: number[] = [];
    const handle = new ParamHandle(wave(), {apply: value => { applied.push(value); }});
    handle.subscribe(snapshot => heard.push(snapshot.baseValue));
    handle.setBaseValue(2.2);
    handle.setBaseValue(2.9);
    expect([applied, heard]).toEqual([[3], [3]]);
  });

  it('fires a trigger once and rests it at 0', () => {
    const applied: number[] = [];
    const heard: ParamSnapshot[] = [];
    const fire = new ParamHandle({...base, type: 'trigger'}, {apply: value => { applied.push(value); }, baseValue: 1});
    // It is not made already fired.
    expect(fire.snapshot.baseValue).toBe(0);
    fire.subscribe(snapshot => heard.push(snapshot));
    fire.setBaseValue(1);
    expect(applied).toEqual([1]);
    expect(heard.map(snapshot => snapshot.baseValue)).toEqual([1, 0]);
    expect(heard[1]!.baseRevision).toBe(heard[0]!.baseRevision + 1);
    expect(fire.snapshot.baseValue).toBe(0);
    // Writing 0 to a resting trigger is nothing, and it fires again afterwards.
    fire.setBaseValue(0);
    fire.setBaseValue(0.9);
    expect(applied).toEqual([1, 1]);
    // A listener that fires it again while it fires does not start a second firing.
    const again = new ParamHandle({...base, type: 'trigger'});
    let count = 0;
    again.subscribe(snapshot => { if (snapshot.baseValue === 1) { count++; again.setBaseValue(1); } });
    again.setBaseValue(1);
    expect([count, again.snapshot.baseValue]).toEqual([1, 0]);
  });

  it('says what a type asks of a descriptor', () => {
    expect(() => assertParamDescriptor(base)).not.toThrow();
    expect(() => assertParamDescriptor({...base, type: 'colour' as never})).toThrow('unknown type');
    expect(() => assertParamDescriptor({...base, choices: ['a']})).toThrow('not an enum');
    expect(() => assertParamDescriptor({...base, range: {min: 0.5, max: 4}, defaultValue: 1, type: 'integer'})).toThrow('whole ends');
    expect(() => assertParamDescriptor({...base, range: {min: 0, max: 4}, defaultValue: 1.5, type: 'integer'})).toThrow('whole default');
    expect(() => assertParamDescriptor({...base, type: 'boolean', modulation: 'audio-rate'})).toThrow('no modulation');
    expect(() => assertParamDescriptor({...base, type: 'integer', updateTiming: 'scheduled'})).toThrow('no scheduled automation');
    expect(() => assertParamDescriptor({...base, type: 'enum'})).toThrow('named choices');
    expect(() => assertParamDescriptor({...base, type: 'enum', choices: ['a', '']})).toThrow('named choices');
    expect(() => assertParamDescriptor({...base, type: 'enum', choices: ['a', 'b', 'c']})).toThrow('0–2');
    expect(() => assertParamDescriptor({...base, range: {min: 1, max: 2}, defaultValue: 1, type: 'boolean'})).toThrow('0–1');
    expect(() => assertParamDescriptor({...base, defaultValue: 1, type: 'trigger'})).toThrow('rests at 0');
    expect(() => assertParamDescriptor({...base, range: {min: 1, max: 2}, defaultValue: 1, type: 'boolean', scale: 'logarithmic'})).toThrow('no scale');
    // An integer may be logarithmic: harmonics, steps.
    expect(() => assertParamDescriptor({id: 'n', unit: 'harmonic', range: {min: 1, max: 64}, defaultValue: 1, type: 'integer', scale: 'logarithmic'})).not.toThrow();
    // What a handle refused before, it still refuses.
    expect(() => new ParamHandle({...base, id: ''})).toThrow(TypeError);
    expect(() => new ParamHandle({...base, step: 0})).toThrow(RangeError);
  });

  it('is published with its choices, whose count is its range', () => {
    const descriptor = publishedParameterDescriptor({name: 'wave', type: 'enum', choices: WAVES, value: 2});
    expect(descriptor).toMatchObject({id: 'wave', range: {min: 0, max: 3}, defaultValue: 2, type: 'enum', choices: WAVES});
    expect(publishedParameterSpec(descriptor)).toEqual({name: 'wave', unit: 'value', min: 0, max: 3, value: 2, type: 'enum', choices: WAVES});
    expect(publishedParameterDescriptor({name: 'on', type: 'boolean'})).toMatchObject({range: {min: 0, max: 1}, type: 'boolean'});
    expect(publishedParameterDescriptor({name: 'plain', type: 'number'}).type).toBeUndefined();
    expect(() => publishedParameterDescriptor({name: 'wave', type: 'enum', choices: WAVES, max: 2})).toThrow('0–3');
    expect(() => publishedParameterDescriptor({name: 'wave', type: 'enum'})).toThrow('named choices');
    expect(() => publishedParameterDescriptor({name: 'steps', type: 'integer', max: 2.5})).toThrow('whole ends');
    expect(() => publishedParameterDescriptor({name: 'x', choices: 'ab' as never})).toThrow(TypeError);
  });
});

describe('a control of a typed parameter (DEC-100)', () => {
  const made: {dispose(): void}[] = [];
  afterEach(() => { for (const item of made.splice(0).reverse()) item.dispose(); });
  const setup = () => {
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext})});
    const handles = [new ParamHandle(wave()), new ParamHandle({...base, id: 'on', type: 'boolean'}), new ParamHandle({...base, id: 'fire', type: 'trigger'}),
      new ParamHandle({id: 'steps', unit: 'steps', range: {min: 1, max: 4}, defaultValue: 2, type: 'integer'}),
      new ParamHandle({id: 'level', unit: 'gain', range: {min: 0, max: 2}, defaultValue: 0.5})];
    const registration = context.registry.register({id: 'synth', params: new ParamSurface(handles)});
    made.push({dispose: () => { registration.release(); for (const handle of handles) handle.dispose(); }});
    const control = (parameter: string, kind?: string) => {
      const module = new ParameterControl({id: `${parameter}-${kind}`, module: 'synth', parameter, ...(kind ? {control: kind as never} : {}), context});
      made.push(module);
      const sent: Message[] = [];
      module.outputs.value.subscribe(value => sent.push(value));
      return {module, sent, interact: (value: Message) => module.capabilities.get(MODULE_CONTROL)!.interact(value), state: () => module.snapshot() as Record<string, unknown>};
    };
    const value = (id: string) => handles.find(handle => handle.descriptor.id === id)!.snapshot.baseValue;
    return {control, value, handles};
  };

  it('offers every kind of control, and refuses one there is not', () => {
    const {control} = setup();
    for (const kind of ['number', 'slider', 'dial', 'toggle', 'menu', 'tab', 'list', 'button']) expect(control('wave', kind).module.kind).toBe(kind);
    expect(() => new ParameterControl({control: 'knob' as never})).toThrow('toggle, menu, tab, list or button');
  });

  it('lists an enum\'s choices for a menu, and takes an index', () => {
    const {control, value} = setup();
    const menu = control('wave', 'menu');
    expect(menu.state()).toMatchObject({value: 2, min: 0, max: 3, float: false, step: 1, type: 'enum', choices: WAVES, items: WAVES, index: 2});
    menu.interact(intMessage(1));
    expect([value('wave'), menu.state().index]).toEqual([1, 1]);
    // An integer of a small range lists its values, and its index counts from its lowest.
    const tabs = control('steps', 'tab');
    expect(tabs.state()).toMatchObject({items: ['1', '2', '3', '4'], index: 1, type: 'integer'});
    tabs.interact(intMessage(3));
    expect(value('steps')).toBe(4);
    // A list (DEC-111) is the third view of the same choices, and takes the same index.
    const list = control('wave', 'list');
    expect(list.state()).toMatchObject({items: WAVES, index: 1});
    list.interact(intMessage(3));
    expect(value('wave')).toBe(3);
    // A plain number has no list.
    expect(control('level', 'menu').state()).toMatchObject({items: [], index: 0, float: true});
  });

  it('switches a boolean, and any parameter between the ends of its range', () => {
    const {control, value} = setup();
    const toggle = control('on', 'toggle');
    expect(toggle.state()).toMatchObject({on: false, type: 'boolean'});
    toggle.interact(intMessage(1));
    expect([value('on'), toggle.state().on, (toggle.sent.at(-1)!.atoms[0] as {value: number}).value]).toEqual([1, true, 1]);
    const level = control('level', 'toggle');
    level.interact(intMessage(1));
    expect([value('level'), level.state().on]).toEqual([2, true]);
    level.interact(intMessage(0));
    expect([value('level'), level.state().on]).toEqual([0, false]);
  });

  it('fires a trigger from a bang, which a button counts', () => {
    const {control, value, handles} = setup();
    const button = control('fire', 'button');
    const fired: number[] = [];
    handles[2]!.subscribe(snapshot => fired.push(snapshot.baseValue));
    button.interact(bang());
    expect([fired, value('fire'), button.state().flashes]).toEqual([[1, 0], 0, 1]);
    // Its outlet says it fired, then that it rests.
    expect(button.sent.map(sent => (sent.atoms[0] as {value: number}).value)).toEqual([1, 0]);
    // Fired from elsewhere, the button still counts it; a bang to any other parameter sends its value.
    handles[2]!.setBaseValue(1);
    expect(button.state().flashes).toBe(2);
    const dial = control('level');
    dial.interact(bang());
    expect(dial.sent.map(sent => (sent.atoms[0] as {value: number}).value)).toEqual([0.5]);
    dial.interact(floatMessage(1.25));
    expect(value('level')).toBe(1.25);
  });
});

describe('typed parameters in a project', () => {
  it('does not fire a trigger by opening a project, and saves it at rest', async () => {
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createStructurePlugins()) plugins.register(plugin);
    const applied: number[] = [];
    plugins.register({id: 'drum', version: '1', create: (request: ProjectFactoryRequest): ProjectModuleInstance => {
      const params = new ParamSurface([new ParamHandle({...base, id: 'hit', type: 'trigger'}, {apply: value => { applied.push(value); }}), new ParamHandle(wave())]);
      return {module: {id: request.record.id, params}, dispose: () => { for (const param of params) param.dispose(); }};
    }});
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext}), plugins});
    try {
      await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'typed', contexts: [{id: 'root'}],
        modules: [{id: 'drum', contextId: 'root', plugin: {id: 'drum', version: '1'}, config: {}, params: {hit: 1, wave: 3}}]}));
      expect(applied).toEqual([]);
      expect(runtime.getModule('drum')!.params!.get('wave')!.snapshot.baseValue).toBe(3);
      // Caught while it fires, a trigger is still saved at rest.
      let during: Record<string, number> | undefined;
      const hit = runtime.getModule('drum')!.params!.get('hit')!;
      const stop = hit.subscribe(snapshot => { if (snapshot.baseValue === 1) during = {...runtime.exportProject().modules[0]!.params}; });
      hit.setBaseValue(1);
      stop();
      expect([applied, during]).toEqual([[1], {hit: 0, wave: 3}]);
    } finally { runtime.dispose(); }
  });
});
