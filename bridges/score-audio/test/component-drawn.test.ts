// @vitest-environment jsdom
// What is drawn in a component (DEC-105): a curve of points, two parameters
// as a point on a pad, and a table position as its wave.
import {afterEach, describe, expect, it} from 'vitest';
import {Curve} from '@webmusic/kernel/message';
import {ModuleAudioEnvironment, ParameterPad, ParameterWavetable, PublishedParameter, moduleControlOf, parseMessage, parseModuleProject, type Message, type ModuleControl} from '@webmusic/kernel/module';
import {CONTROL_KINDS, controlKindOf, controlSize} from '../src/component';
import {controlStyleContract, mountComponent, mountModuleControl, padResponseTrace, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });

/** A module's control as a host hands it to a presenter: a state, what it is sent, and a way to say it changed. */
function shown(kind: string, initial: Record<string, unknown>, live?: () => unknown) {
  let state = initial;
  const sent: Message[] = [], listeners = new Set<() => void>();
  const control: ModuleControl = {kind, snapshot: () => state as never, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    interact: message => { sent.push(message); }, ...(live ? {live: () => live() as never} : {})};
  return {control, sent, set: (next: Record<string, unknown>) => { state = next; for (const listener of [...listeners]) listener(); }};
}
const box = (element: Element, width = 200, height = 100) => {
  element.getBoundingClientRect = () => ({left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({})}) as DOMRect;
};
const pointer = (target: Element, type: string, x: number, y: number) => {
  const event = new MouseEvent(type, {clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true});
  Object.defineProperty(event, 'pointerId', {value: 1});
  target.dispatchEvent(event);
};
const numbers = (message: Message) => message.atoms.map(atom => atom.value as number);

