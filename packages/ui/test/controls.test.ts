// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {createControlGlyph, controlsStyle, formatControlNumber, mountButton, mountCanvas, mountMappingOverlay, mountNodes, mountPresetGrid, mountDial, mountDocumentField, mountMatrix, mountMenu, mountMessage, mountMultislider, mountNumber, mountCurve, mountList, mountModulationMatrix, mountPad, mountPlot, mountRangeSlider, mountSlider, mountTabs, mountText, mountToggle, mountWavetable, type CanvasPointer, type RangeState} from '../src/controls';
import {stubPixelRatio} from '../../../test/pixel-ratio';
import {authored} from '../../../test/style-contract';

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });

function host(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

/** A tiny observable store, as a caller would bind. */
function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => { value = next; for (const listener of listeners) listener(); },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

const key = (target: Element, name: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true, ...init}));

describe('single-value controls', () => {
  it('button presses, flashes and follows an active state', () => {
    vi.useFakeTimers();
    const press = vi.fn();
    const handle = mountButton(host(), {snapshot: () => ({active: false}), press}, {flashMs: 50});
    const button = handle.element.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Bang');
    button.click();
    expect(press).toHaveBeenCalledOnce();
    expect(button.dataset.flash).toBe('true');
    vi.advanceTimersByTime(60);
    expect(button.dataset.flash).toBeUndefined();
    handle.flash();
    expect(button.dataset.flash).toBe('true');
    handle.destroy();
    expect(handle.element.isConnected).toBe(false);
  });

  it('toggle inverts and draws a cross when on', () => {
    const state = store({on: false});
    const handle = mountToggle(host(), {snapshot: () => state.get(), setOn: on => state.set({on}), subscribe: state.subscribe}, {label: 'Run'});
    const button = handle.element.querySelector('button')!;
    button.click();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.querySelector('svg')).not.toBeNull();
    button.click();
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('number box steps with keys, takes typed values and clamps', () => {
    const state = store({value: 5, min: 0, max: 10});
    const handle = mountNumber(host(), {snapshot: () => state.get(), setValue: value => state.set({...state.get(), value}), subscribe: state.subscribe});
    const field = handle.element.querySelector('input')!;
    expect(field.getAttribute('role')).toBe('spinbutton');
    key(field, 'ArrowUp');
    key(field, 'PageUp');
    expect(state.get().value).toBe(10);
    field.focus();
    key(field, '3');
    field.value = '3.7';
    key(field, 'Enter');
    expect(state.get().value).toBe(4);
    expect(field.value).toBe('4');
    expect(field.getAttribute('aria-valuemax')).toBe('10');
    expect(formatControlNumber(0.5, true)).toBe('0.5');
    expect(formatControlNumber(2, true)).toBe('2.0');
  });

  it('number box sends nothing when nothing was typed: a click and a blur, or Enter, leave the value as it is', () => {
    // The field shows fewer digits than the value has: its own text sent back would round the value, here to zero.
    const state = store({value: 0.0004, min: 0, max: 1, float: true});
    const sent: number[] = [];
    const handle = mountNumber(host(), {snapshot: () => state.get(), setValue: (value: number) => { sent.push(value); state.set({...state.get(), value}); }, subscribe: state.subscribe});
    const field = handle.element.querySelector('input')!;
    expect(field.value).toBe('0.0');
    // A click without a drag starts typing; leaving the field then says nothing new.
    field.dispatchEvent(new MouseEvent('pointerdown', {button: 0, clientY: 10, bubbles: true}));
    field.dispatchEvent(new MouseEvent('pointerup', {button: 0, clientY: 10, bubbles: true}));
    field.dispatchEvent(new FocusEvent('blur'));
    key(field, 'Enter');
    expect([sent, state.get().value, field.value]).toEqual([[], 0.0004, '0.0']);
    // What is typed is sent, as before.
    field.value = '0.25';
    key(field, 'Enter');
    expect(sent).toEqual([0.25]);
  });

  it('number box keeps what is typed, pasted or erased when its value changes meanwhile', () => {
    const state = store({value: 125, min: 0, max: 1000});
    const handle = mountNumber(host(), {snapshot: () => state.get(), setValue: value => state.set({...state.get(), value}), subscribe: state.subscribe});
    const field = handle.element.querySelector('input')!;
    // Erasing and pasting are typing too, whichever key or menu does them.
    field.value = '12';
    field.dispatchEvent(new Event('input'));
    state.set({...state.get(), value: 7});
    expect(field.value).toBe('12');
    field.dispatchEvent(new FocusEvent('blur'));
    expect([state.get().value, field.value]).toEqual([12, '12']);
    state.set({...state.get(), value: 7});
    expect(field.value).toBe('7');
  });

  it('slider and dial map their 0…1 control onto the value range and speak the value', () => {
    const state = store({value: 64, min: 0, max: 127});
    const binding = {snapshot: () => state.get(), setValue: (value: number) => state.set({...state.get(), value}), subscribe: state.subscribe};
    const slider = mountSlider(host(), binding);
    const dial = mountDial(host(), binding, {label: 'Cutoff'});
    const fader = slider.element.querySelector<HTMLElement>('.wui-fader')!;
    key(fader, 'End');
    expect(state.get().value).toBe(127);
    expect(fader.getAttribute('aria-valuetext')).toBe('127');
    expect(dial.element.querySelector('.wui-control__readout')!.textContent).toBe('127');
    const knob = dial.element.querySelector<HTMLElement>('.wui-knob')!;
    expect(knob.getAttribute('aria-label')).toBe('Cutoff');
    key(knob, 'Home');
    expect(state.get().value).toBe(0);
  });

  it('a dial shows a name under itself only when it is given one (DEC-103)', () => {
    const state = store({value: 64, min: 0, max: 127});
    const binding = {snapshot: () => state.get(), setValue: (value: number) => state.set({...state.get(), value}), subscribe: state.subscribe};
    const plain = mountDial(host(), binding, {label: 'Cutoff'});
    expect(plain.element.querySelector('[part~="dial-caption"]')).toBeNull();
    expect(mountDial(host(), binding, {label: 'Cutoff', caption: '   '}).element.querySelector('[part~="dial-caption"]')).toBeNull();
    const named = mountDial(host(), binding, {label: 'Filter cutoff', caption: ' Cutoff '});
    const caption = named.element.querySelector('[part~="dial-caption"]')!;
    // After the knob and the value; for the eye only, since the knob carries the accessible name.
    expect([...named.element.children].map(node => node.className)).toEqual(['wui-knob', 'wui-control__readout', 'wui-control__caption']);
    expect([caption.textContent, caption.getAttribute('aria-hidden'), caption.getAttribute('part')]).toEqual(['Cutoff', 'true', 'caption dial-caption']);
    expect(named.element.querySelector('.wui-knob')!.getAttribute('aria-label')).toBe('Filter cutoff');
  });

  it('a dial without its readout is the knob alone and still speaks its value (DEC-115)', () => {
    const state = store({value: 0.5, min: 0, max: 1, float: true});
    const binding = {snapshot: () => state.get(), setValue: (value: number) => state.set({...state.get(), value}), subscribe: state.subscribe};
    const bare = mountDial(host(), binding, {label: 'Volume', readout: false});
    expect([...bare.element.children].map(node => node.className)).toEqual(['wui-knob']);
    expect(bare.element.querySelector('[role="slider"]')!.getAttribute('aria-valuetext')).toBe('0.5');
    state.set({...state.get(), value: 0.25});
    expect(bare.element.querySelector('[role="slider"]')!.getAttribute('aria-valuetext')).toBe('0.25');
  });

  it('a drag sets the depth of the modulation being set, and leaves the value alone (DEC-104)', () => {
    type Reach = {min: number; max: number; depth?: number; editing?: boolean};
    const state = store<{value: number; min: number; max: number; float: boolean; modulation?: Reach}>({value: 40, min: 0, max: 100, float: true, modulation: {min: 30, max: 50}});
    const setValue = vi.fn(), setDepth = vi.fn((depth: number) => { state.set({...state.get(), modulation: {min: 40 - Math.abs(depth), max: 40 + Math.abs(depth), depth, editing: true}}); });
    const binding = {snapshot: () => state.get(), setValue, setDepth, subscribe: state.subscribe};
    const dial = mountDial(host(), binding), slider = mountSlider(host(), binding);
    const knob = dial.element.querySelector<HTMLElement>('.wui-knob')!, fader = slider.element.querySelector<HTMLElement>('.wui-fader')!;
    Object.defineProperty(slider.element, 'getBoundingClientRect', {value: () => ({left: 0, top: 0, width: 200, height: 32})});
    const pointer = (target: Element, type: string, x: number, y: number, pointerId = 1) => {
      const event = new Event(type, {bubbles: true, cancelable: true});
      Object.defineProperties(event, {pointerId: {value: pointerId}, clientX: {value: x}, clientY: {value: y}, button: {value: 0}});
      target.dispatchEvent(event);
      return event;
    };
    // Not being set: the control says nothing of it, and a drag is the knob's own.
    expect(dial.element.dataset.modulationEdit).toBeUndefined();
    const seen = vi.fn();
    knob.addEventListener('pointerdown', seen);
    pointer(knob, 'pointerdown', 10, 100);
    pointer(knob, 'pointerup', 10, 100);
    expect([seen.mock.calls.length, setDepth.mock.calls.length]).toEqual([1, 0]);

    // Being set, at a depth of ten: its reach ends at fifty.
    state.set({...state.get(), modulation: {min: 30, max: 50, depth: 10, editing: true}});
    expect([dial.element.dataset.modulationEdit, slider.element.dataset.modulationEdit]).toEqual(['true', 'true']);
    // The press is taken before the knob sees it; sixteen pixels up is a tenth of the range more.
    const press = pointer(knob, 'pointerdown', 10, 100);
    expect([press.defaultPrevented, seen.mock.calls.length]).toEqual([true, 1]);
    pointer(knob, 'pointermove', 10, 84);
    expect(setDepth).toHaveBeenLastCalledWith(expect.closeTo(20));
    // Down past the value the depth is turned over; the drag is still measured from where it began.
    pointer(knob, 'pointermove', 10, 148);
    expect(setDepth).toHaveBeenLastCalledWith(expect.closeTo(-20));
    // It stops at the end of the control's range, and another pointer is not this drag.
    pointer(knob, 'pointermove', 10, -400);
    expect(setDepth).toHaveBeenLastCalledWith(expect.closeTo(60));
    const count = setDepth.mock.calls.length;
    pointer(knob, 'pointermove', 10, 0, 2);
    pointer(knob, 'pointerup', 10, -400);
    pointer(knob, 'pointermove', 10, 100);
    expect(setDepth.mock.calls.length).toBe(count);
    // The value was never written.
    expect(setValue).not.toHaveBeenCalled();

    // A slider is dragged along itself: fifty pixels of two hundred is a quarter of the range.
    state.set({...state.get(), modulation: {min: 30, max: 50, depth: 10, editing: true}});
    pointer(fader, 'pointerdown', 100, 16);
    pointer(fader, 'pointermove', 150, 16);
    expect(setDepth).toHaveBeenLastCalledWith(expect.closeTo(35));
    pointer(fader, 'pointerup', 150, 16);
    expect(setValue).not.toHaveBeenCalled();

    // A binding that sets no depth, or a control that is disabled, is not turned into one.
    const plain = mountDial(host(), {snapshot: () => state.get(), setValue, subscribe: state.subscribe});
    expect(plain.element.dataset.modulationEdit).toBeUndefined();
    state.set({...state.get(), disabled: true} as never);
    expect(dial.element.dataset.modulationEdit).toBeUndefined();
    // No longer being set, it is the control of its value again.
    state.set({value: 40, min: 0, max: 100, float: true});
    expect(slider.element.dataset.modulationEdit).toBeUndefined();
    for (const control of [dial, slider, plain]) control.destroy();
  });

  it('a dial and a slider draw how far the value is modulated, and follow where it is on every frame (DEC-104)', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback));
    const cancelled = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const run = () => { for (const callback of frames.splice(0)) callback(0); };
    const state = store<{value: number; min: number; max: number; modulation?: {min: number; max: number}}>({value: 50, min: 0, max: 100});
    let now: number | undefined = 60;
    const live = vi.fn(() => now);
    const binding = {snapshot: () => state.get(), setValue: vi.fn(), subscribe: state.subscribe, live};
    const dial = mountDial(host(), binding), slider = mountSlider(host(), binding);
    const part = (root: Element, name: string) => root.querySelector<HTMLElement | SVGElement>(`[part~="${name}"]`)!;
    // Nothing modulates it: nothing is drawn for it, the binding is never asked, and no frame is waited for.
    expect([part(dial.element, 'knob-modulation').getAttribute('visibility'), part(dial.element, 'knob-modulated').getAttribute('visibility')]).toEqual(['hidden', 'hidden']);
    expect((part(slider.element, 'fader-modulation') as HTMLElement).hidden).toBe(true);
    expect(live).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);

    state.set({value: 50, min: 0, max: 100, modulation: {min: 25, max: 75}});
    // The reach, from a quarter to three quarters, and the place it is at now.
    expect(part(dial.element, 'knob-modulation').getAttribute('visibility')).toBeNull();
    expect(part(dial.element, 'knob-modulation').getAttribute('d')).toMatch(/^M [\d.]+ [\d.]+ A 15 15 0 0 1 /);
    expect(part(dial.element, 'knob-modulated').getAttribute('visibility')).toBeNull();
    const band = part(slider.element, 'fader-modulation') as HTMLElement, mark = part(slider.element, 'fader-modulated') as HTMLElement;
    expect([band.hidden, band.style.left, band.style.width, mark.hidden, mark.style.left]).toEqual([false, '25%', '50%', false, '60%']);
    // The value the user set is where it was: its fill and its pointer do not follow the modulation.
    expect(part(slider.element, 'fader-fill').style.width).toBe('50%');
    // Each frame asks again, and draws where it is then.
    const asked = live.mock.calls.length;
    expect(frames).toHaveLength(2);
    now = 30;
    run();
    expect(live.mock.calls.length).toBe(asked + 2);
    expect(mark.style.left).toBe('30%');
    // Past the reach it is drawn at the control's end; not known, only the reach is drawn.
    now = 140;
    run();
    expect(mark.style.left).toBe('100%');
    now = undefined;
    run();
    expect([mark.hidden, band.hidden]).toEqual([true, false]);
    // The modulation goes: nothing is drawn and the frames stop.
    state.set({value: 50, min: 0, max: 100});
    run();
    expect([band.hidden, part(dial.element, 'knob-modulation').getAttribute('visibility')]).toEqual([true, 'hidden']);
    expect(frames).toHaveLength(0);
    // A control destroyed while it follows waits for no more frames.
    state.set({value: 50, min: 0, max: 100, modulation: {min: 25, max: 75}});
    expect(frames).toHaveLength(2);
    dial.destroy(); slider.destroy();
    expect(cancelled).toHaveBeenCalledTimes(2);
    const calls = live.mock.calls.length;
    run();
    expect(live.mock.calls.length).toBe(calls);
  });

  it('a logarithmic range turns evenly by ratio and stays linear where it cannot', () => {
    const state = store<{value: number; min: number; max: number; float: boolean; scale?: 'linear' | 'logarithmic'}>({value: 20, min: 20, max: 20000, float: true, scale: 'logarithmic'});
    const binding = {snapshot: () => state.get(), setValue: (value: number) => state.set({...state.get(), value}), subscribe: state.subscribe};
    const slider = mountSlider(host(), binding);
    const fader = slider.element.querySelector<HTMLElement>('.wui-fader')!;
    // Halfway along three decades is the geometric middle, not the arithmetic one.
    state.set({...state.get(), value: Math.sqrt(20 * 20000)});
    expect(Number(fader.getAttribute('aria-valuenow'))).toBeCloseTo(0.5, 6);
    key(fader, 'End');
    expect(state.get().value).toBeCloseTo(20000, 6);
    key(fader, 'Home');
    expect(state.get().value).toBeCloseTo(20, 6);
    // A range that reaches zero has no ratio: it is linear whatever it asks for.
    state.set({value: 50, min: 0, max: 100, float: true, scale: 'logarithmic'});
    expect(Number(fader.getAttribute('aria-valuenow'))).toBeCloseTo(0.5, 6);
  });

  it('a dial turns by dragging: up raises the value, and a press alone sends nothing', () => {
    const state = store({value: 0, min: 0, max: 160});
    const setValue = vi.fn((value: number) => state.set({...state.get(), value}));
    const dial = mountDial(host(), {snapshot: () => state.get(), setValue, subscribe: state.subscribe});
    const knob = dial.element.querySelector<HTMLElement>('.wui-knob')!;
    const pointer = (type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientX, clientY});
      Object.defineProperty(event, 'pointerId', {configurable: true, value: 1});
      knob.dispatchEvent(event);
    };
    pointer('pointerdown', 10, 100);
    pointer('pointerup', 10, 100);
    expect(setValue).not.toHaveBeenCalled();
    // Forty pixels up is a quarter of the range: the whole range takes 160 px.
    pointer('pointerdown', 10, 100);
    pointer('pointermove', 10, 60);
    expect(state.get().value).toBe(40);
    pointer('pointermove', 10, 120);
    expect(state.get().value).toBe(0);
    pointer('pointerup', 10, 120);
    expect(dial.element.querySelector('.wui-control__readout')!.textContent).toBe('0');
  });

  it('fills its host when asked to, and keeps its natural size otherwise', () => {
    const state = store({value: 0, min: 0, max: 127});
    const range = {snapshot: () => state.get(), setValue: (value: number) => state.set({...state.get(), value}), subscribe: state.subscribe};
    const natural = mountToggle(host(), {snapshot: () => ({on: false}), setOn: () => {}});
    expect(natural.element.dataset.fill).toBeUndefined();
    const filling = [
      mountToggle(host(), {snapshot: () => ({on: true}), setOn: () => {}}, {fill: true}),
      mountSlider(host(), range, {fill: true}),
      mountDial(host(), range, {fill: true}),
      mountMatrix(host(), {snapshot: () => ({columns: 3, rows: 2, cells: [0, 0, 0, 0, 0, 0]}), setCell: () => {}}, {fill: true}),
      mountPresetGrid(host(), {snapshot: () => ({count: 4, stored: [], current: 0}), recall: () => {}, store: () => {}}, {fill: true}),
    ];
    for (const control of filling) expect(control.element.dataset.fill).toBe('true');
    // The knob gives up its own size; a matrix and a short preset grid share the host between their cells.
    const knob = filling[2]!.element.querySelector<HTMLElement>('.wui-knob')!;
    expect([knob.style.width, knob.style.height, knob.style.flexGrow]).toEqual(['', '', '']);
    expect(controlsStyle).toContain(':where(.wui-control--dial[data-fill="true"] .wui-knob) { flex: 1 1 0; width: 100%; height: auto; min-height: 0; }');
    // The knob's own stylesheet comes before the controls' rule for it, so that rule wins.
    expect(controlsStyle.indexOf(':where(.wui-knob) {')).toBeLessThan(controlsStyle.indexOf('.wui-control--dial[data-fill="true"] .wui-knob'));
    expect(filling[3]!.element.style.gridTemplateColumns).toBe('repeat(3, minmax(0, 1fr))');
    expect(filling[4]!.element.style.getPropertyValue('--wui-preset-columns')).toBe('4');
    expect(mountMatrix(host(), {snapshot: () => ({columns: 3, rows: 2, cells: []}), setCell: () => {}}).element.style.gridTemplateColumns).toBe('repeat(3, auto)');
  });

  it('a slider on its side is as long as the object, centred in it, and an upright one keeps its own width (DEC-179)', () => {
    const range = {snapshot: () => ({value: 64, min: 0, max: 127}), setValue: () => {}};
    const across = mountSlider(host(), range);
    const upright = mountSlider(host(), range, {orientation: 'vertical'});
    const style = (element: Element) => getComputedStyle(element);
    // The object takes the row's width; its fader grows to it, so nothing is left over on either side.
    expect(style(across.element).justifyContent).toBe('center');
    expect(style(across.element.querySelector('.wui-fader')!).flexGrow).toBe('1');
    expect(style(upright.element.querySelector('.wui-fader')!).flexGrow).toBe('0');
    // Its box is as tall as the row; it draws a groove through it and a square handle on it, as wide as it is tall.
    const thumb = style(across.element.querySelector('.wui-fader__thumb')!);
    expect([thumb.width, thumb.height]).toEqual(['var(--wm-fader-handle, 12px)', 'var(--wm-fader-thumb-thickness, var(--wm-fader-handle, 12px))']);
  });

  it('an automatic slider stands upright when it is taller than wide, and keeps the value', () => {
    let observed: (() => void) | undefined;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { observed = callback; } observe(): void {} disconnect = disconnect; });
    try {
      const state = store({value: 32, min: 0, max: 127});
      const slider = mountSlider(host(), {snapshot: () => state.get(), setValue: (value: number) => state.set({...state.get(), value}), subscribe: state.subscribe}, {fill: true, orientation: 'auto'});
      const size = (width: number, height: number) => {
        Object.defineProperty(slider.element, 'clientWidth', {configurable: true, value: width});
        Object.defineProperty(slider.element, 'clientHeight', {configurable: true, value: height});
        observed!();
      };
      expect(slider.element.querySelector('.wui-fader--horizontal')).not.toBeNull();
      size(48, 160);
      const upright = slider.element.querySelector<HTMLElement>('.wui-fader')!;
      expect(upright.classList.contains('wui-fader--horizontal')).toBe(false);
      expect(slider.element.dataset.orientation).toBe('vertical');
      expect(slider.element.querySelectorAll('.wui-fader')).toHaveLength(1);
      expect(upright.getAttribute('aria-valuetext')).toBe('32');
      key(upright, 'End');
      expect(state.get().value).toBe(127);
      // An empty size, before layout, turns nothing.
      size(0, 0);
      expect(slider.element.dataset.orientation).toBe('vertical');
      size(160, 48);
      expect(slider.element.querySelector('.wui-fader--horizontal')).not.toBeNull();
      expect(slider.element.dataset.orientation).toBeUndefined();
      slider.destroy();
      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('message box shows its text and presses', () => {
    const press = vi.fn();
    const handle = mountMessage(host(), {snapshot: () => ({text: 'set 3, 440'}), press});
    const button = handle.element.querySelector('button')!;
    expect(button.textContent).toBe('set 3, 440');
    button.click();
    expect(press).toHaveBeenCalledOnce();
  });

  it('menu opens an adjustment card over a scrim, and steps in place without one', () => {
    const state = store({items: ['low', 'mid', 'high'], index: 0});
    const binding = {snapshot: () => state.get(), select: (index: number) => state.set({...state.get(), index}), subscribe: state.subscribe};
    const stepping = mountMenu(host(), binding, {label: 'Range'});
    const trigger = stepping.element.querySelector('button')!;
    trigger.click();
    expect(state.get().index).toBe(1);
    key(trigger, 'ArrowUp');
    expect(state.get().index).toBe(0);
    expect(trigger.getAttribute('aria-label')).toBe('Range: low');

    const window = host();
    const carded = mountMenu(host(), binding, {label: 'Range', cardHost: window});
    const open = carded.element.querySelector('button')!;
    open.click();
    const dialog = window.querySelector('[role="dialog"]')!;
    expect(window.querySelector('.wui-control__scrim')).not.toBeNull();
    expect(document.activeElement?.textContent).toBe('low');
    key(dialog, 'Escape');
    expect(window.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(open);
    open.click();
    (window.querySelectorAll<HTMLButtonElement>('[role="option"]')[2]!).click();
    expect(state.get().index).toBe(2);
    expect(window.querySelector('[role="dialog"]')).toBeNull();
  });

  it('toggle draws play and pause and is named for what a press does, with labels (DEC-115)', () => {
    const state = store({on: false});
    const handle = mountToggle(host(), {snapshot: () => state.get(), setOn: on => state.set({on}), subscribe: state.subscribe},
      {glyph: 'play', labels: {off: 'Play', on: 'Pause'}});
    const button = handle.element.querySelector('button')!;
    expect([button.getAttribute('aria-label'), button.hasAttribute('aria-pressed'), handle.element.dataset.on]).toEqual(['Play', false, 'false']);
    expect(button.querySelector('path')!.getAttribute('d')).toBe('M7 5v14l11-7z');
    button.click();
    expect([button.getAttribute('aria-label'), button.title, handle.element.dataset.on]).toEqual(['Pause', 'Pause', 'true']);
    expect(button.querySelector('path')!.getAttribute('d')).toBe('M8 5v14M16 5v14');
    // Without labels it says whether it is on, as before.
    const plain = mountToggle(host(), {snapshot: () => state.get(), setOn: on => state.set({on}), subscribe: state.subscribe});
    // Enter held presses it once; the key's repeats are taken before the browser makes clicks of them.
    const enter = (repeat: boolean) => { const event = new KeyboardEvent('keydown', {key: 'Enter', repeat, cancelable: true, bubbles: true}); plain.element.querySelector('button')!.dispatchEvent(event); return event.defaultPrevented; };
    expect([enter(false), enter(true)]).toEqual([false, true]);
    expect(plain.element.querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
    handle.destroy(); plain.destroy();
  });

  it('toggle draws the glyph its pair names in each state (DEC-116)', () => {
    const state = store({on: false});
    const binding = {snapshot: () => state.get(), setOn: (on: boolean) => state.set({on}), subscribe: state.subscribe};
    const record = mountToggle(host(), binding, {glyph: {off: 'record', on: 'stop'}, labels: {off: 'Record', on: 'Stop recording'}});
    const onlyOn = mountToggle(host(), binding, {glyph: {on: 'stop'}});
    const path = (handle: {element: HTMLElement}) => handle.element.querySelector('path')?.getAttribute('d') ?? null;
    expect([path(record), path(onlyOn)]).toEqual(['M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12z', null]);
    expect(record.element.querySelector('svg')!.getAttribute('part')).toBe('icon toggle-icon');
    state.set({on: true});
    expect([path(record), path(onlyOn)]).toEqual(['M6 6h12v12H6z', 'M6 6h12v12H6z']);
    record.destroy(); onlyOn.destroy();
  });

  it('toggle shows a few characters in place of a glyph and keeps them as it is switched (DEC-117)', () => {
    const state = store({on: false});
    const mute = mountToggle(host(), {snapshot: () => state.get(), setOn: (on: boolean) => state.set({on}), subscribe: state.subscribe},
      {label: 'Mute Piano', text: 'M'});
    const cell = mute.element.querySelector<HTMLButtonElement>('[part~="toggle-cell"]')!;
    const shown = () => [cell.querySelector('svg') !== null, cell.querySelector('[part~="toggle-text"]')?.textContent, cell.getAttribute('aria-pressed')];
    expect(shown()).toEqual([false, 'M', 'false']);
    expect([cell.getAttribute('aria-label'), cell.dataset.text]).toEqual(['Mute Piano', 'true']);
    cell.click();
    // No cross over the letter: the inverted cell says it is on.
    expect(shown()).toEqual([false, 'M', 'true']);
    cell.click();
    expect(shown()).toEqual([false, 'M', 'false']);
    mute.destroy();
  });

  it('button draws a named glyph and a few characters after it, which are not its name (DEC-116)', () => {
    const press = vi.fn();
    const plain = mountButton(host(), {snapshot: () => ({}), press});
    const download = mountButton(host(), {snapshot: () => ({}), press}, {label: 'Download WAV', glyph: 'download', text: ' WAV '});
    const cellOf = (handle: {element: HTMLElement}) => handle.element.querySelector<HTMLButtonElement>('[part~="button-cell"]')!;
    // The default is the bang, and no text.
    expect(cellOf(plain).querySelector('path')!.getAttribute('d')).toBe('M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z');
    expect([cellOf(plain).dataset.text, plain.element.querySelector('[part~="button-text"]')]).toEqual([undefined, null]);
    const cell = cellOf(download);
    const text = cell.querySelector('[part~="button-text"]')!;
    expect([cell.getAttribute('aria-label'), cell.dataset.text, text.textContent, text.getAttribute('aria-hidden')]).toEqual(['Download WAV', 'true', 'WAV', 'true']);
    expect(cell.querySelector('path')!.getAttribute('d')).toBe('M12 4v11M7 10l5 5 5-5');
    cell.click();
    expect(press).toHaveBeenCalledOnce();
    plain.destroy(); download.destroy();
  });

  it('slider sets the value once a drag is let go, with commit: release, and reads out its own text (DEC-115)', () => {
    const state = store({value: 0, min: 0, max: 1, float: true});
    const setValue = vi.fn((value: number) => state.set({...state.get(), value}));
    const handle = mountSlider(host(), {snapshot: () => state.get(), setValue, subscribe: state.subscribe},
      {commit: 'release', valueText: value => `${Math.round(value * 90)} s`});
    const track = handle.element.querySelector<HTMLElement>('[role="slider"]')!;
    track.getBoundingClientRect = () => ({x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 20, width: 200, height: 20, toJSON: () => ({})}) as DOMRect;
    const pointer = (type: string, x: number) => {
      const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientX: x, clientY: 10});
      Object.defineProperty(event, 'pointerId', {value: 1});
      track.dispatchEvent(event);
    };
    pointer('pointerdown', 40);
    pointer('pointermove', 100);
    // The binding moves on (a playhead) while the drag is held; the slider shows the drag.
    state.set({...state.get(), value: .05});
    expect(setValue).not.toHaveBeenCalled();
    expect(track.getAttribute('aria-valuetext')).toBe('45 s');
    pointer('pointerup', 100);
    expect(setValue.mock.calls).toEqual([[.5]]);
    expect(track.getAttribute('aria-valuetext')).toBe('45 s');
    handle.destroy();
  });

  it('tabs are a radio group with the current cell inverted', () => {
    const state = store({items: ['a', 'b', 'c'], index: 1});
    const handle = mountTabs(host(), {snapshot: () => state.get(), select: index => state.set({...state.get(), index}), subscribe: state.subscribe});
    const cells = [...handle.element.querySelectorAll('button')];
    expect(cells.map(cell => cell.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    key(cells[1]!, 'ArrowRight');
    expect(state.get().index).toBe(2);
    cells[0]!.click();
    expect(state.get().index).toBe(0);
  });

  it('gives words that are cut at their box the height a g needs', () => {
    const list = mountList(host(), {snapshot: () => ({items: ['Opening'], index: 0}), select: () => undefined}).element;
    const menu = mountMenu(host(), {snapshot: () => ({items: ['Opening'], index: 0}), select: () => undefined}, {label: 'Sections'}).element;
    for (const words of [list.querySelector('.wui-control__label')!, menu.querySelector('.wui-control__value')!]) {
      expect(words.textContent).toBe('Opening');
      expect(authored(words, 'overflow')).toBe('hidden');
      expect(Number(authored(words, 'line-height'))).toBeGreaterThanOrEqual(1.3);
    }
  });

  it('outlines a list too long for its place while it has the focus itself', () => {
    const {element} = mountList(host(), {snapshot: () => ({items: ['Opening', 'Theme', 'Coda'], index: 1}), select: () => undefined});
    expect(authored(element, 'outline')).toBe('');
    // Some browsers let the keyboard reach whatever scrolls. This one has to be told.
    element.tabIndex = 0;
    key(document.body, 'Tab');
    element.focus();
    expect(authored(element, 'outline')).toMatch(/^var\(--wm-focus-ring, 2px solid var\(--wm-focus, .+\)\)$/);
    expect(authored(element, 'outline-offset')).toBe('-2px');
  });

  it('list is a listbox: one row selected, arrows, Home and End choose, a disabled list takes nothing', () => {
    const state = store({items: ['Opening', 'Theme', 'Coda'], index: 1, disabled: false});
    const select = vi.fn((index: number) => state.set({...state.get(), index}));
    const handle = mountList(host(), {snapshot: () => state.get(), select, subscribe: state.subscribe}, {label: 'Sections'});
    expect(handle.element.getAttribute('role')).toBe('listbox');
    expect(handle.element.getAttribute('aria-label')).toBe('Sections');
    expect(handle.element.getAttribute('part')).toContain('list-root');
    const rows = () => [...handle.element.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(rows().map(row => row.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(rows().map(row => row.tabIndex)).toEqual([-1, 0, -1]);
    expect(rows()[0]!.getAttribute('part')).toBe('cell list-cell');
    key(rows()[1]!, 'ArrowDown');
    expect(state.get().index).toBe(2);
    key(rows()[2]!, 'ArrowDown');
    expect(state.get().index).toBe(2);
    key(rows()[2]!, 'Home');
    expect(state.get().index).toBe(0);
    key(rows()[0]!, 'End');
    expect(state.get().index).toBe(2);
    rows()[1]!.click();
    expect(state.get().index).toBe(1);
    // New items rebuild the rows; the index the binding holds stays the selection.
    state.set({...state.get(), items: ['A', 'B']});
    expect(rows().map(row => row.textContent)).toEqual(['A', 'B']);
    expect(rows()[1]!.getAttribute('aria-selected')).toBe('true');
    state.set({...state.get(), disabled: true});
    expect(handle.element.hasAttribute('aria-disabled')).toBe(true);
    expect(rows().every(row => row.disabled)).toBe(true);
    select.mockClear();
    rows()[0]!.click();
    expect(select).not.toHaveBeenCalled();
    handle.destroy();
    expect(handle.element.isConnected).toBe(false);
  });

  it('list brings its current row into view once it has a size, wherever it stands on the page, and leaves a scrolled one alone', () => {
    const observed: {tell(): void; stopped: boolean}[] = [];
    vi.stubGlobal('ResizeObserver', class {
      private readonly seen: {tell(): void; stopped: boolean};
      constructor(tell: () => void) { this.seen = {tell, stopped: false}; observed.push(this.seen); }
      observe() {}
      disconnect() { this.seen.stopped = true; }
    });
    let index = 9, height = 0;
    const handle = mountList(host(), {snapshot: () => ({items: Array.from({length: 10}, (_, row) => `Row ${row}`), index}), select: () => undefined});
    const list = handle.element;
    Object.defineProperty(list, 'clientHeight', {get: () => height});
    // Rows of 32 px in a list 200 px down the page, which is what they are placed in.
    list.querySelectorAll('[role="option"]').forEach((row, at) => Object.defineProperties(row, {offsetTop: {value: 200 + at * 32}, offsetHeight: {value: 32}}));
    handle.update();
    expect([list.scrollTop, observed.length]).toEqual([0, 1]);
    height = 96;
    observed[0]!.tell();
    expect([list.scrollTop, observed[0]!.stopped]).toEqual([224, true]);
    list.scrollTop = 10;
    observed[0]!.tell();
    handle.update();
    expect(list.scrollTop).toBe(10);
    index = 0;
    handle.update();
    expect(list.scrollTop).toBe(0);
    index = 4;
    handle.update();
    expect([list.scrollTop, observed.length]).toEqual([64, 1]);
    // One that opens little by little waits until a whole row fits.
    height = 0;
    index = 9;
    handle.update();
    height = 1;
    observed[1]!.tell();
    expect(observed[1]!.stopped).toBe(false);
    height = 96;
    observed[1]!.tell();
    expect([list.scrollTop, observed[1]!.stopped]).toEqual([288, true]);
    // One that goes before it ever had a size stops waiting.
    height = 0;
    index = 8;
    handle.update();
    handle.destroy();
    expect(observed.map(({stopped}) => stopped)).toEqual([true, true, true]);
    vi.unstubAllGlobals();
  });

  it('list rows can be numbered, carry a detail and a mark, and leave choosing to a press (DEC-118)', () => {
    const state = store<{items: ({label: string; detail?: string; mark?: 'loading' | 'error'})[]; index: number}>({
      items: [{label: 'Intro', detail: '1:00'}, {label: 'Verse', mark: 'loading'}, {label: 'Coda', mark: 'error'}], index: 0,
    });
    const select = vi.fn((index: number) => state.set({...state.get(), index}));
    const handle = mountList(host(), {snapshot: () => state.get(), select, subscribe: state.subscribe}, {label: 'Queue', numbered: true, followFocus: false});
    const rows = () => [...handle.element.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    const part = (row: Element, name: string) => row.querySelector<HTMLElement>(`[part~="${name}"]`);
    expect(rows().map(row => part(row, 'list-number')!.textContent)).toEqual(['1', '2', '3']);
    expect(part(rows()[0]!, 'list-number')!.getAttribute('aria-hidden')).toBe('true');
    expect(rows().map(row => part(row, 'list-label')!.textContent)).toEqual(['Intro', 'Verse', 'Coda']);
    expect(part(rows()[0]!, 'list-detail')!.textContent).toBe('1:00');
    // A mark takes the detail's place and is said in the row's name.
    expect(rows().map(row => row.dataset.mark)).toEqual([undefined, 'loading', 'error']);
    expect(rows()[1]!.hasAttribute('aria-busy')).toBe(true);
    expect(part(rows()[1]!, 'list-mark')!.querySelectorAll('[part="list-mark-square"]')).toHaveLength(4);
    expect(part(rows()[2]!, 'list-mark')!.querySelector('svg')).not.toBeNull();
    expect(rows().map(row => row.getAttribute('aria-label'))).toEqual(['Intro, 1:00', 'Verse, loading', 'Coda, failed to load']);
    // The arrow keys move the focus and the tab stop, and choose nothing.
    key(rows()[0]!, 'ArrowDown');
    expect(select).not.toHaveBeenCalled();
    expect(rows().map(row => row.tabIndex)).toEqual([-1, 0, -1]);
    key(rows()[1]!, 'End');
    expect(rows().map(row => row.tabIndex)).toEqual([-1, -1, 0]);
    expect(select).not.toHaveBeenCalled();
    rows()[2]!.click();
    expect(select).toHaveBeenCalledWith(2);
    // Leaving the list hands the tab stop back to the current row.
    key(rows()[2]!, 'Home');
    expect(rows().map(row => row.tabIndex)).toEqual([0, -1, -1]);
    rows()[0]!.dispatchEvent(new FocusEvent('focusout', {bubbles: true, relatedTarget: null}));
    expect(rows().map(row => row.tabIndex)).toEqual([-1, -1, 0]);
    // A detail or a mark that changes is patched onto the same row.
    const row = rows()[1]!;
    state.set({...state.get(), items: [{label: 'Intro', detail: '1:00'}, {label: 'Verse', detail: '0:42'}, {label: 'Coda', mark: 'error'}]});
    expect(rows()[1]).toBe(row);
    expect(row.dataset.mark).toBeUndefined();
    expect(row.hasAttribute('aria-busy')).toBe(false);
    expect(part(row, 'list-mark')!.hidden).toBe(true);
    expect(part(row, 'list-detail')!.hidden).toBe(false);
    expect(part(row, 'list-detail')!.textContent).toBe('0:42');
    expect(row.getAttribute('aria-label')).toBe('Verse, 0:42');
    handle.destroy();
  });

  it('dial says a value in its own words and turns by its own step (DEC-121)', () => {
    const state = store({value: 1, min: 0, max: 3, float: false});
    const handle = mountDial(host(), {snapshot: () => state.get(), setValue: value => state.set({...state.get(), value}), subscribe: state.subscribe},
      {label: 'Wave', valueText: value => ['sine', 'triangle', 'square', 'saw'][Math.round(value)]!, keyStep: 1});
    const knob = handle.element.querySelector<HTMLElement>('[role="slider"]')!;
    expect(handle.element.querySelector('[part~="dial-readout"]')!.textContent).toBe('triangle');
    expect(knob.getAttribute('aria-valuetext')).toBe('triangle');
    key(knob, 'ArrowRight');
    expect(state.get().value).toBe(2);
    expect(handle.element.querySelector('[part~="dial-readout"]')!.textContent).toBe('square');
    handle.destroy();
  });

  it.each([['slider', mountSlider], ['dial', mountDial]] as const)('moves a %s of any range from the keyboard, by whole steps of its value', (_name, mount) => {
    const places = (range: Partial<RangeState> & {value: number; min: number; max: number}, keys: string[], keyStep?: number) => {
      const state = store<RangeState>({float: false, ...range});
      const handle = mount(host(), {snapshot: () => state.get(), setValue: value => state.set({...state.get(), value}), subscribe: state.subscribe}, keyStep === undefined ? {} : {keyStep});
      const slider = handle.element.querySelector<HTMLElement>('[role="slider"]')!;
      const values = keys.map(name => { key(slider, name); return Number(state.get().value.toFixed(6)); });
      handle.destroy();
      return values;
    };
    const round = ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'PageUp', 'PageDown', 'PageDown'];
    // Five places, a switch, and steps of two: a twentieth of the range is less than one step.
    expect(places({value: 2, min: 0, max: 5}, round)).toEqual([3, 4, 3, 4, 3, 2]);
    expect(places({value: 0, min: 0, max: 1}, ['ArrowRight', 'ArrowRight', 'ArrowLeft'])).toEqual([1, 1, 0]);
    expect(places({value: 4, min: 0, max: 8, step: 2}, round)).toEqual([6, 8, 6, 8, 6, 4]);
    expect(places({value: 0.5, min: 0, max: 1, step: 0.25, float: true}, round)).toEqual([0.75, 1, 0.75, 1, 0.75, 0.5]);
    expect(places({value: 1, min: 1, max: 4, scale: 'logarithmic'}, ['ArrowRight', 'ArrowRight', 'ArrowLeft'])).toEqual([2, 3, 2]);
    // As far up as down, and a page is a tenth.
    expect(places({value: 10, min: 0, max: 30}, round)).toEqual([12, 14, 12, 15, 12, 9]);
    expect(places({value: 0.4, min: 0, max: 1, float: true}, round)).toEqual([0.45, 0.5, 0.45, 0.55, 0.45, 0.35]);
    expect(places({value: 0, min: -60, max: 6, float: true}, ['ArrowLeft', 'ArrowLeft', 'PageDown'], 1)).toEqual([-1, -2, -8.6]);
  });

  it('holds a button that has release, and draws text alone without a glyph (DEC-122)', () => {
    const calls: string[] = [];
    let active = false;
    const handle = mountButton(host(), {snapshot: () => ({active}), press: () => calls.push('press'), release: () => calls.push('release')}, {label: 'Pad A1', text: 'A1'});
    const button = handle.element.querySelector('button')!;
    expect(button.querySelector('svg')).toBeNull();
    expect(button.querySelector('[part~="button-text"]')!.textContent).toBe('A1');
    const pointer = (type: string, pointerId = 1) => {
      const event = new MouseEvent(type, {bubbles: true, cancelable: true, button: 0});
      Object.defineProperty(event, 'pointerId', {value: pointerId});
      button.dispatchEvent(event);
    };
    pointer('pointerdown');
    expect(calls).toEqual(['press']);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    button.click();
    expect(calls).toEqual(['press']);
    pointer('pointerup');
    expect(calls).toEqual(['press', 'release']);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    key(button, ' ');
    key(button, ' ', {repeat: true});
    expect(calls).toEqual(['press', 'release', 'press']);
    button.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true}));
    expect(calls).toEqual(['press', 'release', 'press', 'release']);
    // A pad held elsewhere, as by typing, shows pressed.
    active = true;
    handle.update();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    pointer('pointerdown', 2);
    handle.destroy();
    expect(calls.at(-1)).toBe('release');
  });

  describe('button that is held', () => {
    /** One that writes down what it tells. */
    function held() {
      const state = store<{active?: boolean; disabled?: boolean}>({}), calls: string[] = [];
      const handle = mountButton(host(), {snapshot: state.get, subscribe: state.subscribe, press: () => calls.push('press'), release: () => calls.push('release')}, {label: 'Pad A1'});
      const button = handle.element.querySelector('button')!;
      const finger = (type: string, on: Element = button) => on.dispatchEvent(new PointerEvent(type, {pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true}));
      const lift = (name: string) => button.dispatchEvent(new KeyboardEvent('keyup', {key: name, bubbles: true}));
      return {state, handle, button, finger, lift, take: () => [...calls.splice(0), button.getAttribute('aria-pressed')]};
    }

    it('is pressed by the first and let go by the last of what holds it', () => {
      const {button, finger, lift, take} = held();
      finger('pointerdown');
      key(button, ' ');
      finger('pointerup');
      key(button, 'Enter');
      lift(' ');
      expect(take()).toEqual(['press', 'true']);
      lift('Enter');
      expect(take()).toEqual(['release', 'false']);
    });

    it('is let go when it is disabled, when the focus leaves its key and when it goes', () => {
      const {state, handle, button, finger, lift, take} = held();
      finger('pointerdown');
      key(button, ' ');
      state.set({disabled: true});
      expect(take()).toEqual(['press', 'release', 'false']);
      finger('pointerup');
      lift(' ');
      key(button, ' ');
      button.dispatchEvent(new MouseEvent('click'));
      expect(take()).toEqual(['false']);
      state.set({});
      key(button, 'Enter');
      button.dispatchEvent(new FocusEvent('blur'));
      lift('Enter');
      expect(take()).toEqual(['press', 'release', 'false']);
      finger('pointerdown');
      handle.destroy();
      expect(take().slice(0, 2)).toEqual(['press', 'release']);
    });

    it('is pressed for a moment by a screen reader, whose press is a click alone', () => {
      vi.useFakeTimers();
      const {handle, button, finger, take} = held();
      button.click();
      expect(take()).toEqual(['press', 'true']);
      vi.runAllTimers();
      expect(take()).toEqual(['release', 'false']);
      // The click that a finger's press ends with is that press.
      finger('pointerdown');
      finger('pointerup');
      button.dispatchEvent(new PointerEvent('click', {pointerType: 'touch', detail: 1, bubbles: true}));
      vi.runAllTimers();
      expect(take()).toEqual(['press', 'release', 'false']);
      button.click();
      handle.destroy();
      expect(take().slice(0, 2)).toEqual(['press', 'release']);
    });
  });

  it('multislider sets a bar from the keyboard and reports its values', () => {
    const state = store({values: [0, 5, 10], min: 0, max: 10});
    const handle = mountMultislider(host(), {snapshot: () => state.get(), setValues: values => state.set({...state.get(), values: [...values]}), subscribe: state.subscribe});
    const bars = [...handle.element.querySelectorAll<HTMLElement>('[role="slider"]')];
    expect(bars).toHaveLength(3);
    key(bars[0]!, 'ArrowUp');
    expect(state.get().values).toEqual([1, 5, 10]);
    expect(bars[2]!.querySelector<HTMLElement>('.wui-control__bar-fill')!.style.height).toBe('100%');
  });

  it('matrix toggles cells and moves with the arrow keys', () => {
    const state = store({columns: 2, rows: 2, cells: [0, 0, 0, 0]});
    const handle = mountMatrix(host(), {snapshot: () => state.get(), subscribe: state.subscribe,
      setCell: (column, row, on) => { const cells = [...state.get().cells]; cells[row * 2 + column] = on ? 1 : 0; state.set({...state.get(), cells}); }});
    const cells = [...handle.element.querySelectorAll('button')];
    cells[3]!.click();
    expect(state.get().cells).toEqual([0, 0, 0, 1]);
    expect(cells[3]!.getAttribute('aria-pressed')).toBe('true');
    cells[0]!.focus();
    key(cells[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(cells[1]);
  });

  it('reports a failing command and replaces a control mounted on the same host', () => {
    const errors: unknown[] = [];
    const element = host();
    const first = mountToggle(element, {snapshot: () => ({on: false}), setOn: () => { throw new Error('nope'); }}, {onError: error => errors.push(error)});
    first.element.querySelector('button')!.click();
    expect(String(errors[0])).toMatch(/nope/);
    mountButton(element, {snapshot: () => ({}), press: () => {}});
    expect(first.element.isConnected).toBe(false);
    expect(element.querySelectorAll('.wui-control')).toHaveLength(1);
    const bare = host();
    mountButton(bare, {snapshot: () => ({}), press: () => {}}, {stylesheet: false});
    expect(bare.querySelector('style')).toBeNull();
  });

  it('preset grid recalls stored slots, stores with Shift and clears with Alt', () => {
    const calls: string[] = [];
    const handle = mountPresetGrid(host(), {snapshot: () => ({count: 4, stored: [2], current: 2}),
      recall: slot => calls.push(`recall ${slot}`), store: slot => calls.push(`store ${slot}`), clear: slot => calls.push(`clear ${slot}`)});
    const cells = [...handle.element.querySelectorAll('button')];
    expect(cells.map(cell => cell.dataset.stored)).toEqual(['false', 'true', 'false', 'false']);
    expect(cells[1]!.getAttribute('aria-pressed')).toBe('true');
    cells[1]!.click();
    cells[0]!.click();
    cells[1]!.dispatchEvent(new MouseEvent('click', {shiftKey: true, bubbles: true}));
    cells[1]!.dispatchEvent(new MouseEvent('click', {altKey: true, bubbles: true}));
    key(cells[2]!, 'Enter', {shiftKey: true});
    expect(calls).toEqual(['recall 2', 'store 1', 'store 2', 'clear 2', 'store 3']);
  });

  it('nodes moves the cursor from the keyboard and shows each weight', () => {
    const state = store({nodes: [{x: 0.25, y: 0.5, radius: 0.5}, {x: 0.75, y: 0.5, radius: 0.5}], cursor: {x: 0.5, y: 0.5}, weights: [0.5, 0.5]});
    const handle = mountNodes(host(), {snapshot: () => state.get(), subscribe: state.subscribe,
      setCursor: (x, y) => state.set({...state.get(), cursor: {x, y}, weights: [1 - x, x]})});
    const pad = handle.element.querySelector<HTMLElement>('[role="slider"]')!;
    key(pad, 'ArrowLeft', {shiftKey: true});
    expect(state.get().cursor.x).toBeCloseTo(0.4);
    expect(pad.getAttribute('aria-valuetext')).toMatch(/node 1 60%, node 2 40%/);
    // Each node is a ring as wide as its reach, shaded by its share, and joined to the cursor by a line as opaque (DEC-177).
    const rings = [...handle.element.querySelectorAll<HTMLElement>('.wui-control__node')];
    expect(rings.map(ring => ring.style.getPropertyValue('--wui-node-weight'))).toEqual(['0.6', '0.4']);
    expect(rings.map(ring => ring.style.getPropertyValue('--wui-node-reach'))).toEqual(['0.5', '0.5']);
    expect([...handle.element.querySelectorAll<SVGLineElement>('.wui-control__link')].map(link => link.style.strokeOpacity)).toEqual(['0.6', '0.4']);
    // The shares show beside the cursor while it is focused from the keyboard, and the tooltip leaves it alone.
    expect(pad.hasAttribute('data-value-tag')).toBe(true);
  });

  it('mapping overlay outlines targets only while active and learns or unmaps them', () => {
    const window = host();
    const target = document.createElement('button');
    window.append(target);
    const state = store({active: false, targets: [{id: 'f', label: 'Cutoff', element: target, mapped: 'CC 74'}], learning: undefined as string | undefined});
    const calls: string[] = [];
    const handle = mountMappingOverlay(window, {snapshot: () => state.get(), subscribe: state.subscribe,
      learn: id => { calls.push(`learn ${id}`); state.set({...state.get(), learning: id}); }, unmap: id => calls.push(`unmap ${id}`)});
    expect(handle.element.hidden).toBe(true);
    state.set({...state.get(), active: true});
    const outline = handle.element.querySelector<HTMLButtonElement>('[data-target="f"]')!;
    expect(outline.getAttribute('aria-label')).toBe('Cutoff, mapped to CC 74');
    // Clear but for its edge, where the surface shows between the dashes; the source's name has a ground of its own.
    expect(authored(outline, 'background')).toMatch(/transparent .* border-box/);
    const source = outline.querySelector<HTMLElement>('[part~="mapping-source"]')!;
    expect(source.textContent).toBe('CC 74');
    expect(authored(source, 'background')).toMatch(/^var\(--wm-foreground,/);
    expect(authored(source, 'color')).toMatch(/^var\(--wm-accent-foreground,/);
    outline.click();
    const learning = handle.element.querySelector<HTMLButtonElement>('[data-target="f"]')!;
    expect(learning.getAttribute('aria-pressed')).toBe('true');
    // The one that is learning is inverted: its face in ink, its text in the colour written on ink.
    expect(authored(learning, 'background')).toMatch(/^var\(--wm-foreground,/);
    expect(authored(learning, 'color')).toMatch(/^var\(--wm-accent-foreground,/);
    expect(authored(learning.querySelector<HTMLElement>('[part~="mapping-source"]')!, 'background')).toBe('none');
    key(learning, 'Delete');
    expect(calls).toEqual(['learn f', 'unmap f']);
  });
});

describe('a shared stylesheet (DEC-094)', () => {
  const toggle = (into: HTMLElement, stylesheet?: boolean | 'shared') =>
    mountToggle(into, {snapshot: () => ({on: false}), setOn: () => {}}, {...(stylesheet === undefined ? {} : {stylesheet})});
  const sheets = (root: ParentNode) => [...root.querySelectorAll<HTMLStyleElement>('style[data-webmusic-ui="controls"]')];
  afterEach(() => { for (const style of sheets(document.head)) style.remove(); });

  it('installs one stylesheet in the document for every control that asks, and none beside them', () => {
    const first = host(), second = host(), own = host();
    const handles = [toggle(first, 'shared'), toggle(second, 'shared')];
    expect(sheets(document.head)).toHaveLength(1);
    expect(sheets(document.head)[0]!.dataset.webmusicShared).toBe('');
    expect([sheets(first), sheets(second)]).toEqual([[], []]);
    expect(first.querySelector('.wui-control')).not.toBeNull();
    // A control that does not ask keeps the copy beside it, with the same rules.
    toggle(own);
    expect(sheets(own)).toHaveLength(1);
    expect(sheets(own)[0]!.textContent).toBe(sheets(document.head)[0]!.textContent);
    // It serves the root, not one mount: it stays when its controls go, and comes back if a page removed it.
    for (const handle of handles) handle.destroy();
    expect(sheets(document.head)).toHaveLength(1);
    sheets(document.head)[0]!.remove();
    toggle(first, 'shared');
    expect(sheets(document.head)).toHaveLength(1);
  });

  it('shares inside a shadow root, apart from the document', () => {
    const outer = host();
    const shadow = outer.attachShadow({mode: 'open'});
    const first = document.createElement('div'), second = document.createElement('div');
    shadow.append(first, second);
    toggle(first, 'shared');
    toggle(second, 'shared');
    expect(sheets(shadow)).toHaveLength(1);
    expect(sheets(document.head)).toHaveLength(0);
  });

  it('gives a host outside any document its own copy', () => {
    const detached = document.createElement('div');
    toggle(detached, 'shared');
    expect(sheets(detached)).toHaveLength(1);
    expect(sheets(document.head)).toHaveLength(0);
  });
});

describe('drawn controls: a curve, a pad and a wavetable (DEC-105)', () => {
  it('marks no text in a plot, where a double-click adds a point: a press inside marked text gives a point no focus in Chrome', () => {
    const {element} = mountCurve(host(), {snapshot: () => ({points: [{x: 0, y: 0}, {x: 1, y: 1}]}), setPoints: () => {}});
    expect(getComputedStyle(element.querySelector('.wui-control__plot')!).getPropertyValue('user-select')).toBe('none');
  });

  /** A plot 200 by 100 px at the page's corner, as a browser would lay one out. */
  const box = (element: Element, width = 200, height = 100) => {
    element.getBoundingClientRect = () => ({left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({})}) as DOMRect;
  };
  const pointer = (target: Element, type: string, x: number, y: number, init: MouseEventInit = {}) => {
    const event = new MouseEvent(type, {clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true, ...init});
    Object.defineProperty(event, 'pointerId', {value: 1});
    target.dispatchEvent(event);
  };

  it('curve draws its points in order and moves one between its neighbours', () => {
    const state = store({points: [{x: 0, y: 0}, {x: 0.5, y: 1}, {x: 1, y: 0}] as {x: number; y: number; bend?: number}[]});
    const handle = mountCurve(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setPoints: points => state.set({points})}, {label: 'Shape'});
    const frame = handle.element.querySelector<HTMLElement>('[part~="curve-plot"]')!, area = handle.element.querySelector<HTMLElement>('[part~="curve-area"]')!;
    box(area);
    expect([frame.getAttribute('aria-label'), frame.getAttribute('role')]).toEqual(['Shape', 'group']);
    const dots = () => [...handle.element.querySelectorAll<HTMLElement>('[part~="curve-point"]')];
    expect(dots().map(dot => [dot.style.left, dot.style.top, dot.getAttribute('aria-label')])).toEqual([['0%', '100%', 'Point 1 of 3'], ['50%', '0%', 'Point 2 of 3'], ['100%', '100%', 'Point 3 of 3']]);
    expect(handle.element.querySelector('[part~="curve-line"]')!.getAttribute('d')).toBe('M0 100L50 0L100 100');
    // A drag: the middle point goes where the pointer is, and never past a neighbour.
    pointer(dots()[1]!, 'pointerdown', 100, 0);
    pointer(dots()[1]!, 'pointermove', 50, 25);
    expect(state.get().points[1]).toEqual({x: 0.25, y: 0.75, bend: 0});
    pointer(dots()[1]!, 'pointermove', 400, 50);
    expect(state.get().points[1]!.x).toBe(1);
    // With Shift it lands on the grid: four divisions along, two up, and the lines between them.
    pointer(dots()[1]!, 'pointermove', 61, 22, {shiftKey: true});
    expect(state.get().points[1]).toMatchObject({x: 0.25, y: 0.75});
    pointer(dots()[1]!, 'pointerup', 61, 22);
    // An end keeps its place along; its level moves.
    pointer(dots()[0]!, 'pointerdown', 0, 100);
    pointer(dots()[0]!, 'pointermove', 80, 40);
    pointer(dots()[0]!, 'pointerup', 80, 40);
    expect(state.get().points[0]).toMatchObject({x: 0, y: 0.6});
    handle.destroy();
  });

  it('curve adds a point on a double click, takes one out, and bends a segment', () => {
    const state = store({points: [{x: 0, y: 0}, {x: 1, y: 1}] as {x: number; y: number; bend?: number}[], most: 3});
    const handle = mountCurve(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setPoints: points => state.set({...state.get(), points})});
    const frame = handle.element.querySelector<HTMLElement>('[part~="curve-plot"]')!, area = handle.element.querySelector<HTMLElement>('[part~="curve-area"]')!;
    box(area);
    pointer(frame, 'dblclick', 100, 80);
    expect(state.get().points.map(point => [point.x, point.y])).toEqual([[0, 0], [0.5, 0.2], [1, 1]]);
    // No more than it may hold.
    pointer(frame, 'dblclick', 20, 20);
    expect(state.get().points).toHaveLength(3);
    // The dot in the middle of a segment bends it: up bulges a rise up, which is an early turn.
    const bends = () => [...handle.element.querySelectorAll<HTMLElement>('[part~="curve-bend"]')];
    expect(bends()).toHaveLength(2);
    pointer(bends()[0]!, 'pointerdown', 50, 90);
    pointer(bends()[0]!, 'pointermove', 50, 60);
    pointer(bends()[0]!, 'pointerup', 50, 60);
    expect(state.get().points[0]!.bend).toBeCloseTo(-0.5);
    expect(handle.element.querySelector('[part~="curve-line"]')!.getAttribute('d')!.split('L').length).toBeGreaterThan(16);
    key(bends()[0]!, 'Home');
    expect(state.get().points[0]!.bend).toBe(0);
    key(bends()[0]!, 'ArrowUp');
    expect(state.get().points[0]!.bend).toBeCloseTo(0.1);
    // A double click on a point takes it out; the ends stay.
    const dots = () => [...handle.element.querySelectorAll<HTMLElement>('[part~="curve-point"]')];
    pointer(dots()[1]!, 'dblclick', 100, 80);
    pointer(dots()[0]!, 'dblclick', 0, 100);
    expect(state.get().points.map(point => point.x)).toEqual([0, 1]);
    expect(dots()).toHaveLength(2);
    handle.destroy();
  });

  it('curve keeps the focus on its handle when it has a point more or less', () => {
    const state = store({points: [{x: 0, y: 0}, {x: .5, y: 1}, {x: 1, y: 0}] as {x: number; y: number; bend?: number}[]});
    const {element} = mountCurve(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setPoints: points => state.set({points})});
    const dots = () => [...element.querySelectorAll<HTMLElement>('[part~="curve-point"]')], bends = () => [...element.querySelectorAll<HTMLElement>('[part~="curve-bend"]')];
    dots()[1]!.focus();
    key(dots()[1]!, 'Enter');
    expect([dots().length, dots().indexOf(document.activeElement as HTMLElement)]).toEqual([4, 1]);
    bends()[2]!.focus();
    state.set({points: state.get().points.slice(1)});
    expect([bends().length, bends().indexOf(document.activeElement as HTMLElement)]).toEqual([2, 1]);
    // Its own handles only: it takes no focus that is elsewhere.
    (document.activeElement as HTMLElement).blur();
    state.set({points: state.get().points.slice(1)});
    expect(document.activeElement).toBe(document.body);
  });

  it('curve shows the value of the handle it is pointed at, with guides to the edges, and a square where its cycle is (DEC-177)', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const state = store({points: [{x: 0, y: 0}, {x: 0.5, y: 1, bend: 0.5}, {x: 1, y: 0}] as {x: number; y: number; bend?: number}[]});
    const handle = mountCurve(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setPoints: points => state.set({points}), phase: () => 0.25});
    const tag = handle.element.querySelector<HTMLElement>('[part~="curve-tag"]')!, guides = handle.element.querySelector('[part~="curve-guide"]')!;
    const dots = [...handle.element.querySelectorAll<HTMLElement>('[part~="curve-point"]')], bends = [...handle.element.querySelectorAll<HTMLElement>('[part~="curve-bend"]')];
    // At rest: no tag, no guides, and the handles keep the site's tooltip to themselves.
    expect([tag.hidden, guides.getAttribute('visibility')]).toEqual([true, 'hidden']);
    expect([...dots, ...bends].every(dot => dot.hasAttribute('data-value-tag'))).toBe(true);
    // Pointed at: its two figures beside it, and dotted lines to the left and the bottom.
    dots[1]!.dispatchEvent(new MouseEvent('pointerenter'));
    expect([tag.hidden, tag.textContent, tag.style.left, tag.dataset.place]).toEqual([false, '0.50  1.00', '50%', 'below']);
    expect([...guides.querySelectorAll('line')].map(line => ['x1', 'y1', 'x2', 'y2'].map(name => line.getAttribute(name)))).toEqual([['0', '0', '50', '0'], ['50', '0', '50', '100']]);
    expect(guides.getAttribute('visibility')).toBe('visible');
    // Taken, it is filled, and the tag follows it; let go and left, both go.
    pointer(dots[1]!, 'pointerdown', 100, 0);
    expect(dots[1]!.dataset.active).toBe('true');
    pointer(dots[1]!, 'pointerup', 100, 0);
    dots[1]!.dispatchEvent(new MouseEvent('pointerleave'));
    expect([dots[1]!.dataset.active, tag.hidden, guides.getAttribute('visibility')]).toEqual([undefined, true, 'hidden']);
    // A bend says how far its segment bends, and draws no guides.
    bends[1]!.dispatchEvent(new MouseEvent('pointerenter'));
    expect([tag.textContent, guides.getAttribute('visibility')]).toEqual(['bend +0.50', 'hidden']);
    // The square on the curve where what plays it is now: a quarter along, at the level the curve has there.
    const head = handle.element.querySelector<HTMLElement>('[part~="curve-head"]')!;
    expect([head.hidden, head.style.left, head.style.top]).toEqual([false, '25%', '50%']);
    handle.destroy();
    vi.unstubAllGlobals();
  });

  it('curve is worked from the keyboard, shows where its cycle is, and is still when disabled', () => {
    const state = store({points: [{x: 0, y: 0.5}, {x: 0.5, y: 0.5}, {x: 1, y: 0.5}] as {x: number; y: number; bend?: number}[], disabled: false});
    let phase: number | undefined = 0.25;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const handle = mountCurve(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setPoints: points => state.set({...state.get(), points}), phase: () => phase});
    const dots = () => [...handle.element.querySelectorAll<HTMLElement>('[part~="curve-point"]')];
    key(dots()[1]!, 'ArrowUp', {shiftKey: true});
    key(dots()[1]!, 'ArrowLeft');
    expect(state.get().points[1]).toMatchObject({x: 0.49, y: 0.6});
    expect(dots()[1]!.getAttribute('aria-valuetext')).toBe('49% along, level 60%');
    key(dots()[1]!, 'Enter');
    expect(state.get().points.map(point => point.x)).toEqual([0, 0.49, 0.745, 1]);
    key(dots()[2]!, 'Delete');
    key(dots()[0]!, 'Delete');
    expect(state.get().points.map(point => point.x)).toEqual([0, 0.49, 1]);
    // The cursor follows what plays the curve, a frame at a time, and goes when nothing does.
    const cursor = handle.element.querySelector('[part~="curve-cursor"]')!;
    expect([cursor.getAttribute('x1'), cursor.getAttribute('visibility')]).toEqual(['25', 'visible']);
    phase = 0.5;
    frames.at(-1)!(0);
    expect(cursor.getAttribute('x1')).toBe('50');
    phase = undefined;
    frames.at(-1)!(0);
    expect(cursor.getAttribute('visibility')).toBe('hidden');
    // Disabled: drawn, and not moved.
    state.set({...state.get(), disabled: true});
    key(dots()[1]!, 'ArrowUp');
    expect(state.get().points[1]!.y).toBe(0.6);
    expect(handle.element.querySelector('[part~="curve-plot"]')!.getAttribute('aria-disabled')).toBe('true');
    handle.destroy();
    vi.unstubAllGlobals();
  });

  it('pad puts its point where it is pressed, by ratio on a logarithmic direction, and says both values', () => {
    const state = store({x: {value: 200, min: 20, max: 20000, scale: 'logarithmic' as const, label: 'Cutoff', unit: 'Hz'}, y: {value: 0.5, min: 0, max: 1, label: 'Resonance'}});
    const handle = mountPad(host(), {snapshot: () => state.get(), subscribe: state.subscribe,
      setValue: (x, y) => state.set({x: {...state.get().x, value: x}, y: {...state.get().y, value: y}})}, {label: 'Filter'});
    const frame = handle.element.querySelector<HTMLElement>('[part~="pad-plot"]')!, area = handle.element.querySelector<HTMLElement>('[part~="pad-area"]')!;
    box(area);
    const point = handle.element.querySelector<HTMLElement>('[part~="pad-point"]')!;
    expect([frame.getAttribute('role'), frame.getAttribute('aria-label'), frame.getAttribute('aria-valuetext')]).toEqual(['slider', 'Filter', 'Cutoff 200 Hz, Resonance 0.5']);
    expect([point.style.left, point.style.top]).toEqual(['33.33%', '50%']);
    // Two thirds along a range of three decades is a hundred times its start.
    pointer(frame, 'pointerdown', 200 * 2 / 3, 25);
    expect(state.get().x.value).toBeCloseTo(2000, 0);
    expect(state.get().y.value).toBeCloseTo(0.75);
    pointer(frame, 'pointermove', 0, 100);
    pointer(frame, 'pointerup', 0, 100);
    expect([state.get().x.value, state.get().y.value]).toEqual([20, 0]);
    pointer(frame, 'pointermove', 100, 50);
    expect(state.get().y.value).toBe(0);
    key(frame, 'ArrowUp', {shiftKey: true});
    key(frame, 'ArrowRight');
    expect(state.get().y.value).toBeCloseTo(0.1);
    expect(state.get().x.value).toBeCloseTo(20 * Math.pow(1000, 0.01));
    handle.destroy();
  });

  it('pad says when it is held, by a pointer or by Space, and lets go when it goes away (DEC-188)', () => {
    const state = store({x: {value: 0.5, min: 0, max: 1}, y: {value: 0.5, min: 0, max: 1}}), said: unknown[] = [];
    const handle = mountPad(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setValue: (x, y) => said.push([x, y]), setPressed: on => said.push(on)});
    const frame = handle.element.querySelector<HTMLElement>('[part~="pad-plot"]')!;
    box(handle.element.querySelector<HTMLElement>('[part~="pad-area"]')!);
    // The point is where it was pressed before the press is said.
    pointer(frame, 'pointerdown', 50, 25);
    pointer(frame, 'pointermove', 100, 50);
    pointer(frame, 'pointerup', 100, 50);
    expect(said).toEqual([[0.25, 0.75], true, [0.5, 0.5], false]);
    said.length = 0;
    key(frame, ' '); key(frame, ' ');
    frame.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true}));
    expect(said).toEqual([true, false]);
    // Something else on the page took the pointer.
    said.length = 0;
    pointer(frame, 'pointerdown', 50, 25);
    pointer(frame, 'lostpointercapture', 50, 25);
    expect(said).toEqual([[0.25, 0.75], true, false]);
    pointer(frame, 'pointerdown', 50, 25);
    handle.destroy();
    expect(said.at(-1)).toBe(false);
  });

  it('canvas hands a pointer to its surface while its state takes one, in its own pixels (DEC-188)', () => {
    const state = store<{pointer?: boolean}>({}), said: {type: string; x: number; y: number; pressed: boolean}[] = [];
    const surface = {attach: () => () => {}, frame: () => {}, resize: () => {}, pointer: (event: {type: string; x: number; y: number; pressed: boolean}) => { said.push({type: event.type, x: event.x, y: event.y, pressed: event.pressed}); }};
    const handle = mountCanvas(host(), {snapshot: () => state.get(), subscribe: state.subscribe, surface: () => surface});
    const root = handle.element.querySelector<HTMLElement>('[part~="canvas-root"]') ?? handle.element;
    Object.defineProperties(root, {clientWidth: {value: 100}, clientHeight: {value: 50}});
    // Shown at twice its size, as a scaled stage shows it.
    root.querySelector('canvas')!.getBoundingClientRect = () => ({left: 10, top: 10, width: 200, height: 100} as DOMRect);
    pointer(root, 'pointerdown', 110, 60);
    expect([said, root.style.touchAction]).toEqual([[], '']);
    state.set({pointer: true});
    expect(root.style.touchAction).toBe('none');
    pointer(root, 'pointermove', 30, 10);
    pointer(root, 'pointerdown', 110, 60);
    pointer(root, 'pointermove', 310, 60);
    pointer(root, 'pointerup', 310, 60);
    expect(said).toEqual([{type: 'move', x: 10, y: 0, pressed: false}, {type: 'down', x: 50, y: 25, pressed: true}, {type: 'move', x: 150, y: 25, pressed: true}, {type: 'up', x: 150, y: 25, pressed: false}]);
    // A press still held when the drawing stops taking them is cancelled where it was.
    pointer(root, 'pointerdown', 110, 60);
    state.set({});
    expect(said.at(-1)).toEqual({type: 'cancel', x: 50, y: 25, pressed: false});
    handle.destroy();
  });

  it('canvas tells its surface the ratio of the screen it is taken to, until it goes', () => {
    const screen = stubPixelRatio(1), resize = vi.fn();
    const surface = {attach: () => () => {}, frame: () => {}, resize};
    const handle = mountCanvas(host(), {snapshot: () => ({}), surface: () => surface});
    screen.change(2);
    expect(resize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ratio: 2}));
    handle.destroy();
    expect(screen.listeners).toBe(0);
  });

  it('plot says that it is disabled, as its style contract declares', () => {
    const state = store<{values: number[]; mode: 'line'; min: number; max: number; disabled?: boolean}>({values: [0, 1], mode: 'line', min: 0, max: 1});
    const {element} = mountPlot(host(), {snapshot: () => state.get(), subscribe: state.subscribe});
    expect(element.dataset.disabled).toBe('false');
    state.set({...state.get(), disabled: true});
    expect(element.dataset.disabled).toBe('true');
  });

  describe('canvas that takes a pointer', () => {
    /** A canvas of 200 by 100 pixels and what its surface is told, a word for each. */
    function drawing(state: {pointer?: boolean; disabled?: boolean} = {pointer: true}) {
      const box = store(state), said: string[] = [], heard: CanvasPointer[] = [];
      const surface = {attach: () => () => {}, frame: () => {}, resize: () => {}, pointer: (event: CanvasPointer) => { heard.push(event); said.push(`${event.type} ${event.x} ${event.y}`); }};
      const handle = mountCanvas(host(), {snapshot: () => box.get(), subscribe: box.subscribe, surface: () => surface}, {label: 'Play'});
      const root = handle.element;
      Object.defineProperties(root, {clientWidth: {value: 200}, clientHeight: {value: 100}});
      root.querySelector('canvas')!.getBoundingClientRect = () => ({left: 0, top: 0, width: 200, height: 100} as DOMRect);
      return {box, said, heard, handle, root, mark: root.querySelector<HTMLElement>('[part~="canvas-point"]')!, take: () => said.splice(0)};
    }
    const lift = (root: HTMLElement, name: string) => root.dispatchEvent(new KeyboardEvent('keyup', {key: name, bubbles: true}));
    const says = (root: HTMLElement) => ['role', 'aria-label', 'tabindex', 'aria-disabled'].map(name => root.getAttribute(name));

    it('is a button in the tab order, and a picture where it takes none', () => {
      const {box, root} = drawing({});
      expect(says(root)).toEqual(['img', 'Play', null, null]);
      box.set({pointer: true});
      expect(says(root)).toEqual(['button', 'Play', '0', 'false']);
      box.set({pointer: true, disabled: true});
      expect([says(root), root.dataset.disabled]).toEqual([['button', 'Play', null, 'true'], 'true']);
      box.set({});
      expect(says(root)).toEqual(['img', 'Play', null, null]);
    });

    it('is pressed by the keyboard: the arrow keys move a point, and Space or Enter presses there until it is let go', () => {
      const {root, said, heard, mark, take} = drawing();
      expect(mark.hidden).toBe(true);
      key(root, ' ');
      key(root, ' ', {repeat: true});
      expect([mark.hidden, mark.dataset.active]).toEqual([false, 'true']);
      // A second key changes nothing until the first is up.
      key(root, 'Enter');
      lift(root, 'Enter');
      expect(said).toEqual(['down 100 50']);
      key(root, 'ArrowRight', {shiftKey: true});
      key(root, 'ArrowUp');
      lift(root, ' ');
      expect(take()).toEqual(['down 100 50', 'move 120 50', 'move 120 49', 'up 120 49']);
      expect(heard.map(({id, kind, pressed, pressure, shift}) => [id, kind, pressed, pressure, shift])).toEqual([
        [-1, 'keyboard', true, 0.5, false], [-1, 'keyboard', true, 0.5, true], [-1, 'keyboard', true, 0.5, false], [-1, 'keyboard', false, 0, false]]);
      expect([mark.style.getPropertyValue('--wui-point-x'), mark.style.getPropertyValue('--wui-point-y'), mark.dataset.active]).toEqual(['60%', '49%', 'false']);
      // The point stays on the drawing, and moves without a press as a mouse does.
      for (let time = 0; time < 6; time++) key(root, 'ArrowRight', {shiftKey: true});
      expect([take().at(-1), heard.at(-1)!.pressed]).toEqual(['move 199 49', false]);
      key(root, 'Enter');
      lift(root, 'Enter');
      expect(take()).toEqual(['down 199 49', 'up 199 49']);
      // What it takes the page does not: Space scrolls nothing. Every other key, and the browser's own shortcuts, are left alone.
      expect([key(root, ' '), key(root, 'ArrowDown')]).toEqual([false, false]);
      lift(root, ' ');
      take();
      expect([key(root, 'Tab'), key(root, 'a'), key(root, 'ArrowLeft', {altKey: true}), key(root, 'ArrowLeft', {metaKey: true}), key(root, 'Enter', {ctrlKey: true}), take()]).toEqual([true, true, true, true, true, []]);
    });

    it('ends a key’s press when the focus leaves, when it takes none any more and when it goes', () => {
      const {box, root, mark, take, handle} = drawing();
      key(root, ' ');
      root.dispatchEvent(new FocusEvent('blur'));
      lift(root, ' ');
      expect([take(), mark.hidden]).toEqual([['down 100 50', 'cancel 100 50'], true]);
      key(root, ' ');
      box.set({pointer: true, disabled: true});
      lift(root, ' ');
      key(root, ' ');
      expect([take(), mark.hidden]).toEqual([['down 100 50', 'cancel 100 50'], true]);
      box.set({pointer: true});
      key(root, 'Enter');
      handle.destroy();
      expect(take()).toEqual(['down 100 50', 'cancel 100 50']);
    });

    it('hears a finger leave that something else takes, or that lifts after the drawing was moved in the page', () => {
      const {root, take, heard} = drawing();
      const finger = (type: string, on: Element = root) => on.dispatchEvent(new PointerEvent(type, {pointerId: 7, pointerType: 'touch', clientX: 40, clientY: 30, bubbles: true}));
      finger('pointerdown');
      finger('lostpointercapture');
      expect(take()).toEqual(['down 40 30', 'cancel 40 30']);
      finger('pointerdown');
      document.body.append(root.parentElement!);
      finger('pointerup', document.body);
      finger('pointerup', document.body);
      expect([take(), heard.at(-1)!.pressed]).toEqual([['down 40 30', 'up 40 30'], false]);
      // Out of the page it has no place to say, and the press ends where it last was.
      finger('pointerdown');
      root.remove();
      finger('pointerup', document.body);
      expect([take(), heard.at(-1)!.pressed]).toEqual([['down 40 30', 'cancel 40 30'], false]);
    });

    it('ends a press whose lift nobody heard, as under a dialog, with the next one', () => {
      const {root, take, heard} = drawing();
      const down = (pointerId: number, pointerType: string, clientX: number, isPrimary = true) =>
        root.dispatchEvent(new PointerEvent('pointerdown', {pointerId, pointerType, isPrimary, clientX, clientY: 30, bubbles: true}));
      down(1, 'mouse', 40);
      down(1, 'mouse', 60);
      expect(take()).toEqual(['down 40 30', 'cancel 40 30', 'down 60 30']);
      // A finger has another number each time: the first on the screen says that no other is on it, and the second does not.
      down(7, 'touch', 80);
      down(8, 'touch', 100, false);
      expect(take()).toEqual(['down 80 30', 'down 100 30']);
      down(9, 'touch', 120);
      expect([take(), heard.at(-1)!.id]).toEqual([['cancel 80 30', 'cancel 100 30', 'down 120 30'], 9]);
      root.dispatchEvent(new PointerEvent('pointerup', {pointerId: 1, pointerType: 'mouse', clientX: 60, clientY: 30, bubbles: true}));
      expect(take()).toEqual(['up 60 30']);
    });

    it('tells what fails in its surface, and a failure of what it tells goes no further', () => {
      const failure = new Error('no drawing'), escaped = vi.fn();
      const onError = vi.fn(() => { throw new Error('no report'); });
      const surface = {attach: () => () => {}, frame: () => {}, resize: () => {}, pointer: () => { throw failure; }};
      const handle = mountCanvas(host(), {snapshot: () => ({pointer: true}), surface: () => surface}, {onError});
      window.addEventListener('error', escaped);
      key(handle.element, ' ');
      handle.destroy();
      window.removeEventListener('error', escaped);
      expect(onError.mock.calls).toEqual([[failure], [failure]]);
      expect(escaped).not.toHaveBeenCalled();
    });

    it('is held for a moment by a screen reader’s press, which is a click alone, and not by the click of a pointer', () => {
      vi.useFakeTimers();
      const {box, root, take} = drawing();
      root.click();
      expect(take()).toEqual(['down 100 50']);
      vi.runAllTimers();
      expect(take()).toEqual(['up 100 50']);
      pointer(root, 'pointerdown', 10, 20);
      pointer(root, 'pointerup', 10, 20);
      root.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));
      expect(take()).toEqual(['down 10 20', 'up 10 20']);
      box.set({pointer: true, disabled: true});
      root.click();
      vi.runAllTimers();
      expect(take()).toEqual([]);
    });
  });

  it('pad draws a trace under its point, the reach of a modulation and where the two are now', () => {
    let now: {x?: number; y?: number} | undefined = {x: 0.75};
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const state = store({x: {value: 0.5, min: 0, max: 1, modulation: {min: 0.25, max: 0.75}}, y: {value: 0.5, min: 0, max: 1}, trace: [{x: 0, y: 0.5}, {x: 0.5, y: 0.5}, {x: 1, y: 0}]});
    const handle = mountPad(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setValue: () => {}, live: () => now});
    expect(handle.element.querySelector('[part~="pad-trace"]')!.getAttribute('d')).toBe('M0 50L50 50L100 100');
    const reach = handle.element.querySelector('[part~="pad-reach"]')!, live = handle.element.querySelector<HTMLElement>('[part~="pad-live"]')!;
    expect([reach.getAttribute('visibility'), reach.getAttribute('x'), reach.getAttribute('width')]).toEqual(['visible', '25', '50']);
    expect([live.hidden, live.style.left, live.style.top]).toEqual([false, '75%', '50%']);
    now = {x: 0.3, y: 1};
    frames.at(-1)!(0);
    expect([live.style.left, live.style.top]).toEqual(['30%', '0%']);
    // Nothing to read: the dot goes, and it is asked again while there is a reach.
    now = undefined;
    const before = frames.length;
    frames.at(-1)!(0);
    expect([live.hidden, frames.length]).toEqual([true, before + 1]);
    handle.destroy();
    vi.unstubAllGlobals();
  });

  it('wave draws the cycle between two frames at its position, and a drag moves the position', () => {
    const SINE = [0, 1, 0, -1], SQUARE = [1, 1, -1, -1];
    const state = store({frames: [SINE, SQUARE] as readonly (readonly number[])[], value: 0, min: 0, max: 1});
    const handle = mountWavetable(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setValue: value => state.set({...state.get(), value})}, {label: 'Oscillator A'});
    const frame = handle.element.querySelector<HTMLElement>('[part~="wavetable-plot"]')!, area = handle.element.querySelector<HTMLElement>('[part~="wavetable-area"]')!;
    box(area, 200, 200);
    const line = handle.element.querySelector('[part~="wavetable-line"]')!;
    expect([frame.getAttribute('role'), frame.getAttribute('aria-label'), frame.getAttribute('aria-valuetext')]).toEqual(['slider', 'Oscillator A', 'Position 0%']);
    // One cycle, closed by its first sample, at the front of the stack (DEC-177): 74 along from the left,
    // its middle 27 above the bottom, +1 at the top of its 54.
    expect(line.getAttribute('d')).toBe('M0 73L18.5 46L37 73L55.5 100L74 73');
    // The table at nine places stands behind it, the back drawn first and fainter.
    const layers = [...handle.element.querySelectorAll<SVGPathElement>('[part~="wavetable-frames"] path')];
    expect(layers).toHaveLength(9);
    expect(layers[0]!.getAttribute('d')).toBe('M24 10L42.5 10L61 64L79.5 64L98 10');
    expect(Number(layers[0]!.style.strokeOpacity)).toBeLessThan(Number(layers[8]!.style.strokeOpacity));
    expect(frame.hasAttribute('data-value-tag')).toBe(true);
    // Up by half the height is half the table.
    pointer(frame, 'pointerdown', 10, 150);
    pointer(frame, 'pointermove', 10, 50);
    pointer(frame, 'pointerup', 10, 50);
    expect(state.get().value).toBeCloseTo(0.5);
    // Halfway through the table is halfway back in the stack: 12 along and 18 up.
    expect(line.getAttribute('d')).toBe('M12 41.5L30.5 28L49 68.5L67.5 82L86 41.5');
    expect(handle.element.querySelector<HTMLElement>('[part~="wavetable-head"]')!.style.left).toBe('12%');
    key(frame, 'End');
    key(frame, 'ArrowDown', {shiftKey: true});
    expect(state.get().value).toBeCloseTo(0.9);
    handle.destroy();
  });

  it('wave follows a modulated position, and is a picture when it cannot be moved', () => {
    let now: number | undefined = 1;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const table = [[0, 1, 0, -1], [1, 1, -1, -1]];
    const handle = mountWavetable(host(), {snapshot: () => ({frames: table, value: 0, min: 0, max: 1, modulation: {min: 0, max: 1}}), live: () => now});
    const frame = handle.element.querySelector<HTMLElement>('[part~="wavetable-plot"]')!, live = handle.element.querySelector('[part~="wavetable-live"]')!;
    expect([frame.getAttribute('role'), frame.tabIndex]).toEqual(['img', -1]);
    expect([live.getAttribute('visibility'), live.getAttribute('d')]).toEqual(['visible', 'M24 10L42.5 10L61 64L79.5 64L98 10']);
    now = undefined;
    frames.at(-1)!(0);
    expect(live.getAttribute('visibility')).toBe('hidden');
    // A long table stands in the same nine layers as a short one.
    const long = mountWavetable(host(), {snapshot: () => ({frames: Array.from({length: 40}, () => [0, 0]), value: 0, min: 0, max: 1})});
    expect(long.element.querySelectorAll('[part~="wavetable-frames"] path')).toHaveLength(9);
    handle.destroy(); long.destroy();
    vi.unstubAllGlobals();
  });

  it('slider fills from an origin to either side of it, and from the start of its track without one (DEC-109)', () => {
    const state = store({value: 0.5, min: -1, max: 1, float: true, origin: 0} as {value: number; min: number; max: number; float: boolean; origin?: number});
    const handle = mountSlider(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setValue: () => {}});
    const fill = handle.element.querySelector<HTMLElement>('[part~="fader-fill"]')!;
    expect([handle.element.dataset.bipolar, fill.style.left, fill.style.width]).toEqual(['true', '50%', '25%']);
    state.set({...state.get(), value: -0.5});
    expect([fill.style.left, fill.style.width]).toEqual(['25%', '25%']);
    state.set({...state.get(), value: 0});
    expect(fill.style.width).toBe('0%');
    // An origin elsewhere than the middle; and none again.
    state.set({value: 1, min: -1, max: 1, float: true, origin: -1});
    expect([fill.style.left, fill.style.width]).toEqual(['0%', '100%']);
    state.set({value: 0.5, min: -1, max: 1, float: true});
    expect([handle.element.dataset.bipolar, fill.style.left, fill.style.width]).toEqual(['false', '', '75%']);
    handle.destroy();
  });

  it('range slider moves the nearer of two handles, never lets them cross, and moves both with Shift (DEC-109)', () => {
    const state = store({low: 40, high: 80, min: 0, max: 100});
    const setSpan = vi.fn((low: number, high: number) => state.set({...state.get(), low, high}));
    const handle = mountRangeSlider(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setSpan}, {label: 'Keys'});
    const track = handle.element.querySelector<HTMLElement>('[part~="range-track"]')!, fill = handle.element.querySelector<HTMLElement>('[part~="range-fill"]')!;
    const [low, high] = [...handle.element.querySelectorAll<HTMLElement>('[part~="range-thumb"]')] as [HTMLElement, HTMLElement];
    box(track, 200, 32);
    expect([track.getAttribute('role'), track.getAttribute('aria-label'), low.getAttribute('aria-label'), high.getAttribute('aria-label')]).toEqual(['group', 'Keys', 'Keys from', 'Keys to']);
    expect([fill.style.left, fill.style.width, low.style.left, high.style.left]).toEqual(['40%', '40%', '40%', '80%']);
    // Each handle is a slider that runs as far as the other.
    expect([low.getAttribute('aria-valuenow'), low.getAttribute('aria-valuemax'), high.getAttribute('aria-valuemin'), high.getAttribute('aria-valuemax')]).toEqual(['40', '80', '40', '100']);
    // A press on the track takes the nearer handle there.
    pointer(track, 'pointerdown', 20, 10);
    expect(setSpan).toHaveBeenLastCalledWith(10, 80);
    // Dragged past the other it stops at it.
    pointer(track, 'pointermove', 190, 10);
    expect(setSpan).toHaveBeenLastCalledWith(80, 80);
    pointer(track, 'pointerup', 190, 10);
    pointer(track, 'pointermove', 0, 10);
    expect(state.get()).toMatchObject({low: 80, high: 80});
    // A press on a handle only takes hold of it; with Shift a drag moves both and keeps their distance, as far as the range lets them.
    state.set({low: 40, high: 80, min: 0, max: 100});
    setSpan.mockClear();
    pointer(high, 'pointerdown', 160, 10);
    expect(setSpan).not.toHaveBeenCalled();
    pointer(track, 'pointermove', 180, 10, {shiftKey: true});
    expect(setSpan).toHaveBeenLastCalledWith(50, 90);
    pointer(track, 'pointermove', 400, 10, {shiftKey: true});
    expect(setSpan).toHaveBeenLastCalledWith(60, 100);
    pointer(track, 'pointerup', 400, 10);
    // Keys step the focused handle, by ten with the page keys, and Home and End go as far as it can.
    state.set({low: 40, high: 80, min: 0, max: 100});
    key(low, 'ArrowRight');
    key(low, 'PageUp');
    expect(state.get().low).toBe(51);
    key(low, 'End');
    expect(state.get()).toMatchObject({low: 80, high: 80});
    key(high, 'Home');
    key(high, 'ArrowLeft');
    expect(state.get()).toMatchObject({low: 80, high: 80});
    key(low, 'Home');
    expect(state.get().low).toBe(0);
    // Disabled it takes nothing and is no stop.
    setSpan.mockClear();
    state.set({...state.get(), disabled: true} as never);
    pointer(track, 'pointerdown', 100, 10);
    key(low, 'ArrowRight');
    expect([setSpan.mock.calls.length, low.tabIndex, track.getAttribute('aria-disabled')]).toEqual([0, -1, 'true']);
    handle.destroy();
    // A range of fractions moves by a hundredth of itself without a step.
    const fine = store({low: 0.2, high: 0.8, min: 0, max: 1, float: true});
    const other = mountRangeSlider(host(), {snapshot: () => fine.get(), subscribe: fine.subscribe, setSpan: (from, to) => fine.set({...fine.get(), low: from, high: to})});
    key(other.element.querySelector<HTMLElement>('[data-end="high"]')!, 'ArrowLeft');
    expect(fine.get().high).toBeCloseTo(0.79);
    other.destroy();
  });

  // A grid of modulation depths (DEC-106).
  const matrix = (depths: number[][], more: {disabled?: boolean; texts?: string[][]} = {}) => store({
    rows: [{label: 'LFO 1'}, {label: 'LFO 2'}] as {label: string; disabled?: boolean}[],
    columns: [{label: 'Cutoff'}, {label: 'Pitch'}, {label: 'Voices', disabled: true}] as {label: string; disabled?: boolean}[], depths, ...more});

  it('modulation matrix names its rows and columns and draws each depth as a bar from the middle of its cell', () => {
    const state = matrix([[0.5, -0.25, 0], [0, 2, 0]], {texts: [['2000 Hz', '-3 st', ''], ['0 Hz', '12 st', '']]});
    const handle = mountModulationMatrix(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setDepth: () => {}});
    const root = handle.element;
    expect([root.getAttribute('role'), root.getAttribute('aria-label'), root.style.gridTemplateColumns]).toEqual(['group', 'Modulation matrix', 'auto repeat(3, auto)']);
    // The names of the columns, then each row: its name and its cells.
    expect([...root.children].map(node => node.getAttribute('part')!.split(' ').at(-1))).toEqual([
      'modmatrix-column', 'modmatrix-column', 'modmatrix-column', 'modmatrix-row', 'modmatrix-cell', 'modmatrix-cell', 'modmatrix-cell',
      'modmatrix-row', 'modmatrix-cell', 'modmatrix-cell', 'modmatrix-cell']);
    expect([...root.querySelectorAll('[part~="modmatrix-column"]')].map(node => [node.textContent, node.getAttribute('aria-disabled')])).toEqual([['Cutoff', 'false'], ['Pitch', 'false'], ['Voices', 'true']]);
    expect([...root.querySelectorAll('[part~="modmatrix-row"]')].map(node => node.textContent)).toEqual(['LFO 1', 'LFO 2']);
    const cells = [...root.querySelectorAll<HTMLElement>('[part~="modmatrix-cell"]')], fills = [...root.querySelectorAll<HTMLElement>('[part~="modmatrix-fill"]')];
    // Half the cell is the whole of a depth; a depth past the end is drawn at the end.
    expect(fills.map(fill => [fill.dataset.side, fill.style.width])).toEqual([['above', '25%'], ['below', '12.5%'], ['above', '0%'], ['above', '0%'], ['above', '50%'], ['above', '0%']]);
    expect(cells.slice(0, 2).map(cell => [cell.getAttribute('role'), cell.getAttribute('aria-label'), cell.getAttribute('aria-valuenow'), cell.getAttribute('aria-valuetext')]))
      .toEqual([['slider', 'LFO 1 to Cutoff', '50', '2000 Hz'], ['slider', 'LFO 1 to Pitch', '-25', '-3 st']]);
    // No figures in a cell (DEC-177): the bar is the depth, and a zero depth is a tick at the middle.
    expect(cells.map(cell => [cell.textContent, cell.dataset.zero])).toEqual([['', 'false'], ['', 'false'], ['', 'true'], ['', 'true'], ['', 'false'], ['', 'true']]);
    // A cell of a column that is not there is no stop; each row has one tab stop.
    expect(cells.map(cell => [cell.getAttribute('aria-disabled'), cell.tabIndex])).toEqual([['false', 0], ['false', -1], ['true', -1], ['false', 0], ['false', -1], ['true', -1]]);
    // Without texts a depth is read out as a percent; the whole grid can be disabled.
    state.set({...state.get(), texts: undefined, disabled: true});
    expect([cells[1]!.getAttribute('aria-valuetext'), root.dataset.disabled, cells[0]!.getAttribute('aria-disabled')]).toEqual(['-25%', 'true', 'true']);
    // Another shape is built again: one row, two columns.
    state.set({rows: [{label: 'Envelope'}], columns: [{label: 'Level'}, {label: 'Pan'}], depths: [[1, -1]]});
    expect([root.querySelectorAll('[part~="modmatrix-cell"]').length, root.style.gridTemplateColumns]).toEqual([2, 'auto repeat(2, auto)']);
    expect([...root.querySelectorAll<HTMLElement>('[part~="modmatrix-fill"]')].map(fill => [fill.dataset.side, fill.style.width])).toEqual([['above', '50%'], ['below', '50%']]);
    handle.destroy();
    const filled = mountModulationMatrix(host(), {snapshot: () => matrix([[0, 0, 0], [0, 0, 0]]).get(), setDepth: () => {}}, {fill: true, label: 'Routing'});
    expect([filled.element.getAttribute('aria-label'), filled.element.style.gridTemplateColumns, filled.element.style.gridTemplateRows])
      .toEqual(['Routing', 'fit-content(40%) repeat(3, minmax(0, 1fr))', 'auto repeat(2, minmax(0, 1fr))']);
    filled.destroy();
    // Filling its host it is still a grid: its rule comes after the one that lays every filling control out as a row.
    expect(controlsStyle.indexOf('.wui-control--modmatrix[data-fill="true"]')).toBeGreaterThan(controlsStyle.indexOf(':where(.wui-control[data-fill="true"])'));
  });

  it('modulation matrix sets a depth by a drag sideways, zeroes it on a double click, and is stepped and walked with the keys', () => {
    const state = matrix([[0.5, 0, 0], [0, 0, 0]]);
    const setDepth = vi.fn((column: number, row: number, depth: number) => {
      state.set({...state.get(), depths: state.get().depths.map((line, at) => at === row ? line.map((value, index) => index === column ? depth : value) : line)});
    });
    const handle = mountModulationMatrix(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setDepth});
    const cells = [...handle.element.querySelectorAll<HTMLElement>('[part~="modmatrix-cell"]')];
    for (const cell of cells) box(cell, 48, 32);
    // A small cell is still set finely: the whole of a depth is 96 px of travel, from where it was.
    pointer(cells[0]!, 'pointerdown', 10, 10);
    expect(setDepth).not.toHaveBeenCalled();
    pointer(cells[0]!, 'pointermove', 34, 10);
    expect(setDepth).toHaveBeenLastCalledWith(0, 0, 0.75);
    pointer(cells[0]!, 'pointermove', -182, 10);
    expect(setDepth).toHaveBeenLastCalledWith(0, 0, -1);
    // With Shift the same travel is a tenth of it.
    pointer(cells[0]!, 'pointermove', 106, 10, {shiftKey: true});
    expect(setDepth).toHaveBeenLastCalledWith(0, 0, 0.6);
    pointer(cells[0]!, 'pointerup', 106, 10);
    setDepth.mockClear();
    pointer(cells[0]!, 'pointermove', 200, 10);
    expect(setDepth).not.toHaveBeenCalled();
    // A wide cell is dragged as it is drawn: half its width is the whole of a depth.
    box(cells[4]!, 400, 32);
    pointer(cells[4]!, 'pointerdown', 200, 10);
    pointer(cells[4]!, 'pointermove', 300, 10);
    expect(setDepth).toHaveBeenLastCalledWith(1, 1, 0.5);
    pointer(cells[4]!, 'pointercancel', 300, 10);
    cells[4]!.dispatchEvent(new MouseEvent('dblclick', {bubbles: true}));
    expect(setDepth).toHaveBeenLastCalledWith(1, 1, 0);
    // A cell of a column that is not there takes nothing.
    setDepth.mockClear();
    pointer(cells[2]!, 'pointerdown', 10, 10);
    pointer(cells[2]!, 'pointermove', 60, 10);
    key(cells[2]!, 'ArrowUp');
    expect(setDepth).not.toHaveBeenCalled();
    // Up and down step the focused cell, the page keys by more, Delete zeroes it.
    key(cells[0]!, 'ArrowUp');
    expect(setDepth).toHaveBeenLastCalledWith(0, 0, 0.61);
    key(cells[0]!, 'PageDown');
    expect(setDepth).toHaveBeenLastCalledWith(0, 0, 0.51);
    key(cells[0]!, 'Delete');
    expect(setDepth).toHaveBeenLastCalledWith(0, 0, 0);
    // Left and right move along the row, and the row's tab stop moves with the focus.
    cells[0]!.focus();
    key(cells[0]!, 'ArrowRight');
    expect([document.activeElement, cells[0]!.tabIndex, cells[1]!.tabIndex]).toEqual([cells[1], -1, 0]);
    // The other row keeps its own: the cell it was last pressed in.
    expect([cells[3]!.tabIndex, cells[4]!.tabIndex]).toEqual([-1, 0]);
    key(cells[1]!, 'ArrowLeft');
    key(cells[0]!, 'ArrowLeft');
    expect(document.activeElement).toBe(cells[0]);
    handle.destroy();
  });
});

