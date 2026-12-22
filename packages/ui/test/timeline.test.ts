// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  mountTimeline,
  timelineStyle,
  type TimelineBinding,
  type TimelineState,
} from '../src/timeline';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

class FakeTimeline implements TimelineBinding {
  state: TimelineState = {
    duration: 16,
    viewport: {start: 4, end: 12},
    playhead: 8,
    selection: {start: 6, end: 10},
    regions: [
      {id: 'intro', label: 'Intro', start: 2, end: 6, color: '#2255aa'},
      {id: 'verse', label: 'Verse', start: 7, end: 11, selected: true},
      {id: 'outro', label: 'Outro', start: 13, end: 16},
    ],
  };

  readonly subscribers = new Set<() => void>();
  readonly seek = vi.fn((position: number) => {
    this.state = {...this.state, playhead: position};
  });
  readonly selectRegion = vi.fn((id: string) => {
    this.state = {
      ...this.state,
      regions: this.state.regions.map((region) => ({
        ...region,
        selected: region.id === id,
      })),
    };
  });

  snapshot(): TimelineState {
    return this.state;
  }

  subscribe(notify: () => void): () => void {
    this.subscribers.add(notify);
    return () => this.subscribers.delete(notify);
  }

  notify(): void {
    for (const subscriber of this.subscribers) subscriber();
  }
}

