import {afterEach, describe, expect, it} from 'vitest';
import {
  MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ParamHandle, ParamSurface, ParameterControl, PresetModule,
  ProjectPluginRegistry, checkModuleConformance, createStructurePlugins, floatMessage, intMessage, parseMessage, parseModuleProject,
  type Message, type ModuleHandle, type ProjectFactoryRequest, type ProjectModuleInstance,
} from '../src/module';
import {FakeContext} from './processor-fakes';

const audio = () => new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext});
const cutoff = () => new ParamHandle({id: 'cutoff', label: 'Cutoff', unit: 'Hz', range: {min: 20, max: 20000}, displayRange: {min: 40, max: 18000},
  defaultValue: 2400, scale: 'logarithmic', step: 1, modulation: 'control-rate'});
const attack = () => new ParamHandle({id: 'attack', unit: 's', range: {min: 0, max: 2}, defaultValue: 0.01});
const collect = (control: ParameterControl) => {
  const sent: Message[] = [];
  control.outputs.value.subscribe(value => sent.push(value));
  return sent;
};
const numbers = (sent: readonly Message[]) => sent.map(value => (value.atoms[0] as {value: number}).value);

const disposables: {dispose(): void}[] = [];
afterEach(() => { for (const item of disposables.splice(0)) item.dispose(); });

function scope(handles: ParamHandle[] = [cutoff(), attack()]) {
  const context = new ModuleContext({id: 'root', audio: audio()});
  const synth: ModuleHandle = {id: 'synth', params: new ParamSurface(handles)};
  const lease = context.registry.register(synth);
  disposables.push({dispose: () => { lease.release(); for (const handle of handles) handle.dispose(); }});
  const make = (options: ConstructorParameters<typeof ParameterControl>[0] = {}) => {
    const control = new ParameterControl({module: 'synth', parameter: 'cutoff', context, ...options});
    disposables.push(control);
    return control;
  };
  return {context, synth, handles, make};
}

