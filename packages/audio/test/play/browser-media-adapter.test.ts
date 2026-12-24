// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {browserMediaAdapterFactory} from '../../src/play/element/internal/browser-media-adapter';

afterEach(() => vi.restoreAllMocks());

/** The adapter over a real element whose playback a test tells apart: jsdom plays and seeks nothing itself. */
function adapterOver(state: {ended: boolean; seeking: boolean; duration?: number}) {
  const media = document.createElement('audio');
  let currentTime = 10;
  const calls: string[] = [];
  Object.defineProperties(media, {
    ended: {get: () => state.ended},
    seeking: {get: () => state.seeking},
    duration: {get: () => state.duration ?? NaN},
    currentTime: {get: () => currentTime, set: (value: number) => {
      calls.push(`at ${value}`);
      currentTime = value;
      state.ended = false;
      state.seeking = true;
    }},
    play: {value: async () => { calls.push('play'); }},
    pause: {value: () => { calls.push('pause'); }},
    load: {value: () => { calls.push('load'); }},
  });
  vi.spyOn(document, 'createElement').mockReturnValueOnce(media);
  const adapter = browserMediaAdapterFactory({} as BaseAudioContext, 'https://example.test/file.mp3');
  const report = (name: string) => { state.seeking = false; media.dispatchEvent(new Event(name)); };
  return {adapter, calls, report};
}

describe('browser media adapter', () => {
  it('leaves the end of a file before it plays on, however many places it is given', async () => {
    const {adapter, calls, report} = adapterOver({ended: true, seeking: false});
    adapter.currentTime = 0;
    adapter.currentTime = 4;
    const started = adapter.play();
    await Promise.resolve();
    expect(calls).toEqual(['pause', 'at 0', 'at 4']);
    report('seeked');
    await started;
    expect(calls).toEqual(['pause', 'at 0', 'at 4', 'play']);
  });

  it('leaves it as well where the browser holds the file for longer than it is, and does not say that it has run out', async () => {
    const state = {ended: false, seeking: false, duration: 10}, {adapter, calls, report} = adapterOver(state);
    report('loadedmetadata');
    // WebKit reckons the length of a FLAC file anew when it is sought.
    state.duration = 10.7;
    adapter.currentTime = 4;
    const started = adapter.play();
    await Promise.resolve();
    expect(calls).toEqual(['pause', 'at 4']);
    report('seeked');
    await started;
    expect(calls).toEqual(['pause', 'at 4', 'play']);
  });

  it('starts at once from any other place, and from the end where it was only put there', () => {
    const {adapter, calls, report} = adapterOver({ended: false, seeking: false, duration: 10});
    report('loadedmetadata');
    for (const place of [4, 0]) { adapter.currentTime = place; void adapter.play(); }
    expect(calls).toEqual(['at 4', 'play', 'at 0', 'play']);
    // The element says itself when it has run out. This one stands at its end, and can play from anywhere.
    adapter.currentTime = 10; calls.length = 0;
    adapter.currentTime = 0; void adapter.play();
    expect(calls).toEqual(['at 0', 'play']);
  });

  it('stays silent when it is paused or released on the way', async () => {
    const paused = adapterOver({ended: true, seeking: false});
    paused.adapter.currentTime = 0;
    const started = paused.adapter.play();
    paused.adapter.pause();
    paused.report('seeked');
    await started;
    expect(paused.calls).toEqual(['pause', 'at 0', 'pause']);

    const released = adapterOver({ended: true, seeking: false});
    released.adapter.currentTime = 0;
    const pending = released.adapter.play();
    released.adapter.dispose!();
    released.report('emptied');
    await pending;
    expect(released.calls).toEqual(['pause', 'at 0', 'pause', 'load']);
  });
});
