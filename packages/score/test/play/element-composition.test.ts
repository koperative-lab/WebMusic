// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {NoteInputElement} from '../../src/play/element/score-note-input';
import {SynthPanelElement} from '../../src/play/element/score-synth-panel';
import {Effect} from '../../src/play/headless/effects';

let tagCounter = 0;
function define(ctor: CustomElementConstructor, stem: string): string {
  const tag = `${stem}-${tagCounter++}`;
  customElements.define(tag, ctor);
  return tag;
}

function pointer(type: string, pointerId = 1): Event {
  const event = new Event(type, {bubbles: true, composed: true, cancelable: true});
  Object.assign(event, {pointerId, button: 0, clientX: 1, clientY: 1});
  return event;
}

afterEach(() => document.body.replaceChildren());

describe('<score-note-input> UI Kit composition', () => {
  const tag = define(NoteInputElement, 'score-note-composition');

  it('mounts the published note surface for every layout', () => {
    for (const layout of ['piano', 'grid', 'chords'] as const) {
      const element = document.createElement(tag);
      element.setAttribute('layout', layout);
      document.body.append(element);
      const root = element.shadowRoot!;
      expect(root.querySelector('.wui-note')).not.toBeNull();
      expect(root.querySelector(`.wui-note__${layout === 'chords' ? 'chords' : layout}`)).not.toBeNull();
      element.remove();
    }
  });

  it('routes presenter pointer activity through the shared PointerSurface', () => {
    const element = document.createElement(tag);
    element.setAttribute('start', '60');
    element.setAttribute('end', '60');
    const events: string[] = [];
    element.addEventListener('webscore:noteon', () => events.push('on'));
    element.addEventListener('webscore:noteoff', () => events.push('off'));
    document.body.append(element);
    const root = element.shadowRoot!;
    const key = root.querySelector<HTMLElement>('[data-midi="60"]')!;
    Object.assign(root, {elementFromPoint: () => key});
    const board = root.querySelector<HTMLElement>('.wui-note__piano')!;
    board.dispatchEvent(pointer('pointerdown'));
    expect(key.classList.contains('down')).toBe(true);
    board.dispatchEvent(pointer('pointerup'));
    expect(events).toEqual(['on', 'off']);
  });

  it('routes QWERTY mapping and commands through presenter-owned interaction', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('keyboard', '');
    element.setAttribute('start', '60');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const wrap = element.shadowRoot!.querySelector<HTMLElement>('.wui-note')!;
    wrap.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyA', bubbles: true}));
    wrap.dispatchEvent(new KeyboardEvent('keyup', {code: 'KeyA', bubbles: true}));
    expect(onNote).toHaveBeenNthCalledWith(1, 60, 100, true);
    expect(onNote).toHaveBeenNthCalledWith(2, 60, 100, false);
  });

  it('lets the presenter own chord pointer/key pressed state and ARIA', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('layout', 'chords');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const chord = element.shadowRoot!.querySelector<HTMLButtonElement>('.wui-note__chord')!;

    chord.dispatchEvent(pointer('pointerdown', 7));
    expect(chord.classList.contains('down')).toBe(true);
    expect(chord.getAttribute('aria-pressed')).toBe('true');
    chord.dispatchEvent(pointer('pointerup', 7));
    expect(chord.getAttribute('aria-pressed')).toBe('false');
    expect(onNote.mock.calls).toEqual([
      [60, 100, true], [64, 100, true], [67, 100, true],
      [60, 100, false], [64, 100, false], [67, 100, false],
    ]);
  });

  it('releases held QWERTY notes before a presenter-requested octave update', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('keyboard', '');
    element.setAttribute('start', '60');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const first = element.shadowRoot!.querySelector<HTMLElement>('.wui-note')!;
    first.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyA', bubbles: true}));
    first.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyX', bubbles: true}));

    expect(onNote.mock.calls).toEqual([[60, 100, true], [60, 100, false]]);
    const shifted = element.shadowRoot!.querySelector<HTMLElement>('.wui-note')!;
    expect(shifted).not.toBe(first);
    shifted.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyA', bubbles: true}));
    expect(onNote).toHaveBeenLastCalledWith(72, 100, true);
  });
});