describe('createControlGlyph (DEC-125)', () => {
  it('draws the glyph an object draws, on its own, for a caller\'s control', () => {
    const play = createControlGlyph(document, 'play');
    const pause = createControlGlyph(document, 'pause');
    expect([play.localName, play.getAttribute('aria-hidden'), play.getAttribute('stroke'), play.getAttribute('fill')]).toEqual(['svg', 'true', 'currentColor', 'none']);
    expect(play.innerHTML).not.toBe(pause.innerHTML);
    // The same paths a toggle with `glyph: 'play'` draws.
    const host = document.createElement('div');
    document.body.append(host);
    mountToggle(host, {snapshot: () => ({on: false}), setOn: () => undefined}, {glyph: 'play'});
    expect(host.querySelector('svg')!.innerHTML).toBe(play.innerHTML);
    host.remove();
  });

  it('draws a microphone and a tap, each a glyph of its own (DEC-131)', () => {
    const drawn = (['microphone', 'tap', 'bang'] as const).map((glyph) => createControlGlyph(document, glyph).innerHTML);
    expect(new Set(drawn).size).toBe(3);
    const host = document.createElement('div');
    document.body.append(host);
    mountToggle(host, {snapshot: () => ({on: true}), setOn: () => undefined}, {glyph: {off: 'microphone', on: 'microphone'}, labels: {off: 'Open', on: 'Close'}});
    expect(host.querySelector('svg')!.innerHTML).toBe(drawn[0]);
    const other = document.createElement('div');
    document.body.append(other);
    mountButton(other, {snapshot: () => ({}), press: () => undefined}, {glyph: 'tap', label: 'Tap'});
    expect(other.querySelector('svg')!.innerHTML).toBe(drawn[1]);
    host.remove();
    other.remove();
  });

  it('draws the notation glyphs, each one its own, with filled noteheads where a note is black (DEC-135)', () => {
    const names = ['dot', 'rest', 'flat', 'natural', 'sharp', 'tie', 'page', 'flow', 'larger', 'smaller',
      'note-whole', 'note-half', 'note-quarter', 'note-eighth', 'note-16th', 'note-32nd', 'note-64th', 'half', 'bang'] as const;
    const drawn = names.map((glyph) => createControlGlyph(document, glyph).innerHTML);
    expect(new Set(drawn).size).toBe(names.length);
    // A white note's head is an outline; a black one's is filled.
    expect(createControlGlyph(document, 'note-half').querySelector('[fill="currentColor"]')).toBeNull();
    expect(createControlGlyph(document, 'note-quarter').querySelector('[fill="currentColor"]')).not.toBeNull();
  });
});

