// What the analyses read from real recordings: the tempo and the key their
// sources state, every task on every kind of file, and the same music at the
// sample rates and levels that recordings come in.
import {describe, expect, it} from 'vitest';
import {detectAudioKey, detectTempo, trackPitch} from '../src/analyze';
import {analyzeAudioClip} from '../src/analyze/core/analyze-clip';
import {createAudioClip, type AudioClip} from '../src/core';
import {loadClip} from '../src/io';
import {readMusic} from '../../../test/music';

const load = (file: string) => loadClip(readMusic(file).buffer as ArrayBuffer);

/** Where a result holds a number that is none. */
function broken(value: unknown, path = ''): string[] {
  if (typeof value === 'number') return Number.isNaN(value) ? [path] : [];
  if (ArrayBuffer.isView(value)) return (value as Float32Array).some(Number.isNaN) ? [path] : [];
  return value && typeof value === 'object' ? Object.entries(value).flatMap(([key, part]) => broken(part, `${path}.${key}`)) : [];
}

describe('the tempo and the key that a source states', () => {
  it.each([
    ['mp3/fupi-glitch-stairs.mp3', 100],
    ['ogg/mintodog-jazzy-battle-theme.ogg', 130],
  ])('reads %s at %i BPM', async (file, bpm) => {
    const clip = await load(file);
    const tempo = await detectTempo(clip.channels()!, clip.sampleRate);
    expect(Math.abs(tempo.bpm / bpm - 1)).toBeLessThan(.002);
    expect(tempo.confidence).toBeGreaterThan(.3);
  });

  it.each([
    ['flac/bach-art-of-fugue-contrapunctus-9.flac', 'D', 'minor'],
    ['flac/mills-red-wing-dobro.flac', 'G', 'major'],
    ['mp3/chopin-waltz-op69-no1.mp3', 'G#', 'major'],
  ])('reads %s in %s %s', async (file, tonic, mode) => {
    const clip = await load(file);
    expect(detectAudioKey(clip.channels()!, clip.sampleRate)).toMatchObject({tonic, mode});
  });
});

const TASKS = [
  'peaks', 'loudness', 'tempo', 'key', 'onsets', 'pitch', 'spectrogram', 'features',
  'drums', 'downbeats', 'notes', 'chords', 'sections', 'stereo', 'bands', 'parts',
] as const;

describe('every analysis of real sound', () => {
  // A mix, drums, one voice at 96 kHz, an old cylinder at 8 kHz, four microphones, a hall and a forest.
  it.each([
    'mp3/lorca-trap-beat.mp3', 'wav/djent-riff.wav', 'wav/liv-antes-polska-nyckelharpa.wav', 'wav/mosquito-parade-cylinder.wav',
    'wav/paganini-caprice-20-four-microphones.wav', 'flac/bach-art-of-fugue-contrapunctus-9.flac', 'opus/soundaudio-forest.opus',
  ])('finds nothing broken in %s', async (file) => {
    const clip = (await load(file)).slice(1, 3.5);
    const result = await analyzeAudioClip(clip, {tasks: [...TASKS]});
    expect(broken(result)).toEqual([]);
    expect(Object.values(result)).toHaveLength(TASKS.length);
  });

  it('reads quiet, clipped and four-channel copies of a recording as the recording', async () => {
    const source = await load('ogg/mintodog-jazzy-battle-theme.ogg'), [left, right] = source.channels()!;
    const copy = (gain: number, twice = false): AudioClip => {
      const channels = [left!, right!].map(channel => channel.map(value => Math.max(-1, Math.min(1, value * gain))));
      return createAudioClip({sampleRate: source.sampleRate, channelData: twice ? [...channels, ...channels] : channels});
    };
    const read = async (clip: AudioClip) => {
      const {tempo, key} = await analyzeAudioClip(clip, {tasks: ['tempo', 'key']});
      return {bpm: Math.round(tempo!.bpm), tonic: key!.tonic, mode: key!.mode};
    };
    const plain = await read(source);
    expect(plain.bpm).toBe(130);
    for (const clip of [copy(.01), copy(2), copy(1, true)]) expect(await read(clip)).toEqual(plain);
  });

  it('follows a recorder at 8 kHz as at 44.1 kHz', async () => {
    const source = (await load('wav/hop-marjanneke-recorder.wav')).slice(1, 7), pcm = source.channels()![0]!;
    // Every 0.18 ms; the recorder has next to nothing above 4 kHz, so a mean over the step is filter enough.
    const step = 44100 / 8000, low = Float32Array.from({length: Math.floor(pcm.length / step) - 1}, (_, i) => {
      const from = Math.round(i * step), to = Math.round((i + 1) * step);
      return pcm.subarray(from, to).reduce((sum, value) => sum + value, 0) / (to - from);
    });
    const [high, slow] = [await trackPitch(pcm, 44100), await trackPitch(low, 8000)];
    let both = 0, same = 0;
    slow.times.forEach((time, i) => {
      const hz = high.frequencies[high.times.findIndex(at => at >= time)] ?? 0;
      if (!slow.frequencies[i] || !hz) return;
      both += 1;
      if (Math.abs(1200 * Math.log2(slow.frequencies[i]! / hz)) < 50) same += 1;
    });
    expect(both).toBeGreaterThan(slow.times.length * .7);
    expect(same / both).toBeGreaterThan(.93);
  });
});
