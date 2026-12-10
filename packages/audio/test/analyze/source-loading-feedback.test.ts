// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {defineAllAudioAnalyzeElements} from '../../src/analyze/element';

defineAllAudioAnalyzeElements();
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe.each(['audio-level', 'audio-spectrum', 'audio-oscilloscope', 'audio-transient'])('%s source feedback', (tag) => {
  it('follows pending and failed source work without calling a paused source loading', () => {
    const source = Object.assign(document.createElement('div'), {
      loading: true, playing: false, loadError: undefined as Error | undefined,
    });
    source.id = 'pending-source';
    const element = document.createElement(tag);
    element.setAttribute('input', '#pending-source');
    document.body.append(source, element);
    // The status is the canvas stage's, over the drawing in the shadow root (DEC-166).
    const feedback = () => element.shadowRoot!.querySelector<HTMLElement>('.wui-status')!;
    expect(feedback().dataset.kind).toBe('loading');
    expect(feedback().getAttribute('aria-busy')).toBe('true');

    source.loadError = new Error('The audio file could not be decoded');
    source.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
    expect(feedback().dataset.kind).toBe('loading');
    source.loading = false;
    source.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
    expect(feedback().hasAttribute('aria-busy')).toBe(false);
    expect(feedback().dataset.kind).toBe('error');
    expect(feedback().textContent).toMatch(/could not be decoded|unavailable/i);

    source.loadError = undefined;
    source.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
    expect(feedback().hidden).toBe(true);
    expect(feedback().hasAttribute('role')).toBe(false);
    // A paused source is no failure, and the frame holds no control (DEC-166).
    expect(element.shadowRoot!.querySelector('button, [role="slider"], [role="tab"], dl')).toBeNull();

    Object.assign(source, {clip: undefined});
    source.dispatchEvent(new CustomEvent('webaudio:sourcechange'));
    expect(feedback().dataset.kind).toBe('waiting');

    element.removeAttribute('input');
    expect(feedback().dataset.kind).toBe('waiting');
    source.loading = true;
    source.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
    expect(feedback().dataset.kind).toBe('waiting');
  });
});
