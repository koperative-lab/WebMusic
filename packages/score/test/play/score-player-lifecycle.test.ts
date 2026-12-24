// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {ScorePlayerElement} from '../../src/play/element/score-player';
import {RackControlElement, defineRackControlElement} from '../../src/play/element/score-rack-control';
import {RackPartElement} from '../../src/play/element/score-rack-part';
import {PlayerController} from '../../src/play/headless/controller';
import {ScorePlayer} from '../../src/play/headless/score-player';
import {Rack} from '../../src/play/headless/rack';
import type {HeadlessSynth} from '../../src/play/headless/audio-contracts';

const source = vi.hoisted(() => ({load: vi.fn()}));
vi.mock('../../src/io/load', () => ({loadScoreFromUrl: source.load}));

customElements.define('score-player-lifecycle', ScorePlayerElement);
customElements.define('score-rack-control', RackControlElement);
customElements.define('score-rack-part', RackPartElement);

const flush = async () => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

function score(duration = Duration.whole()) {
  const builder = new ScoreBuilder();
  const part = builder.addPart({id: PartId('part'), name: 'Part', staves: 1});
  builder.addNote(part, {
    id: builder.newNoteId(), pitch: Pitch.parse('C4'), onsetQuarters: Rational.ZERO,
    duration, voice: VoiceId('voice'),
  });
  return builder.build();
}

function audioContext(): AudioContext {
  const param = () => ({value: 1, setValueAtTime() {return this;}, cancelScheduledValues() {return this;}});
  const context = {state: 'running', currentTime: 0, sampleRate: 44100, resume: async () => {}} as unknown as AudioContext;
  const node = () => ({context, gain: param(), connect() {}, disconnect() {}});
  Object.assign(context, {
    destination: node(), createGain: node,
    createStereoPanner: () => ({...node(), pan: param()}),
  });
  return context;
}

function synth(): HeadlessSynth {
  return {connect() {}, disconnect() {}, noteOn() {}, noteOff() {}};
}

function element(): ScorePlayerElement {
  return document.createElement('score-player-lifecycle') as ScorePlayerElement;
}

afterEach(() => {
  document.body.replaceChildren();
  source.load.mockReset();
  vi.restoreAllMocks();
});