describe('mountMenu with glyphs (DEC-135)', () => {
  it('shows the current glyph in place of its text, and each choice\'s glyph before its name', () => {
    const state = store({items: ['Half note', 'Quarter note', 'Eighth note'], index: 1});
    const binding = {snapshot: () => state.get(), select: (index: number) => state.set({...state.get(), index}), subscribe: state.subscribe};
    const window = host();
    const glyphs = ['note-half', 'note-quarter', 'note-eighth'] as const;
    const menu = mountMenu(host(), binding, {label: 'Note value', cardHost: window, glyphs});
    const trigger = menu.element.querySelector('button')!;
    const value = trigger.querySelector('[part~="menu-value"]')!;
    const drawn = (glyph: typeof glyphs[number]) => createControlGlyph(document, glyph).innerHTML;
    expect([value.textContent, value.querySelector('[part~="menu-glyph"]')!.innerHTML, trigger.getAttribute('aria-label')])
      .toEqual(['', drawn('note-quarter'), 'Note value: Quarter note']);
    trigger.click();
    const choices = [...window.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(choices.map((choice) => [choice.textContent, choice.querySelector('[part~="menu-glyph"]')!.innerHTML, choice.getAttribute('aria-selected')]))
      .toEqual([['Half note', drawn('note-half'), 'false'], ['Quarter note', drawn('note-quarter'), 'true'], ['Eighth note', drawn('note-eighth'), 'false']]);
    choices[2]!.click();
    expect([state.get().index, value.querySelector('[part~="menu-glyph"]')!.innerHTML, trigger.getAttribute('aria-label')])
      .toEqual([2, drawn('note-eighth'), 'Note value: Eighth note']);
    menu.destroy();
  });
});

describe('mountText (DEC-133)', () => {
  it('keeps what is typed until Enter or leaving it sends it, and gives the bound value back on Escape', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const sent: string[] = [];
    let value = '3/2';
    const listeners = new Set<() => void>();
    const handle = mountText(host, {
      snapshot: () => ({value, placeholder: 'Onset'}),
      setValue: (next) => { sent.push(next); value = next; for (const listener of listeners) listener(); },
      subscribe: (notify) => { listeners.add(notify); return () => listeners.delete(notify); },
    }, {label: 'Onset in quarters'});
    const field = host.querySelector<HTMLInputElement>('[part~="text-field"]')!;
    expect([field.value, field.placeholder, field.getAttribute('aria-label'), field.type]).toEqual(['3/2', 'Onset', 'Onset in quarters', 'text']);
    field.value = '7/3';
    field.dispatchEvent(new Event('input'));
    expect(sent).toEqual([]);
    field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', cancelable: true}));
    expect([sent, field.value]).toEqual([['7/3'], '7/3']);
    field.value = 'oops';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', cancelable: true}));
    expect([sent, field.value]).toEqual([['7/3'], '7/3']);
    field.value = '1';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));
    expect(sent).toEqual(['7/3', '1']);
    // A blur with nothing typed sends nothing.
    field.dispatchEvent(new Event('blur'));
    expect(sent).toEqual(['7/3', '1']);
    // While an input method is choosing a word, Enter and Escape are its own.
    field.value = 'にほん';
    field.dispatchEvent(new Event('input'));
    for (const name of ['Enter', 'Escape']) field.dispatchEvent(new KeyboardEvent('keydown', {key: name, isComposing: true}));
    expect([sent, field.value]).toEqual([['7/3', '1'], 'にほん']);
    field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
    expect(sent).toEqual(['7/3', '1', 'にほん']);
    handle.destroy();
    expect(host.querySelector('[part~="text-field"]')).toBeNull();
    host.remove();
  });
});