describe('ParameterControl (DEC-100)', () => {
  it('shows its target with the parameter\'s own range, unit, scale and label', () => {
    const {make, handles} = scope();
    const control = make();
    expect(control.kind).toBe('dial');
    expect(control.handle).toBe(handles[0]);
    expect(control.value).toBe(2400);
    expect(control.snapshot()).toEqual({value: 2400, min: 40, max: 18000, float: true, label: 'Cutoff', unit: 'Hz', scale: 'logarithmic', step: 1,
      // What a switch, a menu and a button would draw of a plain number (DEC-100).
      on: false, items: [], index: 0, flashes: 0,
      disabled: false, target: {module: 'synth', parameter: 'cutoff'}});
    // A parameter without a display range, a label or a scale uses its legal range and its ID.
    expect(make({parameter: 'attack', control: 'slider'}).snapshot()).toMatchObject({value: 0.01, min: 0, max: 2, float: true, label: 'attack', unit: 's',
      scale: 'linear', disabled: false, target: {module: 'synth', parameter: 'attack'}});
  });

  it('reads and switches a gain using its display range, never the native float limits', () => {
    const gain = new ParamHandle({id: 'gain', unit: 'linear-gain', range: {min: -3.4e38, max: 3.4e38},
      displayRange: {min: 0, max: 2}, defaultValue: 0.5});
    const control = scope([gain]).make({parameter: 'gain', control: 'toggle'});
    expect(control.snapshot()).toMatchObject({on: false});
    control.inputs.value.receive(intMessage(1));
    expect(control.snapshot()).toMatchObject({value: 2, on: true});
    control.inputs.value.receive(intMessage(0));
    expect(control.snapshot()).toMatchObject({value: 0, on: false});
  });

  it('writes the parameter, moved into its legal range, and sends each committed value', () => {
    const {make, handles} = scope();
    const control = make(), sent = collect(control);
    expect(control.set(1200)).toBe(true);
    expect(handles[0]!.snapshot.baseValue).toBe(1200);
    control.set(5);
    expect(handles[0]!.snapshot.baseValue).toBe(20);
    // The snapshot widens to hold a value outside the display range.
    expect((control.snapshot() as {min: number}).min).toBe(20);
    control.inputs.value.receive(floatMessage(880, 3));
    control.inputs.value.receive(parseMessage('set 440'));
    control.inputs.value.receive(parseMessage('bang'));
    expect(handles[0]!.snapshot.baseValue).toBe(440);
    expect(numbers(sent)).toEqual([1200, 20, 880, 440]);
    expect(sent[2]!.time).toBe(3);
    expect(control.set(Number.NaN)).toBe(false);
  });

  it('follows a write made elsewhere, and a second control of the same parameter', () => {
    const {make, handles} = scope();
    const dial = make(), slider = make({id: 'slider', control: 'slider'});
    const sent = collect(dial);
    let redraws = 0;
    const control = slider.capabilities.get(MODULE_CONTROL)!;
    expect(control.kind).toBe('slider');
    control.subscribe(() => { redraws++; });
    handles[0]!.setBaseValue(3000);
    expect(numbers(sent)).toEqual([3000]);
    expect((control.snapshot() as {value: number}).value).toBe(3000);
    expect(redraws).toBe(1);
    control.interact(intMessage(500));
    expect(dial.value).toBe(500);
    expect(numbers(sent)).toEqual([3000, 500]);
  });

  it('binds a target that appears later and is disabled until then', () => {
    const context = new ModuleContext({id: 'root', audio: audio()});
    const control = new ParameterControl({module: 'late', parameter: 'cutoff', context});
    disposables.push(control);
    let changes = 0;
    control.watch(() => { changes++; });
    expect(control.handle).toBeUndefined();
    expect(control.snapshot()).toMatchObject({disabled: true, label: 'cutoff', target: {module: 'late', parameter: 'cutoff'}});
    expect(control.set(100)).toBe(false);
    // A module that publishes its parameters only after preparing.
    let params: ParamSurface | undefined;
    const listeners = new Set<() => void>();
    const late: ModuleHandle = {id: 'late', get params() { return params; }, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }};
    const lease = context.registry.register(late);
    expect(control.handle).toBeUndefined();
    const handle = cutoff();
    params = new ParamSurface([handle]);
    for (const listener of [...listeners]) listener();
    expect(control.handle).toBe(handle);
    expect(changes).toBe(1);
    expect(control.set(100)).toBe(true);
    // A disposed parameter and a module that leaves both unbind it.
    handle.dispose();
    expect(control.handle).toBeUndefined();
    params = new ParamSurface([cutoff()]);
    for (const listener of [...listeners]) listener();
    expect(control.value).toBe(2400);
    lease.release();
    expect(control.handle).toBeUndefined();
    expect(listeners.size).toBe(0);
  });

  it('binds on activation a target that published its parameters without telling', () => {
    const context = new ModuleContext({id: 'root', audio: audio()});
    const control = new ParameterControl({module: 'quiet', parameter: 'cutoff', context});
    disposables.push(control);
    const published: {params?: ParamSurface} = {};
    context.registry.register({id: 'quiet', get params() { return published.params; }});
    published.params = new ParamSurface([cutoff()]);
    expect(control.handle).toBeUndefined();
    control.activate();
    expect(control.value).toBe(2400);
  });

  it('saves its target and control, never a value', () => {
    const {make} = scope();
    const control = make({control: 'number'});
    control.set(999);
    expect(control.exportOptions()).toEqual({module: 'synth', parameter: 'cutoff', control: 'number'});
    expect(new ParameterControl().exportOptions()).toEqual({control: 'dial'});
    expect(() => new ParameterControl({control: 'knob' as never})).toThrow(TypeError);
    expect(() => new ParameterControl({module: 3 as never})).toThrow(TypeError);
  });

  it('releases every subscription on dispose and leaves the parameter alone', () => {
    const {make, handles} = scope();
    const control = make(), sent = collect(control);
    control.dispose(); control.dispose();
    handles[0]!.setBaseValue(100);
    expect(sent).toEqual([]);
    expect(handles[0]!.snapshot.disposed).toBe(false);
    expect(control.handle).toBeUndefined();
  });

  it('passes module conformance', async () => {
    const report = await checkModuleConformance(() => {
      const context = new ModuleContext({id: 'root', audio: audio()});
      const module = new ParameterControl({id: 'm', module: 'synth', parameter: 'cutoff', context});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'm'});
    expect(report.failures).toEqual([]);
  });

  it('is not stored by a preset as a value of its own', () => {
    const {context, make, handles} = scope();
    make();
    const preset = new PresetModule({context});
    disposables.push(preset);
    preset.store(1);
    expect(preset.bank.recall(1)).toEqual({'synth.cutoff': 2400, 'synth.attack': 0.01});
    handles[0]!.setBaseValue(100);
    preset.recall(1);
    expect(handles[0]!.snapshot.baseValue).toBe(2400);
  });
});

