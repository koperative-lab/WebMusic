import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '../../src/core';
import {AudioMixer, createAudioMixer} from '../../src/play/headless/mixer';
import {AudioClipPlayer, type PlayerLike} from '../../src/play/headless/player';
import {AudioPlayer} from '../../src/play/headless/audio-player';
import {FakeAudioContext} from '../../../../test/web-audio';

// ---------------------------------------------------------------------------
// A fake PlayerLike that records transport calls and the most recent volume.
// The mixer's gain math (mute / solo / per-member × master) routes through
// `setVolume`, so we can verify the scheduling logic with no AudioContext.
// ---------------------------------------------------------------------------

function fakePlayer() {
  const calls: string[] = [];
  let endListener: (() => void) | null = null;
  const player: PlayerLike & {volume: number; calls: string[]; setVolume(value: number): void; fireEnd(): void} = {
    volume: 1,
    calls,
    play() {
      calls.push('play');
    },
    pause() {
      calls.push('pause');
    },
    stop() {
      calls.push('stop');
    },
    seek(seconds: number) {
      calls.push(`seek:${seconds}`);
    },
    setVolume(v: number) {
      this.volume = v;
    },
    on(event: string, listener: (data: unknown) => void) {
      if (event === 'end') endListener = listener as () => void;
      return () => {
        if (event === 'end') endListener = null;
      };
    },
    dispose() {
      calls.push('dispose');
    },
    fireEnd() {
      endListener?.();
    },
  };
  return player;
}

