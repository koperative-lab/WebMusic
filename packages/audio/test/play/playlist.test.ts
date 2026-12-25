import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createOfflineModuleEnvironment} from '@webmusic/kernel/module';
import {createAudioClip, type AudioClip} from '../../src/core';
import {
  AudioPlaylist,
  createAudioPlaylist,
  type AudioPlaylistEntry,
  type AudioPlaylistOptions,
} from '../../src/play/headless/playlist';
import {StreamFixture, streamFixtures, streamedClip} from './stream-fixture';


// ---------------------------------------------------------------------------
// One fake AudioContext for the whole queue: the point of the controller is
// that N entries share exactly one, so the tests count node creation on it.
// ---------------------------------------------------------------------------
interface FakeSource {
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  onended: (() => void) | null;
  loop: boolean;
}

function fakeContext() {
  const node = () => ({connect: vi.fn(), disconnect: vi.fn()});
  const sources: FakeSource[] = [];
  const closed = vi.fn(async () => {});
  const context = {
    state: 'running' as AudioContextState,
    currentTime: 0,
    destination: node(),
    resume: vi.fn(async () => {}),
    close: closed,
    createGain: vi.fn(() => ({...node(), gain: {value: 1}})),
    createStereoPanner: vi.fn(() => ({...node(), pan: {value: 0}})),
    createAnalyser: vi.fn(() => ({...node(), fftSize: 0, smoothingTimeConstant: 0})),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => {
      const source = {
        ...node(),
        buffer: null as unknown,
        playbackRate: {value: 1},
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        onended: null as (() => void) | null,
        start: vi.fn(),
        stop: vi.fn(),
      };
      sources.push(source);
      return source;
    }),
  } as unknown as AudioContext;
  return {context, sources, closed};
}

function clip(seconds = 1): AudioClip {
  return createAudioClip({
    sampleRate: 1_000,
    channelData: [new Float32Array(seconds * 1_000)],
  });
}

