// @vitest-environment jsdom
// The clip view paints its waveform on a canvas. A 2D context takes a colour,
// not a token: given the text of a custom property such as
// `light-dark(#111, #eee)` it keeps what it had, which is black. The canvas
// therefore reads the colours the browser resolved for it.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '../../src/core';
import {mountAudioClip} from '../../src/view/render/audio-clip';
import {colorSchemeListeners} from '../../../../test/color-scheme';
import {stubPixelRatio} from '../../../../test/pixel-ratio';

const clip = () => createAudioClip({sampleRate: 1000, channelData: [Float32Array.from({length: 2000}, (_, index) => Math.sin(index / 7) * .5)]});

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** jsdom's own, kept before any test replaces it. */
const computed = window.getComputedStyle.bind(window);

/** Mount a clip with a 2D context that records each fill colour, and styles computed as `styles` for the canvas. */
function paint(styles: {color?: string; textDecorationColor?: string}): string[] {
  const fills: string[] = [];
  const context = new Proxy({} as Record<string, unknown>, {
    get: (target, name) => name in target ? target[name as string] : () => undefined,
    set: (target, name, value) => { if (name === 'fillStyle') fills.push(String(value)); target[name as string] = value; return true; },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const real = computed(element, pseudo);
    if (!(element instanceof HTMLCanvasElement)) return real;
    return new Proxy(real, {get: (target, name) => name in styles ? styles[name as keyof typeof styles] : Reflect.get(target, name)});
  });
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountAudioClip(host, {clip: clip()}, {pixelsPerSecond: 1000});
  handle.dispose();
  return [...new Set(fills)];
}

describe('the clip view\'s canvas colours', () => {
  it('paints with the colours resolved for the canvas', () => {
    expect(paint({color: 'rgb(238, 238, 238)', textDecorationColor: 'rgb(51, 51, 51)'})).toEqual(['rgb(51, 51, 51)', 'rgb(238, 238, 238)']);
  });

  it('never hands a context a token it would refuse', () => {
    expect(paint({color: 'light-dark(#111, #eee)', textDecorationColor: 'var(--ac-line)'})).toEqual(['#d8d8d8', '#111']);
    expect(paint({color: '', textDecorationColor: undefined})).toEqual(['#d8d8d8', '#111']);
  });

  it('draws an idle waveform again when one of them changes, until the view goes', () => {
    const clear = vi.fn(), context = new Proxy({clearRect: clear} as Record<string, unknown>, {get: (target, name) => name in target ? target[name as string] : () => undefined});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    vi.useFakeTimers({toFake: ['requestAnimationFrame', 'cancelAnimationFrame']});
    const host = document.createElement('div'), schemes = colorSchemeListeners();
    document.body.append(host);
    const handle = mountAudioClip(host, {clip: clip()}, {pixelsPerSecond: 1000}), canvas = host.querySelector('canvas')!;
    clear.mockClear();
    for (const _ of ['color', 'text-decoration-color']) canvas.dispatchEvent(new Event('transitionrun'));
    // Once for both, in the frame that shows them.
    vi.advanceTimersToNextFrame();
    expect([clear.mock.calls.length, schemes.size]).toEqual([1, 1]);
    handle.dispose();
    canvas.dispatchEvent(new Event('transitionrun'));
    vi.advanceTimersToNextFrame();
    expect([clear.mock.calls.length, schemes.size]).toEqual([1, 0]);
  });

  it('draws an idle waveform again at the pixel ratio of another screen, until the view goes', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({}, {get: () => () => undefined}) as never);
    vi.useFakeTimers({toFake: ['requestAnimationFrame', 'cancelAnimationFrame']});
    const host = document.createElement('div'), screen = stubPixelRatio(1);
    document.body.append(host);
    const handle = mountAudioClip(host, {clip: clip()}, {pixelsPerSecond: 1000}), canvas = host.querySelector('canvas')!;
    const {width, height} = canvas;
    screen.change(2);
    vi.advanceTimersToNextFrame();
    expect([canvas.width, canvas.height]).toEqual([width * 2, height * 2]);
    handle.dispose();
    expect(screen.listeners).toBe(0);
  });

  it('gives the canvas both tokens as standard properties', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountAudioClip(host, {clip: clip()}, {pixelsPerSecond: 1000});
    const sheet = [...document.querySelectorAll('style')].map(style => style.textContent ?? '').join('\n') + (host.querySelector('style')?.textContent ?? '');
    expect(sheet).toMatch(/\[part~="waveform"\]\)\s*\{\s*color: var\(--ac-wave\); text-decoration-color: var\(--ac-line\); transition:color 1ms step-start,text-decoration-color 1ms step-start;/);
    handle.dispose();
  });
});
