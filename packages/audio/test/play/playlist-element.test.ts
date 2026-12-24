// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip, type AudioClip} from '../../src/core';
import {
  AudioPlaylistElement,
  defineAudioPlaylistElement,
} from '../../src/play/element/audio-playlist';
import * as load from '../../src/io/load';
import {AudioPlayer} from '../../src/play/headless/audio-player';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {resolvedStyle} from '../../../../test/style-contract';

function clip(seconds = 1): AudioClip {
  return createAudioClip({
    sampleRate: 1_000,
    channelData: [new Float32Array(seconds * 1_000)],
  });
}

/**
 * The element builds real AudioClipPlayers, which mint an AudioContext on
 * first play. jsdom has none, so a minimal constructor stands in — the tests
 * here are about queue wiring and DOM, not about audio output.
 */
function installAudioContext(): void {
  const node = () => ({connect: vi.fn(), disconnect: vi.fn()});
  class StubAudioContext {
    state = 'running';
    currentTime = 0;
    destination = node();
    resume = vi.fn(async () => {});
    close = vi.fn(async () => {});
    createGain = vi.fn(() => ({...node(), gain: {value: 1}}));
    createStereoPanner = vi.fn(() => ({...node(), pan: {value: 0}}));
    createAnalyser = vi.fn(() => ({...node(), fftSize: 0, smoothingTimeConstant: 0}));
    createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    }));
    createBufferSource = vi.fn(() => ({
      ...node(),
      buffer: null,
      playbackRate: {value: 1},
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      onended: null,
      start: vi.fn(),
      stop: vi.fn(),
    }));
  }
  vi.stubGlobal('AudioContext', StubAudioContext);
}

defineAudioPlaylistElement();
defineAudioPlayerElement();

const flush = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 0));

function mount(html = ''): AudioPlaylistElement {
  const element = document.createElement('audio-playlist') as AudioPlaylistElement;
  element.innerHTML = html;
  document.body.append(element);
  return element;
}

