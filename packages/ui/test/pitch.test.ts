// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {contrastIn} from '../../../test/contrast';
import {focusOutline, resolvedStyle, ruleBodies} from '../../../test/style-contract';
import {
  fretPositionsFor,
  mountFretboard,
  mountKeyboard,
  mountStaff,
  pitchStyle,
  staffPlacement,
  type FretboardState,
  type KeyboardState,
  type StaffState,
} from '../src/pitch';

/**
 * What jsdom does NOT give these surfaces, measured rather than assumed:
 *
 * - `getBoundingClientRect()` / `clientWidth` are present and all `0`. The
 *   keyboard uses percentages; staff/fretboard use viewBox units. The staff
 *   extends its lines with ResizeObserver when available, stubbed below to
 *   verify measured layout rather than asserting zero-size jsdom rectangles.
 * - `matchMedia` is absent. `motion: 'auto'` asks an ancestor's `data-motion`
 *   first and the media query only after that, every call optional-chained: the
 *   cases below mount hundreds of times in a document that has no `matchMedia`
 *   at all, and one unguarded call would throw on the first of them.
 * - `requestAnimationFrame` exists but is a real ~16 ms wall-clock timer, so
 *   every attack/release case drives it with fake timers.
 * - custom properties do not inherit, so no numeric geometry is ever read back
 *   out of a `--wui-*` token. The shapes are constants in `internal/pitch-geometry`.
 */

const STANDARD_TUNING = [40, 45, 50, 55, 59, 64] as const;

function host(): HTMLElement {
  const node = document.createElement('div');
  document.body.append(node);
  return node;
}

/** Every element under a root, as tag plus its sorted `data-*`. */
/**
 * The extent of an engraved outline in the staff's own coordinates: the points
 * of its path (or its rectangle), moved by every group it sits in. The staff
 * is VexFlow's engraving (DEC-157), so a position is read from the outline.
 */
function extent(node: Element): {x0: number; x1: number; y0: number; y1: number} {
  let dx = 0;
  let dy = 0;
  for (let at: Element | null = node; at && at.tagName.toLowerCase() !== 'svg'; at = at.parentElement) {
    const move = /translate\((-?[\d.]+)[ ,]+(-?[\d.]+)\)/.exec(at.getAttribute('transform') ?? '');
    if (move) { dx += Number(move[1]); dy += Number(move[2]); }
  }
  const points: [number, number][] = [];
  if (node.tagName.toLowerCase() === 'rect') {
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((name) => Number(node.getAttribute(name)));
    points.push([x!, y!], [x! + w!, y! + h!]);
  } else {
    for (const [, command, args] of (node.getAttribute('d') ?? '').matchAll(/([MLCQA])([^MLCQAZ]*)/gi)) {
      const numbers = (args!.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
      if (command!.toUpperCase() === 'A') { for (let at = 0; at + 6 < numbers.length; at += 7) points.push([numbers[at + 5]!, numbers[at + 6]!]); continue; }
      for (let at = 0; at + 1 < numbers.length; at += 2) points.push([numbers[at]!, numbers[at + 1]!]);
    }
  }
  const xs = points.map(([x]) => x + dx);
  const ys = points.map(([, y]) => y + dy);
  return {x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys)};
}

function shape(root: Element): string[] {
  return [root, ...root.querySelectorAll('*')].map((node) => {
    const data = [...node.attributes]
      .filter((attribute) => attribute.name.startsWith('data-'))
      .map((attribute) => `${attribute.name}=${attribute.value}`)
      .sort();
    return `${node.tagName}[${data.join(' ')}]`;
  });
}

/** Every attribute value and inline style in the tree, for the NaN sweep. */
function values(root: Element): string[] {
  return [root, ...root.querySelectorAll('*')].flatMap((node) =>
    [...node.attributes].map((attribute) => attribute.value),
  );
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  // The media-query case installs a `matchMedia` this environment does not
  // have; leaving it behind would quietly answer for every case after it.
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------

describe('staffPlacement', () => {
  it('puts middle C between the staves on one ledger', () => {
    // The grand staff is one continuous ladder: the treble's top line is 38 and
    // the bass's is 26, so 28 is the only line position in the gap.
    expect(staffPlacement(28)).toEqual({y: 10, ledgers: [28]});
  });

  it('gives C6 exactly two upper ledgers, because a ledger sits only on a line', () => {
    // Above the treble's top line (F5 = 38) the line positions are A5 = 40 and
    // C6 = 42. Counting half-spaces here instead would answer four.
    expect(staffPlacement(42).ledgers).toEqual([40, 42]);
    expect(staffPlacement(41).ledgers).toEqual([40]);
    // The space directly above the top line borrows nothing.
    expect(staffPlacement(39).ledgers).toEqual([]);
  });

  it('leaves every step inside a staff bare', () => {
    for (const step of [38, 36, 34, 32, 30, 26, 24, 22, 20, 18, 31, 25]) {
      expect(staffPlacement(step).ledgers, `diatonic ${step}`).toEqual([]);
    }
  });

  it('runs ledgers downward below the bass staff, nearest first', () => {
    expect(staffPlacement(17).ledgers).toEqual([]);
    expect(staffPlacement(16).ledgers).toEqual([16]);
    expect(staffPlacement(14).ledgers).toEqual([16, 14]);
  });

  it('answers for a single staff without inventing the other one', () => {
    expect(staffPlacement(28, 'treble').ledgers).toEqual([28]);
    expect(staffPlacement(26, 'treble').ledgers).toEqual([28, 26]);
    expect(staffPlacement(28, 'bass').ledgers).toEqual([28]);
    expect(staffPlacement(30, 'bass').ledgers).toEqual([28, 30]);
  });

  it('answers for a non-finite step instead of returning NaN', () => {
    // Middle C, and not the C0 five ledgers under the bass staff that a bare
    // `0` would give: `@webmusic/score`'s `staffPlacement` falls back to the
    // same step, and two modules of one name answering differently about one
    // ladder is the drift both their headers warn about.
    expect(staffPlacement(Number.NaN).y).toBe(10);
    expect(staffPlacement(Number.NaN)).toEqual(staffPlacement(28));
  });
});

describe('fretPositionsFor', () => {
  it('finds every place inside the window that sounds one pitch', () => {
    // C4 on a guitar in standard tuning, first five frets: G string fret 5 and
    // B string fret 1. Which one a hand should take is not this function's
    // question.
    expect(fretPositionsFor(60, STANDARD_TUNING, {firstFret: 0, fretCount: 5})).toEqual([
      {stringIndex: 3, fret: 5},
      {stringIndex: 4, fret: 1},
    ]);
  });

  it('returns nothing rather than throwing when the window cannot reach', () => {
    expect(fretPositionsFor(24, STANDARD_TUNING, {firstFret: 0, fretCount: 5})).toEqual([]);
    expect(fretPositionsFor(Number.NaN, STANDARD_TUNING)).toEqual([]);
    expect(fretPositionsFor(60, [])).toEqual([]);
  });

  it('drops the open string once the window has left the nut', () => {
    // E4 is the open sixth string; a window starting at fret 3 cannot play it
    // open, and says so instead of drawing a dot outside itself.
    expect(fretPositionsFor(64, STANDARD_TUNING, {firstFret: 0, fretCount: 5})).toContainEqual({
      stringIndex: 5,
      fret: 0,
    });
    expect(fretPositionsFor(64, STANDARD_TUNING, {firstFret: 3, fretCount: 5})).not.toContainEqual({
      stringIndex: 5,
      fret: 0,
    });
  });
});

// ---------------------------------------------------------------------------

describe('mountKeyboard played (DEC-114)', () => {
  const pointer = (type: string, pointerId: number): Event => {
    const event = new MouseEvent(type, {bubbles: true, clientX: 1, clientY: 1});
    Object.defineProperty(event, 'pointerId', {value: pointerId});
    return event;
  };
  const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...init}));
  const lift = (target: Element, key: string) => target.dispatchEvent(new KeyboardEvent('keyup', {key, bubbles: true}));

  it('stays one image without setNote', () => {
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []})});
    expect(handle.element.getAttribute('role')).toBe('img');
    expect(handle.element.tabIndex).toBe(-1);
    expect(handle.key(60)!.hasAttribute('role')).toBe(false);
    handle.destroy();
  });

  it('is a focusable group of named keys, and keeps its name while what sounds is its description', () => {
    const handle = mountKeyboard(host(), {
      snapshot: () => ({low: 60, high: 64, marks: [{midi: 62, label: 'D4'}]}),
      setNote: vi.fn(),
    }, {keyName: (midi) => `Key ${midi}`});
    expect(handle.element.getAttribute('role')).toBe('group');
    expect(handle.element.getAttribute('aria-roledescription')).toBe('keyboard');
    expect(handle.element.getAttribute('aria-label')).toBe('Keyboard');
    expect(handle.element.getAttribute('aria-description')).toContain('D4');
    expect(handle.element.tabIndex).toBe(0);
    expect(handle.key(61)!.getAttribute('role')).toBe('button');
    expect(handle.key(61)!.getAttribute('aria-label')).toBe('Key 61');
    expect(handle.key(61)!.getAttribute('aria-pressed')).toBe('false');
    handle.destroy();
    const unnamed = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 60, marks: []}), setNote: vi.fn()});
    expect(unnamed.key(60)!.getAttribute('aria-label')).toBe('MIDI 60');
    unnamed.destroy();
  });

  it('plays a press, slides on a drag and releases on lift', () => {
    const setNote = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote});
    let hit: HTMLElement = handle.key(60)!;
    Object.defineProperty(document, 'elementFromPoint', {configurable: true, value: () => hit});
    handle.board.dispatchEvent(pointer('pointerdown', 1));
    expect(handle.key(60)!.dataset.held).toBe('true');
    expect(handle.key(60)!.getAttribute('aria-pressed')).toBe('true');
    hit = handle.key(62)!;
    handle.board.dispatchEvent(pointer('pointermove', 1));
    handle.board.dispatchEvent(pointer('pointerup', 1));
    expect(setNote.mock.calls).toEqual([[60, true], [60, false], [62, true], [62, false]]);
    expect(handle.key(62)!.dataset.held).toBeUndefined();
    expect(handle.key(62)!.getAttribute('aria-pressed')).toBe('false');
    handle.destroy();
  });

  it('plays the focused key with Space or Enter, moved by the arrows, Home and End', () => {
    const setNote = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote});
    const root = handle.element;
    root.dispatchEvent(new FocusEvent('focus'));
    // Focus starts in the middle of the range.
    expect(root.getAttribute('aria-activedescendant')).toBe(handle.key(62)!.id);
    expect(handle.key(62)!.dataset.focus).toBe('true');
    press(root, 'ArrowRight');
    expect(root.getAttribute('aria-activedescendant')).toBe(handle.key(63)!.id);
    expect(handle.key(62)!.dataset.focus).toBeUndefined();
    press(root, ' ');
    press(root, ' ', {repeat: true});
    lift(root, ' ');
    press(root, 'Home');
    press(root, 'Enter');
    // Moving away while a key is held releases it.
    press(root, 'End');
    expect(setNote.mock.calls).toEqual([[63, true], [63, false], [60, true], [60, false]]);
    expect(root.getAttribute('aria-activedescendant')).toBe(handle.key(64)!.id);
    handle.destroy();
  });

  it('releases every held key when it loses focus or is destroyed', () => {
    const setNote = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote});
    handle.element.dispatchEvent(new FocusEvent('focus'));
    press(handle.element, ' ');
    handle.element.dispatchEvent(new FocusEvent('blur'));
    expect(setNote.mock.calls).toEqual([[62, true], [62, false]]);
    let hit: HTMLElement = handle.key(60)!;
    Object.defineProperty(document, 'elementFromPoint', {configurable: true, value: () => hit});
    handle.board.dispatchEvent(pointer('pointerdown', 1));
    handle.destroy();
    expect(setNote.mock.calls.slice(2)).toEqual([[60, true], [60, false]]);
    hit = handle.key(61)!;
    handle.board.dispatchEvent(pointer('pointerdown', 2));
    expect(setNote).toHaveBeenCalledTimes(4);
  });

  it('ends a note with the key that typed it', () => {
    const setNote = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote});
    press(handle.element, ' ');
    press(handle.element, 'Enter');
    lift(handle.element, 'Enter');
    expect(setNote.mock.calls).toEqual([[62, true]]);
    lift(handle.element, ' ');
    expect(setNote.mock.calls).toEqual([[62, true], [62, false]]);
    handle.destroy();
  });

  it('plays a key for a moment when a screen reader presses it, which is a click alone', () => {
    vi.useFakeTimers();
    const setNote = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote});
    handle.key(61)!.click();
    expect(setNote.mock.calls).toEqual([[61, true]]);
    // The next one ends it before its moment is over.
    handle.key(64)!.click();
    vi.runAllTimers();
    expect(setNote.mock.calls).toEqual([[61, true], [61, false], [64, true], [64, false]]);
    // The click a finger's press ends with is that press; between the keys there is nothing to play.
    handle.key(60)!.dispatchEvent(new PointerEvent('click', {pointerType: 'touch', detail: 1, bubbles: true}));
    handle.board.click();
    expect(setNote).toHaveBeenCalledTimes(4);
    handle.key(60)!.click();
    handle.release();
    vi.runAllTimers();
    expect(setNote.mock.calls.slice(4)).toEqual([[60, true], [60, false]]);
    handle.destroy();
  });

  it('lets go of a key whose pointer something else takes, or that only the page hears lift, and plays with the first button alone', () => {
    const setNote = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote});
    Object.defineProperty(document, 'elementFromPoint', {configurable: true, value: () => handle.key(60)});
    handle.board.dispatchEvent(pointer('pointerdown', 1));
    handle.board.dispatchEvent(pointer('lostpointercapture', 1));
    expect(setNote.mock.calls).toEqual([[60, true], [60, false]]);
    handle.board.dispatchEvent(pointer('pointerdown', 1));
    document.body.append(handle.element.parentElement!);
    document.body.dispatchEvent(pointer('pointerup', 1));
    expect(setNote.mock.calls.slice(2)).toEqual([[60, true], [60, false]]);
    // The second button opens the page's menu, under which nobody hears it lift.
    handle.board.dispatchEvent(new PointerEvent('pointerdown', {pointerId: 1, button: 2, bubbles: true}));
    expect(setNote).toHaveBeenCalledTimes(4);
    handle.destroy();
  });

  it('reports a failing setNote and keeps playing', () => {
    const onError = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 62, marks: []}), setNote: () => { throw new Error('no sound'); }}, {onError});
    handle.element.dispatchEvent(new FocusEvent('focus'));
    press(handle.element, ' ');
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({message: 'no sound'}));
    expect(handle.key(61)!.dataset.held).toBe('true');
    handle.destroy();
  });

  it('paints a held key inline when it installs no stylesheet', () => {
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 62, marks: []}), setNote: vi.fn()}, {stylesheet: false});
    handle.element.dispatchEvent(new FocusEvent('focus'));
    press(handle.element, ' ');
    expect(handle.key(61)!.style.boxShadow).toContain('--wm-pitch-key-held');
    lift(handle.element, ' ');
    expect(handle.key(61)!.style.boxShadow).toBe('');
    handle.destroy();
  });

  it('prints a key\'s own name and draws keys held elsewhere as held (DEC-122)', () => {
    let held: number[] = [62];
    let notify = () => {};
    const handle = mountKeyboard(host(), {
      snapshot: () => ({low: 60, high: 64, marks: [], labels: 'none', keyLabels: new Map([[60, 'A'], [62, 'S']]), held}),
      setNote: vi.fn(),
      subscribe: (next) => { notify = next; return () => {}; },
    });
    const label = (midi: number) => handle.key(midi)!.querySelector<HTMLElement>('[part~="keyboard-label"]')!;
    expect(label(60).textContent).toBe('A');
    expect(label(60).hidden).toBe(false);
    expect(label(61).hidden).toBe(true);
    expect(handle.key(62)!.dataset.held).toBe('true');
    expect(handle.key(62)!.getAttribute('aria-pressed')).toBe('true');
    held = [];
    notify();
    expect(handle.key(62)!.dataset.held).toBeUndefined();
    expect(handle.key(62)!.getAttribute('aria-pressed')).toBe('false');
    handle.destroy();
  });

  it.each([true, false])('prints a name that can be read on a white and on a black key, light and dark (stylesheet: %s)', (stylesheet) => {
    const target = host();
    const handle = mountKeyboard(target, {snapshot: () => ({low: 60, high: 61, marks: [], labels: 'none', keyLabels: new Map([[60, 'A'], [61, 'W']])})}, {stylesheet});
    const name = (midi: number) => handle.key(midi)!.querySelector('[part~="keyboard-label"]')!;
    for (const midi of [60, 61]) for (const scheme of ['light', 'dark'] as const) {
      expect(contrastIn(scheme, resolvedStyle(name(midi), 'color')!, resolvedStyle(handle.key(midi)!, 'background-color')!), `key ${midi}, ${scheme}`).toBeGreaterThan(4.5);
    }
    target.style.setProperty('--wm-note-label', 'red');
    expect([60, 61].map((midi) => resolvedStyle(name(midi), 'color'))).toEqual(['red', 'red']);
    target.style.setProperty('--wm-note-label-alt', 'blue');
    expect(resolvedStyle(name(61), 'color')).toBe('blue');
    handle.destroy();
  });

  it('lets go every held key on release(), each once (DEC-122)', () => {
    const setNote = vi.fn();
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote});
    Object.defineProperty(document, 'elementFromPoint', {configurable: true, value: () => handle.key(60)});
    handle.board.dispatchEvent(pointer('pointerdown', 1));
    handle.element.dispatchEvent(new FocusEvent('focus'));
    press(handle.element, ' ');
    handle.release();
    expect(setNote.mock.calls).toEqual([[60, true], [62, true], [62, false], [60, false]]);
    expect(handle.key(60)!.dataset.held).toBeUndefined();
    // The pointer that held it lifts later and sends nothing more.
    handle.board.dispatchEvent(pointer('pointerup', 1));
    handle.release();
    expect(setNote).toHaveBeenCalledTimes(4);
    handle.destroy();
    const readout = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []})});
    expect(() => readout.release()).not.toThrow();
    readout.destroy();
  });

  it('declares its held, focus and played states in the stylesheet', () => {
    expect(pitchStyle).toContain('.wui-pitch-keyboard__key[data-held="true"]');
    expect(pitchStyle).toContain('.wui-pitch-keyboard:focus-visible .wui-pitch-keyboard__key[data-focus="true"]');
    expect(pitchStyle).toContain('.wui-pitch-keyboard[data-playable="true"] .wui-pitch-keyboard__board');
  });

  it('scrolls to the key that would sound when the keyboard moves it, and leaves the keys under a pointer where they are', () => {
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 36, high: 84, marks: []}), setNote: () => {}});
    const root = handle.element;
    Object.defineProperties(root, {clientWidth: {value: 240}, scrollWidth: {value: 1160}});
    for (let midi = 36; midi <= 84; midi += 1) Object.defineProperties(handle.key(midi)!, {offsetLeft: {value: (midi - 36) * 20}, offsetWidth: {value: 20}});
    // `:focus-visible`: no after a press of the pointer, yes after Tab.
    const visible = vi.spyOn(root, 'matches').mockReturnValue(false);
    root.focus();
    expect(root.scrollLeft).toBe(0);
    root.blur();
    visible.mockReturnValue(true);
    root.focus();
    // The middle key, 60, in the middle of its place.
    expect(root.scrollLeft).toBe(370);
    press(root, 'End');
    expect(root.scrollLeft).toBe(850);
    press(root, 'Home');
    expect(root.scrollLeft).toBe(0);
    root.scrollLeft = 900;
    press(root, ' ');
    expect(root.scrollLeft).toBe(0);
    handle.destroy();
  });

  it('outlines the key that would sound in a colour its face shows', () => {
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 64, marks: []}), setNote: () => {}});
    const outline = () => focusOutline(pitchStyle, handle.element.querySelector('[data-focus="true"]')!);
    handle.element.dispatchEvent(new FocusEvent('focus'));
    expect(outline()).toBe('var(--wm-focus-ring, 2px solid var(--wm-focus, var(--wui-pitch-key-ink, var(--wm-foreground, light-dark(#111, #eee)))))');
    press(handle.element, 'ArrowRight');
    expect(outline()).toBe('var(--wm-focus-ring, 2px solid var(--wm-focus, var(--wui-pitch-key-ink, light-dark(#fff, #eee))))');
    handle.destroy();
  });
});

