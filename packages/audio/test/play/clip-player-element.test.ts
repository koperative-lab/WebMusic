// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip, createRegion, type AudioClip} from '../../src/core';
import {
  AudioPlayerElement,
  defineAudioPlayerElement,
  type AudioPlayerSeekDetail,
} from '../../src/play/element/audio-player';
import {AudioPlayer, type AudioPlayerOptions, type AudioPlayerTransport} from '../../src/play/headless/audio-player';
import * as load from '../../src/io/load';

function clip(seconds = 1): AudioClip {
  return createAudioClip({
    sampleRate: 1_000,
    channelData: [new Float32Array(seconds * 1_000)],
  });
}

const contexts: StubAudioContext[] = [];

const node = () => ({connect: vi.fn(), disconnect: vi.fn()});

/**
 * The element builds a real AudioClipPlayer and now mints an AudioContext for
 * decoding, which jsdom has none of. This stand-in carries the buffer-engine
 * surface plus `decodeAudioData`, the branch decode.ts only takes when a
 * context is handed over.
 */
class StubAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {...node(), context: this};
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  decodeAudioData = vi.fn(async () => ({
    numberOfChannels: 1,
    length: 1_000,
    sampleRate: 1_000,
    duration: 1,
    getChannelData: () => new Float32Array(1_000),
  }));
  createGain = vi.fn(() => ({...node(), context: this, gain: {value: 1}}));
  createStereoPanner = vi.fn(() => ({...node(), context: this, pan: {value: 0}}));
  // `context` is what lets a borrowed player hand its own context back.
  createAnalyser = vi.fn(() => ({...node(), context: this, fftSize: 0, smoothingTimeConstant: 0}));
  createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => ({
    numberOfChannels: channels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: () => new Float32Array(length),
  }));
  createBufferSource = vi.fn(() => ({
    ...node(),
    context: this,
    buffer: null,
    playbackRate: {value: 1},
    loop: false,
    loopStart: 0,
    loopEnd: 0,
    onended: null,
    start: vi.fn(),
    stop: vi.fn(),
  }));
  constructor() {
    contexts.push(this);
  }
}

/** Captures what reaches the player constructor through the `createPlayer` hook. */
const built: AudioPlayerOptions[] = [];

class ProbeClipPlayerElement extends AudioPlayerElement {
  protected override createPlayer(source: AudioClip | undefined, options: AudioPlayerOptions): AudioPlayer {
    built.push(options);
    return super.createPlayer(source, options);
  }

  /** The binding the stock strip reads and commands. */
  transportBinding() { return this.createTransportBinding(); }
}

defineAudioPlayerElement();
customElements.define('probe-clip-player', ProbeClipPlayerElement);

const flush = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 0));

