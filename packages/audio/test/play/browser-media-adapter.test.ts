// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {browserMediaAdapterFactory} from '../../src/play/element/internal/browser-media-adapter';

afterEach(() => vi.restoreAllMocks());

/** The adapter over a real element whose playback a test tells apart: jsdom plays and seeks nothing itself. */
function adapterOver(state: {ended: boolean; seeking: boolean}) {
  const media = document.createElement('audio');
  let currentTime = 10;
  const calls: string[] = [];
  Object.defineProperties(media, {
    ended: {get: () => state.ended},
    seeking: {get: () => state.seeking},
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

  it('starts at once from any other place', () => {
    const {adapter, calls} = adapterOver({ended: false, seeking: false});
    adapter.currentTime = 4;
    void adapter.play();
    expect(calls).toEqual(['at 4', 'play']);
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
