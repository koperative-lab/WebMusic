// @vitest-environment jsdom
// The members an <audio-mixer> declares and the players inside it, judged by
// what is heard: in whatever order the desk is made, moved or given others.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SessionTransport} from '@webmusic/kernel/session';
import type {AudioClip} from '../../src/core';
import {AudioMixerElement, defineAudioMixerElement, type AudioMixerMemberSpec} from '../../src/play/element/audio-mixer';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioMixer, type AudioMixerOptions} from '../../src/play/headless/mixer';
import {ListeningContext, clipOf} from './listening-context';

const loads = vi.hoisted(() => [] as Array<{input: unknown; resolve(clip: AudioClip): void}>);
vi.mock('../../src/io/load', () => {
  const load = vi.fn((input: unknown) => new Promise<AudioClip>((resolve) => { loads.push({input, resolve}); }));
  return {loadClipFromUrl: load, loadClip: load};
});

defineAudioPlayerElement();
defineAudioMixerElement();

let page: ListeningContext;
let errors: string[];
const settle = () => vi.advanceTimersByTimeAsync(0);
const create = (attributes: Record<string, string> = {}, tag = 'audio-mixer') => {
  const desk = document.createElement(tag) as AudioMixerElement;
  for (const [name, value] of Object.entries(attributes)) desk.setAttribute(name, value);
  desk.audioContext = page.audio;
  return desk;
};
const mount = (attributes?: Record<string, string>) => {
  const desk = create(attributes);
  document.body.append(desk);
  return desk;
};
const player = (clip?: AudioClip, attributes: Record<string, string> = {}) => {
  const element = document.createElement('audio-player') as AudioPlayerElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.audioContext = page.audio;
  element.clip = clip;
  return element;
};
/** Members told apart by their length. */
const members = (...lengths: number[]): AudioMixerMemberSpec[] => lengths.map((seconds) => ({id: `${seconds} s`, clip: clipOf(seconds)}));
const press = (desk: Element, label: string) => {
  [...desk.shadowRoot!.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === label)!.click();
};
/** Press Play and listen for a second: a Session starts its members a moment after the command. */
const sound = async (desk: Element) => { press(desk, 'Play'); await page.pass(1.06); };
const strips = (desk: AudioMixerElement) => desk.mixer!.snapshot().members.map(({id, volume, muted, solo}) => ({id, volume, muted, solo}));

