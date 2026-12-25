// @vitest-environment jsdom
// The next clip of a mounted <audio-player>, judged by what is heard: where it
// starts, and that a command given in the turn that set it is meant for it.

import type {ModuleSession} from '@webmusic/kernel/session';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioPlayer, type AudioPlayerOptions} from '../../src/play/headless/audio-player';
import {AudioPlaylist} from '../../src/play/headless/playlist';
import {createAudioClipEditor} from '../../src/view/headless';
import {ListeningContext, clipOf, songOf} from './listening-context';

interface PendingLoad {input: unknown; resolve(clip: AudioClip): void; reject(error: unknown): void}
const loads = vi.hoisted(() => [] as PendingLoad[]);
vi.mock('../../src/io/load', () => {
  const load = vi.fn((input: unknown) => new Promise<AudioClip>((resolve, reject) => { loads.push({input, resolve, reject}); }));
  return {loadClipFromUrl: load, loadClip: load};
});

defineAudioPlayerElement();
customElements.define('stream-player', class extends AudioPlayerElement {
  protected override createPlayer(clip: AudioClip | undefined, options: AudioPlayerOptions): AudioPlayer {
    return super.createPlayer(clip, {...options, mediaAdapterFactory: () => page.stream(clip ?? this.clip!)});
  }
});

