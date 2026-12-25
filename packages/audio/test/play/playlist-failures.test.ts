// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';
import type {MediaPlaybackAdapter} from '../../src/play/headless/engines/media-engine';
import {AudioPlayer} from '../../src/play/headless/audio-player';
import {AudioPlaylist, type AudioPlaylistEntry, type AudioPlaylistOptions} from '../../src/play/headless/playlist';
import {defineAudioPlayerElement, type AudioPlayerElement} from '../../src/play/element/audio-player';
import {defineAudioPlaylistElement, type AudioPlaylistElement} from '../../src/play/element/audio-playlist';

// A browser loads a clip and then has no buffer for it, such as one at a rate out of its range.
const RATE = 8000, REFUSED = 1000;
const clip = (seconds = 1): AudioClip => createAudioClip({sampleRate: RATE, channelData: [new Float32Array(seconds * RATE)]});
const unplayable = () => createAudioClip({sampleRate: REFUSED, channelData: [new Float32Array(REFUSED)]});
const missing = 'missing.wav', NO_FILE = '404 Not Found', NO_BUFFER = 'The sample rate is not supported';

/** What the browser can do: a test takes the obstacle away. */
let supported = false;
const sources: Array<{start: ReturnType<typeof vi.fn>; onended: (() => void) | null}> = [];
/** Stretch processors in the order they were made. */
const processors: Array<{onprocessorerror: (() => void) | null}> = [];
const endEntry = () => sources.at(-1)!.onended?.();
const dieInTheMiddle = () => processors.at(-1)!.onprocessorerror?.();

const node = (extra = {}) => ({connect: vi.fn(), disconnect: vi.fn(), ...extra});
class Context extends EventTarget {
  state: AudioContextState = 'running';
  currentTime = 0;
  sampleRate = RATE;
  destination = node({context: this});
  audioWorklet = {addModule: async () => {}};
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createGain = () => node({context: this, gain: {value: 1}});
  createStereoPanner = () => node({context: this, pan: {value: 0}});
  createAnalyser = () => node({context: this, fftSize: 0, smoothingTimeConstant: 0});
  createBuffer = vi.fn((numberOfChannels: number, length: number, sampleRate: number) => {
    if (sampleRate === REFUSED && !supported) throw new Error(NO_BUFFER);
    return {numberOfChannels, length, sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length)};
  });
  createBufferSource = () => {
    const source = {...node({context: this}), buffer: null, playbackRate: {value: 1}, loop: false, loopStart: 0, loopEnd: 0,
      onended: null as (() => void) | null, start: vi.fn(), stop: vi.fn()};
    sources.push(source);
    return source;
  };
}
class Processor {
  onprocessorerror: (() => void) | null = null;
  connect = vi.fn();
  disconnect = vi.fn();
  port = {
    close: vi.fn(), onmessage: null as ((message: {data: unknown}) => void) | null,
    postMessage: (data: unknown) => { if (data && typeof data === 'object' && 'samples' in data) this.port.onmessage?.({data: 'ready'}); },
  };
  constructor() { processors.push(this); }
}
/** A streamed file; `refusal` is what the browser says when it is to play. */
class Stream implements MediaPlaybackAdapter {
  duration = 3; paused = true; ended = false; currentTime = 0; playbackRate = 1; loop = false; onended = null;
  constructor(private readonly refusal: () => Error | undefined) {}
  async play() { const refusal = this.refusal(); if (refusal) throw refusal; this.paused = false; }
  pause() { this.paused = true; }
  connect() {}
}
const streamed = () => createAudioClip({sampleRate: RATE, length: 0, numberOfChannels: 1, sourceUrl: '/stream.mp3'});

const queues: AudioPlaylist[] = [];
/** A queue and what it tells, in order. */
function makeQueue(options: AudioPlaylistOptions) {
  const queue = new AudioPlaylist({audioContext: new Context() as unknown as AudioContext, prefetch: false,
    loadEntry: async () => { throw new Error(NO_FILE); }, ...options});
  queues.push(queue);
  const log: string[] = [];
  queue.on('trackchange', ({id}) => log.push(id));
  queue.on('trackend', ({id}) => log.push(`${id} ended`));
  queue.on('playlistend', () => log.push('over'));
  queue.on('error', (error) => log.push(error.message));
  return {queue, log, state: () => [queue.current?.id, queue.playing, queue.loadError?.message, queue.entries.map(({id}) => queue.statusOf(id)).join(' ')]};
}

