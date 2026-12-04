// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {renderLoudnessMeter} from '../../src/view/render/meter';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function analyser(): AnalyserNode {
  return {
    fftSize: 4,
    frequencyBinCount: 8,
    disconnect: vi.fn(),
    getByteTimeDomainData: vi.fn((buffer: Uint8Array) => buffer.fill(160)),
    getByteFrequencyData: vi.fn((buffer: Uint8Array) => buffer.fill(128)),
  } as unknown as AnalyserNode;
}

describe('renderLoudnessMeter', () => {
  const host = (container: HTMLElement) => container.querySelector<HTMLElement>('[part~="level-root"]')!.parentElement!;

  it('keeps its public facade while drawing with the level object and borrowing the controller (DEC-120)', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 9));
    const cancel = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const source = analyser();
    const container = document.createElement('div');
    const existing = document.createElement('p');
    container.append(existing);

    const rendered = renderLoudnessMeter(container, source, {
      height: 72,
      color: 'lime',
      peakColor: 'red',
      backgroundColor: 'black',
    });
    rendered.redraw();

    const meter = container.querySelector<HTMLElement>('[part~="level-root"]')!;
    expect(meter.getAttribute('role')).toBe('meter');
    expect(meter.getAttribute('aria-label')).toBe('Audio level');
    expect(meter.dataset.orientation).toBe('horizontal');
    // One channel filled to the level, its held peak marked.
    expect(meter.querySelectorAll('[part~="level-channel"]')).toHaveLength(1);
    expect(meter.querySelector<HTMLElement>('[part~="level-peak"]')!.hidden).toBe(false);
    const box = host(container);
    expect(box.style.height).toBe('72px');
    expect(box.style.background).toBe('black');
    expect(box.style.getPropertyValue('--wm-level-fill')).toBe('lime');
    expect(box.style.getPropertyValue('--wm-level-peak')).toBe('red');
    expect(box.style.getPropertyValue('--wm-level-track')).toBe('black');
    expect(source.getByteTimeDomainData).toHaveBeenCalled();
    expect(rendered.hitTest(0, 0)).toEqual({seconds: 0});

    rendered.dispose();
    rendered.dispose();
    expect(container.firstElementChild).toBe(existing);
    expect(container.querySelector('[part~="level-root"]')).toBeNull();
    expect(source.disconnect).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledWith(9);
  });

  it('leaves unspecified palette options to the meter tokens and their legacy aliases', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 2));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const container = document.createElement('div');
    const rendered = renderLoudnessMeter(container, analyser());
    const box = host(container);
    expect(box.style.getPropertyValue('--wm-level-fill')).toBe('var(--wameter-fill, var(--wm-meter-fill, var(--wm-accent, light-dark(#999, #777))))');
    expect(box.style.getPropertyValue('--wm-level-peak')).toBe('var(--wameter-peak, var(--wm-meter-peak, var(--wm-danger, light-dark(#444, #ccc))))');
    expect(box.style.getPropertyValue('--wm-level-track')).toContain('var(--wm-meter-track');
    expect(box.style.getPropertyValue('--wm-level-gap')).toBe('var(--wm-meter-gap, 2px)');
    expect(box.style.background).toBe('transparent');
    rendered.dispose();
  });

  it('draws spectrum mode as a channel for each band, side by side', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 2));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const container = document.createElement('div');
    const rendered = renderLoudnessMeter(container, {analyser: analyser()}, {mode: 'spectrum', bars: 6});

    rendered.redraw();
    const meter = container.querySelector<HTMLElement>('[part~="level-root"]')!;
    expect(meter.querySelectorAll('[part~="level-channel"]')).toHaveLength(6);
    expect(meter.dataset.orientation).toBe('vertical');
    expect(meter.getAttribute('aria-label')).toBe('Spectrum');
    expect([...meter.querySelectorAll<HTMLElement>('[part~="level-peak"]')].every((peak) => peak.hidden)).toBe(true);
    rendered.dispose();
  });

  it('keeps multiple renderer instances independent in one container', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 4));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const container = document.createElement('div');
    const first = renderLoudnessMeter(container, analyser());
    const second = renderLoudnessMeter(container, analyser());

    expect(container.querySelectorAll('[part~="level-root"]')).toHaveLength(2);
    first.dispose();
    expect(container.querySelectorAll('[part~="level-root"]')).toHaveLength(1);
    second.dispose();
    expect(container.querySelectorAll('[part~="level-root"]')).toHaveLength(0);
  });
});
