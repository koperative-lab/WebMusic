// @vitest-environment jsdom
// The commands of an <audio-playlist> that an <audio-player> plays, judged by
// what is heard and by what the player's Session says: they are the same as
// the player's own.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioPlaylistElement, defineAudioPlaylistElement} from '../../src/play/element/audio-playlist';
import type {AudioClip} from '../../src/core';
import type {AudioPlaylist} from '../../src/play/headless/playlist';
import {ListeningContext, clipOf} from './listening-context';

/** The loads under way, by their URL; the test brings them. */
const loads = new Map<string, (clip: AudioClip) => void>();
vi.mock('../../src/io/load', () => {
  const load = vi.fn((url: string) => new Promise<AudioClip>((resolve) => { loads.set(url, resolve); }));
  return {loadClipFromUrl: load, loadClip: load};
});
defineAudioPlayerElement();
defineAudioPlaylistElement();

let page: ListeningContext;
const settle = () => vi.advanceTimersByTimeAsync(0);
const entries = (...lengths: number[]) => lengths.map((seconds) => ({id: `${seconds} s`, clip: clipOf(seconds)}));
const make = (attributes: Record<string, string> = {}) => {
  const player = document.createElement('audio-player') as AudioPlayerElement;
  const list = document.createElement('audio-playlist') as AudioPlaylistElement;
  player.id = 'deck';
  player.audioContext = page.audio;
  for (const [name, value] of Object.entries(attributes)) list.setAttribute(name, value);
  return {player, list};
};
/** A list of 4 s and 3 s, in the player or beside it. */
const pair = async (where: string) => {
  const {player, list} = make(where === 'inside' ? {} : {input: '#deck'});
  list.entries = entries(4, 3);
  if (where === 'inside') player.append(list);
  document.body.append(player);
  if (where !== 'inside') document.body.append(list);
  await settle();
  return {player, list};
};

beforeEach(() => {
  vi.useFakeTimers();
  page = new ListeningContext();
});
afterEach(() => {
  document.body.replaceChildren();
  loads.clear();
  vi.useRealTimers();
});

describe.each(['inside', 'beside'])('an <audio-playlist> %s its <audio-player>', (where) => {
  it('starts the Session of the player, with every member', async () => {
    const {player, list} = await pair(where), other = make().player;
    other.id = 'other';
    other.clip = clipOf(5);
    player.append(other);
    await settle();
    void list.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}, {clip: 5, from: 0, seconds: 1}]);
    expect(player.playing).toBe(true);
    expect(player.sessionTransport!.clock.paused).toBe(false);
  });

  it('pauses it and goes on from there', async () => {
    const {player, list} = await pair(where);
    void player.play();
    await page.pass(1.06);
    list.pause();
    await page.pass(1);
    expect(player.playing).toBe(false);
    expect(player.seconds).toBeCloseTo(1, 1);
    void list.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}, {clip: 4, from: 1, seconds: 1}]);
  });

  it('seeks it for good', async () => {
    const {player, list} = await pair(where);
    void player.play();
    await page.pass(1.06);
    list.seek(2.5);
    await settle();
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}, {clip: 4, from: 2.5, seconds: .95}]);
    expect(player.sessionTransport!.position).toBeCloseTo(3.45, 1);
  });

  it('stops it', async () => {
    const {player, list} = await pair(where), stopped = vi.fn(), commands: string[] = [];
    player.addEventListener('webaudio:stop', stopped);
    void player.play();
    await page.pass(1.06);
    player.sessionTransport!.subscribe((event) => { if (event.type === 'invalidate') commands.push(event.command.type); });
    list.stop();
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}]);
    expect(player.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
    expect(stopped).toHaveBeenCalledOnce();
    expect(commands).toEqual(['stop']);
  });
});