describe('a document field (DEC-186)', () => {
  it('tells a text once it is left, and saves only an offered file and only when pressed', () => {
    const box = document.createElement('div');
    document.body.append(box);
    let state: {text: string; accept?: string; offer?: {name: string; bytes?: number[]}} = {text: 'a,b'};
    let notify = () => {};
    const told: string[] = [], saved: string[] = [];
    const handle = mountDocumentField(box, {snapshot: () => state, setText: text => { told.push(text); state = {...state, text}; notify(); }, subscribe: listener => { notify = listener; return () => {}; }},
      {label: 'Data', save: file => { saved.push(`${file.name} ${file.data.size}`); }});
    const area = box.querySelector('textarea')!, [open, save] = [...box.querySelectorAll('button')];
    expect([area.value, area.getAttribute('aria-label'), open!.hidden, save!.hidden]).toEqual(['a,b', 'Data', false, true]);
    area.value = 'time,value\n0,1';
    area.dispatchEvent(new Event('input'));
    expect(told).toEqual([]);
    // What is being typed is not written over by another change.
    state = {...state, accept: ''}; notify();
    expect([area.value, open!.hidden]).toEqual(['time,value\n0,1', true]);
    area.dispatchEvent(new Event('blur'));
    area.dispatchEvent(new Event('blur'));
    expect(told).toEqual(['time,value\n0,1']);
    state = {...state, offer: {name: 'tune.mid', bytes: [77, 84, 104, 100]}}; notify();
    expect([save!.hidden, save!.textContent, saved]).toEqual([false, 'Save tune.mid', []]);
    save!.click();
    expect(saved).toEqual(['tune.mid 4']);
    handle.destroy();
    expect(box.querySelector('textarea')).toBeNull();
    box.remove();
  });

  /** A field on a store, what it told, and how a person types, leaves it and chooses a file. */
  function field(text: string) {
    const state = store({text}), told: string[] = [];
    const handle = mountDocumentField(host(), {snapshot: state.get, setText: next => { told.push(next); state.set({text: next}); }, subscribe: state.subscribe});
    const area = handle.element.querySelector('textarea')!;
    const type = (next: string) => { area.value = next; area.dispatchEvent(new Event('input')); };
    const leave = () => area.dispatchEvent(new Event('blur'));
    /** The file is read when the function this returns is called. */
    const choose = (content: string) => {
      const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
      handle.element.querySelector('button')!.click();
      const input = click.mock.contexts[0] as HTMLInputElement;
      click.mockRestore();
      let read!: (text: string) => void;
      Object.defineProperty(input, 'files', {configurable: true, value: [{text: () => new Promise(resolve => { read = resolve; })}]});
      input.dispatchEvent(new Event('change'));
      return async () => { read(content); await Promise.resolve(); await Promise.resolve(); };
    };
    return {state, told, handle, area, type, leave, choose};
  }

  it('never writes over what a person is typing: a text set meanwhile waits until the field is left', () => {
    const {state, told, area, type, leave} = field('first');
    type('first and more');
    state.set({text: 'from elsewhere'});
    expect([area.value, told]).toEqual(['first and more', []]);
    leave();
    expect([area.value, told, state.get().text]).toEqual(['first and more', ['first and more'], 'first and more']);
    // Nothing is left of what was typed: the text that waited is shown, and nothing is told.
    type('first and more?');
    state.set({text: 'from elsewhere'});
    type('first and more');
    leave();
    expect([area.value, told]).toEqual(['from elsewhere', ['first and more']]);
    // An input method has begun a word before it is in the field.
    area.dispatchEvent(new Event('compositionstart'));
    state.set({text: 'again'});
    expect(area.value).toBe('from elsewhere');
    leave();
    expect([area.value, told]).toEqual(['again', ['first and more']]);
  });

  it('tells a text that an extension of the browser writes, which is a change and no leaving', () => {
    const {state, told, area} = field('first');
    area.value = 'corrected';
    area.dispatchEvent(new Event('change'));
    expect(told).toEqual(['corrected']);
    state.set({text: 'from elsewhere'});
    expect(area.value).toBe('from elsewhere');
  });

  it('keeps the line ends of a text that was not changed', () => {
    const {told, area, type, leave} = field('a\r\nb');
    type('a\nb!');
    type('a\nb');
    leave();
    expect([area.value, told]).toEqual(['a\nb', []]);
  });

  it('gives way to the last thing chosen or typed, whichever file is read first', async () => {
    const {told, handle, area, type, leave, choose} = field('');
    const large = choose('large'), small = choose('small');
    await small();
    await large();
    expect([area.value, told]).toEqual(['small', ['small']]);
    const slow = choose('slow');
    type('typed since');
    await slow();
    expect([area.value, told]).toEqual(['typed since', ['small']]);
    leave();
    expect(told).toEqual(['small', 'typed since']);
    const late = choose('late');
    handle.destroy();
    await late();
    expect(told).toEqual(['small', 'typed since']);
  });
});

