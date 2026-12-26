// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {defineAudioClipElement, type AudioClipElement} from '../../src/view/element/audio-clip';
import {defineAudioViewElement, type AudioViewElement} from '../../src/view/element/audio-view';

defineAudioViewElement();
defineAudioClipElement();

/** `test/music.ts` finds the files by an address, which a test with a page does not have. */
const readMusic = (file: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../../test/music', file)));

/** The decoder of a browser that knows the codec: it gives a buffer as long as the file. */
class OfflineAudioContextWithAac {
  constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {}
  async decodeAudioData(bytes: ArrayBuffer): Promise<AudioBuffer> {
    if (new TextDecoder('latin1').decode(bytes.slice(4, 8)) !== 'ftyp') throw new DOMException('Unable to decode audio data', 'EncodingError');
    const samples = Float32Array.from({length: 4800}, (_, index) => Math.sin(index / 9) / 2);
    return {length: 4800, sampleRate: 48_000, numberOfChannels: 1, duration: .1, getChannelData: () => samples} as unknown as AudioBuffer;
  }
}

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

/** Whichever comes first: the clip that is drawn, or what the view says went wrong. */
function outcome(view: AudioViewElement | AudioClipElement, src: string): Promise<number | string> {
  return new Promise((resolve) => {
    view.addEventListener('webaudio:error', (event) => resolve(String((event as CustomEvent).detail.error.message)));
    view.setAttribute('src', src);
    document.body.append(view);
    void vi.waitFor(() => {
      const clip = 'resolvedClip' in view ? view.resolvedClip : (view as unknown as {sourceClip?: {duration: number}}).sourceClip;
      if (!clip) throw new Error('not yet');
      resolve(clip.duration);
    }, 5000).catch(() => resolve('nothing happened'));
  });
}

describe('a view reads what the browser decodes, as a player does', () => {
  it.each(['audio-view', 'audio-clip'] as const)('<%s src> of an M4A file, which has no optional decoder', async (tag) => {
    vi.stubGlobal('OfflineAudioContext', OfflineAudioContextWithAac);
    vi.stubGlobal('fetch', async () => new Response(readMusic('m4a/djent-riff.m4a')));
    expect(await outcome(document.createElement(tag) as AudioViewElement, '/djent-riff.m4a')).toBeCloseTo(.1);
  });

  // At 48 kHz an hour of speech at 8 kHz has six times its samples, beyond what the loader takes, and one at 96 kHz has lost its top.
  it.each([
    ['mp3/encinitas-mtumba.mp3', 11_025], ['mp3/fupi-glitch-stairs.mp3', 32_000], ['mp3/librivox-boars-head-carol.mp3', 22_050],
    ['flac/home-resting-state-24.flac', 96_000], ['flac/moore-harp-that-once-through-taras-halls.flac', 44_100], ['ogg/tozan-jaoan.ogg', 16_000],
    ['opus/verdi-celeste-aida-caruso.opus', 48_000], ['m4a/djent-riff.m4a', 48_000],
  ])('%s keeps its rate of %i Hz', async (file, rate) => {
    vi.stubGlobal('OfflineAudioContext', class {
      constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {}
      async decodeAudioData(): Promise<AudioBuffer> {
        return {length: 100, sampleRate: this.sampleRate, numberOfChannels: 1, getChannelData: () => new Float32Array(100)} as unknown as AudioBuffer;
      }
    });
    vi.stubGlobal('fetch', async () => new Response(readMusic(file)));
    expect(await outcome(document.createElement('audio-view') as AudioViewElement, `/${file}`)).toBe(100 / rate);
  });

  it('decodes at 48 kHz where the browser has no context of the rate of the file', async () => {
    vi.stubGlobal('OfflineAudioContext', class {
      constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {
        if (sampleRate > 48_000) throw new DOMException('The sample rate is out of range', 'NotSupportedError');
      }
      async decodeAudioData(): Promise<AudioBuffer> {
        return {length: 100, sampleRate: this.sampleRate, numberOfChannels: 1, getChannelData: () => new Float32Array(100)} as unknown as AudioBuffer;
      }
    });
    vi.stubGlobal('fetch', async () => new Response(readMusic('flac/home-resting-state-24.flac')));
    expect(await outcome(document.createElement('audio-clip') as AudioClipElement, '/home.flac')).toBe(100 / 48_000);
  });

  it.each(['audio-view', 'audio-clip'] as const)('<%s src> where there is no Web Audio uses the optional decoders', async (tag) => {
    vi.stubGlobal('OfflineAudioContext', undefined);
    vi.stubGlobal('fetch', async () => new Response(readMusic('ogg/zanahary-cloud-rap-beat.ogg')));
    expect(await outcome(document.createElement(tag) as AudioViewElement, '/zanahary-cloud-rap-beat.ogg')).toBeCloseTo(11.616, 1);
  });

  it.each(['audio-view', 'audio-clip'] as const)('<%s src> tells a file that does not load, and draws the next one', async (tag) => {
    vi.stubGlobal('OfflineAudioContext', undefined);
    vi.stubGlobal('fetch', async (url: string) => url === '/gone' ? new Response(null, {status: 404}) : new Response(readMusic('ogg/zanahary-cloud-rap-beat.ogg')));
    const view = document.createElement(tag) as AudioViewElement;
    expect(await outcome(view, '/gone')).toMatch(/404/);
    expect((view.shadowRoot ?? view).textContent).toMatch(/404/);
    expect(await outcome(view, '/zanahary-cloud-rap-beat.ogg')).toBeCloseTo(11.616, 1);
    expect((view.shadowRoot ?? view).textContent).not.toMatch(/404/);
  });
});
