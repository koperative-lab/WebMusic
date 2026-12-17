import {runInNewContext} from 'node:vm';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {BeatGrid, createAudioClip} from '../../src/core';
import {AudioClipPlayer, AudioPlayer} from '../../src/play/headless';

const sr = 24000;

function source() {
  const grid = new BeatGrid({bpm: 120, beats: [.25, .55, 1.25, 1.75]});
  const data = new Float32Array(2 * sr);
  for (const beat of grid.beats) data[Math.round(beat * sr)] = .75;
  return createAudioClip({channelData: [data], sampleRate: sr, beatGrid: grid});
}

// Load the same self-contained module the browser receives. Exercise both
// ends of the message port, transferred PCM, and absolute worklet frames.
function context() {
  const node = () => ({gain: {value: 1}, pan: {value: 0}, connect: vi.fn(), disconnect: vi.fn()});
  const nodes: Node[] = [];
  type Processor = {process(inputs: never[], outputs: Float32Array[][]): boolean};
  let registered: new () => Processor;
  let deferReady = false;
  const scope = {
    sampleRate: sr, currentFrame: 0,
    registerProcessor: (name: string, ctor: new () => Processor) => {
      expect(name).toBe('webmusic.audio.stretch@1');
      registered = ctor;
    },
    AudioWorkletProcessor: class {port = nodes[nodes.length - 1].remote;},
  };
  class Node {
    port = {postMessage: (data: unknown, transfer: Transferable[] = []) =>
      this.remote.onmessage?.({data: structuredClone(data, {transfer})}), close: vi.fn(),
    onmessage: null as null | ((event: {data: unknown}) => void)};
    remote = {postMessage: (data: unknown) => {
      if (!deferReady || data !== 'ready') this.port.onmessage?.({data});
    }, close: vi.fn(),
      onmessage: null as null | ((event: {data: unknown}) => void)};
    processor: Processor;
    connect = vi.fn();
    disconnect = vi.fn();
    constructor() {
      nodes.push(this);
      this.processor = new registered();
    }
    render(start: number, count: number) {
      const out = new Float32Array(count);
      for (let i = 0; i < count; i += 128) {
        scope.currentFrame = start + i;
        audio.currentTime = scope.currentFrame / sr;
        this.processor.process([], [[out.subarray(i, i + 128)]]);
      }
      audio.currentTime = (start + count) / sr;
      return out;
    }
  }
  const load = vi.fn(async (url: string) => {
    const response = await fetch(url);
    runInNewContext(await response.text(), scope);
  });
  const audio = {sampleRate: sr, currentTime: 0, state: 'running', baseLatency: .01, outputLatency: .02,
    destination: node(), createGain: node, createStereoPanner: node, createAnalyser: node,
    audioWorklet: {addModule: load}};
  vi.stubGlobal('AudioWorkletNode', Node);
  return {ctx: audio as unknown as AudioContext, audio, nodes, load, defer: () => { deferReady = true; }};
}

afterEach(() => vi.unstubAllGlobals());

