// @vitest-environment jsdom
// The two goals of 0.5.0 in one component (DEC-100 with DEC-101 and DEC-102):
// a control of a parameter is drawn by a skin and styled by a rule and still
// writes its parameter; a published parameter turns a component that has
// text beside its boxes; and a restyle leaves the parameters as they are.
import {afterEach, describe, expect, it} from 'vitest';
import {ModuleAudioEnvironment, ParameterControl, PublishedParameter, parseModuleProject, type ModuleProject} from '@webmusic/kernel/module';
import {controlKindOf} from '../src/component';
import {SKINNED_CONTROL_KINDS, controlSkin, componentSkins, mountComponent, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });

const DIAL = {width: 64, height: 80, layers: [
  {kind: 'rotate', name: 'pointer', path: 'M30 8h4v14h-4z', from: -135, to: 135, x: 10, y: 6, width: 44, height: 44},
  {kind: 'text', name: 'value', y: 56, height: 20},
]};
const SWITCH = {width: 48, height: 24, layers: [{kind: 'shape', name: 'lamp', path: 'M0 0h48v24h-48z', show: 'on'}]};

function project(layout: Record<string, unknown> = {}): ModuleProject {
  const control = (id: string, parameter: string, kind: string) =>
    ({id, contextId: 'root', label: id, plugin: {id: ParameterControl.type, version: '1.0.0'}, config: {module: 'filter', parameter, control: kind}});
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'joined', contexts: [{id: 'root'}],
    modules: [
      control('cutoff', 'frequency', 'dial'), control('resonance', 'Q', 'slider'),
      {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200}}},
      {id: 'tone', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'tone', min: 0, max: 1, value: .25}},
    ],
    layout: {modules: [], presentation: [{moduleId: 'cutoff', x: 0, y: 40}, {moduleId: 'resonance', x: 80, y: 40}], ...layout}});
}
async function mount(input: ModuleProject) {
  const host = document.createElement('div');
  document.body.append(host);
  const errors: unknown[] = [];
  const handle = mountComponent(host, input, {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: error => errors.push(error)});
  handles.push(handle);
  await handle.ready;
  return {host, handle, errors, boxes: [...host.querySelectorAll<HTMLElement>('.wmc__item')]};
}
const key = (element: Element, name: string) => element.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));

describe('a parameter\'s control with a style (DEC-100, DEC-101)', () => {
  it('takes the skin of the kind it is drawn as', () => {
    const records = project().modules;
    expect(records.slice(0, 2).map(controlKindOf)).toEqual(['dial', 'slider']);
    expect(SKINNED_CONTROL_KINDS).toEqual(expect.arrayContaining(['dial', 'slider', 'toggle', 'button']));
    const theme = componentSkins(project({skins: {dial: DIAL, toggle: SWITCH}}));
    expect(controlSkin('dial', records[0]!.config, theme)?.width).toBe(64);
    expect(controlSkin('slider', records[1]!.config, theme)).toBeUndefined();
  });

  it('is drawn by a skin and styled by a rule, and still shows and writes its parameter over the parameter\'s own range', async () => {
    const rules = [{part: 'skin-layer-value', declarations: {color: 'crimson'}}, {part: 'fader-thumb', declarations: {'background-color': 'teal'}}];
    const {host, handle, boxes, errors} = await mount(project({skins: {dial: DIAL}, rules}));
    const frequency = handle.runtime.getModule('filter')!.params!.get('frequency')!;
    const range = frequency.descriptor.displayRange ?? frequency.descriptor.range;
    const knob = boxes[0]!.querySelector<HTMLElement>('[part~="knob-root"]')!;
    // The control is the parameter's: its role and its value, drawn by the author's skin at the skin's size.
    expect([knob.getAttribute('role'), knob.dataset.skinned, boxes[0]!.querySelector('[part~="knob-arc"]')]).toEqual(['slider', 'true', null]);
    expect([boxes[0]!.style.width, boxes[0]!.style.height]).toEqual(['64px', '80px']);
    expect(knob.getAttribute('aria-disabled')).not.toBe('true');
    const pointer = boxes[0]!.querySelector('[part~="skin-layer-pointer"]')!, value = boxes[0]!.querySelector('[part~="skin-layer-value"]')!;
    const drawnAt = pointer.getAttribute('transform');
    key(knob, 'End');
    expect(frequency.snapshot.baseValue).toBe(range.max);
    expect(pointer.getAttribute('transform')).toBe('rotate(135 32 28)');
    // A write made elsewhere turns the skin too, and the text layer says the parameter's value.
    frequency.setBaseValue(range.min);
    expect(pointer.getAttribute('transform')).toBe('rotate(-135 32 28)');
    expect(pointer.getAttribute('transform')).not.toBe(drawnAt);
    expect(value.textContent).not.toBe('');
    // The slider has no skin and takes the theme's rule for its thumb.
    expect(boxes[1]!.querySelector('[part~="skin-root"]')).toBeNull();
    const css = [...host.querySelectorAll<HTMLStyleElement>('style[data-webmusic-rules]')].map(style => style.textContent ?? '').join('\n');
    expect(css).toContain('[part~="skin-layer-value"]) { color: crimson; }');
    expect(css).toContain('[part~="fader-thumb"]) { background-color: teal; }');
    expect(errors).toEqual([]);
  });

  it('keeps every parameter where it is when the style changes in place, and saves both', async () => {
    const {handle, boxes} = await mount(project({skins: {dial: DIAL}}));
    const frequency = handle.runtime.getModule('filter')!.params!.get('frequency')!;
    frequency.setBaseValue(2400);
    const tone = handle.params.get('tone')!;
    tone.setBaseValue(.75);
    // Another skin for the dial and text beside the boxes: nothing that sounds is rebuilt.
    const module = handle.runtime.getModule('filter');
    handle.restyle(project({skins: {dial: {...DIAL, width: 80}}, decorations: [{id: 'title', kind: 'text', x: 0, y: 0, width: 160, height: 32, text: 'Filter'}]}));
    expect(handle.runtime.getModule('filter')).toBe(module);
    expect([frequency.snapshot.baseValue, handle.params.get('tone')!.snapshot.baseValue]).toEqual([2400, .75]);
    expect(boxes[0]!.querySelector('[part~="skin-root"]')!.getAttribute('viewBox')).toBe('0 0 80 80');
    expect(boxes[0]!.querySelector<HTMLElement>('[part~="knob-root"]')!.getAttribute('aria-disabled')).not.toBe('true');
    expect(document.querySelector('.wmc__decor')!.textContent).toBe('Filter');
    // What is saved holds the parameters' values; the style a host showed in place is the host's to keep.
    const saved = await handle.save();
    expect(saved.modules.find(item => item.id === 'filter')!.params).toMatchObject({frequency: 2400});
    expect(saved.modules.find(item => item.id === 'tone')!.params).toMatchObject({tone: .75});
    expect(saved.layout.skins).toEqual({dial: DIAL});
  });
});
