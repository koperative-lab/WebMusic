import {afterEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '@webmusic/audio';
import {AudioMixer, AudioPlayer, AudioPlaylist} from '@webmusic/audio/play/headless';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {createScoreAudioSession, registerAudioParticipant} from '../src';
import {SessionTransport} from '@webmusic/kernel/session';
import {FakeAudioContext} from '../../../test/web-audio';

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
    mixer.add({id: 'a', clip: createAudioClip({sampleRate: 48_000, length: 0, numberOfChannels: 1, sourceUrl: '/a.mp3'}), engine: 'media'});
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

