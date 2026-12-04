// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {mountHistory, mountLevel, mountSpectroscope, mountTrace, signalStyle} from '../src/signal';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); vi.useRealTimers(); });

function host(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

/** A 2D context that records what is drawn, since jsdom draws nothing. */
function recordingCanvas(width = 100, height = 50) {
  const calls: Array<[string, ...number[]]> = [];
  const record = (name: string) => (...args: number[]) => { calls.push([name, ...args]); };
  const context = {
    setTransform: record('setTransform'), clearRect: record('clearRect'), beginPath: record('beginPath'),
    moveTo: record('moveTo'), lineTo: record('lineTo'), stroke: record('stroke'), fill: record('fill'),
    closePath: record('closePath'), fillRect: record('fillRect'), setLineDash: (dash: number[]) => calls.push(['setLineDash', ...dash]),
    lineWidth: 0, strokeStyle: '', fillStyle: '', lineJoin: '',
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
  return {calls, count: (name: string) => calls.filter((call) => call[0] === name).length};
}

describe('level (DEC-111)', () => {
  it('fills one bar per channel, marks a held peak and is valued at the loudest channel', () => {
    let channels = [{level: .5, peak: .8}, {level: .25}];
    const handle = mountLevel(host(), {read: () => ({channels})}, {animate: false, label: 'Bus'});
    const root = handle.element;
    expect(root.getAttribute('role')).toBe('meter');
    expect(root.getAttribute('aria-label')).toBe('Bus');
    expect(root.getAttribute('aria-valuenow')).toBe('50');
    expect(root.dataset.orientation).toBe('vertical');
    const fills = [...root.querySelectorAll<HTMLElement>('[part="level-fill"]')];
    const peaks = [...root.querySelectorAll<HTMLElement>('[part="level-peak"]')];
    expect(fills.map((fill) => fill.style.height)).toEqual(['50%', '25%']);
    expect(peaks.map((peak) => peak.hidden)).toEqual([false, true]);
    expect(peaks[0]!.style.bottom).toContain('80.00%');
    channels = [{level: 2, peak: Number.NaN}];
    handle.redraw();
    expect(root.querySelectorAll('[part="level-channel"]')).toHaveLength(1);
    expect(root.querySelector<HTMLElement>('[part="level-fill"]')!.style.height).toBe('100%');
    expect(root.getAttribute('aria-valuetext')).toBe('100%');
    handle.destroy();
    expect(root.isConnected).toBe(false);
  });

  it('runs across in a horizontal meter', () => {
    const handle = mountLevel(host(), {read: () => ({channels: [{level: .3, peak: .6}]})}, {animate: false, orientation: 'horizontal'});
    expect(handle.element.dataset.orientation).toBe('horizontal');
    expect(handle.element.querySelector<HTMLElement>('[part="level-fill"]')!.style.width).toBe('30%');
    expect(handle.element.querySelector<HTMLElement>('[part="level-peak"]')!.style.left).toContain('60.00%');
    handle.destroy();
  });

  it('pulls read() once a frame while it animates, and stops when destroyed', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.push(callback); return frames.length; });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const read = vi.fn(() => ({channels: [{level: .1}]}));
    const handle = mountLevel(host(), {read});
    expect(read).toHaveBeenCalledTimes(1);
    frames.shift()!(0);
    frames.shift()!(16);
    expect(read).toHaveBeenCalledTimes(3);
    handle.destroy();
    expect(cancel).toHaveBeenCalled();
    frames.shift()?.(32);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('reports a failing read and keeps the object', () => {
    const onError = vi.fn();
    const handle = mountLevel(host(), {read: () => { throw new Error('no signal'); }}, {animate: false, onError});
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({message: 'no signal'}));
    expect(handle.element.isConnected).toBe(true);
    handle.destroy();
  });

  it('replaces the object already on its host', () => {
    const target = host();
    const first = mountLevel(target, {read: () => ({channels: []})}, {animate: false});
    const second = mountTrace(target, {read: () => undefined}, {animate: false});
    expect(first.element.isConnected).toBe(false);
    expect(second.element.isConnected).toBe(true);
    second.destroy();
    second.destroy();
    expect(target.querySelector('style')).toBeNull();
  });
});

