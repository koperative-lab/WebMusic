// @vitest-environment jsdom
//
// The pitch drawing (DEC-169): the package core's frame tracker that Analyze's
// trackPitch and View share, the contour a clip yields and the range fitted to
// it, the time-axis renderer, and the live projection's pitch column.

import {afterEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '../../src/core';
import {frequencyToPitch, trackPitchFrames} from '../../src/core/dsp/pitch';
import {trackPitch} from '../../src/analyze/core/pitch';
import {computePitchContour, fitPitchRange} from '../../src/view/core/pitch';
import {createLiveAudioView} from '../../src/view/headless/live';
import {pitchColumn} from '../../src/view/core/live-columns';
import {renderPitchVisualizer} from '../../src/view/render/pitch-view';
import {paintLiveProjection} from '../../src/view/render/live';

const RATE = 44_100;

function sine(hz: number, seconds: number, amplitude = 0.5): Float32Array {
  const samples = new Float32Array(Math.round(seconds * RATE));
  for (let index = 0; index < samples.length; index += 1) samples[index] = amplitude * Math.sin((2 * Math.PI * hz * index) / RATE);
  return samples;
}

/** A context that records what is drawn. Lines stroked while a dash is set are a grid's, under `gridTo`. */
function recordingContext(canvas: unknown = {}) {
  const calls: Array<[string, ...number[]]> = [];
  let dash: number[] = [];
  const context = {
    canvas,
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: 'miter', lineCap: 'butt', lineDashOffset: 0,
    setLineDash: (next: number[]) => { dash = next; },
    clearRect: (...args: number[]) => calls.push(['clearRect', ...args]),
    fillRect: (...args: number[]) => calls.push(['fillRect', ...args]),
    beginPath: () => calls.push(['beginPath']),
    moveTo: (...args: number[]) => { if (!dash.length) calls.push(['moveTo', ...args]); },
    lineTo: (...args: number[]) => calls.push([dash.length ? 'gridTo' : 'lineTo', ...args]),
    stroke: () => calls.push(['stroke']),
    setTransform: () => undefined,
  };
  return {context: context as unknown as CanvasRenderingContext2D, calls};
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('the core pitch tracker', () => {
  it('reads a steady tone at its pitch and leaves silence unpitched', async () => {
    const tone = sine(220, 0.4);
    const signal = new Float32Array(tone.length * 2);
    signal.set(tone);
    const {times, frequencies} = await trackPitchFrames(signal, RATE, {frameSize: 2048, hopSize: 1024});
    const voiced = Array.from(frequencies).filter((hz, frame) => times[frame]! < 0.35 && hz > 0);
    expect(voiced.length).toBeGreaterThan(5);
    for (const hz of voiced) expect(Math.abs(frequencyToPitch(hz) - frequencyToPitch(220))).toBeLessThan(0.3);
    const silent = Array.from(frequencies).filter((_, frame) => times[frame]! > 0.5);
    expect(silent.every((hz) => hz === 0)).toBe(true);
  });

  it('averages several channels into each frame', async () => {
    const tone = sine(330, 0.3);
    const quiet = new Float32Array(tone.length);
    const {frequencies} = await trackPitchFrames([tone, quiet], RATE, {frameSize: 2048, hopSize: 1024});
    const voiced = Array.from(frequencies).filter((hz) => hz > 0);
    expect(voiced.length).toBeGreaterThan(3);
    expect(Math.abs(frequencyToPitch(voiced[2]!) - frequencyToPitch(330))).toBeLessThan(0.3);
  });

  it('stops when its signal aborts, yielding between frames', async () => {
    const abort = new AbortController();
    const running = trackPitchFrames(sine(220, 1), RATE, {frameSize: 2048, hopSize: 256, yieldEvery: 8, signal: abort.signal});
    abort.abort(new Error('replaced'));
    await expect(running).rejects.toThrow('replaced');
  });

  it('is what Analyze trackPitch returns for the same channel', async () => {
    const channel = sine(440, 0.3);
    const shared = await trackPitchFrames(channel, RATE);
    const analyzed = await trackPitch(channel, RATE);
    expect(Array.from(analyzed.frequencies)).toEqual(Array.from(shared.frequencies));
    expect(Array.from(analyzed.times)).toEqual(Array.from(shared.times));
  });
});

describe('a clip\'s pitch contour', () => {
  it('tracks a clip and fits the range around what it sings', async () => {
    const clip = createAudioClip({sampleRate: RATE, channelData: [sine(220, 0.5), sine(220, 0.5)]});
    const contour = await computePitchContour(clip);
    const range = fitPitchRange(contour)!;
    expect(range.minPitch).toBeLessThan(57);
    expect(range.maxPitch).toBeGreaterThan(57);
    expect(range.maxPitch - range.minPitch).toBeGreaterThanOrEqual(12);
  });

  it('follows notes of a tenth of a second at 8 kHz', async () => {
    const melody = [440, 523.25, 587.33, 659.26, 783.99];
    let phase = 0;
    const line = Float32Array.from({length: 4000}, (_, i) => .5 * Math.sin(phase += 2 * Math.PI * melody[Math.min(4, Math.floor(i / 800))]! / 8000));
    const contour = await computePitchContour(createAudioClip({sampleRate: 8000, channelData: [line]}));
    melody.forEach((hz, note) => {
      const frame = [...contour.times].findIndex(time => time >= note * .1 + .04);
      expect(frequencyToPitch(contour.frequencies[frame]!)).toBeCloseTo(frequencyToPitch(hz), 1);
    });
  });

  it('resolves empty for a clip without samples, and fits no range to it', async () => {
    const clip = createAudioClip({sampleRate: RATE, length: RATE, numberOfChannels: 1});
    const contour = await computePitchContour(clip);
    expect(contour.times.length).toBe(0);
    expect(fitPitchRange(contour)).toBeUndefined();
  });

  it('keeps a stray octave error from setting the scale', () => {
    const frames = 100;
    const frequencies = Array.from({length: frames}, (_, frame) => frame === 50 ? 1760 : 440);
    const range = fitPitchRange({times: Array.from({length: frames}, (_, frame) => frame / 40), frequencies})!;
    expect(range.maxPitch).toBeLessThan(frequencyToPitch(1760));
    expect(range.minPitch).toBeLessThanOrEqual(69 - 2);
  });
});

describe('renderPitchVisualizer', () => {
  function mountRendered(data: Parameters<typeof renderPitchVisualizer>[1], options: Parameters<typeof renderPitchVisualizer>[2] = {}) {
    const recorded = recordingContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      (recorded.context as {canvas: unknown}).canvas = this;
      return recorded.context;
    });
    Object.defineProperty(HTMLDivElement.prototype, 'clientWidth', {value: 400, configurable: true});
    const host = document.createElement('div');
    document.body.append(host);
    const rendered = renderPitchVisualizer(host, data, {pixelsPerSecond: 100, devicePixelRatio: 1, height: 120, ...options});
    return {host, rendered, calls: recorded.calls};
  }

  it('marks each C, draws pitched frames as a line and breaks it where nothing is pitched', () => {
    const times = [0, 0.1, 0.2, 0.3, 0.4, 0.5];
    const frequencies = [440, 440, 0, 0, 440, 440];
    const {calls, rendered} = mountRendered({times, frequencies}, {minPitch: 60, maxPitch: 72});
    // C4 (60) at the bottom edge and C5 (72) at the top.
    const guides = calls.filter(([name]) => name === 'gridTo').map(([, , y]) => y);
    expect(guides).toEqual([119.5, 0.5]);
    // Two runs: each starts with a move, and the gap ends the first.
    expect(calls.filter(([name]) => name === 'moveTo')).toHaveLength(2);
    expect(calls.some(([name]) => name === 'stroke')).toBe(true);
    // A4 (69) sits three quarters of the way up.
    const [, , y] = calls.find(([name]) => name === 'moveTo')!;
    expect(y).toBeCloseTo(30);
    expect(rendered.viewport!()).toEqual({startSeconds: 0, endSeconds: 0.55});
    rendered.dispose();
  });

  it('starts a new line at a leap larger than a step and a half', () => {
    const {calls, rendered} = mountRendered({times: [0, 0.1, 0.2], frequencies: [440, 440, 660]}, {minPitch: 60, maxPitch: 84});
    expect(calls.filter(([name]) => name === 'moveTo')).toHaveLength(2);
    rendered.dispose();
  });
});

