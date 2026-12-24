// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MODULE_CONTROL, ModuleAudioEnvironment, ModulationDepth, ModulationEdit, ParameterControl, ParameterEnvelope, floatMessage, parseModuleProject, type Message, type ModuleControl} from '@webmusic/kernel/module';
import {CONTROL_KINDS, controlKindOf, controlSize} from '../src/component';
import {controlStyleContract, mountComponent, mountModuleControl, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext, withoutAutomationRate} from '../../../test/web-audio';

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

describe('an effect of a component in a browser without `AudioParam.automationRate` (Firefox)', () => {
  it.each([
    ['an LFO', {modulations: [{id: 'm', source: {moduleId: 'slow', port: 'output'}, target: {moduleId: 'filter', param: 'frequency'}, depth: 500}]}],
    ['an automation lane', {automation: [{id: 'a', target: {moduleId: 'filter', param: 'frequency'}, points: [{type: 'set', timeSeconds: 0, value: 200}, {type: 'linear', timeSeconds: 1, value: 4000}]}]}],
  ])('opens with %s on a filter, and the filter follows it', async (_, more) => {
    const host = document.body.appendChild(document.createElement('div'));
    const audio = withoutAutomationRate();
    const handle = mountComponent(host, parseModuleProject({...project(), modules: [...project().modules, {id: 'slow', contextId: 'root', plugin: {id: 'webmusic.lfo', version: '1.0.0'}, config: {}}], ...more}),
      {audio: new ModuleAudioEnvironment({context: audio.native}), onError: () => {}});
    handles.push(handle);
    await handle.ready;
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    const frequency = handle.runtime.getModule('filter')!.params!.get('frequency')!;
    if ('modulations' in more) expect(frequency.modulations.map(mapping => [mapping.id, mapping.depth])).toEqual([['m', 500]]);
    else {
      await handle.play();
      expect(frequency.snapshot.automation).toMatchObject([{type: 'set', value: 200}, {type: 'linear', value: expect.any(Number)}]);
    }
  });
});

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

describe('what modulates a parameter, on its control (DEC-104)', () => {
  /** A module's control as a parameter control gives it: a state, and where its modulation has the value now. */
  function modulated(kind: string) {
    const listeners = new Set<() => void>();
    let state: Record<string, unknown> = {value: 50, min: 0, max: 100, float: true};
    let now: unknown = {value: 60};
    const shown: ModuleControl = {kind, snapshot: () => state as never, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, interact: () => {}, live: () => now as never};
    return {shown, set: (next: Record<string, unknown>) => { state = next; for (const listener of listeners) listener(); }, at: (value: unknown) => { now = value; }};
  }

  it('is drawn by a dial and a slider from the module\'s state, and followed on every frame', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const run = () => { for (const callback of frames.splice(0)) callback(0); };
    for (const kind of ['dial', 'slider']) {
      const host = document.body.appendChild(document.createElement('div'));
      const {shown, set, at} = modulated(kind);
      const view = mountModuleControl(host, kind, {label: 'Cutoff'});
      view.refresh(shown);
      const [reach, mark] = kind === 'dial' ? ['knob-modulation', 'knob-modulated'] : ['fader-modulation', 'fader-modulated'];
      const hidden = (part: string) => { const node = host.querySelector<HTMLElement>(`[part~="${part}"]`)!; return node.hidden === true || node.getAttribute('visibility') === 'hidden'; };
      // Nothing in the state says it is modulated: nothing is drawn, and no frame is waited for.
      expect([hidden(reach), hidden(mark), frames.length]).toEqual([true, true, 0]);
      set({value: 50, min: 0, max: 100, float: true, modulation: {min: 25, max: 75}});
      expect([hidden(reach), hidden(mark), frames.length]).toEqual([false, false, 1]);
      // What is live is no number: only the reach is drawn. A reach that is none is not one.
      at({value: 'x'});
      run();
      expect([hidden(reach), hidden(mark)]).toEqual([false, true]);
      set({value: 50, min: 0, max: 100, float: true, modulation: {min: 50, max: 50}});
      run();
      expect([hidden(reach), frames.length]).toEqual([true, 0]);
      view.destroy();
    }
    vi.restoreAllMocks();
  });

  it('is set by a drag on the dial while the module says a modulation is being set: the depth goes to the module, the value does not', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const listeners = new Set<() => void>();
    const sent: Message[] = [];
    let state: Record<string, unknown> = {value: 40, min: 0, max: 100, float: true, modulation: {min: 30, max: 50, depth: 10, editing: true}};
    const shown: ModuleControl = {kind: 'dial', snapshot: () => state as never, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, interact: message => { sent.push(message); }};
    const view = mountModuleControl(host, 'dial', {label: 'Cutoff'});
    view.refresh(shown);
    const root = host.querySelector<HTMLElement>('.wui-control')!, knob = host.querySelector<HTMLElement>('.wui-knob')!;
    expect(root.dataset.modulationEdit).toBe('true');
    const pointer = (type: string, y: number) => {
      const event = new Event(type, {bubbles: true, cancelable: true});
      Object.defineProperties(event, {pointerId: {value: 1}, clientX: {value: 0}, clientY: {value: y}, button: {value: 0}});
      knob.dispatchEvent(event);
    };
    pointer('pointerdown', 100);
    pointer('pointermove', 68);
    pointer('pointerup', 68);
    // Thirty-two pixels up is a fifth of the range: the reach's end goes from 50 to 70, a depth of 30.
    expect(sent.map(message => [message.selector, message.atoms.map(atom => atom.value)])).toEqual([['depth', [expect.closeTo(30)]]]);
    // A depth of nothing is still being set, and the control still says so.
    state = {value: 40, min: 0, max: 100, float: true, modulation: {min: 40, max: 40, depth: 0, editing: true}};
    for (const listener of listeners) listener();
    expect(root.dataset.modulationEdit).toBe('true');
    state = {value: 40, min: 0, max: 100, float: true};
    for (const listener of listeners) listener();
    expect(root.dataset.modulationEdit).toBeUndefined();
    view.destroy();
  });
});

