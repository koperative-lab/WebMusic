// @vitest-environment jsdom
// Scrubbing an <audio-player> that has its own Session, judged by what is
// heard: the clip is held while a hand is on it, sounds as it is moved, and
// goes on from the place where it is let go, without a hole, a jump or two
// sounds at once.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {ModuleSession} from '@webmusic/kernel/session';
import {BeatGrid, type AudioClip} from '../../src/core';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioPlayer, type AudioPlayerOptions} from '../../src/play/headless/audio-player';
import type {AudioScratchSession} from '../../src/play/headless/player';
import {ListeningContext, clipOf, songOf, type HeardMoment} from './listening-context';

const loads = vi.hoisted(() => [] as Array<{input: unknown; resolve(clip: AudioClip): void; reject(error: Error): void}>);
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
const settle = () => vi.advanceTimersByTimeAsync(0);
const mount = (attributes: Record<string, string> = {}, parent: Element = document.body) => {
  const element = document.createElement('audio-player') as AudioPlayerElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.audioContext = page.audio;
  parent.append(element);
  return element;
};
/** A clip of 8 s that has sounded for a second: a Session starts its members a moment after the command. */
const playing = async (attributes?: Record<string, string>, seconds = 8) => {
  const element = mount(attributes);
  element.clip = clipOf(seconds);
  const started = element.play();
  await page.pass(1.06);
  await started;
  page.followed();
  return element;
};
/** Move the clip from where it is, at `rate` times its own speed. */
const drag = async (scratch: AudioScratchSession, element: AudioPlayerElement, rate: number, seconds = .3) => {
  let place = element.seconds;
  for (let steps = Math.round(seconds * 100); steps > 0; steps -= 1) {
    place += rate / 100;
    scratch.moveToSeconds(place);
    await page.pass(.01);
  }
  return place;
};
/** The places that were heard, provided there was one at every moment and one sound at a time. */
const unbroken = (moments = page.followed()): number[] => moments.map((moment: HeardMoment | undefined, index) => {
  if (!moment || moment.level < .5 || moment.level > 1.2) throw new Error(`Heard ${JSON.stringify(moment)} after ${index * 10} ms of ${moments.length * 10}.`);
  return moment.seconds;
});
/** The longest way between two neighbouring places. */
const leap = (places: number[]) => Math.max(...places.slice(1).map((place, index) => Math.abs(place - places[index]!)));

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

