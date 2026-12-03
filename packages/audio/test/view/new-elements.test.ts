// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  AudioLiveViewElement,
  defineAudioLiveViewElement,
} from '../../src/view/element/index';

defineAudioLiveViewElement();

const flush = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 0));

/** Records every 2D call so a canvas-free jsdom can still assert drawing. */
interface RecordingContext {
  calls: string[];
  fillRect: ReturnType<typeof vi.fn>;
  fillText: ReturnType<typeof vi.fn>;
}

const contexts: RecordingContext[] = [];

function installCanvas(): void {
  const proto = globalThis.HTMLCanvasElement.prototype as unknown as {
    getContext: (id: string) => unknown;
  };
  vi.spyOn(proto, 'getContext').mockImplementation(function getContext() {
    const calls: string[] = [];
    const record =
      (name: string) =>
      (...args: unknown[]) => {
        calls.push(`${name}:${args.join(',')}`);
      };
    const context: RecordingContext = {
      calls,
      fillRect: vi.fn(record('fillRect')),
      fillText: vi.fn(record('fillText')),
    };
    contexts.push(context);
    return {
      ...context,
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;
  });
}

/** jsdom reports zero-sized boxes; give the elements a believable one. */
function sizeElements(width = 200, height = 40): void {
  vi.spyOn(globalThis.HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(globalThis.HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
  vi.spyOn(globalThis.Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    toJSON: () => ({}),
  } as DOMRect);
}

beforeEach(() => {
  contexts.length = 0;
  installCanvas();
  sizeElements();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount<T extends HTMLElement>(tag: string, attrs: Record<string, string> = {}): T {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

it('frames the live view once while its element host stays transparent', async () => {
  const element = mount<AudioLiveViewElement>('audio-live-view');
  await flush();
  const root = element.querySelector<HTMLElement>('.wui-stage')!;

  expect(element.style.background).toBe('');
  expect(element.style.border).toBe('');
  expect(element.style.padding).toBe('');
  expect(root.style.background).toContain('--wm-audio-live-view-surface-background');
  expect(root.style.background).toContain('--wm-stage-surface-background');
  expect(root.style.border).toContain('var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))');
  expect(root.style.padding).toContain('--wm-component-padding, .6rem');
});

describe('<audio-live-view>', () => {
  function fakeAnalyser(): AnalyserNode {
    return {
      fftSize: 8,
      frequencyBinCount: 4,
      getByteTimeDomainData: (frame: Uint8Array) => frame.fill(200),
      getByteFrequencyData: (frame: Uint8Array) => frame.fill(128),
    } as unknown as AnalyserNode;
  }

  it('surfaces failed captures, recovers on valid frames, and releases the old tap on reconnect', () => {
    let nextFrame: FrameRequestCallback | undefined;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { nextFrame = callback; return 1; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { nextFrame = undefined; });
    const step = (time: number) => nextFrame?.(time);
    const analyser = fakeAnalyser();
    const read = vi.spyOn(analyser, 'getByteTimeDomainData').mockImplementation(() => { throw new Error('Tap unavailable'); });
    const source = Object.assign(document.createElement('div'), {analyser, loading: false});
    source.id = 'captured-tap';
    document.body.append(source);
    const view = mount<AudioLiveViewElement>('audio-live-view', {input: '#captured-tap'});
    const feedback = () => view.querySelector<HTMLElement>('.wui-status')!;
    step(100);
    expect(feedback().dataset.kind).toBe('error');
    expect(feedback().textContent).toBe('Tap unavailable');
    read.mockImplementation((data) => data.fill(128));
    step(200);
    step(300);
    expect(feedback().hidden).toBe(true);
    view.remove();
    read.mockClear();
    source.loading = true;
    document.body.append(view);
    expect(feedback().dataset.kind).toBe('loading');
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps explicit input independent and ignores former source events after selector replacement', () => {
    const first = Object.assign(document.createElement('div'), {loading: true});
    const second = Object.assign(document.createElement('div'), {loading: false});
    first.id = 'old-live-owner'; second.id = 'new-live-owner';
    document.body.append(first, second);
    const view = mount<AudioLiveViewElement>('audio-live-view', {input: '#old-live-owner'});
    const feedback = () => view.querySelector<HTMLElement>('.wui-status')!;
    expect(feedback().dataset.kind).toBe('loading');
    view.analyser = fakeAnalyser();
    expect(feedback().dataset.kind).not.toBe('loading');
    view.analyser = undefined;
    expect(feedback().dataset.kind).toBe('loading');
    view.setAttribute('input', '#new-live-owner');
    expect(feedback().dataset.kind).toBe('waiting');
    first.dispatchEvent(new CustomEvent('webaudio:loaded'));
    expect(view.getAttribute('input')).toBe('#new-live-owner');
    expect(feedback().dataset.kind).toBe('waiting');
  });

  it('shows shared waiting feedback and keeps its source status accessible', async () => {
    mount<AudioLiveViewElement>('audio-live-view');
    await flush();

    const status = document.querySelector('[role="status"]');
    expect(status?.getAttribute('data-kind')).toBe('waiting');
    expect(status?.textContent).toBe('Waiting for a live audio source');
  });

  it('borrows an analyser from a source element', async () => {
    const source = document.createElement('div') as HTMLDivElement & {analyser?: AnalyserNode};
    source.id = 'tap';
    source.analyser = fakeAnalyser();
    document.body.append(source);

    const element = mount<AudioLiveViewElement>('audio-live-view', {input: '#tap'});
    await flush();
    expect(element.analyser).toBe(source.analyser);
    expect(element.live).toBe(true);
  });

  it('finds the recorder spelling of the tap as well', async () => {
    const recorder = document.createElement('div') as HTMLDivElement & {
      inputAnalyser?: AnalyserNode;
    };
    recorder.id = 'rec';
    recorder.inputAnalyser = fakeAnalyser();
    document.body.append(recorder);

    const element = mount<AudioLiveViewElement>('audio-live-view', {input: '#rec'});
    await flush();
    expect(element.analyser).toBe(recorder.inputAnalyser);
  });

  it('keeps both drawings under one type attribute', async () => {
    const element = mount<AudioLiveViewElement>('audio-live-view');
    expect(element.type).toBe('waveform');
    element.type = 'spectrogram';
    expect(element.getAttribute('type')).toBe('spectrogram');
    element.setAttribute('type', 'nonsense');
    expect(element.type).toBe('waveform');
  });

  it('stays idle while waiting for a source and animates once one exists', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const element = mount<AudioLiveViewElement>('audio-live-view');
    await flush();
    expect(frames).toHaveLength(0);

    element.analyser = fakeAnalyser();
    expect(frames.length).toBeGreaterThan(0);
    const stage = element.querySelector('.wui-stage');
    expect(stage).not.toBeNull();

    // Losing the source parks the loop again.
    element.analyser = undefined;
    const pending = frames.length;
    frames.splice(0).forEach((callback) => callback(16));
    expect(frames).toHaveLength(0);
    expect(pending).toBeGreaterThan(0);
  });

  it('never disposes the borrowed analyser', async () => {
    const source = document.createElement('div') as HTMLDivElement & {analyser?: AnalyserNode};
    source.id = 'shared';
    const analyser = fakeAnalyser();
    source.analyser = analyser;
    document.body.append(source);

    const element = mount<AudioLiveViewElement>('audio-live-view', {input: '#shared'});
    await flush();
    element.remove();

    // Borrowed, so several views can read one tap and none of them owns it.
    expect(source.analyser).toBe(analyser);
  });
});


it('tracks a late live source through loading, error, and passive waiting', async () => {
  const view = mount<AudioLiveViewElement>('audio-live-view', {input: '#late-live'});
  const feedback = () => view.querySelector<HTMLElement>('.wui-status')!;
  expect(feedback().dataset.kind).toBe('waiting');
  const source = Object.assign(document.createElement('div'), {
    loading: true, loadError: undefined as Error | undefined,
  });
  source.id = 'late-live';
  document.body.append(source);
  await flush();
  expect(feedback().dataset.kind).toBe('loading');
  source.loading = false;
  source.loadError = new Error('Live source failed');
  source.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
  expect(feedback().dataset.kind).toBe('error');
  expect(feedback().textContent).toBe('Live source failed');
  source.loadError = undefined;
  source.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
  expect(feedback().dataset.kind).toBe('waiting');
  expect(feedback().hasAttribute('aria-busy')).toBe(false);
  source.remove();
  await flush();
  expect(feedback().dataset.kind).toBe('waiting');
  view.remove();
  source.loading = true;
  source.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
  expect(view.querySelector('.wui-status')).toBeNull();
});
