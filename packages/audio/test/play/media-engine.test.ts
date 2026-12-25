import {createAudioClip} from '../../src/core';
import {describe, expect, it, vi} from 'vitest';
import {MediaEngine, type MediaPlaybackAdapter} from '../../src/play/headless/engines/media-engine';

function fakeContext(outputDisconnect = vi.fn()): BaseAudioContext {
  return {
    createGain: () => ({disconnect: outputDisconnect}),
  } as unknown as BaseAudioContext;
}

function streamingClip() {
  return createAudioClip({
    sampleRate: 44_100,
    length: 0,
    numberOfChannels: 2,
    sourceUrl: 'https://example.test/stream.mp3',
  });
}

describe('MediaEngine adapter ownership', () => {
  it('releases a partially initialized adapter when connect throws', async () => {
    const disconnect = vi.fn();
    const dispose = vi.fn();
    const connectError = new Error('graph connect failed');
    const adapter: MediaPlaybackAdapter = {
      duration: 10,
      paused: true,
      ended: false,
      currentTime: 0,
      playbackRate: 1,
      preservesPitch: true,
      loop: false,
      onended: null,
      play: vi.fn(),
      pause: vi.fn(),
      connect: vi.fn(() => {
        throw connectError;
      }),
      disconnect,
      dispose,
    };
    const engine = new MediaEngine(fakeContext(), streamingClip(), {adapterFactory: () => adapter});

    await expect(engine.play()).rejects.toBe(connectError);
    expect(adapter.onended).toBeNull();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    engine.dispose();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('finishes every cleanup step when host adapter hooks throw', async () => {
    const outputDisconnect = vi.fn();
    const pause = vi.fn(() => {
      throw new Error('pause failed');
    });
    const disconnect = vi.fn(() => {
      throw new Error('disconnect failed');
    });
    const dispose = vi.fn(() => {
      throw new Error('dispose failed');
    });
    const adapter: MediaPlaybackAdapter = {
      duration: 10,
      paused: false,
      ended: false,
      currentTime: 0,
      playbackRate: 1,
      loop: false,
      onended: null,
      play: vi.fn(),
      pause,
      connect: vi.fn(),
      disconnect,
      dispose,
    };
    const engine = new MediaEngine(fakeContext(outputDisconnect), streamingClip(), {
      adapterFactory: () => adapter,
    });
    await engine.play();

    expect(() => engine.dispose()).not.toThrow();
    expect(pause).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(adapter.onended).toBeNull();
    expect(outputDisconnect).toHaveBeenCalledOnce();

    // Adapter ownership was cleared despite failures.
    engine.dispose();
    expect(pause).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('does not recreate a released adapter after disposal', async () => {
    const adapter = loopAdapter();
    const factory = vi.fn(() => adapter);
    const engine = new MediaEngine(fakeContext(), streamingClip(), {adapterFactory: factory});
    engine.prepare();
    engine.dispose();

    engine.prepare();
    engine.seek(2);
    await engine.play();

    expect(factory).toHaveBeenCalledOnce();
    expect(adapter.playCalls).toBe(0);
  });
});

/** Adapter whose position is settable and whose play/pause track paused state. */
function loopAdapter(duration = 10): MediaPlaybackAdapter & {playCalls: number; paused: boolean} {
  return {
    duration,
    paused: true,
    ended: false,
    currentTime: 0,
    playbackRate: 1,
    preservesPitch: true,
    loop: false,
    onended: null,
    playCalls: 0,
    play() {
      this.playCalls++;
      this.paused = false;
    },
    pause() {
      this.paused = true;
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
    dispose: vi.fn(),
  };
}

describe('MediaEngine range loop', () => {
  it('wraps instead of wedging when the media ends before the watcher fires', async () => {
    const adapter = loopAdapter(10);
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
      // End at the real duration: the element reaches its natural end first.
      loop: {start: 2, end: 10},
    });
    let ended = 0;
    engine.onEnded(() => ended++);
    await engine.play();
    adapter.playCalls = 0;

    adapter.currentTime = 10;
    adapter.paused = true;
    adapter.onended?.();

    // Wrapped back into the region and resumed, rather than parking paused
    // with the end callback suppressed by the active range loop.
    expect(adapter.currentTime).toBe(2);
    expect(adapter.playCalls).toBe(1);
    expect(ended).toBe(0);
    engine.dispose();
  });

  it('clamps the loop end to the real media duration', async () => {
    // The declared clip duration is metadata and may exceed the real stream.
    const adapter = loopAdapter(4);
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
      loop: {start: 1, end: 30},
    });
    await engine.play();

    adapter.currentTime = 4;
    adapter.onended?.();
    expect(adapter.currentTime).toBe(1);
    engine.dispose();
  });

  it('retracts a late automatic range-loop restart after pause', async () => {
    const adapter = loopAdapter(10);
    let finishRestart!: () => void;
    let calls = 0;
    adapter.play = vi.fn(() => {
      calls++;
      if (calls === 1) {
        adapter.paused = false;
        return;
      }
      return new Promise<void>((resolve) => {
        finishRestart = () => {
          adapter.paused = false;
          resolve();
        };
      });
    });
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
      loop: {start: 2, end: 10},
    });
    await engine.play();

    adapter.currentTime = 10;
    adapter.paused = true;
    adapter.onended?.();
    engine.pause();
    finishRestart();
    await Promise.resolve();
    await Promise.resolve();

    expect(engine.playing).toBe(false);
    engine.dispose();
  });

  it('still reports the natural end when no range loop is active', async () => {
    const adapter = loopAdapter(10);
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
    });
    let ended = 0;
    engine.onEnded(() => ended++);
    await engine.play();

    adapter.onended?.();
    expect(ended).toBe(1);
    engine.dispose();
  });
});

