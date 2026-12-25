// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SessionTransport} from '@webmusic/kernel/session';
import {createAudioClip, type AudioClip} from '../../src/core';
import type {MediaPlaybackAdapter} from '../../src/play/headless/engines/media-engine';
import type {AudioPlayer, AudioPlayerOptions} from '../../src/play/headless/audio-player';
import {AudioMixer} from '../../src/play/headless/mixer';
import {createAudioPlaylist, type AudioPlaylistEntry, type AudioPlaylistOptions} from '../../src/play/headless/playlist';
import {AudioPlayerElement} from '../../src/play/element/audio-player';

/** Frames a second. The clips differ in their length, which names what is heard: a is 1.2 seconds long, b is 1, c is 0.8. */
const RATE = 1000, NAMES: Record<number, string> = {1200: 'a', 1000: 'b', 800: 'c'};
const clip = (seconds: number): AudioClip => createAudioClip({sampleRate: RATE, channelData: [new Float32Array(seconds * RATE)]});
const streamed = (seconds: number): AudioClip => createAudioClip({sampleRate: RATE, length: seconds * RATE, numberOfChannels: 1, sourceUrl: `/${seconds}.mp3`});
/** A stream that nothing is known of before it plays, as with `preload="none"`. */
const unknown = (seconds: number): AudioClip => createAudioClip({sampleRate: RATE, length: 0, numberOfChannels: 1, sourceUrl: `/${seconds}.mp3?late`});

const releases: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); document.body.replaceChildren(); vi.useRealTimers(); });

/** A context whose time runs with the page's clock, what is started in it, and the streams beside it. */
function context() {
  let now = 0;
  const node = (extra = {}) => ({context: ctx, connect: vi.fn(), disconnect: vi.fn(), ...extra});
  /** Every start: what, when, and from where in it. */
  const starts: [name: string, at: number, from: number][] = [], round = (value: number) => Math.round(value * 100) / 100;
  /** What sounds, each asked at every step whether it is over, which it then tells. */
  const running = new Set<() => void>();
  const ctx = {
    state: 'running', sampleRate: RATE, close: async () => {}, resume: vi.fn(async () => {}),
    createGain: () => node({gain: {value: 1}}), createStereoPanner: () => node({pan: {value: 0}}),
    createAnalyser: () => node({fftSize: 0, smoothingTimeConstant: 0}),
    createBuffer: (_channels: number, length: number) => { const data = new Float32Array(length); return {length, duration: length / RATE, getChannelData: () => data}; },
    createBufferSource: () => {
      const source = {...node(), buffer: null as unknown as AudioBuffer, playbackRate: {value: 1}, onended: null as (() => void) | null, stopped: Infinity,
        start(when: number, from = 0) {
          const at = Math.max(when, now);
          if (from < source.buffer.duration) starts.push([NAMES[source.buffer.length]!, round(at), round(from)]);
          const step = () => {
            if (now < Math.min(source.stopped, at + (source.buffer.duration - from) / source.playbackRate.value)) return;
            running.delete(step); source.onended?.();
          };
          running.add(step);
        }, stop(at = now) { source.stopped = Math.min(source.stopped, at); }};
      return source;
    },
  } as unknown as AudioContext;
  Object.defineProperties(ctx, {currentTime: {get: () => now}, destination: {value: node()}});
  /** A media element: told to play at its end it begins again, and it plays on by itself until it is there. One that loads late has no length before it plays. */
  class Stream implements MediaPlaybackAdapter {
    paused = true; playbackRate = 1; loop = false; onended: (() => void) | null = null;
    private readonly length: number; private loaded: boolean; private from = 0; private since = 0;
    constructor(url: string) {
      this.length = parseFloat(url.slice(1)); this.loaded = !url.endsWith('?late');
      running.add(() => { if (!this.paused && this.ended) { this.pause(); this.onended?.(); } });
    }
    get duration() { return this.loaded ? this.length : NaN; }
    get currentTime() { return Math.min(this.length, this.paused ? this.from : this.from + (now - this.since) * this.playbackRate); }
    set currentTime(to: number) { this.from = to; this.since = now; }
    get ended() { return this.currentTime >= this.length; }
    async play() { this.loaded = true; if (this.ended) this.from = 0; this.paused = false; this.since = now; starts.push([NAMES[Math.round(this.length * RATE)]!, round(now), round(this.from)]); }
    pause() { this.from = this.currentTime; this.paused = true; }
    connect() {}
  }
  const run = async (seconds: number) => {
    for (const until = now + seconds; now < until - 1e-9;) {
      now = Math.min(until, now + 0.005);
      for (const step of [...running]) step();
      await vi.advanceTimersByTimeAsync(5);
    }
  };
  /** Let some time pass over a command, which may wait for it. */
  const passing = async (seconds: number, command: Promise<unknown>) => { await run(seconds); await command; };
  return {ctx, starts, run, passing, time: () => now, stream: (url: string) => new Stream(url)};
}