describe('an envelope of four parameters in a component (DEC-104)', () => {
  it('is a control kind of its own, with a size and the envelope presenter\'s parts', () => {
    expect(CONTROL_KINDS).toContain('envelope');
    expect(controlKindOf({plugin: {id: ParameterEnvelope.type}, config: {module: 'synth'}})).toBe('envelope');
    expect(controlSize('envelope')).toEqual({width: 192, height: 128});
    // How far a modulation carries a parameter is a number: a dial unless its options say otherwise.
    expect(controlKindOf({plugin: {id: ModulationDepth.type}, config: {module: 'synth', parameter: 'cutoff'}})).toBe('dial');
    expect(controlKindOf({plugin: {id: ModulationDepth.type}, config: {module: 'synth', parameter: 'cutoff', control: 'slider'}})).toBe('slider');
    // The switch that chooses a modulation source is a toggle.
    expect(controlKindOf({plugin: {id: ModulationEdit.type}, config: {source: 'lfo'}})).toBe('toggle');
    expect(controlStyleContract('envelope')!.parts.map(part => part.name)).toEqual(expect.arrayContaining(['envelope-root', 'envelope-curve', 'envelope-handle']));
  });

  it('draws the module\'s four values as one curve that fills its box, and writes them back in each parameter\'s own unit', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const sent: Message[] = [];
    const listeners = new Set<() => void>();
    const stage = (value: number, min: number, max: number, scale = 'linear') => ({value, min, max, unit: 'seconds', scale, label: ''});
    // Sustain in decibels: the curve shows it as a part of its own range.
    let state: Record<string, unknown> = {attack: 0.1, decay: 0.5, sustain: -12, release: 1, disabled: false,
      stages: {attack: stage(0.1, 0.001, 4, 'logarithmic'), decay: stage(0.5, 0.001, 6), sustain: stage(-12, -48, 0), release: stage(1, 0.001, 8)}};
    const shown: ModuleControl = {kind: 'envelope', snapshot: () => state as never, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, interact: message => { sent.push(message); }};
    const view = mountModuleControl(host, 'envelope', {label: 'Amp envelope'});
    // With no module yet it is drawn disabled.
    const root = host.querySelector<HTMLElement>('[part~="envelope-root"]')!;
    expect([root.getAttribute('aria-label'), root.dataset.fill]).toEqual(['Amp envelope', 'true']);
    const inputs = () => [...host.querySelectorAll<HTMLInputElement>('[part~="envelope-input"]')];
    expect(inputs().every(input => input.disabled)).toBe(true);
    view.refresh(shown);
    expect(inputs().every(input => !input.disabled)).toBe(true);
    const curve = host.querySelector('[part~="envelope-curve"]')!;
    const drawn = curve.getAttribute('points');
    expect(drawn).toBeTruthy();
    // Each time sits where its parameter's range and scale place it, as a dial of it would turn: a logarithmic
    // attack by its ratio, a linear decay by its share; and each is said in its unit, short times in milliseconds.
    const x = (name: string) => Number(host.querySelector(`[part~="envelope-handle"][data-h="${name}"]`)!.getAttribute('data-cx'));
    const attackAt = 25 * Math.log(0.1 / 0.001) / Math.log(4 / 0.001);
    expect(x('a')).toBeCloseTo(attackAt);
    expect(x('ds')).toBeCloseTo(attackAt + 25 * (0.5 - 0.001) / (6 - 0.001));
    // No figures (DEC-177): each parameter's own unit is what its range says.
    expect([...host.querySelectorAll<HTMLInputElement>('[part~="envelope-input"]')].map(input => input.getAttribute('aria-valuetext'))).toEqual(['100ms', '500ms', '75%', '1.00s']);
    // A write made elsewhere is drawn.
    state = {...state, sustain: -36, stages: {...(state.stages as object), sustain: stage(-36, -48, 0)}};
    for (const listener of listeners) listener();
    expect(curve.getAttribute('points')).not.toBe(drawn);
    // A stage set from its field goes to the module as the four values, sustain back in decibels.
    const sustain = inputs().find(input => input.dataset.stage === 'sustain')!;
    sustain.value = String(Number(sustain.max) / 2 + Number(sustain.min) / 2);
    sustain.dispatchEvent(new Event('input', {bubbles: true}));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.selector).toBe('list');
    const [attack, decay, level, release] = sent[0]!.atoms.map(atom => atom.value as number);
    expect([attack, decay, release]).toEqual([0.1, 0.5, 1]);
    expect(level).toBeCloseTo(-24, 0);
    view.destroy();
    expect(host.querySelector('[part~="envelope-root"]')).toBeNull();
  });
});