describe('MediaEngine play/seek contract', () => {
  it('plays a streaming slice in clip seconds and ends at its source boundary', async () => {
    vi.useFakeTimers();
    try {
      const adapter = loopAdapter(10);
      const source = createAudioClip({sampleRate: 10, length: 100, numberOfChannels: 2,
        sourceUrl: 'https://example.test/stream.mp3'});
      const engine = new MediaEngine(fakeContext(), source.slice(5, 8), {adapterFactory: () => adapter});
      const ended = vi.fn();
      engine.onEnded(ended);

      await engine.play();
      expect(adapter.currentTime).toBe(5);
      expect(engine.currentTime).toBe(0);
      expect(engine.duration).toBe(3);
      engine.seek(2);
      expect(adapter.currentTime).toBe(7);
      expect(engine.currentTime).toBe(2);
      adapter.currentTime = 8;
      vi.advanceTimersByTime(35);
      expect(adapter.paused).toBe(true);
      expect(ended).toHaveBeenCalledOnce();
      expect(engine.currentTime).toBe(3);
      engine.stop();
      expect(adapter.currentTime).toBe(5);
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts a slice over at its first second once it has ended, and a whole file at 0', async () => {
    vi.useFakeTimers();
    try {
      const source = createAudioClip({sampleRate: 10, length: 100, numberOfChannels: 2,
        sourceUrl: 'https://example.test/stream.mp3'});
      const slice = loopAdapter(10);
      const engine = new MediaEngine(fakeContext(), source.slice(5, 8), {adapterFactory: () => slice});
      const ended = vi.fn();
      engine.onEnded(ended);
      for (const times of [1, 2, 3]) {
        await engine.play();
        expect(slice.currentTime).toBe(5);
        slice.currentTime = 8.02;
        vi.advanceTimersByTime(35);
        expect(ended).toHaveBeenCalledTimes(times);
        expect([engine.playing, engine.currentTime]).toEqual([false, 3]);
      }
      // It stands at the end itself: a paused element can report a place just before.
      expect(slice.currentTime).toBe(8);
      // Reached by a seek, or with a loop region set since, the end starts over too.
      engine.seek(3);
      engine.setLoop({start: 1, end: 3});
      await engine.play();
      expect(slice.currentTime).toBe(5);
      engine.pause();
      slice.currentTime = 7.5;
      await engine.play();
      expect(slice.currentTime).toBe(7.5);
      engine.dispose();

      // An adapter of a host need not rewind by itself, as a media element does.
      const whole = loopAdapter(10);
      const file = new MediaEngine(fakeContext(), source, {adapterFactory: () => whole});
      file.prepare();
      file.seek(10);
      // Firefox never finishes a seek to the very end of a file, so it stands just short of it.
      expect(whole.currentTime).toBeLessThan(10);
      expect(file.currentTime).toBe(10);
      await file.play();
      expect(whole.currentTime).toBe(0);
      file.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts over from the end that it told, also where the browser gives the file another length after that', async () => {
    const adapter = loopAdapter(7.5), ended = vi.fn();
    const source = createAudioClip({sampleRate: 10, length: 100, numberOfChannels: 2, sourceUrl: 'https://example.test/stream.flac'});
    const engine = new MediaEngine(fakeContext(), source.slice(5, 8), {adapterFactory: () => adapter});
    engine.onEnded(ended);
    await engine.play();
    Object.assign(adapter, {currentTime: 7.5, paused: true, ended: true});
    adapter.onended!();
    // WebKit reckons the length of a FLAC file anew at each seek, sometimes too short.
    Object.assign(adapter, {duration: 10, ended: false});
    expect([ended.mock.calls.length, engine.currentTime]).toEqual([1, 3]);
    await engine.play();
    expect(adapter.currentTime).toBe(5);
    engine.dispose();
  });

  it('goes back into its loop from the end of the file by a new start, once the element has ended', async () => {
    vi.useFakeTimers();
    try {
      const adapter = loopAdapter(10);
      const play = vi.spyOn(adapter, 'play');
      const engine = new MediaEngine(fakeContext(), streamingClip(), {adapterFactory: () => adapter, loop: {start: 6, end: 10}});
      const ended = vi.fn();
      engine.onEnded(ended);
      await engine.play();
      // The element says it has ended before its event arrives, and a seek alone would not run it again.
      Object.assign(adapter, {currentTime: 10, ended: true});
      vi.advanceTimersByTime(35);
      expect(play).toHaveBeenCalledTimes(2);
      expect(adapter.currentTime).toBe(6);
      expect(ended).not.toHaveBeenCalled();
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the place of a stream without a length to the element', async () => {
    const stream = loopAdapter(Infinity);
    stream.currentTime = 42;
    const engine = new MediaEngine(fakeContext(), streamingClip(), {adapterFactory: () => stream});
    await engine.play();
    expect(stream.currentTime).toBe(42);
    engine.dispose();
  });

  it('loops only inside a bounded streaming slice', async () => {
    vi.useFakeTimers();
    try {
      const adapter = loopAdapter(10);
      const source = createAudioClip({sampleRate: 10, length: 100, numberOfChannels: 2,
        sourceUrl: 'https://example.test/stream.mp3'});
      const engine = new MediaEngine(fakeContext(), source.slice(5, 8), {
        adapterFactory: () => adapter, loop: true,
      });
      await engine.play();
      expect(adapter.loop).toBe(false);
      adapter.currentTime = 8;
      vi.advanceTimersByTime(35);
      expect(adapter.currentTime).toBe(5);
      expect(adapter.paused).toBe(false);
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats play(offset) on a running engine as a no-op, like the buffer engine', async () => {
    const adapter = loopAdapter(10);
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
    });

    await engine.play(2);
    expect(adapter.currentTime).toBe(2);
    adapter.playCalls = 0;

    // Already running: the offset positions a START, so it must not relocate
    // the playhead — that is seek()'s job, and both engines honour it.
    await engine.play(8);
    expect(adapter.currentTime).toBe(2);
    expect(adapter.playCalls).toBe(0);

    engine.seek(8);
    expect(adapter.currentTime).toBe(8);
    engine.dispose();
  });

  it('waits out a scheduled start before starting the element, and a pause cancels it', async () => {
    vi.useFakeTimers();
    try {
      const adapter = loopAdapter(10);
      const context = {createGain: () => ({disconnect: vi.fn()}), currentTime: 1} as unknown as BaseAudioContext;
      const engine = new MediaEngine(context, streamingClip(), {adapterFactory: () => adapter});
      const started = engine.play(0, 1.06);
      await vi.advanceTimersByTimeAsync(30);
      expect(adapter.playCalls).toBe(0);
      await vi.advanceTimersByTimeAsync(40);
      await started;
      expect(adapter.playCalls).toBe(1);
      engine.pause();
      const cancelled = engine.play(0, 1.06);
      engine.pause();
      await vi.advanceTimersByTimeAsync(100);
      await cancelled;
      expect(adapter.playCalls).toBe(1);
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('still applies the offset when starting from a paused state', async () => {
    const adapter = loopAdapter(10);
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
    });

    await engine.play(3);
    expect(adapter.currentTime).toBe(3);
    engine.pause();
    await engine.play(6);
    expect(adapter.currentTime).toBe(6);
    engine.dispose();
  });

  it('retracts a late adapter start after pause', async () => {
    let finishPlay!: () => void;
    const adapter = loopAdapter();
    adapter.play = vi.fn(() => new Promise<void>((resolve) => {
      finishPlay = () => {
        adapter.paused = false;
        resolve();
      };
    }));
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
    });

    const start = engine.play();
    engine.pause();
    finishPlay();
    await start;

    expect(engine.playing).toBe(false);
    engine.dispose();
  });

  it('does not start range-loop work during preload or while paused', async () => {
    vi.useFakeTimers();
    try {
      const adapter = loopAdapter();
      const engine = new MediaEngine(fakeContext(), streamingClip(), {
        adapterFactory: () => adapter,
        loop: {start: 1, end: 8},
      });

      engine.prepare();
      expect(vi.getTimerCount()).toBe(0);
      await engine.play();
      expect(vi.getTimerCount()).toBe(1);
      engine.pause();
      expect(vi.getTimerCount()).toBe(0);
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});


describe('MediaEngine unusable loop ranges', () => {
  it.each([
    {start: 8, end: 2},
    {start: 2, end: 2},
    {start: 0, end: NaN},
    {start: -Infinity, end: 2},
    {start: 0, end: Infinity},
  ])('rejects malformed bounds before allocating an adapter: %o', (loop) => {
    const factory = vi.fn(() => loopAdapter());
    expect(() => new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: factory,
      loop,
    })).toThrow(RangeError);
    expect(factory).not.toHaveBeenCalled();
  });

  it('leaves an accepted loop intact when a later option is rejected', async () => {
    const adapter = loopAdapter();
    const range = {start: 1, end: 8};
    const engine = new MediaEngine(fakeContext(), streamingClip(), {
      adapterFactory: () => adapter,
      loop: range,
    });
    await engine.play();
    range.start = 20;

    expect(() => engine.setLoop({start: 8, end: 2})).toThrow(RangeError);
    adapter.currentTime = 10;
    adapter.paused = true;
    adapter.onended?.();

    expect(adapter.currentTime).toBe(1);
    expect(adapter.playCalls).toBe(2);
    engine.dispose();
  });

  it('ends normally when real metadata leaves no playable span', async () => {
    vi.useFakeTimers();
    try {
      const adapter = loopAdapter(10);
      const engine = new MediaEngine(fakeContext(), streamingClip(), {
        adapterFactory: () => adapter,
        loop: {start: 8, end: 10},
      });
      const ended = vi.fn();
      engine.onEnded(ended);
      await engine.play();
      expect(vi.getTimerCount()).toBe(1);
      Object.defineProperty(adapter, 'duration', {value: 5});

      await vi.advanceTimersByTimeAsync(30);
      expect(vi.getTimerCount()).toBe(0);
      adapter.currentTime = 5;
      adapter.paused = true;
      adapter.onended?.();
      adapter.onended?.();

      expect(ended).toHaveBeenCalledOnce();
      expect(adapter.playCalls).toBe(1);
      expect(engine.playing).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('MediaEngine with a stream that takes its time', () => {
  const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  const context = () => ({createGain: () => ({disconnect: vi.fn()}), currentTime: 10}) as unknown as BaseAudioContext & {currentTime: number};

  it('is bounded only by a length it knows', () => {
    const adapter = loopAdapter(NaN), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter});
    expect(engine.durationSeconds).toBeNull();
    engine.prepare();
    adapter.currentTime = 3.2;
    // A stream that tells no length is heard all the same, and its position counts.
    expect([engine.durationSeconds, engine.duration, engine.currentTime]).toEqual([null, 0, 3.2]);
    Object.assign(adapter, {duration: Infinity});
    expect([engine.durationSeconds, engine.duration, engine.currentTime]).toEqual([Infinity, 0, 3.2]);
    Object.assign(adapter, {duration: 3});
    expect([engine.durationSeconds, engine.duration, engine.currentTime]).toEqual([3, 3, 3]);
    engine.dispose();
  });

  it('has the length of what was heard once it has ended, and is silent behind that', async () => {
    const adapter = loopAdapter(Infinity), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter});
    await engine.play();
    adapter.currentTime = 12.3;
    expect([engine.durationSeconds, engine.duration]).toEqual([Infinity, 0]);
    adapter.onended!();
    expect([engine.durationSeconds, engine.duration, engine.ended]).toEqual([12.3, 12.3, true]);
    engine.seek(20);
    expect([engine.ended, engine.currentTime]).toEqual([true, 12.3]);
    engine.seek(4);
    expect([engine.ended, engine.currentTime]).toEqual([false, 4]);
    // One that ended before the length it had told, as an estimate may be, is over from there on.
    Object.assign(adapter, {duration: 12.5});
    await engine.play();
    adapter.currentTime = 12.3;
    adapter.onended!();
    engine.seek(12.4);
    expect([engine.durationSeconds, engine.ended]).toEqual([12.5, true]);
    engine.dispose();
  });

  it('keeps the length it was told where Firefox adds to it at the end of a stream that was paused', async () => {
    const ctx = context(), adapter = loopAdapter(8), engine = new MediaEngine(ctx, streamingClip(), {rate: 2, adapterFactory: () => adapter});
    const read = () => [engine.duration, engine.durationSeconds, engine.currentTime, engine.ended];
    await engine.play();
    ctx.currentTime += 1;
    adapter.currentTime = 2;
    engine.pause();
    ctx.currentTime += 60;
    await engine.play();
    ctx.currentTime += 3;
    // The element is at its end, and says so a moment later.
    Object.assign(adapter, {duration: 8.99, currentTime: 8.99, ended: true, paused: true});
    expect(read()).toEqual([8, 8, 8, true]);
    adapter.onended!();
    expect(read()).toEqual([8, 8, 8, true]);
    // It says the same from then on, also while it plays again.
    Object.assign(adapter, {ended: false});
    await engine.play(1);
    ctx.currentTime += 1;
    adapter.currentTime = 3;
    expect(read()).toEqual([8, 8, 3, false]);
    engine.pause();
    engine.seek(8);
    expect(adapter.currentTime).toBeCloseTo(7.9995, 4);
    engine.dispose();
  });

  it.each([
    ['at another speed', 4, () => {}, 0, 4],
    ['after a change of the speed', 4, (engine: MediaEngine) => { engine.setRate(.5); }, 4, .5],
    ['after a seek', 1, (engine: MediaEngine) => { engine.seek(12); }, 12, 1],
  ] as const)('takes a longer length for what it is where it has played to there, though nobody looked, %s', async (_, rate, act, from, speed) => {
    const ctx = context(), end = from + 2 * speed, adapter = loopAdapter(end - .1), engine = new MediaEngine(ctx, streamingClip(), {rate, adapterFactory: () => adapter});
    await engine.play();
    ctx.currentTime += 1;
    adapter.currentTime = rate;
    act(engine);
    ctx.currentTime += 2 - (from ? 0 : 1);
    Object.assign(adapter, {duration: end, currentTime: end, ended: true, paused: true});
    adapter.onended!();
    expect([engine.duration, engine.durationSeconds, engine.currentTime]).toEqual([end, end, end]);
    engine.dispose();
  });

  it('takes a longer length on its way also where the clock stood and goes on with a jump', async () => {
    const ctx = context(), adapter = loopAdapter(20), engine = new MediaEngine(ctx, streamingClip(), {adapterFactory: () => adapter});
    await engine.play();
    expect(engine.duration).toBe(20);
    Object.assign(adapter, {duration: 21, currentTime: 1.5});
    expect([engine.duration, engine.currentTime]).toEqual([21, 1.5]);
    engine.dispose();
  });

  it('says that it waits, by its adapter or by a clock that stands', async () => {
    const at = context(), adapter = loopAdapter(10), engine = new MediaEngine(at, streamingClip(), {adapterFactory: () => adapter});
    expect(engine.waiting).toBe(false);
    await engine.play();
    expect(engine.waiting).toBe(false);
    at.currentTime = 10.4;
    expect(engine.waiting).toBe(false);
    at.currentTime = 10.6;
    expect(engine.waiting).toBe(true);
    adapter.currentTime = 0.1;
    expect(engine.waiting).toBe(false);
    // One that can say it is believed at once.
    Object.assign(adapter, {waiting: true});
    expect(engine.waiting).toBe(true);
    engine.pause();
    expect(engine.waiting).toBe(false);
    engine.dispose();
  });

  it('tells the place that is heard, and starts early by what the adapter needs to be heard', async () => {
    vi.useFakeTimers();
    try {
      const adapter = Object.assign(loopAdapter(10), {latency: 0.3, position: 0}), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter});
      engine.prepare();
      expect(engine.startLatencySeconds).toBe(0.3);
      const started = engine.play(undefined, 10.5);
      // Asked to play it counts as playing, although it is silent until its time.
      expect(engine.playing).toBe(true);
      await vi.advanceTimersByTimeAsync(190);
      expect(adapter.playCalls).toBe(0);
      await vi.advanceTimersByTimeAsync(20);
      await started;
      expect(adapter.playCalls).toBe(1);
      Object.assign(adapter, {currentTime: 2, position: 1.8});
      expect(engine.currentTime).toBe(1.8);
      engine.dispose();
    } finally { vi.useRealTimers(); }
  });

  it('is prepared once it can play, and asks for another stream after one that never could', async () => {
    let fail!: (error: Error) => void, open!: () => void;
    const adapters = [
      Object.assign(loopAdapter(NaN), {prepare: () => new Promise<void>((_, reject) => { fail = reject; })}),
      Object.assign(loopAdapter(10), {prepare: () => new Promise<void>(resolve => { open = resolve; })}),
    ];
    const factory = vi.fn(() => adapters[factory.mock.calls.length - 1]!), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: factory});
    engine.seek(4);
    const refused = expect(engine.prepare()).rejects.toThrow('no such song');
    fail(new Error('no such song'));
    await refused;
    expect(adapters[0]!.dispose).toHaveBeenCalledOnce();
    // The place it was asked for is kept for the next one.
    expect([engine.currentTime, engine.playing]).toEqual([4, false]);
    let prepared = false;
    void Promise.resolve(engine.prepare()).then(() => { prepared = true; });
    await settle();
    expect([factory.mock.calls.length, prepared, adapters[1]!.currentTime]).toEqual([2, false, 4]);
    open();
    await settle();
    expect(prepared).toBe(true);
    engine.dispose();
  });

  it('goes on from a place that it is given between its end and the browser\'s word for that', async () => {
    const adapter = loopAdapter(10), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter}), onEnded = vi.fn();
    const play = vi.spyOn(adapter, 'play');
    engine.onEnded(onEnded);
    await engine.play();
    // The element stops at its end before it tells of it, and a move alone would not run it again.
    Object.assign(adapter, {currentTime: 10, ended: true, paused: true});
    engine.seek(4);
    Object.assign(adapter, {ended: false});
    await settle();
    expect([adapter.currentTime, play.mock.calls.length, engine.playing, engine.ended, onEnded.mock.calls.length]).toEqual([4, 2, true, false, 0]);
    engine.dispose();
  });

  it('keeps nobody waiting for a stream that is given up, whatever its adapter does', async () => {
    const engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => Object.assign(loopAdapter(NaN), {prepare: () => new Promise<void>(() => {})})});
    const waiting = [engine.prepare(), engine.prepare()];
    engine.dispose();
    await expect(Promise.all(waiting)).resolves.toEqual([undefined, undefined]);
  });

  it('reports a stream that breaks off once: by the start that waits for it, by its error while it plays, and not at all while it is silent', async () => {
    const adapters = [0, 1, 2].map(() => Object.assign(loopAdapter(10), {onerror: null as ((error: unknown) => void) | null}));
    const factory = vi.fn(() => adapters[factory.mock.calls.length - 1]!), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: factory});
    const onError = vi.fn(), onEnded = vi.fn();
    engine.onError(onError);
    engine.onEnded(onEnded);
    adapters[0]!.play = () => new Promise<void>(() => {});
    const started = expect(engine.play()).rejects.toThrow('refused');
    adapters[0]!.onerror!(new Error('refused'));
    await started;
    expect([onError.mock.calls.length, engine.playing]).toEqual([0, false]);
    await engine.play();
    adapters[1]!.currentTime = 3;
    adapters[1]!.onerror!(new Error('broken off'));
    expect(onError.mock.calls).toEqual([[new Error('broken off')]]);
    expect([engine.playing, engine.waiting, engine.ended, engine.currentTime]).toEqual([false, false, false, 3]);
    engine.prepare();
    adapters[2]!.onerror!(new Error('gone'));
    expect([onError.mock.calls.length, onEnded.mock.calls.length, factory.mock.calls.length]).toEqual([1, 0, 3]);
    engine.dispose();
  });

  it.each([
    ['pause', 10, true], ['pause', NaN, true], ['pause', 10, false], ['stop', 10, true], ['stop', NaN, true], ['stop', 10, false],
  ] as const)('reports its end once when a %s comes before the word of its adapter (its length: %s, its element has ended: %s)', async (command, length, ended) => {
    const adapter = loopAdapter(length), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter}), onEnded = vi.fn();
    engine.onEnded(onEnded);
    await engine.play();
    Object.assign(adapter, {currentTime: ended ? 10 : 9.9995, ended, paused: ended});
    const told = adapter.onended!;
    expect(engine.ended).toBe(ended);
    engine[command]();
    await settle();
    told();
    engine.pause();
    await settle();
    expect(onEnded).toHaveBeenCalledOnce();
    expect(engine.ended).toBe(command === 'pause');
    engine.dispose();
  });

  it.each(['of no known length', 'in a loop', 'that still waits for its time', 'on its way'])('reports no end when a pause finds a stream %s', async (kind) => {
    const adapter = loopAdapter(kind === 'of no known length' ? NaN : 10), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter}), onEnded = vi.fn();
    engine.onEnded(onEnded);
    if (kind === 'in a loop') engine.setLoop(true);
    if (kind === 'that still waits for its time') { Object.assign(adapter, {duration: 0.0005}); void engine.play(undefined, 11); } else await engine.play();
    adapter.currentTime = kind === 'on its way' ? 9.99 : kind === 'that still waits for its time' ? 0 : 10;
    engine.pause();
    await settle();
    expect(onEnded).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('has ended as soon as it is moved to its end, whether the browser says so or not, but not in a loop', async () => {
    const adapter = loopAdapter(10), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter}), onEnded = vi.fn();
    engine.onEnded(onEnded);
    engine.prepare();
    engine.seek(12);
    await settle();
    expect([engine.ended, engine.playing, onEnded.mock.calls.length]).toEqual([true, false, 0]);
    engine.seek(2);
    await engine.play();
    engine.seek(12);
    expect([engine.ended, engine.playing]).toEqual([true, false]);
    await settle();
    adapter.onended!();
    expect(onEnded).toHaveBeenCalledOnce();
    engine.seek(2);
    engine.setLoop(true);
    await engine.play();
    engine.seek(10);
    await settle();
    expect([engine.playing, onEnded.mock.calls.length]).toEqual([true, 1]);
    engine.dispose();
  });

  it('asks for the grant of a press without starting, and moves a stream only to another place', async () => {
    const adapter = Object.assign(loopAdapter(10), {unlock: vi.fn()}), engine = new MediaEngine(context(), streamingClip(), {adapterFactory: () => adapter});
    engine.unlock();
    expect([adapter.unlock.mock.calls.length, adapter.playCalls]).toEqual([1, 0]);
    let place = 0;
    const moves = vi.fn((value: number) => { place = value; });
    Object.defineProperty(adapter, 'currentTime', {get: () => place, set: moves});
    engine.seek(0);
    await engine.play(0);
    expect(moves).not.toHaveBeenCalled();
    engine.seek(2);
    engine.stop();
    engine.stop();
    expect(moves.mock.calls).toEqual([[2], [0]]);
    engine.dispose();
  });
});