describe('a clip that plays, taken hold of', () => {
  it('is held, silent until it moves, and sounds as it is moved', async () => {
    const element = await playing();
    const scratch = element.beginScratch()!;
    expect(element.playing).toBe(false);
    expect(element.scratching).toBe(true);
    await page.pass(.3);
    expect(page.followed().slice(1)).toEqual(Array(29).fill(undefined));
    expect(element.seconds).toBeCloseTo(1, 1);
    for (const rate of [2, -3, 1]) {
      const place = await drag(scratch, element, rate);
      expect(element.seconds).toBeCloseTo(place, 5);
      const heard = page.followed().slice(5).map((moment) => moment?.seconds ?? NaN);
      expect(heard.at(-1)).toBeCloseTo(place, 1);
      expect(heard.at(-1)! - heard[0]!).toBeCloseTo(rate * .24, 1);
    }
  });

  it.each([1, 2, 7, -2, -7])('goes on from where it is let go, at %d times its speed', async (rate) => {
    const element = await playing({}, 20);
    element.seek(8);
    await page.pass(.2);
    const scratch = element.beginScratch()!;
    const place = await drag(scratch, element, rate);
    page.followed();
    const released = scratch.end();
    await page.pass(.4);
    await released;
    expect(scratch.active).toBe(false);
    expect(element.scratching).toBe(false);
    expect(element.playing).toBe(true);
    const coast = unbroken();
    expect(coast[0]).toBeCloseTo(place, 0);
    expect(leap(coast)).toBeLessThan(Math.max(1, Math.abs(rate)) / 100 + .01);
    await page.pass(1);
    const places = unbroken();
    expect(leap(places)).toBeCloseTo(.01, 2);
    expect(places[0]! - coast.at(-1)!).toBeCloseTo(.01, 2);
    // It comes to its own speed within 0.28 s.
    expect(places[0]).toBeCloseTo(place + .28 * (rate + 1) / 2 + .13, 1);
    expect(element.seconds).toBeCloseTo(places.at(-1)!, 1);
  });

  it('goes on at the rate and in the loop of its Session', async () => {
    const element = await playing({rate: '1.5'}, 20);
    element.setAttribute('loop', '2,4');
    element.seek(3);
    await page.pass(.2);
    const scratch = element.beginScratch()!;
    // Over the end of the loop, and so back at its start.
    const place = await drag(scratch, element, 3) - 2;
    expect(element.seconds).toBeCloseTo(place, 5);
    page.followed();
    void scratch.end();
    await page.pass(.5);
    const places = unbroken();
    expect(Math.abs(places[0]! - place)).toBeLessThan(.1);
    expect(leap(places)).toBeLessThan(.04);
    await page.pass(2);
    const passes = unbroken(), steps = passes.slice(1).map((place, index) => place - passes[index]!);
    expect(Math.max(...passes)).toBeCloseTo(4, 1);
    expect(steps.filter((step) => Math.abs(step - .015) > .003)).toEqual(steps.filter((step) => step < 0));
    expect(steps.filter((step) => step < 0).map((step) => step.toFixed(1))).toEqual(['-2.0', '-2.0']);
  });

  it('plays from the place where it is let go standing still, and where it is clicked', async () => {
    const element = await playing();
    let scratch = element.beginScratch()!;
    const place = await drag(scratch, element, 4);
    await page.pass(.2);
    page.followed();
    await scratch.end();
    await page.pass(.5);
    expect(page.heard().at(-1)).toMatchObject({clip: 8, from: Math.round(place * 20) / 20, seconds: expect.closeTo(.45, 1)});
    scratch = element.beginScratch()!;
    scratch.moveToSeconds(5, false);
    await scratch.end();
    await page.pass(.5);
    expect(page.heard()).toEqual([expect.objectContaining({from: 5, seconds: expect.closeTo(.45, 1)})]);
    expect(element.playing).toBe(true);
  });

  it('goes on with the hand that takes hold of it again before it has come to its speed', async () => {
    const element = await playing({}, 20);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 5);
    void scratch.end();
    await page.pass(.15);
    // The same gesture taken up again, and then another one.
    const held = element.seconds;
    await drag(scratch, element, -1);
    expect(element.playing).toBe(false);
    expect(element.seconds).toBeCloseTo(held - .3, 5);
    void scratch.end();
    await page.pass(.1);
    const place = element.seconds, again = element.beginScratch()!;
    expect(scratch.active).toBe(false);
    expect(element.seconds).toBe(place);
    await page.pass(.2);
    expect(element.seconds).toBe(place);
    expect(page.followed().at(-1)).toBeUndefined();
    await drag(again, element, 2);
    page.followed();
    void again.end();
    await page.pass(1);
    expect(leap(unbroken())).toBeLessThan(.03);
    expect(element.playing).toBe(true);
  });

  it('has come to its end when it is let go there', async () => {
    const element = await playing({}, 3), ends = vi.fn();
    element.addEventListener('webaudio:end', ends);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 6, .5);
    void scratch.end();
    await page.pass(1);
    expect(ends).toHaveBeenCalledOnce();
    expect(element.playing).toBe(false);
    expect(element.seconds).toBe(3);
    page.heard();
    void element.play();
    await page.pass(1.06);
    expect(page.heard()).toEqual([{clip: 3, from: 0, seconds: 1}]);
  });

  it('tells the place that is heard, though the Session is ahead of it for a moment', async () => {
    const element = await playing({}, 20);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 7);
    page.followed();
    const told: Array<readonly [moment: number, seconds: number]> = [], since = page.currentTime;
    element.addEventListener('webaudio:timeupdate', (event) => {
      told.push([Math.round((page.currentTime - since) * 100), (event as CustomEvent<{seconds: number}>).detail.seconds]);
    });
    void scratch.end();
    await page.pass(.25);
    const places = unbroken();
    expect(told.length).toBeGreaterThan(10);
    // To a frame, at the speed it has then.
    for (const [moment, seconds] of told.filter(([moment]) => moment > 0)) expect(Math.abs(seconds - places[moment - 1]!)).toBeLessThan(.2);
  });

  it('tells no beat but those that are heard in time', async () => {
    const element = await playing({}, 20);
    element.clip = clipOf(20).withBeatGrid(new BeatGrid({bpm: 600, beats: Array.from({length: 200}, (_, index) => index / 10)}));
    await page.pass(1.06);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 7);
    page.followed();
    const beats: Array<readonly [moment: number, seconds: number]> = [], since = page.currentTime;
    element.addEventListener('webaudio:beat', (event) => {
      beats.push([Math.round((page.currentTime - since) * 100), (event as CustomEvent<{seconds: number}>).detail.seconds]);
    });
    void scratch.end();
    await page.pass(1);
    const places = unbroken();
    expect(beats.length).toBeGreaterThan(5);
    for (const [moment, seconds] of beats) expect(Math.abs(seconds - places[moment - 1]!), `the beat at ${seconds} s, told after ${moment}0 ms`).toBeLessThan(.11);
  });
});

