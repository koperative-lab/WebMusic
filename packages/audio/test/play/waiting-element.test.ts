// @vitest-environment jsdom
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';
import {createAudioClipEditor} from '../../src/view/headless';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioMixerElement, defineAudioMixerElement} from '../../src/play/element/audio-mixer';
import {AudioPlaylistElement, defineAudioPlaylistElement} from '../../src/play/element/audio-playlist';
import {AudioPlayer} from '../../src/play/headless/audio-player';
import {AudioMixer} from '../../src/play/headless/mixer';
import {AudioPlaylist} from '../../src/play/headless/playlist';
import {streamFixtures, streamedClip, type StreamFixture} from './stream-fixture';

interface PendingLoad {resolve(clip: AudioClip): void; reject(error: unknown): void}
const {loads, media} = vi.hoisted(() => ({
  loads: [] as PendingLoad[],
  media: {open: undefined as unknown as (context: BaseAudioContext, url: string) => unknown, unlock: undefined as unknown as (context: BaseAudioContext) => void},
}));
vi.mock('../../src/io/load', () => ({
  loadClipFromUrl: vi.fn(() => new Promise<AudioClip>((resolve, reject) => { loads.push({resolve, reject}); })),
  loadClip: vi.fn(),
}));
vi.mock('../../src/play/element/internal/browser-media-adapter', () => ({
  browserMediaAdapterFactory: Object.assign((context: BaseAudioContext, url: string) => media.open(context, url), {unlock: (context: BaseAudioContext) => media.unlock(context)}),
}));

const TICK = 0.025;
const node = () => ({connect: vi.fn(), disconnect: vi.fn()});
class StubContext extends EventTarget {
  state = 'running'; currentTime = 0; sampleRate = 1000;
  destination = {...node(), context: this};
  /** Whether the browser lets it sound when asked. */
  allowed = true;
  sources: Array<{starts: number[][]; onended: (() => void) | null}> = [];
  resume = vi.fn(() => this.allowed ? Promise.resolve().then(() => { this.to('running'); }) : new Promise<void>(() => {}));
  close = vi.fn(async () => { this.to('closed'); });
  createGain = () => ({...node(), context: this, gain: {value: 1}});
  createStereoPanner = () => ({...node(), context: this, pan: {value: 0}});
  createAnalyser = () => ({...node(), context: this, fftSize: 0, smoothingTimeConstant: 0});
  createBuffer = (numberOfChannels: number, length: number, sampleRate: number) => ({numberOfChannels, length, sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length)});
  createBufferSource = () => {
    const starts: number[][] = [];
    const source = {...node(), context: this, playbackRate: {value: 1}, starts, start: (...at: number[]) => { starts.push(at); }, stop: vi.fn(), onended: null};
    this.sources.push(source);
    return source;
  };
  to(state: string) { if (this.state !== state) { this.state = state; this.dispatchEvent(new Event('statechange')); } }
}

/** One Element on a context whose time the test moves, with what it tells and shows. */
function world(attributes: Record<string, string> = {}, opened?: (stream: StreamFixture) => void) {
  const context = new StubContext();
  const {factory, streams, unlock} = streamFixtures(() => context.currentTime, opened);
  Object.assign(media, {open: factory, unlock});
  const element = document.createElement('audio-player') as AudioPlayerElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  const told: string[] = [];
  for (const name of ['statechange', 'waitingchange', 'end', 'error']) {
    element.addEventListener(`webaudio:${name}`, (event) => {
      const {detail} = event as CustomEvent;
      told.push(name === 'statechange' ? `playing ${detail.playing}` : name === 'waitingchange' ? `waiting ${detail.waiting}`
        : name === 'error' ? `error ${detail.message}` : `end, playing ${element.playing}`);
    });
  }
  element.audioContext = context as unknown as AudioContext;
  document.body.append(element);
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const advance = async (seconds: number) => {
    for (let ticks = Math.round(seconds / TICK); ticks > 0; ticks--) { context.currentTime += TICK; await vi.advanceTimersByTimeAsync(TICK * 1000); }
  };
  const strip = () => element.shadowRoot!.querySelector('.wap-strip')!;
  const button = () => strip().querySelector('button')!;
  const press = async () => { button().click(); await settle(); };
  const seek = () => strip().querySelector('[role="slider"]')!;
  return {context, element, streams, unlock, told, settle, advance, press, seek,
    get offers() { return button().getAttribute('aria-label'); },
    get busy() { return element.getAttribute('aria-busy') === 'true'; },
    get status() { const host = element.shadowRoot!.querySelector<HTMLElement>('[part~="audio-player-status"]')!; return host.hidden ? undefined : host.dataset.kind; },
    get clock() { return strip().querySelector('[part~="audio-player-time"]')!.textContent; }};
}
const decoded = (seconds = 4) => createAudioClip({sampleRate: 1000, channelData: [new Float32Array(seconds * 1000)]});
/** Whether the browser counts what happens now as the user's press. */
const pressed = (isActive: boolean) => vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {userActivation: {isActive, hasBeenActive: true}}));