describe.each(['inside', 'beside'])('an <audio-player> with an <audio-playlist> %s it', (where) => {
  it('sets the rate the queue plays at, before and while it plays', async () => {
    const {player} = await pair(where);
    player.rate = 2;
    void player.play();
    await page.pass(1.06);
    expect(player.seconds).toBeCloseTo(2, 1);
    player.rate = .5;
    await page.pass(1);
    expect(player.seconds).toBeCloseTo(2.5, 1);
    // The next clip plays at it as well.
    player.clip = clipOf(5);
    page.heard();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
    expect(player.seconds).toBeCloseTo(.5, 1);
  });

  it.each([
    {what: 'another engine', change: ({player}: {player: AudioPlayerElement}) => { player.setAttribute('engine', 'buffer'); }},
    {what: 'a move in the page', change: ({player}: {player: AudioPlayerElement}) => { document.body.appendChild(document.createElement('section')).append(player); }},
    {what: 'a time out of the page', change: ({player}: {player: AudioPlayerElement}) => { player.remove(); document.body.append(player); }},
    {what: 'another context', change: ({player}: {player: AudioPlayerElement}) => { player.audioContext = undefined; player.audioContext = page.audio; }},
    {what: 'another engine for the queue', change: ({list}: {list: AudioPlaylistElement}) => { list.setAttribute('engine', 'buffer'); }},
    {what: 'a move of the queue', change: ({list}: {list: AudioPlaylistElement}) => { list.parentNode!.append(list); }},
  ])('keeps a clip it was given in the place of the queue over $what', async ({change}) => {
    const both = await pair(where), {player, list} = both;
    list.setAttribute('autoplay', '');
    await page.pass(.5);
    player.pause();
    player.clip = clipOf(5);
    change(both);
    await page.pass(.5);
    page.heard();
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
    // The queue comes back when it is asked for, where it stood.
    void list.play();
    await page.pass(1);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4})]);
  });

  it('keeps a loop of its own out of the Session, and says that the queue has one', async () => {
    const {player} = await pair(where), errors: string[] = [];
    player.addEventListener('webaudio:error', (event) => { errors.push((event as CustomEvent<Error>).detail.message); });
    player.loop = true;
    void player.play();
    await page.pass(1.06);
    player.pause();
    await page.pass(.5);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}]);
    expect(player.playing).toBe(false);
    expect(player.sessionTransport!.snapshot.loop).toBeNull();
    void player.play();
    // Behind the first entry comes the next one.
    await page.pass(4);
    expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 0});
    await page.pass(3);
    expect(player.playing).toBe(false);
    expect(errors).toEqual([expect.stringContaining('configure its queue')]);
  });

  it.each(['', '0.2,0.6'])('loops its clip with loop="%s", and not the queue in the place of that', async (loop) => {
    const {player, list} = make(where === 'inside' ? {} : {input: '#deck'});
    player.setAttribute('loop', loop);
    player.clip = clipOf(1);
    document.body.append(player);
    void player.play();
    await page.pass(2.56);
    expect(page.heard().length).toBeGreaterThan(2);
    list.entries = entries(2, .8);
    (where === 'inside' ? player : document.body).append(list);
    await settle();
    void player.play();
    await page.pass(4);
    // The queue ends, and the Session with it.
    expect(page.heard()).toEqual([expect.objectContaining({clip: 2, from: 0}), {clip: .8, from: 0, seconds: .8}]);
    expect(player.playing).toBe(false);
    expect(player.shadowRoot!.querySelector('button')!.getAttribute('aria-label')).toBe('Play');
    expect(player.sessionTransport!.snapshot).toMatchObject({paused: true, loop: null});
    // The next clip loops again.
    player.clip = clipOf(1);
    void player.play();
    await page.pass(2.56);
    expect(page.heard().length).toBeGreaterThan(2);
  });

  it('silences the queue when it lets go of it for no clip', async () => {
    const {player, list} = await pair(where);
    void player.play();
    await page.pass(1.06);
    page.heard();
    player.clip = undefined;
    await page.pass(1);
    expect(page.heard()).toEqual([]);
    expect(player.playing).toBe(false);
    void list.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4})]);
  });

  it('takes a clip in the place of the queue though another engine was asked for meanwhile', async () => {
    const {player} = await pair(where);
    player.setAttribute('engine', 'buffer');
    player.clip = clipOf(5);
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
    expect(player.transport).toBeUndefined();
  });

  it('plays the queue again once an entry is selected, and when it is linked to a player that has a clip', async () => {
    const {player, list} = await pair(where), {parentNode} = list;
    const move = async () => { document.body.appendChild(document.createElement('section')).append(player); await settle(); };
    const listen = async () => { page.heard(); void player.play(); await page.pass(1.06); player.stop(); return page.heard(); };
    await move();
    expect(await listen()).toEqual([{clip: 4, from: 0, seconds: 1}]);
    player.clip = clipOf(5);
    await move();
    expect(await listen()).toEqual([{clip: 5, from: 0, seconds: 1}]);
    await list.select(1);
    expect(await listen()).toEqual([{clip: 3, from: 0, seconds: 1}]);
    list.remove();
    player.clip = clipOf(5);
    await settle();
    (where === 'inside' ? player : parentNode)!.append(list);
    await settle();
    expect(await listen()).toEqual([{clip: 4, from: 0, seconds: 1}]);
  });
});