describe('<score-synth-panel> UI Kit composition', () => {
  const tag = define(SynthPanelElement, 'score-synth-composition');

  it('retains the working effect recipe and route after a failed property assignment', () => {
    const node = () => ({connect: vi.fn(), disconnect: vi.fn()}) as unknown as AudioNode;
    const context = {createGain: node} as unknown as AudioContext;
    const previousDispose = vi.fn();
    const previous = Effect.custom(() => ({input: node(), output: node(), dispose: previousDispose}));
    const pendingDispose = vi.fn();
    const pending = Effect.custom(() => ({input: node(), output: node(), dispose: pendingDispose}));
    const element = document.createElement(tag) as SynthPanelElement;
    element.setAttribute('sections', 'effects');
    element.effects = [previous];
    element.context = context;
    document.body.append(element);
    const input = element.input;
    expect(() => { element.effects = [pending, Effect.custom(() => {throw new Error('effect failed');})]; }).toThrow('effect failed');
    expect(element.effects).toEqual([previous]);
    expect(element.input).toBe(input);
    expect(previousDispose).not.toHaveBeenCalled();
    expect(pendingDispose).toHaveBeenCalledOnce();
    element.remove();
    expect(previousDispose).toHaveBeenCalledOnce();
  });

  it('does not shadow inherited theme tokens with legacy or UIKit color defaults', () => {
    const element = document.createElement(tag) as SynthPanelElement;
    element.sections = ['sound', 'envelope', 'eq', 'lfo', 'macros'];
    document.body.append(element);
    const style = element.shadowRoot!.querySelector<HTMLStyleElement>('style[data-wsp-rules]')!.textContent!;
    const own = element.shadowRoot!.querySelector<HTMLStyleElement>('style[data-wsp-synth]')!.textContent!;
    // Host-level defaults would hide an application's inherited modern theme
    // before the legacy-to-UIKit fallback chains have a chance to resolve.
    expect(style).not.toMatch(/--synth-[\w-]+\s*:/);
    expect(style).not.toMatch(/--wm-(?:panel|envelope|eq|lfo)-[\w-]+\s*:/);
    expect(style).toContain('var(--synth-graph-bg, var(--wm-envelope-background');
    expect(style).toContain('var(--synth-graph, var(--wm-eq-curve, var(--wm-foreground, light-dark(#111, #eee))))');
    expect(style).toContain('var(--synth-bg, var(--wm-panel-background');
    // Graphs default to the panel surface with ink, and nothing is colour without meaning.
    expect(style).not.toContain('--wm-surface-inverse');
    expect(style).not.toContain('#c0392b');
    // The LFO is drawn with objects (DEC-118): its phase is the trace's cursor, read through the same chain.
    expect(own).toContain('--wm-trace-cursor:var(--synth-accent,var(--wm-lfo-head,var(--wm-foreground,light-dark(#111,#eee))))');
    expect(own).not.toMatch(/--synth-[\w-]+\s*:/);
  });

  it('turns a standalone dial and a macro and shows each new value once its write settles (DEC-118)', async () => {
    const element = document.createElement(tag) as SynthPanelElement;
    element.setAttribute('sections', 'sound,macros');
    const applied: number[] = [];
    element.sound = [{name: 'wave', value: 1, min: 0, max: 3, options: ['sine', 'triangle', 'square', 'saw'], apply: (value: number) => { applied.push(value); }}];
    element.macros = [{label: 'MORPH', value: 0.5, targets: [{name: 'cutoff', min: 200, max: 8000, unit: 'Hz', apply: vi.fn()}]}];
    document.body.append(element);
    const root = element.shadowRoot!;
    const press = (target: Element, key: string) => target.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
    const dial = root.querySelector('[part~="score-synth-panel-dial"]')!;
    expect(dial.querySelector('[part~="dial-readout"]')!.textContent).toBe('triangle');
    // A choice steps by one, and the dial says the choice by its name.
    press(dial.querySelector('[role="slider"]')!, 'ArrowRight');
    expect(applied).toEqual([2]);
    await Promise.resolve(); await Promise.resolve();
    expect(dial.querySelector('[part~="dial-readout"]')!.textContent).toBe('square');
    expect(dial.querySelector('[role="slider"]')!.getAttribute('aria-valuetext')).toBe('square');
    const macro = root.querySelector('[part~="score-synth-panel-macro"]')!;
    press(macro.querySelector('[role="slider"]')!, 'End');
    await Promise.resolve();
    expect(macro.querySelector('[part~="dial-readout"]')!.textContent).toBe('100%');
    expect(macro.querySelector('[part~="score-synth-panel-macro-target-value"]')!.textContent).toBe('8000 Hz');
    element.remove();
  });

  it('mounts every specialized presenter into compound panel-owned slots', () => {
    const element = document.createElement(tag) as SynthPanelElement;
    element.setAttribute('sections', 'sound,macros');
    element.sound = [{name: 'gain', value: 0.5, min: 0, max: 1, apply: vi.fn()}];
    element.macros = [{label: 'MORPH', value: 0.5, targets: []}];
    document.body.append(element);

    const root = element.shadowRoot!;
    expect(root.querySelector('[part~="score-synth-panel-root"]')).not.toBeNull();
    expect(root.querySelector('style[data-wsp-synth]')).not.toBeNull();
    expect([...root.querySelectorAll('.sec')].map((section) => [
      section.classList.contains('sec-sound'),
      section.classList.contains('sec-macros'),
    ])).toEqual([
      [true, false],
      [false, true],
    ]);
    // The parameters and the macros are dials of the UI Kit (DEC-118).
    expect(root.querySelector('.sound-host > [part~="score-synth-panel-dials"] [part~="score-synth-panel-dial"] [part~="dial-root"]')).not.toBeNull();
    expect(root.querySelector('.macros-host > [part~="score-synth-panel-macros"] [part~="score-synth-panel-macro-dial"] [part~="dial-root"]')).not.toBeNull();
    expect(root.querySelector('.sound-knob, .macro-knob')).toBeNull();

    const css = [...root.querySelectorAll('style')]
      .map((style) => style.textContent ?? '')
      .join('');
    // Read the shared outline at each consumer; a host-level legacy default
    // would hide an inherited application override before that chain resolves.
    expect(css).not.toContain('--synth-box-border:');
    // One frame: sections are divided by a hairline and nested presenters drop their own.
    expect(css).toContain(':where(.panel > .sec + .sec) { border-top: var(--wm-line-width, 1px) solid var(--synth-box-border, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333)))); }');
    expect(css).toContain('border: var(--wm-envelope-surface-border, 0);');
    expect(css).toContain('border:var(--wm-parameter-surface-border,0)');
    expect(css).toContain('--wm-knob-track:var(--synth-track,var(--wm-parameter-track,');
    expect(css).toContain('--wsp-line:var(--synth-box-border,var(--wm-parameter-item-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))))');
  });
});