beforeEach(() => {
  vi.useFakeTimers();
  page = new ListeningContext();
  errors = [];
  document.addEventListener('webaudio:error', onError);
});
afterEach(() => {
  document.removeEventListener('webaudio:error', onError);
  document.body.replaceChildren();
  loads.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const onError = (event: Event) => { errors.push((event as CustomEvent<Error>).detail.message); };

type Ways = Record<string, () => AudioMixerElement | Promise<AudioMixerElement>>;
/** Two members for a desk that is in the page already, and other ways to make the same one. */
const plainWays: Ways = {
  'assigned to the desk in the page': () => Object.assign(mount(), {members: members(2, 3)}),
  'added one by one in the page': () => {
    const desk = mount();
    for (const member of members(2, 3)) desk.add(member);
    return desk;
  },
};
const ways: Ways = {
  'assigned before it is in the page': () => {
    const desk = Object.assign(create(), {members: members(2, 3)});
    document.body.append(desk);
    return desk;
  },
  'added one by one before it is in the page': () => {
    const desk = create();
    for (const member of members(2, 3)) desk.add(member);
    document.body.append(desk);
    return desk;
  },
  'assigned to a clone of a template': () => {
    const template = document.createElement('template');
    template.innerHTML = '<div><audio-mixer></audio-mixer></div>';
    const fragment = document.importNode(template.content, true);
    const desk = Object.assign(fragment.querySelector('audio-mixer') as AudioMixerElement, {audioContext: page.audio, members: members(2, 3)});
    document.body.append(fragment);
    return desk;
  },
  'assigned, and the desk moved to another parent': async () => {
    const desk = Object.assign(mount(), {members: members(2, 3)});
    await settle();
    document.body.append(document.createElement('section'));
    document.querySelector('section')!.append(desk);
    return desk;
  },
  'assigned, and the desk moved behind its sibling': async () => {
    const desk = Object.assign(mount(), {members: members(2, 3)});
    document.body.append(document.createElement('hr'));
    await settle();
    document.body.append(desk);
    return desk;
  },
  'assigned before the context': () => {
    const desk = document.createElement('audio-mixer') as AudioMixerElement;
    document.body.append(desk);
    vi.stubGlobal('AudioContext', class { constructor() { return new ListeningContext(); } });
    desk.members = members(2, 3);
    vi.unstubAllGlobals();
    desk.audioContext = page.audio;
    return desk;
  },
  'assigned, taken away and added again at once': () => {
    const desk = Object.assign(mount(), {members: members(2)});
    desk.remove('2 s');
    for (const member of members(2, 3)) desk.add(member);
    return desk;
  },
};

describe('the declared members of an <audio-mixer>', () => {
  it.each(Object.keys(ways))('sound from the Play button when they are %s', async (way) => {
    const desk = await ways[way]!();
    await settle();
    await sound(desk);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}, {clip: 3, from: 0, seconds: 1}]);
    expect(desk.sessionTransport!.participantCount).toBe(1);
    expect(errors).toEqual([]);
  });

  it('sound when they are assigned before the tag is defined', async () => {
    const desk = document.createElement('late-mixer') as AudioMixerElement;
    document.body.append(desk);
    Object.assign(desk, {audioContext: page.audio, members: members(2, 3)});
    customElements.define('late-mixer', class extends AudioMixerElement {});
    await settle();
    await sound(desk);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}, {clip: 3, from: 0, seconds: 1}]);
    expect(errors).toEqual([]);
  });

  it('sound inside a player, which starts them with its own clip', async () => {
    const owner = player(clipOf(4)), desk = create();
    desk.members = members(2, 3);
    owner.append(desk);
    document.body.append(owner);
    await settle();
    await owner.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([2, 3, 4].map((clip) => ({clip, from: 0, seconds: 1})));
    // A mix that was paused by itself sounds again from the next start, though the clip has gone on.
    desk.mixer!.pause();
    await page.pass(.3);
    expect(page.heard().filter(({clip}) => clip < 4)).toEqual([]);
    await owner.play();
    await page.pass(.3);
    expect(page.heard().map(({clip}) => clip)).toEqual([2, 3, 4]);
    expect(errors).toEqual([]);
  });

  it('are built once and join the Session once', () => {
    const built = vi.fn(), joined = vi.spyOn(SessionTransport.prototype, 'register');
    class CountingMixer extends AudioMixerElement {
      protected override createMixer(options: AudioMixerOptions): AudioMixer { built(); return super.createMixer(options); }
    }
    customElements.define('counting-mixer', CountingMixer);
    const desk = create({}, 'counting-mixer');
    desk.members = members(2, 3);
    document.body.append(desk);
    expect(built).toHaveBeenCalledOnce();
    expect(joined).toHaveBeenCalledOnce();
  });

  it('go on without a break when they are assigned once more, as a framework does with every render', async () => {
    const desk = mount(), specs = members(2, 3);
    desk.members = specs;
    await settle();
    await sound(desk);
    desk.mixer!.setVolume('2 s', .5);
    desk.members = specs.map((spec) => ({...spec}));
    await page.pass(.5);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1.5}, {clip: 3, from: 0, seconds: 1.5}]);
    expect(strips(desk)[0]!.volume).toBe(.5);
  });

  it('keep the strip of one that gets another effect, and set it anew for another volume or clip', async () => {
    const desk = mount(), clip = clipOf(4);
    // An effect made in the render is another one every time.
    const given = (spec: Partial<AudioMixerMemberSpec>) => { desk.members = [{id: 'piano', clip, volume: .8, effect: {createAudioNodes: (audio) => { const node = audio.createGain(); return {input: node, output: node}; }}, ...spec}]; };
    given({});
    await settle();
    await sound(desk);
    desk.mixer!.setVolume('piano', .5);
    desk.mixer!.solo('piano');
    page.heard();
    given({});
    await page.pass(.5);
    expect(strips(desk)[0]).toEqual({id: 'piano', volume: .5, muted: false, solo: true});
    expect(page.heard()[0]!.from).toBeGreaterThan(.99);
    for (const spec of [{volume: .7}, {volume: .7, clip: clipOf(3)}]) {
      given(spec);
      expect(strips(desk)[0]).toEqual({id: 'piano', volume: .7, muted: false, solo: false});
      desk.mixer!.setVolume('piano', .5);
    }
  });

  it('are joined by another where the Session is, and keep their faders', async () => {
    const desk = mount(), specs = members(4, 5);
    desk.members = specs;
    await settle();
    await sound(desk);
    desk.mixer!.setVolume('4 s', .5);
    desk.mixer!.solo('5 s');
    page.heard();
    desk.members = [...specs, ...members(6)];
    expect(strips(desk)).toEqual([{id: '4 s', volume: .5, muted: false, solo: false}, {id: '5 s', volume: 1, muted: false, solo: true}, {id: '6 s', volume: 1, muted: false, solo: false}]);
    desk.mixer!.solo(null);
    await page.pass(1);
    expect(page.heard()).toEqual([4, 5, 6].map((clip) => ({clip, from: 1.05, seconds: .95})));
  });

  it.each([
    {what: 'plays on from its start', state: 'playing', next: 3, heard: [{clip: 3, from: 0}]},
    {what: 'plays on from its start, though it is shorter', state: 'playing', next: .5, heard: [{clip: .5, from: 0}]},
    {what: 'waits at its start', state: 'paused', next: 3, heard: []},
    {what: 'waits at its start', state: 'over', next: 3, heard: []},
  ])('$what when it takes the place of an ensemble that is $state', async ({state, next, heard}) => {
    const desk = mount();
    desk.members = members(1.5, 2);
    await settle();
    await sound(desk);
    if (state === 'paused') press(desk, 'Pause');
    if (state === 'over') await page.pass(1.3);
    page.heard();
    desk.members = members(next);
    await page.pass(1);
    expect(page.heard()).toEqual(heard.map((piece) => expect.objectContaining(piece)));
    if (heard.length) return;
    expect(desk.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
    await sound(desk);
    expect(page.heard()).toEqual([{clip: next, from: 0, seconds: 1}]);
  });

  it('start nothing, then or later, when they are taken away before the start is carried out', async () => {
    for (const takeAway of [
      (desk: AudioMixerElement) => { desk.members = []; },
      (desk: AudioMixerElement) => { for (const {id} of desk.members) desk.remove(id); },
    ]) for (const command of [() => {}, (desk: AudioMixerElement) => desk.seek(1)]) {
      const desk = mount();
      desk.members = members(4, 5);
      await settle();
      press(desk, 'Play');
      command(desk);
      takeAway(desk);
      await page.pass(1);
      expect(desk.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
      desk.members = members(2, 3);
      await page.pass(.5);
      expect(page.heard()).toEqual([]);
      await sound(desk);
      expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}, {clip: 3, from: 0, seconds: 1}]);
      desk.remove();
    }
  });

  it('leave the desk at its start when the last of them is removed, however far it was', async () => {
    for (const state of ['playing', 'paused']) {
      const desk = mount();
      desk.members = members(4);
      await settle();
      await sound(desk);
      if (state === 'paused') press(desk, 'Pause');
      desk.remove('4 s');
      page.heard();
      expect(desk.sessionTransport!.snapshot, state).toMatchObject({paused: true, position: 0});
      desk.add(members(3)[0]!);
      await page.pass(.5);
      expect(page.heard(), state).toEqual([]);
      await sound(desk);
      expect(page.heard(), state).toEqual([{clip: 3, from: 0, seconds: 1}]);
      desk.remove();
    }
  });

  it.each(['in the end listener', '0.1 s after the end'])('start over from Play, and rest where a seek puts them, %s', async (moment) => {
    for (const [what, act] of Object.entries<(desk: AudioMixerElement) => void>({
      play: (desk) => press(desk, 'Play'),
      seek: (desk) => { desk.seek(.5); },
    })) {
      const desk = Object.assign(mount(), {members: members(1)});
      if (moment === 'in the end listener') desk.addEventListener('webaudio:end', () => act(desk), {once: true});
      press(desk, 'Play');
      await page.pass(1.06);
      expect(page.heard()).toContainEqual({clip: 1, from: 0, seconds: 1});
      if (moment !== 'in the end listener') { await page.pass(.1); act(desk); }
      await page.pass(.5);
      if (what === 'play') expect(page.heard()).toEqual([expect.objectContaining({clip: 1, from: 0})]);
      else {
        expect(page.heard().filter(({seconds}) => seconds)).toEqual([]);
        expect(desk.mixer!.playing).toBe(false);
        expect(desk.sessionTransport!.snapshot).toMatchObject({paused: true, position: .5});
      }
      desk.remove();
    }
  });

  it('do not take over a seek that was meant for others', async () => {
    const desk = mount();
    desk.members = members(4, 5);
    await settle();
    press(desk, 'Play');
    desk.seek(2);
    desk.members = members(2.5, 3);
    await page.pass(.5);
    expect(page.heard()).toEqual([2.5, 3].map((clip) => ({clip, from: 0, seconds: .45})));
  });

  it('do not join in the middle when Play was pressed before there were any', async () => {
    const desk = mount();
    await sound(desk);
    expect(desk.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
    desk.members = members(4, 5);
    await page.pass(.5);
    expect(page.heard()).toEqual([]);
    await sound(desk);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}, {clip: 5, from: 0, seconds: 1}]);
  });

  it.each([
    {what: 'the same once more', next: (last: AudioMixerMemberSpec[]) => [...last], heard: [4, 5].map((clip) => ({clip, from: 1, seconds: .5}))},
    {what: 'one more', next: (last: AudioMixerMemberSpec[]) => [...last, ...members(6)], heard: [4, 5, 6].map((clip) => ({clip, from: 1, seconds: .45}))},
    {what: 'others', next: () => members(7), heard: [{clip: 7, from: 0, seconds: .45}]},
  ])('go on in the same way with $what when a player plays them', async ({next, heard}) => {
    const owner = player(undefined, {id: 'owner'}), desk = create({input: '#owner'}), first = members(4, 5);
    document.body.append(owner, desk);
    desk.members = first;
    await settle();
    await owner.play();
    await page.pass(1.06);
    page.heard();
    desk.members = next(first);
    await page.pass(.5);
    expect(page.heard()).toEqual(heard);
    expect(owner.playing).toBe(true);
  });

  it('leave a clip alone that their player was given in their place, until they are declared again', async () => {
    const owner = player(undefined, {id: 'owner'}), desk = create({input: '#owner', autoplay: ''});
    desk.members = members(4);
    document.body.append(owner, desk);
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 4, from: 0})]);
    owner.pause();
    owner.clip = clipOf(5);
    for (const change of [
      () => { owner.setAttribute('engine', 'buffer'); },
      () => { document.body.appendChild(document.createElement('section')).append(owner); },
      () => { document.body.append(desk); },
    ]) {
      change();
      await page.pass(.5);
      page.heard();
      owner.stop();
      void owner.play();
      await page.pass(.56);
      expect(page.heard()).toEqual([{clip: 5, from: 0, seconds: .5}]);
      owner.pause();
    }
    desk.members = members(3);
    void owner.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({clip: 3, from: 0})]);
  });

  it('leave a player beside them where it is', async () => {
    const desk = create();
    desk.append(player(clipOf(9)));
    desk.members = members(4);
    document.body.append(desk);
    await settle();
    await sound(desk);
    expect(page.heard()).toEqual([{clip: 4, from: 0, seconds: 1}, {clip: 9, from: 0, seconds: 1}]);
    desk.members = members(5);
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 9, from: 1, seconds: 1}, {clip: 5, from: 1.05, seconds: .95}]);
  });
});

