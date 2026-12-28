// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {authored} from '../../../test/style-contract';
import {
  harmonyPresenterStyle,
  mountChipStrip,
  mountNameplate,
  mountWheel,
  type NameplateState,
  type WheelState,
} from '../src/harmony';

/**
 * The three read-outs that do not run a clock, and the sheet all four share.
 *
 * jsdom has no `Element.prototype.animate` at all, which is why the nameplate
 * feature-detects it: the pop is the one thing here that cannot be expressed as
 * a declaration, and a read-out that threw on its first chord in a test
 * environment would be a read-out nobody could test. The cases below run it
 * both ways — installed, and absent.
 */

function host(): HTMLElement {
  const node = document.createElement('div');
  document.body.append(node);
  return node;
}

/** Install a WAAPI the environment does not have, and count what it is asked. */
function installAnimate(): ReturnType<typeof vi.fn> {
  const animate = vi.fn(() => ({cancel: vi.fn()}));
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: animate,
  });
  return animate;
}

afterEach(() => {
  document.body.replaceChildren();
  delete (HTMLElement.prototype as {animate?: unknown}).animate;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------

describe('the shared harmony stylesheet', () => {
  it('carries all four roots and the reduced-motion escape', () => {
    for (const root of [
      '.wui-harmony-flow',
      '.wui-harmony-nameplate',
      '.wui-harmony-chip',
      '.wui-harmony-wheel',
    ]) {
      expect(harmonyPresenterStyle).toContain(`:where(${root}) {`);
      expect(harmonyPresenterStyle).toContain(`:where(${root}), :where(${root} *)`);
    }
    expect(harmonyPresenterStyle).toContain('@media (prefers-reduced-motion: reduce)');
    // None of the four names a docs class: `check-docs` harvests every `wui-`
    // token out of this package, comments included, and 43 of them are taken.
    expect(harmonyPresenterStyle).not.toContain('.wui-chip ');
    expect(harmonyPresenterStyle).not.toContain('.wui-track ');
    expect(harmonyPresenterStyle).not.toContain('.wui-readout ');
  });
});

describe('the harmony read-outs stand alone', () => {
  it('draw the frame every object draws: the shared hairline and inset, unless a host takes the paint', () => {
    for (const root of ['.wui-harmony-flow', '.wui-harmony-nameplate', '.wui-harmony-chip', '.wui-harmony-wheel']) {
      const rule = harmonyPresenterStyle.slice(harmonyPresenterStyle.indexOf(`:where(${root}) {`));
      const body = rule.slice(0, rule.indexOf('}'));
      expect(body, root).toContain('border: var(--wm-harmony-surface-border, var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))))');
      expect(body, root).toContain('padding: var(--wm-harmony-surface-padding, var(--wm-component-padding, .6rem))');
    }
  });
});

describe('mountNameplate', () => {
  const chord = (symbol: string, key?: string): NameplateState['primary'] => ({symbol, key});

  it('keeps the primary symbol’s node for life, because a live region needs it', () => {
    let state: NameplateState = {primary: chord('Am7')};
    let notify = (): void => {};
    const handle = mountNameplate(host(), {
      snapshot: () => state,
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
    });
    const symbol = handle.symbol;
    expect(symbol.textContent).toBe('Am7');
    state = {primary: chord('D7')};
    notify();
    // A replaced node inside `aria-live` is a change the reader never hears.
    expect(handle.symbol).toBe(symbol);
    expect(symbol.textContent).toBe('D7');
    expect(symbol.parentElement?.getAttribute('aria-live')).toBe('polite');
    expect(symbol.parentElement?.getAttribute('aria-atomic')).toBe('true');
    handle.destroy();
  });

  it('pops on a change the caller never announced twice', () => {
    const animate = installAnimate();
    let state: NameplateState = {primary: chord('C', 'one')};
    let notify = (): void => {};
    const handle = mountNameplate(host(), {
      snapshot: () => state,
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
    });
    expect(animate).toHaveBeenCalledTimes(1);

    // The same spelling, a different event — the identity is what pops, so a
    // chord struck twice reads as twice.
    state = {primary: chord('C', 'two')};
    notify();
    expect(animate).toHaveBeenCalledTimes(2);

    // The same identity: nothing to announce, nothing to pop.
    notify();
    expect(animate).toHaveBeenCalledTimes(2);

    // Opacity only. The symbol is the one line the reader is actually reading,
    // and a word that jumps or scales while being read cannot be read.
    const frames = animate.mock.calls[0]?.[0] as Record<string, unknown>[];
    expect(frames.every((frame) => Object.keys(frame).join() === 'opacity')).toBe(true);
    handle.destroy();
  });

  it('pops for 180 ms, or for the `popDuration` it is given', () => {
    const animate = installAnimate();
    for (const popDuration of [undefined, 60]) {
      const handle = mountNameplate(host(), {snapshot: () => ({primary: chord('C')})}, {popDuration});
      expect((animate.mock.lastCall?.[1] as {duration: number}).duration).toBe(popDuration ?? 180);
      handle.destroy();
    }
    // The Web Animations API takes a number and cannot take a `var()`: no token names it.
    expect(harmonyPresenterStyle).not.toContain('motion-pop');
  });

  it('does not pop, and does not throw, where there is no WAAPI', () => {
    // jsdom's own state, and the first environment the SSR tripwire reaches.
    expect((HTMLElement.prototype as {animate?: unknown}).animate).toBeUndefined();
    const handle = mountNameplate(host(), {snapshot: () => ({primary: chord('C')})});
    expect(() => handle.pop()).not.toThrow();
    expect(handle.symbol.textContent).toBe('C');
    handle.destroy();
  });

  it('spends no pop at all under reduced motion', () => {
    const animate = installAnimate();
    const handle = mountNameplate(
      host(),
      {snapshot: () => ({primary: chord('C')})},
      {motion: 'stepped'},
    );
    expect(animate).not.toHaveBeenCalled();
    expect(handle.element.dataset.motion).toBe('stepped');
    handle.destroy();
  });

  it('keeps the history and the ghost OUT of the live region', () => {
    const handle = mountNameplate(host(), {
      snapshot: () => ({
        primary: chord('Am7'),
        next: {symbol: 'D7'},
        history: ['C', 'Am7'],
      }),
    });
    const live = handle.element.querySelector('.wui-harmony-nameplate__live')!;
    const history = handle.element.querySelector('.wui-harmony-nameplate__history')!;
    const next = handle.element.querySelector('.wui-harmony-nameplate__next')!;
    // A history inside the live region reads every chord twice: once as the
    // nameplate, once as its own echo.
    expect(live.contains(history)).toBe(false);
    expect(live.contains(next)).toBe(false);
    expect(history.getAttribute('aria-hidden')).toBe('true');
    expect(next.getAttribute('aria-hidden')).toBe('true');
    expect(next.textContent).toBe('D7');
    handle.destroy();
  });

  it('announces the spoken form once, not the symbol and its expansion', () => {
    const handle = mountNameplate(host(), {
      snapshot: () => ({primary: {symbol: 'Cmaj7', full: 'C major seventh'}}),
    });
    expect(handle.symbol.getAttribute('aria-hidden')).toBe('true');
    expect(handle.element.querySelector('.wui-harmony-nameplate__full')?.textContent).toBe(
      'C major seventh',
    );
    handle.destroy();
  });

  it('makes an alternate a button only when pressing it does something', () => {
    const plain = mountNameplate(host(), {
      snapshot: () => ({primary: chord('Am7'), alternates: [{symbol: 'C6', note: 'inversion'}]}),
    });
    // No focusable node with nothing behind it: that is a trap, not an
    // affordance.
    expect(plain.element.querySelectorAll('button')).toHaveLength(0);
    expect(plain.element.querySelector('.wui-harmony-nameplate__alternates')?.textContent).toBe(
      'C6 (inversion)',
    );
    plain.destroy();

    const selectAlternate = vi.fn();
    const live = mountNameplate(host(), {
      snapshot: () => ({primary: chord('Am7'), alternates: [{symbol: 'C6'}]}),
      selectAlternate,
    });
    const button = live.element.querySelector('button')!;
    button.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    expect(selectAlternate).toHaveBeenCalledWith(0, {symbol: 'C6'});
    live.destroy();
  });

  it('exposes and refreshes an opted-in alternate pressed state', () => {
    let pressed = false;
    const handle = mountNameplate(host(), {
      snapshot: () => ({alternates: [{symbol: 'C major', pressed}]}),
      selectAlternate: vi.fn(),
    });
    expect(handle.element.querySelector('button')?.getAttribute('aria-pressed')).toBe('false');
    pressed = true;
    handle.update();
    expect(handle.element.querySelector('button')?.getAttribute('aria-pressed')).toBe('true');
    handle.destroy();
  });

  it('does not take a reader’s focus away every time the chord changes', () => {
    // `replaceChildren` destroys and re-creates every alternate `<button>`, and
    // a chord change is exactly the moment a reader is deciding between those
    // readings. Focus went to `<body>` on any `update()` at all — including one
    // whose snapshot was byte-identical.
    let symbol = 'Am7';
    let notify = (): void => {};
    const handle = mountNameplate(host(), {
      snapshot: () => ({
        primary: chord(symbol),
        alternates: [{symbol: 'C6', note: 'inversion'}],
        history: ['F', 'G'],
      }),
      selectAlternate: vi.fn(),
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
    });
    const button = handle.element.querySelector('button')!;
    button.focus();
    notify();
    expect(handle.element.querySelector('button')).toBe(button);
    expect(document.activeElement).toBe(button);
    // The chord underneath it changes; the list of readings did not, so neither
    // does the node the reader is standing on.
    symbol = 'C6';
    notify();
    expect(handle.element.querySelector('button')).toBe(button);
    expect(handle.symbol.textContent).toBe('C6');
    handle.destroy();
  });

  it('writes the approach as one custom property, not a sheet of styles', () => {
    let approach = 0.2;
    const handle = mountNameplate(host(), {
      snapshot: () => ({primary: chord('Am7'), next: {symbol: 'D7'}}),
      approach: () => approach,
    });
    handle.tick();
    expect(handle.element.style.getPropertyValue('--wui-harmony-approach')).toBe('0.2');
    approach = 1.4;
    handle.tick();
    // Clamped, because a ghost at 140% opacity is a ghost nobody designed.
    expect(handle.element.style.getPropertyValue('--wui-harmony-approach')).toBe('1');
    handle.destroy();
  });
});

describe('mountChipStrip', () => {
  it('gives every chip one size, whatever it says, and writes its meter over it (DEC-180)', () => {
    let name = 'C';
    const handle = mountChipStrip(host(), {
      snapshot: () => ({items: [
        {id: 'a', start: 0, end: 1, primary: name, secondary: name, meter: 0.5},
        {id: 'b', start: 1, end: 2, primary: 'E', trailing: '2', meter: 0.5},
      ]}),
    });
    const chip = handle.item('a')!;
    const layout = () => {
      const list = getComputedStyle(handle.list), box = getComputedStyle(chip);
      return [list.display, list.gridTemplateColumns, list.gridAutoRows, box.minWidth, chip.style.width];
    };
    const before = layout();
    // Shares of the strip, as many as fit: no column is sized by what is in it.
    expect(before[1]).toMatch(/^repeat\(auto-fill, minmax\(min\(100%, var\(--wm-harmony-chip-width, 5rem\)\), 1fr\)\)$/);
    expect(before.slice(2)).toEqual(['1fr', '0px', '']);
    name = 'F♯ minor seventh flat five over C';
    handle.update();
    expect(layout()).toEqual(before);
    for (const part of ['primary', 'secondary']) {
      const text = getComputedStyle(chip.querySelector(`.wui-harmony-chip__${part}`)!);
      expect([text.overflow, text.textOverflow, text.whiteSpace, text.minWidth]).toEqual(['hidden', 'ellipsis', 'nowrap', '0px']);
    }
    expect(getComputedStyle(chip.querySelector('.wui-harmony-chip__meter')!).position).toBe('absolute');
    handle.destroy();
  });

  it('is a list, not a performance: no frame loop, and an `ol` of `li`', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const handle = mountChipStrip(host(), {
      snapshot: () => ({
        layout: 'stack',
        items: [
          {id: 'c', start: 0, end: 4, primary: 'C major', meter: 0.9, meterGhost: 0.6},
          {id: 'a', start: 0, end: 4, primary: 'A minor', meter: 0.4},
        ],
      }),
    });
    expect(raf).not.toHaveBeenCalled();
    expect(handle.list.tagName).toBe('OL');
    expect([...handle.list.children].map((node) => node.tagName)).toEqual(['LI', 'LI']);
    expect(handle.list.dataset.layout).toBe('stack');
    handle.destroy();
  });

  it('draws the whole-piece answer behind the part that has been heard', () => {
    const handle = mountChipStrip(host(), {
      snapshot: () => ({items: [{id: 'c', start: 0, end: 4, primary: 'C', meter: 0.25, meterGhost: 0.75}]}),
    });
    const chip = handle.item('c')!;
    // One row of DOM carrying two tracks: they are two readings of ONE
    // quantity, and two rows would invite a comparison of the wrong pair.
    expect(chip.querySelector<HTMLElement>('.wui-harmony-chip__ghost')?.style.width).toBe('75%');
    expect(chip.querySelector<HTMLElement>('.wui-harmony-chip__fill')?.style.width).toBe('25%');
    handle.destroy();
  });

  it('says what is missing rather than rendering nothing', () => {
    const handle = mountChipStrip(host(), {
      snapshot: () => ({items: [], emptyLabel: 'No key yet.'}),
    });
    const empty = handle.element.querySelector('.wui-harmony-chip__empty');
    expect(empty?.textContent).toBe('No key yet.');
    expect(empty?.getAttribute('aria-live')).toBe('polite');
    handle.destroy();
  });
});

describe('mountWheel', () => {
  const KEYS = ['C', 'G', 'D', 'A', 'E', 'B', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F'];

  function circle(overrides: Partial<WheelState> = {}): WheelState {
    return {
      outer: KEYS.map((label, at) => ({id: label, label, weight: at === 0 ? 1 : 0.1})),
      ...overrides,
    };
  }

  function rotation(node: Element): number {
    return Number.parseFloat(
      /rotate\((-?[\d.]+)deg\)/.exec((node as HTMLElement).style.transform)?.[1] ?? 'NaN',
    );
  }

  it('turns the SHORT way from the last segment to the first', () => {
    // 'F' is the twelfth segment and 'C' the first — the wrap the arithmetic
    // exists for.
    let state = circle({needle: {at: 'F'}});
    let notify = (): void => {};
    const handle = mountWheel(host(), {
      snapshot: () => state,
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
    });
    const needle = handle.element.querySelector('.wui-harmony-wheel__needle')!;
    const before = rotation(needle);
    state = circle({needle: {at: 'C'}});
    notify();
    const after = rotation(needle);
    // Plus one segment, not minus eleven. An absolute angle takes the long way
    // round on every wrap and reads as the key lurching backwards through ten
    // keys it never held.
    expect(after).toBeGreaterThan(before);
    expect(after - before).toBeCloseTo(30, 6);
    handle.destroy();
  });

  it('gives the segment of the ring that was pressed when both have one of its ID', () => {
    const select = vi.fn();
    const handle = mountWheel(host(), {
      snapshot: () => circle({inner: KEYS.map((id) => ({id, label: `${id} minor`}))}),
      selectSegment: select,
    });
    for (const ring of ['inner', 'outer']) {
      handle.element.querySelector(`[data-ring="${ring}"][data-segment="C"]`)!.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    }
    expect(select.mock.calls.map(([id, segment]) => [id, segment.label])).toEqual([['C', 'C minor'], ['C', 'C']]);
    handle.destroy();
  });

  it('draws whatever number of segments it is given, and never assumes twelve', () => {
    const handle = mountWheel(host(), {
      snapshot: () => ({
        outer: ['a', 'b', 'c', 'd', 'e'].map((id) => ({id, label: id, weight: 1})),
      }),
    });
    expect(handle.element.querySelectorAll('.wui-harmony-wheel__sector')).toHaveLength(5);
    expect(handle.segment('c')).not.toBeNull();
    handle.destroy();
  });

  it('publishes a hidden twin that matches the rings item for item', () => {
    const handle = mountWheel(host(), {
      snapshot: () =>
        circle({
          inner: ['Am', 'Em'].map((label) => ({id: label, label, weight: 1})),
          needle: {at: 'C'},
        }),
    });
    // The SVG says nothing; the list says all of it, with the share each
    // segment holds and which one the needle is on.
    expect(handle.svg.getAttribute('aria-hidden')).toBe('true');
    expect(handle.index.children).toHaveLength(KEYS.length + 2);
    expect(handle.index.children[0]?.textContent).toBe('C 48%');
    expect(handle.index.children[1]?.textContent).toBe('G 5%');
    const current = [...handle.index.children].filter(
      (item) => item.getAttribute('aria-current') === 'true',
    );
    expect(current.map((item) => (item as HTMLElement).dataset.segment)).toEqual(['C']);
    handle.destroy();
  });

  it('draws no words, and says what the needle concludes when it changes (DEC-180)', () => {
    let state = circle({needle: {at: 'C', label: 'C major'}});
    let notify = (): void => {};
    const handle = mountWheel(host(), {
      snapshot: () => state,
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
    });
    const status = handle.element.querySelector('.wui-harmony-wheel__status')!;
    expect([status.getAttribute('role'), status.getAttribute('aria-live')]).toEqual(['status', 'polite']);
    expect([status.textContent, handle.element.getAttribute('aria-label')]).toEqual(['C major', 'C major']);
    state = circle({needle: {at: 'A', label: 'A minor'}});
    notify();
    expect(handle.element.querySelector('.wui-harmony-wheel__status')).toBe(status);
    expect(status.textContent).toBe('A minor');
    // Everything that holds text is for assistive technology: nothing of it takes room on the page.
    expect(handle.svg.querySelector('text')).toBeNull();
    const worded = [...handle.element.children].filter((node) => node !== handle.svg && node.textContent);
    expect(worded.map((node) => node.className)).toEqual(['wui-harmony-wheel__status', 'wui-harmony-wheel__index']);
    for (const node of worded) expect([getComputedStyle(node).position, getComputedStyle(node).width]).toEqual(['absolute', '1px']);
    handle.destroy();
  });

  it('fills the needle’s own segment with ink, shades the rest by weight, and joins where it was to where it is', () => {
    const handle = mountWheel(host(), {snapshot: () => circle({needle: {at: 'G'}, trail: [{at: 'C'}, {at: 'D'}]})});
    expect(handle.segment('G')!.getAttribute('opacity')).toBe('1');
    expect(Number(handle.segment('C')!.getAttribute('opacity'))).toBeGreaterThan(Number(handle.segment('D')!.getAttribute('opacity')));
    expect(Number(handle.segment('C')!.getAttribute('opacity'))).toBeLessThan(1);
    const marks = [...handle.element.querySelectorAll('[part~="wheel-mark"]')], paths = [...handle.element.querySelectorAll('[part~="wheel-path"]')];
    expect([marks.length, paths.length]).toEqual([2, 2]);
    // The line runs through the trail: one ends where the next begins.
    expect([paths[0]!.getAttribute('x2'), paths[0]!.getAttribute('y2')]).toEqual([paths[1]!.getAttribute('x1'), paths[1]!.getAttribute('y1')]);
    expect(Number(marks[0]!.getAttribute('opacity'))).toBeLessThan(Number(marks[1]!.getAttribute('opacity')));
    handle.destroy();
  });

  it('shades the span of an unsure answer behind the needle’s square', () => {
    const sure = mountWheel(host(), {snapshot: () => circle({needle: {at: 'C'}})});
    const wedge = mountWheel(host(), {snapshot: () => circle({needle: {at: 'C', spread: 2}})});
    const path = (handle: {element: HTMLElement}, part: string): string =>
      handle.element.querySelector(`.wui-harmony-wheel__${part}`)?.getAttribute('d') ?? '';
    expect(path(sure, 'pointer')).toMatch(/Z$/);
    expect(path(wedge, 'pointer')).toBe(path(sure, 'pointer'));
    // Forty per cent confidence should LOOK like forty per cent: a square alone
    // on an unsure answer is a picture of certainty.
    expect(path(sure, 'spread')).toBe('');
    expect(path(wedge, 'spread')).toContain('A');
    sure.destroy();
    wedge.destroy();
  });

  it('stands the shape up before there is anything to put in it', () => {
    const handle = mountWheel(host(), {
      snapshot: () => ({outer: [], emptyLabel: 'Listening…'}),
    });
    expect(handle.element.querySelectorAll('.wui-harmony-wheel__sector')).toHaveLength(12);
    expect(handle.element.querySelector('.wui-harmony-wheel__empty')?.textContent).toBe(
      'Listening…',
    );
    expect(handle.element.querySelector('.wui-harmony-wheel__needle')).not.toBeNull();
    handle.destroy();
  });

  it('hands the host back exactly as it found it', () => {
    const node = host();
    const keep = document.createElement('span');
    node.append(keep);
    const handle = mountWheel(node, {snapshot: () => circle()});
    handle.destroy();
    handle.destroy();
    expect(node.firstElementChild).toBe(keep);
    expect(node.querySelector('.wui-harmony-wheel')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Regressions from the three-lens review of the salvage port.
// ---------------------------------------------------------------------------

describe('harmony read-out regressions', () => {
  it('says no share at all when the ring carries no weights', () => {
    // `total` is the sum of the ring's weights, so an unweighted ring summed to
    // zero and the twin announced "C major 0%, G major 0%, A minor 0%" —
    // twelve segments each claiming to be impossible, which is worse than
    // saying nothing about strength.
    const handle = mountWheel(host(), {
      snapshot: () => ({outer: [{id: 'C', label: 'C major'}, {id: 'G', label: 'G major'}]}),
    });
    const index = handle.element.querySelector('.wui-harmony-wheel__index')!;
    expect([...index.children].map((item) => item.textContent)).toEqual(['C major', 'G major']);
    handle.destroy();

    const weighted = mountWheel(host(), {
      snapshot: () => ({
        outer: [
          {id: 'C', label: 'C major', weight: 3},
          {id: 'G', label: 'G major', weight: 1},
        ],
      }),
    });
    const shares = weighted.element.querySelector('.wui-harmony-wheel__index')!;
    expect([...shares.children].map((item) => item.textContent)).toEqual([
      'C major 75%',
      'G major 25%',
    ]);
    weighted.destroy();
  });

  it('marks one entry current when two rings share a segment id', () => {
    // `sectors` was already keyed on `ring:id`; the twin was keyed on the id
    // alone, so an outer 'C' and an inner 'C' — the ordinary case, not a
    // contrived one — were both told they were the answer.
    const handle = mountWheel(host(), {
      snapshot: () => ({
        outer: [{id: 'C', label: 'C major', weight: 1}],
        inner: [{id: 'C', label: 'C minor', weight: 1}],
        needle: {at: 'C', ring: 'inner'},
      }),
    });
    const index = handle.element.querySelector('.wui-harmony-wheel__index')!;
    const current = [...index.children].filter(
      (item) => item.getAttribute('aria-current') === 'true',
    );
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toBe('C minor 100%');
    handle.destroy();
  });

  it('renders an inert alternate as plain text below the symbol', () => {
    // A focusable node with no behaviour is a trap; a pointer cursor over a
    // node that does nothing is the same lie said with a cursor.
    const readings = [{symbol: 'Em/C', note: 'rootless'}];
    const inert = mountNameplate(
      host(),
      {snapshot: (): NameplateState => ({primary: {symbol: 'Cmaj7'}, alternates: readings})},
      {stylesheet: false},
    );
    const item = inert.element.querySelector<HTMLElement>('.wui-harmony-nameplate__alternates li')!;
    expect(item.tagName).toBe('LI');
    expect(item.className).toBe('wui-harmony-nameplate__alternate');
    expect(item.style.cursor).toBe('');
    expect(item.style.border).toBe('');
    expect(item.style.padding).toBe('');
    expect(item.style.flexBasis).toBe('100%');
    const symbol = inert.element.querySelector('.wui-harmony-nameplate__symbol')!;
    expect(symbol.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    inert.destroy();

    const pressable = mountNameplate(
      host(),
      {
        snapshot: (): NameplateState => ({primary: {symbol: 'Cmaj7'}, alternates: readings}),
        selectAlternate: vi.fn(),
      },
      {stylesheet: false},
    );
    const button = pressable.element.querySelector<HTMLElement>('button')!;
    expect(button.style.cursor).toBe('pointer');
    expect(button.style.border).toContain('1px');
    pressable.destroy();
    expect(harmonyPresenterStyle).toContain('li.wui-harmony-nameplate__alternate');
    expect(harmonyPresenterStyle).toContain('button.wui-harmony-nameplate__alternate');
  });

  it('rebuilds the alternates when only the reading’s identity changed', () => {
    // The guard keeps a focused button alive across a chord change, and every
    // button closes over the candidate it was built from — so a field the guard
    // omits is a field `selectAlternate` can be handed a stale copy of.
    let alternates = [{symbol: 'Em/C', note: 'rootless', key: 'FIRST', weight: 0.9}];
    const selectAlternate = vi.fn();
    let notify = (): void => {};
    const handle = mountNameplate(host(), {
      snapshot: (): NameplateState => ({primary: {symbol: 'Cmaj7'}, alternates}),
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
      selectAlternate,
    });
    alternates = [{symbol: 'Em/C', note: 'rootless', key: 'SECOND', weight: 0.2}];
    notify();
    handle.element.querySelector<HTMLElement>('button')!.click();
    expect(selectAlternate).toHaveBeenCalledWith(0, alternates[0]);
    handle.destroy();
  });

  it('shows a pressable chip as pressable, on both paths', () => {
    const handle = mountChipStrip(
      host(),
      {
        snapshot: () => ({items: [{id: 'a', start: 0, end: 1, primary: 'C'}]}),
        selectItem: vi.fn(),
      },
      {stylesheet: false},
    );
    const chip = handle.element.querySelector<HTMLElement>('.wui-harmony-chip__item')!;
    expect(chip.dataset.selectable).toBe('true');
    expect(chip.style.cursor).toBe('pointer');
    handle.destroy();
    expect(harmonyPresenterStyle).toContain('.wui-harmony-chip__item[data-selectable="true"]');
  });

  it('sizes a hero symbol on the inline path too', () => {
    // The one option that says "this read-out is standing alone on a stage",
    // and `live-chord` — the view it was added for — pins its nameplate on the
    // now line.
    const hero = mountNameplate(
      host(),
      {snapshot: (): NameplateState => ({primary: {symbol: 'Cmaj7'}, emphasis: 'hero'})},
      {stylesheet: false},
    );
    const symbol = hero.element.querySelector<HTMLElement>('.wui-harmony-nameplate__symbol')!;
    expect(symbol.style.fontSize).toContain('1.35');
    hero.destroy();

    const plain = mountNameplate(
      host(),
      {snapshot: (): NameplateState => ({primary: {symbol: 'Cmaj7'}})},
      {stylesheet: false},
    );
    const plainSymbol = plain.element.querySelector<HTMLElement>('.wui-harmony-nameplate__symbol')!;
    expect(plainSymbol.style.fontSize).not.toContain('1.35');
    plain.destroy();
  });
});


describe('mountNameplate responsive content', () => {
  it('stands its name, and every row under it, in the middle of the plate (DEC-180)', () => {
    const handle = mountNameplate(host(), {
      snapshot: (): NameplateState => ({primary: {symbol: 'C'}, history: ['G'], alternates: [{symbol: 'Am7'}]}), selectAlternate: () => {},
    });
    expect(getComputedStyle(handle.element).textAlign).toBe('center');
    for (const part of ['alternates', 'history'])
      expect(getComputedStyle(handle.element.querySelector(`.wui-harmony-nameplate__${part}`)!).justifyContent, part).toBe('center');
    handle.destroy();
  });

  it.each([true, false])('keeps the stable name in the middle of the plate, with a caption or without (stylesheet=%s)', (stylesheet) => {
    let state: NameplateState = {primary: {symbol: 'C'}, caption: 'MIDI note spelling is inferred'};
    const handle = mountNameplate(host(), {snapshot: () => state}, {stableLayout: true, stylesheet});
    const plate = handle.element;
    const live = handle.symbol.parentElement!;
    const caption = plate.querySelector<HTMLElement>('.wui-harmony-nameplate__caption')!;
    const assertSlots = (withCaption: boolean) => {
      const styles = getComputedStyle(plate);
      const rows = styles.gridTemplateRows.split(' ').map(Number.parseFloat);
      const gap = Number.parseFloat(styles.gap);
      expect(getComputedStyle(live).gridRow).toContain('2');
      // As much above the name as below it.
      expect(rows[0]).toBeCloseTo(rows[2]! + gap + rows[3]!, 6);
      expect(caption.hidden).toBe(!withCaption);
    };
    assertSlots(true);
    expect(getComputedStyle(caption).marginBottom).toBe('0px');
    state = {caption: 'MIDI note spelling is inferred', emptyLabel: '—'};
    handle.update();
    assertSlots(true);
    state = {primary: {symbol: 'C'}};
    handle.update();
    assertSlots(false);
    state = {primary: {symbol: 'C'}, caption: 'MIDI note spelling is inferred'};
    handle.update();
    assertSlots(true);
    expect(handle.symbol.parentElement).toBe(live);
    handle.destroy();
  });

  it.each([true, false])('holds a stable live reading through rest, notes and chord (stylesheet=%s)', (stylesheet) => {
    let state: NameplateState = {emptyLabel: '—'};
    const handle = mountNameplate(host(), {snapshot: () => state}, {stableLayout: true, stylesheet});
    const plate = handle.element;
    const voicing = plate.querySelector<HTMLElement>('.wui-harmony-nameplate__voicing')!;
    const alternates = plate.querySelector<HTMLElement>('.wui-harmony-nameplate__alternates')!;
    const empty = plate.querySelector<HTMLElement>('.wui-harmony-nameplate__empty')!;
    const live = handle.symbol.parentElement;
    const rows = getComputedStyle(plate).gridTemplateRows;

    expect(plate.dataset.layout).toBe('stable');
    expect(plate.dataset.reading).toBe('rest');
    expect(handle.symbol.textContent).toBe('—');
    expect(handle.symbol.tabIndex).toBe(0);
    expect(empty.hidden).toBe(true);
    expect(voicing.hidden).toBe(false);
    expect(alternates.hidden).toBe(false);
    expect(voicing.style.visibility).toBe('hidden');
    expect(alternates.style.visibility).toBe('hidden');

    state = {voicing: [{label: 'A4'}, {label: 'A5'}], emptyLabel: '—'};
    handle.update();
    expect(plate.dataset.reading).toBe('notes');
    expect(handle.symbol.textContent).toBe('');
    expect(handle.symbol.hidden).toBe(true);
    expect(voicing.textContent).toBe('A4  A5');
    expect(voicing.style.visibility).toBe('visible');
    expect(getComputedStyle(voicing).gridRow).toContain('3');
    // The live region already speaks these notes; the visible row is not read twice.
    expect(voicing.getAttribute('aria-hidden')).toBe('true');
    const noteStyle = getComputedStyle(voicing);
    // jsdom retains nested custom-property reads rather than resolving RGB.
    expect(noteStyle.color).toContain('--wm-harmony-muted');
    expect(getComputedStyle(handle.symbol).color).not.toContain('--wm-harmony-muted');
    expect(noteStyle.whiteSpace).toBe('nowrap');
    expect(noteStyle.overflowX).toBe('auto');
    expect(noteStyle.textOverflow).not.toBe('ellipsis');
    expect(getComputedStyle(live!).gridRow).toContain('2');
    expect(live?.querySelector('.wui-harmony-nameplate__full')?.textContent).toBe('A4 · A5');
    expect(empty.textContent).toBe('');
    expect(getComputedStyle(plate).gridTemplateRows).toBe(rows);

    state = {
      primary: {symbol: 'Am', full: 'A minor'},
      voicing: [{label: 'A4'}, {label: 'C5'}, {label: 'E5'}],
      alternates: [{symbol: 'C6', note: 'inversion'}],
      emptyLabel: '—',
    };
    handle.update();
    expect(plate.dataset.reading).toBe('chord');
    expect(handle.symbol.textContent).toBe('Am');
    expect(handle.symbol.hidden).toBe(false);
    expect(handle.symbol.parentElement).toBe(live);
    expect(voicing.textContent).toBe('A4  C5  E5');
    expect(voicing.style.visibility).toBe('visible');
    expect(voicing.getAttribute('aria-hidden')).toBeNull();
    expect(alternates.style.visibility).toBe('visible');
    expect(alternates.querySelector('button')).toBeNull();
    expect(getComputedStyle(plate).gridTemplateRows).toBe(rows);

    state = {voicing: ['B2', 'E3', 'F#4', 'G#4', 'B4'].map((label) => ({label})), emptyLabel: 'B2 E3 F#4 G#4 B4'};
    handle.update();
    expect(handle.symbol.textContent).toBe('');
    expect(voicing.textContent).toBe('B2  E3  F#4  G#4  B4');
    expect(getComputedStyle(voicing).gridRow).toContain('3');
    expect(getComputedStyle(plate).gridTemplateRows).toBe(rows);

    state = {emptyLabel: '—'};
    handle.update();
    expect(handle.symbol.textContent).toBe('—');
    expect(getComputedStyle(plate).gridTemplateRows).toBe(rows);
    handle.destroy();
  });

  it.each([true, false])('collapses missing content and restores its layout without replacing the live region (stylesheet=%s)', (stylesheet) => {
    let state: NameplateState = {caption: 'Sounding now', emptyLabel: 'Waiting for notes'};
    const handle = mountNameplate(host(), {snapshot: () => state}, {stylesheet});
    const live = handle.symbol.parentElement;
    const parts = ['symbol', 'next', 'voicing', 'alternates', 'history'];
    for (const part of parts) {
      const node = handle.element.querySelector<HTMLElement>(`.wui-harmony-nameplate__${part}`)!;
      expect(node.hidden).toBe(true);
      expect(getComputedStyle(node).display).toBe('none');
    }
    state = {
      primary: {symbol: 'Cmaj7'},
      next: {symbol: 'Fmaj7'},
      voicing: [{label: 'C4'}],
      alternates: [{symbol: 'Em/C'}],
      history: ['Am7'],
    };
    handle.update();
    expect(handle.symbol.parentElement).toBe(live);
    for (const part of parts) {
      const node = handle.element.querySelector<HTMLElement>(`.wui-harmony-nameplate__${part}`)!;
      expect(node.hidden).toBe(false);
      expect(getComputedStyle(node).display).not.toBe('none');
    }
    expect(authored(handle.element.querySelector('.wui-harmony-nameplate__alternates')!, 'display')).toBe('flex');
    expect(authored(handle.element.querySelector('.wui-harmony-nameplate__history')!, 'display')).toBe('flex');
    state = {emptyLabel: 'Waiting for notes'};
    handle.update();
    for (const part of parts) {
      expect(getComputedStyle(handle.element.querySelector(`.wui-harmony-nameplate__${part}`)!).display).toBe('none');
    }
    handle.destroy();
  });

  it.each([true, false])('allows long primary and selectable alternate names to wrap (stylesheet=%s)', (stylesheet) => {
    const name = 'Cmaj13addSharpEleven/ExtendedBass';
    const handle = mountNameplate(host(), {
      snapshot: () => ({primary: {symbol: name}, alternates: [{symbol: name, note: 'alternative interpretation'}]}),
      selectAlternate: vi.fn(),
    }, {stylesheet});
    const button = handle.element.querySelector('button')!;
    for (const node of [handle.symbol, button]) {
      const style = getComputedStyle(node);
      expect(style.whiteSpace).toBe('normal');
      expect(style.overflowWrap).toBe('anywhere');
      expect(style.maxWidth).toBe('100%');
    }
    expect(getComputedStyle(button.parentElement!).minWidth).toBe('0px');
    expect(handle.symbol.textContent).toBe(name);
    handle.destroy();
  });
});
