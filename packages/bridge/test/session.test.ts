import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '@webmusic/audio';
import {AudioMixer, AudioPlayer, AudioPlaylist} from '@webmusic/audio/play/headless';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {createScoreAudioSession, registerAudioParticipant} from '../src';
import {SessionTransport, type SessionTransportOptions} from '@webmusic/kernel/session';
import {FakeAudioContext, FakeAudioNode} from '../../../test/web-audio';

function score() {
  const builder = new ScoreBuilder();
  const part = builder.addPart({id: PartId('p'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  builder.addMeasure({id: MeasureId('m'), number: 1, onsetQuarters: Rational.ZERO,
    durationQuarters: new Rational(4), timeSignature: {numerator: 4, denominator: 4}});
  builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.parse('C4'),
    onsetQuarters: Rational.ZERO, duration: Duration.whole()});
  return builder.build();
}

describe('createScoreAudioSession', () => {
  it('registers the Score engine and the clip as two participants of one Session without allocating audio', () => {
    const clip = createAudioClip({sampleRate: 1000, channelData: [new Float32Array(2000)]});
    const composition = createScoreAudioSession(score(), clip, {clipOffsetSeconds: 0.5});
    const snapshot = composition.session.snapshot;
    expect(snapshot.participantCount).toBe(2);
    expect(composition.context.audio.peek()).toBeUndefined();
    expect(composition.context.registry.get('score')).toBe(composition.scoreModule);
    expect(snapshot.durationSeconds).toBeGreaterThan(0);
    composition.dispose();
    composition.dispose();
    expect(composition.session.snapshot.disposed).toBe(true);
  });

  it('maps Session seconds onto the clip axis shared with audio-player', () => {
    const session = new SessionTransport(() => 0, {driftCheckIntervalMs: 0});
    const calls: string[] = [];
    const lease = registerAudioParticipant(session, {
      play: () => { calls.push('play'); }, pause: () => calls.push('pause'), stop: () => calls.push('stop'),
      seek: (seconds: number) => calls.push(`seek:${seconds}`), setRate: () => {},
      seconds: 0, playing: false, clock: undefined, duration: 4,
      activateScheduling: async () => {}, attachScheduling: () => ({active: true, release() {}}),
      timingCapabilities: {sharedSessionClock: false},
    } as never, {prepare: () => {}, offsetSeconds: 1});
    expect(session.snapshot.participantCount).toBe(1);
    lease.release();
    session.dispose();
  });

  it('commands a player without shared scheduling (a document sequence) instead of activating it', async () => {
    const session = new SessionTransport(() => 0, {driftCheckIntervalMs: 0});
    const calls: string[] = [];
    let playing = false;
    const lease = registerAudioParticipant(session, {
      play: () => { playing = true; calls.push('play'); }, pause: () => { playing = false; }, stop: () => { playing = false; },
      seek: () => {}, setRate: () => {},
      get seconds() { return 0; }, get playing() { return playing; }, clock: undefined, duration: 4,
      // An AudioPlayer over a document has no scheduling to activate.
      activateScheduling: async () => { throw new Error('The selected transport cannot activate shared Session scheduling.'); },
      attachScheduling: () => { throw new Error('unsupported'); },
      timingCapabilities: {sharedSessionClock: false},
    } as never, {prepare: () => { calls.push('prepare'); }});
    await session.play();
    expect(calls).toEqual(['prepare', 'play']);
    expect(session.snapshot.paused).toBe(false);
    lease.release();
    session.dispose();
  });
});

describe('a player that the Session commands, where the browser refuses sound', () => {
  const clip = () => createAudioClip({sampleRate: 48_000, channelData: [new Float32Array(48_000)]});
  const kinds = {
    queue: (audioContext: AudioContext) => new AudioPlaylist({audioContext, entries: [{id: 'a', clip: clip()}]}),
    mix: (audioContext: AudioContext) => { const mixer = new AudioMixer({audioContext}); mixer.add({id: 'a', clip: clip()}); return mixer.transport; },
  };

  it.each(Object.keys(kinds) as (keyof typeof kinds)[])('begins with a %s once it is granted, and its Session waits until then', async (kind) => {
    const context = new FakeAudioContext(), changes = new EventTarget();
    Object.assign(context, {state: 'suspended', addEventListener: changes.addEventListener.bind(changes), removeEventListener: changes.removeEventListener.bind(changes)});
    context.resume.mockImplementation(() => new Promise<void>(() => {}));
    const player = new AudioPlayer(undefined, {audioContext: context.native});
    player.setTransport(kinds[kind](context.native));
    const play = vi.spyOn(player, 'play');
    const session = new SessionTransport(() => context.currentTime, {driftCheckIntervalMs: 0});
    registerAudioParticipant(session, player, {prepare: () => player.preload()});
    const started = session.play();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(session.snapshot).toMatchObject({paused: true, waiting: true});
    expect(play).not.toHaveBeenCalled();
    // Any later press of the page may be the one that starts the context.
    context.state = 'running';
    changes.dispatchEvent(new Event('statechange'));
    await started;
    expect(session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(play).toHaveBeenCalledOnce();
    session.dispose();
    player.dispose();
  });

  it('begins with a mix that holds a stream, although a mix takes no speed', async () => {
    const context = new FakeAudioContext(), stream = {
      currentTime: 0, duration: 4, paused: true, playbackRate: 1, loop: false, ended: false, waiting: false, onended: null,
      play: vi.fn(async () => { stream.paused = false; context.currentTime += .1; stream.currentTime = .1; }), pause: () => { stream.paused = true; }, connect: () => {},
    };
    const mixer = new AudioMixer({audioContext: context.native, mediaAdapterFactory: () => stream});
    mixer.add({id: 'a', clip: createAudioClip({sampleRate: 48_000, length: 0, numberOfChannels: 1, sourceUrl: '/a.mp3'})});
    const player = new AudioPlayer(undefined, {audioContext: context.native});
    player.setTransport(mixer.transport);
    const session = new SessionTransport(() => context.currentTime);
    registerAudioParticipant(session, player, {prepare: () => player.preload()});
    expect(await session.play()).toMatchObject({status: 'committed', snapshot: {paused: false, waiting: false}});
    expect(stream.play).toHaveBeenCalledOnce();
    session.dispose();
    player.dispose();
    mixer.dispose();
  });
});

describe('a queue in a Session', () => {
  const RATE = 48_000;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  /** A player over a queue of two entries, each of so many seconds and with a stroke before them if it is a stream, on a clock that the test moves. A stream is over `early` seconds before the length that it tells; the second has the data of its first `data` seconds. */
  const world = ({first = '1', second = '1', early = 0, data = Infinity, session: made}: {first?: string; second?: string; early?: number; data?: number; session?: SessionTransportOptions}) => {
    const context = new FakeAudioContext(), told: string[] = [], over = new Set<() => boolean>(), streams: {currentTime: number; data: number}[] = [];
    context.createBufferSource.mockImplementation(() => {
      const node = Object.assign(new FakeAudioNode(context), {buffer: null as {duration: number} | null, onended: null as (() => void) | null, stopped: false});
      node.start.mockImplementation((when = 0, from = 0) => {
        const end = Math.max(when, context.currentTime) + node.buffer!.duration - from;
        over.add(() => node.stopped || context.currentTime >= end && (node.onended?.(), true));
      });
      node.stop.mockImplementation(() => { node.stopped = true; });
      return node as never;
    });
    const stream = (_: BaseAudioContext, url: string) => {
      const duration = Number(url.slice(1)), end = duration - early, adapter = {
        duration, paused: true, playbackRate: 1, loop: false, onended: null as (() => void) | null, from: 0, since: 0, data: streams.length === 1 ? data : Infinity,
        get waiting() { return !adapter.paused && !adapter.ended && adapter.currentTime >= adapter.data; },
        get currentTime() { return adapter.paused ? adapter.from : Math.min(end, adapter.data, adapter.from + context.currentTime - adapter.since); },
        set currentTime(place: number) { adapter.from = place; adapter.since = context.currentTime; },
        get ended() { return adapter.currentTime >= end; },
        async play() {
          if (adapter.ended) adapter.from = 0;
          adapter.paused = false; adapter.since = context.currentTime;
          over.add(() => adapter.paused || adapter.ended && (adapter.pause(), adapter.onended?.(), true));
        },
        pause() { adapter.from = adapter.currentTime; adapter.paused = true; }, connect() {},
      };
      streams.push(adapter);
      return adapter;
    };
    const clip = (entry: string) => createAudioClip(entry.startsWith('/') ? {sampleRate: RATE, length: 0, numberOfChannels: 1, sourceUrl: entry} : {sampleRate: RATE, channelData: [new Float32Array(Number(entry) * RATE)]});
    const queue = new AudioPlaylist({audioContext: context.native, entries: [{id: 'first', clip: clip(first)}, {id: 'second', clip: clip(second)}], mediaAdapterFactory: stream});
    queue.on('trackend', ({id}) => told.push(id));
    const player = new AudioPlayer(undefined, {audioContext: context.native});
    player.setTransport(queue);
    const session = new SessionTransport(() => context.currentTime, made);
    registerAudioParticipant(session, player, {prepare: () => player.preload()});
    const advance = async (seconds: number) => {
      for (const until = context.currentTime + seconds; context.currentTime < until - 1e-9;) {
        context.currentTime += .005;
        for (const ended of [...over]) if (ended()) over.delete(ended);
        await vi.advanceTimersByTimeAsync(5);
      }
    };
    const play = async () => { const started = session.play(); await advance(.1); await started; };
    return {session, queue, streams, told, advance, play, dispose: () => { session.dispose(); player.dispose(); queue.dispose(); }};
  };

  it.each([
    ['a shorter one', {second: '.5'}], ['a longer one', {second: '3'}], ['a shorter stream', {first: '/1', second: '/.5'}], ['a longer stream', {first: '/1', second: '/3'}],
    ['a longer stream a moment before the end', {first: '/1', second: '/3', early: .1}], ['a stream a moment before the end that has no data', {first: '/1', second: '/1', early: .1, data: 0}],
    ['a decoded one a moment before the end', {first: '/1', second: '3', early: .1, session: {driftCheckIntervalMs: 5}}],
  ])('ends it with the entry that took part, though it goes on to %s', async (_, options) => {
    const {session, queue, streams, told, play, advance, dispose} = world(options);
    await play();
    await advance(.8);
    expect([session.snapshot.ended, told]).toEqual([false, []]);
    await advance(.3);
    expect(session.snapshot).toMatchObject({paused: true, waiting: false, ended: true});
    expect(session.position).toBeCloseTo(1, 5);
    expect([queue.playing, queue.waiting, queue.index, told]).toEqual([false, false, 1, ['first']]);
    // The next start is that of the entry which is selected now.
    for (const stream of streams.slice(1)) Object.assign(stream, {data: Infinity});
    await play();
    await advance(.2);
    expect(session.snapshot).toMatchObject({paused: false, ended: false});
    expect(session.position).toBeCloseTo(queue.seconds, 1);
    expect([queue.playing, queue.index, queue.seconds < .4]).toEqual([true, 1, true]);
    dispose();
  });

  it('ends it so also where a stream had to wait for the last of its data', async () => {
    const {session, queue, streams, told, play, advance, dispose} = world({first: '/1', second: '/3'});
    await play();
    streams[0]!.data = .99;
    await advance(1.5);
    expect(session.snapshot).toMatchObject({paused: true, waiting: true, ended: false});
    Object.assign(streams[0]!, {currentTime: .99, data: Infinity});
    await advance(.2);
    expect(session.snapshot).toMatchObject({paused: true, waiting: false, ended: true});
    expect([queue.playing, queue.index, told]).toEqual([false, 1, ['first']]);
    dispose();
  });

  it.each<[string, SessionTransportOptions, (session: SessionTransport) => void]>([
    ['beside another that is not over', {}, (session) => {
      session.register({play() {}, pause() {}, stop() {}, seek() {}, position: 0}, {axis: 'other-seconds', durationSeconds: 60, endPolicy: 'position', attachScheduling: () => ({active: true, release() {}})});
    }],
    ['in a Session with a range', {range: {startSeconds: 0, endSeconds: 60}}, () => {}],
    ['in a Session with a loop', {}, (session) => { void session.setLoop({startSeconds: .5, endSeconds: 60}); }],
    ['in a Session that waits for a source', {}, (session) => { session.holdPendingSource(); }],
  ])('goes on with it to the next entry %s', async (_, options, set) => {
    const {session, queue, play, advance, dispose} = world({second: '3', session: options});
    await play();
    set(session);
    await advance(1.4);
    expect(session.snapshot).toMatchObject({paused: false, ended: false});
    expect([queue.playing, queue.index]).toEqual([true, 1]);
    expect(queue.seconds).toBeCloseTo(session.position, 1);
    dispose();
  });

  it.each<[string, string, number, (session: SessionTransport) => void]>([
    ['however short this one is', '.2', 0, () => {}],
    ['also right after a seek away from the end', '1', .82, (session) => { void session.seek(.2); }],
  ])('goes on with another entry that is selected before the end, %s', async (_, first, played, act) => {
    const {session, queue, play, advance, dispose} = world({first, second: '3'});
    await play();
    await advance(played);
    act(session);
    void queue.next();
    await advance(.5);
    expect(session.snapshot).toMatchObject({paused: false, ended: false});
    expect([queue.playing, queue.index]).toEqual([true, 1]);
    dispose();
  });
});

describe('a media stream in a Session', () => {
  afterEach(() => { vi.useRealTimers(); });
  /** A player over a media element, on a clock that the test moves: it has data up to `data` and ends at `end`. */
  const world = (options: {data?: number; end?: number} = {}) => {
    vi.useFakeTimers();
    let now = 0;
    const calls: string[] = [];
    const player = {
      data: options.data ?? Infinity, end: options.end ?? 30, playing: false, since: 0,
      play() { calls.push('play'); player.playing = true; player.since = now; return Promise.resolve(); },
      pause() { calls.push('pause'); player.playing = false; }, stop() { player.playing = false; },
      seek(seconds: number) { calls.push(`seek ${seconds}`); }, setRate() {},
      get seconds() { return Math.min(player.data, player.end, now - player.since); },
      get waiting() { return player.playing && !player.ended && player.seconds >= player.data; },
      get ended() { return player.seconds >= player.end; },
      duration: 0, durationSeconds: null as number | null | undefined, startLatencySeconds: 0, clock: undefined,
      unlock() { calls.push('unlock'); },
      activateScheduling: async () => {}, attachScheduling: () => { throw new Error('A media element cannot be scheduled.'); },
      timingCapabilities: {engine: 'media', sharedSessionClock: false},
    };
    const session = new SessionTransport(() => now);
    const advance = async (seconds: number) => {
      for (let ticks = Math.round(seconds / .025); ticks > 0; ticks--) { now += .025; await vi.advanceTimersByTimeAsync(25); }
    };
    return {player, session, calls, advance};
  };

  it('is asked for sound inside the call to play, before it is prepared', async () => {
    const {player, session, calls} = world();
    registerAudioParticipant(session, player as never, {prepare: () => { calls.push('prepare'); }});
    void session.play();
    expect(calls).toEqual(['unlock', 'prepare']);
    session.dispose();
  });

  it('is waited for where its data ends, never moved, and ends the Session when it ends', async () => {
    const {player, session, calls, advance} = world({data: 0, end: 8});
    registerAudioParticipant(session, player as never, {prepare: () => {}});
    const started = session.play();
    await advance(2);
    expect(session.snapshot).toMatchObject({paused: true, waiting: true, position: 0, durationSeconds: null});
    player.since += 2;
    player.data = 5;
    await advance(4);
    await started;
    expect(session.snapshot).toMatchObject({paused: false, waiting: false, ended: false});
    expect(session.position).toBeCloseTo(player.seconds, 1);
    await advance(3);
    expect(session.snapshot).toMatchObject({paused: true, waiting: true, ended: false});
    expect(session.position).toBeCloseTo(5, 5);
    player.since += 2;
    player.data = Infinity;
    await advance(4);
    expect(session.snapshot).toMatchObject({paused: true, waiting: false, ended: true});
    expect(session.position).toBeCloseTo(8, 1);
    expect(calls.filter(call => call !== 'unlock')).toEqual(['play', 'pause']);
    session.dispose();
  });

  it('is waited for in a queue or a mix as well', async () => {
    const {player, session, calls, advance} = world({data: 5, end: 8});
    player.timingCapabilities.engine = 'external';
    player.durationSeconds = 8;
    registerAudioParticipant(session, player as never, {prepare: () => {}});
    void session.play();
    await advance(7);
    expect(session.snapshot).toMatchObject({paused: true, waiting: true, ended: false});
    expect(session.position).toBeCloseTo(5, 1);
    player.since += 2;
    player.data = Infinity;
    await advance(2);
    expect(session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(session.position).toBeCloseTo(player.seconds, 1);
    expect(calls.filter(call => call !== 'unlock')).toEqual(['play']);
    session.dispose();
  });

  it('has no end that a host\'s own player of an unknown length could be taken to have', async () => {
    const {player, session, advance} = world();
    // Such a player says how long it is and nothing else, and 0 for what it does not know.
    const {play, pause, stop, seek, setRate, activateScheduling, attachScheduling, timingCapabilities} = player;
    const older = {play, pause, stop, seek, setRate, activateScheduling, attachScheduling, timingCapabilities, duration: 0, clock: undefined,
      get seconds() { return player.seconds; }, get playing() { return player.playing; }};
    registerAudioParticipant(session, older as never, {prepare: () => {}});
    await session.play();
    await advance(3);
    expect(session.snapshot).toMatchObject({paused: false, ended: false, durationSeconds: null});
    expect(session.position).toBeGreaterThan(2.8);
    session.dispose();
  });
});

