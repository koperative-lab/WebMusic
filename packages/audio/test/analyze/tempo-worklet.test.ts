import {runInNewContext} from 'node:vm';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createTempoNode, type TempoWorkletReport} from '../../src/analyze/headless/tempo-node';
import {createMicrophoneTempoTracker} from '../../src/analyze/headless';

const sampleRate = 48000;

// Evaluate the bundled Blob in an isolated worklet scope. Clone reports at
// the port boundary just as the browser does before returning from postMessage.
function harness(initialFrame = 0) {
  let currentFrame = initialFrame;
  const reports: TempoWorkletReport[] = [];
  const port = {
    postMessage(data: TempoWorkletReport) {
      const copy = structuredClone(data);
      reports.push(copy);
      main.onmessage?.({data: copy});
    },
    onmessage: null as null | ((event: {data: unknown}) => void),
    close: vi.fn(),
  };
  const main = {
    postMessage: (data: unknown) => port.onmessage?.({data}),
    onmessage: null as null | ((event: {data: TempoWorkletReport}) => void),
    close: vi.fn(),
  };
  type Processor = {process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean};
  let registered: new () => Processor;
  let processor: Processor;
  const addModule = vi.fn(async (url: string) => {
    const source = await (await fetch(url)).text();
    runInNewContext(source, {
      sampleRate,
      get currentFrame() { return currentFrame; },
      AudioWorkletProcessor: class {port = port;},
      registerProcessor(name: string, constructor: new () => Processor) {
        expect(name).toBe('webmusic.audio.tempo@2');
        registered = constructor;
      },
    });
  });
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
      expect(name).toBe('webmusic.audio.tempo@2');
      expect(options).toMatchObject({
        channelCount: 2, channelCountMode: 'clamped-max', channelInterpretation: 'discrete',
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      });
      processor = new registered();
    }
  });
  function render(input: Float32Array[], size = 128, at = currentFrame) {
    currentFrame = at;
    // The harness delivers reports synchronously at the end of this quantum.
    audio.currentTime = (at + size) / sampleRate;
    const output = new Float32Array(size).fill(1);
    const active = processor.process([input], [[output]]);
    currentFrame += size;
    if (output.some(x => x !== 0)) throw new Error('Microphone audio reached the destination.');
    return active;
  }
  return {context, addModule, port, reports, render};
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('streaming tempo worklet', () => {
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
        expect(Object.keys(pulse).sort()).toEqual(['bass', 'strength', 'time']);
        expect(report.frames / sampleRate - pulse.time).toBeLessThan(.13);
      }
      previous = report.frames;
    }
    expect(reports.flatMap(r => r.pulses.map(p => p.time))).toEqual(Array.from({length: 10}, (_, i) => i / 2));
    expect(tracker.snapshot).toMatchObject({status: 'tracking', bpm: 120, seconds: previous / sampleRate});
    expect(tracker.snapshot!.grid!.beats).toHaveLength(10);
    for (let i = 0; i < 500; i++) render([]);
    expect(tracker.snapshot!.status).toBe('lost');
    tracker.stop();
    expect(render([])).toBe(false);
  });

  it('counts silent frames, resets on a channel change and stops on close', async () => {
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
    render([block], 64);
    expect(reports.at(-1)).toEqual({originFrame: originFrame + sampleRate, frames: 64, pulses: [], reset: true});
    const before = reports.length;
    port.onmessage!({data: {type: 'close'}});
    expect(port.close).toHaveBeenCalledOnce();
    expect(render([block], 64)).toBe(false);
    expect(reports).toHaveLength(before);
  });

  it.each([4096, -256])('restarts after a %i frame discontinuity and drops pending attacks', async jump => {
    const {context, reports, render} = harness(sampleRate);
    await createTempoNode(context);
    const block = new Float32Array(128);
    block[0] = 1;
    render([block]);
    block.fill(0);
    for (let i = 1; i < 16; i++) render([block]);
    // The first attack is still inside the onset confirmation window.
    expect(reports.at(-1)).toMatchObject({originFrame: sampleRate, pulses: [], reset: false});
    const originFrame = sampleRate + 16 * block.length + jump;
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
