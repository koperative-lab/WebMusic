// @vitest-environment jsdom
// The Session an <audio-player> or an <audio-mixer> owns for the players
// inside it, when they leave: judged by what is heard afterwards.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {AudioClip} from '../../src/core';
import {AudioMixerElement, defineAudioMixerElement} from '../../src/play/element/audio-mixer';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {ListeningContext, clipOf} from './listening-context';

vi.mock('../../src/io/load', () => {
  const load = vi.fn(() => new Promise<AudioClip>(() => {}));
  return {loadClipFromUrl: load, loadClip: load};
});

defineAudioPlayerElement();
defineAudioMixerElement();

let page: ListeningContext;
const settle = () => vi.advanceTimersByTimeAsync(0);
const nested = (clip?: AudioClip) => {
  const player = document.createElement('audio-player') as AudioPlayerElement;
  if (clip) player.clip = clip; else player.setAttribute('src', 'slow.wav');
  return player;
};

beforeEach(() => {
  vi.useFakeTimers();
  page = new ListeningContext();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe.each(['audio-player', 'audio-mixer'])('an <%s> with players inside', (tag) => {
  const mount = async (...players: AudioPlayerElement[]) => {
    const owner = document.createElement(tag) as AudioPlayerElement | AudioMixerElement;
    owner.audioContext = page.audio;
    owner.append(...players);
    document.body.append(owner);
    await settle();
    return owner;
  };
  const press = (owner: Element, label: 'Play' | 'Pause') => {
    if (owner instanceof AudioPlayerElement) { if (label === 'Play') void owner.play(); else owner.pause(); }
    else [...owner.shadowRoot!.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === label)!.click();
  };

  it.each<{what: string; clip?: number; before?: (owner: Element) => void; leave: (last: AudioPlayerElement) => void}>([
    {what: 'plays', clip: 4, leave: (last) => { last.remove(); }},
    {what: 'plays, its clip only', clip: 4, leave: (last) => { last.clip = undefined; }},
    {what: 'is paused', clip: 4, before: (owner) => { press(owner, 'Pause'); }, leave: (last) => { last.remove(); }},
    {what: 'waits for its src', leave: (last) => { last.remove(); }},
    {what: 'waits for its src, that src only', leave: (last) => { last.removeAttribute('src'); }},
  ])('stands at its start when the last one leaves while it $what', async ({clip, before, leave}) => {
    const last = nested(clip === undefined ? undefined : clipOf(clip)), owner = await mount(last);
    press(owner, 'Play');
    await page.pass(1.06);
    before?.(owner);
    leave(last);
    await page.pass(1);
    page.heard();
    expect(owner.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
    owner.append(nested(clipOf(5)));
    await page.pass(1);
    expect(page.heard()).toEqual([]);
    press(owner, 'Play');
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: 1}]);
  });

  it('takes no place along of players that have left when it is moved', async () => {
    const last = nested(clipOf(4)), owner = await mount(last);
    press(owner, 'Play');
    await page.pass(1.06);
    press(owner, 'Pause');
    last.remove();
    document.body.appendChild(document.createElement('section')).append(owner);
    await settle();
    expect(owner.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
  });

  it('goes on with one that takes the place of the last in the same turn, and with those that stay', async () => {
    const first = nested(clipOf(4)), second = nested(clipOf(5)), owner = await mount(first);
    press(owner, 'Play');
    await page.pass(1.06);
    page.heard();
    first.remove();
    owner.append(second);
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 5, from: 1, seconds: 1}]);
    owner.append(nested(clipOf(6)));
    await page.pass(.5);
    page.heard();
    second.remove();
    await page.pass(1);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 6, seconds: 1})]);
  });
});
