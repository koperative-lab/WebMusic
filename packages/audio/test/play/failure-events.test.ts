// @vitest-environment jsdom
// One failure, one `webaudio:error`: whichever way a page meets it, by the
// preload, a button, a command or a nested member, its listeners hear it once.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {AudioClip} from '../../src/core';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioPlaylistElement, defineAudioPlaylistElement} from '../../src/play/element/audio-playlist';
import {AudioMixerElement, defineAudioMixerElement} from '../../src/play/element/audio-mixer';
import {AudioPlaylist} from '../../src/play/headless/playlist';
import {ListeningContext, clipOf} from './listening-context';

const loads = vi.hoisted(() => [] as Array<(error: Error) => void>);
vi.mock('../../src/io/load', () => {
  const load = vi.fn(() => new Promise<AudioClip>((_resolve, reject) => { loads.push(reject); }));
  return {loadClipFromUrl: load, loadClip: load};
});

defineAudioPlayerElement();
defineAudioPlaylistElement();
defineAudioMixerElement();

let page: ListeningContext;
const settle = () => vi.advanceTimersByTimeAsync(0);
const create = <T extends HTMLElement>(tag: string, attributes: Record<string, string> = {}): T => {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
};
const player = (attributes?: Record<string, string>) => {
  const element = create<AudioPlayerElement>('audio-player', attributes);
  element.audioContext = page.audio;
  return element;
};
/** The messages an Element's listeners hear, its own and those that bubble to it. */
const told = (element: EventTarget): string[] => {
  const messages: string[] = [];
  element.addEventListener('webaudio:error', (event) => messages.push((event as CustomEvent<Error>).detail.message));
  return messages;
};
const press = async (element: Element) => {
  [...element.shadowRoot!.querySelectorAll('button')].find((button) => /play/i.test(button.getAttribute('aria-label') ?? ''))!.click();
  await settle();
};
/** A context that cannot hold a clip, so that no buffer engine can be prepared. */
const refuseClips = () => { page.createBuffer = () => { throw new Error('no buffer'); }; };
const failLoad = async (message = 'missing') => { loads.shift()!(new Error(message)); await settle(); };