let page: ListeningContext;
/** Let the promises of this turn settle, without any time passing. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const create = (attributes: Record<string, string> = {}) => {
  const element = document.createElement('audio-player') as AudioPlayerElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.audioContext = page.audio;
  return element;
};
const mount = (attributes?: Record<string, string>) => {
  const element = create(attributes);
  document.body.append(element);
  return element;
};
const button = (element: AudioPlayerElement) => element.shadowRoot!.querySelector('button')!;
const onEnd = (element: AudioPlayerElement, listener: () => void) => element.addEventListener('webaudio:end', listener, {once: true});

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

describe('the next clip of an <audio-player>', () => {
  it.each([{next: 3, by: 'clip'}, {next: .5, by: 'clip'}, {next: 3, by: 'src'}, {next: .5, by: 'src'}])(
    'plays a $next s clip set by .$by in the end listener of a 1 s clip from its start', async ({next, by}) => {
      const element = mount();
      element.clip = clipOf(1);
      const ends = vi.fn();
      element.addEventListener('webaudio:end', ends);
      onEnd(element, () => {
        if (by === 'clip') element.clip = clipOf(next); else element.setAttribute('src', 'next.wav');
        void element.play();
      });
      await element.play();
      await page.pass(1.2);
      loads[0]?.resolve(clipOf(next));
      await page.pass(4);
      expect(page.heard()).toEqual([{clip: 1, from: 0, seconds: 1}, {clip: next, from: 0, seconds: next}]);
      expect(ends).toHaveBeenCalledTimes(2);
      expect(element.playing).toBe(false);
    });

  it('chains songs of any length from the end listener', async () => {
    const element = mount();
    const songs = [.4, 2, .3, 1].map(clipOf);
    element.addEventListener('webaudio:end', () => {
      const next = songs.shift();
      if (next) { element.clip = next; void element.play(); }
    });
    element.clip = songs.shift();
    await element.play();
    await page.pass(6);
    expect(page.heard()).toEqual([.4, 2, .3, 1].map((seconds) => ({clip: seconds, from: 0, seconds})));
  });

  it('waits at its start when the last one has ended and nobody plays', async () => {
    const element = mount();
    element.clip = clipOf(1);
    onEnd(element, () => { element.clip = clipOf(3); });
    await element.play();
    await page.pass(2);
    expect(page.heard()).toEqual([{clip: 1, from: 0, seconds: 1}]);
    expect(element.playing).toBe(false);
    expect(element.seconds).toBe(0);
    await element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
  });

  it('goes on playing from its start when it replaces a clip that sounds', async () => {
    const element = mount();
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1.06);
    page.heard();
    const next = clipOf(3);
    element.clip = next;
    await page.pass(1);
    // The same clip once more is no other source.
    element.clip = next;
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
    expect(element.seconds).toBeGreaterThan(1.4);
    expect(element.playing).toBe(true);
    expect(element.sessionTransport!.position).toBeCloseTo(element.seconds, 6);
  });

  it('leaves the clip that sounds alone until the next src has loaded, then plays that from its start', async () => {
    const element = mount();
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1.06);
    page.heard();
    element.setAttribute('src', 'next.wav');
    await page.pass(.5);
    expect(page.heard()).toEqual([{clip: 4, from: 1, seconds: .5}]);
    loads[0]!.resolve(clipOf(3));
    await settle();
    await page.pass(1);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
  });

  it('plays the next src although the clip that sounded ended while it loaded', async () => {
    const element = mount();
    element.clip = clipOf(1);
    await element.play();
    await page.pass(.5);
    element.setAttribute('src', 'slow.wav');
    await page.pass(1.5);
    loads[0]!.resolve(clipOf(3));
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 1, from: 0, seconds: 1}, expect.objectContaining({clip: 3, from: 0})]);
  });

  it.each(['clip', 'src'])('stands at its start after a pause, set by .%s', async (by) => {
    const element = mount();
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1.5);
    element.pause();
    page.heard();
    if (by === 'clip') element.clip = clipOf(3);
    else { element.setAttribute('src', 'next.wav'); await settle(); loads[0]!.resolve(clipOf(3)); }
    await page.pass(.2);
    expect(element.playing).toBe(false);
    expect(element.seconds).toBe(0);
    expect(element.sessionTransport!.position).toBe(0);
    await element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
  });

  it('starts where a seek during its loading put it, once nothing sounds any more', async () => {
    const element = mount();
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1.5);
    element.pause();
    page.heard();
    element.setAttribute('src', 'next.wav');
    element.seek(2);
    void element.play();
    await page.pass(.2);
    loads[0]!.resolve(clipOf(3));
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 2})]);
    // The seek was meant for that clip only.
    element.setAttribute('src', 'another.wav');
    loads[1]!.resolve(clipOf(5));
    await page.pass(.5);
    expect(page.heard().at(-1)).toMatchObject({clip: 5, from: 0});
  });

  it('takes the place of the last one when its src comes, not before', async () => {
    for (const end of ['is withdrawn', 'fails and is withdrawn']) {
      const element = mount();
      element.clip = clipOf(4);
      await element.play();
      await page.pass(1.06);
      element.pause();
      page.heard();
      element.setAttribute('src', 'next.wav');
      await settle();
      if (end !== 'is withdrawn') { loads.at(-1)!.reject(new Error('404')); await settle(); }
      element.removeAttribute('src');
      void element.play();
      await page.pass(.5);
      expect(page.heard(), end).toEqual([expect.objectContaining({clip: 4, from: 1})]);
      element.setAttribute('src', 'another.wav');
      await settle();
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard().at(-1), end).toMatchObject({clip: 3, from: 0});
      element.remove();
    }
  });

  it('is not interrupted by a play() while it sounds, nor are those that play with it', async () => {
    for (const nested of [false, true]) {
      const outer = mount(), element = nested ? document.createElement('audio-player') as AudioPlayerElement : outer;
      outer.clip = clipOf(5);
      if (nested) { element.clip = clipOf(4); outer.append(element); }
      await outer.play();
      await page.pass(1.06);
      page.heard();
      await element.play();
      await outer.play();
      await page.pass(.5);
      expect(page.heard()).toEqual((nested ? [4, 5] : [5]).map((clip) => ({clip, from: 1, seconds: .5})));
      outer.remove();
    }
  });

  it('begins when the newest play() says, whichever player of a Session was given that and the one before', async () => {
    const at = (seconds: number) => page.currentTime + seconds;
    for (const own of [true, false]) for (const [first, second] of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
      const outer = mount(), nested = document.createElement('audio-player') as AudioPlayerElement, players = [outer, nested], what = `${own} ${first} ${second}`;
      if (own) outer.clip = clipOf(5);
      nested.clip = clipOf(4);
      outer.append(nested);
      await settle();
      void players[first]!.play(at(1));
      await page.pass(.3);
      expect(page.heard(), what).toEqual([]);
      void players[second]!.play();
      await page.pass(.36);
      expect(page.heard(), what).toEqual((own ? [4, 5] : [4]).map((clip) => ({clip, from: 0, seconds: .3})));
      outer.pause();
      outer.seek(0);
      void players[first]!.play(at(1));
      await page.pass(.3);
      // The next clip waits for the time as the last one did.
      players[own ? 0 : 1]!.clip = clipOf(3);
      await page.pass(.6);
      page.heard();
      await page.pass(.4);
      expect(page.heard().map(({clip, from, seconds}) => [clip, from, Math.round(seconds * 10)]), what).toEqual((own ? [3, 4] : [3]).map((clip) => [clip, 0, 3]));
      outer.remove();
    }
  });

  it('plays again from its start when the end listener says so', async () => {
    const element = mount();
    element.clip = clipOf(1);
    let passes = 1;
    element.addEventListener('webaudio:end', () => { if (passes++ < 3) void element.play(); });
    await element.play();
    await page.pass(5);
    expect(page.heard()).toEqual(Array(3).fill({clip: 1, from: 0, seconds: 1}));
    expect(passes).toBe(4);
  });

  it('rests where a seek puts it once it is over, however soon that comes', async () => {
    for (const late of [undefined, .1, .4]) for (const to of [0, .5]) {
      const element = mount();
      element.clip = clipOf(1);
      const ends = vi.fn();
      element.addEventListener('webaudio:end', ends);
      if (late === undefined) onEnd(element, () => { element.seek(to); });
      await element.play();
      await page.pass(1.06);
      if (late !== undefined) { await page.pass(late); element.seek(to); }
      await page.pass(2);
      expect(page.heard(), `${late} ${to}`).toEqual([{clip: 1, from: 0, seconds: 1}]);
      expect(element.seconds).toBe(to);
      expect(element.playing).toBe(false);
      expect(ends).toHaveBeenCalledOnce();
      void element.play();
      await page.pass(.3);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 1, from: to})]);
      element.remove();
    }
  });

  it.each(['clip', 'src'])('starts where a seek in the end listener puts it, set by .%s', async (by) => {
    for (const plays of ['play() after it', 'play() before it', 'no play()']) {
      const element = mount();
      element.clip = clipOf(1);
      onEnd(element, () => {
        if (by === 'clip') element.clip = clipOf(3); else element.setAttribute('src', 'next.wav');
        if (plays === 'play() before it') void element.play();
        element.seek(2);
        if (plays === 'play() after it') void element.play();
      });
      await element.play();
      await page.pass(1.2);
      loads.at(-1)?.resolve(clipOf(3));
      await page.pass(.5);
      expect(element.playing, plays).toBe(plays !== 'no play()');
      if (plays === 'no play()') { expect(element.seconds).toBe(2); void element.play(); await page.pass(.5); }
      expect(page.heard(), plays).toEqual([{clip: 1, from: 0, seconds: 1}, expect.objectContaining({clip: 3, from: 2})]);
      element.remove();
      loads.length = 0;
    }
  });

  it('is an edited document too, once that is applied', async () => {
    const element = mount();
    const [first, second] = [4, 3].map((seconds) => createAudioClipEditor(clipOf(seconds)));
    element.editor = first;
    await element.waitForDocumentRevision(first!.getSnapshot());
    await element.play();
    await page.pass(1.06);
    page.heard();
    element.editor = second;
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
    element.pause();
    element.editor = first;
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 0})]);
    element.editor = undefined;
    expect(element.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
  });

  it('is a borrowed queue too', async () => {
    const queue = (...lengths: number[]) => new AudioPlaylist({audioContext: page.audio,
      entries: lengths.map((seconds, index) => ({id: String(index), clip: clipOf(seconds)}))});
    const element = mount();
    element.setTransport(queue(3, 2));
    await element.play();
    await page.pass(1.06);
    page.heard();
    element.setTransport(queue(2.5));
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 2.5, from: 0})]);
    element.clip = clipOf(4);
    await page.pass(.5);
    expect(page.heard().at(-1)).toMatchObject({clip: 4, from: 0});
  });

  it('leaves the Session at rest when that refuses it', async () => {
    for (const set of [
      (element: AudioPlayerElement) => { element.clip = clipOf(3); },
      (element: AudioPlayerElement) => { element.player = new AudioPlayer(clipOf(3), {audioContext: page.audio}); },
    ]) {
      const element = mount();
      element.clip = clipOf(4);
      await element.play();
      await page.pass(1.06);
      page.heard();
      const errors: unknown[] = [];
      element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent<Error>).detail.message));
      vi.spyOn(element.sessionTransport!, 'register').mockImplementation(() => { throw new Error('refused'); });
      set(element);
      await page.pass(.5);
      expect(page.heard()).toEqual([]);
      expect(element.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
      expect(element.playing).toBe(false);
      expect(errors).toEqual(['refused']);
      element.remove();
    }
  });

  it('starts over with everything its own Session plays, and joins a shared one where that stands', async () => {
    const element = mount();
    const member = document.createElement('audio-player') as AudioPlayerElement;
    member.clip = clipOf(6);
    element.append(member);
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1.06);
    page.heard();
    element.clip = clipOf(3);
    await page.pass(1.06);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0}), expect.objectContaining({clip: 6, from: 0})]);
    member.clip = clipOf(5);
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 1}), expect.objectContaining({clip: 5, from: 1})]);
  });

  it.each<[string, (element: AudioPlayerElement) => void]>([
    ['.clip', (element) => { element.clip = undefined; }],
    ['.player', (element) => { element.player = undefined; }],
  ])('stops its Session when its clip is taken away with %s', async (_name, takeAway) => {
    const element = mount();
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1);
    takeAway(element);
    page.heard();
    expect(element.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
    element.clip = clipOf(3);
    await page.pass(.5);
    expect(page.heard()).toEqual([]);
    await element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
  });

  it.each<[string, (element: AudioPlayerElement) => void, (element: AudioPlayerElement) => void]>([
    ['a src that loads is removed', (element) => element.setAttribute('src', 'song.wav'), (element) => element.removeAttribute('src')],
    ['.clip clears a src that loads', (element) => element.setAttribute('src', 'song.wav'), (element) => { element.clip = undefined; }],
    ['.clip clears a load() input', (element) => { void element.load(new ArrayBuffer(8)); }, (element) => { element.clip = undefined; }],
    ['.player clears a src that loads', (element) => element.setAttribute('src', 'song.wav'), (element) => { element.player = undefined; }],
    ['.clip clears a clip that has just been set', (element) => { element.clip = clipOf(4); }, (element) => { element.clip = undefined; }],
  ])('starts nothing, then or later, when %s before play() is carried out', async (_name, set, takeAway) => {
    for (const command of [() => {}, (element: AudioPlayerElement) => element.seek(2)]) {
      const element = mount();
      set(element);
      command(element);
      const started = element.play();
      takeAway(element);
      await Promise.all([started, page.pass(1)]);
      expect(element.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
      element.clip = clipOf(3);
      await page.pass(.5);
      expect(page.heard()).toEqual([]);
      await element.play();
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
      element.remove();
    }
  });

  it('does not take over a seek that its Session has not carried out yet', async () => {
    for (const before of [undefined, clipOf(4)]) for (const plays of [true, false]) {
      const element = mount();
      if (before) element.clip = before; else element.setAttribute('src', 'song.wav');
      await settle();
      element.rate = 2;
      element.seek(1.5);
      if (plays) void element.play();
      if (before) element.clip = clipOf(3); else element.removeAttribute('src');
      await page.pass(.1);
      if (!before) { expect(element.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0}); element.clip = clipOf(3); }
      if (!before || !plays) void element.play();
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
      element.remove();
    }
  });

  it('does not take over a seek that was meant for a src before it', async () => {
    const next: Record<string, (element: AudioPlayerElement) => void> = {
      'the clip is set': (element) => { element.clip = clipOf(3); },
      'another src is set': (element) => { element.setAttribute('src', 'next.wav'); loads.at(-1)!.resolve(clipOf(3)); },
      'the src fails, and another one is set': (element) => {
        loads.at(-1)!.reject(new Error('404'));
        element.setAttribute('src', 'next.wav');
        loads.at(-1)!.resolve(clipOf(3));
      },
      'the src is removed, and the clip is set': (element) => { element.removeAttribute('src'); element.clip = clipOf(3); },
    };
    for (const [how, set] of Object.entries(next)) for (const plays of [true, false]) {
      const element = mount({src: 'song.wav'});
      element.seek(2);
      const waits = plays && !how.includes('src is removed') && !how.includes('fails');
      if (waits) void element.play();
      set(element);
      await page.pass(.1);
      if (!waits) { expect(element.seconds, how).toBe(0); void element.play(); }
      await page.pass(.5);
      expect(page.heard(), how).toEqual([expect.objectContaining({clip: 3, from: 0})]);
      element.remove();
    }
    // The same src, loaded again, is no other source.
    const element = mount({src: 'song.wav'});
    element.seek(2);
    element.setAttribute('format', 'wav');
    loads.at(-1)!.resolve(clipOf(3));
    await settle();
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 2})]);
  });

  it('loops over the whole of the next clip', async () => {
    const element = mount({loop: ''});
    element.clip = clipOf(1);
    await element.play();
    await page.pass(1.5);
    page.heard();
    element.clip = clipOf(.5);
    await page.pass(1.3);
    expect(element.sessionTransport!.snapshot.loop).toEqual({startSeconds: 0, endSeconds: .5});
    expect(page.heard().map(({clip, from}) => [clip, from])).toEqual([[.5, 0], [.5, 0], [.5, 0]]);
  });

  it('plays to its end without a loop region that lies outside it, and says so once', async () => {
    const element = mount({loop: '2,3'});
    const errors: unknown[] = [];
    element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent<Error>).detail.message));
    element.clip = clipOf(4);
    await element.play();
    await page.pass(3.5);
    page.heard();
    element.clip = clipOf(1);
    await page.pass(2);
    expect(page.heard()).toEqual([{clip: 1, from: 0, seconds: 1}]);
    expect(element.playing).toBe(false);
    expect(errors).toEqual(['Loop 2–3 s lies outside the 1 s source.']);
    // The setting stays for a clip that has room for it.
    element.clip = clipOf(5);
    await element.play();
    await page.pass(3.5);
    expect(page.heard().map(({clip, from}) => [clip, from])).toEqual([[5, 0], [5, 2]]);
  });
});

/** What a player can have done before its next clip is set. */
const HISTORIES: Record<string, (element: AudioPlayerElement) => Promise<void>> = {
  'never played': async () => {},
  'is paused': async (element) => { await element.play(); await page.pass(1.06); element.pause(); },
  'is stopped': async (element) => { await element.play(); await page.pass(1.06); element.stop(); },
  'has ended': async (element) => { await element.play(); await page.pass(3); },
  'plays': async (element) => { await element.play(); await page.pass(1.06); },
};