describe('trace (DEC-111)', () => {
  it('draws the samples across the width round a centre rule', () => {
    const canvas = recordingCanvas(100, 50);
    const handle = mountTrace(host(), {read: () => ({samples: [0, 1, 0, -1, 0]})}, {animate: false});
    expect(handle.element.getAttribute('role')).toBe('img');
    expect(handle.element.getAttribute('aria-label')).toBe('Waveform');
    const lines = canvas.calls.filter((call) => call[0] === 'lineTo');
    // The rule, then four segments joining five samples.
    expect(lines).toHaveLength(1 + 4);
    expect(lines.at(-1)![1]).toBe(100);
    handle.destroy();
  });

  it('draws a dense window column by column, from its lowest to its highest sample', () => {
    const canvas = recordingCanvas(10, 20);
    const samples = Array.from({length: 1000}, (_, index) => (index % 2 ? 1 : -1));
    const handle = mountTrace(host(), {read: () => ({samples})}, {animate: false});
    // The rule, then one path: a move to the first column and two points for each.
    expect(canvas.count('moveTo')).toBe(1 + 1);
    expect(canvas.count('lineTo')).toBe(1 + 10 * 2 - 1);
    handle.destroy();
  });

  it('draws a flat line for nothing, and clamps what is out of range', () => {
    const canvas = recordingCanvas(10, 20);
    const handle = mountTrace(host(), {read: () => undefined}, {animate: false});
    expect(canvas.calls.filter((call) => call[0] === 'lineTo').at(-1)).toEqual(['lineTo', 10, 10]);
    handle.destroy();
    const clamped = recordingCanvas(10, 20);
    const second = mountTrace(host(), {read: () => ({samples: [Number.NaN, 9]})}, {animate: false});
    const ys = clamped.calls.filter((call) => call[0] === 'moveTo' || call[0] === 'lineTo').map((call) => call[2]!);
    expect(ys.every((y) => y >= 0 && y <= 20)).toBe(true);
    second.destroy();
  });
});

describe('spectroscope (DEC-111)', () => {
  it('draws a rule at each power of ten in range, and a line over its filled area', () => {
    const canvas = recordingCanvas(300, 60);
    const magnitudes = new Float32Array(1024);
    const handle = mountSpectroscope(host(), {read: () => ({magnitudes, sampleRate: 48000})}, {animate: false});
    // 100 Hz, 1 kHz and 10 kHz between 20 Hz and 20 kHz.
    expect(canvas.count('stroke')).toBe(3 + 1);
    expect(canvas.count('fill')).toBe(1);
    expect(handle.element.getAttribute('aria-label')).toBe('Spectrum');
    handle.destroy();
  });

  it('places a frequency by its ratio on a log axis, and by its hertz on a linear one', () => {
    const magnitudes = new Float32Array(1001);
    // 24 kHz over 1000 bins: bin 42 is about 1 kHz.
    magnitudes[42] = 1;
    const peakX = (scale: 'log' | 'linear'): number => {
      const canvas = recordingCanvas(300, 60);
      const handle = mountSpectroscope(host(), {read: () => ({magnitudes, sampleRate: 48000})}, {animate: false, scale, minFrequency: 100, maxFrequency: 10000});
      const line = canvas.calls.slice(canvas.calls.map((call) => call[0]).lastIndexOf('beginPath'));
      const points = line.filter((call) => call[0] === 'lineTo' || call[0] === 'moveTo');
      const top = points.reduce((best, call) => (call[2]! < best[2]! ? call : best));
      handle.destroy();
      vi.restoreAllMocks();
      return top[1]!;
    };
    // 1 kHz is half way along 100 Hz…10 kHz in ratio, and about a tenth along in hertz.
    expect(Math.abs(peakX('log') - 150)).toBeLessThanOrEqual(3);
    expect(Math.abs(peakX('linear') - 27)).toBeLessThanOrEqual(3);
  });
});

describe('history (DEC-111)', () => {
  it('draws a column for each value above zero, the newest at the right, and a dashed threshold', () => {
    const canvas = recordingCanvas(40, 20);
    const handle = mountHistory(host(), {read: () => ({values: [0, .5, 1, .25], threshold: .5})}, {animate: false});
    const bars = canvas.calls.filter((call) => call[0] === 'fillRect');
    expect(bars).toHaveLength(3);
    expect(bars.at(-1)![1]).toBe(30);
    expect(bars[1]).toEqual(['fillRect', 20, 0, 9, 20]);
    expect(canvas.calls.find((call) => call[0] === 'setLineDash')).toEqual(['setLineDash', 4, 3]);
    handle.destroy();
  });
});

describe('the signal stylesheet', () => {
  it('reads each canvas paint from a token through a property the canvas does not use, and hides nothing by scrolling', () => {
    expect(signalStyle).toContain('var(--wm-trace-ink');
    expect(signalStyle).toContain('caret-color: var(--wm-spectroscope-grid');
    expect(signalStyle).toContain('text-decoration-color: var(--wm-history-threshold');
    expect(signalStyle).not.toContain('overflow: auto');
    expect(signalStyle).not.toContain('overflow: scroll');
  });
});
