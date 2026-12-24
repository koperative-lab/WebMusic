import {createContext, runInContext} from 'node:vm';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createTempoNode, type TempoWorkletReport} from '../../src/analyze/headless/tempo-node';
import type {TempoCalibrationReport} from '../../src/analyze/core/tempo-worklet';
import {createMicrophoneTempoTracker} from '../../src/analyze/headless';

declare const __WM_TEMPO_WORKLET__: string;

const sampleRate = 48000;

// Evaluate the bundled Blob in an isolated worklet scope, one for each context. Clone reports
// at the port boundary just as the browser does before returning from postMessage.
function harness(initialFrame = 0) {
  let currentFrame = initialFrame;
  const reports: TempoWorkletReport[] = [];
  const calibrations: TempoCalibrationReport[] = [];
  const port = {
    postMessage(data: TempoWorkletReport | TempoCalibrationReport) {
      const copy = structuredClone(data);
      if ('type' in copy) calibrations.push(copy);
      else reports.push(copy);
      main.onmessage?.({data: copy});
    },
    onmessage: null as null | ((event: {data: unknown}) => void),
    close: vi.fn(),
  };
  const main = {
    postMessage: (data: unknown) => port.onmessage?.({data}),
    onmessage: null as null | ((event: {data: TempoWorkletReport | TempoCalibrationReport}) => void),
    close: vi.fn(),
  };
  type Processor = {process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean};
  let registered: (new () => Processor) | undefined;
  let processor: Processor;
  const scope = createContext({
    sampleRate,
    get currentFrame() { return currentFrame; },
    AudioWorkletProcessor: class {port = port;},
    registerProcessor(name: string, constructor: new () => Processor) {
      expect(name).toBe('webmusic.audio.tempo@7');
      if (registered) throw new DOMException('A class with the same name is already registered.', 'NotSupportedError');
      registered = constructor;
    },
  });
  const evaluate = (source: string) => { runInContext(source, scope); };
  const addModule = vi.fn(async (url: string) => evaluate(await (await fetch(url)).text()));
  const audio = Object.assign(new EventTarget(), {
    currentTime: initialFrame / sampleRate,
    sampleRate, audioWorklet: {addModule}, state: 'running', destination: {},
    createMediaStreamSource: () => ({connect: vi.fn(), disconnect: vi.fn()}),
  });
  const context = audio as unknown as AudioContext;
  vi.stubGlobal('AudioWorkletNode', class {
    port = main;
    connect = vi.fn();
    disconnect = vi.fn();
    constructor(audio: AudioContext, name: string, options: AudioWorkletNodeOptions) {
      expect(audio).toBe(context);
      expect(name).toBe('webmusic.audio.tempo@7');
      expect(options).toMatchObject({
        channelCount: 2, channelCountMode: 'clamped-max', channelInterpretation: 'discrete',
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      });
      processor = new registered!();
    }
  });
  function render(input: Float32Array[], size = 128, at = currentFrame, probe?: Float32Array) {
    currentFrame = at;
    // The harness delivers reports synchronously at the end of this quantum.
    audio.currentTime = (at + size) / sampleRate;
    const output = new Float32Array(size).fill(1);
    const active = processor.process([input], [[output]]);
    currentFrame += size;
    if (probe) probe.set(output);
    else if (output.some(x => x !== 0)) throw new Error('Microphone audio reached the destination.');
    return active;
  }
  return {context, addModule, evaluate, port, reports, calibrations, render};
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('streaming tempo worklet', () => {
  it('withdraws the subdivided pulse in silence and reacquires on the original input clock', async () => {
    const {context, render} = harness(10 * sampleRate);
    const track = Object.assign(new EventTarget(), {readyState: 'live'});
    const stream = {getAudioTracks: () => [track]} as unknown as MediaStream;
    const tracker = createMicrophoneTempoTracker({context, stream});
    await tracker.start();
    try {
      const input = new Float32Array(14 * sampleRate);
      for (let i = 0; i < 24; i++) input[i * sampleRate / 4] = i % 2 ? .45 : 1;
      for (let i = 0; i < 10; i++) input[Math.round((8 + .6 * i) * sampleRate)] = 1;
      let cursor = 0;
      function runUntil(seconds: number) {
        for (; cursor < seconds * sampleRate; cursor += 128) render([input.subarray(cursor, cursor + 128)]);
        return tracker.snapshot!;
      }
      const first = runUntil(5.75);
      expect(first.bpm).toBeCloseTo(120);
      expect(first.nextBeat).toBeCloseTo(6);
      expect(first.timing!.contextGrid!.beats.at(-1)).toBeCloseTo(15.5);
      const quiet = runUntil(7.75);
      expect(quiet.status).toBe('lost');
      expect(quiet.nextBeat).toBeUndefined();
      expect(quiet.timing?.scheduleTime).toBeUndefined();
      const resumed = runUntil(13.75);
      expect(resumed.bpm).toBeCloseTo(100);
      expect(resumed.grid!.beats[0]).toBeCloseTo(8);
      expect(resumed.timing!.contextGrid!.beats[0]).toBeCloseTo(18);
      // The click at the very begin of the input is not counted.
      expect(first.grid!.beats).toHaveLength(11);
    } finally {
      tracker.stop();
    }
  });

  it('waits for connected input, measures the return and resumes at a fresh sample origin', async () => {
    const start = 2 ** 32;
    const {context, reports, calibrations, render} = harness(start);
    const track = Object.assign(new EventTarget(), {readyState: 'live'});
    const stream = {getAudioTracks: () => [track]} as unknown as MediaStream;
    const tracker = createMicrophoneTempoTracker({context, stream, outputLatencySeconds: .025});
    await tracker.start();
    const ready = tracker.calibrate();
    expect(tracker.calibrating).toBe(true);
    render([]);
    const size = 128, delay = 4117;
    const block = new Float32Array(size), probe = new Float32Array(size);
    const speaker = new Float32Array(sampleRate * 4);
    let frame = 0, sweeps = 0, previous = -Infinity, peak = 0;
    for (; frame < speaker.length && !calibrations.length; frame += size) {
      for (let i = 0; i < size; i++) block[i] = -.05 * (speaker[frame + i - delay] ?? 0);
      render([block, block.map(x => -x)], size, undefined, probe);
      speaker.set(probe, frame);
      for (let i = 0; i < size; i++) {
        if (probe[i] === 0) continue;
        peak = Math.max(peak, Math.abs(probe[i]));
        if (frame + i - previous > sampleRate * .1) sweeps++;
        previous = frame + i;
      }
    }
    expect(sweeps).toBe(5);
    expect(peak).toBeLessThanOrEqual(.04);
    expect(calibrations).toHaveLength(1);
    const [result] = calibrations;
    expect(Object.keys(result).sort()).toEqual(['confidence', 'id', 'measurements', 'roundTripSeconds', 'type']);
    if ('error' in result) throw new Error(result.error);
    expect(result).toMatchObject({type: 'calibration', id: 1, measurements: 5});
    expect(result.confidence).toBeGreaterThan(.9);
    expect(result.roundTripSeconds).toBeCloseTo(delay / sampleRate, 4);
    const measured = await ready;
    expect(tracker.calibrating).toBe(false);
    expect(tracker.calibration).toBe(measured);
    expect(measured.inputLatencySeconds).toBeCloseTo(delay / sampleRate - .025, 4);
    expect(reports).toHaveLength(0);
    render([block]);
    expect(reports).toEqual([{reset: true, frames: size, originFrame: start + size + frame, pulses: []}]);
    expect(tracker.snapshot!.timing!.inputLatencySeconds).toBeCloseTo(measured.inputLatencySeconds, 8);
    tracker.stop();
  });

  it('cancels only the requested probe, drops pending onsets and silences the output on close', async () => {
    const {context, port, reports, calibrations, render} = harness();
    await createTempoNode(context);
    const input = new Float32Array(128), output = new Float32Array(128);
    input[0] = 1;
    render([input]);
    input.fill(0);
    port.onmessage!({data: {type: 'calibrate', id: 1}});
    port.onmessage!({data: {type: 'cancelCalibration', id: 2}});
    for (let i = 0; i < 45; i++) render([input]);
    render([input], 128, undefined, output);
    expect(output.some(x => x !== 0)).toBe(true);
    port.onmessage!({data: {type: 'cancelCalibration', id: 1}});
    for (let i = 0; i < 60; i++) render([input]);
    expect(reports[0]).toEqual({reset: true, originFrame: 256 + 5760, frames: 128, pulses: []});
    expect(reports.flatMap(r => r.pulses)).toEqual([]);
    port.onmessage!({data: {type: 'calibrate', id: 3}});
    render([input], 128, undefined, output);
    port.onmessage!({data: {type: 'close'}});
    expect(render([input])).toBe(false);
    expect(calibrations).toHaveLength(0);
  });

  it('waits out a transient mono connection before sending the first stereo loop probe', async () => {
    const {context, port, calibrations, render} = harness();
    await createTempoNode(context);
    const block = new Float32Array(128);
    port.onmessage!({data: {type: 'calibrate', id: 1}});
    render([block]);
    render([]);
    render([block]);
    for (let i = 0; i < 45; i++) render([block, block]);
    const probe = new Float32Array(128);
    render([block, block], 128, undefined, probe);
    expect(probe.some(v => v !== 0)).toBe(true);
    expect(calibrations).toHaveLength(0);
  });

  it.each(['gap', 'layout'])('abandons a probe on %s and resets beat analysis', async mode => {
    const {context, port, reports, calibrations, render} = harness();
    await createTempoNode(context);
    const block = new Float32Array(64);
    port.onmessage!({data: {type: 'calibrate', id: 2}});
    for (let i = 0; i < 90; i++) render([block], 64);
    render([block], 64, undefined, new Float32Array(64));
    render(mode === 'layout' ? [block, block] : [block], 64, mode === 'gap' ? 96 : undefined);
    expect(calibrations).toEqual([{type: 'calibration', id: 2, interrupted: true, error: expect.any(String)}]);
    render([block], 64);
    expect(reports[0]).toMatchObject({reset: true, frames: 64, pulses: []});
  });

  // Firefox gives a stream no channels while it is silent. A loop that carries nothing but the probe is that most of
  // the time, a microphone only until it delivers.
  it.each([
    ['a digital loop that is silent', '', 0, .5],
    ['a microphone that starts late', 'desk', 2, 2.5],
  ])('measures %s', async (_, deviceId, silentFor, begunBy) => {
    const {context, reports, calibrations, render} = harness();
    const track = Object.assign(new EventTarget(), {readyState: 'live', getSettings: () => ({deviceId})});
    const stream = {getAudioTracks: () => [track]} as unknown as MediaStream;
    const tracker = createMicrophoneTempoTracker({context, stream, outputLatencySeconds: 0});
    await tracker.start();
    const measured = tracker.calibrate();
    const size = 128, delay = 3360, speaker = new Float32Array(sampleRate * 8), probe = new Float32Array(size);
    let frame = 0, begun = 0;
    for (; frame < speaker.length && !calibrations.length; frame += size) {
      const back = speaker.subarray(Math.max(0, frame - delay), Math.max(0, frame + size - delay));
      const heard = deviceId ? frame >= silentFor * sampleRate : back.some(x => x !== 0);
      const block = Float32Array.from({length: size}, (_, i) => back[i] ?? 0);
      render(heard ? [block, block] : [], size, undefined, probe);
      speaker.set(probe, frame);
      if (!begun && probe.some(x => x !== 0)) begun = frame / sampleRate;
    }
    expect(begun).toBeGreaterThan(silentFor);
    expect(begun).toBeLessThan(begunBy);
    const result = await measured;
    expect(result.roundTripSeconds).toBeCloseTo(delay / sampleRate, 4);
    expect(result.measurements).toBe(5);
    // The input that follows is dated from its first sample.
    render([]);
    render([new Float32Array(size)]);
    expect(reports).toEqual([{reset: true, frames: size, originFrame: frame + size, pulses: []}]);
    tracker.stop();
  });

  it('finds no return, and no interruption, where the input falls silent during the probe', async () => {
    const {context, port, calibrations, render} = harness();
    await createTempoNode(context);
    port.onmessage!({data: {type: 'calibrate', id: 4}});
    const block = new Float32Array(128), probe = new Float32Array(128);
    for (let i = 0; i < 50; i++) render([block], 128, undefined, probe);
    for (let i = 0; i < 4 * sampleRate / 128 && !calibrations.length; i++) render([], 128, undefined, probe);
    expect(calibrations).toEqual([{type: 'calibration', id: 4, error: expect.stringMatching(/No consistent/)}]);
  });

  it('passes only sparse attack measurements and timing, preserving antiphase stereo', async () => {
    const {context, reports, render} = harness();
    const track = Object.assign(new EventTarget(), {readyState: 'live'});
    const stream = {getAudioTracks: () => [track]} as unknown as MediaStream;
    const tracker = createMicrophoneTempoTracker({context, stream});
    await tracker.start();
    const block = new Float32Array(128);
    for (let i = 0; i < sampleRate * 5; i += block.length) {
      block.fill(0);
      const offset = (sampleRate / 2 - i % (sampleRate / 2)) % (sampleRate / 2);
      if (offset < block.length) block[offset] = 1;
      render([block, block.map(x => -x)]);
    }
    let previous = 0;
    for (const report of reports) {
      expect(report.frames).toBeGreaterThan(previous);
      expect(report.frames - previous).toBeLessThanOrEqual(sampleRate / 30 + 128);
      expect(report.originFrame).toBe(0);
      expect(Object.keys(report).every(k => ['originFrame', 'frames', 'pulses', 'reset'].includes(k))).toBe(true);
      for (const pulse of report.pulses) {
        expect(Object.keys(pulse).sort()).toEqual(['aboveFloor', 'bass', 'broadband', 'strength', 'time']);
        expect(pulse.broadband).toBe(true);
        expect(report.frames / sampleRate - pulse.time).toBeLessThan(.13);
      }
      previous = report.frames;
    }
    expect(reports.flatMap(r => r.pulses.map(p => p.time))).toEqual(Array.from({length: 10}, (_, i) => i / 2));
    expect(tracker.snapshot).toMatchObject({status: 'tracking', bpm: 120, seconds: previous / sampleRate});
    // The one at the very begin is not told from the input setting in.
    expect(tracker.snapshot!.grid!.beats).toHaveLength(9);
    for (let i = 0; i < 500; i++) render([]);
    expect(tracker.snapshot!.status).toBe('lost');
    tracker.stop();
    expect(render([])).toBe(false);
  });

  it('counts silent frames, resets once a channel change lasts and stops on close', async () => {
    const start = 2 ** 32;
    const {context, port, reports, render} = harness(start);
    await createTempoNode(context);
    const block = new Float32Array(64);
    // Registration can finish before the user answers the microphone prompt.
    for (let i = 0; i < 100; i++) render([], 64);
    expect(reports).toHaveLength(0);
    const originFrame = start + 100 * 64;
    for (let i = 0; i < sampleRate / 64; i++) render(i < 10 ? [block, block] : [], 64);
    expect(reports.length).toBeGreaterThanOrEqual(29);
    expect(reports.length).toBeLessThanOrEqual(31);
    expect(reports.every(report => !report.reset && !report.pulses.length)).toBe(true);
    expect(reports.every(report => report.originFrame === originFrame)).toBe(true);
    expect(reports.at(-1)!.frames).toBeGreaterThan(sampleRate * .96);
    for (let i = 0; i < 960; i += 64) render([block], 64);
    expect(reports.some(report => report.reset)).toBe(false);
    render([block], 64);
    expect(reports.at(-1)).toEqual({originFrame: originFrame + sampleRate + 960, frames: 64, pulses: [], reset: true});
    const before = reports.length;
    port.onmessage!({data: {type: 'close'}});
    expect(port.close).toHaveBeenCalledOnce();
    expect(render([block], 64)).toBe(false);
    expect(reports).toHaveLength(before);
  });

  // When a page connects another source WebKit gives a mono input two silent channels for a quantum, and Chromium can
  // leave out one or two quanta.
  it.each([
    ['two channels for a quantum', 1, 2, 0], ['one channel for a quantum', 2, 1, 0],
    ['a gap of one quantum', 1, 1, 128], ['a gap of two quanta', 2, 2, 256],
  ])('goes on through %s and keeps the dates of the attacks around it', async (_, channels, shown, gap) => {
    const {context, reports, render} = harness(sampleRate);
    await createTempoNode(context);
    const block = new Float32Array(128), attacks: number[] = [];
    let at = 0;
    for (let i = 0; i < 1500; i++, at += block.length) {
      // Some come soon after an attack, which is not told of before, and one in the very quantum of an attack.
      const seam = i % 40 === 5 || i === 600;
      if (seam) at += gap;
      block[0] = i % 200 ? 0 : 1;
      if (block[0]) attacks.push(at);
      render(Array.from({length: seam ? shown : channels}, () => block), block.length, sampleRate + at);
    }
    expect(reports.every(r => !r.reset && r.originFrame === sampleRate)).toBe(true);
    expect(at - reports.at(-1)!.frames).toBeLessThan(sampleRate / 30 + block.length);
    expect(reports.flatMap(r => r.pulses.map(p => Math.round(p.time * sampleRate)))).toEqual(attacks);
  });

  it.each([1024, 4096, -256])('restarts after a %i frame discontinuity and drops pending attacks', async jump => {
    const {context, reports, render} = harness(sampleRate);
    await createTempoNode(context);
    const block = new Float32Array(128);
    block[0] = 1;
    render([block]);
    block.fill(0);
    // A short gap goes by. It belongs to this run alone.
    for (let i = 1; i < 16; i++) render([block], block.length, sampleRate + (i < 9 ? i : i + 1) * block.length);
    // The first attack is still inside the onset confirmation window.
    expect(reports.at(-1)).toMatchObject({originFrame: sampleRate, pulses: [], reset: false});
    const originFrame = sampleRate + 17 * block.length + jump;
    const half = block.subarray(0, 64);
    render([half], half.length, originFrame);
    expect(reports.at(-1)).toEqual({originFrame, frames: 64, pulses: [], reset: true});
    for (let i = 0; i < 40; i++) render([block]);
    expect(reports.flatMap(r => r.pulses)).toEqual([]);
    const offset = 64 + 40 * block.length;
    block[0] = 1;
    render([block]);
    block.fill(0);
    for (let i = 0; i < 40; i++) render([block]);
    expect(reports.filter(r => r.reset)).toHaveLength(1);
    const hit = reports.find(r => r.pulses.length)!;
    expect(hit.originFrame).toBe(originFrame);
    expect(hit.pulses[0].time).toBeCloseTo(offset / sampleRate, 8);
  });

  // Chromium does not renew the frame number of a quantum while the page changes its audio graph, as it does for
  // every note it plays, and catches up with a later one.
  it.each(['beats', 'probe'])('keeps its clock where the browser repeats a frame number: %s', async mode => {
    const {context, port, reports, calibrations, render} = harness(sampleRate);
    await createTempoNode(context);
    const block = new Float32Array(128), output = new Float32Array(128);
    let shown = 0;
    if (mode === 'probe') port.onmessage!({data: {type: 'calibrate', id: 1}});
    for (let i = 0; i < 1500; i++) {
      block[0] = i % 200 ? 0 : 1;
      if (i % 9 < 7) shown = sampleRate + i * 128;
      render([block], 128, shown, output);
    }
    if (mode === 'probe') {
      expect(calibrations).toEqual([{type: 'calibration', id: 1, error: expect.stringMatching(/No consistent/)}]);
      return;
    }
    expect(reports.every(r => r.originFrame === sampleRate && !r.reset)).toBe(true);
    expect(reports.at(-1)!.frames).toBeGreaterThan(1480 * 128);
    expect(reports.flatMap(r => r.pulses.map(p => Math.round(p.time * sampleRate)))).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map(i => i * 25600));
  });

  it('leaves the processor of another copy of the package in the same context alone', async () => {
    const {context, evaluate, reports, render} = harness();
    // Each copy knows only the contexts it has prepared itself.
    evaluate(__WM_TEMPO_WORKLET__);
    await createTempoNode(context);
    evaluate(__WM_TEMPO_WORKLET__);
    for (let i = 0; i < 20; i++) render([new Float32Array(128)]);
    expect(reports).toHaveLength(1);
  });

  it('releases both URLs and shares registration after a failed first attempt', async () => {
    const {context, addModule} = harness();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    addModule.mockRejectedValueOnce(new Error('Blocked module'));
    await expect(createTempoNode(context)).rejects.toThrow('Blocked module');
    const [a, b] = await Promise.all([createTempoNode(context), createTempoNode(context)]);
    expect(a).not.toBe(b);
    expect(addModule).toHaveBeenCalledTimes(2);
    expect(revoke.mock.calls).toEqual(addModule.mock.calls);
  });
});