describe('a range whose step does not divide it', () => {
  const pointer = (target: Element, type: string, clientX: number, init: MouseEventInit = {}) => {
    const event = new MouseEvent(type, {clientX, clientY: 10, button: 0, bubbles: true, cancelable: true, ...init});
    Object.defineProperty(event, 'pointerId', {value: 1});
    target.dispatchEvent(event);
  };
  const RANGES: [min: number, max: number, step: number, float: boolean][] = [[1, 100, 5, false], [0, 10, 4, false], [1, 97, 5, false], [20, 20000, 50, true], [0, 1, .4, true], [0, 1.2, .4, true]];
  const bound = (min: number, max: number, step: number, float: boolean, value: number) => {
    const state = store<RangeState>({value, min, max, step, float}), told: number[] = [];
    return {state, told, binding: {snapshot: () => state.get(), subscribe: state.subscribe, setValue: (next: number) => { told.push(next); state.set({...state.get(), value: next}); }}};
  };

  it.each(RANGES)('is a slider, a dial and a number box that reach %d and %d and never pass them, by steps of %d', (min, max, step, float) => {
    for (const [mount, part] of [[mountSlider, 'slider'], [mountDial, 'slider'], [mountNumber, 'spinbutton']] as const) {
      const {told, binding} = bound(min, max, step, float, min);
      const control = mount(host(), binding).element.querySelector<HTMLElement>(`[role="${part}"]`)!;
      const said: number[] = [];
      for (let press = 0; press < 600; press++) { key(control, press % 2 ? 'ArrowUp' : 'PageUp'); said.push(Number(control.getAttribute('aria-valuetext'))); }
      expect([told.at(-1), said.at(-1)]).toEqual([max, max]);
      expect(Math.max(...told, ...said)).toBe(max);
      // And back on the steps, down to the other end.
      for (let press = 0; press < 600; press++) key(control, 'ArrowDown');
      expect([told.at(-1), Math.min(...told)]).toEqual([min, min]);
      if (part === 'spinbutton') continue;
      key(control, 'End');
      expect([told.at(-1), Number(control.getAttribute('aria-valuetext'))]).toEqual([max, max]);
    }
  });

  it('gives a slider and a range slider the same steps, with the far end for the last', () => {
    const {told, binding} = bound(1, 100, 5, false, 1);
    const fader = mountSlider(host(), binding, {keyStep: 5}).element.querySelector<HTMLElement>('.wui-fader')!;
    const span = store({low: 1, high: 1, min: 1, max: 100, step: 5}), highs: number[] = [];
    const range = mountRangeSlider(host(), {snapshot: () => span.get(), subscribe: span.subscribe, setSpan: (low, high) => { highs.push(high); span.set({...span.get(), low, high}); }});
    const high = range.element.querySelector<HTMLElement>('[data-end="high"]')!;
    for (const name of [...Array<string>(21).fill('ArrowRight'), 'ArrowLeft', 'End', 'ArrowLeft']) { key(fader, name); key(high, name); }
    expect(highs.slice(0, 3)).toEqual([6, 11, 16]);
    expect(highs.slice(-5)).toEqual([96, 100, 96, 100, 96]);
    // At its end a slider tells its value again; a range slider has nothing to say.
    expect(told.filter((value, at) => value !== told[at - 1])).toEqual(highs);
  });

  it('is a range slider that moves one end and leaves the other, and keeps the distance of both', () => {
    const state = store({low: 1, high: 98, min: 1, max: 100, step: 5});
    const {element} = mountRangeSlider(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setSpan: (low, high) => state.set({...state.get(), low, high})});
    const [low, high] = [...element.querySelectorAll<HTMLElement>('[part~="range-thumb"]')] as [HTMLElement, HTMLElement];
    // The upper end stands between two steps: a key on the lower one does not carry it to either.
    key(low, 'ArrowRight');
    expect(state.get()).toMatchObject({low: 6, high: 98});
    key(low, 'End');
    expect(state.get()).toMatchObject({low: 98, high: 98});
    key(high, 'End');
    expect([state.get().high, high.getAttribute('aria-valuenow')]).toEqual([100, '100']);
    // Both, with Shift, as far as the range goes and no further.
    state.set({...state.get(), low: 41, high: 81});
    const track = element.querySelector<HTMLElement>('[part~="range-track"]')!;
    track.getBoundingClientRect = () => new DOMRect(0, 0, 99, 32);
    pointer(high, 'pointerdown', 80);
    pointer(track, 'pointermove', 86, {shiftKey: true});
    expect(state.get()).toMatchObject({low: 46, high: 86});
    pointer(track, 'pointermove', 400, {shiftKey: true});
    expect(state.get()).toMatchObject({low: 60, high: 100});
    pointer(track, 'pointerup', 400);
  });

  it('gives a whole number within the ends when these are not whole', () => {
    const told: number[] = [], state = {min: .6, max: 10.5};
    const number = mountNumber(host(), {snapshot: () => ({...state, value: 10}), setValue: value => told.push(value)}).element.querySelector('input')!;
    const bars = mountMultislider(host(), {snapshot: () => ({...state, values: [10]}), setValues: ([value]) => told.push(value!)}).element.querySelector('[role="slider"]')!;
    const knob = mountDial(host(), {snapshot: () => ({...state, value: 10}), setValue: value => told.push(value)}).element.querySelector('[role="slider"]')!;
    for (const control of [number, bars, knob]) key(control, 'PageUp');
    expect(told).toEqual([10, 10, 10]);
  });
});

