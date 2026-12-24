// @vitest-environment jsdom

import {afterEach, describe, expect, it} from 'vitest';
import {mountButton, type ButtonState} from '../src/controls';

afterEach(() => { document.body.replaceChildren(); });

/** A button over `state`, and what it says of itself. */
function button(state: ButtonState, held = false) {
  const host = document.body.appendChild(document.createElement('div'));
  const handle = mountButton(host, {
    snapshot: () => state, press() {}, ...(held ? {release() {}} : {}), subscribe: () => () => {},
  }, {label: 'Undo', stylesheet: false});
  const cell = host.querySelector('button')!;
  return {handle, cell, pressed: () => cell.getAttribute('aria-pressed')};
}

describe('the pressed state of a button', () => {
  it('is not claimed by one that only does something: a screen reader would call Undo a toggle', () => {
    const {handle, cell, pressed} = button({});
    expect(pressed()).toBeNull();
    cell.click();
    expect([pressed(), cell.dataset.flash]).toEqual([null, 'true']);
    handle.destroy();
  });

  it('is said where the binding has one, on and off', () => {
    const state: ButtonState = {active: false};
    const {handle, pressed} = button(state);
    expect(pressed()).toBe('false');
    state.active = true;
    handle.update();
    expect(pressed()).toBe('true');
    handle.destroy();
  });

  it('is said by a held button, which sounds while it is down', () => {
    const {handle, cell, pressed} = button({}, true);
    expect(pressed()).toBe('false');
    cell.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', bubbles: true}));
    expect(pressed()).toBe('true');
    cell.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true}));
    expect(pressed()).toBe('false');
    handle.destroy();
  });
});