beforeEach(() => {
  vi.useFakeTimers();
  page = new ListeningContext();
  vi.stubGlobal('AudioContext', class { constructor() { return page; } });
});
afterEach(() => {
  document.body.replaceChildren();
  loads.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a failure of an <audio-player>', () => {
  it.each<[string, Record<string, string>, (element: AudioPlayerElement) => Promise<unknown> | void]>([
    ['its default preload meets', {}, () => {}],
    ['its preload attribute meets', {preload: ''}, () => {}],
    ['its button meets', {preload: 'none'}, (element) => press(element)],
    ['play() meets', {}, (element) => expect(element.play()).rejects.toThrow('no buffer')],
  ])('is one event when %s', async (_way, attributes, act) => {
    refuseClips();
    const element = player(attributes);
    const messages = told(element);
    element.clip = clipOf(2);
    document.body.append(element);
    await act(element);
    await settle();
    expect(messages).toEqual(['no buffer']);
  });

  it('is one event for a file that cannot be loaded, however many wait for it', async () => {
    const element = player({src: 'missing.wav'});
    const messages = told(element);
    document.body.append(element);
    await settle();
    const starts = [element.play(), element.play()].map((start) => start.then(() => 'played', (error: Error) => error.message));
    await failLoad();
    expect((await Promise.all(starts)).at(-1)).toBe('missing');
    expect(messages).toEqual(['missing']);
    // Nor does load() of something that is no audio say it twice.
    void element.load(new ArrayBuffer(8));
    await settle();
    await failLoad('not audio');
    expect(messages).toEqual(['missing', 'not audio']);
  });

  it.each(['missing', 'no buffer'])('is told again by each new start, also for the same reason: %s', async (reason) => {
    refuseClips();
    const element = player();
    if (reason === 'missing') element.setAttribute('src', 'missing.wav'); else element.clip = clipOf(2);
    const messages = told(element);
    document.body.append(element);
    await settle();
    if (reason === 'missing') await failLoad();
    await press(element);
    await expect(element.play()).rejects.toThrow(reason);
    expect(messages).toEqual(reason === 'missing' ? [reason, reason] : [reason, reason, reason]);
  });

  it('is one event when the Session refuses a clip, before a start or while the last one plays', async () => {
    for (const plays of [false, true]) {
      const element = player({preload: 'none'});
      const messages = told(element);
      document.body.append(element);
      element.clip = clipOf(4);
      if (plays) await element.play();
      await page.pass(.5);
      vi.spyOn(element.sessionTransport!, 'register').mockImplementation(() => { throw new Error('refused'); });
      element.clip = clipOf(3);
      if (!plays) await expect(element.play()).rejects.toThrow('refused');
      await settle();
      expect(messages).toEqual(['refused']);
      expect(element.sessionTransport!.snapshot.pendingSourceCount).toBe(0);
      element.remove();
    }
  });

  it('is one event for a next clip that cannot be prepared, whether play() comes with it or not', async () => {
    const {createBuffer} = page;
    for (const command of ['none', 'play()']) {
      page.createBuffer = createBuffer;
      const element = player();
      const messages = told(element);
      document.body.append(element);
      element.clip = clipOf(4);
      await element.play();
      await page.pass(.5);
      refuseClips();
      element.clip = clipOf(3);
      if (command === 'play()') await expect(element.play()).rejects.toThrow('no buffer');
      await settle();
      expect(messages).toEqual(['no buffer']);
      element.remove();
    }
  });

  it('is one event at the owner when a nested member has told it', async () => {
    refuseClips();
    const element = player(), member = create<AudioPlayerElement>('audio-player');
    const messages = told(element);
    element.append(member);
    document.body.append(element);
    member.clip = clipOf(2);
    await settle();
    expect(messages).toEqual(['no buffer']);
    await press(element);
    expect(messages).toEqual(['no buffer', 'no buffer']);
  });

  it.each<[string, () => HTMLElement]>([
    ['a desk', () => create<AudioMixerElement>('audio-mixer')],
    ['a player with a clip of its own', () => { const element = create<AudioPlayerElement>('audio-player'); element.clip = clipOf(6); return element; }],
  ])('is told by the member it belongs to, not by those that share its Session: in %s', async (_name, make) => {
    const {createBuffer} = page;
    for (const attributes of [{}, {preload: ''}] as Record<string, string>[]) for (const fault of ['missing', 'no buffer']) {
      page.createBuffer = (channels, length, sampleRate) => {
        if (length === 2_000) throw new Error('no buffer');
        return createBuffer.call(page, channels, length, sampleRate);
      };
      const outer = make() as AudioPlayerElement | AudioMixerElement;
      outer.id = 'outer';
      outer.audioContext = page.audio;
      const events: string[] = [];
      outer.addEventListener('webaudio:error', (event) => events.push(`${(event.target as Element).id}: ${(event as CustomEvent<Error>).detail.message}`));
      for (const id of ['first', 'bad', 'last']) {
        const member = create<AudioPlayerElement>('audio-player', {id, ...attributes});
        if (id !== 'bad') member.clip = clipOf(4);
        else if (fault === 'missing') member.setAttribute('src', 'missing.wav');
        else member.clip = clipOf(2);
        outer.append(member);
      }
      document.body.append(outer);
      await settle();
      if (fault === 'missing') await failLoad();
      expect(events).toEqual([`bad: ${fault}`]);
      // Nor does one that joins later, whose preload meets it again.
      outer.append(Object.assign(create<AudioPlayerElement>('audio-player', attributes), {clip: clipOf(5)}));
      await settle();
      expect(events).toHaveLength(1);
      // Each start tries the clip again, whichever player is asked for it. A file is not loaded again: the one that was pressed says why.
      for (const asked of [outer, outer.querySelector('#first')!]) {
        events.length = 0;
        await press(asked);
        expect(events).toEqual([fault === 'missing' ? `${asked.id}: missing` : 'bad: no buffer']);
      }
      if ('play' in outer) {
        await expect(outer.play()).rejects.toThrow(fault);
        expect(events.slice(1)).toEqual(fault === 'missing' ? [] : ['bad: no buffer']);
      }
      outer.remove();
      await settle();
    }
  });

  it.each<[string, string, Record<string, string>]>([
    ['does not start', 'refused', {}],
    ['closes', 'context is closed', {}],
    ['is not there', 'AudioContext is unavailable', {}],
    ['is not there', 'AudioContext is unavailable', {src: 'song.wav'}],
  ])('is one for all in the Session when their context %s: %s %o', async (what, message, attributes) => {
    // An engine and the environment each have their own words for a closed context.
    const missing = what === 'is not there', one = [expect.stringMatching(new RegExp(`${message}$`, 'i'))];
    if (missing) vi.stubGlobal('AudioContext', undefined);
    for (const tag of ['audio-mixer', 'audio-player']) {
      page = new ListeningContext();
      const outer = create<AudioPlayerElement | AudioMixerElement>(tag);
      if (!missing) outer.audioContext = page.audio;
      const messages = told(outer);
      for (const seconds of [3, 4, 5]) {
        const member = create<AudioPlayerElement>('audio-player', attributes);
        if (!attributes.src) member.clip = clipOf(seconds);
        outer.append(member);
      }
      document.body.append(outer);
      await settle();
      expect(messages).toEqual(attributes.src ? one : []);
      if (what === 'does not start') {
        page.state = 'suspended';
        page.resume = vi.fn(async () => { throw new Error('refused'); });
      } else if (what === 'closes') {
        page.state = 'closed';
        for (const [, changed] of page.addEventListener.mock.calls) (changed as () => void)();
        // Also when one more comes, which only the environment refuses.
        outer.append(Object.assign(create<AudioPlayerElement>('audio-player'), {clip: clipOf(6)}));
        await settle();
        expect(messages).toEqual(one);
      }
      // A member whose file has not loaded has nothing to play, and its button is disabled.
      for (const asked of attributes.src ? [outer] : [outer, outer.children[1]!]) {
        messages.length = 0;
        await press(asked);
        expect(messages).toEqual(one);
      }
      outer.remove();
      await settle();
    }
  });
});

