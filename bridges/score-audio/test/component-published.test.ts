// @vitest-environment jsdom
// The parameters a component publishes (DEC-100): an official component's
// from its manifest, written to the Element's marked attributes and to the
// parameters its module already holds; a graph-authored component's on the
// handle of the page that mounts it.
import {afterEach, describe, expect, it} from 'vitest';
import {notifyModuleChange} from '@webmusic/kernel/element';
import {ModuleAudioEnvironment, NestedComponent, ParamHandle, ParamSurface, ParameterControl, PolyComponent, PublishedParameter, parseModuleProject,
  type ModuleHandle} from '@webmusic/kernel/module';
import {
  OFFICIAL_COMPONENTS, SurfaceSlot, componentParameterDescriptor, componentPublishedParameters, findComponentManifest, projectManifest,
  publishedParameterStart, type ComponentManifest,
} from '../src/component';
import {
  bindComponentElement, configureComponentElement, defineComponentElement, mountComponent, settableAttributes, type ComponentHandle, defineManifestElement
} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});
/** A MutationObserver reports in a microtask. */
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

const placed = (name: string, config: Record<string, unknown> = {}, params?: Record<string, number>) => {
  const manifest = findComponentManifest(name)!;
  return {id: name, contextId: 'root', label: name, plugin: {id: manifest.plugin, version: '1.0.0'}, config, ...(params ? {params} : {})};
};
const mount = async (modules: Record<string, unknown>[]) => {
  const host = document.createElement('div');
  document.body.append(host);
  const errors: unknown[] = [];
  const input = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'published', contexts: [{id: 'root'}], modules,
    layout: {modules: modules.map((module, index) => ({moduleId: module.id as string, x: 0, y: index * 200}))}});
  const handle = mountComponent(host, input, {audio: environment(), onError: error => errors.push(error)});
  handles.push(handle);
  await handle.ready;
  await settled();
  return {host, handle, errors};
};
const names = (name: string) => componentPublishedParameters({plugin: {id: findComponentManifest(name)!.plugin}, config: {}})!.map(parameter => parameter.name);

