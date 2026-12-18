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
