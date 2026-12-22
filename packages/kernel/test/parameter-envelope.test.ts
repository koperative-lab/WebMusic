import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  ENVELOPE_STAGES, MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ParamHandle, ParamSurface, ParameterEnvelope,
  ProjectPluginRegistry, checkModuleConformance, createStructurePlugins, parseMessage, parseModuleProject,
  type Message, type ModuleHandle, type ProjectFactoryRequest, type ProjectModuleInstance,
} from '../src/module';
import {FakeContext} from './processor-fakes';

const audio = () => new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext});
const seconds = (id: string, value: number, max: number) => new ParamHandle({id, label: id[0]!.toUpperCase() + id.slice(1), unit: 'seconds', range: {min: 0.001, max}, defaultValue: value, scale: 'logarithmic'});
const stages = () => [seconds('attack', 0.01, 4), seconds('decay', 0.6, 6), new ParamHandle({id: 'sustain', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0.7}), seconds('release', 0.5, 8)];

const disposables: {dispose(): void}[] = [];
afterEach(() => { for (const item of disposables.splice(0)) item.dispose(); });

function scope(handles: ParamHandle[] = stages(), id = 'synth') {
  const context = new ModuleContext({id: 'root', audio: audio()});
  const synth: ModuleHandle = {id, params: new ParamSurface(handles)};
  const lease = context.registry.register(synth);
  disposables.push({dispose: () => { lease.release(); for (const handle of handles) handle.dispose(); }});
  const make = (options: ConstructorParameters<typeof ParameterEnvelope>[0] = {}) => {
    const control = new ParameterEnvelope({module: id, context, ...options});
    disposables.push(control);
    return control;
  };
  const value = (name: string) => handles.find(handle => handle.descriptor.id === name)!.snapshot.baseValue;
  return {context, handles, make, value, lease};
}
const lists = (control: ParameterEnvelope) => {
  const sent: number[][] = [];
  control.outputs.value.subscribe((value: Message) => sent.push(value.atoms.map(atom => atom.value as number)));
  return sent;
};

