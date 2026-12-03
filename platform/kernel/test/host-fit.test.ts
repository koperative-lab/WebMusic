// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {elementFitOf, fitElementHeight} from '../src/elements';

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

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
    const {run, resize, sized} = layout();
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
    // At its least height it is twice as tall as the box: laid out for a box twice as large, drawn at half size.
    expect(element.getAttribute('height')).toBe('48');
    expect([element.style.width, element.style.height, element.style.transform, element.style.transformOrigin]).toEqual(['400px', '48px', 'scale(0.5)', '0 0']);
    height = 96;
    resize(); run();
    expect([element.getAttribute('height'), element.style.width, element.style.height, element.style.transform]).toEqual(['96', '50%', '', '']);
    height = 24;
    resize(); run();
    release();
    expect([element.hasAttribute('height'), element.style.width, element.style.height, element.style.transform]).toEqual([false, '50%', '', '']);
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
    resize(); run();
    expect([tall.element.style.width, tall.element.style.height, tall.element.style.transform]).toEqual(['600px', '200px', 'scale(0.5)']);
    // It writes no height of the Element's own: there is no fit to write it with.
    expect(tall.element.hasAttribute('height')).toBe(false);
    release();
    expect([tall.element.style.width, tall.element.style.transform]).toEqual(['', '']);

    const wide = boxed('div');
    sized(wide.box, 'clientHeight', () => 100);
    sized(wide.box, 'clientWidth', () => 300);
    sized(wide.element, 'clientWidth', () => 300);
    sized(wide.element, 'scrollWidth', () => 400);
    fitElementHeight(wide.element, wide.box, {contain: true});
    run();
    // What it holds is a third wider than the box: three quarters the size shows all of it.
    expect([wide.element.style.width, wide.element.style.transform]).toEqual(['400px', 'scale(0.75)']);
  });
});