describe('mountKeyboard', () => {
  it('fades a raised key into its own black and stays opaque over the white keys (DEC-180)', () => {
    let marks: {midi: number}[] = [{midi: 61}, {midi: 62}];
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 71, marks, now: 2})});
    const opacity = (midi: number) => getComputedStyle(handle.key(midi)!).opacity;
    expect(opacity(61)).toBe('1');
    expect(opacity(62)).toContain('--wui-harmony-age');
    marks = [];
    handle.update();
    expect([handle.key(61)!.dataset.phase, opacity(61), opacity(62)]).toEqual(['release', '1', '0.72']);
    handle.destroy();
  });

  it('draws one hairline between two white keys, and leaves its edges to its own frame (DEC-180)', () => {
    const state = {snapshot: () => ({low: 60, high: 71, marks: []})};
    const sides = (handle: {key(midi: number): HTMLElement | undefined}, midi: number) => {
      const style = getComputedStyle(handle.key(midi)!);
      return [style.borderInlineStartWidth || style.borderLeftWidth, style.borderInlineEndWidth || style.borderRightWidth].map((width) => width === '0' || width === '0px' ? 0 : 1);
    };
    const framed = mountKeyboard(host(), state);
    expect(framed.element.dataset.framed).toBe('true');
    // C to D: D draws the line they share. The frame is C's left edge and B's right one.
    expect([sides(framed, 60)[1], sides(framed, 62)[0], sides(framed, 62)[1], sides(framed, 64)[0]]).toEqual([0, 1, 0, 1]);
    expect([sides(framed, 60)[0], sides(framed, 71)[1]]).toEqual([0, 0]);
    // With no frame of its own the keys close their outer edges.
    const bare = mountKeyboard(host(), state, {surface: 'none'});
    expect(bare.element.dataset.framed).toBeUndefined();
    expect([sides(bare, 60), sides(bare, 71)]).toEqual([[1, 0], [1, 1]]);
    framed.destroy(); bare.destroy();
  });

  it('lays one equal row per key with layout rows, lined up with a piano roll\'s rows (DEC-137)', () => {
    const labels = new Map([[60, 'C4']]);
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 71, marks: [], keyLabels: labels})},
      {direction: 'right', layout: 'rows', fitToWidth: true, surface: 'none'});
    expect(handle.element.dataset.layout).toBe('rows');
    const row = 100 / 12;
    const top = (midi: number) => Number.parseFloat(handle.key(midi)!.style.top);
    const height = (midi: number) => Number.parseFloat(handle.key(midi)!.style.height);
    // Every key, white or raised, is one row; pitch rises upward, so C4 is the bottom row.
    for (let midi = 60; midi <= 71; midi += 1) expect(height(midi)).toBeCloseTo(row, 5);
    expect(top(60)).toBeCloseTo(100 - row, 5);
    expect(top(71)).toBeCloseTo(0, 5);
    // A raised key is placed by its centre and translated half a row: C#4 is the second row from the bottom.
    expect(top(61)).toBeCloseTo(100 - 1.5 * row, 5);
    expect(handle.key(61)!.style.transform).toBe('translateY(-50%)');
    expect(handle.key(60)!.textContent).toContain('C4');
    // The default layout is still a piano: raised keys narrower than white ones.
    const piano = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 71, marks: []})}, {direction: 'right', fitToWidth: true});
    expect(piano.element.dataset.layout).toBeUndefined();
    expect(Number.parseFloat(piano.key(61)!.style.height)).toBeLessThan(Number.parseFloat(piano.key(60)!.style.height));
    handle.destroy(); piano.destroy();
  });

  it('answers key() only for pitches it actually drew', () => {
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 72, marks: []})});
    expect(handle.key(60)).toBeInstanceOf(HTMLElement);
    expect(handle.key(72)).toBeInstanceOf(HTMLElement);
    expect(handle.key(59)).toBeUndefined();
    expect(handle.key(73)).toBeUndefined();
    expect(handle.key(Number.NaN)).toBeUndefined();
    handle.destroy();
  });

  it('reuses the key nodes across repeated updates', () => {
    let state: KeyboardState = {low: 60, high: 72, marks: [{midi: 60, role: 'root'}]};
    const handle = mountKeyboard(host(), {snapshot: () => state});
    const before = [...handle.board.children];
    const root = handle.key(60);

    state = {...state, marks: [{midi: 64, role: 'third'}]};
    handle.update();
    state = {...state, marks: [{midi: 67, role: 'fifth'}]};
    handle.update();

    // Node identity, not rendered equality: a rebuilt board restarts every
    // transition, which pins the surface on the first frame of its own attack.
    expect([...handle.board.children]).toEqual(before);
    expect(handle.key(60)).toBe(root);
    expect(handle.key(67)?.dataset.role).toBe('fifth');
    expect(handle.key(60)?.dataset.active).toBe('false');
    handle.destroy();
  });

  it('writes data-phase once per set change, not once per update', () => {
    vi.useFakeTimers();
    const state: KeyboardState = {low: 60, high: 72, marks: [{midi: 60, role: 'root'}]};
    const handle = mountKeyboard(host(), {snapshot: () => state});
    vi.advanceTimersByTime(50);
    expect(handle.key(60)?.dataset.phase).toBe('sustain');

    const observer = new MutationObserver(() => {});
    observer.observe(handle.board, {subtree: true, attributes: true, attributeFilter: ['data-phase']});
    for (let index = 0; index < 60; index += 1) handle.update();
    // The snapshot never changed, so nothing about the phase did either.
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
    handle.destroy();
  });

  it('presses on attack and releases with a tail', () => {
    vi.useFakeTimers();
    let state: KeyboardState = {low: 60, high: 72, marks: [{midi: 60, role: 'root', since: 0}], now: 0};
    const handle = mountKeyboard(host(), {snapshot: () => state}, {release: 140});
    expect(handle.key(60)?.dataset.phase).toBe('attack');
    expect(handle.key(60)?.dataset.active).toBe('true');
    // The role fill lands as a value on the node, so it survives a host with no
    // tokens at all.
    expect(handle.key(60)?.style.getPropertyValue('--wui-pitch-key-face')).toContain('--wm-degree-root');

    vi.advanceTimersByTime(50);
    expect(handle.key(60)?.dataset.phase).toBe('sustain');

    state = {...state, marks: [], now: 2};
    handle.update();
    expect(handle.key(60)?.dataset.phase).toBe('release');
    expect(handle.key(60)?.dataset.active).toBe('false');

    vi.advanceTimersByTime(300);
    expect(handle.key(60)?.dataset.phase).toBeUndefined();
    handle.destroy();
  });

  it.each([true, false])('draws a released key at rest once its tail is over, its name and its wash with it (stylesheet=%s)', (stylesheet) => {
    vi.useFakeTimers();
    let state: KeyboardState = {low: 60, high: 72, marks: [{midi: 60, label: 'C4'}, {midi: 62, label: 'D4'}, {midi: 64, label: 'E4'}], keyLabels: new Map([[62, 's']]), ghostPitchClasses: [4]};
    const handle = mountKeyboard(host(), {snapshot: () => state}, {release: 140, stylesheet});
    const names = () => [60, 62, 64].map((midi) => {
      const label = handle.key(midi)!.querySelector<HTMLElement>('.wui-pitch-keyboard__label')!;
      return label.hidden ? undefined : label.textContent;
    });
    expect(names()).toEqual(['C4', 'D4', 'E4']);
    state = {...state, marks: []};
    handle.update();
    // While the key fades its name fades with it, and nothing asks the caller again.
    expect(names()).toEqual(['C4', 'D4', 'E4']);
    vi.advanceTimersByTime(300);
    expect(names()).toEqual([undefined, 's', undefined]);
    expect(handle.key(64)!.dataset.ghost).toBe('true');
    expect(handle.key(64)!.style.opacity).toBe('');
    handle.destroy();
  });

  it('prints the role mark and the age, and lets a caller override the mark', () => {
    const handle = mountKeyboard(host(), {
      snapshot: (): KeyboardState => ({
        low: 60,
        high: 72,
        now: 2,
        marks: [
          {midi: 60, role: 'root', label: 'C4', since: 0},
          {midi: 66, role: 'extension', mark: '#11', label: 'F#4'},
        ],
      }),
    });
    expect(handle.key(60)?.textContent).toContain('R');
    // The role alone cannot tell a 9 from a sharp 11; the caller can.
    expect(handle.key(66)?.textContent).toContain('#11');
    expect(handle.key(60)?.style.getPropertyValue('--wui-harmony-age')).toBe('0.5');
    // No `since` means no age at all, rather than a made-up zero.
    expect(handle.key(66)?.style.getPropertyValue('--wui-harmony-age')).toBe('');
    handle.destroy();
  });

  it('keeps ghosts on their own channel, readable without seeing a colour', () => {
    const handle = mountKeyboard(host(), {
      snapshot: (): KeyboardState => ({
        low: 60,
        high: 72,
        marks: [{midi: 60, role: 'root'}],
        ghostPitchClasses: [2, 4],
      }),
    });
    expect(handle.key(62)?.dataset.ghost).toBe('true');
    expect(handle.key(62)?.dataset.active).toBe('false');
    expect(handle.key(64)?.dataset.ghost).toBe('true');
    // A sounding key is never also a ghost, whatever its pitch class.
    expect(handle.key(60)?.dataset.ghost).toBeUndefined();
    expect(handle.key(61)?.dataset.ghost).toBeUndefined();
    handle.destroy();
  });

  it('ignores a mark outside the drawn range instead of throwing', () => {
    const onError = vi.fn();
    const handle = mountKeyboard(
      host(),
      {snapshot: (): KeyboardState => ({low: 60, high: 72, marks: [{midi: 21}, {midi: 108}, {midi: Number.NaN}]})},
      {onError},
    );
    expect(onError).not.toHaveBeenCalled();
    expect(handle.element.querySelectorAll('[data-active="true"]')).toHaveLength(0);
    handle.destroy();
  });

  it('lays a reduced surface out identically and only spends the durations down', () => {
    const snapshot = (): KeyboardState => ({low: 60, high: 72, marks: [{midi: 64, role: 'third'}]});
    const flowing = mountKeyboard(host(), {snapshot});
    const stepped = mountKeyboard(host(), {snapshot}, {motion: 'stepped'});

    expect(shape(stepped.element).length).toBe(shape(flowing.element).length);
    expect(stepped.key(64)?.className).toBe(flowing.key(64)?.className);
    expect(stepped.key(64)?.style.left).toBe(flowing.key(64)?.style.left);
    expect(stepped.key(64)?.style.width).toBe(flowing.key(64)?.style.width);
    expect(stepped.element.dataset.motion).toBe('stepped');
    expect(flowing.element.dataset.motion).toBe('continuous');
    expect(stepped.element.style.getPropertyValue('--wui-harmony-motion-tone')).toBe('0s');
    expect(flowing.element.style.getPropertyValue('--wui-harmony-motion-tone')).toBe('');
    flowing.destroy();
    stepped.destroy();
  });

  it('takes the shell answer for motion rather than asking a media query', () => {
    // `matchMedia` does not exist here; a mount that reached for it unguarded
    // would throw, and the shell's answer has to win over it in any case.
    expect(globalThis.matchMedia).toBeUndefined();
    const shell = host();
    shell.dataset.motion = 'none';
    const inner = document.createElement('div');
    shell.append(inner);
    const handle = mountKeyboard(inner, {snapshot: (): KeyboardState => ({marks: []})});
    expect(handle.element.dataset.motion).toBe('none');
    handle.destroy();
  });

  it('asks the viewer when no shell above it has answered', () => {
    const matchMedia = vi.fn(
      (query: string) => ({matches: query.includes('reduced-motion'), media: query}) as MediaQueryList,
    );
    vi.stubGlobal('matchMedia', matchMedia);
    const handle = mountKeyboard(host(), {snapshot: (): KeyboardState => ({marks: []})});
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(handle.element.dataset.motion).toBe('stepped');
    handle.destroy();

    // A shell that DID answer outranks the viewer's own setting, because six
    // surfaces on one workbench may not disagree about how much they move.
    const shell = host();
    shell.dataset.motion = 'continuous';
    const inner = document.createElement('div');
    shell.append(inner);
    const shelled = mountKeyboard(inner, {snapshot: (): KeyboardState => ({marks: []})});
    expect(shelled.element.dataset.motion).toBe('continuous');
    shelled.destroy();
  });
});

