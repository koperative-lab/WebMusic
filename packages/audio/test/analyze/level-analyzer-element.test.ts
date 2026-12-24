// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {defineAudioLevelAnalyzerElement, type AudioLevelAnalyzerElement} from '../../src/analyze/element/audio-level';
import {defineAllAudioAnalyzeElements} from '../../src/analyze/element';
import {colorSchemeListeners} from '../../../../test/color-scheme';
import {modulePlayerElement} from './module-player-fixture';
import {recordCanvas, type CanvasRecord} from './canvas-recorder';

defineAudioLevelAnalyzerElement();
defineAllAudioAnalyzeElements();

function analyser() {
  let amplitude = 0.2;
  const node = {
    fftSize: 16,
    frequencyBinCount: 8,
    context: {sampleRate: 48_000},
    getFloatTimeDomainData: vi.fn((samples: Float32Array) => samples.fill(amplitude)),
    getByteFrequencyData: vi.fn((bins: Uint8Array) => bins.fill(0)),
  };
  return {
    node: node as unknown as AnalyserNode,
    setAmplitude(value: number) { amplitude = value; },
    reads: node.getFloatTimeDomainData,
  };
}

let canvas: CanvasRecord;
beforeEach(() => {
  vi.useFakeTimers();
  canvas = recordCanvas();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const frameOf = (element: HTMLElement) => element.shadowRoot!.querySelector<HTMLElement>('[part~="audio-level-frame"]')!;
const stageOf = (element: HTMLElement) => element.shadowRoot!.querySelector<HTMLElement>('[part~="audio-level-stage"]')!;

describe('audio-level', () => {
  it('registers live tools without retired result-follower tags', () => {
    for (const tag of ['audio-level', 'audio-meter', 'audio-oscilloscope', 'audio-spectrum', 'audio-transient']) {
      expect(customElements.get(tag)).toBeDefined();
    }
    for (const tag of ['audio-onset-analysis', 'audio-beat-analysis', 'audio-pitch-analysis', 'audio-tuner']) {
      expect(customElements.get(tag)).toBeUndefined();
    }
  });

  it('samples a caller-owned graph, keeps a peak hold, and takes its threshold, freeze and reset from code (DEC-166)', () => {
    const source = analyser();
    const element = document.createElement('audio-level') as AudioLevelAnalyzerElement;
    element.analyser = source.node;
    const readings: Array<{rmsDbfs: number; crestDb: number; thresholdDbfs: number}> = [];
    element.addEventListener('webaudio:levelchange', (event) => readings.push((event as CustomEvent).detail));
    document.body.append(element);

    vi.advanceTimersByTime(50);
    expect(readings).toHaveLength(1);
    expect(readings[0]!.rmsDbfs).toBeCloseTo(20 * Math.log10(0.2));
    expect(readings[0]!.crestDb).toBeCloseTo(0);
    expect(element.heldPeakDbfs).toBeCloseTo(readings[0]!.rmsDbfs);
    // One frame round one canvas, drawing the timeline by default, and nothing to press in it.
    expect(element.type).toBe('timeline');
    expect(frameOf(element).dataset.type).toBe('timeline');
    expect(element.shadowRoot!.querySelector('button, [role="slider"], dl')).toBeNull();
    expect(canvas.calls).toContain('fillRect');

    source.setAmplitude(0.1);
    vi.advanceTimersByTime(50);
    expect(element.sample!.peakDbfs).toBeCloseTo(-20);
    expect(element.heldPeakDbfs).toBeCloseTo(20 * Math.log10(0.2));
    expect(frameOf(element).dataset.over).toBe('false');

    element.thresholdDbfs = -24;
    expect(element.getAttribute('threshold-dbfs')).toBe('-24');
    expect(frameOf(element).dataset.over).toBe('true');
    expect(stageOf(element).getAttribute('aria-label')).toContain('over threshold');

    element.frozen = true;
    expect(element.hasAttribute('frozen')).toBe(true);
    const count = readings.length;
    source.setAmplitude(0.8);
    vi.advanceTimersByTime(50);
    expect(readings).toHaveLength(count);
    expect(element.sample!.peakDbfs).toBeCloseTo(-20);
    element.frozen = false;
    vi.advanceTimersByTime(50);
    expect(element.sample!.peakDbfs).toBeCloseTo(20 * Math.log10(0.8));

    source.setAmplitude(0.05);
    vi.advanceTimersByTime(50);
    element.resetHold();
    expect(element.heldPeakDbfs).toBeCloseTo(20 * Math.log10(0.05));

    // The readout draws the numbers the timeline only shows.
    canvas.reset();
    element.type = 'readout';
    expect(frameOf(element).dataset.type).toBe('readout');
    vi.advanceTimersByTime(50);
    expect(canvas.texts).toEqual(expect.arrayContaining(['RMS', 'PEAK HOLD', 'CREST', (20 * Math.log10(0.05)).toFixed(1)]));
    expect(stageOf(element).getAttribute('aria-label')).toMatch(/^Level readout: RMS -26\.0 dBFS/);
    element.setAttribute('type', 'gauge');
    expect(element.type).toBe('timeline');

    element.remove();
    const reads = source.reads.mock.calls.length;
    vi.advanceTimersByTime(100);
    expect(source.reads.mock.calls.length).toBe(reads);
  });

  it('sizes its frame as the meter does: the display\'s aspect under the size preset\'s cap, or the height it is given', () => {
    const element = document.createElement('audio-level') as AudioLevelAnalyzerElement;
    document.body.append(element);
    const frame = frameOf(element);
    expect(frame.style.getPropertyValue('--wui-display-aspect')).toBe('3');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-md, 144px)');
    element.size = 'lg';
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-lg, 216px)');
    element.height = 80;
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('80px');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('80px');
    element.width = '240';
    expect(element.style.width).toBe('240px');
    element.width = undefined;
    expect(element.style.width).toBe('');
    element.theme = 'color';
    expect(element.getAttribute('theme')).toBe('color');
  });

  it('draws an idle canvas again when a colour it is drawn with changes, as every live tool does', () => {
    for (const tag of ['audio-level', 'audio-meter', 'audio-oscilloscope', 'audio-spectrum', 'audio-transient']) {
      const element = document.createElement(tag);
      document.body.append(element);
      canvas.reset();
      element.shadowRoot!.querySelector(`[part="${tag}-palette"]`)!.dispatchEvent(new Event('transitionrun', {bubbles: true}));
      vi.advanceTimersToNextFrame();
      expect([tag, canvas.calls.includes('clearRect')]).toEqual([tag, true]);
    }
  });

  it('listens to the system\'s light and dark only while it is in the page, as every live tool does', () => {
    const schemes = colorSchemeListeners();
    for (const tag of ['audio-level', 'audio-meter', 'audio-oscilloscope', 'audio-spectrum', 'audio-transient']) {
      const element = document.createElement(tag);
      for (const time of ['first', 'again']) {
        document.body.append(element);
        expect([tag, time, schemes.size]).toEqual([tag, time, 1]);
        canvas.reset();
        for (const listener of schemes) listener();
        vi.advanceTimersToNextFrame();
        expect([tag, time, canvas.calls.includes('clearRect')]).toEqual([tag, time, true]);
        element.remove();
        expect([tag, time, schemes.size]).toEqual([tag, time, 0]);
      }
    }
  });

  it('borrows player analyser only while playing and clears old readings on source changes', () => {
    const first = analyser();
    const second = analyser();
    second.setAmplitude(0.4);
    const player = modulePlayerElement(first.node, false, 'deck');
    const element = document.createElement('audio-level') as AudioLevelAnalyzerElement;
    element.setAttribute('input', '#deck');
    document.body.append(element);
    vi.advanceTimersByTime(100);
    expect(first.reads).not.toHaveBeenCalled();

    player.playing = true;
    player.dispatchEvent(new CustomEvent('webaudio:statechange', {detail: {playing: true}}));
    vi.advanceTimersByTime(50);
    expect(element.sample?.peakDbfs).toBeCloseTo(20 * Math.log10(0.2));
    element.frozen = true;
    expect(element.frozen).toBe(true);
    player.analyser = second.node;
    player.dispatchEvent(new CustomEvent('webaudio:sourcechange'));
    expect(element.sample).toBeUndefined();
    expect(element.frozen).toBe(false);
    vi.advanceTimersByTime(50);
    expect(element.sample?.peakDbfs).toBeCloseTo(20 * Math.log10(0.4));
    player.dispatchEvent(new CustomEvent('webaudio:timeupdate', {detail: {seconds: 0}}));
    player.dispatchEvent(new CustomEvent('webaudio:timeupdate', {detail: {seconds: 8}}));
    expect(element.sample).toBeUndefined();
    vi.advanceTimersByTime(50);
    expect(element.sample).toBeDefined();
    player.playing = false;
    player.dispatchEvent(new CustomEvent('webaudio:statechange', {detail: {playing: false}}));
    const readCount = second.reads.mock.calls.length;
    vi.advanceTimersByTime(100);
    expect(second.reads.mock.calls.length).toBe(readCount);
    expect(element.sample).toBeUndefined();
    // Paused is no failure: the stage shows nothing over the drawing.
    expect(element.shadowRoot!.querySelector<HTMLElement>('.wui-status')!.hidden).toBe(true);
    expect(element.shadowRoot!.textContent).not.toContain('Paused');
  });
});
