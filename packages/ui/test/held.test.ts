// @vitest-environment jsdom
// What sounds for as long as it is held: a button with `release`, a pad with
// `setPressed`, a key of a piano and a drawing that takes a pointer. Whatever
// holds one, a finger, Space, Enter or a screen reader, the first of them
// presses it and the end of the last lets it go.
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {mountButton, mountCanvas, mountPad} from '../src/controls';
import {mountKeyboard} from '../src/keyboard';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  page = document.body;
  Reflect.deleteProperty(document, 'elementFromPoint');
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What each is mounted in: the page, or a shadow root on it. */
let page: HTMLElement | ShadowRoot = document.body;
function host(): HTMLElement {
  const element = document.createElement('div');
  page.append(element);
  return element;
}

interface Held {
  readonly handle: {update(): void; destroy(): void};
  /** Where the keys go, and what a finger or a screen reader presses. */
  readonly keys: HTMLElement;
  readonly on: HTMLElement;
}
let disabled = false;
/** Each on a binding that says when it is pressed and when it is let go. */
const holdable: Record<string, (say: (pressed: boolean) => void) => Held> = {
  'a button': say => {
    const handle = mountButton(host(), {snapshot: () => ({disabled}), press: () => say(true), release: () => say(false)});
    const button = handle.element.querySelector('button')!;
    return {handle, keys: button, on: button};
  },
  'a pad': say => {
    const axis = {value: .5, min: 0, max: 1};
    const handle = mountPad(host(), {snapshot: () => ({x: axis, y: axis, disabled}), setValue: () => {}, setPressed: say});
    const frame = handle.element.querySelector<HTMLElement>('[part~="pad-plot"]')!;
    return {handle, keys: frame, on: frame};
  },
  'a key of a piano': say => {
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote: (_, on) => say(on)});
    Object.defineProperty(page.getRootNode(), 'elementFromPoint', {configurable: true, value: () => handle.key(62)});
    return {handle, keys: handle.element, on: handle.key(62)!};
  },
  'a drawing': say => {
    const surface = {attach: () => () => {}, frame: () => {}, resize: () => {}, pointer: ({type}: {type: string}) => { if (type !== 'move') say(type === 'down'); }};
    const handle = mountCanvas(host(), {snapshot: () => ({pointer: true, disabled}), surface: () => surface});
    return {handle, keys: handle.element, on: handle.element};
  },
};
/** One of them, and what it said since it was last asked: `down` and `up`. */
function held(name: string) {
  disabled = false;
  const said: string[] = [];
  const one = holdable[name]!(pressed => { said.push(pressed ? 'down' : 'up'); });
  const key = (type: 'keydown' | 'keyup', name: string, init: KeyboardEventInit = {}, on: Element = one.keys): boolean =>
    on.dispatchEvent(new KeyboardEvent(type, {key: name, bubbles: true, cancelable: true, composed: true, ...init}));
  const finger = (type: string): boolean => one.on.dispatchEvent(new PointerEvent(type, {pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, composed: true}));
  const click = (init: PointerEventInit = {}): void => { one.on.dispatchEvent(new PointerEvent('click', {bubbles: true, composed: true, ...init})); };
  return {...one, key, finger, click, take: () => said.splice(0)};
}
const names = Object.keys(holdable);
/** Longer than a screen reader's press is held. */
const moment = (): void => { vi.advanceTimersByTime(200); };

it('a pad names the keys that hold it, which its role does not say, only where somebody hears of a press', () => {
  expect(held('a pad').keys.getAttribute('aria-keyshortcuts')).toBe('Space Enter');
  const axis = {value: .5, min: 0, max: 1};
  const still = mountPad(host(), {snapshot: () => ({x: axis, y: axis}), setValue: () => {}});
  expect(still.element.querySelector('[part~="pad-plot"]')!.hasAttribute('aria-keyshortcuts')).toBe(false);
});