beforeAll(() => { defineAudioPlayerElement(); defineAudioPlaylistElement(); defineAudioMixerElement(); });
beforeEach(() => vi.useFakeTimers());
afterEach(() => { document.body.replaceChildren(); loads.length = 0; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('<audio-player> between a press and the first sound', () => {
  it('waits for the browser\'s permission with an edited document and a list as with a clip', async () => {
    const document = createAudioClipEditor(decoded());
    for (const give of [
      (element: AudioPlayerElement) => { element.clip = decoded(); },
      (element: AudioPlayerElement) => { element.editor = document; },
      (element: AudioPlayerElement) => { element.setTransport(new AudioPlaylist({entries: [{id: 'a', clip: decoded()}]})); },
    ]) {
      const w = world();
      w.context.to('suspended');
      w.context.allowed = false;
      give(w.element);
      await w.advance(0.1);
      pressed(false);
      let started = false;
      void w.element.play()!.then(() => { started = true; });
      await w.advance(3);
      expect([w.element.waiting, w.element.playing, w.offers, w.busy, started]).toEqual([true, false, 'Play', false, false]);
      // The next press is what it waited for, and a pause is not kept from being carried out.
      w.element.pause();
      await w.advance(0.1);
      expect([w.element.waiting, w.offers, started]).toEqual([false, 'Play', true]);
      pressed(true);
      w.context.allowed = true;
      await w.press();
      await w.advance(0.5);
      expect([w.element.waiting, w.element.playing, w.offers]).toEqual([false, true, 'Pause']);
      w.element.remove();
      await w.settle();
    }
  });

  it('offers Pause at once for a mix as well, which no Session tells of its start', async () => {
    const w = world(), mixer = new AudioMixer({audioContext: w.context as unknown as AudioContext});
    mixer.add({id: 'a', clip: decoded()});
    w.element.setTransport(mixer.transport);
    await w.settle();
    w.context.to('suspended');
    w.context.allowed = false;
    w.element.shadowRoot!.querySelector<HTMLButtonElement>('.wap-strip button')!.click();
    expect([w.offers, w.element.waiting, w.element.playing]).toEqual(['Pause', true, false]);
    await w.press();
    expect([w.offers, w.element.waiting]).toEqual(['Play', false]);
    mixer.dispose();
  });

  it('offers Pause at once, shows a wait that lasts as busy, and gives the start up with the second press', async () => {
    const w = world();
    w.element.clip = decoded();
    await w.settle();
    let prepared!: () => void;
    vi.spyOn(w.element.player!, 'preload').mockImplementation(() => new Promise((resolve) => { prepared = resolve; }));
    w.told.length = 0;
    await w.press();
    expect([w.offers, w.element.waiting, w.element.playing, w.busy, w.told]).toEqual(['Pause', true, false, false, ['waiting true']]);
    await w.advance(0.2);
    expect([w.busy, w.status]).toEqual([false, undefined]);
    await w.advance(0.1);
    expect([w.busy, w.status, w.element.loading]).toEqual([true, 'loading', false]);
    await w.press();
    expect([w.offers, w.element.waiting, w.busy, w.status]).toEqual(['Play', false, false, undefined]);
    prepared();
    await w.advance(1);
    expect([w.element.playing, w.context.sources.length, w.told]).toEqual([false, 0, ['waiting true', 'waiting false']]);
    await w.press();
    prepared();
    await w.advance(0.5);
    expect([w.offers, w.element.playing, w.element.waiting, w.busy]).toEqual(['Pause', true, false, false]);
    expect(w.told.slice(2)).toEqual(['waiting true', 'waiting false', 'playing true']);
  });

  it('does not show an ordinary start as busy', async () => {
    const w = world(), busy: boolean[] = [];
    w.element.clip = decoded();
    await w.settle();
    new MutationObserver(() => busy.push(w.busy)).observe(w.element, {attributeFilter: ['aria-busy']});
    await w.press();
    await w.advance(1);
    expect([w.element.playing, busy]).toEqual([true, []]);
  });

  it('asks the browser for sound inside the press, for what loads, is prepared or streams', async () => {
    const w = world({src: '/song.mp3'});
    await w.settle();
    w.context.to('suspended');
    w.context.resume.mockClear();
    w.element.play();
    // Nothing was awaited since: a browser forgets a press while a source loads.
    expect([w.context.resume.mock.calls.length > 0, w.unlock.mock.calls.length, w.offers]).toEqual([true, 1, 'Pause']);
    w.told.length = 0;
    await w.advance(1);
    loads[0]!.resolve(decoded());
    await w.advance(0.2);
    // One wait, until it is heard: what has loaded and is not yet a member of the Session waits as well.
    expect([w.element.playing, w.told]).toEqual([true, ['waiting false', 'playing true']]);
    w.element.pause();
    w.element.clip = streamedClip('/stream.mp3');
    await w.settle();
    w.context.to('suspended');
    w.context.resume.mockClear();
    w.element.play();
    expect([w.context.resume.mock.calls.length > 0, w.streams[0]!.unlock.mock.calls.length]).toEqual([true, 1]);
    await w.advance(0.2);
    expect(w.element.playing).toBe(true);
  });

  it('asks inside the press as well for what a player nested in it loads', async () => {
    const w = world(), nested = document.createElement('audio-player') as AudioPlayerElement;
    nested.setAttribute('src', '/song.mp3');
    w.element.append(nested);
    await w.settle();
    w.context.to('suspended');
    w.context.resume.mockClear();
    void w.element.play();
    expect([w.context.resume.mock.calls.length > 0, w.unlock.mock.calls.length]).toEqual([true, 1]);
    await w.advance(0.5);
    loads[0]!.resolve(decoded());
    await w.advance(0.2);
    expect([w.element.playing, w.context.sources.length]).toEqual([true, 1]);
  });

  it('asks inside the press as well for a player that still leaves the Session of its last place in the page', async () => {
    const w = world(), {factory, streams} = streamFixtures(() => w.context.currentTime, (stream) => { stream.data = 0; });
    const player = new AudioPlayer(streamedClip('/slow.mp3'), {audioContext: w.context as unknown as AudioContext, mediaAdapterFactory: factory});
    w.element.player = player;
    await w.settle();
    void w.element.play();
    await w.advance(0.1);
    const [stream] = streams;
    w.element.remove();
    document.body.append(w.element);
    stream!.unlock.mockClear();
    w.context.to('suspended');
    w.context.resume.mockClear();
    void w.element.play();
    expect([stream!.unlock.mock.calls.length, w.context.resume.mock.calls.length > 0]).toEqual([1, true]);
    stream!.load();
    await w.advance(0.5);
    expect([w.element.playing, streams.length]).toEqual([true, 1]);
    w.element.remove();
    player.dispose();
  });

  it('offers Play while the browser allows no sound, and sounds with the press on it', async () => {
    const w = world();
    w.element.clip = decoded();
    await w.settle();
    w.context.to('suspended');
    w.context.allowed = false;
    pressed(false);
    // A page that starts by itself: nothing happens until somebody presses.
    void w.element.play();
    await w.advance(0.5);
    expect([w.offers, w.element.waiting, w.busy, w.status]).toEqual(['Play', true, false, undefined]);
    pressed(true);
    w.context.allowed = true;
    await w.press();
    await w.advance(0.2);
    expect([w.offers, w.element.playing, w.context.sources.length]).toEqual(['Pause', true, 1]);
  });

  it('offers Play as well when the context stops during a wait, and Pause as soon as it runs again', async () => {
    const w = world({}, (stream) => { stream.data = 0; });
    w.element.clip = streamedClip('/slow.mp3');
    await w.settle();
    pressed(true);
    await w.press();
    pressed(false);
    await w.advance(5);
    expect([w.element.waiting, w.offers, w.busy]).toEqual([true, 'Pause', true]);
    for (let times = 0; times < 2; times++) {
      w.context.to('suspended');
      await w.advance(1);
      expect([w.element.waiting, w.offers, w.busy]).toEqual([true, 'Pause', true]);
      await w.advance(1.5);
      expect([w.element.waiting, w.offers, w.busy]).toEqual([true, 'Play', false]);
      w.context.to('running');
      expect([w.element.waiting, w.offers, w.busy]).toEqual([true, 'Pause', true]);
      await w.advance(3);
    }
    w.streams[0].load();
    await w.advance(0.5);
    expect([w.element.playing, w.offers, w.busy]).toEqual([true, 'Pause', false]);
  });

  it('is no error to take out of the page while a start and what was set meanwhile still wait', async () => {
    const w = world();
    w.element.clip = decoded();
    await w.settle();
    w.context.to('suspended');
    w.context.allowed = false;
    await w.press();
    w.element.loop = true;
    w.element.rate = 1.5;
    w.element.seek(1);
    await w.advance(0.1);
    w.element.remove();
    document.body.append(w.element);
    await w.advance(0.5);
    expect(w.told).toEqual(['waiting true', 'waiting false']);
    // In its new place it plays as before, with what was set.
    w.context.allowed = true;
    await w.press();
    await w.advance(1);
    expect([w.element.playing, w.offers, w.element.sessionTransport!.snapshot.rate, w.element.sessionTransport!.snapshot.loop?.endSeconds]).toEqual([true, 'Pause', 1.5, 4]);
  });

  it('takes the next press for a start when the first one was not granted', async () => {
    const w = world();
    w.element.clip = decoded();
    await w.settle();
    w.context.to('suspended');
    w.context.allowed = false;
    await w.press();
    expect(w.offers).toBe('Pause');
    await w.advance(2.1);
    expect([w.offers, w.element.waiting, w.busy]).toEqual(['Play', true, false]);
    w.context.allowed = true;
    await w.press();
    await w.advance(0.2);
    expect([w.offers, w.element.playing, w.context.sources.length]).toEqual(['Pause', true, 1]);
  });
});

describe('<audio-player> with a streamed clip', () => {
  const stream = (opened?: (stream: StreamFixture) => void) => {
    const w = world({}, opened);
    w.element.clip = streamedClip('/song.mp3');
    return w;
  };

  it('waits until it is heard, follows it, and never pauses or moves it for its clock', async () => {
    const w = stream((one) => { one.data = 0; one.latency = 0.3; });
    await w.settle();
    await w.press();
    await w.advance(1.6);
    expect([w.element.waiting, w.element.playing, w.element.seconds, w.busy]).toEqual([true, false, 0, true]);
    w.streams[0]!.load();
    await w.advance(5);
    expect([w.element.waiting, w.element.playing, w.busy]).toEqual([false, true, false]);
    expect(w.element.seconds).toBeCloseTo(4.7, 1);
    expect(w.element.sessionTransport!.position).toBeCloseTo(w.streams[0]!.currentTime, 1);
    expect([w.streams[0]!.plays, w.streams[0]!.moves]).toEqual([1, []]);
    expect(w.told).toEqual(['waiting true', 'waiting false', 'playing true']);
  });

  it('plays round and round with `loop` from the first press on, once its length is known', async () => {
    for (const preload of ['auto', 'none']) {
      const w = world({loop: '', preload}, (stream) => { stream.duration = NaN; stream.data = 0; });
      w.element.clip = streamedClip('/short.mp3');
      await w.settle();
      if (preload === 'auto') { w.streams[0]!.duration = 2; w.streams[0]!.load(); }
      await w.settle();
      expect(w.element.sessionTransport!.snapshot.loop).toEqual(preload === 'auto' ? {startSeconds: 0, endSeconds: 2} : null);
      await w.press();
      if (preload === 'none') { w.streams[0]!.duration = 2; w.streams[0]!.load(); }
      await w.advance(1);
      expect([w.element.playing, w.element.sessionTransport!.snapshot.loop]).toEqual([true, {startSeconds: 0, endSeconds: 2}]);
      await w.advance(4);
      expect(w.element.playing).toBe(true);
      expect(w.element.seconds).toBeCloseTo(1, 0);
      expect(w.streams[0]!.moves).toEqual([0, 0]);
      await w.press();
      expect([w.element.playing, w.offers]).toEqual([false, 'Play']);
      w.element.remove();
      await w.settle();
    }
  });

  it('tells no end where its media ends a moment before its loop does, unless the loop goes meanwhile', async () => {
    const w = world({loop: ''}, (one) => { one.duration = 2; });
    w.element.clip = streamedClip('/short.mp3');
    await w.settle();
    await w.press();
    await w.advance(1.925);
    w.streams[0]!.finish();
    await w.advance(1);
    expect([w.element.playing, w.told, w.streams[0]!.moves]).toEqual([true, ['waiting true', 'waiting false', 'playing true'], [0]]);
    expect(w.element.seconds).toBeCloseTo(0.9, 1);
    w.told.length = 0;
    await w.advance(1);
    w.streams[0]!.finish();
    w.element.loop = false;
    await w.advance(1);
    expect([w.element.playing, w.told, w.streams[0]!.moves]).toEqual([false, ['playing false', 'end, playing false'], [0]]);
    // The next one is an ordinary one.
    w.told.length = 0;
    await w.press();
    await w.advance(1);
    w.streams[0]!.finish();
    expect(w.told).toEqual(['waiting true', 'waiting false', 'playing true', 'playing false', 'end, playing false']);
  });

  it('comes back with every pass of a loop beside a longer clip, and tells its end where none takes it back', async () => {
    const w = world({}, (one) => { one.duration = 2; });
    w.element.clip = decoded(8);
    const inner = document.createElement('audio-player') as AudioPlayerElement, told: string[] = [];
    for (const name of ['statechange', 'end']) {
      inner.addEventListener(`webaudio:${name}`, (event) => told.push(name === 'end' ? 'end' : `playing ${(event as CustomEvent).detail.playing}`));
    }
    inner.clip = streamedClip('/short.mp3');
    w.element.append(inner);
    await w.settle();
    const session = inner.sessionTransport!, stream = w.streams[0]!;
    expect(session).toBe(w.element.sessionTransport);
    await session.setLoop({startSeconds: 1, endSeconds: 4});
    await w.press();
    await w.advance(2.1);
    stream.finish();
    await w.advance(1.4);
    expect([session.snapshot.paused, told]).toEqual([false, ['playing true']]);
    await w.advance(1.5);
    // Its second pass, from the loop's start on.
    expect(session.position).toBeCloseTo(1.9, 0);
    expect([stream.plays, stream.paused, stream.moves]).toEqual([2, false, [expect.closeTo(1, 1)]]);
    expect(Math.abs(stream.currentTime - session.position)).toBeLessThan(0.1);
    await session.setLoop(null);
    await w.advance(0.5);
    stream.finish();
    await w.advance(1);
    // The others play on, and `playing` is theirs.
    expect([session.snapshot.paused, told, inner.playing]).toEqual([false, ['playing true', 'playing false', 'end'], true]);
  });

  it.each([['less than it told', 30], ['known only then', NaN]])('goes round with `loop` where its media ends, when its length is %s', async (_name, length) => {
    const w = world({loop: ''}, (one) => { one.duration = length; });
    w.element.clip = streamedClip('/song.mp3');
    await w.settle();
    await w.press();
    await w.advance(2);
    const [stream] = w.streams;
    stream.duration = stream.currentTime;
    stream.finish();
    // From then on it knows, and goes round in time.
    for (let pass = 0; pass < 3; pass++) {
      await w.advance(1);
      expect([w.element.playing, w.offers, w.told.filter((text) => /end|false/.test(text))]).toEqual([true, 'Pause', ['waiting false']]);
      expect(stream.currentTime).toBeCloseTo(1, 0);
      expect(w.element.seconds).toBeCloseTo(stream.currentTime, 1);
      await w.advance(stream.duration - 1);
    }
    expect(stream.moves).toHaveLength(4);
    await w.press();
    expect([w.element.playing, w.offers]).toEqual([false, 'Play']);
  });

  it('makes way for the next clip while its own data have not come', async () => {
    const w = world({}, (stream) => { stream.data = 0; });
    w.element.clip = streamedClip('/slow.mp3');
    await w.settle();
    w.element.clip = decoded();
    await w.settle();
    await w.press();
    await w.advance(0.5);
    // Late, and of no use to anybody.
    w.streams[0].load();
    await w.advance(0.5);
    expect([w.element.playing, w.element.waiting, w.offers]).toEqual([true, false, 'Pause']);
    expect(w.element.seconds).toBeCloseTo(0.95, 1);
    await w.press();
    expect([w.element.playing, w.offers, w.told]).toEqual([false, 'Play', ['waiting true', 'waiting false', 'playing true', 'playing false']]);
  });

  it('is shown as busy where it takes the place of one that plays and play() finds it on its way', async () => {
    const w = world({}, (stream) => { if (stream.url === '/next.mp3') stream.data = 0; });
    w.element.clip = streamedClip('/first.mp3');
    await w.settle();
    await w.press();
    await w.advance(1);
    w.element.clip = streamedClip('/next.mp3');
    await w.settle();
    void w.element.play();
    await w.advance(1);
    expect([w.element.waiting, w.offers, w.busy, w.status]).toEqual([true, 'Pause', true, 'loading']);
    w.streams.at(-1)!.load();
    await w.advance(1);
    expect([w.element.playing, w.offers, w.busy, w.status]).toEqual([true, 'Pause', false, undefined]);
  });

  it.each([
    ['another engine', (w: ReturnType<typeof world>) => { w.element.setAttribute('engine', 'media'); }],
    ['another stream', (w: ReturnType<typeof world>) => { w.element.clip = streamedClip('/other.mp3'); }],
    ['a list', (w: ReturnType<typeof world>) => { w.element.setTransport(new AudioPlaylist({entries: [{id: 'a', clip: streamedClip('/entry.mp3')}], audioContext: w.context as unknown as AudioContext, mediaAdapterFactory: media.open as never})); }],
  ])('goes on waiting with %s that takes its place, and tells of no other wait', async (_name, change) => {
    const w = world({}, (stream) => { stream.data = 0; });
    w.element.clip = streamedClip('/slow.mp3');
    await w.settle();
    await w.press();
    await w.advance(0.5);
    change(w);
    expect([w.element.waiting, w.offers, w.busy, w.status]).toEqual([true, 'Pause', true, 'loading']);
    await w.advance(0.5);
    expect([w.element.waiting, w.offers, w.busy, w.status, w.told]).toEqual([true, 'Pause', true, 'loading', ['waiting true']]);
    w.streams.at(-1)!.load();
    await w.advance(0.5);
    expect([w.element.playing, w.offers, w.busy, w.told]).toEqual([true, 'Pause', false, ['waiting true', 'waiting false', 'playing true']]);
  });

  it('goes on waiting with a clip or another src in the place of a src that loads, and tells of no other wait', async () => {
    const w = world({}, (stream) => { stream.data = 0; });
    w.element.setAttribute('src', '/first.wav');
    await w.settle();
    await w.press();
    await w.advance(0.5);
    w.element.setAttribute('src', '/second.wav');
    await w.advance(0.5);
    w.element.clip = streamedClip('/slow.mp3');
    await w.advance(0.5);
    w.element.setAttribute('src', '/third.wav');
    await w.advance(0.5);
    expect([w.element.waiting, w.offers, w.busy, w.told]).toEqual([true, 'Pause', true, ['waiting true']]);
    loads.at(-1)!.resolve(decoded());
    await w.advance(0.5);
    expect([w.element.playing, w.offers, w.busy, w.told]).toEqual([true, 'Pause', false, ['waiting true', 'waiting false', 'playing true']]);
  });

  it('goes on waiting for another src of a player nested in it, and tells of no other wait', async () => {
    const w = world(), nested = document.createElement('audio-player') as AudioPlayerElement, told: unknown[] = [];
    w.element.addEventListener('webaudio:waitingchange', (event) => { if (event.target === w.element) told.push((event as CustomEvent).detail.waiting); });
    nested.setAttribute('src', '/first.wav');
    w.element.append(nested);
    await w.settle();
    await w.press();
    await w.advance(0.5);
    nested.setAttribute('src', '/second.wav');
    await w.advance(0.5);
    expect([w.element.waiting, w.offers, w.busy, told]).toEqual([true, 'Pause', true, [true]]);
    loads.at(-1)!.resolve(decoded());
    await w.advance(0.5);
    expect([w.element.playing, w.offers, w.busy, told]).toEqual([true, 'Pause', false, [true, false]]);
  });

  it.each(['comes', 'fails', 'is given up'])('waits for the next src once the last source is over, until that %s', async (how) => {
    const w = world({}, (stream) => { stream.duration = 2; });
    w.element.clip = streamedClip('/last.mp3');
    await w.settle();
    await w.press();
    w.element.setAttribute('src', '/next.wav');
    await w.advance(2.1);
    w.told.length = 0;
    w.streams[0]!.finish();
    await w.advance(0.5);
    expect([w.element.waiting, w.element.playing, w.offers, w.busy, w.told]).toEqual([true, false, 'Pause', true, ['waiting true', 'playing false', 'end, playing false']]);
    w.told.length = 0;
    if (how === 'comes') loads[0]!.resolve(decoded());
    else if (how === 'fails') loads[0]!.reject(new Error('not found'));
    else await w.press();
    await w.advance(0.5);
    const plays = how === 'comes';
    expect([w.element.waiting, w.element.playing, w.offers]).toEqual([false, plays, plays ? 'Pause' : 'Play']);
    expect(w.told).toEqual(plays ? ['waiting false', 'playing true'] : how === 'fails' ? ['waiting false', 'error not found'] : ['waiting false']);
  });

  it('stands still where the data ends and goes on by itself', async () => {
    const w = stream((one) => { one.data = 3; });
    await w.settle();
    await w.press();
    await w.advance(6);
    expect([w.element.seconds, w.element.waiting, w.element.playing, w.offers, w.busy, w.status]).toEqual([3, true, false, 'Pause', true, 'loading']);
    w.streams[0]!.load();
    await w.advance(2);
    expect([w.element.playing, w.busy]).toEqual([true, false]);
    expect(w.element.sessionTransport!.position).toBeCloseTo(w.streams[0]!.currentTime, 1);
    expect(w.element.seconds).toBeGreaterThan(4.8);
    expect([w.streams[0]!.plays, w.streams[0]!.moves]).toEqual([1, []]);
    expect(w.told.slice(3)).toEqual(['waiting true', 'playing false', 'waiting false', 'playing true']);
    // A press while it waits pauses it, and what arrives then is not heard.
    w.streams[0]!.data = w.streams[0]!.currentTime;
    await w.advance(1);
    await w.press();
    w.streams[0]!.load();
    await w.advance(1);
    expect([w.offers, w.element.playing, w.element.waiting, w.streams[0]!.paused]).toEqual(['Play', false, false, true]);
  });

  it.each([['not known', NaN], ['endless', Infinity]])('plays one whose length is %s until it ends, and shows no end time', async (_name, length) => {
    const w = stream((one) => { one.duration = length; });
    await w.settle();
    expect([w.clock, w.seek().getAttribute('aria-disabled')]).toEqual(['0:00/ —', 'true']);
    await w.press();
    await w.advance(5);
    expect([w.element.playing, w.offers, w.clock]).toEqual([true, 'Pause', '0:05/ —']);
    // No part of an unknown length can be asked for: it does not go back to 0.
    w.element.seekFraction(0.5);
    await w.advance(0.1);
    expect(w.element.seconds).toBeGreaterThan(5);
    w.streams[0]!.finish();
    await w.advance(1);
    expect(w.told).toEqual(['waiting true', 'waiting false', 'playing true', 'playing false', 'end, playing false']);
    expect([w.offers, w.element.playing, w.clock]).toEqual(['Play', false, '0:05/ 0:05']);
  });

  it('ends with its media and not with the length it told, once, and starts over with the next press', async () => {
    const w = stream((one) => { one.duration = 4; });
    await w.settle();
    await w.press();
    await w.advance(3);
    // The file is a little longer than it said.
    w.streams[0]!.duration = 4.2;
    await w.advance(1.1);
    expect([w.element.playing, w.streams[0]!.paused]).toEqual([true, false]);
    await w.advance(0.5);
    w.streams[0]!.onended!();
    await w.advance(1);
    expect(w.told.slice(3)).toEqual(['playing false', 'end, playing false']);
    expect([w.streams[0]!.plays, w.element.sessionTransport!.snapshot.ended]).toEqual([1, true]);
    w.element.seek(4.2);
    await w.advance(0.5);
    expect(w.told.filter((entry) => entry.startsWith('end'))).toHaveLength(1);
    await w.press();
    await w.advance(1);
    expect([w.element.playing, w.streams[0]!.plays]).toEqual([true, 2]);
    expect(w.element.seconds).toBeLessThan(1.1);
  });

  it('is paused when it breaks off, tells the failure, and opens another one with the next press', async () => {
    const w = stream();
    await w.settle();
    await w.press();
    await w.advance(5);
    w.streams[0]!.fail();
    expect(w.told.slice(3)).toEqual(['playing false', 'error The audio stream broke off.']);
    expect([w.offers, w.element.playing, w.element.waiting]).toEqual(['Play', false, false]);
    expect(w.element.seconds).toBeCloseTo(5, 1);
    await w.press();
    await w.advance(1);
    expect([w.element.playing, w.streams.length]).toEqual([true, 2]);
    expect(w.element.seconds).toBeCloseTo(6, 0);
  });
});

describe('<audio-player> that is put behind its end', () => {
  it.each([['decoded', 'running'], ['decoded', 'suspended'], ['streamed', 'running'], ['streamed', 'suspended']])('is over with that when its clip is %s and its context %s', async (kind, state) => {
    const w = world({}, (one) => { one.duration = 4; });
    w.element.clip = kind === 'decoded' ? decoded() : streamedClip('/song.mp3');
    await w.settle();
    await w.press();
    await w.advance(1);
    w.context.to(state);
    w.told.length = 0;
    w.element.seek(9);
    await w.settle();
    expect([w.element.playing, w.element.waiting, w.offers, w.element.seconds, w.told]).toEqual([false, false, 'Play', 4, ['playing false', 'end, playing false']]);
    // A press begins anew.
    w.context.to('running');
    await w.press();
    await w.advance(1);
    expect([w.element.playing, w.element.seconds]).toEqual([true, expect.closeTo(0.95, 1)]);
  });
});

describe('<audio-player> whose decoded clip can sound no longer', () => {
  it('is paused with the failure of its context', async () => {
    const w = world();
    w.element.clip = decoded();
    await w.settle();
    await w.press();
    await w.advance(1);
    expect(w.element.playing).toBe(true);
    await w.context.close();
    await w.settle();
    expect([w.offers, w.element.playing, w.element.waiting]).toEqual(['Play', false, false]);
    expect(w.told.slice(2, 4)).toEqual(['playing true', 'playing false']);
    expect(w.told[4]).toMatch(/^error .*AudioContext/);
  });
});

describe('<audio-player> over a queue of streams', () => {
  it('plays every entry whole and once, waits between them, and starts the last one over after its end', async () => {
    const w = world({}, (one) => { one.duration = one.url === '/a.mp3' ? 2 : 3; });
    const queue = new AudioPlaylist({entries: [{id: 'a', clip: streamedClip('/a.mp3')}, {id: 'b', clip: streamedClip('/b.mp3')}],
      audioContext: w.context as unknown as AudioContext, mediaAdapterFactory: media.open as never});
    w.element.setTransport(queue);
    await w.settle();
    await w.press();
    await w.advance(1.5);
    expect([w.element.playing, queue.index, w.clock]).toEqual([true, 0, '0:01/ 0:02']);
    await w.advance(0.5);
    w.streams[0]!.finish();
    await w.settle();
    expect([queue.index, w.offers]).toEqual([1, 'Pause']);
    await w.advance(1.5);
    const session = w.element.sessionTransport!;
    expect([w.element.playing, w.element.waiting, session.snapshot.durationSeconds]).toEqual([true, false, 3]);
    expect(session.position).toBeCloseTo(w.streams[1]!.currentTime, 1);
    await w.advance(2);
    w.streams[1]!.finish();
    await w.advance(1);
    expect(w.streams.map(({plays, moves}) => [plays, moves])).toEqual([[1, []], [1, []]]);
    expect([w.element.playing, w.offers, w.told.filter((entry) => entry.startsWith('end'))]).toEqual([false, 'Play', ['end, playing false']]);
    await w.press();
    await w.advance(1);
    expect([w.element.playing, queue.index]).toEqual([true, 1]);
    expect(w.element.seconds).toBeLessThan(1.1);
    // A place given after the end is kept.
    await w.advance(2.1);
    w.streams[2]!.finish();
    await w.advance(0.5);
    w.element.seek(2);
    await w.press();
    await w.advance(0.5);
    expect(w.element.seconds).toBeCloseTo(2.5, 1);
    queue.dispose();
  });
});

describe('<audio-player> over a list beside other members', () => {
  /** A list and a clip nested in one player's Session, which is kept prepared as <score-player> and a mounted component keep theirs. */
  async function beside(entries: AudioClip[], seconds = 40, {loop = false, opened}: {loop?: boolean; opened?: (stream: StreamFixture) => void} = {}) {
    const w = world({}, opened);
    const [list, other] = [0, 1].map(() => w.element.appendChild(document.createElement('audio-player') as AudioPlayerElement)) as [AudioPlayerElement, AudioPlayerElement];
    const queue = new AudioPlaylist({entries: entries.map((clip, index) => ({id: 'abc'[index]!, clip})), loop,
      audioContext: w.context as unknown as AudioContext, mediaAdapterFactory: media.open as never});
    const long = decoded(seconds), told: string[] = [];
    list.setTransport(queue);
    other.clip = long;
    list.addEventListener('webaudio:end', () => told.push('end'));
    queue.on('trackchange', ({id}) => told.push(id));
    const session = w.element.sessionTransport!;
    session.subscribe((event) => {
      if (event.type === 'participants') queueMicrotask(() => { void session.preload().catch(() => {}); });
      if (event.type === 'commit') told.push(`${event.commit.command.type} ${+event.snapshot.position.toFixed(2)}`);
    });
    await w.settle();
    const sources = () => w.context.sources as Array<{starts: number[][]; stop: {mock: {calls: unknown[]}}; onended: (() => void) | null; buffer: {duration: number}; over?: boolean}>;
    /** Time passes, and a source that has played out says so, as in a browser. */
    const advance = async (time: number) => {
      for (let ticks = Math.round(time / TICK); ticks > 0; ticks--) {
        await w.advance(TICK);
        for (const source of sources()) {
          const [when = Infinity, offset = 0] = source.starts[0] ?? [];
          if (source.over || source.stop.mock.calls.length || w.context.currentTime < when + source.buffer.duration - offset) continue;
          source.over = true;
          source.onended?.();
        }
        for (const stream of w.streams) if (!stream.paused && stream.ended) stream.finish();
        await w.settle();
      }
    };
    /** The starts of the clip and of the list's entries: the time and the place each was started at. */
    const starts = (clip: boolean) => sources().filter(({buffer}) => (buffer.duration === seconds) === clip).map(({starts: [start]}) => start!.slice(0, 2).map((value) => +value.toFixed(3)));
    /** A command, and half a second in which it is carried out: a stream takes its time. */
    const after = async (command: Promise<unknown> | undefined) => { await advance(0.5); await command; };
    await after(w.element.play());
    return {...w, list, queue, session, told, advance, starts, after};
  }
  const kinds: Array<[string, AudioClip[], number]> = [['decoded', [decoded(2)], 0], ['streamed', [streamedClip('/a.mp3')], 1]];
  const two = (stream: StreamFixture) => { stream.duration = 2; };

  it.each(kinds)('leaves them alone when it has played out, and opens nothing again (%s)', async (_kind, entries, streams) => {
    const w = await beside(entries, 40, {opened: two});
    await w.advance(5.5);
    expect(w.told).toEqual(['a', 'play 0', 'end']);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false, ended: false});
    expect(w.session.position).toBeCloseTo(6, 0);
    expect([w.starts(true).length, w.streams.length]).toEqual([1, streams]);
    w.queue.dispose();
  });

  it.each(kinds)('is the end of the Session when it ends last, once, and begins anew with the next play (%s)', async (_kind, entries) => {
    const w = await beside(entries, 1, {opened: two});
    await w.advance(3.5);
    expect(w.told).toEqual(['a', 'play 0', 'end', 'pause 2']);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: true, position: 2, durationSeconds: 2});
    await w.after(w.element.play());
    await w.advance(0.5);
    expect(w.told.slice(4)).toEqual(['a', 'play 0']);
    expect([w.session.position, w.queue.seconds]).toEqual([1, 1].map((value) => expect.closeTo(value, 0)));
    w.queue.dispose();
  });

  it.each(kinds)('stays silent behind its end, whatever its Session is told, and goes on from an earlier place (%s)', async (_kind, entries) => {
    const w = await beside(entries, 40, {opened: two});
    await w.advance(3.5);
    expect(w.told.splice(0)).toEqual(['a', 'play 0', 'end']);
    const {session} = w;
    await w.after(session.seek(8));
    await w.after(session.setRate(1.5));
    await w.after(session.setRate(1));
    await w.after(session.play());
    await session.pause();
    await w.after(session.play());
    expect(w.told.map((entry) => entry.split(' ')[0])).toEqual(['seek', 'rate', 'rate', 'play', 'pause', 'play']);
    expect([w.queue.ended, w.queue.playing, session.position]).toEqual([true, false, expect.closeTo(10.5, 0)]);
    w.told.length = 0;
    await w.after(session.seek(1));
    expect([w.queue.playing, w.queue.seconds, session.position]).toEqual([true, expect.closeTo(1.45, 1), expect.closeTo(1.45, 1)]);
    await w.advance(1.5);
    expect(w.told).toEqual(['a', 'seek 1', 'end']);
    w.queue.dispose();
  });

  it.each(kinds)('lets them go on while it rests at another entry that took the place of its own, and begins with them at the next start (%s)', async (_kind, entries) => {
    for (const time of [0.5, 3]) {
      const w = await beside(entries, 40, {opened: two});
      await w.advance(time);
      w.told.length = 0;
      w.queue.setEntries([{id: 'b', clip: entries[0]!}]);
      await w.advance(1);
      expect(w.told).toEqual(['b']);
      expect([w.session.snapshot, w.queue.playing, w.starts(true).length]).toMatchObject([{paused: false, waiting: false, position: expect.closeTo(time + 1.5, 0)}, false, 1]);
      await w.session.pause();
      await w.after(w.session.play());
      await w.advance(0.5);
      expect(w.told.map((entry) => entry.split(' ')[0])).toEqual(['b', 'pause', 'seek', 'play']);
      expect([w.queue.playing, w.queue.seconds, w.session.position]).toEqual([true, expect.closeTo(1, 0), expect.closeTo(w.queue.seconds, 1)]);
      expect(w.starts(true).map(([, from]) => from)).toEqual([0, 0]);
      w.queue.dispose();
      w.element.remove();
    }
  });

  it.each([false, true])('begins every entry together with them, from one origin (one entry, looped: %s)', async (loop) => {
    const w = await beside(loop ? [decoded(2)] : [decoded(2), decoded(2), decoded(2)], 40, {loop});
    await w.advance(4.5);
    expect(w.told).toEqual(loop ? ['a', 'play 0', 'a', 'seek 0', 'a', 'seek 0'] : ['a', 'play 0', 'b', 'seek 0', 'c', 'seek 0']);
    // The clip is heard from its beginning with every entry, at the sample at which the entry begins.
    expect(w.starts(true)).toEqual([0, 1, 2].map(() => [expect.any(Number), 0]));
    expect(w.starts(false)).toEqual(w.starts(true));
    expect(w.session.position).toBeCloseTo(w.queue.seconds, 2);
    w.queue.dispose();
  });

  it('lets a streamed entry begin together with them once it has data, and none of them misses its first moment', async () => {
    let entries = 0;
    const w = await beside(['/a.mp3', '/b.mp3', '/c.mp3'].map(streamedClip), 40, {opened: (stream) => { two(stream); stream.latency = 0.1; if (entries++ > 0) stream.data = 0; }});
    await w.advance(2.5);
    // The second entry has none yet: everybody stands at its beginning.
    expect(w.told).toEqual(['a', 'play 0', 'b']);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    expect(w.starts(true)).toHaveLength(1);
    w.streams[1]!.load();
    await w.advance(1);
    const [, [when, from]] = w.starts(true) as [number[], [number, number]];
    expect([from, w.streams[1]!.plays, w.streams[1]!.moves]).toEqual([0, 1, []]);
    expect(w.streams[1]!.currentTime).toBeCloseTo(w.context.currentTime - when, 1);
    expect(w.session.position).toBeCloseTo(w.streams[1]!.currentTime, 1);
    // One that cannot be played has nothing to begin with: the clip goes on without the list.
    await w.advance(1.5);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    w.streams[2]!.fail();
    await w.advance(1);
    expect(w.told.slice(4)).toEqual(['c', 'end']);
    expect([w.session.snapshot, w.starts(true).length]).toMatchObject([{paused: false, waiting: false, position: expect.closeTo(0.95, 1)}, 3]);
    w.queue.dispose();
  });
});

