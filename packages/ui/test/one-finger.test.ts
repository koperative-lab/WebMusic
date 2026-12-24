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

/** What a finger does, as a browser sends it: to the element that holds it, or else to what it is on. The second is never the first on the screen. */
function finger(id: number, on: Element, type: string, clientX = 0, clientY = 0): void {
  const event = (name: string) => new PointerEvent(name, {pointerId: id, pointerType: 'touch', isPrimary: id !== 2, clientX, clientY, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true});
  const target = capture.get(id) ?? on;
  target.dispatchEvent(event(type));
  if (type !== 'pointerup' && type !== 'pointercancel') return;
  if (capture.delete(id)) target.dispatchEvent(event('lostpointercapture'));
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
let mounted: {destroy(): void};
const mount = <T extends {destroy(): void}>(handle: T): T => { mounted = handle; return handle; };
const between = {value: 50, min: 0, max: 100};
/** Everything of the kit one finger drags, on a binding that writes down what it is told: each gives where to press. */
const dragged: Record<string, (say: Say) => Element> = {
  'a button that is held': say => mount(mountButton(host(), {snapshot: () => ({}), press: () => say('press'), release: () => say('release')})).element.querySelector('button')!,
  'a number box': say => mount(mountNumber(host(), {snapshot: () => between, setValue: say})).element.querySelector('input')!,
  'a slider': say => lay(mount(mountSlider(host(), {snapshot: () => between, setValue: say})).element.querySelector('.wui-fader')!),
  'a dial': say => lay(mount(mountDial(host(), {snapshot: () => between, setValue: say})).element.querySelector('.wui-knob')!),
  'a row of bars': say => lay(mount(mountMultislider(host(), {snapshot: () => ({values: [0, 0, 0, 0], min: 0, max: 100}), setValues: say})).element),
  'a map of nodes': say => lay(part(mount(mountNodes(host(), {snapshot: () => ({nodes: [{x: .5, y: .5, radius: .5}], cursor: {x: .5, y: .5}}), setCursor: say})).element, 'nodes-pad')),
  'a point of a curve': say => {
    const {element} = mount(mountCurve(host(), {snapshot: () => ({points: [{x: 0, y: 0}, {x: .5, y: 1}, {x: 1, y: 0}]}), setPoints: points => say(points[1])}));
    lay(part(element, 'curve-area'));
    return part(element, 'curve-point', 1);
  },
  'a pad that is held': say => {
    const axis = {value: .5, min: 0, max: 1};
    const {element} = mount(mountPad(host(), {snapshot: () => ({x: axis, y: axis}), setValue: say, setPressed: say}));
    lay(part(element, 'pad-area'));
    return part(element, 'pad-plot');
  },
  'a wavetable': say => {
    const {element} = mount(mountWavetable(host(), {snapshot: () => ({frames: [[0, 1], [1, 0]], ...between}), setValue: say}));
    lay(part(element, 'wavetable-area'));
    return part(element, 'wavetable-plot');
  },
  'a range': say => lay(part(mount(mountRangeSlider(host(), {snapshot: () => ({low: 10, high: 90, min: 0, max: 100}), setSpan: say})).element, 'range-track')),
  'a cell of a modulation matrix': say =>
    lay(part(mount(mountModulationMatrix(host(), {snapshot: () => ({columns: [{label: 'Cutoff'}], rows: [{label: 'LFO'}], depths: [[0]]}), setDepth: say})).element, 'modmatrix-cell')),
  'an envelope': say => {
    const {element} = mount(mountEnvelope(host(), {snapshot: () => ({envelope: {attack: .2, decay: .2, sustain: .5, release: .2}, ranges: {attackMax: 1, decayMax: 1, releaseMax: 1}}), setEnvelope: say}));
    lay(element.querySelector('svg')!);
    return element.querySelector('[data-h="s"]')!;
  },
  'an equalizer': say => {
    const {element} = mount(mountEq(host(), {snapshot: () => ({bands: [{frequency: 1000, gain: 0, q: 1}]}), setBand: say}));
    lay(element.querySelector('svg')!);
    return element.querySelector('[data-i="0"]')!;
  },
  'the cursor of a trace': say => lay(mount(mountTrace(host(), {read: () => ({samples: [0, 1], cursor: .5}), setCursor: say}, {animate: false})).element),
  'the cursor of a spectrum': say => lay(mount(mountSpectroscope(host(), {read: () => ({magnitudes: new Float32Array(16), sampleRate: 48000, cursor: 1000}), setCursor: say}, {animate: false})).element),
  'a region of a timeline': say => {
    const handle = mount(mountTimeline(host(), {snapshot: () => ({duration: 10, regions: [{id: 'a', start: 2, end: 6, label: 'Arabesque'}]}), moveRegion: (_, start) => say(start)}));
    lay(handle.lane);
    return lay(handle.regionElement('a')!);
  },
  'a reel of harmony': say =>
    lay(mount(mountFlowLane(host(), {snapshot: () => ({bands: [{id: 'a', start: 0, end: 10, stampStart: 0, stampEnd: 20, primary: 'E'}], span: {start: 0, end: 10}, now: 5}), seek: say}, {scale: 10, fallbackWidth: 200})).viewport),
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

it.each(Object.keys(dragged))('%s hears no more of the finger on it once it is destroyed, and leaves nothing on the page', name => {
  const added = vi.spyOn(document, 'addEventListener'), removed = vi.spyOn(document, 'removeEventListener');
  const said: unknown[] = [];
  finger(1, dragged[name]!((...what) => { said.push(what); }), 'pointerdown', 40, 80);
  finger(1, document.body, 'pointermove', 60, 60);
  mounted.destroy();
  capture.clear();
  const told = said.length;
  expect(added.mock.calls.length - removed.mock.calls.length).toBe(0);
  finger(1, document.body, 'pointerup', 80, 40);
  expect(said.length).toBe(told);
});

it('each cell of a modulation matrix follows a finger of its own', () => {
  const setDepth = vi.fn();
  const {element} = mountModulationMatrix(host(), {snapshot: () => ({columns: [{label: 'Cutoff'}, {label: 'Pan'}], rows: [{label: 'LFO'}], depths: [[0, 0]]}), setDepth});
  drag(lay(part(element, 'modmatrix-cell')), () => another(lay(part(element, 'modmatrix-cell', 1))));
  expect(setDepth.mock.calls).toEqual([[0, 0, .2], [1, 0, .1], [0, 0, .4]]);
  expect(element.querySelector('[data-active]')).toBeNull();
});

it('a control moved in the page under a finger lets go when that finger lifts, or with the next one if nobody heard it', () => {
  const said: unknown[] = [];
  const pad = dragged['a pad that is held']!((...what) => { said.push(what); });
  /** The browser takes the finger from what leaves the page, and tells only the page. */
  const move = () => { document.body.append(document.body.firstElementChild!); capture.delete(1); };
  finger(1, pad, 'pointerdown', 40, 80);
  move();
  finger(1, document.body, 'pointerup', 160, 20);
  expect(said.splice(0)).toEqual([[.2, .2], [true], [false]]);
  finger(1, pad, 'pointerdown', 40, 80);
  move();
  finger(3, pad, 'pointerdown', 160, 20);
  finger(3, pad, 'pointerup', 160, 20);
  expect(said).toEqual([[.2, .2], [true], [.8, .8], [false]]);
});
