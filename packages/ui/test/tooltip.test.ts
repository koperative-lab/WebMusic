// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {mountDial, mountNumber, mountTooltips, tooltipContent, type TooltipHandle} from '../src/controls';

let handles: TooltipHandle[] = [];
afterEach(() => {
  for (const handle of handles) handle.dispose();
  handles = [];
  document.body.replaceChildren();
});

function mount(help?: boolean): TooltipHandle {
  const handle = mountTooltips(document, help === undefined ? {} : {help});
  handles.push(handle);
  return handle;
}

const box = () => document.querySelector<HTMLElement>('[data-wm-tooltip]');
const shownName = () => (box()?.hidden === false ? box()!.querySelector('[data-part="name"]')!.textContent : undefined);
const shownDescription = () => box()!.querySelector<HTMLElement>('[data-part="description"]')!;

function hover(target: Element, x = 20, y = 30): void {
  target.dispatchEvent(new PointerEvent('pointerover', {bubbles: true, composed: true, clientX: x, clientY: y, pointerType: 'mouse'}));
}
function leaveWindow(from: Element): void {
  from.dispatchEvent(new PointerEvent('pointerout', {bubbles: true, composed: true, relatedTarget: null, pointerType: 'mouse'}));
}

function iconButton(label: string, attributes: Record<string, string> = {}): HTMLButtonElement {
  const button = document.createElement('button');
  button.setAttribute('aria-label', label);
  for (const [name, value] of Object.entries(attributes)) button.setAttribute(name, value);
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 5v14l11-7z"/></svg>';
  document.body.append(button);
  return button;
}

describe('tooltipContent', () => {
  it('names only what shows no text: icon controls and titled icons, not text, cards or readouts', () => {
    const icon = iconButton('Play');
    expect(tooltipContent(icon)).toEqual({name: 'Play', description: ''});
    const text = document.createElement('button');
    text.setAttribute('aria-label', 'Logic');
    text.textContent = 'Logic';
    expect(tooltipContent(text)).toBeUndefined();
    const link = document.createElement('a');
    link.href = '#';
    link.setAttribute('aria-label', 'GitHub (opens in a new tab)');
    link.textContent = 'GitHub';
    expect(tooltipContent(link)).toBeUndefined();
    const readout = document.createElement('button');
    readout.setAttribute('aria-label', 'Snap: 1/16');
    readout.textContent = '1/16';
    expect(tooltipContent(readout)).toBeUndefined();
    const card = document.createElement('article');
    card.title = 'Plays a score';
    card.textContent = 'score-player';
    expect(tooltipContent(card)).toBeUndefined();
    const glyph = document.createElement('button');
    glyph.setAttribute('aria-label', 'Close');
    glyph.textContent = '×';
    expect(tooltipContent(glyph)?.name).toBe('Close');
    const plain = document.createElement('div');
    plain.setAttribute('aria-label', 'Region');
    expect(tooltipContent(plain)).toBeUndefined();
    plain.title = 'Gain';
    expect(tooltipContent(plain)?.name).toBe('Gain');
    // A drawn control's handle shows its own value beside it (DEC-177): no box, except to describe it in help mode.
    const handle = document.createElement('div');
    handle.setAttribute('role', 'slider');
    handle.setAttribute('aria-label', 'Point 2 of 3');
    handle.setAttribute('aria-description', 'Drag to move the point');
    expect(tooltipContent(handle)?.name).toBe('Point 2 of 3');
    handle.dataset.valueTag = '';
    expect(tooltipContent(handle)).toBeUndefined();
    expect(tooltipContent(handle, true)).toEqual({name: 'Point 2 of 3', description: 'Drag to move the point'});
  });

  it('leaves out a field that shows its value and a dial whose name is printed under it, unless that is cut off', () => {
    const host = () => document.body.appendChild(document.createElement('div')), range = {snapshot: () => ({value: 40, min: 0, max: 127}), setValue: () => {}};
    const number = mountNumber(host(), range, {label: 'Start frame'});
    expect(tooltipContent(number.element.querySelector('input')!)).toBeUndefined();
    const plain = mountDial(host(), range, {label: 'Cutoff'}), printed = mountDial(host(), range, {label: 'Cutoff', caption: 'Cutoff'});
    const knob = (dial: typeof plain) => dial.element.querySelector<HTMLElement>('[role="slider"]')!;
    expect([tooltipContent(knob(plain))?.name, tooltipContent(knob(printed))]).toEqual(['Cutoff', undefined]);
    knob(printed).setAttribute('aria-description', 'Turns the filter');
    expect(tooltipContent(knob(printed), true)).toEqual({name: 'Cutoff', description: 'Turns the filter'});
    const caption = printed.element.querySelector('.wui-control__caption')!;
    Object.defineProperties(caption, {scrollWidth: {value: 90}, clientWidth: {value: 40}});
    expect(tooltipContent(knob(printed))?.name).toBe('Cutoff');
    // What shows no words has its name.
    expect(['checkbox', 'range', 'password', 'text'].map((type) => tooltipContent(Object.assign(document.createElement('input'), {type, title: 'Loop', value: 'on'}))?.name)).toEqual(['Loop', 'Loop', 'Loop', undefined]);
    for (const each of [number, plain, printed]) each.destroy();
  });

  it('adds the description only in help mode, naming even a control that shows its name', () => {
    const tab = document.createElement('button');
    tab.textContent = 'Logic';
    tab.setAttribute('aria-description', 'Build the component');
    expect(tooltipContent(tab)).toBeUndefined();
    expect(tooltipContent(tab, true)).toEqual({name: 'Logic', description: 'Build the component'});
  });
});