beforeEach(() => {
  installAudioContext();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The entries' rows: the options of the queue's list object. */
const entryRows = (element: AudioPlaylistElement): HTMLButtonElement[] =>
  [...element.shadowRoot!.querySelectorAll<HTMLButtonElement>('[part~="audio-playlist-entries"] [role="option"]')];

describe('<audio-playlist>', () => {
  it('registers once and is idempotent', () => {
    defineAudioPlaylistElement();
    expect(customElements.get('audio-playlist')).toBe(AudioPlaylistElement);
  });

  it('reads entries from light-DOM children', () => {
    const element = mount(
      '<li data-src="a.mp3">Intro</li><li data-src="b.mp3" data-id="verse">Verse</li>',
    );

    expect(element.entries.map((entry) => entry.id)).toEqual(['a.mp3', 'verse']);
    expect(element.entries[0]!.label).toBe('Intro');
    const rows = entryRows(element);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Intro');
    // The queue is a numbered list of objects (DEC-118): the number is for the eye, the name for everyone.
    expect(rows[0]!.querySelector('[part~="list-number"]')!.textContent).toBe('1');
    expect(rows[0]!.getAttribute('role')).toBe('option');
  });

  it('reads entries from a comma separated src attribute', () => {
    const element = document.createElement('audio-playlist') as AudioPlaylistElement;
    element.setAttribute('src', 'one.mp3, two.mp3');
    document.body.append(element);

    expect(element.entries.map((entry) => entry.id)).toEqual(['one.mp3', 'two.mp3']);
    // A row is never blank: the file name stands in for a missing label.
    expect(element.shadowRoot!.textContent).toContain('one.mp3');
  });

  it('lets an assigned entries property win over markup', () => {
    const element = mount('<li data-src="ignored.mp3">Ignored</li>');
    element.entries = [{id: 'x', label: 'Assigned', clip: clip()}];

    expect(element.entries.map((entry) => entry.id)).toEqual(['x']);
    expect(element.shadowRoot!.textContent).toContain('Assigned');
  });

  it('marks the current row and moves it on next()', async () => {
    const element = mount();
    element.entries = [
      {id: 'a', label: 'A', clip: clip()},
      {id: 'b', label: 'B', clip: clip()},
    ];
    await element.play();
    await flush();

    const rows = () => entryRows(element);
    expect(rows()[0]!.getAttribute('aria-selected')).toBe('true');

    await element.next();
    await flush();
    expect(element.index).toBe(1);
    expect(rows()[1]!.getAttribute('aria-selected')).toBe('true');
    expect(rows()[0]!.getAttribute('aria-selected')).toBe('false');
  });

  it('writes the current entry and the others in the colours its tokens name', async () => {
    const element = mount();
    element.entries = [{id: 'a', label: 'A', clip: clip()}, {id: 'b', label: 'B', clip: clip()}];
    await element.play();
    await flush();
    const colours = (tokens: Readonly<Record<string, string>>) => {
      element.removeAttribute('style');
      for (const [name, value] of Object.entries(tokens)) element.style.setProperty(name, value);
      return entryRows(element).map((row) => resolvedStyle(row.querySelector('[part~="list-label"]')!, 'color'));
    };
    expect(colours({'--wm-playlist-active-foreground': 'gold', '--wm-playlist-text': 'green'})).toEqual(['gold', 'green']);
    // The shared roles stand behind its own names, and the alias of the text before them.
    expect(colours({'--wm-accent-foreground': 'gold', '--wm-foreground': 'navy'})).toEqual(['gold', 'navy']);
    expect(colours({'--wm-accent-foreground': 'gold', '--wm-foreground': 'navy', '--wm-component-foreground': 'green'})).toEqual(['gold', 'green']);
    expect(colours({'--wm-accent-foreground': 'gold', '--wm-playlist-text': 'green', '--wapl-fg': 'teal'})).toEqual(['gold', 'teal']);
  });

  it('dispatches trackchange and playlistend, never webaudio:end', async () => {
    const element = mount();
    const events: string[] = [];
    for (const name of ['trackchange', 'trackend', 'playlistend', 'end']) {
      element.addEventListener(`webaudio:${name}`, () => events.push(name));
    }
    element.entries = [{id: 'only', label: 'Only', clip: clip()}];

    await element.play();
    await flush();
    element.playlist!.dispose();

    expect(events).toContain('trackchange');
    // webaudio:end already means "one clip finished" on <audio-player>;
    // overloading it would make the two indistinguishable on one page.
    expect(events).not.toContain('end');
  });

  it('selects an entry when its row is clicked', async () => {
    const element = mount();
    element.entries = [
      {id: 'a', label: 'A', clip: clip()},
      {id: 'b', label: 'B', clip: clip()},
    ];
    await flush();

    const rows = entryRows(element);
    // The arrow keys move the focus only: choosing an entry loads it, so only a click, Enter or Space chooses.
    rows[0]!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}));
    await flush();
    expect(element.index).toBe(0);
    expect(rows[1]!.tabIndex).toBe(0);
    rows[1]!.click();
    await flush();

    expect(element.index).toBe(1);
  });

  it('mounts every object of the queue into its shadow root, so they share one stylesheet there', async () => {
    const element = mount();
    element.entries = [{id: 'a', label: 'A', clip: clip()}, {id: 'b', label: 'B', clip: clip()}];
    await flush();
    const sheets = [...element.shadowRoot!.querySelectorAll('style')].filter((style) => style.textContent?.includes('.wui-control--slider'));
    expect(sheets).toHaveLength(1);
  });

  it('shows no duration for an entry whose length is not known yet', async () => {
    const element = mount();
    element.entries = [{id: 'known', label: 'Known', clip: clip(3)}, {id: 'unknown', label: 'Unknown', clip: clip(0)}];
    await flush();
    const rows = entryRows(element);
    expect(rows[0]!.querySelector('[part~="list-detail"]')!.textContent).toBe('0:03');
    expect(rows[1]!.querySelector('[part~="list-detail"]')).toBeNull();
    expect(rows[1]!.getAttribute('aria-label')).toBe('Unknown');
  });

  it('plays and pauses from the presenter toggle', async () => {
    const element = mount();
    element.entries = [{id: 'a', label: 'A', clip: clip()}];
    await flush();

    const toggle = element.shadowRoot!.querySelector<HTMLButtonElement>('[part~="audio-playlist-play"] [part~="toggle-cell"]')!;
    toggle.click();
    await flush();
    expect(element.playing).toBe(true);

    toggle.click();
    await flush();
    expect(element.playing).toBe(false);
  });

  it('announces a user seek with seconds and progress', async () => {
    const element = mount();
    const seeks: Array<{seconds: number; progress: number}> = [];
    element.addEventListener('webaudio:seek', (event) => {
      seeks.push((event as CustomEvent<{seconds: number; progress: number}>).detail);
    });
    element.entries = [{id: 'a', label: 'A', clip: clip(4)}];
    await element.play();
    await flush();

    // The seek slider commits once, when the drag is let go (DEC-118).
    const seek = element.shadowRoot!.querySelector<HTMLElement>('[part~="audio-playlist-seek"] [role="slider"]')!;
    vi.spyOn(seek, 'getBoundingClientRect').mockReturnValue({left: 0, top: 0, width: 100, height: 20} as DOMRect);
    seek.dispatchEvent(new MouseEvent('pointerdown', {clientX: 50, button: 0, bubbles: true, composed: true}));
    expect(seeks).toHaveLength(0);
    seek.dispatchEvent(new MouseEvent('pointerup', {clientX: 50, button: 0, bubbles: true, composed: true}));
    await flush();

    expect(seeks).toHaveLength(1);
    expect(seeks[0]!.progress).toBe(0.5);
    expect(Number.isFinite(seeks[0]!.seconds)).toBe(true);
  });

  it('shows a failed entry as an error row', async () => {
    vi.spyOn(load, 'loadClipFromUrl').mockRejectedValue(new Error('404'));
    const element = mount();
    const errors: unknown[] = [];
    element.addEventListener('webaudio:error', (event) => {
      errors.push((event as CustomEvent).detail);
    });
    element.entries = [{id: 'broken', label: 'Broken', src: 'missing.mp3'}];

    await element.play();
    await flush();

    const row = entryRows(element)[0]!;
    expect(row.dataset.mark).toBe('error');
    expect(row.getAttribute('aria-label')).toBe('Broken, failed to load');
    expect(errors).toHaveLength(1);
  });

  it('exposes the facade <audio-view> binds to', async () => {
    const element = mount();
    const source = clip(3);
    element.entries = [{id: 'a', label: 'A', clip: source}];
    await element.play();
    await flush();

    expect(element.clip).toBe(source);
    expect(element.duration).toBeGreaterThan(0);
    expect(typeof element.currentTime).toBe('number');
    expect(typeof element.seek).toBe('function');
    expect(element.activePlayer).toBeDefined();
  });

  it('applies volume in place without rebuilding the queue', async () => {
    const element = mount();
    element.entries = [{id: 'a', label: 'A', clip: clip()}];
    await element.play();
    await flush();
    const queue = element.playlist;

    element.setAttribute('volume', '0.3');
    await flush();

    expect(element.playlist).toBe(queue);
    expect(element.playing).toBe(true);
  });

  it('tears the queue down when disconnected', async () => {
    const element = mount();
    element.entries = [{id: 'a', label: 'A', clip: clip()}];
    await element.play();
    await flush();

    element.remove();
    expect(element.playlist).toBeUndefined();
    expect(element.playing).toBe(false);
  });

  it('constructs in Node without a document', () => {
    expect(() => new AudioPlaylistElement()).not.toThrow();
  });
});