describe('an <audio-mixer> that is moved or given another context or destination', () => {
  const changes: Record<string, (desk: AudioMixerElement) => void> = {
    'a move in the page': (desk) => { const section = document.createElement('section'); document.body.append(section); section.append(desk); },
    'another context': (desk) => { page = new ListeningContext(); for (const element of desk.querySelectorAll('audio-player')) (element as AudioPlayerElement).audioContext = page.audio; desk.audioContext = page.audio; },
    'another destination': (desk) => { const output = page.createGain(); output.connect(page.destination); desk.destination = output as unknown as AudioNode; },
  };

  it.each(Object.keys(changes))('keeps its place, faders, mutes and solo over %s', async (change) => {
    const desk = mount();
    desk.append(player(clipOf(9), {id: 'nested'}));
    desk.members = members(6, 7, 8);
    await settle();
    await sound(desk);
    const mixer = desk.mixer!;
    mixer.setMasterVolume(.8);
    mixer.setVolume('6 s', .5);
    mixer.setVolume('nested', .25);
    mixer.mute('7 s');
    mixer.solo('nested');
    const set = strips(desk);
    expect(set).toHaveLength(4);
    changes[change]!(desk);
    await page.pass(.5);
    if (desk.sessionTransport!.clock.paused) { press(desk, 'Play'); await page.pass(.5); }
    expect(strips(desk)).toEqual(expect.arrayContaining(set));
    expect(desk.masterVolume).toBe(.8);
    desk.mixer!.solo(null);
    page.heard();
    await page.pass(.5);
    const heard = page.heard();
    expect(heard.map(({clip}) => clip)).toEqual([6, 8, 9]);
    for (const {from} of heard) expect(from).toBeGreaterThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  it.each(['a move in the page', 'another context'])('is where it was told to go in the turn of %s', async (change) => {
    const desk = mount();
    desk.members = members(6, 7);
    await settle();
    await sound(desk);
    press(desk, 'Pause');
    page.heard();
    desk.seek(2);
    desk.seek(5);
    changes[change]!(desk);
    changes[change]!(desk);
    await settle();
    expect(desk.sessionTransport!.position).toBe(5);
    await sound(desk);
    expect(page.heard()).toEqual([6, 7].map((clip) => ({clip, from: 5, seconds: 1})));
  });

  it.each(['another destination', 'a move in the page'])('keeps the place of the mix that a player plays over %s', async (change) => {
    const owner = player(undefined, {id: 'owner'}), desk = create({input: '#owner'});
    document.body.append(owner, desk);
    desk.members = members(6, 7);
    await settle();
    await owner.play();
    await page.pass(1.06);
    desk.mixer!.setVolume('6 s', .5);
    page.heard();
    changes[change]!(desk);
    await page.pass(.5);
    if (!owner.playing) { await owner.play(); await page.pass(.5); }
    const heard = page.heard();
    expect(heard.map(({clip}) => clip)).toEqual([6, 7]);
    for (const {from} of heard) expect(from).toBeCloseTo(1, 1);
    expect(strips(desk)[0]!.volume).toBe(.5);
  });

  it('takes no place along of a player that has left it', async () => {
    const desk = mount(), nested = player(clipOf(4));
    desk.append(nested);
    await settle();
    await sound(desk);
    press(desk, 'Pause');
    nested.remove();
    document.body.appendChild(document.createElement('section')).append(desk);
    await settle();
    expect(desk.sessionTransport!.snapshot).toMatchObject({paused: true, position: 0});
  });

  it('starts over after a move when it had come to its end', async () => {
    const desk = mount();
    desk.members = members(.5);
    await settle();
    await sound(desk);
    page.heard();
    document.body.append(desk);
    await settle();
    await sound(desk);
    expect(page.heard()).toEqual([{clip: .5, from: 0, seconds: .5}]);
  });

  it('gives up the strip of a player that has no clip, and sets it as before for the next one', async () => {
    const desk = mount(), drums = player(clipOf(8), {id: 'drums'}), bass = player(clipOf(9), {id: 'bass'});
    desk.append(drums, bass);
    await settle();
    await sound(desk);
    desk.mixer!.setVolume('drums', .5);
    drums.clip = undefined;
    await page.pass(.5);
    expect(strips(desk).map(({id}) => id)).toEqual(['bass']);
    drums.clip = clipOf(4);
    await page.pass(.5);
    expect(strips(desk).map(({id, volume}) => ({id, volume}))).toEqual([{id: 'bass', volume: 1}, {id: 'drums', volume: .5}]);
  });

  it('keeps the strip of a player that is moved inside it', async () => {
    const desk = mount(), drums = player(clipOf(8), {id: 'drums'}), bass = player(clipOf(9));
    desk.append(drums, bass);
    await settle();
    await sound(desk);
    desk.mixer!.setVolume('drums', .5);
    desk.mixer!.mute(bass.module!.id);
    const set = strips(desk);
    desk.append(drums);
    desk.prepend(bass);
    await page.pass(.5);
    expect(strips(desk)).toEqual(expect.arrayContaining(set));
  });
});

describe('`autoplay` of an <audio-mixer>', () => {
  it.each(Object.keys({...plainWays, ...ways}))('starts members that are %s, through the Session', async (way) => {
    // The attribute comes first where the desk is made by the page.
    const define = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const element = define(tag);
      if (tag === 'audio-mixer') element.setAttribute('autoplay', '');
      return element;
    }) as typeof document.createElement);
    const desk = await {...plainWays, ...ways}[way]!();
    desk.setAttribute('autoplay', '');
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}, {clip: 3, from: 0, seconds: 1}]);
    expect(desk.sessionTransport!.clock.paused).toBe(false);
    expect(desk.sessionTransport!.position).toBeCloseTo(1, 1);
    expect(errors).toEqual([]);
  });

  it('starts the players inside it together, once they have loaded', async () => {
    const desk = create({autoplay: ''});
    desk.append(player(undefined, {src: 'a.wav'}), player(undefined, {src: 'b.wav'}), player(clipOf(4)));
    document.body.append(desk);
    await page.pass(.5);
    loads[0]!.resolve(clipOf(2));
    await page.pass(.5);
    expect(page.heard()).toEqual([]);
    loads[1]!.resolve(clipOf(3));
    await page.pass(1.06);
    expect(page.heard()).toEqual([2, 3, 4].map((clip) => ({clip, from: 0, seconds: 1})));
  });

  it.each(['before', 'after'])('starts the player it is linked to, with members set %s it is in the page', async (order) => {
    const owner = player(undefined, {id: 'owner'}), desk = create({autoplay: '', input: '#owner'});
    if (order === 'before') desk.members = members(2, 3);
    document.body.append(desk, owner);
    if (order === 'after') desk.members = members(2, 3);
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}, {clip: 3, from: 0, seconds: 1}]);
    expect(owner.playing).toBe(true);
  });

  it('starts a borrowed mixer that has members', async () => {
    const mixer = new AudioMixer({audioContext: page.audio}), desk = mount({autoplay: ''});
    desk.mixer = mixer;
    await page.pass(.5);
    mixer.add({id: 'a', clip: clipOf(2)});
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: 1}]);
  });

  it('starts once: what comes later waits for the user', async () => {
    const desk = mount({autoplay: ''});
    desk.members = members(2);
    await page.pass(.56);
    press(desk, 'Pause');
    expect(page.heard()).toEqual([{clip: 2, from: 0, seconds: .5}]);
    expect(desk.sessionTransport!.position).toBeCloseTo(.5, 1);
    desk.members = members(3);
    desk.append(player(clipOf(4)));
    await page.pass(1);
    expect(page.heard()).toEqual([]);
  });
});
