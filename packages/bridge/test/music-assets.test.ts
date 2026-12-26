import {afterEach, describe, expect, it, vi} from 'vitest';
import {AudioClip} from '@webmusic/audio';
import {Score} from '@webmusic/score';
import {musicFiles, musicReference, readMusic} from '../../../test/music';
import {componentAssetDataUri, componentAssetMediaType, resolveComponentAsset} from '../src/component';

const {signal} = new AbortController();
/** The asset as an exported component carries it: only its media type says what it is. */
const embedded = (file: string) => resolveComponentAsset({id: 'x', uri: 'asset'}, signal, undefined, {asset: componentAssetDataUri(file, readMusic(file))});
afterEach(() => vi.unstubAllGlobals());
const first = (format: string) => musicFiles(format)[0]!;

describe('the assets of a component, of each format the packages read', () => {
  it.each(['midi', 'musicxml', 'mxl', 'abc'].map(first))('%s is a score', async (file) => {
    expect(await embedded(file)).toBeInstanceOf(Score);
  });

  it.each([...['mp3', 'ogg', 'opus', 'flac'].map(first), 'wav/djent-riff.wav'])('%s is a clip', async (file) => {
    const clip = await embedded(file);
    expect(clip).toBeInstanceOf(AudioClip);
    const {frames, sampleRate} = musicReference[file];
    if (frames && sampleRate) expect((clip as AudioClip).duration).toBeCloseTo(frames / sampleRate, 0);
  });

  // No decoder without a browser: that a loader is chosen is what is held here.
  it.each(['aiff', 'aac', 'm4a', 'webm'].map(first))('%s is taken for audio', async (file) => {
    expect(componentAssetMediaType(file)).toMatch(/^audio\//);
  });

  it.each(['a.abc', 'a.opus', 'a.aif', 'a.aiff', 'a.aifc', 'a.wave', 'a.weba', 'a.m4b'])('a file named %s has a loader and a media type', async (uri) => {
    expect(componentAssetMediaType(uri)).toBeDefined();
    vi.stubGlobal('fetch', async () => new Response(null, {status: 404}));
    await expect(resolveComponentAsset({id: 'x', uri}, signal, 'https://example.com/')).rejects.toThrow(/404/);
  });

  it('stops fetching a score that is no longer wanted', async () => {
    const stop = new AbortController();
    vi.stubGlobal('fetch', (_url: string, {signal: asked}: RequestInit) => new Promise((_, reject) => asked!.addEventListener('abort', () => reject(asked!.reason))));
    const loading = resolveComponentAsset({id: 'x', uri: 'a.mid'}, stop.signal, 'https://example.com/');
    stop.abort();
    await expect(Promise.race([loading, new Promise((resolve) => setTimeout(resolve, 500))])).rejects.toThrow();
  });
});
