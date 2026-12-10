// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {defineAudioTransientAnalyzerElement, type AudioTransientAnalyzerElement} from '../../src/analyze/element/audio-transient';
import {modulePlayerElement} from './module-player-fixture';
import {recordCanvas, type CanvasRecord} from './canvas-recorder';

interface FakeRunner {
  source: AnalyserNode;
  options: Record<string, unknown>;
  running: boolean;
  start(onFrame: (frame: unknown) => void): void;
  stop: ReturnType<typeof vi.fn>;
  emit(time: number, value: number, rms?: number): void;
}

const realtime = vi.hoisted(() => ({runners: [] as FakeRunner[]}));
vi.mock('../../src/analyze/headless/realtime', () => ({
  createRealtimeAnalyzer: (source: AnalyserNode, options: Record<string, unknown>) => {
    let callback: ((frame: unknown) => void) | undefined;
    const runner: FakeRunner = {
      source, options, running: false,
      start(onFrame: (frame: unknown) => void) { callback = onFrame; runner.running = true; },
      stop: vi.fn(() => { runner.running = false; }),
      emit(time, value, rms = .2) {
        callback?.({time, rms, peak: rms, centroid: 1_000, frequencyData: new Uint8Array(16).fill(value)});
      },
    };
    realtime.runners.push(runner);
    return runner;
  },
}));

defineAudioTransientAnalyzerElement();

function analyser(): AnalyserNode {
  return {fftSize: 32, context: {sampleRate: 48_000}} as AnalyserNode;
}

const player = (node: AnalyserNode, playing = true) => modulePlayerElement(node, playing);

let canvas: CanvasRecord;
beforeEach(() => { canvas = recordCanvas(); });

const shadowOf = (element: HTMLElement) => element.shadowRoot!;

afterEach(() => {
  document.body.replaceChildren();
  realtime.runners.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('<audio-transient>', () => {
  it('borrows the playing graph, emits approximate attack cues and takes its freeze, sensitivity and reset from code (DEC-166)', () => {
    const tap = analyser();
    const owner = player(tap);
    const element = document.createElement('audio-transient') as AudioTransientAnalyzerElement;
    element.setAttribute('input', '#source');
    document.body.append(element);
    expect(realtime.runners).toHaveLength(1);
    expect(realtime.runners[0]!.source).toBe(tap);
    expect(realtime.runners[0]!.options).toMatchObject({includeSpectrum: true, intervalMs: 50});
    expect(realtime.runners[0]!.options).not.toHaveProperty('fftSize');
    const hits: Array<{timeMs: number; strength: number; intervalMs?: number}> = [];
    element.addEventListener('webaudio:transient', (event) => hits.push((event as CustomEvent).detail));
    realtime.runners[0]!.emit(0, 10);
    realtime.runners[0]!.emit(50, 150);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.timeMs).toBe(50);
    expect(hits[0]!.strength).toBeGreaterThan(0);
    expect(element.hitCount).toBe(1);
    // A timeline by default, with no control in its frame; the readout counts the hits.
    expect(element.type).toBe('timeline');
    expect(shadowOf(element).querySelector('button, [role="slider"]')).toBeNull();
    expect(canvas.calls).toContain('fillRect');
    canvas.reset();
    element.type = 'readout';
    expect(canvas.texts).toEqual(expect.arrayContaining(['STRENGTH', 'HITS', 'INTERVAL', '1']));
    expect(shadowOf(element).querySelector('[part~="audio-transient-stage"]')!.getAttribute('aria-label')).toMatch(/^Attack readout: strength \d+%, threshold \d+%, 1 hits/);
    element.frozen = true;
    expect(element.frozen).toBe(true);
    expect(element.hasAttribute('frozen')).toBe(true);
    expect(realtime.runners[0]!.stop).toHaveBeenCalledOnce();
    realtime.runners[0]!.emit(100, 255);
    expect(element.hitCount).toBe(1);
    element.frozen = false;
    expect(element.frozen).toBe(false);
    expect(realtime.runners).toHaveLength(2);
    element.sensitivity = .8;
    expect(element.getAttribute('sensitivity')).toBe('0.8');
    element.reset();
    expect(element.hitCount).toBe(0);
    expect(element.sample).toBeUndefined();
    owner.playing = false;
    owner.dispatchEvent(new CustomEvent('webaudio:statechange', {detail: {playing: false}}));
    expect(realtime.runners[1]!.stop).toHaveBeenCalledOnce();
    expect(shadowOf(element).querySelector<HTMLElement>('.wui-status')!.hidden).toBe(true);
    expect(shadowOf(element).textContent).not.toContain('Paused');
    expect(tap.fftSize).toBe(32);
  });

  it('invalidates stale source frames and keeps explicit input independent of player pauses', () => {
    const owner = player(analyser());
    const element = document.createElement('audio-transient') as AudioTransientAnalyzerElement;
    element.setAttribute('input', '#source');
    document.body.append(element);
    realtime.runners[0]!.emit(0, 10);
    realtime.runners[0]!.emit(50, 150);
    expect(element.hitCount).toBe(1);
    owner.analyser = analyser();
    owner.dispatchEvent(new CustomEvent('webaudio:sourcechange'));
    expect(element.hitCount).toBe(0);
    expect(realtime.runners[1]!.source).toBe(owner.analyser);
    realtime.runners[0]!.emit(100, 255);
    expect(element.hitCount).toBe(0);
    const direct = analyser();
    element.analyser = direct;
    expect(realtime.runners[2]!.source).toBe(direct);
    owner.playing = false;
    owner.dispatchEvent(new CustomEvent('webaudio:statechange', {detail: {playing: false}}));
    expect(realtime.runners[2]!.running).toBe(true);
    element.remove();
    expect(realtime.runners[2]!.stop).toHaveBeenCalledOnce();
  });

  it('clears stale evidence on a frame stall and retries while connected', () => {
    vi.useFakeTimers();
    const element = document.createElement('audio-transient') as AudioTransientAnalyzerElement;
    element.analyser = analyser();
    document.body.append(element);
    realtime.runners[0]!.emit(0, 10);
    realtime.runners[0]!.emit(50, 150);
    const errors: Error[] = [];
    element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent).detail.error));
    vi.advanceTimersByTime(501);
    expect(element.hitCount).toBe(0);
    expect(element.sample).toBeUndefined();
    expect(shadowOf(element).querySelector('.wui-status')!.textContent).toContain('Live audio unavailable');
    expect(errors.map((error) => error.message)).toEqual(['Live transient frames stopped arriving.']);
    vi.advanceTimersByTime(500);
    expect(realtime.runners).toHaveLength(2);
    element.remove();
    vi.advanceTimersByTime(1_000);
    expect(realtime.runners).toHaveLength(2);
  });

  it('does not let a stall error listener leave an old watchdog on a replacement graph', () => {
    vi.useFakeTimers();
    const element = document.createElement('audio-transient') as AudioTransientAnalyzerElement;
    element.analyser = analyser();
    document.body.append(element);
    let errors = 0;
    element.addEventListener('webaudio:error', () => {
      errors += 1;
      element.analyser = analyser();
    });
    vi.advanceTimersByTime(501);
    expect(errors).toBe(1);
    expect(realtime.runners).toHaveLength(2);
    vi.advanceTimersByTime(250);
    realtime.runners[1]!.emit(750, 10);
    vi.advanceTimersByTime(251);
    expect(errors).toBe(1);
    expect(realtime.runners).toHaveLength(2);
    expect(realtime.runners[1]!.running).toBe(true);
    element.remove();
  });
});
