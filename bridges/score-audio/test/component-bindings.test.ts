// @vitest-environment jsdom
// Bindings and typed parameters in a mounted component (DEC-100, PARAM-A10):
// what drives a parameter is project data the runtime applies, with no
// editor on the page.
import {afterEach, describe, expect, it} from 'vitest';
import {ModuleAudioEnvironment, ParameterControl, PublishedParameter, parseModuleProject} from '@webmusic/kernel/module';
import {controlKindOf, mountComponent, type ComponentHandle} from '../src/component';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });

const WAVES = ['sine', 'triangle', 'sawtooth', 'square'];
const project = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'bound-filter', contexts: [{id: 'root'}],
  modules: [
    {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200}}},
    {id: 'amount', contextId: 'root', label: 'amount', plugin: {id: 'webmusic.number', version: '1.0.0'}, config: {control: 'slider', min: 0, max: 127}},
    {id: 'depth', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'depth'}},
    {id: 'wave', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'wave', type: 'enum', choices: WAVES, value: 1}},
    {id: 'bright', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'bright', type: 'boolean'}},
    {id: 'shape', contextId: 'root', plugin: {id: ParameterControl.type, version: '1.0.0'}, config: {module: 'wave', parameter: 'wave', control: 'menu'}},
    {id: 'switch', contextId: 'root', plugin: {id: ParameterControl.type, version: '1.0.0'}, config: {module: 'bright', parameter: 'bright', control: 'toggle'}},
  ],
  bindings: [
    // A parameter the component publishes sweeps the filter between two frequencies.
    {id: 'sweep', source: {kind: 'parameter', moduleId: 'depth', param: 'depth'}, target: {moduleId: 'filter', param: 'frequency'}, min: 400, max: 1600},
    // The slider's own output sets the resonance, with no cord.
    {id: 'q', source: {kind: 'message', moduleId: 'amount', port: 'value'}, target: {moduleId: 'filter', param: 'Q'}, inMin: 0, inMax: 127, min: 1, max: 9},
    // A key flips the switch; a controller picks the wave; an expression follows the switch.
    {id: 'key', source: {kind: 'key', key: 'b'}, target: {moduleId: 'bright', param: 'bright'}},
    {id: 'wheel', source: {kind: 'cc', controller: 1}, target: {moduleId: 'wave', param: 'wave'}},
    {id: 'open', source: {kind: 'expression', expression: '$f1 > 0 ? 0.75 : 0.25', inputs: [{kind: 'parameter', moduleId: 'bright', param: 'bright'}]}, target: {moduleId: 'depth', param: 'depth'}},
  ],
  layout: {modules: [], presentation: [{moduleId: 'amount', x: 0, y: 0}, {moduleId: 'shape', x: 0, y: 32}, {moduleId: 'switch', x: 128, y: 32}]}});

describe('bindings in a mounted component (DEC-100, PARAM-A10)', () => {
  const mount = async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const errors: unknown[] = [];
    const handle = mountComponent(host, project(), {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: error => errors.push(error)});
    handles.push(handle);
    await handle.ready;
    const value = (module: string, parameter: string) => handle.runtime.getModule(module)!.params!.get(parameter)!.snapshot.baseValue;
    return {host, handle, errors, value};
  };

  it('applies every binding of the project from the start', async () => {
    const {handle, errors, value} = await mount();
    expect(errors).toEqual([]);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    expect(handle.runtime.bindingStates().map(state => [state.id, state.status])).toEqual([['sweep', 'bound'], ['q', 'bound'], ['key', 'bound'], ['wheel', 'bound'], ['open', 'bound']]);
    // The switch is off: the expression set the depth, and the depth swept the filter.
    expect(value('depth', 'depth')).toBe(0.25);
    expect(value('filter', 'frequency')).toBe(700);
  });

  it('follows a key pressed inside it, a device event its host hands over, a control and the page', async () => {
    const {host, handle, value} = await mount();
    const root = host.querySelector('.wmc')!;
    // A key: the switch flips, the expression follows it, the sweep follows that.
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'B', bubbles: true}));
    expect([value('bright', 'bright'), value('depth', 'depth')]).toEqual([1, 0.75]);
    expect(value('filter', 'frequency')).toBe(1300);
    // Its release sets nothing, a held key repeats nothing, and a shortcut is not a key of the component.
    root.dispatchEvent(new KeyboardEvent('keyup', {key: 'b', bubbles: true}));
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'b', bubbles: true, repeat: true}));
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'b', bubbles: true, ctrlKey: true}));
    expect(value('bright', 'bright')).toBe(1);
    // A controller: whoever has the device hands its events to the runtime.
    expect(handle.runtime.control({kind: 'cc', controller: 1, value: 127, channel: 0})).toBe(true);
    expect(value('wave', 'wave')).toBe(3);
    // The slider shown in the component, through its own output.
    const slider = host.querySelector<HTMLElement>('.wmc__item [role="slider"]')!;
    slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true, cancelable: true}));
    expect(value('filter', 'Q')).toBe(9);
    // The page turns a published parameter; the binding from it holds as any other does.
    handle.params.get('depth')!.setBaseValue(1);
    expect(value('filter', 'frequency')).toBe(1600);
    // Saved with the project.
    expect((await handle.save()).bindings).toHaveLength(5);
  });

  it('does not take a key typed into a field of the component', async () => {
    const {host, value} = await mount();
    const field = document.createElement('input');
    host.querySelector('.wmc')!.append(field);
    field.dispatchEvent(new KeyboardEvent('keydown', {key: 'b', bubbles: true}));
    expect(value('bright', 'bright')).toBe(0);
  });

  it('draws a typed parameter with the control its options name', async () => {
    const {host, value} = await mount();
    const records = project().modules;
    expect([controlKindOf(records[5]!), controlKindOf(records[6]!)]).toEqual(['menu', 'toggle']);
    expect(controlKindOf({plugin: {id: ParameterControl.type}, config: {control: 'button'}})).toBe('button');
    expect(controlKindOf({plugin: {id: ParameterControl.type}, config: {control: 'wheel'}})).toBe('dial');
    const items = [...host.querySelectorAll<HTMLElement>('.wmc__item')];
    // The menu shows the enum's present choice, by name.
    expect(items[1]!.textContent).toContain('triangle');
    // The switch writes the boolean.
    const toggle = items[2]!.querySelector<HTMLElement>('button')!;
    toggle.click();
    expect(value('bright', 'bright')).toBe(1);
    toggle.click();
    expect(value('bright', 'bright')).toBe(0);
  });
});
