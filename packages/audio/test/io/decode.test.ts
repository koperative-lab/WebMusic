import {describe, expect, it, vi} from 'vitest';
import {clipToWav, decodeAudio, decodeAudioChunked, detectAudioFormat, loadClip, parseAiff, parseWav, serializeWav} from '../../src/io';
import {createAudioClip} from '../../src/core';
import {wholeOggPages} from '../../src/io/ogg';

const text = (value: string): number[] => Array.from(value, (letter) => letter.charCodeAt(0));
const be16 = (value: number): number[] => [value >> 8 & 255, value & 255];
const be32 = (value: number): number[] => [...be16(value >>> 16), ...be16(value & 65535)];
const le16 = (value: number): number[] => be16(value).reverse();
const le32 = (value: number): number[] => be32(value).reverse();
const buffer = (...parts: number[][]): ArrayBuffer => new Uint8Array(parts.flat()).buffer;
const base64 = (value: string): Uint8Array => Uint8Array.from(atob(value), (letter) => letter.charCodeAt(0));
/** An ID3v2 tag of 200 bytes, two of its seven-bit size bytes in use, with zeros behind it. */
const id3 = (padding = 0): number[] => [...text('ID3'), 4, 0, 0, 0, 0, 1, 72, ...Array(200).fill(65), ...Array(padding).fill(0)];
const adts = (length: number): number[] => [0xff, 0xf1, 0x4c, 0x80 | length >> 11, length >> 3 & 255, (length & 7) << 5 | 31, 0xfc, ...Array(length - 7).fill(0x21)];

/** Four frames of a mono MP3 of 8 kHz, and 32 samples of 16 bits as FLAC in Ogg. */
const MONO_MP3 = '/+MYxAAK+I7FuUMAAqoFKLbQHd3d3P4iIifu7u//1wMDA3NQQOIg+D78EHXf4Y4DfpDHLv5zp93SJoc4WcQ3/GVEJRyhC3+D/+MYxA8QmUKQAZRQAG8H6ge5ABlxEnAPiY' +
  'DmR1gd6mHvgGgCQCorCKC6//IR6KpEPh8ab//5CgNCUJA1/4lOg1UCBgAACQAM/+MYxAcOoJZOUZYAAAAw/1f9f4CwXgNmtNgMNQNIBgcwMwl7QMFoNYGBEOwGSq/QGAUF' +
  'T92/7e3//2///////oX//995qMzU/+MYxAcOoSqgAZk4AK41///M6+URiEOul8RNf+K2H0Oih82RoZILM//Rjz3YBwLQoRGw//mfzh0owVK/+wKoYPUA7h/5SlLx';
const OGG_FLAC = 'T2dnUwACAAAAAAAAAAAAAAAAAAAAAFtXWmkBM39GTEFDAQAAAWZMYUMAAAAiACAAIAAAAAAAVQH0APAAAAAAAAAAAAAAAAAAAAAAAAAAAE9nZ1MAAAAAAAAAAAAAAAAAAA' +
  'EAAACDu4iSASeEAAAjBgAAAGZmbXBlZwEAAAARAAAAZW5jb2Rlcj1MYXZjIGZsYWNPZ2dTAAQgAAAAAAAAAAAAAAACAAAALllIaQFK//hkCAAfvgKAAH//QADAAE4hsd8A' +
  'Af//gAB//0AAwABOIbHfAAH//4AAf/9AAMAATiGx3wAB//+AAH//QADAAE4hsd8AAf//B2A=';
/** The same samples as a plain FLAC file. */
const FLAC = 'ZkxhQwAAACIQABAAAABJAABJAfQA8AAAACBHUkrIPoUKtne8jij6DqgihAAAKCAAAAByZWZlcmVuY2UgbGliRkxBQyAxLjUuMCAyMDI1MDIxMQAAAAD/+GQIAB++EBOH//H/+4gAD//8' +
  'XEIuIIF4f/8f/7iAAP//xcQi4ggXh//x//uIAA///FxCLiCBeH//H/+4gAD//8XEIuIIFN/7';
