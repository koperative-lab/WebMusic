import {Buffer, resolveObjectURL} from 'node:buffer';
import {runInNewContext} from 'node:vm';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {BeatGrid, createAudioClip} from '../../src/core';
import {stretchSource} from '../../src/play/core/stretch-source';
import type {StretchSource} from '../../src/play/core/stretch-worklet';
import {AudioClipPlayer} from '../../src/play/headless';

function recording() {
  const sampleRate = 24000, left = new Float32Array(3 * sampleRate);
  for (let i = 6000; i < left.length; i += 9000) left[i] = .9;
  const right = Float32Array.from(left, (value, i) => -value + (i < 8000 ? 0 : .08 * Math.sin(i / 16)));
  return createAudioClip({sampleRate, channelData: [left, right], beatGrid: BeatGrid.fromTempo(120, 3)});
}

// Execute the packaged Worker script, detaching buffers on all three hops.
// Delay its reply so disposal and concurrent preparation are deterministic.
function fixture() {
  const workers: Job[] = [], sources: StretchSource[] = [];
  class Job {
    constructor(readonly url: string) { workers.push(this); }
    input?: unknown;
    terminate = vi.fn();
    onerror?: (error: Event) => void;
    onmessage?: (event: {data: unknown}) => void;
    postMessage(data: unknown, transfer: Transferable[]) { this.input = structuredClone(data, {transfer}); }
    // Spread what the script posts evenly over `seconds` of fake time, as a
    // scan of that length does. Its last message carries the result.
    async run(seconds = 0) {
      let receive!: (event: {data: unknown}) => void;
      const posted: unknown[] = [];
      const reply = (data: unknown, transfer: Transferable[]) => posted.push(structuredClone(data, {transfer}));
      class WorkerGlobalScope {
        addEventListener(_type: string, listener: typeof receive) { receive = listener; }
        postMessage = reply;
      }
      runInNewContext(await resolveObjectURL(this.url)!.text(), {WorkerGlobalScope, self: new WorkerGlobalScope()});
      receive({data: this.input});
      for (const data of posted) {
        if (seconds) await vi.advanceTimersByTimeAsync(1000 * seconds / posted.length);
        if (!this.terminate.mock.calls.length) this.onmessage?.({data});
      }
    }
  }
  vi.stubGlobal('Worker', Job);
  vi.stubGlobal('AudioWorkletNode', class {
    connect() {}
    disconnect() {}
    port = {
      postMessage(data: StretchSource, transfer: Transferable[]) {
        if (typeof data === 'object' && 'samples' in data) sources.push(structuredClone(data, {transfer}));
      },
      close() {},
    };
  });
  const node = () => ({gain: {value: 1}, pan: {value: 0}, connect() {}, disconnect() {}});
  const audioContext = {
    sampleRate: 44100, state: 'suspended', currentTime: 0, destination: node(),
    createGain: node, createStereoPanner: node, createAnalyser: node, audioWorklet: {addModule: async () => {}},
  } as unknown as AudioContext;
  return {workers, sources, player: (clip: ReturnType<typeof recording>) => new AudioClipPlayer(clip, {audioContext, engine: 'stretch'})};
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('stretch preparation', () => {
  it('shares one scan across players, never transferring cached arrays or borrowed PCM', async () => {
    const {workers, sources, player} = fixture();
    const clip = recording(), expected = stretchSource(clip);
    const a = player(clip), b = player(clip), c = player(clip);
    try {
      expect(workers).toHaveLength(0);
      const prepared = Promise.all([a.preload(), b.preload()]);
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      await workers[0].run();
      await prepared;
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      expect(resolveObjectURL(workers[0].url)).toBeUndefined();
      await c.preload();
      expect(workers).toHaveLength(1);
      expect(sources).toHaveLength(3);
      expect(expected.hits.length).toBeGreaterThan(0);
      expect(expected.quietFrames).toBeDefined();
      for (const source of sources) {
        expect(source.hits).toEqual(expected.hits);
        expect(source.quietFrames).toEqual(expected.quietFrames);
        expect(source.grid).toEqual(expected.grid);
        for (const field of ['samples', 'attacks'] as const) {
          source[field].forEach((data, i) => expect(Buffer.compare(Buffer.from(data.buffer), Buffer.from(expected[field][i].buffer))).toBe(0));
        }
      }
      expect(clip.channels()![0][6000]).toBeCloseTo(.9);
    } finally { a.dispose(); b.dispose(); c.dispose(); }
  });

  it('keeps a shared scan alive until its last client leaves, then permits a fresh start', async () => {
    const {workers, sources, player} = fixture();
    const clip = recording(), a = player(clip), b = player(clip), c = player(clip);
    try {
      const first = a.preload(), second = b.preload();
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      a.dispose();
      await first;
      expect(workers[0].terminate).not.toHaveBeenCalled();
      b.dispose();
      await second;
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      expect(resolveObjectURL(workers[0].url)).toBeUndefined();
      expect(sources).toHaveLength(0);
      const retry = c.preload();
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      await workers[1].run();
      await retry;
      expect(sources).toHaveLength(1);
    } finally { a.dispose(); b.dispose(); c.dispose(); }
  });

  it('does not reuse results for another clip with the same id, or launch a Worker for short clips', async () => {
    const {workers, sources, player} = fixture();
    const clip = recording();
    const other = createAudioClip({sampleRate: clip.sampleRate, id: clip.id, channelData: [new Float32Array(100000)]});
    const a = player(clip), b = player(other), c = player(clip.slice(0, .3));
    try {
      await c.preload();
      expect(workers).toHaveLength(0);
      const prepared = Promise.all([a.preload(), b.preload()]);
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      await Promise.all(workers.map(worker => worker.run()));
      await prepared;
      expect(sources.find(source => source.samples.length === 1)?.hits.length).toBe(0);
    } finally { a.dispose(); b.dispose(); c.dispose(); }
  });

  it('limits simultaneous scans in a mixer and drops cancelled clips before copying PCM', async () => {
    const {workers, sources, player} = fixture();
    const players = Array.from({length: 4}, () => player(recording()));
    try {
      const prepared = players.map(p => p.preload());
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      players[2].dispose();
      await prepared[2];
      await workers[0].run();
      await vi.waitFor(() => expect(workers).toHaveLength(3));
      await Promise.all([workers[1].run(), workers[2].run()]);
      await Promise.all(prepared);
      expect(workers).toHaveLength(3);
      expect(sources).toHaveLength(3);
    } finally { players.forEach(p => p.dispose()); }
  });

  it('reacquires PCM after a blocked Worker script and avoids analyzing after immediate disposal', async () => {
    const {workers, sources, player} = fixture();
    const clip = recording(), a = player(clip), b = player(clip);
    try {
      const first = a.preload();
      a.dispose();
      await first;
      expect(workers).toHaveLength(0);
      const prepared = b.preload();
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      workers[0].onerror!(new Event('error'));
      await prepared;
      expect(sources[0].samples[0].length).toBe(clip.length);
      expect(sources[0].hits).toEqual(stretchSource(clip).hits);
      expect(workers[0].terminate).toHaveBeenCalledOnce();
    } finally { a.dispose(); b.dispose(); }
  });

  it('waits for a long recording on a slow device while its scan makes progress', async () => {
    vi.useFakeTimers();
    const {workers, sources, player} = fixture();
    const sampleRate = 8000, data = new Float32Array(120 * sampleRate);
    data[sampleRate] = .5;
    const a = player(createAudioClip({sampleRate, channelData: [data]}));
    try {
      const prepared = a.preload();
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      await workers[0].run(600);
      await prepared;
      expect(sources).toHaveLength(1);
      expect([...sources[0].hits]).toEqual([sampleRate]);
      expect(vi.getTimerCount()).toBe(0);
    } finally { a.dispose(); }
  });

  it('gives up two minutes after the last sign of progress', async () => {
    vi.useFakeTimers();
    const {workers, player} = fixture();
    const sampleRate = 8000, clip = createAudioClip({sampleRate, channelData: [new Float32Array(120 * sampleRate)]});
    const a = player(clip);
    const failed = vi.fn();
    try {
      const prepared = a.preload().catch(failed);
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      const progress: unknown[] = [];
      const finish = workers[0].onmessage!;
      workers[0].onmessage = ({data}) => { progress.push(data); };
      await workers[0].run();
      expect(progress.length).toBeGreaterThan(2);
      finish({data: progress[0]});
      await vi.advanceTimersByTimeAsync(110000);
      finish({data: progress[1]});
      await vi.advanceTimersByTimeAsync(110000);
      expect(failed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10000);
      await prepared;
      expect(failed).toHaveBeenCalledOnce();
      expect(failed.mock.calls[0][0]).toMatchObject({message: expect.stringMatching(/timed out/) as string});
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally { a.dispose(); }
  });

  it('releases stalled or failed jobs and allows the same player to retry', async () => {
    vi.useFakeTimers();
    const {workers, sources, player} = fixture();
    const a = player(recording());
    try {
      const stalled = expect(a.preload()).rejects.toThrow(/timed out/);
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(120000);
      await stalled;
      const failed = expect(a.preload()).rejects.toThrow('scan failed');
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      workers[1].onmessage!({data: {error: 'scan failed'}});
      await failed;
      const retry = a.preload();
      await vi.waitFor(() => expect(workers).toHaveLength(3));
      await workers[2].run();
      await retry;
      expect(sources).toHaveLength(1);
      for (const worker of workers) {
        expect(worker.terminate).toHaveBeenCalledOnce();
        expect(resolveObjectURL(worker.url)).toBeUndefined();
      }
      expect(vi.getTimerCount()).toBe(0);
    } finally { a.dispose(); }
  });
});