describe('<audio-playlist> by itself', () => {
  function list(entries: Array<{id: string; clip?: AudioClip; src?: string}>, attributes: Record<string, string> = {}, opened?: (stream: StreamFixture) => void) {
    const context = new StubContext();
    vi.stubGlobal('AudioContext', function AudioContext() { return context; });
    const {factory, streams, unlock} = streamFixtures(() => context.currentTime, opened);
    Object.assign(media, {open: factory, unlock});
    const element = document.createElement('audio-playlist') as AudioPlaylistElement;
    element.entries = entries;
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    const part = (name: string) => element.shadowRoot!.querySelector<HTMLElement>(`[part~="audio-playlist-${name}"]`)!;
    const button = () => part('play').querySelector('button')!;
    return {context, element, streams, mount: () => { document.body.append(element); return vi.advanceTimersByTimeAsync(0); },
      advance: async (seconds: number) => {
        for (let ticks = Math.round(seconds / TICK); ticks > 0; ticks--) { context.currentTime += TICK; await vi.advanceTimersByTimeAsync(TICK * 1000); }
      },
      press: async () => { button().click(); await vi.advanceTimersByTimeAsync(0); },
      get offers() { return button().getAttribute('aria-label'); },
      get busy() { return part('queue').getAttribute('aria-busy') === 'true'; },
      get seekable() { return part('seek').querySelector('[role="slider"]')!.getAttribute('aria-disabled') !== 'true'; }};
  }

  it('offers Pause from the press on while an entry loads, and gives the start up with the second press', async () => {
    const w = list([{id: 'a', src: '/a.mp3'}]);
    await w.mount();
    await w.press();
    expect([w.offers, w.element.waiting, w.element.playing, w.busy]).toEqual(['Pause', true, false, true]);
    await w.press();
    expect([w.offers, w.element.waiting]).toEqual(['Play', false]);
    loads[0]!.resolve(decoded());
    await w.advance(1);
    expect([w.element.playing, w.context.sources.length]).toEqual([false, 0]);
    await w.press();
    await w.advance(0.2);
    expect([w.offers, w.element.playing, w.element.waiting, w.busy]).toEqual(['Pause', true, false, false]);
  });

  it('shows a stream without data as busy, and one without a length as nothing to seek in', async () => {
    const w = list([{id: 'a', clip: streamedClip('/live')}], {}, (one) => { one.duration = Infinity; one.data = 2; });
    await w.mount();
    // A place can be kept for an entry that has not been opened.
    expect(w.seekable).toBe(true);
    await w.press();
    await w.advance(1);
    expect([w.element.playing, w.busy, w.seekable]).toEqual([true, false, false]);
    await w.advance(2);
    expect([w.element.playing, w.element.waiting, w.offers, w.busy]).toEqual([false, true, 'Pause', true]);
    w.streams[0]!.load();
    await w.advance(1);
    expect([w.element.playing, w.element.waiting, w.busy]).toEqual([true, false, false]);
    expect(w.element.seconds).toBeCloseTo(w.streams[0]!.currentTime, 1);
  });

  it('keeps the duration a stream has told once another entry is current', async () => {
    const w = list([{id: 'a', clip: streamedClip('/a.mp3')}, {id: 'b', clip: streamedClip('/b.mp3')}], {}, (one) => { one.duration = 217; });
    const durations = () => [...w.element.shadowRoot!.querySelectorAll('[role="option"]')].map((row) => row.querySelector('[part~="list-detail"]:not([hidden])')?.textContent);
    await w.mount();
    expect(durations()).toEqual([undefined, undefined]);
    await w.press();
    await w.advance(1);
    expect(durations()).toEqual(['3:37', undefined]);
    w.streams[0]!.pause();
    await w.element.next();
    await w.advance(1);
    expect([w.element.index, w.streams.length, durations()]).toEqual([1, 2, ['3:37', '3:37']]);
  });

  it('offers Play when it was to start by itself and the browser allows no sound', async () => {
    const w = list([{id: 'a', clip: decoded()}], {autoplay: ''});
    Object.assign(w.context, {allowed: false});
    w.context.to('suspended');
    pressed(false);
    await w.mount();
    await w.advance(0.5);
    expect([w.offers, w.element.waiting, w.busy]).toEqual(['Play', true, false]);
    pressed(true);
    Object.assign(w.context, {allowed: true});
    await w.press();
    await w.advance(0.2);
    expect([w.offers, w.element.playing, w.context.sources.length]).toEqual(['Pause', true, 1]);
  });
});

