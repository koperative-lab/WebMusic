import {afterEach, describe, expect, it, vi} from 'vitest';
import {createRealtimeAnalyzer, type RealtimeFrame} from '../../src/analyze/headless/realtime';
import {whiteNoise} from './signals';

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

  it('finds a low E under a louder octave without resizing the borrowed window', () => {
    vi.useFakeTimers();
    const node = sine(41.2);
    node.getFloatTimeDomainData = data => {
      for (let i = 0; i < data.length; i++) {
        const phase = 2 * Math.PI * 41.2 * i / SAMPLE_RATE;
        data[i] = .2 * Math.sin(phase) + .5 * Math.sin(2 * phase);
      }
    };
    const runner = createRealtimeAnalyzer(node, {pitch: true, pitchOptions: {minFrequency: 40}});
    const frames: RealtimeFrame[] = [];
    runner.start(frame => frames.push(frame));
    vi.advanceTimersByTime(50);
    runner.stop();
    expect(node.fftSize).toBe(2048);
    expect(frames[0].pitch).toBeCloseTo(41.2, 1);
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

  it('tracks the common fundamental of two partials and clears it on silence and noise', () => {
    vi.useFakeTimers();
    const node = sine(0);
    const noise = whiteNoise(node.fftSize / SAMPLE_RATE, SAMPLE_RATE);
    const frames: RealtimeFrame[] = [];
    node.getFloatTimeDomainData = data => {
      for (let i = 0; i < data.length; i++) {
        const phase = 2 * Math.PI * 160 * i / SAMPLE_RATE;
        data[i] = .25 + .4 * Math.sin(2 * phase) + .3 * Math.sin(3 * phase);
      }
    };
    const runner = createRealtimeAnalyzer(node, {pitch: true});
    runner.start(frame => frames.push(frame));
    vi.advanceTimersByTime(50);
    node.getFloatTimeDomainData = data => data.fill(0);
    vi.advanceTimersByTime(50);
    node.getFloatTimeDomainData = data => data.set(noise);
    vi.advanceTimersByTime(50);
    runner.stop();
    expect(frames).toHaveLength(3);
    expect(frames[0].pitch).toBeCloseTo(160, 0);
    expect(frames[0].clarity).toBeGreaterThan(.95);
    expect(frames[1]).toMatchObject({pitch: 0, clarity: 0});
    expect(frames[2].pitch).toBe(0);
    expect(frames[2].clarity).toBeLessThan(.6);
  });

  it('gates an out-of-range pitch and adapts when the sampling rate changes', () => {
    vi.useFakeTimers();
    const node = sine(440);
    const frames: RealtimeFrame[] = [];
    const runner = createRealtimeAnalyzer(node, {
      pitch: true, pitchOptions: {minFrequency: 200, maxFrequency: 270, clarityThreshold: .9},
    });
    runner.start(frame => frames.push(frame));
    vi.advanceTimersByTime(50);
    // Identical digital period at half the sample rate now represents 220 Hz.
    Object.assign(node.context, {sampleRate: SAMPLE_RATE / 2});
    vi.advanceTimersByTime(50);
    runner.stop();
    expect(frames).toHaveLength(2);
    expect(frames[0].pitch).toBe(0);
    expect(frames[1].pitch).toBeCloseTo(220, 0);
  });

  it('validates active pitch options before starting an interval', () => {
    vi.useFakeTimers();
    const node = sine(440);
    const runner = createRealtimeAnalyzer(node, {pitch: true, fftSize: 4096, pitchOptions: {clarityThreshold: 1.1}});
    expect(() => runner.start(() => {})).toThrow(RangeError);
    expect(node.fftSize).toBe(2048);
    expect(runner.running).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retains measured clarity when the live threshold suppresses a noisy tone', () => {
    vi.useFakeTimers();
    const node = sine(220);
    const noise = whiteNoise(node.fftSize / SAMPLE_RATE, SAMPLE_RATE, .2);
    const read = node.getFloatTimeDomainData;
    node.getFloatTimeDomainData = data => {
      read(data);
      for (let i = 0; i < data.length; i++) data[i] = .75 * data[i] + noise[i];
    };
    const frames: RealtimeFrame[] = [];
    for (const clarityThreshold of [.6, .999]) {
      const runner = createRealtimeAnalyzer(node, {pitch: true, pitchOptions: {clarityThreshold}});
      runner.start(frame => frames.push(frame));
      vi.advanceTimersByTime(50);
      runner.stop();
    }
    expect(Math.abs(frames[0].pitch! - 220)).toBeLessThan(5);
    expect(frames[1].pitch).toBe(0);
    expect(frames[1].clarity).toBeGreaterThan(.6);
    expect(frames[1].clarity).toBe(frames[0].clarity);
  });

  it('can stop and restart inside a callback with a different borrowed analyser', () => {
    vi.useFakeTimers();
    const source = {analyser: sine(220)};
    const frames: RealtimeFrame[] = [];
    const runner = createRealtimeAnalyzer(source, {pitch: true});
    runner.start(frame => {
      frames.push(frame);
      runner.stop();
      source.analyser = sine(440);
      runner.start(next => { frames.push(next); runner.stop(); });
    });
    vi.advanceTimersByTime(200);
    expect(frames).toHaveLength(2);
    expect(frames[0].pitch).toBeCloseTo(220, 0);
    expect(frames[1].pitch).toBeCloseTo(440, 0);
    expect(runner.running).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