describe('the drawn control kinds (DEC-105)', () => {
  it('are kinds of their own, each with a size and its presenter\'s parts', () => {
    expect(CONTROL_KINDS).toEqual(expect.arrayContaining(['curve', 'pad', 'wavetable']));
    expect([controlKindOf({plugin: {id: Curve.type}, config: {}}), controlKindOf({plugin: {id: ParameterPad.type}, config: {}}), controlKindOf({plugin: {id: ParameterWavetable.type}, config: {}})]).toEqual(['curve', 'pad', 'wavetable']);
    expect([controlSize('curve'), controlSize('pad'), controlSize('wavetable')]).toEqual([{width: 192, height: 96}, {width: 160, height: 96}, {width: 128, height: 64}]);
    expect(controlStyleContract('curve')!.parts.map(part => part.name)).toEqual(expect.arrayContaining(['curve-root', 'curve-line', 'curve-point', 'curve-bend']));
    expect(controlStyleContract('pad')!.parts.map(part => part.name)).toEqual(expect.arrayContaining(['pad-root', 'pad-trace', 'pad-point', 'pad-reach', 'pad-live']));
    expect(controlStyleContract('wavetable')!.parts.map(part => part.name)).toEqual(expect.arrayContaining(['wavetable-root', 'wavetable-line', 'wavetable-frames', 'wavetable-live']));
  });

  it('draws the response of a filter for a pad: flat and falling, a peak with resonance, and each kind its own', () => {
    const x = {value: 1000, min: 20, max: 20000, scale: 'logarithmic' as const}, y = (value: number) => ({value, min: 0, max: 1});
    const decibels = (level: number) => level * 60 - 36;
    const low = padResponseTrace('lowpass', x, y(0));
    expect(low).toHaveLength(65);
    expect([low[0]!.x, low.at(-1)!.x]).toEqual([0, 1]);
    // Well under the corner a lowpass passes everything; at the corner a quality of a half is six decibels down; above, it falls.
    expect(decibels(low[0]!.y)).toBeCloseTo(0, 1);
    const corner = Math.round(64 * Math.log(1000 / 20) / Math.log(1000));
    expect(decibels(low[corner]!.y)).toBeCloseTo(-6, 0);
    expect(low.at(-1)!.y).toBe(0);
    // Resonance raises a peak at the corner.
    const sharp = padResponseTrace('lowpass', x, y(1));
    expect(decibels(Math.max(...sharp.map(point => point.y)))).toBeGreaterThan(18);
    // A highpass is its mirror; a bandpass is at its top at the corner; a notch is at its bottom there.
    const high = padResponseTrace('highpass', x, y(0));
    expect([high[0]!.y, decibels(high.at(-1)!.y)]).toEqual([0, expect.closeTo(0, 1)]);
    const band = padResponseTrace('bandpass', x, y(0.5));
    expect(band.indexOf(band.reduce((best, point) => point.y > best.y ? point : best))).toBe(corner);
    const notch = padResponseTrace('notch', x, y(0.5));
    expect(notch.indexOf(notch.reduce((best, point) => point.y < best.y ? point : best))).toBe(corner);
    // A linear direction, and a corner outside the range, are still a line across the pad.
    expect(padResponseTrace('lowpass', {value: 5, min: 0, max: 1}, y(0)).every(point => Number.isFinite(point.y))).toBe(true);
  });

  it('shows a pad of two values with a response under its point, and writes both back', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const axis = (value: number, min: number, max: number, scale = 'linear', label = '', unit = '') => ({value, min, max, scale, label, unit});
    const pad = shown('pad', {x: axis(200, 20, 20000, 'logarithmic', 'Cutoff', 'hertz'), y: axis(0.5, 0, 1, 'linear', 'Resonance'), response: 'lowpass', disabled: false,
      modulation: {x: {min: 100, max: 400}}}, () => ({x: 300}));
    const view = mountModuleControl(host, 'pad', {label: 'Filter'});
    const frame = host.querySelector<HTMLElement>('[part~="pad-plot"]')!;
    // With no module yet it is drawn disabled.
    expect([frame.getAttribute('aria-label'), frame.getAttribute('aria-disabled'), host.querySelector<HTMLElement>('[part~="pad-root"]')!.dataset.fill]).toEqual(['Filter', 'true', 'true']);
    view.refresh(pad.control);
    expect([frame.getAttribute('aria-disabled'), frame.getAttribute('aria-valuetext')]).toEqual(['false', 'Cutoff 200 hertz, Resonance 0.5']);
    expect(host.querySelector('[part~="pad-trace"]')!.getAttribute('d')!.split('L')).toHaveLength(65);
    expect(host.querySelector('[part~="pad-reach"]')!.getAttribute('visibility')).toBe('visible');
    box(host.querySelector('[part~="pad-area"]')!);
    pointer(frame, 'pointerdown', 200 * 2 / 3, 25);
    // The point first, then that it is held (DEC-188).
    expect(pad.sent.map(item => item.selector)).toEqual(['list', 'press']);
    const [x, y] = numbers(pad.sent[0]!);
    expect([pad.sent[0]!.selector, Math.round(x!), y]).toEqual(['list', 2000, 0.75]);
    // A pad with no response draws no line.
    pad.set({x: axis(200, 20, 20000, 'logarithmic'), y: axis(0.5, 0, 1), disabled: false});
    expect(host.querySelector('[part~="pad-trace"]')!.getAttribute('d')).toBe('');
    view.destroy();
    expect(host.querySelector('[part~="pad-root"]')).toBeNull();
  });

  it('shows a wave at its position over its table, and a curve as its points, each written back as its module reads it', () => {
    const host = document.body.appendChild(document.createElement('div')), other = document.body.appendChild(document.createElement('div'));
    const wave = shown('wavetable', {value: 0.5, min: 0, max: 1, frames: [[0, 1, 0, -1], [1, 1, -1, -1]], table: 0, disabled: false});
    const view = mountModuleControl(host, 'wavetable', {label: 'Oscillator A'});
    view.refresh(wave.control);
    // Halfway through the table, halfway back in its stack (DEC-177).
    expect(host.querySelector('[part~="wavetable-line"]')!.getAttribute('d')).toBe('M12 41.5L30.5 28L49 68.5L67.5 82L86 41.5');
    const ghosts = () => [...host.querySelectorAll('[part~="wavetable-frames"] path')];
    const first = ghosts()[0];
    // The same table is drawn once; another table is drawn again.
    wave.set({value: 0, min: 0, max: 1, frames: [[0, 1, 0, -1], [1, 1, -1, -1]], table: 0, disabled: false});
    expect(ghosts()[0]).toBe(first);
    wave.set({value: 0, min: 0, max: 1, frames: [[-1, 1]], table: 1, disabled: false});
    // A table of one frame has no stack behind its wave.
    expect([ghosts().length, ghosts()[0] === first]).toEqual([0, false]);
    host.querySelector<HTMLElement>('[part~="wavetable-plot"]')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true, cancelable: true}));
    expect([wave.sent[0]!.selector, numbers(wave.sent[0]!)]).toEqual(['float', [1]]);

    const curve = shown('curve', {points: [{x: 0, y: 0, bend: 0}, {x: 0.5, y: 1, bend: 0}, {x: 1, y: 0, bend: 0}], most: 64});
    const drawn = mountModuleControl(other, 'curve', {label: 'LFO shape'});
    drawn.refresh(curve.control);
    expect(other.querySelectorAll('[part~="curve-point"]')).toHaveLength(3);
    other.querySelectorAll<HTMLElement>('[part~="curve-point"]')[1]!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true}));
    expect([curve.sent[0]!.selector, numbers(curve.sent[0]!)]).toEqual(['list', [0, 0, 0, 0.5, 0.9, 0, 1, 0, 0]]);
    view.destroy(); drawn.destroy();
  });
});