type Kind = 'buffer' | 'media';
/** Where the Session is, to a tenth, 0.56 seconds after Play: a clip is started a lead-in ahead, and by a stream that sounds alone the timeline goes at once. */
const PLAYED = {buffer: 0.5, media: 0.6};
class Player extends AudioPlayerElement {
  static streams: (url: string) => MediaPlaybackAdapter;
  protected override createPlayer(source: AudioClip | undefined, options: AudioPlayerOptions): AudioPlayer {
    return super.createPlayer(source, {...options, mediaAdapterFactory: (_, url) => Player.streams(url)});
  }
}
customElements.define('ends-player', Player);

/** An `<audio-player>` with a clip or a queue, and what it tells. */
async function mounted(source: {kind: Kind; clip?: AudioClip} | Pick<AudioPlaylistOptions, 'loadEntry'> & {entries: AudioPlaylistEntry[]}) {
  const made = context(), element = document.createElement('ends-player') as Player, errors: string[] = [], ends: string[] = [];
  Player.streams = made.stream;
  element.addEventListener('webaudio:error', event => errors.push((event as CustomEvent<Error>).detail.message));
  element.addEventListener('webaudio:end', () => ends.push('over'));
  element.audioContext = made.ctx;
  const queue = 'entries' in source ? createAudioPlaylist({audioContext: made.ctx, mediaAdapterFactory: (_, url) => made.stream(url), ...source}) : undefined;
  queue?.on('trackend', ({id}) => ends.push(id));
  if ('kind' in source) { element.setAttribute('engine', source.kind); element.clip = source.clip ?? (source.kind === 'media' ? streamed(1.2) : clip(1.2)); }
  document.body.append(element);
  if (queue) element.setTransport(queue);
  releases.push(() => { element.remove(); queue?.dispose(); });
  await vi.advanceTimersByTimeAsync(1);
  const session = element.sessionTransport!;
  /** Another member of its Session, which goes on for a minute. */
  const beside = () => session.register({play: () => {}, pause: () => {}, stop: () => {}, seek: () => {}, position: 0},
    {axis: 'other-seconds', durationSeconds: 60, endPolicy: 'position', attachScheduling: () => ({active: true, release: () => {}}) as never});
  /** Press Play and let some time pass, in which a stream waits for its moment as well. */
  const play = (seconds: number) => made.passing(seconds, element.play());
  return {...made, element, session, errors, ends, queue: queue!, beside, play, state: () => [session.snapshot.paused, session.snapshot.ended, Math.round(session.position * 10) / 10]};
}
const list = (): AudioPlaylistEntry[] => [{id: 'a', clip: clip(1.2)}, {id: 'b', clip: clip(1)}];

