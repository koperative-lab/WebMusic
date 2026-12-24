import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SessionTransport} from '@webmusic/kernel/session';
import {BeatGrid, createAudioClip} from '../../src/core';
import {AudioClipPlayer, type AudioClipPlayerOptions, type MediaPlaybackAdapter} from '../../src/play/headless';

const sampleRate = 8000;
const cleanups: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

/** A clip of `seconds` with a beat every half second from 0, and its player on a context whose time the test moves. */
function setup(engine: 'buffer' | 'stretch' | 'media', seconds = 4, options: AudioClipPlayerOptions = {}) {
  let now = 0, creep = 0;
  const param = (value: number) => ({value, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}});
  const node = () => ({gain: param(1), pan: param(0), playbackRate: param(1), connect: vi.fn(), disconnect: vi.fn(),
    buffer: null, loop: false, loopStart: 0, loopEnd: 0, onended: null, start: vi.fn(), stop: vi.fn()});
  const context = Object.assign(new EventTarget(), {
    sampleRate, state: 'running', destination: node(), close: vi.fn(), resume: async () => {},
    createGain: node, createStereoPanner: node, createAnalyser: node, createBufferSource: node,
    createBuffer: (numberOfChannels: number, length: number, rate: number) => ({numberOfChannels, length, sampleRate: rate, duration: length / rate, getChannelData: () => new Float32Array(length)}),
    audioWorklet: {addModule: async () => {}},
  });
  Object.defineProperty(context, 'currentTime', {get: () => now += creep});
  vi.stubGlobal('AudioWorkletNode', class {
    connect = vi.fn(); disconnect = vi.fn();
    port = {close: vi.fn(), onmessage: null as ((message: {data: unknown}) => void) | null,
      postMessage: (data: object) => { if ('samples' in data) this.port.onmessage?.({data: 'ready'}); }};
  });
  /** An element that plays by the same time. */
  const element = (): MediaPlaybackAdapter => {
    let from = 0, since = 0, paused = true, rate = 1;
    const raw = () => paused ? from : from + (now - since) * rate;
    const adapter: MediaPlaybackAdapter = {
      duration: seconds, get paused() { return paused; }, get ended() { return !adapter.loop && raw() >= seconds; },
      get currentTime() { return adapter.loop ? raw() % seconds : Math.min(seconds, raw()); },
      set currentTime(value) { from = value; since = now; },
      get playbackRate() { return rate; }, set playbackRate(value) { from = adapter.currentTime; since = now; rate = value; },
      loop: false, onended: null, connect() {},
      play() { from = adapter.currentTime; since = now; paused = false; },
      pause() { from = adapter.currentTime; paused = true; },
    };
    return adapter;
  };
  const clip = createAudioClip({sampleRate, channelData: [new Float32Array(sampleRate * seconds)], sourceUrl: 'Arabesque%20No.1.mp3', beatGrid: BeatGrid.fromTempo(120, seconds)});
  const player = new AudioClipPlayer(clip, {audioContext: context as unknown as AudioContext, engine, mediaAdapterFactory: element, ...options});
  const beats: number[] = [];
  player.on('beat', ({index}) => beats.push(index));
  cleanups.push(() => player.dispose());
  /** Let time pass as a page does, looked at every 50 ms, and give the beats heard meanwhile. */
  const run = (duration: number) => {
    const from = beats.length, steps = Math.round(duration / 0.05);
    for (let step = 0; step < steps; step++) { now += 0.05; vi.advanceTimersByTime(50); }
    return beats.slice(from);
  };
  return {context, player, beats, run, pass: (duration: number) => { now += duration; }, now: () => now,
    /** Let the page look at a time of its own, on a clock that goes on by `step` at each reading. */
    look: (time: number, step = 0) => { now = time; creep = step; vi.advanceTimersByTime(50); creep = 0; }};
}