describe('what an official component publishes (DEC-100, PARAM-A9)', () => {
  it('lists the parameters its manifest names, and nothing else', () => {
    expect(names('scope')).toEqual(['timebaseMs', 'triggerLevel']);
    expect(names('keys')).toEqual(['velocity', 'octaves']);
    expect(names('pads')).toEqual(['velocity']);
    expect(names('chordpad')).toEqual(['velocity']);
    expect(names('player')).toEqual(['volume', 'pan']);
    expect(names('track')).toEqual(['volume', 'pan']);
    expect(names('rack')).toEqual(['masterVolume']);
    expect(names('mixer')).toEqual(['masterVolume']);
    // A component whose manifest names none publishes none.
    expect(names('meter')).toEqual([]);
    expect(names('roll')).toEqual([]);
    expect(componentPublishedParameters({plugin: {id: findComponentManifest('level')!.plugin}, config: {}})).toEqual(
      [{name: 'thresholdDbfs', label: 'Threshold', unit: 'dBFS', min: -60, max: 0, value: -12}]);
  });

  it('reads a component made of modules the same way, and no other module', () => {
    const parameters = [{name: 'cutoff', unit: 'Hz', min: 40, max: 18000, value: 2400, scale: 'logarithmic'}];
    expect(componentPublishedParameters({plugin: {id: NestedComponent.type}, config: {parameters}})).toEqual(parameters);
    expect(componentPublishedParameters({plugin: {id: PolyComponent.type}, config: {}})).toEqual([]);
    // A list its shell would refuse publishes nothing.
    expect(componentPublishedParameters({plugin: {id: NestedComponent.type}, config: {parameters: [{name: 'a'}, {name: 'a'}]}})).toEqual([]);
    expect(componentPublishedParameters({plugin: {id: 'webmusic.effect'}, config: {}})).toBeUndefined();
  });

  it('binds every published parameter to one attribute or one parameter of the Element\'s module, with a legal descriptor', () => {
    for (const manifest of OFFICIAL_COMPONENTS) {
      const published = manifest.params ?? [];
      expect(new Set(published.map(parameter => parameter.name)).size, manifest.name).toBe(published.length);
      for (const parameter of published) {
        expect((parameter.attribute === undefined) !== (parameter.parameter === undefined), `${manifest.name} ${parameter.name}`).toBe(true);
        const descriptor = componentParameterDescriptor(parameter);
        // Made as a handle: the descriptor is one a parameter accepts, and it takes no modulation.
        expect(new ParamHandle(descriptor).descriptor.modulation, `${manifest.name} ${parameter.name}`).toBe('none');
        // A marked attribute is not a locked one, and is one the Element observes.
        if (parameter.attribute !== undefined) {
          expect(manifest.locked ?? [], manifest.name).not.toContain(parameter.attribute);
          defineManifestElement(manifest);
          const observed = (customElements.get(manifest.tag) as unknown as {observedAttributes?: readonly string[]}).observedAttributes ?? [];
          expect(observed, `${manifest.name} ${parameter.attribute}`).toContain(parameter.attribute);
        }
      }
    }
    // A player's volume is shown to unity and taken above it, as its Element takes it.
    expect(componentParameterDescriptor(findComponentManifest('track')!.params![0]!)).toMatchObject({range: {min: 0, max: 4}, displayRange: {min: 0, max: 1}});
    expect(() => componentParameterDescriptor({name: 'x', min: 0, max: 1, display: {min: 0, max: 2}})).toThrow(RangeError);
  });

  it('leaves a marked attribute to its parameter: no setting writes it', () => {
    const keys = findComponentManifest('keys')!, track = findComponentManifest('track')!, scope = findComponentManifest('scope')!;
    for (const manifest of [keys, track, scope]) defineManifestElement(manifest);
    expect(settableAttributes(keys)).not.toContain('velocity');
    expect(settableAttributes(keys)).not.toContain('octaves');
    expect(settableAttributes(keys)).toEqual(expect.arrayContaining(['keyboard']));
    for (const name of ['volume', 'pan']) expect(settableAttributes(track)).not.toContain(name);
    // An attribute the manifest does not mark stays a setting.
    expect(settableAttributes(track)).toEqual(expect.arrayContaining(['controls', 'preserves-pitch']));
    expect(settableAttributes(scope)).not.toContain('trigger-level');
    expect(settableAttributes(scope)).toContain('trigger-edge');
  });

  it('starts the piano at the number of whole octaves its inclusive MIDI range covers, or zero for a custom range', () => {
    const keys = findComponentManifest('keys')!;
    const octaves = keys.params!.find(p => p.name === 'octaves')!;
    expect(octaves).toMatchObject({type: 'integer', min: 0, max: 7, step: 1, value: 2});
    expect(publishedParameterStart(keys, octaves, {})).toBe(2);
    expect(publishedParameterStart(keys, octaves, {low: 55, high: 66})).toBe(1);
    expect(publishedParameterStart(keys, octaves, {low: 36, high: 71})).toBe(3);
    expect(publishedParameterStart(keys, octaves, {low: 24, high: 107})).toBe(7);
    expect(publishedParameterStart(keys, octaves, {low: 24, high: 119})).toBe(0);
    expect(publishedParameterStart(keys, octaves, {low: 48, high: 72})).toBe(0);
    expect(publishedParameterStart(keys, octaves, {low: 21, high: 108})).toBe(0);
  });

  it('starts a parameter from the box argument or the setting that wrote its attribute before', () => {
    const scope = findComponentManifest('scope')!, track = findComponentManifest('track')!;
    const [timebase, trigger] = scope.params!;
    expect(publishedParameterStart(scope, timebase!, {})).toBe(10);
    expect(publishedParameterStart(scope, timebase!, {timebaseMs: 20})).toBe(20);
    expect(publishedParameterStart(scope, trigger!, {timebaseMs: 20})).toBe(0);
    // `0.4.0` saved a track's volume as a setting: the parameter starts there, inside its range.
    expect(publishedParameterStart(track, track.params![0]!, {attributes: {volume: '0.5'}})).toBe(0.5);
    expect(publishedParameterStart(track, track.params![0]!, {attributes: {volume: '9'}})).toBe(4);
    expect(publishedParameterStart(track, track.params![0]!, {attributes: {volume: 'loud'}})).toBe(1);
  });
});

