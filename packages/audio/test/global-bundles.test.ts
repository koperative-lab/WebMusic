// @vitest-environment jsdom
// The script-tag bundles of the Audio page's "From a CDN", as built: every
// other suite imports src/, where one copy of each module serves all.
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {hasBundle, loadBundle, wrappedModules} from '../../../test/global-bundle';
import type {AudioMixerElement, AudioPlayerElement} from '../src/play/element';
import {ListeningContext} from './play/listening-context';

const bundles = ['play', 'view', 'analyze'].map((capability) => `audio/dist/${capability}/auto`);

/** A mono 16-bit WAV file of `seconds`. */
function wav(seconds: number): ArrayBuffer {
  const rate = 8_000, length = seconds * rate, view = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (at: number, value: string) => [...value].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, length * 2, true);
  for (let index = 0; index < length; index += 1) view.setInt16(44 + index * 2, 8_000 * Math.sin(index / 3), true);
  return view.buffer;
}

describe.skipIf(!bundles.every(hasBundle))('the script-tag bundles of Audio', () => {
  let page: ListeningContext;
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
    bundles.forEach(loadBundle);
  });
  beforeEach(() => {
    vi.useFakeTimers();
    page = new ListeningContext();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(wav(1), {headers: {'content-type': 'audio/wav'}})));
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const player = (id: string): AudioPlayerElement => {
    const element = document.querySelector<AudioPlayerElement>(`#${id}`)!;
    element.audioContext = page.audio;
    return element;
  };

  it.each(bundles)('%s starts every module it wraps', (name) => {
    expect(wrappedModules(name).unstarted).toEqual([]);
  });

  it('reads the wrapped modules of a bundle that has them', () => {
    expect(wrappedModules('audio/dist/play/auto').count).toBeGreaterThan(50);
  });

  it('plays an <audio-player> and a desk', async () => {
    document.body.innerHTML = '<audio-player id="alone" src="/one.wav"></audio-player><audio-mixer><audio-player id="track" src="/one.wav" track="a"></audio-player></audio-mixer>';
    document.querySelector<AudioMixerElement>('audio-mixer')!.audioContext = page.audio;
    const alone = player('alone');
    void alone.play();
    await page.pass(.5);
    expect(alone.playing).toBe(true);
    expect(page.heard()).toEqual([{clip: 1, from: 0, seconds: expect.closeTo(.5, 1) as number}]);
    alone.pause();
    await page.pass(.1);
    page.heard();
    void document.querySelector<AudioPlayerElement>('#track')!.play();
    await page.pass(.5);
    expect(page.heard()).toEqual([{clip: 1, from: 0, seconds: expect.closeTo(.5, 1) as number}]);
  });

  it('binds an analysis of one bundle to a player of another, nested or by `input`', async () => {
    document.body.innerHTML = '<audio-player id="p" src="/one.wav"><audio-level id="nested"></audio-level></audio-player><audio-level id="named" input="#p"></audio-level>';
    void player('p').play();
    await page.pass(.2);
    expect(['nested', 'named'].map((id) => document.getElementById(id)!.dataset.playerState)).toEqual(['ready', 'ready']);
  });
});