function mount(attributes: Record<string, string> = {}, tag = 'audio-player'): AudioPlayerElement {
  const element = document.createElement(tag) as AudioPlayerElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

function transportOf(element: AudioPlayerElement): Element {
  const root = element.shadowRoot?.querySelector('.wap-strip');
  if (!root) throw new Error('transport not mounted');
  return root;
}

beforeEach(() => {
  contexts.length = 0;
  built.length = 0;
  vi.stubGlobal('AudioContext', StubAudioContext);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('<audio-player>', () => {
  it('publishes caller preparation without replacing ready transport data or playback position', () => {
    const element = mount();
    const source = clip(4);
    element.clip = source;
    element.seek(1.5);
    const player = element.player;
    const transport = transportOf(element);
    const button = transport.querySelector('button');
    const states: boolean[] = [];
    element.addEventListener('webaudio:loadstatechange', (event) => states.push((event as CustomEvent).detail.loading));
    element.loading = true;
    expect(element.getAttribute('loading')).toBe('true');
    expect(element.getAttribute('aria-busy')).toBe('true');
    expect(element.shadowRoot!.querySelector('[data-kind="loading"]')).not.toBeNull();
    expect(element.player).toBe(player);
    expect(element.clip).toBe(source);
    expect(element.seconds).toBe(1.5);
    expect(transportOf(element)).toBe(transport);
    expect(transport.querySelector('button')).toBe(button);
    element.loading = false;
    expect(element.loading).toBe(false);
    expect(element.shadowRoot!.querySelector<HTMLElement>('[part~="status"]')!.hidden).toBe(true);
    expect(element.hasAttribute('aria-busy')).toBe(false);
    expect(states).toEqual([true, false]);
    element.clip = undefined;
    element.setAttribute('loading', '');
    expect(element.loading).toBe(true);
    for (const value of ['false', '0', 'no', 'off']) {
      element.setAttribute('loading', value);
      expect(element.loading).toBe(false);
      expect(element.shadowRoot!.querySelector('[data-kind="waiting"]')).not.toBeNull();
    }
  });

  it('upgrades a pre-definition loading property and does not retain a shadowing expando', () => {
    const tag = 'external-loading-audio-player';
    const element = document.createElement(tag) as AudioPlayerElement;
    Object.assign(element, {loading: true, clip: clip()});
    document.body.append(element);
    class UpgradedAudioPlayer extends AudioPlayerElement {}
    customElements.define(tag, UpgradedAudioPlayer);
    expect(Object.hasOwn(element, 'loading')).toBe(false);
    expect(element.loading).toBe(true);
    expect(element.shadowRoot!.querySelector('[data-kind="loading"]')).not.toBeNull();
    element.loading = false;
    expect(element.shadowRoot!.querySelector<HTMLElement>('[part~="status"]')!.hidden).toBe(true);
  });

  it('keeps caller and internal loading independent through success and failure', async () => {
    let resolve!: (value: AudioClip) => void;
    vi.spyOn(load, 'loadClip').mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const element = mount();
    element.loading = true;
    const pending = element.load(new ArrayBuffer(8));
    element.loading = false;
    expect(element.loading).toBe(true);
    expect(element.shadowRoot!.querySelector('[data-kind="loading"]')).not.toBeNull();
    element.loading = true;
    resolve(clip());
    await pending;
    expect(element.loading).toBe(true);
    element.loading = false;
    expect(element.loading).toBe(false);
    vi.mocked(load.loadClip).mockRejectedValueOnce(new Error('Current decode failed'));
    element.loading = true;
    await element.load(new ArrayBuffer(8));
    expect(element.shadowRoot!.querySelector('[data-kind="loading"]')).not.toBeNull();
    element.loading = false;
    expect(element.loadError?.message).toBe('Current decode failed');
    expect(element.shadowRoot!.querySelector('[role="alert"]')?.textContent).toBe('Current decode failed');
  });

  it('registers once and is idempotent', () => {
    defineAudioPlayerElement();
    expect(customElements.get('audio-player')).toBe(AudioPlayerElement);
  });

  it.each(['src', 'load'] as const)('shows waiting and %s loading without remounting transport controls', async (kind) => {
    let resolve!: (value: AudioClip) => void;
    const pending = new Promise<AudioClip>((done) => { resolve = done; });
    vi.spyOn(load, 'loadClipFromUrl').mockReturnValue(pending);
    vi.spyOn(load, 'loadClip').mockReturnValue(pending);
    const element = mount();
    const loadStates: boolean[] = [];
    element.addEventListener('webaudio:loadstatechange', (event) => loadStates.push((event as CustomEvent).detail.loading));
    const transport = transportOf(element);
    const button = transport.querySelector('button');
    const status = element.shadowRoot!.querySelector<HTMLElement>('[part~="status"]')!;
    expect(status.dataset.kind).toBe('waiting');
    expect(status.textContent).toBe('Waiting for an audio source');
    if (kind === 'src') element.setAttribute('src', '/pending.wav');
    const loading = kind === 'load' ? element.load(new ArrayBuffer(8)) : undefined;
    expect(element.loading).toBe(true);
    expect(status.dataset.kind).toBe('loading');
    expect(status.getAttribute('aria-busy')).toBe('true');
    resolve(clip(2));
    await loading;
    await flush();
    expect(element.loading).toBe(false);
    expect(element.loadError).toBeUndefined();
    expect(status.hidden).toBe(true);
    expect(status.hasAttribute('aria-busy')).toBe(false);
    expect(transportOf(element)).toBe(transport);
    expect(transport.querySelector('button')).toBe(button);
    expect(element.duration).toBe(2);
    expect(loadStates).toEqual([true, false]);
  });

  it('keeps replacement loading visible over the retained source and settles only the current request', async () => {
    const requests: Array<{resolve(value: AudioClip): void}> = [];
    vi.spyOn(load, 'loadClipFromUrl').mockImplementation(() => new Promise((resolve) => requests.push({resolve})));
    const element = mount();
    element.clip = clip(2);
    const transport = transportOf(element);
    element.setAttribute('src', '/old.wav');
    element.setAttribute('src', '/new.wav');
    const status = element.shadowRoot!.querySelector<HTMLElement>('[part~="status"]')!;
    expect(status.dataset.kind).toBe('loading');
    expect(element.duration).toBe(2);
    expect(transport.querySelector('button')?.disabled).toBe(false);
    requests[0]!.resolve(clip(3));
    await flush();
    expect(status.dataset.kind).toBe('loading');
    expect(element.duration).toBe(2);
    requests[1]!.resolve(clip(4));
    await flush();
    expect(status.hidden).toBe(true);
    expect(element.duration).toBe(4);
    expect(transportOf(element)).toBe(transport);
  });

  it('shows current load errors, clears them on source selection, and releases feedback on removal', async () => {
    vi.spyOn(load, 'loadClip').mockRejectedValue(new Error('Cannot decode audio'));
    const element = mount();
    const errors: unknown[] = [];
    element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent).detail));
    await element.load(new ArrayBuffer(8));
    const status = element.shadowRoot!.querySelector<HTMLElement>('[part~="status"]')!;
    expect(status.dataset.kind).toBe('error');
    expect(status.getAttribute('role')).toBe('alert');
    expect(status.textContent).toBe('Cannot decode audio');
    expect(element.loading).toBe(false);
    expect(element.loadError?.message).toBe('Cannot decode audio');
    expect(errors).toHaveLength(1);
    element.clip = clip();
    expect(status.hidden).toBe(true);
    element.clip = undefined;
    expect(status.dataset.kind).toBe('waiting');
    element.remove();
    expect(element.shadowRoot!.querySelector('[part~="status"]')).toBeNull();
  });

  it.each([
    ['src', 'clip'], ['src', 'transport'], ['load', 'clip'], ['load', 'transport'],
  ] as const)('keeps a direct owner %s / %s choice ahead of an older browser load', async (loadKind, selection) => {
    let resolve!: (value: AudioClip) => void;
    const pendingClip = new Promise<AudioClip>((done) => { resolve = done; });
    const loadFromUrl = vi.spyOn(load, 'loadClipFromUrl').mockReturnValue(pendingClip);
    const loadInput = vi.spyOn(load, 'loadClip').mockReturnValue(pendingClip);
    const element = mount(loadKind === 'src' ? {src: 'old.wav'} : {});
    const pending = loadKind === 'load' ? element.load(new ArrayBuffer(8)) : undefined;
    const owner = element.player!;
    expect(owner).toBeInstanceOf(AudioPlayer);
    const take = clip(3);
    const group: AudioPlayerTransport = {
      seconds: 1, duration: 7, playing: false,
      play: vi.fn(), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(),
    };
    if (selection === 'clip') owner.setClip(take);
    else owner.setTransport(group);
    const options = loadKind === 'src' ? loadFromUrl.mock.calls[0]?.[1] : loadInput.mock.calls[0]?.[1];
    expect(options?.signal?.aborted).toBe(true);
    expect(element.loading).toBe(false);
    expect(element.loadError).toBeUndefined();
    resolve(clip(9));
    await pending;
    await flush();
    expect(element.player).toBe(owner);
    expect(owner.transport).toBe(selection === 'transport' ? group : undefined);
    expect(element.clip).toBe(selection === 'clip' ? take : undefined);
    expect(element.duration).toBe(selection === 'clip' ? 3 : 7);
  });

  it('does not restore a load cancelled by a source choice inside its readiness event', async () => {
    let resolve!: (value: AudioClip) => void;
    vi.spyOn(load, 'loadClip').mockReturnValue(new Promise((done) => { resolve = done; }));
    const element = mount();
    const selected = clip(4);
    element.addEventListener('webaudio:loadstatechange', (event) => {
      if ((event as CustomEvent).detail.loading) element.clip = selected;
    });
    const pending = element.load(new ArrayBuffer(8));
    expect(element.loading).toBe(false);
    expect(element.clip).toBe(selected);
    resolve(clip(9));
    await pending;
    expect(element.clip).toBe(selected);
    expect(element.loadError).toBeUndefined();
  });

  it('hands the decoder a context so the native decodeAudioData path can run', async () => {
    const loadFromUrl = vi.spyOn(load, 'loadClipFromUrl').mockResolvedValue(clip());
    mount({src: 'song.mp3'});
    await flush();

    const options = loadFromUrl.mock.calls[0]?.[1];
    expect(options?.context).toBeInstanceOf(StubAudioContext);
    expect(typeof options?.context?.decodeAudioData).toBe('function');
  });

  it('hands the same context to the imperative load() path', async () => {
    const loadInput = vi.spyOn(load, 'loadClip').mockResolvedValue(clip());
    const element = mount();
    await element.load(new ArrayBuffer(8));

    expect(loadInput.mock.calls[0]?.[1]?.context).toBeInstanceOf(StubAudioContext);
  });

  it('decodes and plays on ONE context, and closes it only on teardown', async () => {
    vi.spyOn(load, 'loadClipFromUrl').mockResolvedValue(clip());
    const element = mount({src: 'song.mp3'});
    await flush();
    await element.play();

    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.close).not.toHaveBeenCalled();

    element.remove();
    expect(contexts[0]!.close).toHaveBeenCalledTimes(1);
  });

  it('decodes on a borrowed player context and never closes it', async () => {
    const external = new AudioPlayer(clip());
    // Reading the analyser builds that player's graph, so it owns a context.
    expect(external.analyser).toBeDefined();
    const loadInput = vi.spyOn(load, 'loadClip').mockResolvedValue(clip());
    const element = mount();
    element.player = external;

    await element.load(new ArrayBuffer(8));
    expect(loadInput.mock.calls[0]?.[1]?.context).toBe(contexts[0]);

    element.remove();
    expect(contexts[0]!.close).not.toHaveBeenCalled();
    external.dispose();
  });

  it('exposes borrowed source data and announces replacement before graph construction', () => {
    const element = mount();
    element.clip = clip(1);
    const external = new AudioPlayer(clip(2));
    const other = new AudioPlayer(clip(3));
    const changes: Array<{clip: AudioClip | undefined; revision: number}> = [];
    const disposed = vi.spyOn(external, 'dispose');
    element.addEventListener('webaudio:sourcechange', (event) => {
      changes.push((event as CustomEvent).detail);
    });

    element.player = external;
    expect(element.clip).toBe(external.clip);
    expect(element.duration).toBe(2);
    expect(external.clock).toBeUndefined();
    element.player = other;
    expect(element.clip).toBe(other.clip);
    element.player = undefined;
    expect(element.clip).toBeUndefined();
    expect(element.duration).toBe(0);
    expect(changes.map((change) => change.clip?.duration)).toEqual([2, 3, undefined]);
    expect(changes.map((change) => change.revision)).toEqual([3, 4, 5]);
    expect(disposed).not.toHaveBeenCalled();
    external.dispose();
    other.dispose();
  });

  it('clears retained data when no player has been built yet', () => {
    const element = document.createElement('audio-player') as AudioPlayerElement;
    element.clip = clip(2);
    expect(element.player).toBeUndefined();
    element.player = undefined;
    expect(element.clip).toBeUndefined();
    document.body.append(element);
    expect(element.player).toBeInstanceOf(AudioPlayer);
    expect(element.duration).toBe(0);
  });

  it('commits source selection before a listener replaces it again', () => {
    const element = mount();
    const first = new AudioPlayer(clip(2));
    const second = new AudioPlayer(clip(3));
    const sources: AudioClip[] = [];
    element.addEventListener('webaudio:sourcechange', () => {
      sources.push(element.clip!);
      if (element.player === first) element.player = second;
    });
    element.player = first;
    expect(element.player).toBe(second);
    expect(element.clip).toBe(second.clip);
    expect(sources).toEqual([first.clip, second.clip]);
    first.dispose();
    second.dispose();
  });

  it('does not dispose an owned player when assigning its current identity', () => {
    const element = mount();
    element.clip = clip();
    const current = element.player!;
    const dispose = vi.spyOn(current, 'dispose');
    element.player = current;
    expect(dispose).not.toHaveBeenCalled();
    element.remove();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('reports each playback transition once when its Session drives the clip', async () => {
    const element = mount();
    element.clip = clip(8);
    const states: boolean[] = [];
    element.addEventListener('webaudio:statechange', event => {
      const {playing} = (event as CustomEvent<{playing: boolean}>).detail;
      expect(element.playing).toBe(playing);
      states.push(playing);
    });
    await element.play();
    element.seek(2);
    expect(states).toEqual([true]);
    element.pause();
    element.pause();
    await element.play();
    element.stop();
    expect(states).toEqual([true, false, true, false]);
  });

  it('reports a rejected live loop edit without replacing the accepted loop', async () => {
    const element = mount();
    element.clip = clip(8);
    await element.play();
    element.setAttribute('loop', '2,6');
    const errors: unknown[] = [];
    element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent).detail));
    element.setAttribute('loop', '9,10');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(RangeError);
    // A seek reaches the playing engine through the Session, folded into the loop.
    element.seek(7);
    await flush();
    expect(element.seconds).toBeCloseTo(3, 1);
  });

  it('selects an explicit clip on a borrowed central owner before mount', () => {
    const element = document.createElement('audio-player') as AudioPlayerElement;
    const external = new AudioPlayer(clip());
    const dispose = vi.spyOn(external, 'dispose');
    element.player = external;
    element.clip = clip(2);

    document.body.append(element);

    expect(element.player).toBeDefined();
    expect(element.player).toBe(external);
    expect(element.duration).toBe(2);
    expect(dispose).not.toHaveBeenCalled();
    external.dispose();
  });

  it('applies a loop change to the live player and keeps the playhead', async () => {
    const element = mount({controls: ''});
    element.clip = clip(8);
    const player = element.player;
    expect(player).toBeDefined();
    await element.play();
    element.seek(3);
    const before = element.currentTime;
    expect(before).toBeCloseTo(3, 6);

    element.setAttribute('loop', '2,6');
    await flush();

    // The loop is the player's Session loop (DEC-068); the engine stays.
    expect(element.player).toBe(player);
    expect(element.sessionTransport!.snapshot.loop).toEqual({startSeconds: 2, endSeconds: 6});
    expect(element.currentTime).toBeCloseTo(before, 6);
  });

  it('ends a loop that its Session was given when it is told that it has none', async () => {
    const element = mount(), region = {startSeconds: 2, endSeconds: 6};
    element.clip = clip(8);
    const session = element.sessionTransport!;
    const ways: Array<() => void> = [
      () => { element.setAttribute('loop', 'false'); },
      () => { element.removeAttribute('loop'); element.setAttribute('loop', 'false'); },
      () => { element.loop = false; },
      () => { element.loop = false; },
    ];
    for (const end of ways) {
      await session.setLoop(region);
      expect(session.snapshot.loop).toEqual(region);
      end();
      await flush();
      expect(session.snapshot.loop).toBeNull();
    }
    // Another clip is told nothing of it.
    await session.setLoop(region);
    element.clip = clip(9);
    await flush();
    expect(session.snapshot.loop).toEqual(region);
  });

  it.each(['before', 'after'])('uses a stretch engine selected %s assigning a decoded clip on a mounted player', order => {
    const element = mount({preload: 'none'});
    const source = clip(2);
    element.volume = .35;
    if (order === 'before') element.setAttribute('engine', 'stretch');
    element.clip = source;
    if (order === 'after') element.setAttribute('engine', 'stretch');
    const player = element.player!;
    expect(player.timingCapabilities.engine).toBe('stretch');
    expect(player.clip).toBe(source);
    expect(player.volume).toBe(.35);
    player.setPitchSemitones(5);
    element.clip = clip(3);
    expect(element.player).toBe(player);
    expect(player.pitchSemitones).toBe(5);
    element.removeAttribute('engine');
    expect(element.player!.timingCapabilities.engine).toBe('buffer');
    expect(element.duration).toBe(3);
  });

  it.each(['before', 'after'])('honours a change of engine %s a clip supersedes a pending URL', async order => {
    const fromUrl = vi.spyOn(load, 'loadClipFromUrl').mockResolvedValue(clip());
    const element = mount({src: 'old.wav', preload: 'none'});
    const source = clip(2);
    if (order === 'before') element.setAttribute('engine', 'stretch');
    element.clip = source;
    if (order === 'after') element.setAttribute('engine', 'stretch');
    await flush();
    expect(fromUrl).toHaveBeenCalledTimes(order === 'before' ? 2 : 1);
    expect(element.clip).toBe(source);
    expect(element.player!.timingCapabilities.engine).toBe('stretch');
  });

  it('does not replace a borrowed player or transport when the clip engine changes', () => {
    const element = mount({preload: 'none'});
    const group: AudioPlayerTransport = {
      seconds: 1, duration: 7, playing: false,
      play: vi.fn(), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(),
    };
    element.setTransport(group);
    element.setAttribute('engine', 'stretch');
    expect(element.transport).toBe(group);
    element.clip = clip();
    expect(element.player!.timingCapabilities.engine).toBe('stretch');

    const borrowed = new AudioPlayer(clip(), {engine: 'stretch'});
    element.player = borrowed;
    element.setAttribute('engine', 'buffer');
    element.clip = clip(3);
    expect(element.player).toBe(borrowed);
    expect(borrowed.timingCapabilities.engine).toBe('stretch');
    element.remove();
    borrowed.dispose();
  });

  it('reads preserves-pitch as a boolean instead of by presence', () => {
    const off = mount({'preserves-pitch': 'false'}, 'probe-clip-player');
    off.clip = clip();
    expect(built.at(-1)?.preservesPitch).toBe(false);

    const on = mount({'preserves-pitch': ''}, 'probe-clip-player');
    on.clip = clip();
    expect(built.at(-1)?.preservesPitch).toBe(true);
  });

  it.each([[null, true], ['', true], ['false', false]])('streams at another rate with preserves-pitch %j, its pitch kept: %s', async (value, kept) => {
    // jsdom plays no media: the one element that is started tells what it was given, and is never heard, so the start is not awaited.
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => !play.mock.calls.length);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    const element = mount({engine: 'media', rate: '1.5', ...(value === null ? {} : {'preserves-pitch': value})});
    element.audioContext = Object.assign(new StubAudioContext(), {createMediaElementSource: () => node()}) as unknown as AudioContext;
    element.clip = createAudioClip({sampleRate: 1_000, length: 4_000, numberOfChannels: 1, sourceUrl: 'https://example.test/stream.mp3'});
    void element.play();
    await flush();
    const media = play.mock.contexts[0] as HTMLMediaElement;
    media.dispatchEvent(new Event('canplay'));
    await flush();
    expect(new Set(play.mock.contexts)).toEqual(new Set([media]));
    expect(media).toMatchObject({src: 'https://example.test/stream.mp3', playbackRate: 1.5, preservesPitch: kept});
  });

  it('applies a preserves-pitch change to the live player', () => {
    const element = mount({'preserves-pitch': ''});
    element.clip = clip();
    const setPreservesPitch = vi.spyOn(element.player!, 'setPreservesPitch');

    element.setAttribute('preserves-pitch', 'false');

    expect(setPreservesPitch).toHaveBeenCalledWith(false);
  });

  it('gives the pitch back to the engine when preserves-pitch is removed', async () => {
    const told: boolean[] = [];
    vi.stubGlobal('AudioWorkletNode', class {
      port = {onmessage: undefined as undefined | ((event: {data: unknown}) => void), close: vi.fn(),
        postMessage: (data: object) => {
          if ('preservesPitch' in data) told.push(data.preservesPitch as boolean);
          else if ('samples' in data) this.port.onmessage?.({data: 'ready'});
        }};
      connect = vi.fn();
      disconnect = vi.fn();
    });
    const element = mount({engine: 'stretch', rate: '1.5', preload: 'none', 'preserves-pitch': 'false'});
    element.audioContext = Object.assign(new StubAudioContext(), {sampleRate: 1_000, audioWorklet: {addModule: vi.fn(async () => {})}}) as unknown as AudioContext;
    element.clip = clip(4);
    await element.play();
    expect(told.at(-1)).toBe(false);
    element.removeAttribute('preserves-pitch');
    // As the same markup sounds that never had the attribute.
    expect(told.at(-1)).toBe(true);
    element.setAttribute('preserves-pitch', '');
    element.setAttribute('preserves-pitch', 'false');
    expect(told.at(-1)).toBe(false);
  });

  it('hides and shows the transport without remounting it', () => {
    const element = mount({controls: ''});
    const transport = transportOf(element);
    expect(element.hasAttribute('data-controls')).toBe(false);

    element.setAttribute('controls', 'false');
    expect(element.getAttribute('data-controls')).toBe('hidden');
    expect(transportOf(element)).toBe(transport);

    element.setAttribute('controls', '');
    expect(element.hasAttribute('data-controls')).toBe(false);
    expect(transportOf(element)).toBe(transport);
  });

  it('preloads by default once the connecting script has run, and stays lazy with preload="none"', async () => {
    const eager = mount();
    eager.clip = clip(4);
    // Synchronous assignments after connecting still apply before preparation.
    expect(eager.clock).toBeUndefined();
    await flush();
    expect(eager.clock).toBeDefined();
    expect(eager.playing).toBe(false);
    const lazy = mount({preload: 'none'});
    lazy.clip = clip(4);
    await flush();
    expect(lazy.clock).toBeUndefined();
  });

  it('prepares a context assigned after connecting without minting a second one', async () => {
    const shared = new StubAudioContext() as unknown as AudioContext;
    const before = contexts.length;
    const element = mount();
    element.audioContext = shared;
    element.clip = clip();
    await flush();
    await element.preload();
    expect(element.audioContext).toBe(shared);
    expect(contexts).toHaveLength(before);
  });

  it('uses a supplied context instead of minting its own', async () => {
    const shared = new StubAudioContext() as unknown as AudioContext;
    const before = contexts.length;
    const element = mount({}, 'probe-clip-player');
    element.audioContext = shared;
    element.clip = clip();
    await flush();

    // Browsers cap contexts at roughly six, so a page with several elements
    // shares one — the same handle <audio-mixer> and <audio-playlist> take.
    expect(element.audioContext).toBe(shared);
    expect(built[built.length - 1]!.audioContext).toBe(shared);
    expect(contexts).toHaveLength(before);
  });

  it('never closes a supplied context on teardown', async () => {
    const shared = new StubAudioContext();
    const element = mount({}, 'probe-clip-player');
    element.audioContext = shared as unknown as AudioContext;
    element.clip = clip();
    await flush();

    element.remove();
    expect(shared.close).not.toHaveBeenCalled();
  });

  it('shows the transport when the attribute is absent', () => {
    // Not <audio> semantics: being the transport is this element's job, so an
    // absent attribute cannot blank every tag already on a page. Opting out
    // is explicit, and `controls="false"` is what it has always meant here.
    const element = mount();
    expect(element.hasAttribute('data-controls')).toBe(false);
  });

  it('routes pan to the player, at construction and live', () => {
    const element = mount({pan: '-0.5'}, 'probe-clip-player');
    element.clip = clip();
    expect(built.at(-1)?.pan).toBe(-0.5);

    const setPan = vi.spyOn(element.player!, 'setPan');
    element.setAttribute('pan', '0.75');
    expect(setPan).toHaveBeenCalledWith(0.75);
  });

  it('forwards a scheduled start time to the player', async () => {
    const element = mount();
    element.clip = clip();
    // The start time defers the player's Session origin (DEC-068).
    await element.play(2.5);

    expect(element.sessionTransport!.clock.state.originTime).toBe(2.5);
  });

  it('warms the first-play path when preload is set', async () => {
    const element = mount({preload: ''});
    element.clip = clip();
    await flush();

    // preload() builds the graph the first play would otherwise build.
    expect(contexts[0]!.createBufferSource).not.toHaveBeenCalled();
    expect(contexts[0]!.createAnalyser).toHaveBeenCalled();
  });

  it('reconciles attributes changed while disconnected on the next mount', async () => {
    const element = mount({}, 'probe-clip-player');
    element.clip = clip(4);
    element.remove();

    element.setAttribute('volume', '0.25');
    element.setAttribute('rate', '1.5');
    element.setAttribute('loop', '');
    document.body.append(element);

    const options = built.at(-1);
    expect(options?.volume).toBe(0.25);
    // Rate and loop are the player's Session state (DEC-068).
    await flush();
    expect(element.sessionTransport!.snapshot.rate).toBe(1.5);
    expect(element.sessionTransport!.snapshot.loop).toEqual({startSeconds: 0, endSeconds: 4});
  });

  it('reloads a src that changed while disconnected', async () => {
    const loadFromUrl = vi.spyOn(load, 'loadClipFromUrl').mockResolvedValue(clip());
    const element = mount({src: 'first.wav'});
    await flush();
    expect(loadFromUrl).toHaveBeenCalledTimes(1);

    element.remove();
    element.setAttribute('src', 'second.wav');
    document.body.append(element);
    await flush();

    expect(loadFromUrl).toHaveBeenCalledTimes(2);
    expect(loadFromUrl.mock.calls[1]?.[0]).toBe('second.wav');
  });

  it('reconciles a live knob a borrowed player missed while disconnected', () => {
    const element = mount();
    const external = new AudioPlayer(clip());
    element.player = external;
    const setVolume = vi.spyOn(external, 'setVolume');

    element.remove();
    element.setAttribute('volume', '0.3');
    document.body.append(element);

    expect(setVolume).toHaveBeenCalledWith(0.3);
    external.dispose();
  });

  it('applies volume and rate to a borrowed player it does not own', async () => {
    const element = mount({volume: '0.4', rate: '1.5'});
    const external = new AudioPlayer(clip());
    const setVolume = vi.spyOn(external, 'setVolume');
    const dispose = vi.spyOn(external, 'dispose');

    element.player = external;
    expect(setVolume).toHaveBeenCalledWith(0.4);
    // A borrowed player joins this element's Session, which carries the rate.
    await flush();
    expect(element.sessionTransport!.snapshot.rate).toBe(1.5);

    element.setAttribute('volume', '0.9');
    expect(setVolume).toHaveBeenLastCalledWith(0.9);

    element.remove();
    expect(dispose).not.toHaveBeenCalled();
    external.dispose();
  });

  it('leaves a borrowed player alone for attributes that are absent', () => {
    const element = mount();
    const external = new AudioPlayer(clip(), {volume: 0.2});
    const setVolume = vi.spyOn(external, 'setVolume');

    element.player = external;

    expect(setVolume).not.toHaveBeenCalled();
    external.dispose();
  });

  it('announces a user seek with seconds, progress and the region it landed in', () => {
    const element = mount({controls: ''});
    const region = createRegion({label: 'Chorus', startSeconds: 1, endSeconds: 3});
    element.clip = createAudioClip({
      sampleRate: 1_000,
      channelData: [new Float32Array(4_000)],
      regions: [region],
    });
    const seeks: AudioPlayerSeekDetail[] = [];
    element.addEventListener('webaudio:seek', (event) => {
      seeks.push((event as CustomEvent<AudioPlayerSeekDetail>).detail);
    });

    // The seek slider commits once, when the drag is let go (DEC-115).
    const seek = element.shadowRoot!.querySelector<HTMLElement>('[part~="audio-player-seek"] [role="slider"]')!;
    vi.spyOn(seek, 'getBoundingClientRect').mockReturnValue({left: 0, top: 0, width: 100, height: 20} as DOMRect);
    seek.dispatchEvent(new MouseEvent('pointerdown', {clientX: 50, button: 0, bubbles: true, composed: true}));
    expect(seeks).toHaveLength(0);
    seek.dispatchEvent(new MouseEvent('pointerup', {clientX: 50, button: 0, bubbles: true, composed: true}));

    expect(seeks).toHaveLength(1);
    expect(seeks[0]!.progress).toBe(0.5);
    expect(seeks[0]!.seconds).toBeCloseTo(2, 6);
    expect(seeks[0]!.region).toBe(region);
  });

  it('stays silent for a programmatic seek, so a bound view cannot echo itself', () => {
    const element = mount({controls: ''});
    element.clip = clip(4);
    const seeks: unknown[] = [];
    element.addEventListener('webaudio:seek', (event) => seeks.push(event));

    element.seek(2);
    element.seekFraction(0.25);
    element.scrub(0.5);

    expect(seeks).toEqual([]);
  });

  it('exposes the engine surface the DOM could not reach', async () => {
    const element = mount();
    element.clip = clip(4);

    // No engine before the first play: the clock is not reachable yet.
    expect(element.clock).toBeUndefined();
    await element.play();
    expect(element.clock).toBeDefined();
    expect(element.analyser).toBeDefined();
    expect(element.duration).toBeCloseTo(4, 6);

    element.stop();
    expect(element.playing).toBe(false);
  });

  it('constructs in Node without a document', () => {
    expect(() => new AudioPlayerElement()).not.toThrow();
  });
});