describe('a marked attribute in a mounted component (DEC-100)', () => {
  it('changes the octave count live, remembers it, and can return to the explicit piano range', async () => {
    const keyCount = (piano: Element) => piano.shadowRoot!.querySelectorAll('[part~="keyboard-key"]').length;
    const first = await mount([placed('keys', {low: 48, high: 72}, {velocity: 82})]);
    const piano = first.host.querySelector('score-note-input')!;
    expect(['start', 'end', 'octaves', 'velocity'].map(name => piano.getAttribute(name))).toEqual(['48', '72', '0', '82']);
    expect(keyCount(piano)).toBe(25);
    const count = first.handle.runtime.getModule('keys')!.params!.get('octaves')!;
    count.setBaseValue(3);
    expect(keyCount(piano)).toBe(36);
    const saved = await first.handle.save();
    expect(saved.modules[0]!.config).toMatchObject({low: 48, high: 72});
    expect(saved.modules[0]!.params).toMatchObject({velocity: 82, octaves: 3});
    const again = await mount(saved.modules as unknown as Record<string, unknown>[]);
    const restored = again.host.querySelector('score-note-input')!;
    expect(keyCount(restored)).toBe(36);
    again.handle.runtime.getModule('keys')!.params!.get('octaves')!.setBaseValue(0);
    expect(keyCount(restored)).toBe(25);
    expect([...first.errors, ...again.errors]).toEqual([]);
  });

  it('holds the parameters on the box\'s module and writes each value to the Element', async () => {
    const {host, handle, errors} = await mount([placed('scope', {timebaseMs: 20}), placed('keys', {low: 48, high: 72, attributes: {velocity: '80'}})]);
    expect(errors).toEqual([]);
    const scope = host.querySelector('audio-oscilloscope')!;
    const params = handle.runtime.getModule('scope')!.params!;
    expect([...params].map(parameter => [parameter.descriptor.id, parameter.snapshot.baseValue])).toEqual([['timebaseMs', 20], ['triggerLevel', 0]]);
    expect([scope.getAttribute('timebase-ms'), scope.getAttribute('trigger-level')]).toEqual(['20', '0']);
    // A setting saved before the attribute was marked is where the parameter starts.
    expect(handle.runtime.getModule('keys')!.params!.get('velocity')!.snapshot.baseValue).toBe(80);
    expect(host.querySelector('score-note-input')!.getAttribute('velocity')).toBe('80');

    params.get('timebaseMs')!.setBaseValue(5);
    params.get('triggerLevel')!.setBaseValue(0.25);
    expect([scope.getAttribute('timebase-ms'), scope.getAttribute('trigger-level')]).toEqual(['5', '0.25']);
    // The component's style is applied again; the box argument does not take the attribute back.
    handle.setStyling('inherit');
    handle.setStyling('own');
    expect(scope.getAttribute('timebase-ms')).toBe('5');
  });

  it('takes back a number the Element\'s own tools write, inside the range', async () => {
    const {host, handle} = await mount([placed('scope')]);
    const scope = host.querySelector('audio-oscilloscope')!;
    const timebase = handle.runtime.getModule('scope')!.params!.get('timebaseMs')!;
    scope.setAttribute('timebase-ms', '30');
    await settled();
    expect(timebase.snapshot.baseValue).toBe(30);
    // Outside the range it is moved in, and the attribute says what the parameter holds.
    scope.setAttribute('timebase-ms', '100');
    await settled();
    expect([timebase.snapshot.baseValue, scope.getAttribute('timebase-ms')]).toEqual([40, '40']);
    // Not a number, or removed: the parameter's value comes back.
    scope.setAttribute('timebase-ms', 'wide');
    await settled();
    expect(scope.getAttribute('timebase-ms')).toBe('40');
    scope.removeAttribute('timebase-ms');
    await settled();
    expect([timebase.snapshot.baseValue, scope.getAttribute('timebase-ms')]).toEqual([40, '40']);
  });

  it('saves the values with the box and restores them over its argument', async () => {
    const first = await mount([placed('scope', {timebaseMs: 20}), placed('track')]);
    first.handle.runtime.getModule('scope')!.params!.get('timebaseMs')!.setBaseValue(7);
    first.handle.runtime.getModule('track')!.params!.get('volume')!.setBaseValue(0.5);
    const saved = await first.handle.save();
    expect(saved.modules.map(module => module.params)).toEqual([{timebaseMs: 7, triggerLevel: 0}, {volume: 0.5, pan: 0}]);
    // The argument is still the box's text.
    expect(saved.modules[0]!.config.timebaseMs).toBe(20);

    const again = await mount(saved.modules as unknown as Record<string, unknown>[]);
    expect(again.errors).toEqual([]);
    expect(again.host.querySelector('audio-oscilloscope')!.getAttribute('timebase-ms')).toBe('7');
    expect(again.host.querySelector('audio-player')!.getAttribute('volume')).toBe('0.5');
  });

  it('is turned by a parameter control beside it like any module\'s parameter', async () => {
    const {host, handle} = await mount([placed('track'),
      {id: 'gain', contextId: 'root', plugin: {id: ParameterControl.type, version: '1.0.0'}, config: {module: 'track', parameter: 'volume', control: 'slider'}}]);
    const control = handle.runtime.snapshot().modules.find(module => module.record.id === 'gain')!;
    expect(control.status).toBe('ready');
    const editor = handle.runtime.getModule('track')!.params!.get('volume')!;
    // The control shows the range a player's volume is shown with, not the whole legal one.
    const slider = host.querySelector<HTMLElement>('.wmc__item[data-kind="control"] [role="slider"]')!;
    expect([slider.getAttribute('aria-valuemin'), slider.getAttribute('aria-valuemax'), slider.getAttribute('aria-valuenow')]).toEqual(['0', '1', '1']);
    slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true, cancelable: true}));
    expect(editor.snapshot.baseValue).toBe(0);
    expect(host.querySelector('audio-player')!.getAttribute('volume')).toBe('0');
  });
});