describe('ParameterControl in a project', () => {
  const runtimes: ModuleProjectRuntime[] = [];
  afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });
  function setup() {
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createStructurePlugins()) plugins.register(plugin);
    plugins.register({id: 'voice', version: '1', create: (request: ProjectFactoryRequest): ProjectModuleInstance => {
      const params = new ParamSurface([cutoff(), attack()]);
      return {module: {id: request.record.id, params}, dispose: () => { for (const param of params) param.dispose(); }};
    }});
    // As an effect is: registered at once, its parameters there only once it is prepared, and it never says so.
    plugins.register({id: 'slow-voice', version: '1', create: (request: ProjectFactoryRequest): ProjectModuleInstance => {
      let params: ParamSurface | undefined;
      return {module: {id: request.record.id, get params() { return params; }, prepare: async () => { await Promise.resolve(); params = new ParamSurface([cutoff(), attack()]); }},
        dispose: () => { for (const param of params ?? []) param.dispose(); }};
    }});
    const runtime = new ModuleProjectRuntime({audio: audio(), plugins});
    runtimes.push(runtime);
    return runtime;
  }
  // The control comes first in the document, so it is made before its target.
  const document = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}], modules: [
    {id: 'knob', contextId: 'root', plugin: {id: ParameterControl.type, version: '1.0.0'}, config: {module: 'synth', parameter: 'attack', control: 'slider'}},
    {id: 'synth', contextId: 'root', plugin: {id: 'voice', version: '1'}, config: {}, params: {attack: 0.25}},
  ]});

  it('restores bound to the parameter\'s saved value and saves none of its own', async () => {
    const runtime = setup();
    await runtime.restore(document());
    const knob = runtime.getModule('knob')!.capabilities!.get(MODULE_CONTROL)!;
    expect(knob.kind).toBe('slider');
    expect(knob.snapshot()).toMatchObject({value: 0.25, min: 0, max: 2, disabled: false});
    knob.interact(floatMessage(1.5));
    const saved = runtime.exportProject();
    expect(saved.modules.find(module => module.id === 'knob')!.config).toEqual({module: 'synth', parameter: 'attack', control: 'slider'});
    expect(saved.modules.find(module => module.id === 'knob')!.params).toEqual({});
    expect(saved.modules.find(module => module.id === 'synth')!.params).toEqual({cutoff: 2400, attack: 1.5});
    await runtime.restore(parseModuleProject(JSON.parse(JSON.stringify(saved))));
    expect(runtime.getModule('knob')!.capabilities!.get(MODULE_CONTROL)!.snapshot()).toMatchObject({value: 1.5});
  });

  it('is disabled over a target that is not in the project', async () => {
    const runtime = setup();
    const project = document();
    await runtime.restore(parseModuleProject({...project, modules: [project.modules[0]!]}));
    expect(runtime.snapshot().modules[0]!.status).toBe('ready');
    expect(runtime.getModule('knob')!.capabilities!.get(MODULE_CONTROL)!.snapshot()).toMatchObject({disabled: true});
  });

  it('binds a target the runtime adds while it runs, and lets go when that module is removed', async () => {
    const runtime = setup();
    const project = document();
    await runtime.restore(parseModuleProject({...project, modules: [project.modules[0]!]}));
    const knob = () => runtime.getModule('knob')!.capabilities!.get(MODULE_CONTROL)!.snapshot();
    expect(knob()).toMatchObject({disabled: true});
    await runtime.addModule(project.modules[1]!);
    expect(knob()).toMatchObject({value: 0.25, disabled: false});
    runtime.removeModule('synth');
    expect(knob()).toMatchObject({disabled: true});
    // Added again, it is another module and another parameter: the control shows that one.
    await runtime.addModule({...project.modules[1]!, params: {attack: 1}});
    expect(knob()).toMatchObject({value: 1, disabled: false});
    // A module whose parameters are there only once it is prepared is bound as well.
    runtime.removeModule('synth');
    await runtime.addModule({...project.modules[1]!, plugin: {id: 'slow-voice', version: '1'}, params: {attack: 0.5}});
    expect(knob()).toMatchObject({value: 0.5, disabled: false});
  });
});
