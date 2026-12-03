// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {elementFitOf, fitElementHeight} from '../src/elements';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

/** jsdom lays nothing out: frames and resizes are run by hand, and sizes are given. */
function layout() {
  const frames: (() => void)[] = [];
  let resized: (() => void) | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback; } observe(): void {} unobserve(): void {} disconnect = disconnect; });
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { frames.push(callback); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  return {
    run: () => { for (const frame of frames.splice(0)) frame(); },
    resize: () => resized?.(),
    disconnect,
    sized: (element: HTMLElement, name: 'clientHeight' | 'offsetHeight' | 'clientWidth' | 'scrollWidth' | 'scrollHeight', read: () => number) => Object.defineProperty(element, name, {configurable: true, get: read}),
  };
}

let tags = 0;
function define(hostFit: unknown): string {
  const tag = `wm-fit-${++tags}`;
  customElements.define(tag, class extends HTMLElement { static readonly hostFit = hostFit; });
  return tag;
}
function boxed(tag: string): {box: HTMLElement; element: HTMLElement} {
  const box = document.body.appendChild(document.createElement('div'));
  const element = box.appendChild(document.createElement(tag));
  return {box, element};
}

describe('an Element\'s height fit (DEC-094)', () => {
  it('reads the fit a class declares, and nothing malformed', () => {
    const fit = {kind: 'attribute', least: 32};
    expect(elementFitOf(document.createElement(define(fit)))).toBe(fit);
    expect(elementFitOf(document.createElement('div'))).toBeUndefined();
    for (const wrong of [{kind: 'attribute'}, {kind: 'token', least: 8, property: '--wm-x'}, {kind: 'other', least: 8}, {kind: 'attribute', least: -1}, 'attribute']) {
      expect(elementFitOf(document.createElement(define(wrong)))).toBeUndefined();
    }
  });

  it('writes the height attribute of an Element that declares one, follows the box and gives it back', () => {
    const {run, resize, disconnect, sized} = layout();
    const {box, element} = boxed(define({kind: 'attribute', least: 48}));
    element.setAttribute('height', '176');
    let height = 300;
    sized(box, 'clientHeight', () => height);
    const release = fitElementHeight(element);
    run();
    expect(element.getAttribute('height')).toBe('300');
    height = 20;
    resize(); run();
    // Never below its least.
    expect(element.getAttribute('height')).toBe('48');
    release();
    expect(element.getAttribute('height')).toBe('176');
    expect(disconnect).toHaveBeenCalledOnce();
    release();
  });

  it('sizes the drawing by a token, leaving room for what surrounds it', () => {
    const {run, sized} = layout();
    const {box, element} = boxed(define({kind: 'token', property: '--wm-plot-height', content: '[part~="root"]', surface: '[part~="plot"]', least: 32}));
    const root = element.appendChild(document.createElement('div'));
    root.setAttribute('part', 'root');
    const plot = root.appendChild(document.createElement('canvas'));
    plot.setAttribute('part', 'plot');
    // Readouts take 70 px, whatever the plot's height.
    const plotHeight = () => parseFloat(element.style.getPropertyValue('--wm-plot-height')) || 176;
    sized(plot, 'offsetHeight', plotHeight);
    sized(root, 'offsetHeight', () => plotHeight() + 70);
    sized(box, 'clientHeight', () => 300);
    element.style.setProperty('--wm-plot-height', '10rem');
    const release = fitElementHeight(element, box);
    run(); run();
    expect(element.style.getPropertyValue('--wm-plot-height')).toBe('230px');
    release();
    expect(element.style.getPropertyValue('--wm-plot-height')).toBe('10rem');
  });

  it('gives the drawing the room of a row that goes while the content stays as high as its box (DEC-103)', () => {
    const {run, sized} = layout();
    // Which nodes are watched, and a way to say one of them changed size.
    const observed = new Set<Element>();
    let resized: (() => void) | undefined;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resized = callback; }
      observe(node: Element): void { observed.add(node); }
      unobserve(node: Element): void { observed.delete(node); }
      disconnect(): void { observed.clear(); }
    });
    const {box, element} = boxed(define({kind: 'token', property: '--wm-plot-height', content: '[part~="root"]', surface: '[part~="plot"]', least: 32}));
    const root = element.appendChild(document.createElement('div'));
    root.setAttribute('part', 'root');
    root.appendChild(document.createElement('style'));
    const readout = root.appendChild(document.createElement('dl'));
    const plot = root.appendChild(document.createElement('canvas'));
    plot.setAttribute('part', 'plot');
    // The content fills its box whatever it holds, as a component in a sized box does: only the row's own size says it went.
    let row = 70;
    const plotHeight = () => parseFloat(element.style.getPropertyValue('--wm-plot-height')) || 176;
    sized(plot, 'offsetHeight', plotHeight);
    sized(root, 'offsetHeight', () => plotHeight() + row);
    sized(box, 'clientHeight', () => 300);
    const release = fitElementHeight(element, box);
    run(); run();
    expect(element.style.getPropertyValue('--wm-plot-height')).toBe('230px');
    // Everything the content holds is watched, and no stylesheet.
    expect([...observed]).toEqual(expect.arrayContaining([box, root, readout, plot]));
    expect([...observed].some(node => node.localName === 'style')).toBe(false);
    // A rule takes the readout out: its room is the plot's.
    row = 0;
    resized!();
    run(); run();
    expect(element.style.getPropertyValue('--wm-plot-height')).toBe('300px');
    // A row that is no longer there is no longer watched; one that arrives is.
    readout.remove();
    const tools = root.appendChild(document.createElement('div'));
    row = 40;
    resized!();
    run(); run();
    expect(observed.has(readout)).toBe(false);
    expect(observed.has(tools)).toBe(true);
    expect(element.style.getPropertyValue('--wm-plot-height')).toBe('260px');
    release();
    expect(observed.size).toBe(0);
  });

  it('takes a fit and a height to return to from its host, and does nothing without a fit', () => {
    const {run, sized} = layout();
    const plain = boxed('div');
    sized(plain.box, 'clientHeight', () => 300);
    fitElementHeight(plain.element)();
    run();
    expect(plain.element.hasAttribute('height')).toBe(false);
    const release = fitElementHeight(plain.element, plain.box, {fit: {kind: 'attribute', least: 32}, restore: initial => initial ?? '96'});
    run();
    expect(plain.element.getAttribute('height')).toBe('300');
    release();
    expect(plain.element.getAttribute('height')).toBe('96');
  });

  it('scales an Element down to a box it cannot be as small as, and gives its own size back (DEC-099)', () => {
    vi.useFakeTimers();
    const {run, resize, sized} = layout();
    /** What it needs is the same a quarter of a second on: it is laid out, and is scaled. */
    const settle = () => { vi.advanceTimersByTime(300); run(); };
    const {box, element} = boxed(define({kind: 'attribute', least: 48}));
    element.style.width = '50%';
    let height = 96;
    sized(box, 'clientHeight', () => height);
    sized(box, 'clientWidth', () => 200);
    const release = fitElementHeight(element, box, {contain: true});
    run();
    // A box it fits is filled as before, at its own size.
    expect([element.getAttribute('height'), element.style.width, element.style.transform]).toEqual(['96', '50%', '']);
    height = 24;
    resize(); run();
    // Left at its own size while what it needs may still change.
    expect(element.style.transform).toBe('');
    settle();
    // At its least height it is twice as tall as the box: laid out for a box twice as large, drawn at half size.
    expect(element.getAttribute('height')).toBe('48');
    expect([element.style.width, element.style.height, element.style.transform, element.style.transformOrigin]).toEqual(['400px', '48px', 'scale(0.5)', '0 0']);
    height = 96;
    resize(); run();
    expect([element.getAttribute('height'), element.style.width, element.style.height, element.style.transform]).toEqual(['96', '50%', '', '']);
    height = 24;
    resize(); run(); settle();
    expect(element.style.transform).toBe('scale(0.5)');
    // Scaled already, it follows its box at once.
    height = 12;
    resize(); run();
    expect(element.style.transform).toBe('scale(0.25)');
    release();
    expect([element.hasAttribute('height'), element.style.width, element.style.height, element.style.transform]).toEqual([false, '50%', '', '']);
    vi.useRealTimers();
  });

  it('does not take what an Element needs for a moment for what it needs (DEC-103)', () => {
    vi.useFakeTimers();
    const {run, resize, sized} = layout();
    const {box, element} = boxed(define({kind: 'attribute', least: 64}));
    sized(box, 'clientHeight', () => 360);
    sized(box, 'clientWidth', () => 320);
    // As high as its attribute says, except while it draws itself again: then it is as high as everything it holds,
    // as a sheet of music is when its score arrives.
    let drawing = false;
    sized(element, 'offsetHeight', () => drawing ? 18303 : Number(element.getAttribute('height')));
    const release = fitElementHeight(element, box, {contain: true});
    run();
    expect(element.getAttribute('height')).toBe('360');
    drawing = true;
    resize(); run();
    // Neither scaled nor given its least height: with that, it stayed as large as its music and was drawn as a sliver.
    expect([element.getAttribute('height'), element.style.transform]).toEqual(['360', '']);
    drawing = false;
    vi.advanceTimersByTime(300);
    run();
    expect([element.getAttribute('height'), element.style.transform]).toEqual(['360', '']);
    // It still follows its box.
    sized(box, 'clientHeight', () => 200);
    resize(); run();
    expect(element.getAttribute('height')).toBe('200');
    release();
  });

  it('leaves an Element the inline height it writes from its own attribute, however often it is measured (DEC-103)', () => {
    vi.useFakeTimers();
    const {run, resize, sized} = layout();
    // As the score views do: the `height` attribute is written as an inline height, once for each value it is given.
    const tag = `wm-fit-mirror-${++tags}`;
    customElements.define(tag, class extends HTMLElement {
      static readonly hostFit = {kind: 'attribute', least: 64};
      static readonly observedAttributes = ['height'];
      attributeChangedCallback(_name: string, _before: string | null, value: string | null): void { if (value === null) this.style.removeProperty('height'); else this.style.height = `${value}px`; }
    });
    const {box, element} = boxed(tag);
    let height = 360;
    sized(box, 'clientHeight', () => height);
    sized(box, 'clientWidth', () => 320);
    sized(element, 'offsetHeight', () => parseFloat(element.style.height) || 18303);
    const release = fitElementHeight(element, box, {contain: true});
    run();
    expect([element.getAttribute('height'), element.style.height]).toEqual(['360', '360px']);
    // Measured again in the same box — a row inside it changed — the attribute is written no second time, so a height
    // taken off the Element would not come back: it was, and a sheet of music became as high as the whole piece.
    for (let again = 0; again < 3; again++) { resize(); run(); vi.advanceTimersByTime(300); run(); }
    expect([element.getAttribute('height'), element.style.height, element.style.transform]).toEqual(['360', '360px', '']);
    // Scaled and then not, it has the height its attribute gives it.
    height = 32;
    resize(); run(); vi.advanceTimersByTime(300); run();
    expect(element.style.transform).toBe('scale(0.5)');
    height = 200;
    resize(); run();
    expect([element.getAttribute('height'), element.style.height, element.style.transform]).toEqual(['200', '200px', '']);
    release();
  });

  it('contains an Element that declares no fit when it is taller or wider than its box', () => {
    const {run, resize, sized} = layout();
    const tall = boxed('div');
    sized(tall.box, 'clientHeight', () => 100);
    sized(tall.box, 'clientWidth', () => 300);
    let needed = 80;
    sized(tall.element, 'offsetHeight', () => needed);
    const release = fitElementHeight(tall.element, tall.box, {contain: true});
    run();
    expect(tall.element.style.transform).toBe('');
    needed = 200;
    vi.useFakeTimers();
    resize(); run();
    vi.advanceTimersByTime(300); run();
    expect([tall.element.style.width, tall.element.style.height, tall.element.style.transform]).toEqual(['600px', '200px', 'scale(0.5)']);
    // It writes no height of the Element's own: there is no fit to write it with.
    expect(tall.element.hasAttribute('height')).toBe(false);
    release();
    expect([tall.element.style.width, tall.element.style.transform]).toEqual(['', '']);

    try {
      const wide = boxed('div');
      sized(wide.box, 'clientHeight', () => 100);
      sized(wide.box, 'clientWidth', () => 300);
      sized(wide.element, 'clientWidth', () => 300);
      let content = 400;
      sized(wide.element, 'scrollWidth', () => content);
      const done = fitElementHeight(wide.element, wide.box, {contain: true});
      run();
      // It is left to lay itself out first: nothing is scaled at once.
      expect(wide.element.style.transform).toBe('');
      vi.advanceTimersByTime(300);
      run();
      // Still a third wider than the box: three quarters the size shows all of it.
      expect([wide.element.style.width, wide.element.style.transform]).toEqual(['400px', 'scale(0.75)']);
      done();

      // What is larger only for a moment — a score engraved before its lines are broken — is never scaled.
      const sheet = boxed('div');
      sized(sheet.box, 'clientHeight', () => 100);
      sized(sheet.box, 'clientWidth', () => 300);
      sized(sheet.element, 'clientWidth', () => 300);
      sized(sheet.element, 'scrollWidth', () => content);
      content = 16000;
      const settled = fitElementHeight(sheet.element, sheet.box, {contain: true});
      run();
      expect(sheet.element.style.transform).toBe('');
      content = 300;
      vi.advanceTimersByTime(300);
      run();
      expect([sheet.element.style.width, sheet.element.style.transform]).toEqual(['', '']);
      // One that keeps changing its width is measured from its latest: it is scaled only once it has held still.
      content = 900;
      resize(); run();
      vi.advanceTimersByTime(200);
      content = 600;
      resize(); run();
      vi.advanceTimersByTime(200);
      run();
      // 400 ms after it was first too wide, but only 200 ms at this width.
      expect(sheet.element.style.transform).toBe('');
      vi.advanceTimersByTime(300);
      run();
      expect([sheet.element.style.width, sheet.element.style.transform]).toEqual(['600px', 'scale(0.5)']);
      // Released while it waits, it is left alone.
      settled();
      const waiting = boxed('div');
      sized(waiting.box, 'clientHeight', () => 100);
      sized(waiting.box, 'clientWidth', () => 300);
      sized(waiting.element, 'clientWidth', () => 300);
      fitElementHeight(waiting.element, waiting.box, {contain: true})();
      vi.advanceTimersByTime(600);
      run();
      expect(waiting.element.style.transform).toBe('');
    } finally { vi.useRealTimers(); }
  });
});
