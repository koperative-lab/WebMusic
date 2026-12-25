import {afterEach, describe, expect, it, vi} from 'vitest';
import {createOfflineModuleEnvironment, AudioMessageClock, parseMessage} from '@webmusic/kernel/module';
import {SessionControl} from '@webmusic/kernel/message';
import {SessionTransport} from '@webmusic/kernel/session';
import {createAudioClip} from '../../src/core';
import {AudioClipPlayer} from '../../src/play/headless/player';
import {AudioPlayer} from '../../src/play/headless/audio-player';

function fixture(duration = 8) {
  let now = 0;
  let state = 'running';
  const context = {} as AudioContext;
  const node = () => ({context, connect: vi.fn(), disconnect: vi.fn()});
  const sources: Array<ReturnType<typeof source>> = [];
  const source = () => { const made = {...node(), buffer: null, playbackRate: {value: 1},
    loop: false, loopStart: 0, loopEnd: 0, onended: null as (() => void) | null, stoppedAt: Infinity,
    start: vi.fn((_when: number, _offset: number, _duration?: number) => {}), stop: vi.fn(() => { made.stoppedAt = now; })}; return made; };
  Object.assign(context, {
    sampleRate: 1000, destination: node(),
    createGain: () => ({...node(), gain: {value: 1}}),
    createStereoPanner: () => ({...node(), pan: {value: 0}}),
    createAnalyser: () => ({...node(), fftSize: 2048, smoothingTimeConstant: 0.8}),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: () => { const created = source(); sources.push(created); return created; },
    resume: vi.fn(async () => { state = 'running'; }), close: vi.fn(async () => { state = 'closed'; }),
  });
  Object.defineProperties(context, {currentTime: {get: () => now}, state: {get: () => state}});
  const clip = createAudioClip({sampleRate: 1000, channelData: [new Float32Array(duration * 1000)]});
  const player = new AudioClipPlayer(clip, {audioContext: context});
  const session = new SessionTransport(() => now, {leadInSeconds: 0.1});
  const commands = {play: vi.fn(() => player.play()), pause: vi.fn(() => player.pause()), stop: vi.fn(() => player.stop()),
    seek: vi.fn((position: number) => player.seek(position)), setRate: vi.fn((rate: number) => player.setRate(rate)),
    get position() { return player.seconds; }, get running() { return player.playing; }};
  const attach = (mapping: {offsetSeconds?: number; positionScale?: number} = {}) => session.register(commands, {
    axis: 'clip-seconds', identity: player, durationSeconds: () => duration, endPolicy: 'position',
    prepare: () => player.preload(), activate: () => player.activateScheduling(),
    attachScheduling: binding => player.attachScheduling(binding), ...mapping,
  });
  cleanups.push(() => player.dispose(), () => session.dispose());
  return {context, sources, clip, player, session, commands, attach,
    time: (value: number) => { now = value; }, suspend: () => { state = 'suspended'; }};
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.useRealTimers();
});

