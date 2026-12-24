// @vitest-environment jsdom
// Another `engine` for an <audio-player> that plays, judged by what is heard:
// one unbroken piece of the clip, however long the next engine takes, and the
// last one when the next cannot be prepared.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';
import {AudioMixerElement, defineAudioMixerElement} from '../../src/play/element/audio-mixer';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioClipPlayer} from '../../src/play/headless/player';
import {AudioPlayer, type AudioPlayerOptions} from '../../src/play/headless/audio-player';
import {AudioPlaylist} from '../../src/play/headless/playlist';
import type {MediaPlaybackAdapter} from '../../src/play/headless/engines/media-engine';
import {gain} from '../../src/play/headless/effects';
import {ListeningContext, clipOf} from './listening-context';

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
/** Players whose engine takes `seconds` to prepare, as the stretch engine does for a long clip, or never can. */
const preparing = (seconds: number, failure?: Error) => {
  const preload = AudioClipPlayer.prototype.preload;
  const prepared = new WeakMap<AudioClipPlayer, Promise<void>>();
  vi.spyOn(AudioClipPlayer.prototype, 'preload').mockImplementation(function (this: AudioClipPlayer) {
    const preparation = prepared.get(this) ?? new Promise<void>((resolve, reject) => {
      setTimeout(() => { if (failure) reject(failure); else void preload.call(this).then(resolve, reject); }, seconds * 1_000);
    });
    prepared.set(this, preparation);
    return preparation;
  });
};
/** Play, until it has sounded for a second: a Session starts its members a moment after the command. */
const sound = async (element: {play(): Promise<void>}) => { const started = element.play(); await page.pass(1.06); await started; };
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

  it('has the volume and the effect given meanwhile', async () => {
    const element = await playing(8);
    preparing(1);
    element.setAttribute('engine', 'buffer');
    await page.pass(.5);
    const effect = gain({value: .5});
    element.volume = .25;
    element.effect = effect;
    await page.pass(2);
    expect(engineOf(element)).toBe('buffer');
    expect(element.player!.volume).toBe(.25);
    expect(element.player!.insertChain!.instances.map(({recipe}) => recipe)).toEqual([effect]);
  });

  it('tells the end once, wherever the change comes in the clip', async () => {
    for (const before of [.02, .1, .3]) {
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
  /** The stream that was made last. */
  static stream?: MediaPlaybackAdapter;
  protected override createPlayer(clip: AudioClip | undefined, options: AudioPlayerOptions): AudioPlayer {
    return super.createPlayer(clip, {...options, mediaAdapterFactory: () => streamOf(clip ?? this.clip!)});
  }
}
customElements.define('stream-player', StreamPlayer);
const streamOf = (clip: AudioClip): MediaPlaybackAdapter => {
  let source: AudioBufferSourceNode | undefined, output: AudioNode | undefined, at = 0, place = 0;
  const now = () => source ? place + page.currentTime - at : place;
  const halt = () => { place = now(); source?.stop(); source = undefined; };
  const stream: MediaPlaybackAdapter = {
    duration: clip.duration, playbackRate: 1, loop: false, onended: null,
    get paused() { return !source; },
    get ended() { return now() >= clip.duration; },
    get currentTime() { return Math.min(clip.duration, now()); },
    set currentTime(seconds) { const runs = !!source; halt(); place = seconds; if (runs) void this.play(); },
    async play() {
      if (StreamPlayer.failure) throw StreamPlayer.failure;
      source = page.createBufferSource() as unknown as AudioBufferSourceNode;
      source.buffer = page.createBuffer(1, clip.length, clip.sampleRate) as unknown as AudioBuffer;
      source.connect(output!);
      source.onended = () => { if (now() >= clip.duration) stream.onended?.(); };
      at = page.currentTime;
      source.start(at, place);
    },
    pause: halt,
    connect(destination) { output = destination; },
  };
  return StreamPlayer.stream = stream;
};

describe('the media engine for the clip that plays', () => {
  const streaming = async (attributes: Record<string, string> = {}, seconds = 8) => {
    const element = document.createElement('stream-player') as StreamPlayer;
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.audioContext = page.audio;
    document.body.append(element);
    element.clip = createAudioClip({sampleRate: 1_000, channelData: [new Float32Array(seconds * 1_000)], sourceUrl: 'song.mp3'});
    await sound(element);
    return element;
  };
  afterEach(() => { StreamPlayer.failure = undefined; });

  it('takes over without a break once the stream is heard', async () => {
    const element = await streaming();
    page.startUpSeconds = .3;
    element.setAttribute('engine', 'media');
    await page.pass(3);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.heard()).toEqual([{clip: 8, from: 0, seconds: 4}]);
  });

  it('takes over only when it goes on: a Session may still put a stream in step', async () => {
    const element = await streaming();
    element.setAttribute('engine', 'media');
    await page.pass(.3);
    // Halted and started again, as a correction of the Session does.
    const {stream} = StreamPlayer;
    stream!.pause();
    await page.pass(.1);
    await stream!.play();
    await page.pass(.3);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    await page.pass(1);
    expect(element.player!.timingCapabilities.engine).toBe('media');
    expect(page.heard()[0]).toEqual({clip: 8, from: 0, seconds: 2.7});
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
    stream!.pause();
    element.setAttribute('engine', 'buffer');
    await page.pass(.2);
    await stream!.play();
    await page.pass(2);
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    // The Session puts the stream in step again; from there on it is one piece.
    expect(page.heard().at(-1)).toEqual({clip: 8, from: 1.3, seconds: 1.9});
  });

  it('is over at the end of a clip, not of each pass of a loop: the next clip plays on', async () => {
    const element = await streaming({engine: 'media', loop: ''}, 1.5);
    const ends = vi.fn();
    element.addEventListener('webaudio:end', ends);
    await page.pass(1);
    expect(element.playing).toBe(true);
    page.heard();
    element.removeAttribute('engine');
    element.clip = clipOf(3);
    await page.pass(.5);
    expect(ends.mock.calls.length).toBeGreaterThan(0);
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
