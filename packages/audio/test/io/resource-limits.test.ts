import {afterEach, describe, expect, it, vi} from 'vitest';
import {loadClip, loadClipFromUrl} from '../../src/io/load';
import {serializeWav} from '../../src/io/wav';
import {createDecoderWorker} from '../../src/io/worker-client';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('audio loading resource limits', () => {
  it('rejects oversized buffers and blobs before decode', async () => {
    await expect(loadClip(new ArrayBuffer(8), {maxInputBytes: 4})).rejects.toThrow(/maxInputBytes/);
    await expect(loadClip(new Blob([new Uint8Array(8)]), {maxInputBytes: 4})).rejects.toThrow(/maxInputBytes/);
  });

  it('rejects decoded audio above maxDecodedFrames', async () => {
    const wav = serializeWav([new Float32Array([0, 0.25, -0.25])], 8_000, 16);
    await expect(loadClip(wav, {maxDecodedFrames: 2})).rejects.toThrow(/maxDecodedFrames/);
  });

  it('bounds total decoded bytes and channel count as well as per-channel frames', async () => {
    const stereo = serializeWav(
      [new Float32Array([0, 0.25, -0.25]), new Float32Array([0, -0.25, 0.25])],
      8_000,
      16,
    );
    await expect(loadClip(stereo, {maxDecodedBytes: 20})).rejects.toThrow(/maxDecodedBytes/);

    const decoded = {
      sampleRate: 8_000,
      numberOfChannels: 3,
      length: 1,
      getChannelData: () => new Float32Array(1),
    } as unknown as AudioBuffer;
    await expect(loadClip(decoded, {maxChannels: 2})).rejects.toThrow(/maxChannels/);
  });

  it('refuses a WAV or AIFF file over a limit before it takes the memory for its samples', async () => {
    const text = (value: string) => Array.from(value, (letter) => letter.charCodeAt(0));
    const wav = (format: number, bits: number, blockAlign: number) => {
      const bytes = new Uint8Array(serializeWav([new Float32Array(50_000)], 8_000)), view = new DataView(bytes.buffer);
      view.setUint16(20, format, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, bits, true);
      return bytes;
    };
    const aiff = new Uint8Array(100_054);
    aiff.set([...text('FORM'), 0, 1, 0x86, 0xce, ...text('AIFFCOMM'), 0, 0, 0, 18, 0, 1, 0, 0, 0xc3, 0x50, 0, 16, 0x40, 0x0b, 0xfa, 0, 0, 0, 0, 0, 0, 0, ...text('SSND'), 0, 1, 0x86, 0xa8]);
    const files = [wav(1, 16, 2), wav(1, 8, 1), wav(0x11, 4, 256), wav(2, 4, 256), aiff], NativeFloat32Array = Float32Array;
    let largest = 0;
    // Not only that it is refused: that it was refused first.
    vi.stubGlobal('Float32Array', class extends NativeFloat32Array {
      constructor(...given: [number]) {
        super(...given);
        largest = Math.max(largest, this.length);
      }
    });
    const refused = {maxDecodedFrames: 1000};
    const context = {decodeAudioData: vi.fn()} as unknown as BaseAudioContext;
    for (const bytes of files) {
      await expect(loadClip(bytes.buffer, {...refused, context})).rejects.toMatchObject({code: 'audio-decode-limit'});
      await expect(createDecoderWorker(undefined, refused).decode(bytes)).rejects.toMatchObject({code: 'audio-decode-limit'});
    }
    expect(largest).toBe(0);
    expect(context.decodeAudioData).not.toHaveBeenCalled();
  });

  it('rejects an oversized Content-Length without buffering the body', async () => {
    const response = new Response(new Uint8Array(8), {headers: {'content-length': '8'}});
    vi.stubGlobal('fetch', vi.fn(async () => response));

    await expect(loadClipFromUrl('https://example.test/large.wav', {maxInputBytes: 4})).rejects.toThrow(
      /maxInputBytes/,
    );
  });

  it('cancels the response body on HTTP and declared-size preflight failures', async () => {
    const cancelled: unknown[] = [];
    const body = () =>
      new ReadableStream<Uint8Array>({
        cancel(reason) {
          cancelled.push(reason);
        },
      });
    const responses = [
      {
        ok: false,
        status: 503,
        statusText: 'Unavailable',
        headers: new Headers(),
        body: body(),
      },
      {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({'content-length': '8'}),
        body: body(),
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => responses.shift() as Response),
    );

    await expect(loadClipFromUrl('https://example.test/failed.wav')).rejects.toThrow(/503/);
    await expect(loadClipFromUrl('https://example.test/large.wav', {maxInputBytes: 4})).rejects.toThrow(
      /maxInputBytes/,
    );
    expect(cancelled).toHaveLength(2);
  });

  it('enforces maxInputBytes while streaming when Content-Length is absent', async () => {
    const response = new Response(new Uint8Array(8));
    vi.stubGlobal('fetch', vi.fn(async () => response));

    await expect(loadClipFromUrl('https://example.test/large.wav', {maxInputBytes: 4})).rejects.toThrow(
      /maxInputBytes/,
    );
  });

  it('forwards cancellation to fetch', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), {once: true});
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    const loading = loadClipFromUrl('https://example.test/pending.wav', {signal: controller.signal});
    controller.abort(new Error('cancelled by caller'));

    await expect(loading).rejects.toThrow('cancelled by caller');
    expect((fetchMock.mock.calls[0]![1] as RequestInit).signal).not.toBe(controller.signal);
  });

  it('aborts a fetch that exceeds timeoutMs', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        const signal = init?.signal as AbortSignal;
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), {once: true});
        });
      }),
    );

    const loading = loadClipFromUrl('https://example.test/slow.wav', {timeoutMs: 25});
    const assertion = expect(loading).rejects.toThrow(/Timed out.*25ms/);
    await vi.advanceTimersByTimeAsync(25);
    await assertion;
  });

  it('times out a body-less response whose arrayBuffer promise ignores cancellation', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers(),
        body: null,
        arrayBuffer: () => new Promise<ArrayBuffer>(() => {}),
      })),
    );

    const loading = loadClipFromUrl('https://example.test/stuck.wav', {
      timeoutMs: 25,
    });
    const assertion = expect(loading).rejects.toThrow(/Timed out.*25ms/);
    await vi.advanceTimersByTimeAsync(25);
    await assertion;
  });

  it('rejects timer-overflow values before starting a request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(
      loadClipFromUrl('https://example.test/audio.wav', {
        timeoutMs: 2_147_483_648,
      }),
    ).rejects.toThrow(/2147483647/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('validates duck-typed AudioBuffer dimensions before allocating or copying', async () => {
    const getChannelData = vi.fn(() => new Float32Array(1));
    const tooManyChannels = {
      sampleRate: 8_000,
      numberOfChannels: 1_000_000_000,
      length: 1,
      getChannelData,
    } as unknown as AudioBuffer;
    await expect(loadClip(tooManyChannels, {maxChannels: 2})).rejects.toThrow(/maxChannels/);
    expect(getChannelData).not.toHaveBeenCalled();

    const dishonestLength = {
      sampleRate: 8_000,
      numberOfChannels: 1,
      length: 1,
      getChannelData: () => new Float32Array(10),
    } as unknown as AudioBuffer;
    await expect(loadClip(dishonestLength, {maxDecodedFrames: 4})).rejects.toThrow(/buffer\.length/);
  });
});