describe('mountTimeline', () => {
  it('renders clipped regions, ruler, selection and playhead with stable parts', () => {
    const host = document.createElement('div');
    const binding = new FakeTimeline();
    const handle = mountTimeline(host, binding, {
      label: 'Arrangement',
      majorStep: 2,
      formatPosition: (position) => `${position} beats`,
    });

    expect(handle.element.getAttribute('aria-label')).toBe('Arrangement');
    expect(handle.element.getAttribute('part')).toBe('root timeline-root');
    expect(handle.ruler.querySelectorAll('[part~="tick"]')).toHaveLength(5);
    expect(handle.lane.querySelectorAll('[part~="region"]')).toHaveLength(2);
    expect(handle.lane.querySelector('[data-region-id="intro"]')?.getAttribute('style')).toContain('width: 25%');
    expect(handle.lane.querySelector('[data-region-id="verse"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(handle.lane.querySelector<HTMLElement>('[part~="selection"]')?.style.left).toBe('25%');
    expect(handle.lane.querySelector<HTMLElement>('[part~="selection"]')?.style.width).toBe('50%');
    expect(handle.lane.querySelector<HTMLElement>('[part~="playhead"]')?.style.left).toBe('50%');
    expect(handle.seek.hidden).toBe(false);
    expect(handle.seek.value).toBe('8');
    expect(handle.seek.getAttribute('aria-valuetext')).toBe('8 beats');
  });

  it('seeks by pointer and native range and selects a region additively', async () => {
    const host = document.createElement('div');
    const binding = new FakeTimeline();
    const handle = mountTimeline(host, binding, {
      majorStep: 4,
      keyboardStep: 1,
    });
    vi.spyOn(handle.lane, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 0,
      left: 100,
      right: 500,
      top: 0,
      bottom: 100,
      width: 400,
      height: 100,
      toJSON: () => ({}),
    });

    handle.lane.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      clientX: 200,
    }));
    await Promise.resolve();
    expect(binding.seek).toHaveBeenCalledWith(6);

    handle.seek.value = '7';
    handle.seek.dispatchEvent(new Event('input', {bubbles: true}));
    await Promise.resolve();
    expect(binding.seek).toHaveBeenLastCalledWith(7);

    const verse = handle.lane.querySelector<HTMLButtonElement>('[data-region-id="verse"]')!;
    verse.dispatchEvent(new MouseEvent('click', {bubbles: true, ctrlKey: true}));
    await Promise.resolve();
    expect(binding.selectRegion).toHaveBeenCalledWith('verse', {additive: true});
  });

  it('seeks to a bar label exactly and follows the pointer between ticks on an enabled lane', () => {
    const binding = new FakeTimeline();
    binding.state.ticks = [{id: 'bar', position: 6, label: '3'}];
    const handle = mountTimeline(document.createElement('div'), binding);
    vi.spyOn(handle.ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 400, 30));
    const click = (target: Element, clientX: number) =>
      target.dispatchEvent(new MouseEvent('click', {bubbles: true, clientX}));
    click(handle.ruler.querySelector('[part~="tick-label"]')!, 208);
    expect(binding.seek).toHaveBeenLastCalledWith(6);
    click(handle.ruler, 330);
    expect(binding.seek).toHaveBeenLastCalledWith(8.6);
    binding.state.disabled = true;
    handle.update();
    click(handle.ruler.querySelector('[part~="tick"]')!, 200);
    expect(binding.seek).toHaveBeenCalledTimes(2);
    handle.destroy();
  });

  it('updates from subscriptions and preserves caller DOM across remounts', async () => {
    const host = document.createElement('div');
    const caller = document.createElement('span');
    caller.textContent = 'caller';
    host.append(caller);
    const firstBinding = new FakeTimeline();
    const first = mountTimeline(host, firstBinding);

    firstBinding.state = {...firstBinding.state, playhead: 10};
    firstBinding.notify();
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    expect(first.lane.querySelector<HTMLElement>('[part~="playhead"]')?.style.left).toBe('75%');

    const secondBinding = new FakeTimeline();
    const second = mountTimeline(host, secondBinding);
    expect(host.contains(caller)).toBe(true);
    expect(host.querySelectorAll('.wui-timeline')).toHaveLength(1);
    expect(firstBinding.subscribers.size).toBe(0);
    expect(secondBinding.subscribers.size).toBe(1);

    first.destroy();
    expect(host.querySelectorAll('.wui-timeline')).toHaveLength(1);
    second.destroy();
    second.destroy();
    expect(host.contains(caller)).toBe(true);
    expect(secondBinding.subscribers.size).toBe(0);
  });

  it('keeps structural nodes across playhead paints and supports ticks, markers and loops', () => {
    const host = document.createElement('div');
    const binding = new FakeTimeline();
    binding.state = {
      ...binding.state,
      ticks: [
        {id: 'bar-2', position: 4, label: '2'},
        {id: 'beat-9', position: 8.5, level: 'minor'},
        {id: 'bar-4', position: 12, label: '4'},
      ],
      loop: {start: 5, end: 9},
      regions: [
        ...binding.state.regions,
        {id: 'cue', label: 'Cue', start: 9},
        {id: 'cue', label: 'Duplicate ignored', start: 10},
      ],
    };
    const handle = mountTimeline(host, binding);
    const tick = handle.ruler.querySelector('[data-tick-id="beat-9"]');
    const region = handle.regionElement('verse');
    const marker = handle.regionElement('cue');

    expect(handle.ruler.querySelectorAll('[part~="tick"]')).toHaveLength(3);
    expect(tick?.getAttribute('data-level')).toBe('minor');
    expect(marker?.getAttribute('part')).toContain('marker');
    expect(marker?.style.width).toContain('--wm-timeline-marker-width');
    expect(handle.lane.querySelector<HTMLElement>('[part~="loop"]')?.style.left).toBe('12.5%');

    binding.state = {...binding.state, playhead: 9};
    handle.update();
    expect(handle.ruler.querySelector('[data-tick-id="beat-9"]')).toBe(tick);
    expect(handle.regionElement('verse')).toBe(region);

    binding.state = {...binding.state, playhead: 15};
    handle.update();
    expect(handle.lane.querySelector('[part~="playhead"]')).toBeNull();
    expect(handle.seek.value).toBe('12');
  });

  it('supports a read-only timeline and contains binding failures', async () => {
    const host = document.createElement('div');
    const error = new Error('seek failed');
    const onError = vi.fn(() => {
      throw new Error('reporter failed');
    });
    const readOnly: TimelineBinding = {
      snapshot: () => ({duration: 4, playhead: 1, regions: []}),
    };
    const readOnlyHandle = mountTimeline(host, readOnly);
    expect(readOnlyHandle.seek.hidden).toBe(true);
    expect(readOnlyHandle.seek.disabled).toBe(true);

    const failing: TimelineBinding = {
      snapshot: () => ({duration: 4, playhead: 1, regions: []}),
      seek: () => Promise.reject(error),
    };
    const handle = mountTimeline(host, failing, {onError});
    vi.spyOn(handle.lane, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      right: 100,
      top: 0,
      bottom: 20,
      width: 100,
      height: 20,
      toJSON: () => ({}),
    });
    handle.lane.dispatchEvent(new MouseEvent('click', {clientX: 50}));
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith(error);

    handle.seek.value = '3';
    handle.seek.dispatchEvent(new Event('input', {bubbles: true}));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    expect(handle.seek.value).toBe('1');
  });
});