describe('a clip whose start still waits, taken hold of', () => {
  it('is silent until it moves, and plays from the place where it is let go', async () => {
    const element = mount(), prepared: Array<() => void> = [];
    element.clip = clipOf(8);
    await settle();
    const {player} = element, preload = player!.preload.bind(player);
    vi.spyOn(player!, 'preload').mockImplementation(() => new Promise((resolve) => { prepared.push(() => { void preload().then(resolve); }); }));
    void element.play();
    await page.pass(.2);
    expect([element.waiting, element.playing]).toEqual([true, false]);
    const scratch = element.beginScratch()!;
    expect(element.waiting).toBe(false);
    for (const prepare of prepared.splice(0)) prepare();
    await page.pass(.5);
    expect(page.heard()).toEqual([]);
    const place = await drag(scratch, element, 1);
    vi.mocked(player!.preload).mockImplementation(preload);
    void scratch.end();
    await page.pass(1);
    expect([element.playing, element.scratching]).toEqual([true, false]);
    expect(element.seconds).toBeGreaterThan(place + .7);
  });
});

describe('a clip that rests, taken hold of', () => {
  it.each(['paused', 'never prepared'])('sounds and stays where it comes to rest: %s', async (state) => {
    const element = state === 'paused' ? await playing() : mount({preload: 'none'});
    if (state === 'paused') element.pause();
    else { element.clip = clipOf(8); element.seek(1); await settle(); }
    page.followed();
    const scratch = element.beginScratch()!;
    const place = await drag(scratch, element, 3);
    expect(page.followed().filter(Boolean).length).toBeGreaterThan(20);
    const released = scratch.end();
    await page.pass(.5);
    await released;
    expect(element.playing).toBe(false);
    expect(element.scratching).toBe(false);
    expect(element.seconds).toBeCloseTo(place + .28 * 3 / 2, 1);
    expect(element.sessionTransport!.position).toBeCloseTo(element.seconds, 5);
    page.followed();
    await page.pass(.3);
    expect(page.followed().filter(Boolean)).toEqual([]);
    page.heard();
    const rested = element.seconds;
    void element.play();
    await page.pass(.56);
    expect(page.heard()).toEqual([{clip: 8, from: expect.closeTo(rested, 1), seconds: .5}]);
  });

  it('stays where it comes to rest after its end too, and is not over twice', async () => {
    const element = await playing({}, 1.5), ends = vi.fn();
    await page.pass(1);
    expect(element.playing).toBe(false);
    element.addEventListener('webaudio:end', ends);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, -2);
    void scratch.end();
    await page.pass(.5);
    expect(element.playing).toBe(false);
    expect(element.seconds).toBeCloseTo(1.5 - .6 - .28, 1);
    expect(ends).not.toHaveBeenCalled();
  });
});