describe('one tab stop, always', () => {
  const stops = (root: HTMLElement, part: string) => [...root.querySelectorAll<HTMLElement>(`[part~="${part}"]`)].map(node => node.tabIndex);

  it('a multislider that was empty has one again with its values', () => {
    const state = store({values: [1, 2, 3], min: 0, max: 4});
    const {element} = mountMultislider(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setValues: () => {}});
    element.querySelectorAll<HTMLElement>('[part~="multislider-bar"]')[2]!.focus();
    state.set({...state.get(), values: []});
    state.set({...state.get(), values: [4, 5, 6]});
    expect(stops(element, 'multislider-bar')).toEqual([0, -1, -1]);
  });

  it('tabs and a list have it on the first item while the chosen one is not among them', () => {
    for (const [mount, part] of [[mountTabs, 'tabs-cell'], [mountList, 'list-cell']] as const) {
      const state = store({items: ['Opening', 'Theme', 'Coda'], index: 2});
      const {element} = mount(host(), {snapshot: () => state.get(), subscribe: state.subscribe, select: () => {}});
      expect(stops(element, part), part).toEqual([-1, -1, 0]);
      state.set({items: ['Opening', 'Theme'], index: 2});
      expect(stops(element, part), part).toEqual([0, -1]);
      state.set({items: ['Opening', 'Theme'], index: -1});
      expect(stops(element, part), part).toEqual([0, -1]);
    }
  });

  it('a row of a modulation matrix has it on a cell that takes something, and again where it was', () => {
    const columns = (first: boolean) => [{label: 'Cutoff', disabled: first}, {label: 'Pitch'}, {label: 'Pan'}];
    const state = store({rows: [{label: 'LFO'}, {label: 'Wheel', disabled: false}], columns: columns(true), depths: [[0, 0, 0], [0, 0, 0]]});
    const {element} = mountModulationMatrix(host(), {snapshot: () => state.get(), subscribe: state.subscribe, setDepth: () => {}});
    expect(stops(element, 'modmatrix-cell')).toEqual([-1, 0, -1, -1, 0, -1]);
    state.set({...state.get(), columns: columns(false)});
    expect(stops(element, 'modmatrix-cell')).toEqual([0, -1, -1, 0, -1, -1]);
    // A row that takes nothing at all has none.
    state.set({...state.get(), rows: [{label: 'LFO'}, {label: 'Wheel', disabled: true}]});
    expect(stops(element, 'modmatrix-cell')).toEqual([0, -1, -1, -1, -1, -1]);
  });
});