describe('<audio-playlist> live policy configuration', () => {
  it('keeps selection, player, position and cache through policy and ignored src changes', async () => {
    const element = mount();
    const first = clip(2);
    const second = clip(2);
    element.entries = [{id: 'a', clip: first}, {id: 'b', clip: second}];
    await element.select('b');
    await element.play();
    element.seek(0.4);
    const queue = element.playlist;
    const player = element.activePlayer;
    for (const [name, value] of [['loop', ''], ['prefetch', 'false'], ['skip-failed', 'false'],
      ['autoplay', 'false'], ['src', 'ignored.mp3']]) {
      element.setAttribute(name!, value!);
      expect(element.playlist).toBe(queue);
      expect(element.activePlayer).toBe(player);
      expect(element.index).toBe(1);
      expect(element.currentTime).toBeCloseTo(0.4);
      expect(element.playing).toBe(true);
      expect(queue?.clipOf('a')).toBe(first);
      expect(queue?.clipOf('b')).toBe(second);
    }
  });

  it('starts autoplay on the existing selection and routes rejection to the error event', async () => {
    const element = mount();
    element.entries = [{id: 'a', clip: clip()}, {id: 'b', clip: clip()}];
    await element.select('b');
    const queue = element.playlist!;
    element.setAttribute('autoplay', '');
    await flush();
    expect(element.playlist).toBe(queue);
    expect(element.index).toBe(1);
    expect(element.playing).toBe(true);
    element.setAttribute('autoplay', 'false');
    expect(element.playing).toBe(true);
    element.pause();
    const failure = new Error('autoplay blocked');
    vi.spyOn(queue, 'play').mockRejectedValue(failure);
    const errors: unknown[] = [];
    element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent).detail));
    element.setAttribute('autoplay', '');
    await flush();
    expect(errors).toEqual([failure]);
    expect(element.playlist).toBe(queue);
  });
});