describe('timeline grid (DEC-180)', () => {
  it('stands at the ruler’s own ticks, wherever they are, and follows them', () => {
    const host = document.createElement('div');
    document.body.append(host);
    let state: TimelineState = {
      duration: 8, regions: [{id: 'a', start: 0, end: 8}],
      ticks: [
        {id: 'one', position: 0, label: '1', level: 'major'},
        {id: 'beat', position: 1.3, label: '', level: 'minor'},
        {id: 'two', position: 2.6, label: '2', level: 'major'},
      ],
    };
    const handle = mountTimeline(host, {snapshot: () => state});
    const places = (root: Element, part: string) => [...root.querySelectorAll<HTMLElement>(`[part~="${part}"]`)]
      .map((node) => [node.style.left, node.dataset.level, node.dataset.edge ?? '']);
    expect(places(handle.lane, 'timeline-line')).toEqual([['0%', 'major', 'true'], ['16.25%', 'minor', ''], ['32.5%', 'major', '']]);
    expect(places(handle.lane, 'timeline-line')).toEqual(places(handle.ruler, 'timeline-tick'));
    // Without ticks of its own a timeline rules itself, and the lane with it.
    state = {...state, ticks: undefined, viewport: {start: 2, end: 6}};
    handle.update();
    expect(places(handle.lane, 'timeline-line')).toEqual(places(handle.ruler, 'timeline-tick'));
    expect(places(handle.lane, 'timeline-line').length).toBeGreaterThan(3);
    // The lines lie behind the regions, and the regions are redrawn over the same layer.
    expect(handle.lane.firstElementChild!.getAttribute('part')).toContain('timeline-grid');
    expect(handle.regionElement('a')!.compareDocumentPosition(handle.lane.firstElementChild!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(timelineStyle).not.toContain('background-size');
    handle.destroy();
  });

  it('draws a tick that names no place short, clear of the labels', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountTimeline(host, {snapshot: () => ({duration: 4, regions: [], ticks: [{id: 'a', position: 1, label: ''}]})});
    expect(handle.ruler.querySelector<HTMLElement>('[part~="timeline-tick"]')!.dataset.labelVisible).toBe('false');
    expect(timelineStyle).toContain('.wui-timeline__tick[data-label-visible="false"]');
    handle.destroy();
  });
});

describe('mountTimeline with lane false (DEC-138)', () => {
  it('draws the ruler alone, its playhead running down the ruler, with no seek control or regions', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const state: TimelineState = {
      duration: 16, viewport: {start: 0, end: 16}, playhead: 4, regions: [{id: 'intro', start: 0, end: 4}],
      ticks: [{id: 'bar-1', position: 0, label: '1'}, {id: 'bar-2', position: 4, label: '2'}, {id: 'beat-2.2', position: 5, label: '2.2', level: 'minor'}],
    };
    const seek = vi.fn();
    const handle = mountTimeline(host, {snapshot: () => state, seek}, {lane: false, surface: 'none', label: 'Bars'});
    handle.ruler.querySelector<HTMLElement>('[part~="timeline-tick-label"]')!.click();
    expect(seek).not.toHaveBeenCalled();
    const root = host.querySelector<HTMLElement>('.wui-timeline')!;
    expect(root.dataset.lane).toBe('false');
    expect(root.style.padding).toBe('0px');
    expect([...root.children]).toEqual([handle.ruler]);
    expect(host.querySelector('input')).toBeNull();
    expect(host.querySelector('[part~="timeline-region"]')).toBeNull();
    expect([...handle.ruler.querySelectorAll('[part~="timeline-tick-label"]')].map((label) => label.textContent)).toEqual(['1', '2', '2.2']);
    const playhead = handle.ruler.querySelector<HTMLElement>('.wui-timeline__playhead')!;
    expect(playhead.style.left).toBe('25%');
    // A playhead outside the range is hidden, as with a lane.
    state.playhead = -1;
    handle.update();
    expect(handle.ruler.querySelector('.wui-timeline__playhead')).toBeNull();
    expect(timelineStyle).toContain('[data-lane="false"]');
    handle.destroy();
  });
});