describe('Audio shared Session scheduling', () => {
  it('publishes an already playing anchor and the release of its clip attachment', async () => {
    const f = fixture();
    const facade = new AudioPlayer(f.clip, {audioContext: f.context});
    cleanups.push(() => facade.dispose());
    await facade.preload();
    await f.session.play();
    const states: boolean[] = [];
    facade.on('statechange', state => states.push(state.playing));
    const lease = facade.attachScheduling(f.session.scheduling);
    expect(facade.playing).toBe(true);
    expect(states).toEqual([true]);
    await f.session.seek(2);
    await f.session.setRate(1.25);
    expect(states).toEqual([true]);
    lease.release();
    lease.release();
    expect(facade.playing).toBe(false);
    expect(states).toEqual([true, false]);
  });

  it('begins on the line a start or a seek is for, though that is nearer than the lead-in', async () => {
    const f = fixture();
    f.attach();
    await f.session.play();
    f.time(2);
    // A stop and a start on a bar are told a hair before it.
    void f.session.stop();
    await f.session.play(2.03);
    expect(f.sources.at(-1)!.start).toHaveBeenCalledWith(2.03, 0);
    f.time(4);
    await f.session.seek(1.5, 4.03);
    expect(f.sources.at(-1)!.start).toHaveBeenCalledWith(4.03, 1.5);
  });

  it('prepares without resuming, activates before choosing the origin, and never runs legacy follower commands', async () => {
    const f = fixture();
    f.suspend();
    f.attach({offsetSeconds: 1, positionScale: 2});
    await f.session.preload();
    expect(f.context.resume).not.toHaveBeenCalled();
    expect(f.sources).toHaveLength(0);
    vi.mocked(f.context.resume).mockImplementation(async () => { f.time(3); });
    await f.session.play();
    expect(f.context.resume).toHaveBeenCalledOnce();
    expect(f.sources[0].start).toHaveBeenCalledWith(3.1, 1);
    expect(f.sources[0].playbackRate.value).toBe(2);
    expect(f.player.clock?.state).toEqual({...f.session.clock.state, originPosition: 1, rate: 2});
    for (const command of [f.commands.play, f.commands.pause, f.commands.stop, f.commands.seek, f.commands.setRate]) expect(command).not.toHaveBeenCalled();
    expect(() => f.player.seek(2)).toThrow('Session owns');
    expect(f.player.beginScratch()).toBeUndefined();
  });

  it('invalidates future sources immediately and re-arms seek/rate under one authority', async () => {
    const f = fixture();
    f.attach();
    await f.session.play();
    const first = f.sources[0];
    f.time(0.02);
    const seek = f.session.seek(2);
    expect(first.stop).toHaveBeenCalledOnce();
    await seek;
    expect(f.sources.at(-1)!.start.mock.calls[0][1]).toBe(2);
    const second = f.sources.at(-1)!;
    await f.session.setRate(1.5);
    expect(second.stop).toHaveBeenCalledOnce();
    expect(f.sources.at(-1)!.playbackRate.value).toBe(1.5);
    await f.session.pause();
    expect(f.player.playing).toBe(false);
    const count = f.sources.length;
    f.time(20);
    expect(f.sources).toHaveLength(count);
    expect(f.player.seconds).toBeCloseTo(2, 8);
  });

  it('lets the clip that sounds go on through a new speed and a new loop', async () => {
    const f = fixture();
    f.attach({offsetSeconds: 1, positionScale: 2});
    await f.session.play();
    const [source] = f.sources;
    f.time(1.1);
    const speed = f.session.setRate(1.5);
    expect(source!.stop).not.toHaveBeenCalled();
    await speed;
    expect(source).toMatchObject({playbackRate: {value: 3}, loop: false});
    f.time(1.6);
    await f.session.setLoop({startSeconds: 0.5, endSeconds: 2.5});
    expect(source).toMatchObject({playbackRate: {value: 3}, loop: true, loopStart: 2, loopEnd: 6});
    f.time(2.1);
    expect(f.player.seconds).toBeCloseTo(2, 8);
    f.time(2.5);
    await f.session.setLoop({startSeconds: 0.5, endSeconds: 3});
    expect(source).toMatchObject({loop: true, loopStart: 2, loopEnd: 7});
    await f.session.setLoop(null);
    expect(source).toMatchObject({loop: false});
    expect(f.player.seconds).toBeCloseTo(3.2, 8);
    expect([f.sources.length, source!.stop.mock.calls.length, f.player.playing]).toEqual([1, 0, true]);
    // It is still the one that a pause silences.
    await f.session.pause();
    expect(source!.stop).toHaveBeenCalledOnce();
  });

  it.each([
    ['is about to turn by the loop it gets', null, {startSeconds: 0.5, endSeconds: 1.02}, 1],
    ['is behind the loop it gets', null, {startSeconds: 0.25, endSeconds: 0.75}, 0.5],
    ['is about to turn by the loop it had', {startSeconds: 0.5, endSeconds: 1.02}, null, 1],
    ['sounds in its part of a wider loop', null, {startSeconds: 0, endSeconds: 9}, 1],
  ])('begins it anew where it %s', async (_, had, gets, position) => {
    const f = fixture();
    f.attach();
    if (had) await f.session.setLoop(had);
    await f.session.play();
    f.time(1.1);
    await f.session.setLoop(gets);
    expect(f.sources).toHaveLength(2);
    expect(f.sources[0]!.stop).toHaveBeenCalledOnce();
    expect(f.sources[1]!.start.mock.calls[0]!.slice(0, 2)).toEqual([1.1, expect.closeTo(position, 8)]);
  });

  it('uses one continuous native source for a mapped loop at non-unit rate', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.attach({offsetSeconds: 0.5, positionScale: 2});
    await f.session.setLoop({startSeconds: 0.5, endSeconds: 2});
    await f.session.setRate(1.5);
    await f.session.play();
    expect(f.sources).toHaveLength(1);
    expect(f.sources[0]).toMatchObject({loop: true, loopStart: 1.5, loopEnd: 4.5});
    expect(f.sources[0].playbackRate.value).toBe(3);
    f.time(10.1);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.sources).toHaveLength(1);
    expect(f.player.seconds).toBeCloseTo(3.5, 7);
    expect(f.player.clock!.positionAt(10.1)).toBeCloseTo(30.5, 7);
    expect(f.player.schedulingMode).toBe('session-native');
  });

  it('brings a short clip back in every pass of a wider loop while it is rendered offline', async () => {
    const f = fixture(1), stops: {at: number; go: () => void}[] = [];
    // The rendered time is the context's own: it stands still at each step the render asked for.
    Object.assign(f.context, {
      suspend: (at: number) => new Promise<void>(go => { stops.push({at, go}); }),
      startRendering: async () => {
        for (const {at, go} of stops) { f.time(at); go(); await Promise.resolve(); await Promise.resolve(); }
        return {};
      },
    });
    const offline = createOfflineModuleEnvironment({sampleRate: 1000, durationSeconds: 5, create: () => f.context as never});
    f.attach();
    await f.session.setLoop({startSeconds: 0, endSeconds: 2});
    await f.session.play();
    await offline.render();
    const starts = f.sources.map(source => source.start.mock.calls[0]!);
    expect(starts).toHaveLength(3);
    [0.1, 2.1, 4.1].forEach((time, pass) => expect(starts[pass]![0]).toBeCloseTo(time, 8));
  });

  /** An offline render of 5 s on the fixture's context, which stands still at each step where the browser can stop it. */
  const offlineRender = (f: ReturnType<typeof fixture>, {stops = true, tickSeconds, onStep}: {stops?: boolean; tickSeconds?: number; onStep?: (at: number) => void} = {}) => {
    const steps: {at: number; go: () => void}[] = [];
    Object.assign(f.context, {length: 5000, ...(stops && {suspend: (at: number) => new Promise<void>(go => { steps.push({at, go}); })}),
      startRendering: async () => {
        for (const {at, go} of steps) { f.time(at); onStep?.(at); go(); await Promise.resolve(); await Promise.resolve(); }
        return {};
      }});
    return createOfflineModuleEnvironment({sampleRate: 1000, durationSeconds: 5, tickSeconds, create: () => f.context as never});
  };

  it.each([['however far apart its ticks are', true], ['also where the browser cannot stop it for a tick, as Firefox', false]] as const)(
    'has every pass of a wider loop in an offline render, %s', async (_, stops) => {
      const f = fixture(1), offline = offlineRender(f, {stops, tickSeconds: 1.5});
      f.attach();
      await f.session.setLoop({startSeconds: 0, endSeconds: 2});
      await f.session.setRate(2);
      await f.session.play();
      await offline.render();
      expect(f.sources.map(source => source.start.mock.calls[0])).toEqual([0.1, 1.1, 2.1, 3.1, 4.1].map(time => [expect.closeTo(time, 8), 0, 1]));
    });

  // A browser looks at every source that waits in every block: thousands of them make a long render slow.
  it('lets no more than a few dozen passes of a long offline render wait at once, unless the browser cannot stop it', async () => {
    const passes = Array.from({length: 164}, (_, pass) => [expect.closeTo(0.1 + pass * 0.03, 8), 0, 0.01]);
    for (const stops of [true, false]) {
      const f = fixture(0.01), waiting = (now: number) => f.sources.filter(source => source.start.mock.calls[0]![0] >= now).length;
      let most = 0;
      const offline = offlineRender(f, {stops, onStep: at => { most = Math.max(most, waiting(at)); }});
      f.attach();
      await f.session.setLoop({startSeconds: 0, endSeconds: 0.03});
      await f.session.play();
      most = waiting(0);
      await offline.render();
      expect(f.sources.map(source => source.start.mock.calls[0])).toEqual(passes);
      if (stops) expect(most).toBeLessThan(100); else expect(most).toBe(164);
    }
  });

  it('never looks less far ahead in an offline render than live, however short the passes are', async () => {
    // Its steps are 0.128 s apart, a render quantum at this rate: longer than 64 passes last.
    const f = fixture(0.001), offline = offlineRender(f, {tickSeconds: 0.13});
    f.attach();
    await f.session.setLoop({startSeconds: 0, endSeconds: 0.0015});
    await f.session.play();
    await offline.render();
    expect(f.sources.map(source => source.start.mock.calls[0]![0])).toEqual(Array.from({length: 3267}, (_, pass) => expect.closeTo(0.1 + pass * 0.0015, 8)));
  });

  it('schedules a clip that starts later in the Session whole, so a browser that cannot stop a render has it', async () => {
    const f = fixture(1);
    Object.assign(f.context, {startRendering: async () => ({})});
    const offline = createOfflineModuleEnvironment({sampleRate: 1000, durationSeconds: 5, create: () => f.context as never});
    f.attach({offsetSeconds: -1});
    await f.session.play();
    await offline.render();
    expect(f.sources.map(source => source.start.mock.calls[0])).toEqual([[expect.closeTo(1.1, 8), 0, 1]]);
  });

  it.each([
    {text: 'rate 2', loop: null, then: {rate: 2, loop: false}}, {text: 'rate 0.5', loop: null, then: {rate: 0.5, loop: false}},
    {text: 'loop 0 1', loop: null, then: {rate: 1, loop: true}}, {text: 'loop 0', loop: {startSeconds: 0, endSeconds: 1}, then: {rate: 1, loop: false}},
  ])('plays on from the same place, without a silence, when the message of a bar says $text', async ({text, loop, then}) => {
    vi.useFakeTimers();
    const f = fixture(), clock = new AudioMessageClock(f.context), control = new SessionControl({id: 'control', session: f.session, clock});
    cleanups.push(() => { control.dispose(); clock.dispose(); });
    f.attach();
    await f.session.setLoop(loop);
    await f.session.play();
    // The bar is a second after the start, and its message comes as far ahead as the clock tells it; no poll falls on it.
    let told = false, when = Infinity;
    for (let step = 0; step * 0.007 < 1.3; step++) {
      f.time(step * 0.007);
      if (!told && step * 0.007 >= 1.05) { told = true; control.inputs.command.receive({...parseMessage(text), time: 1.1}); }
      clock.tick();
      for (let turn = 0; turn < 24; turn++) await Promise.resolve();
      const {playbackRate, loop: loops} = f.sources.at(-1)!;
      if (told && playbackRate.value === then.rate && loops === then.loop) when = Math.min(when, step * 0.007);
    }
    // The recording that sounds goes on; only where its new loop turns in a moment is it started again, at that place.
    const [first, again] = f.sources;
    expect(f.sources).toHaveLength(text === 'loop 0 1' ? 2 : 1);
    expect(first!.stoppedAt).toBe(again ? when : Infinity);
    expect(again?.start.mock.calls[0]).toEqual(again && [when, expect.closeTo(when - 0.1, 9)]);
    expect(f.player.seconds).toBeCloseTo((1.295 - when) * then.rate + (loop ? (when - 0.1) % 1 : when - 0.1) - (again ? 1 : 0), 6);
    // A loop up to the bar is there before it, so that the first jump is the recording's own; the others wait for the bar.
    expect(when < 1.1).toBe(text === 'loop 0 1');
    expect(Math.abs(when - 1.1)).toBeLessThan(0.04);
  });

  it('schedules short clips once per wider loop and leaves the remainder silent', async () => {
    vi.useFakeTimers();
    const f = fixture(1);
    f.attach();
    await f.session.setLoop({startSeconds: 0, endSeconds: 2});
    await f.session.play();
    expect(f.player.schedulingMode).toBe('session-lookahead');
    expect(f.sources[0].start).toHaveBeenCalledWith(0.1, 0, 1);
    f.time(1.92);
    await vi.advanceTimersByTimeAsync(25);
    expect(f.sources).toHaveLength(2);
    expect(f.sources[1].start.mock.calls[0][0]).toBeCloseTo(2.1, 8);
    expect(f.sources[1].start.mock.calls[0].slice(1)).toEqual([0, 1]);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.sources).toHaveLength(2);
    await f.session.pause();
    expect(f.sources.every(source => source.stop.mock.calls.length === 1)).toBe(true);
  });

  it('does not advance scheduling while audio reference time is suspended', async () => {
    vi.useFakeTimers();
    const f = fixture(1);
    f.attach();
    await f.session.setLoop({startSeconds: 0, endSeconds: 2});
    await f.session.play();
    f.suspend();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.sources).toHaveLength(1);
    expect(f.player.seconds).toBe(0);
    f.time(1.92);
    await vi.advanceTimersByTimeAsync(25);
    expect(f.sources).toHaveLength(2);
  });

  it('schedules silence before a negatively mapped clip and between wider loop passes', async () => {
    vi.useFakeTimers();
    const f = fixture(1);
    f.attach({offsetSeconds: -0.5, positionScale: 2});
    await f.session.setLoop({startSeconds: 0, endSeconds: 1});
    await f.session.setRate(1.5);
    await f.session.play();
    expect(f.player.schedulingMode).toBe('session-lookahead');
    expect(f.sources[0].start.mock.calls[0][0]).toBeCloseTo(0.1 + 0.5 / 3, 8);
    expect(f.sources[0].start.mock.calls[0].slice(1)).toEqual([0, 1]);
    expect(f.sources[0].playbackRate.value).toBe(3);
    expect(f.player.seconds).toBe(0);
    f.time(0.6);
    await vi.advanceTimersByTimeAsync(25);
    expect(f.sources).toHaveLength(2);
    expect(f.sources[1].start.mock.calls[0][0]).toBeCloseTo(0.1 + 2.5 / 3, 8);
    expect(f.sources[1].start.mock.calls[0].slice(1)).toEqual([0, 1]);
    await f.session.pause();
    expect(f.sources.every(source => source.stop.mock.calls.length === 1)).toBe(true);
  });

  it('catches up to the shared position if graph preparation crosses an existing future origin', async () => {
    const f = fixture();
    await f.session.play();
    vi.mocked(f.context.createBuffer).mockImplementation((channels, length, sampleRate) => {
      f.time(0.6);
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
        getChannelData: channel => data[channel],
        copyFromChannel: (destination, channel, start = 0) => destination.set(data[channel].subarray(start, start + destination.length)),
        copyToChannel: (source, channel, start = 0) => data[channel].set(source.subarray(0, length - start), start)};
    });
    const lease = f.player.attachScheduling(f.session.scheduling);
    expect(f.sources[0].start.mock.calls[0][0]).toBeCloseTo(0.6, 8);
    expect(f.sources[0].start.mock.calls[0][1]).toBeCloseTo(0.5, 8);
    expect(f.session.clock.state.originTime).toBeCloseTo(0.1, 8);
    lease.release();
  });

  it('detaches a borrowed engine without pausing or changing the Session clock', async () => {
    const f = fixture();
    const lease = f.attach();
    await f.session.play();
    f.time(1);
    const before = f.session.clock.state;
    lease.release();
    await lease.settled;
    expect(f.player.followsSession).toBe(false);
    expect(f.player.playing).toBe(false);
    expect(f.session.clock.state).toEqual(before);
    expect(f.context.close).not.toHaveBeenCalled();
    await f.player.play();
    expect(f.player.playing).toBe(true);
  });

  it('retains the mapped rate consistently in detached readback and subsequent independent playback', async () => {
    const f = fixture();
    const attachment = f.attach({positionScale: 2});
    await f.session.setRate(1.5);
    await f.session.play();
    expect(f.player.playbackRate).toBe(3);
    attachment.release();
    await attachment.settled;
    expect(f.player.followsSession).toBe(false);
    expect(f.player.clock!.rate).toBe(3);
    expect(f.player.playbackRate).toBe(3);
    await f.player.play();
    expect(f.sources.at(-1)!.playbackRate.value).toBe(3);
    expect(f.session.clock.rate).toBe(1.5);
  });

  it('keeps stable AudioPlayer output while source replacement withdraws scheduled audio', async () => {
    const f = fixture();
    const owner = new AudioPlayer(f.clip, {audioContext: f.context});
    cleanups.push(() => owner.dispose());
    await owner.preload();
    const port = owner.outputPort;
    const lease = owner.attachScheduling(f.session.scheduling);
    await f.session.play();
    expect(owner.followsSession).toBe(true);
    owner.setClip(createAudioClip({sampleRate: 1000, channelData: [new Float32Array(2000)]}));
    expect(lease.active).toBe(false);
    expect(owner.outputPort).toBe(port);
    expect(f.session.clock.paused).toBe(false);
  });

  it('declares media scheduling limits and rejects a shared-anchor claim before allocating media', () => {
    const f = fixture();
    const media = new AudioClipPlayer(f.clip, {audioContext: f.context, engine: 'media'});
    cleanups.push(() => media.dispose());
    expect(media.timingCapabilities).toEqual({engine: 'media', sharedSessionClock: false, futureStart: false, nativeLoop: false});
    expect(media.schedulingMode).toBe('approximate-media');
    expect(() => media.attachScheduling(f.session.scheduling)).toThrow('approximate transport coordination');
    expect(f.sources).toHaveLength(0);
  });

  it('releases only a facade-owned borrowed scheduling attachment when replacing or disposing the facade', async () => {
    const f = fixture();
    const facade = new AudioPlayer(undefined, {audioContext: f.context});
    cleanups.push(() => facade.dispose());
    facade.setTransport(f.player);
    await facade.preload();
    const first = facade.attachScheduling(f.session.scheduling);
    await f.session.play();
    const state = f.session.clock.state;
    expect(facade.followsSession).toBe(true);
    facade.setClip(createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]}));
    expect(first.active).toBe(false);
    expect(f.player.followsSession).toBe(false);
    expect(f.player.playing).toBe(false);
    expect(f.session.clock.state).toEqual(state);
    facade.setTransport(f.player);
    const second = facade.attachScheduling(f.session.scheduling);
    facade.dispose();
    expect(second.active).toBe(false);
    expect(f.player.followsSession).toBe(false);
    expect(f.context.close).not.toHaveBeenCalled();
    await f.player.play();
    expect(f.player.playing).toBe(true);
  });

  it('preserves a caller-owned borrowed scheduling attachment when its facade detaches', async () => {
    const f = fixture();
    await f.player.preload();
    const attachment = f.player.attachScheduling(f.session.scheduling);
    const facade = new AudioPlayer(undefined, {audioContext: f.context});
    cleanups.push(() => facade.dispose());
    facade.setTransport(f.player);
    await f.session.play();
    const before = f.session.clock.state;
    facade.setClip(createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]}));
    expect(attachment.active).toBe(true);
    expect(f.player.followsSession).toBe(true);
    expect(f.player.playing).toBe(true);
    expect(f.session.clock.state).toEqual(before);
    attachment.release();
  });

  it('releases a borrowed attachment if its initial notification replaces the facade source', async () => {
    const f = fixture();
    const facade = new AudioPlayer(undefined, {audioContext: f.context});
    cleanups.push(() => facade.dispose());
    facade.setTransport(f.player);
    await facade.preload();
    const replacement = createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]});
    const off = f.player.on('timeupdate', () => facade.setClip(replacement));
    expect(() => facade.attachScheduling(f.session.scheduling)).toThrow('attachment was cancelled');
    expect(facade.clip).toBe(replacement);
    expect(facade.followsSession).toBe(false);
    expect(f.player.followsSession).toBe(false);
    off();
  });

  it('rejects obsolete asynchronous facade activation after source replacement', async () => {
    const f = fixture();
    f.suspend();
    let finish!: () => void;
    vi.mocked(f.context.resume).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const facade = new AudioPlayer(undefined, {audioContext: f.context});
    cleanups.push(() => facade.dispose());
    facade.setTransport(f.player);
    const pending = facade.activateScheduling();
    const replacement = createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]});
    facade.setClip(replacement);
    finish();
    await expect(pending).rejects.toThrow('activation was cancelled');
    expect(facade.clip).toBe(replacement);
    expect(f.sources).toHaveLength(0);
  });
});