describe('<audio-player> takes the words and settings <score-player> takes (DEC-159)', () => {
  const part = (element: AudioPlayerElement, name: string): HTMLElement =>
    transportOf(element).querySelector<HTMLElement>(`[part~="audio-player-${name}"]`)!;

  it('shows the whole clock by default, part of it or none, and a volume control of either shape, all in place', () => {
    const element = mount();
    element.clip = clip(4);
    const transport = transportOf(element);
    expect([part(element, 'time').hidden, part(element, 'total').hidden, part(element, 'volume').hidden]).toEqual([false, false, true]);
    element.setAttribute('time-control', 'simple');
    expect([part(element, 'time').hidden, part(element, 'total').hidden]).toEqual([false, true]);
    element.setAttribute('time-control', 'off');
    expect(part(element, 'time').hidden).toBe(true);
    // A word the player does not know reads as the default.
    element.setAttribute('time-control', 'nonsense');
    expect([part(element, 'time').hidden, part(element, 'total').hidden]).toEqual([false, false]);
    element.setAttribute('volume-control', 'fader');
    expect(part(element, 'volume').hidden).toBe(false);
    expect(part(element, 'volume').querySelector('[part~="fader-root"]')).not.toBeNull();
    element.setAttribute('volume-control', 'knob');
    expect(part(element, 'volume').querySelector('[part~="knob-root"]')).not.toBeNull();
    expect(part(element, 'volume').querySelector('[part~="fader-root"]')).toBeNull();
    element.removeAttribute('volume-control');
    expect(part(element, 'volume').hidden).toBe(true);
    expect(transportOf(element)).toBe(transport);
  });

  it('moves its volume from the control without pinning it; a property, once set, wins over the attribute', () => {
    const element = mount({volume: '0.5', 'volume-control': 'fader'}, 'probe-clip-player') as ProbeClipPlayerElement;
    element.clip = clip(4);
    const setVolume = vi.spyOn(element.player!, 'setVolume');
    const binding = element.transportBinding();
    expect([element.volume, binding.snapshot().volume]).toEqual([0.5, 0.5]);
    void binding.setVolume!(0.75);
    expect([element.volume, setVolume.mock.calls.at(-1)?.[0]]).toEqual([0.75, 0.75]);
    // The control's value is no pin: the attribute reaches the player again.
    element.setAttribute('volume', '0.25');
    expect([element.volume, setVolume.mock.calls.at(-1)?.[0]]).toEqual([0.25, 0.25]);
    element.volume = 0.8;
    element.setAttribute('volume', '0.1');
    expect([element.volume, setVolume.mock.calls.at(-1)?.[0]]).toEqual([0.8, 0.8]);
    // The other live settings are properties too, clamped to what the engine takes.
    const setPan = vi.spyOn(element.player!, 'setPan');
    element.pan = -3;
    expect([element.pan, setPan.mock.calls.at(-1)?.[0]]).toEqual([-1, -1]);
    element.rate = 2;
    expect(element.rate).toBe(2);
    expect(element.loop).toBe(false);
    element.loop = true;
    expect(element.loop).toBe(true);
  });

  it('hides its transport for hide and the false words, alone as within a Session', () => {
    const element = mount();
    for (const [word, hidden] of [['hide', true], ['show', false], ['off', true], ['auto', false], ['0', true], ['', false], ['false', true]] as const) {
      element.setAttribute('controls', word);
      expect(element.getAttribute('data-controls') === 'hidden', `controls="${word}"`).toBe(hidden);
    }
  });

  it('announces a stop command, and says on each timeupdate whether it plays', async () => {
    const element = mount();
    element.clip = clip(4);
    const stops = vi.fn();
    element.addEventListener('webaudio:stop', stops);
    element.stop();
    expect(stops).toHaveBeenCalledOnce();
    const updates: {playing?: boolean}[] = [];
    element.addEventListener('webaudio:timeupdate', (event) => updates.push((event as CustomEvent).detail));
    element.seek(1);
    await flush();
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.at(-1)).toMatchObject({playing: false, seconds: 1});
  });
});


