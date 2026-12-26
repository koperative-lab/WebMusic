import {describe, expect, it} from 'vitest';
import {musicFiles, musicReference, readMusic} from '../../../test/music';
import {clipToWav, decodeAudio, decodeAudioChunked, detectAudioFormat, formatFromExtension, loadClip} from '../src/io';

const bytesOf = (file: string): ArrayBuffer => readMusic(file).buffer as ArrayBuffer;

function level(channels: readonly Float32Array[]): {peak: number; rms: number} {
  let peak = 0, sum = 0, count = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const size = Math.abs(channel[i]);
      if (size > peak) peak = size;
      sum += size * size;
    }
    count += channel.length;
  }
  return {peak, rms: Math.sqrt(sum / count)};
}

describe('music files decoded without a browser, against ffmpeg', () => {
  // How far the peak and the RMS may lie from ffmpeg's. Lossless formats give the very samples. Two MP3 or Opus
  // decoders differ at the first frames of an excerpt, which refer to frames that were cut away.
  const near = {wav: 1e-5, aiff: 1e-5, flac: 1e-5, ogg: 1e-5, mp3: 2e-4, opus: 2e-4};
  const files = Object.keys(near).flatMap(musicFiles);
  it.each(files)('%s', async (file) => {
    const format = file.split('/')[0] as keyof typeof near, expected = musicReference[file];
    const {sampleRate, channelData} = await decodeAudio(readMusic(file));
    expect({sampleRate, channels: channelData.length}).toEqual({sampleRate: expected.sampleRate, channels: expected.channels});
    // This file's LAME header lacks the encoder's delay: mpg123 leaves the delay of the decoder and the padding out, ffmpeg does not.
    const frames = file === 'mp3/encinitas-mtumba.mp3' ? expected.frames - 529 - 576 : expected.frames;
    expect(channelData.map((channel) => channel.length)).toEqual(channelData.map(() => frames));
    const {peak, rms} = level(channelData);
    expect(Math.abs(peak - expected.peak)).toBeLessThan(near[format]);
    expect(Math.abs(rms - expected.rms)).toBeLessThan(near[format]);
  });

  it('keeps the four microphones of a WAV file in their order', async () => {
    const {channelData} = await decodeAudio(readMusic('wav/paganini-caprice-20-four-microphones.wav'));
    // The RMS of each, by ffmpeg.
    [0.018106, 0.015334, 0.02037, 0.0138].forEach((rms, i) => expect(level([channelData[i]]).rms).toBeCloseTo(rms, 6));
  });
});

describe('formats of music files', () => {
  const formats = ['wav', 'aiff', 'flac', 'mp3', 'ogg', 'opus', 'aac', 'm4a', 'webm'];
  it.each(formats.flatMap(musicFiles))('%s shows its format by its bytes and by its name', (file) => {
    const format = file.split('/')[0];
    expect(detectAudioFormat(bytesOf(file))).toBe(format);
    expect(formatFromExtension(file)).toBe(format);
  });

  it.each(['aac', 'm4a', 'webm'].map((format) => musicFiles(format)[0]))('%s is refused by name where no browser decodes it', async (file) => {
    await expect(loadClip(bytesOf(file))).rejects.toThrow(`No decoder available for format "${file.split('/')[0]}"`);
  });

  // A FLAC file behind an ID3 tag used to be played as MP3: noise of nine times full scale.
  it.each([
    ['flac/moore-harp-that-once-through-taras-halls.flac', 'mp3'], ['aiff/ida-and-dot-polka-cornets.aifc', 'wav'],
    ['wav/mosquito-parade-cylinder.wav', 'mp3'], ['mp3/librivox-boars-head-carol.mp3', 'wav'],
    ['opus/arrizabalaga-martinez-saxophone-duo.opus', 'ogg'], ['ogg/tozan-jaoan.ogg', 'opus'],
  ] as const)('%s is decoded as what it is when its name says %s', async (file, format) => {
    const clip = await loadClip(new File([bytesOf(file)], `song.${format}`), {format});
    expect(clip.numberOfChannels).toBe(musicReference[file].channels);
    expect(clip.length).toBe(musicReference[file].frames);
    expect(Math.abs(level(clip.channels()!).peak - musicReference[file].peak)).toBeLessThan(2e-4);
  });
});

