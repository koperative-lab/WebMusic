// @vitest-environment jsdom
// Another `engine` for an <audio-player> that plays, judged by what is heard:
// one unbroken piece of the clip, however long the next engine takes, and the
// last one when the next cannot be prepared.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {AudioClip} from '../../src/core';
import {AudioMixerElement, defineAudioMixerElement} from '../../src/play/element/audio-mixer';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioClipPlayer} from '../../src/play/headless/player';
import {AudioPlayer, type AudioPlayerOptions} from '../../src/play/headless/audio-player';
import {AudioPlaylist} from '../../src/play/headless/playlist';
import {gain} from '../../src/play/headless/effects';
import {ListeningContext, clipOf, songOf, type StreamStandIn} from './listening-context';

const loads = vi.hoisted(() => [] as Array<{input: unknown; resolve(clip: AudioClip): void}>);
vi.mock('../../src/io/load', () => {
  const load = vi.fn((input: unknown) => new Promise<AudioClip>((resolve) => { loads.push({input, resolve}); }));
  return {loadClipFromUrl: load, loadClip: load};
});

defineAudioPlayerElement();
defineAudioMixerElement();

let page: ListeningContext;
const settle = () => vi.advanceTimersByTimeAsync(0);
const mount = (attributes: Record<string, string> = {}, parent: Element = document.body) => {
  const element = document.createElement('audio-player') as AudioPlayerElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.audioContext = page.audio;
  parent.append(element);
  return element;
};
/** The engine a player was made with: these tests change between `auto` and `buffer`, which sound alike. */
const engineOf = (element: AudioPlayerElement) => (element.player as unknown as {options: AudioPlayerOptions}).options.engine;
const errorsOf = (element: Element) => {
  const errors: string[] = [];
  element.addEventListener('webaudio:error', (event) => { errors.push((event as CustomEvent<Error>).detail.message); });
  return errors;
};
/** From now on an engine takes `seconds` to prepare, as the stretch engine does for a long clip, or never can; one that plays has been prepared. */
const preparing = (seconds: number, failure?: Error) => {
  const preload = AudioClipPlayer.prototype.preload;
  const prepared = new WeakMap<AudioClipPlayer, Promise<void>>();
  vi.spyOn(AudioClipPlayer.prototype, 'preload').mockImplementation(function (this: AudioClipPlayer) {
    if (this.playing) return preload.call(this);
    const preparation = prepared.get(this) ?? new Promise<void>((resolve, reject) => {
      setTimeout(() => { if (failure) reject(failure); else void preload.call(this).then(resolve, reject); }, seconds * 1_000);
    });
    prepared.set(this, preparation);
    return preparation;
  });
};
/** Play, until it has sounded for a second: a Session starts its members a moment after the command. */
const sound = async (element: {play(): Promise<unknown>}) => { const started = element.play(); await page.pass(1.06); await started; };
const playing = async (seconds = 8, attributes?: Record<string, string>, parent?: Element) => {
  const element = mount(attributes, parent);
  element.clip = clipOf(seconds);
  await sound(element);
  return element;
};

