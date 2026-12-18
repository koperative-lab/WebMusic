import {afterEach, describe, expect, it, vi} from 'vitest';
import {TransportClock} from '@webmusic/kernel/transport';
import {createMicrophoneTempoTracker} from '../../src/analyze/headless';
import type {TempoWorkletReport} from '../../src/analyze/headless/tempo-node';
import {BeatGrid} from '../../src/core/time/BeatGrid';
import {StretchClock} from '../../src/play/core/stretch-clock';

const createNode = vi.hoisted(() => vi.fn<() => Promise<AudioWorkletNode>>());
vi.mock('../../src/analyze/headless/tempo-node', () => ({createTempoNode: createNode}));

function microphone() {
  const track = Object.assign(new EventTarget(), {
    kind: 'audio', readyState: 'live', stop: vi.fn(),
    getSettings: vi.fn<() => {latency?: number}>(() => ({})),
  });
  const getTracks = () => [track];
  const stream = {getTracks, getAudioTracks: getTracks, active: true} as unknown as MediaStream;
  return {stream, track};
}

function processor() {
  const port = {onmessage: null as null | ((event: MessageEvent) => void), postMessage: vi.fn(), close: vi.fn()};
  const node = Object.assign(new EventTarget(), {
    port, connect: vi.fn(), disconnect: vi.fn(), onprocessorerror: null as null | (() => void),
  });
  node.addEventListener('processorerror', () => node.onprocessorerror?.());
  return node;
}

function setup() {
  const input = microphone();
  const getUserMedia = vi.fn(async () => input.stream);
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
  const contexts: Context[] = [];
  class Context extends EventTarget {
    sampleRate = 48000;
    currentTime = 0;
    baseLatency = 0;
    outputLatency = 0;
    getOutputTimestamp = vi.fn(() => ({contextTime: 0, performanceTime: 0}));
    state = 'suspended';
    resume = vi.fn(async () => { this.state = 'running'; });
    close = vi.fn(async () => { this.state = 'closed'; });
    destination = {};
    source = {connect: vi.fn(), disconnect: vi.fn()};
    createMediaStreamSource = vi.fn(() => this.source);
    constructor() {
      super();
      contexts.push(this);
    }
  }
  vi.stubGlobal('AudioContext', Context);
  const nodes: ReturnType<typeof processor>[] = [];
  createNode.mockImplementation(async () => {
    const node = processor();
    nodes.push(node);
    return node as unknown as AudioWorkletNode;
  });
  return {...input, getUserMedia, contexts, Context, nodes};
}

// A 120 BPM run from input seconds 0 through 5.75. Last attack at 5.5.
function beats(originSeconds = 0) {
  const pulses = Array.from({length: 12}, (_, i) => ({time: i * .5, strength: 1, bass: .5}));
  const data: TempoWorkletReport = {originFrame: originSeconds * 48000, frames: 276000, pulses};
  return new MessageEvent('message', {data});
}

afterEach(() => {
  createNode.mockReset();
  vi.unstubAllGlobals();
});