describe('<audio-player> publishes its own load on its source port (DEC-171)', () => {
  type Readiness = {readiness: string; value?: unknown; error?: unknown};
  const sourceOf = (element: AudioPlayerElement): {snapshot(): Readiness} => {
    const port = element.module?.ports?.().find((each) => each.id === 'source' && each.family === 'source');
    if (!port) throw new Error('no source port');
    return port as unknown as {snapshot(): Readiness};
  };

  it('says loading and then the failure while the clip it had stays selected, and the next clip ends both', async () => {
    const first = clip(2);
    vi.spyOn(load, 'loadClipFromUrl').mockResolvedValueOnce(first);
    const element = mount({src: '/first.wav'});
    await flush();
    expect(sourceOf(element).snapshot()).toMatchObject({readiness: 'ready', value: first});

    let fail!: (error: Error) => void;
    vi.mocked(load.loadClipFromUrl).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    element.setAttribute('src', '/missing.wav');
    expect(sourceOf(element).snapshot().readiness).toBe('loading');
    fail(new Error('Not a RIFF file'));
    await flush();
    const failed = sourceOf(element).snapshot();
    expect(failed.readiness).toBe('error');
    expect((failed.error as Error).message).toBe('Not a RIFF file');
    expect(element.clip).toBe(first);

    const next = clip(3);
    vi.mocked(load.loadClipFromUrl).mockResolvedValueOnce(next);
    element.setAttribute('src', '/next.wav');
    await flush();
    expect(sourceOf(element).snapshot()).toMatchObject({readiness: 'ready', value: next});
    expect(element.loadError).toBeUndefined();
  });

  it('says loading while a caller declares its own preparation', async () => {
    const element = mount();
    element.clip = clip(1);
    await flush();
    expect(sourceOf(element).snapshot().readiness).toBe('ready');
    element.loading = true;
    expect(sourceOf(element).snapshot().readiness).toBe('loading');
    element.loading = false;
    expect(sourceOf(element).snapshot().readiness).toBe('ready');
  });
});
