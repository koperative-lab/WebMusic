// @vitest-environment jsdom
import {afterEach, describe, expect, it} from 'vitest';
import {MODULE_CONTROL, ModuleAudioEnvironment, ParameterControl, floatMessage, parseModuleProject} from '@webmusic/kernel/module';
import {controlKindOf, controlSize, mountComponent, type ComponentHandle} from '../src/component';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });

const control = (id: string, parameter: string, kind: string) =>
  ({id, contextId: 'root', plugin: {id: ParameterControl.type, version: '1.0.0'}, config: {module: 'filter', parameter, control: kind}});
// The controls come before their target, as a control made first would in an editor.
const project = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'parameter-controls', contexts: [{id: 'root'}],
  modules: [control('cutoff', 'frequency', 'dial'), control('q', 'Q', 'slider'), control('absent', 'nothing', 'number'),
    {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200}}}],
  layout: {modules: [], presentation: [{moduleId: 'cutoff', x: 0, y: 0}, {moduleId: 'q', x: 48, y: 0}, {moduleId: 'absent', x: 176, y: 0}]}});

const key = (element: Element, name: string) => element.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));

describe('controls of a parameter in a component (DEC-100)', () => {
  it('names the control of a record from its options, a dial by default', () => {
    const record = project().modules;
    expect(record.slice(0, 3).map(controlKindOf)).toEqual(['dial', 'slider', 'number']);
    expect(controlKindOf({plugin: {id: ParameterControl.type}, config: {module: 'filter', parameter: 'frequency'}})).toBe('dial');
    expect(controlSize('dial')).toEqual({width: 48, height: 64});
  });

  it('draws each control over its parameter and writes it, and disables one whose target is not there', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountComponent(host, project(), {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: () => {}});
    handles.push(handle);
    await handle.ready;
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    const frequency = handle.runtime.getModule('filter')!.params!.get('frequency')!;
    const state = () => handle.runtime.getModule('cutoff')!.capabilities!.get(MODULE_CONTROL)!.snapshot() as Record<string, unknown>;
    const range = frequency.descriptor.displayRange ?? frequency.descriptor.range;
    expect(state()).toMatchObject({value: 1200, min: range.min, max: range.max, unit: frequency.descriptor.unit, disabled: false});

    const items = [...host.querySelectorAll<HTMLElement>('.wmc__item')];
    expect(items.map(item => item.dataset.kind)).toEqual(['control', 'control', 'control']);
    const knob = items[0]!.querySelector<HTMLElement>('.wui-knob')!;
    const readout = items[0]!.querySelector('.wui-control__readout')!;
    expect(knob.getAttribute('aria-disabled')).not.toBe('true');
    // The knob's far end is the parameter's own display maximum.
    key(knob, 'End');
    expect(frequency.snapshot.baseValue).toBe(range.max);
    // A write made elsewhere is drawn without a cord back.
    frequency.setBaseValue(range.min);
    expect(Number(knob.getAttribute('aria-valuenow'))).toBe(0);
    expect(readout.textContent).not.toBe('');
    handle.runtime.getModule('q')!.capabilities!.get(MODULE_CONTROL)!.interact(floatMessage(2));
    expect(handle.runtime.getModule('filter')!.params!.get('Q')!.snapshot.baseValue).toBe(2);

    // No such parameter: the number box is there and takes nothing.
    const field = items[2]!.querySelector('input')!;
    expect(field.disabled || field.getAttribute('aria-disabled') === 'true').toBe(true);

    // The value is saved once, with the module that owns the parameter.
    const saved = await handle.save();
    expect(saved.modules.find(module => module.id === 'cutoff')!.config).toEqual({module: 'filter', parameter: 'frequency', control: 'dial'});
    expect(saved.modules.find(module => module.id === 'filter')!.params).toMatchObject({frequency: range.min, Q: 2});
  });
});