it.each(names)('%s is pressed by the first and let go by the last of the keys that hold it', name => {
  const {key, take} = held(name);
  expect([key('keydown', ' '), key('keydown', ' ', {repeat: true}), key('keydown', 'Enter')]).toEqual([false, false, false]);
  // Chromium would click a button that a finger has just let go of as Space comes up.
  expect(key('keyup', ' ')).toBe(false);
  expect(take()).toEqual(['down']);
  key('keyup', 'Enter');
  expect(take()).toEqual(['up']);
  // A key that was down before the keyboard came here presses nothing, and what goes with Command, Control or Alt is not its own.
  key('keydown', 'Enter', {repeat: true});
  expect([key('keydown', ' ', {altKey: true}), key('keydown', 'Enter', {ctrlKey: true}), key('keydown', 'Enter', {metaKey: true}), key('keydown', 'a')]).toEqual([true, true, true, true]);
  expect(take()).toEqual([]);
});

it.each(names)('%s lets go of a key that only the page hears come up, or that is lost', name => {
  const {handle, keys, key, take} = held(name);
  // Safari and Firefox take the focus from what is moved in the page and tell it nothing.
  key('keydown', ' ');
  document.body.append(document.body.firstElementChild!);
  key('keyup', ' ', {}, document.body);
  expect(take()).toEqual(['down', 'up']);
  key('keydown', 'Enter');
  window.dispatchEvent(new FocusEvent('blur'));
  expect(take()).toEqual(['down', 'up']);
  key('keydown', ' ');
  keys.dispatchEvent(new FocusEvent('blur'));
  expect(take()).toEqual(['down', 'up']);
  // macOS says nothing of a key that comes up while Command is down.
  key('keydown', ' ');
  key('keydown', 'Meta', {metaKey: true});
  key('keyup', 'Meta');
  expect(take()).toEqual(['down', 'up']);
  key('keyup', ' ');
  expect(take()).toEqual([]);
  handle.destroy();
});

it.each(names)('%s is held for a moment by a screen reader’s press, which is a click alone', name => {
  const {on, click, take} = held(name);
  on.click();
  expect(take()).toEqual(['down']);
  moment();
  expect(take()).toEqual(['up']);
  // Firefox counts such a click. The next one is another press.
  click({pointerType: '', detail: 1});
  click({pointerType: ''});
  expect(take()).toEqual(['down', 'up', 'down']);
  moment();
  expect(take()).toEqual(['up']);
});

it.each(names)('%s takes no press from the click that a finger’s own press ends with', name => {
  const {on, finger, click, take} = held(name);
  finger('pointerdown');
  finger('pointerup');
  expect(take()).toEqual(['down', 'up']);
  // Chromium counts none for a finger whose press the control took from the page, and an older browser names no pointer.
  click({pointerType: 'touch', detail: 0});
  click({pointerType: 'touch', detail: 1});
  click({pointerType: 'mouse', detail: 1});
  on.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));
  moment();
  expect(take()).toEqual([]);
});

it.each(names.filter(name => name !== 'a drawing'))('%s takes a finger, a key and a screen reader together for one press', name => {
  const {on, key, finger, take} = held(name);
  finger('pointerdown');
  key('keydown', ' ');
  finger('pointerup');
  expect(take()).toEqual(['down']);
  // A screen reader presses nothing that is held already.
  on.click();
  key('keyup', ' ');
  expect(take()).toEqual(['up']);
  moment();
  expect(take()).toEqual([]);
});

it.each(names.filter(name => name !== 'a key of a piano'))('%s lets go at once when it is disabled, and takes nothing until it is not', name => {
  const {handle, on, key, finger, take} = held(name);
  const presses: Record<string, [() => void, () => void]> = {
    'a finger': [() => finger('pointerdown'), () => finger('pointerup')],
    'a key': [() => key('keydown', ' '), () => key('keyup', ' ')],
    'a screen reader': [() => on.click(), moment],
  };
  for (const [by, [press, lift]] of Object.entries(presses)) {
    disabled = false;
    handle.update();
    press();
    expect(take(), by).toEqual(['down']);
    disabled = true;
    handle.update();
    expect(take(), by).toEqual(['up']);
    lift();
    press();
    lift();
    expect(take(), by).toEqual([]);
  }
});