describe('an <audio-player> whose clip has nothing left to play', () => {
  it.each<Kind>(['buffer', 'media'])('begins it anew at Play when a seek has put it at its end, %s', async (kind) => {
    const f = await mounted({kind});
    await f.play(0.56);
    f.element.pause(); f.element.seek(f.element.duration); await f.run(0.1);
    expect(f.state()).toEqual([true, false, 1.2]);
    f.starts.length = 0;
    await f.play(0.56);
    expect(f.starts).toEqual([['a', expect.closeTo(0.72, 1), 0]]);
    expect([f.state(), f.errors, f.ends]).toEqual([[false, false, PLAYED[kind]], [], []]);
    await f.run(1);
    expect([f.starts.length, f.state(), f.ends]).toEqual([1, [true, true, 1.2], ['over']]);
  });

  it.each<Kind>(['buffer', 'media'])('ends where a seek takes it there while it plays, and is not heard again until the next Play, %s', async (kind) => {
    const f = await mounted({kind});
    await f.play(0.56);
    f.element.seek(f.element.duration); await f.run(0.5);
    expect([f.starts.length, f.state(), f.ends, f.errors]).toEqual([1, [true, true, 1.2], ['over'], []]);
    await f.play(0.56);
    expect([f.starts.length, f.starts[1]![2], f.state()]).toEqual([2, 0, [false, false, PLAYED[kind]]]);
  });

  it.each<Kind>(['buffer', 'media'])('is silent beside a member that goes on, whatever the Session is told, until that is before its end again, %s', async (kind) => {
    const f = await mounted({kind});
    f.beside();
    await f.play(2.06);
    await f.session.pause(); await f.run(0.1);
    await f.passing(0.5, f.session.play());
    await f.passing(0.2, f.session.setRate(1.5)); await f.passing(0.5, f.session.seek(8));
    expect([f.starts, f.errors]).toEqual([[['a', expect.closeTo(0.06, 1), 0]], []]);
    expect(f.state()).toEqual([false, false, 8.7]);
    await f.passing(0.2, f.session.seek(0.5));
    expect(f.starts.slice(1)).toEqual([['a', expect.any(Number), expect.closeTo(0.5, 2)]]);
  });
});

describe('an <audio-player> whose stream has not said how long it is', () => {
  it('plays from the place that was chosen before the first Play', async () => {
    const f = await mounted({kind: 'media', clip: unknown(1.2)});
    expect(f.element.duration).toBe(0);
    f.element.seek(0.6); await f.run(0.05);
    await f.play(0.36);
    expect([f.starts, f.element.duration, f.state()]).toEqual([[['a', expect.closeTo(0.05, 1), 0.6]], 1.2, [false, false, 1]]);
    await f.run(0.8);
    expect([f.state(), f.ends, f.errors]).toEqual([[true, true, 1.2], ['over'], []]);
  });
});