describe('mountTooltips', () => {
  it('shows the name at once and stands in for the platform title while hovered', () => {
    mount();
    const button = iconButton('Stop', {title: 'Stop (Space)'});
    hover(button.querySelector('path')!);
    expect(shownName()).toBe('Stop (Space)');
    expect(button.hasAttribute('title')).toBe(false);
    expect(box()!.style.transform).toBe('translate(32px, 48px)');
    leaveWindow(button);
    expect(box()!.hidden).toBe(true);
    expect(button.getAttribute('title')).toBe('Stop (Space)');
  });

  it('keeps the name of a titled control whose title is its only name', async () => {
    mount();
    const button = document.createElement('button');
    button.title = 'Close';
    button.innerHTML = '<svg aria-hidden="true"></svg>';
    document.body.append(button);
    hover(button);
    expect(button.getAttribute('aria-label')).toBe('Close');
    expect(shownName()).toBe('Close');
    leaveWindow(button);
    expect(button.hasAttribute('aria-label')).toBe(false);
    expect(button.title).toBe('Close');
  });

  it('follows a title the element changes while shown, and returns the new one', async () => {
    mount();
    const button = iconButton('Play', {title: 'Play'});
    hover(button);
    button.title = 'Pause';
    await new Promise((resolve) => setTimeout(resolve));
    expect(shownName()).toBe('Pause');
    expect(button.hasAttribute('title')).toBe(false);
    leaveWindow(button);
    expect(button.title).toBe('Pause');
  });

  it('reaches controls inside open shadow roots', () => {
    mount();
    const host = document.createElement('div');
    document.body.append(host);
    const shadow = host.attachShadow({mode: 'open'});
    const button = document.createElement('button');
    button.setAttribute('aria-label', 'Record');
    shadow.append(button);
    hover(button);
    expect(shownName()).toBe('Record');
  });

  it('follows the keyboard from control to control inside a shadow tree and the trees in it', () => {
    // A page of the tests has no keyboard: every focus is one of the keyboard's.
    const matches = Element.prototype.matches;
    const spy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) { return selector === ':focus-visible' ? this.getRootNode() instanceof ShadowRoot || this === document.activeElement : matches.call(this, selector); });
    mount();
    const tree = (into: ParentNode & Node) => into.appendChild(document.createElement('div')).attachShadow({mode: 'open'});
    const outer = tree(document.body), first = iconButton('First'), second = iconButton('Second');
    outer.append(first, second);
    const inner = tree(outer), third = iconButton('Third'), fourth = iconButton('Fourth'), words = document.createElement('button');
    words.textContent = 'Words';
    inner.append(third, fourth, words);
    const outside = iconButton('Outside');
    const seen: (string | null | undefined)[] = [];
    for (const button of [first, second, third, fourth, words, third, first, outside, second]) { button.focus(); seen.push(shownName()); }
    expect(seen).toEqual(['First', 'Second', 'Third', 'Fourth', undefined, 'Third', 'First', 'Outside', 'Second']);
    second.blur();
    expect(shownName()).toBeUndefined();
    first.focus();
    handles.pop()!.dispose();
    second.focus();
    expect(box()).toBeNull();
    spy.mockRestore();
  });

  it('follows the pointer from control to control inside a shadow tree, which only its moves tell of', () => {
    mount();
    const shadow = document.body.appendChild(document.createElement('div')).attachShadow({mode: 'open'});
    const cell = shadow.appendChild(document.createElement('span')), first = iconButton('First'), second = iconButton('Second');
    shadow.append(first, second);
    const move = (target: Element, type = 'pointermove') => target.dispatchEvent(new PointerEvent(type, {bubbles: true, composed: true, clientX: 20, clientY: 30, pointerType: 'mouse'}));
    hover(cell);
    expect(shownName()).toBeUndefined();
    const seen = [first, second, cell, second].map((target) => { move(target); return shownName(); });
    expect(seen).toEqual(['First', 'Second', undefined, 'Second']);
    move(second, 'pointerdown');
    expect([move(second), shownName()]).toEqual([true, undefined]);
    move(first);
    expect(shownName()).toBe('First');
  });

  it('shows no name for the focus a press gives, as Chromium shows that of a slider, and shows it for the keyboard', () => {
    const matches = Element.prototype.matches;
    const spy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) { return selector === ':focus-visible' ? this === document.activeElement : matches.call(this, selector); });
    mount();
    const button = iconButton('Level'), other = iconButton('Pan');
    button.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, composed: true}));
    button.focus();
    expect(shownName()).toBeUndefined();
    button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true}));
    other.focus();
    expect(shownName()).toBe('Pan');
    button.focus();
    expect(shownName()).toBe('Level');
    // A press that is over keeps nothing from a focus that comes later, whose key another document may have heard.
    document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, composed: true}));
    document.body.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, composed: true}));
    other.focus();
    expect(shownName()).toBeUndefined();
    const now = performance.now(), clock = vi.spyOn(performance, 'now').mockReturnValue(now + 1000);
    button.focus();
    expect(shownName()).toBe('Level');
    clock.mockRestore();
    spy.mockRestore();
  });

  it('stays away while a button of the pointer is down, whatever key is pressed, and after a release on the same control', () => {
    mount();
    const button = iconButton('Level'), other = iconButton('Pan'), inside = button.appendChild(document.createElement('i'));
    button.getBoundingClientRect = () => ({left: 0, right: 100, top: 0, bottom: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({})});
    const send = (target: Element, type: string, buttons = 0) => { target.dispatchEvent(new PointerEvent(type, {bubbles: true, composed: true, clientX: 20, clientY: 30, pointerType: 'mouse', buttons})); return shownName(); };
    expect(send(inside, 'pointerover')).toBe('Level');
    expect(send(inside, 'pointerdown', 1)).toBeUndefined();
    button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Shift', bubbles: true}));
    expect([send(button, 'pointermove', 1), send(button, 'pointermove', 1), send(button, 'pointerup'), send(button, 'pointerout'), send(inside, 'pointerover'), send(inside, 'pointermove')]).toEqual(Array(6).fill(undefined));
    // Nor has what a drag passes over a name, until it is let go there.
    send(button, 'pointerdown', 1);
    expect([send(other, 'pointerover', 1), send(other, 'pointermove', 1), send(other, 'pointerup'), send(other, 'pointermove')]).toEqual([undefined, undefined, undefined, 'Pan']);
    // A release that was never told is noticed by a move without a button.
    send(button, 'pointerdown', 1);
    expect([send(other, 'pointerover'), send(other, 'pointermove')]).toEqual([undefined, 'Pan']);
  });

  it('hears of a focus that stood in a shadow tree before it was mounted', () => {
    const matches = Element.prototype.matches;
    const spy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) { return selector === ':focus-visible' || matches.call(this, selector); });
    const shadow = document.body.appendChild(document.createElement('div')).attachShadow({mode: 'open'}), first = iconButton('First'), second = iconButton('Second');
    shadow.append(first, second);
    first.focus();
    mount();
    second.focus();
    expect(shownName()).toBe('Second');
    spy.mockRestore();
  });

  it('hides on press until the pointer leaves the control, and ignores touch', () => {
    mount();
    const button = iconButton('Loop');
    hover(button);
    button.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, composed: true}));
    expect(box()!.hidden).toBe(true);
    button.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, composed: true}));
    hover(button);
    expect(box()!.hidden).toBe(true);
    hover(document.body);
    hover(button);
    expect(shownName()).toBe('Loop');
    leaveWindow(button);
    button.dispatchEvent(new PointerEvent('pointerover', {bubbles: true, composed: true, pointerType: 'touch'}));
    expect(box()!.hidden).toBe(true);
  });

  it('shows descriptions in help mode, shared by every handle of the document', () => {
    const first = mount();
    const second = mount();
    const tab = document.createElement('button');
    tab.textContent = 'Debug';
    tab.setAttribute('aria-description', 'Watch the component work');
    document.body.append(tab);
    hover(tab);
    expect(box()!.hidden).toBe(true);
    second.setHelp(true);
    expect(first.help).toBe(true);
    expect(document.documentElement.hasAttribute('data-wm-help')).toBe(true);
    hover(document.body);
    hover(tab);
    expect(shownName()).toBe('Debug');
    expect(shownDescription().textContent).toBe('Watch the component work');
    expect(box()!.hasAttribute('data-help')).toBe(true);
  });

  it('serves a document once and removes everything on the last release', () => {
    const first = mount();
    const second = mount(true);
    expect(document.querySelectorAll('[data-wm-tooltip]')).toHaveLength(1);
    expect(document.querySelectorAll('style[data-webmusic-ui="tooltip"]')).toHaveLength(1);
    first.dispose();
    first.dispose();
    expect(box()).not.toBeNull();
    second.dispose();
    handles = [];
    expect(box()).toBeNull();
    expect(document.querySelector('style[data-webmusic-ui="tooltip"]')).toBeNull();
    expect(document.documentElement.hasAttribute('data-wm-help')).toBe(false);
    const button = iconButton('Play');
    hover(button);
    expect(box()).toBeNull();
  });
});