// ---------------------------------------------------------------------------

describe('mountStaff', () => {
  it('keeps an implicit signature pitch distinct from an explicit natural on the same step', () => {
    let state: StaffState = {
      keySignature: [{diatonic: 28, accidental: 'sharp'}],
      marks: [
        {midi: 60, diatonic: 28, accidental: 'natural', label: 'C4'},
        {midi: 61, diatonic: 28, label: 'C#4', id: 'voice-a'},
        {midi: 61, diatonic: 28, label: 'C#4', id: 'voice-b'},
        {midi: 62, diatonic: 29, label: 'D4'},
      ],
    };
    const handle = mountStaff(host(), {snapshot: () => state});
    const heads = () => [...handle.svg.querySelectorAll<SVGGElement>('.wui-pitch-staff__note')];
    expect(heads().map((node) => Number(node.dataset.midi))).toEqual([60, 61, 62]);
    expect(
      heads().map((node) => node.querySelectorAll('.wui-pitch-staff__accidental').length),
    ).toEqual([1, 0, 0]);
    expect(handle.note(0, 28)?.dataset.midi).toBe('60');

    state = {...state, marks: state.marks.slice(1)};
    handle.update();
    expect(heads().map((node) => Number(node.dataset.midi))).toEqual([61, 62]);
    expect(handle.note(0, 28)?.dataset.midi).toBe('61');
    handle.destroy();
  });

  it('draws different spellings on one step without duplicating a unison', () => {
    let state: StaffState = {
      columns: 1,
      activeColumn: 2,
      marks: [
        {midi: 60, diatonic: 28, column: 2, accidental: 'natural', label: 'C4'},
        {midi: 60, diatonic: 28, column: 2, accidental: 'natural', label: 'C4'},
        {midi: 61, diatonic: 28, column: 2, accidental: 'sharp', label: 'C#4'},
        {midi: 61, diatonic: 28, column: 2, accidental: 'sharp', label: 'C#4'},
      ],
    };
    const onError = vi.fn();
    const handle = mountStaff(host(), {snapshot: () => state}, {onError});
    const heads = () => [...handle.svg.querySelectorAll('.wui-pitch-staff__note')];
    const first = handle.note(2, 28);
    expect(heads().length).toBe(2);
    expect(first).toBe(heads()[0]);
    expect(heads().map((node) => node.getAttribute('data-when'))).toEqual(['now', 'now']);
    // Two heads on one step stand side by side, as an engraver sets C and C sharp together.
    expect(new Set(heads().map((node) => Math.round(extent(node.querySelector('.wui-pitch-staff__head')!).x0))).size).toBe(2);
    expect(handle.svg.querySelectorAll('.wui-pitch-staff__accidental')).toHaveLength(2);
    expect(onError).not.toHaveBeenCalled();

    handle.update();
    expect(handle.note(2, 28)).toBe(first);
    expect(heads()).toHaveLength(2);
    state = {...state, marks: [state.marks[0]!]};
    handle.update();
    expect(heads()).toHaveLength(1);
    expect(handle.note(2, 28)?.dataset.midi).toBe('60');
    handle.destroy();
  });

  it('draws no text node at all: every mark is an engraved outline', () => {
    const handle = mountStaff(host(), {
      snapshot: (): StaffState => ({marks: [{midi: 60, diatonic: 28, role: 'root', accidental: 'sharp', value: 'eighth', dots: 1}]}),
    });
    // VexFlow draws Bravura's glyphs as paths (DEC-157): no notation character reaches the page as text.
    expect(handle.element.querySelectorAll('text')).toHaveLength(0);
    expect(handle.svg.querySelectorAll('text')).toHaveLength(0);
    expect(handle.svg.querySelectorAll('.wui-pitch-staff__clef path').length).toBeGreaterThan(0);
    handle.destroy();
  });

  it('engraves each staff\'s clef, and only the slots the caller names', () => {
    const clefs = (value: StaffState['clefs'], system: StaffState['system'] = 'grand') => {
      const handle = mountStaff(host(), {snapshot: (): StaffState => ({marks: [{midi: 60, diatonic: 28}], system, ...(value === undefined ? {} : {clefs: value})})});
      const slots = [...handle.svg.querySelectorAll('.wui-pitch-staff__clef')].map((node) => node.getAttribute('data-clef'));
      handle.destroy();
      return slots;
    };
    expect(clefs(undefined)).toEqual(['upper', 'lower']);
    expect(clefs({upper: 'TREBLE', lower: 'BASS'})).toEqual(['upper', 'lower']);
    expect(clefs({upper: true})).toEqual(['upper']);
    expect(clefs(false)).toEqual([]);
    expect(clefs(undefined, 'bass')).toEqual(['lower']);
  });

  it('engraves ledgers and accidentals with the note, in the caller\'s colour', () => {
    const handle = mountStaff(host(), {
      snapshot: (): StaffState => ({
        marks: [{midi: 61, diatonic: 28, role: 'root', accidental: 'sharp'}],
      }),
    });
    const note = handle.note(0, 28)!;
    // Middle C stands on its own ledger, drawn with its chord.
    expect(note.closest('.wui-pitch-staff__chords')?.querySelectorAll('.wui-pitch-staff__ledger')).toHaveLength(1);
    const accidental = note.querySelector('.wui-pitch-staff__accidental');
    expect(accidental?.tagName).toBe('path');
    expect(accidental?.getAttribute('d')).toMatch(/^M/);
    expect(extent(accidental!).x1).toBeLessThanOrEqual(extent(note.querySelector('.wui-pitch-staff__head')!).x0 + 0.5);
    // A presentation attribute, not a CSS rule: a host that opted out of the
    // stylesheet would otherwise get a black notehead on a black ground.
    expect(note.querySelector('.wui-pitch-staff__head')?.getAttribute('fill')).toContain('--wm-degree-root');
    expect(accidental?.getAttribute('fill')).toContain('--wm-degree-root');
    handle.destroy();
  });

  it('inks a note the caller gives no role, as a score does', () => {
    const handle = mountStaff(host(), {snapshot: (): StaffState => ({marks: [{midi: 64, diatonic: 30, value: 'quarter', dots: 1}]})});
    const note = handle.note(0, 30)!;
    expect([...note.querySelectorAll('[part~="staff-head"], [part~="staff-dot"]')].map((node) => node.getAttribute('fill'))).toEqual(['currentColor', 'currentColor']);
    handle.destroy();
  });

  it('derives past / now / next / far from the columns, with no extra field', () => {
    const handle = mountStaff(host(), {
      snapshot: (): StaffState => ({
        columns: 4,
        activeColumn: 1,
        marks: [
          {midi: 60, diatonic: 28, column: 0},
          {midi: 62, diatonic: 29, column: 1},
          {midi: 64, diatonic: 30, column: 2},
          {midi: 65, diatonic: 31, column: 3},
        ],
      }),
    });
    expect(handle.note(0, 28)?.getAttribute('data-when')).toBe('past');
    expect(handle.note(1, 29)?.getAttribute('data-when')).toBe('now');
    expect(handle.note(2, 30)?.getAttribute('data-when')).toBe('next');
    expect(handle.note(3, 31)?.getAttribute('data-when')).toBe('far');
    handle.destroy();
  });

  it('gives follow:anchor and follow:none the same noteheads and only a different reel', () => {
    const snapshot = (follow: 'anchor' | 'none') => (): StaffState => ({
      follow,
      columns: 3,
      activeColumn: 1,
      clefs: {upper: 'TREBLE'},
      marks: [
        {midi: 60, diatonic: 28, column: 0, role: 'root'},
        {midi: 64, diatonic: 30, column: 1, role: 'third'},
      ],
    });
    const anchored = mountStaff(host(), {snapshot: snapshot('anchor')});
    const still = mountStaff(host(), {snapshot: snapshot('none')});

    expect(shape(anchored.element)).toEqual(shape(still.element));
    expect(anchored.svg.getAttribute('viewBox')).toBe(still.svg.getAttribute('viewBox'));

    const reel = (handle: typeof anchored): string | null =>
      handle.svg.querySelector('.wui-pitch-staff__reel')!.getAttribute('transform');
    expect(reel(still)).toBe('translate(0 0)');
    expect(reel(anchored)).not.toBe(reel(still));
    anchored.destroy();
    still.destroy();
  });

  it('skips a mark with no diatonic step, reports it, and does not throw', () => {
    const onError = vi.fn();
    const handle = mountStaff(
      host(),
      {
        snapshot: (): StaffState => ({
          marks: [
            {midi: 60, diatonic: 28},
            {midi: 62} as unknown as StaffState['marks'][number],
          ],
        }),
      },
      {onError},
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(handle.svg.querySelectorAll('.wui-pitch-staff__note')).toHaveLength(1);
    handle.destroy();
  });

  it('reuses a notehead across updates and fades a new one in', () => {
    vi.useFakeTimers();
    let state: StaffState = {columns: 2, activeColumn: 0, marks: [{midi: 60, diatonic: 28}]};
    const handle = mountStaff(host(), {snapshot: () => state});
    const first = handle.note(0, 28);
    expect(first?.getAttribute('data-phase')).toBe('attack');
    vi.advanceTimersByTime(50);
    expect(first?.getAttribute('data-phase')).toBe('sustain');

    state = {...state, activeColumn: 1, marks: [{midi: 60, diatonic: 28}, {midi: 64, diatonic: 30, column: 1}]};
    handle.update();
    expect(handle.note(0, 28)).toBe(first);
    expect(first?.getAttribute('data-phase')).toBe('sustain');
    expect(handle.note(1, 30)?.getAttribute('data-phase')).toBe('attack');
    handle.destroy();
  });

  it('reuses the engraved head, not just the group, when only the role changes', () => {
    // The group surviving is not enough. A replaced element has no previous
    // computed style, so it cannot transition: engraving the column again on
    // every repaint pins the notehead's colour on a hard cut while the
    // keyboard's fades, and allocates the whole drawing again for a picture
    // that did not change.
    let state: StaffState = {marks: [{midi: 61, diatonic: 28, role: 'root', accidental: 'sharp'}]};
    const handle = mountStaff(host(), {snapshot: () => state});
    const group = handle.note(0, 28)!;
    const head = group.querySelector('.wui-pitch-staff__head');
    const accidental = group.querySelector('.wui-pitch-staff__accidental');
    const ledger = group.closest('.wui-pitch-staff__chords')!.querySelector('.wui-pitch-staff__ledger');

    state = {marks: [{midi: 61, diatonic: 28, role: 'third', accidental: 'sharp'}]};
    handle.update();
    expect(handle.note(0, 28)).toBe(group);
    expect(group.querySelector('.wui-pitch-staff__head')).toBe(head);
    expect(group.querySelector('.wui-pitch-staff__accidental')).toBe(accidental);
    expect(group.closest('.wui-pitch-staff__chords')!.querySelector('.wui-pitch-staff__ledger')).toBe(ledger);
    // And the paint did land on the node that survived.
    expect(head?.getAttribute('fill')).toContain('--wm-degree-third');
    expect(accidental?.getAttribute('fill')).toContain('--wm-degree-third');

    // Ten more repaints of an unchanged snapshot create nothing at all.
    const before = [...handle.svg.querySelectorAll('*')];
    for (let index = 0; index < 10; index += 1) handle.update();
    expect([...handle.svg.querySelectorAll('*')]).toEqual(before);
    handle.destroy();
  });

  it('frames what it drew, so a note far off the staff is not clipped away', () => {
    const framed = (marks: StaffState['marks']): number[] => {
      const handle = mountStaff(host(), {snapshot: (): StaffState => ({marks})});
      const box = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
      handle.destroy();
      return box;
    };
    // Middle C sits inside the grand staff, so the frame is the staff's own.
    const plain = framed([{midi: 60, diatonic: 28}]);
    // C8 is ten ledgers above it. A frame derived from the five lines alone
    // emits the head in full and lets the viewport eat it.
    const high = framed([{midi: 108, diatonic: 56}]);
    const low = framed([{midi: 12, diatonic: 0}]);
    expect(high[1]!).toBeLessThan(plain[1]!);
    expect(high[1]! + high[3]!).toBe(plain[1]! + plain[3]!);
    expect(low[1]!).toBe(plain[1]!);
    expect(low[1]! + low[3]!).toBeGreaterThan(plain[1]! + plain[3]!);
    // C8's own head, ledgers and all, is inside the box it was framed with.
    expect(high[1]!).toBeLessThanOrEqual(38 - 56 - 0.95);
  });

  it('stacks a column of accidentals leftwards without one covering another', () => {
    const handle = mountStaff(host(), {
      snapshot: (): StaffState => ({
        marks: [28, 29, 30, 31, 32].map((diatonic) => ({
          midi: 61 + diatonic - 28,
          diatonic,
          accidental: 'sharp' as const,
        })),
      }),
    });
    const signs = [28, 29, 30, 31, 32].map((diatonic) => extent(handle.note(0, diatonic)!.querySelector('.wui-pitch-staff__accidental')!));
    const heads = [28, 29, 30, 31, 32].map((diatonic) => extent(handle.note(0, diatonic)!.querySelector('.wui-pitch-staff__head')!));
    const leftmostHead = Math.min(...heads.map((box) => box.x0));
    // Every sign stands left of the heads, and two signs that share any height stand side by side.
    for (const [index, sign] of signs.entries()) {
      expect(sign.x1, `sign ${index}`).toBeLessThanOrEqual(leftmostHead + 0.5);
      for (const other of signs.slice(index + 1)) {
        const sharedHeight = Math.min(sign.y1, other.y1) - Math.max(sign.y0, other.y0);
        const sharedWidth = Math.min(sign.x1, other.x1) - Math.max(sign.x0, other.x0);
        if (sharedHeight > 1) expect(sharedWidth, `signs ${index}`).toBeLessThan(1);
      }
    }
    handle.destroy();
  });

  it('widens the gutter for the key signature instead of drawing through the notes', () => {
    const lead = (keySignature: StaffState['keySignature']): number => {
      const handle = mountStaff(host(), {
        snapshot: (): StaffState => ({keySignature, marks: [{midi: 60, diatonic: 28}]}),
      });
      const head = extent(handle.note(0, 28)!.querySelector('.wui-pitch-staff__head')!).x0;
      const signature = [...handle.svg.querySelectorAll('.wui-pitch-staff__signature-glyph')];
      const rightmost = signature.reduce((widest, node) => Math.max(widest, extent(node).x1), Number.NEGATIVE_INFINITY);
      const box = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
      handle.destroy();
      // Every accidental of the signature is drawn, clear of the first
      // notehead, and inside the frame.
      expect(signature).toHaveLength(keySignature?.length ?? 0);
      if (signature.length > 0) {
        expect(rightmost).toBeLessThan(head - 5);
        expect(rightmost).toBeLessThan(box[0]! + box[2]!);
      }
      return head;
    };
    const bare = lead(undefined);
    const seven = lead(
      [26, 29, 25, 28, 24, 27, 23].map((diatonic) => ({diatonic, accidental: 'flat' as const})),
    );
    expect(seven).toBeGreaterThan(bare);
  });

  it('shows the caller empty copy only while there is nothing to draw', () => {
    let state: StaffState = {marks: [], emptyLabel: 'Nothing sounding'};
    const handle = mountStaff(host(), {snapshot: () => state});
    const empty = handle.element.querySelector<HTMLElement>('.wui-pitch-staff__empty')!;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toBe('Nothing sounding');
    expect(empty.getAttribute('aria-live')).toBe('polite');
    // Announced, never painted: the surface carries no prose.
    expect(getComputedStyle(empty).position).toBe('absolute');
    expect(getComputedStyle(empty).clipPath).toBe('inset(50%)');

    state = {...state, marks: [{midi: 60, diatonic: 28}]};
    handle.update();
    expect(empty.hidden).toBe(true);
    handle.destroy();
  });
});

// ---------------------------------------------------------------------------

describe('mountFretboard', () => {
  const CHORD = (): FretboardState => ({
    strings: 6,
    firstFret: 0,
    fretCount: 5,
    inlays: [3, 5],
    muted: [0],
    barre: [{fret: 1, fromString: 1, toString: 5}],
    marks: [
      {stringIndex: 1, fret: 3, role: 'root', label: 'C3'},
      {stringIndex: 2, fret: 2, role: 'third'},
      {stringIndex: 4, fret: 1, role: 'seventh'},
      {stringIndex: 5, fret: 0, role: 'fifth'},
    ],
  });

  it('turns orientation into coordinates and nothing else', () => {
    const horizontal = mountFretboard(host(), {snapshot: () => ({...CHORD(), orientation: 'horizontal'})});
    const vertical = mountFretboard(host(), {snapshot: () => ({...CHORD(), orientation: 'vertical'})});

    // The same assertion body, run twice: identical node set, identical data-*.
    expect(shape(vertical.element)).toEqual(shape(horizontal.element));
    // And a genuinely different drawing, or the comparison above proves nothing.
    expect(vertical.svg.getAttribute('viewBox')).not.toBe(horizontal.svg.getAttribute('viewBox'));
    expect(vertical.dot(1, 3)?.firstElementChild?.getAttribute('cx')).not.toBe(
      horizontal.dot(1, 3)?.firstElementChild?.getAttribute('cx'),
    );
    horizontal.destroy();
    vertical.destroy();
  });

  it('paints the role fill and its ink as presentation attributes', () => {
    const handle = mountFretboard(host(), {snapshot: CHORD});
    const dot = handle.dot(1, 3)!;
    expect(dot.getAttribute('data-role')).toBe('root');
    expect(dot.firstElementChild?.getAttribute('fill')).toContain('--wm-degree-root');
    expect(dot.lastElementChild?.getAttribute('fill')).toContain('--wm-degree-ink');
    expect(dot.textContent).toBe('R');
    handle.destroy();
  });

  it('lets a mark win over a mute on the same string', () => {
    const handle = mountFretboard(host(), {
      snapshot: (): FretboardState => ({
        strings: 6,
        muted: [0, 1],
        marks: [{stringIndex: 1, fret: 2, role: 'root'}],
      }),
    });
    const muted = [...handle.svg.querySelectorAll('.wui-pitch-fretboard__muted')].map((node) =>
      node.getAttribute('data-string'),
    );
    expect(muted).toEqual(['0']);
    handle.destroy();
  });

  it('numbers the window once it has left the nut', () => {
    let state: FretboardState = {strings: 6, firstFret: 0, fretCount: 5, marks: []};
    const handle = mountFretboard(host(), {snapshot: () => state});
    const number = (): string | null =>
      handle.svg.querySelector('.wui-pitch-fretboard__fret-number')!.textContent;
    expect(number()).toBe('');

    state = {...state, firstFret: 5};
    handle.update();
    // `5fr`, the way a chord book writes it. A bare `5` sits beside fingering
    // numbers and string numbers and reads as one of them.
    expect(number()).toBe('5fr');
    handle.destroy();
  });

  it('keeps an auto window that still holds the shape', () => {
    let state: FretboardState = {
      strings: 6,
      firstFret: 'auto',
      fretCount: 5,
      marks: [{stringIndex: 0, fret: 4}],
    };
    const handle = mountFretboard(host(), {snapshot: () => state});
    const reel = handle.svg.querySelector('.wui-pitch-fretboard__reel')!;
    const number = (): string | null =>
      handle.svg.querySelector('.wui-pitch-fretboard__fret-number')!.textContent;
    // A shape the nut window already holds does not move the neck at all.
    expect(number()).toBe('');

    state = {...state, marks: [{stringIndex: 0, fret: 8}]};
    handle.update();
    expect(number()).toBe('3fr');
    const settled = reel.getAttribute('transform');

    // The two ends of THAT window, alternating. A neck that re-centred on each
    // of them would swing back and forth once per chord, which reads as a fault
    // rather than as a hand.
    for (const fret of [4, 8, 4, 8]) {
      state = {...state, marks: [{stringIndex: 0, fret}]};
      handle.update();
      expect(reel.getAttribute('transform'), `fret ${fret}`).toBe(settled);
      expect(number()).toBe('3fr');
    }

    // And it does move, by as little as it can, once the shape genuinely leaves.
    state = {...state, marks: [{stringIndex: 0, fret: 11}]};
    handle.update();
    expect(number()).toBe('6fr');
    expect(reel.getAttribute('transform')).not.toBe(settled);
    handle.destroy();
  });

  it('grows a dot on attack and drops it after the release', () => {
    vi.useFakeTimers();
    let state: FretboardState = {strings: 6, marks: [{stringIndex: 1, fret: 3, role: 'root'}]};
    const handle = mountFretboard(host(), {snapshot: () => state}, {release: 140});
    expect(handle.dot(1, 3)?.getAttribute('data-phase')).toBe('attack');
    vi.advanceTimersByTime(50);
    expect(handle.dot(1, 3)?.getAttribute('data-phase')).toBe('sustain');

    state = {...state, marks: []};
    handle.update();
    expect(handle.dot(1, 3)?.getAttribute('data-phase')).toBe('release');
    vi.advanceTimersByTime(300);
    expect(handle.dot(1, 3)).toBeUndefined();
    handle.destroy();
  });

  it('reuses a dot node across updates', () => {
    let state: FretboardState = {strings: 6, marks: [{stringIndex: 1, fret: 3, role: 'root'}]};
    const handle = mountFretboard(host(), {snapshot: () => state});
    const dot = handle.dot(1, 3);
    const disc = dot?.firstElementChild;
    state = {...state, marks: [{stringIndex: 1, fret: 3, role: 'third'}]};
    handle.update();
    expect(handle.dot(1, 3)).toBe(dot);
    expect(dot?.firstElementChild).toBe(disc);
    expect(dot?.getAttribute('data-role')).toBe('third');
    handle.destroy();
  });

  it('draws no nut and keeps the open marker in place once the window moves up', () => {
    let state: FretboardState = {strings: 6, firstFret: 0, fretCount: 5, marks: []};
    const handle = mountFretboard(host(), {snapshot: () => state});
    const wires = (): string[] =>
      [...handle.svg.querySelectorAll('.wui-pitch-fretboard__nut, .wui-pitch-fretboard__wire')].map(
        (node) => node.getAttribute('data-fret')!,
      );
    expect(handle.svg.querySelectorAll('.wui-pitch-fretboard__nut')).toHaveLength(1);
    expect(wires()).toEqual(['0', '1', '2', '3', '4', '5']);

    // A sixth-fret shape frames at the third position. A neck built from the
    // nut and slid left leaves the nut alive outside the frame, where a
    // letterboxed viewport paints it — a third-position box with a nut in it.
    state = {
      ...state,
      firstFret: 'auto',
      marks: [
        {stringIndex: 5, fret: 0, role: 'root'},
        {stringIndex: 1, fret: 6, role: 'third'},
        {stringIndex: 2, fret: 8, role: 'fifth'},
      ],
    };
    handle.update();
    expect(handle.svg.querySelectorAll('.wui-pitch-fretboard__nut')).toHaveLength(0);
    expect(wires()).toEqual(['2', '3', '4', '5', '6', '7', '8']);

    // The open string is a fact about a STRING, so its dot sits outside the
    // reel at the same place it sat at the nut — never behind a fret wire and
    // never off the edge.
    const openDot = handle.dot(5, 0)!;
    expect(openDot.parentElement?.getAttribute('class')).toBe('wui-pitch-fretboard__open');
    expect(handle.dot(1, 6)!.parentElement?.getAttribute('class')).toBe(
      'wui-pitch-fretboard__dots',
    );
    const box = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
    const cx = Number(openDot.firstElementChild!.getAttribute('cx'));
    expect(cx).toBeGreaterThan(box[0]!);
    expect(cx).toBeLessThan(box[0]! + box[2]!);
    handle.destroy();
  });

  it('gives the neck the same room to breathe at every window', () => {
    const air = (firstFret: number): number => {
      const handle = mountFretboard(host(), {
        snapshot: (): FretboardState => ({strings: 6, firstFret, fretCount: 5, marks: []}),
      });
      const box = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
      const wood = handle.svg.querySelector('.wui-pitch-fretboard__wood')!;
      const slide = Number(
        /translate\((-?[\d.]+)/.exec(
          handle.svg.querySelector('.wui-pitch-fretboard__reel')!.getAttribute('transform')!,
        )![1],
      );
      const right = Number(wood.getAttribute('x')) + Number(wood.getAttribute('width')) + slide;
      handle.destroy();
      return box[0]! + box[2]! - right;
    };
    // A frame sized for the widest case left a fret and a half of bare ground
    // beside a nut-position board and none beside any other, which reads as the
    // neck growing the moment the window leaves the nut.
    expect(air(0)).toBe(air(3));
    expect(air(3)).toBe(air(7));
  });

  it('turns a vertical board into a chord box rather than letterboxing it', () => {
    const sized = (orientation: 'horizontal' | 'vertical') => {
      const handle = mountFretboard(host(), {
        snapshot: (): FretboardState => ({...CHORD(), orientation}),
      });
      const box = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
      const style = {width: handle.svg.style.width, height: handle.svg.style.height};
      handle.destroy();
      return {box, style};
    };
    const flat = sized('horizontal');
    const tall = sized('vertical');
    // The turned viewBox is taller than it is wide, and the element it is drawn
    // into is too. Keeping the horizontal element and turning only the viewBox
    // letterboxed the drawing into a tenth of the width and left the rest bare.
    expect(tall.box[2]! / tall.box[3]!).toBeCloseTo(flat.box[3]! / flat.box[2]!, 6);
    // Both are sized by their HEIGHT and take their own width from the viewBox,
    // so neither carries letterbox slack for out-of-frame content to leak into.
    expect(pitchStyle).toContain(':where(.wui-pitch-fretboard__svg) {\n  display: block;\n  width: 100%;');
    expect(tall.style.height).toContain('calc(');
    expect(tall.style.height).not.toBe(flat.style.height);
    expect(flat.style.height).toContain('max(');
  });

  it('frames the gutter text it draws, at either orientation', () => {
    for (const orientation of ['horizontal', 'vertical'] as const) {
      const handle = mountFretboard(host(), {
        snapshot: (): FretboardState => ({
          strings: 6,
          firstFret: 5,
          fretCount: 5,
          muted: [0],
          orientation,
          stringLabels: ['E', 'A', 'D', 'G', 'B', 'E'],
          marks: [{stringIndex: 3, fret: 7}],
        }),
      });
      const box = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
      // jsdom has no `getBBox`, so this is the anchor plus the font's own half
      // height — the same arithmetic that showed the number crossing the frame.
      for (const selector of [
        '.wui-pitch-fretboard__fret-number',
        '.wui-pitch-fretboard__muted',
        '.wui-pitch-fretboard__label',
      ]) {
        const node = handle.svg.querySelector(selector)!;
        const axis = orientation === 'vertical' ? 0 : 1;
        const at = Number(node.getAttribute(axis === 0 ? 'x' : 'y'));
        const half = Number(node.getAttribute('font-size')) * 0.6;
        expect(at - half, `${orientation} ${selector}`).toBeGreaterThan(box[axis]!);
        expect(at + half, `${orientation} ${selector}`).toBeLessThan(box[axis]! + box[axis + 2]!);
      }
      handle.destroy();
    }
  });

  it('stamps the pitch a stop sounds, when the caller knows it', () => {
    const handle = mountFretboard(host(), {
      snapshot: (): FretboardState => ({
        strings: 6,
        marks: [
          {stringIndex: 1, fret: 3, midi: 60, role: 'root'},
          {stringIndex: 2, fret: 2, role: 'third'},
        ],
      }),
    });
    expect(handle.dot(1, 3)?.getAttribute('data-midi')).toBe('60');
    // Not knowing is a supported answer; inventing one is not.
    expect(handle.dot(2, 2)?.getAttribute('data-midi')).toBeNull();
    handle.destroy();
  });
});

// ---------------------------------------------------------------------------

describe('every pitch surface', () => {
  const MOUNTS = [
    ['keyboard', (target: HTMLElement, stylesheet?: boolean) =>
      mountKeyboard(target, {snapshot: (): KeyboardState => ({marks: [{midi: 64, role: 'third'}]})}, {stylesheet})],
    ['staff', (target: HTMLElement, stylesheet?: boolean) =>
      mountStaff(target, {snapshot: (): StaffState => ({marks: [{midi: 64, diatonic: 30, role: 'third'}]})}, {stylesheet})],
    ['fretboard', (target: HTMLElement, stylesheet?: boolean) =>
      mountFretboard(target, {snapshot: (): FretboardState => ({marks: [{stringIndex: 2, fret: 2, role: 'third'}]})}, {stylesheet})],
  ] as const;

  it.each(MOUNTS)('%s resolves its document from the host', (_name, mount) => {
    // A foreign document has no `defaultView`, so this also proves nothing here
    // reaches for a window it was not handed.
    const other = document.implementation.createHTMLDocument('elsewhere');
    const target = other.createElement('div');
    other.body.append(target);
    const handle = mount(target);
    expect(handle.element.ownerDocument).toBe(other);
    expect(handle.element.parentElement).toBe(target);
    for (const node of handle.element.querySelectorAll('*')) {
      expect(node.ownerDocument).toBe(other);
    }
    handle.destroy();
  });

  it.each(MOUNTS)('%s still paints its colours with stylesheet:false', (_name, mount) => {
    const target = host();
    const handle = mount(target, false);
    expect(target.querySelector('style')).toBeNull();
    // The box came inline, from the same records the sheet is generated from.
    expect(handle.element.getAttribute('style')).toContain('color');
    // And the tone colour reached a node, as a value rather than a bare token:
    // these surfaces are allowed to be mounted where no token is declared.
    const painted = [handle.element, ...handle.element.querySelectorAll('*')].some((node) => {
      const inline = node.getAttribute('style') ?? '';
      const fill = node.getAttribute('fill') ?? '';
      return `${inline} ${fill}`.includes('--wm-degree-third');
    });
    expect(painted).toBe(true);
    handle.destroy();
    expect(target.children.length).toBe(0);
  });

  it.each(MOUNTS)('%s writes no NaN, at jsdom width zero and with hostile numbers', (_name, mount) => {
    const target = host();
    // Everything here measures zero in jsdom; nothing below may divide by it.
    expect(target.getBoundingClientRect().width).toBe(0);
    const handle = mount(target);
    expect(values(handle.element).filter((value) => value.includes('NaN'))).toEqual([]);
    handle.destroy();
  });

  it('survives a snapshot made entirely of holes', () => {
    const target = host();
    const bad = Number.NaN;
    const keyboard = mountKeyboard(target, {
      snapshot: (): KeyboardState => ({low: bad, high: bad, marks: [{midi: bad}], ghostPitchClasses: [bad]}),
    });
    expect(values(keyboard.element).filter((value) => value.includes('NaN'))).toEqual([]);
    keyboard.destroy();

    const staff = mountStaff(target, {
      snapshot: (): StaffState => ({
        columns: bad,
        activeColumn: bad,
        marks: [{midi: bad, diatonic: 28, column: bad}],
      }),
    });
    expect(values(staff.element).filter((value) => value.includes('NaN'))).toEqual([]);
    staff.destroy();

    const fretboard = mountFretboard(target, {
      snapshot: (): FretboardState => ({
        strings: bad,
        fretCount: bad,
        firstFret: bad,
        muted: [bad],
        inlays: [bad],
        barre: [{fret: bad, fromString: bad, toString: bad}],
        marks: [{stringIndex: 0, fret: bad}, {stringIndex: bad, fret: 2}],
      }),
    });
    expect(values(fretboard.element).filter((value) => value.includes('NaN'))).toEqual([]);
    fretboard.destroy();
  });

  it.each(MOUNTS)('%s hands the host to the mount that claimed it last', (_name, mount) => {
    const target = host();
    const first = mount(target);
    const second = mount(target);
    // The second mount claims the host, then destroys the first — which takes
    // the first's root and its stylesheet with it.
    expect(first.element.parentElement).toBeNull();
    expect(second.element.parentElement).toBe(target);
    expect(target.querySelectorAll('style')).toHaveLength(1);
    first.destroy();
    second.destroy();
    expect(target.children.length).toBe(0);
  });

  it('exports one sheet naming all three roots', () => {
    expect(pitchStyle).toContain('.wui-pitch-keyboard');
    expect(pitchStyle).toContain('.wui-pitch-staff');
    expect(pitchStyle).toContain('.wui-pitch-fretboard');
    // A.2.5: the black key's offset IS its position, not a decoration.
    expect(pitchStyle).toContain('translateX(-50%)');
    expect(pitchStyle).toContain('z-index: 2');
  });

  it('carries the reduced-motion escape a caller with no JavaScript still gets', () => {
    // `resolveMotion` covers a host that opted out of the sheet; this covers a
    // page whose shell never declared `data-motion` and whose surfaces were
    // told nothing. An explicit `motion: "continuous"` does not out-rank the
    // viewer's own setting, so the rule is unconditional.
    expect(pitchStyle).toContain('@media (prefers-reduced-motion: reduce)');
    for (const root of ['.wui-pitch-keyboard', '.wui-pitch-staff', '.wui-pitch-fretboard']) {
      expect(pitchStyle.slice(pitchStyle.indexOf('@media'))).toContain(`${root} *`);
    }
    expect(pitchStyle.slice(pitchStyle.indexOf('@media'))).toContain(
      '--wui-harmony-motion-tone: 0s',
    );
  });

  it('spends the age it publishes instead of leaving it as a promise', () => {
    // `since` was computed on all three surfaces and read by nothing shipped.
    // A hook nobody spends is not a feature.
    for (const rule of [
      '.wui-pitch-keyboard__key[data-active="true"]',
      '.wui-pitch-staff__head',
      '.wui-pitch-fretboard__disc',
    ]) {
      const body = pitchStyle.slice(pitchStyle.indexOf(`:where(${rule}) {`));
      expect(body.slice(0, body.indexOf('}')), rule).toContain('var(--wui-harmony-age, 0)');
    }
  });

  it('keeps the staff time channel when the host takes no stylesheet', () => {
    // `data-when` is INFORMATION — it is what "the next chord is coming" looks
    // like — so unlike a transition it may not go missing with the sheet.
    const handle = mountStaff(
      host(),
      {
        snapshot: (): StaffState => ({
          columns: 4,
          activeColumn: 1,
          marks: [0, 1, 2, 3].map((column) => ({midi: 60, diatonic: 28 + column, column})),
        }),
      },
      {stylesheet: false},
    );
    // A column dims as one: its heads, ledgers and stems together.
    const opacity = [0, 1, 2, 3].map((column) => handle.note(column, 28 + column)!.closest<SVGGElement>('.wui-pitch-staff__chords')!.style.opacity);
    expect(new Set(opacity).size).toBe(4);
    expect(opacity[1]).toBe('1');
    expect([0, 1, 2, 3].map((column) => handle.note(column, 28 + column)!.dataset.when)).toEqual(['past', 'now', 'next', 'far']);
    handle.destroy();
  });

  it('never lets the three docks disagree about a sounding pitch', () => {
    vi.useFakeTimers();
    // One chord, three surfaces, and every mark carrying the pitch it sounds.
    // Without `FretMark.midi` this could not be asserted at all without a test
    // that re-derives a guitar's tuning — which is the kit's job to not know.
    const CHORDS = [
      [
        {midi: 50, diatonic: 22, string: 1, fret: 5},
        {midi: 53, diatonic: 24, string: 1, fret: 8},
        {midi: 57, diatonic: 26, string: 2, fret: 7},
        {midi: 60, diatonic: 28, string: 2, fret: 10},
      ],
      [
        {midi: 55, diatonic: 25, string: 2, fret: 5},
        {midi: 59, diatonic: 27, string: 3, fret: 4},
        {midi: 62, diatonic: 29, string: 3, fret: 7},
        {midi: 65, diatonic: 31, string: 4, fret: 6},
      ],
    ] as const;
    let index = 0;
    const chord = (): (typeof CHORDS)[number] => CHORDS[index]!;

    const keyboard = mountKeyboard(
      host(),
      {
        snapshot: (): KeyboardState => ({
          low: 48,
          high: 72,
          marks: chord().map((tone) => ({midi: tone.midi})),
        }),
      },
      {release: 140},
    );
    const staff = mountStaff(host(), {
      snapshot: (): StaffState => ({marks: chord().map((tone) => ({...tone}))}),
    });
    const fretboard = mountFretboard(
      host(),
      {
        snapshot: (): FretboardState => ({
          strings: 6,
          firstFret: 'auto',
          marks: chord().map((tone) => ({
            midi: tone.midi,
            stringIndex: tone.string,
            fret: tone.fret,
          })),
        }),
      },
      {release: 140},
    );

    const sounding = (root: Element): string[] =>
      [...root.querySelectorAll('[data-midi][data-active="true"]')]
        .map((node) => node.getAttribute('data-midi')!)
        .sort();
    const agree = (): string[] => {
      const answers = [keyboard.element, staff.element, fretboard.element].map(sounding);
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
      return answers[0]!;
    };
    expect(agree()).toEqual(['50', '53', '57', '60']);

    index = 1;
    keyboard.update();
    staff.update();
    fretboard.update();
    // Mid-tail: the two surfaces with a release still hold the old chord's
    // nodes, and both say so with an attribute rather than only with a colour.
    expect(agree()).toEqual(['55', '59', '62', '65']);
    expect(
      [...keyboard.element.querySelectorAll('[data-phase="release"]')].map((node) =>
        node.getAttribute('data-midi'),
      ),
    ).toEqual(['50', '53', '57', '60']);
    expect(fretboard.element.querySelectorAll('[data-phase="release"]')).toHaveLength(4);

    vi.advanceTimersByTime(400);
    expect(agree()).toEqual(['55', '59', '62', '65']);
    keyboard.destroy();
    staff.destroy();
    fretboard.destroy();
  });
});

describe('the mount registry', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('keeps one keyboard per host and destroys the one it replaces', () => {
    const target = host();
    const first = mountKeyboard(target, {snapshot: (): KeyboardState => ({marks: []})});
    const second = mountKeyboard(target, {snapshot: (): KeyboardState => ({marks: []})});
    expect(first.element.parentElement).toBeNull();
    expect(second.element.parentElement).toBe(target);
    second.destroy();
  });

  it('unsubscribes exactly once on destroy', () => {
    const unsubscribe = vi.fn();
    const handle = mountKeyboard(host(), {
      snapshot: (): KeyboardState => ({marks: []}),
      subscribe: () => unsubscribe,
    });
    handle.destroy();
    handle.destroy();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// The properties the OTHER implementation of this module verified, kept.
// ---------------------------------------------------------------------------

describe('properties carried across the merge', () => {
  it('clamps a ladder no instrument can reach instead of allocating for it', () => {
    // `Number.isFinite` catches NaN and Infinity but not a large FINITE number,
    // and a malformed MusicXML <octave> makes one. Every step outside a staff
    // needs a ledger LINE per line between the staff and the note, and
    // `mountStaff` turns each into an SVG <line>: at diatonic 10,000 that is
    // 4,981 nodes, and at 1e7 the worker dies on a 4 GB heap.
    for (const step of [1e4, 1e6, 1e9, -1e9]) {
      const placed = staffPlacement(step);
      expect(placed.ledgers.length, `${step}`).toBeLessThan(64);
      expect(Number.isFinite(placed.y), `${step}`).toBe(true);
    }
    const handle = mountStaff(host(), {
      snapshot: (): StaffState => ({marks: [{midi: 60, diatonic: 1e6, role: 'root'}]}),
    });
    expect(handle.svg.querySelectorAll('line').length).toBeLessThan(64);
    handle.destroy();

    // Everything a real instrument can play is inside the clamp and keeps every
    // ledger it needs: MIDI 0 is C-1 (step -7) and MIDI 127 is G9 (step 67).
    expect(staffPlacement(-7).ledgers.length).toBeGreaterThan(4);
    expect(staffPlacement(67).ledgers.length).toBeGreaterThan(4);
  });

  it('reads `columns` as a floor and never drops the now-column', () => {
    // Read as an override it silently truncates. Six marks in columns 0…5 under
    // `columns: 3` drew three noteheads and threw the rest away — and on a
    // conveyor the column that goes is the one the now-line is standing on.
    const handle = mountStaff(host(), {
      snapshot: (): StaffState => ({
        columns: 3,
        activeColumn: 5,
        marks: [0, 1, 2, 3, 4, 5].map((column) => ({
          midi: 60 + column,
          diatonic: 28 + column,
          column,
          role: 'root' as const,
        })),
      }),
    });
    const heads = handle.svg.querySelectorAll('.wui-pitch-staff__head');
    expect(heads).toHaveLength(6);
    const drawn = [...handle.svg.querySelectorAll('.wui-pitch-staff__note')].map(
      (node) => (node as HTMLElement).dataset.column,
    );
    expect(drawn).toContain('5');
    handle.destroy();
  });

  it('releases a subscription taken out after a re-entrant destroy', () => {
    // `update()` runs the caller's `snapshot()`, which may mount a replacement
    // into this very host and so destroy this handle mid-mount. Subscribing
    // afterwards hands the teardown to a handle whose `destroy()` has already
    // run and now short-circuits — a subscription nobody can release.
    for (const mount of [mountKeyboard, mountStaff, mountFretboard]) {
      const node = host();
      let live = 0;
      let replaced = false;
      const outer = (mount as typeof mountKeyboard)(node, {
        snapshot: () => {
          if (!replaced) {
            replaced = true;
            // The replacement wins the host, which destroys the outer mount.
            (mount as typeof mountKeyboard)(node, {snapshot: () => ({marks: []})});
          }
          return {marks: []};
        },
        subscribe: () => {
          live += 1;
          return () => {
            live -= 1;
          };
        },
      });
      outer.destroy();
      expect(live, mount.name).toBe(0);
      node.remove();
    }
  });

  it('names a role="img" even when the first snapshot throws', () => {
    // An image with no accessible name is the one thing a screen reader can
    // neither read nor skip, and a binding that throws on its very first call
    // used to leave exactly that.
    for (const [mount, fallback] of [
      [mountKeyboard, 'Sounding pitches'],
      [mountStaff, 'Staff'],
      [mountFretboard, 'Fretboard'],
    ] as const) {
      const node = host();
      const handle = (mount as typeof mountKeyboard)(
        node,
        {
          snapshot: () => {
            throw new Error('no reading yet');
          },
        },
        {onError: () => {}},
      );
      expect(handle.element.getAttribute('role'), mount.name).toBe('img');
      expect(handle.element.getAttribute('aria-label'), mount.name).toBe(fallback);
      handle.destroy();
      node.remove();
    }
  });

  it('keeps a raised key at either end of the range on the board', () => {
    // A black key's `left` is the BOUNDARY between the two whites it straddles
    // and a translate of half its width is what centres it there. At the end of
    // the range one of those two whites does not exist, so without a reserved
    // half key the boundary is 0% or 100% and half the key paints outside the
    // widget — which declares no `overflow`, so it really does spill. The
    // reserve is in `pianoKeyLayout` and not in this mount's padding, which is
    // what carries it to `<score-pitch type="keyboard">` and
    // `<score-note-input>` as well.
    for (const [low, high] of [
      [60, 82],
      [61, 84],
      [61, 82],
      [61, 61],
    ]) {
      const node = host();
      const handle = mountKeyboard(node, {
        snapshot: (): KeyboardState => ({low, high, marks: []}),
      });
      const keys = [...handle.board.children] as HTMLElement[];
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        const left = Number.parseFloat(key.style.left);
        const width = Number.parseFloat(key.style.width);
        const from = key.className.includes('--black') ? left - width / 2 : left;
        expect(from, `${low}..${high} paints ${key.dataset.midi} at ${from}`).toBeGreaterThanOrEqual(
          -0.01,
        );
        expect(from + width, `${low}..${high}`).toBeLessThanOrEqual(100.01);
      }
      // And the compensation is applied ONCE: a padding on the root on top of
      // the layout's own reserve insets a black-ended board twice.
      expect(handle.element.style.paddingLeft).toBe('');
      expect(handle.element.style.paddingRight).toBe('');
      handle.destroy();
      node.remove();
    }
  });

  it('draws the whole board when the two ends arrive the wrong way round', () => {
    // `pianoKeyLayout` orders a reversed range low to high; a mount that clamped
    // `high` against `low` first collapsed it onto a single key.
    const handle = mountKeyboard(host(), {
      snapshot: (): KeyboardState => ({low: 84, high: 48, marks: []}),
    });
    expect(handle.board.childElementCount).toBe(37);
    expect(handle.key(60)).toBeDefined();
    expect(handle.key(84)).toBeDefined();
    handle.destroy();
  });

  it('draws an OPEN string as a ring and a stopped one as a disc', () => {
    // The distinction every chord chart in print makes, and the first thing a
    // player reads off one: which strings the left hand is not on.
    const handle = mountFretboard(host(), {
      snapshot: (): FretboardState => ({
        strings: 6,
        marks: [
          {stringIndex: 0, fret: 0, role: 'root'},
          {stringIndex: 1, fret: 3, role: 'third'},
        ],
      }),
    });
    const open = handle.dot(0, 0)!.querySelector('circle')!;
    const stopped = handle.dot(1, 3)!.querySelector('circle')!;
    expect(open.getAttribute('fill')).toBe('none');
    expect(open.getAttribute('stroke')).not.toBeNull();
    expect(stopped.getAttribute('fill')).not.toBe('none');
    expect(stopped.getAttribute('stroke')).toBeNull();
    handle.destroy();
  });

  it('prints the tuning beside the strings, not only into the sentence', () => {
    // `stringLabels` used to reach the accessible name and nowhere else, so a
    // sighted reader had no way to tell a drop-D diagram from a standard one.
    const handle = mountFretboard(host(), {
      snapshot: (): FretboardState => ({
        strings: 6,
        stringLabels: ['E', 'A', 'D', 'G', 'B', 'E'],
        marks: [{stringIndex: 1, fret: 3, role: 'root'}],
      }),
    });
    const printed = [...handle.svg.querySelectorAll('.wui-pitch-fretboard__label')].map(
      (node) => node.textContent,
    );
    expect(printed).toEqual(['E', 'A', 'D', 'G', 'B', 'E']);
    // They ride in the FIXED gutter and not in the sliding reel, so they stay
    // put as the window walks up the neck.
    for (const node of handle.svg.querySelectorAll('.wui-pitch-fretboard__label')) {
      expect(node.closest('.wui-pitch-fretboard__reel')).toBeNull();
    }
    handle.destroy();
  });

  it('refuses to draw a mark the window cannot hold', () => {
    // Not drawn small — drawn OFF the neck: a mark at fret 99 in a five-fret
    // window emitted `cx="1576"` into a 122-unit viewBox. The clip hid it, and
    // it still counted itself into the chord the sentence named.
    const handle = mountFretboard(host(), {
      snapshot: (): FretboardState => ({
        strings: 6,
        firstFret: 5,
        fretCount: 5,
        marks: [
          {stringIndex: 0, fret: 99, role: 'root', label: 'C4'},
          {stringIndex: 1, fret: 6, role: 'third', label: 'E4'},
        ],
      }),
    });
    expect(handle.dot(0, 99)).toBeUndefined();
    expect(handle.dot(1, 6)).toBeDefined();
    expect(handle.element.getAttribute('aria-label')).not.toContain('C4');
    expect(handle.element.getAttribute('aria-label')).toContain('E4');
    handle.destroy();
  });

  it('spends the weight it declares, on all three surfaces', () => {
    // A field the type declares and nothing reads is a promise the surface does
    // not keep — the same objection the module header raises about `since`.
    const keyboard = mountKeyboard(host(), {
      snapshot: (): KeyboardState => ({marks: [{midi: 60, role: 'root', weight: 0.4}]}),
    });
    expect(keyboard.key(60)!.style.getPropertyValue('--wui-pitch-weight')).toBe('0.4');
    keyboard.destroy();

    const staff = mountStaff(host(), {
      snapshot: (): StaffState => ({marks: [{midi: 60, diatonic: 28, role: 'root', weight: 0.4}]}),
    });
    const note = staff.svg.querySelector('.wui-pitch-staff__note') as SVGGElement;
    expect(note.style.getPropertyValue('--wui-pitch-weight')).toBe('0.4');
    staff.destroy();

    const fretboard = mountFretboard(host(), {
      snapshot: (): FretboardState => ({
        strings: 6,
        marks: [{stringIndex: 1, fret: 3, role: 'root', weight: 0.4}],
      }),
    });
    expect(fretboard.dot(1, 3)!.style.getPropertyValue('--wui-pitch-weight')).toBe('0.4');
    fretboard.destroy();

    // Full weight writes nothing at all, so the default stays the age fade the
    // expression used to be on its own.
    const plain = mountKeyboard(host(), {
      snapshot: (): KeyboardState => ({marks: [{midi: 60, role: 'root'}]}),
    });
    expect(plain.key(60)!.style.getPropertyValue('--wui-pitch-weight')).toBe('');
    expect(pitchStyle).toContain('--wui-pitch-weight');
    plain.destroy();
  });

  it('declares its own token layer, and the two dials a caller can move', () => {
    // These mount into a workbench dock that carries the tokens, and equally
    // into a bare <div> that does not. A surface whose colours depend on who its
    // parent happens to be is not a surface a caller can drop anywhere.
    expect(pitchStyle).toContain('--wui-harmony-ink');
    expect(pitchStyle).toContain('[data-density="compact"]');
    expect(pitchStyle).toContain('[data-scheme="dark"]');

    const handle = mountKeyboard(
      host(),
      {snapshot: (): KeyboardState => ({marks: []})},
      {density: 'compact', scheme: 'dark', stylesheet: false},
    );
    expect(handle.element.dataset.density).toBe('compact');
    expect(handle.element.dataset.scheme).toBe('dark');
    // With no sheet installed the same declarations are on the node itself.
    expect(handle.element.style.getPropertyValue('--wui-harmony-ink')).not.toBe('');
    handle.destroy();
  });
});


describe('mountStaff container width', () => {
  it.each([true, false])('extends staff lines while preserving note spacing and cleans up observation (stylesheet=%s)', (stylesheet) => {
    let resize = (_width: number, _height: number): void => {};
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {
        resize = (width, height) => callback([{contentRect: {width, height}} as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      observe = observe;
      disconnect = disconnect;
    });
    const handle = mountStaff(host(), {
      snapshot: () => ({marks: [{midi: 60, diatonic: 28, column: 0, label: 'C4'}]}),
    }, {stylesheet});
    expect(observe.mock.calls.some(([node]) => node === handle.svg)).toBe(true);
    expect(observe.mock.calls.some(([node]) => node === handle.element)).toBe(true);
    expect(getComputedStyle(handle.svg).width).toBe('100%');
    const note = handle.note(0, 28)!;
    const shape = note.innerHTML;
    const initialBox = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
    const lineEnd = () => extent(handle.svg.querySelector('.wui-pitch-staff__line')!).x1;
    const height = initialBox[3]! * 4.5;
    // A frame twice the drawing's width: the lines run across it, the note stays where it was engraved.
    resize(initialBox[2]! * 2 * 4.5, height);
    const wide = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
    expect(wide[2]).toBeCloseTo(initialBox[2]! * 2);
    expect(lineEnd()).toBeCloseTo(wide[0]! + wide[2]! - 4);
    expect(handle.note(0, 28)).toBe(note);
    expect(note.innerHTML).toBe(shape);
    // A frame narrower than the drawing keeps the drawing's own width.
    resize(initialBox[2]! * 0.5 * 4.5, height);
    const narrow = handle.svg.getAttribute('viewBox')!.split(' ').map(Number);
    expect(narrow[2]).toBeCloseTo(initialBox[2]!);
    expect(handle.note(0, 28)).toBe(note);
    expect(note.innerHTML).toBe(shape);
    handle.destroy();
    expect(disconnect).toHaveBeenCalledTimes(2);
    resize(720, height);
    expect(handle.svg.getAttribute('viewBox')!.split(' ').map(Number)).toEqual(narrow);
  });
});


describe('readable pitch viewports', () => {
  it.each([true, false])('keeps a wide keyboard intact and follows arrivals without taking back manual scroll (stylesheet=%s)', (stylesheet) => {
    // Geometry is read at the next frame, never straight after the update's
    // per-key style writes; frames here are function calls.
    let due: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => due.push(callback));
    const frame = (): void => { const run = due; due = []; for (const callback of run) callback(0); };
    let state: KeyboardState = {low: 36, high: 84, marks: []};
    const handle = mountKeyboard(host(), {snapshot: () => state}, {stylesheet, follow: 'active', density: 'compact', scheme: 'dark'});
    const root = handle.element;
    Object.defineProperties(root, {clientWidth: {value: 240, configurable: true}, scrollWidth: {value: 1160, configurable: true}});
    const offsetLeft = vi.fn(() => 560);
    Object.defineProperties(handle.key(60)!, {offsetLeft: {get: offsetLeft}, offsetWidth: {value: 40}});
    expect(handle.board.children).toHaveLength(49);
    expect(root.style.getPropertyValue('--wui-pitch-keyboard-width')).toContain('29');
    expect(getComputedStyle(root).overflowX).toBe('auto');
    expect((root.querySelector('.wui-pitch-keyboard__ruler') as HTMLElement).hidden).toBe(true);
    state = {...state, marks: [{midi: 60, label: 'A caller supplied long pitch name'}]};
    handle.update();
    expect(offsetLeft).not.toHaveBeenCalled();
    expect(root.scrollLeft).toBe(0);
    handle.update();
    frame();
    expect(root.scrollLeft).toBe(460);
    expect(root.tabIndex).toBe(0);
    const label = handle.key(60)!.querySelector('.wui-pitch-keyboard__label') as HTMLElement;
    expect(getComputedStyle(label).overflow).toBe('hidden');
    expect(label.title).toBe('A caller supplied long pitch name');
    expect(root.getAttribute('aria-label')).toContain(label.title);
    root.scrollLeft = 0;
    handle.update();
    frame();
    expect(root.scrollLeft).toBe(0);
    state = {...state, marks: []};
    handle.update();
    frame();
    expect(root.scrollLeft).toBe(0);
    Object.defineProperty(root, 'clientWidth', {value: 1200});
    handle.update();
    frame();
    expect(root.hasAttribute('tabindex')).toBe(false);
    handle.update();
    handle.destroy();
    frame();
  });

  it('reveals a held arrival after hidden content becomes measurable and releases its observer', () => {
    let resized = (): void => {};
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {resized = () => callback([], this as unknown as ResizeObserver);}
      observe = vi.fn();
      disconnect = disconnect;
    });
    const handle = mountKeyboard(host(), {snapshot: () => ({marks: [{midi: 60, label: 'C4'}]})}, {follow: 'active'});
    Object.defineProperties(handle.element, {clientWidth: {value: 240}, scrollWidth: {value: 1000}});
    Object.defineProperties(handle.key(60)!, {offsetLeft: {value: 560}, offsetWidth: {value: 40}});
    resized();
    expect(handle.element.scrollLeft).toBe(460);
    handle.element.scrollLeft = 0;
    resized();
    expect(handle.element.scrollLeft).toBe(0);
    handle.destroy();
    expect(disconnect).toHaveBeenCalledOnce();
    resized();
    expect(handle.element.scrollLeft).toBe(0);
  });

  it('does not follow an arrival without the explicit follow option', () => {
    let state: KeyboardState = {marks: []};
    const handle = mountKeyboard(host(), {snapshot: () => state});
    Object.defineProperties(handle.element, {clientWidth: {value: 240}, scrollWidth: {value: 1000}});
    Object.defineProperties(handle.key(60)!, {offsetLeft: {value: 560}, offsetWidth: {value: 40}});
    state = {marks: [{midi: 60, label: 'C4'}]};
    handle.update();
    expect(handle.element.scrollLeft).toBe(0);
    handle.destroy();
  });

  it.each([true, false])('expands fret spacing while preserving dots, open markers, and string labels (stylesheet=%s)', (stylesheet) => {
    let resize = (_width: number, _height: number): void => {};
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {
        resize = (width, height) => callback([{contentRect: {width, height}} as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      observe = vi.fn();
      disconnect = disconnect;
    });
    const state: FretboardState = {strings: 6, firstFret: 0, fretCount: 12, stringLabels: ['C#-1', 'A2', 'D3', 'G3', 'B3', 'E4'], marks: [
      {stringIndex: 0, fret: 0, mark: 'C#', label: 'C#-1'},
      {stringIndex: 1, fret: 3, mark: 'C', label: 'C3'},
    ]};
    const handle = mountFretboard(host(), {snapshot: () => state}, {stylesheet, density: 'compact', scheme: 'dark'});
    const dot = handle.dot(1, 3)!;
    const disc = dot.firstElementChild!;
    const open = handle.dot(0, 0)!.firstElementChild!;
    const cx = Number(disc.getAttribute('cx'));
    const radius = disc.getAttribute('r');
    const markSize = dot.lastElementChild!.getAttribute('font-size');
    const openX = open.getAttribute('cx');
    const label = handle.svg.querySelector('.wui-pitch-fretboard__label')!;
    const labelX = label.getAttribute('x');
    expect(label.getAttribute('text-anchor')).toBe('end');
    expect(handle.svg.style.minWidth).toContain('--wui-pitch-fretboard-unit');
    expect(handle.svg.style.height).toContain('--wui-pitch-fretboard-unit');
    const height = 86.4 * 2.2;
    resize(720, height);
    expect(handle.dot(1, 3) === dot).toBe(true);
    expect(Number(disc.getAttribute('cx'))).toBeGreaterThan(cx);
    expect(disc.getAttribute('r')).toBe(radius);
    expect(dot.lastElementChild!.getAttribute('font-size')).toBe(markSize);
    expect(open.getAttribute('cx')).toBe(openX);
    expect(handle.svg.querySelector('.wui-pitch-fretboard__label')!.getAttribute('x')).toBe(labelX);
    expect(Number(handle.svg.getAttribute('viewBox')!.split(' ')[2]) * 2.2).toBeCloseTo(720, 1);
    resize(240, height);
    expect(Number(disc.getAttribute('cx'))).toBe(cx);
    const finalBox = handle.svg.getAttribute('viewBox');
    handle.destroy();
    expect(disconnect).toHaveBeenCalledTimes(2);
    resize(720, height);
    expect(handle.svg.getAttribute('viewBox')).toBe(finalBox);
  });

  it('reserves a first-column accidental gutter for a dense held chord', () => {
    const handle = mountStaff(host(), {snapshot: () => ({
      marks: Array.from({length: 12}, (_, index) => ({midi: 49 + index * 2, diatonic: 21 + index, accidental: 'sharp' as const})),
      clefs: {upper: 'treble'},
    })});
    const clefEnd = Math.max(...[...handle.svg.querySelectorAll('.wui-pitch-staff__clef path')].map((node) => extent(node).x1));
    const signs = [...handle.svg.querySelectorAll('.wui-pitch-staff__accidental')].map((node) => extent(node).x0);
    expect(signs).toHaveLength(12);
    // Every sign stands clear of the clef, inside the frame.
    expect(Math.min(...signs)).toBeGreaterThan(clefEnd);
    expect(handle.svg.style.minWidth).toContain('--wui-harmony-staff-space');
    handle.destroy();
  });
});

describe('pitch surface frame', () => {
  it('draws the one outer component frame in the line colour on every surface root', () => {
    for (const root of ['.wui-pitch-keyboard', '.wui-pitch-staff', '.wui-pitch-fretboard']) {
      const rule = ruleBodies(pitchStyle, root).find((body) => body.includes('surface-border'));
      expect(rule, root).toBeDefined();
      expect(rule, root).toContain('border: var(--wm-pitch-surface-border, var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border');
    }
  });
});


describe('mountStaff written values (DEC-139)', () => {
  type Mark = Parameters<typeof mountStaff>[1] extends {snapshot(): infer S} ? S extends {marks: readonly (infer M)[]} ? M : never : never;
  const staff = (marks: readonly Mark[], options: Parameters<typeof mountStaff>[2] = {}, system: 'grand' | 'treble' | 'bass' = 'treble') => {
    let state = {marks, system};
    let notify = () => {};
    const handle = mountStaff(host(), {snapshot: () => state, subscribe: (next) => { notify = next; return () => {}; }}, options);
    return {handle, set(next: readonly Mark[]) { state = {marks: next, system}; notify(); }};
  };
  const stems = (handle: ReturnType<typeof mountStaff>) => [...handle.svg.querySelectorAll<SVGGElement>('[part~="staff-stem"]')];
  const line = (stem: SVGGElement) => stem.querySelector('[part~="staff-stem-line"]')!;

  it('engraves a whole and a half note with their own heads, and a whole note without a stem', () => {
    const {handle} = staff([{midi: 64, diatonic: 30, value: 'half', column: 0}, {midi: 67, diatonic: 32, value: 'whole', column: 1}, {midi: 71, diatonic: 34, value: 'quarter', column: 2}]);
    const head = (column: number, step: number) => handle.note(column, step)!.querySelector('[part~="staff-head"]')!;
    const half = head(0, 30);
    const whole = head(1, 32);
    const quarter = head(2, 34);
    expect([handle.note(0, 30)!.dataset.value, handle.note(1, 32)!.dataset.value]).toEqual(['half', 'whole']);
    // Bravura's three heads: hollow ones are outlines with a hole, the whole note wider than the others.
    const width = (node: Element) => extent(node).x1 - extent(node).x0;
    expect(new Set([half, whole, quarter].map((node) => (node.getAttribute('d') ?? '').replace(/-?[\d.]+/g, ''))).size).toBeGreaterThan(1);
    expect(width(whole)).toBeGreaterThan(width(half));
    // A half note has a stem, a whole note none.
    expect(stems(handle).filter((stem) => stem.closest('[data-column]')?.getAttribute('data-column') !== '2')).toHaveLength(1);
    handle.destroy();
  });

  it('stems a chord away from the side of the staff it reaches farther into, with a flag for each value past a quarter', () => {
    const {handle} = staff([
      {midi: 64, diatonic: 30, value: 'eighth', column: 0},
      {midi: 74, diatonic: 36, value: 'sixteenth', column: 1},
      {midi: 71, diatonic: 34, value: 'quarter', column: 2},
    ]);
    const [low, high, middle] = stems(handle);
    expect([low!.dataset.direction, high!.dataset.direction, middle!.dataset.direction]).toEqual(['up', 'down', 'down']);
    // One Bravura flag glyph for its value, counting the flags it stands for.
    expect([low, high, middle].map((stem) => [stem!.querySelectorAll('[part~="staff-flag"]').length, stem!.dataset.flags])).toEqual([[1, '1'], [1, '2'], [0, '0']]);
    // Up from E4 the stem runs from the head three and a half spaces up; down from D5 it runs down.
    const run = (stem: SVGGElement) => (line(stem).getAttribute('d')!.match(/-?[\d.]+/g) ?? []).map(Number);
    const [, upFrom, , upTo] = run(low!);
    const [, downFrom, , downTo] = run(high!);
    expect(upTo!).toBeLessThan(upFrom!);
    expect(downTo!).toBeGreaterThan(downFrom!);
    expect(Math.abs(upTo! - upFrom!)).toBeGreaterThanOrEqual(30);
    handle.destroy();
  });

  it('puts a dot in a space, moving it up from a head on a line', () => {
    const {handle} = staff([{midi: 64, diatonic: 30, value: 'quarter', dots: 2, column: 0}, {midi: 65, diatonic: 31, value: 'quarter', dots: 1, column: 1}]);
    const onLine = [...handle.note(0, 30)!.querySelectorAll('[part~="staff-dot"]')].map(extent);
    const inSpace = [...handle.note(1, 31)!.querySelectorAll('[part~="staff-dot"]')].map(extent);
    expect(onLine).toHaveLength(2);
    expect(inSpace).toHaveLength(1);
    // E4 is the treble's bottom line (y 40): its dots sit in the space above (y 35); F4 is in that space already.
    expect((onLine[0]!.y0 + onLine[0]!.y1) / 2).toBeCloseTo(35, 0);
    expect(onLine[1]!.x0).toBeGreaterThan(onLine[0]!.x0);
    expect((inSpace[0]!.y0 + inSpace[0]!.y1) / 2).toBeCloseTo(35, 0);
    handle.destroy();
  });

  it('stems two voices on one staff apart, and moves the lower head of a second left of a stem going down', () => {
    const {handle} = staff([
      {midi: 72, diatonic: 35, value: 'quarter', voice: 0, column: 0},
      {midi: 64, diatonic: 30, value: 'quarter', voice: 1, column: 0},
      {midi: 77, diatonic: 38, value: 'quarter', column: 1},
      {midi: 76, diatonic: 37, value: 'quarter', column: 1},
    ]);
    // Column 0's two stems come first, column 1's after them.
    const all = stems(handle);
    const byVoice = (voice: string) => all.slice(0, 2).find((stem) => stem.dataset.voice === voice)!;
    expect([all.length, byVoice('0').dataset.direction, byVoice('1').dataset.direction, all[2]!.dataset.direction]).toEqual([3, 'up', 'down', 'down']);
    const x = (step: number) => extent(handle.note(1, step)!.querySelector('[part~="staff-head"]')!).x0;
    expect(x(37)).toBeLessThan(x(38));
    handle.destroy();
  });

  it('draws no stem for a mark without a value, and lets a stem go when the values do', () => {
    const {handle, set} = staff([{midi: 64, diatonic: 30, value: 'quarter', column: 0}]);
    expect(stems(handle)).toHaveLength(1);
    set([{midi: 64, diatonic: 30, column: 0}]);
    expect(stems(handle)).toHaveLength(0);
    expect(handle.note(0, 30)!.querySelector('[part~="staff-head"]')!.getAttribute('fill')).not.toBe('none');
    handle.destroy();
  });

  it('fits to its content, centred, when asked', () => {
    const {handle} = staff([{midi: 64, diatonic: 30, value: 'quarter', column: 0}], {fit: 'content'});
    expect(handle.element.dataset.fit).toBe('content');
    expect(handle.svg.style.width).toMatch(/^calc\(/);
    expect(handle.svg.style.marginInline).toBe('auto');
    handle.destroy();
    const wide = staff([{midi: 64, diatonic: 30, column: 0}]);
    expect([wide.handle.element.dataset.fit, wide.handle.svg.style.width]).toEqual([undefined, '']);
    wide.handle.destroy();
  });
});