describe('an <audio-player> with a queue that stands at the end of an entry', () => {
  it('goes on with the next entry at Play, from its beginning', async () => {
    const f = await mounted({entries: list()});
    await f.play(0.56);
    f.element.pause(); f.element.seek(f.element.duration); await f.run(0.1);
    f.starts.length = 0;
    await f.play(0.56);
    // What was started for the first origin is started again at the one that the entry got.
    expect(f.starts.map(([name, , from]) => [name, from]).at(-1)).toEqual(['b', 0]);
    expect(f.starts.every(([name]) => name === 'b')).toBe(true);
    expect([f.queue.index, f.ends, f.errors, f.state()]).toEqual([1, ['a'], [], [false, false, 0.5]]);
  });

  it('goes on with it as well when a seek takes it there while it plays', async () => {
    const f = await mounted({entries: list()});
    await f.play(0.56);
    f.starts.length = 0;
    f.element.seek(f.element.duration); await f.run(0.7);
    expect(f.starts.at(-1)![0]).toBe('b');
    expect(f.starts.some(([name]) => name === 'a')).toBe(false);
    expect([f.queue.index, f.ends, f.errors, f.session.snapshot.paused]).toEqual([1, ['a'], [], false]);
    expect(Math.abs(f.session.position - f.queue.seconds)).toBeLessThan(0.03);
  });

  it('starts the Session with an entry that was chosen at rest once that has loaded, and gives it the length of it', async () => {
    const f = await mounted({entries: [{id: 'a', clip: clip(1.2)}, {id: 'b', src: '/b.wav'}],
      loadEntry: () => new Promise(resolve => { setTimeout(() => resolve(clip(1)), 400); })}), told: (number | null)[] = [];
    await f.queue.select('b');
    f.session.subscribe(({snapshot}) => { told.push(snapshot.durationSeconds); });
    await f.play(0.96);
    expect([f.element.duration, f.session.snapshot.durationSeconds, told.at(-1), f.state()]).toEqual([1, 1, 1, [false, false, 0.5]]);
    expect([f.starts, Math.abs(f.session.position - f.queue.seconds) < 0.005]).toEqual([[['b', expect.any(Number), 0]], true]);
  });

  it('begins the last one anew at Play, once', async () => {
    const f = await mounted({entries: list()});
    await f.queue.select('b');
    await f.play(0.56);
    f.element.pause(); f.element.seek(f.element.duration); await f.run(0.1);
    f.starts.length = 0;
    await f.play(0.56);
    expect([f.starts, f.ends, f.errors, f.state()]).toEqual([[['b', expect.any(Number), 0]], [], [], [false, false, 0.5]]);
  });

  it('is over where a seek takes the last one there while it plays, which it tells once, and begins that one anew at Play', async () => {
    const f = await mounted({entries: list()});
    await f.queue.select('b');
    await f.play(0.56);
    f.starts.length = 0;
    f.element.seek(f.element.duration); await f.run(0.7);
    // It comes to its end by itself, from a moment before.
    expect(f.starts.every(([name, , from]) => name === 'b' && from >= 0.99)).toBe(true);
    expect([f.ends, f.errors, f.state(), f.queue.ended]).toEqual([['b', 'over'], [], [true, true, 1], true]);
    f.starts.length = 0;
    await f.play(0.56);
    expect([f.starts, f.state()]).toEqual([[['b', expect.any(Number), 0]], [false, false, 0.5]]);
  });

  it.each<Kind>(['buffer', 'media'])('tells its end where the Session goes behind it while it plays, beside a member that goes on, and is not heard for that, %s', async (kind) => {
    for (const go of [
      (f: Awaited<ReturnType<typeof mounted>>) => f.session.seek(1),
      (f: Awaited<ReturnType<typeof mounted>>) => f.session.seek(8),
      async (f: Awaited<ReturnType<typeof mounted>>) => { await f.session.setLoop({startSeconds: 1.2, endSeconds: 1.5}); await f.session.seek(1.3); },
    ]) {
      const f = await mounted({entries: [{id: 'b', clip: kind === 'media' ? streamed(1) : clip(1)}]});
      f.beside();
      await f.play(0.56);
      f.starts.length = 0;
      await f.passing(0.5, go(f));
      expect([f.starts, f.ends, f.errors, f.session.snapshot.paused, f.queue.ended]).toEqual([[], ['b', 'over'], [], false, true]);
      await f.run(1);
      expect([f.starts, f.ends]).toEqual([[], ['b', 'over']]);
    }
  });

  it('is silent beside a member that goes on once the list is over, whatever the Session is told, and tells no further end', async () => {
    const f = await mounted({entries: list()});
    f.beside();
    await f.queue.select('b');
    await f.play(2.06);
    expect([f.ends, f.state()]).toEqual([['b', 'over'], [false, false, 2]]);
    f.starts.length = 0;
    await f.session.pause(); await f.run(0.1);
    await f.passing(0.5, f.session.play());
    await f.passing(0.5, f.session.seek(8));
    expect([f.starts, f.ends, f.errors, f.session.snapshot.paused]).toEqual([[], ['b', 'over'], [], false]);
    // It goes on where a seek takes it back to, and the others with it.
    await f.passing(0.3, f.session.seek(0.4));
    expect(f.starts).toEqual([['b', expect.any(Number), 0.4]]);
    expect(f.state()).toEqual([false, false, 0.6]);
  });

  it('goes on with the others where the Session is taken back to its very start once the list is over', async () => {
    const f = await mounted({entries: [{id: 'b', clip: clip(1)}]});
    f.beside();
    await f.play(1.56);
    expect([f.ends, f.starts.length]).toEqual([['b', 'over'], 1]);
    await f.passing(0.3, f.session.seek(0));
    expect(f.starts.slice(1)).toEqual([['b', expect.any(Number), 0]]);
    expect([f.element.playing, f.state()]).toEqual([true, [false, false, 0.2]]);
  });

  it('has something to play again once an entry is added to a list that is over', async () => {
    const f = await mounted({entries: list()});
    f.beside();
    await f.queue.select('b');
    await f.play(2.06);
    await f.session.pause();
    f.queue.setEntries([...f.queue.entries, {id: 'c', clip: clip(0.8)}]);
    f.starts.length = 0;
    await f.play(1.56);
    expect([...new Set(f.starts.map(([name, , from]) => `${name} from ${from}`))]).toEqual(['b from 0', 'c from 0']);
    expect([f.queue.index, f.ends, f.errors, f.session.snapshot.paused]).toEqual([2, ['b', 'over', 'b'], [], false]);
  });
});

