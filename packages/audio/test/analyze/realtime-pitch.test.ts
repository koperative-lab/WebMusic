import {afterEach, describe, expect, it, vi} from 'vitest';
import {createRealtimeAnalyzer, type RealtimeFrame} from '../../src/analyze/headless/realtime';

afterEach(() => {
  vi.useRealTimers();
});

const SAMPLE_RATE = 48_000;

/** An analyser whose time-domain window is a sine at `frequency`. */
function sine(frequency: number, fftSize = 2048) {
  const node = {
    fftSize,
    frequencyBinCount: fftSize / 2,
    context: {sampleRate: SAMPLE_RATE},
    getFloatTimeDomainData: (target: Float32Array) => {
      for (let i = 0; i < target.length; i++) target[i] = Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE);
    },
    getByteFrequencyData: (target: Uint8Array) => target.fill(0),
  };
  return node as unknown as AnalyserNode & {fftSize: number; frequencyBinCount: number};
}

describe('createRealtimeAnalyzer pitch', () => {
  it('measures the fundamental in the first frame', () => {
    vi.useFakeTimers();
    const frames: RealtimeFrame[] = [];
    const runner = createRealtimeAnalyzer(sine(440), {intervalMs: 50, pitch: true});
    runner.start((frame) => frames.push(frame));
    vi.advanceTimersByTime(50);
    runner.stop();
    expect(frames).toHaveLength(1);
    expect(frames[0]!.pitch).toBeCloseTo(440, 0);
    expect(frames[0]!.clarity).toBeGreaterThan(0.9);
  });

  it('leaves pitch out unless asked', () => {
    vi.useFakeTimers();
    const frames: RealtimeFrame[] = [];
    const runner = createRealtimeAnalyzer(sine(440), {intervalMs: 50});
    runner.start((frame) => frames.push(frame));
    vi.advanceTimersByTime(50);
    runner.stop();
    expect(frames[0]).not.toHaveProperty('pitch');
    expect(frames[0]).not.toHaveProperty('clarity');
  });

  it('follows a window the source resizes', () => {
    vi.useFakeTimers();
    const node = sine(220);
    const frames: RealtimeFrame[] = [];
    const runner = createRealtimeAnalyzer(node, {intervalMs: 50, pitch: true});
    runner.start((frame) => frames.push(frame));
    vi.advanceTimersByTime(50);
    node.fftSize = 4096;
    node.frequencyBinCount = 2048;
    vi.advanceTimersByTime(50);
    runner.stop();
    expect(frames).toHaveLength(2);
    expect(frames[1]!.pitch).toBeCloseTo(220, 0);
  });
});