beforeEach(() => {
  supported = false;
  vi.stubGlobal('AudioContext', Context);
  vi.stubGlobal('AudioWorkletNode', Processor);
});
afterEach(() => {
  document.body.replaceChildren();
  for (const queue of queues.splice(0)) queue.dispose();
  sources.length = processors.length = 0;
  vi.unstubAllGlobals();
});

describe('a queue and an entry that loads but cannot be played', () => {
  it('marks it, tells it once and goes on with the next one', async () => {
    const {queue, log, state} = makeQueue({entries: [{id: 'a', clip: unplayable()}, {id: 'b', clip: clip()}]});
    await queue.play();
    expect(log).toEqual([NO_BUFFER, 'b']);
    expect(state()).toEqual(['b', true, undefined, 'error ready']);
  });

  it('starts the entry it goes on with at the time that was asked for', async () => {
    const {queue} = makeQueue({entries: [{id: 'a', clip: unplayable()}, {id: 'b', clip: clip()}]});
    await queue.play(5);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.start.mock.calls[0]!.slice(0, 2)).toEqual([5, 0]);
  });

  it('does not start the next one at a place that was asked of the one before', async () => {
    const {queue} = makeQueue({entries: [{id: 'a', src: missing}, {id: 'b', clip: clip()}]});
    queue.seek(0.5);
    await queue.play();
    expect(sources[0]!.start.mock.calls[0]![1]).toBe(0);
  });

  it('stops there with one error where it is told not to skip, and tries it again at the next play', async () => {
    const {queue, log, state} = makeQueue({skipFailed: false, entries: [{id: 'a', clip: unplayable()}, {id: 'b', clip: clip()}]});
    await queue.play();
    expect(log).toEqual([NO_BUFFER]);
    expect(state()).toEqual(['a', false, NO_BUFFER, 'error ready']);
    supported = true;
    await queue.play();
    expect(log).toEqual([NO_BUFFER, 'a']);
    expect(state()).toEqual(['a', true, undefined, 'ready ready']);
  });

  it('lets an error listener choose the next entry', async () => {
    const {queue, state} = makeQueue({skipFailed: false, entries: [{id: 'a', clip: unplayable()}, {id: 'b', clip: clip()}]});
    const next = vi.fn(() => { void queue.next(); });
    queue.on('error', next);
    await queue.play();
    await vi.waitFor(() => expect(state()).toEqual(['b', true, undefined, 'error ready']));
    expect(next).toHaveBeenCalledOnce();
  });

  it('leaves out one in the middle, and is over after one at the end', async () => {
    const {queue, log, state} = makeQueue({entries: [
      {id: 'a', clip: clip()}, {id: 'b', clip: unplayable()}, {id: 'c', clip: clip()}, {id: 'd', clip: unplayable()},
    ]});
    await queue.play();
    endEntry();
    await vi.waitFor(() => expect(queue.current?.id).toBe('c'));
    await vi.waitFor(() => expect(queue.playing).toBe(true));
    endEntry();
    await vi.waitFor(() => expect(log.at(-1)).toBe('over'));
    expect(log).toEqual(['a', 'a ended', NO_BUFFER, 'c', 'c ended', NO_BUFFER, 'over']);
    expect(state()).toEqual(['d', false, NO_BUFFER, 'ready error ready error']);
  });

  it('is tried again from the place that it is given once the list is over', async () => {
    const {queue, log, state} = makeQueue({entries: [{id: 'a', clip: unplayable()}]});
    await queue.play();
    expect([log, queue.ended]).toEqual([[NO_BUFFER, 'over'], true]);
    supported = true;
    queue.seek(0.5);
    expect([queue.ended, queue.seconds]).toEqual([false, 0.5]);
    await queue.play();
    expect(state()).toEqual(['a', true, undefined, 'ready']);
    expect(sources.at(-1)!.start.mock.calls[0]![1]).toBe(0.5);
  });

  it('is tried once a start in a looping list of such entries', async () => {
    const {queue, log} = makeQueue({loop: true, entries: [{id: 'a', clip: unplayable()}, {id: 'b', src: missing}, {id: 'c', clip: unplayable()}]});
    await queue.play();
    expect(log).toEqual([NO_BUFFER, NO_FILE, NO_BUFFER]);
    expect(queue.playing).toBe(false);
    log.length = 0;
    await queue.play();
    expect(log).toEqual([NO_BUFFER, NO_BUFFER, NO_FILE]);
  });

  it('is tried again in the next round of a looping list that has something to play', async () => {
    const {queue, log} = makeQueue({loop: true, entries: [{id: 'a', clip: unplayable()}, {id: 'b', clip: clip()}, {id: 'c', clip: unplayable()}]});
    await queue.play();
    endEntry();
    await vi.waitFor(() => expect(sources).toHaveLength(2));
    expect(log).toEqual([NO_BUFFER, 'b', 'b ended', NO_BUFFER, NO_BUFFER, 'b']);
  });

  it('goes on past a stream that the browser cannot read, and past one it has no element for', async () => {
    const refusal = new Error('No supported source was found');
    const {queue, log, state} = makeQueue({mediaAdapterFactory: () => new Stream(() => refusal),
      entries: [{id: 'a', clip: streamed()}, {id: 'b', clip: clip()}]});
    await queue.play();
    expect(state()).toEqual(['b', true, undefined, 'error ready']);
    expect(log.filter((line) => line === refusal.message)).toHaveLength(1);
    // A place asked for before the start is given to the entry's player, which cannot be made.
    const other = makeQueue({entries: [{id: 'a', clip: streamed()}, {id: 'b', clip: clip()}]});
    other.queue.seek(1);
    await other.queue.play();
    expect(other.state()).toEqual(['b', true, undefined, 'error ready']);
    expect(other.queue.seconds).toBe(0);
    expect(other.log).toHaveLength(2);
  });

  it('does not blame the entry where the browser wants a press first, and plays it at the next one', async () => {
    let pressed = false;
    const {queue, log, state} = makeQueue({entries: [{id: 'a', clip: streamed()}, {id: 'b', clip: clip()}],
      mediaAdapterFactory: () => new Stream(() => pressed ? undefined : Object.assign(new Error('Press first'), {name: 'NotAllowedError'}))});
    await queue.play();
    expect(state()).toEqual(['a', false, undefined, 'ready ready']);
    pressed = true;
    await queue.play();
    expect(state()).toEqual(['a', true, undefined, 'ready ready']);
    expect(log).toEqual(['a', 'Press first']);
  });

  it('does not blame the entry for a start that was given up', async () => {
    let give!: (error: Error) => void;
    const adapter = Object.assign(new Stream(() => undefined), {play: () => new Promise<void>((_, reject) => { give = reject; })});
    const {queue, log, state} = makeQueue({entries: [{id: 'a', clip: streamed()}, {id: 'b', clip: clip()}], mediaAdapterFactory: () => adapter});
    const start = queue.play();
    await vi.waitFor(() => expect(give).toBeDefined());
    queue.pause();
    give(Object.assign(new Error('The play() request was interrupted by a call to pause().'), {name: 'AbortError'}));
    await start;
    expect(log).toEqual(['a']);
    expect(state()).toEqual(['a', false, undefined, 'ready ready']);
  });

  it('waits for nothing on a page without audio', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const {queue, log} = makeQueue({audioContext: undefined, entries: [{id: 'a', clip: clip()}, {id: 'b', clip: clip()}]});
    await expect(queue.play()).rejects.toThrow();
    expect([queue.playing, queue.waiting, queue.loadError, log]).toEqual([false, false, undefined, []]);
  });

  it('tells a context that was closed once, whatever comes after it', async () => {
    const audioContext = new Context();
    const {queue, log, state} = makeQueue({audioContext: audioContext as unknown as AudioContext, entries: ['a', 'b', 'c'].map((id) => ({id, clip: clip()}))});
    audioContext.state = 'closed';
    await queue.play();
    expect(log.filter((line) => /closed/.test(line))).toHaveLength(1);
    expect(state()).toEqual(['a', false, undefined, 'ready ready ready']);
  });
});