/** End the currently sounding source, the way the buffer engine reports it. */
function endCurrentTrack(sources: ReturnType<typeof fakeContext>['sources']): void {
  const source = sources[sources.length - 1];
  source?.onended?.();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AudioPlaylist queue', () => {
  it('createAudioPlaylist builds a controller and starts at the first entry', () => {
    const queue = createAudioPlaylist({
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
      ],
    });

    expect(queue).toBeInstanceOf(AudioPlaylist);
    expect(queue.index).toBe(0);
    expect(queue.current?.id).toBe('a');
    expect(queue.entries).toHaveLength(2);
  });

  it('drops entries with no id and de-duplicates repeats', () => {
    const queue = createAudioPlaylist({
      entries: [
        {id: 'a', clip: clip()},
        {id: '', clip: clip()},
        {id: 'a', clip: clip()},
      ],
    });

    expect(queue.entries.map((entry) => entry.id)).toEqual(['a']);
  });

  it('plays every entry through ONE AudioContext', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
      ],
    });

    await queue.play();
    await queue.next();

    // Two entries, two players — but the context was supplied, so nothing
    // minted another and nothing closed it out from under the second track.
    expect(context.close).not.toHaveBeenCalled();
    expect(queue.index).toBe(1);
    expect(queue.playing).toBe(true);
  });

  it('starts the selected entry at a scheduled time, as a Session arms its members', async () => {
    const {context, sources} = fakeContext();
    const queue = createAudioPlaylist({audioContext: context, entries: [{id: 'a', clip: clip()}]});
    await queue.play(0.06);
    expect(sources.at(-1)!.start).toHaveBeenCalledWith(0.06, 0);
    queue.dispose();
  });

  it('advances to the next entry when one ends', async () => {
    const {context, sources} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
      ],
    });
    const changes: string[] = [];
    queue.on('trackchange', ({id}) => changes.push(id));
    const ended: string[] = [];
    queue.on('trackend', ({id}) => ended.push(id));

    await queue.play();
    endCurrentTrack(sources);
    await vi.waitFor(() => expect(changes).toEqual(['a', 'b']));

    expect(queue.index).toBe(1);
    expect(ended).toEqual(['a']);
  });

  it('never sets loop on the track player', async () => {
    const {context, sources} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      loop: true,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
      ],
    });

    await queue.play();

    // The buffer engine suppresses its ended callback while looping, so a
    // looping track player would wedge the queue forever. List loop is the
    // controller's job, and this is the assertion that keeps it that way.
    expect(sources.every((source) => source.loop === false)).toBe(true);
  });

  it('wraps to the first entry at the end when the list loops', async () => {
    const {context, sources} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      loop: true,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
      ],
    });
    const finished = vi.fn();
    queue.on('playlistend', finished);

    await queue.play();
    await queue.next();
    endCurrentTrack(sources);
    await vi.waitFor(() => {
      expect(queue.index).toBe(0);
      expect(queue.playing).toBe(true);
    });

    expect(finished).not.toHaveBeenCalled();
  });

  it('emits playlistend after the last entry when it does not loop', async () => {
    const {context, sources} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [{id: 'only', clip: clip()}],
    });
    const finished = vi.fn();
    queue.on('playlistend', finished);

    await queue.play();
    endCurrentTrack(sources);
    await vi.waitFor(() => expect(finished).toHaveBeenCalledTimes(1));

    expect(queue.playing).toBe(false);
  });

  it('select and previous move without wrapping unless the list loops', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
        {id: 'c', clip: clip()},
      ],
    });

    await queue.select('c');
    expect(queue.index).toBe(2);
    await queue.next();
    expect(queue.index).toBe(2);

    await queue.previous();
    expect(queue.index).toBe(1);
    await queue.select(0);
    await queue.previous();
    expect(queue.index).toBe(0);
  });

  it('keeps playing across a track change and stays paused when it was paused', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
      ],
    });

    await queue.select('b');
    expect(queue.playing).toBe(false);

    await queue.play();
    expect(queue.playing).toBe(true);
    await queue.select('a');
    expect(queue.playing).toBe(true);
  });

  it('applies seeks made after selecting a paused entry before its player exists', async () => {
    const {context, sources} = fakeContext();
    const queue = createAudioPlaylist({audioContext: context, entries: [
      {id: 'a', clip: clip(10)}, {id: 'b', clip: clip(10)},
    ]});

    await queue.select('b');
    expect(queue.activePlayer).toBeUndefined();
    queue.seek(5);
    expect(queue.seconds).toBe(5);
    await queue.play();
    expect(queue.seconds).toBe(5);
    expect(sources.at(-1)?.start).toHaveBeenCalledWith(expect.any(Number), 5);

    queue.pause();
    await queue.select('a');
    queue.seekFraction(0.25);
    expect(queue.seconds).toBe(2.5);
    await queue.play();
    expect(queue.seconds).toBe(2.5);
    expect(sources.at(-1)?.start).toHaveBeenCalledWith(expect.any(Number), 2.5);
    queue.dispose();
  });

  it('resolves a queued fractional seek after loading a URL entry', async () => {
    const {context, sources} = fakeContext();
    let finishLoad!: (value: AudioClip) => void;
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [{id: 'remote', src: '/remote.wav'}],
      loadEntry: () => new Promise<AudioClip>((resolve) => { finishLoad = resolve; }),
    });

    const starting = queue.play();
    await vi.waitFor(() => expect(queue.statusOf('remote')).toBe('loading'));
    queue.seekFraction(0.4);
    finishLoad(clip(10));
    await starting;

    expect(queue.seconds).toBe(4);
    expect(sources.at(-1)?.start).toHaveBeenCalledWith(expect.any(Number), 4);
    queue.dispose();
  });

  it('loads a src entry through the shared context and reports its status', async () => {
    const {context} = fakeContext();
    const loaded = clip();
    const spy = vi.fn(async (_entry: AudioPlaylistEntry, _context: AudioContext) => loaded);
    const queue = createAudioPlaylist({
      audioContext: context,
      prefetch: false,
      loadEntry: spy,
      entries: [{id: 'a', src: 'https://example.test/a.mp3'}],
    });
    const statuses: string[] = [];
    queue.on('statuschange', ({status}) => statuses.push(status));

    await queue.play();

    expect(spy).toHaveBeenCalledTimes(1);
    // Without a context the decoder skips native decodeAudioData entirely and
    // demands a WASM peer for formats the browser handles natively.
    expect(spy.mock.calls[0]![1]).toBe(context);
    expect(statuses).toEqual(['loading', 'ready']);
    expect(queue.clipOf('a')).toBe(loaded);
  });

  it('prefetches the next entry while the current one plays', async () => {
    const {context} = fakeContext();
    const spy = vi.fn(async (_entry: AudioPlaylistEntry, _context: AudioContext) => clip());
    const queue = createAudioPlaylist({
      audioContext: context,
      loadEntry: spy,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', src: 'https://example.test/b.mp3'},
      ],
    });

    await queue.play();
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![0]!.src).toBe('https://example.test/b.mp3');
    expect(queue.statusOf('b')).toBe('ready');
  });

  it('skips an entry that fails to load instead of wedging the queue', async () => {
    const {context} = fakeContext();
    const failure = new Error('404');
    const queue = createAudioPlaylist({
      audioContext: context,
      loadEntry: () => Promise.reject(failure),
      entries: [
        {id: 'broken', src: 'https://example.test/missing.mp3'},
        {id: 'good', clip: clip()},
      ],
    });
    const errors: Error[] = [];
    queue.on('error', (error) => errors.push(error));

    await queue.play();
    await vi.waitFor(() => expect(queue.index).toBe(1));

    expect(queue.statusOf('broken')).toBe('error');
    expect(errors).toContain(failure);
    expect(queue.playing).toBe(true);
  });

  it('reports a src entry when no loader was supplied', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      skipFailed: false,
      entries: [{id: 'a', src: 'https://example.test/a.mp3'}],
    });
    const errors: Error[] = [];
    queue.on('error', (error) => errors.push(error));

    await queue.play();

    // The headless layer may not import play/api, so loading is injected —
    // the same shape the media engine uses for its adapter factory.
    expect(errors[0]!.message).toMatch(/needs a loader/);
    expect(queue.statusOf('a')).toBe('error');
  });

  it('reports an entry that carries neither clip nor src', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      skipFailed: false,
      entries: [{id: 'empty'}],
    });
    const errors: Error[] = [];
    queue.on('error', (error) => errors.push(error));

    await queue.play();

    expect(errors[0]!.message).toMatch(/neither clip nor src/);
    expect(queue.statusOf('empty')).toBe('error');
  });

  it('carries a resolved clip across a setEntries re-render', async () => {
    const {context} = fakeContext();
    const resolved = clip();
    const queue = createAudioPlaylist({
      audioContext: context,
      prefetch: false,
      loadEntry: async () => resolved,
      entries: [{id: 'a', src: 'https://example.test/a.mp3'}],
    });

    await queue.play();
    queue.setEntries([
      {id: 'a', src: 'https://example.test/a.mp3', label: 'renamed'},
      {id: 'b', clip: clip()},
    ]);

    expect(queue.clipOf('a')).toBe(resolved);
    expect(queue.current?.label).toBe('renamed');
    expect(queue.index).toBe(0);
    expect(queue.playing).toBe(true);
  });

  it('stops when the playing entry is removed from the queue', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [
        {id: 'a', clip: clip()},
        {id: 'b', clip: clip()},
      ],
    });

    await queue.play();
    queue.setEntries([{id: 'b', clip: clip()}]);

    expect(queue.playing).toBe(false);
    expect(queue.current?.id).toBe('b');
  });

  it('tells which entry has become current when others take its place, unless that begins again itself', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({audioContext: context, entries: [{id: 'a', clip: clip()}]});
    const changes: string[] = [];
    queue.on('trackchange', ({id, index, entry}) => { changes.push(`${id} ${index} ${entry === queue.current}`); });

    queue.setEntries([{id: 'b', clip: clip()}, {id: 'c', clip: clip()}]);
    expect(changes).toEqual(['b 0 true']);
    await queue.play();
    changes.length = 0;
    // It stays current among others, and gets another source while it plays.
    queue.setEntries([{id: 'x', clip: clip()}, ...queue.entries]);
    expect(changes).toEqual([]);
    queue.setEntries([{id: 'x', clip: clip()}, {id: 'b', clip: clip(3)}]);
    await queue.play();
    expect(changes).toEqual(['b 1 true']);
    // None is, once all are taken away, and the first of a new list is told when it plays, as that of any list.
    queue.setEntries([]);
    queue.setEntries([{id: 'd', clip: clip()}]);
    expect(changes).toEqual(['b 1 true']);
    await queue.play();
    expect(changes).toEqual(['b 1 true', 'd 0 true']);
  });

  it('tells a borrowing player whether the last entry was taken away or another one was chosen', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({audioContext: context, entries: [{id: 'a', clip: clip()}, {id: 'b', clip: clip()}]});
    const told: string[] = [];
    const off = queue.onTrackChange((stopped) => { told.push(`${queue.index} ${stopped ? 'stopped' : 'chosen'} ${queue.empty ? 'empty' : ''}`.trim()); });

    await queue.next();
    expect(told).toEqual(['1 chosen']);
    queue.setEntries([{id: 'c', clip: clip()}]);
    expect(told).toEqual(['1 chosen', '0 stopped']);
    queue.setEntries([]);
    expect(told).toEqual(['1 chosen', '0 stopped', '-1 stopped empty']);
    queue.setEntries([{id: 'd', clip: clip()}]);
    await queue.play();
    expect(told).toEqual(['1 chosen', '0 stopped', '-1 stopped empty', '0 chosen']);
    off();
    queue.setEntries([]);
    expect(told).toHaveLength(4);
  });

  it('waits from a start until it plays, and not once it has given up', async () => {
    const {context} = fakeContext();
    let bring!: (loaded: AudioClip) => void;
    const queue = createAudioPlaylist({
      audioContext: context, prefetch: false, skipFailed: false,
      loadEntry: () => new Promise((resolve) => { bring = resolve; }),
      entries: [{id: 'a', src: 'a.wav'}, {id: 'nothing'}],
    });
    const seen: boolean[] = [];
    queue.subscribe(() => { if (seen.at(-1) !== queue.waiting) seen.push(queue.waiting); });

    expect(queue.waiting).toBe(false);
    const started = queue.play();
    expect(queue.waiting).toBe(true);
    await Promise.resolve();
    bring(clip());
    await started;
    expect([queue.playing, queue.waiting]).toEqual([true, false]);
    await queue.next();
    expect([queue.playing, queue.waiting]).toEqual([false, false]);
    // Everyone who follows it has been told.
    expect(seen.at(-1)).toBe(false);
  });

  it('applies volume and rate to the entry that is playing', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [{id: 'a', clip: clip()}],
    });

    await queue.play();
    queue.setVolume(0.25);
    queue.setRate(2);

    expect(queue.activePlayer).toBeDefined();
    expect(queue.duration).toBeGreaterThan(0);
  });

  it('closes only a context it created itself', () => {
    const {context, closed} = fakeContext();
    const borrowed = createAudioPlaylist({audioContext: context, entries: [{id: 'a', clip: clip()}]});

    borrowed.dispose();
    expect(closed).not.toHaveBeenCalled();
  });

  it('is inert after dispose', async () => {
    const {context} = fakeContext();
    const queue = createAudioPlaylist({
      audioContext: context,
      entries: [{id: 'a', clip: clip()}],
    });

    await queue.play();
    queue.dispose();
    await queue.play();

    expect(queue.playing).toBe(false);
    expect(queue.activePlayer).toBeUndefined();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return {promise, resolve, reject};
}

describe('AudioPlaylist selected source feedback', () => {
  it('publishes pending, failure, retry and ready through the transport subscription', async () => {
    const failed = deferred<AudioClip>();
    const retried = deferred<AudioClip>();
    const failure = new Error('decode failed');
    const loadEntry = vi.fn().mockReturnValueOnce(failed.promise).mockReturnValueOnce(retried.promise);
    const queue = new AudioPlaylist({entries: [{id: 'a', src: 'a.wav'}], loadEntry,
      audioContext: fakeContext().context, prefetch: false, skipFailed: false});
    const snapshots: Array<{loading: boolean; error: Error | undefined}> = [];
    queue.subscribe(() => snapshots.push({loading: queue.loading, error: queue.loadError}));
    const first = queue.play();
    expect(queue.loading).toBe(true);
    failed.reject(failure);
    await first;
    expect(queue.loading).toBe(false);
    expect(queue.loadError).toBe(failure);
    expect(snapshots).toContainEqual({loading: false, error: failure});
    const second = queue.play();
    expect(queue.loading).toBe(true);
    expect(queue.loadError).toBeUndefined();
    retried.resolve(clip());
    await second;
    expect(queue.loading).toBe(false);
    expect(queue.loadError).toBeUndefined();
    expect(snapshots).toContainEqual({loading: true, error: undefined});
    expect(snapshots).toContainEqual({loading: false, error: undefined});
    queue.dispose();
  });

  it('does not mark the selected ready entry busy or failed because of prefetch', async () => {
    const pending = deferred<AudioClip>();
    const failure = new Error('prefetch failed');
    const queue = new AudioPlaylist({entries: [{id: 'a', clip: clip()}, {id: 'b', src: 'b.wav'}],
      loadEntry: () => pending.promise, audioContext: fakeContext().context});
    await queue.play();
    expect(queue.statusOf('b')).toBe('loading');
    expect(queue.loading).toBe(false);
    expect(queue.loadError).toBeUndefined();
    pending.reject(failure);
    await vi.waitFor(() => expect(queue.statusOf('b')).toBe('error'));
    expect(queue.loadError).toBeUndefined();
    queue.pause();
    await queue.select('b');
    expect(queue.loadError).toBe(failure);
    queue.setEntries([{id: 'b', clip: clip()}]);
    expect(queue.loadError).toBeUndefined();
    queue.dispose();
  });

  it('drops selected loading on replacement and ignores late failure after disposal', async () => {
    const pending = deferred<AudioClip>();
    const queue = new AudioPlaylist({entries: [{id: 'a', src: 'a.wav'}],
      loadEntry: () => pending.promise, audioContext: fakeContext().context});
    const start = queue.play();
    await Promise.resolve();
    expect(queue.loading).toBe(true);
    queue.setEntries([{id: 'replacement', clip: clip()}]);
    expect(queue.loading).toBe(false);
    queue.dispose();
    pending.reject(new Error('late old source failure'));
    await start;
    expect(queue.loading).toBe(false);
    expect(queue.loadError).toBeUndefined();
  });
});

describe('AudioPlaylist asynchronous transitions', () => {
  const queues: AudioPlaylist[] = [];
  const makeQueue = (options: AudioPlaylistOptions) => {
    const queue = new AudioPlaylist(options);
    queues.push(queue);
    return queue;
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const queue of queues.splice(0)) queue.dispose();
    vi.useRealTimers();
  });

  it.each(['rejection', 'synchronous throw', 'missing source', 'missing loader'])(
    'stops after one failed pass with %s, while allowing an explicit retry',
    async (failure) => {
      const {context} = fakeContext();
      const loadEntry = vi.fn(() => {
        if (failure === 'synchronous throw') throw new Error('404');
        return Promise.reject(new Error('404'));
      });
      const queue = makeQueue({
        audioContext: context,
        loop: true,
        prefetch: false,
        entries: ['a', 'b'].map((id) => ({
          id,
          ...(failure === 'missing source' ? {} : {src: `${id}.mp3`}),
        })),
        ...(failure === 'missing loader' ? {} : {loadEntry}),
      });
      const errors = vi.fn();
      queue.on('error', (error) => {
        errors(error);
        // Bound the regression itself: the broken implementation must fail
        // an assertion rather than monopolize the test runner indefinitely.
        if (errors.mock.calls.length > 6) queue.stop();
      });

      await queue.play();
      expect(errors).toHaveBeenCalledTimes(2);
      expect(queue.playing).toBe(false);
      expect(queue.statusOf('a')).toBe('error');
      expect(queue.statusOf('b')).toBe('error');
      await queue.play();
      expect(errors).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(['stop', 'dispose'] as const)('shares concurrent/reentrant starts and releases every source on %s', async (operation) => {
    const {context, sources} = fakeContext();
    const loaded = deferred<AudioClip>();
    const loadEntry = vi.fn(() => loaded.promise);
    const queue = makeQueue({audioContext: context, prefetch: false, entries: [{id: 'a', src: 'a.wav'}], loadEntry});
    const changes = vi.fn();
    let reentrant: Promise<void> | undefined;
    queue.on('statuschange', ({status}) => {
      if (status === 'loading') reentrant = queue.play();
    });
    queue.on('trackchange', changes);

    const first = queue.play();
    const second = queue.play();
    await Promise.resolve();
    expect(loadEntry).toHaveBeenCalledTimes(1);
    loaded.resolve(clip());
    await Promise.all([first, second, reentrant]);
    expect(sources).toHaveLength(1);
    expect(changes).toHaveBeenCalledTimes(1);

    queue[operation]();
    expect(sources.every((source) => source.stop.mock.calls.length === 1)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('allows a playlistend listener to retry after its loader recovers', async () => {
    const {context} = fakeContext();
    let recovered = false;
    const queue = makeQueue({
      audioContext: context,
      entries: [{id: 'a', src: 'a.wav'}],
      loadEntry: async () => {
        if (!recovered) throw new Error('temporarily unavailable');
        return clip();
      },
    });
    let retry: Promise<void> | undefined;
    queue.on('playlistend', () => {
      if (recovered) return;
      recovered = true;
      retry = queue.play();
    });
    await queue.play();
    await retry;
    expect(queue.playing).toBe(true);
    expect(queue.statusOf('a')).toBe('ready');
  });

  it('discards a removed current entry when its old load completes', async () => {
    const {context, sources} = fakeContext();
    const loaded = deferred<AudioClip>();
    const queue = makeQueue({audioContext: context, prefetch: false, entries: [{id: 'old', src: 'old.wav'}], loadEntry: () => loaded.promise});
    const pending = queue.play();
    await Promise.resolve();
    queue.setEntries([{id: 'new', clip: clip(3)}]);
    loaded.resolve(clip(1));
    await pending;
    expect(queue.activePlayer).toBeUndefined();
    expect(sources).toHaveLength(0);

    await queue.play();
    expect(queue.current?.id).toBe('new');
    expect(queue.currentClip?.duration).toBe(3);
    expect(queue.activePlayer?.duration).toBe(3);
  });

  it('replaces an active source with the same id and preserves playback intent', async () => {
    const {context, sources} = fakeContext();
    const queue = makeQueue({audioContext: context, entries: [{id: 'a', clip: clip(1)}]});
    await queue.play();
    const oldPlayer = queue.activePlayer;
    queue.setEntries([{id: 'a', clip: clip(3)}]);
    await queue.play();
    expect(queue.activePlayer).not.toBe(oldPlayer);
    expect(oldPlayer?.playing).toBe(false);
    expect(sources[0]!.stop).toHaveBeenCalledTimes(1);
    expect(queue.currentClip?.duration).toBe(3);
    expect(queue.activePlayer?.duration).toBe(3);
    expect(queue.playing).toBe(true);
  });

  it('does not let an old URL load overwrite a replacement using the same id', async () => {
    const {context} = fakeContext();
    const oldLoad = deferred<AudioClip>();
    const newLoad = deferred<AudioClip>();
    const queue = makeQueue({
      audioContext: context,
      prefetch: false,
      entries: [{id: 'a', src: 'old.wav'}],
      loadEntry: (entry) => entry.src === 'old.wav' ? oldLoad.promise : newLoad.promise,
    });
    const oldPlay = queue.play();
    await Promise.resolve();
    queue.setEntries([{id: 'a', src: 'new.wav'}]);
    const newPlay = queue.play();
    oldLoad.resolve(clip(1));
    await oldPlay;
    expect(queue.activePlayer).toBeUndefined();
    expect(queue.statusOf('a')).toBe('loading');
    newLoad.resolve(clip(3));
    await newPlay;
    expect(queue.currentClip?.duration).toBe(3);
    expect(queue.activePlayer?.duration).toBe(3);
  });

  it.each([false, true])('keeps a pending state across a label change (prefetch=%s)', async (prefetch) => {
    const {context} = fakeContext();
    const loaded = deferred<AudioClip>();
    const loadEntry = vi.fn(() => loaded.promise);
    const first = {id: 'first', clip: clip()};
    const queue = makeQueue({audioContext: context, loadEntry, entries: [...(prefetch ? [first] : []), {id: 'a', src: 'a.wav'}]});
    const pending = queue.play();
    if (prefetch) await pending;
    await Promise.resolve();
    expect(loadEntry).toHaveBeenCalledTimes(1);
    queue.setEntries([...(prefetch ? [first] : []), {id: 'a', src: 'a.wav', label: 'renamed'}]);
    const resolved = clip(3);
    loaded.resolve(resolved);
    if (prefetch) await queue.next();
    else await pending;
    expect(queue.current?.label).toBe('renamed');
    expect(queue.statusOf('a')).toBe('ready');
    expect(queue.currentClip).toBe(resolved);
    expect(queue.playing).toBe(true);
    expect(loadEntry).toHaveBeenCalledTimes(1);
  });

  it('honors a stop and fresh play while sharing the pending load', async () => {
    const {context, sources} = fakeContext();
    const loaded = deferred<AudioClip>();
    const loadEntry = vi.fn(() => loaded.promise);
    const queue = makeQueue({audioContext: context, prefetch: false, entries: [{id: 'a', src: 'a.wav'}], loadEntry});
    const oldPlay = queue.play();
    await Promise.resolve();
    queue.stop();
    const newPlay = queue.play();
    loaded.resolve(clip());
    await Promise.all([oldPlay, newPlay]);
    expect(sources).toHaveLength(1);
    expect(loadEntry).toHaveBeenCalledTimes(1);
    expect(queue.playing).toBe(true);
  });

  it('honors trackchange and trackend listeners that stop the queue', async () => {
    const {context, sources} = fakeContext();
    const queue = makeQueue({audioContext: context, entries: [{id: 'a', clip: clip()}, {id: 'b', clip: clip()}]});
    const onChange = () => queue.stop();
    queue.on('trackchange', onChange);
    await queue.play();
    expect(sources).toHaveLength(0);
    queue.off('trackchange', onChange);
    await queue.play();
    queue.on('trackend', () => queue.stop());
    endCurrentTrack(sources);
    await Promise.resolve();
    expect(queue.current?.id).toBe('a');
    expect(queue.playing).toBe(false);
  });

  it('allows a ready listener to replace the entry before its player is installed', async () => {
    const {context, sources} = fakeContext();
    const queue = makeQueue({audioContext: context, prefetch: false, entries: [{id: 'a', src: 'old.wav'}], loadEntry: async () => clip(1)});
    let replacement: Promise<void> | undefined;
    queue.on('statuschange', ({status}) => {
      if (status === 'ready') {
        queue.setEntries([{id: 'a', clip: clip(3)}]);
        replacement = queue.play();
      }
    });
    await queue.play();
    await replacement;
    expect(sources).toHaveLength(1);
    expect(queue.currentClip?.duration).toBe(3);
    expect(queue.activePlayer?.duration).toBe(3);
  });
});


describe('AudioPlaylist selection validation and live policies', () => {
  const queues: AudioPlaylist[] = [];
  function makeQueue(options: AudioPlaylistOptions): AudioPlaylist {
    const queue = new AudioPlaylist(options);
    queues.push(queue);
    return queue;
  }
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const queue of queues.splice(0)) queue.dispose();
    vi.useRealTimers();
  });

  it('rejects invalid selections before changing a playing entry or its position', async () => {
    const {context} = fakeContext();
    const queue = makeQueue({audioContext: context, entries: [
      {id: 'a', clip: clip()}, {id: 'b', clip: clip()},
    ]});
    await queue.select('b');
    await queue.play();
    queue.seek(0.3);
    const player = queue.activePlayer;
    for (const invalid of ['missing', -1, 2, 0.5, NaN, Infinity]) {
      await expect(queue.select(invalid)).rejects.toBeInstanceOf(RangeError);
      expect(queue.index).toBe(1);
      expect(queue.activePlayer).toBe(player);
      expect(queue.playing).toBe(true);
      expect(queue.seconds).toBeCloseTo(0.3);
    }
  });

  it('applies loop changes at the next boundary without replacing the player', async () => {
    const {context, sources} = fakeContext();
    const queue = makeQueue({audioContext: context, prefetch: false, entries: [
      {id: 'a', clip: clip()}, {id: 'b', clip: clip()},
    ]});
    await queue.select('b');
    await queue.play();
    queue.seek(0.3);
    const player = queue.activePlayer;
    queue.setLoop(true);
    expect(queue.activePlayer).toBe(player);
    expect(queue.seconds).toBeCloseTo(0.3);
    endCurrentTrack(sources);
    await vi.waitFor(() => expect(queue.current?.id).toBe('a'));
    queue.setLoop(false);
    await queue.select('b');
    const ended = vi.fn();
    queue.on('playlistend', ended);
    endCurrentTrack(sources);
    await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
  });

  it('enables prefetch in place and retains an in-flight result after disabling', async () => {
    const {context} = fakeContext();
    const pending = deferred<AudioClip>();
    const loaded = clip(2);
    const loader = vi.fn(() => pending.promise);
    const queue = makeQueue({audioContext: context, prefetch: false, loadEntry: loader, entries: [
      {id: 'a', clip: clip()}, {id: 'b', src: 'b.wav'},
    ]});
    await queue.play();
    const player = queue.activePlayer;
    queue.seek(0.2);
    expect(loader).not.toHaveBeenCalled();
    queue.setPrefetch(true);
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    queue.setPrefetch(false);
    pending.resolve(loaded);
    await vi.waitFor(() => expect(queue.clipOf('b')).toBe(loaded));
    expect(queue.activePlayer).toBe(player);
    expect(queue.seconds).toBeCloseTo(0.2);
    await queue.next();
    expect(queue.currentClip).toBe(loaded);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('uses the latest skip-failed policy for a pending load without rebuilding entries', async () => {
    const {context} = fakeContext();
    let reject!: (error: Error) => void;
    const pending = new Promise<AudioClip>((_resolve, onReject) => { reject = onReject; });
    const queue = makeQueue({audioContext: context, prefetch: false, loadEntry: () => pending, entries: [
      {id: 'a', src: 'a.wav'}, {id: 'b', clip: clip()},
    ]});
    const playing = queue.play();
    queue.setSkipFailed(false);
    reject(new Error('404'));
    await playing;
    expect(queue.index).toBe(0);
    expect(queue.playing).toBe(false);
    await queue.select('b');
    expect(queue.activePlayer).toBeUndefined();
    queue.setSkipFailed(true);
    await queue.select('a');
    await queue.play();
    expect(queue.current?.id).toBe('b');
    expect(queue.playing).toBe(true);
  });
});

describe('AudioPlaylist at the end of an entry', () => {
  function list(ids: string[], options: AudioPlaylistOptions = {}) {
    const {context, sources} = fakeContext();
    const queue = createAudioPlaylist({audioContext: context, entries: ids.map(id => ({id, clip: clip()})), ...options}), told: string[] = [];
    for (const event of ['trackchange', 'trackend'] as const) queue.on(event, ({id}) => { told.push(`${event} ${id}`); });
    queue.on('playlistend', () => { told.push('playlistend'); });
    return {queue, sources, told, starts: () => sources.flatMap(source => source.start.mock.calls)};
  }

  it('goes on with the next one where it was left there, at the time that was asked for', async () => {
    const f = list(['a', 'b']);
    await f.queue.preload();
    f.queue.seek(1);
    await f.queue.play(0.3);
    expect([f.starts(), f.queue.index, f.queue.playing]).toEqual([[[0.3, 0]], 1, true]);
    expect(f.told).toEqual(['trackchange a', 'trackend a', 'trackchange b']);
    f.queue.dispose();
  });

  it('goes on from a pause at that end as well, and in a list that loops from the last one to the first', async () => {
    const f = list(['a', 'b'], {loop: true});
    await f.queue.select('b');
    await f.queue.play();
    f.queue.pause();
    f.queue.seek(1);
    expect(f.queue.ended).toBe(false);
    await f.queue.play();
    expect([f.queue.index, f.queue.playing, f.queue.seconds]).toEqual([0, true, 0]);
    expect(f.told).toEqual(['trackchange b', 'trackend b', 'trackchange a']);
    f.queue.dispose();
  });

  it('begins the last one again, and tells no end of it for that', async () => {
    const f = list(['a', 'b']);
    await f.queue.select('b');
    await f.queue.preload();
    f.queue.seek(1);
    await f.queue.play();
    expect([f.starts(), f.queue.index, f.queue.playing]).toEqual([[[0, 0]], 1, true]);
    expect(f.told).toEqual(['trackchange b']);
    f.queue.dispose();
  });

  it('announces an entry once each time it is chosen or comes round, however often it is started', async () => {
    const f = list(['a'], {loop: true});
    await f.queue.select('a');
    await f.queue.play();
    f.queue.pause();
    await f.queue.play();
    expect(f.told).toEqual(['trackchange a']);
    f.sources.at(-1)!.onended?.();
    await vi.waitFor(() => expect(f.told.slice(1)).toEqual(['trackend a', 'trackchange a']));
    await f.queue.select('a');
    expect(f.told.slice(3)).toEqual(['trackchange a']);
    f.queue.dispose();
  });

  it('leaves what follows to a listener that hears of it', async () => {
    for (const answer of ['pause', 'cut', 'select'] as const) {
      const f = list(['a', 'b', 'c']);
      await f.queue.preload();
      f.queue.on('trackend', () => {
        if (answer === 'pause') f.queue.pause();
        else if (answer === 'cut') f.queue.setEntries([f.queue.current!]);
        else void f.queue.select('c');
      });
      f.queue.seek(1);
      await f.queue.play();
      await vi.waitFor(() => expect([f.queue.current?.id, f.queue.playing]).toEqual([answer === 'select' ? 'c' : 'a', answer === 'select']));
      expect(f.starts()).toHaveLength(answer === 'select' ? 1 : 0);
      expect(f.told.at(-1)).toBe(answer === 'pause' ? 'trackend a' : answer === 'cut' ? 'playlistend' : 'trackchange c');
      f.queue.dispose();
    }
  });

  it('tells whether anything is left of the list', async () => {
    const f = list(['a', 'b']), {queue} = f;
    expect(queue.ended).toBe(false);
    queue.seek(1);
    expect(queue.ended).toBe(false);
    await queue.select('b');
    // Before its player is built as well as with one.
    queue.seek(1);
    expect(queue.ended).toBe(true);
    await queue.preload();
    expect([queue.ended, queue.seconds]).toEqual([true, 1]);
    queue.setLoop(true);
    expect(queue.ended).toBe(false);
    queue.setLoop(false);
    await queue.play();
    expect(queue.ended).toBe(false);
    const over = async () => {
      if (!queue.playing) await queue.play();
      endCurrentTrack(f.sources);
      await vi.waitFor(() => expect(f.told.at(-1)).toBe('playlistend'));
      f.told.push('-');
      expect([queue.ended, queue.playing]).toEqual([true, false]);
    };
    await over(); queue.seek(0.5); expect(queue.ended).toBe(false);
    await over(); queue.stop(); expect(queue.ended).toBe(false);
    await over(); await queue.select('a'); expect(queue.ended).toBe(false);
    await queue.select('b');
    await over(); queue.setEntries([{id: 'b', clip: clip()}]); expect(queue.ended).toBe(false);
    await over(); await queue.play(); expect([queue.ended, queue.playing]).toEqual([false, true]);
    queue.dispose();
    expect(createAudioPlaylist().ended).toBe(false);
  });
});

describe('AudioPlaylist in an offline render', () => {
  /** A render of two seconds that stands still every 25 ms, where the browser can stop it at all. */
  function render(options: AudioPlaylistOptions & {stops?: boolean; told?: 'between the steps' | 'in the end'; onStep?: (seconds: number) => void}) {
    const {context, sources} = fakeContext(), {stops = true, told = 'in the end', onStep, ...rest} = options;
    const steps: {at: number; go: () => void}[] = [], starts: number[] = [];
    let now = 0, goOn = () => {};
    Object.defineProperty(context, 'currentTime', {get: () => now});
    const create = context.createBufferSource.bind(context);
    context.createBufferSource = () => { const source = create(); source.start = (at = 0) => { starts.push(Math.round(Math.max(at, now) * 1000) / 1000); }; return source; };
    Object.assign(context, {length: 2 * 5120, sampleRate: 5120, resume: async () => { goOn(); },
      ...(stops && {suspend: (at: number) => new Promise<void>(go => { steps.push({at, go}); })}),
      startRendering: async () => {
        for (const {at, go} of steps) {
          // The page hears of an end whenever it happens to, while the render goes on.
          for (const [index, source] of told === 'in the end' ? [] : sources.entries()) {
            const over = starts[index]! + 0.51;
            if (over > at || over <= now) continue;
            now = over; source.onended?.(); await new Promise(resolve => setTimeout(resolve));
          }
          now = at;
          const resumed = new Promise<void>(resolve => { goOn = resolve; });
          go(); await resumed;
        }
        now = 2;
        for (const source of sources) source.onended?.();
        return {};
      }});
    const offline = createOfflineModuleEnvironment({sampleRate: 5120, durationSeconds: 2, create: () => context as never, ...(onStep && {onStep})});
    return {offline, starts, queue: createAudioPlaylist({audioContext: context, ...rest})};
  }
  const entries = (...ids: string[]) => ids.map(id => ({id, clip: clip(0.51)}));

  it.each(['between the steps', 'in the end'] as const)('goes on at the first step after the end of an entry, when the page is told of it %s', async (told) => {
    const f = render({entries: [...entries('a'), {id: 'b', src: 'b.wav'}, ...entries('c')], told, prefetch: false,
      // The render has to wait for what is loaded on the way.
      loadEntry: () => new Promise(resolve => { setTimeout(() => resolve(clip(0.51)), 10); })});
    const ended = vi.fn(), over = vi.fn(); f.queue.on('trackend', ended); f.queue.on('playlistend', over);
    await f.queue.play();
    await f.offline.render();
    expect(f.starts).toEqual([0, 0.525, 1.05]);
    expect(ended.mock.calls.map(([detail]) => (detail as {id: string}).id)).toEqual(['a', 'b', 'c']);
    expect(over).toHaveBeenCalledOnce();
    f.queue.dispose();
  });

  it('waits for a start that was asked for just before, and comes back as often as a list loops', async () => {
    const f = render({entries: entries('a', 'b'), loop: true});
    void f.queue.play();
    await f.offline.render();
    expect(f.starts).toEqual([0, 0.525, 1.05, 1.575]);
    f.queue.dispose();
  });

  it('leaves an entry that stands at its end once, when a step asks for a start there', async () => {
    const f = render({entries: entries('a', 'b', 'c'), onStep: (seconds) => { if (seconds === 0.5) void f.queue.play(); }}), ended = vi.fn();
    f.queue.on('trackend', ({id}) => { ended(id); });
    await f.queue.preload(); f.queue.seek(0.51);
    await f.offline.render();
    expect(f.starts).toEqual([0.5, 1.025]);
    expect(ended.mock.calls.flat()).toEqual(['a', 'b', 'c']);
    f.queue.dispose();
  });

  it('is refused where the browser cannot stop it for the entries to come', async () => {
    const outcome = async (settle: (queue: AudioPlaylist) => unknown) => {
      const f = render({entries: entries('a', 'b'), stops: false});
      void f.queue.play();
      const settling = settle(f.queue);
      // A render asked for in the same turn as the start has to know of the entries too.
      if (settling) await settling;
      const told = await f.offline.render().then(() => 'rendered', (error: Error) => error.message);
      f.queue.dispose();
      return told;
    };
    const refused = expect.stringContaining('cannot stop an offline render') as string;
    expect(await outcome(() => {})).toEqual(refused);
    expect(await outcome(async queue => { await queue.select('b'); queue.setLoop(true); })).toEqual(refused);
    // One that is over with what plays now has all of it.
    expect(await outcome(queue => queue.select('b'))).toBe('rendered');
    expect(await outcome(queue => { queue.setLoop(true); return queue.select('b').then(() => queue.setLoop(false)); })).toBe('rendered');
    expect(await outcome(queue => { queue.setEntries(entries('a')); })).toBe('rendered');
    expect(await outcome(queue => { queue.pause(); })).toBe('rendered');
    expect(await outcome(queue => { queue.dispose(); })).toBe('rendered');
  });
});

describe('AudioPlaylist starts, waits and ends', () => {
  const cleanups: Array<() => void> = [];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.useRealTimers();
  });
  function stage(entries: AudioPlaylistEntry[], options: AudioPlaylistOptions = {}, opened?: (stream: StreamFixture) => void) {
    const {context, sources} = fakeContext();
    const clock = context as {currentTime: number; state: string};
    const {factory, streams, unlock} = streamFixtures(() => clock.currentTime, opened);
    const queue = createAudioPlaylist({audioContext: context, mediaAdapterFactory: factory, prefetch: false, entries, ...options});
    cleanups.push(() => queue.dispose());
    const told: string[] = [];
    queue.on('trackend', ({id}) => told.push(`end ${id}`));
    queue.on('trackchange', ({id}) => told.push(id));
    queue.on('playlistend', () => told.push('over'));
    queue.on('error', ({message}) => told.push(message));
    return {context, clock, sources, queue, streams, unlock, told,
      time: async (value: number) => { clock.currentTime = value; await vi.advanceTimersByTimeAsync(0); }};
  }
  const streamed = (...ids: string[]) => ids.map((id) => ({id, clip: streamedClip(`/${id}.mp3`)}));

  it('asks for the context and for streams that are not known yet inside the call, before anything is loaded', async () => {
    let load!: (value: AudioClip) => void;
    const {context, clock, queue, streams, unlock} = stage([{id: 'a', src: '/a.mp3'}], {loadEntry: () => new Promise((resolve) => { load = resolve; })});
    clock.state = 'suspended';
    let allow!: () => void;
    vi.mocked(context.resume).mockImplementation(() => new Promise((resolve) => { allow = () => { clock.state = 'running'; resolve(); }; }));
    const start = queue.play();
    expect([vi.mocked(context.resume).mock.calls.length, unlock.mock.calls.length, queue.waiting, queue.playing]).toEqual([1, 1, true, false]);
    // A second press repairs what the first one was not granted.
    void queue.play();
    expect(unlock).toHaveBeenCalledTimes(2);
    allow();
    await vi.advanceTimersByTimeAsync(0);
    load(streamedClip('/a.mp3'));
    await start;
    expect([streams[0]!.plays, queue.waiting, queue.playing]).toEqual([1, false, true]);
  });

  it('still waits when it is taken to the end of an entry whose sound has not been allowed yet', async () => {
    const {context, clock, queue, sources} = stage([{id: 'a', clip: clip(4)}, {id: 'b', clip: clip(4)}]);
    clock.state = 'suspended';
    let allow!: () => void;
    vi.mocked(context.resume).mockImplementation(() => new Promise((resolve) => { allow = () => { clock.state = 'running'; resolve(); }; }));
    const start = queue.play();
    await vi.advanceTimersByTimeAsync(0);
    queue.seek(4);
    expect([queue.playing, queue.waiting, sources.length]).toEqual([false, true, 0]);
    allow();
    await start;
    expect([queue.playing, queue.waiting]).toEqual([true, false]);
  });

  it('waits while an entry loads and while its stream has no data', async () => {
    const {queue, streams, time} = stage(streamed('a'), {}, (stream) => { stream.data = 4; });
    expect([queue.waiting, queue.durationSeconds]).toEqual([false, null]);
    await queue.play();
    expect([queue.waiting, queue.durationSeconds]).toEqual([false, 30]);
    await time(5);
    expect([queue.playing, queue.waiting, queue.seconds]).toEqual([true, true, 4]);
    streams[0]!.load();
    await time(6);
    expect([queue.waiting, queue.seconds]).toEqual([false, 5]);
    queue.pause();
    expect(queue.waiting).toBe(false);
  });

  it('is paused by a toggle also while it waits, which gives the start up', async () => {
    let load!: (value: AudioClip) => void;
    const {queue, streams} = stage([{id: 'a', src: '/a.mp3'}], {loadEntry: () => new Promise((resolve) => { load = resolve; })});
    void queue.toggle();
    await vi.advanceTimersByTimeAsync(0);
    expect([queue.waiting, queue.playing]).toEqual([true, false]);
    await queue.toggle();
    load(streamedClip('/a.mp3'));
    await vi.advanceTimersByTimeAsync(0);
    expect([queue.waiting, queue.playing, streams.length]).toEqual([false, false, 0]);
    await queue.toggle();
    expect([queue.waiting, queue.playing, streams[0]!.plays]).toEqual([false, true, 1]);
  });

  it('is prepared once the stream can play, and rejects for one that never can', async () => {
    const {queue, streams, told} = stage(streamed('a', 'b'), {}, (stream) => { stream.data = 0; });
    let prepared = false;
    const waiting = queue.preload().then(() => { prepared = true; });
    await vi.advanceTimersByTimeAsync(100);
    expect(prepared).toBe(false);
    streams[0]!.load();
    await waiting;
    await queue.select(1);
    const refused = expect(queue.preload()).rejects.toThrow('cannot be played');
    await vi.advanceTimersByTimeAsync(0);
    streams[1]!.fail('The audio stream cannot be played.');
    await refused;
    expect(queue.statusOf('b')).toBe('error');
    expect(told).toEqual(['a', 'b', 'The audio stream cannot be played.']);
  });

  it('has nothing to prepare once it has played out, until it is asked for something again', async () => {
    for (const [entries, finish] of [
      [[{id: 'a', clip: clip(2)}], (w: ReturnType<typeof stage>) => endCurrentTrack(w.sources)],
      [streamed('a'), (w: ReturnType<typeof stage>) => w.streams.at(-1)!.finish()],
    ] as const) {
      const w = stage([...entries], {}, (stream) => { stream.duration = 2; }), {queue, told, time} = w;
      const begun = () => w.sources.length + w.streams.length;
      expect(queue.ended).toBe(false);
      await queue.play();
      await time(2);
      finish(w);
      await time(2);
      expect([told, queue.ended, queue.waiting, queue.durationSeconds]).toEqual([['a', 'end a', 'over'], true, false, 2]);
      // Kept ready it opens nothing and announces nothing: nobody has asked for the entry again.
      await queue.preload();
      // Behind its end is nothing to go to either.
      queue.seek(5);
      queue.seekFraction(1);
      await queue.preload();
      expect([told.length, begun(), queue.ended, queue.seconds]).toEqual([3, 1, true, 0]);
      queue.seek(0.5);
      expect([queue.ended, queue.seconds]).toEqual([false, 0.5]);
      await queue.preload();
      await queue.play();
      await time(3);
      expect([told.slice(3), queue.playing, queue.seconds]).toEqual([['a'], true, 1.5]);
      await time(4);
      finish(w);
      await time(4);
      expect(queue.ended).toBe(true);
      // A play begins the last entry anew.
      const playing = queue.play();
      expect([queue.ended, queue.waiting]).toEqual([false, true]);
      await playing;
      expect([queue.playing, queue.seconds]).toEqual([true, 0]);
      queue.dispose();
    }
  });

  it('goes on with an entry that was added after its end when it is put there', async () => {
    const w = stage([{id: 'a', clip: clip(2)}]), {queue, told, time} = w;
    await queue.play();
    await time(2);
    endCurrentTrack(w.sources);
    await time(2);
    queue.setEntries([...queue.entries, {id: 'b', clip: clip(2)}]);
    queue.seek(2);
    await queue.play();
    expect([told.splice(0), queue.current!.id, queue.playing, queue.seconds]).toEqual([['a', 'end a', 'over', 'a', 'end a', 'b'], 'b', true, 0]);
    queue.dispose();
  });

  it('tells who keeps time with it when an entry it goes on to can be heard, and leaves the start to them', async () => {
    let data = Infinity;
    const {queue, streams, told, time} = stage(streamed('a', 'b', 'c', 'd'), {}, (stream) => { stream.data = data; });
    const settle = () => vi.advanceTimersByTimeAsync(0);
    let takeOver = false;
    const release = queue.onTrackReady(() => { told.push(`ready ${queue.current!.id}`); if (takeOver) queue.pause(); });
    // Not of one that it was told to play.
    await queue.play();
    data = 0;
    streams[0]!.finish();
    await settle();
    expect([told.splice(0), queue.waiting, streams[1]!.plays]).toEqual([['a', 'end a', 'b'], true, 0]);
    streams[1]!.load();
    await settle();
    expect([told.splice(0), queue.playing, streams[1]!.plays]).toEqual([['ready b'], true, 1]);
    // One that cannot be played is passed over without a word to them.
    takeOver = true;
    streams[1]!.finish();
    await settle();
    streams[2]!.fail('no decoder');
    await settle();
    streams[3]!.load();
    await settle();
    expect([told.splice(0), queue.playing, streams[3]!.plays]).toEqual([['end b', 'c', 'no decoder', 'd', 'ready d'], false, 0]);
    const playing = queue.play(1.5);
    await time(2);
    await playing;
    expect([told, queue.playing, streams[3]!.plays]).toEqual([[], true, 1]);
    release();
  });

  it('goes on past an entry that breaks while somebody keeps it prepared', async () => {
    let data = Infinity;
    const {queue, streams, told} = stage(streamed('a', 'b', 'c'), {}, (stream) => { stream.data = data; });
    await queue.play();
    data = 0;
    streams[0]!.finish();
    await vi.advanceTimersByTimeAsync(0);
    const prepared = queue.preload();
    streams[1]!.fail('no decoder');
    await vi.advanceTimersByTimeAsync(0);
    streams[2]!.load();
    // It is prepared once an entry is that can be played.
    await prepared;
    await vi.advanceTimersByTimeAsync(0);
    expect([told, queue.current!.id, queue.playing]).toEqual([['a', 'end a', 'b', 'no decoder', 'c'], 'c', true]);
  });

  it('tells an end that a pause finds before the browser does, and goes on with the next entry', async () => {
    const {queue, sources, told, time} = stage([{id: 'a', clip: clip()}, {id: 'b', clip: clip()}]);
    await queue.play();
    await time(2);
    queue.pause();
    await time(2);
    expect([told, queue.index, queue.playing]).toEqual([['a', 'end a'], 0, false]);
    await queue.play();
    expect([told, queue.playing, sources.length]).toEqual([['a', 'end a', 'b'], true, 2]);
    // Back at its beginning the entry is played again.
    await time(4);
    queue.pause();
    await time(4);
    queue.seek(0);
    await queue.play();
    expect([queue.index, queue.playing, sources.length]).toEqual([1, true, 3]);
  });

  it('is over once a pause finds the end of its last entry, unless it was asked to play again meanwhile', async () => {
    const {queue, sources, told, time} = stage([{id: 'a', clip: clip()}]);
    await queue.play();
    await time(2);
    queue.pause();
    expect(told).toEqual(['a']);
    await time(2);
    expect([told, queue.ended, queue.playing, queue.waiting]).toEqual([['a', 'end a', 'over'], true, false, false]);
    // The next start begins it anew.
    await queue.play();
    expect([queue.ended, queue.playing, queue.seconds, sources.length]).toEqual([false, true, 0, 2]);
    told.length = 0;
    await time(4);
    queue.pause();
    void queue.play();
    await time(4);
    expect([told, queue.playing, sources.length]).toEqual([['end a'], true, 3]);
  });

  it('goes on without an entry whose stream breaks off or never starts', async () => {
    const {queue, streams, told, time} = stage([...streamed('a', 'b', 'c'), {id: 'd', clip: clip()}]);
    await queue.play();
    await time(3);
    streams[0]!.fail();
    await time(3);
    expect([queue.index, queue.playing, queue.statusOf('a')]).toEqual([1, true, 'error']);
    streams[1]!.finish();
    await time(3);
    const refusal = vi.spyOn(streams[2]!, 'play').mockRejectedValue(new Error('no decoder'));
    refusal.mockClear();
    queue.pause();
    await queue.play();
    expect([queue.index, queue.playing, queue.statusOf('c')]).toEqual([3, true, 'error']);
    expect(told).toEqual(['a', 'The audio stream broke off.', 'b', 'end b', 'c', 'no decoder', 'd']);
  });

  it('stops at such an entry where the queue is told not to skip', async () => {
    const {queue, streams, told, time} = stage(streamed('a', 'b'), {skipFailed: false});
    await queue.play();
    await time(3);
    streams[0]!.fail();
    await time(3);
    expect([queue.index, queue.playing, queue.waiting, queue.loadError?.message]).toEqual([0, false, false, 'The audio stream broke off.']);
    await queue.play();
    expect([told, queue.playing, queue.loadError]).toEqual([['a', 'The audio stream broke off.', 'a'], true, undefined]);
  });

  it('waits for another press where the browser allows no sound, and then plays the same entry', async () => {
    const {queue, streams, told} = stage(streamed('a', 'b'), {}, (stream) => { stream.refused = true; });
    await queue.play();
    expect([queue.index, queue.playing, queue.waiting, told]).toEqual([0, false, false, ['a', 'not allowed']]);
    // It keeps its element, which the next press asks for, and the place it was given meanwhile.
    streams[0]!.refused = false;
    queue.seek(12);
    const asked = streams[0]!.unlock.mock.calls.length, start = queue.play();
    expect(streams[0]!.unlock).toHaveBeenCalledTimes(asked + 1);
    await start;
    expect([queue.index, queue.playing, queue.seconds, streams.length]).toEqual([0, true, 12, 1]);
  });
});