beforeEach(() => {
  vi.useFakeTimers();
  page = new ListeningContext();
});
afterEach(() => {
  document.body.replaceChildren();
  loads.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('another engine for the clip that plays', () => {
  it('takes over without a break, when it has been prepared', async () => {
    const element = await playing(8);
    const {clip} = element, changed = vi.fn(), loaded = vi.fn();
    element.addEventListener('webaudio:playerchange', changed);
    element.addEventListener('webaudio:loaded', loaded);
    preparing(2);
    element.setAttribute('engine', 'buffer');
    await page.pass(1.5);
    expect(engineOf(element)).toBe('auto');
    expect(changed).not.toHaveBeenCalled();
    await page.pass(1.5);
    expect(engineOf(element)).toBe('buffer');
    expect(changed).toHaveBeenCalledOnce();
    expect(loaded).toHaveBeenCalledOnce();
    expect(element.clip).toBe(clip);
    expect(element.playing).toBe(true);
    await page.pass(6);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 8}]);
    expect(element.playing).toBe(false);
  });

  it('takes over only when it is heard, though it runs a while before', async () => {
    const element = await playing(8);
    page.startUpSeconds = .4;
    element.setAttribute('engine', 'buffer');
    await page.pass(.3);
    expect(engineOf(element)).toBe('auto');
    await page.pass(3);
    expect(engineOf(element)).toBe('buffer');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 4.3}]);
  });

  it('takes over in silence too, which never tells whether it is heard', async () => {
    const element = await playing(8, {volume: '0'});
    element.setAttribute('engine', 'buffer');
    expect(engineOf(element)).toBe('auto');
    await page.pass(1);
    expect(engineOf(element)).toBe('buffer');
    element.volume = 1;
    await page.pass(1);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 8, from: 2})]);
  });

  it('takes over from the clip of a URL without loading it again', async () => {
    const element = mount({src: 'song.wav'});
    loads[0]!.resolve(clipOf(8));
    await settle();
    await sound(element);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(3);
    expect(loads).toHaveLength(1);
    expect(engineOf(element)).toBe('buffer');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 4}]);
  });

  it('keeps a URL sounding while its other `format` loads and is prepared', async () => {
    const element = mount({src: 'song'});
    loads[0]!.resolve(clipOf(8));
    await settle();
    await sound(element);
    preparing(1);
    element.setAttribute('format', 'wav');
    await page.pass(1);
    const next = clipOf(8);
    loads[1]!.resolve(next);
    await page.pass(3);
    expect(element.clip).toBe(next);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 5}]);
  });

  it('takes over in a Session it shares, at the place of that Session', async () => {
    const owner = mount();
    owner.clip = clipOf(9);
    const element = mount({}, owner);
    element.clip = clipOf(8);
    await sound(owner);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(3);
    expect(engineOf(element)).toBe('buffer');
    expect(owner.sessionTransport!.participantCount).toBe(2);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 4}, {clip: 9, from: 0, seconds: 4}]);
  });

  it.each([
    {what: 'a seek', give: (element: AudioPlayerElement) => element.seek(5), heard: [{from: 0, seconds: 1.5}, {from: 5, seconds: 3}]},
    {what: 'another speed', give: (element: AudioPlayerElement) => { element.rate = 2; }, heard: [{from: 0, seconds: 1.5}, {from: 1.5, seconds: 3.25}]},
  ])('goes along with $what given meanwhile', async ({give, heard}) => {
    const element = await playing(8);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    give(element);
    await page.pass(6);
    expect(engineOf(element)).toBe('buffer');
    expect(page.heard()).toEqual(heard.map((piece) => ({clip: 8, ...piece})));
  });

  it.each(['pause', 'stop'] as const)('rests where %s() has put it, and sounds from there', async (command) => {
    const element = await playing(8);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    element[command]();
    await page.pass(2);
    expect(engineOf(element)).toBe('buffer');
    const place = command === 'pause' ? 1.5 : 0;
    expect(element.playing).toBe(false);
    expect(element.seconds).toBeCloseTo(place, 1);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 1.5}]);
    await sound(element);
    expect(page.heard()).toEqual([{clip: 8, from: place, seconds: 1}]);
  });

  it('gives the volume and the effect of meanwhile to the engine that sounds and to the next', async () => {
    const element = await playing(8), effect = gain({value: .5});
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    element.volume = .25;
    element.effect = effect;
    for (const engine of ['auto', 'buffer']) {
      expect(engineOf(element)).toBe(engine);
      expect(element.player!.volume).toBe(.25);
      expect(element.player!.insertChain!.instances.map(({recipe}) => recipe)).toEqual([effect]);
      await page.pass(2);
    }
  });

  it('tells the end once, wherever the change comes in the clip, and shortly after it too', async () => {
    for (const before of [.02, .1, .3, -.05, -.2]) {
      const element = await playing(1.5);
      const ends = vi.fn();
      element.addEventListener('webaudio:end', ends);
      await page.pass(.5 - before);
      page.startUpSeconds = .05;
      element.setAttribute('engine', 'buffer');
      await page.pass(1);
      expect(engineOf(element)).toBe('buffer');
      expect(ends).toHaveBeenCalledOnce();
      expect(element.playing).toBe(false);
      expect(page.heard()).toEqual([{clip: 1.5, from: 0, seconds: 1.5}]);
      page.startUpSeconds = 0;
      await element.play();
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 1.5, from: 0})]);
      element.remove();
    }
  });

  it('leaves the last engine sounding when it cannot be prepared, and says so once', async () => {
    const element = await playing(8);
    const errors = errorsOf(element), {player} = element;
    preparing(1, new Error('no worklet'));
    element.setAttribute('engine', 'stretch');
    await page.pass(3);
    expect(element.player).toBe(player);
    expect(errors).toEqual(['no worklet']);
    expect(element.playing).toBe(true);
    await page.pass(5);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 8}]);
    // The next clip asks for the engine again.
    vi.restoreAllMocks();
    element.setAttribute('engine', 'buffer');
    element.clip = clipOf(2);
    await sound(element);
    expect(engineOf(element)).toBe('buffer');
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}]);
  });

  it('leaves the last engine sounding when the next one gives no sound', async () => {
    const element = await playing(12);
    const errors = errorsOf(element), {player} = element;
    page.startUpSeconds = Infinity;
    element.setAttribute('engine', 'buffer');
    await page.pass(8);
    expect(element.player).toBe(player);
    expect(errors).toEqual(['The buffer engine gives no sound.']);
    expect(element.sessionTransport!.participantCount).toBe(1);
    expect(page.heard()).toEqual([{clip: 12, from: 0, seconds: 9}]);
  });

  it('gives way to the engine asked for next, and to the one that plays', async () => {
    const element = await playing(8);
    const {player} = element;
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    element.removeAttribute('engine');
    await page.pass(2);
    expect(element.player).toBe(player);
    element.setAttribute('engine', 'stretch');
    await page.pass(.5);
    element.setAttribute('engine', 'buffer');
    await page.pass(2);
    expect(engineOf(element)).toBe('buffer');
    expect(element.sessionTransport!.participantCount).toBe(1);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 6}]);
  });

  it('gives way to another clip, which has the new engine', async () => {
    const element = await playing(8);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    vi.restoreAllMocks();
    element.clip = clipOf(3);
    await page.pass(1);
    expect(engineOf(element)).toBe('buffer');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 1.5}, expect.objectContaining({clip: 3, from: 0})]);
    expect(element.sessionTransport!.participantCount).toBe(1);
  });

  it.each([
    {what: 'a borrowed queue', give: (element: AudioPlayerElement) => element.setTransport(new AudioPlaylist({audioContext: page.audio, entries: [{id: 'a', clip: clipOf(2)}]}))},
    {what: 'a borrowed player', give: (element: AudioPlayerElement) => { element.player = new AudioPlayer(clipOf(2), {audioContext: page.audio}); }},
    {what: 'no clip', give: (element: AudioPlayerElement) => { element.clip = undefined; }},
    {what: 'its removal', give: (element: AudioPlayerElement) => element.remove()},
  ])('gives way to $what', async ({give}) => {
    const element = await playing(8);
    const disposed = vi.spyOn(AudioPlayer.prototype, 'dispose');
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    give(element);
    await page.pass(2);
    expect(disposed.mock.contexts.some((player) => (player as unknown as {options: AudioPlayerOptions}).options.engine === 'buffer')).toBe(true);
    expect(page.heard().filter(({clip}) => clip === 8)).toEqual([{clip: 8, from: 0, seconds: 1.5}]);
  });

  it.each([0, .5, .99, 1, 1.01, 1.02, 1.05])('waits with a context that its host has stopped, %d s after the change', async (after) => {
    const element = await playing(8);
    preparing(1);
    page.startUpSeconds = .005;
    element.setAttribute('engine', 'buffer');
    await page.pass(after);
    await page.suspend();
    await page.pass(2);
    expect(page.state).toBe('suspended');
    expect(element.playing).toBe(true);
    await page.resume();
    await page.pass(3);
    expect(engineOf(element)).toBe('buffer');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: expect.closeTo(4 + after, 1)}]);
  });

  it('gives up in a context that its host has stopped and then closed, and says so once', async () => {
    const element = await playing(8), last = element.player, errors = errorsOf(element);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.suspend();
    await page.pass(2);
    await page.close();
    await page.pass(.5);
    expect(errors).toEqual(['Module audio context is closed']);
    expect(element.player).toBe(last);
  });

  it('rests in a context that its host has stopped, and does not start that', async () => {
    const element = await playing(8);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.suspend();
    await page.pass(2);
    element.pause();
    await page.pass(1);
    expect(page.state).toBe('suspended');
    expect(engineOf(element)).toBe('buffer');
    expect(element.sessionTransport!.participantCount).toBe(1);
  });

  it('changes at once after the end of the clip', async () => {
    const element = await playing(1.5);
    await page.pass(1);
    expect(element.playing).toBe(false);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    expect(engineOf(element)).toBe('buffer');
    expect(element.sessionTransport!.participantCount).toBe(1);
  });

  it('changes at once while nothing sounds', async () => {
    const element = mount();
    element.clip = clipOf(8);
    element.setAttribute('engine', 'buffer');
    expect(engineOf(element)).toBe('buffer');
    await sound(element);
    element.pause();
    element.removeAttribute('engine');
    expect(engineOf(element)).toBe('auto');
    await sound(element);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 1}, {clip: 8, from: 1, seconds: 1}]);
  });

  it('keeps the clip where there was no borrowed queue to detach', async () => {
    const element = mount(), clip = clipOf(8);
    element.clip = clip;
    element.setTransport(undefined);
    element.setAttribute('engine', 'buffer');
    expect(element.clip).toBe(clip);
  });
});