const FLAC_SAMPLES = Array(4).fill([-32768, 32767, 16384, -16384, 20001, -20001, 1, -1]).flat() as number[];
/** A tenth of a second of 5.1 Opus with a tone in its second channel, the right one. */
const SURROUND_OPUS = 'T2dnUwACAAAAAAAAAAAAAAAAAAAAAEhkT7EBG09wdXNIZWFkAQY4AYC7AAAAAAEEAgAEAQIDBU9nZ1MAAAAAAAAAAAAAAAAAAAEAAABJlb5UAS5PcHVzVGFncwYAAABmZm' +
  '1wZWcBAAAAFAAAAGVuY29kZXI9TGF2YyBsaWJvcHVzT2dnUwAE+BMAAAAAAAAAAAAAAgAAAJqN5DgCWlmfAxR7t/8oWgHzyjJnUvS5AhELuTk0Cl6AW/u20ICmQAred6V5' +
  '+LN7KkAAYTLpkYdA4DYonUtcx5Ks3fyBQAqfAwL//v/+//4YDgL8fkWcxGKS9u73bZHAewOfAxRhvKsV1vcgIcvjNZbeQJD19prSCmHkqylWjDAMv+ryX6wUWTbsVmCqYe' +
  'pT91LmwMDQ+kRqkYNpsyn5YiKfAwL//v/+//4YDQKeLMOM2AvXBba9ENJ7Aw==';

/** An Ogg file with its pages changed and their checksums made right again. */
function oggPages(file: Uint8Array, change: (page: Uint8Array, index: number) => void): Uint8Array {
  const bytes = file.slice();
  for (let at = 0, index = 0; at < bytes.length; index++) {
    const segments = bytes[at + 26], end = bytes.subarray(at + 27, at + 27 + segments).reduce((sum, size) => sum + size, at + 27 + segments);
    const page = bytes.subarray(at, end);
    change(page, index);
    page.fill(0, 22, 26);
    let sum = 0;
    for (const byte of page) {
      sum ^= byte << 24;
      for (let bit = 0; bit < 8; bit++) sum = sum << 1 ^ (sum < 0 ? 0x04c11db7 : 0);
    }
    page.set(le32(sum), 22);
    at = end;
  }
  return bytes;
}

describe('the format behind an ID3 tag', () => {
  it('is that of the stream, not MP3', () => {
    expect(detectAudioFormat(buffer(id3(), text('fLaC'), [0, 0, 0, 34]))).toBe('flac');
    expect(detectAudioFormat(buffer(id3(12), text('fLaC'), [0, 0, 0, 34]))).toBe('flac');
    expect(detectAudioFormat(buffer(id3(), id3(), adts(20), adts(30), adts(20)))).toBe('aac');
    expect(detectAudioFormat(buffer(id3(), [...base64(MONO_MP3)]))).toBe('mp3');
    expect(detectAudioFormat(buffer(id3()))).toBe('mp3');
  });

  it('gives a browser the stream alone', async () => {
    const decodeAudioData = vi.fn(async (_data: ArrayBuffer) => ({sampleRate: 8000, numberOfChannels: 1, length: 1, getChannelData: () => new Float32Array(1)}));
    await decodeAudio(buffer(id3(), text('fLaC'), [0, 0, 0, 34]), {context: {decodeAudioData} as unknown as BaseAudioContext});
    expect([...new Uint8Array(decodeAudioData.mock.calls[0][0])]).toEqual([...text('fLaC'), 0, 0, 0, 34]);
    // Safari refuses an MP3 whose tag is followed by zeros.
    const mp3 = [...base64(MONO_MP3)];
    await decodeAudio(buffer(id3(626), mp3), {context: {decodeAudioData} as unknown as BaseAudioContext});
    expect([...new Uint8Array(decodeAudioData.mock.calls[1][0])]).toEqual(mp3);
    // Safari plays the damaged pages of an Ogg file: here the last of three is one.
    const ogg = base64(OGG_FLAC), whole = [...ogg], last = whole.length - 80;
    ogg[last]++;
    await decodeAudio(ogg, {context: {decodeAudioData} as unknown as BaseAudioContext});
    expect(whole.slice(0, whole.lastIndexOf(0x4f, last))).toEqual([...new Uint8Array(decodeAudioData.mock.calls[2][0])]);
  });
});