describe('a command from elsewhere', () => {
  const held = async (rate = 3) => {
    const element = await playing({}, 20);
    element.seek(8);
    await page.pass(.2);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, rate);
    return {element, scratch, session: element.sessionTransport!, place: element.seconds};
  };
  const phases = [
    {phase: 'while a hand is on it', until: async () => {}},
    {phase: 'after it was let go', until: async (scratch: AudioScratchSession) => { void scratch.end(); await page.pass(.15); }},
  ];

  it.each(phases)('ends it where it is heard: pause, $phase', async ({until}) => {
    const {element, scratch} = await held();
    await until(scratch);
    const place = element.seconds;
    element.pause();
    expect(scratch.active).toBe(false);
    expect(element.scratching).toBe(false);
    expect(element.seconds).toBeCloseTo(place, 5);
    page.followed();
    await page.pass(.6);
    expect(page.followed().slice(1).filter(Boolean)).toEqual([]);
    expect(element.playing).toBe(false);
    expect(element.seconds).toBeCloseTo(place, 5);
    // The hand still on it has nothing to move any more.
    scratch.moveToSeconds(15);
    expect(element.seconds).toBeCloseTo(place, 5);
  });

  it.each(phases)('ends it where it is heard: play, $phase', async ({until}) => {
    const {element, scratch} = await held();
    await until(scratch);
    const place = element.seconds;
    page.heard();
    const started = element.play();
    expect(scratch.active).toBe(false);
    await page.pass(.56);
    await started;
    expect(page.heard()).toEqual([{clip: 20, from: Math.round(place * 20) / 20, seconds: .5}]);
  });

  it.each(phases)('is carried out: seek and stop, $phase', async ({until}) => {
    for (const [command, expected] of [[(element: AudioPlayerElement) => element.seek(12), 12], [(element: AudioPlayerElement) => element.stop(), 0]] as const) {
      const {element, scratch} = await held();
      await until(scratch);
      const going = element.playing;
      command(element);
      expect(scratch.active).toBe(false);
      page.heard();
      await page.pass(.5);
      const goesOn = going && expected > 0;
      expect(element.playing).toBe(goesOn);
      expect(page.heard()).toEqual(goesOn ? [expect.objectContaining({clip: 20, from: expected})] : []);
      if (!goesOn) expect(element.seconds).toBe(expected);
      element.remove();
    }
  });

  it.each(phases)('ends it there too when it is given to the Session, $phase', async ({until}) => {
    // From seven times its speed the run-out leads half a second further.
    for (const command of ['pause', 'play'] as const) {
      const {element, scratch, session} = await held(7);
      await until(scratch);
      const place = element.seconds;
      page.heard();
      void session[command]();
      expect(scratch.active).toBe(false);
      await settle();
      expect(element.seconds, command).toBeCloseTo(place, 1);
      await page.pass(.6);
      expect(page.heard(), command).toEqual(command === 'play' ? [expect.objectContaining({clip: 20, from: expect.closeTo(place, 1)})] : []);
      expect(element.playing).toBe(command === 'play');
      if (command === 'pause') expect(session.position).toBeCloseTo(place, 5);
      // What is told next has its own place.
      void session.pause();
      void session.seek(3);
      await page.pass(.1);
      expect(session.position).toBe(3);
      element.remove();
    }
  });

  it.each(phases)('ends it there too when the Session is given two in one turn, $phase', async ({until}) => {
    for (const [first, second] of [['pause', 'play'], ['play', 'pause']] as const) {
      const {element, scratch, session} = await held(7);
      await until(scratch);
      const place = element.seconds;
      page.heard();
      void session[first]();
      void session[second]();
      await page.pass(.6);
      expect(page.heard(), `${first} and ${second}`)
        .toEqual(second === 'play' ? [expect.objectContaining({clip: 20, from: expect.closeTo(place, 1)})] : []);
      expect(element.playing).toBe(second === 'play');
      if (second === 'pause') expect(session.position).toBeCloseTo(place, 5);
      element.remove();
    }
  });

  it('leaves the Session where that is told to go, though it was let go a moment ago', async () => {
    for (const [what, command, expected] of [
      ['a seek', (session: ModuleSession) => { void session.seek(12); }, 12],
      ['a pause and a seek', (session: ModuleSession) => { void session.pause(); void session.seek(12); }, 12],
      ['a stop', (session: ModuleSession) => { void session.stop(); }, 0],
    ] as const) {
      const {element, scratch, session} = await held(7);
      void scratch.end();
      await page.pass(.15);
      command(session);
      void session.pause();
      await page.pass(.3);
      expect(session.position, what).toBeCloseTo(expected, 1);
      element.remove();
    }
  });

  it('for the rate or the loop leaves the hand on it', async () => {
    const {element, scratch} = await held();
    element.rate = 2;
    element.setAttribute('loop', '6,16');
    expect(scratch.active).toBe(true);
    await drag(scratch, element, 1);
    page.followed();
    void scratch.end();
    await page.pass(.3);
    unbroken();
    await page.pass(.5);
    const places = unbroken();
    expect(places.at(-1)! - places.at(-11)!).toBeCloseTo(.2, 2);
  });
});