it('is none that an Element leaves its place before its settings have reached the Session', async () => {
  const element = player({rate: '2', loop: '0.5-1'}), desk = create<AudioMixerElement>('audio-mixer');
  desk.audioContext = page.audio;
  desk.members = [{id: 'a', clip: clipOf(2)}];
  for (const moved of [element, desk]) {
    const messages = told(moved);
    document.body.append(moved);
    for (let move = 0; move < 3; move++) {
      if (moved === desk) desk.seek(1);
      document.body.appendChild(document.createElement('section')).append(moved);
      await settle();
    }
    moved.remove();
    await settle();
    expect(messages).toEqual([]);
  }
});

it('tells a failed start of a desk once', async () => {
  refuseClips();
  const desk = create<AudioMixerElement>('audio-mixer');
  desk.audioContext = page.audio;
  const messages = told(desk);
  document.body.append(desk);
  desk.members = [{id: 'drums', clip: clipOf(2)}, {id: 'bass', clip: clipOf(2)}];
  await press(desk);
  expect(messages).toEqual(['no buffer']);
});

describe('a failure of a queue', () => {
  it('is one error of an AudioPlaylist for each start and each entry', async () => {
    refuseClips();
    const queue = new AudioPlaylist({audioContext: page.audio, entries: [{id: 'a', clip: clipOf(2)}]});
    const errors: Error[] = [];
    queue.on('error', (error) => errors.push(error));
    await queue.play();
    expect(errors.map(({message}) => message)).toEqual(['no buffer']);
    await queue.play();
    expect(errors).toHaveLength(2);
    queue.dispose();
    // A loader may refuse every entry with the same object.
    const offline = new Error('offline');
    const files = new AudioPlaylist({audioContext: page.audio, loadEntry: async () => { throw offline; }, entries: [{id: 'a', src: 'a.wav'}, {id: 'b', src: 'b.wav'}]});
    const skipped: Error[] = [];
    files.on('error', (error) => skipped.push(error));
    await files.play();
    expect(skipped).toEqual([offline, offline]);
  });

  it.each(['autoplay', 'its button'])('is one event of an <audio-playlist> met by %s', async (way) => {
    refuseClips();
    const list = create<AudioPlaylistElement>('audio-playlist', way === 'autoplay' ? {autoplay: ''} : {});
    const messages = told(list);
    list.entries = [{id: 'a', clip: clipOf(2)}];
    document.body.append(list);
    if (way === 'its button') await press(list);
    await settle();
    expect(messages).toEqual(['no buffer']);
  });

  it.each(['nested in the player', 'beside the player'])('is one event at each Element with a list %s', async (place) => {
    const element = player({id: 'session'}), list = create<AudioPlaylistElement>('audio-playlist', {input: '#session'});
    const atPlayer = told(element), atList = told(list);
    list.entries = [{id: 'a', src: 'missing.wav'}];
    if (place === 'nested in the player') { list.removeAttribute('input'); element.append(list); }
    document.body.append(element);
    if (place === 'beside the player') document.body.append(list);
    await settle();
    await failLoad();
    expect([atPlayer, atList]).toEqual([['missing'], ['missing']]);
  });

  it('is one event for each start of a list whose file is missing, in a player and in one among others', async () => {
    for (const among of [false, true]) {
      const element = player(), member = among ? create<AudioPlayerElement>('audio-player') : element, list = create<AudioPlaylistElement>('audio-playlist');
      const messages = told(element);
      list.entries = [{id: 'a', src: 'missing.wav'}];
      member.append(list);
      if (among) element.append(member, Object.assign(create<AudioPlayerElement>('audio-player'), {clip: clipOf(4)}));
      document.body.append(element);
      await settle();
      await failLoad();
      expect(messages).toEqual(['missing']);
      for (const start of [() => press(element), () => element.play(), () => list.play()]) {
        messages.length = 0;
        const started = Promise.resolve(start()).catch(() => {});
        await settle();
        while (loads.length) await failLoad();
        await started;
        expect(messages).toEqual(['missing']);
      }
      element.remove();
      await settle();
    }
  });

  it('is no second failure of the Session that stays paused', async () => {
    refuseClips();
    const element = player({preload: 'none'}), list = create<AudioPlaylistElement>('audio-playlist');
    const messages = told(element);
    list.entries = [{id: 'a', clip: clipOf(2)}];
    element.append(list);
    document.body.append(element);
    await settle();
    await press(element);
    expect(messages).toEqual(['no buffer']);
    await expect(element.play()).resolves.toBeUndefined();
    expect(messages).toEqual(['no buffer', 'no buffer']);
    expect(element.playing).toBe(false);
  });
});