describe('a queue that fetches its next entry ahead, as it does by default', () => {
  const entries = (): AudioPlaylistEntry[] => [{id: 'a', clip: clip()}, {id: 'b', src: missing}, {id: 'c', clip: clip()}];

  it('marks a file that is missing as soon as it knows, and tells that once, when its turn comes', async () => {
    const {queue, log, state} = makeQueue({prefetch: undefined, entries: entries()});
    await queue.play();
    await vi.waitFor(() => expect(state()).toEqual(['a', true, undefined, 'ready error ready']));
    expect(log).toEqual(['a']);
    endEntry();
    await vi.waitFor(() => expect(state()).toEqual(['c', true, undefined, 'ready error ready']));
    expect(log).toEqual(['a', 'a ended', NO_FILE, 'c']);
  });

  it('tells it once where its turn comes while it is still fetched', async () => {
    let fail!: (error: Error) => void;
    const {queue, log, state} = makeQueue({prefetch: undefined, entries: entries(), loadEntry: () => new Promise((_, reject) => { fail = reject; })});
    await queue.play();
    await vi.waitFor(() => expect(queue.statusOf('b')).toBe('loading'));
    endEntry();
    await vi.waitFor(() => expect(queue.waiting).toBe(true));
    fail(new Error(NO_FILE));
    await vi.waitFor(() => expect(state()).toEqual(['c', true, undefined, 'ready error ready']));
    expect(log).toEqual(['a', 'a ended', NO_FILE, 'c']);
  });

  it('plays an entry that is there after all when its turn comes, without a word', async () => {
    let there = false;
    const {queue, log, state} = makeQueue({prefetch: undefined, entries: entries(), loadEntry: async () => { if (!there) throw new Error(NO_FILE); return clip(); }});
    await queue.play();
    await vi.waitFor(() => expect(queue.statusOf('b')).toBe('error'));
    there = true;
    endEntry();
    await vi.waitFor(() => expect(state()).toEqual(['b', true, undefined, 'ready ready ready']));
    expect(log).toEqual(['a', 'a ended', 'b']);
  });
});

