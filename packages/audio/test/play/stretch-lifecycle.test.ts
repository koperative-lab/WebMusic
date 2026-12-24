import {afterEach, describe, expect, it, vi} from 'vitest';
import {BeatGrid, createAudioClip} from '../../src/core';
import {AudioClipPlayer, AudioPlayer} from '../../src/play/headless';

const sampleRate = 8000;
const clip = createAudioClip({sampleRate, channelData: [new Float32Array(sampleRate * 4)],
  beatGrid: BeatGrid.fromTempo(120, 4)});

function fixture(ready = true) {
  vi.useFakeTimers();
  const nodes: Worklet[] = [];
  class Worklet {
    constructor() { nodes.push(this); }
    onprocessorerror: (() => void) | null = null;
    connect = vi.fn();
    disconnect = vi.fn();
    port = {
      close: vi.fn(),
      onmessage: null as ((msg: {data: unknown}) => void) | null,
      postMessage: vi.fn((data: unknown) => {
        if (ready && data && typeof data === 'object' && 'samples' in data) this.port.onmessage?.({data: 'ready'});
      }),
    };
  }
  vi.stubGlobal('AudioWorkletNode', Worklet);
  const node = () => ({gain: {value: 1}, pan: {value: 0}, connect: vi.fn(), disconnect: vi.fn()});
  const context = Object.assign(new EventTarget(), {
    sampleRate, state: 'running', currentTime: 0, destination: node(), close: vi.fn(),
    createGain: node, createStereoPanner: node, createAnalyser: node,
    audioWorklet: {addModule: vi.fn(async () => {})},
  });
  const options = {audioContext: context as unknown as AudioContext, engine: 'stretch' as const};
  const close = () => { context.state = 'closed'; context.dispatchEvent(new Event('statechange')); };
  return {context, nodes, options, close};
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('stretch transport recovery', () => {
  it('retires a failed worklet before notifying, preserves the position and retries on one fresh node', async () => {
    const {context, nodes, options} = fixture();
    const player = new AudioPlayer(clip, options);
    const states: boolean[] = [];
    const updates = vi.fn();
    player.on('statechange', event => states.push(event.playing));
    player.on('timeupdate', updates);
    const error = vi.fn(() => { throw new Error('observer failed'); });
    player.on('error', error);
    try {
      await player.play();
      context.currentTime = .7;
      const stale = nodes[0].onprocessorerror!;
      stale();
      expect(error).toHaveBeenCalledOnce();
      expect(states).toEqual([true, false]);
      expect(player.playing).toBe(false);
      expect(player.seconds).toBeCloseTo(.7);
      expect(nodes[0].disconnect).toHaveBeenCalledOnce();
      expect(nodes[0].port.close).toHaveBeenCalledOnce();
      expect(nodes[0].port.onmessage).toBeNull();
      updates.mockClear();
      vi.advanceTimersByTime(150);
      expect(updates).not.toHaveBeenCalled();
      await player.play();
      expect(nodes).toHaveLength(2);
      expect(player.seconds).toBeCloseTo(.7);
      stale();
      expect(error).toHaveBeenCalledOnce();
      expect(states).toEqual([true, false, true]);
      expect(vi.getTimerCount()).toBe(1);
    } finally { player.dispose(); }
    expect(vi.getTimerCount()).toBe(0);
    expect(context.close).not.toHaveBeenCalled();
  });

  it('reports a terminal context loss once, releasing the route and rejecting later starts', async () => {
    const {nodes, options, context, close} = fixture();
    const player = new AudioClipPlayer(clip, options);
    const errors = vi.fn();
    player.on('error', errors);
    try {
      await player.play();
      const output = player.outputPort;
      context.state = 'suspended';
      context.dispatchEvent(new Event('statechange'));
      expect(errors).not.toHaveBeenCalled();
      close();
      close();
      expect(player.playing).toBe(false);
      expect(errors).toHaveBeenCalledOnce();
      expect(output.disposed).toBe(true);
      expect(nodes[0].port.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      await expect(player.play()).rejects.toThrow(/closed/i);
      await expect(player.preload()).rejects.toThrow(/closed/i);
      expect(nodes).toHaveLength(1);
    } finally { player.dispose(); player.dispose(); }
    expect(context.close).not.toHaveBeenCalled();
  });

  it('rejects a closed context even if the statechange event has not arrived', async () => {
    const {context, options, nodes} = fixture();
    const player = new AudioClipPlayer(clip, options);
    try {
      await player.preload();
      context.state = 'closed';
      await expect(player.play()).rejects.toThrow(/closed/i);
      expect(player.playing).toBe(false);
      expect(nodes[0].disconnect).toHaveBeenCalledOnce();
    } finally { player.dispose(); }
  });

  it('settles a pending start when the context closes before the ready message', async () => {
    const {nodes, options, close} = fixture(false);
    const player = new AudioClipPlayer(clip, options);
    const errors = vi.fn();
    player.on('error', errors);
    try {
      const promise = player.play();
      await vi.waitFor(() => expect(nodes).toHaveLength(1));
      const oldMessage = nodes[0].port.onmessage!;
      close();
      oldMessage({data: 'ready'});
      await expect(promise).rejects.toThrow(/closed/i);
      expect(player.playing).toBe(false);
      expect(errors).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      expect(nodes[0].disconnect).toHaveBeenCalledOnce();
    } finally { player.dispose(); }
  });

  it('releases a pending registration without waiting for the browser or installing a late node', async () => {
    const {context, nodes, options, close} = fixture();
    let finish!: () => void;
    context.audioWorklet.addModule.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const player = new AudioClipPlayer(clip, options);
    try {
      const warming = player.preload();
      await vi.waitFor(() => expect(context.audioWorklet.addModule).toHaveBeenCalledOnce());
      close();
      const rejected = vi.fn();
      void warming.catch(rejected);
      await vi.advanceTimersByTimeAsync(0);
      expect(rejected).toHaveBeenCalledOnce();
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(nodes).toHaveLength(0);
    } finally { player.dispose(); }
  });

  it('freezes an already borrowed reader and disconnects even with a broken port', async () => {
    const {context, nodes, options} = fixture();
    const player = new AudioClipPlayer(clip, options);
    await player.play();
    const reader = player.clock!;
    context.currentTime = .4;
    nodes[0].port.postMessage.mockImplementation(() => { throw new Error('closed'); });
    nodes[0].port.close.mockImplementation(() => { throw new Error('closed'); });
    player.dispose();
    expect(nodes[0].disconnect).toHaveBeenCalledOnce();
    expect(reader.paused).toBe(true);
    expect(reader.positionAt(2)).toBeCloseTo(.4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not anchor or start polling if a control message cannot be sent', async () => {
    const {nodes, options} = fixture();
    const player = new AudioClipPlayer(clip, options);
    try {
      await player.preload();
      nodes[0].port.postMessage.mockImplementationOnce(() => { throw new Error('failed port'); });
      await expect(player.play()).rejects.toThrow('failed port');
      expect(player.playing).toBe(false);
      expect(nodes[0].port.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      await player.play();
      expect(player.playing).toBe(true);
      expect(nodes).toHaveLength(2);
    } finally { player.dispose(); }
  });

  it('starts over at 0 from the end, whatever loop is set since, and resumes a pause inside one', async () => {
    const {context, nodes, options} = fixture();
    const player = new AudioClipPlayer(clip, options);
    const sent = () => nodes[0].port.postMessage.mock.lastCall![0] as {revision: number; anchor: object};
    try {
      for (const start of [0, 4, 8]) {
        await player.play();
        expect(sent().anchor).toMatchObject({time: start, position: 0, playing: true});
        context.currentTime = start + 4;
        nodes[0].port.onmessage!({data: sent().revision});
        expect([player.playing, player.seconds]).toEqual([false, 4]);
      }
      // Less than one frame before the end is the end too.
      player.seek(4 - .5 / sampleRate);
      await player.play();
      expect(sent().anchor).toMatchObject({position: 0, playing: true});
      player.pause();

      player.seek(4);
      player.setLoop({start: 1, end: 4});
      await player.play();
      expect(sent().anchor).toMatchObject({position: 0, playing: true, loop: {start: 1, end: 4}});
      context.currentTime += 5;
      expect(player.seconds).toBeCloseTo(2);
      player.pause();
      await player.play();
      expect(player.seconds).toBeCloseTo(2);
    } finally { player.dispose(); }
  });

  it('observes a beat once per loop pass even when every pass has the same beat index', async () => {
    const {context, options} = fixture();
    const player = new AudioClipPlayer(clip, {...options, loop: {start: 0, end: .5}});
    const beats: number[] = [];
    player.on('beat', ({index}) => beats.push(index));
    try {
      await player.play();
      for (let i = 1; i <= 52; i++) {
        context.currentTime = i / 20;
        vi.advanceTimersByTime(50);
      }
      expect(beats).toEqual([0, 0, 0, 0, 0, 0]);
      player.pause();
      await player.play();
      vi.advanceTimersByTime(50);
      expect(beats).toHaveLength(6);
    } finally { player.dispose(); }
  });
});