/** A stream for the media engine: a source of the page that starts late or not at all. */
class StreamPlayer extends AudioPlayerElement {
  static failure?: Error;
  /** What the streams made from now on are like. */
  static made: Partial<Pick<StreamStandIn, 'seekable' | 'dry'>> = {};
  /** The stream that was made last. */
  static stream?: StreamStandIn;
  protected override createPlayer(clip: AudioClip | undefined, options: AudioPlayerOptions): AudioPlayer {
    return super.createPlayer(clip, {...options, mediaAdapterFactory: () => streamOf(clip ?? this.clip!)});
  }
}
customElements.define('stream-player', StreamPlayer);
const streamOf = (clip: AudioClip): StreamStandIn => {
  const stream = page.stream(clip, () => { if (StreamPlayer.failure) throw StreamPlayer.failure; });
  return StreamPlayer.stream = Object.assign(stream, StreamPlayer.made);
};

describe('the media engine for the clip that plays', () => {
  const streaming = async (attributes: Record<string, string> = {}, seconds = 8) => {
    const element = document.createElement('stream-player') as StreamPlayer;
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.audioContext = page.audio;
    document.body.append(element);
    element.clip = songOf(seconds);
    await sound(element);
    return element;
  };
  afterEach(() => { StreamPlayer.failure = undefined; StreamPlayer.made = {}; });

  it.each([0, .3, .6])('takes over without a break once the stream is heard, which takes %d s wherever it is put', async (seconds) => {
    const element = await streaming();
    page.startUpSeconds = seconds;
    page.tailSeconds = .04;
    element.setAttribute('engine', 'media');
    await page.pass(5);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 6}]);
  });

  it.each([.1, .2, .3])('joins the Session in step with it, though a stream is heard only %d s after it was put somewhere', async (seconds) => {
    const element = await streaming(), session = element.sessionTransport!;
    page.startUpSeconds = seconds;
    let apart = NaN;
    session.subscribe(({snapshot}) => { if (snapshot.participantCount === 2 && Number.isNaN(apart)) apart = session.position - StreamPlayer.stream!.currentTime; });
    element.setAttribute('engine', 'media');
    await page.pass(3);
    expect(Math.abs(apart)).toBeLessThan(.03);
  });

  it.each(['1,1.5', '1,1.7', '1,2', '1,4'])('takes over in the loop %s, though the stream halts at its end', async (loop) => {
    const element = await streaming({loop});
    const errors = errorsOf(element);
    page.startUpSeconds = .3;
    page.followed();
    let before: ReturnType<ListeningContext['followed']> = [];
    element.addEventListener('webaudio:playerchange', () => { before = page.followed(); });
    element.setAttribute('engine', 'media');
    await page.pass(10);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(errors.filter((message) => message.includes('media engine'))).toEqual([]);
    expect(before.length).toBeGreaterThan(100);
    expect(before.every(Boolean)).toBe(true);
  });

  it('sounds on through a play(), which starts it again once the browser has stopped it', async () => {
    const element = await streaming({engine: 'media'}, 12);
    page.heard();
    await element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 12, seconds: .5})]);
    StreamPlayer.stream!.pause();
    await page.pass(.02);
    page.heard();
    void element.play();
    await page.pass(.4);
    expect(StreamPlayer.stream!.paused).toBe(false);
    expect(page.heard().at(-1)).toMatchObject({clip: 12});
  });

  it('takes over after a hand has moved the position all the while', async () => {
    const element = await streaming({}, 12);
    const errors = errorsOf(element);
    page.startUpSeconds = .1;
    element.setAttribute('engine', 'media');
    for (let turn = 0; turn < 160; turn += 1) {
      void element.sessionTransport!.seek(1 + turn % 7);
      await page.pass(.05);
    }
    // No place was kept for a second yet.
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    await page.pass(3);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(errors.filter((message) => message.includes('media engine'))).toEqual([]);
  });

  it('takes over after a hand has held the clip, once the stream had joined it', async () => {
    const element = await streaming({}, 20);
    const errors = errorsOf(element);
    page.startUpSeconds = .3;
    element.setAttribute('engine', 'media');
    await page.pass(1.4);
    expect(element.sessionTransport!.participantCount).toBe(2);
    const scratch = element.beginScratch()!;
    await page.pass(.5);
    void scratch.end();
    await page.pass(6);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(errors.filter((message) => message.includes('media engine'))).toEqual([]);
  });

  it('takes over where the clip is though nothing can be heard: a stream may still wait for its data', async () => {
    const element = await streaming({}, 15);
    element.volume = 0;
    StreamPlayer.made = {dry: true};
    element.setAttribute('engine', 'media');
    await page.pass(6);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    StreamPlayer.stream!.dry = false;
    await page.pass(4);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    page.heard();
    element.volume = 1;
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 15, from: expect.closeTo(11, 1), seconds: 1}]);
  });

  it.each([.3, .8])('takes over only when it goes on: a Session may still put a stream in step after %d s', async (after) => {
    const element = await streaming();
    element.setAttribute('engine', 'media');
    await page.pass(after);
    // Moved, and silent for a moment, as by a correction of the Session.
    page.startUpSeconds = .1;
    StreamPlayer.stream!.currentTime = element.sessionTransport!.position + .1;
    await page.pass(.9);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    await page.pass(1);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 1 + after + 1.9}]);
  });

  it.each([
    {clip: 12, after: 0, dry: 1.6},
    {clip: 12, after: .1, dry: 1.6},
    {clip: 12, after: .8, dry: 1.6},
    {clip: 8, after: 0, dry: 4.5},
  ])('takes over only where the $clip s clip is, though the stream has no data after $after s for $dry s', async ({clip, after, dry}) => {
    const element = await streaming({}, clip);
    StreamPlayer.made = {dry: !after};
    element.setAttribute('engine', 'media');
    await page.pass(after);
    if (after) StreamPlayer.stream!.dry = true;
    await page.pass(dry);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    StreamPlayer.stream!.dry = false;
    await page.pass(2);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.heard()).toEqual([{clip, from: 0, seconds: expect.closeTo(1 + after + dry + 2, 1)}]);
  });

  it.each([0, .5, 1, 1.5])('waits with a context that its host has stopped, %d s after the change', async (after) => {
    const element = await streaming(), errors = errorsOf(element);
    element.setAttribute('engine', 'media');
    await page.pass(after);
    await page.suspend();
    await page.pass(9);
    expect(page.state).toBe('suspended');
    await page.resume();
    await page.pass(3);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: expect.closeTo(4 + after, 1)}]);
    expect(errors).toEqual([]);
  });

  it.each([1.5, 4])('takes over at the rate of the Session, %d', async (rate) => {
    const element = await streaming({}, 40);
    void element.sessionTransport!.setRate(rate);
    page.startUpSeconds = .3;
    await page.pass(.5);
    page.followed();
    element.setAttribute('engine', 'media');
    await page.pass(5);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    const places = page.followed().map((moment) => moment!.seconds);
    expect(Math.max(...places.slice(1).map((place, index) => Math.abs(place - places[index]! - rate / 100)))).toBeLessThan(.02);
  });

  it('takes over once the stream can be put where the clip is: its server may send it from the start only', async () => {
    const element = await streaming({}, 12);
    const errors = errorsOf(element);
    StreamPlayer.made = {seekable: false};
    element.setAttribute('engine', 'media');
    await page.pass(2);
    StreamPlayer.stream!.seekable = true;
    await page.pass(4);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.heard()).toEqual([{clip: 12, from: 0, seconds: 7}]);
    expect(errors).toEqual([]);
  });

  it('leaves the last engine sounding when the stream cannot be put where the clip is, and says so once', async () => {
    const element = await streaming({}, 12);
    const errors = errorsOf(element);
    StreamPlayer.made = {seekable: false};
    element.setAttribute('engine', 'media');
    await page.pass(8);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    expect(page.heard()).toEqual([{clip: 12, from: 0, seconds: 9}]);
    expect(errors).toEqual(['The media engine does not play from where the clip is.']);
  });

  it.each([0, .1, .3])('tells the end once, wherever the change comes in the clip: a stream is heard after %d s', async (seconds) => {
    for (const before of [1, .6, .3, .2, .1, .02, -.05, -.2]) {
      const element = await streaming({}, 2);
      const ends = vi.fn();
      element.addEventListener('webaudio:end', ends);
      page.startUpSeconds = 0;
      await page.pass(1 - before);
      page.startUpSeconds = seconds;
      element.setAttribute('engine', 'media');
      await page.pass(3);
      expect(element.player!.timingCapabilities.engine, `${before} s before the end`).toBe('media');
      expect(ends, `${before} s before the end`).toHaveBeenCalledOnce();
      expect(element.playing).toBe(false);
      element.remove();
    }
  });

  it('tells the end once in a Session that goes on after it, though the stream comes to it later', async () => {
    const owner = mount();
    owner.clip = clipOf(9);
    const element = document.createElement('stream-player') as StreamPlayer;
    owner.append(element);
    element.clip = songOf(2);
    const ends = vi.fn();
    element.addEventListener('webaudio:end', ends);
    await sound(owner);
    await page.pass(.3);
    page.startUpSeconds = .1;
    element.setAttribute('engine', 'media');
    await page.pass(3);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(ends).toHaveBeenCalledOnce();
    expect(page.heard()).toContainEqual({clip: 2, from: 0, seconds: 2});
  });

  it.each([.3, .1, .02])('takes over without a break though the clip ends %d s after the change begins, and starts over', async (before) => {
    const element = await streaming({}, 2);
    await page.pass(1 - before);
    element.setAttribute('engine', 'media');
    element.addEventListener('webaudio:end', () => void element.play(), {once: true});
    // The Session starts its members a moment after the command.
    await page.pass(before + .2);
    page.followed();
    await page.pass(1.6);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    const places = page.followed().map((moment) => moment?.seconds ?? NaN);
    expect(places.length).toBeGreaterThan(150);
    expect(places.slice(1).filter((place, index) => !(Math.abs(place - places[index]!) < .04))).toEqual([]);
  });

  it('takes over without a break though the clip starts over before the Session has noticed its end', async () => {
    const element = await streaming({}, 4);
    await page.pass(2.98);
    StreamPlayer.made = {dry: true};
    element.setAttribute('engine', 'media');
    await page.pass(.1);
    page.startUpSeconds = .3;
    StreamPlayer.stream!.dry = false;
    void element.play();
    await page.pass(.5);
    page.followed();
    await page.pass(3);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.followed().filter((moment) => !moment)).toEqual([]);
  });

  it('is left for one that sounds though it has gone silent in a loop', async () => {
    const element = await streaming({engine: 'media', loop: ''}, 1.5);
    await page.pass(2);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    page.followed();
    await page.pass(3);
    expect(page.followed().filter((moment) => !moment)).toEqual([]);
  });

  it('takes over at once when the clip is paused, however long it was to wait for its next attempt', async () => {
    const element = await streaming({}, 12);
    StreamPlayer.made = {seekable: false};
    element.setAttribute('engine', 'media');
    await page.pass(3);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    element.pause();
    await page.pass(.1);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(element.sessionTransport!.participantCount).toBe(1);
  });

  it('does not stop anything when the stream cannot play', async () => {
    const element = await streaming();
    const errors = errorsOf(element);
    StreamPlayer.failure = new Error('no such file');
    element.setAttribute('engine', 'media');
    await page.pass(3);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    expect(element.playing).toBe(true);
    expect(errors).toEqual(['no such file']);
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 4}]);
  });

  it('is left without a break too, though it halts for a moment when that begins', async () => {
    const element = await streaming({engine: 'media'});
    const {stream} = StreamPlayer;
    preparing(1);
    // Put in step anew, a stream is paused until it plays there.
    stream!.pause();
    element.setAttribute('engine', 'buffer');
    await page.pass(.02);
    stream!.currentTime = element.sessionTransport!.position;
    await stream!.play();
    await page.pass(2.2);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    expect(page.heard().at(-1)).toMatchObject({clip: 8, seconds: 2.2});
  });

  it('is over at the end of a clip, not of each pass of a loop: the next clip plays on', async () => {
    const element = await streaming({engine: 'media', loop: ''}, 1.5);
    await page.pass(1);
    expect(element.playing).toBe(true);
    page.heard();
    element.removeAttribute('engine');
    element.clip = clipOf(3);
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
  });
});