describe('timeline ruler label layout', () => {
  function measuredRuler() {
    let resize = (): void => {};
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback; }
      observe(): void {}
      disconnect = disconnect;
    });
    const binding = new FakeTimeline();
    binding.state = {
      duration: 100,
      playhead: 42,
      ticks: Array.from({length: 21}, (_, index) => ({id: `tick-${index}`, position: index * 5, label: `Measure ${index + 1}`})),
      regions: [{id: 'long', start: 0, end: 100, label: 'Complete region label'}],
    };
    const snapshot = vi.spyOn(binding, 'snapshot');
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountTimeline(host, binding, {formatPosition: (position) => `${position} complete units`});
    let width = 200;
    let labelWidth = 64;
    const readWidth = vi.fn(() => width);
    Object.defineProperty(handle.ruler, 'clientWidth', {get: readWidth});
    const labels = [...handle.ruler.querySelectorAll<HTMLElement>('[part~="tick-label"]')];
    const measures = labels.map((label) => vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() => ({width: labelWidth}) as DOMRect));
    const visible = () => labels.filter((label) => label.style.visibility === 'visible');
    const checkBounds = () => {
      const intervals = visible().map((label) => {
        const tick = label.parentElement!;
        const left = parseFloat(tick.style.left) / 100 * width + parseFloat(label.style.left);
        return {left, right: left + labelWidth};
      }).sort((a, b) => a.left - b.left);
      intervals.forEach((interval, index) => {
        expect(interval.left).toBeGreaterThanOrEqual(0);
        expect(interval.right).toBeLessThanOrEqual(width);
        if (index > 0) expect(interval.left).toBeGreaterThan(intervals[index - 1]!.right);
      });
    };
    return {binding, snapshot, handle, labels, measures, readWidth, visible, checkBounds, resize, disconnect,
      width: (value: number) => {width = value;}, labelWidth: (value: number) => {labelWidth = value;}};
  }

  it('thins labels without losing ticks or full descriptions and restores density after resize', () => {
    const test = measuredRuler();
    const region = test.handle.regionElement('long');
    const snapshots = test.snapshot.mock.calls.length;
    test.resize();
    const narrow = test.visible().length;
    expect(narrow).toBeGreaterThan(1);
    expect(narrow).toBeLessThan(test.labels.length);
    expect(test.labels[0]!.style.visibility).toBe('visible');
    expect(test.labels[test.labels.length - 1]!.style.visibility).toBe('visible');
    test.checkBounds();
    expect(test.handle.ruler.querySelectorAll('[part~="tick"]')).toHaveLength(21);
    expect(test.labels.map((label) => label.textContent)).toEqual(test.binding.state.ticks!.map((tick) => tick.label));
    expect(test.labels[10]!.parentElement!.title).toBe('Measure 11');
    expect(region?.getAttribute('aria-label')).toBe('Complete region label');
    expect(test.handle.seek.getAttribute('aria-valuetext')).toBe('42 complete units');
    test.width(800);
    test.resize();
    expect(test.visible().length).toBeGreaterThan(narrow);
    test.checkBounds();
    expect(test.snapshot).toHaveBeenCalledTimes(snapshots);
    expect(test.handle.regionElement('long')).toBe(region);
    const wide = test.visible().length;
    test.labelWidth(130);
    test.resize();
    expect(test.visible().length).toBeLessThan(wide);
    test.checkBounds();
    const reads = test.measures.map((measure) => measure.mock.calls.length);
    test.handle.destroy();
    expect(test.disconnect).toHaveBeenCalledOnce();
    test.resize();
    expect(test.measures.map((measure) => measure.mock.calls.length)).toEqual(reads);
    vi.unstubAllGlobals();
    test.handle.element.parentElement?.remove();
  });

  it('does not measure ruler labels on ordinary playhead updates', () => {
    const test = measuredRuler();
    test.resize();
    const widths = test.readWidth.mock.calls.length;
    const labels = test.measures.map((measure) => measure.mock.calls.length);
    test.binding.state = {...test.binding.state, playhead: 60};
    test.handle.update();
    expect(test.readWidth).toHaveBeenCalledTimes(widths);
    expect(test.measures.map((measure) => measure.mock.calls.length)).toEqual(labels);
    test.width(20);
    test.resize();
    expect(test.visible()).toHaveLength(0);
    test.width(200);
    test.resize();
    expect(test.visible().length).toBeGreaterThan(0);
    test.handle.destroy();
    vi.unstubAllGlobals();
  });

  it('prioritizes major labels over nearby minor labels and supports the resize fallback', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const host = document.createElement('div');
    const handle = mountTimeline(host, {snapshot: () => ({duration: 100, regions: [], ticks: [
      {id: 'minor-start', position: 0, label: 'near cue', level: 'minor'},
      {id: 'major-start', position: 5, label: 'Cue', level: 'major'},
      {id: 'minor-end', position: 96, label: 'near end', level: 'minor'},
      {id: 'major-end', position: 100, label: 'End', level: 'major'},
    ]})});
    Object.defineProperty(handle.ruler, 'clientWidth', {value: 200});
    for (const label of handle.ruler.querySelectorAll<HTMLElement>('[part~="tick-label"]')) {
      vi.spyOn(label, 'getBoundingClientRect').mockReturnValue({width: 60} as DOMRect);
    }
    window.dispatchEvent(new Event('resize'));
    expect(handle.ruler.querySelector('[data-tick-id="major-start"]')?.getAttribute('data-label-visible')).toBe('true');
    expect(handle.ruler.querySelector('[data-tick-id="major-end"]')?.getAttribute('data-label-visible')).toBe('true');
    expect(handle.ruler.querySelector('[data-tick-id="minor-start"]')?.getAttribute('data-label-visible')).toBe('false');
    expect(handle.ruler.querySelector('[data-tick-id="minor-end"]')?.getAttribute('data-label-visible')).toBe('false');
    const remove = vi.spyOn(window, 'removeEventListener');
    handle.destroy();
    expect(remove.mock.calls.some(([event]) => event === 'resize')).toBe(true);
    vi.unstubAllGlobals();
  });
});