describe('a command given in the turn that sets the next clip', () => {
  const mountWithHistory = async (history: string) => {
    const element = mount();
    element.clip = clipOf(2);
    await settle();
    await HISTORIES[history]!(element);
    page.heard();
    return element;
  };

  it.each(Object.keys(HISTORIES))('plays it on a player that %s', async (history) => {
    const element = await mountWithHistory(history);
    const errors = vi.fn();
    element.addEventListener('webaudio:error', errors);
    element.clip = clipOf(3);
    await Promise.all([element.play(), page.pass(.5)]);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
    expect(element.playing).toBe(true);
    expect(button(element).getAttribute('aria-label')).toBe('Pause');
    expect(errors).not.toHaveBeenCalled();
    // The Session it plays in is free of the hold: it ends with the clip.
    await page.pass(3);
    expect(element.playing).toBe(false);
  });

  it.each<[string, (element: AudioPlayerElement) => void, number | undefined]>([
    ['pause() then play()', (element) => { element.pause(); void element.play(); }, 0],
    ['stop() then play()', (element) => { element.stop(); void element.play(); }, 0],
    ['play() then pause()', (element) => { void element.play(); element.pause(); }, undefined],
    ['play() then stop()', (element) => { void element.play(); element.stop(); }, undefined],
    ['seek(1) then play()', (element) => { element.seek(1); void element.play(); }, 1],
    ['play() then seek(1)', (element) => { void element.play(); element.seek(1); }, 1],
    ['play() twice', (element) => { void element.play(); void element.play(); }, 0],
    ['play() from the Session', (element) => { void element.sessionTransport!.play(); }, 0],
  ])('acts on it: %s', async (_name, command, from) => {
    for (const history of Object.keys(HISTORIES)) {
      const element = await mountWithHistory(history);
      element.clip = clipOf(3);
      command(element);
      await page.pass(.5);
      expect(page.heard(), history).toEqual(from === undefined ? [] : [expect.objectContaining({clip: 3, from})]);
      expect(element.playing, history).toBe(from !== undefined);
      element.remove();
    }
  });

  it('shows the place of a seek at once', async () => {
    const element = await mountWithHistory('is paused');
    element.clip = clipOf(3);
    element.seek(1.5);
    expect(element.seconds).toBe(1.5);
    await page.pass(.1);
    expect(element.seconds).toBe(1.5);
    expect(element.sessionTransport!.position).toBe(1.5);
  });

  it('sets its rate and its loop', async () => {
    const element = await mountWithHistory('is paused');
    element.clip = clipOf(.5);
    element.loop = true;
    element.rate = 2;
    void element.play();
    await page.pass(1.06);
    expect(page.heard().length).toBeGreaterThan(2);
    expect(element.sessionTransport!.snapshot).toMatchObject({rate: 2, loop: {startSeconds: 0, endSeconds: .5}});
  });

  it.each<[string, (element: AudioPlayerElement, set: () => void, when: number) => void, boolean]>([
    ['play(when) after it', (element, set, when) => { set(); void element.play(when); }, true],
    ['play(when) before it', (element, set, when) => { void element.play(when); set(); }, true],
    ['play(when) before and after it', (element, set, when) => { void element.play(when + 1); set(); void element.play(when); }, true],
    ['play() before it and play(when) after it', (element, set, when) => { void element.play(); set(); void element.play(when); }, true],
    ['play(when) before it and play() after it', (element, set, when) => { void element.play(when); set(); void element.play(); }, false],
    ['play(when) before it, then pause() and play()', (element, set, when) => { void element.play(when); set(); element.pause(); void element.play(); }, false],
  ])('starts at the time its last play() names: %s', async (_name, command, waits) => {
    for (const by of ['clip', 'src']) for (const history of Object.keys(HISTORIES)) {
      const element = await mountWithHistory(history), what = `${by}, ${history}`;
      command(element, () => { if (by === 'clip') element.clip = clipOf(3); else element.setAttribute('src', 'next.wav'); }, page.currentTime + .5);
      loads.at(-1)?.resolve(clipOf(3));
      await page.pass(.45);
      const next = () => page.heard().filter(({clip}) => clip === 3);
      expect(next(), what).toEqual(waits ? [] : [expect.objectContaining({clip: 3, from: 0})]);
      await page.pass(.35);
      if (waits) expect(next(), what).toEqual([{clip: 3, from: 0, seconds: .3}]);
      expect(element.playing).toBe(true);
      element.remove();
      loads.length = 0;
    }
  });

  it('waits for the time the last one was put off to, unless a play() starts it at once', async () => {
    for (const command of ['none', 'play()', 'another clip']) {
      const element = await mountWithHistory('is paused');
      void element.play(page.currentTime + .8);
      await page.pass(.3);
      element.clip = clipOf(3);
      await page.pass(.1);
      if (command === 'play()') void element.play();
      if (command === 'another clip') element.clip = clipOf(4);
      await page.pass(.35);
      expect(page.heard(), command).toEqual(command === 'play()' ? [expect.objectContaining({clip: 3, from: 0})] : []);
      await page.pass(.35);
      if (command !== 'play()') expect(page.heard(), command).toEqual([{clip: command === 'none' ? 3 : 4, from: 0, seconds: .3}]);
      // The time has passed: what comes now plays at once.
      element.clip = clipOf(5);
      await page.pass(.3);
      expect(page.heard().at(-1), command).toMatchObject({clip: 5, from: 0});
      element.remove();
    }
  });

  it('plays the last of several clips', async () => {
    const element = await mountWithHistory('is paused');
    element.clip = clipOf(3);
    void element.play();
    element.clip = clipOf(4);
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 0})]);
  });

  it('plays what load() decoded, each time', async () => {
    const element = mount();
    for (const seconds of [2, 3, 1.5]) {
      const loaded = element.load(new ArrayBuffer(8));
      loads.at(-1)!.resolve(clipOf(seconds));
      await loaded;
      void element.play();
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: seconds, from: 0})]);
      element.pause();
    }
  });

  it('plays a clip set before the context', async () => {
    const element = document.createElement('audio-player') as AudioPlayerElement;
    vi.stubGlobal('AudioContext', class { constructor() { return new ListeningContext(); } });
    document.body.append(element);
    element.clip = clipOf(3);
    element.audioContext = page.audio;
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
    vi.unstubAllGlobals();
  });

  it.each(['webaudio:sourcechange', 'webaudio:playerchange'])('plays it from a %s listener', async (event) => {
    const element = mount();
    element.addEventListener(event, () => { void element.play(); });
    if (event === 'webaudio:sourcechange') element.clip = clipOf(3);
    else { element.clip = clipOf(3); await settle(); element.setAttribute('engine', 'buffer'); }
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
    element.clip = clipOf(4);
    await page.pass(.5);
    expect(page.heard().at(-1)).toMatchObject({clip: 4, from: 0});
  });

  it('waits for the next src, told by the element or by its Session', async () => {
    for (const by of ['element', 'Session']) {
      const element = await mountWithHistory('is paused');
      element.setAttribute('src', 'next.wav');
      void (by === 'element' ? element.play() : element.sessionTransport!.play());
      await page.pass(.2);
      expect(page.heard(), by).toEqual([]);
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard(), by).toEqual([expect.objectContaining({clip: 3, from: 0})]);
      element.remove();
    }
  });

  describe('while the last one sounds until the next one has loaded', () => {
    const ways: Record<string, (element: AudioPlayerElement) => void> = {
      src: (element) => { element.setAttribute('src', `${loads.length}.wav`); },
      'load()': (element) => { element.load(new ArrayBuffer(8)).catch(() => {}); },
    };

    it.each(Object.entries(ways))('starts it where a seek puts it, and leaves the last one alone: %s', async (_way, ask) => {
      const element = await mountWithHistory('plays');
      ask(element);
      // The page may let a framework set the source first.
      await Promise.resolve();
      element.seek(2);
      await page.pass(.5);
      expect(page.heard()).toEqual([{clip: 2, from: 1, seconds: .5}]);
      expect(element.seconds).toBeCloseTo(1.5, 1);
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 2});
      // The seek was meant for that one only.
      ask(element);
      loads.at(-1)!.resolve(clipOf(5));
      await page.pass(.5);
      expect(page.heard().at(-1)).toMatchObject({clip: 5, from: 0});
    });

    it.each(Object.entries(ways))('leaves the last one alone when play() is given with it: %s', async (_way, ask) => {
      const element = await mountWithHistory('plays');
      ask(element);
      let started = false;
      void element.play().then(() => { started = true; });
      await page.pass(.4);
      element.seek(.5);
      await page.pass(.3);
      expect(page.heard()).toEqual([{clip: 2, from: 1, seconds: .4}, expect.objectContaining({clip: 2, from: .5})]);
      expect(started).toBe(false);
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 0});
      expect(started).toBe(true);
      expect(element.playing).toBe(true);
    });

    it.each(Object.entries(ways))('leaves the last one alone when play() is given just before it: %s', async (_way, ask) => {
      // A framework that carries out what a handler has set does so a moment after the handler.
      for (const later of [0, 1, 4]) {
        const element = await mountWithHistory('plays');
        let started = false;
        void element.play().then(() => { started = true; });
        for (let turn = 0; turn < later; turn++) await Promise.resolve();
        ask(element);
        await page.pass(.6);
        expect(page.heard(), `${later} turns later`).toEqual([{clip: 2, from: 1, seconds: .6}]);
        if (!later) expect(started).toBe(false);
        loads.at(-1)!.resolve(clipOf(3));
        await page.pass(.5);
        expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 0});
        expect(started).toBe(true);
        expect(element.playing).toBe(true);
        element.remove();
      }
    });

    it('leaves the players around it alone, whether it comes or not, and whether play() is given before or after', async () => {
      for (const order of ['src, play()', 'play(), src']) {
        const outer = mount();
        const [first, second] = [4, 5].map((seconds) => {
          const element = document.createElement('audio-player') as AudioPlayerElement;
          element.clip = clipOf(seconds);
          return outer.appendChild(element);
        });
        await outer.play();
        await page.pass(1.06);
        page.heard();
        for (const comes of [false, true]) {
          const ask = () => first!.setAttribute('src', `${loads.length}.wav`);
          // The one that has failed is withdrawn first, or a start would fail with it once more.
          if (comes) first!.removeAttribute('src');
          if (order === 'src, play()') ask();
          const started = first!.play().then(() => 'plays', (error: Error) => error.message);
          if (order === 'play(), src') ask();
          await page.pass(.3);
          expect(page.heard(), order).toEqual([4, 5].map((clip) => ({clip, from: comes ? 1.6 : 1, seconds: .3})));
          if (comes) loads.at(-1)!.resolve(clipOf(6)); else loads.at(-1)!.reject(new Error('404'));
          await page.pass(.3);
          expect(await started).toBe(comes ? 'plays' : '404');
          expect(page.heard().filter(({seconds}) => seconds)).toEqual([comes ? 6 : 4, 5].map((clip) => (
            {clip, from: expect.closeTo(comes ? 1.9 : 1.3, 1), seconds: expect.closeTo(.3, 1)})).sort((a, b) => a.clip - b.clip));
        }
        expect(second!.playing).toBe(true);
        outer.remove();
      }
    });

    it.each<[string, (element: AudioPlayerElement) => void, number, boolean]>([
      ['seek(1) then seek(2)', (element) => { element.seek(1); element.seek(2); }, 2, true],
      ['seek(2) then play()', (element) => { element.seek(2); void element.play(); }, 2, true],
      ['play() then seek(2)', (element) => { void element.play(); element.seek(2); }, 2, true],
      ['seek(2) then pause()', (element) => { element.seek(2); element.pause(); }, 2, false],
      ['pause() then seek(2)', (element) => { element.pause(); element.seek(2); }, 2, false],
      ['seek(2) then stop()', (element) => { element.seek(2); element.stop(); }, 0, false],
      ['stop() then seek(2)', (element) => { element.stop(); element.seek(2); }, 2, false],
      ['seek(2), and later pause() and seek(1)', (element) => { element.seek(2); setTimeout(() => { element.pause(); element.seek(1); }, 100); }, 1, false],
      ['seek(2), and later pause() and play()', (element) => { element.seek(2); setTimeout(() => { element.pause(); void element.play(); }, 100); }, 2, true],
    ])('carries out %s in that order', async (_name, command, from, plays) => {
      const element = await mountWithHistory('plays');
      element.setAttribute('src', 'next.wav');
      command(element);
      await page.pass(.3);
      page.heard();
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(element.playing).toBe(plays);
      if (!plays) { expect(element.seconds).toBe(from); void element.play(); await page.pass(.5); }
      expect(page.heard().at(-1)).toMatchObject({clip: 3, from});
    });

    it('starts it where a seek of its Session put both', async () => {
      const element = await mountWithHistory('plays');
      element.setAttribute('src', 'next.wav');
      void element.sessionTransport!.seek(1.5);
      await page.pass(.3);
      expect(page.heard().at(-1)).toMatchObject({clip: 2, from: 1.5});
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 1.5});
    });

    it('starts it there although the last one has ended meanwhile', async () => {
      const element = await mountWithHistory('plays');
      element.setAttribute('src', 'slow.wav');
      element.seek(2);
      await page.pass(1.5);
      expect(page.heard()).toEqual([{clip: 2, from: 1, seconds: 1}]);
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 2})]);
    });

    it('is for the next one in a later turn too, once the last one is over', async () => {
      const element = await mountWithHistory('plays');
      element.setAttribute('src', 'slow.wav');
      await page.pass(1.5);
      expect(page.heard()).toEqual([{clip: 2, from: 1, seconds: 1}]);
      element.seek(1.5);
      await page.pass(.3);
      expect(page.heard()).toEqual([]);
      expect([element.playing, element.waiting]).toEqual([false, true]);
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 1.5})]);
    });

    it('moves what sounds in a later turn', async () => {
      const element = await mountWithHistory('plays');
      element.setAttribute('src', 'next.wav');
      await settle();
      element.seek(1.5);
      await page.pass(.3);
      expect(page.heard().at(-1)).toMatchObject({clip: 2, from: 1.5});
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.5);
      expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 0});
    });

    it.each<[string, string]>([['engine', 'buffer'], ['format', 'wav']])('moves what sounds in the turn that changes the %s, too', async (name, value) => {
      for (const seekFirst of [false, true]) {
        const element = await mountWithHistory('plays');
        element.setAttribute('src', 'next.wav');
        await page.pass(.1);
        page.heard();
        if (seekFirst) element.seek(1.5);
        element.setAttribute(name, value);
        if (!seekFirst) element.seek(1.5);
        await page.pass(.3);
        expect(page.heard().at(-1), `the seek ${seekFirst ? 'before' : 'after'} it`).toMatchObject({clip: 2, from: 1.5});
        loads.at(-1)!.resolve(clipOf(3));
        await page.pass(.5);
        expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 0});
        element.remove();
      }
    });

    it.each<[string, (element: AudioPlayerElement) => void]>([
      ['is withdrawn', (element) => { element.removeAttribute('src'); }],
      ['fails', () => { loads.at(-1)!.reject(new Error('404')); }],
      ['makes way for a clip', (element) => { element.clip = clipOf(5); }],
      ['makes way for another src', (element) => { element.setAttribute('src', 'another.wav'); loads.at(-1)!.resolve(clipOf(5)); }],
    ])('forgets the seek with a source that %s', async (how, giveUp) => {
      const element = await mountWithHistory('plays');
      element.setAttribute('src', 'next.wav');
      element.seek(2);
      await page.pass(.3);
      expect(page.heard()).toEqual([{clip: 2, from: 1, seconds: .3}]);
      giveUp(element);
      await page.pass(.3);
      if (how.startsWith('makes way')) expect(page.heard().at(-1)).toMatchObject({clip: 5, from: 0});
      else {
        expect(page.heard()).toEqual([{clip: 2, from: 1.3, seconds: .3}]);
        element.setAttribute('src', 'last.wav');
        loads.at(-1)!.resolve(clipOf(5));
        await page.pass(.3);
        expect(page.heard().at(-1)).toMatchObject({clip: 5, from: 0});
      }
    });

    it('moves the song that is only loaded again, at once', async () => {
      const element = mount({src: 'song.wav'});
      loads.at(-1)!.resolve(clipOf(4));
      await element.play();
      await page.pass(1.06);
      page.heard();
      element.setAttribute('format', 'wav');
      element.seek(2);
      await page.pass(.5);
      expect(page.heard().at(-1)).toMatchObject({clip: 4, from: 2});
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.3);
      expect(page.heard().at(-1)!.clip).toBe(3);
      expect(page.heard().at(-1)?.from ?? element.seconds).toBeGreaterThan(2.4);
    });
  });

  it('plays a borrowed player’s next clip', async () => {
    const borrowed = new AudioPlayer(clipOf(2), {audioContext: page.audio});
    const element = mount();
    element.player = borrowed;
    await element.play();
    await page.pass(1.06);
    page.heard();
    borrowed.setClip(clipOf(3));
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
    element.remove();
    borrowed.dispose();
  });

  it('begins a player anew that has played to its end before', async () => {
    const ended = async () => {
      const player = new AudioPlayer(clipOf(1), {audioContext: page.audio});
      await player.play();
      await page.pass(1.3);
      expect(player.seconds).toBe(1);
      page.heard();
      return player;
    };
    const first = mount(), given = await ended();
    first.player = given;
    expect(first.seconds).toBe(0);
    for (let press = 0; press < 2; press += 1) {
      await first.play();
      await page.pass(1.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 1, from: 0})]);
    }
    // Another element for the same player, as with a page that comes back.
    first.remove();
    const second = mount();
    second.player = given;
    await second.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 1, from: 0})]);
    second.remove();
    // It takes the place of a clip that sounds, and plays on from its own start.
    const third = mount(), next = await ended();
    third.clip = clipOf(4);
    await third.play();
    await page.pass(.56);
    page.heard();
    third.player = next;
    await page.pass(.5);
    expect(page.heard().at(-1)).toMatchObject({clip: 1, from: 0});
    third.remove();
    given.dispose();
    next.dispose();
  });

  it('plays a player that comes from another element, even while that one was starting it', async () => {
    const borrowed = new AudioPlayer(clipOf(4), {audioContext: page.audio});
    const errors = vi.fn();
    document.body.addEventListener('webaudio:error', errors);
    const [first, second] = [mount(), mount()];
    first.player = borrowed;
    void first.play();
    first.player = undefined;
    second.player = borrowed;
    void second.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 0})]);
    expect(second.sessionTransport!.snapshot).toMatchObject({paused: false, participantCount: 1});
    // Its place goes with it.
    second.pause();
    second.player = undefined;
    first.player = borrowed;
    void first.play();
    await page.pass(.5);
    expect(page.heard().at(-1)).toMatchObject({clip: 4, from: .45});
    expect(errors).not.toHaveBeenCalled();
    document.body.removeEventListener('webaudio:error', errors);
  });
});