describe('a parameter the Element\'s module already holds (DEC-100)', () => {
  /** A stand-in Element: a plain element given the members a manifest binds. */
  const bound = (module?: ModuleHandle) => {
    const box = document.createElement('div');
    const element = Object.assign(document.createElement('div'), {module}) as HTMLElement & {module?: ModuleHandle};
    box.append(element);
    document.body.append(box);
    return element;
  };
  const manifest: ComponentManifest = {name: 'desk', summary: '', tag: 'div', plugin: 'test.desk', ports: [], parameters: [], width: 100,
    params: [{name: 'masterVolume', min: 0, max: 1, value: 1, parameter: 'master-volume'}]};
  const master = (value = 1, max = 2) => new ParamHandle({id: 'master-volume', unit: 'gain', range: {min: 0, max}, defaultValue: value});

  it('follows the box\'s parameter, and the box follows a write the Element makes', () => {
    const inner = master();
    const element = bound({id: 'rack', params: new ParamSurface([inner])});
    const slot = new SurfaceSlot();
    const outer = new ParamHandle(componentParameterDescriptor(manifest.params![0]!), {baseValue: 0.4});
    slot.params.provide(new ParamSurface([outer]));
    const release = bindComponentElement(element, manifest, slot, {});
    // The box's value is the one that holds when they meet.
    expect(inner.snapshot.baseValue).toBe(0.4);
    outer.setBaseValue(0.8);
    expect(inner.snapshot.baseValue).toBe(0.8);
    // The Element's own fader.
    inner.setBaseValue(0.25);
    expect(outer.snapshot.baseValue).toBe(0.25);
    // Past the box's range, the box takes its end and the Element's parameter follows it there.
    inner.setBaseValue(1.5);
    expect([outer.snapshot.baseValue, inner.snapshot.baseValue]).toEqual([1, 1]);
    release();
    outer.setBaseValue(0.1);
    expect(inner.snapshot.baseValue).toBe(1);
  });

  it('binds a module that arrives later, a parameter it holds only once prepared, and the handles of a rebuilt box', () => {
    const element = bound();
    const slot = new SurfaceSlot();
    const outer = new ParamHandle(componentParameterDescriptor(manifest.params![0]!), {baseValue: 0.6});
    const provided = slot.params.provide(new ParamSurface([outer]));
    const release = bindComponentElement(element, manifest, slot, {});
    // No module yet: nothing to write, and nothing fails.
    const listeners = new Set<() => void>();
    const late = master();
    const held: {params?: ParamSurface} = {};
    element.module = {id: 'rack', get params() { return held.params; }, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }};
    notifyModuleChange(element);
    expect(late.snapshot.baseValue).toBe(1);
    held.params = new ParamSurface([late]);
    for (const listener of [...listeners]) listener();
    expect(late.snapshot.baseValue).toBe(0.6);

    // A rebuild makes the box's module again: its new handle is the one followed.
    const next = new ParamHandle(componentParameterDescriptor(manifest.params![0]!), {baseValue: 0.3});
    slot.params.provide(new ParamSurface([next]));
    provided();
    expect(late.snapshot.baseValue).toBe(0.3);
    outer.setBaseValue(0.9);
    expect(late.snapshot.baseValue).toBe(0.3);
    late.setBaseValue(0.7);
    expect([next.snapshot.baseValue, outer.snapshot.baseValue]).toEqual([0.7, 0.9]);
    release();
  });

  it('keeps a marked attribute at its parameter\'s value when the config is applied again, until the binding lets go', () => {
    const element = bound();
    const marked: ComponentManifest = {...manifest, parameters: [{name: 'span', label: 'span', kind: 'number', fallback: 10, attribute: 'span'}],
      params: [{name: 'span', min: 1, max: 40, value: 10, attribute: 'span'}]};
    const slot = new SurfaceSlot();
    const span = new ParamHandle(componentParameterDescriptor(marked.params![0]!), {baseValue: 25});
    slot.params.provide(new ParamSurface([span]));
    configureComponentElement(element, marked, {span: 12});
    expect(element.getAttribute('span')).toBe('12');
    const release = bindComponentElement(element, marked, slot, {span: 12});
    expect(element.getAttribute('span')).toBe('25');
    configureComponentElement(element, marked, {span: 12});
    expect(element.getAttribute('span')).toBe('25');
    release();
    configureComponentElement(element, marked, {span: 12});
    expect(element.getAttribute('span')).toBe('12');
  });

  it('sets a real rack\'s master from its box\'s parameter', async () => {
    const {host, handle, errors} = await mount([placed('rack', {}, {masterVolume: 0.5})]);
    expect(errors).toEqual([]);
    const rack = host.querySelector('score-rack-control') as HTMLElement & {module?: ModuleHandle};
    const inner = rack.module!.params!.get('master-volume')!;
    const outer = handle.runtime.getModule('rack')!.params!.get('masterVolume')!;
    expect([outer.snapshot.baseValue, inner.snapshot.baseValue]).toEqual([0.5, 0.5]);
    outer.setBaseValue(0.2);
    expect(inner.snapshot.baseValue).toBe(0.2);
    inner.setBaseValue(0.9);
    expect(outer.snapshot.baseValue).toBe(0.9);
    expect((await handle.save()).modules[0]!.params).toEqual({masterVolume: 0.9});
  });
});