describe('AudioMixer scheduling', () => {
  it('createAudioMixer builds an AudioMixer', () => {
    expect(createAudioMixer()).toBeInstanceOf(AudioMixer);
  });

  it('accepts structural PlayerLike members and tracks ids', () => {
    const mixer = new AudioMixer();
    mixer.add({id: 'drums', player: fakePlayer()});
    mixer.add({id: 'bass', player: fakePlayer()});
    expect(mixer.ids()).toEqual(['drums', 'bass']);
  });

  it('fans transport commands out to every member', () => {
    const drums = fakePlayer();
    const bass = fakePlayer();
    const mixer = new AudioMixer();
    mixer.add({id: 'drums', player: drums});
    mixer.add({id: 'bass', player: bass});

    mixer.pause();
    mixer.stop();
    mixer.seek(12.5);

    expect(drums.calls).toContain('pause');
    expect(drums.calls).toContain('stop');
    expect(drums.calls).toContain('seek:12.5');
    expect(bass.calls).toContain('seek:12.5');
  });

  it('retracts started members when one start fails', async () => {
    const {ctx} = driftingContext();
    let running = false;
    const healthy = {
      ...fakePlayer(),
      get playing() { return running; },
      play() { running = true; },
      pause() { running = false; },
    };
    const broken = {...fakePlayer(), play() { throw new Error('start failed'); }};
    const mixer = new AudioMixer({audioContext: ctx});
    mixer.add({id: 'healthy', player: healthy});
    mixer.add({id: 'broken', player: broken});

    await expect(mixer.play()).rejects.toThrow('start failed');
    expect(healthy.playing).toBe(false);
    expect(mixer.playing).toBe(false);
    mixer.dispose();
  });

  it('retracts a late async start after a sibling rejects', async () => {
    const {ctx} = driftingContext();
    let running = false;
    let finishStart!: () => void;
    const late = {
      ...fakePlayer(),
      get playing() { return running; },
      play() {
        return new Promise<void>((resolve) => {
          finishStart = () => { running = true; resolve(); };
        });
      },
      pause() { running = false; },
    };
    const broken = {...fakePlayer(), play() { throw new Error('start failed'); }};
    const mixer = new AudioMixer({audioContext: ctx});
    mixer.add({id: 'late', player: late});
    mixer.add({id: 'broken', player: broken});

    await expect(mixer.play()).rejects.toThrow('start failed');
    finishStart();
    await vi.waitFor(() => expect(late.playing).toBe(false));
    expect(mixer.playing).toBe(false);
    mixer.dispose();
  });

  it('applies per-member volume scaled by master volume', () => {
    const drums = fakePlayer();
    const mixer = new AudioMixer({masterVolume: 0.5});
    mixer.add({id: 'drums', player: drums, volume: 0.8});
    // applyGains runs on add(): 0.8 × 0.5 = 0.4
    expect(drums.volume).toBeCloseTo(0.4, 6);

    mixer.setMasterVolume(1);
    expect(drums.volume).toBeCloseTo(0.8, 6);

    mixer.setVolume('drums', 0.25);
    expect(drums.volume).toBeCloseTo(0.25, 6);
  });

  it('mute drives a member to zero gain and unmute restores it', () => {
    const drums = fakePlayer();
    const mixer = new AudioMixer();
    mixer.add({id: 'drums', player: drums, volume: 0.9});
    mixer.mute('drums');
    expect(drums.volume).toBe(0);
    mixer.unmute('drums');
    expect(drums.volume).toBeCloseTo(0.9, 6);
  });

  it('solo silences every non-soloed member', () => {
    const drums = fakePlayer();
    const bass = fakePlayer();
    const mixer = new AudioMixer();
    mixer.add({id: 'drums', player: drums, volume: 1});
    mixer.add({id: 'bass', player: bass, volume: 1});

    mixer.solo('drums');
    expect(drums.volume).toBeCloseTo(1, 6);
    expect(bass.volume).toBe(0);

    mixer.solo(null);
    expect(bass.volume).toBeCloseTo(1, 6);
  });

  it('emits memberEnd per member and end once all members finish', () => {
    const drums = fakePlayer();
    const bass = fakePlayer();
    const mixer = new AudioMixer();
    mixer.add({id: 'drums', player: drums});
    mixer.add({id: 'bass', player: bass});

    const memberEnds: string[] = [];
    let ended = 0;
    mixer.on('memberEnd', (d) => memberEnds.push(d.id));
    mixer.on('end', () => (ended += 1));

    drums.fireEnd();
    expect(memberEnds).toEqual(['drums']);
    expect(ended).toBe(0);

    bass.fireEnd();
    expect(memberEnds).toEqual(['drums', 'bass']);
    expect(ended).toBe(1);
  });

  it('does not dispose externally-owned players on remove', () => {
    const drums = fakePlayer();
    const mixer = new AudioMixer();
    mixer.add({id: 'drums', player: drums});
    mixer.remove('drums');
    expect(drums.calls).not.toContain('dispose');
    expect(mixer.ids()).toEqual([]);
  });

  it('readding the same id replaces the previous member', () => {
    const first = fakePlayer();
    const second = fakePlayer();
    const mixer = new AudioMixer();
    mixer.add({id: 'vox', player: first});
    mixer.add({id: 'vox', player: second});
    expect(mixer.ids()).toEqual(['vox']);
  });

  it('keeps an existing member when its replacement has no player or clip', () => {
    const first = fakePlayer();
    const mixer = new AudioMixer();
    const ended: string[] = [];
    mixer.on('memberEnd', ({id}) => ended.push(id));
    mixer.add({id: 'vox', player: first});

    expect(() => mixer.add({id: 'vox'})).toThrow(/needs either a clip or a player/);

    expect(mixer.ids()).toEqual(['vox']);
    first.fireEnd();
    expect(ended).toEqual(['vox']);
    expect(first.calls).not.toContain('dispose');
  });

  it('keeps an existing member when a candidate subscription fails', () => {
    const first = fakePlayer();
    const broken = {...fakePlayer(), on: () => {throw new Error('subscribe failed');}} as PlayerLike;
    const mixer = new AudioMixer();
    mixer.add({id: 'vox', player: first});

    expect(() => mixer.add({id: 'vox', player: broken})).toThrow('subscribe failed');
    expect(mixer.ids()).toEqual(['vox']);
    mixer.pause();
    expect(first.calls).toContain('pause');
  });

  it('keeps the end subscription when the same player is added again', () => {
    const first = fakePlayer();
    const mixer = new AudioMixer();
    const ended: string[] = [];
    mixer.on('memberEnd', ({id}) => ended.push(id));
    mixer.add({id: 'vox', player: first});
    mixer.add({id: 'vox', player: first, volume: 0.5});

    first.fireEnd();
    expect(ended).toEqual(['vox']);
    expect(first.volume).toBe(0.5);
  });

  it('unsubscribes an external player when the member is removed', () => {
    const drums = fakePlayer();
    const mixer = new AudioMixer();
    const memberEnds: string[] = [];
    mixer.on('memberEnd', ({id}) => memberEnds.push(id));
    mixer.add({id: 'drums', player: drums});

    mixer.remove('drums');
    drums.fireEnd();

    expect(memberEnds).toEqual([]);
    expect(drums.calls).not.toContain('dispose');
  });

  it('unsubscribes external players on dispose without disposing them', () => {
    const drums = fakePlayer();
    const mixer = new AudioMixer();
    const memberEnds: string[] = [];
    mixer.on('memberEnd', ({id}) => memberEnds.push(id));
    mixer.add({id: 'drums', player: drums});

    mixer.dispose();
    drums.fireEnd();

    expect(memberEnds).toEqual([]);
    expect(drums.calls).not.toContain('dispose');
  });

  it('counts each member end only once per playback cycle', () => {
    const drums = fakePlayer();
    const bass = fakePlayer();
    const mixer = new AudioMixer();
    mixer.add({id: 'drums', player: drums});
    mixer.add({id: 'bass', player: bass});
    let ended = 0;
    mixer.on('end', () => ended++);

    drums.fireEnd();
    drums.fireEnd();
    expect(ended).toBe(0);
    bass.fireEnd();
    expect(ended).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Stem alignment for schedulable members on a compatible AudioContext:
// hand each one the same future reference time instead of anchoring each at
// a different time during its own start call.
// ---------------------------------------------------------------------------

/** Fake context whose clock advances on every read, exposing per-call anchoring. */
function driftingContext() {
  const node = () => ({connect: vi.fn(), disconnect: vi.fn()});
  const starts: number[] = [];
  const ctx: any = {
    state: 'running',
    currentTime: 0,
    destination: node(),
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    createGain: () => ({...node(), gain: {value: 1}}),
    createStereoPanner: () => ({...node(), pan: {value: 0}}),
    createAnalyser: () => ({...node(), fftSize: 0, smoothingTimeConstant: 0}),
    createBuffer: (channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => ({
      buffer: null,
      playbackRate: {value: 1},
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      onended: null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn((at: number) => starts.push(at)),
      stop: vi.fn(),
    }),
  };
  // Every read advances the clock, the way real per-member start work does.
  // The step stays well inside the mixer's scheduling lead, so what the test
  // measures is whether the members share one anchor — not whether the lead is
  // large enough to absorb an implausibly slow start.
  let now = 0;
  Object.defineProperty(ctx, 'currentTime', {
    get() {
      now += 0.001;
      return now;
    },
  });
  return {ctx: ctx as AudioContext, starts};
}

describe('AudioMixer stem alignment', () => {
  it('aligns a built-in facade with a clip player on play and seek', async () => {
    const {ctx, starts} = driftingContext();
    const clip = createAudioClip({sampleRate: 1_000, channelData: [new Float32Array(4_000)]});
    const facade = new AudioPlayer(clip, {audioContext: ctx});
    const player = new AudioClipPlayer(clip, {audioContext: ctx});
    const mixer = new AudioMixer({audioContext: ctx});
    mixer.add({id: 'facade', player: facade}).add({id: 'clip', player});
    try {
      await mixer.play();
      expect(starts).toHaveLength(2);
      expect(new Set(starts).size).toBe(1);
      starts.length = 0;
      mixer.seek(1);
      await vi.waitFor(() => expect(starts).toHaveLength(2));
      expect(new Set(starts).size).toBe(1);
    } finally {
      mixer.dispose();
      facade.dispose();
      player.dispose();
    }
  });

  it('keeps unscheduled structural player dispatch argument-free', async () => {
    const {ctx} = driftingContext();
    const player = {...fakePlayer(), play: vi.fn()};
    const mixer = new AudioMixer({audioContext: ctx});
    mixer.add({id: 'custom', player});
    try {
      await mixer.play();
      expect(player.play).toHaveBeenCalledExactlyOnceWith();
    } finally { mixer.dispose(); }
  });

  it('starts every member on one shared audio-clock instant', async () => {
    const {ctx, starts} = driftingContext();
    const mixer = new AudioMixer({audioContext: ctx});
    for (const id of ['drums', 'bass', 'vocal']) {
      mixer.add({
        id,
        clip: createAudioClip({sampleRate: 1_000, channelData: [new Float32Array(2_000)]}),
      });
    }

    await mixer.play();

    // Three sources started, all at the SAME `when` — the clock kept moving
    // between the calls, so per-call anchoring would have spread them out.
    expect(starts).toHaveLength(3);
    expect(new Set(starts).size).toBe(1);
  });

  it('re-aligns the members when seeking during playback', async () => {
    const {ctx, starts} = driftingContext();
    const mixer = new AudioMixer({audioContext: ctx});
    for (const id of ['drums', 'bass']) {
      mixer.add({
        id,
        clip: createAudioClip({sampleRate: 1_000, channelData: [new Float32Array(4_000)]}),
      });
    }

    await mixer.play();
    starts.length = 0;
    mixer.seek(1);
    await Promise.resolve();
    await Promise.resolve();

    expect(starts).toHaveLength(2);
    expect(new Set(starts).size).toBe(1);
  });
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((onResolve) => { resolve = onResolve; });
  return {promise, resolve};
}

describe('AudioMixer asynchronous transitions', () => {
  const mixers: AudioMixer[] = [];
  function makeMixer() {
    const {ctx, starts} = driftingContext();
    const mixer = new AudioMixer({audioContext: ctx});
    mixers.push(mixer);
    mixer.add({id: 'a', clip: createAudioClip({sampleRate: 1000, channelData: [new Float32Array(4000)]})});
    return {mixer, ctx, starts};
  }
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const mixer of mixers.splice(0)) mixer.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(['pause', 'stop', 'dispose'] as const)('cancels a pending play when %s arrives during preload', async (operation) => {
    const {mixer, starts} = makeMixer();
    const warming = deferred();
    vi.spyOn(AudioClipPlayer.prototype, 'preload').mockImplementationOnce(() => warming.promise);
    const pending = mixer.play();
    mixer[operation]();
    warming.resolve();
    await pending;
    expect(starts).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['pause', 'stop', 'dispose'] as const)('cancels the restart from seek when %s arrives during preload', async (operation) => {
    const {mixer, starts} = makeMixer();
    await mixer.play();
    const warming = deferred();
    vi.spyOn(AudioClipPlayer.prototype, 'preload').mockImplementationOnce(() => warming.promise);
    mixer.seek(1);
    mixer[operation]();
    warming.resolve();
    await vi.runAllTimersAsync();
    expect(starts).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a start while AudioContext.resume is pending', async () => {
    const {mixer, ctx, starts} = makeMixer();
    const resumed = deferred();
    Object.defineProperty(ctx, 'state', {value: 'suspended'});
    vi.spyOn(ctx, 'resume').mockImplementation(() => resumed.promise);
    const pending = mixer.play();
    mixer.stop();
    resumed.resolve();
    await pending;
    expect(starts).toHaveLength(0);
  });

  it('keeps a newer play after stop while discarding the older pending play', async () => {
    const {mixer, starts} = makeMixer();
    const warming = deferred();
    vi.spyOn(AudioClipPlayer.prototype, 'preload').mockImplementationOnce(() => warming.promise);
    const oldPlay = mixer.play();
    mixer.stop();
    await mixer.play();
    warming.resolve();
    await oldPlay;
    expect(starts).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('does not start a member removed or replaced during preload', async () => {
    const {mixer, starts} = makeMixer();
    const warming = deferred();
    vi.spyOn(AudioClipPlayer.prototype, 'preload').mockImplementationOnce(() => warming.promise);
    const remaining = fakePlayer();
    mixer.add({id: 'b', player: remaining});
    const pending = mixer.play();
    mixer.remove('a');
    const replacement = fakePlayer();
    mixer.add({id: 'a', player: replacement});
    warming.resolve();
    await pending;
    expect(starts).toHaveLength(0);
    expect(remaining.calls).toContain('play');
    expect(replacement.calls).not.toContain('play');
  });

  it.each(['pause', 'stop'] as const)('reapplies %s when a structural player finishes starting late', async (operation) => {
    const {ctx} = driftingContext();
    const started = deferred();
    const entering = deferred();
    let sounding = false;
    const player = fakePlayer();
    player.play = vi.fn(async () => {
      entering.resolve();
      await started.promise;
      sounding = true;
    });
    player.pause = () => { sounding = false; };
    player.stop = () => { sounding = false; };
    const mixer = new AudioMixer({audioContext: ctx});
    mixers.push(mixer);
    mixer.add({id: 'external', player});
    const pending = mixer.play();
    await entering.promise;
    expect(player.play).toHaveBeenCalledTimes(1);
    mixer[operation]();
    started.resolve();
    await pending;
    expect(sounding).toBe(false);
  });

  it('honors a stop called reentrantly by a member load listener', async () => {
    const {ctx, starts} = driftingContext();
    const mixer = new AudioMixer({audioContext: ctx});
    mixers.push(mixer);
    const player = new AudioClipPlayer(createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]}), {audioContext: ctx});
    player.on('load', () => mixer.stop());
    mixer.add({id: 'a', player});
    try {
      await mixer.play();
      expect(starts).toHaveLength(0);
    } finally {
      player.dispose();
    }
  });
});


describe('AudioMixer authoritative mix state and cleanup', () => {
  it('publishes frozen snapshots and notifies all attached readers', () => {
    const mixer = new AudioMixer({masterVolume: 0.5});
    const player = fakePlayer();
    const first = vi.fn();
    const second = vi.fn();
    const off = mixer.on('change', first);
    mixer.on('change', second);
    mixer.add({id: 'a', player, volume: 0.4});
    const before = mixer.snapshot();
    expect(before).toEqual({masterVolume: 0.5, soloId: null, members: [
      {id: 'a', volume: 0.4, muted: false, solo: false, effectiveVolume: 0.2},
    ]});
    expect(Object.isFrozen(before)).toBe(true);
    expect(Object.isFrozen(before.members)).toBe(true);
    expect(Object.isFrozen(before.members[0])).toBe(true);
    mixer.mute('a');
    expect(mixer.snapshot().members[0]?.effectiveVolume).toBe(0);
    expect(before.members[0]?.muted).toBe(false);
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
    off();
    mixer.setMasterVolume(0.8);
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(3);
    mixer.dispose();
  });

  it('keeps other snapshot readers informed when a change listener throws', () => {
    const mixer = new AudioMixer();
    mixer.on('change', () => { throw new Error('presenter failed'); });
    const states: number[] = [];
    mixer.on('change', () => states.push(mixer.snapshot().masterVolume));
    const errors = vi.fn();
    mixer.on('error', errors);
    expect(() => mixer.setMasterVolume(0.4)).not.toThrow();
    expect(states).toEqual([0.4]);
    expect(errors).toHaveBeenCalledTimes(1);
    mixer.dispose();
  });

  it('restores non-muted members when the solo member is removed', () => {
    const mixer = new AudioMixer({masterVolume: 0.5});
    const a = fakePlayer();
    const b = fakePlayer();
    const c = fakePlayer();
    mixer.add({id: 'a', player: a}).add({id: 'b', player: b, volume: 0.4})
      .add({id: 'c', player: c});
    mixer.mute('c');
    mixer.solo('a');
    mixer.remove('a');
    expect(mixer.snapshot().soloId).toBeNull();
    expect(b.volume).toBe(0.2);
    expect(c.volume).toBe(0);
    mixer.dispose();
  });

  it('lets a newer command from a gain callback supersede the old gain pass', () => {
    const mixer = new AudioMixer();
    const a = fakePlayer();
    const b = fakePlayer();
    mixer.add({id: 'a', player: a}).add({id: 'b', player: b});
    const setVolume = a.setVolume;
    let reenter = true;
    a.setVolume = (value) => {
      setVolume.call(a, value);
      if (reenter) { reenter = false; mixer.setMasterVolume(0.25); }
    };
    const observed: number[] = [];
    mixer.on('change', () => observed.push(mixer.snapshot().masterVolume));
    mixer.setMasterVolume(0.5);
    expect(a.volume).toBe(0.25);
    expect(b.volume).toBe(0.25);
    expect(observed).toEqual([0.25]);
    mixer.dispose();
  });

  it('keeps a reentrant replacement and ignores the removed member end callback', () => {
    const mixer = new AudioMixer();
    const replacement = fakePlayer();
    let oldEnd: (() => void) | undefined;
    const first = {...fakePlayer(), on(_event: string, listener: (data: unknown) => void) {
      oldEnd = () => listener(undefined);
      return () => { mixer.add({id: 'a', player: replacement, volume: 0.3}); };
    }};
    mixer.add({id: 'a', player: first});
    mixer.add({id: 'a', player: fakePlayer(), volume: 0.7});
    expect(mixer.snapshot().members[0]?.volume).toBe(0.3);
    const ended = vi.fn();
    mixer.on('memberEnd', ended);
    oldEnd?.();
    expect(ended).not.toHaveBeenCalled();
    replacement.fireEnd();
    expect(ended).toHaveBeenCalledTimes(1);
    mixer.dispose();
  });

  it('finishes removal and gain restoration when unsubscription throws', () => {
    const mixer = new AudioMixer();
    const broken = {...fakePlayer(), on() { return () => { throw new Error('off failed'); }; }};
    const remaining = fakePlayer();
    mixer.add({id: 'a', player: broken}).add({id: 'b', player: remaining});
    mixer.solo('a');
    expect(() => mixer.remove('a')).toThrow('off failed');
    expect(mixer.ids()).toEqual(['b']);
    expect(remaining.volume).toBe(1);
    expect(() => mixer.remove('a')).not.toThrow();
    mixer.dispose();
  });

  it('releases later subscriptions, owned players and context after cleanup errors', () => {
    const {ctx} = driftingContext();
    vi.stubGlobal('AudioContext', function AudioContext() { return ctx; });
    const disposePlayer = vi.spyOn(AudioClipPlayer.prototype, 'dispose').mockImplementation(() => {
      throw new Error('player cleanup failed');
    });
    const nextOff = vi.fn();
    const mixer = new AudioMixer();
    try {
      mixer.add({id: 'broken', player: {...fakePlayer(), on() {
        return () => { throw new Error('off failed'); };
      }}});
      mixer.add({id: 'owned', clip: createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]})});
      mixer.add({id: 'next', player: {...fakePlayer(), on() { return nextOff; }}});
      expect(() => mixer.dispose()).toThrow('off failed');
      expect(nextOff).toHaveBeenCalledTimes(1);
      expect(disposePlayer).toHaveBeenCalledTimes(1);
      expect(ctx.close).toHaveBeenCalledTimes(1);
      expect(mixer.ids()).toEqual([]);
      expect(() => mixer.dispose()).not.toThrow();
      expect(nextOff).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it('lets a nested seek supersede the remaining paused-member writes', () => {
    const mixer = new AudioMixer();
    const a = fakePlayer();
    const b = fakePlayer();
    mixer.add({id: 'a', player: a}).add({id: 'b', player: b});
    let reenter = true;
    a.seek = (seconds) => {
      a.calls.push(`seek:${seconds}`);
      if (reenter) { reenter = false; mixer.seek(2); }
    };
    mixer.seek(1);
    expect(a.calls).toEqual(['seek:1', 'seek:2']);
    expect(b.calls).toEqual(['seek:2']);
    mixer.dispose();
  });

  it.each(['pause', 'stop'] as const)('does not continue %s after a member issues a newer group play', async (operation) => {
    const {ctx} = driftingContext();
    const mixer = new AudioMixer({audioContext: ctx});
    const a = fakePlayer();
    const b = fakePlayer();
    mixer.add({id: 'a', player: a}).add({id: 'b', player: b});
    let newerPlay: Promise<void> | undefined;
    a[operation] = () => { newerPlay = mixer.play(); };
    mixer[operation]();
    await newerPlay;
    expect(b.calls).not.toContain(operation);
    expect(b.calls).toContain('play');
    mixer.dispose();
  });

  it('does not report old completion after a memberEnd listener stops the group', () => {
    const mixer = new AudioMixer();
    const member = fakePlayer();
    mixer.add({id: 'a', player: member});
    mixer.on('memberEnd', () => mixer.stop());
    const ended = vi.fn();
    mixer.on('end', ended);
    member.fireEnd();
    expect(ended).not.toHaveBeenCalled();
    mixer.dispose();
  });
});

describe('AudioMixer naturally ended stem re-entry', () => {
  function statefulPlayer(duration: number) {
    const player = {...fakePlayer(), duration, playing: false};
    player.play = () => { player.playing = true; player.calls.push('play'); };
    player.pause = () => { player.playing = false; player.calls.push('pause'); };
    player.stop = () => { player.playing = false; player.calls.push('stop'); };
    return player;
  }

  it('rejoins an ended short stem on backward seek, preserving independently paused members', async () => {
    const {ctx} = driftingContext();
    const mixer = new AudioMixer({audioContext: ctx});
    const short = statefulPlayer(1);
    const long = statefulPlayer(4);
    const paused = statefulPlayer(4);
    mixer.add({id: 'short', player: short}).add({id: 'long', player: long})
      .add({id: 'paused', player: paused});
    const ended: string[] = [];
    mixer.on('memberEnd', ({id}) => ended.push(id));
    await mixer.play();
    short.playing = false;
    short.fireEnd();
    paused.pause();
    mixer.seek(0.25);
    await Promise.resolve();
    await Promise.resolve();
    expect(short.playing).toBe(true);
    expect(long.playing).toBe(true);
    expect(paused.playing).toBe(false);
    short.playing = false;
    short.fireEnd();
    expect(ended).toEqual(['short', 'short']);
    mixer.dispose();
  });

  it('does not resume an ended stem beyond its end or after the group is paused', async () => {
    const {ctx} = driftingContext();
    const mixer = new AudioMixer({audioContext: ctx});
    const short = statefulPlayer(1);
    const long = statefulPlayer(4);
    mixer.add({id: 'short', player: short}).add({id: 'long', player: long});
    await mixer.play();
    short.playing = false;
    short.fireEnd();
    mixer.seek(2);
    await Promise.resolve();
    await Promise.resolve();
    expect(short.playing).toBe(false);
    mixer.pause();
    mixer.seek(0.25);
    await Promise.resolve();
    expect(short.playing).toBe(false);
    expect(long.playing).toBe(false);
    mixer.dispose();
  });
});

describe('AudioMixer stems that stand at their own end', () => {
  // A one-second and a four-second stem on stand-in sources a test can end.
  function stems() {
    const context = new FakeAudioContext();
    const mixer = new AudioMixer({audioContext: context.native});
    const stem = (id: string, seconds: number) => {
      const clip = createAudioClip({sampleRate: 1000, channelData: [new Float32Array(seconds * 1000)]});
      mixer.add({id, player: new AudioClipPlayer(clip, {audioContext: context.native, engine: 'buffer'})});
      const sources = () => context.nodes.filter((node) => (node.buffer as AudioBuffer | null)?.length === clip.length);
      return {
        starts: () => sources().map((source) => source.start.mock.calls[0]),
        end: () => sources().at(-1)!.onended!(),
      };
    };
    const short = stem('short', 1), long = stem('long', 4);
    const events: string[] = [];
    mixer.on('memberEnd', ({id}) => events.push(id));
    mixer.on('end', () => events.push('all'));
    return {context, mixer, short, long, events};
  }

  it('goes on without a stem that has ended, reports each end once, and starts all over after the last', async () => {
    const {context, mixer, short, long, events} = stems();
    await mixer.play();
    context.currentTime = 1.06;
    short.end();
    context.currentTime = 2.06;
    mixer.pause();
    await mixer.play();
    expect(short.starts()).toHaveLength(1);
    expect(long.starts()[1]![1]).toBeCloseTo(2);
    context.currentTime = 4.12;
    long.end();
    expect(events).toEqual(['short', 'long', 'all']);
    // The mix is over: this start takes every stem back to 0, together.
    await mixer.play();
    expect(short.starts().at(-1)).toEqual([4.18, 0]);
    expect(long.starts().at(-1)).toEqual([4.18, 0]);
    mixer.dispose();
  });

  it('ends when the last stem that sounds is removed, and tells it once', async () => {
    const {context, mixer, short, long, events} = stems();
    await mixer.play();
    context.currentTime = 1.06;
    short.end();
    mixer.remove('long');
    expect(events).toEqual(['short', 'all']);
    // Stopped, as after any other end: the stem that is left starts from 0.
    await mixer.play();
    expect(short.starts().at(-1)![1]).toBe(0);
    short.end();
    expect(events).toEqual(['short', 'all', 'short', 'all']);
    expect(long.starts()).toHaveLength(1);
    mixer.dispose();
  });

  it('ends when the only stem of a start that has more to play is removed before it', async () => {
    const {context, mixer, short, events} = stems();
    await mixer.play();
    context.currentTime = 1.06;
    short.end();
    mixer.pause();
    const started = mixer.play();
    mixer.remove('long');
    expect(events).toEqual(['short']);
    await started;
    expect(short.starts()).toHaveLength(1);
    expect(events).toEqual(['short', 'all']);
    mixer.dispose();
  });

  it.each(['pause', 'stop'] as const)('tells no end for a stem that is removed after a %s, nor for the last one', async (command) => {
    const {context, mixer, short, events} = stems();
    await mixer.play();
    context.currentTime = 1.06;
    short.end();
    mixer[command]();
    mixer.remove('long');
    mixer.remove('short');
    expect(events).toEqual(['short']);
    mixer.dispose();
  });

  it('ends a stem that a seek takes past its end, and brings it back with the next one', async () => {
    const {context, mixer, short, long, events} = stems();
    await mixer.play();
    context.currentTime = 0.56;
    mixer.seek(2);
    await vi.waitFor(() => expect(long.starts()).toHaveLength(2));
    expect(short.starts()).toHaveLength(1);
    expect(events).toEqual(['short']);
    mixer.seek(0.25);
    await vi.waitFor(() => expect(long.starts()).toHaveLength(3));
    expect(short.starts().at(-1)).toEqual(long.starts().at(-1));
    expect(short.starts().at(-1)![1]).toBe(0.25);
    // Paused past the short stem's end, a start plays only what is left of the long one.
    mixer.pause();
    mixer.seek(3);
    await mixer.play();
    expect(short.starts()).toHaveLength(2);
    expect(long.starts().at(-1)![1]).toBe(3);
    expect(events).toEqual(['short', 'short']);
    mixer.seek(9);
    await vi.waitFor(() => expect(events).toEqual(['short', 'short', 'long', 'all']));
    expect(mixer.playing).toBe(false);
    mixer.dispose();
  });
});

describe('AudioMixer starts, waits and ends', () => {
  const cleanups: Array<() => void> = [];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.useRealTimers();
  });

  /** A context whose clock the test moves, and a stream that is heard 0.3 s after it is told and runs dry when the test says so. */
  function stage(state = 'running') {
    const {ctx, starts} = driftingContext();
    const {createBufferSource} = ctx as any, places: number[] = [];
    (ctx as any).createBufferSource = () => {
      const source = createBufferSource(), {start} = source;
      return Object.assign(source, {start: (when: number, place: number, length?: number) => { places.push(place); start(when, place, length); }});
    };
    let now = 0;
    Object.defineProperty(ctx, 'currentTime', {get: () => now});
    Object.defineProperty(ctx, 'state', {get: () => state});
    const data = {ready: deferred()};
    const stream = {
      duration: 30, paused: true, ended: false, playbackRate: 1, loop: false, onended: null, latency: 0.3, waiting: false,
      onerror: null as ((error: unknown) => void) | null,
      from: 0, at: 0, moves: [] as number[], unlock: vi.fn(), prepare: () => data.ready.promise,
      /** How much longer than it says a move takes. */
      late: 0,
      get currentTime() { return this.paused || this.waiting ? this.from : this.from + Math.max(0, now - this.at); },
      set currentTime(value: number) { this.from = value; this.at = this.paused ? now : now + 0.3 + this.late; this.moves.push(value); },
      play: vi.fn(function (this: {paused: boolean; at: number}) { this.paused = false; this.at = now + 0.3; }),
      pause() { this.from = this.currentTime; this.paused = true; }, connect: () => {},
      /** Its data ends where it is, and has come again. */
      dry() { this.from = this.currentTime; this.waiting = true; },
      flow() { this.at = now; this.waiting = false; },
      fail(error: Error) { this.pause(); this.waiting = false; this.onerror?.(error); },
    };
    const mixer = new AudioMixer({audioContext: ctx, mediaAdapterFactory: () => stream});
    cleanups.push(() => mixer.dispose());
    const ends: string[] = [];
    mixer.on('memberEnd', ({id}) => ends.push(id));
    mixer.on('end', () => ends.push('all'));
    return {ctx, starts, places, mixer, stream, ends, data,
      add: (id: string, seconds: number) => mixer.add({id, clip: createAudioClip({sampleRate: 1000, channelData: [new Float32Array(seconds * 1000)]})}),
      addStream: () => mixer.add({id: 'stream', clip: createAudioClip({sampleRate: 1000, length: 0, numberOfChannels: 1, sourceUrl: '/song.mp3'})}),
      run: (value: number) => { state = value ? 'running' : 'suspended'; },
      time: async (value: number, step = 0) => { now = value; await vi.advanceTimersByTimeAsync(step); }};
  }

  it('asks for the context and for every stream inside the call, before it waits for any', async () => {
    const {ctx, mixer, stream, starts, add, addStream, run, data} = stage('suspended');
    add('decoded', 4);
    addStream();
    const allowed = deferred();
    vi.mocked(ctx.resume).mockImplementation(() => allowed.promise.then(() => run(1)));
    const start = mixer.play();
    expect(ctx.resume).toHaveBeenCalled();
    expect(stream.unlock).toHaveBeenCalledOnce();
    expect(mixer.waiting).toBe(true);
    allowed.resolve();
    data.ready.resolve();
    await vi.advanceTimersByTimeAsync(400);
    await start;
    expect(starts).toEqual([0.3]);
    expect(stream.play).toHaveBeenCalledOnce();
    expect(mixer.waiting).toBe(false);
  });

  it('asks for every stream inside the call also where the context runs already', async () => {
    const {ctx, mixer, stream, addStream, data} = stage();
    addStream();
    const start = mixer.play();
    expect([stream.unlock.mock.calls.length, vi.mocked(ctx.resume).mock.calls.length, stream.play.mock.calls.length]).toEqual([1, 0, 0]);
    data.ready.resolve();
    await vi.advanceTimersByTimeAsync(400);
    await start;
    expect(stream.play).toHaveBeenCalledOnce();
  });

  it('waits with every member for a stream that has run out of data, and goes on with it', async () => {
    const {mixer, stream, starts, places, data, ends, add, addStream, time} = stage();
    add('decoded', 30);
    addStream();
    data.ready.resolve();
    void mixer.play();
    await time(0);
    await time(0.3, 400);
    expect(mixer.clock).toBeUndefined();
    await time(5, 50);
    stream.dry();
    await time(5.2, 50);
    expect(mixer.waiting).toBe(true);
    expect(mixer.seconds).toBeCloseTo(4.7);
    await time(9, 1000);
    expect(starts).toEqual([0.3]);
    stream.flow();
    await time(9.1, 50);
    expect(mixer.waiting).toBe(false);
    expect(starts).toEqual([0.3, expect.closeTo(9.16)]);
    expect(places[1]).toBeCloseTo(4.86);
    // It goes on by itself: a start or a move would cost it its data.
    expect([stream.play.mock.calls.length, stream.moves]).toEqual([1, []]);
    expect(ends).toEqual([]);
  });

  it('goes on from one place after a pause, however far a stream was off', async () => {
    const {mixer, stream, starts, places, data, add, addStream, time} = stage();
    add('decoded', 30);
    addStream();
    data.ready.resolve();
    let now = 0;
    for (let round = 0; round < 6; round++) {
      void mixer.play();
      await time(now, 0);
      stream.at += 0.1;
      await time(now += 2, 0);
      mixer.pause();
    }
    // Each time it was heard 0.1 s after the others, which go back to its place.
    expect(starts).toHaveLength(6);
    expect(places.map((place) => +place.toFixed(2))).toEqual([0, 1.6, 3.2, 4.8, 6.4, 8]);
    expect(stream.currentTime).toBeCloseTo(9.6);
    expect(stream.moves).toEqual([]);
  });

  it('schedules the members that keep to the clock before it starts a stream, which can hold up the page', async () => {
    const {mixer, stream, starts, add, addStream, data, time} = stage(), {play} = stream, scheduled: number[][] = [];
    addStream();
    add('decoded', 30);
    data.ready.resolve();
    stream.play = vi.fn(function (this: typeof stream) { scheduled.push([...starts]); play.call(this); });
    void mixer.play();
    await time(0);
    expect(scheduled).toEqual([[0.3]]);
  });

  describe('beside a stream that is heard apart from them', () => {
    /** A decoded member and a stream that begins to be heard `ahead` seconds before its time, and time that passes for both. */
    async function apart(ahead: number) {
      const w = stage();
      w.add('decoded', 30);
      w.addStream();
      w.data.ready.resolve();
      let now = 0;
      const pass = async (seconds: number) => { for (const until = now + seconds; now < until - 1e-6;) await w.time(now += 0.05, 50); };
      const start = async () => { void w.mixer.play(); await w.time(now); w.stream.at -= ahead; };
      await start();
      return {...w, pass, start, now: () => now};
    }

    it.each([0.2, -0.15, 0.9])('moves the stream there once, as soon as its offset of %s s can be told, and nobody else', async (ahead) => {
      const {mixer, stream, starts, pass, now} = await apart(ahead);
      await pass(0.6);
      expect(stream.moves).toEqual([]);
      // The place is told by those who keep to the clock.
      expect(mixer.seconds).toBeCloseTo(now() - 0.3);
      await pass(1);
      expect(stream.moves).toHaveLength(1);
      expect(stream.currentTime).toBeCloseTo(now() - 0.3);
      await pass(6);
      expect([stream.moves.length, stream.play.mock.calls.length, starts]).toEqual([1, 1, [0.3]]);
      expect(mixer.seconds).toBeCloseTo(now() - 0.3);
    });

    it('leaves a stream alone that is off by less than can be told, or whose clock moves in steps', async () => {
      const {stream, pass} = await apart(-0.04);
      Object.defineProperty(stream, 'position', {get: () => Math.floor(stream.currentTime / 0.1) * 0.1});
      stream.at -= 0.04;
      await pass(5);
      expect(stream.moves).toEqual([]);
    });

    it('moves it once after each start at most, and earlier from then on when a move is heard late', async () => {
      const {mixer, stream, pass, start, now} = await apart(-0.2);
      stream.late = 0.2;
      await pass(4);
      expect(stream.moves).toHaveLength(1);
      expect(stream.currentTime).toBeCloseTo(now() - 0.3 - 0.2);
      mixer.pause();
      await start();
      const from = mixer.seconds, at = now() + 0.3;
      await pass(4);
      expect(stream.moves).toHaveLength(2);
      expect(stream.currentTime).toBeCloseTo(from + now() - at);
      expect(mixer.seconds).toBeCloseTo(from + now() - at);
    });

    it('does not move it once more when that move has made everybody wait', async () => {
      const {mixer, stream, starts, pass} = await apart(0.9);
      await pass(1.1);
      expect(stream.moves).toHaveLength(1);
      stream.dry();
      await pass(1);
      expect([mixer.waiting, starts.length]).toEqual([true, 1]);
      stream.flow();
      await pass(0.5);
      stream.at -= 0.2;
      await pass(4);
      expect([mixer.waiting, stream.moves.length, starts.length]).toEqual([false, 1, 2]);
      expect(stream.currentTime - mixer.seconds).toBeCloseTo(0.2);
    });

    it('leaves it where its host has put it', async () => {
      const {mixer, stream, pass} = await apart(0);
      await pass(2);
      stream.currentTime = 6;
      await pass(2);
      expect([stream.moves, mixer.seconds]).toEqual([[6], expect.closeTo(stream.currentTime)]);
      mixer.pause();
      const from = stream.currentTime;
      void mixer.play();
      await pass(3);
      // Started there it keeps that distance, and the furthest member tells the place.
      expect([stream.moves.length, stream.currentTime > from + 2.5, mixer.seconds]).toEqual([1, true, expect.closeTo(stream.currentTime)]);
    });

    it('goes to its place at a pause before it is known how far it is off', async () => {
      const {mixer, stream, places, pass, start} = await apart(0.9);
      await pass(0.6);
      mixer.pause();
      expect(stream.currentTime).toBeCloseTo(1.2);
      await start();
      expect(places).toEqual([0, expect.closeTo(1.2)]);
    });
  });

  it('is silent for as long as a stream stands, also where the browser takes it for ready', async () => {
    const {mixer, stream, starts, data, add, addStream, time} = stage();
    add('decoded', 30);
    addStream();
    data.ready.resolve();
    stream.dry();
    void mixer.play();
    await time(0);
    for (let now = 0.3; now < 8; now += 0.05) await time(now, 50);
    expect([starts, mixer.waiting, mixer.seconds]).toEqual([[0.3], true, 0]);
    stream.flow();
    await time(8.2, 50);
    expect([starts.length, mixer.waiting]).toEqual([2, false]);
  });

  it('takes a move, a pause and a start while everybody waits', async () => {
    const {mixer, stream, starts, places, data, add, addStream, time} = stage();
    add('decoded', 30);
    addStream();
    data.ready.resolve();
    void mixer.play();
    await time(0);
    await time(2, 400);
    stream.dry();
    await time(2.2, 50);
    mixer.seek(12);
    stream.flow();
    await time(2.2, 50);
    expect([starts.length, places[1], stream.moves]).toEqual([2, 12, [12]]);
    await time(4.5, 50);
    stream.dry();
    await time(4.7, 50);
    mixer.pause();
    expect([mixer.waiting, mixer.playing]).toEqual([false, false]);
    stream.flow();
    await time(6, 200);
    expect(starts).toHaveLength(2);
    void mixer.play();
    await time(6, 50);
    // Where the stream stood, everybody goes on.
    expect([starts.length, places[2]]).toEqual([3, expect.closeTo(stream.from)]);
  });

  it.each(['removed', 'paused by itself', 'broken off'] as const)('goes on without a stream that is %s while everybody waits', async (how) => {
    const {mixer, stream, starts, places, ends, data, add, addStream, time} = stage();
    const errors: string[] = [];
    mixer.on('error', ({message}) => errors.push(message));
    add('decoded', 5);
    addStream();
    data.ready.resolve();
    void mixer.play();
    await time(0);
    await time(2, 400);
    stream.dry();
    await time(2.2, 50);
    expect(starts).toHaveLength(1);
    if (how === 'removed') mixer.remove('stream');
    else if (how === 'paused by itself') stream.pause();
    else stream.fail(new Error('The audio stream broke off.'));
    await time(2.3, 50);
    expect([starts.length, places[1], mixer.waiting]).toEqual([2, expect.closeTo(1.7), false]);
    expect(errors).toEqual(how === 'broken off' ? ['The audio stream broke off.'] : []);
    await time(6, 50);
    mixer.pause();
    await time(6, 0);
    // One that the host paused has not ended.
    expect(ends).toEqual(how === 'paused by itself' ? ['decoded'] : ['decoded', 'all']);
  });

  it('starts at the time it is given, or as soon as it can', async () => {
    const {mixer, starts, add, time} = stage();
    add('decoded', 4);
    await mixer.play(2);
    mixer.pause();
    await time(3);
    await mixer.play(2);
    expect(starts).toEqual([2, 3.06]);
    expect(mixer.clock?.state.originTime).toBe(3.06);
  });

  it('begins with a play before the time its start was scheduled for, all members together', async () => {
    const {mixer, stream, starts, data, add, addStream, time} = stage();
    add('decoded', 30);
    addStream();
    data.ready.resolve();
    void mixer.play(5);
    await time(1);
    const start = mixer.play();
    await time(1, 50);
    await start;
    expect(starts).toEqual([5, 1.3]);
    expect([stream.play.mock.calls.length, stream.at]).toEqual([1, 1.3]);
    expect(mixer.playing).toBe(true);
  });

  it('tells the ends that a pause finds before the browser does, once', async () => {
    const {mixer, starts, ends, add, time} = stage();
    add('first', 1).add({id: 'second', clip: createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]})});
    await mixer.play();
    await time(2);
    mixer.pause();
    await time(2);
    expect(ends).toEqual(['first', 'second', 'all']);
    // Given in the same turn as the next start, the end belongs to the last one.
    mixer.seek(0);
    await mixer.play();
    await time(4);
    mixer.pause();
    mixer.seek(0);
    await mixer.play();
    expect(ends).toEqual(['first', 'second', 'all', 'first', 'second', 'all']);
    expect(starts).toHaveLength(6);
    await time(4.5);
    mixer.seek(0.1);
    await time(4.5);
    expect(starts).toHaveLength(8);
  });

  it('leaves a member silent whose end lies behind the place, and tells an end again only after a new start', async () => {
    const {mixer, starts, ends, add, time} = stage();
    add('short', 1);
    add('long', 9);
    await mixer.play();
    await time(1.5);
    mixer.pause();
    await mixer.play();
    mixer.seek(2);
    await time(1.6);
    expect(starts).toHaveLength(4);
    expect(ends).toEqual(['short']);
    mixer.seek(0.5);
    await time(1.6);
    expect(starts).toHaveLength(6);
    mixer.seek(3);
    await time(1.6);
    expect(starts).toHaveLength(7);
    expect(ends).toEqual(['short', 'short']);
    mixer.seek(9);
    await time(1.6);
    expect(starts).toHaveLength(7);
    expect(ends).toEqual(['short', 'short', 'long', 'all']);
  });

  it('says nothing about waiting for players that do not tell it', () => {
    const mixer = new AudioMixer();
    mixer.add({id: 'custom', player: fakePlayer()});
    expect(mixer.waiting).toBeUndefined();
    expect(mixer.clock).toBeUndefined();
  });
});