describe('live pitch', () => {
  it('captures each frame\'s MIDI pitch and clarity, and NaN when nothing is pitched', () => {
    const tone = sine(220, 2048 / RATE);
    let silent = false;
    const analyser = {
      fftSize: 2048,
      frequencyBinCount: 1024,
      context: {sampleRate: RATE},
      getFloatTimeDomainData(target: Float32Array) { if (silent) target.fill(0); else target.set(tone); },
    } as unknown as AnalyserNode;
    const live = createLiveAudioView({analyser, type: 'pitch', windowSeconds: 1});
    live.capture(0);
    const first = live.buffer!.at(0)!.values;
    expect(live.buffer!.rows).toBe(2);
    expect(first[0]).toBeCloseTo(57, 0);
    expect(first[1]).toBeGreaterThan(0.8);
    silent = true;
    live.capture(16);
    expect(Number.isNaN(live.buffer!.at(1)!.values[0])).toBe(true);
    expect(Number.isNaN(pitchColumn(0, 0)[0])).toBe(true);
  });

  it('paints a line at each C and the pitched columns', () => {
    const tone = sine(220, 2048 / RATE);
    const analyser = {
      fftSize: 2048, frequencyBinCount: 1024, context: {sampleRate: RATE},
      getFloatTimeDomainData(target: Float32Array) { target.set(tone); },
    } as unknown as AnalyserNode;
    const live = createLiveAudioView({analyser, type: 'pitch', windowSeconds: 1});
    live.capture(0);
    live.capture(16);
    const {context, calls} = recordingContext();
    paintLiveProjection({context, width: 200, height: 100}, live.buffer, 'pitch', {minPitch: 48, maxPitch: 72, pitchColor: '#000', guideColor: '#ccc'});
    expect(calls.filter(([name]) => name === 'gridTo').map(([, , y]) => y)).toEqual([99.5, 50.5, 0.5]);
    expect(calls.filter(([name]) => name === 'moveTo')).toHaveLength(1);
    expect(calls.filter(([name]) => name === 'lineTo').length).toBeGreaterThanOrEqual(2);
  });
});