describe('an ID3 tag that misleads', () => {
  const context = () => {
    const decodeAudioData = vi.fn(async (_data: ArrayBuffer) => ({sampleRate: 8000, numberOfChannels: 1, length: 1, getChannelData: () => new Float32Array(1)}));
    return {given: () => [...new Uint8Array(decodeAudioData.mock.calls[0][0])], options: {context: {decodeAudioData} as unknown as BaseAudioContext}};
  };

  it('does not take the zeros an M4A file begins with for its padding', async () => {
    const m4a = [0, 0, 0, 24, ...text('ftypM4A '), 0, 0, 2, 0, ...text('isomiso2')];
    for (const padding of [0, 1, 50]) {
      expect(detectAudioFormat(buffer(id3(padding), m4a))).toBe('m4a');
      const {given, options} = context();
      await decodeAudio(buffer(id3(padding), m4a), options);
      expect(given()).toEqual(m4a);
    }
  });

  it('with a length beyond the file hides no frames', async () => {
    const mp3 = [...base64(MONO_MP3)], tag = id3();
    tag[6] = 5;
    expect((await decodeAudio(buffer(tag, mp3))).channelData[0]).toEqual((await decodeAudio(buffer(mp3))).channelData[0]);
    const {given, options} = context();
    await decodeAudio(buffer(tag, mp3), options);
    expect(given()).toEqual(mp3);
  });

  it('is still that of an MP3 when only the beginning of the file is at hand', () => {
    for (const length of [4, 10, 100]) expect(detectAudioFormat(buffer(id3().slice(0, length)))).toBe('mp3');
  });
});

describe('an MP3 of one or two frames', () => {
  it.each([['an ID3v1 tag', [...text('TAG'), ...Array(125).fill(32)]], ['an APE tag', [...text('APETAGEX'), ...Array(24).fill(0)]]])('is one with %s behind it too', async (_name, tag) => {
    const mp3 = [...base64(MONO_MP3)], frame = mp3.length / 4;
    for (const frames of [1, 2]) expect(detectAudioFormat(buffer(mp3.slice(0, frame * frames), tag))).toBe('mp3');
    const {channelData} = await decodeAudio(buffer(mp3.slice(0, frame * 2), tag));
    expect(channelData[0].length).toBeGreaterThan(0);
  });
});

describe('a wrong guess', () => {
  it('needs more than two bytes to call something MP3 or AAC', () => {
    const utf16 = new Uint8Array(400);
    for (let i = 0; i < 200; i++) utf16.set(i ? [65 + i % 26, 0] : [0xff, 0xfe], i * 2);
    expect(detectAudioFormat(utf16.buffer)).toBeUndefined();
    expect(detectAudioFormat(buffer(text('RIFF'), le32(100), text('WEBPVP8 ')))).toBeUndefined();
  });

  it('finds the frames of a recording that begins inside one', () => {
    expect(detectAudioFormat(base64(MONO_MP3).slice(20).buffer)).toBe('mp3');
    expect(detectAudioFormat(buffer([1, 2, 3], adts(20), adts(30), adts(20)))).toBe('aac');
  });

  it('lets no MP3 decoder make noise of other bytes', async () => {
    const noise = Uint8Array.from({length: 40_000}, (_, i) => Math.imul(i + 1, 2654435761) >>> 24);
    await expect(decodeAudio(noise, {format: 'mp3'})).rejects.toThrow('no MPEG audio frames');
    await expect(decodeAudio(buffer(id3()))).rejects.toThrow('no MPEG audio frames');
  });

  it('does not matter when the bytes say what they are', async () => {
    const wav = serializeWav([new Float32Array([.5, -.5])], 8000);
    expect([...(await decodeAudio(wav, {format: 'mp3'})).channelData[0]]).toEqual([.5, -.5]);
    expect([...(await loadClip(new File([wav], 'song.flac'))).channels()![0]]).toEqual([.5, -.5]);
  });
});