describe('the Session of a clip that is taken hold of', () => {
  it('is not held for others too: there the place moves without a sound', async () => {
    const element = await playing();
    expect(element.beginScratch()).toBeDefined();
    element.pause();
    const member = mount({}, element);
    member.clip = clipOf(9);
    void element.play();
    await page.pass(.5);
    for (const player of [element, member]) {
      expect(player.beginScratch()).toBeUndefined();
      expect(player.playing).toBe(true);
    }
    member.remove();
    await settle();
    expect(element.beginScratch()).toBeDefined();
  });

  it('is not held while its next source loads', async () => {
    const element = await playing();
    element.setAttribute('src', 'next.wav');
    await settle();
    expect(element.beginScratch()).toBeUndefined();
    expect(element.playing).toBe(true);
    loads[0]!.resolve(clipOf(3));
    await page.pass(.5);
    expect(element.beginScratch()).toBeDefined();
  });

  it.each(['clip', 'src'])('starts another %s at zero, which plays on once the last one has been let go', async (by) => {
    for (const state of ['held', 'let go', 'paused']) {
      loads.length = 0;
      const element = await playing();
      if (state === 'paused') element.pause();
      const scratch = element.beginScratch()!;
      await drag(scratch, element, 2, .1);
      if (by === 'src') { element.setAttribute('src', 'next.wav'); await settle(); }
      await drag(scratch, element, 2, .1);
      if (state === 'let go') void scratch.end();
      page.heard();
      if (by === 'src') loads[0]!.resolve(clipOf(3)); else element.clip = clipOf(3);
      await page.pass(.56);
      expect(scratch.active).toBe(false);
      expect(page.heard().filter(({clip}) => clip === 3)).toEqual(state === 'let go' ? [expect.objectContaining({clip: 3, from: 0})] : []);
      expect(element.playing).toBe(state === 'let go');
      if (state !== 'let go') expect(element.seconds).toBe(0);
      element.remove();
    }
  });

  it.each(['is withdrawn', 'fails'])('waits, when it is let go, for a src that has begun to load, until that %s', async (outcome) => {
    const element = await playing(), errors = vi.fn();
    element.addEventListener('webaudio:error', errors);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 2, .1);
    element.setAttribute('src', 'next.wav');
    await settle();
    await drag(scratch, element, 2, .1);
    void scratch.end();
    await page.pass(.5);
    const place = element.seconds;
    page.heard();
    await page.pass(.5);
    expect(page.heard()).toEqual([]);
    if (outcome === 'fails') loads[0]!.reject(new Error('missing')); else element.removeAttribute('src');
    await page.pass(.56);
    expect(page.heard()).toEqual(outcome === 'fails' ? [] : [expect.objectContaining({clip: 8, from: expect.closeTo(place, 1)})]);
    expect(element.playing).toBe(outcome !== 'fails');
    if (outcome === 'fails') expect(element.seconds).toBeCloseTo(place, 5);
    expect(errors).toHaveBeenCalledTimes(outcome === 'fails' ? 1 : 0);
  });

  it.each(['held', 'let go'])('keeps the place that is heard, at rest, when the element moves in the page: %s', async (state) => {
    const element = await playing({}, 20), errors = vi.fn();
    element.addEventListener('webaudio:error', errors);
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 7);
    if (state === 'let go') { void scratch.end(); await page.pass(.1); }
    const place = element.seconds;
    const section = document.body.appendChild(document.createElement('section'));
    section.append(element);
    expect(scratch.active).toBe(false);
    page.followed();
    await page.pass(.5);
    expect(page.followed().slice(1).filter(Boolean)).toEqual([]);
    expect(element.playing).toBe(false);
    expect(element.seconds).toBeCloseTo(place, 5);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('the engine of a clip that is taken hold of', () => {
  const streaming = async () => {
    const element = document.createElement('stream-player') as AudioPlayerElement;
    element.setAttribute('engine', 'media');
    element.audioContext = page.audio;
    document.body.append(element);
    element.clip = songOf(20);
    const started = element.play();
    await page.pass(1.06);
    await started;
    expect(element.player!.timingCapabilities.engine).toBe('media');
    return element;
  };

  it('may be a stream, when the clip has samples too', async () => {
    const element = await streaming();
    const scratch = element.beginScratch()!;
    await page.pass(.2);
    expect(page.followed().at(-1)).toBeUndefined();
    const place = await drag(scratch, element, 3);
    expect(element.seconds).toBeCloseTo(place, 5);
    page.followed();
    void scratch.end();
    await page.pass(.5);
    expect(leap(unbroken())).toBeLessThan(.05);
    expect(element.playing).toBe(true);
    expect(element.seconds).toBeCloseTo(place + .28 * 2 + .22, 1);
  });

  it.each([
    {what: 'taken hold of again', stop: (scratch: AudioScratchSession, element: AudioPlayerElement) => scratch.moveToSeconds(element.seconds)},
    {what: 'taken hold of by another hand', stop: (_: AudioScratchSession, element: AudioPlayerElement) => void element.beginScratch()},
    {what: 'paused', stop: (_: AudioScratchSession, element: AudioPlayerElement) => element.pause()},
    {what: 'stopped', stop: (_: AudioScratchSession, element: AudioPlayerElement) => element.stop()},
  ])('is not heard where it was ahead, when the clip is $what before it has come to its speed', async ({stop}) => {
    page.tailSeconds = .03;
    const element = await streaming();
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 7);
    void scratch.end();
    await page.pass(.15);
    expect(element.sessionTransport!.snapshot.paused).toBe(false);
    const place = element.seconds;
    page.followed();
    stop(scratch, element);
    await page.pass(.3);
    // The scratch alone goes out from where it was; under a hand it slows down on the way.
    expect(page.followed().filter((moment) => moment && (moment.level > 1.2 || Math.abs(moment.seconds - place) > (scratch.active ? 1 : .1)))).toEqual([]);
    void element.play();
    await page.pass(.5);
    expect(page.followed().at(-1)).toMatchObject({level: 1});
  });

  it.each(['playing', 'paused'])('changes when the hand has gone, over what is heard: %s', async (state) => {
    const element = await playing({}, 20);
    if (state === 'paused') element.pause();
    const scratch = element.beginScratch()!, last = element.player;
    element.setAttribute('engine', 'buffer');
    page.followed();
    await drag(scratch, element, 2);
    expect(page.followed().slice(1).every(Boolean)).toBe(true);
    expect(element.player).toBe(last);
    expect(scratch.active).toBe(true);
    void scratch.end();
    await page.pass(.25);
    expect(element.player).toBe(last);
    await page.pass(.75);
    expect(element.player).not.toBe(last);
    expect(element.playing).toBe(state === 'playing');
    if (state === 'playing') expect(leap(unbroken())).toBeLessThan(.04);
    expect(element.sessionTransport!.participantCount).toBe(1);
  });

  it('is held with the next one, which has joined and waits to be heard', async () => {
    const element = await playing({}, 20), last = element.player;
    page.startUpSeconds = .4;
    element.setAttribute('engine', 'buffer');
    await page.pass(.2);
    expect(element.sessionTransport!.participantCount).toBe(2);
    page.startUpSeconds = 0;
    const scratch = element.beginScratch()!;
    page.followed();
    await drag(scratch, element, 2);
    expect(page.followed().slice(1).every(Boolean)).toBe(true);
    expect(element.player).toBe(last);
    void scratch.end();
    await page.pass(1);
    expect(leap(unbroken())).toBeLessThan(.04);
    expect(element.player).not.toBe(last);
    expect(element.sessionTransport!.participantCount).toBe(1);
  });

  it('may be that of a Headless player, which the element conducts', async () => {
    const element = mount(), player = new AudioPlayer(clipOf(20), {audioContext: page.audio});
    element.player = player;
    void element.play();
    await page.pass(1.06);
    page.followed();
    const scratch = element.beginScratch()!;
    await drag(scratch, element, 2);
    void scratch.end();
    await page.pass(.5);
    expect(leap(unbroken(page.followed().slice(1)))).toBeLessThan(.04);
    expect(element.playing).toBe(true);
    element.remove();
    player.dispose();
  });
});