describe('the output of an <audio-player>', () => {
  const desk = async () => {
    const mixer = document.createElement('audio-mixer') as AudioMixerElement;
    mixer.audioContext = page.audio;
    document.body.append(mixer);
    const drums = mount({id: 'drums'}, mixer), bass = mount({}, mixer);
    drums.clip = clipOf(8);
    bass.clip = clipOf(9);
    await settle();
    await sound(mixer.sessionTransport!);
    mixer.mixer!.setVolume('drums', .3);
    mixer.mixer!.mute(bass.module!.id);
    return {mixer, drums, bass, strips: () => mixer.mixer!.snapshot().members.map(({id, volume, muted}) => ({id, volume, muted}))};
  };

  it.each([
    {what: 'the next clip', change: (player: AudioPlayerElement) => { player.clip = clipOf(7); }},
    {what: 'another engine', change: (player: AudioPlayerElement) => player.setAttribute('engine', 'buffer')},
    {what: 'another engine at rest', change: (player: AudioPlayerElement) => { player.pause(); player.setAttribute('engine', 'buffer'); }},
  ])('keeps its strip on a desk as it was set through $what', async ({change}) => {
    const {drums, bass, strips} = await desk();
    const set = strips();
    expect(set).toEqual([{id: 'drums', volume: .3, muted: false}, {id: bass.module!.id, volume: 1, muted: true}]);
    change(drums);
    change(bass);
    await page.pass(1);
    expect(strips()).toEqual(set);
    await drums.play();
    await page.pass(1);
    expect(strips()).toEqual(set);
  });

  it.each(['playing', 'paused'])('is the same analyser and port under another engine, %s', async (state) => {
    const element = await playing(8);
    if (state === 'paused') element.pause();
    const {analyser} = element, port = element.module!.getPort!('output'), effect = element.player!.insertChain;
    element.setAttribute('engine', 'buffer');
    await page.pass(1);
    expect(engineOf(element)).toBe('buffer');
    expect(element.analyser).toBe(analyser);
    expect(element.module!.getPort!('output')).toBe(port);
    expect(element.player!.insertChain).toBe(effect);
    expect(port!.disposed).toBe(false);
    element.remove();
    expect(port!.disposed).toBe(true);
  });
});