describe('what a file is refused with', () => {
  it('says that it is empty or unknown', async () => {
    await expect(decodeAudio(new ArrayBuffer(0))).rejects.toThrow('The audio file is empty');
    await expect(decodeAudio(buffer(text('<!doctype html><title>Not found</title>')))).rejects.toThrow('no audio format known here');
  });

  it('says that the context refused it, and keeps the reason', async () => {
    const reason = new Error('Unable to decode audio data');
    const context = {decodeAudioData: async () => {throw reason;}} as unknown as BaseAudioContext;
    const refused = decodeAudio(buffer(adts(20), adts(30), adts(20)), {context});
    await expect(refused).rejects.toThrow(/^The context's decodeAudioData refused the file\. No decoder available for format "aac"/);
    await expect(refused).rejects.toHaveProperty('cause', reason);
  });
});

describe('the optional decoders', () => {
  it('give a mono MP3 one channel', async () => {
    const {sampleRate, channelData} = await decodeAudio(base64(MONO_MP3));
    expect([sampleRate, channelData.length]).toEqual([8000, 1]);
  });

  it('read FLAC in Ogg, and FLAC on the scale of WAV', async () => {
    const {channelData} = await decodeAudio(base64(OGG_FLAC));
    expect([...channelData[0]].map((sample) => sample * 0x8000)).toEqual(FLAC_SAMPLES);
  });

  it('put the channels of Opus in the order of WAV and end where the file says', async () => {
    const {channelData} = await decodeAudio(base64(SURROUND_OPUS));
    expect(channelData.map((channel) => channel.length)).toEqual(Array(6).fill(4800));
    const levels = channelData.map((channel) => Math.max(...channel.map(Math.abs)));
    expect(levels.indexOf(Math.max(...levels))).toBe(1);
  });

  it('keep the last block of a FLAC file that has a tag behind it', async () => {
    const plain = base64(FLAC), {channelData} = await decodeAudio(plain);
    expect([...channelData[0]].map((sample) => sample * 0x8000)).toEqual(FLAC_SAMPLES);
    const v1 = [...text('TAG'), ...Array(125).fill(32)];
    const ape = (flags: number): number[] => [...text('APETAGEX'), ...le32(2000), ...le32(48), ...le32(1), ...le32(flags), ...Array(8).fill(0)];
    const item = [...le32(5), ...le32(0), ...text('AB\0hello')].slice(0, 16);
    for (const tags of [v1, [...ape(0xa0000000), ...item, ...ape(0x80000000)], [...item, ...ape(0)], [...ape(0xa0000000), ...item, ...ape(0x80000000), ...v1]]) {
      expect((await decodeAudio(buffer([...plain], tags))).channelData[0]).toEqual(channelData[0]);
    }
  });

  it('play Opus at the level its header asks for', async () => {
    const plain = (await decodeAudio(base64(SURROUND_OPUS))).channelData[1];
    // The output gain, in 1/256 dB, stands at the 16th byte of the packet.
    const quiet = oggPages(base64(SURROUND_OPUS), (page, index) => { if (!index) page.set(le16(-6 * 256), 27 + page[26] + 16); });
    const {channelData} = await decodeAudio(quiet);
    expect(Math.max(...channelData[1])).toBeCloseTo(Math.max(...plain) * 10 ** (-6 / 20), 6);
  });

  it('decode each of the recordings that follow each other in an Ogg file', async () => {
    // As a recorded radio stream has them: every song is a stream of its own, with its own number and headers.
    const song = (file: Uint8Array, serial: number) => [...oggPages(file, (page) => page.set(le32(serial), 14))];
    for (const file of [base64(SURROUND_OPUS), base64(OGG_FLAC)]) {
      const {channelData} = await decodeAudio(file), twice = await decodeAudio(buffer(song(file, 1), song(file, 2)));
      expect(twice.channelData.map((channel) => channel.length)).toEqual(channelData.map((channel) => channel.length * 2));
      twice.channelData.forEach((channel, i) => {
        expect(channel.subarray(0, channelData[i].length)).toEqual(channelData[i]);
        expect(channel.subarray(channelData[i].length)).toEqual(channelData[i]);
      });
    }
    // One that is cut before its sound takes nothing from the others.
    const {channelData} = await decodeAudio(buffer(song(base64(SURROUND_OPUS), 1), song(base64(SURROUND_OPUS), 2).slice(0, 60)));
    expect(channelData[0]).toHaveLength(4800);
  });

  it('refuse an Ogg file without a whole page', async () => {
    await expect(decodeAudio(base64(SURROUND_OPUS).subarray(0, 60))).rejects.toThrow('found no audio in the file');
    await expect(decodeAudio(buffer(text('OggS'), [0]))).rejects.toThrow('found no audio in the file');
  });

  it('keep every whole page of a damaged Ogg file, and give up on one made of beginnings of pages', () => {
    const file = base64(SURROUND_OPUS), second = [...file.keys()].filter((at) => at && String.fromCharCode(...file.subarray(at, at + 4)) === 'OggS')[0];
    const starts = (count: number, version = 0) => Array(count).fill([...text('OggS'), version, ...Array(22).fill(255)]).flat() as number[];
    const whole = (...parts: number[][]) => [...wholeOggPages(new Uint8Array(buffer(...parts)))];
    const damaged = [...file];
    damaged[second - 1] ^= 1;
    expect(whole(damaged)).toEqual([...file.subarray(second)]);
    expect(whole(starts(5), [...file], starts(5), [...file])).toEqual([...file, ...file]);
    // Another version of the format is none that a decoder knows.
    expect(whole(starts(5000, 1), [...file])).toEqual([...file]);
    // Each of these claims 64 KB. Read all of them, and 10 MB would take minutes.
    expect(whole(starts(5000), [...file])).toEqual([]);
  });
});

describe('decodeAudioChunked', () => {
  const wav = clipToWav(createAudioClip({sampleRate: 8, channelData: [new Float32Array(20)]}));
  const sizes = async (chunkFrames?: number) => {
    const out: number[] = [];
    for await (const {channelData} of decodeAudioChunked(wav, {chunkFrames})) out.push(channelData[0].length);
    return out;
  };

  it('gives chunks of a second or of the frames asked for', async () => {
    expect(await sizes()).toEqual([8, 8, 4]);
    expect(await sizes(15)).toEqual([15, 5]);
  });

  it.each([NaN, 0, -1, 1.5, Infinity])('refuses chunks of %s frames before it decodes', async (chunkFrames) => {
    await expect(sizes(chunkFrames)).rejects.toThrow(RangeError);
    await expect(decodeAudioChunked(new Uint8Array(0), {chunkFrames}).next()).rejects.toThrow('chunkFrames must be a positive integer');
  });
});

describe('codecs of WAV', () => {
  const wav = (format: number, channels: number, bits: number, blockAlign: number, data: number[], extra: number[] = [], id = 'RIFF'): ArrayBuffer => buffer(
    text(id), le32(0), text('WAVEfmt '), le32(16 + extra.length), le16(format), le16(channels), le32(8000), le32(8000), le16(blockAlign), le16(bits), extra,
    text('data'), le32(data.length), data);
  const samples = (data: ArrayBuffer): number[][] => parseWav(data).channelData.map((channel) => [...channel].map((sample) => sample * 0x8000));

  it('reads A-law and mu-law', () => {
    expect(samples(wav(6, 1, 8, 1, [0x55, 0xd5, 0x2a, 0xaa, 0x45]))).toEqual([[-8, 8, -32256, 32256, -264]]);
    expect(samples(wav(7, 1, 8, 1, [0xff, 0x7f, 0x80, 0x00, 0xef]))).toEqual([[0, -0, 32124, -32124, 132]]);
  });

  it('reads IMA ADPCM, the channels in groups of four bytes', () => {
    const left = [...le16(100), 0, 0], right = [...le16(-100), 10, 0];
    // The left codes 7, 0, 15, 0 meet the steps 7, 16, 14 and 31: +(0+1+3+7), +2, -(1+3+7+14), +3.
    const [first, second] = samples(wav(0x11, 2, 4, 16, [...left, ...right, 0x07, 0x0f, 0, 0, 0, 0, 0, 0], le16(0)));
    expect(first.slice(0, 5)).toEqual([100, 111, 113, 88, 91]);
    expect(second.slice(0, 3)).toEqual([-100, -98, -96]);
    expect([first.length, second.length]).toEqual([9, 9]);
  });

  it('reads Microsoft ADPCM with the predictors of the file', () => {
    const coefficients = [...le16(32), ...le16(4), ...le16(2), ...le16(256), ...le16(0), ...le16(512), ...le16(-256)];
    const block = [1, ...le16(16), ...le16(200), ...le16(100), 0x1f, 0x00];
    // The second predictor goes on in a straight line: 200 + 100 + 16, then from there with -1 step.
    expect(samples(wav(2, 1, 4, 9, block, coefficients))).toEqual([[100, 200, 316, 416, 516, 616]]);
  });

  it('reads 20 bits, 64-bit float and the form for large files', () => {
    expect(samples(wav(1, 1, 20, 3, [0, 0, 0x40, 0, 0, 0xc0]))).toEqual([[16384, -16384]]);
    expect(samples(wav(3, 1, 64, 8, [...new Uint8Array(new Float64Array([.25, -1]).buffer)]))).toEqual([[8192, -32768]]);
    expect(samples(wav(1, 1, 16, 2, le16(16384), [], 'RF64'))).toEqual([[16384]]);
    expect(detectAudioFormat(wav(1, 1, 16, 2, [], [], 'RF64'))).toBe('wav');
  });

  it('ends the sound of a large file where its ds64 chunk says', () => {
    const ds64 = [...text('ds64'), ...le32(28), ...le32(0), ...le32(0), ...le32(4), ...le32(0), ...le32(2), ...le32(0), ...le32(0)];
    const large = (id: string, ...rest: number[][]) => buffer(text(id), le32(-1), text('WAVE'), ds64, text('fmt '), le32(16), le16(1), le16(1), le32(8000), le32(16000), le16(2), le16(16), text('data'), le32(-1), ...rest);
    const markers = [...text('LIST'), ...le32(4), ...text('adtl')];
    for (const id of ['RF64', 'BW64']) expect(samples(large(id, le16(16384), le16(-16384), markers))).toEqual([[16384, -16384]]);
    expect(samples(large('RF64', le16(16384)))).toEqual([[16384]]);
  });

  it('reads a recording whose sizes were never written, and leaves an empty one empty', () => {
    const file = (riff: number, ...rest: number[][]) => buffer(text('RIFF'), le32(riff), text('WAVEfmt '), le32(16), le16(1), le16(1), le32(8000), le32(16000), le16(2), le16(16), text('data'), le32(0), ...rest);
    for (const riff of [0, 36]) expect(samples(file(riff, le16(16384), le16(-16384)))).toEqual([[16384, -16384]]);
    expect(samples(file(36))).toEqual([[]]);
    expect(samples(file(48, [...text('LIST'), ...le32(4), ...text('INFO')]))).toEqual([[]]);
  });

  it('takes a float that is no number as silence', () => {
    const odd = [NaN, Infinity, -Infinity, .5];
    expect(samples(wav(3, 1, 32, 4, [...new Uint8Array(new Float32Array(odd).buffer)]))).toEqual([[0, 0, 0, 16384]]);
    // 1e300 is a number of 64 bits, but none of the 32 that a clip holds.
    expect(samples(wav(3, 1, 64, 8, [...new Uint8Array(new Float64Array([...odd, 1e300]).buffer)]))).toEqual([[0, 0, 0, 16384, 0]]);
  });

  it('names a codec it does not read, and lets a browser try it', async () => {
    const mp3 = wav(0x55, 1, 0, 1, [1, 2, 3]);
    expect(() => parseWav(mp3)).toThrow('Unsupported WAV codec: MP3 (format code 0x0055)');
    expect(() => parseWav(wav(0x1234, 1, 4, 1, [1]))).toThrow('Unsupported WAV codec: format code 0x1234');
    const context = {decodeAudioData: async () => ({sampleRate: 8000, numberOfChannels: 1, length: 1, getChannelData: () => new Float32Array([.5])})};
    expect([...(await decodeAudio(mp3, {context: context as unknown as BaseAudioContext})).channelData[0]]).toEqual([.5]);
    await expect(decodeAudio(mp3)).rejects.toThrow('Unsupported WAV codec: MP3');
  });

  it('writes what it read bit for bit, and full scale as the largest sample', () => {
    const pcm = [-32768, -32767, -16385, -1, 0, 1, 16384, 16385, 20001, 32766, 32767];
    const clip = createAudioClip({sampleRate: 8000, channelData: [Float32Array.from(pcm, (sample) => sample / 0x8000)]});
    for (const bitDepth of [16, 24, 32] as const) expect(samples(clipToWav(clip, {bitDepth}))).toEqual([pcm]);
    expect(samples(serializeWav([new Float32Array([1, -1, 2, -2])], 8000))).toEqual([[32767, -32768, 32767, -32768]]);
  });
});

describe('parseAiff', () => {
  const chunk = (id: string, body: number[]): number[] => [...text(id), ...be32(body.length), ...body, ...Array(body.length % 2).fill(0)];
  // 44100 as an 80-bit float.
  const common = (channels: number, frames: number, bits: number, codec = ''): number[] =>
    chunk('COMM', [...be16(channels), ...be32(frames), ...be16(bits), 0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0, ...text(codec), ...(codec ? [0, 0] : [])]);
  const sound = (data: number[], offset = 0): number[] => chunk('SSND', [...be32(offset), ...be32(0), ...Array(offset).fill(99), ...data]);
  const aiff = (...chunks: number[][]): ArrayBuffer => buffer(text('FORM'), be32(4 + chunks.flat().length), text('AIFF'), ...chunks);
  const aifc = (codec: string, bits: number, data: number[], frames = 2): ArrayBuffer =>
    buffer(text('FORM'), be32(0), text('AIFC'), common(1, frames, bits, codec), sound(data));
  const float = (view: Float32Array | Float64Array): number[] => {
    const bytes = new Uint8Array(view.buffer), size = view.BYTES_PER_ELEMENT;
    return Array.from({length: bytes.length}, (_, i) => bytes[i - i % size + size - 1 - i % size]);
  };

  it('reads integers of every depth, the channels in turn', () => {
    expect(parseAiff(aiff(common(2, 2, 16), sound([0x40, 0, 0xc0, 0, 0x80, 0, 0x20, 0])))).toEqual({
      sampleRate: 44100, channelData: [new Float32Array([.5, -1]), new Float32Array([-.5, .25])],
    });
    const mono = (bits: number, data: number[]) => [...parseAiff(aiff(common(1, 2, bits), sound(data))).channelData[0]];
    expect(mono(8, [0x40, 0x80])).toEqual([.5, -1]);
    expect(mono(24, [0x40, 0, 0, 0xc0, 0, 0])).toEqual([.5, -.5]);
    expect(mono(20, [0x40, 0, 0, 0xc0, 0, 0])).toEqual([.5, -.5]);
    expect(mono(32, [0x40, 0, 0, 0, 0xc0, 0, 0, 0])).toEqual([.5, -.5]);
  });

  it('reads the codecs of AIFF-C that hold plain samples', () => {
    const mono = (codec: string, bits: number, data: number[]) => [...parseAiff(aifc(codec, bits, data)).channelData[0]];
    expect(mono('NONE', 16, [0x40, 0, 0xc0, 0])).toEqual([.5, -.5]);
    expect(mono('sowt', 16, [0, 0x40, 0, 0xc0])).toEqual([.5, -.5]);
    expect(mono('sowt', 24, [0, 0, 0x40, 0, 0, 0xc0])).toEqual([.5, -.5]);
    expect(mono('raw ', 8, [192, 64])).toEqual([.5, -.5]);
    expect(mono('fl32', 32, float(new Float32Array([.5, -1.5])))).toEqual([.5, -1.5]);
    expect(mono('fl64', 64, float(new Float64Array([.5, -1.5])))).toEqual([.5, -1.5]);
    // The depth here is that of the samples before they were packed.
    expect(mono('ulaw', 16, [0x80, 0x00])).toEqual([32124 / 32768, -32124 / 32768]);
    expect(mono('alaw', 16, [0xaa, 0x2a])).toEqual([32256 / 32768, -32256 / 32768]);
    expect(() => parseAiff(aifc('ima4', 16, [0, 0]))).toThrow('Unsupported AIFF codec: "ima4" (IMA ADPCM)');
  });

  it('takes a float that is no number as silence', () => {
    const odd = [NaN, Infinity, -Infinity, .5], silent = [0, 0, 0, .5];
    expect([...parseAiff(aifc('fl32', 32, float(new Float32Array(odd)), 4)).channelData[0]]).toEqual(silent);
    expect([...parseAiff(aifc('fl64', 64, float(new Float64Array(odd)), 4)).channelData[0]]).toEqual(silent);
  });

  it('takes the chunks in any order, an offset, and a file that is cut', () => {
    const name = chunk('NAME', text('odd'));
    expect([...parseAiff(aiff(name, sound([0x40, 0, 0xc0, 0], 4), common(1, 2, 16))).channelData[0]]).toEqual([.5, -.5]);
    expect([...parseAiff(aiff(common(1, 1000, 16), sound([0x40, 0, 0xc0]))).channelData[0]]).toEqual([.5]);
    expect(() => parseAiff(aiff(common(1, 1000, 16)))).toThrow('missing a "SSND" chunk');
    expect(() => parseAiff(aiff(sound([1, 2])))).toThrow('"COMM" chunk missing');
    expect(() => parseAiff(buffer(text('FORM'), be32(4), text('8SVX')))).toThrow('Not an AIFF file');
  });

  it('is what loads an AIFF file, without a context', async () => {
    const clip = await loadClip(aiff(common(1, 2, 16), sound([0x40, 0, 0xc0, 0])));
    expect([clip.sampleRate, ...clip.channels()![0]]).toEqual([44100, .5, -.5]);
  });
});
