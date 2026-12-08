// @vitest-environment jsdom

import {afterEach, describe, expect, it} from 'vitest';
import {mountDemos, type DemoScope} from '../src/components/demo-lifecycle';
import {bindTypeSwitch, defaultType, slideSideways, typeLabel} from '../src/components/element-demo-types';
import {ELEMENT_PARAMS} from '../src/lib/params';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pressed = () => [...document.querySelectorAll<HTMLButtonElement>('[data-value]')]
  .filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.dataset.value);

function panel(markup: string, fallback = 'piano-roll'): void {
  document.body.innerHTML = `<div data-wm-pg data-pg-tag="score-view">
    <div data-pg-types="type" data-pg-default="${fallback}">
      <button data-value="piano-roll"></button><button data-value="staff"></button><button data-value="waterfall"></button>
    </div>
    <div data-pg-stage>${markup}</div>
  </div>`;
}

/** A row of eight 100-pixel toggles in a 500-pixel panel, with the layout jsdom lacks stubbed in. */
function longRow() {
  const row = document.createElement('div');
  const buttons = Array.from({length: 8}, (_, index) => {
    const button = document.createElement('button');
    button.getBoundingClientRect = () => ({left: index * 100 - row.scrollLeft, right: (index + 1) * 100 - row.scrollLeft} as DOMRect);
    return button;
  });
  row.append(...buttons);
  document.body.append(row);
  let left = 0;
  Object.defineProperties(row, {
    clientWidth: {value: 500}, scrollWidth: {value: 800},
    scrollLeft: {get: () => left, set: (value: number) => { left = Math.max(0, Math.min(300, value)); row.dispatchEvent(new Event('scroll')); }},
  });
  row.getBoundingClientRect = () => ({left: 0, right: 500} as DOMRect);
  const cleanups: (() => void)[] = [];
  const scope = {
    active: true,
    signal: new AbortController().signal,
    add: (cleanup: () => void) => { cleanups.push(cleanup); },
    listen: (target: EventTarget, event: string, listener: (event: Event) => unknown) => {
      target.addEventListener(event, listener);
      cleanups.push(() => target.removeEventListener(event, listener));
    },
  } as unknown as DemoScope;
  return {row, buttons, scope, dispose: () => { for (const cleanup of cleanups) cleanup(); }};
}

/** A mouse pointer event at one horizontal position. */
function pointer(target: HTMLElement, type: string, clientX: number): void {
  const event = new MouseEvent(type, {clientX, button: 0, bubbles: true});
  Object.assign(event, {pointerId: 1, pointerType: 'mouse'});
  target.dispatchEvent(event);
}

let release: (() => void) | undefined;
afterEach(() => {
  release?.();
  release = undefined;
  document.body.innerHTML = '';
});

describe('Element demo type switch', () => {
  it('names values and resolves the default from the catalog fallback', () => {
    expect(typeLabel('piano-roll')).toBe('Piano roll');
    expect(typeLabel('vu')).toBe('VU');
    expect(defaultType(['vu', 'loudness'], 'vu — needle dial with peak and clip lamps')).toBe('vu');
    expect(defaultType(['score', 'live'], 'none')).toBeUndefined();
  });

  it('starts on the authored attribute, else the fallback', async () => {
    panel('<score-view type="staff"></score-view>');
    release = mountDemos('[data-pg-types]', bindTypeSwitch);
    expect(pressed()).toEqual(['staff']);
    release();
    panel('<score-view></score-view>');
    release = mountDemos('[data-pg-types]', bindTypeSwitch);
    expect(pressed()).toEqual(['piano-roll']);
  });

  it('writes the attribute on every instance of the tag and nothing else', () => {
    panel('<score-view></score-view><score-view type="staff"></score-view><score-player type="keep"></score-player>');
    release = mountDemos('[data-pg-types]', bindTypeSwitch);
    document.querySelector<HTMLButtonElement>('[data-value="waterfall"]')!.click();
    expect([...document.querySelectorAll('score-view')].map((view) => view.getAttribute('type'))).toEqual(['waterfall', 'waterfall']);
    expect(document.querySelector('score-player')!.getAttribute('type')).toBe('keep');
    expect(pressed()).toEqual(['waterfall']);
  });

  it('follows a change the element or script makes, and stops after release', async () => {
    panel('<score-view type="staff"></score-view>');
    release = mountDemos('[data-pg-types]', bindTypeSwitch);
    const view = document.querySelector('score-view')!;
    view.setAttribute('type', 'piano-roll');
    await flush();
    expect(pressed()).toEqual(['piano-roll']);
    release();
    release = undefined;
    view.setAttribute('type', 'waterfall');
    await flush();
    expect(pressed()).toEqual(['piano-roll']);
    document.querySelector<HTMLButtonElement>('[data-value="staff"]')!.click();
    expect(view.getAttribute('type')).toBe('waterfall');
  });

  it('slides a row too long for its panel: a vertical wheel and a drag scroll it, and the ends that hide toggles are marked', () => {
    const {row, buttons, scope, dispose} = longRow();
    const slide = slideSideways(row, scope);
    expect(row.dataset.more).toBe('end');
    const wheel = new WheelEvent('wheel', {deltaY: 120, cancelable: true});
    row.dispatchEvent(wheel);
    expect([row.scrollLeft, wheel.defaultPrevented, row.dataset.more]).toEqual([120, true, 'start end']);
    // At the end the wheel is left to the page.
    row.scrollLeft = 300;
    const past = new WheelEvent('wheel', {deltaY: 120, cancelable: true});
    row.dispatchEvent(past);
    expect([row.scrollLeft, past.defaultPrevented]).toEqual([300, false]);
    // A press that travels drags the row, and the click it ends in chooses nothing.
    row.scrollLeft = 100;
    pointer(row, 'pointerdown', 200);
    pointer(row, 'pointermove', 202);
    expect([row.scrollLeft, slide.dragged()]).toEqual([100, false]);
    pointer(row, 'pointermove', 150);
    pointer(row, 'pointerup', 150);
    expect([row.scrollLeft, slide.dragged()]).toEqual([150, true]);
    pointer(row, 'pointerdown', 10);
    pointer(row, 'pointerup', 10);
    expect(slide.dragged()).toBe(false);
    // A toggle beyond the right edge is brought fully into view.
    row.scrollLeft = 0;
    slide.reveal(buttons[7]!);
    expect(row.scrollLeft).toBe(800 - 500);
    slide.reveal(buttons[0]!);
    expect(row.scrollLeft).toBe(0);
    dispose();
  });

  it('every catalog switch is an enum whose fallback names an option', () => {
    const switches = Object.values(ELEMENT_PARAMS).flatMap((spec) => spec.params.filter((param) => param.switch).map((param) => ({tag: spec.tag, param})));
    expect(switches.map(({tag}) => tag).sort()).toEqual([
      'audio-effect', 'audio-level', 'audio-live', 'audio-meter', 'audio-oscilloscope', 'audio-spectrum', 'audio-transient', 'audio-view',
      'score-chord', 'score-effect', 'score-interval', 'score-live', 'score-note-input', 'score-pitch', 'score-rhythm', 'score-scale', 'score-view',
    ]);
    for (const {param} of switches) expect(defaultType(param.options ?? [], param.fallback)).toBeDefined();
  });
});
