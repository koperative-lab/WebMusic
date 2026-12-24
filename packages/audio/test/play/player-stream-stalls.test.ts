// @vitest-environment jsdom
// An <audio-player> whose stream has run out of data, judged by what is heard.
// It is silent and its Session stands still, but it plays: it goes on by itself,
// and whatever is done with it meanwhile finds a player that plays.

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {AudioClip} from '../../src/core';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import type {AudioPlayer, AudioPlayerOptions} from '../../src/play/headless/audio-player';
import {AudioClipPlayer} from '../../src/play/headless/player';
import {createAudioClipEditor} from '../../src/view/headless';
import {ListeningContext, clipOf, songOf, type StreamStandIn} from './listening-context';

const loads = vi.hoisted(() => [] as Array<(clip: AudioClip) => void>);
vi.mock('../../src/io/load', () => {
  const load = vi.fn(() => new Promise<AudioClip>((resolve) => { loads.push(resolve); }));
  return {loadClipFromUrl: load, loadClip: load};
});

let page: ListeningContext;
let stream: StreamStandIn;
defineAudioPlayerElement();
customElements.define('stream-player', class extends AudioPlayerElement {
  protected override createPlayer(clip: AudioClip | undefined, options: AudioPlayerOptions): AudioPlayer {
    return super.createPlayer(clip, {...options, mediaAdapterFactory: () => stream = page.stream(clip ?? this.clip!)});
  }
});
/** A stream of 8 s that was heard for a second and then ran out of data, for a second as well. */
const stalled = async (prepare: (element: AudioPlayerElement) => void = () => {}) => {
  const element = document.createElement('stream-player') as AudioPlayerElement;
  element.setAttribute('engine', 'media');
  element.audioContext = page.audio;
  document.body.append(element);
  element.clip = songOf(8);
  prepare(element);
  void element.play();
  await page.pass(1.06);
  expect(page.heard()[0]).toMatchObject({clip: 8, from: 0});
  stream.dry = true;
  await page.pass(1);
  page.heard();
  await page.pass(.5);
  expect([element.waiting, element.playing, page.heard()]).toEqual([true, false, []]);
  return element;
};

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

describe('an <audio-player> whose stream has run out of data', () => {
  it('plays the next source from its start once that has loaded', async () => {
    const element = await stalled();
    void element.load(new ArrayBuffer(8));
    await page.pass(.5);
    loads[0]!(songOf(3));
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 3, from: 0, seconds: 1}]);
    expect([element.playing, element.waiting]).toEqual([true, false]);
  });

  it('leaves the next source at its start once it was paused meanwhile', async () => {
    const element = await stalled();
    void element.load(new ArrayBuffer(8));
    element.pause();
    await page.pass(.5);
    loads[0]!(songOf(3));
    await page.pass(1);
    expect([element.playing, element.waiting, element.seconds, page.heard()]).toEqual([false, false, 0, []]);
    void element.play();
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 3, from: 0, seconds: 1}]);
  });

  it('takes a seek for itself while the next source loads, which starts at zero', async () => {
    const element = await stalled();
    void element.load(new ArrayBuffer(8));
    await page.pass(.1);
    element.seek(5);
    await page.pass(.1);
    stream.dry = false;
    await page.pass(1);
    expect(page.heard()).toEqual([{clip: 8, from: 5, seconds: expect.closeTo(1, 1)}]);
    loads[0]!(songOf(3));
    await page.pass(1);
    expect(page.heard().at(-1)).toEqual({clip: 3, from: 0, seconds: 1});
  });

  it('goes on with an engine that has the samples, from where the music stopped', async () => {
    const element = await stalled(), {seconds} = element;
    element.setAttribute('engine', 'buffer');
    await page.pass(1);
    const [piece, ...more] = page.heard();
    expect([more, element.playing, element.waiting, element.player!.timingCapabilities.engine]).toEqual([[], true, false, 'buffer']);
    // Nothing is left out, and it needed no data.
    expect(piece!.from).toBeCloseTo(seconds, 1);
    expect(piece!.seconds).toBeGreaterThan(.8);
  });

  it('goes on itself when its data come before the other engine is ready, which then takes over without a break', async () => {
    const element = await stalled(), preload = AudioClipPlayer.prototype.preload;
    vi.spyOn(AudioClipPlayer.prototype, 'preload').mockImplementation(function (this: AudioClipPlayer) {
      return this.playing ? preload.call(this) : new Promise((resolve, reject) => { setTimeout(() => { void preload.call(this).then(resolve, reject); }, 1_000); });
    });
    element.setAttribute('engine', 'buffer');
    await page.pass(.3);
    stream.dry = false;
    await page.pass(.3);
    expect([element.playing, element.player!.timingCapabilities.engine]).toEqual([true, 'media']);
    await page.pass(2);
    const [piece, ...more] = page.heard();
    expect([more, element.playing, element.player!.timingCapabilities.engine]).toEqual([[], true, 'buffer']);
    expect(piece!.seconds).toBeGreaterThan(2.1);
  });

  it('is paused with its Session by an edit of a document beside it', async () => {
    const editor = createAudioClipEditor(clipOf(8)), other = document.createElement('audio-player') as AudioPlayerElement;
    other.audioContext = page.audio;
    const element = await stalled((outer) => { other.editor = editor; outer.append(other); });
    const at = element.sessionTransport!.position;
    editor.cut({startFrame: 6_000, endFrame: 8_000});
    await page.pass(.1);
    stream.dry = false;
    page.heard();
    await page.pass(1);
    expect([element.playing, element.waiting, page.heard()]).toEqual([false, false, []]);
    expect(element.sessionTransport!.position).toBeCloseTo(at, 2);
    editor.dispose();
  });
});
