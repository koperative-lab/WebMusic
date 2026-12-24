import {createAudioClip} from '../../src/core';
import {stretchSource} from '../../src/play/core/stretch-source';
import {StretchRenderer, type StretchSource} from '../../src/play/core/stretch-worklet';

/** Repeatable noise between −1 and 1. */
export function noise(seed: number) {
  return () => {
    seed = seed * 16807 % 2147483647;
    return seed / 1073741824 - 1;
  };
}

/** A held chord. Its notes share no period that a prediction could use. */
export function chord(sampleRate: number, seconds: number, level = .04) {
  const notes = [220, 277.18, 329.63, 415.3, 554.37];
  return Float32Array.from({length: Math.round(seconds * sampleRate)}, (_, i) =>
    level * notes.reduce((sum, hz, k) => sum + Math.sin(2 * Math.PI * hz * i / sampleRate + 1.3 * k), 0));
}

/** A rich low note that is held, and a higher one that joins it softly at frame `first`. */
export function joined(sampleRate: number, seconds: number, first: number) {
  const note = (i: number, hz: number, partials: number) => {
    let sum = 0;
    for (let k = 1; k <= partials; k++) sum += Math.sin(2 * Math.PI * hz * k * i / sampleRate + k * k) / k;
    return .2 * sum;
  };
  return Float32Array.from({length: Math.round(seconds * sampleRate)}, (_, i) => {
    const time = (i - first) / sampleRate;
    return note(i, 110, 12) + (time < 0 ? 0 : Math.min(1, time / .001) * Math.exp(-time / .3) * note(i - first, 659.26, 4));
  });
}

/** Kicks, snares and hats at 100 beats per minute. Each comes up to `human` milliseconds early or late. */
export function groove(sampleRate: number, seconds: number, human: number, level = 1) {
  const data = new Float32Array(Math.round(seconds * sampleRate)), random = noise(11);
  const add = (beat: number, length: number, sound: (time: number) => number) => {
    const first = Math.round((.1 + .15 * beat + human * random() / 1000) * sampleRate);
    for (let i = 0; i < length * sampleRate && first + i < data.length; i++) data[first + i] += level * sound(i / sampleRate);
  };
  for (let beat = 0; .15 * beat < seconds - .5; beat++) {
    if (beat % 2 === 0) add(beat, .06, t => .1 * random() * Math.exp(-t / .012));
    if ([0, 6, 8, 10].includes(beat % 16)) {
      add(beat, .3, t => .5 * Math.sin(2 * Math.PI * (55 * t + 2.2 * (1 - Math.exp(-t / .02)))) * Math.exp(-t / .1) * Math.min(1, t / .0005));
    }
    if (beat % 8 === 4) {
      add(beat, .2, t => (.2 * random() * Math.exp(-t / .05) + .22 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / .06)) * Math.min(1, t / .00025));
    }
  }
  return data;
}

/** Samples without attacks, as the renderer takes them. */
export function plainSource(sampleRate: number, samples: Float32Array[], width = sampleRate / 50): StretchSource {
  const none = new Uint32Array(0);
  return {sampleRate, samples, width, margin: 0, hits: none, attacks: samples.map(() => new Float32Array(0)), masks: none, cores: none, lags: none};
}

/** Give a source attacks that add to a sound which goes on: `width` frames for each hit and channel, in the channels of `mask`. */
export function addAttacks(source: StretchSource, hits: number[], attacks: Float32Array[], mask = 2 ** attacks.length - 1) {
  const each = (value: number) => Uint32Array.from(hits, () => value);
  return Object.assign(source, {hits: Uint32Array.from(hits), attacks, masks: each(mask), cores: each(source.width / 2), lags: each(source.width)});
}

interface Setting {
  rate?: number;
  preservesPitch?: boolean;
  pitchSemitones?: number;
  formantSemitones?: number;
  position?: number;
  loop?: {start: number; end: number};
  outputRate?: number;
}

/** The live stretch of some channels, in blocks of 128 frames, at their own sample rate or another one. */
export function stretched(channels: Float32Array[], sampleRate: number, seconds: number, setting: Setting) {
  const {rate = 1, preservesPitch = true, pitchSemitones = 0, formantSemitones = 0, position = 0, loop = null, outputRate = sampleRate} = setting;
  const source = stretchSource(createAudioClip({sampleRate, channelData: channels.map(data => data.slice())}));
  const renderer = new StretchRenderer(source, outputRate);
  renderer.update({
    anchor: {time: 0, position, rate, playing: true, loop},
    preservesPitch, pitchSemitones, formantSemitones, revision: 1, reset: true,
  });
  const output = channels.map(() => new Float32Array(Math.round(seconds * outputRate)));
  for (let i = 0; i < output[0].length; i += 128) renderer.render(output.map(data => data.subarray(i, i + 128)), i);
  return {output, hits: [...source.hits]};
}

/** The mean level of a stretch of some channels, in decibels. */
export function level(channels: Float32Array[], from: number, to: number) {
  let sum = 0;
  for (const data of channels) for (let i = Math.round(from); i < Math.round(to); i++) sum += data[i] ** 2;
  return 10 * Math.log10(sum / channels.length / (Math.round(to) - Math.round(from)));
}
