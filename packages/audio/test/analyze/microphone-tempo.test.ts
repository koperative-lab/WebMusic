import {afterEach, describe, expect, it, vi} from 'vitest';
import {createMicrophoneTempoTracker} from '../../src/analyze/headless';

const createNode = vi.hoisted(() => vi.fn<() => Promise<AudioWorkletNode>>());
vi.mock('../../src/analyze/headless/tempo-node', () => ({createTempoNode: createNode}));

function microphone() {
  const track = Object.assign(new EventTarget(), {kind: 'audio', readyState: 'live', stop: vi.fn()});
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
    const pulses = Array.from({length: 12}, (_, i) => ({time: i * .5, strength: 1, bass: .5}));
    const message = new MessageEvent('message', {data: {frames: 276000, pulses}});
    send(message);
    expect(tracker.snapshot).toMatchObject({seconds: 5.75, status: 'tracking', bpm: 120, nextBeat: 6});
    expect(tracker.snapshot!.grid!.beats).toHaveLength(8);
    expect(onUpdate).toHaveBeenLastCalledWith(tracker.snapshot);
    send(new MessageEvent('message', {data: {frames: 12000, pulses: [], reset: true}}));
    expect(tracker.snapshot).toMatchObject({seconds: .25, status: 'listening'});
    expect(tracker.snapshot!.grid).toBeUndefined();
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
    nodes[0].port.onmessage!(new MessageEvent('message', {data: {frames: 4096, pulses: []}}));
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
    nodes[0].port.onmessage!(new MessageEvent('message', {data: {frames: 4096, pulses: []}}));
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
