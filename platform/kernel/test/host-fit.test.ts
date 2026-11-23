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
    sized: (element: HTMLElement, name: 'clientHeight' | 'offsetHeight', read: () => number) => Object.defineProperty(element, name, {configurable: true, get: read}),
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
});
