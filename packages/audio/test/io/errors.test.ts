// Audio's I/O fails with typed errors, as Score's does (DEC-165): a cancelled
// or timed-out load, an input over its byte limit and decoded audio over its
// size limits, each with a stable code. The loader and the codecs are also
// entries of their own, `/io/load` and `/io/formats`.
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as io from '../../src/io';
import * as formats from '../../src/io/formats';
import * as load from '../../src/io/load';
import {
  AudioDecodeLimitError,
  AudioInputLimitError,
  AudioLoadAbortError,
  AudioLoadTimeoutError,
  clipFromAudioBuffer,
  loadClip,
  loadClipFromUrl,
} from '../../src/io';
import {serializeWav} from '../../src/io/formats';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function decoded(channels: number, frames: number) {
  return {
    sampleRate: 8000,
    numberOfChannels: channels,
    length: frames,
    getChannelData: () => new Float32Array(frames),
  };
}

describe('typed I/O failures (DEC-165)', () => {
  it('names an input over maxInputBytes', async () => {
    const failure = await loadClip(new ArrayBuffer(8), {maxInputBytes: 4}).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AudioInputLimitError);
    expect((failure as AudioInputLimitError).code).toBe('audio-input-limit');
    expect((failure as Error).message).toMatch(/maxInputBytes/);
  });

  it('names decoded audio over its size limits', async () => {
    const wav = serializeWav([new Float32Array(16)], 8000, 16);
    const frames = await loadClip(wav, {maxDecodedFrames: 2}).catch((error: unknown) => error);
    expect(frames).toBeInstanceOf(AudioDecodeLimitError);
    expect((frames as AudioDecodeLimitError).code).toBe('audio-decode-limit');
    expect(() => clipFromAudioBuffer(decoded(3, 4), {maxChannels: 2})).toThrow(AudioDecodeLimitError);
  });

  it('names a cancellation without an Error reason, and keeps an Error reason as given', async () => {
    const quiet = new AbortController();
    quiet.abort('stop');
    const failure = await loadClip(new ArrayBuffer(8), {signal: quiet.signal}).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AudioLoadAbortError);
    expect((failure as Error).name).toBe('AbortError');
    expect((failure as AudioLoadAbortError).code).toBe('audio-load-aborted');

    const reasoned = new AbortController();
    const reason = new Error('cancelled by caller');
    reasoned.abort(reason);
    await expect(loadClip(new ArrayBuffer(8), {signal: reasoned.signal})).rejects.toBe(reason);
  });

  it('names a fetch that outlasts timeoutMs, with what it interrupted', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), {once: true});
      });
    }));
    const loading = loadClipFromUrl('https://example.test/slow.wav', {timeoutMs: 25}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(25);
    const failure = await loading;
    expect(failure).toBeInstanceOf(AudioLoadTimeoutError);
    expect((failure as AudioLoadTimeoutError).timeoutMs).toBe(25);
    expect((failure as AudioLoadTimeoutError).code).toBe('audio-load-timeout');
    expect(((failure as {cause?: Error}).cause)?.message).toBe('aborted');
  });

  it('makes a clip of a decoded buffer at once, copying its samples', () => {
    const channel = new Float32Array([0.5, -0.5]);
    const clip = clipFromAudioBuffer({sampleRate: 8000, numberOfChannels: 1, length: 2, getChannelData: () => channel}, {sourceUrl: '/wav/Arabesque%20No.1.wav'});
    expect(clip.duration).toBeCloseTo(2 / 8000);
    expect(clip.sourceUrl).toBe('/wav/Arabesque%20No.1.wav');
    channel[0] = 0;
    expect(clip.channels()?.[0]?.[0]).toBe(0.5);
  });
});

describe('the loader and the codecs as entries of their own (DEC-165)', () => {
  it('holds the loader, its limits and its failures at /io/load', () => {
    for (const name of ['loadClip', 'loadClipFromUrl', 'clipFromAudioBuffer', 'detectAudioFormat', 'formatFromExtension',
      'DEFAULT_MAX_INPUT_BYTES', 'AudioLoadAbortError', 'AudioLoadTimeoutError', 'AudioInputLimitError', 'AudioDecodeLimitError']) {
      expect(name in load, name).toBe(true);
      expect((load as Record<string, unknown>)[name]).toBe((io as Record<string, unknown>)[name]);
    }
    expect('parseWav' in load).toBe(false);
  });

  it('holds decoding and the WAV codec at /io/formats', () => {
    for (const name of ['decodeAudio', 'decodeAudioChunked', 'parseWav', 'serializeWav', 'clipToWav', 'clipToBlob']) {
      expect(name in formats, name).toBe(true);
      expect((formats as Record<string, unknown>)[name]).toBe((io as Record<string, unknown>)[name]);
    }
    expect('loadClip' in formats).toBe(false);
  });
});