it('keeps tiny ranged-region hit boxes proportional while retaining point-marker minimums', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountTimeline(host, {
    snapshot: () => ({duration: 100, regions: [
      {id: 'small', start: 0, end: 0.1, label: 'A complete tiny region name'},
      {id: 'next', start: 0.1, end: 0.2, label: 'Its adjacent region'},
      {id: 'marker', start: 40, label: 'A point marker'},
    ]}),
    selectRegion: vi.fn(),
  });
  const small = handle.regionElement('small')!;
  const next = handle.regionElement('next')!;
  const marker = handle.regionElement('marker')!;
  expect(small.style.width).toBe('0.1%');
  expect(next.style.left).toBe('0.1%');
  for (const region of [small, next]) {
    const style = getComputedStyle(region);
    expect(Number.parseFloat(style.minWidth)).toBe(0);
    expect(style.padding).toBe('0px');
    expect(style.borderWidth).toBe('0px');
    expect(style.boxSizing).toBe('border-box');
    expect(style.overflow).toBe('hidden');
  }
  expect(small.getAttribute('aria-label')).toBe('A complete tiny region name');
  expect(getComputedStyle(marker).minWidth).toBe('2px');
  expect(timelineStyle).toContain('outline: 1px solid CanvasText');
  expect(timelineStyle).toContain('outline-offset: -1px');
  handle.destroy();
});

describe('timeline regions (Visual design → Controls)', () => {
  it('are unfilled until one is the current region, which is inverted; a coloured region keeps its colour', () => {
    const rule = (selector: string) => {
      const from = timelineStyle.indexOf(`:where(${selector}) {`);
      return timelineStyle.slice(from, timelineStyle.indexOf('}', from));
    };
    expect(rule('.wui-timeline__region')).toContain('var(--wm-timeline-region, var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)))');
    expect(rule('.wui-timeline__region[aria-pressed="true"]')).toContain('var(--wm-timeline-region-selected, var(--wm-accent, light-dark(#111, #eee)))');
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountTimeline(host, {
      snapshot: () => ({duration: 8, playhead: 0, regions: [{id: 'a', start: 0, end: 4, selected: true}, {id: 'b', start: 4, end: 8, color: '#2255aa'}]}),
      selectRegion: () => undefined,
    });
    expect([handle.regionElement('a')?.dataset.colored, handle.regionElement('b')?.dataset.colored]).toEqual([undefined, 'true']);
    expect(handle.regionElement('a')?.getAttribute('aria-pressed')).toBe('true');
    handle.destroy();
  });
});