it.each(names.filter(name => name !== 'a key of a piano'))('%s that its own press disables is let go by it', name => {
  disabled = false;
  const said: string[] = [];
  const one = holdable[name]!(pressed => {
    said.push(pressed ? 'down' : 'up');
    if (pressed) { disabled = true; one.handle.update(); }
  });
  const enable = () => { disabled = false; one.handle.update(); };
  one.on.dispatchEvent(new PointerEvent('pointerdown', {pointerId: 1, bubbles: true}));
  expect(said).toEqual(['down', 'up']);
  enable();
  one.keys.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
  expect(said).toEqual(['down', 'up', 'down', 'up']);
  enable();
  one.on.click();
  expect(said).toEqual(['down', 'up', 'down', 'up', 'down', 'up']);
});

it.each(names)('%s that is pressed again as it is let go is held until that press ends', name => {
  disabled = false;
  for (const by of ['pointer', 'key']) {
    const said: string[] = [];
    let again: (() => void) | undefined;
    const {handle, keys, on} = holdable[name]!(pressed => {
      said.push(pressed ? 'down' : 'up');
      if (!pressed) { const press = again; again = undefined; press?.(); }
    });
    const send = (what: 'down' | 'up'): void => {
      if (by === 'pointer') on.dispatchEvent(new PointerEvent(`pointer${what}`, {pointerId: 7, isPrimary: true, bubbles: true}));
      else keys.dispatchEvent(new KeyboardEvent(`key${what}`, {key: ' ', bubbles: true}));
    };
    send('down');
    again = () => send('down');
    // The event that ended the first press is still on its way through the page when the second begins.
    send('up');
    expect(said, by).toEqual(['down', 'up', 'down']);
    send('up');
    expect(said, by).toEqual(['down', 'up', 'down', 'up']);
    handle.destroy();
  }
});

it.each(names)('%s in a shadow root hears an end that does not leave it, as one that a program makes', name => {
  page = document.body.appendChild(document.createElement('div')).attachShadow({mode: 'open'});
  const {keys, on, take} = held(name);
  for (const type of ['pointerdown', 'pointerup']) on.dispatchEvent(new PointerEvent(type, {pointerId: 7, isPrimary: true, bubbles: true}));
  expect(take()).toEqual(['down', 'up']);
  for (const type of ['keydown', 'keyup']) keys.dispatchEvent(new KeyboardEvent(type, {key: 'Enter', bubbles: true}));
  expect(take()).toEqual(['down', 'up']);
});

it.each(names)('%s keeps the mouse that holds it from selecting the page’s text, and from dragging what is selected', name => {
  const {on, finger} = held(name);
  const starts = (): boolean[] => ['selectstart', 'dragstart'].map(type => on.dispatchEvent(new Event(type, {bubbles: true, cancelable: true})));
  // A press the control takes from the page starts neither.
  if (finger('pointerdown')) expect(starts()).toEqual([false, false]);
  finger('pointerup');
  expect(starts()).toEqual([true, true]);
});

it.each(names)('%s lets go of everything when it is destroyed, and leaves nothing on the page', name => {
  const count = [document, window].map(target => [vi.spyOn(target, 'addEventListener'), vi.spyOn(target, 'removeEventListener')] as const);
  for (const press of ['finger', 'key', 'tap']) {
    const {handle, on, key, finger, take} = held(name);
    if (press === 'finger') finger('pointerdown'); else if (press === 'key') key('keydown', ' '); else on.click();
    handle.destroy();
    expect(take(), press).toEqual(['down', 'up']);
    moment();
    key('keyup', ' ', {}, document.body);
    expect(take(), press).toEqual([]);
  }
  expect(count.map(([added, removed]) => added.mock.calls.length - removed.mock.calls.length)).toEqual([0, 0]);
});