describe('playlist companion binding', () => {
  it('unwraps the actual canonical Element and discovers a nested companion', async () => {
    const ownerElement = document.createElement('audio-player') as AudioPlayerElement;
    const element = document.createElement('audio-playlist') as AudioPlaylistElement;
    element.entries = [{id: 'a', clip: clip()}];
    ownerElement.append(element);
    document.body.append(ownerElement);
    await flush();
    expect(element.player).toBe(ownerElement.player);
    expect(ownerElement.player!.transport).toBe(element.playlist);
    expect(element.shadowRoot!.querySelector('[part~="audio-playlist-transport"]')).toBeNull();
    await ownerElement.play();
    expect(element.playing).toBe(true);
    ownerElement.pause();
    expect(element.playing).toBe(false);
  });

  it('retries a target when its custom element upgrades', async () => {
    const target = document.createElement('late-companion-audio-player');
    target.id = 'late-upgrade-deck';
    document.body.append(target);
    const element = mount();
    element.setAttribute('input', '#late-upgrade-deck');
    expect(element.player).toBeUndefined();
    customElements.define('late-companion-audio-player', class extends AudioPlayerElement {});
    await flush();
    expect(element.player).toBe((target as AudioPlayerElement).player);
    expect(element.player!.transport).toBe(element.playlist);
  });

  it('selects entries through one central player without a second transport surface', async () => {
    const owner = new AudioPlayer();
    const element = document.createElement('audio-playlist') as AudioPlaylistElement;
    element.player = owner;
    const first = clip(2), second = clip(3);
    element.entries = [{id: 'a', clip: first}, {id: 'b', clip: second}];
    document.body.append(element);
    expect(owner.transport).toBe(element.playlist);
    expect(element.shadowRoot!.querySelector('[part~="audio-playlist-transport"]')).toBeNull();
    await owner.play();
    expect(element.playing).toBe(true);
    expect(owner.clip).toBe(first);
    owner.pause();
    await element.select('b');
    expect(owner.clip).toBe(second);
    expect(owner.playing).toBe(false);
    const dispose = vi.spyOn(owner, 'dispose');
    element.remove();
    expect(owner.transport).toBeUndefined();
    expect(dispose).not.toHaveBeenCalled();
    owner.dispose();
  });

  it('publishes direct queue commands and paused source replacement through the owner', async () => {
    const owner = new AudioPlayer();
    const element = mount();
    element.player = owner;
    const first = clip(2), replacement = clip(4);
    element.entries = [{id: 'a', clip: first}];
    const states: boolean[] = [];
    const sources: Array<AudioClip | undefined> = [];
    owner.on('statechange', ({playing}) => states.push(playing));
    owner.on('sourcechange', ({clip: source}) => sources.push(source));
    await element.playlist!.play();
    expect(states.at(-1)).toBe(true);
    element.playlist!.pause();
    expect(states.at(-1)).toBe(false);
    element.entries = [{id: 'a', clip: replacement}];
    expect(sources.at(-1)).toBe(replacement);
    element.remove(); owner.dispose();
  });

  it('does not start standalone playback while an explicit target is missing', async () => {
    const element = document.createElement('audio-playlist') as AudioPlaylistElement;
    element.setAttribute('input', '#later-deck');
    element.setAttribute('autoplay', '');
    element.entries = [{id: 'a', clip: clip()}];
    document.body.append(element);
    await element.play();
    expect(element.playing).toBe(false);
    expect(element.activePlayer).toBeUndefined();
    expect(element.shadowRoot!.querySelector('[part~="audio-playlist-transport"]')).toBeNull();
  });

  it('follows a unique late target, replacement, and playerchange without disposing borrowed owners', async () => {
    const element = document.createElement('audio-playlist') as AudioPlaylistElement;
    element.setAttribute('input', '#queue-deck');
    document.body.append(element);
    const first = new AudioPlayer(), second = new AudioPlayer(), third = new AudioPlayer();
    const target = document.createElement('div') as HTMLDivElement & {player: AudioPlayer};
    target.id = 'queue-deck'; target.player = first;
    document.body.append(target);
    await flush();
    expect(element.player).toBe(first);
    expect(first.transport).toBe(element.playlist);
    target.player = second;
    target.dispatchEvent(new CustomEvent('webaudio:playerchange'));
    expect(first.transport).toBeUndefined();
    expect(second.transport).toBe(element.playlist);
    const replacement = document.createElement('div') as HTMLDivElement & {player: AudioPlayer};
    replacement.id = target.id; replacement.player = third;
    target.replaceWith(replacement);
    await flush();
    expect(second.transport).toBeUndefined();
    expect(element.player).toBe(third);
    replacement.remove();
    await flush();
    expect(third.transport).toBeUndefined();
    expect(element.player).toBeUndefined();
    expect(element.shadowRoot!.querySelector('[part~="audio-playlist-transport"]')).toBeNull();
    first.dispose(); second.dispose(); third.dispose();
  });

  it('never clears a newer transport when this companion disconnects', () => {
    const owner = new AudioPlayer();
    const element = mount();
    element.player = owner;
    const transport = {
      seconds: 0, duration: 0, playing: false,
      play() {}, pause() {}, stop() {}, seek() {},
    };
    owner.setTransport(transport);
    element.remove();
    expect(owner.transport).toBe(transport);
    owner.dispose();
  });

  it('does not choose among ambiguous selectors', async () => {
    const owner = new AudioPlayer();
    for (let index = 0; index < 2; index++) {
      const target = document.createElement('div') as HTMLDivElement & {player: AudioPlayer};
      target.className = 'ambiguous-deck'; target.player = owner;
      document.body.append(target);
    }
    const element = mount();
    element.setAttribute('input', '.ambiguous-deck');
    await flush();
    expect(element.player).toBeUndefined();
    expect(owner.transport).toBeUndefined();
    owner.dispose();
  });
});