describe.each(['inside', 'beside'])('an <audio-player> whose <audio-playlist> %s it comes to rest by itself', (where) => {
  /** What the player and its Session say. */
  const state = (player: AudioPlayerElement) => {
    const session = player.sessionTransport!;
    return {playing: player.playing, paused: session.clock.paused, at: near(session.position), seconds: near(player.seconds)};
  };
  const near = (value: number) => Math.round(value * 10) / 10;
  const atRest = {playing: false, paused: true, at: 0, seconds: 0};
  /** The queue plays its first entry, of 4 s, for a second. */
  const playing = async (attributes: Record<string, string> = {}) => {
    const {player, list} = await pair(where), told: string[] = [];
    for (const [name, value] of Object.entries(attributes)) list.setAttribute(name, value);
    for (const type of ['trackchange', 'playlistend']) list.addEventListener(`webaudio:${type}`, (event) => { told.push((event as CustomEvent<{id: string} | undefined>).detail?.id ?? type); });
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}]);
    told.length = 0;
    return {player, list, told};
  };

  it.each([
    {what: 'other entries', next: entries(2, 1), current: ['2 s']},
    {what: 'none', next: [], current: []},
    {what: 'no list', next: undefined, current: []},
  ])('rests at the start when that gets $what', async ({next, current}) => {
    const {player, list, told} = await playing();
    list.entries = next;
    await page.pass(1);
    expect(page.heard()).toEqual([]);
    expect(state(player)).toEqual(atRest);
    expect(told).toEqual(current);
    // Whatever comes later waits for a start, which begins it at zero.
    list.entries = entries(5);
    await page.pass(1);
    expect(page.heard()).toEqual([]);
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
    expect(state(player)).toEqual({playing: true, paused: false, at: 1, seconds: 1});
  });

  it.each([
    {how: 'list.play()', start: ({list}: {list: AudioPlaylistElement}) => list.play(), from: 0},
    {how: 'player.play()', start: ({player}: {player: AudioPlayerElement}) => player.play(), from: 0},
    {how: 'list.seek(1), list.play()', start: ({list}: {list: AudioPlaylistElement}) => { list.seek(1); return list.play(); }, from: 1},
    {how: 'player.pause(), player.play()', start: ({player}: {player: AudioPlayerElement}) => { player.pause(); return player.play(); }, from: 0},
  ])('plays the first of other entries with $how in the turn that brings them', async ({start, from}) => {
    const both = await playing();
    both.list.entries = entries(5, 2);
    void start(both);
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from, seconds: 1}]);
    expect(state(both.player)).toEqual({playing: true, paused: false, at: from + 1, seconds: from + 1});
  });

  it('stands at the start of what takes the place of a paused entry', async () => {
    const {player, list, told} = await playing();
    player.pause();
    list.entries = entries(5, 2);
    await page.pass(.5);
    expect(state(player)).toEqual(atRest);
    expect(told).toEqual(['5 s']);
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
  });

  it('plays on when the entry stays, and with another source of it', async () => {
    const {player, list, told} = await playing();
    list.entries = [...entries(1), ...list.entries];
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 4, from: 1, seconds: 1}]);
    expect(told).toEqual([]);
    list.entries = [{id: '4 s', clip: clipOf(6)}];
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 6, from: 0, seconds: 1}]);
    expect(state(player)).toEqual({playing: true, paused: false, at: 1, seconds: 1});
  });

  it.each([
    {what: 'comes to an entry it cannot play', attributes: {prefetch: 'false', 'skip-failed': 'false'}, act: (list: AudioPlaylistElement) => list.seek(3.9)},
    {what: 'is told to play an entry it cannot play', attributes: {prefetch: 'false', 'skip-failed': 'false'}, act: (list: AudioPlaylistElement) => list.select(1)},
    {what: 'has nothing left that it can play', attributes: {prefetch: 'false', 'skip-failed': 'true'}, act: (list: AudioPlaylistElement) => list.seek(3.9)},
  ])('rests when that $what', async ({attributes, act}) => {
    const {player, list} = await playing(attributes), errors: string[] = [];
    list.addEventListener('webaudio:error', (event) => { errors.push((event as CustomEvent<Error>).detail.message); });
    list.entries = [list.entries[0]!, {id: 'empty'}];
    void act(list);
    await page.pass(1);
    page.heard();
    await page.pass(1);
    expect(page.heard()).toEqual([]);
    expect(state(player)).toEqual(atRest);
    expect(errors).toEqual([expect.stringContaining('neither clip nor src')]);
    list.entries = entries(5);
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
  });

  it.each([
    {how: 'stop', at: 0},
    {how: 'pause', at: 1},
  ] as const)('rests where the queue does after its own $how()', async ({how, at}) => {
    const {player, list} = await playing();
    list.playlist![how]();
    await page.pass(1);
    expect(page.heard()).toEqual([]);
    expect(state(player)).toEqual({playing: false, paused: true, at, seconds: at});
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 4, from: at, seconds: 1}]);
  });

  it.each([
    {after: 'its own pause()', act: (queue: AudioPlaylist) => { queue.pause(); }, from: 1},
    {after: 'its own stop()', act: (queue: AudioPlaylist) => { queue.stop(); }, from: 0},
    {after: 'its own stop() and a seek', act: (queue: AudioPlaylist) => { queue.stop(); queue.seek(2); }, from: 2},
  ])('plays with the queue again after $after and play(), and goes on to the next entry', async ({act, from}) => {
    const {player, list} = await playing();
    act(list.playlist!);
    await page.pass(.5);
    page.heard();
    void list.playlist!.play();
    await page.pass(.56);
    expect(player.playing).toBe(true);
    expect(player.sessionTransport!.clock.paused).toBe(false);
    expect(Math.abs(player.sessionTransport!.position - player.seconds)).toBeLessThan(.1);
    expect(page.heard().at(-1)).toMatchObject({clip: 4, from: expect.closeTo(from, 1)});
    await page.pass(4 - from);
    expect(page.heard().at(-1)).toMatchObject({clip: 3, from: 0});
    expect(player.playing).toBe(true);
  });

  it('plays with the queue when only that is told to, from the start', async () => {
    const {player, list} = await pair(where), commands: string[] = [];
    player.sessionTransport!.subscribe((event) => { if (event.type === 'invalidate') commands.push(event.command.type); });
    void list.playlist!.play();
    await page.pass(.56);
    expect(state(player)).toMatchObject({playing: true, paused: false});
    expect(commands).toEqual(['play']);
    player.pause();
    page.heard();
    await page.pass(.5);
    expect(page.heard()).toEqual([]);
    expect(player.playing).toBe(false);
  });

  it('plays with the queue when only that is told to after its end, once an entry was added', async () => {
    const {player, list} = await playing();
    list.entries = [list.entries[0]!];
    await page.pass(4);
    expect(state(player)).toMatchObject({playing: false, paused: true});
    list.entries = [...list.entries, ...entries(2)];
    page.heard();
    void list.playlist!.play();
    await page.pass(1.06);
    expect(page.heard().at(-1)).toEqual({clip: 4, from: 0, seconds: 1});
    expect(state(player)).toEqual({playing: true, paused: false, at: 1, seconds: 1});
  });

  it('plays on with its other members, and ends with them', async () => {
    const {player, list} = await pair(where), other = make().player;
    other.id = 'other';
    other.clip = clipOf(5);
    player.append(other);
    await settle();
    void player.play();
    await page.pass(1.06);
    list.entries = entries(2);
    page.heard();
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 5, from: 1, seconds: 1}]);
    expect(player.playing).toBe(true);
    await page.pass(4);
    expect(page.heard()).toEqual([{clip: 5, from: 2, seconds: 3}]);
    expect(player.playing).toBe(false);
  });

  it.each([
    {what: 'other entries', act: ({list}: {list: AudioPlaylistElement}) => { list.entries = entries(3, 2); }, clip: 3},
    {what: 'its end', act: ({list}: {list: AudioPlaylistElement}) => { list.seek(3.8); list.entries = [list.entries[0]!]; }, clip: 4},
  ])('takes its other members along to its start when the queue starts again after $what', async ({act, clip}) => {
    const {player, list} = await pair(where), other = make().player;
    other.id = 'other';
    other.clip = clipOf(8);
    player.append(other);
    await settle();
    void player.play();
    await page.pass(1.06);
    act({list});
    await page.pass(1);
    page.heard();
    void list.play();
    await page.pass(1.06);
    expect(page.heard().filter(({seconds}) => seconds > .05)).toEqual([{clip, from: 0, seconds: 1}, {clip: 8, from: 0, seconds: 1}]);
    expect(state(player)).toEqual({playing: true, paused: false, at: 1, seconds: 1});
  });

  it('takes them along as well when the Session was paused since, and starts with the player', async () => {
    const {player, list} = await pair(where), other = make().player;
    other.id = 'other';
    other.clip = clipOf(8);
    player.append(other);
    await settle();
    void player.play();
    await page.pass(1.06);
    list.entries = entries(3, 2);
    await page.pass(1);
    player.pause();
    await page.pass(.5);
    page.heard();
    void player.play();
    await page.pass(1.06);
    expect(page.heard().filter(({seconds}) => seconds > .05)).toEqual([{clip: 3, from: 0, seconds: 1}, {clip: 8, from: 0, seconds: 1}]);
    expect(state(player)).toEqual({playing: true, paused: false, at: 1, seconds: 1});
  });

  it('tells its end once, as ever', async () => {
    const {player, list, told} = await playing(), ended = vi.fn();
    player.addEventListener('webaudio:end', ended);
    list.entries = [list.entries[0]!];
    await page.pass(4);
    expect(page.heard()).toEqual([{clip: 4, from: 1, seconds: 3}]);
    expect(told).toEqual(['playlistend']);
    expect(ended).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);
  });

  it('tells it once too where a pause finds it before anything else does, and begins the last entry again', async () => {
    const {player, list, told} = await playing(), ended = vi.fn();
    player.addEventListener('webaudio:end', ended);
    list.entries = [list.entries[0]!];
    await page.pass(2);
    page.heard();
    // Time goes on without the page, which is busy: the entry is over by now.
    page.currentTime += 1.01;
    player.pause();
    await page.pass(1);
    expect(told).toEqual(['playlistend']);
    expect(ended).toHaveBeenCalledOnce();
    expect(state(player)).toEqual({playing: false, paused: true, at: 4, seconds: 0});
    void player.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}]);
    expect([told, ended.mock.calls.length]).toEqual([['playlistend', '4 s'], 1]);
  });
});

