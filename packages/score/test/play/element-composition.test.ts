// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {NoteInputElement} from '../../src/play/element/score-note-input';
import {createPlayerIcon} from '../../src/play/element';
import {createControlGlyph} from '@webmusic/ui/controls';
import {SynthPanelElement} from '../../src/play/element/score-synth-panel';
import {mountScoreRackDesk} from '../../src/play/element/internal/rack-desk';
import {Effect} from '../../src/play/headless/effects';
import {contrastIn} from '../../../../test/contrast';
import {resolvedStyle} from '../../../../test/style-contract';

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

describe('<score-note-input> composed from UI Kit objects (DEC-122)', () => {
  const tag = define(NoteInputElement, 'score-note-composition');
  const part = (root: ParentNode, name: string): HTMLElement | null => root.querySelector<HTMLElement>(`[part~="${name}"]`);
  const all = (root: ParentNode, name: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(`[part~="${name}"]`)];
  const key = (code: string, type: 'keydown' | 'keyup' = 'keydown', init: KeyboardEventInit = {}): KeyboardEvent =>
    new KeyboardEvent(type, {code, bubbles: true, composed: true, cancelable: true, ...init});

  it('names each grid pad by its own label, a map\'s pads only by their keys, and leaves a pad with no pitch idle', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('layout', 'grid');
    element.setAttribute('map', 'z1=35,z2=36');
    document.body.append(element);
    const root = element.shadowRoot!;
    const named = () => all(root, 'score-note-input-pad').slice(20, 23).map((pad) => {
      const cell = part(pad, 'button-cell') as HTMLButtonElement;
      return [cell.getAttribute('aria-label'), part(pad, 'button-text')!.textContent, cell.disabled];
    });
    // From a map, the label is the pad's address, which its key already shows.
    expect(named()).toEqual([['Pad z1', 'z1', false], ['Pad z2', 'z2', false], ['Pad z3', 'z3', true]]);
    // Pads given after the surface is drawn repaint it at once.
    element.pads = [{midi: 35, label: 'KIK 1'}, {midi: 36, label: 'KIK 3'}];
    expect(named()).toEqual([['Pad z1, KIK 1', 'KIK 1\nz1', false], ['Pad z2, KIK 3', 'KIK 3\nz2', false], ['Pad z3', 'z3', true]]);
  });

  it('prints the letter of a white and of a black key so that it can be read, light and dark', () => {
    const element = document.createElement(tag);
    document.body.append(element);
    const root = element.shadowRoot!;
    // What the shadow root declares on its host, where a test's reading of styles finds it.
    element.style.cssText = [...root.querySelectorAll('style')].flatMap((style) => [...style.textContent!.matchAll(/:host\{([^}]*)\}/g)]).map(([, body]) => body).join(';');
    for (const midi of [60, 61]) for (const scheme of ['light', 'dark'] as const) {
      const face = root.querySelector(`[part~="keyboard-key"][data-midi="${midi}"]`)!;
      expect(contrastIn(scheme, resolvedStyle(part(face, 'keyboard-label')!, 'color')!, resolvedStyle(face, 'background-color')!), `key ${midi}, ${scheme}`).toBeGreaterThan(4.4);
    }
  });

  it('builds each layout from the kit\'s keyboard and buttons, with the typing toggle only when asked', () => {
    for (const layout of ['piano', 'grid', 'chords'] as const) {
      const element = document.createElement(tag);
      element.setAttribute('layout', layout);
      document.body.append(element);
      const root = element.shadowRoot!;
      expect(all(root, 'score-note-input-root')).toHaveLength(1);
      expect(part(root, 'score-note-input-bar')).toBeNull();
      if (layout === 'piano') expect(part(part(root, 'score-note-input-piano')!, 'keyboard-root')).not.toBeNull();
      if (layout === 'grid') {
        const pads = all(root, 'score-note-input-pad');
        expect(pads).toHaveLength(30);
        // Without a map or typing a pad has no note, and is shown disabled.
        expect(part(pads[0]!, 'button-cell')!.hasAttribute('disabled')).toBe(true);
        expect(part(pads[0]!, 'button-text')!.textContent).toBe('q1');
      }
      if (layout === 'chords') {
        const chords = all(root, 'score-note-input-chord');
        expect(chords).toHaveLength(7);
        expect(part(chords[0]!, 'button-cell')!.getAttribute('aria-label')).toBe('C');
      }
      element.setAttribute('keyboard', '');
      expect(part(part(root, 'score-note-input-bar')!, 'toggle-cell')!.getAttribute('aria-label')).toBe('Musical typing');
      // One copy of the controls' stylesheet, and the surface's own after it.
      const styles = [...root.querySelectorAll('style')];
      expect(styles.filter((style) => style.dataset.webmusicUi === 'controls')).toHaveLength(layout === 'piano' ? 1 : 1);
      expect(styles.indexOf(root.querySelector('style[data-score-note-input]')!)).toBeGreaterThan(
        styles.findIndex((style) => style.dataset.webmusicUi === 'controls'));
      element.remove();
    }
  });

  it('hands its surface, and lists in its contract, only the theme tokens that something is drawn with', () => {
    let css = '';
    for (const layout of ['piano', 'grid', 'chords']) {
      const element = document.createElement(tag);
      element.setAttribute('layout', layout);
      element.setAttribute('keyboard', '');
      document.body.append(element);
      css += [...element.shadowRoot!.querySelectorAll('style')].map((style) => style.textContent).join('\n');
      element.remove();
    }
    const handed = new Set([...css.matchAll(/--wm-note-([a-z-]+):var\(--note-input-/g)].map((match) => match[1]!));
    expect(handed.size).toBeGreaterThan(8);
    // What a rule draws with, without the copies the host only passes on.
    const drawn = css.replace(/--wui-note-host-[a-z-]+:[^;]*;/g, '');
    expect([...handed].filter((name) => !new RegExp(`var\\(--wm-note-${name}[,)]`).test(drawn))).toEqual([]);
    const listed = NoteInputElement.styleContract.tokens.map((token) => token.name).filter((name) => name.startsWith('--wm-note-'));
    expect(listed.filter((name) => !new RegExp(`var\\(${name}[,)]`).test(drawn))).toEqual([]);
  });

  it('counts twelve keys per octave from start and restores the inclusive range on reset', () => {
    const element = document.createElement(tag);
    document.body.append(element);
    const range = () => {
      const notes = all(element.shadowRoot!, 'keyboard-key').map(key => Number(key.dataset.midi));
      return [notes[0], notes.at(-1), notes.length];
    };
    expect(range()).toEqual([48, 71, 24]);
    element.setAttribute('end', '72');
    expect(range()).toEqual([48, 72, 25]);
    element.setAttribute('octaves', '2');
    expect(range()).toEqual([48, 71, 24]);
    element.setAttribute('octaves', '1');
    expect(range()).toEqual([48, 59, 12]);
    element.setAttribute('start', '53');
    element.setAttribute('octaves', '3');
    expect(range()).toEqual([53, 88, 36]);
    for (const value of ['0', '2.5', '-1', '8', 'bad']) {
      element.setAttribute('octaves', value);
      expect(range()).toEqual([53, 72, 20]);
    }
    element.setAttribute('octaves', '7');
    expect(range()).toEqual([53, 127, 75]);
    element.setAttribute('keyboard', '');
    expect(range()).toEqual([53, 69, 17]);
    element.removeAttribute('keyboard');
    element.removeAttribute('octaves');
    expect(range()).toEqual([53, 72, 20]);
  });

  it('releases a held key once when changing the octave count', () => {
    const element = document.createElement(tag) as NoteInputElement;
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const root = element.shadowRoot!;
    const note = root.querySelector('[part~="keyboard-key"][data-midi="71"]')!;
    Object.assign(root, {elementFromPoint: () => note});
    part(root, 'keyboard-board')!.dispatchEvent(pointer('pointerdown'));
    element.setAttribute('octaves', '1');
    expect(onNote.mock.calls).toEqual([[71, 100, true], [71, 100, false]]);
    element.remove();
    expect(onNote.mock.calls).toEqual([[71, 100, true], [71, 100, false]]);
  });

  it('plays a key under the pointer through the keyboard object', () => {
    const element = document.createElement(tag);
    element.setAttribute('start', '60');
    element.setAttribute('end', '60');
    const events: string[] = [];
    element.addEventListener('webscore:noteon', () => events.push('on'));
    element.addEventListener('webscore:noteoff', () => events.push('off'));
    document.body.append(element);
    const root = element.shadowRoot!;
    const note = root.querySelector<HTMLElement>('[part~="keyboard-key"][data-midi="60"]')!;
    expect(note.getAttribute('aria-label')).toBe('C4');
    Object.assign(root, {elementFromPoint: () => note});
    const board = part(root, 'keyboard-board') ?? note.parentElement!;
    board.dispatchEvent(pointer('pointerdown'));
    expect(note.dataset.held).toBe('true');
    board.dispatchEvent(pointer('pointerup'));
    expect(events).toEqual(['on', 'off']);
  });

  it('types notes, prints their letters on the keys and draws them held', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('keyboard', '');
    element.setAttribute('start', '60');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const root = element.shadowRoot!;
    const surface = part(root, 'score-note-input-root')!;
    const c4 = root.querySelector<HTMLElement>('[part~="keyboard-key"][data-midi="60"]')!;
    expect(part(c4, 'keyboard-label')!.textContent).toBe('A');
    expect(part(root, 'score-note-input-octave')!.textContent).toBe('C4 – E5');
    surface.dispatchEvent(key('KeyA'));
    expect(c4.dataset.held).toBe('true');
    surface.dispatchEvent(key('KeyA', 'keydown', {repeat: true}));
    surface.dispatchEvent(key('KeyA', 'keyup'));
    expect(c4.dataset.held).toBeUndefined();
    expect(onNote.mock.calls).toEqual([[60, 100, true], [60, 100, false]]);
  });

  it('sounds a note once while typing and the pointer both hold it', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('keyboard', '');
    element.setAttribute('start', '60');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const root = element.shadowRoot!;
    const surface = part(root, 'score-note-input-root')!;
    const c4 = root.querySelector<HTMLElement>('[part~="keyboard-key"][data-midi="60"]')!;
    Object.assign(root, {elementFromPoint: () => c4});
    surface.dispatchEvent(key('KeyA'));
    c4.parentElement!.dispatchEvent(pointer('pointerdown'));
    surface.dispatchEvent(key('KeyA', 'keyup'));
    expect(onNote.mock.calls).toEqual([[60, 100, true]]);
    c4.parentElement!.dispatchEvent(pointer('pointerup'));
    expect(onNote.mock.calls).toEqual([[60, 100, true], [60, 100, false]]);
  });

  it('holds a chord\'s notes while its button is held, by pointer or by key', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('layout', 'chords');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const chord = part(part(element.shadowRoot!, 'score-note-input-chord')!, 'button-cell') as HTMLButtonElement;

    chord.dispatchEvent(pointer('pointerdown', 7));
    expect(chord.getAttribute('aria-pressed')).toBe('true');
    chord.dispatchEvent(pointer('pointerup', 7));
    expect(chord.getAttribute('aria-pressed')).toBe('false');
    chord.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', bubbles: true, composed: true, cancelable: true}));
    chord.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true, composed: true, cancelable: true}));
    const held = [[60, 100, true], [64, 100, true], [67, 100, true], [60, 100, false], [64, 100, false], [67, 100, false]];
    expect(onNote.mock.calls).toEqual([...held, ...held]);
  });

  it('plays a pad of the grid under the pointer and lights the pad its key types', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('layout', 'grid');
    element.setAttribute('keyboard', '');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const root = element.shadowRoot!;
    const pads = all(root, 'score-note-input-pad').map((pad) => part(pad, 'button-cell') as HTMLButtonElement);
    // Q types no note without a map; W types the semitone above A's.
    expect(pads[0]!.disabled).toBe(true);
    const second = pads[1]!;
    expect(second.disabled).toBe(false);
    second.dispatchEvent(pointer('pointerdown', 3));
    second.dispatchEvent(pointer('pointerup', 3));
    expect(onNote.mock.calls).toEqual([[49, 110, true], [49, 110, false]]);
    part(root, 'score-note-input-root')!.dispatchEvent(key('KeyW'));
    expect(second.getAttribute('aria-pressed')).toBe('true');
    part(root, 'score-note-input-root')!.dispatchEvent(key('KeyW', 'keyup'));
    expect(second.getAttribute('aria-pressed')).toBe('false');
  });

  it('turns typing on with the toggle, and off with Escape, letting typed notes go', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('keyboard', '');
    element.setAttribute('start', '60');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const root = element.shadowRoot!;
    const toggle = part(root, 'toggle-cell') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click();
    expect(root.activeElement).toBe(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    toggle.dispatchEvent(key('KeyA'));
    toggle.dispatchEvent(key('Escape'));
    expect(root.activeElement).toBeNull();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(onNote.mock.calls).toEqual([[60, 100, true], [60, 100, false]]);
  });

  it('lets every note go before Z or X shifts the octave, then types in the new one', () => {
    const element = document.createElement(tag) as NoteInputElement;
    element.setAttribute('keyboard', '');
    element.setAttribute('start', '60');
    const onNote = vi.fn();
    element.onNote = onNote;
    document.body.append(element);
    const surface = part(element.shadowRoot!, 'score-note-input-root')!;
    surface.dispatchEvent(key('KeyA'));
    surface.dispatchEvent(key('KeyX'));
    expect(onNote.mock.calls).toEqual([[60, 100, true], [60, 100, false]]);
    // The octave repaints the same objects: nothing is rebuilt.
    expect(part(element.shadowRoot!, 'score-note-input-root')).toBe(surface);
    expect(part(element.shadowRoot!, 'score-note-input-octave')!.textContent).toBe('C5 – E6');
    surface.dispatchEvent(key('KeyA', 'keyup'));
    surface.dispatchEvent(key('KeyA'));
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
    // The LFO is drawn with objects (DEC-121): its phase is the trace's cursor, read through the same chain.
    expect(own).toContain('--wm-trace-cursor:var(--synth-accent,var(--wm-lfo-head,var(--wm-foreground,light-dark(#111,#eee))))');
    expect(own).not.toMatch(/--synth-[\w-]+\s*:/);
  });

  it('turns a standalone dial and a macro and shows each new value once its write settles (DEC-121)', async () => {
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

  it('writes the values and their names each in the colour of its token, and both muted without one', () => {
    const element = document.createElement(tag) as SynthPanelElement;
    element.setAttribute('sections', 'sound');
    element.sound = [{name: 'gain', value: 0.5, min: 0, max: 1, apply: vi.fn()}];
    document.body.append(element);
    const colours = () => ['readout', 'caption'].map((name) => resolvedStyle(element.shadowRoot!.querySelector(`[part~="dial-${name}"]`)!, 'color'));
    element.style.setProperty('--wm-foreground-muted', 'silver');
    expect(colours()).toEqual(['silver', 'silver']);
    element.style.setProperty('--synth-label', 'olive');
    expect(colours()).toEqual(['silver', 'olive']);
    element.style.setProperty('--wm-parameter-foreground', 'navy');
    expect(colours()).toEqual(['navy', 'olive']);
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
    // The parameters and the macros are dials of the UI Kit (DEC-121).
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

describe('the desk of <score-rack-control> (DEC-117)', () => {
  it('gives the buttons of its transport and of each strip the height its token names', () => {
    const work = () => {};
    const desk = mountScoreRackDesk(document.body, {
      snapshot: () => ({master: 1, channels: [{id: 'lead', label: 'lead', value: 1}]}),
      setMaster: work, setChannel: work, setMuted: work, setSolo: work, play: work, pause: work, stop: work,
    });
    const heights = () => ['play', 'pause', 'stop', 'mute', 'solo'].map((name) =>
      resolvedStyle(desk.element.querySelector(`[part~="score-rack-control-${name}"] [part~="cell"]`)!, 'height'));
    expect(heights()).toEqual(Array(5).fill('2rem'));
    desk.element.style.setProperty('--wm-mixer-height', '44px');
    expect(heights()).toEqual(Array(5).fill('44px'));
    desk.destroy();
  });
});

describe('createPlayerIcon (DEC-125)', () => {
  it.each(['play', 'pause'] as const)('sizes the %s glyph with CSS, keeping SVG lengths valid', (state) => {
    const icon = createPlayerIcon(state);
    for (const dimension of ['width', 'height'] as const) {
      expect(icon.getAttribute(dimension) ?? '').not.toContain('var(');
      expect(icon.style[dimension]).toBe('var(--webscore-play-icon-size, 1.25rem)');
    }
  });

  it('draws the glyph the players\' play toggle draws, from the UI Kit and not its transport', () => {
    const play = createPlayerIcon('play');
    const pause = createPlayerIcon('pause');
    expect(play.getAttribute('class')).toBe('webscore-play-preset__icon');
    expect(play.innerHTML).toBe(createControlGlyph(document, 'play').innerHTML);
    expect(pause.innerHTML).toBe(createControlGlyph(document, 'pause').innerHTML);
  });
});
