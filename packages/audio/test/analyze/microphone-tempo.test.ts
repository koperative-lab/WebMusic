import {afterEach, describe, expect, it, vi} from 'vitest';
import {TransportClock} from '@webmusic/kernel/transport';
import {createMicrophoneTempoTracker, type MicrophoneTempoTrackerSnapshot} from '../../src/analyze/headless';
import type {TempoWorkletReport} from '../../src/analyze/headless/tempo-node';
import {BeatGrid} from '../../src/core/time/BeatGrid';
import {StretchClock} from '../../src/play/core/stretch-clock';

const createNode = vi.hoisted(() => vi.fn<() => Promise<AudioWorkletNode>>());
vi.mock('../../src/analyze/headless/tempo-node', () => ({createTempoNode: createNode}));

function microphone() {
  const track = Object.assign(new EventTarget(), {
    kind: 'audio', readyState: 'live', stop: vi.fn(),
    getSettings: vi.fn<() => MediaTrackSettings & {latency?: number}>(() => ({})),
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
  const devices = Object.assign(new EventTarget(), {getUserMedia, enumerateDevices: vi.fn(async (): Promise<MediaDeviceInfo[]> => [])});
  vi.stubGlobal('navigator', {mediaDevices: devices});
  const contexts: Context[] = [];
  class Context extends EventTarget {
    sampleRate = 48000;
    sinkId = 'speaker-a';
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
    delays: {delayTime: {value: number}; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>}[] = [];
    createDelay = vi.fn(() => {
      const delay = {delayTime: {value: 0}, connect: vi.fn(), disconnect: vi.fn()};
      this.delays.push(delay);
      return delay;
    });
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
  return {...input, devices, getUserMedia, contexts, Context, nodes};
}

// A 120 BPM run from input seconds 0 through 5.75. Last attack at 5.5. The
// first is the begin of the input, which does not count.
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

  it('leaves voice processing off for whatever a request does not set', async () => {
    const {getUserMedia} = setup();
    const off = {echoCancellation: false, noiseSuppression: false, autoGainControl: false};
    const asked = () => (getUserMedia.mock.lastCall as unknown as [MediaStreamConstraints])[0];
    // A device from the list of enumerateDevices(), whose fields are getters of its class.
    class Device { get deviceId() { return 'desk'; } get kind() { return 'audioinput'; } }
    Object.defineProperty(Device.prototype, 'deviceId', {enumerable: true});
    const requests: [MediaTrackConstraints | undefined, MediaTrackConstraints][] = [
      [undefined, off],
      [{}, off],
      [{deviceId: {exact: 'desk'}}, {...off, deviceId: {exact: 'desk'}}],
      [{echoCancellation: true, channelCount: 2}, {...off, echoCancellation: true, channelCount: 2}],
      [{deviceId: 'desk', noiseSuppression: undefined}, {...off, deviceId: 'desk'}],
      [{autoGainControl: {ideal: true}, advanced: [{echoCancellation: true}]},
        {...off, autoGainControl: {ideal: true}, advanced: [{echoCancellation: true}]}],
      [new Device() as unknown as MediaTrackConstraints, {...off, deviceId: 'desk'}],
    ];
    const switching = createMicrophoneTempoTracker();
    await switching.start();
    for (const [constraints, expected] of requests) {
      const kept = constraints && {...constraints};
      const tracker = createMicrophoneTempoTracker({constraints});
      await tracker.start();
      expect(asked()).toStrictEqual({audio: expected});
      tracker.stop();
      if (!constraints) continue;
      await switching.switchInput(constraints);
      expect(asked()).toStrictEqual({audio: expected});
      expect({...constraints}).toEqual(kept);
    }
    switching.stop();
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

  // As in a browser: every resume() waits until one of them comes in a user gesture and the context runs.
  function gesture(context: ReturnType<typeof setup>['contexts'][number]) {
    const waiting: (() => void)[] = [], user = {clicks: false};
    context.resume.mockImplementation(() => new Promise<void>(resolve => {
      waiting.push(resolve);
      if (!user.clicks) return;
      context.state = 'running';
      for (const run of waiting.splice(0)) run();
      context.dispatchEvent(new Event('statechange'));
    }));
    return user;
  }

  it('resumes its context on a later start(), before the first run and after any suspension', async () => {
    const {contexts, Context, nodes, getUserMedia} = setup();
    let user!: {clicks: boolean};
    vi.stubGlobal('AudioContext', class extends Context { constructor() { super(); user = gesture(this); } });
    const tracker = createMicrophoneTempoTracker();
    const onLoad = tracker.start();
    await new Promise(resolve => setTimeout(resolve));
    expect(tracker.state).toBe('starting');
    expect(getUserMedia).not.toHaveBeenCalled();
    user.clicks = true;
    expect(tracker.start()).toBe(onLoad);
    await onLoad;
    expect(tracker.state).toBe('running');
    const [context] = contexts;
    expect(context.resume).toHaveBeenCalledTimes(2);
    // Nothing to do while it runs.
    await tracker.start();
    expect(context.resume).toHaveBeenCalledTimes(2);

    for (const state of ['suspended', 'interrupted']) {
      nodes[0].port.onmessage!(beats());
      const {bpm, grid} = tracker.snapshot!;
      expect(bpm).toBe(120);
      user.clicks = false;
      context.state = state;
      context.dispatchEvent(new Event('statechange'));
      expect(tracker.state).toBe('running');
      const calls = context.resume.mock.calls.length;
      const again = tracker.start();
      expect(context.resume).toHaveBeenCalledTimes(calls + 1);
      let resumed = false;
      void again.then(() => { resumed = true; });
      await new Promise(resolve => setTimeout(resolve));
      expect(resumed).toBe(false);
      user.clicks = true;
      expect(tracker.start()).toBe(again);
      await again;
      expect(context.state).toBe('running');
      // The same run: the device, its evidence and its time go on.
      expect(tracker.snapshot).toMatchObject({bpm, grid});
    }
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(contexts).toHaveLength(1);
    tracker.stop();
  });

  it('rejects a start() that cannot resume, keeps the run, and ends the wait on stop()', async () => {
    const {contexts} = setup();
    const onError = vi.fn();
    const tracker = createMicrophoneTempoTracker({onError});
    await tracker.start();
    const [context] = contexts;
    context.state = 'interrupted';
    context.dispatchEvent(new Event('statechange'));
    const refused = new DOMException('Failed to start the audio device', 'InvalidStateError');
    context.resume.mockRejectedValueOnce(refused);
    await expect(tracker.start()).rejects.toBe(refused);
    expect(tracker.state).toBe('running');
    // The next attempt is a new one.
    await tracker.start();
    context.state = 'suspended';
    context.dispatchEvent(new Event('statechange'));
    context.resume.mockReturnValue(new Promise(() => {}));
    const waiting = tracker.start();
    tracker.stop();
    await expect(waiting).rejects.toMatchObject({name: 'AbortError'});
    expect(tracker.state).toBe('idle');
    expect(onError).not.toHaveBeenCalled();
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

  it('keeps AbortError for a start or switch that the page itself has cancelled', async () => {
    const {getUserMedia, nodes} = setup();
    // Firefox reports a microphone that is held by another program or fails like this.
    getUserMedia.mockRejectedValueOnce(new DOMException('Starting audioinput failed', 'AbortError'));
    const tracker = createMicrophoneTempoTracker();
    const failed = {name: 'NotReadableError', message: 'Starting audioinput failed'};
    await expect(tracker.start()).rejects.toMatchObject(failed);
    await tracker.start();
    getUserMedia.mockRejectedValueOnce(new DOMException('Starting audioinput failed', 'AbortError'));
    await expect(tracker.switchInput({deviceId: 'desk'})).rejects.toMatchObject(failed);
    // Every other answer of the browser is passed on as it is.
    const denied = new DOMException('Permission denied', 'NotAllowedError');
    getUserMedia.mockRejectedValueOnce(denied);
    await expect(tracker.switchInput({deviceId: 'desk'})).rejects.toBe(denied);
    expect(tracker.state).toBe('running');
    nodes[1].port.onmessage!(beats());
    expect(tracker.snapshot?.bpm).toBe(120);
    tracker.stop();
  });

  it('releases a late grant if capture was suspended during the permission prompt', async () => {
    const {track, contexts, nodes, getUserMedia} = setup();
    let grant!: (stream: MediaStream) => void;
    const late = microphone();
    getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
    const tracker = createMicrophoneTempoTracker();
    const pending = tracker.start();
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    contexts[0].state = 'suspended';
    contexts[0].dispatchEvent(new Event('statechange'));
    grant(late.stream);
    await expect(pending).rejects.toThrow(/context/i);
    expect(tracker.state).toBe('idle');
    expect(late.track.stop).toHaveBeenCalledOnce();
    expect(contexts[0].createMediaStreamSource).not.toHaveBeenCalled();
    expect(contexts[0].close).toHaveBeenCalledOnce();
    expect(nodes[0].port.close).toHaveBeenCalledOnce();
    await tracker.start();
    tracker.stop();
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('retains the old input if the context suspends during replacement enumeration', async () => {
    const {stream, track, contexts, nodes, devices, getUserMedia} = setup();
    const tracker = createMicrophoneTempoTracker({stream, persistCalibration: true});
    await tracker.start();
    const next = microphone();
    let devicesReady!: (devices: MediaDeviceInfo[]) => void;
    devices.enumerateDevices.mockReturnValueOnce(new Promise(resolve => { devicesReady = resolve; }));
    getUserMedia.mockResolvedValueOnce(next.stream);
    const switching = tracker.switchInput({});
    await vi.waitFor(() => expect(devices.enumerateDevices).toHaveBeenCalledTimes(2));
    contexts[0].state = 'suspended';
    contexts[0].dispatchEvent(new Event('statechange'));
    devicesReady([]);
    await expect(switching).rejects.toThrow(/context/i);
    expect(tracker.state).toBe('running');
    expect(next.track.stop).toHaveBeenCalledOnce();
    expect(nodes[1].disconnect).toHaveBeenCalledOnce();
    expect(nodes[0].disconnect).not.toHaveBeenCalled();
    await contexts[0].resume();
    contexts[0].dispatchEvent(new Event('statechange'));
    nodes[0].port.onmessage!(beats());
    expect(tracker.snapshot?.bpm).toBe(120);
    tracker.stop();
    expect(track.stop).not.toHaveBeenCalled();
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

  it('hears the first live track of a stream and takes delay, identity and end from that one', async () => {
    const {contexts, nodes} = setup();
    class Stream {
      constructor(readonly tracks: unknown[]) {}
      getTracks() { return this.tracks; }
      getAudioTracks() { return this.tracks; }
    }
    vi.stubGlobal('MediaStream', Stream);
    const old = microphone().track, heard = microphone().track, other = microphone().track;
    old.readyState = 'ended';
    old.getSettings.mockReturnValue({deviceId: 'old', latency: .3});
    heard.getSettings.mockReturnValue({deviceId: 'heard', latency: .02});
    other.getSettings.mockReturnValue({deviceId: 'other', latency: .09});
    const onError = vi.fn();
    const stream = new Stream([old, heard, other]) as unknown as MediaStream;
    const tracker = createMicrophoneTempoTracker({stream, onError});
    await tracker.start();
    // Browsers choose among several tracks by their own rules, and may choose the ended one.
    const [[played]] = contexts[0].createMediaStreamSource.mock.calls as unknown as [[Stream]];
    expect(played.tracks).toEqual([heard]);
    contexts[0].currentTime = 5.75;
    nodes[0].port.onmessage!(beats());
    expect(tracker.snapshot!.timing!.inputLatencySeconds).toBe(.02);
    other.readyState = 'ended';
    other.dispatchEvent(new Event('ended'));
    nodes[0].port.onmessage!(new MessageEvent('message', {data: {originFrame: 0, frames: 278400, pulses: []}}));
    expect(tracker.snapshot!.seconds).toBe(5.8);
    void tracker.calibrate().catch(() => {});
    expect(tracker.calibrating).toBe(true);
    heard.readyState = 'ended';
    heard.dispatchEvent(new Event('ended'));
    expect(tracker.state).toBe('idle');
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    await expect(createMicrophoneTempoTracker({stream: new Stream([old]) as unknown as MediaStream}).start())
      .rejects.toThrow('Tempo tracking requires a live audio track.');
    for (const track of [old, heard, other]) expect(track.stop).not.toHaveBeenCalled();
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
    expect(frame.grid!.beats[0]).toBe(.5);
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
    expect(timing.playbackGrid!.beats).toHaveLength(11);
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
    expect(timing.playbackGrid!.beats).toEqual([.25, 1, 1.5, 2, 2.25, 3, 3.5, 4, 4.25, 5, 5.5]);
    expect(timing.playbackGrid!.downbeats).toEqual([2, 4]);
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
    expect(tracker.snapshot!.timing!.contextGrid!.beats).toHaveLength(12);
    tracker.stop();
  });

  it('withdraws a live prediction on suspension even if the processor stops reporting', async () => {
    vi.useFakeTimers();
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
    // This one was too short to move the beat. An unknown one could have.
    expect(tracker.snapshot).toMatchObject({status: 'tracking', bpm: 120, confidence: 0});
    send(new MessageEvent('message', {data: {originFrame: 0, frames: 280800, pulses: []}}));
    expect(tracker.snapshot!.timing!.scheduleTime).toBe(6);
    expect(tracker.snapshot!.confidence).toBeGreaterThan(.9);
    tracker.stop();
    vi.useRealTimers();
  });

  it.each(['owned', 'device', 'stream', 'loop'])('handles a long render pause on %s input', async kind => {
    vi.useFakeTimers();
    const {stream, track, nodes, Context} = setup();
    const ctx = new Context();
    const context = ctx as unknown as AudioContext;
    if (kind === 'device' || kind === 'loop') track.getSettings.mockReturnValue({deviceId: 'identified'});
    const tracker = createMicrophoneTempoTracker({
      context, stream: kind === 'owned' ? undefined : stream,
      calibrationOutput: kind === 'loop' ? {context} as unknown as AudioNode : undefined,
    });
    try {
      await tracker.start();
      const send = nodes[0].port.onmessage!;
      ctx.currentTime = 5.75;
      send(beats());
      ctx.state = 'suspended';
      ctx.dispatchEvent(new Event('statechange'));
      vi.advanceTimersByTime(30000);
      ctx.dispatchEvent(new Event('statechange'));
      await ctx.resume();
      ctx.dispatchEvent(new Event('statechange'));
      ctx.currentTime = 5.8;
      send(new MessageEvent('message', {data: {originFrame: 0, frames: 278400, pulses: []}}));
      expect(tracker.snapshot).toMatchObject({confidence: 0, seconds: 5.8});
      expect(tracker.snapshot!.timing?.scheduleTime).toBeUndefined();
      if (kind === 'owned' || kind === 'device') {
        expect(tracker.snapshot).toMatchObject({status: 'listening', bpm: 0});
        expect(tracker.snapshot!.grid).toBeUndefined();
      } else {
        // The player may have paused with the context. Its next beats tell.
        expect(tracker.snapshot).toMatchObject({status: 'tracking', bpm: 120});
        expect(tracker.snapshot!.grid!.beats.at(-1)).toBe(5.5);
        const pulses = [6, 6.5].map(time => ({time, strength: 1, bass: .5}));
        ctx.currentTime = 6.6;
        send(new MessageEvent('message', {data: {originFrame: 0, frames: 316800, pulses}}));
        expect(tracker.snapshot!.timing?.scheduleTime).toBe(7);
        expect(tracker.snapshot!.grid!.beats.slice(-3)).toEqual([5.5, 6, 6.5]);
      }
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  // Reports at 40 Hz on the clock of the context, which stands still in a pause. The attacks go by the wall clock,
  // except those of a loop, whose player pauses with the context. Each is told of 75 ms after it sounded, which can be
  // after a pause. An input that begins or comes back sets in with an attack too. An uneven performer is up to so many
  // milliseconds early.
  function playing(ctx: ReturnType<typeof setup>['contexts'][number], port: ReturnType<typeof processor>['port'],
                   {step = 500, levels = [1], loop = false, uneven = 0} = {}) {
    /** From which millisecond of the clock on the player is how far ahead of it. */
    const ahead = [{from: 0, by: 0}], untold: TempoWorkletReport['pulses'] = [];
    const clock = () => Math.round(ctx.currentTime * 1000), pass = (ms: number) => { vi.advanceTimersByTime(ms); };
    const sound = (after: number, strength: number, bass = 0) => {
      untold.push({time: ctx.currentTime + after / 1000, strength, bass});
      untold.sort((a, b) => a.time - b.time);
    };
    const advance = () => {
      pass(25);
      ctx.currentTime = (clock() + 25) / 1000;
      const at = clock() + ahead.at(-1)!.by, strength = at % step ? 0 : levels[at / step % levels.length];
      if (strength) sound(-uneven * (at / step * 5 % 7) / 6, strength, .5);
      const left = untold.findIndex(({time}) => time > ctx.currentTime - .0745);
      return untold.splice(0, left < 0 ? untold.length : left);
    };
    const report = (pulses: TempoWorkletReport['pulses']) => {
      port.onmessage!(new MessageEvent('message', {data: {originFrame: 0, frames: clock() * 48, pulses}}));
    };
    return {
      /** Milliseconds to an input time from the nearest beat, or bar if the levels are those of its beats. */
      error(seconds: number, period = step * levels.length) {
        const ms = seconds * 1000, {by} = ahead.filter(({from}) => from <= ms).at(-1)!, x = (ms + by) / period;
        return Math.abs(Math.round(period * (x - Math.round(x))));
      },
      run(milliseconds: number) {
        for (let left = milliseconds; left > 0; left -= 25) report(advance());
      },
      /**
       * A new way to the context can be some milliseconds longer. A page that is busy when the context runs again
       * learns of it later, one that does all at once learns of both changes only then. An extra attack comes so
       * many milliseconds after the resume, and has this strength.
       */
      async pause(milliseconds: number, {longer = 0, state = 'suspended', busy = 0, atOnce = false, extra = []}: {
        longer?: number; state?: string; busy?: number; atOnce?: boolean; extra?: [number, number] | [];
      } = {}) {
        const changed = () => { ctx.dispatchEvent(new Event('statechange')); };
        ctx.state = state;
        if (!atOnce) {
          changed();
          // The last report arrives in the pause.
          report([]);
        }
        pass(milliseconds);
        await ctx.resume();
        const from = clock();
        sound(30, 1);
        // Until the page can act the former connection goes on with what it has held.
        const held: TempoWorkletReport['pulses'] = [];
        for (let left = busy; left > 0; left -= 25) held.push(...advance().map(pulse => ({...pulse, strength: 2})));
        if (atOnce) changed();
        ahead.push({from, by: ahead.at(-1)!.by + (loop ? 0 : milliseconds) - longer});
        changed();
        if (busy) {
          report(held);
          sound(30, 1);
        }
        if (extra.length) sound(...extra);
      },
    };
  }

  // What the input is, whether its attacks stand still with the context, and the level of each note of a beat.
  it.each([
    ['microphone', false, [1]], ['microphone', false, [1, .5]],
    ['remote', false, [1]], ['remote', false, [1, .5]],
    ['graph', false, [1]], ['graph', false, [1, .5]],
    ['graph', true, [1]], ['graph', true, [1, .5]],
  ] as const)('withholds the next beat after a short pause until an attack confirms it: %s, loop %s, %o', async (kind, loop, levels) => {
    vi.useFakeTimers();
    const {stream, track, nodes, Context} = setup();
    const ctx = new Context();
    if (kind !== 'graph') track.getSettings.mockReturnValue({deviceId: 'identified'});
    const seen: MicrophoneTempoTrackerSnapshot[] = [];
    const tracker = createMicrophoneTempoTracker({
      context: ctx as unknown as AudioContext, stream: kind === 'microphone' ? undefined : stream, onUpdate: s => { seen.push(s); },
    });
    try {
      await tracker.start();
      const stage = playing(ctx, nodes[0].port, {step: 500 / levels.length, levels: [...levels], loop});
      stage.run(8100);
      expect(tracker.snapshot!.bpm).toBeCloseTo(120);
      expect(stage.error(tracker.snapshot!.timing!.nextBeatTime!)).toBe(0);
      for (const [pause, longer, state] of [[250, 0], [700, 25], [125, 50, 'interrupted'], [975, 0]] as [number, number?, string?][]) {
        const {confidence, seconds} = tracker.snapshot!;
        expect(confidence).toBeGreaterThan(.9);
        seen.length = 0;
        await stage.pause(pause, {longer, state});
        stage.run(3000);
        // The tempo is known throughout, the place of the beat only from an attack on.
        expect(seen.map(s => s.status)).not.toContain('lost');
        for (const s of seen) expect(s.bpm).toBeCloseTo(120);
        const back = seen.findIndex(s => s.timing?.nextBeatTime !== undefined);
        for (const s of seen.slice(0, back)) {
          expect(s).toMatchObject({status: 'tracking', confidence: 0});
          expect(s.nextBeat).toBeUndefined();
          expect(s.phase).toBeUndefined();
          expect(s.timing?.scheduleTime).toBeUndefined();
        }
        expect(seen[back].seconds - seconds).toBeGreaterThan(.15);
        expect(seen[back].seconds - seconds).toBeLessThan(kind === 'graph' ? 1.25 : .75);
        for (const s of seen.slice(back)) {
          expect(s.confidence).toBeGreaterThan(.5);
          expect(stage.error(s.timing!.nextBeatTime!)).toBe(0);
          expect(stage.error(s.nextBeat!)).toBe(0);
        }
        // The beats before the pause keep their time. Those that nobody heard in it have none.
        for (const beat of tracker.snapshot!.grid!.beats) expect(stage.error(beat)).toBe(0);
        stage.run(4000);
      }
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  // The attack that tells where the performer has got to is often the third beat after the last one heard. A performer is
  // seldom quite even: whether that beat still belongs to the forecast must not depend on some milliseconds.
  it.each([
    ['microphone', 800, 500, [1, .5, .5, .5]], ['graph', 500, 500, [1, .5, .5, .5]], ['graph', 800, 500, [1, .5, .5, .5]],
    ['graph', 1200, 500, [1]], ['loop', 500, 500, [1]], ['loop', 1200, 500, [1, .5, .5, .5]],
    // The beat before a rest falls into the pause.
    ['loop', 300, 500, [1, .7, .7, .7, .8, .7, .7, 0], 10725],
    // A slight one, and one so soon after another that what came between is told of only in it, or before the beat is found.
    ['microphone', 25, 500, [1, .5, .5, .5]], ['microphone', [25, 75, 200], 500, [1, .5, .5, .5]],
    ['microphone', [300, 50, 200], 500, [1, .5, .5, .5]], ['graph', [100, 200, 100], 500, [1, .5, .5, .5]],
    // Almost whole beats: a loop that stood still is likelier than a player that went on.
    ['loop', 2050, 500, [1, .5, .5, .5]],
    // Of a player that was away for longer than the forecast an offbeat comes where a loop would have its beat, or close to it.
    ['graph', 2250, 250, [1, .3]], ['graph', 3250, 250, [1, .3]], ['graph', 5200, 250, [1, .4]],
    // After a sixth of a beat a swung note can look like the beat of a player that went on, just before that of the loop.
    ['loop', 60, 125, [1, 0, .5], 9225],
  ] as [string, number | number[], number, number[], number?][])('keeps the pulse of a %s through a pause of %o ms wherever in the beat it begins: every %i ms %o', async (kind, pause, step, levels, from = 8125) => {
    const period = step === 500 ? step : step * levels.length, [first, between, second] = [pause].flat();
    vi.useFakeTimers();
    try {
      for (const uneven of [0, 12]) for (let begin = 0; begin < period; begin += 50) {
        const {stream, nodes, Context} = setup();
        const ctx = new Context(), seen: MicrophoneTempoTrackerSnapshot[] = [];
        const tracker = createMicrophoneTempoTracker({
          context: ctx as unknown as AudioContext, stream: kind === 'microphone' ? undefined : stream, onUpdate: s => { seen.push(s); },
        });
        await tracker.start();
        const stage = playing(ctx, nodes[0].port, {step, levels: [...levels], loop: kind === 'loop', uneven});
        stage.run(from + begin);
        await stage.pause(first);
        if (between) {
          stage.run(between);
          await stage.pause(second);
        }
        const resumed = ctx.currentTime;
        seen.length = 0;
        stage.run(3000);
        for (const s of seen) {
          expect(s.status).toBe('tracking');
          expect(Math.abs(s.bpm - 60000 / period)).toBeLessThan(3);
          if (s.nextBeat !== undefined && s.confidence) expect(stage.error(s.nextBeat, period)).toBeLessThan(uneven ? 40 : 10);
          if (levels.length !== 4) continue;
          expect(s.beatsPerBar).toBe(4);
          for (const beat of s.grid!.downbeats!) if (beat > resumed) expect(stage.error(beat)).toBeLessThan(15);
        }
        expect(seen.find(s => s.nextBeat !== undefined)!.seconds - resumed).toBeLessThan(kind === 'microphone' ? .8 : 1.25);
        // Each attack has its own date, also the last one before the pause, and nothing else is a beat.
        for (const beat of tracker.snapshot!.grid!.beats) expect(stage.error(beat, period)).toBeLessThanOrEqual(uneven && 15);
        tracker.stop();
      }
    } finally { vi.useRealTimers(); }
  });

  // The attacks of an input are at least 55 ms apart.
  it.each([
    ['microphone', 'a faint noise just before the beat', 500, [1, .5, .5, .5], 8100, 800, [540, .02]],
    ['graph', 'a faint noise in a rest', 500, [1, .7, .7, .7, .8, .7, .7, 0], 10100, 800, [350, .02]],
    // The follower itself compares an attack with those of the last two seconds only.
    ['microphone', 'a faint noise long after the last beat', 1000, [1], 12100, 2200, [640, .02]],
    ['graph', 'a faint noise long after the last beat', 1000, [1], 12100, 1800, [180, .02]],
    ['graph', 'a grace note', 1000, [1], 12100, 2200, [640, .3]],
  ] as [string, string, number, number[], number, number, [number, number]][])('does not take for the beat of a %s after a pause %s, every %i ms %o', async (kind, _, step, levels, from, pause, extra) => {
    vi.useFakeTimers();
    const {stream, nodes, Context} = setup();
    const ctx = new Context(), seen: MicrophoneTempoTrackerSnapshot[] = [];
    const tracker = createMicrophoneTempoTracker({
      context: ctx as unknown as AudioContext, stream: kind === 'microphone' ? undefined : stream, onUpdate: s => { seen.push(s); },
    });
    try {
      await tracker.start();
      const stage = playing(ctx, nodes[0].port, {step, levels});
      stage.run(from);
      seen.length = 0;
      await stage.pause(pause, {extra});
      stage.run(3000);
      for (const s of seen) {
        expect(s.status).toBe('tracking');
        expect(s.bpm).toBeCloseTo(60000 / step);
        if (s.nextBeat !== undefined) expect(stage.error(s.nextBeat, step)).toBe(0);
        for (const beat of s.grid!.beats) expect(stage.error(beat, step)).toBe(0);
      }
      expect(seen.find(s => s.nextBeat !== undefined)!.seconds - from / 1000).toBeLessThan(kind === 'microphone' ? .8 : .3 + 2 * step / 1000);
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  it.each(['microphone', 'graph'])('finds the beat of a %s after a pause in a passage that has become much softer', async kind => {
    vi.useFakeTimers();
    const {stream, nodes, Context} = setup();
    const ctx = new Context(), levels = [1];
    const tracker = createMicrophoneTempoTracker({context: ctx as unknown as AudioContext, stream: kind === 'microphone' ? undefined : stream});
    try {
      await tracker.start();
      const stage = playing(ctx, nodes[0].port, {levels});
      stage.run(8100);
      for (let i = 0; i < 8; i++) {
        levels[0] *= .65;
        stage.run(1000);
      }
      expect(tracker.snapshot).toMatchObject({status: 'tracking', bpm: 120});
      await stage.pause(800);
      stage.run(1000);
      expect(tracker.snapshot).toMatchObject({status: 'tracking', bpm: 120});
      expect(stage.error(tracker.snapshot!.nextBeat!)).toBe(0);
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  // The beat at 8.5 s is told of only after the resume. Until then the forecast seems to end at 9.5 s, before the performer is heard again.
  it.each([1100, 1150, 1250])('counts a beat just before a pause of %i ms that is told of only after it', async pause => {
    vi.useFakeTimers();
    const {nodes, Context} = setup();
    for (const played of [true, false]) {
      const ctx = new Context(), seen: MicrophoneTempoTrackerSnapshot[] = [], levels = Array.from({length: 60}, () => 1);
      const tracker = createMicrophoneTempoTracker({context: ctx as unknown as AudioContext, onUpdate: s => { seen.push(s); }});
      try {
        if (!played) levels[17] = 0;
        await tracker.start();
        const stage = playing(ctx, nodes.at(-1)!.port, {levels});
        stage.run(8525);
        seen.length = 0;
        await stage.pause(pause);
        stage.run(3000);
        for (const s of seen) if (s.nextBeat !== undefined) expect(stage.error(s.nextBeat, 500)).toBe(0);
        if (!played) {
          expect(seen.find(s => !s.bpm)!.seconds).toBeLessThan(8.7);
          continue;
        }
        // The beat at 10 s confirms it.
        expect(new Set(seen.map(s => s.status))).toEqual(new Set(['tracking']));
        expect(seen.find(s => s.nextBeat !== undefined)!.seconds).toBeLessThan(9.1);
      } finally { tracker.stop(); }
    }
    vi.useRealTimers();
  });

  it('gives the pulse of a microphone up as soon as several pauses together outlast its forecast', async () => {
    vi.useFakeTimers();
    const {nodes, Context} = setup();
    const ctx = new Context();
    const tracker = createMicrophoneTempoTracker({context: ctx as unknown as AudioContext});
    try {
      await tracker.start();
      const stage = playing(ctx, nodes[0].port);
      // The last beat is heard at 8 s, and the forecast ends at 9.5 s.
      stage.run(8100);
      await stage.pause(300);
      stage.run(75);
      expect(tracker.snapshot).toMatchObject({status: 'tracking', confidence: 0});
      await stage.pause(1050);
      expect(tracker.snapshot).toMatchObject({status: 'listening', bpm: 0});
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  it.each([true, false])('still tracks a fast passage while it hears a whole beat after a pause, loop %s', async loop => {
    vi.useFakeTimers();
    const {stream, nodes, Context} = setup();
    const ctx = new Context(), seen: MicrophoneTempoTrackerSnapshot[] = [];
    const tracker = createMicrophoneTempoTracker({context: ctx as unknown as AudioContext, stream, onUpdate: s => { seen.push(s); }});
    try {
      await tracker.start();
      const stage = playing(ctx, nodes[0].port, {step: 225, loop});
      // Almost a beat after the last one heard: with the beat that is waited for more than three have passed.
      stage.run(8300);
      const {seconds, bpm, grid} = tracker.snapshot!;
      seen.length = 0;
      await stage.pause(300);
      stage.run(700);
      const [first] = seen.filter(s => s.confidence);
      expect(first.seconds - grid!.beats.at(-1)!).toBeGreaterThan(.7);
      for (const s of seen) if (s.seconds < first.seconds) expect(s).toMatchObject({status: 'tracking', bpm, grid});
      expect(first.seconds - seconds).toBeLessThan(.6);
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  it.each(['microphone', 'graph'])('places the beat of a %s anew after pauses in a row, wherever it is by then', async kind => {
    vi.useFakeTimers();
    const {stream, nodes, Context} = setup();
    const ctx = new Context(), seen: (number | undefined)[] = [];
    let stage: ReturnType<typeof playing>;
    const tracker = createMicrophoneTempoTracker({
      context: ctx as unknown as AudioContext, stream: kind === 'microphone' ? undefined : stream,
      onUpdate({nextBeat, confidence, timing}) {
        // Either the beat is told by all three, or by none.
        expect(nextBeat === undefined).toBe(!confidence);
        expect(nextBeat === undefined).toBe(timing?.nextBeatTime === undefined);
        seen.push(nextBeat && stage.error(nextBeat));
      },
    });
    try {
      await tracker.start();
      stage = playing(ctx, nodes[0].port);
      // Before there is a beat a pause only leaves out attacks.
      stage.run(400);
      await stage.pause(300);
      stage.run(4000);
      expect(tracker.snapshot).toMatchObject({status: 'tracking', bpm: 120});
      for (const [first, second, longer] of [[300, 200, 0], [600, 25, 0], [25, 600, 25], [700, 0, 200]]) {
        // Only a stream can have stood still for a part of the pause.
        if (longer > 100 && kind === 'microphone') continue;
        seen.length = 0;
        await stage.pause(first);
        stage.run(100);
        // A slight one moves the beat of a performer, and leaves that of a stream until its next attack.
        if (first === 25) expect(seen.at(-1)).toBe(kind === 'microphone' ? 0 : 25);
        else expect(seen.at(-1)).toBeUndefined();
        await stage.pause(second, {longer});
        const from = seen.length;
        stage.run(4000);
        const errors = seen.slice(from).filter(error => error !== undefined);
        expect(errors.length).toBeGreaterThan(80);
        expect(Math.max(...errors)).toBe(0);
      }
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  // Before the page can act the context has run again for a while, or has already done so by the first event.
  it.each([
    ['microphone', 450, {busy: 475}], ['graph', 450, {busy: 475}], ['microphone', 5050, {busy: 475}],
    ['microphone', 250, {atOnce: true}], ['graph', 250, {atOnce: true}],
    // The former connection still tells of the attack with which the input came back, close to where the beat was before.
    ['microphone', 250, {atOnce: true, busy: 75}, 8475],
  ] as [string, number, {busy?: number; atOnce?: boolean}, number?][])('finds the beat of a %s after a pause of %i ms that the page learns of late: %o', async (kind, pause, late, from = 8100) => {
    vi.useFakeTimers();
    const {stream, nodes, Context} = setup();
    const ctx = new Context(), seen: (number | undefined)[] = [];
    let stage: ReturnType<typeof playing>;
    const tracker = createMicrophoneTempoTracker({
      context: ctx as unknown as AudioContext, stream: kind === 'microphone' ? undefined : stream,
      onUpdate({nextBeat}) { seen.push(nextBeat && stage.error(nextBeat)); },
    });
    try {
      await tracker.start();
      stage = playing(ctx, nodes[0].port);
      stage.run(from);
      expect(seen.at(-1)).toBe(0);
      await stage.pause(pause, late);
      expect(ctx.createMediaStreamSource.mock.calls.length).toBeGreaterThan(1);
      seen.length = 0;
      stage.run(100);
      expect(new Set(seen)).toEqual(new Set([undefined]));
      stage.run(3000);
      expect(seen.at(-1)).toBe(0);
      expect(new Set(seen)).toEqual(new Set([undefined, 0]));
      const {beats} = tracker.snapshot!.grid!;
      expect(beats.at(-4)).toBeGreaterThan(from / 1000);
      expect(new Set(beats.map(beat => stage.error(beat)))).toEqual(new Set([0]));
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  // A permission prompt can take the audio away for a moment, before the input has a clock of its own.
  it.each(['start', 'switchInput'])('hears an input whose context stood still during its %s', async when => {
    vi.useFakeTimers();
    const {nodes, stream, getUserMedia, Context} = setup();
    const ctx = new Context();
    ctx.currentTime = 100;
    const tracker = createMicrophoneTempoTracker({context: ctx as unknown as AudioContext});
    const prompt = async () => {
      ctx.state = 'interrupted';
      ctx.dispatchEvent(new Event('statechange'));
      vi.advanceTimersByTime(400);
      await ctx.resume();
      ctx.dispatchEvent(new Event('statechange'));
      return stream;
    };
    const run = (at: number) => {
      const pulses = Array.from({length: 5}, (_, i) => ({time: .3 + i * .5, strength: 1, bass: .5}));
      ctx.currentTime = at + 2.4;
      nodes.at(-1)!.port.onmessage!(new MessageEvent('message', {data: {originFrame: at * 48000, frames: 2.4 * 48000, pulses}}));
      expect(tracker.snapshot).toMatchObject({seconds: 2.4, status: 'tracking'});
      expect(tracker.snapshot!.timing!.nextBeatTime).toBeCloseTo(at + 2.8);
    };
    try {
      if (when === 'start') getUserMedia.mockImplementationOnce(prompt);
      await tracker.start();
      run(ctx.currentTime);
      if (when === 'start') return;
      getUserMedia.mockImplementationOnce(prompt);
      ctx.currentTime = 200;
      await tracker.switchInput({});
      // It has not reported yet when the next pause comes.
      await prompt();
      run(200);
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  // Wherever an input begins, its noise sets in at once. The levels of the beats are those of a tone in a browser.
  it('takes no begin of an input for an attack: at the start, after a long pause and after a probe', async () => {
    vi.useFakeTimers();
    const {nodes, contexts} = setup();
    const tracker = createMicrophoneTempoTracker();
    try {
      await tracker.start();
      const [ctx] = contexts, [{port}] = nodes, levels = [351, 313, 328, 341, 341];
      const follow = (originFrame: number, from: number, reset?: boolean) => {
        let locked = Infinity;
        for (let i = 0; i < 90; i++) {
          vi.advanceTimersByTime(25);
          ctx.currentTime += .025;
          const start = from + i * .025, end = start + .025, beat = Math.floor((end - from - .268) / .5 + 1e-9), time = from + .268 + beat * .5;
          const pulses = i ? time > start && time <= end && beat >= 0 ? [{time, strength: levels[beat % 5], bass: .02}] : []
            : [{time: from + .01, strength: .05, bass: .045}];
          port.onmessage!(new MessageEvent('message', {data: {originFrame, frames: Math.round(end * 48000), pulses, reset: reset && !i}}));
          if (tracker.snapshot!.status === 'tracking') locked = Math.min(locked, beat + 1);
        }
        expect(locked).toBe(4);
        expect(tracker.snapshot!.grid!.beats[0]).toBeCloseTo(from + .268);
      };
      follow(0, 0);
      ctx.state = 'suspended';
      ctx.dispatchEvent(new Event('statechange'));
      vi.advanceTimersByTime(5000);
      await ctx.resume();
      ctx.dispatchEvent(new Event('statechange'));
      expect(tracker.snapshot!.status).toBe('listening');
      follow(0, ctx.currentTime);
      const pending = tracker.calibrate();
      ctx.currentTime += 2;
      port.onmessage!(new MessageEvent('message', {data: {type: 'calibration', id: 1, error: 'No return.'}}));
      await expect(pending).rejects.toThrow('No return.');
      follow(ctx.currentTime * 48000, 0, true);
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  it('discards queued reports and stale attacks but reacquires on the same frame clock', async () => {
    vi.useFakeTimers();
    const {contexts, nodes} = setup();
    const onUpdate = vi.fn();
    const tracker = createMicrophoneTempoTracker({onUpdate});
    try {
      await tracker.start();
      const ctx = contexts[0], send = nodes[0].port.onmessage!;
      ctx.currentTime = 15.75;
      send(beats(10));
      ctx.state = 'suspended';
      ctx.dispatchEvent(new Event('statechange'));
      const withdrawn = tracker.snapshot;
      send(beats(10));
      expect(tracker.snapshot).toBe(withdrawn);
      // The last confirmed beat was at 15.5. The third forecast expires at 17.
      vi.advanceTimersByTime(1251);
      await ctx.resume();
      ctx.dispatchEvent(new Event('statechange'));
      expect(tracker.snapshot).toMatchObject({status: 'listening', bpm: 0});
      expect(onUpdate).toHaveBeenLastCalledWith(tracker.snapshot);
      const fresh = tracker.snapshot;
      send(beats(10));
      expect(tracker.snapshot).toBe(fresh);
      const pulses = Array.from({length: 12}, (_, i) => ({time: 6 + i * .625, strength: 1, bass: .5}));
      send(new MessageEvent('message', {data: {
        originFrame: 480000, frames: 13 * 48000, pulses: [...beats(10).data.pulses, ...pulses],
      }}));
      expect(tracker.snapshot).toMatchObject({seconds: 13, status: 'tracking', bpm: 96});
      expect(tracker.snapshot!.grid!.beats[0]).toBe(6);
      expect(tracker.snapshot!.timing!.contextGrid!.beats[0]).toBe(16);
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  it('does not rearm a queued report before the running event or drop fresh input', async () => {
    vi.useFakeTimers();
    const {contexts, nodes} = setup();
    const tracker = createMicrophoneTempoTracker();
    try {
      await tracker.start();
      const ctx = contexts[0], send = nodes[0].port.onmessage!;
      ctx.currentTime = 5.75;
      send(beats());
      ctx.state = 'suspended';
      ctx.dispatchEvent(new Event('statechange'));
      vi.advanceTimersByTime(50);
      await ctx.resume();
      send(beats());
      expect(tracker.snapshot!.timing).toBeUndefined();
      ctx.currentTime = 5.8;
      send(new MessageEvent('message', {data: {originFrame: 0, frames: 278400, pulses: []}}));
      ctx.dispatchEvent(new Event('statechange'));
      expect(tracker.snapshot!.timing?.scheduleTime).toBe(6);
      ctx.state = 'suspended';
      ctx.dispatchEvent(new Event('statechange'));
      vi.advanceTimersByTime(5000);
      await ctx.resume();
      ctx.currentTime = 5.85;
      send(new MessageEvent('message', {data: {originFrame: 0, frames: 280800, pulses: []}}));
      expect(tracker.snapshot).toMatchObject({status: 'listening', seconds: 5.85});
    } finally { tracker.stop(); vi.useRealTimers(); }
  });

  it.each(['devicechange', 'settings'])('forgets the prior microphone after a changed input ID via %s', async trigger => {
    const {contexts, track, devices, nodes} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a'});
    const tracker = createMicrophoneTempoTracker();
    await tracker.start();
    const ctx = contexts[0], send = nodes[0].port.onmessage!;
    ctx.currentTime = 5.75;
    send(beats());
    // Switching only the speakers must not lose the input pulse.
    ctx.sinkId = 'speaker-b';
    ctx.dispatchEvent(new Event('sinkchange'));
    expect(tracker.snapshot!.bpm).toBe(120);
    track.getSettings.mockReturnValue({deviceId: 'input-b'});
    if (trigger === 'devicechange') devices.dispatchEvent(new Event('devicechange'));
    ctx.currentTime = 6.3;
    send(new MessageEvent('message', {data: {originFrame: 0, frames: 302400, pulses: []}}));
    expect(tracker.snapshot).toMatchObject({status: 'listening', bpm: 0});
    expect(tracker.snapshot!.timing?.scheduleTime).toBeUndefined();
    tracker.stop();
  });

  it('withdraws a changed default input and allows a listener to stop during reacquisition', async () => {
    const {contexts, track, devices, nodes} = setup();
    const input = (id: string) => ({kind: 'audioinput', deviceId: id}) as MediaDeviceInfo;
    track.getSettings.mockReturnValue({deviceId: 'default'});
    devices.enumerateDevices.mockResolvedValue([input('a')]);
    const tracker = createMicrophoneTempoTracker({
      autoRecalibrate: true,
      onUpdate(snapshot) { if (snapshot.status === 'listening') tracker.stop(); },
    });
    await tracker.start();
    contexts[0].currentTime = 5.75;
    const send = nodes[0].port.onmessage!;
    send(beats());
    devices.enumerateDevices.mockResolvedValue([input('b')]);
    devices.dispatchEvent(new Event('devicechange'));
    await vi.waitFor(() => expect(tracker.state).toBe('idle'));
    send(beats());
    expect(tracker.snapshot).toBeUndefined();
    expect(track.stop).toHaveBeenCalledOnce();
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
    if (mode === 'suspended') expect(tracker.snapshot!.timing).toBeUndefined();
    else {
      expect(tracker.snapshot!.timing!.scheduleTime).toBeUndefined();
      expect(tracker.snapshot!.timing!.nextBeatPosition).toBeUndefined();
    }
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
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({type: 'calibrate', id: 1, patienceSeconds: 3});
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
    // Firefox mutes a cycle in the audio graph that has no delay, and a digital return closes one.
    const [delay] = context.delays;
    expect(nodes[0].connect).toHaveBeenCalledExactlyOnceWith(delay);
    expect(delay.connect).toHaveBeenCalledExactlyOnceWith(route);
    expect(delay.delayTime.value).toBe(128 / 48000);
    const measurement = tracker.calibrate();
    expect(nodes[0].port.postMessage).toHaveBeenLastCalledWith({type: 'calibrate', id: 1, patienceSeconds: .25});
    // That delay is the tracker's own and no part of the measured path.
    nodes[0].port.onmessage!(reply(1, .08 + 128 / 48000));
    const result = await measurement;
    expect(result.roundTripSeconds).toBeCloseTo(.08, 12);
    expect(result.inputLatencySeconds).toBeCloseTo(.08, 12);
    expect(result.outputLatencySeconds).toBe(0);
    // A direct return is shorter than the probe can resolve, never negative.
    const direct = tracker.calibrate();
    nodes[0].port.onmessage!(reply(2, 127.9 / 48000));
    expect((await direct).roundTripSeconds).toBe(0);
    tracker.stop();
    expect(tracker.calibration).toBeUndefined();
    expect(delay.disconnect).toHaveBeenCalledOnce();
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
      await vi.advanceTimersByTimeAsync(0);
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

describe('device routes and automatic calibration', () => {
  function measured(node: ReturnType<typeof processor>, delay: number, id = 1) {
    node.port.onmessage!(new MessageEvent('message', {data: {
      type: 'calibration', id, roundTripSeconds: delay, confidence: .91, measurements: 5,
    }}));
  }
  function memory() {
    const values = new Map<string, string>();
    return {values, getItem: (k: string) => values.get(k) ?? null,
      setItem(k: string, v: string) { values.set(k, v); }, removeItem(k: string) { values.delete(k); }};
  }
  afterEach(() => vi.useRealTimers());

  it('restores the same device pair with a new clock origin, keeps other outputs separate and forgets on request', async () => {
    const {nodes, track, stream, Context} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a', sampleRate: 44100});
    const storage = memory(), onCalibration = vi.fn();
    const open = async (sinkId = 'speaker-a', origin = 42) => {
      const ctx = new Context();
      ctx.sinkId = sinkId;
      ctx.currentTime = origin;
      ctx.outputLatency = .025;
      const tracker = createMicrophoneTempoTracker({
        context: ctx as unknown as AudioContext, stream, persistCalibration: {storage}, onCalibration,
      });
      await tracker.start();
      return tracker;
    };
    const first = await open();
    expect(first.calibration).toBeUndefined();
    const calibration = first.calibrate();
    measured(nodes[0], .11);
    expect(onCalibration).toHaveBeenCalledWith(await calibration, 'manual');
    expect(storage.values.size).toBeGreaterThan(0);
    first.stop();
    const other = await open('speaker-b');
    expect(other.calibration).toBeUndefined();
    other.stop();
    const reused = await open('speaker-a', 3);
    expect(reused.calibration).toMatchObject({roundTripSeconds: .11, contextTime: 3});
    expect(reused.calibrationSource).toBe('restored');
    expect(onCalibration).toHaveBeenLastCalledWith(reused.calibration, 'restored');
    expect(nodes[2].port.postMessage).not.toHaveBeenCalled();
    nodes[2].port.onmessage!(beats());
    expect(reused.snapshot!.timing!.scheduleTime).toBeCloseTo(5.89);
    reused.clearCalibration();
    expect(reused.calibration).toBeUndefined();
    expect(reused.calibrationSource).toBeUndefined();
    reused.stop();
    const empty = await open();
    expect(empty.calibration).toBeUndefined();
    empty.stop();
  });

  // What a device says about its output, by the age of its context in seconds: the position that has been heard, whether
  // the stamp carries a wall time yet, and the reported latencies.
  const outputs = {
    'a latency that appears after the start': (age: number) => ({
      heard: age < .09 ? 0 : age - .033, stamped: age > .04, baseLatency: .005, outputLatency: age < .09 ? 0 : .028}),
    'a slow output': (age: number) => ({
      heard: Math.max(0, age - .2), stamped: age > .04, baseLatency: .005, outputLatency: age < .2 ? 0 : .195}),
    'an output that wakes up after two seconds': (age: number) => ({
      heard: age < 2 ? 0 : age - .15, stamped: false, baseLatency: 0, outputLatency: age < 2 ? 0 : .15}),
    'a stamp without the latency reported beside it': (age: number) => ({
      heard: age < .06 ? 0 : age, stamped: age >= .06, baseLatency: .003, outputLatency: .016}),
  };
  // Measure 260 ms on a known output, then restore it in a run whose microphone opens before the device has said anything.
  async function restoreBehind(output: (typeof outputs)[keyof typeof outputs]) {
    const {nodes, track, stream, Context} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a', latency: .01});
    const storage = memory();
    const open = async (age: number) => {
      const ctx = new Context();
      const at = (seconds: number, deeper = 0) => {
        const {heard, stamped, baseLatency, outputLatency} = output(seconds);
        Object.assign(ctx, {currentTime: seconds, baseLatency, outputLatency: outputLatency + deeper});
        ctx.getOutputTimestamp.mockReturnValue({contextTime: heard - deeper, performanceTime: stamped ? 1000 * seconds : 0});
      };
      at(age);
      const tracker = createMicrophoneTempoTracker({
        context: ctx as unknown as AudioContext, stream, persistCalibration: {storage},
      });
      await tracker.start();
      const run = (from: number, to: number, deeper = 0) => {
        const sums: number[] = [];
        for (let i = Math.round(from * 30); i <= to * 30; i++) {
          at(i / 30, deeper);
          nodes.at(-1)!.port.onmessage!(new MessageEvent('message', {data: {originFrame: 0, frames: i * 1600, pulses: []}}));
          const {inputLatencySeconds, outputLatencySeconds} = tracker.snapshot!.timing!;
          sums.push(inputLatencySeconds + outputLatencySeconds);
        }
        return sums;
      };
      return {tracker, run};
    };
    const first = await open(10);
    const measuring = first.tracker.calibrate();
    measured(nodes[0], .26);
    const saved = await measuring;
    first.tracker.stop();
    const next = await open(.005);
    expect(next.tracker.calibrationSource).toBe('restored');
    return {...next, saved};
  }

  it.each(Object.entries(outputs))('restores the measured round trip behind %s', async (_, output) => {
    const {tracker, run, saved} = await restoreBehind(output);
    for (const sum of run(.1, 6)) expect(sum).toBeCloseTo(.26, 9);
    const {inputLatencySeconds, outputLatencySeconds} = tracker.snapshot!.timing!;
    expect(outputLatencySeconds).toBeCloseTo(saved.outputLatencySeconds, 9);
    expect(tracker.calibration!.roundTripSeconds).toBe(.26);
    expect(tracker.calibration!.inputLatencySeconds).toBeCloseTo(inputLatencySeconds, 9);
    expect(tracker.calibration!.outputLatencySeconds).toBeCloseTo(outputLatencySeconds, 9);
    tracker.stop();
  });

  it('lengthens a measured path by a buffer that becomes deeper once the output is known', async () => {
    const {tracker, run} = await restoreBehind(outputs['a slow output']);
    run(.1, 6);
    const {inputLatencySeconds, outputLatencySeconds} = tracker.snapshot!.timing!;
    run(6.1, 8, .04);
    expect(tracker.snapshot!.timing!.outputLatencySeconds).toBeCloseTo(outputLatencySeconds + .04, 9);
    expect(tracker.snapshot!.timing!.inputLatencySeconds).toBeCloseTo(inputLatencySeconds, 9);
    tracker.stop();
  });

  it('keeps the measured round trip of a known output while a switch to it settles', async () => {
    const {nodes, track, contexts} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a'});
    const storage = memory();
    const tracker = createMicrophoneTempoTracker({persistCalibration: {storage}});
    await tracker.start();
    const ctx = contexts[0], send = nodes[0].port.onmessage!;
    ctx.outputLatency = .03;
    const pending = tracker.calibrate();
    measured(nodes[0], .1);
    await pending;
    const play = (from: number, to: number) => {
      for (let i = from; i <= to; i++) {
        ctx.currentTime = i / 30;
        send(new MessageEvent('message', {data: {originFrame: 0, frames: i * 1600, pulses: []}}));
      }
      const {inputLatencySeconds, outputLatencySeconds} = tracker.snapshot!.timing!;
      return inputLatencySeconds + outputLatencySeconds;
    };
    ctx.sinkId = 'speaker-b';
    ctx.outputLatency = .09;
    ctx.dispatchEvent(new Event('sinkchange'));
    expect(tracker.calibration).toBeUndefined();
    await new Promise(resolve => setTimeout(resolve));
    expect(play(1, 60)).toBeCloseTo(.09);
    // Back at the first output, whose latency the browser gives only once it plays.
    ctx.sinkId = 'speaker-a';
    ctx.outputLatency = 0;
    ctx.dispatchEvent(new Event('sinkchange'));
    await vi.waitFor(() => expect(tracker.calibrationSource).toBe('restored'));
    expect(play(61, 64)).toBeCloseTo(.1);
    ctx.outputLatency = .03;
    expect(play(65, 180)).toBeCloseTo(.1);
    expect(tracker.snapshot!.timing!.outputLatencySeconds).toBeCloseTo(.03);
    expect(tracker.calibration!.outputLatencySeconds).toBeCloseTo(.03);
    tracker.stop();
  });

  it('restores a keyed digital loop even when each borrowed stream receives a fresh virtual ID', async () => {
    const {nodes, track, stream, Context} = setup();
    const context = new Context() as unknown as AudioContext;
    const storage = memory();
    const options = {
      context, stream, calibrationOutput: {context} as unknown as AudioNode, outputLatencySeconds: 0,
      persistCalibration: {storage, key: 'loop-80ms', virtualInput: true},
    };
    track.getSettings.mockReturnValue({deviceId: 'virtual-1', channelCount: 2});
    const first = createMicrophoneTempoTracker(options);
    await first.start();
    const pending = first.calibrate();
    measured(nodes[0], .1);
    const {roundTripSeconds} = await pending;
    first.stop();
    track.getSettings.mockReturnValue({deviceId: 'virtual-2', channelCount: 2});
    const second = createMicrophoneTempoTracker(options);
    await second.start();
    expect(second.calibration?.roundTripSeconds).toBe(roundTripSeconds);
    second.stop();
  });

  it('saves a stream from an audio graph only by key, whatever identity the browser gives it this time', async () => {
    const {nodes, track, stream} = setup();
    const storage = memory();
    let made = 0;
    const open = async (key?: string) => {
      const id = `WebAudio-${++made}`;
      track.getSettings.mockReturnValue({deviceId: id, channelCount: 2});
      const tracker = createMicrophoneTempoTracker({stream, persistCalibration: {storage, key}});
      await tracker.start();
      return tracker;
    };
    const calibrated = async (key?: string) => {
      const tracker = await open(key), pending = tracker.calibrate();
      measured(nodes.at(-1)!, .1);
      await pending;
      tracker.stop();
    };
    await calibrated();
    expect(storage.values.size).toBe(0);
    await calibrated('mixer');
    expect(storage.values.size).toBe(1);
    const again = await open('mixer');
    expect(again.calibration?.roundTripSeconds).toBe(.1);
    again.stop();
  });

  function pause(context: ReturnType<typeof setup>['contexts'][number], state = 'suspended') {
    context.state = state;
    context.dispatchEvent(new Event('statechange'));
    vi.advanceTimersByTime(200);
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
  }

  // What a source node has buffered while its context stood still delays all that follows.
  it.each(['microphone', 'stream', 'loop'])('connects a suspended %s anew and says that its calibration is of the former connection', async kind => {
    vi.useFakeTimers();
    const {Context, nodes, stream, track} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a'});
    const ctx = new Context(), context = ctx as unknown as AudioContext, sources: (typeof ctx.source)[] = [];
    ctx.createMediaStreamSource.mockImplementation(() => {
      sources.push({connect: vi.fn(), disconnect: vi.fn()});
      return sources.at(-1)!;
    });
    const storage = memory(), onCalibration = vi.fn();
    const options = {
      context, stream: kind === 'microphone' ? undefined : stream, persistCalibration: {storage, key: 'a'}, onCalibration,
      calibrationOutput: kind === 'loop' ? {context} as unknown as AudioNode : undefined,
    };
    const tracker = createMicrophoneTempoTracker(options);
    await tracker.start();
    // Nothing is measured yet, and nothing to say.
    pause(ctx);
    expect(sources).toHaveLength(2);
    expect(onCalibration).not.toHaveBeenCalled();
    const pending = tracker.calibrate();
    measured(nodes[0], .11);
    const exact = await pending;
    expect(exact.approximate).toBeUndefined();
    onCalibration.mockClear();
    for (const state of ['suspended', 'interrupted']) pause(ctx, state);
    expect(sources).toHaveLength(4);
    expect(ctx.createMediaStreamSource).toHaveBeenLastCalledWith(stream);
    for (const [i, source] of sources.entries()) {
      expect(source.connect).toHaveBeenCalledExactlyOnceWith(nodes[0]);
      expect(source.disconnect).toHaveBeenCalledTimes(i < 3 ? 1 : 0);
    }
    // It stays the best that is known, under the same name, and is reported once.
    expect(tracker.calibration).toStrictEqual({...exact, approximate: true});
    expect(tracker.calibrationSource).toBe('manual');
    expect(onCalibration).toHaveBeenCalledExactlyOnceWith(tracker.calibration, 'manual');
    ctx.currentTime = 5.75;
    nodes[0].port.onmessage!(beats());
    expect(tracker.snapshot!.timing!.inputLatencySeconds).toBeCloseTo(exact.inputLatencySeconds, 9);
    // Nobody but the page measures again.
    await vi.advanceTimersByTimeAsync(5000);
    expect(tracker.calibrating).toBe(false);
    const again = tracker.calibrate();
    measured(nodes[0], .13, 2);
    expect(await again).not.toHaveProperty('approximate');
    expect(tracker.calibration).toBe(await again);
    tracker.stop();
    expect(sources.map(source => source.disconnect.mock.calls.length)).toEqual([1, 1, 1, 1]);
    // A saved result was measured on another connection as well. The record itself is exact.
    expect(JSON.parse([...storage.values.values()][0]).calibration).not.toHaveProperty('approximate');
    const next = createMicrophoneTempoTracker(options);
    await next.start();
    expect(next.calibration).toMatchObject({roundTripSeconds: (await again).roundTripSeconds, approximate: true});
    expect(onCalibration).toHaveBeenLastCalledWith(next.calibration, 'restored');
    onCalibration.mockClear();
    pause(ctx);
    expect(onCalibration).not.toHaveBeenCalled();
    next.stop();
  });

  it('measures again after a suspension with autoRecalibrate, once and only what was measured before', async () => {
    vi.useFakeTimers();
    const {nodes, contexts, stream} = setup();
    const onCalibration = vi.fn();
    let act: (() => void) | undefined;
    const tracker = createMicrophoneTempoTracker({
      autoRecalibrate: true, onCalibration(result, source) { onCalibration(result.approximate, source); act?.(); },
    });
    await tracker.start();
    const [context] = contexts, probes = () => nodes[0].port.postMessage.mock.calls.filter(([m]) => m.type === 'calibrate').length;
    pause(context);
    await vi.advanceTimersByTimeAsync(1000);
    expect(probes()).toBe(0);
    void tracker.calibrate();
    measured(nodes[0], .1);
    pause(context);
    expect(onCalibration.mock.calls).toEqual([[undefined, 'manual'], [true, 'manual']]);
    await vi.advanceTimersByTimeAsync(300);
    // Another pause starts the wait anew. What has already been marked is not reported again.
    pause(context);
    await vi.advanceTimersByTimeAsync(300);
    expect(probes()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(probes()).toBe(2);
    measured(nodes[0], .13, 2);
    expect(tracker.calibration).toMatchObject({roundTripSeconds: .13});
    expect(onCalibration.mock.calls.slice(2)).toEqual([[undefined, 'automatic']]);
    // The browser suspends the context for a moment while it changes the speakers. That is one reason to measure, not two.
    context.state = 'suspended';
    context.dispatchEvent(new Event('statechange'));
    context.sinkId = 'speaker-b';
    context.dispatchEvent(new Event('sinkchange'));
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(probes()).toBe(3);
    measured(nodes[0], .14, 3);
    onCalibration.mockClear();
    // The page may act on the report.
    act = () => { act = undefined; tracker.clearCalibration(); };
    pause(context);
    await vi.advanceTimersByTimeAsync(5000);
    expect(probes()).toBe(3);
    expect(tracker.calibration).toBeUndefined();
    void tracker.calibrate();
    measured(nodes[0], .1, 4);
    act = () => { act = undefined; void tracker.calibrate(); };
    pause(context);
    expect(probes()).toBe(5);
    measured(nodes[0], .12, 5);
    await vi.advanceTimersByTimeAsync(5000);
    expect(probes()).toBe(5);
    expect(tracker.calibrationSource).toBe('manual');
    act = () => tracker.stop();
    pause(context);
    expect(tracker.state).toBe('idle');
    await vi.advanceTimersByTimeAsync(5000);
    expect(probes()).toBe(5);
    expect(vi.getTimerCount()).toBe(0);
    expect(stream.active).toBe(true);
  });

  it('coalesces a sink change and an unchanged device list, even for an opaque route', async () => {
    vi.useFakeTimers();
    const {nodes, devices, contexts} = setup();
    const storage = memory();
    const tracker = createMicrophoneTempoTracker({autoRecalibrate: true, persistCalibration: {storage, key: 'opaque'}});
    await tracker.start();
    const result = tracker.calibrate();
    measured(nodes[0], .1);
    await result;
    contexts[0].dispatchEvent(new Event('sinkchange'));
    devices.dispatchEvent(new Event('devicechange'));
    await vi.advanceTimersByTimeAsync(400);
    expect(storage.values.size).toBe(0);
    expect(tracker.calibrating).toBe(true);
    contexts[0].state = 'suspended';
    contexts[0].dispatchEvent(new Event('statechange'));
    expect(tracker.calibrating).toBe(false);
    await contexts[0].resume();
    contexts[0].dispatchEvent(new Event('statechange'));
    await vi.advanceTimersByTimeAsync(400);
    expect(tracker.calibrating).toBe(true);
    measured(nodes[0], .16, 3);
    expect(tracker.calibrationSource).toBe('automatic');
    tracker.stop();
  });

  it('keeps the record of an output that is back before the device list has answered', async () => {
    const {nodes, track, devices, contexts} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a'});
    const storage = memory();
    const tracker = createMicrophoneTempoTracker({persistCalibration: {storage}});
    await tracker.start();
    const pending = tracker.calibrate();
    measured(nodes[0], .1);
    await pending;
    const saved = [...storage.values];
    const lookups: (() => void)[] = [];
    devices.enumerateDevices.mockImplementation(() => new Promise(resolve => { lookups.push(() => resolve([])); }));
    const change = (...sinks: string[]) => {
      for (const sinkId of sinks) {
        contexts[0].sinkId = sinkId;
        contexts[0].dispatchEvent(new Event('sinkchange'));
      }
      for (const answer of lookups.splice(0)) answer();
      return new Promise(resolve => setTimeout(resolve));
    };
    await change('speaker-b', 'speaker-a');
    expect([...storage.values]).toEqual(saved);
    expect(tracker.calibration?.roundTripSeconds).toBe(.1);
    expect(tracker.calibrationSource).toBe('restored');
    // A single change under the same name can stand for other hardware behind it.
    await change('speaker-a');
    expect(storage.values.size).toBe(0);
    expect(tracker.calibration).toBeUndefined();
    tracker.stop();
  });

  it('cancels delayed route work on clear and discards a measurement after an input identity change', async () => {
    vi.useFakeTimers();
    const {nodes, track, contexts} = setup();
    const tracker = createMicrophoneTempoTracker({autoRecalibrate: true});
    await tracker.start();
    const result = tracker.calibrate();
    track.getSettings.mockReturnValue({deviceId: 'new-mic'});
    measured(nodes[0], .12);
    await expect(result).rejects.toMatchObject({name: 'AbortError'});
    expect(tracker.calibration).toBeUndefined();
    contexts[0].sinkId = 'new-output';
    contexts[0].dispatchEvent(new Event('sinkchange'));
    tracker.clearCalibration();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tracker.calibrating).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    tracker.stop();
  });

  it('debounces route changes, cancels stale probes, resumes once and stops timers on teardown', async () => {
    vi.useFakeTimers();
    const {nodes, contexts, devices} = setup();
    const onCalibration = vi.fn(), onCalibrationError = vi.fn();
    const tracker = createMicrophoneTempoTracker({autoRecalibrate: true, onCalibration, onCalibrationError});
    await tracker.start();
    const context = contexts[0];
    await vi.advanceTimersByTimeAsync(1200);
    expect(nodes[0].port.postMessage).not.toHaveBeenCalled();
    const pending = tracker.calibrate();
    context.sinkId = 'speaker-b';
    context.dispatchEvent(new Event('sinkchange'));
    await expect(pending).rejects.toMatchObject({name: 'AbortError'});
    measured(nodes[0], .15);
    expect(tracker.calibration).toBeUndefined();
    context.sinkId = 'speaker-c';
    context.dispatchEvent(new Event('sinkchange'));
    devices.dispatchEvent(new Event('devicechange'));
    context.state = 'suspended';
    context.dispatchEvent(new Event('statechange'));
    await vi.advanceTimersByTimeAsync(1200);
    expect(tracker.calibrating).toBe(false);
    await context.resume();
    context.dispatchEvent(new Event('statechange'));
    await vi.advanceTimersByTimeAsync(1200);
    expect(tracker.calibrating).toBe(true);
    expect(nodes[0].port.postMessage.mock.calls.filter(([m]) => m.type === 'calibrate')).toHaveLength(2);
    measured(nodes[0], .125, 2);
    expect(tracker.calibrationSource).toBe('automatic');
    expect(onCalibration).toHaveBeenCalledExactlyOnceWith(tracker.calibration, 'automatic');
    expect(onCalibrationError).not.toHaveBeenCalled();
    context.dispatchEvent(new Event('sinkchange'));
    tracker.stop();
    await vi.advanceTimersByTimeAsync(1200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries a discontinuous automatic probe only once, without repeating manual requests', async () => {
    vi.useFakeTimers();
    const {nodes, contexts} = setup();
    const onCalibrationError = vi.fn();
    const tracker = createMicrophoneTempoTracker({autoRecalibrate: true, onCalibrationError});
    await tracker.start();
    const interrupt = (id: number) => nodes[0].port.onmessage!(new MessageEvent('message', {data: {
      type: 'calibration', id, interrupted: true, error: 'Broken stream',
    }}));
    contexts[0].dispatchEvent(new Event('sinkchange'));
    await vi.advanceTimersByTimeAsync(400);
    interrupt(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(onCalibrationError).not.toHaveBeenCalled();
    expect(tracker.calibrating).toBe(true);
    interrupt(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onCalibrationError).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(tracker.calibrating).toBe(false);
    const manual = tracker.calibrate();
    interrupt(3);
    await expect(manual).rejects.toThrow('Broken stream');
    await vi.advanceTimersByTimeAsync(1000);
    expect(tracker.calibrating).toBe(false);
    tracker.stop();
  });

  it('filters unrelated hotplug, resolves default outputs and recovers nonfatally from a missed return', async () => {
    vi.useFakeTimers();
    const {Context, nodes, devices, track} = setup();
    const ctx = new Context();
    ctx.sinkId = '';
    track.getSettings.mockReturnValue({deviceId: 'input-a'});
    const device = (groupId: string) => ({kind: 'audiooutput', deviceId: 'default', groupId}) as MediaDeviceInfo;
    devices.enumerateDevices.mockResolvedValue([device('speakers')]);
    const onCalibrationError = vi.fn();
    const tracker = createMicrophoneTempoTracker({
      context: ctx as unknown as AudioContext, autoRecalibrate: true, onCalibrationError,
    });
    await tracker.start();
    devices.dispatchEvent(new Event('devicechange'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(nodes[0].port.postMessage).not.toHaveBeenCalled();
    devices.enumerateDevices.mockResolvedValue([device('headset')]);
    devices.dispatchEvent(new Event('devicechange'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(tracker.calibrating).toBe(true);
    nodes[0].port.onmessage!(new MessageEvent('message', {data: {type: 'calibration', id: 1, error: 'No return'}}));
    await vi.advanceTimersByTimeAsync(5000);
    expect(onCalibrationError).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(tracker.state).toBe('running');
    expect(tracker.calibrating).toBe(false);
    tracker.stop();
  });

  it.each([{}, {autoRecalibrate: true}, {persistCalibration: {storage: memory()}}])(
    'notices a change of the default devices under a manual calibration with %o', async options => {
      const {Context, nodes, devices, track, stream} = setup();
      const ctx = new Context();
      ctx.sinkId = '';
      track.getSettings.mockReturnValue({deviceId: 'default', latency: .01});
      const device = (kind: MediaDeviceKind, deviceId: string) => ({kind, deviceId, groupId: deviceId}) as MediaDeviceInfo;
      const present = (input: string, output: string, ...more: string[]) => devices.enumerateDevices.mockResolvedValue([
        device('audioinput', input), device('audiooutput', output), ...more.map(id => device('audiooutput', id))]);
      const onUpdate = vi.fn();
      const tracker = createMicrophoneTempoTracker({context: ctx as unknown as AudioContext, stream, onUpdate, ...options});
      const change = async () => {
        devices.dispatchEvent(new Event('devicechange'));
        await new Promise(resolve => setTimeout(resolve));
      };
      const calibrate = async () => {
        const pending = tracker.calibrate();
        await new Promise(resolve => setTimeout(resolve));
        measured(nodes[0], .1, nodes[0].port.postMessage.mock.calls.filter(([m]) => m.type === 'calibrate').length);
        return pending;
      };
      present('desk', 'speakers');
      await tracker.start();
      const result = await calibrate();
      nodes[0].port.onmessage!(beats());
      // Another device comes, and a list that the browser hides says nothing.
      present('desk', 'speakers', 'dock');
      await change();
      devices.enumerateDevices.mockResolvedValue([]);
      await change();
      devices.enumerateDevices.mockRejectedValueOnce(new Error('hidden'));
      await change();
      expect(tracker.calibration).toBe(result);
      expect(tracker.snapshot!.timing).toBeDefined();
      present('desk', 'headset', 'speakers');
      await change();
      expect(tracker.calibration).toBeUndefined();
      expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({status: 'tracking', timing: undefined}));
      // The pulse was heard by the same microphone, until that changes as well.
      await calibrate();
      nodes[0].port.onmessage!(beats());
      present('headset mic', 'headset');
      await change();
      expect(tracker.calibration).toBeUndefined();
      expect(tracker.snapshot).toMatchObject({status: 'listening', bpm: 0});
      const refused = expect(tracker.calibrate()).rejects.toMatchObject({name: 'AbortError'});
      present('desk', 'speakers');
      await change();
      await refused;
      tracker.stop();
    });

  it('restores a record once a device list that came too late names the devices', async () => {
    const {Context, nodes, devices, track, stream} = setup();
    track.getSettings.mockReturnValue({deviceId: 'default'});
    const storage = memory(), onCalibration = vi.fn();
    const known = [{kind: 'audioinput', deviceId: 'desk'}, {kind: 'audiooutput', deviceId: 'speakers'}] as MediaDeviceInfo[];
    devices.enumerateDevices.mockResolvedValue(known);
    const open = async () => {
      const context = new Context();
      context.sinkId = '';
      const tracker = createMicrophoneTempoTracker({
        context: context as unknown as AudioContext, stream, persistCalibration: {storage}, onCalibration,
      });
      await tracker.start();
      return tracker;
    };
    const first = await open(), pending = first.calibrate();
    measured(nodes[0], .1);
    await pending;
    first.stop();
    devices.enumerateDevices.mockResolvedValueOnce([]);
    const second = await open();
    expect(second.calibration).toBeUndefined();
    devices.dispatchEvent(new Event('devicechange'));
    await new Promise(resolve => setTimeout(resolve));
    expect(second.calibration?.roundTripSeconds).toBe(.1);
    expect(onCalibration).toHaveBeenLastCalledWith(second.calibration, 'restored');
    second.stop();
  });

  it('replaces the input atomically, rejects a failed switch and never stops borrowed tracks', async () => {
    const {nodes, track, getUserMedia} = setup();
    const tracker = createMicrophoneTempoTracker({autoRecalibrate: true});
    await tracker.start();
    nodes[0].port.onmessage!(beats());
    const old = tracker.snapshot!, send = nodes[0].port.onmessage!;
    getUserMedia.mockRejectedValueOnce(new Error('switch denied'));
    await expect(tracker.switchInput({deviceId: {exact: 'new'}})).rejects.toThrow(/denied/);
    expect(tracker.snapshot).toBe(old);
    expect(track.stop).not.toHaveBeenCalled();
    vi.useFakeTimers();
    const next = microphone();
    await tracker.switchInput(next.stream);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(nodes[0].disconnect).toHaveBeenCalledOnce();
    expect(tracker.snapshot?.status).toBe('listening');
    send(beats());
    expect(tracker.snapshot?.status).toBe('listening');
    await vi.advanceTimersByTimeAsync(1000);
    expect(tracker.calibrating).toBe(true);
    measured(nodes.at(-1)!, .16);
    expect(tracker.calibration?.roundTripSeconds).toBe(.16);
    tracker.stop();
    expect(next.track.stop).not.toHaveBeenCalled();
  });

  it.each(['onUpdate', 'onCalibration'])('rejects a switch whose %s ends the tracker', async callback => {
    const {track, stream, nodes} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a'});
    const storage = memory(), onError = vi.fn();
    const failure = new Error('listener failed');
    let act: (() => void) | undefined;
    const tracker = createMicrophoneTempoTracker({
      stream, persistCalibration: {storage}, onError,
      onUpdate() { if (callback === 'onUpdate') act?.(); },
      onCalibration(_, source) { if (source === 'restored') act?.(); },
    });
    await tracker.start();
    const measuring = tracker.calibrate();
    measured(nodes[0], .1);
    await measuring;
    const switching = async (action?: () => void) => {
      if (tracker.state === 'idle') await tracker.start();
      nodes.at(-1)!.port.onmessage!(beats());
      act = action;
      try { await tracker.switchInput(stream); }
      finally { act = undefined; }
    };
    await expect(switching(() => tracker.stop())).rejects.toMatchObject({name: 'AbortError'});
    expect(tracker.state).toBe('idle');
    expect(onError).not.toHaveBeenCalled();
    await expect(switching(() => { throw failure; })).rejects.toBe(failure);
    expect(tracker.state).toBe('idle');
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    await switching();
    expect(tracker.state).toBe('running');
    tracker.stop();
  });

  it('bounds a stalled device lookup and stops without waiting for a late device list', async () => {
    vi.useFakeTimers();
    const {devices, contexts, track, nodes} = setup();
    let release!: (devices: MediaDeviceInfo[]) => void;
    devices.enumerateDevices.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const tracker = createMicrophoneTempoTracker({autoRecalibrate: true});
    const starting = tracker.start();
    await vi.advanceTimersByTimeAsync(1100);
    await starting;
    expect(tracker.state).toBe('running');
    contexts[0].dispatchEvent(new Event('sinkchange'));
    tracker.stop();
    expect(vi.getTimerCount()).toBe(0);
    release([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(nodes[0].port.postMessage).toHaveBeenCalledExactlyOnceWith({type: 'close'});
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('names the accepted inputs before a wrong one can open a device or end a pending switch', async () => {
    const {getUserMedia, contexts, stream, track, nodes} = setup();
    const wrong = [undefined, null, 'desk', 42, true, [], [track], track];
    for (const input of wrong) {
      for (const option of ['stream', 'constraints']) {
        if (input === undefined) continue;
        const tracker = createMicrophoneTempoTracker({[option]: input});
        await expect(tracker.start()).rejects.toThrow(option === 'stream' ? /MediaStream/ : /MediaStream or MediaTrackConstraints/);
        await expect(tracker.start()).rejects.toBeInstanceOf(TypeError);
        expect(tracker.state).toBe('idle');
      }
    }
    // Constraints are not a stream either.
    await expect(createMicrophoneTempoTracker({stream: {deviceId: 'desk'} as unknown as MediaStream}).start())
      .rejects.toThrow(/MediaStream/);
    expect(contexts).toHaveLength(0);
    expect(getUserMedia).not.toHaveBeenCalled();
    const tracker = createMicrophoneTempoTracker({stream});
    await tracker.start();
    let grant!: (stream: MediaStream) => void;
    getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
    const switching = tracker.switchInput({});
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    for (const input of wrong) {
      const refused = tracker.switchInput(input as unknown as MediaStream);
      await expect(refused).rejects.toBeInstanceOf(TypeError);
      await expect(refused).rejects.toThrow(/MediaStream or MediaTrackConstraints.*new MediaStream\(\[track\]\)/);
    }
    grant(microphone().stream);
    await switching;
    expect(nodes).toHaveLength(2);
    tracker.stop();
  });

  it('takes false as persistence switched off', async () => {
    const {nodes, track} = setup();
    track.getSettings.mockReturnValue({deviceId: 'input-a'});
    const storage = memory();
    vi.stubGlobal('localStorage', storage);
    const tracker = createMicrophoneTempoTracker({persistCalibration: false});
    await tracker.start();
    const pending = tracker.calibrate();
    measured(nodes[0], .1);
    await pending;
    expect(storage.values.size).toBe(0);
    tracker.stop();
  });

  it('releases a late owned grant after supersession', async () => {
    const {getUserMedia, stream} = setup();
    const tracker = createMicrophoneTempoTracker({stream, autoRecalibrate: true});
    await tracker.start();
    let grant!: (stream: MediaStream) => void;
    const late = microphone(), chosen = microphone();
    getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
    const switching = tracker.switchInput({});
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    await tracker.switchInput(chosen.stream);
    grant(late.stream);
    await expect(switching).rejects.toMatchObject({name: 'AbortError'});
    await vi.waitFor(() => expect(late.track.stop).toHaveBeenCalledOnce());
    tracker.stop();
    expect(chosen.track.stop).not.toHaveBeenCalled();
    expect(tracker.state).toBe('idle');
  });
});