describe('the parameters of a component made of modules, for the page that holds it (DEC-100)', () => {
  const publish = (id: string, config: Record<string, unknown>, contextId = 'root') => ({id, contextId, plugin: {id: PublishedParameter.type, version: '1.0.0'}, config});
  const project = (params?: Record<string, number>) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'published-filter', contexts: [{id: 'root'}],
    modules: [
      {...publish('cutoff', {name: 'cutoff', label: 'Cutoff', unit: 'Hz', min: 40, max: 18000, value: 2400, scale: 'logarithmic', targets: [{module: 'filter', parameter: 'frequency'}]}), ...(params ? {params} : {})},
      publish('depth', {name: 'depth'}),
      // The first of a name is the one published.
      publish('again', {name: 'depth', max: 10}),
      {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200}}},
    ],
    layout: {modules: []}});

  it('lists them in its manifest', () => {
    expect(projectManifest(project()).parameters).toEqual([
      {name: 'cutoff', label: 'Cutoff', unit: 'Hz', min: 40, max: 18000, value: 2400, scale: 'logarithmic'},
      {name: 'depth', unit: 'value', min: 0, max: 1, value: 0},
    ]);
    expect(projectManifest(project(), 'elsewhere').parameters).toEqual([]);
  });

  it('offers them on the mounted component, where the page turns and saves them', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountComponent(host, project({cutoff: 900}), {audio: environment(), onError: () => {}});
    handles.push(handle);
    // Nothing is published until the project is restored.
    expect([...handle.params]).toEqual([]);
    await handle.ready;
    const params = handle.params;
    expect([...params].map(parameter => [parameter.descriptor.id, parameter.snapshot.baseValue])).toEqual([['cutoff', 900], ['depth', 0]]);
    // The same surface while the handles are the same.
    expect(handle.params).toBe(params);
    const frequency = handle.runtime.getModule('filter')!.params!.get('frequency')!;
    expect(frequency.snapshot.baseValue).toBe(900);
    params.get('cutoff')!.setBaseValue(3000);
    expect(frequency.snapshot.baseValue).toBe(3000);
    expect((await handle.save()).modules[0]!.params).toEqual({cutoff: 3000});
    handle.destroy();
    expect([...handle.params]).toEqual([]);
  });

  it('offers them on the element a project is defined as, while it is connected', async () => {
    defineComponentElement('published-filter-test', project(), {audio: environment(), onError: () => {}});
    const element = document.createElement('published-filter-test') as HTMLElement & {params?: ParamSurface; component?: ComponentHandle};
    expect(element.params).toBeUndefined();
    document.body.append(element);
    await element.component!.ready;
    expect([...element.params!].map(parameter => parameter.descriptor.id)).toEqual(['cutoff', 'depth']);
    element.params!.get('depth')!.setBaseValue(0.5);
    expect(element.component!.runtime.getModule('depth')!.params!.get('depth')!.snapshot.baseValue).toBe(0.5);
    element.remove();
    expect(element.params).toBeUndefined();
  });
});