describe('microphone tempo tracking', () => {
  it('opens capture only on start and releases each owned resource exactly once', async () => {
    const {contexts, nodes, getUserMedia, track, stream} = setup();
    const tracker = createMicrophoneTempoTracker();
    expect(tracker.state).toBe('idle');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(0);
    const start = tracker.start();
    expect(tracker.state).toBe('starting');
    await Promise.all([start, tracker.start()]);
    await tracker.start();
    expect(tracker.state).toBe('running');
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(contexts).toHaveLength(1);
    expect(nodes).toHaveLength(1);
    expect(contexts[0].resume).toHaveBeenCalledOnce();
    expect(contexts[0].createMediaStreamSource).toHaveBeenCalledWith(stream);
    expect(contexts[0].source.connect).toHaveBeenCalledWith(nodes[0]);
    expect(contexts[0].source.connect).toHaveBeenCalledOnce();
    expect(nodes[0].connect).toHaveBeenCalledWith(contexts[0].destination);
    tracker.stop();
    tracker.stop();
    expect(tracker.state).toBe('idle');
    expect(track.stop).toHaveBeenCalledOnce();
    expect(contexts[0].source.disconnect).toHaveBeenCalledOnce();
    expect(nodes[0].port.close).toHaveBeenCalledOnce();
    expect(nodes[0].disconnect).toHaveBeenCalledOnce();
    expect(contexts[0].close).toHaveBeenCalledOnce();
  });

  it('uses the input clock, resets on layout changes and ignores old ports after restart', async () => {
    const {stream, track, nodes, getUserMedia, Context} = setup();
    const context = new Context();
    const onUpdate = vi.fn();
    const tracker = createMicrophoneTempoTracker({
      context: context as unknown as AudioContext, stream, onUpdate, historySize: 8,
    });
    await tracker.start();
    const send = nodes[0].port.onmessage!;
    const message = beats();
    send(message);
    expect(tracker.snapshot).toMatchObject({seconds: 5.75, status: 'tracking', bpm: 120, nextBeat: 6});
    expect(tracker.snapshot!.grid!.beats).toHaveLength(8);
    expect(onUpdate).toHaveBeenLastCalledWith(tracker.snapshot);
    send(new MessageEvent('message', {data: {originFrame: 276000, frames: 12000, pulses: [], reset: true}}));
    expect(tracker.snapshot).toMatchObject({seconds: .25, status: 'listening'});
    expect(tracker.snapshot!.grid).toBeUndefined();
    expect(tracker.snapshot!.timing).toMatchObject({capturedAt: 6, reportAgeSeconds: 0});
    expect(tracker.snapshot!.timing!.contextGrid).toBeUndefined();
    tracker.stop();
    await tracker.start();
    const current = tracker.snapshot;
    onUpdate.mockClear();
    send(message);
    expect(tracker.snapshot).toBe(current);
    expect(onUpdate).not.toHaveBeenCalled();
    tracker.stop();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(track.stop).not.toHaveBeenCalled();
    expect(context.close).not.toHaveBeenCalled();
  });

  it('cancels a pending prompt immediately and releases any late grant without ending a new run', async () => {
    const {getUserMedia, track} = setup();
    const old = microphone();
    let grant!: (stream: MediaStream) => void;
    getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
    const tracker = createMicrophoneTempoTracker();
    const first = tracker.start();
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    tracker.stop();
    await expect(first).rejects.toMatchObject({name: 'AbortError'});
    await tracker.start();
    grant(old.stream);
    await vi.waitFor(() => expect(old.track.stop).toHaveBeenCalledOnce());
    expect(tracker.state).toBe('running');
    expect(track.stop).not.toHaveBeenCalled();
    tracker.stop();
  });

  it('allows retry after denied permission and leaves no owned context open', async () => {
    const {getUserMedia, contexts} = setup();
    getUserMedia.mockRejectedValueOnce(new Error('permission denied'));
    const tracker = createMicrophoneTempoTracker();
    await expect(tracker.start()).rejects.toThrow(/denied/);
    expect(tracker.state).toBe('idle');
    expect(contexts.every(context => context.state === 'closed')).toBe(true);
    await tracker.start();
    expect(tracker.state).toBe('running');
    tracker.stop();
  });

  it('avoids asking for permission if worklet preparation fails', async () => {
    const {getUserMedia, contexts} = setup();
    createNode.mockRejectedValueOnce(new Error('worklet blocked'));
    const tracker = createMicrophoneTempoTracker();
    await expect(tracker.start()).rejects.toThrow(/blocked/);
    expect(tracker.state).toBe('idle');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(contexts[0].close).toHaveBeenCalledOnce();
  });

  it('closes a late worklet without requesting a microphone after cancellation', async () => {
    const {getUserMedia, contexts} = setup();
    let register!: (node: AudioWorkletNode) => void;
    createNode.mockReturnValueOnce(new Promise(resolve => { register = resolve; }));
    const tracker = createMicrophoneTempoTracker();
    const pending = tracker.start();
    tracker.stop();
    await expect(pending).rejects.toMatchObject({name: 'AbortError'});
    const node = processor();
    register(node as unknown as AudioWorkletNode);
    await vi.waitFor(() => expect(node.port.close).toHaveBeenCalledOnce());
    expect(node.disconnect).toHaveBeenCalledOnce();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(contexts[0].close).toHaveBeenCalledOnce();
  });

  it('detects a borrowed track stopped without an ended event', async () => {
    const {stream, track, nodes} = setup();
    const onError = vi.fn();
    const tracker = createMicrophoneTempoTracker({stream, onError});
    await tracker.start();
    track.readyState = 'ended';
    nodes[0].port.onmessage!(new MessageEvent('message', {data: {originFrame: 0, frames: 4096, pulses: []}}));
    expect(tracker.state).toBe('idle');
    expect(onError).toHaveBeenCalledOnce();
    expect(track.stop).not.toHaveBeenCalled();
  });

  it('leaves a replacement running if an update callback stops the old input and throws', async () => {
    const {nodes, contexts} = setup();
    let restart: Promise<void> | undefined;
    const tracker = createMicrophoneTempoTracker({
      onUpdate() {
        tracker.stop();
        restart = tracker.start();
        throw new Error('old callback');
      },
    });
    await tracker.start();
    nodes[0].port.onmessage!(new MessageEvent('message', {data: {originFrame: 0, frames: 4096, pulses: []}}));
    await restart;
    expect(tracker.state).toBe('running');
    expect(contexts[1].close).not.toHaveBeenCalled();
    tracker.stop();
  });

  it.each(['ended', 'processorerror'])('tears down a failed capture once on %s', async event => {
    const {nodes, track, contexts} = setup();
    const onError = vi.fn();
    const tracker = createMicrophoneTempoTracker({onError});
    await tracker.start();
    const source = event === 'ended' ? track : nodes[0];
    source.dispatchEvent(new Event(event));
    source.dispatchEvent(new Event(event));
    expect(tracker.state).toBe('idle');
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(contexts[0].close).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
  });
});