describe('music files that arrive broken', () => {
  const files = ['wav/djent-riff.wav', 'wav/baye-fall-chant.wav', 'aiff/ida-and-dot-polka-cornets.aifc', 'flac/perez-electric-guitar-improvisation.flac',
    'mp3/librivox-boars-head-carol.mp3', 'ogg/tozan-jaoan.ogg', 'opus/sonny-young-lets-party.opus'];

  it.each(files)('%s cut in the middle gives the music up to the cut', async (file) => {
    const bytes = readMusic(file), {frames, peak} = musicReference[file];
    const {channelData} = await decodeAudio(bytes.subarray(0, bytes.length >> 1));
    expect(channelData[0].length).toBeGreaterThan(frames * .4);
    expect(channelData[0].length).toBeLessThan(frames * .6);
    expect(level(channelData).peak).toBeLessThan(peak + .01);
  });

  it.each(files)('%s cut in its header is refused with a reason', async (file) => {
    await expect(decodeAudio(readMusic(file).subarray(0, 30))).rejects.toThrow(/truncated|missing|no audio|no MPEG audio/i);
  });

  it.each(['ogg/tozan-jaoan.ogg', 'ogg/erkkila-people-of-the-purple-sea.ogg', 'opus/sonny-young-lets-party.opus'])('%s with damaged bytes loses that passage and makes no noise', async (file) => {
    const bytes = readMusic(file), {frames, peak} = musicReference[file], middle = bytes.length >> 1;
    for (let i = middle; i < middle + 3000; i++) bytes[i] = Math.imul(i, 2654435761) >>> 24;
    const {channelData} = await decodeAudio(bytes);
    expect(channelData[0].length).toBeGreaterThan(frames * .9);
    expect(level(channelData).peak).toBeLessThan(peak + .01);
  });
});

describe('music written as WAV and read again', () => {
  // By the depth of the source: each may be written at its own depth or a greater one without a changed sample.
  it.each([
    ['wav/hop-marjanneke-recorder.wav', 16], ['wav/hop-marjanneke-recorder.wav', 24], ['wav/hop-marjanneke-recorder.wav', 32],
    ['wav/galician-alborada-bagpipes.wav', 24], ['wav/galician-alborada-bagpipes.wav', 32], ['flac/laucke-danza.flac', 16],
    ['wav/paganini-caprice-20-four-microphones.wav', 16], ['aiff/dirge-loop-djembe.aif', 24],
  ] as const)('%s at %i bits keeps every sample', async (file, bitDepth) => {
    const clip = await loadClip(bytesOf(file)), again = await loadClip(clipToWav(clip, {bitDepth}));
    expect(again.sampleRate).toBe(clip.sampleRate);
    expect(changed(again.channels()!, clip.channels()!)).toBe(0);
  });

  it('keeps samples beyond full scale as float', async () => {
    const clip = await loadClip(bytesOf('mp3/freak-fandango-no-means-no.mp3')), again = await loadClip(clipToWav(clip, {bitDepth: 32, float: true}));
    expect(level(again.channels()!).peak).toBeGreaterThan(1.1);
    expect(changed(again.channels()!, clip.channels()!)).toBe(0);
  });

  it('cuts a file into chunks without losing a sample', async () => {
    const bytes = readMusic('ogg/zanahary-cloud-rap-beat.ogg'), {channelData} = await decodeAudio(bytes);
    const chunks: Float32Array[][] = [];
    for await (const chunk of decodeAudioChunked(bytes, {chunkFrames: 10_000})) chunks.push(chunk.channelData);
    expect(chunks).toHaveLength(Math.ceil(channelData[0].length / 10_000));
    chunks.forEach((chunk, i) => expect(changed(chunk, channelData.map((channel) => channel.subarray(i * 10_000, (i + 1) * 10_000)))).toBe(0));
  });
});

/** How many samples differ; comparing millions with `toEqual` takes seconds. */
function changed(a: readonly Float32Array[], b: readonly Float32Array[]): number {
  let count = Math.abs(a.length - b.length);
  a.forEach((channel, c) => {
    count += Math.abs(channel.length - b[c].length);
    for (let i = 0; i < channel.length; i++) if (channel[i] !== b[c][i]) count++;
  });
  return count;
}