describe('a queue and an entry that fails while it plays', () => {
  const DIED = 'The time stretch worklet stopped processing.';
  const setup = (options: AudioPlaylistOptions = {}, ids = ['a', 'b']) => makeQueue({engine: 'stretch', entries: ids.map((id) => ({id, clip: clip(4)})), ...options});

  it('goes on with the next one', async () => {
    const {queue, log, state} = setup();
    await queue.play();
    expect(state()).toEqual(['a', true, undefined, 'ready ready']);
    dieInTheMiddle();
    await vi.waitFor(() => expect(state()).toEqual(['b', true, undefined, 'error ready']));
    expect(log).toEqual(['a', DIED, 'b']);
  });

  it('goes on as well where that happens while it is started', async () => {
    const audioContext = new Context();
    audioContext.state = 'suspended';
    let grant!: () => void;
    audioContext.resume.mockImplementation(() => new Promise<void>((resolve) => { grant = () => { audioContext.state = 'running'; resolve(); }; }));
    const {queue, log, state} = setup({audioContext: audioContext as unknown as AudioContext});
    const start = queue.play();
    await vi.waitFor(() => expect(log).toEqual(['a']));
    dieInTheMiddle();
    grant();
    await start;
    expect(state()).toEqual(['b', true, undefined, 'error ready']);
    expect(log).toEqual(['a', DIED, 'b']);
  });

  it('stops there where it is told not to skip, and plays it again at the next play', async () => {
    const {queue, log, state} = setup({skipFailed: false});
    await queue.play();
    dieInTheMiddle();
    await Promise.resolve();
    expect(state()).toEqual(['a', false, DIED, 'error ready']);
    await queue.play();
    expect(state()).toEqual(['a', true, undefined, 'ready ready']);
    expect(log).toEqual(['a', DIED, 'a']);
  });

  it.each([1, 2])('comes to rest in a looping list of %i where nothing plays to its end', async (length) => {
    const {queue, log, state} = setup({loop: true}, ['a', 'b'].slice(0, length));
    await queue.play();
    for (let i = 0; i < length; i++) {
      await vi.waitFor(() => expect(queue.playing).toBe(true));
      dieInTheMiddle();
      await vi.waitFor(() => expect(log.filter((line) => line === DIED)).toHaveLength(i + 1));
    }
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(state()).toEqual([length === 1 ? 'a' : 'b', false, DIED, length === 1 ? 'error' : 'error error']);
    expect(processors).toHaveLength(length);
  });

  it.each([true, false])('is played again where an error listener asks for that (skipping: %s)', async (skipFailed) => {
    const {queue, log, state} = setup({skipFailed});
    queue.on('error', () => { void queue.play(); });
    await queue.play();
    dieInTheMiddle();
    await vi.waitFor(() => expect(queue.playing).toBe(true));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(state()).toEqual(['a', true, undefined, 'ready ready']);
    expect(log).toEqual(['a', DIED]);
  });

  it('is not left while it is paused', async () => {
    const {queue, state} = setup();
    await queue.play();
    queue.pause();
    dieInTheMiddle();
    await Promise.resolve();
    expect(state()).toEqual(['a', false, undefined, 'ready ready']);
    await queue.play();
    expect(state()).toEqual(['a', true, undefined, 'ready ready']);
  });
});

