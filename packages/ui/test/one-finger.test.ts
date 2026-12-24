// @vitest-environment jsdom
// What is dragged follows the finger that pressed it until that finger leaves.
// Another one on it meanwhile changes nothing: neither its press nor its moves
// nor its lift reach what the first one holds.
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {declaredStyle} from '../../../test/declared-style';
import {mountButton, mountCurve, mountDial, mountModulationMatrix, mountMultislider, mountNodes, mountNumber, mountPad, mountRangeSlider, mountSlider, mountWavetable} from '../src/controls';
import {mountEnvelope} from '../src/envelope';
import {mountEq} from '../src/eq';
import {mountFlowLane} from '../src/harmony';
import {mountSpectroscope, mountTrace} from '../src/signal';
import {mountTimeline} from '../src/timeline';

/** Pointer capture, which jsdom has not: what each finger is held by. */
const capture = new Map<number, Element>();
beforeEach(() => {
  // A drag that is told once a frame is told when the finger leaves: no frame passes here.
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  Object.assign(Element.prototype, {
    setPointerCapture(this: Element, id: number) { capture.set(id, this); },
    releasePointerCapture(this: Element, id: number) { if (capture.get(id) === this) capture.delete(id); },
  });
});
afterEach(() => {
  for (const name of ['setPointerCapture', 'releasePointerCapture']) Reflect.deleteProperty(Element.prototype, name);
  capture.clear();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What a finger does, as a browser sends it: to the element that holds it, or else to what it is on. The second is never the first on the screen. Gives whether the page keeps the event. */
function finger(id: number, on: Element, type: string, clientX = 0, clientY = 0): boolean {
  const event = (name: string) => new PointerEvent(name, {pointerId: id, pointerType: 'touch', isPrimary: id !== 2, clientX, clientY, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true});
  const target = capture.get(id) ?? on;
  const kept = target.dispatchEvent(event(type));
  if ((type === 'pointerup' || type === 'pointercancel') && capture.delete(id)) target.dispatchEvent(event('lostpointercapture'));
  return kept;
}

function host(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}
/** 200 by 100 px at the corner of the page, as a browser would lay it out. */
function lay<T extends Element>(element: T): T {
  element.getBoundingClientRect = () => ({left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, x: 0, y: 0, toJSON: () => ({})}) as DOMRect;
  return element;
}
const part = (root: ParentNode, name: string, index = 0) => root.querySelectorAll<HTMLElement>(`[part~="${name}"]`)[index]!;

type Say = (...what: unknown[]) => void;
type Mounted = {update?(): void; destroy(): void};
let mounted: Mounted;
const mount = <T extends Mounted>(handle: T): T => { mounted = handle; return handle; };
/** Whether what is mounted is disabled, for each that can be. */
let disabled = false;
const disable = (on: boolean): void => { disabled = on; mounted.update?.(); };
beforeEach(() => { disabled = false; });
const between = () => ({value: 50, min: 0, max: 100, disabled});
const reached = () => ({...between(), modulation: {min: 40, max: 60, depth: 10, editing: true}});
/** Everything of the kit one finger drags, on a binding that writes down what it is told: each gives where to press. */
const dragged: Record<string, (say: Say) => Element> = {
  'a button that is held': say => mount(mountButton(host(), {snapshot: () => ({disabled}), press: () => say('press'), release: () => say('release')})).element.querySelector('button')!,
  'a number box': say => mount(mountNumber(host(), {snapshot: between, setValue: say})).element.querySelector('input')!,
  'a slider': say => lay(mount(mountSlider(host(), {snapshot: between, setValue: say})).element.querySelector('.wui-fader')!),
  'a dial': say => lay(mount(mountDial(host(), {snapshot: between, setValue: say})).element.querySelector('.wui-knob')!),
  'the depth a dial is modulated by': say => lay(mount(mountDial(host(), {snapshot: reached, setValue: () => {}, setDepth: say})).element).querySelector('.wui-knob')!,
  'the depth a slider is modulated by': say => lay(mount(mountSlider(host(), {snapshot: reached, setValue: () => {}, setDepth: say})).element).querySelector('.wui-fader')!,
  'a row of bars': say => lay(mount(mountMultislider(host(), {snapshot: () => ({values: [0, 0, 0, 0], min: 0, max: 100, disabled}), setValues: say})).element),
  'a map of nodes': say => lay(part(mount(mountNodes(host(), {snapshot: () => ({nodes: [{x: .5, y: .5, radius: .5}], cursor: {x: .5, y: .5}, disabled}), setCursor: say})).element, 'nodes-pad')),
  'a point of a curve': say => {
    const {element} = mount(mountCurve(host(), {snapshot: () => ({points: [{x: 0, y: 0}, {x: .5, y: 1}, {x: 1, y: 0}], disabled}), setPoints: points => say(points[1])}));
    lay(part(element, 'curve-area'));
    return part(element, 'curve-point', 1);
  },
  'a pad that is held': say => {
    const axis = {value: .5, min: 0, max: 1};
    const {element} = mount(mountPad(host(), {snapshot: () => ({x: axis, y: axis, disabled}), setValue: say, setPressed: say}));
    lay(part(element, 'pad-area'));
    return part(element, 'pad-plot');
  },
  'a wavetable': say => {
    const {element} = mount(mountWavetable(host(), {snapshot: () => ({frames: [[0, 1], [1, 0]], ...between()}), setValue: say}));
    lay(part(element, 'wavetable-area'));
    return part(element, 'wavetable-plot');
  },
  'a range': say => lay(part(mount(mountRangeSlider(host(), {snapshot: () => ({low: 10, high: 90, min: 0, max: 100, disabled}), setSpan: say})).element, 'range-track')),
  'a cell of a modulation matrix': say =>
    lay(part(mount(mountModulationMatrix(host(), {snapshot: () => ({columns: [{label: 'Cutoff'}], rows: [{label: 'LFO'}], depths: [[0]], disabled}), setDepth: say})).element, 'modmatrix-cell')),
  'an envelope': say => {
    const {element} = mount(mountEnvelope(host(), {snapshot: () => ({envelope: {attack: .2, decay: .2, sustain: .5, release: .2}, ranges: {attackMax: 1, decayMax: 1, releaseMax: 1}, disabled}), setEnvelope: say}));
    lay(element.querySelector('svg')!);
    return element.querySelector('[data-h="s"]')!;
  },
  'an equalizer': say => {
    const {element} = mount(mountEq(host(), {snapshot: () => ({bands: [{frequency: 1000, gain: 0, q: 1}], disabled}), setBand: say}));
    lay(element.querySelector('svg')!);
    return element.querySelector('[data-i="0"]')!;
  },
  'the cursor of a trace': say => lay(mount(mountTrace(host(), {read: () => ({samples: [0, 1], cursor: .5}), setCursor: say}, {animate: false})).element),
  'the cursor of a spectrum': say => lay(mount(mountSpectroscope(host(), {read: () => ({magnitudes: new Float32Array(16), sampleRate: 48000, cursor: 1000}), setCursor: say}, {animate: false})).element),
  'a region of a timeline': say => {
    const handle = mount(mountTimeline(host(), {snapshot: () => ({duration: 10, regions: [{id: 'a', start: 2, end: 6, label: 'Arabesque'}], disabled}), moveRegion: (_, start) => say(start)}));
    lay(handle.lane);
    return lay(handle.regionElement('a')!);
  },
  'a reel of harmony': say =>
    lay(mount(mountFlowLane(host(), {snapshot: () => ({bands: [{id: 'a', start: 0, end: 10, stampStart: 0, stampEnd: 20, primary: 'E'}], span: {start: 0, end: 10}, now: 5, disabled}), seek: say}, {scale: 10, fallbackWidth: 200})).viewport),
};

/** The first finger presses, goes to two other places and lifts there. */
function drag(on: Element, meanwhile: () => void = () => {}): void {
  finger(1, on, 'pointerdown', 40, 80);
  finger(1, on, 'pointermove', 60, 60);
  meanwhile();
  finger(1, on, 'pointermove', 80, 40);
  finger(1, on, 'pointerup', 80, 40);
}
/** Another one, away from the first. */
function another(on: Element, end: 'pointerup' | 'pointercancel' = 'pointerup'): void {
  finger(2, on, 'pointerdown', 160, 20);
  finger(2, on, 'pointermove', 170, 10);
  finger(2, on, end, 170, 10);
}

it.each(Object.keys(dragged))('%s follows the finger that pressed it until that one lifts, whatever another does', name => {
  const told = (play: (on: Element) => void): unknown[] => {
    const said: unknown[] = [];
    play(dragged[name]!((...what) => { said.push(what); }));
    return said;
  };
  const alone = told(on => drag(on));
  expect(alone.length).toBeGreaterThan(0);
  expect(told(on => drag(on, () => another(on)))).toEqual(alone);
  expect(told(on => drag(on, () => another(on, 'pointercancel')))).toEqual(alone);
});

/** The way a finger still scrolls the page from it, across what it is dragged along: `touch-action` where that is not `none`. */
const scrolls: Record<string, string> = {'a number box': 'pan-x', 'a region of a timeline': 'pan-y', 'a reel of harmony': 'pan-y'};
it.each(Object.keys(dragged))('%s keeps its finger, where the browser would else take it to scroll the page', name => {
  let says: string | undefined;
  for (let at = dragged[name]!(() => {}) as HTMLElement | null; at && !says; at = at.parentElement) says = at.style.touchAction || declaredStyle(at, 'touch-action');
  expect(says).toBe(scrolls[name] ?? 'none');
});

it.each(Object.keys(dragged))('%s keeps the mouse that drags it from selecting the page’s text, and from dragging what is selected', name => {
  const on = dragged[name]!(() => {});
  const starts = (): boolean[] => ['selectstart', 'dragstart'].map(type => on.dispatchEvent(new Event(type, {bubbles: true, cancelable: true})));
  // A press the control takes from the page starts neither.
  if (finger(1, on, 'pointerdown', 40, 80)) expect(starts()).toEqual([false, false]);
  finger(1, on, 'pointerup', 40, 80);
  expect(starts()).toEqual([true, true]);
});

it.each(Object.keys(dragged))('%s is dragged with the first button of the mouse alone', name => {
  const said: unknown[][] = [];
  const on = dragged[name]!((...what) => { said.push(what); });
  for (const [type, clientX, clientY] of [['pointerdown', 40, 80], ['pointermove', 60, 60], ['pointerup', 80, 40]] as const) {
    on.dispatchEvent(new PointerEvent(type, {pointerId: 1, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 2, buttons: type === 'pointerup' ? 0 : 2, clientX, clientY, bubbles: true, cancelable: true}));
  }
  vi.runOnlyPendingTimers();
  expect(said).toEqual([]);
});

it.each(Object.keys(dragged))('%s hears no more of the finger on it once it is destroyed, and leaves nothing on the page', name => {
  const count = [document, window].map(target => [vi.spyOn(target, 'addEventListener'), vi.spyOn(target, 'removeEventListener')] as const);
  const said: unknown[] = [];
  finger(1, dragged[name]!((...what) => { said.push(what); }), 'pointerdown', 40, 80);
  finger(1, document.body, 'pointermove', 60, 60);
  mounted.destroy();
  capture.clear();
  const told = said.length;
  expect(count.map(([added, removed]) => added.mock.calls.length - removed.mock.calls.length)).toEqual([0, 0]);
  finger(1, document.body, 'pointerup', 80, 40);
  expect(said.length).toBe(told);
});

/** Those whose value is where the pointer is on them. */
const byPlace = ['a slider', 'a dial', 'the depth a dial is modulated by', 'the depth a slider is modulated by'];
it.each(byPlace)('%s that is taken out of its page under the finger is not moved by its lift', name => {
  const said: unknown[][] = [];
  const on = dragged[name]!((...what) => { said.push(what); });
  // Out of the page a browser lays nothing out.
  const laid = on.getBoundingClientRect;
  on.getBoundingClientRect = () => on.isConnected ? laid.call(on) : new DOMRect();
  finger(1, on, 'pointerdown', 40, 80);
  finger(1, on, 'pointermove', 60, 60);
  const told = said.length;
  document.body.replaceChildren();
  capture.clear();
  finger(1, document.body, 'pointerup', 620, 5);
  expect(said.slice(told)).toEqual([]);
});

it.each(Object.keys(dragged))('%s whose drag ended under a dialog, where nobody hears it, follows the next press as it does any other', name => {
  // The mouse, which is the same pointer again, and the first finger on a screen, which has another number each time.
  for (const [pointerType, next] of [['mouse', 1], ['touch', 3]] as const) {
    const play = (on: Element, pointerId: number, types: readonly string[], far = 20) => {
      types.forEach((type, step) => on.dispatchEvent(new PointerEvent(type, {pointerId, pointerType, isPrimary: true, buttons: type === 'pointerup' ? 0 : 1, clientX: 40 + step * far, clientY: 80 - step * far, bubbles: true, cancelable: true})));
      vi.runOnlyPendingTimers();
    };
    const said: unknown[][] = [], say: Say = (...what) => { said.push(what); };
    const whole = ['pointerdown', 'pointermove', 'pointerup'];
    play(dragged[name]!(say), 1, whole);
    const alone = said.splice(0), on = dragged[name]!(say);
    expect(alone.length).toBeGreaterThan(0);
    play(on, 1, ['pointerdown', 'pointermove'], 9);
    said.length = 0;
    play(on, next, whole);
    // It says as much as it does alone, and before that what was held is let go of.
    expect(said.length).toBeGreaterThanOrEqual(alone.length);
  }
});

/** Read-outs, which are drawn as long as they are there. */
const always = ['the cursor of a trace', 'the cursor of a spectrum'];
it.each(Object.keys(dragged).filter(name => !always.includes(name)))('%s gives its drag up when it is disabled under the finger', name => {
  const said: unknown[][] = [];
  const on = dragged[name]!((...what) => { said.push(what); });
  finger(1, on, 'pointerdown', 40, 80);
  finger(1, on, 'pointermove', 60, 60);
  vi.runOnlyPendingTimers();
  disable(true);
  const told = said.length;
  finger(1, on, 'pointermove', 80, 40);
  vi.runOnlyPendingTimers();
  // Nor does it take up again a drag it gave up.
  disable(false);
  finger(1, on, 'pointermove', 100, 20);
  finger(1, on, 'pointerup', 100, 20);
  vi.runOnlyPendingTimers();
  expect(said.slice(told)).toEqual([]);
  drag(on);
  expect(said.length).toBeGreaterThan(told);
});

/** These hear their keys through an `input` or a `button` of the browser, which is disabled with them, or have none. */
const native = ['the depth a dial is modulated by', 'the depth a slider is modulated by', 'an envelope', 'an equalizer', 'a region of a timeline'];
it.each(Object.keys(dragged).filter(name => ![...always, ...native].includes(name)))('%s is changed by no key while it is disabled', name => {
  const said: unknown[][] = [];
  dragged[name]!((...what) => { said.push(what); });
  const press = (): void => {
    for (const on of document.body.querySelectorAll('[tabindex], input:not(:disabled), button:not(:disabled)')) {
      for (const key of ['ArrowUp', 'ArrowRight', 'PageUp', 'Home', 'Enter', ' ', 'Delete']) on.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
    }
    vi.runOnlyPendingTimers();
  };
  disable(true);
  press();
  expect(said).toEqual([]);
  disable(false);
  press();
  expect(said.length).toBeGreaterThan(0);
});

it('each cell of a modulation matrix follows a finger of its own', () => {
  const setDepth = vi.fn();
  const {element} = mountModulationMatrix(host(), {snapshot: () => ({columns: [{label: 'Cutoff'}, {label: 'Pan'}], rows: [{label: 'LFO'}], depths: [[0, 0]]}), setDepth});
  drag(lay(part(element, 'modmatrix-cell')), () => another(lay(part(element, 'modmatrix-cell', 1))));
  expect(setDepth.mock.calls).toEqual([[0, 0, .2], [1, 0, .1], [0, 0, .4]]);
  expect(element.querySelector('[data-active]')).toBeNull();
});

/** The browser takes the finger from what leaves the page, and tells only the page. */
function moveInThePage(): void { document.body.append(document.body.firstElementChild!); capture.clear(); }
it.each(Object.keys(dragged))('%s that is moved in the page under a finger follows the next one', name => {
  const said: unknown[][] = [];
  const on = dragged[name]!((...what) => { said.push(what); });
  finger(1, on, 'pointerdown', 40, 80);
  finger(1, on, 'pointermove', 60, 60);
  moveInThePage();
  finger(1, document.body, 'pointerup', 80, 40);
  vi.runOnlyPendingTimers();
  mounted.update?.();
  said.length = 0;
  finger(3, on, 'pointerdown', 40, 80);
  finger(3, on, 'pointermove', 60, 60);
  finger(3, on, 'pointerup', 80, 40);
  expect(said.length).toBeGreaterThan(0);
});

it('a control moved in the page under a finger lets go when that finger lifts, or with the next one if nobody heard it', () => {
  const said: unknown[] = [];
  const pad = dragged['a pad that is held']!((...what) => { said.push(what); });
  finger(1, pad, 'pointerdown', 40, 80);
  moveInThePage();
  finger(1, document.body, 'pointerup', 160, 20);
  expect(said.splice(0)).toEqual([[.2, .2], [true], [false]]);
  finger(1, pad, 'pointerdown', 40, 80);
  moveInThePage();
  finger(3, pad, 'pointerdown', 160, 20);
  finger(3, pad, 'pointerup', 160, 20);
  // The press whose end nobody heard ends there, so that the next one is heard as another.
  expect(said).toEqual([[.2, .2], [true], [false], [.8, .8], [true], [false]]);
});