describe('the end of a clip in a Session', () => {
  /** Something longer sounds as well, so that the Session outlives the clip. */
  const beside = (f: ReturnType<typeof fixture>, duration = 60) => {
    const other = {running: false, position: 0, play() { this.running = true; }, pause() { this.running = false; }, stop() { this.running = false; }, seek(position: number) { this.position = position; }, setRate() {}};
    Object.defineProperty(other, 'clock', {get: () => f.session.clock});
    f.session.register(other, {axis: 'other-seconds', durationSeconds: duration, endPolicy: 'position'});
  };
  const listen = (f: ReturnType<typeof fixture>) => { const end = vi.fn(); f.player.on('end', end); return end; };
  const pass = async (f: ReturnType<typeof fixture>, to: number) => { f.time(to); await vi.advanceTimersByTimeAsync(300); };

  it('is told once, by the Session when it comes first and by the browser when that does', async () => {
    vi.useFakeTimers();
    const f = fixture(), end = listen(f);
    f.attach();
    await f.session.play();
    const late = f.sources[0]!.onended!;
    // The page was busy: the Session is over before the word of the browser has come.
    await pass(f, 8.2);
    expect(f.session.snapshot).toMatchObject({ended: true, paused: true, position: 8});
    expect([end.mock.calls.length, f.player.playing]).toEqual([1, false]);
    late();
    await f.session.play();
    expect(end).toHaveBeenCalledOnce();
    f.time(16.35);
    f.sources[1]!.onended!();
    expect(end).toHaveBeenCalledTimes(2);
    await pass(f, 16.4);
    expect(f.session.snapshot.ended).toBe(true);
    await f.session.pause();
    expect(end).toHaveBeenCalledTimes(2);
  });

  it('is told once where the browser says it while a new speed or loop is on its way', async () => {
    for (const command of ['rate', 'loop'] as const) {
      const f = fixture(), end = listen(f);
      f.attach();
      beside(f);
      await f.session.play();
      f.time(8.09);
      // Behind another command it has to wait its turn.
      void f.session.setRate(1);
      const done = command === 'rate' ? f.session.setRate(1.5) : f.session.setLoop({startSeconds: 20, endSeconds: 30});
      f.sources[0]!.onended!();
      expect(end).not.toHaveBeenCalled();
      f.time(8.1);
      await done;
      await Promise.resolve();
      expect([command, end.mock.calls.length, f.player.playing, f.sources.length]).toEqual([command, 1, false, 1]);
    }
  });

  it('is told by a command that comes before the browser, on a Session and without one', async () => {
    const f = fixture(), end = listen(f);
    f.attach();
    beside(f);
    await f.session.play();
    f.time(8.11);
    await f.session.pause();
    expect(end).toHaveBeenCalledOnce();
    await f.session.play();
    await f.session.stop();
    expect(end).toHaveBeenCalledOnce();
    const local = fixture(), localEnd = listen(local);
    for (const [index, command] of (['pause', 'stop'] as const).entries()) {
      local.player.stop();
      await local.player.play();
      const started = local.context.currentTime;
      local.time(started + 7.9);
      local.player.pause();
      await local.player.play();
      local.time(started + 8.05);
      local.player[command]();
      await Promise.resolve();
      expect(localEnd).toHaveBeenCalledTimes(index + 1);
    }
  });

  it('is not told again, and nothing is started, by a move, a speed or a resume behind it', async () => {
    const f = fixture(), end = listen(f);
    f.attach();
    beside(f);
    await f.session.play();
    f.time(8.15);
    f.sources[0]!.onended!();
    expect([end.mock.calls.length, f.player.playing]).toEqual([1, false]);
    await f.session.seek(20);
    await f.session.setRate(1.5);
    await f.session.pause();
    await f.session.play();
    expect([f.sources.length, end.mock.calls.length, f.player.playing]).toEqual([1, 1, false]);
    // Before its end it sounds again, and ends again.
    await f.session.seek(6);
    expect([f.sources.length, f.player.playing]).toEqual([2, true]);
    await f.session.seek(30);
    expect([f.sources.length, end.mock.calls.length, f.player.playing]).toEqual([2, 2, false]);
    await f.session.seek(31);
    expect(end).toHaveBeenCalledTimes(2);
  });

  it('comes in a loop that lies behind the clip, and never in one that has a part of it', async () => {
    vi.useFakeTimers();
    const f = fixture(), end = listen(f);
    f.attach();
    beside(f);
    await f.session.setLoop({startSeconds: 10, endSeconds: 12});
    await f.session.play();
    expect([f.sources.length, f.sources[0]!.loop, f.player.playing]).toEqual([1, false, true]);
    f.time(8.15);
    f.sources[0]!.onended!();
    expect([end.mock.calls.length, f.player.playing]).toEqual([1, false]);
    await pass(f, 14);
    expect([f.sources.length, end.mock.calls.length, f.player.playing]).toEqual([1, 1, false]);
    await f.session.setLoop({startSeconds: 7, endSeconds: 9});
    await pass(f, 15);
    expect([end.mock.calls.length, f.player.playing]).toEqual([1, true]);
  });

  it('is no place to start from: with nothing left for anybody the start begins anew, and beside others it is silent', async () => {
    vi.useFakeTimers();
    const f = fixture(), end = listen(f);
    f.attach();
    await f.session.seek(8);
    await f.session.play();
    await pass(f, 0.5);
    expect([f.sources.length, end.mock.calls.length, f.player.playing]).toEqual([1, 0, true]);
    expect(f.session.position).toBeCloseTo(0.45, 1);
    await f.session.pause();
    beside(f);
    await f.session.seek(8);
    await f.session.play();
    await pass(f, 1);
    expect([f.sources.length, end.mock.calls.length, f.player.playing]).toEqual([1, 0, false]);
    expect(f.session.position).toBeGreaterThan(8.3);
  });
});
