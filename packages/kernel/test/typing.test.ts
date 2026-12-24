// @vitest-environment jsdom
// Whose key a press is (DEC-143, DEC-155): what hears the keys of a whole
// page or component leaves alone those a person types into a field, wherever
// the field is, and those that work the control that has the focus.
import {describe, expect, it} from 'vitest';
import {isTyping} from '../src/elements';

/** What a listener on the page makes of a key pressed on `element`. */
function pressed(element: EventTarget, key: string): boolean {
  let typing: boolean | undefined;
  const listener = (event: Event) => { typing = isTyping(event); };
  document.addEventListener('keydown', listener);
  element.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, composed: true}));
  document.removeEventListener('keydown', listener);
  return typing!;
}

function element(name: string, attributes: Record<string, string> = {}): HTMLElement {
  const made = document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, value);
  return made;
}

/** On the page, in a component's open shadow tree, and in a component inside that. */
function places(): [string, Node][] {
  const outer = document.body.appendChild(element('practice-log')).attachShadow({mode: 'open'});
  const inner = outer.appendChild(element('practice-field')).attachShadow({mode: 'open'});
  return [['on the page', document.body], ['in a component', outer], ['in a component of a component', inner]];
}

describe('a key that is typed', () => {
  it.each(places())('is one pressed in a field %s', (_, place) => {
    for (const field of [element('input'), ...['text', 'password', 'number', 'search', 'date'].map(type => element('input', {type})), element('textarea'), element('select')]) {
      place.appendChild(field);
      expect([pressed(field, 'a'), pressed(field, ' '), pressed(field, 'ArrowLeft')], field.outerHTML).toEqual([true, true, true]);
    }
    // jsdom does not work out what is editable, and knows no EditContext.
    for (const editable of ['isContentEditable', 'editContext']) {
      expect(pressed(place.appendChild(Object.defineProperty(element('div'), editable, {value: true})), 'a'), editable).toBe(true);
    }
  });

  it.each(places())('is one that moves or presses the control that has the focus %s, and no other', (_, place) => {
    const moves = ['ArrowLeft', 'Home', 'PageUp'], presses = [' ', 'Enter'], input = (type: string) => element('input', {type});
    for (const [controls, keys] of [
      // What draws a control itself says by its role which it is.
      [[element('div', {role: 'slider', tabindex: '0'}), element('volume-dial', {role: 'slider', tabindex: '0'}), input('range')], moves],
      [[element('button', {role: 'radio'}), element('div', {role: 'option', tabindex: '-1'}), element('div', {role: 'tree', tabindex: '0'}), input('radio')], [...presses, ...moves]],
      [[element('button'), element('div', {role: 'switch', tabindex: '0'}), element('summary'), input('checkbox'), input('button'), input('color')], presses],
      [[element('a', {href: '#'}), element('div', {role: 'link', tabindex: '0'})], ['Enter']],
      // A whole that moves a mark among its parts, and a control that names what it takes besides, as UI Kit's played keyboard and its pad.
      [[element('div', {role: 'group', tabindex: '0', 'aria-activedescendant': 'key-60'})], [...presses, ...moves]],
      [[element('div', {role: 'slider', tabindex: '0', 'aria-keyshortcuts': 'Space Enter'})], [...presses, ...moves]],
      [[element('div', {role: 'group', tabindex: '0', 'aria-keyshortcuts': 'Home A'})], ['a', 'Home']],
      [[element('div', {tabindex: '0'}), element('div', {role: 'group', tabindex: '0'})], []],
    ] as const) {
      for (const control of controls) {
        place.appendChild(control);
        expect(['a', '1', ' ', 'Enter', 'ArrowLeft', 'Home', 'PageUp'].filter(key => pressed(control, key)), control.outerHTML).toEqual(keys);
      }
    }
  });

  it('is none pressed on what takes no text', () => {
    for (const [, place] of places()) for (const focused of [element('button'), element('a', {href: '#'}), element('div', {tabindex: '0'})]) {
      expect(pressed(place.appendChild(focused), 'a'), focused.outerHTML).toBe(false);
    }
    expect(pressed(document.body, 'a')).toBe(false);
    expect(pressed(document, 'a')).toBe(false);
    expect(isTyping(new Event('keydown'))).toBe(false);
  });

  it('is any pressed inside a closed shadow tree, which appears to come from an element that does not take the focus itself', () => {
    const closed = document.body.appendChild(element('secret-field')).attachShadow({mode: 'closed'});
    expect(pressed(closed.appendChild(element('input')), 'a')).toBe(true);
    // One that takes the focus itself hears its own keys and types nothing.
    const pad = document.body.appendChild(element('drum-pad', {tabindex: '0'}));
    pad.attachShadow({mode: 'closed'});
    expect(pressed(pad, 'a')).toBe(false);
  });
});