describe('ParameterEnvelope (DEC-104)', () => {
  it('shows the four parameters of a module beside it, each with its own range, unit, scale and label', () => {
    const {make} = scope();
    const control = make();
    expect([ParameterEnvelope.type, control.kind, ENVELOPE_STAGES]).toEqual(['webmusic.parameter-envelope', 'envelope', ['attack', 'decay', 'sustain', 'release']]);
    expect(control.envelope).toEqual({attack: 0.01, decay: 0.6, sustain: 0.7, release: 0.5});
    expect(control.snapshot()).toEqual({
      attack: 0.01, decay: 0.6, sustain: 0.7, release: 0.5, disabled: false,
      stages: {
        attack: {value: 0.01, min: 0.001, max: 4, unit: 'seconds', scale: 'logarithmic', label: 'Attack'}, decay: {value: 0.6, min: 0.001, max: 6, unit: 'seconds', scale: 'logarithmic', label: 'Decay'},
        sustain: {value: 0.7, min: 0, max: 1, unit: 'ratio', scale: 'linear', label: 'sustain'}, release: {value: 0.5, min: 0.001, max: 8, unit: 'seconds', scale: 'logarithmic', label: 'Release'},
      },
      target: {module: 'synth', attack: 'attack', decay: 'decay', sustain: 'sustain', release: 'release'},
    });
    // Its options are the target alone: the values are the parameters' own.
    expect(control.exportOptions()).toEqual({module: 'synth'});
  });

  it('passes module conformance', async () => {
    const report = await checkModuleConformance(() => {
      const context = new ModuleContext({id: 'root', audio: audio()});
      const module = new ParameterEnvelope({id: 'm', module: 'synth', context});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'm'});
    expect(report.failures).toEqual([]);
  });

  it('sets the stages it is given as one write, inside each parameter\'s range, and sends the envelope once', () => {
    const {make, value} = scope();
    const control = make(), sent = lists(control), drawn = vi.fn();
    control.capabilities.get(MODULE_CONTROL)!.subscribe(drawn);
    drawn.mockClear();
    expect(control.set({attack: 0.2, decay: 99, sustain: -1, release: 1.5})).toBe(true);
    expect([value('attack'), value('decay'), value('sustain'), value('release')]).toEqual([0.2, 6, 0, 1.5]);
    expect(sent).toEqual([[0.2, 6, 0, 1.5]]);
    // One stage leaves the others where they are; silent, it says nothing.
    control.set({sustain: 0.4});
    control.set({attack: 1}, {silent: true});
    expect(sent).toEqual([[0.2, 6, 0, 1.5], [0.2, 6, 0.4, 1.5]]);
    expect(control.envelope).toEqual({attack: 1, decay: 6, sustain: 0.4, release: 1.5});
    // Nothing that is no number is written.
    expect(control.set({attack: Number.NaN})).toBe(false);
    expect(value('attack')).toBe(1);
  });

  it('takes a list, a stage by its name, set and bang at its input and from a presenter', () => {
    const {make, value} = scope();
    const control = make(), sent = lists(control);
    const shown = control.capabilities.get(MODULE_CONTROL)!;
    shown.interact(parseMessage('0.05 0.3 0.5 2'));
    expect(control.envelope).toEqual({attack: 0.05, decay: 0.3, sustain: 0.5, release: 2});
    control.inputs.value.receive(parseMessage('sustain 0.25'));
    control.inputs.value.receive(parseMessage('0.1 0.2'));
    expect([value('attack'), value('decay'), value('sustain'), value('release')]).toEqual([0.1, 0.2, 0.25, 2]);
    expect(sent).toHaveLength(3);
    control.inputs.value.receive(parseMessage('set 0.5 0.5 0.5 0.5'));
    control.inputs.value.receive(parseMessage('set release 3'));
    expect(sent).toHaveLength(3);
    expect(control.envelope).toEqual({attack: 0.5, decay: 0.5, sustain: 0.5, release: 3});
    control.inputs.value.receive(parseMessage('bang'));
    expect(sent.at(-1)).toEqual([0.5, 0.5, 0.5, 3]);
    control.inputs.value.receive(parseMessage('hello'));
    expect(sent).toHaveLength(4);
  });

  it('follows a write made anywhere else, and is disabled while any of the four is not there', () => {
    const {make, handles, lease} = scope();
    const control = make(), sent = lists(control), drawn = vi.fn();
    control.capabilities.get(MODULE_CONTROL)!.subscribe(drawn);
    drawn.mockClear();
    handles[1]!.setBaseValue(1.25);
    expect(drawn).toHaveBeenCalled();
    expect(sent).toEqual([[0.01, 1.25, 0.7, 0.5]]);
    expect((control.snapshot() as {decay: number}).decay).toBe(1.25);
    // The target leaves: nothing to show, nothing to set.
    lease.release();
    expect(control.snapshot()).toMatchObject({attack: 0, sustain: 0, disabled: true});
    expect(control.envelope).toBeUndefined();
    expect(control.set({attack: 0.3})).toBe(false);
    // A module with three of the four is no envelope.
    const partial = scope(stages().slice(0, 3), 'partial');
    expect(partial.make().snapshot()).toMatchObject({disabled: true, target: {module: 'partial'}});
    control.dispose();
    handles[0]!.setBaseValue(2);
    expect(sent).toHaveLength(1);
  });

  it('names other parameters for its stages, and is restored from a project by its type', () => {
    const named = [seconds('ampAttack', 0.02, 4), seconds('ampDecay', 0.4, 6), new ParamHandle({id: 'ampSustain', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0.6}), seconds('ampRelease', 0.3, 8)];
    const {make, context} = scope(named);
    const options = {attack: 'ampAttack', decay: 'ampDecay', sustain: 'ampSustain', release: 'ampRelease'};
    const control = make(options);
    expect(control.envelope).toEqual({attack: 0.02, decay: 0.4, sustain: 0.6, release: 0.3});
    expect(control.exportOptions()).toEqual({module: 'synth', ...options});
    expect(() => new ParameterEnvelope({attack: 3 as never})).toThrow('attack is an ID');
    // No target named: disabled, with nothing followed.
    expect(new ParameterEnvelope({context}).snapshot()).toMatchObject({disabled: true, target: {module: ''}});
  });

  it('restores from a project bound to its target\'s saved values, and saves none of its own', async () => {
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createStructurePlugins()) plugins.register(plugin);
    plugins.register({id: 'voice', version: '1', create: (request: ProjectFactoryRequest): ProjectModuleInstance => {
      const params = new ParamSurface(stages());
      return {module: {id: request.record.id, params}, dispose: () => { for (const param of params) param.dispose(); }};
    }});
    const runtime = new ModuleProjectRuntime({audio: audio(), plugins});
    disposables.push(runtime);
    // The control comes first in the document, so it is made before its target.
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}], modules: [
      {id: 'shape', contextId: 'root', plugin: {id: ParameterEnvelope.type, version: '1.0.0'}, config: {module: 'synth'}},
      {id: 'synth', contextId: 'root', plugin: {id: 'voice', version: '1'}, config: {}, params: {attack: 0.25, sustain: 0.3}},
    ]}));
    const shown = runtime.getModule('shape')!.capabilities!.get(MODULE_CONTROL)!;
    expect(shown.kind).toBe('envelope');
    expect(shown.snapshot()).toMatchObject({attack: 0.25, decay: 0.6, sustain: 0.3, release: 0.5, disabled: false});
    shown.interact(parseMessage('release 2'));
    const saved = runtime.exportProject();
    expect(saved.modules.find(module => module.id === 'synth')!.params).toMatchObject({attack: 0.25, release: 2});
    expect(saved.modules.find(module => module.id === 'shape')).toMatchObject({config: {module: 'synth'}, params: {}});
  });
});
