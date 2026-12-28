import {afterEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';
import {AudioPlayer, type AudioPlayerTransport} from '../../src/play/headless/audio-player';
import type {MediaPlaybackAdapter} from '../../src/play/headless/engines/media-engine';
import {AudioClipPlayer, type AudioClipPlayerOptions} from '../../src/play/headless/player';
import {AudioPlaylist} from '../../src/play/headless/playlist';
import {streamFixtures, streamedClip} from './stream-fixture';

const clip = (seconds = 2) => createAudioClip({sampleRate: 1000, channelData: [new Float32Array(seconds * 1000)]});
const node = () => ({connect: vi.fn(), disconnect: vi.fn()});
function context() {
  return {
    state: 'running', currentTime: 0, destination: node(),
    close: vi.fn(async () => {}), resume: vi.fn(async () => {}),
    createGain: vi.fn(() => ({...node(), gain: {value: 1}})),
    createStereoPanner: vi.fn(() => ({...node(), pan: {value: 0}})),
    createAnalyser: vi.fn(() => ({...node(), fftSize: 0, smoothingTimeConstant: 0})),
    createBuffer: vi.fn((numberOfChannels: number, length: number, sampleRate: number) => ({
      numberOfChannels, length, sampleRate, duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => ({...node(), playbackRate: {value: 1}, start: vi.fn(), stop: vi.fn()})),
  } as unknown as AudioContext;
}
function transport() {
  const listeners = new Set<() => void>();
  const endListeners = new Set<() => void>();
  const errorListeners = new Set<(error: Error) => void>();
  const source = {
    seconds: 0, duration: 4, playing: false as boolean, clip: clip(4),
    play: vi.fn(async () => { source.playing = true; }),
    pause: vi.fn(() => { source.playing = false; }),
    stop: vi.fn(() => { source.playing = false; source.seconds = 0; }),
    seek: vi.fn((seconds: number) => { source.seconds = seconds; }),
    setVolume: vi.fn(), setRate: vi.fn(), dispose: vi.fn(),
    subscribe: vi.fn((notify: () => void) => { listeners.add(notify); return () => listeners.delete(notify); }),
    onEnd: vi.fn((notify: () => void) => { endListeners.add(notify); return () => endListeners.delete(notify); }),
    onError: vi.fn((notify: (error: Error) => void) => { errorListeners.add(notify); return () => errorListeners.delete(notify); }),
  } satisfies AudioPlayerTransport & {dispose(): void};
  return {source, listeners, endListeners, errorListeners, notify: () => { for (const notify of listeners) notify(); }};
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('AudioPlayer stable source ownership', () => {
  it('changes source-local effects without replacing playback, and retains inserts when the clip changes', async () => {
    const ctx = context();
    const firstDispose = vi.fn();
    const secondDispose = vi.fn();
    const first = {createAudioNodes: vi.fn(() => ({input: ctx.createGain(), output: ctx.createGain(), dispose: firstDispose}))};
    const second = {createAudioNodes: vi.fn(() => ({input: ctx.createGain(), output: ctx.createGain(), dispose: secondDispose}))};
    const player = new AudioPlayer(clip(), {audioContext: ctx, effect: first});
    await player.play();
    player.seek(0.5);
    const clock = player.clock;
    const output = player.analyser;
    const chain = player.insertChain!;
    const starts = vi.mocked(ctx.createBufferSource).mock.results.length;
    player.setEffect(second);
    expect(player.playing).toBe(true);
    expect(player.seconds).toBe(0.5);
    expect(player.clock).toBe(clock);
    expect(player.analyser).toBe(output);
    expect(player.insertChain).toBe(chain);
    expect(vi.mocked(ctx.createBufferSource).mock.results).toHaveLength(starts);
    expect(firstDispose).toHaveBeenCalledOnce();
    expect(second.createAudioNodes).toHaveBeenCalledOnce();
    player.setClip(clip(3));
    await player.play();
    expect(player.insertChain).toBe(chain);
    expect(second.createAudioNodes).toHaveBeenCalledOnce();
    player.dispose();
    expect(secondDispose).toHaveBeenCalledOnce();
  });

  it('keeps a working effect and playing source when a replacement recipe fails', async () => {
    const ctx = context();
    const released = vi.fn();
    const effect = {createAudioNodes: () => ({input: ctx.createGain(), output: ctx.createGain(), dispose: released})};
    const player = new AudioPlayer(clip(), {audioContext: ctx, effect});
    await player.play();
    const chain = player.insertChain!;
    const instance = chain.instances[0];
    expect(() => player.setEffect({createAudioNodes() { throw new Error('invalid effect'); }})).toThrow('invalid effect');
    expect(player.playing).toBe(true);
    expect(player.insertChain!.instances[0]).toBe(instance);
    expect(released).not.toHaveBeenCalled();
    player.dispose();
  });

  it('publishes current borrowed readiness without waiting for playback or changing source identity', () => {
    const fixture = transport();
    const source = Object.assign(fixture.source, {loading: true, loadError: undefined as Error | undefined});
    const player = new AudioPlayer();
    const states: unknown[] = [];
    player.on('loadstatechange', (state) => states.push(state));
    player.setTransport(source);
    expect(player.loading).toBe(true);
    expect(states).toEqual([{loading: true, error: undefined}]);
    source.loading = false;
    source.loadError = new Error('Selected entry failed');
    fixture.notify();
    expect(player.loading).toBe(false);
    expect(player.loadError).toBe(source.loadError);
    expect(states.at(-1)).toEqual({loading: false, error: source.loadError});
    fixture.notify();
    expect(states).toHaveLength(2);
    player.setClip(clip());
    expect(player.loadError).toBeUndefined();
    expect(states.at(-1)).toEqual({loading: false, error: undefined});
    expect(fixture.listeners.size).toBe(0);
    source.loading = true;
    fixture.notify();
    expect(player.loading).toBe(false);
    player.dispose();
    expect(source.dispose).not.toHaveBeenCalled();
  });

  it('honors source replacement during a readiness callback and releases pending readiness on disposal', () => {
    const fixture = transport();
    const source = Object.assign(fixture.source, {loading: true});
    const player = new AudioPlayer();
    const replacement = clip(7);
    const states: boolean[] = [];
    player.on('loadstatechange', ({loading}) => {
      states.push(loading);
      if (loading) player.setClip(replacement);
    });
    player.setTransport(source);
    expect(player.clip).toBe(replacement);
    expect(player.loading).toBe(false);
    expect(states).toEqual([true, false]);
    player.dispose();
    const second = new AudioPlayer();
    const terminal = vi.fn();
    second.setTransport(source);
    second.on('loadstatechange', terminal);
    second.dispose();
    expect(terminal).toHaveBeenCalledExactlyOnceWith({loading: false, error: undefined});
    expect(source.dispose).not.toHaveBeenCalled();
  });

  it('keeps an empty owner free of audio resources and publishes sources before playback', () => {
    const ctx = context();
    const player = new AudioPlayer(undefined, {audioContext: ctx});
    const first = clip();
    const changes: unknown[] = [];
    player.on('sourcechange', (detail) => changes.push(detail));
    expect(player.analyser).toBeUndefined();
    player.setClip(first);
    expect(player.clip).toBe(first);
    expect(player.duration).toBe(2);
    expect(player.clock).toBeUndefined();
    expect(ctx.createAnalyser).not.toHaveBeenCalled();
    player.setClip(first);
    expect(changes).toEqual([{kind: 'clip', clip: first, revision: 1}]);
    player.dispose();
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('retains one output analyser/context across owned source replacements', async () => {
    const ctx = context();
    const player = new AudioPlayer(clip(), {audioContext: ctx, volume: 0.3});
    const output = player.analyser;
    await player.play();
    player.seek(1);
    const firstSource = vi.mocked(ctx.createBufferSource).mock.results[0]!.value;
    player.setClip(clip(3));
    expect(firstSource.stop).toHaveBeenCalled();
    expect(player.playing).toBe(false);
    expect(player.seconds).toBe(0);
    expect(player.analyser).toBe(output);
    await player.play();
    expect(vi.mocked(ctx.createGain).mock.results.some(({value}) => value.gain.value === 0.3)).toBe(true);
    player.setClip(undefined);
    expect(player.analyser).toBeUndefined();
    expect(ctx.close).not.toHaveBeenCalled();
    player.dispose();
    expect(output!.disconnect).toHaveBeenCalledOnce();
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('cancels an old pending play when a new clip is selected', async () => {
    const ctx = context();
    Object.defineProperty(ctx, 'state', {value: 'suspended'});
    let resolve!: () => void;
    vi.mocked(ctx.resume).mockImplementation(() => new Promise<void>((done) => { resolve = done; }));
    const player = new AudioPlayer(clip(), {audioContext: ctx});
    const play = player.play();
    player.setClip(clip(3));
    resolve();
    await play;
    expect(ctx.createBufferSource).not.toHaveBeenCalled();
    expect(player.playing).toBe(false);
    expect(player.duration).toBe(3);
    player.dispose();
  });

  it('honors a reentrant source choice made during the source notification', () => {
    const player = new AudioPlayer();
    const first = clip(1);
    const second = clip(3);
    const times: number[] = [];
    player.on('sourcechange', ({clip: selected}) => { if (selected === first) player.setClip(second); });
    player.on('timeupdate', ({duration}) => times.push(duration));
    player.setClip(first);
    expect(player.clip).toBe(second);
    expect(times).toEqual([3]);
    player.dispose();
  });
});

describe('the engine that is chosen for a clip', () => {
  const recorded = (seconds: number) => createAudioClip({sampleRate: 10, channelData: [new Float32Array(seconds * 10)], sourceUrl: 'long.mp3'});

  it('plays a long decoded clip from its samples where nothing can stream it', async () => {
    const ctx = context(), player = new AudioPlayer(recorded(601), {audioContext: ctx});
    expect(player.timingCapabilities?.engine).toBe('buffer');
    await player.play();
    expect(player.timingCapabilities?.engine).toBe('buffer');
    expect(ctx.createBufferSource).toHaveBeenCalledOnce();
    player.dispose();
    const own = new AudioClipPlayer(recorded(601), {audioContext: ctx});
    await own.play();
    expect(own.playing).toBe(true);
    own.dispose();
  });

  it('reads an engine that there is not as auto', () => {
    const engine = 'buffre' as unknown as 'buffer';
    const player = new AudioPlayer(clip(), {audioContext: context(), engine});
    expect(player.timingCapabilities?.engine).toBe('buffer');
    void player.outputPort;
    expect(player.timingCapabilities?.engine).toBe('buffer');
    player.dispose();
  });

  it('streams it where the host can, before and after the player is built', () => {
    const {factory} = streamFixtures(() => 0), options = {audioContext: context(), mediaAdapterFactory: factory};
    for (const [seconds, engine] of [[600, 'buffer'], [601, 'media']] as const) {
      const player = new AudioPlayer(recorded(seconds), options);
      expect(player.timingCapabilities?.engine).toBe(engine);
      void player.outputPort;
      expect(player.timingCapabilities?.engine).toBe(engine);
      player.dispose();
    }
  });
});

describe('AudioPlayer lazy preparation reentry', () => {
  it.each(['stop', 'dispose'] as const)('retains and releases playback started by an output observer through %s', async (command) => {
    vi.useFakeTimers();
    const ctx = context();
    const player = new AudioPlayer(clip(), {audioContext: ctx, loop: true});
    let start: Promise<void> | undefined;
    const unsubscribe = player.module.subscribe!(() => {
      if (player.module.getPort!('output') && !start) start = player.play();
    });
    try {
      await player.preload();
      await start;
      expect(player.playing).toBe(true);
      const sources = vi.mocked(ctx.createBufferSource).mock.results.map(result => result.value);
      expect(sources).toHaveLength(1);
      player[command]();
      expect(sources[0].stop).toHaveBeenCalledOnce();
      expect(player.playing).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      player.dispose();
      expect(sources[0].stop).toHaveBeenCalledOnce();
    } finally { unsubscribe(); player.dispose(); }
  });

  it.each(['clip', 'transport', 'clear', 'dispose'] as const)('cancels stale preparation after an output observer requests %s', async (replacement) => {
    const ctx = context();
    const player = new AudioPlayer(clip(), {audioContext: ctx});
    const next = clip(3);
    const borrowed = transport().source;
    let handled = false;
    const unsubscribe = player.module.subscribe!(() => {
      if (handled || !player.module.getPort!('output')) return;
      handled = true;
      if (replacement === 'clip') player.setClip(next);
      else if (replacement === 'transport') player.setTransport(borrowed);
      else if (replacement === 'clear') player.setClip(undefined);
      else player.dispose();
    });
    try {
      await expect(player.preload()).resolves.toBeUndefined();
      expect(handled).toBe(true);
      expect(ctx.createBuffer).not.toHaveBeenCalled();
      expect(player.clock).toBeUndefined();
      if (replacement === 'clip') {
        expect(player.clip).toBe(next);
        await player.preload();
        expect(player.duration).toBe(3);
        expect(ctx.createBuffer).toHaveBeenCalledOnce();
      } else if (replacement === 'transport') expect(player.transport).toBe(borrowed);
      else expect(player.clip).toBeUndefined();
    } finally { unsubscribe(); player.dispose(); }
  });

  it('releases an uncommitted output exactly once when its effect factory disposes the owner', async () => {
    const ctx = context();
    const releaseEffect = vi.fn();
    const player = new AudioPlayer(clip(), {audioContext: ctx, effect: {
      createAudioNodes: () => {
        const effect = ctx.createGain();
        player.dispose();
        return {input: effect, output: effect, dispose: releaseEffect};
      },
    }});
    await expect(player.preload()).resolves.toBeUndefined();
    expect(releaseEffect).toHaveBeenCalledOnce();
    expect(ctx.createBuffer).not.toHaveBeenCalled();
    expect(player.analyser).toBeUndefined();
    player.dispose();
    expect(releaseEffect).toHaveBeenCalledOnce();
  });

  it('rejects recursive output acquisition without replacing the outer candidate', async () => {
    const ctx = context();
    const released = vi.fn();
    const create = vi.fn(() => {
      expect(() => player.outputPort).toThrow('AudioPlayer output preparation cannot re-enter');
      const effect = ctx.createGain();
      return {input: effect, output: effect, dispose: released};
    });
    const player = new AudioPlayer(clip(), {audioContext: ctx, effect: {createAudioNodes: create}});
    await player.preload();
    expect(create).toHaveBeenCalledOnce();
    expect(player.outputPort?.disposed).toBe(false);
    player.dispose();
    expect(released).toHaveBeenCalledOnce();
  });
});

describe('AudioPlayer terminal observations', () => {
  it('publishes terminal emptiness to all followers before removing subscriptions', async () => {
    const ctx = context();
    const player = new AudioPlayer(clip(), {audioContext: ctx});
    await player.play();
    const output = player.analyser!;
    const states: boolean[] = [];
    const times: unknown[] = [];
    const source = vi.fn(() => {
      expect(player.clip).toBeUndefined();
      expect(player.transport).toBeUndefined();
      expect(player.analyser).toBeUndefined();
      expect(player.playing).toBe(false);
      player.setClip(clip(6));
      player.setTransport(transport().source);
      void player.play();
      player.dispose();
    });
    player.on('sourcechange', source);
    player.on('statechange', ({playing}) => states.push(playing));
    player.on('timeupdate', (detail) => times.push(detail));
    player.dispose();
    player.dispose();
    expect(source).toHaveBeenCalledOnce();
    expect(source).toHaveBeenCalledWith({kind: 'empty', clip: undefined, revision: 1});
    expect(states).toEqual([false]);
    expect(times).toEqual([{seconds: 0, duration: 0, progress: 0}]);
    expect(player.clip).toBeUndefined();
    expect(output.disconnect).toHaveBeenCalledOnce();
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('finishes follower notification and cleanup when an earlier observer throws', () => {
    const ctx = context();
    const player = new AudioPlayer(clip(), {audioContext: ctx});
    const output = player.analyser!;
    const failure = new Error('observer failed');
    const followingSource = vi.fn();
    const finalTime = vi.fn();
    player.on('sourcechange', () => { throw failure; });
    player.on('sourcechange', followingSource);
    player.on('timeupdate', finalTime);
    expect(() => player.dispose()).toThrow(failure);
    expect(followingSource).toHaveBeenCalledWith({kind: 'empty', clip: undefined, revision: 1});
    expect(finalTime).toHaveBeenCalledWith({seconds: 0, duration: 0, progress: 0});
    expect(output.disconnect).toHaveBeenCalledOnce();
    expect(player.analyser).toBeUndefined();
    expect(() => player.dispose()).not.toThrow();
    expect(followingSource).toHaveBeenCalledOnce();
  });
});

describe('AudioPlayer borrowed transport authority', () => {
  it('delegates commands and source observations without manufacturing a group clip', async () => {
    vi.useFakeTimers();
    const {source, notify} = transport();
    const player = new AudioPlayer();
    player.setTransport(source);
    expect(player.transport).toBe(source);
    expect(player.clip).toBe(source.clip);
    expect(source.setVolume).not.toHaveBeenCalled();
    await player.play();
    player.seek(2.5);
    expect(source.seek).toHaveBeenCalledWith(2.5);
    expect(player.seconds).toBe(2.5);
    source.clip = clip(5);
    source.duration = 5;
    const changes = vi.fn();
    player.on('sourcechange', changes);
    notify();
    expect(changes).toHaveBeenCalledWith({kind: 'clip', clip: source.clip, revision: 2});
    player.dispose();
    expect(source.playing).toBe(true);
    expect(source.pause).not.toHaveBeenCalled();
    expect(source.dispose).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('pauses a borrowed source on deliberate replacement, but preserves its position and lifetime', async () => {
    const {source} = transport();
    const player = new AudioPlayer();
    player.setTransport(source);
    await player.play();
    player.seek(2);
    player.setClip(clip());
    expect(source.pause).toHaveBeenCalledOnce();
    expect(source.stop).not.toHaveBeenCalled();
    expect(source.seconds).toBe(2);
    expect(source.dispose).not.toHaveBeenCalled();
    expect(player.transport).toBeUndefined();
    player.dispose();
  });

  it('merely detaches a borrowed source without issuing a playback command', async () => {
    const {source, listeners, endListeners, errorListeners} = transport();
    const player = new AudioPlayer();
    player.setTransport(source);
    await player.play();
    player.setTransport(undefined);
    expect(source.playing).toBe(true);
    expect(source.pause).not.toHaveBeenCalled();
    expect(source.dispose).not.toHaveBeenCalled();
    expect(listeners.size + endListeners.size + errorListeners.size).toBe(0);
    player.dispose();
  });

  it('applies explicit settings on attachment and rejects unsupported controls without changing state', () => {
    const {source} = transport();
    const player = new AudioPlayer(undefined, {volume: 0.2});
    player.setRate(1.5);
    player.setTransport(source);
    expect(source.setVolume).toHaveBeenCalledWith(0.2);
    expect(source.setRate).toHaveBeenCalledWith(1.5);
    expect(() => player.setPan(0.7)).toThrow(/setPan/);
    expect(player.pan).toBe(0);
    expect(() => player.setLoop(true)).toThrow(/setLoop/);
    player.dispose();
  });

  it('leaves a borrowed group its own settings where an option is given as undefined', () => {
    const {source} = transport();
    const player = new AudioPlayer(undefined, {volume: undefined, rate: undefined, pan: undefined, preservesPitch: undefined});
    const setPan = vi.fn(), setPreservesPitch = vi.fn();
    player.setTransport({...source, setPan, setPreservesPitch});
    for (const set of [source.setVolume, source.setRate, setPan, setPreservesPitch]) expect(set).not.toHaveBeenCalled();
    player.dispose();
  });

  it('takes the speed 1 for a group that has none of its own, and refuses any other', () => {
    const {source} = transport(), player = new AudioPlayer();
    player.setTransport({...source, setRate: undefined});
    expect(() => player.setRate(1)).not.toThrow();
    expect(() => player.setRate(1.5)).toThrow(/does not support setRate/);
    expect(player.rate).toBe(1);
    player.dispose();
  });

  it('never turns a configured clip loop into a borrowed queue list loop', () => {
    const queue = new AudioPlaylist({entries: [{id: 'entry', clip: clip()}], loop: false}); const setLoop = vi.spyOn(queue, 'setLoop');
    const player = new AudioPlayer(undefined, {loop: {start: 0, end: 0.5}});
    player.setTransport(queue); expect(setLoop).not.toHaveBeenCalled();
    expect(() => player.setLoop(true)).toThrow(/does not support setLoop/); expect(setLoop).not.toHaveBeenCalled();
    player.setTransport(undefined); player.setLoop(true); expect(setLoop).not.toHaveBeenCalled();
    player.dispose(); queue.dispose();
  });

  it('rejects nested central owners before changing the selected source', () => {
    const first = new AudioPlayer();
    const second = new AudioPlayer();
    const selected = clip();
    first.setClip(selected);
    expect(() => first.setTransport(first)).toThrow(/another AudioPlayer/);
    expect(() => first.setTransport(second)).toThrow(/another AudioPlayer/);
    expect(first.clip).toBe(selected);
    expect(first.transport).toBeUndefined();
    first.dispose(); second.dispose();
  });

  it('honors reentrant replacement from the old backend pause callback', () => {
    const {source} = transport();
    const player = new AudioPlayer();
    player.setTransport(source);
    const newer = clip(6);
    source.pause.mockImplementationOnce(() => player.setClip(newer));
    player.setClip(clip(3));
    expect(player.clip).toBe(newer);
    expect(source.dispose).not.toHaveBeenCalled();
    player.dispose();
  });

  it('releases subscriptions registered after synchronous reentrant disposal', () => {
    const {source} = transport();
    const release = vi.fn();
    const player = new AudioPlayer();
    source.subscribe.mockImplementationOnce(() => { player.dispose(); return release; });
    player.setTransport(source);
    expect(release).toHaveBeenCalledOnce();
    expect(source.dispose).not.toHaveBeenCalled();
    expect(source.onEnd).not.toHaveBeenCalled();
  });

  it('does not recurse or start a stale observer when state listeners pause playback', async () => {
    vi.useFakeTimers();
    const {source} = transport();
    const player = new AudioPlayer();
    player.setTransport(source);
    player.on('statechange', ({playing}) => { if (playing) player.pause(); });
    await player.play();
    expect(player.playing).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    player.dispose();
  });
});

describe('the pitch of a stream whose rate changes', () => {
  const stream = (name = 'one') => createAudioClip({sampleRate: 1000, length: 8000, numberOfChannels: 1, sourceUrl: `https://example.test/${name}.mp3`});
  /** Every stream a player opens, with the settings its element was given. */
  function streams() {
    const opened: MediaPlaybackAdapter[] = [];
    const mediaAdapterFactory = () => {
      const adapter: MediaPlaybackAdapter = {duration: 8, paused: true, ended: false, currentTime: 0, playbackRate: 1,
        preservesPitch: undefined, loop: false, onended: null, play: vi.fn(), pause: vi.fn(), connect: vi.fn()};
      opened.push(adapter);
      return adapter;
    };
    return {opened, options: {audioContext: context(), engine: 'media' as const, rate: 1.5, mediaAdapterFactory}};
  }
  type Build = (clip: AudioClip, options: AudioClipPlayerOptions) => {play(): Promise<void>; dispose(): void};

  it.each<[string, Build]>([
    ['AudioClipPlayer', (clip, options) => new AudioClipPlayer(clip, options)],
    ['AudioPlayer', (clip, options) => new AudioPlayer(clip, options)],
    ['AudioPlaylist', (clip, options) => new AudioPlaylist({...options, loop: false, entries: [{id: 'one', clip}]})],
  ])('is kept when nothing is said about it (%s)', async (_name, build) => {
    const {opened, options} = streams();
    const player = build(stream(), options);
    await player.play();
    expect(opened).toEqual([expect.objectContaining({playbackRate: 1.5, preservesPitch: true})]);
    player.dispose();
  });

  it('follows the rate when that is asked for, also in the next clip', async () => {
    const {opened, options} = streams();
    const player = new AudioPlayer(stream(), {...options, preservesPitch: false});
    await player.play();
    expect(opened[0].preservesPitch).toBe(false);
    player.setPreservesPitch(true);
    expect(opened[0].preservesPitch).toBe(true);
    player.setPreservesPitch(false);
    player.setClip(stream('two'));
    await player.play();
    expect(opened[1]).toMatchObject({playbackRate: 1.5, preservesPitch: false});
    player.dispose();
  });
});

describe('AudioPlayer before and between sounds', () => {
  it('tells an unknown length as null, a live one as endless and never as no length', async () => {
    const ctx = context();
    const {factory, streams} = streamFixtures(() => ctx.currentTime, (stream) => { stream.duration = NaN; });
    const player = new AudioPlayer(undefined, {audioContext: ctx, mediaAdapterFactory: factory});
    expect([player.duration, player.durationSeconds]).toEqual([0, null]);
    player.setClip(clip());
    expect([player.duration, player.durationSeconds]).toEqual([2, 2]);
    player.setClip(streamedClip('/live.mp3'));
    expect([player.duration, player.durationSeconds]).toEqual([0, null]);
    await player.play();
    (ctx as {currentTime: number}).currentTime = 7;
    expect([player.duration, player.durationSeconds, player.seconds]).toEqual([0, null, 7]);
    streams[0]!.duration = Infinity;
    expect([player.duration, player.durationSeconds, player.seconds]).toEqual([0, Infinity, 7]);
    streams[0]!.duration = 9;
    expect([player.duration, player.durationSeconds]).toEqual([9, 9]);
    // A host's own group that has no length yet says 0.
    const {source} = transport();
    player.setTransport(source);
    expect(player.durationSeconds).toBe(4);
    source.duration = 0;
    expect(player.durationSeconds).toBeNull();
    player.dispose();
  });

  it('goes to no part of a length that is not known', async () => {
    const ctx = context();
    for (const facade of [true, false]) {
      (ctx as {currentTime: number}).currentTime = 0;
      const {factory, streams} = streamFixtures(() => ctx.currentTime, (stream) => { stream.duration = Infinity; });
      const options = {audioContext: ctx, mediaAdapterFactory: factory}, live = streamedClip('/live.mp3');
      const player = facade ? new AudioPlayer(live, options) : new AudioClipPlayer(live, options);
      await player.play();
      (ctx as {currentTime: number}).currentTime = 7;
      player.seekFraction(0.5);
      expect([player.seconds, streams[0]!.moves]).toEqual([7, []]);
      player.seekFraction(0);
      expect([player.seconds, streams[0]!.moves]).toEqual([0, [0]]);
      streams[0]!.duration = 20;
      player.seekFraction(0.5);
      expect(player.seconds).toBe(10);
      player.dispose();
    }
  });

  it('waits where its stream has no data, and has ended where that stands at its end', async () => {
    const ctx = context(), clock = ctx as {currentTime: number};
    const {factory, streams} = streamFixtures(() => clock.currentTime, (stream) => { stream.data = 3; stream.latency = 0.3; });
    const player = new AudioPlayer(streamedClip('/song.mp3'), {audioContext: ctx, mediaAdapterFactory: factory});
    expect([player.waiting, player.ended, player.startLatencySeconds]).toEqual([false, false, 0]);
    await player.play();
    clock.currentTime = 5;
    expect([player.playing, player.waiting, player.seconds, player.startLatencySeconds]).toEqual([true, true, 3, 0.3]);
    streams[0]!.load();
    clock.currentTime = 40;
    expect([player.waiting, player.seconds, player.ended]).toEqual([false, 30, true]);
    const end = vi.fn();
    player.on('end', end);
    streams[0]!.finish();
    expect([end.mock.calls.length, player.playing, player.ended]).toEqual([1, false, true]);
    player.dispose();
  });

  it('asks in the press for what the selected source will need', () => {
    const ctx = context();
    const {factory, streams, unlock} = streamFixtures(() => 0);
    (ctx as {state: string}).state = 'suspended';
    const player = new AudioPlayer(clip(), {audioContext: ctx, mediaAdapterFactory: factory});
    player.unlock();
    expect([vi.mocked(ctx.resume).mock.calls.length, unlock.mock.calls.length]).toEqual([1, 0]);
    // A stream that is not open yet: its element is asked for ahead of it.
    player.setClip(streamedClip('/song.mp3'));
    player.unlock();
    expect([vi.mocked(ctx.resume).mock.calls.length, unlock.mock.calls.length, streams.length]).toEqual([2, 1, 0]);
    void player.preload();
    player.unlock();
    expect([streams[0]!.unlock.mock.calls.length, streams[0]!.plays]).toEqual([1, 0]);
    const {source} = transport(), group = Object.assign(source, {unlock: vi.fn()});
    player.setTransport(group);
    player.unlock();
    expect([group.unlock.mock.calls.length, group.play.mock.calls.length]).toEqual([1, 0]);
    player.dispose();
    expect(() => player.unlock()).not.toThrow();
  });
});
