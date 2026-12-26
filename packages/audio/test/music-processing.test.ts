// Real recordings through the edits, the sequence, WAV and the time and pitch
// algorithms, at the rates and channel counts they come in.
import {describe, expect, it} from 'vitest';
import {trackPitch} from '../src/analyze';
import {audioChannelLayout, createAudioSequence, createClipEditSession, createMemoryAudioAssetStore} from '../src/core';
import {clipToWav, loadClip} from '../src/io';
import {pitchShift, renderAudioSequence, timeStretch} from '../src/play/api';
import {readMusic} from '../../../test/music';

const load = (file: string) => loadClip(readMusic(file).buffer as ArrayBuffer);
const peak = (channels: readonly Float32Array[]) => Math.max(...channels.map(channel => channel.reduce((most, value) => Math.max(most, Math.abs(value)), 0)));
const decibels = (channels: readonly Float32Array[]) => 10 * Math.log10(channels.reduce((sum, channel) => sum + channel.reduce((power, value) => power + value * value, 0), 0) / channels.length / channels[0]!.length);

// Rates from 8 to 96 kHz, and one, two and four channels.
const FILES = [
  'wav/mosquito-parade-cylinder.wav', 'ogg/tozan-jaoan.ogg', 'mp3/andrus-farruca-improv.mp3', 'wav/kharaharapriya-carnatic-violin.wav',
  'flac/mills-red-wing-dobro.flac', 'opus/reid-jazz-funk-no-1.opus', 'wav/paganini-caprice-20-four-microphones.wav',
  'wav/liv-antes-polska-nyckelharpa.wav',
];

describe.each(FILES)('%s', (file) => {
  it('keeps its samples through edits, a sequence and WAV', async () => {
    const clip = await load(file), rate = clip.sampleRate, pcm = clip.channels()!, {length} = clip;
    const middle = clip.slice(1, 2);
    expect(middle.length).toBe(rate);
    expect(middle.channels()![0]).toEqual(pcm[0]!.slice(rate, 2 * rate));

    const edited = createClipEditSession(clip).cut(1, 2).fadeIn(.5).fadeOut(.5).normalize(.9).apply().channels()!;
    expect(edited[0]!.length).toBe(length - rate);
    expect(peak(edited)).toBeCloseTo(.9, 5);
    expect(edited.map(channel => [Math.abs(channel[0]!), Math.abs(channel.at(-1)!) < 1e-3])).toEqual(edited.map(() => [0, true]));

    const store = createMemoryAudioAssetStore(), lease = store.registerClip(clip, {id: 'music'});
    const sequence = createAudioSequence({sampleRate: rate, channelLayout: audioChannelLayout(pcm.length), segments: [
      {kind: 'asset', id: 'late', assetId: 'music', sourceStart: rate, sourceEnd: 2 * rate, gain: .5},
      {kind: 'silence', id: 'rest', length: 77},
      {kind: 'asset', id: 'early', assetId: 'music', sourceStart: 0, sourceEnd: rate},
    ]}, store);
    const rendered = (await renderAudioSequence(sequence, store)).channelData;
    lease.release();
    expect(rendered).toHaveLength(pcm.length);
    rendered.forEach((channel, i) => {
      expect(channel.length).toBe(2 * rate + 77);
      expect(channel.subarray(0, rate)).toEqual(pcm[i]!.slice(rate, 2 * rate).map(value => value * .5));
      expect(channel.subarray(rate + 77)).toEqual(pcm[i]!.slice(0, rate));
    });

    const back = await loadClip(clipToWav(middle, {bitDepth: 32, float: true}));
    expect(back.sampleRate).toBe(rate);
    expect(back.channels()).toEqual(middle.channels());
  });

  it('stretches and shifts to the right length and near its level', async () => {
    const clip = (await load(file)).slice(0, 2), pcm = clip.channels()!, before = pcm.map(channel => channel.slice());
    const slower = (['wsola', 'phase-vocoder', 'hybrid'] as const).map(algorithm => timeStretch(pcm, clip.sampleRate, {rate: .8, algorithm}));
    for (const slow of slower) expect(slow.map(channel => channel.length)).toEqual(pcm.map(() => Math.round(clip.length / .8)));
    const up = pitchShift(pcm, clip.sampleRate, {semitones: 3});
    expect(up.map(channel => channel.length)).toEqual(pcm.map(() => clip.length));
    for (const result of [...slower, up]) expect(Math.abs(decibels(result) - decibels(pcm))).toBeLessThan(2);
    expect(pcm).toEqual(before);
  });
});

it('moves a recorder up by three semitones and leaves its pitch when slower', async () => {
  const clip = (await load('wav/hop-marjanneke-recorder.wav')).slice(1, 4), pcm = [clip.channels()![0]!];
  const middle = async (channel: Float32Array) => {
    const voiced = (await trackPitch(channel, clip.sampleRate)).frequencies.filter(hz => hz > 0).sort();
    return voiced[voiced.length >> 1]!;
  };
  const cents = async (channels: readonly Float32Array[]) => 1200 * Math.log2(await middle(channels[0]!) / await middle(pcm[0]!));
  expect(Math.abs(await cents(timeStretch(pcm, clip.sampleRate, {rate: .75})))).toBeLessThan(15);
  expect(Math.abs(await cents(pitchShift(pcm, clip.sampleRate, {semitones: 3})) - 300)).toBeLessThan(15);
});
