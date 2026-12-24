// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {declaredStyle} from '../../../test/declared-style';
import {mountHistory, mountLevel, mountSpectroscope, mountSteps, mountTrace, signalStyle} from '../src/signal';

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
    lineWidth: 0, strokeStyle: '', fillStyle: '', lineJoin: '', globalAlpha: 1,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
  return {calls, count: (name: string) => calls.filter((call) => call[0] === name).length};
}

describe('level (DEC-114)', () => {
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

  it('is a ladder of rungs in a frame of its own, and shows a held peak only while it stands clear of the level (DEC-181)', () => {
    let channel = {level: .5, peak: .505};
    const handle = mountLevel(host(), {read: () => ({channels: [channel]})}, {animate: false});
    const peak = handle.element.querySelector<HTMLElement>('[part="level-peak"]')!;
    // On the top rung the peak would only thicken it.
    expect(peak.hidden).toBe(true);
    channel = {level: .4, peak: .5};
    handle.redraw();
    expect(peak.hidden).toBe(false);
    expect(handle.element.dataset.surface).toBe('default');
    handle.destroy();
    expect(mountLevel(host(), {read: () => ({channels: []})}, {animate: false, surface: 'none'}).element.dataset.surface).toBe('none');
    // The lit rungs and the unlit ones are one ladder from one end, so they line up.
    for (const token of ['--wm-level-track', '--wm-level-fill'])
      expect(signalStyle).toContain(`repeating-linear-gradient(var(--wui-level-axis, to top), var(${token}`);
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

describe('trace (DEC-114)', () => {
  it('draws the samples across the width round a centre rule', () => {
    const canvas = recordingCanvas(100, 50);
    const handle = mountTrace(host(), {read: () => ({samples: [0, 1, 0, -1, 0]})}, {animate: false});
    expect(handle.element.getAttribute('role')).toBe('img');
    expect(handle.element.getAttribute('aria-label')).toBe('Waveform');
    const lines = canvas.calls.filter((call) => call[0] === 'lineTo');
    // The centre rule; a graticule of two rows and three columns; the shade between the wave and the centre, four
    // segments and back along the centre; then four segments joining five samples.
    expect(lines).toHaveLength(1 + 5 + (4 + 2) + 4);
    expect(canvas.count('fill')).toBe(1);
    expect(lines.slice(6, 12).slice(-2)).toEqual([['lineTo', 100, 25], ['lineTo', 0, 25]]);
    expect(lines.at(-1)![1]).toBe(100);
    handle.destroy();
  });

  it('draws a dense window column by column, from its lowest to its highest sample', () => {
    const canvas = recordingCanvas(10, 20);
    const samples = Array.from({length: 1000}, (_, index) => (index % 2 ? 1 : -1));
    const handle = mountTrace(host(), {read: () => ({samples})}, {animate: false, divisions: 0});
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

describe('spectroscope (DEC-114)', () => {
  it('draws a rule at each power of ten in range, and a line over its filled area', () => {
    const canvas = recordingCanvas(300, 60);
    const magnitudes = new Float32Array(1024);
    const handle = mountSpectroscope(host(), {read: () => ({magnitudes, sampleRate: 48000})}, {animate: false});
    // 100 Hz, 1 kHz and 10 kHz between 20 Hz and 20 kHz, and the quarters of the height, in one path of dots; then the line.
    expect(canvas.count('stroke')).toBe(1 + 1);
    const grid = canvas.calls.slice(0, canvas.calls.findIndex((call) => call[0] === 'stroke')).filter((call) => call[0] === 'moveTo');
    expect(grid).toHaveLength(3 + 3);
    expect(grid.slice(3).map((call) => call[1])).toEqual([70.5, 170.5, 270.5]);
    expect(canvas.count('fill')).toBe(1);
    expect(handle.element.getAttribute('aria-label')).toBe('Spectrum');
    handle.destroy();
  });

  it('keeps the height of a peak narrower than a pixel, and never draws past the values it joins (DEC-181)', () => {
    const heights = (magnitudes: Float32Array, options: {minFrequency: number; maxFrequency: number}) => {
      const canvas = recordingCanvas(100, 60);
      const handle = mountSpectroscope(host(), {read: () => ({magnitudes, sampleRate: 48000})}, {animate: false, ...options});
      const line = canvas.calls.slice(canvas.calls.map((call) => call[0]).lastIndexOf('beginPath')).filter((call) => call[0] === 'lineTo' || call[0] === 'moveTo');
      handle.destroy();
      vi.restoreAllMocks();
      // The line keeps two pixels from the edges: back to 0…1.
      return line.map((call) => (58 - call[2]!) / 56);
    };
    // Some twenty bins to a pixel at 10 kHz: wherever the lone bin falls in its pixel, it is drawn whole.
    for (const bin of [700, 701, 703, 707, 711]) {
      const magnitudes = new Float32Array(2049);
      magnitudes[bin] = 1;
      expect(Math.max(...heights(magnitudes, {minFrequency: 20, maxFrequency: 20000})), `bin ${bin}`).toBeCloseTo(1, 6);
    }
    // Some fifty pixels to a bin: a curve runs through the values and stays between them.
    const few = new Float32Array(2049).fill(.2);
    few[5] = .8;
    const drawn = heights(few, {minFrequency: 40, maxFrequency: 90});
    expect(Math.max(...drawn)).toBeLessThanOrEqual(.8 + 1e-6);
    expect(Math.min(...drawn)).toBeGreaterThanOrEqual(.2 - 1e-6);
    const rising = drawn.slice(0, drawn.indexOf(Math.max(...drawn)));
    expect(rising.every((value, index) => index === 0 || value >= rising[index - 1]! - 1e-9)).toBe(true);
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

describe('history (DEC-114)', () => {
  it('draws a column for each value above zero, the newest at the right, and a dashed threshold', () => {
    const canvas = recordingCanvas(40, 20);
    const handle = mountHistory(host(), {read: () => ({values: [0, .5, 1, .25], threshold: .5})}, {animate: false});
    const bars = canvas.calls.filter((call) => call[0] === 'fillRect');
    // A shade and a line at its top for each of three values, and the square at the newest, whole inside the plot.
    expect(bars).toEqual([
      ['fillRect', 10, 10, 8, 10], ['fillRect', 10, 10, 8, 2],
      ['fillRect', 20, 0, 8, 20], ['fillRect', 20, 0, 8, 2],
      ['fillRect', 30, 15, 8, 5], ['fillRect', 30, 15, 8, 2], ['fillRect', 31.5, 13.5, 5, 5],
    ]);
    expect(canvas.calls.filter((call) => call[0] === 'setLineDash' && call.length > 1)).toEqual([['setLineDash', 1, 4], ['setLineDash', 4, 3]]);
    handle.destroy();
  });

  it('draws what is under the threshold muted, and older columns fainter (DEC-181)', () => {
    const canvas = recordingCanvas(40, 20);
    const context = HTMLCanvasElement.prototype.getContext.call(document.createElement('canvas'), '2d') as unknown as {fillRect: unknown; fillStyle: string; globalAlpha: number};
    const lines: [string, number][] = [];
    context.fillRect = (_x: number, _y: number, _width: number, height: number) => { if (height === 2) lines.push([context.fillStyle, context.globalAlpha]); };
    const handle = mountHistory(host(), {read: () => ({values: [.9, .2, .2, .9], threshold: .5})}, {animate: false});
    expect(lines.map(([paint]) => paint)).toEqual(['#111', '#777', '#777', '#111']);
    expect(lines.map(([, alpha]) => alpha)).toEqual([...lines.map(([, alpha]) => alpha)].sort((a, b) => a - b));
    expect(lines.at(-1)![1]).toBe(1);
    expect(canvas.count('stroke')).toBeGreaterThan(0);
    handle.destroy();
  });
});

describe('cursors, levels, held lines, peaks and marks (DEC-119)', () => {
  const key = (target: Element, name: string) => target.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));

  it('makes a trace a slider when its binding can set the cursor, and draws the cursor and a level line', () => {
    const canvas = recordingCanvas(100, 50);
    let cursor = .25;
    const setCursor = vi.fn((position: number) => { cursor = position; });
    const handle = mountTrace(host(), {read: () => ({samples: [0, 1, 0], level: .5, cursor, cursorText: `${cursor.toFixed(2)} of the window`}), setCursor}, {animate: false, label: 'Inspect time'});
    const root = handle.element;
    expect(root.getAttribute('role')).toBe('slider');
    expect(root.getAttribute('aria-label')).toBe('Inspect time');
    expect(root.tabIndex).toBe(0);
    expect(root.getAttribute('aria-valuenow')).toBe('25');
    expect(root.getAttribute('aria-valuetext')).toBe('0.25 of the window');
    // The dotted grid, the dashed level, then the dotted cursor a quarter of the way across, its square on the wave.
    const dashes = canvas.calls.filter((call) => call[0] === 'setLineDash' && call.length > 1);
    expect(dashes).toEqual([['setLineDash', 1, 4], ['setLineDash', 4, 3], ['setLineDash', 1, 3]]);
    // Half way up the first of two segments: from the middle, 25, to the top of the reach, 2.
    expect(canvas.calls.find((call) => call[0] === 'fillRect')).toEqual(['fillRect', 23, 13.5 - 2.5, 5, 5]);
    expect(canvas.calls.filter((call) => call[0] === 'moveTo').at(-1)).toEqual(['moveTo', 25.5, 0]);
    key(root, 'ArrowRight');
    expect(setCursor).toHaveBeenLastCalledWith(.26);
    key(root, 'End');
    expect(setCursor).toHaveBeenLastCalledWith(1);
    handle.redraw();
    key(root, 'PageDown');
    expect(setCursor).toHaveBeenLastCalledWith(.9);
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({left: 0, top: 0, width: 100, height: 50} as DOMRect);
    root.dispatchEvent(new MouseEvent('pointerdown', {clientX: 40, button: 0, bubbles: true}));
    expect(setCursor).toHaveBeenLastCalledWith(.4);
    handle.destroy();
    setCursor.mockClear();
    key(root, 'Home');
    expect(setCursor).not.toHaveBeenCalled();
  });

  it('keeps a trace without setCursor an image, and divides it into a graticule', () => {
    const canvas = recordingCanvas(100, 50);
    const handle = mountTrace(host(), {read: () => ({samples: [0, 0]})}, {animate: false, divisions: 4});
    expect(handle.element.getAttribute('role')).toBe('img');
    expect(handle.element.tabIndex).toBe(-1);
    // The centre rule; two more rows and three columns in sparse dots; then the trace.
    expect(canvas.count('stroke')).toBe(1 + 1 + 1);
    expect(canvas.calls.filter((call) => call[0] === 'setLineDash')).toEqual([['setLineDash', 1, 4], ['setLineDash']]);
    expect(canvas.count('moveTo')).toBe(1 + (2 + 3) + 1 + 1);
    handle.destroy();
  });

  it('moves a spectroscope cursor along its log axis in hertz, and draws held magnitudes behind the line', () => {
    const canvas = recordingCanvas(300, 60);
    const magnitudes = new Float32Array(1024);
    const setCursor = vi.fn();
    const handle = mountSpectroscope(host(), {read: () => ({magnitudes, sampleRate: 48000, held: magnitudes, cursor: 1000}), setCursor}, {animate: false, minFrequency: 100, maxFrequency: 10000});
    const root = handle.element;
    // 1 kHz is half way along 100 Hz…10 kHz.
    expect(root.getAttribute('aria-valuenow')).toBe('50');
    expect(canvas.calls.filter((call) => call[0] === 'setLineDash' && call.length > 1)).toEqual([['setLineDash', 1, 4], ['setLineDash', 1, 3]]);
    // The grid, the held line, the spectrum and the cursor.
    expect(canvas.count('stroke')).toBe(4);
    key(root, 'Home');
    expect(setCursor).toHaveBeenLastCalledWith(100);
    key(root, 'End');
    expect(setCursor.mock.lastCall![0]).toBeCloseTo(10000, 6);
    handle.destroy();
  });

  it('draws a history\'s marked columns in the mark ink and a tick at each peak', () => {
    const canvas = recordingCanvas(40, 20);
    const handle = mountHistory(host(), {read: () => ({values: [.5, .5], peaks: [1, .75], marks: [false, true]})}, {animate: false});
    const rects = canvas.calls.filter((call) => call[0] === 'fillRect');
    // A shade, its line and a hairline at its peak; then a marked column, filled, its peak and the newest one's square.
    expect(rects).toEqual([
      ['fillRect', 0, 10, 18, 10], ['fillRect', 0, 10, 18, 2], ['fillRect', 0, 0, 18, 1],
      ['fillRect', 20, 10, 18, 10], ['fillRect', 20, 5, 18, 1], ['fillRect', 26.5, 8.5, 5, 5],
    ]);
    handle.destroy();
  });
});

describe('the signal stylesheet', () => {
  it('reads each canvas paint from a token through a property the canvas does not use, and hides nothing by scrolling', () => {
    expect(signalStyle).toContain('var(--wm-trace-ink');
    expect(signalStyle).toContain('caret-color: var(--wm-spectroscope-grid');
    expect(signalStyle).toContain('text-decoration-color: var(--wm-history-threshold');
    expect(signalStyle).toContain('border-right-color: var(--wm-trace-cursor');
    expect(signalStyle).toContain('border-left-color: var(--wm-spectroscope-held');
    expect(signalStyle).toContain('border-left-color: var(--wm-history-mark');
    expect(signalStyle).toContain('border-top-color: var(--wm-history-peak');
    expect(signalStyle).not.toContain('overflow: auto');
    expect(signalStyle).not.toContain('overflow: scroll');
  });

  it('lays the canvas under a cursor that can be moved, so that Safari shows its focus outline', () => {
    const roots = [
      mountTrace(host(), {read: () => ({samples: [0, 1], cursor: .5}), setCursor: () => {}}, {animate: false}).element,
      mountSpectroscope(host(), {read: () => ({magnitudes: new Float32Array(4), sampleRate: 48000, cursor: 1000}), setCursor: () => {}}, {animate: false}).element,
    ];
    for (const root of roots) expect([declaredStyle(root, 'isolation'), declaredStyle(root.querySelector('canvas')!, 'z-index')]).toEqual(['isolate', '-1']);
  });
});

describe('mountSteps (DEC-131)', () => {
  it('draws a cell for each step, the current one marked and the accented ones filled, and names where it is', () => {
    const state = {count: 4, current: 0, accents: [0] as number[]};
    const steps = mountSteps(host(), {read: () => state}, {animate: false, label: 'Beat'});
    const cells = () => [...steps.element.querySelectorAll<HTMLElement>('[part~="steps-step"]')];
    expect(cells()).toHaveLength(4);
    expect(cells().map((cell) => [cell.hasAttribute('data-current'), cell.hasAttribute('data-accent')])).toEqual([[true, true], [false, false], [false, false], [false, false]]);
    expect([steps.element.getAttribute('role'), steps.element.getAttribute('aria-label')]).toEqual(['img', 'Beat: 1 of 4']);
    state.current = 2;
    steps.redraw();
    expect(cells().map((cell) => cell.hasAttribute('data-current'))).toEqual([false, false, true, false]);
    expect(steps.element.getAttribute('aria-label')).toBe('Beat: 3 of 4');
    // Outside the steps none is lit; a new count redraws the cells.
    Object.assign(state, {count: 3, current: -1});
    steps.redraw();
    expect(cells()).toHaveLength(3);
    expect(cells().some((cell) => cell.hasAttribute('data-current'))).toBe(false);
    expect(steps.element.getAttribute('aria-label')).toBe('Beat');
    steps.destroy();
    expect(steps.element.isConnected).toBe(false);
  });

  it('keeps its cells while nothing changes, and inverts the current step in its stylesheet', () => {
    const steps = mountSteps(host(), {read: () => ({count: 2, current: 1})}, {animate: false});
    const first = steps.element.firstElementChild;
    steps.redraw();
    expect(steps.element.firstElementChild).toBe(first);
    expect(signalStyle).toContain('.wui-steps__step[data-current]');
    expect(signalStyle).toContain('--wm-steps-current');
    // Framed alone; a host that frames it asks for none.
    expect(steps.element.dataset.surface).toBe('default');
    expect(mountSteps(host(), {read: () => ({count: 2, current: 0})}, {animate: false, surface: 'none'}).element.dataset.surface).toBe('none');
  });
});