describe('a next source that does not come', () => {
  const told: Record<string, (element: AudioPlayerElement) => void> = {
    'nothing': () => {},
    'seek(2)': (element) => { element.seek(2); },
    'play()': (element) => { element.play().catch(() => {}); },
    'seek(2) and play()': (element) => { element.seek(2); element.play().catch(() => {}); },
    'play() and seek(2)': (element) => { element.play().catch(() => {}); element.seek(2); },
    'play() from the Session': (element) => { element.sessionTransport!.play().catch(() => {}); },
  };

  it.each(Object.keys(told))('leaves the last one where it stood, whatever it was told: %s', async (command) => {
    for (const end of ['withdrawn', 'failed', 'withdrawn after another one']) for (const history of ['is paused', 'has ended']) {
      const element = mount();
      element.clip = clipOf(2);
      await HISTORIES[history]!(element);
      page.heard();
      element.setAttribute('src', 'next.wav');
      told[command]!(element);
      await page.pass(.2);
      if (end === 'withdrawn after another one') { element.setAttribute('src', 'another.wav'); await page.pass(.1); }
      if (end === 'failed') loads.at(-1)!.reject(new Error('404')); else element.removeAttribute('src');
      await page.pass(.5);
      const what = `${history}, ${end}`, ended = history === 'has ended';
      expect(page.heard(), what).toEqual([]);
      expect(element.playing, what).toBe(false);
      if (ended) expect([0, 2], what).toContain(element.seconds); else expect(element.seconds, what).toBeCloseTo(1, 2);
      if (end === 'failed') {
        await expect(element.play(), what).rejects.toThrow('404');
        element.removeAttribute('src');
      }
      await Promise.all([element.play(), page.pass(.5)]);
      expect(page.heard(), what).toEqual([expect.objectContaining({clip: 2, from: ended ? 0 : 1})]);
      element.remove();
    }
  });

  it.each([undefined, 2])('is tried again where its player is moved to when it has failed, beside the clip %s', async (last) => {
    for (const comes of [true, false]) {
      const element = mount();
      if (last) element.clip = clipOf(last);
      await settle();
      element.setAttribute('src', 'next.wav');
      element.seek(1);
      await settle();
      loads.at(-1)!.reject(new Error('404'));
      await settle();
      await expect(element.play()).rejects.toThrow('404');
      page.heard();
      document.body.appendChild(document.createElement('section')).append(element);
      await settle();
      const started = Promise.allSettled([element.play()]);
      await page.pass(.3);
      expect(page.heard()).toEqual([]);
      if (comes) loads.at(-1)!.resolve(clipOf(3)); else loads.at(-1)!.reject(new Error('404 again'));
      await page.pass(.5);
      expect(await started).toEqual([comes ? expect.objectContaining({status: 'fulfilled'}) : {status: 'rejected', reason: new Error('404 again')}]);
      // What the first attempt was told went with it.
      expect(page.heard()).toEqual(comes ? [expect.objectContaining({clip: 3, from: 0})] : []);
      element.remove();
    }
  });

  it.each(['nothing', 'play()'])('lets the last one play on to its end when it has failed, whatever it was told: %s', async (command) => {
    const element = mount();
    const ends = vi.fn();
    element.addEventListener('webaudio:end', ends);
    element.clip = clipOf(2);
    await element.play();
    await page.pass(1.06);
    page.heard();
    element.setAttribute('src', 'next.wav');
    told[command]!(element);
    await page.pass(.2);
    loads[0]!.reject(new Error('404'));
    await settle();
    await expect(element.play()).rejects.toThrow('404');
    await expect(element.preload()).rejects.toThrow('404');
    await page.pass(1.5);
    expect(page.heard()).toEqual([{clip: 2, from: 1, seconds: 1}]);
    expect(ends).toHaveBeenCalledOnce();
    expect(element.playing).toBe(false);
    expect(button(element).getAttribute('aria-label')).toBe('Play');
    element.removeAttribute('src');
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 2, from: 0})]);
  });

  it.each<[string, (element: AudioPlayerElement) => void]>([
    ['nothing', () => {}],
    ['seek(1)', (element) => { element.seek(1); }],
    ['pause()', (element) => { element.pause(); }],
    ['pause() and play()', (element) => { element.pause(); element.play().catch(() => {}); }],
  ])('leaves the last one to start over when that has ended meanwhile, whatever was told then: %s', async (_name, tell) => {
    for (const end of ['withdrawn', 'failed']) {
      const element = mount();
      element.clip = clipOf(2);
      await element.play();
      await page.pass(1.06);
      element.setAttribute('src', 'slow.wav');
      await page.pass(1.5);
      page.heard();
      tell(element);
      await page.pass(.2);
      if (end === 'failed') loads.at(-1)!.reject(new Error('404'));
      element.removeAttribute('src');
      await page.pass(.5);
      expect(page.heard(), end).toEqual([]);
      expect(element.playing, end).toBe(false);
      await Promise.all([element.play(), page.pass(.5)]);
      expect(page.heard(), end).toEqual([expect.objectContaining({clip: 2, from: 0})]);
      element.remove();
    }
  });

  it('leaves the player at rest when the last one had ended before', async () => {
    for (const comes of [false, true]) {
      const element = mount();
      element.clip = clipOf(1);
      onEnd(element, () => { element.setAttribute('src', 'next.wav'); });
      await element.play();
      await page.pass(2);
      const rests = () => {
        expect(element.playing).toBe(false);
        expect(button(element).getAttribute('aria-label')).toBe('Play');
        expect(element.sessionTransport!.snapshot.paused).toBe(true);
      };
      rests();
      if (comes) loads.at(-1)!.resolve(clipOf(3)); else loads.at(-1)!.reject(new Error('404'));
      await page.pass(.5);
      rests();
      expect(page.heard()).toEqual([{clip: 1, from: 0, seconds: 1}]);
      element.remove();
    }
  });

  it('fails the start that waited for it, and an earlier one does not play the last source', async () => {
    const element = mount();
    element.clip = clipOf(4);
    element.setAttribute('src', 'next.wav');
    const starts = [element.play(), element.play()].map((start) => start.then(() => 'over', (error: Error) => error.message));
    await page.pass(.1);
    loads[0]!.reject(new Error('404'));
    await page.pass(.5);
    expect((await Promise.all(starts))[1]).toBe('404');
    expect(page.heard()).toEqual([]);
    expect(element.playing).toBe(false);
  });

  it('does not take a start along that the last one was given before, nor its time', async () => {
    for (const putOff of [false, true]) {
      const element = mount();
      element.clip = clipOf(4);
      element.seek(1);
      await settle();
      void element.play(putOff ? page.currentTime + .5 : undefined);
      element.setAttribute('src', 'next.wav');
      element.seek(2);
      element.removeAttribute('src');
      await page.pass(.45);
      expect(page.heard()).toEqual(putOff ? [] : [expect.objectContaining({clip: 4, from: 1})]);
      if (putOff) { await page.pass(.35); expect(page.heard()).toEqual([{clip: 4, from: 1, seconds: .3}]); }
      element.remove();
    }
  });

  it('keeps a later seek of the last one, once it has failed', async () => {
    const element = mount();
    element.clip = clipOf(4);
    element.setAttribute('src', 'next.wav');
    element.seek(2);
    await settle();
    loads[0]!.reject(new Error('404'));
    await settle();
    expect(element.seconds).toBe(0);
    element.seek(3);
    element.removeAttribute('src');
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 3})]);
  });
});