describe('a mix that follows a Session', () => {
  it('is not started again behind its end beside a longer member, and tells an end where a seek takes it there while it plays', async () => {
    const f = context(), session = new SessionTransport(f.time), mixer = new AudioMixer({audioContext: f.ctx}), errors: string[] = [], ends: string[] = [];
    mixer.add({id: 'a', clip: clip(1.2)}); mixer.add({id: 'b', clip: clip(1)});
    mixer.on('memberEnd', ({id}) => ends.push(id)); mixer.on('end', () => ends.push('over'));
    releases.push(() => { session.dispose(); mixer.dispose(); });
    session.subscribe(event => { if (event.type === 'participant-error') errors.push(String(event.error)); });
    // As <audio-mixer> joins it.
    session.register({play: () => mixer.play(), pause: () => mixer.pause(), stop: () => mixer.stop(), seek: to => mixer.seek(to),
      get position() { return mixer.seconds; }, get running() { return mixer.playing; }}, {axis: 'mix-seconds', durationSeconds: () => mixer.duration, endPolicy: 'position'});
    session.register({play: () => {}, pause: () => {}, stop: () => {}, seek: () => {}, position: 0},
      {axis: 'other-seconds', durationSeconds: 60, endPolicy: 'position', attachScheduling: () => ({active: true, release: () => {}}) as never});
    await f.passing(2, session.play());
    f.starts.length = 0;
    await f.passing(0.1, session.pause()); await f.passing(0.6, session.play()); await f.passing(0.6, session.seek(5));
    expect([f.starts, mixer.playing, session.snapshot.paused, errors]).toEqual([[], false, false, []]);
    expect(ends.splice(0)).toEqual(['b', 'a', 'over']);
    await f.passing(0.2, session.seek(0.5));
    expect(f.starts.splice(0).map(([name]) => name).sort()).toEqual(['a', 'b']);
    await f.passing(0.2, session.seek(5));
    expect([f.starts, mixer.playing, mixer.seconds, ends.splice(0).sort()]).toEqual([[], false, 1.2, ['a', 'b', 'over']]);
    await f.passing(0.2, session.seek(6));
    expect([f.starts, ends, session.snapshot.paused, errors]).toEqual([[], [], false, []]);
  });
});