describe('<audio-mixer> with a mix of its own', () => {
  it('asks for sound inside the press, waits for it with its clock, and gives the start up with a pause', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const context = new StubContext(), desk = document.createElement('audio-mixer') as AudioMixerElement;
    const settle = () => vi.advanceTimersByTimeAsync(50), button = (name: string) => desk.shadowRoot!.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
    context.to('suspended');
    context.allowed = false;
    desk.audioContext = context as unknown as AudioContext;
    desk.members = [{id: 'left', clip: decoded()}, {id: 'right', clip: decoded(2)}];
    document.body.append(desk);
    await settle();
    context.resume.mockClear();
    button('Play').click();
    expect(context.resume).toHaveBeenCalled();
    await settle();
    const session = desk.sessionTransport!;
    expect(session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    // Every command after it is carried out, whether the browser ever answers or not.
    await session.pause();
    expect(session.snapshot).toMatchObject({paused: true, waiting: false});
    context.allowed = true;
    button('Play').click();
    await settle();
    expect(session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(context.sources.map(source => source.starts.length)).toEqual([1, 1]);
  });

  /** A desk whose one member streams, on a context that runs, and its Play button. */
  const streaming = async (opened?: (stream: StreamFixture) => void, attributes: Record<string, string> = {}, player?: AudioPlayerElement) => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const context = new StubContext(), desk = document.createElement('audio-mixer') as AudioMixerElement, {factory, streams, unlock} = streamFixtures(() => context.currentTime, opened);
    Object.assign(media, {open: factory, unlock});
    for (const [name, value] of Object.entries(attributes)) desk.setAttribute(name, value);
    if (player) { player.audioContext = context as unknown as AudioContext; document.body.append(player); }
    desk.audioContext = context as unknown as AudioContext;
    desk.members = [{id: 'left', clip: streamedClip('/left.mp3')}];
    document.body.append(desk);
    const advance = async (seconds: number) => {
      for (let ticks = Math.round(seconds / TICK); ticks > 0; ticks--) { context.currentTime += TICK; await vi.advanceTimersByTimeAsync(TICK * 1000); }
    };
    await advance(0.1);
    const press = () => desk.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Play"]')!.click();
    return {context, desk, streams, advance, press, session: desk.sessionTransport!};
  };

  it('plays on with its next members where one of the last has run out of data', async () => {
    const {context, desk, streams, advance, press, session} = await streaming();
    press();
    await advance(1);
    streams[0]!.data = 1;
    await advance(1);
    expect(session.snapshot).toMatchObject({paused: true, waiting: true});
    desk.members = [{id: 'right', clip: decoded(4)}];
    await advance(1);
    expect([session.snapshot.paused, session.snapshot.waiting, context.sources.length]).toEqual([false, false, 1]);
  });

  it.each<[string, Record<string, string>]>([['of its own', {}], ['of the player it is linked to', {input: '#deck'}]])('starts its next members where the last ones still wait for their data, by the button %s', async (_name, attributes) => {
    const player = document.createElement('audio-player') as AudioPlayerElement;
    player.id = 'deck';
    const {context, desk, advance, press} = await streaming((stream) => { stream.data = 0; }, attributes, player);
    if (attributes.input) void player.play(); else press();
    await advance(1);
    desk.members = [{id: 'right', clip: decoded(4)}];
    await advance(1);
    expect([context.sources.length, desk.mixer!.playing, desk.mixer!.waiting]).toEqual([1, true, false]);
  });

  it('asks inside the press as well for members that have taken the place of its last one, which still leaves', async () => {
    const {desk, streams, advance, press, session} = await streaming((stream) => { stream.data = 0; });
    press();
    await advance(0.1);
    desk.remove('left');
    desk.add({id: 'right', clip: streamedClip('/right.mp3')});
    void session.pause();
    press();
    expect(streams[1]!.unlock).toHaveBeenCalled();
    streams[1]!.load();
    await advance(0.5);
    expect(session.snapshot).toMatchObject({paused: false, waiting: false});
  });
});
