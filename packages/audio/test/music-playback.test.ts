// What the player schedules for real recordings: the samples of the file on
// every channel, and the place that a seek, a loop, a rate and the end reach.
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {createAudioClip} from '../src/core';
import {loadClip} from '../src/io';
import {AudioClipPlayer} from '../src/play/headless';
import {ListeningContext} from './play/listening-context';
import {readMusic} from '../../../test/music';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

// 8, 22.05, 48 and 96 kHz; one, two and four channels.
it.each([
  'wav/mosquito-parade-cylinder.wav', 'mp3/andrus-farruca-improv.mp3',
  'wav/paganini-caprice-20-four-microphones.wav', 'wav/liv-antes-polska-nyckelharpa.wav',
])('plays %s from where it is told to', async (file) => {
  vi.useRealTimers();
  const clip = await loadClip(readMusic(file).buffer as ArrayBuffer);
  vi.useFakeTimers();
  const pcm = clip.channels()!, page = new ListeningContext();
  const whole = new AudioClipPlayer(clip, {audioContext: page.audio, engine: 'buffer'});
  await whole.play();
  const {buffer} = page.sources[0]!;
  expect(buffer!.sampleRate).toBe(clip.sampleRate);
  pcm.forEach((channel, i) => expect(buffer!.getChannelData(i)).toEqual(channel));
  whole.dispose();
  page.heard();

  // The stand-in reads places off a clip of one channel.
  const line = createAudioClip({sampleRate: clip.sampleRate, channelData: [pcm.at(-1)!]});
  const length = line.duration, end = vi.fn();
  const player = new AudioClipPlayer(line, {audioContext: page.audio, engine: 'buffer'});
  player.on('end', end);
  const hears = async (seconds: number) => { await page.pass(seconds); return page.heard().map(piece => [piece.from, piece.seconds]); };
  player.seek(2);
  await player.play();
  expect(await hears(.5)).toEqual([[2, .5]]);
  player.setRate(2);
  expect((await hears(.5)).at(-1)).toEqual([2.5, .5]);
  expect(player.seconds).toBeCloseTo(3.5, 1);
  player.setRate(1);
  player.setLoop({start: 1, end: 1.4});
  player.seek(1);
  expect((await hears(1)).map(([from]) => from)).toEqual([1, 1, 1]);
  player.setLoop(false);
  player.seek(length - .25);
  await page.pass(.5);
  expect(end).toHaveBeenCalledTimes(1);
  expect(player.playing).toBe(false);
  player.dispose();
});