describe('a queue that is prepared for a start to come', () => {
  it('asks for the context in the press itself, while the entry still loads', async () => {
    const audioContext = new Context();
    audioContext.state = 'suspended';
    const {queue} = makeQueue({audioContext: audioContext as unknown as AudioContext, entries: [{id: 'a', src: 'slow.wav'}], loadEntry: () => new Promise(() => {})});
    void queue.play();
    expect(audioContext.resume).toHaveBeenCalledOnce();
  });

  it('prepares the next entry in the place of one that cannot be played', async () => {
    const {queue, log, state} = makeQueue({entries: [{id: 'a', src: missing}, {id: 'b', clip: unplayable()}, {id: 'c', clip: clip()}]});
    await queue.preload();
    expect(state()).toEqual(['c', false, undefined, 'error error ready']);
    await queue.play(5);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.start.mock.calls[0]!.slice(0, 2)).toEqual([5, 0]);
    expect(log).toEqual([NO_FILE, NO_BUFFER, 'c']);
  });

  it('shares its search with a start that comes meanwhile', async () => {
    const {queue, log, state} = makeQueue({entries: [{id: 'a', src: missing}, {id: 'b', clip: unplayable()}, {id: 'c', clip: clip()}, {id: 'd', clip: clip()}]});
    await Promise.all([queue.preload(), queue.play()]);
    expect(state()).toEqual(['c', true, undefined, 'error error ready ready']);
    expect(log).toEqual([NO_FILE, NO_BUFFER, 'c']);
  });

  it.each([true, false])('fails with the selected entry and stays with it where nothing can be played (skipping: %s)', async (skipFailed) => {
    const {queue, log, state} = makeQueue({skipFailed, entries: [{id: 'a', clip: unplayable()}, {id: 'b', src: missing}]});
    await expect(queue.preload()).rejects.toThrow(NO_BUFFER);
    expect(state()).toEqual(['a', false, NO_BUFFER, skipFailed ? 'error error' : 'error idle']);
    expect(log).toEqual(skipFailed ? [NO_BUFFER, NO_FILE] : [NO_BUFFER]);
    supported = true;
    await queue.play();
    expect(state().slice(0, 3)).toEqual(['a', true, undefined]);
  });

  it('announces an entry once, also when it is paused while its player is prepared', async () => {
    const {queue, log} = makeQueue({engine: 'stretch', entries: [{id: 'a', clip: clip(4)}]});
    const first = queue.play();
    await vi.waitFor(() => expect(queue.activePlayer).toBeDefined());
    queue.pause();
    await first;
    expect(queue.playing).toBe(false);
    await queue.play();
    expect(queue.playing).toBe(true);
    expect(log).toEqual(['a']);
  });
});

defineAudioPlaylistElement();
defineAudioPlayerElement();