describe.each(['inside', 'beside'])('a start of an <audio-playlist> %s its <audio-player>', (where) => {
  const press = (player: AudioPlayerElement, label: string) => { [...player.shadowRoot!.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === label)!.click(); };
  const starts = [
    {how: 'list.play()', start: (_: AudioPlayerElement, list: AudioPlaylistElement) => list.play()},
    {how: 'player.play()', start: (player: AudioPlayerElement) => player.play()},
  ];
  const slow = {id: 'slow', src: 'slow.wav'};

  it.each(starts.flatMap((start) => [
    {...start, what: 'next()', choose: (list: AudioPlaylistElement) => { void list.next(); }},
    {...start, what: 'select(1)', choose: (list: AudioPlaylistElement) => { void list.select(1); }},
    {...start, what: 'another source', choose: (list: AudioPlaylistElement) => { list.entries = [{id: 'slow', clip: clipOf(5)}]; }},
  ]))('goes on at once with what is chosen while the first entry loads: $how, $what', async ({start, choose}) => {
    const {player, list} = await pair(where);
    list.entries = [slow, ...entries(5)];
    void start(player, list);
    await page.pass(.5);
    expect(page.heard()).toEqual([]);
    choose(list);
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
    expect(player.playing).toBe(true);
    // Nobody waits for it any more.
    loads.get('slow.wav')!(clipOf(2));
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 5, from: 1, seconds: 1}]);
  });

  it.each(starts.flatMap((start) => [{...start, what: 'others', next: entries(5)}, {...start, what: 'none', next: []}]))(
    'ends, and says no error, when $what take the place of the entry that loads: $how', async ({start, next}) => {
      const {player, list} = await pair(where), done = vi.fn(), errors = vi.fn();
      player.addEventListener('webaudio:error', errors);
      list.entries = [slow];
      void start(player, list).then(done);
      await page.pass(.5);
      list.entries = next;
      await page.pass(.5);
      expect(done).toHaveBeenCalledOnce();
      loads.get('slow.wav')!(clipOf(2));
      await page.pass(.5);
      expect(page.heard()).toEqual([]);
      expect(player.playing).toBe(false);
      list.entries = entries(3);
      void start(player, list);
      await page.pass(1.06);
      expect(page.heard()).toEqual([{clip: 3, from: 0, seconds: 1}]);
      expect(errors).not.toHaveBeenCalled();
    });

  it.each(starts)('begins with entries that come in the same turn, as it was told: $how', async ({start}) => {
    const {player, list} = await pair(where);
    list.entries = [];
    void start(player, list);
    list.entries = entries(3);
    player.seek(1);
    await page.pass(1.06);
    // Told to start before it had anything to prepare, the list sounds as soon as it can, as a stream does, and the timeline goes by it.
    expect(page.heard()).toEqual([{clip: 3, from: 1, seconds: 1.05}]);
    expect(player.sessionTransport!.position).toBeCloseTo(player.seconds, 2);
    list.entries = [];
    void start(player, list);
    player.pause();
    list.entries = entries(5);
    await page.pass(1);
    expect(page.heard()).toEqual([]);
    expect(player.playing).toBe(false);
  });

  it.each([...starts, {how: 'the Play button', start: async (player: AudioPlayerElement) => { press(player, 'Play'); }}])(
    'does nothing without entries, and starts the others of its player: $how', async ({start}) => {
      const {player, list} = make(where === 'inside' ? {} : {input: '#deck'}), errors = vi.fn();
      player.addEventListener('webaudio:error', errors);
      if (where === 'inside') player.append(list);
      document.body.append(player);
      if (where !== 'inside') document.body.append(list);
      await settle();
      await start(player, list);
      await page.pass(.5);
      expect(player.playing).toBe(false);
      const other = make().player;
      other.id = 'other';
      other.clip = clipOf(3);
      player.append(other);
      await settle();
      await start(player, list);
      await page.pass(4);
      expect(page.heard()).toEqual([{clip: 3, from: 0, seconds: 3}]);
      expect(player.playing).toBe(false);
      expect(errors).not.toHaveBeenCalled();
    });
});

describe('`autoplay` of an <audio-playlist>', () => {
  it('starts the Session of the player it is in, once there are entries', async () => {
    const {player, list} = make({autoplay: ''});
    player.append(list);
    document.body.append(player);
    await page.pass(.5);
    list.entries = entries(2);
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}]);
    expect(player.playing).toBe(true);
  });

  it('waits for a player that comes after it in the page', async () => {
    const {player, list} = make({autoplay: '', input: '#deck'});
    list.entries = entries(2);
    document.body.append(list);
    await page.pass(.5);
    document.body.append(player);
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}]);
    expect(player.playing).toBe(true);
  });

  it('starts once: entries that come later wait for the user', async () => {
    const {player, list} = make({autoplay: ''});
    list.entries = entries(2);
    player.append(list);
    document.body.append(player);
    await page.pass(.56);
    expect(player.playing).toBe(true);
    player.pause();
    page.heard();
    list.entries = entries(3);
    await page.pass(1);
    expect(page.heard()).toEqual([]);
  });
});