describe('microphone beat timing', () => {
  it('maps input samples to the render clock and skips an unsafe beat on delayed delivery', async () => {
    const {nodes, track, contexts} = setup();
    track.getSettings.mockReturnValue({latency: .125});
    const onUpdate = vi.fn();
    const tracker = createMicrophoneTempoTracker({onUpdate});
    await tracker.start();
    const context = contexts[0];
    context.currentTime = 15.8125;
    context.baseLatency = context.outputLatency = .01;
    context.getOutputTimestamp.mockReturnValue({contextTime: 15.75, performanceTime: 12000});
    nodes[0].port.onmessage!(beats(10));
    const frame = tracker.snapshot!;
    expect(onUpdate).toHaveBeenLastCalledWith(frame);
    expect(frame).toMatchObject({seconds: 5.75, nextBeat: 6});
    expect(frame.grid!.beats[0]).toBe(0);
    // The next physical beat at 15.875 needs rendering at 15.8125,
    // already too late. The subsequent beat still has a full period.
    expect(frame.timing).toMatchObject({
      contextTime: 15.8125, capturedAt: 15.625, reportAgeSeconds: .0625,
      inputLatencySeconds: .125, outputLatencySeconds: .0625,
      nextBeatTime: 16.375, scheduleTime: 16.3125,
    });
    expect(frame.timing!.contextGrid!.beats).toEqual(frame.grid!.beats.map(t => t + 9.875));
    tracker.stop();
  });

  it('honours calibrated delays and maps the safe beat into borrowed playback seconds', async () => {
    const {Context, track, nodes} = setup();
    const context = new Context();
    const clock = new TransportClock();
    clock.start(7, 3);
    clock.setRate(2, 7);
    track.getSettings.mockReturnValue({latency: .5});
    context.outputLatency = .5;
    const tracker = createMicrophoneTempoTracker({
      context: context as unknown as AudioContext, playbackClock: () => clock,
      inputLatencySeconds: .0625, outputLatencySeconds: .125, lookaheadSeconds: .1,
    });
    await tracker.start();
    context.currentTime = 15.75;
    nodes[0].port.onmessage!(beats(10));
    const timing = tracker.snapshot!.timing!;
    // 15.8125 is in the future but inside the configured 100 ms lead.
    expect(timing).toMatchObject({
      inputLatencySeconds: .0625, outputLatencySeconds: .125, reportAgeSeconds: 0,
      capturedAt: 15.6875, nextBeatTime: 16.4375, scheduleTime: 16.3125,
      nextBeatPosition: clock.positionAt(16.3125),
    });
    expect(timing.playbackGrid!.beats).toEqual(timing.contextGrid!.beats.map(t => clock.positionAt(t - .125)));
    clock.pause(context.currentTime);
    nodes[0].port.onmessage!(new MessageEvent('message', {data: {originFrame: 480000, frames: 277200, pulses: []}}));
    expect(tracker.snapshot!.timing!.playbackGrid).toBeUndefined();
    expect(tracker.snapshot!.timing!.nextBeatPosition).toBeUndefined();
    expect(timing.playbackGrid!.beats).toHaveLength(12);
    tracker.stop();
  });

  it('projects irregular loops and only uses beats since the latest playback anchor', async () => {
    const {Context, nodes} = setup();
    const context = new Context();
    const shared = context as unknown as AudioContext;
    const clock = new StretchClock(shared, 5, new BeatGrid({bpm: 120, beats: [0, .25, 1, 1.5, 2]}));
    const loop = {start: 0, end: 2};
    clock.commit({time: 10, position: 0, playing: true, rate: 1, loop});
    const tracker = createMicrophoneTempoTracker({context: shared, playbackClock: clock.reader, beatsPerBar: 4});
    await tracker.start();
    const send = nodes[0].port.onmessage!;
    const message = beats(10);
    for (const pulse of message.data.pulses) if (pulse.time % 2) pulse.strength = .45;
    context.currentTime = 15.75;
    send(message);
    const timing = tracker.snapshot!.timing!;
    expect(timing.playbackGrid!.beats).toEqual([0, .25, 1, 1.5, 2, 2.25, 3, 3.5, 4, 4.25, 5, 5.5]);
    expect(timing.playbackGrid!.downbeats).toEqual([0, 2, 4]);
    expect(timing.nextBeatPosition).toBe(6);
    clock.commit({time: 16, position: 0, playing: true, rate: 2, loop});
    send(new MessageEvent('message', {data: {originFrame: 480000, frames: 280800, pulses: []}}));
    expect(tracker.snapshot!.timing!.nextBeatPosition).toBeUndefined();
    context.currentTime = 16.25;
    send(new MessageEvent('message', {data: {
      originFrame: 480000, frames: 300000, pulses: [{time: 6, strength: 1, bass: .5}],
    }}));
    expect(tracker.snapshot!.timing!.playbackGrid).toMatchObject({beats: [0], downbeats: [0], bpm: 60});
    expect(tracker.snapshot!.timing!.nextBeatPosition).toBe(1);
    expect(tracker.snapshot!.timing!.contextGrid!.beats).toHaveLength(13);
    tracker.stop();
  });

  it('withdraws a live prediction on suspension even if the processor stops reporting', async () => {
    const {contexts, nodes} = setup();
    const onUpdate = vi.fn();
    const tracker = createMicrophoneTempoTracker({onUpdate});
    await tracker.start();
    const context = contexts[0];
    context.currentTime = 5.75;
    const send = nodes[0].port.onmessage!;
    send(beats());
    expect(tracker.snapshot!.timing!.scheduleTime).toBe(6);
    context.state = 'suspended';
    context.dispatchEvent(new Event('statechange'));
    expect(tracker.snapshot!.timing?.scheduleTime).toBeUndefined();
    expect(onUpdate).toHaveBeenLastCalledWith(tracker.snapshot);
    await context.resume();
    context.dispatchEvent(new Event('statechange'));
    expect(tracker.snapshot!.timing?.scheduleTime).toBeUndefined();
    send(new MessageEvent('message', {data: {originFrame: 0, frames: 280800, pulses: []}}));
    expect(tracker.snapshot!.timing!.scheduleTime).toBe(6);
    tracker.stop();
  });

  it('uses zero for invalid input latency and device fallback for an empty output stamp', async () => {
    const {track, nodes, contexts} = setup();
    track.getSettings.mockReturnValue({latency: NaN});
    const tracker = createMicrophoneTempoTracker();
    await tracker.start();
    contexts[0].baseLatency = .03125;
    contexts[0].outputLatency = .0625;
    // A coarse context clock cannot put the report before its render end.
    contexts[0].currentTime = 5.74;
    nodes[0].port.onmessage!(beats());
    expect(tracker.snapshot!.timing).toMatchObject({
      contextTime: 5.75, capturedAt: 5.75, reportAgeSeconds: 0, inputLatencySeconds: 0,
      outputLatencySeconds: .09375, nextBeatTime: 6, scheduleTime: 5.90625,
    });
    tracker.stop();
  });

  it('accepts explicit zero calibration for a routed stream with no hardware delay', async () => {
    const {nodes, contexts, stream, track} = setup();
    track.getSettings.mockReturnValue({latency: .1});
    const tracker = createMicrophoneTempoTracker({
      stream, inputLatencySeconds: 0, outputLatencySeconds: 0, lookaheadSeconds: 0,
    });
    await tracker.start();
    contexts[0].outputLatency = .07;
    contexts[0].currentTime = 5.99;
    nodes[0].port.onmessage!(beats());
    expect(tracker.snapshot!.timing).toMatchObject({
      inputLatencySeconds: 0, outputLatencySeconds: 0, nextBeatTime: 6, scheduleTime: 6,
    });
    tracker.stop();
  });

  it.each(['suspended', 'stalled'])('withholds scheduling for %s delivery', async mode => {
    const {contexts, nodes} = setup();
    const tracker = createMicrophoneTempoTracker();
    await tracker.start();
    const context = contexts[0];
    context.currentTime = mode === 'stalled' ? 9 : 5.75;
    if (mode === 'suspended') context.state = 'suspended';
    nodes[0].port.onmessage!(beats());
    expect(tracker.snapshot!.timing!.scheduleTime).toBeUndefined();
    expect(tracker.snapshot!.timing!.nextBeatPosition).toBeUndefined();
    tracker.stop();
  });

  it.each([
    {inputLatencySeconds: -.01}, {outputLatencySeconds: NaN},
    {lookaheadSeconds: Infinity}, {playbackClock: new TransportClock()},
  ])('rejects invalid timing before opening capture: %o', async options => {
    const {getUserMedia} = setup();
    await expect(async () => createMicrophoneTempoTracker(options).start()).rejects.toThrow();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe('active latency calibration', () => {
  function reply(id: number, roundTripSeconds = .096) {
    return new MessageEvent('message', {data: {
      type: 'calibration', id, roundTripSeconds, measurements: 4, confidence: .9,
    }});
  }

  it('measures once on request, preserves input history units and schedules using the measured path', async () => {
    const {nodes, contexts, track} = setup();
    track.getSettings.mockReturnValue({latency: .01});
    const onUpdate = vi.fn();
    const tracker = createMicrophoneTempoTracker({onUpdate});
    await expect(tracker.calibrate()).rejects.toThrow(/running/i);
    await tracker.start();
    const context = contexts[0], port = nodes[0].port;
    context.currentTime = 5.75;
    context.outputLatency = .026;
    port.onmessage!(beats());
    expect(port.postMessage).not.toHaveBeenCalled();
    expect(tracker.snapshot!.timing!.scheduleTime).toBeCloseTo(5.964);
    const measurement = tracker.calibrate();
    expect(onUpdate).toHaveBeenLastCalledWith(tracker.snapshot);
    expect(tracker.snapshot).toMatchObject({status: 'listening', bpm: 0});
    expect(tracker.calibrate()).toBe(measurement);
    expect(tracker.calibrating).toBe(true);
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({type: 'calibrate', id: 1});
    port.onmessage!(beats(2));
    expect(tracker.snapshot?.timing).toBeUndefined();
    context.currentTime = 9;
    port.onmessage!(reply(1));
    const result = await measurement;
    expect(tracker.calibration).toBe(result);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).toMatchObject({contextTime: 9, roundTripSeconds: .096, outputLatencySeconds: .026, measurements: 4});
    expect(result.inputLatencySeconds).toBeCloseTo(.07);
    expect(tracker.calibrating).toBe(false);
    context.currentTime = 15.75;
    port.onmessage!(beats(10));
    expect(tracker.snapshot).toMatchObject({nextBeat: 6, seconds: 5.75, bpm: 120});
    expect(tracker.snapshot!.timing!.nextBeatTime).toBeCloseTo(15.93);
    expect(tracker.snapshot!.timing!.scheduleTime).toBeCloseTo(15.904);
    const failed = tracker.calibrate();
    port.onmessage!(reply(1, .05));
    expect(tracker.calibrating).toBe(true);
    port.onmessage!(new MessageEvent('message', {data: {type: 'calibration', id: 2, error: 'No reliable return'}}));
    await expect(failed).rejects.toThrow(/reliable return/);
    expect(tracker.calibration).toBe(result);
    expect(tracker.state).toBe('running');
    context.dispatchEvent(new Event('sinkchange'));
    expect(tracker.calibration).toBeUndefined();
    tracker.stop();
  });

  it('allows a callback to stop capture when an old deadline is withdrawn', async () => {
    const {nodes} = setup();
    const tracker = createMicrophoneTempoTracker({
      onUpdate(frame) { if (!frame.timing && tracker.calibrating) tracker.stop(); },
    });
    await tracker.start();
    nodes[0].port.onmessage!(beats());
    await expect(tracker.calibrate()).rejects.toMatchObject({name: 'AbortError'});
    expect(tracker.state).toBe('idle');
    expect(nodes[0].port.close).toHaveBeenCalledOnce();
  });

  it('uses a borrowed route, fixes one end of the split and releases neither borrowed resource', async () => {
    const {Context, nodes, stream, track} = setup();
    const context = new Context();
    context.outputLatency = .13;
    const route = {context, disconnect: vi.fn()};
    const tracker = createMicrophoneTempoTracker({
      context: context as unknown as AudioContext, stream, calibrationOutput: route as unknown as AudioNode,
      outputLatencySeconds: 0,
    });
    await tracker.start();
    expect(nodes[0].connect).toHaveBeenCalledExactlyOnceWith(route);
    const measurement = tracker.calibrate();
    nodes[0].port.onmessage!(reply(1, .08));
    expect(await measurement).toMatchObject({inputLatencySeconds: .08, outputLatencySeconds: 0});
    tracker.stop();
    expect(tracker.calibration).toBeUndefined();
    expect(route.disconnect).not.toHaveBeenCalled();
    expect(track.stop).not.toHaveBeenCalled();
    expect(context.close).not.toHaveBeenCalled();
  });

  it('rejects a foreign route before microphone permission and conflicting overrides before emitting probes', async () => {
    const {Context, getUserMedia, nodes} = setup();
    const foreign = {context: new Context()} as unknown as AudioNode;
    const context = new Context() as unknown as AudioContext;
    await expect(createMicrophoneTempoTracker({context, calibrationOutput: foreign}).start()).rejects.toThrow(/context/i);
    expect(getUserMedia).not.toHaveBeenCalled();
    const tracker = createMicrophoneTempoTracker({context, inputLatencySeconds: .1, outputLatencySeconds: .01});
    await tracker.start();
    await expect(tracker.calibrate()).rejects.toThrow(/latenc/i);
    expect(nodes[0].port.postMessage).not.toHaveBeenCalled();
    tracker.stop();
  });

  it('keeps a known input delay and rejects an impossible split without erasing the last measurement', async () => {
    const {nodes} = setup();
    const tracker = createMicrophoneTempoTracker({inputLatencySeconds: .04});
    await tracker.start();
    const pending = tracker.calibrate();
    nodes[0].port.onmessage!(reply(1, .1));
    const result = await pending;
    expect(result.inputLatencySeconds).toEqual(.04);
    expect(result.outputLatencySeconds).toBeCloseTo(.06);
    const invalid = tracker.calibrate();
    nodes[0].port.onmessage!(reply(2, .02));
    await expect(invalid).rejects.toThrow();
    expect(tracker.calibration).toBe(result);
    tracker.stop();
  });

  it('cancels missing reports and permits another attempt', async () => {
    vi.useFakeTimers();
    const {nodes} = setup();
    const tracker = createMicrophoneTempoTracker();
    try {
      await tracker.start();
      const pending = tracker.calibrate();
      vi.advanceTimersByTime(10_000);
      await expect(pending).rejects.toThrow(/time/i);
      expect(nodes[0].port.postMessage).toHaveBeenCalledWith({type: 'cancelCalibration', id: 1});
      const retry = tracker.calibrate();
      nodes[0].port.onmessage!(reply(2));
      expect((await retry).measurements).toBe(4);
      expect(vi.getTimerCount()).toBe(0);
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  it.each(['suspend', 'stop', 'end', 'sinkchange'])('rejects on %s and ignores late measurements', async reason => {
    const {contexts, nodes, track} = setup();
    const tracker = createMicrophoneTempoTracker();
    await tracker.start();
    const pending = tracker.calibrate();
    const send = nodes[0].port.onmessage!;
    if (reason === 'stop') tracker.stop();
    if (reason === 'end') track.dispatchEvent(new Event('ended'));
    if (reason === 'sinkchange') contexts[0].dispatchEvent(new Event('sinkchange'));
    if (reason === 'suspend') {
      contexts[0].state = 'suspended';
      contexts[0].dispatchEvent(new Event('statechange'));
    }
    await expect(pending).rejects.toThrow();
    send(reply(1));
    expect(tracker.calibration).toBeUndefined();
    expect(tracker.calibrating).toBe(false);
    tracker.stop();
  });
});

describe('device clock drift', () => {
  it('holds the last usable output delay while the browser repeats a stale timestamp', async () => {
    const {contexts, nodes} = setup();
    const tracker = createMicrophoneTempoTracker();
    await tracker.start();
    const context = contexts[0];
    context.getOutputTimestamp.mockReturnValue({contextTime: 5.70, performanceTime: 10});
    context.currentTime = 5.75;
    nodes[0].port.onmessage!(beats());
    for (let i = 1; i <= 50; i++) {
      const time = 5.5 + i / 2;
      context.currentTime = time + .25;
      nodes[0].port.onmessage!(new MessageEvent('message', {data: {
        originFrame: 0, frames: context.currentTime * 48000, pulses: [{time, strength: 1, bass: .5}],
      }}));
      expect(tracker.snapshot!.timing!.scheduleTime).toBeCloseTo(time + .45);
      expect(tracker.snapshot!.timing!.driftPpm).toBe(0);
    }
    tracker.stop();
  });

  it.each([-120, 120])('compensates %i ppm in a ten-minute run with outlying device readings', async ppm => {
    const {Context, nodes, track} = setup();
    const context = new Context();
    const clock = new TransportClock();
    const origin = 360000;
    clock.start(origin - 1, 0);
    const tracker = createMicrophoneTempoTracker({
      context: context as unknown as AudioContext, playbackClock: clock, historySize: 256,
    });
    await tracker.start();
    const drift = ppm / 1e6;
    // Rendered attacks on a skewed path. The two device delays vary
    // independently, but after compensation the physical pulse is 120 BPM.
    let lastPosition = 0, largestError = 0;
    const dates = new Map<number, number>();
    for (let i = 0; i < 1200; i++) {
      const raw = i * .5 / (1 - drift);
      const frames = Math.round((raw + .125) * context.sampleRate);
      const t = frames / context.sampleRate;
      context.currentTime = origin + t;
      const outlier = i > 0 && i % 41 === 0;
      track.getSettings.mockReturnValue({latency: .08 + t * drift * .6});
      context.getOutputTimestamp.mockReturnValue({
        contextTime: context.currentTime - (.06 + t * drift * .4 + (outlier ? .08 : 0)),
        performanceTime: 1,
      });
      nodes[0].port.onmessage!(new MessageEvent('message', {data: {
        originFrame: origin * context.sampleRate, frames, pulses: [{time: raw, strength: 1, bass: .5}],
      }}));
      if (i < 64) continue;
      const frame = tracker.snapshot!, timing = frame.timing!;
      expect(frame.bpm).toBeCloseTo(120 * (1 - drift), 6);
      expect(timing.driftPpm).toBeCloseTo(ppm, 3);
      expect(timing.bpm).toBeCloseTo(120, 6);
      expect(timing.playbackGrid!.bpm).toBeCloseTo(120, 6);
      const expected = origin + (i + 1) * .5 - .14;
      largestError = Math.max(largestError, Math.abs(timing.scheduleTime! - expected));
      expect(timing.nextBeatPosition!).toBeGreaterThan(lastPosition);
      lastPosition = timing.nextBeatPosition!;
      expect(timing.contextGrid!.beats.length).toBeLessThanOrEqual(256);
      const first = frame.grid!.beats[0];
      if (dates.has(first)) expect(timing.contextGrid!.beats[0]).toBe(dates.get(first));
      dates.set(raw, timing.contextGrid!.beats.at(-1)!);
    }
    expect(largestError).toBeLessThan(.0001);
    tracker.stop();
  });

  it('ignores message delivery jitter and adapts to sustained buffer changes without inventing skew', async () => {
    const {contexts, nodes} = setup();
    const tracker = createMicrophoneTempoTracker({inputLatencySeconds: .03});
    await tracker.start();
    const context = contexts[0];
    for (let i = 0; i < 100; i++) {
      context.outputLatency = i < 45 ? .03 : .09;
      const time = i < 45 ? i * .5 : 22.5 + (i - 45) * .55;
      const end = time + .125;
      context.currentTime = end + (i % 2 ? .115 : 0);
      nodes[0].port.onmessage!(new MessageEvent('message', {data: {
        originFrame: 0, frames: Math.round(end * 48000), pulses: [{time, strength: 1, bass: .5}],
      }}));
      const timing = tracker.snapshot!.timing!;
      expect(timing.driftPpm).toBe(0);
      if (i > 53) {
        expect(timing.bpm).toBeCloseTo(60 / .55);
        expect(timing.outputLatencySeconds).toBeCloseTo(.09);
        expect(timing.scheduleTime).toBeCloseTo(time + .55 - .12);
      }
    }
    tracker.stop();
  });
});