describe('the place of an <audio-player> that keeps its clip', () => {
  const played = async (attributes?: Record<string, string>) => {
    const element = mount(attributes);
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1.06);
    page.heard();
    return element;
  };
  const elsewhere = () => document.body.appendChild(document.createElement('section'));

  it.each<[string, (element: AudioPlayerElement) => void]>([
    ['a move in the page', (element) => { elsewhere().append(element); }],
    ['a removal and a return', (element) => { element.remove(); document.body.append(element); }],
    ['another context', (element) => {
      const next = new ListeningContext();
      next.currentTime = page.currentTime;
      page = next;
      element.audioContext = next.audio;
    }],
    ['a Session of its own', (element) => { element.setAttribute('session', 'local'); }],
  ])('survives %s', async (_name, change) => {
    for (const preload of ['', 'none']) {
      const element = await played({preload});
      change(element);
      expect(element.seconds).toBeCloseTo(1, 2);
      expect(element.playing).toBe(false);
      void element.play();
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 1})]);
      expect(element.seconds).toBeCloseTo(1.44, 1);
      element.remove();
    }
  });

  it.each<[string, Record<string, string>]>([
    ['its rate', {rate: '1.5'}],
    ['its loop region', {loop: '1,8'}],
    ['nothing', {}],
  ])('survives several changes in one turn, before its Session has carried out %s', async (_what, attributes) => {
    const twice = (change: (element: AudioPlayerElement) => void) => (element: AudioPlayerElement) => { change(element); change(element); };
    for (const [how, change] of Object.entries<(element: AudioPlayerElement) => void>({
      'moved twice': twice((element) => { elsewhere().append(element); }),
      'its section moved twice': twice((element) => { elsewhere().append(element.parentElement!); }),
      'moved and given its context again': (element) => { elsewhere().append(element); element.audioContext = undefined; element.audioContext = page.audio; },
      'its session attribute set and removed': (element) => { element.setAttribute('session', 'local'); element.removeAttribute('session'); },
    })) {
      const element = create(attributes);
      elsewhere().append(element);
      element.clip = clipOf(9);
      element.seek(4);
      await page.pass(.1);
      change(element);
      expect(element.seconds, how).toBe(4);
      await page.pass(.1);
      expect(element.seconds, how).toBe(4);
      void element.play();
      await page.pass(.5);
      expect(page.heard(), how).toEqual([expect.objectContaining({clip: 9, from: 4})]);
      element.remove();
    }
  });

  it.each<[string, (element: AudioPlayerElement) => void, number]>([
    ['seek(2) and seek(5)', (element) => { element.seek(2); element.seek(5); }, 5],
    ['a rate and seek(5)', (element) => { element.rate = 1.5; element.seek(5); }, 5],
    ['seek(5) and stop()', (element) => { element.seek(5); element.stop(); }, 0],
    ['stop() and seek(5)', (element) => { element.stop(); element.seek(5); }, 5],
    ['a loop region and a seek beyond it', (element) => { element.setAttribute('loop', '1,4'); element.seek(5); }, 2],
  ])('is where it was told to go in the turn of a move: %s', async (_name, tell, to) => {
    for (const plays of [false, true]) {
      const element = mount();
      element.clip = clipOf(9);
      if (plays) await element.play();
      await page.pass(1.06);
      page.heard();
      tell(element);
      elsewhere().append(element);
      expect(element.seconds).toBe(to);
      void element.play();
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 9, from: to})]);
      element.remove();
    }
  });

  it.each<[string, boolean, (element: AudioPlayerElement, session: ModuleSession) => unknown, number]>([
    ['the Session is told another one', false, (_element, session) => session.seek(1), 1],
    ['the Session is told another one', true, (_element, session) => session.seek(1), 1],
    ['the Session is stopped', false, (_element, session) => session.stop(), 0],
    ['the src that was to start there fails', false, async (element) => {
      element.clip = clipOf(5);
      element.setAttribute('src', 'next.wav');
      element.seek(2);
      await settle();
      loads[0]!.reject(new Error('404'));
    }, 0],
  ])('is that of its Session as long as it has not joined that: %s, nested %s', async (_name, nested, tell, to) => {
    const element = create({preload: 'none'}), outer = nested ? mount({preload: 'none'}) : element;
    if (nested) { outer.clip = clipOf(9); outer.append(element); } else document.body.append(element);
    element.clip = clipOf(4);
    await settle();
    element.seek(2);
    await settle();
    expect(element.seconds).toBe(2);
    await tell(element, outer.sessionTransport!);
    await settle();
    expect(element.seconds).toBe(to);
    element.removeAttribute('src');
    void outer.play();
    await page.pass(.5);
    expect(page.heard()[0]).toMatchObject({clip: element.clip!.duration, from: to});
  });

  const stream = (clip: AudioClip) => {
    const element = document.createElement('stream-player') as AudioPlayerElement;
    for (const [name, value] of Object.entries({engine: 'media', preload: 'none'})) element.setAttribute(name, value);
    element.audioContext = page.audio;
    document.body.append(element);
    element.clip = clip;
    return element;
  };

  it('is told of a stream whose file has not begun to load, also after a move', async () => {
    const element = stream(createAudioClip({sampleRate: 44_100, length: 0, numberOfChannels: 2, sourceUrl: '/song.mp3'}));
    await settle();
    element.seek(30);
    expect([element.duration, element.seconds]).toEqual([0, 30]);
    await settle();
    elsewhere().append(element);
    expect(element.seconds).toBe(30);
  });

  it('is that of a stream itself once it has joined: where it is put at rest, and its end', async () => {
    const element = stream(songOf(2));
    void element.play();
    await page.pass(1.06);
    element.pause();
    element.seek(1.5);
    expect(element.seconds).toBe(1.5);
    await settle();
    expect(element.seconds).toBe(1.5);
    void element.play();
    await page.pass(1);
    expect(element.playing).toBe(false);
    expect(element.seconds).toBe(2);
    void element.play();
    await page.pass(.5);
    expect(page.heard().at(-1)).toMatchObject({clip: 2, from: 0});
  });

  it('is kept for the members of a container that is moved', async () => {
    const element = mount();
    for (const seconds of [4, 5]) {
      const member = document.createElement('audio-player') as AudioPlayerElement;
      member.clip = clipOf(seconds);
      element.append(member);
    }
    await element.play();
    await page.pass(1.06);
    page.heard();
    elsewhere().append(element);
    expect(element.seconds).toBeCloseTo(1, 2);
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 1}), expect.objectContaining({clip: 5, from: 1})]);
  });

  it('is the start again after the end', async () => {
    const element = await played();
    await page.pass(4);
    page.heard();
    elsewhere().append(element);
    expect(element.seconds).toBe(0);
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 0})]);
  });

  it('is not the place of a clip set while it was out of the page', async () => {
    const element = await played();
    element.remove();
    element.clip = clipOf(3);
    document.body.append(element);
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
  });

  it('is forgotten with a clip that is taken away while it is out of the page', async () => {
    const element = await played();
    const {clip} = element;
    element.remove();
    element.clip = undefined;
    document.body.append(element);
    element.clip = clip;
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 0})]);
  });

  it('is that of a src that still loads, which begins again, and not of a load() input, which does not', async () => {
    for (const input of ['src', 'load()']) {
      const element = mount();
      if (input === 'src') element.setAttribute('src', 'song.wav'); else void element.load(new ArrayBuffer(8));
      element.seek(1.5);
      await settle();
      elsewhere().append(element);
      expect(element.seconds, input).toBe(input === 'src' ? 1.5 : 0);
      if (input === 'src') loads.at(-1)!.resolve(clipOf(3)); else element.clip = clipOf(3);
      await settle();
      void element.play();
      await page.pass(.5);
      expect(page.heard(), input).toEqual([expect.objectContaining({clip: 3, from: input === 'src' ? 1.5 : 0})]);
      element.remove();
    }
  });

  it.each<[string, (element: AudioPlayerElement) => void]>([
    ['a move in the page', (element) => { elsewhere().append(element); }],
    ['another context', (element) => {
      const next = new ListeningContext();
      next.currentTime = page.currentTime;
      page = next;
      element.audioContext = next.audio;
    }],
  ])('and that of the src that loads beside it survive %s', async (_name, change) => {
    for (const plays of [true, false]) for (const to of [undefined, 2]) {
      const element = await played();
      if (!plays) element.pause();
      element.setAttribute('src', `${loads.length}.wav`);
      if (to !== undefined) element.seek(to);
      await page.pass(.2);
      page.heard();
      const at = plays ? 1.2 : 1;
      change(element);
      await page.pass(.2);
      expect(page.heard()).toEqual([]);
      expect(element.seconds).toBeCloseTo(at, 1);
      loads.at(-1)!.resolve(clipOf(3));
      await page.pass(.2);
      expect(element.seconds).toBe(to ?? 0);
      expect(element.playing).toBe(false);
      void element.play();
      await page.pass(.5);
      expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: to ?? 0})]);
      element.remove();
    }
  });

  it.each<[string, (element: AudioPlayerElement) => void, boolean]>([
    ['is moved in the page', (element) => { element.parentElement!.appendChild(document.createElement('div')).append(element); }, true],
    ['leaves the Session', (element) => { element.setAttribute('session', 'local'); }, false],
  ])('is that of its Session for a nested player that %s, and for the src that loads beside its clip', async (_name, change, stays) => {
    const outer = mount();
    outer.clip = clipOf(9);
    const element = document.createElement('audio-player') as AudioPlayerElement;
    element.clip = clipOf(4);
    outer.append(element);
    await outer.play();
    await page.pass(1.06);
    element.setAttribute('src', 'next.wav');
    await page.pass(.2);
    page.heard();
    change(element);
    await page.pass(.3);
    expect(page.heard().filter(({clip, seconds}) => clip === 4 && seconds)).toEqual(stays ? [expect.objectContaining({clip: 4, from: 1.2})] : []);
    loads.at(-1)!.resolve(clipOf(3));
    await page.pass(.3);
    expect(page.heard().filter(({clip}) => clip === 3)).toEqual(stays ? [expect.objectContaining({clip: 3, from: 1.5})] : []);
    expect(element.playing).toBe(stays);
    expect(element.seconds).toBeCloseTo(stays ? outer.seconds : 0, 6);
    void element.play();
    await page.pass(.4);
    expect(page.heard().map(({clip}) => clip).sort()).toEqual([3, 9]);
    expect(outer.playing).toBe(true);
  });

  it('is not that of a src that still loads when the scope around it changes', async () => {
    const outer = mount();
    const nest = (attributes: Record<string, string>) => {
      const element = document.createElement('audio-player') as AudioPlayerElement;
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      return outer.appendChild(element);
    };
    const element = nest({session: 'local'});
    element.clip = clipOf(4);
    await element.play();
    await page.pass(1.06);
    element.pause();
    page.heard();
    element.setAttribute('src', 'next.wav');
    const elsewhere = new ListeningContext();
    elsewhere.currentTime = page.currentTime;
    page = elsewhere;
    outer.audioContext = elsewhere.audio;
    expect(element.seconds).toBeCloseTo(1, 2);
    loads.at(-1)!.resolve(clipOf(3));
    await settle();
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
    // Without a clip before it, what is given up leaves nothing to start.
    element.remove();
    const first = nest({session: 'local', src: 'song.wav'});
    outer.audioContext = new ListeningContext().audio;
    void first.play();
    first.removeAttribute('src');
    await page.pass(1);
    expect(first.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
  });

  it('is shown and kept by an engine chosen while it is paused', async () => {
    const element = await played({preload: 'none'});
    element.pause();
    element.setAttribute('engine', 'buffer');
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    expect(element.seconds).toBeCloseTo(1, 2);
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 1})]);
  });

  it('is that of an edited document too', async () => {
    const element = mount();
    const editor = createAudioClipEditor(clipOf(4));
    element.editor = editor;
    await element.waitForDocumentRevision(editor.getSnapshot());
    await element.play();
    await page.pass(1.06);
    page.heard();
    elsewhere().append(element);
    await element.waitForDocumentRevision(editor.getSnapshot());
    await settle();
    expect(element.seconds).toBeCloseTo(1, 2);
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 1})]);
  });

  it('goes on from there at the rate and in the loop an edited document is given while it plays, as a clip does', async () => {
    const element = mount();
    const editor = createAudioClipEditor(clipOf(4));
    element.editor = editor;
    await element.waitForDocumentRevision(editor.getSnapshot());
    void element.play();
    await page.pass(1.06);
    element.rate = 2;
    await page.pass(1);
    expect(element.seconds).toBeCloseTo(3, 1);
    expect(element.sessionTransport!.snapshot.rate).toBe(2);
    element.setAttribute('loop', '2.5,3.5');
    await page.pass(1);
    expect(element.playing).toBe(true);
    expect(element.sessionTransport!.position).toBeLessThan(3.5);
    // Without its loop it ends, and the Session with it.
    element.removeAttribute('loop');
    await page.pass(1);
    expect(element.sessionTransport!.snapshot).toMatchObject({paused: true, loop: null});
  });

  it('survives an engine change that has to load the src again', async () => {
    const element = mount({src: 'song.wav'});
    loads[0]!.resolve(clipOf(4));
    await settle();
    await element.play();
    await page.pass(1.06);
    element.pause();
    page.heard();
    element.setAttribute('format', 'wav');
    loads.at(-1)!.resolve(clipOf(4));
    await settle();
    expect(element.seconds).toBeCloseTo(1, 2);
    void element.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 1})]);
  });

  it.each<[string, (element: AudioPlayerElement) => void, number | undefined]>([
    ['nothing', () => {}, undefined],
    ['play()', (element) => { void element.play(); }, 0],
    ['seek(1)', (element) => { element.seek(1); }, undefined],
    ['seek(1) and play()', (element) => { element.seek(1); void element.play(); }, 1],
  ])('is the start again when it ends while the src is loaded again, which tells no second end: %s', async (_name, tell, from) => {
    const element = mount({src: 'song.wav'});
    const ends = vi.fn();
    element.addEventListener('webaudio:end', ends);
    loads[0]!.resolve(clipOf(2));
    await element.play();
    await page.pass(1.56);
    element.setAttribute('format', 'wav');
    await page.pass(1);
    expect(ends).toHaveBeenCalledOnce();
    page.heard();
    tell(element);
    await page.pass(.2);
    loads.at(-1)!.resolve(clipOf(2.5));
    await page.pass(.5);
    expect(page.heard()).toEqual(from === undefined ? [] : [expect.objectContaining({clip: 2.5, from})]);
    expect(element.playing).toBe(from !== undefined);
    expect(ends).toHaveBeenCalledOnce();
  });
});