// A document names only the host of a shadow tree whose element has the focus.
describe('the focus in a shadow tree', () => {
  const shadow = () => host().attachShadow({mode: 'open'});
  afterEach(() => vi.unstubAllGlobals());

  it('is where the arrows and Tab of a menu\'s card go on from', () => {
    const root = shadow(), window = root.appendChild(document.createElement('div'));
    mountMenu(root, {snapshot: () => ({items: ['Opening', 'Theme', 'Coda'], index: 0}), select: () => {}}, {label: 'Part', cardHost: window});
    root.querySelector<HTMLElement>('[part~="menu-cell"]')!.click();
    const at = () => root.activeElement?.textContent || root.activeElement?.getAttribute('aria-label');
    const seen = [at()];
    for (const [name, init] of [['ArrowDown'], ['ArrowDown'], ['ArrowUp'], ['Tab'], ['Tab'], ['Tab', {shiftKey: true}]] as [string, KeyboardEventInit?][]) {
      key(root.activeElement!, name, init);
      seen.push(at());
    }
    expect(seen).toEqual(['Opening', 'Theme', 'Coda', 'Theme', 'Coda', 'Close', 'Coda']);
  });

  it('stays on a slider that turns and on a target that is drawn again', () => {
    let turned = () => {};
    vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { turned = callback; } observe(): void {} disconnect(): void {} });
    const root = shadow();
    const slider = mountSlider(root, {snapshot: () => ({value: 1, min: 0, max: 4}), setValue: () => {}}, {orientation: 'auto'});
    slider.element.querySelector<HTMLElement>('.wui-fader')!.focus();
    Object.defineProperties(slider.element, {clientWidth: {value: 20}, clientHeight: {value: 200}});
    turned();
    expect(root.activeElement?.getAttribute('aria-orientation')).toBe('vertical');
    const window = root.appendChild(document.createElement('div')), targets = ['f', 'q'].map(id => ({id, label: id, element: window}));
    const state = store<{active: boolean; targets: typeof targets; learning?: string}>({active: true, targets});
    mountMappingOverlay(window, {snapshot: () => state.get(), subscribe: state.subscribe, learn: learning => state.set({...state.get(), learning}), unmap: () => {}});
    const second = () => window.querySelector<HTMLElement>('[data-target="q"]')!;
    second().focus();
    second().click();
    expect([root.activeElement === second(), second().getAttribute('aria-pressed')]).toEqual([true, 'true']);
  });
});