describe('score-player lifecycle with real transport owners', () => {
  it('reflects caller preparation while retaining mounted playback and authored children', async () => {
    const host = element();
    const music = score();
    const authored = document.createElement('span');
    host.score = music;
    host.append(authored);
    document.body.append(host);
    await flush();
    await host.seekNominal(0.5);
    const control = host.querySelector('[part~="score-player-play"]');
    expect(control).not.toBeNull();
    const chrome = host.querySelector<HTMLElement>('[data-rack-transport]')!;
    expect(host.loading).toBe(false);
    host.loading = true;
    expect(host.getAttribute('loading')).toBe('true');
    expect(host.loading).toBe(true);
    expect(host.playback.snapshot()).toMatchObject({readiness: 'loading', score: music, nominalSeconds: 0.5});
    expect(chrome.hidden).toBe(true);
    expect(authored.hidden).toBe(false);
    expect(host.querySelector('[data-kind="loading"]')?.getAttribute('aria-busy')).toBe('true');
    host.loading = false;
    expect(host.getAttribute('loading')).toBe('false');
    expect(host.playback.snapshot()).toMatchObject({readiness: 'ready', score: music, nominalSeconds: 0.5});
    expect(chrome.hidden).toBe(false);
    expect(host.querySelector('[part~="score-player-play"]')).toBe(control);
    expect(host.querySelector('[data-kind="loading"]')).toBeNull();
    host.setAttribute('loading', '');
    expect(host.loading).toBe(true);
    for (const value of ['false', '0', 'no', 'off']) {
      host.setAttribute('loading', value);
      expect(host.loading).toBe(false);
      expect(chrome.hidden).toBe(false);
    }
    host.setAttribute('loading', '');
    host.removeAttribute('loading');
    expect(host.loading).toBe(false);
  });

  it('does not clear native pending work when caller preparation ends, or expose early completion', async () => {
    let finish!: (value: ReturnType<typeof score>) => void;
    source.load.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const host = element();
    host.loading = true;
    host.setAttribute('src', 'pending.mid');
    document.body.append(host);
    await vi.waitFor(() => expect(source.load).toHaveBeenCalledOnce());
    const signal = source.load.mock.calls[0]![1].signal as AbortSignal;
    host.loading = false;
    expect(host.loading).toBe(true);
    expect(host.playback.snapshot().readiness).toBe('loading');
    expect(signal.aborted).toBe(false);
    host.loading = true;
    const music = score();
    finish(music);
    await vi.waitFor(() => expect(host.resolvedScore).toBe(music));
    expect(host.loading).toBe(true);
    expect(host.querySelector<HTMLElement>('[data-rack-transport]')?.hidden).toBe(true);
    host.loading = false;
    expect(host.loading).toBe(false);
    expect(host.playback.snapshot().readiness).toBe('ready');
  });

  it('restores a native error and clears detached preparation feedback', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    source.load.mockRejectedValue(new Error('Score unavailable'));
    const host = element();
    host.loading = true;
    host.setAttribute('src', 'failed.mid');
    document.body.append(host);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe('Score unavailable'));
    expect(host.playback.snapshot().readiness).toBe('loading');
    expect(host.querySelector('[role="alert"]')?.closest('[hidden]')).not.toBeNull();
    host.loading = false;
    expect(host.loading).toBe(false);
    expect(host.playback.snapshot().readiness).toBe('error');
    expect(host.querySelector('[role="alert"]')?.closest('[hidden]')).toBeNull();
    host.loading = true;
    host.remove();
    // Cleanup follows the layout-move microtask (DEC-068).
    await Promise.resolve();
    expect(host.playback.snapshot().readiness).toBe('disposed');
    expect(host.querySelector('[data-kind="loading"]')).toBeNull();
  });

  it('upgrades a caller preparation property without shadowing its accessor', async () => {
    const tag = 'score-player-preparing-upgrade';
    const host = document.createElement(tag) as ScorePlayerElement;
    Object.assign(host, {loading: true, score: score()});
    document.body.append(host);
    customElements.define(tag, class extends ScorePlayerElement {});
    await flush();
    expect(Object.hasOwn(host, 'loading')).toBe(false);
    expect(host.getAttribute('loading')).toBe('true');
    expect(host.playback.snapshot().readiness).toBe('loading');
    host.loading = false;
    expect(host.playback.snapshot().readiness).toBe('ready');
  });

  it('preserves authored children while waiting and keeps only the latest pending source status', async () => {
    let finishFirst!: (value: ReturnType<typeof score>) => void;
    let finishSecond!: (value: ReturnType<typeof score>) => void;
    source.load.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve; }));
    const host = element();
    const authored = document.createElement('span');
    host.append(authored);
    document.body.append(host);
    await flush();
    expect(host.querySelector('[data-kind="waiting"]')).not.toBeNull();
    expect(authored.parentElement).toBe(host);
    host.setAttribute('src', 'first.mid');
    expect(host.querySelector('[data-kind="loading"]')?.getAttribute('aria-busy')).toBe('true');
    await vi.waitFor(() => expect(source.load).toHaveBeenCalledOnce());
    const firstSignal = source.load.mock.calls[0]![1].signal as AbortSignal;
    host.setAttribute('src', 'second.mid');
    await vi.waitFor(() => expect(source.load).toHaveBeenCalledTimes(2));
    expect(firstSignal.aborted).toBe(true);
    finishFirst(score());
    await flush();
    expect(host.querySelector('[data-kind="loading"]')).not.toBeNull();
    finishSecond(score());
    await vi.waitFor(() => expect(host.playback.snapshot().readiness).toBe('ready'));
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector('[part~="score-player-play"]')).not.toBeNull();
    expect(authored.parentElement).toBe(host);
    host.remove();
    await Promise.resolve();
    expect(host.querySelector('[data-rack-transport]')).toBeNull();
    expect(authored.parentElement).toBe(host);
  });

  it('shows source failure details and recovers from the error on a fresh score', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
    source.load.mockRejectedValue(new Error('Player source unavailable'));
    const host = element();
    host.setAttribute('src', 'failed.mid');
    document.body.append(host);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe('Player source unavailable'));
    expect(host.playback.snapshot().readiness).toBe('error');
    expect(reported).toHaveBeenCalled();
    host.score = score();
    await flush();
    expect(host.querySelector('[role="alert"], [role="status"]')).toBeNull();
    expect(host.playback.snapshot().readiness).toBe('ready');
  });

  it('removes the loading indicator on disconnect and rejects late completion', async () => {
    let finish!: (value: ReturnType<typeof score>) => void;
    source.load.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const host = element();
    host.setAttribute('src', 'pending.mid');
    document.body.append(host);
    await vi.waitFor(() => expect(source.load).toHaveBeenCalledOnce());
    const signal = source.load.mock.calls[0]![1].signal as AbortSignal;
    host.remove();
    await Promise.resolve();
    expect(signal.aborted).toBe(true);
    expect(host.querySelector('[role="status"]')).toBeNull();
    finish(score());
    await flush();
    expect(host.playback.snapshot().readiness).toBe('disposed');
    expect(host.querySelector('[part~="score-player-play"]')).toBeNull();
  });

  it('keeps a borrowed controller rate across connection, reconnection and attribute initialization', async () => {
    const music = score();
    const player = new ScorePlayer(music);
    const controller = new PlayerController(player, music);
    controller.setRate(1.5);
    const setRate = vi.spyOn(controller, 'setRate');
    const host = element();
    host.controller = controller;
    host.setAttribute('rate', '0.75');
    document.body.append(host);
    await flush();
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(controller.rate).toBe(1.5);
    expect(setRate).not.toHaveBeenCalled();
    host.remove();
    document.body.append(host);
    await flush();
    expect(controller.rate).toBe(1.5);
    expect(setRate).not.toHaveBeenCalled();
    host.setAttribute('rate', '0.5');
    expect(setRate).not.toHaveBeenCalled();
    host.rate = 1.25;
    expect(controller.rate).toBe(1.25);
    expect(setRate).toHaveBeenCalledExactlyOnceWith(1.25);
    host.remove();
    controller.destroy();
    player.dispose();
  });

  it('forwards seconds and fractional seeks to real Rack members and reads the longest timeline', async () => {
    const rack = new Rack({audioContext: audioContext()});
    rack.add({id: 'long', score: score(), sound: synth()});
    rack.add({id: 'short', score: score(Duration.half()), sound: synth()});
    await rack.preload();
    const long = rack.get('long')!.player as ScorePlayer;
    const short = rack.get('short')!.player as ScorePlayer;
    await long.seek(0.25);
    const host = element();
    host.rack = rack;
    document.body.append(host);
    await flush();
    expect(host.currentTime).toBe(0.25);
    expect(host.duration).toBe(2);
    host.seek(1.5);
    expect(long.seconds).toBe(1.5);
    expect(short.seconds).toBe(1);
    expect(host.currentTime).toBe(1.5);
    host.seekFraction(0.25);
    expect(long.seconds).toBe(0.5);
    expect(short.seconds).toBe(0.5);
    expect(host.currentTime).toBe(0.5);
    host.seek(100);
    expect(long.seconds).toBe(2);
    expect(short.seconds).toBe(1);
    host.remove();
    rack.dispose();
  });

  it.each(['with', 'into'])('drives the borrowed Rack of a desk at a tag of the page\'s, written %s the player', async (place) => {
    defineRackControlElement('page-desk');
    const rack = new Rack({audioContext: audioContext()});
    rack.add({id: 'piano', score: score(), sound: synth()});
    await rack.preload();
    const host = element();
    const desk = document.createElement('page-desk') as RackControlElement;
    desk.rack = rack;
    if (place === 'with') host.append(desk);
    document.body.append(host);
    await flush();
    if (place === 'into') { host.append(desk); await flush(); }
    expect(host.duration).toBe(2);
    host.seek(1.5);
    expect((rack.get('piano')!.player as ScorePlayer).seconds).toBe(1.5);
    desk.remove();
    await flush();
    expect(host.duration).toBe(0);
    host.remove();
    rack.dispose();
  });

  describe.each(['score-rack-control', 'page-desk'])('finds the first desk below it at <%s>', (tag) => {
    const racks: Rack[] = [];
    /** A connected desk over a borrowed Rack whose one member lasts as long as `duration`: 2 s for a whole note, 1 s for a half. */
    const desk = async (duration = Duration.whole(), at = tag) => {
      defineRackControlElement('page-desk');
      const rack = new Rack({audioContext: audioContext()});
      racks.push(rack);
      rack.add({id: 'piano', score: score(duration), sound: synth()});
      await rack.preload();
      const made = document.createElement(at) as RackControlElement;
      made.rack = rack;
      document.body.append(made);
      await flush();
      return made;
    };
    const player = async () => {
      const host = element();
      document.body.append(host);
      await flush();
      return host;
    };
    afterEach(() => { for (const rack of racks.splice(0)) rack.dispose(); });

    it('moved into the player from elsewhere in the page', async () => {
      const [host, moved] = [await player(), await desk()];
      host.append(moved);
      await flush();
      expect(host.duration).toBe(2);
      document.body.append(moved);
      await flush();
      expect(host.duration).toBe(0);
    });

    it('inside something else that is moved in', async () => {
      const [host, moved] = [await player(), await desk()];
      const box = document.createElement('div');
      box.append(document.createElement('span'), moved);
      host.append(box);
      await flush();
      expect(host.duration).toBe(2);
      box.remove();
      await flush();
      expect(host.duration).toBe(0);
    });

    it('wrapped by a player that comes later', async () => {
      const wrapped = await desk();
      const host = element();
      wrapped.replaceWith(host);
      host.append(wrapped);
      await flush();
      expect(host.duration).toBe(2);
    });

    it.each([false, true])('left when the first of two is removed (a score assigned at once: %s)', async (assignImmediately) => {
      const [host, first, second] = [await player(), await desk(), await desk(Duration.half())];
      host.append(first, second);
      await flush();
      expect(host.duration).toBe(2);
      first.remove();
      if (assignImmediately) host.score = score(Duration.quarter());
      await flush();
      expect(host.duration).toBe(1);
    });

    it('put before the one it drove', async () => {
      const [host, driven, earlier] = [await player(), await desk(), await desk(Duration.half())];
      host.append(driven);
      await flush();
      expect(host.duration).toBe(2);
      host.prepend(earlier);
      await flush();
      expect(host.duration).toBe(1);
    });

    it('beside a desk at the other tag', async () => {
      const other = tag === 'page-desk' ? 'score-rack-control' : 'page-desk';
      const [host, first, second] = [await player(), await desk(), await desk(Duration.half(), other)];
      host.append(first, second);
      await flush();
      expect(host.duration).toBe(2);
      host.append(first);
      await flush();
      expect(host.duration).toBe(1);
    });
  });

  it.each([false, true])('drops a removed owned desk and resumes a direct score (immediate assignment: %s)', async (assignImmediately) => {
    const host = element();
    host.audioContext = audioContext();
    host.sound = synth();
    if (!assignImmediately) host.score = score();
    const desk = document.createElement('score-rack-control') as RackControlElement;
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.score = score();
    desk.append(part);
    host.append(desk);
    document.body.append(host);
    await flush();
    // The owned desk is a module Rack, not a borrowed Headless Rack (DEC-068).
    expect(desk.rack).toBeUndefined();
    expect(desk.module).toBeDefined();
    desk.remove();
    if (assignImmediately) host.score = score();
    await flush();
    expect(desk.module).toBeUndefined();
    expect(host.duration).toBe(2);
    host.seek(0.5);
    expect(host.currentTime).toBe(0.5);
    await expect(host.play()).resolves.toBeUndefined();
    host.stop();
    host.remove();
  });
});