describe('the entries of an <audio-playlist> that cannot be played', () => {
  /** The list with its rows and the failures it tells. */
  async function mount({skip = true, first = {id: 'a', clip: unplayable()} as AudioPlaylistEntry, inPlayer = false} = {}) {
    const list = document.createElement('audio-playlist') as AudioPlaylistElement;
    if (!skip) list.setAttribute('skip-failed', 'false');
    list.entries = [first, {id: 'b', clip: clip()}];
    const player = document.createElement('audio-player') as AudioPlayerElement;
    const errors: string[] = [];
    list.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent<Error>).detail.message));
    if (inPlayer) player.append(list);
    document.body.append(inPlayer ? player : list);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const marks = () => [...list.shadowRoot!.querySelectorAll<HTMLElement>('[part~="audio-playlist-entries"] [role="option"]')]
      .map((row) => row.getAttribute('aria-selected') === 'true' ? 'selected' : row.dataset.mark ?? '');
    return {list, player, errors, marks};
  }

  it('are marked in the list and skipped', async () => {
    const {list, errors, marks} = await mount();
    await list.play();
    expect([list.index, list.playing, marks()]).toEqual([1, true, ['error', 'selected']]);
    expect(errors).toEqual([NO_BUFFER]);
  });

  it('are marked when they are fetched ahead, and told when their turn comes', async () => {
    const {list, errors, marks} = await mount();
    list.entries = [{id: 'a', clip: clip()}, {id: 'b', src: 'data:,'}, {id: 'c', clip: clip()}];
    await list.play();
    await vi.waitFor(() => expect(marks()).toEqual(['selected', 'error', '']));
    expect(errors).toEqual([]);
    endEntry();
    await vi.waitFor(() => expect([list.index, list.playing]).toEqual([2, true]));
    expect(errors).toHaveLength(1);
  });

  it('stop it where it must not skip them', async () => {
    const {list, errors} = await mount({skip: false});
    await list.play();
    expect([list.index, list.playing, list.loadError?.message]).toEqual([0, false, NO_BUFFER]);
    expect(errors).toEqual([NO_BUFFER]);
  });

  it.each<[string, AudioPlaylistEntry]>([['cannot be played', {id: 'a', clip: unplayable()}], ['is missing', {id: 'a', src: 'data:,'}]])(
    'do not hold up the Session of the player around it when the first one %s', async (_, first) => {
      const {list, player, marks} = await mount({first, inPlayer: true});
      const session = player.sessionTransport!;
      await player.play();
      expect([session.snapshot.paused, list.index, list.playing, marks()]).toEqual([false, 1, true, ['error', 'selected']]);
      expect(player.loadError).toBeUndefined();
      player.pause();
      await vi.waitFor(() => expect([session.snapshot.paused, list.playing]).toEqual([true, false]));
    });

  it('keep that Session paused where the list must not skip them, and show as the load error of the player', async () => {
    const {list, player, errors} = await mount({skip: false, inPlayer: true});
    const told = errors.length;
    await player.play();
    expect([player.sessionTransport!.snapshot.paused, list.index, list.playing, player.loadError?.message]).toEqual([true, 0, false, NO_BUFFER]);
    expect(errors.slice(told)).toEqual([NO_BUFFER]);
    supported = true;
    await player.play();
    expect([player.sessionTransport!.snapshot.paused, list.playing, player.loadError]).toEqual([false, true, undefined]);
  });

  it.each<[string, AudioPlaylistEntry]>([['cannot be played', {id: 'b', clip: unplayable()}], ['is missing', {id: 'b', src: 'data:,'}]])(
    'let that Session rest with the list where a later one %s', async (_, later) => {
      const {list, player} = await mount({skip: false, inPlayer: true});
      const session = player.sessionTransport!, state = () => [session.snapshot.paused, list.index, list.playing, player.loadError !== undefined];
      const pauses: string[] = [];
      session.subscribe(({type}) => { if (type === 'invalidate') pauses.push(type); });
      list.entries = [{id: 'a', clip: clip()}, later, {id: 'c', clip: unplayable()}];
      await player.play();
      expect(state()).toEqual([false, 0, true, false]);
      pauses.length = 0;
      endEntry();
      await vi.waitFor(() => expect(state()).toEqual([true, 1, false, true]));
      expect(pauses).toHaveLength(1);
      // The next play tries the same entry again, and goes on once it can be played.
      await player.play();
      expect(state()).toEqual([true, 1, false, true]);
      if (!later.clip) return;
      supported = true;
      await player.play();
      expect(state()).toEqual([false, 1, true, false]);
      // It rests as well where another one fails later on.
      supported = false;
      endEntry();
      await vi.waitFor(() => expect(state()).toEqual([true, 2, false, true]));
    });

  it('do not silence the others in that Session', async () => {
    const {list, player} = await mount({skip: false, first: {id: 'a', clip: clip()}, inPlayer: true});
    const session = player.sessionTransport!, other = {running: false, position: 0};
    session.register({play: () => { other.running = true; }, pause: () => { other.running = false; }, stop: () => {}, seek: () => {},
      get running() { return other.running; }, get position() { return other.position; }}, {axis: 'other-seconds', durationSeconds: () => 60, endPolicy: 'position'});
    list.entries = [{id: 'a', clip: clip()}, {id: 'b', clip: unplayable()}];
    await player.play();
    endEntry();
    await vi.waitFor(() => expect(list.loadError?.message).toBe(NO_BUFFER));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([list.playing, session.snapshot.paused, other.running]).toEqual([false, false, true]);
  });

  it('are skipped by a Headless player that borrows the queue, which tells each once', async () => {
    const {queue} = makeQueue({entries: [{id: 'a', clip: unplayable()}, {id: 'b', clip: clip()}]});
    const player = new AudioPlayer(undefined, {audioContext: new Context() as unknown as AudioContext});
    const errors: string[] = [];
    player.on('error', (error) => errors.push(error.message));
    player.setTransport(queue);
    await player.play();
    expect([queue.index, player.playing, errors]).toEqual([1, true, [NO_BUFFER]]);
    player.dispose();
  });
});