describe('decoded worklet playback', () => {
  it('aligns an irregular BeatGrid, keeps a scheduled start and changes tempo on one live node', async () => {
    const {ctx, nodes, load} = context();
    const clip = source();
    const player = new AudioPlayer(clip, {audioContext: ctx, engine: 'stretch'});
    try {
      expect(player.timingCapabilities.engine).toBe('stretch');
      await Promise.all([player.preload(), player.preload()]);
      expect(load).toHaveBeenCalledTimes(1);
      expect(nodes).toHaveLength(1);
      player.seek(.25);
      await player.play(.1);
      player.setTempo(90);
      const start = nodes[0].render(0, .5 * sr);
      expect(start.indexOf(.75)).toBe(.1 * sr);
      expect(player.seconds).toBeCloseTo(.43);
      expect(player.latencySeconds).toBeCloseTo(.03);
      expect(player.audibleSeconds).toBeCloseTo(.4165);
      player.setTempo(150);
      expect(player.tempoClock?.timeAtBeat(1)).toBeCloseTo(.66);
      const next = nodes[0].render(.5 * sr, sr);
      expect(next.indexOf(.75)).toBe(.16 * sr);
      expect(next.lastIndexOf(.75)).toBe(.96 * sr);
      expect(next.filter(x => x > .5)).toHaveLength(3);
      expect(nodes).toHaveLength(1);
      player.pause();
      expect(nodes[0].render(1.5 * sr, 1024).every(x => x === 0)).toBe(true);
      expect(clip.channelData(0)![sr / 4]).toBe(.75);
    } finally { player.dispose(); }
    expect(nodes[0].disconnect).toHaveBeenCalled();
    expect(nodes[0].port.close).toHaveBeenCalled();
  });

  it('reuses registration, loops at the source markers, seeks, and ends exactly once', async () => {
    const {ctx, nodes, load} = context();
    const clip = source();
    const options = {audioContext: ctx, engine: 'stretch' as const};
    const a = new AudioClipPlayer(clip, options), b = new AudioClipPlayer(clip, options);
    const end = vi.fn();
    try {
      await Promise.all([a.preload(), b.preload()]);
      expect(load).toHaveBeenCalledTimes(1);
      a.on('end', end);
      a.setLoop({start: .25, end: 1.25});
      a.seek(.25);
      await a.play();
      const data = nodes[0].render(0, sr * 2);
      expect(data.filter(x => x > .5)).toHaveLength(4);
      expect(data[sr]).toBe(.75);
      expect(a.seconds).toBeCloseTo(.25);
      a.setLoop(false);
      a.seek(1.75);
      nodes[0].render(sr * 2, sr);
      expect(end).toHaveBeenCalledOnce();
      expect(a.playing).toBe(false);
      expect(a.seconds).toBe(clip.duration);
    } finally { a.dispose(); b.dispose(); }
  });

  it('cancels a pending play without starting it, and releases a late registration', async () => {
    const {ctx, nodes, load} = context();
    let finish!: () => void;
    load.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch'});
    const playing = player.play();
    player.dispose();
    finish();
    await playing;
    expect(nodes).toHaveLength(0);
  });

  it('waits for the running processor before anchoring, honours pause and releases an unfinished preload', async () => {
    const {ctx, nodes, defer} = context();
    defer();
    const options = {audioContext: ctx, engine: 'stretch' as const};
    const a = new AudioClipPlayer(source(), options), b = new AudioClipPlayer(source(), options);
    try {
      const playing = a.play();
      await vi.waitFor(() => expect(nodes).toHaveLength(1));
      expect(a.playing).toBe(false);
      a.pause();
      nodes[0].port.onmessage?.({data: 'ready'});
      await playing;
      expect(a.playing).toBe(false);
      await a.play();
      expect(a.playing).toBe(true);
      const warming = b.preload();
      await vi.waitFor(() => expect(nodes).toHaveLength(2));
      b.dispose();
      await warming;
      expect(nodes[1].port.close).toHaveBeenCalledOnce();
    } finally { a.dispose(); b.dispose(); }
  });

  it('can retry failed registration and rejects unrepresentable target tempos', async () => {
    const {ctx, nodes, load} = context();
    const a = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch'});
    try {
      load.mockRejectedValueOnce(new Error('registration failed'));
      await expect(a.preload()).rejects.toThrow(/registration failed/);
      await a.play();
      expect(load).toHaveBeenCalledTimes(2);
      expect(() => a.setTempo(481)).toThrow(RangeError);
      expect(() => a.setTempo(NaN)).toThrow(RangeError);
      a.setTempo(150);
      nodes[0].remote.postMessage(1);
      expect(a.playing).toBe(true);
    } finally { a.dispose(); }
  });

  it('rejects missing worklet support and unavailable grids without silently resampling', async () => {
    const {ctx, audio} = context();
    const plain = createAudioClip({channelData: [new Float32Array(sr)], sampleRate: sr});
    const player = new AudioClipPlayer(plain, {audioContext: ctx, engine: 'stretch'});
    try {
      expect(() => player.setTempo(120)).toThrow(/BeatGrid/);
      Object.assign(audio, {audioWorklet: undefined});
      await expect(player.play()).rejects.toThrow(/AudioWorklet/);
      expect(player.playing).toBe(false);
    } finally { player.dispose(); }
  });
});