describe.each(['buffer', 'stretch', 'media'] as const)('beats of a clip on the %s engine', (engine) => {
  it('come once each, and again in every pass of a loop', async () => {
    const {player, run} = setup(engine, 4, {loop: {start: 0, end: 1}});
    await player.play();
    expect(run(2.7)).toEqual([0, 1, 0, 1, 0, 1]);
  });

  const commands: Record<string, (player: AudioClipPlayer) => unknown> = {
    'a pause': player => { player.pause(); return player.play(); },
    'two pauses': async player => { player.pause(); await player.play(); player.pause(); await player.play(); },
    'a seek inside the beat': player => player.seek(0.21),
    'a seek back to its start': player => player.seek(0),
    'the same loop again': player => player.setLoop({start: 0, end: 1}),
    'a longer loop': player => player.setLoop({start: 0, end: 2}),
    'the end of looping': player => player.setLoop(false),
    'a new rate': player => player.setRate(1.25),
    'a scratch that lets go where it began': async player => { const scratch = player.beginScratch()!; scratch.moveToSeconds(0.21, false); await scratch.end(true); },
  };
  it.each(Object.keys(commands))('do not come again in a later pass after %s', async (name) => {
    const {player, run} = setup(engine, 4, {loop: {start: 0, end: 1}});
    await player.play();
    expect(run(1.2)).toEqual([0, 1, 0]);
    await commands[name]!(player);
    expect(run(0.2)).toEqual([]);
    expect(run(0.3)).toEqual([1]);
  });

  it('come once a pass from a loop no longer than one, also when a pause falls before anybody has seen the pass', async () => {
    const {player, run, pass} = setup(engine, 4, {loop: {start: 0, end: 0.5}});
    await player.play();
    expect(run(1.3)).toEqual([0, 0, 0]);
    player.pause(); await player.play();
    expect(run(0.1)).toEqual([]);
    // The next pass begins between two looks at the clock.
    run(0.05); pass(0.06);
    player.pause(); await player.play();
    expect(run(0.4)).toEqual([0]);
    expect(run(0.5)).toEqual([0]);
  });

  // The times are frames 128 and 48128 of a 48 kHz clock: taken from one another they give a hair less than a second.
  it.each([['at the very moment the page looks', 128 / 48000, 48128 / 48000, 0], ['between two readings of the clock', 0, 1 - 4e-6, 1e-6]])(
    'come once where a loop comes round %s', async (_, start, round, step) => {
      const {player, beats, look, run} = setup(engine, 4, {loop: {start: 0, end: 1}});
      look(start);
      await player.play();
      run(0.95);
      look(round, step);
      run(0.7);
      expect(beats).toEqual([0, 1, 0, 1]);
    });

  it('leave out what a loop brings back of a beat that began before it', async () => {
    const {player, run} = setup(engine, 4, {loop: {start: 0.25, end: 1}});
    player.seek(0.25);
    await player.play();
    expect(run(0.85)).toEqual([0, 1]);
    player.pause(); await player.play();
    expect(run(0.75)).toEqual([1]);
  });

  // The third beat of 61 a minute lies at 3 * (60 / 61) seconds in the grid, a hair before 3 * 60 / 61.
  it.each([['reckoned in another way', 0.5 + 1e-15], ['rounded to a millisecond', 0.5005]])(
    'bring back the one a loop starts at where that start is %s', async (_, start) => {
      const {player, run} = setup(engine, 4, {loop: {start, end: 1.5}});
      await player.play();
      expect(run(3.3)).toEqual([0, 1, 2, 1, 2, 1, 2]);
    });

  it('come again from the start after a stop, and from the end', async () => {
    const {player, run} = setup(engine, 0.5);
    await player.play();
    expect(run(0.2)).toEqual([0]);
    player.stop(); await player.play();
    expect(run(0.2)).toEqual([0]);
    player.pause(); player.seek(0.5); await player.play();
    expect(run(0.2)).toEqual([0]);
  });
});

it.each(['buffer', 'stretch'] as const)('beats wait for a start that is still to come on the %s engine', async (engine) => {
  const {player, run} = setup(engine);
  await player.play(0.5);
  expect(run(0.4)).toEqual([]);
  expect(run(0.3)).toEqual([0]);
});

describe.each(['buffer', 'stretch'] as const)('beats of a clip that follows a Session on the %s engine', (engine) => {
  const join = async (seconds = 4) => {
    const made = setup(engine, seconds), session = new SessionTransport(made.now, {leadInSeconds: 0, driftCheckIntervalMs: 0});
    cleanups.push(() => session.dispose());
    session.register({play() {}, pause() {}, stop() {}, seek() {}, position: 0, running: false}, {
      axis: 'clip-seconds', identity: made.player, durationSeconds: seconds, endPolicy: 'position',
      prepare: () => made.player.preload(), activate: () => made.player.activateScheduling(), attachScheduling: binding => made.player.attachScheduling(binding),
    });
    return {...made, session};
  };

  const commands: Record<string, (session: SessionTransport) => unknown> = {
    'a pause': async session => { await session.pause(); await session.play(); },
    'a seek inside the beat': session => session.seek(0.21),
    'the same loop again': session => session.setLoop({startSeconds: 0, endSeconds: 1}),
    'the end of looping': session => session.setLoop(null),
    'a new rate': session => session.setRate(1.25),
  };
  it.each(Object.keys(commands))('do not come again in a later pass after %s', async (name) => {
    const {session, run} = await join();
    await session.setLoop({startSeconds: 0, endSeconds: 1});
    await session.play();
    expect(run(1.2)).toEqual([0, 1, 0]);
    await commands[name]!(session);
    expect(run(0.2)).toEqual([]);
    expect(run(0.3)).toEqual([1]);
  });

  it('come once a pass from a loop no longer than one, also when a pause falls before anybody has seen the pass', async () => {
    const {session, run, pass} = await join();
    await session.setLoop({startSeconds: 0, endSeconds: 0.5});
    await session.play();
    expect(run(1.35)).toEqual([0, 0, 0]);
    pass(0.2);
    await session.pause(); await session.play();
    expect(run(0.4)).toEqual([0]);
    expect(run(0.5)).toEqual([0]);
  });

  it('come again when the Session has ended and starts over, and not before a start that is still to come', async () => {
    const {session, run} = await join(0.5);
    await session.play();
    expect(run(1)).toEqual([0]);
    expect(session.snapshot.ended).toBe(true);
    await session.play(1.5);
    expect(run(0.4)).toEqual([]);
    expect(run(0.3)).toEqual([0]);
  });

  it('do not come again after a seek inside one without a loop, and do after a stop and from the start again', async () => {
    const {session, run} = await join();
    await session.play();
    expect(run(0.7)).toEqual([0, 1]);
    await session.seek(0.6);
    expect(run(0.3)).toEqual([]);
    await session.seek(0.1);
    expect(run(0.2)).toEqual([0]);
    await session.stop(); await session.play();
    expect(run(0.2)).toEqual([0]);
  });
});