describe('drawn controls in a mounted component (DEC-105)', () => {
  const project = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arabesque-drawn', contexts: [{id: 'root'}],
    modules: [
      {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200, Q: 2}}},
      {id: 'pad', contextId: 'root', label: 'pad', plugin: {id: ParameterPad.type, version: '1.0.0'}, config: {module: 'filter', x: 'frequency', y: 'Q', response: 'lowpass'}},
      {id: 'pos', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'pos', min: 0, max: 1, value: 0.25}},
      {id: 'wave', contextId: 'root', label: 'wave', plugin: {id: ParameterWavetable.type, version: '1.0.0'}, config: {module: 'pos', parameter: 'pos', frames: [[0, 1, 0, -1], [1, 1, -1, -1]]}},
      {id: 'shape', contextId: 'root', label: 'curve', plugin: {id: Curve.type, version: '1.0.0'}, config: {points: [[0, 0], [0.5, 1], [1, 0]]}},
      {id: 'lfo', contextId: 'root', plugin: {id: 'webmusic.lfo', version: '1.0.0'}, config: {frequency: 2, run: 'free'}},
    ],
    connections: [{id: 'c1', kind: 'message', from: {moduleId: 'shape', port: 'curve'}, to: {moduleId: 'lfo', port: 'shape'}}],
    layout: {modules: [], presentation: [{moduleId: 'pad', x: 0, y: 0}, {moduleId: 'wave', x: 176, y: 0}, {moduleId: 'shape', x: 320, y: 0}]}});

  it('shows each in a box of its own size, and what is drawn reaches the modules it is for', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const errors: unknown[] = [];
    const handle = mountComponent(host, project(), {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: error => errors.push(error)});
    handles.push(handle);
    await handle.ready;
    expect(errors).toEqual([]);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    const sizes = [...host.querySelectorAll<HTMLElement>('.wmc__item')].map(item => [item.style.width, item.style.height]);
    expect(sizes).toEqual([['160px', '96px'], ['128px', '64px'], ['192px', '96px']]);
    const value = (module: string, parameter: string) => handle.runtime.getModule(module)!.params!.get(parameter)!.snapshot.baseValue;
    // The pad sets the filter's two parameters, and shows a write made to either.
    moduleControlOf(handle.runtime.getModule('pad'))!.interact(parseMessage('400 6'));
    expect([value('filter', 'frequency'), value('filter', 'Q')]).toEqual([400, 6]);
    expect(host.querySelector('[part~="pad-trace"]')!.getAttribute('d')).not.toBe('');
    // The wave moves the position it shows.
    moduleControlOf(handle.runtime.getModule('wave'))!.interact(parseMessage('1'));
    expect(value('pos', 'pos')).toBe(1);
    expect(host.querySelector('[part~="wavetable-line"]')!.getAttribute('d')).toBe('M24 10L42.5 10L61 64L79.5 64L98 10');
    // A curve that is drawn is the cycle the oscillator plays from then on, and both are saved with the project.
    expect(value('lfo', 'waveform')).toBe(0);
    moduleControlOf(handle.runtime.getModule('shape'))!.interact(parseMessage('0 1 0 0.5 1 0 0.5 0 0 1 0 0'));
    expect(value('lfo', 'waveform')).toBe(4);
    const saved = await handle.save();
    const config = (id: string) => saved.modules.find(record => record.id === id)!.config;
    expect(config('shape').points).toEqual([[0, 1], [0.5, 1], [0.5, 0], [1, 0]]);
    expect([config('lfo').waveform, config('lfo').shape]).toEqual(['custom', [[0, 1], [0.5, 1], [0.5, 0], [1, 0]]]);
    // Opened again, the oscillator plays the drawn cycle with no curve sent.
    handle.destroy();
    const again = mountComponent(document.body.appendChild(document.createElement('div')), saved, {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: error => errors.push(error)});
    handles.push(again);
    await again.ready;
    expect([errors, again.runtime.snapshot().unresolved, again.runtime.getModule('lfo')!.params!.get('waveform')!.snapshot.baseValue]).toEqual([[], [], 4]);
  });
});
