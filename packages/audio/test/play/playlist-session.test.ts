// @vitest-environment jsdom
// The commands of an <audio-playlist> that an <audio-player> plays, judged by
// what is heard and by what the player's Session says: they are the same as
// the player's own.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioPlaylistElement, defineAudioPlaylistElement} from '../../src/play/element/audio-playlist';
import {ListeningContext, clipOf} from './listening-context';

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
    const {player, list} = await pair(where), stopped = vi.fn();
    player.addEventListener('webaudio:stop', stopped);
    void player.play();
    await page.pass(1.06);
    list.stop();
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}]);
    expect(player.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
    expect(stopped).toHaveBeenCalledOnce();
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