describe('<audio-playlist> passive source feedback', () => {
  it('announces entry-player replacement so direct meter followers can acquire the current tap', async () => {
    const element = mount();
    element.entries = [{id: 'first', clip: clip(2)}, {id: 'second', clip: clip(3)}];
    const taps: Array<AnalyserNode | undefined> = [];
    element.addEventListener('webaudio:playerchange', (event) => {
      expect((event as CustomEvent).detail.player).toBe(element.activePlayer);
      taps.push(element.analyser);
    });
    await element.play();
    expect(taps).toHaveLength(1);
    expect(taps[0]).toBeDefined();
    element.pause();
    await element.select('second');
    expect(taps.at(-1)).toBeUndefined();
    await element.play();
    expect(taps.at(-1)).toBeDefined();
    expect(taps.at(-1)).not.toBe(taps[0]);
  });

  it('announces ready-source selection and retains the latest source during reentrant replacement', async () => {
    const element = mount();
    const first = clip(2), second = clip(3), replacement = clip(4);
    const sources: Array<{clip?: AudioClip; revision: number}> = [];
    element.addEventListener('webaudio:sourcechange', (event) => {
      const detail = (event as CustomEvent).detail;
      sources.push(detail);
      if (detail.clip === second) element.entries = [{id: 'replacement', clip: replacement}];
    });
    element.entries = [{id: 'first', clip: first}, {id: 'second', clip: second}];
    await element.select('second');
    expect(sources.map((source) => source.clip)).toEqual([first, second, replacement]);
    expect(sources.map((source) => source.revision)).toEqual([1, 2, 3]);
    expect(element.clip).toBe(replacement);
    expect(entryRows(element)[0]!.textContent).toContain('replacement');
  });

  it('shares selected loading, failure and retry with its central player without blocking for prefetch', async () => {
    let rejectFirst!: (error: Error) => void;
    let resolveRetry!: (clip: AudioClip) => void;
    let resolvePrefetch!: (clip: AudioClip) => void;
    vi.spyOn(load, 'loadClipFromUrl')
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolvePrefetch = resolve; }));
    const owner = document.createElement('audio-player') as AudioPlayerElement;
    document.body.append(owner);
    const element = mount();
    element.player = owner;
    element.setAttribute('skip-failed', 'false');
    element.entries = [{id: 'selected', src: '/selected.wav'}, {id: 'next', src: '/next.wav'}];
    const status = () => owner.shadowRoot!.querySelector<HTMLElement>('.wui-status')!;
    const start = owner.play();
    expect(owner.loading).toBe(true);
    expect(status().dataset.kind).toBe('loading');
    await flush();
    const failure = new Error('Selected decode failed');
    rejectFirst(failure);
    await start;
    expect(owner.loading).toBe(false);
    expect(owner.loadError).toBe(failure);
    expect(status().dataset.kind).toBe('error');
    const retry = owner.play();
    expect(owner.loading).toBe(true);
    expect(owner.loadError).toBeUndefined();
    expect(status().dataset.kind).toBe('loading');
    await flush();
    resolveRetry(clip(3));
    await retry;
    await flush();
    expect(element.playlist!.statusOf('next')).toBe('loading');
    expect(owner.loading).toBe(false);
    expect(owner.loadError).toBeUndefined();
    expect(status().hidden).toBe(true);
    resolvePrefetch(clip(2));
    await flush();
    expect(owner.loading).toBe(false);
  });

  it('waits for entries, animates a pending decode and restores row duration', async () => {
    const element = mount();
    expect(element.shadowRoot!.querySelector('[data-kind="waiting"]')).not.toBeNull();
    const states: Array<{loading: boolean; error?: Error}> = [];
    element.addEventListener('webaudio:loadstatechange', (event) => states.push((event as CustomEvent).detail));
    let resolve!: (value: AudioClip) => void;
    vi.spyOn(load, 'loadClipFromUrl').mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    element.entries = [{id: 'one', label: 'One', src: '/one.wav'}];
    const row = entryRows(element)[0]!;
    const pending = element.play();
    expect(element.loading).toBe(true);
    expect(states.at(-1)?.loading).toBe(true);
    expect(row.dataset.mark).toBe('loading');
    expect(row.getAttribute('aria-busy')).not.toBeNull();
    expect(row.querySelector<HTMLElement>('[part~="list-mark"]')!.hidden).toBe(false);
    await flush();
    resolve(clip(3));
    await pending;
    expect(element.loading).toBe(false);
    expect(element.loadError).toBeUndefined();
    expect(states.at(-1)?.loading).toBe(false);
    // The detail and the mark are patched onto the row: it is the same node, so the focus stays on it.
    expect(entryRows(element)[0]).toBe(row);
    expect(row.querySelector<HTMLElement>('[part~="list-detail"]')!.hidden).toBe(false);
    expect(row.querySelector<HTMLElement>('[part~="list-detail"]')!.textContent).toBe('0:03');
    element.pause();
    expect(row.querySelector<HTMLElement>('[part~="list-mark"]')!.hidden).toBe(true);
    expect(row.dataset.mark).toBeUndefined();
    element.entries = [];
    expect(element.shadowRoot!.querySelector('[data-kind="waiting"]')).not.toBeNull();
  });
});
