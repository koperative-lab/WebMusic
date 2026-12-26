// @vitest-environment jsdom
// Safari finds no next stop from what was pressed inside the control that has
// the focus, where that control is in a shadow tree, and Tab stays on it for
// good. A test page has no Tab to press, so this holds each control that is
// pressed on its drawing to what frees Tab: it takes the focus anew.
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {mountCanvas, mountCurve, mountDial, mountList, mountNodes, mountPad, mountPresetGrid, mountSlider, mountTabs, mountWavetable} from '../src/controls';
import {mountFlowLane, mountNameplate} from '../src/harmony';
import {mountKeyboard} from '../src/keyboard';
import {mountSpectroscope, mountTrace} from '../src/signal';
import {letTabLeave, mountScrollRegion, mountSurfaceSlider} from '../src/stage';

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

const noop = (): void => {};
const range = {snapshot: () => ({value: 40, min: 0, max: 127}), setValue: noop};
/** A skin drawn with a node of its own. */
const skin = {mount: (root: HTMLElement) => { const node = root.appendChild(document.createElement('i')); return {paint: noop, destroy: () => node.remove()}; }};
const choice = {snapshot: () => ({items: ['Opening', 'Theme'], index: 1}), select: noop};
const axis = {value: .5, min: 0, max: 1};
const drawing = {attach: () => noop, frame: noop, resize: noop, pointer: noop};

const CONTROLS: Record<string, (root: ShadowRoot) => {destroy(): void}> = {
  dial: root => mountDial(root, range),
  'a dial with a skin': root => mountDial(root, range, {skin}),
  'a slider with a skin': root => mountSlider(root, range, {skin}),
  pad: root => mountPad(root, {snapshot: () => ({x: axis, y: axis}), setValue: noop}),
  wavetable: root => mountWavetable(root, {snapshot: () => ({frames: [[0, 1], [1, 0]], value: .5, min: 0, max: 1}), setValue: noop}),
  curve: root => mountCurve(root, {snapshot: () => ({points: [{x: 0, y: 0}, {x: 1, y: 0}]}), setPoints: noop}),
  nodes: root => mountNodes(root, {snapshot: () => ({nodes: [{x: .2, y: .2, radius: .3}], cursor: {x: .5, y: .5}}), setCursor: noop}),
  list: root => mountList(root, choice),
  tabs: root => mountTabs(root, choice),
  presets: root => mountPresetGrid(root, {snapshot: () => ({count: 2, stored: [1], current: 1}), recall: noop, store: noop}),
  nameplate: root => mountNameplate(root as never, {snapshot: () => ({primary: {symbol: 'Am7'}})}, {stableLayout: true}),
  canvas: root => mountCanvas(root, {snapshot: () => ({pointer: true}), surface: () => drawing}),
  trace: root => mountTrace(root as never, {read: () => ({samples: [0, 1]}), setCursor: noop}, {animate: false}),
  spectroscope: root => mountSpectroscope(root as never, {read: () => ({magnitudes: [0, 1], sampleRate: 48000}), setCursor: noop}, {animate: false}),
  keyboard: root => mountKeyboard(root as never, {snapshot: () => ({marks: []}), setNote: noop}),
  'a keyboard fitted to its width': root => mountKeyboard(root as never, {snapshot: () => ({marks: []}), setNote: noop}, {fitToWidth: true}),
  'flow lane': root => mountFlowLane(root as never, {snapshot: () => ({bands: [], now: 0}), seek: noop}, {animate: false}),
  'surface slider': root => {
    const frame = root.appendChild(document.createElement('div'));
    frame.append(document.createElement('canvas'));
    return mountSurfaceSlider(frame, {snapshot: () => ({minimum: 0, maximum: 1, value: 0}), valueAt: () => 0, commit: noop});
  },
};

it.each(Object.keys(CONTROLS))('%s lets Tab leave after a press on its drawing, and tells nobody of a focus that did not move', name => {
  const host = document.body.appendChild(document.createElement('div')), root = host.attachShadow({mode: 'open'});
  // jsdom lays nothing out: a press finds no key.
  Object.assign(root, {elementFromPoint: () => null});
  const handle = CONTROLS[name]!(root);
  const control = root.querySelector<HTMLElement>('[tabindex="0"]')!, drawn = control.firstElementChild ?? control;
  const press = (on: Element) => on.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, composed: true, cancelable: true, pointerId: 1, isPrimary: true}));
  const tab = (init: KeyboardEventInit = {}) => { const event = new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, composed: true, cancelable: true, ...init}); control.dispatchEvent(event); return event; };
  press(drawn);
  control.focus();
  const told: string[] = [];
  for (const type of ['blur', 'focus', 'focusin', 'focusout']) for (const place of [control, document]) place.addEventListener(type, () => told.push(type), true);
  const focus = vi.spyOn(control, 'focus'), blur = vi.spyOn(control, 'blur');
  const went = tab({shiftKey: true});
  expect(went.defaultPrevented).toBe(false);
  expect([blur.mock.calls.length, focus.mock.calls.length, root.activeElement === control, told]).toEqual([1, 1, true, []]);
  // Once: nothing is left in the way of the next Tab.
  tab();
  expect(blur).toHaveBeenCalledTimes(1);
  // What really moves the focus is told as ever.
  control.blur();
  expect(told.length).toBeGreaterThan(0);
  press(drawn);
  handle.destroy();
});

it('a scroll region lets Tab leave after a press on what it holds, and leaves the fields and controls of the page alone', () => {
  const region = document.body.appendChild(document.createElement('div'));
  region.innerHTML = '<p>Words</p><input><div tabindex="0"><b>Own</b></div>';
  const handle = mountScrollRegion(region), taken = vi.spyOn(HTMLElement.prototype, 'blur');
  const leaves = (control: HTMLElement, on: Element) => {
    taken.mockClear();
    on.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
    control.focus();
    control.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true}));
    return taken.mock.calls.length;
  };
  const field = region.querySelector('input')!, own = region.querySelector<HTMLElement>('[tabindex="0"]')!;
  expect([leaves(region, region.querySelector('p')!), leaves(field, field), leaves(own, own.firstElementChild!)]).toEqual([1, 0, 0]);
  handle.destroy();
  region.tabIndex = 0;
  expect(leaves(region, region.querySelector('p')!)).toBe(0);
});

it('a slider that has gone leaves the Tab of its element alone', () => {
  const element = document.body.appendChild(document.createElement('div'));
  element.append(document.createElement('canvas'));
  element.tabIndex = 0;
  const slider = mountSurfaceSlider(element, {snapshot: () => ({minimum: 0, maximum: 1, value: 0}), valueAt: () => 0, commit: noop});
  element.focus();
  element.firstElementChild!.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
  slider.destroy();
  const blur = vi.spyOn(element, 'blur');
  element.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true}));
  expect(blur).not.toHaveBeenCalled();
});

it('lets Tab leave a control that has drawn anew what was pressed', () => {
  const root = document.body.appendChild(document.createElement('div')).attachShadow({mode: 'open'});
  const control = root.appendChild(document.createElement('div')), key = control.appendChild(document.createElement('i'));
  control.tabIndex = 0;
  const release = letTabLeave(control), focus = vi.spyOn(control, 'focus');
  key.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, composed: true}));
  control.focus();
  control.replaceChildren(document.createElement('i'));
  focus.mockClear();
  control.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, composed: true}));
  expect(focus).toHaveBeenCalledTimes(1);
  release();
});
