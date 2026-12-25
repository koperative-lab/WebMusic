import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {stretchSource} from '../../src/play/core/stretch-source';
import {StretchRenderer, type StretchControl, type StretchSource} from '../../src/play/core/stretch-worklet';
import {largestStep, sharpestBend} from './stretch-context';
import {chord, groove, level, stretched} from './stretch-music';

const sr = 24000;
const tone = (hz: number, seconds: number) => Float32Array.from({length: seconds * sr}, (_, i) => .5 * Math.sin(2 * Math.PI * hz * i / sr));
// The level of that tone, and the steepest step in it.
const held = 10 * Math.log10(.5 ** 2 / 2), slope = (hz: number) => Math.PI * hz / sr;

describe('stretched loops', () => {
  // The loop ends at any phase of the tone, so its recorded end and start do not fit together.
  it.each([[.5, 0], [.75, 0], [.9, 0], [1.25, 0], [1, 3], [.5, -12]])('repeat a held tone without a step or a gap at %f× and %i semitones', (rate, pitchSemitones) => {
    for (const hz of [130.81, 440]) {
      const data = tone(hz, 1.5), sounding = hz * 2 ** (pitchSemitones / 12);
      for (const length of [.06, .1613, .2527, .4038]) {
        const loop = {start: .3, end: .3 + length}, name = `${hz} Hz in ${length * 1000} ms`;
        const {output} = stretched([data], sr, .1 + 3 * length / rate, {rate, pitchSemitones, position: .3, loop});
        expect(largestStep(output[0], 24), name).toBeLessThan(1.1 * slope(sounding));
        for (let i = 0, two = 2 * sr / sounding; i + two < output[0].length; i += 60) {
          expect(level(output, i, i + two), name).toBeGreaterThan(held - 1);
        }
      }
    }
  });

  it.each([
    [400, .005, 4, -24], [400, .005, 4, -12], [400, .01, .25, 0], [400, .01, 4, -24], [400, .025, 2, -24], [1000, .005, 4, -12], [1000, .005, 2, 0],
  ])('keep passes of a few milliseconds whole (%i Hz, %f s, %f×, %i semitones)', (hz, length, rate, pitchSemitones) => {
    const sounding = hz * 2 ** (pitchSemitones / 12), two = 2 * sr / sounding;
    const {output} = stretched([tone(hz, 1)], sr, .3, {rate, pitchSemitones, position: .3, loop: {start: .3, end: .3 + length}});
    // The loop holds whole cycles, so the tone can go on across the seam.
    expect(largestStep(output[0], 24)).toBeLessThan(1.1 * slope(sounding));
    for (let i = 0; i + two < output[0].length; i += 40) expect(level(output, i, i + two)).toBeGreaterThan(held - 1);
  });

  it('repeat the recording as it is at its own speed and pitch', () => {
    const data = chord(sr, 1).map((x, i) => x + .3 * Math.sin(i * i));
    for (const [first, last] of [[2400, 9000], [2400, 2520], [3001, 3050]]) {
      const {output} = stretched([data], sr, .8, {position: first / sr, loop: {start: first / sr, end: last / sr}});
      expect(output[0].every((x, i) => x === data[first + i % (last - first)])).toBe(true);
    }
  });

  // Too short for grains, and its ends do not fit together.
  it.each([.5, .8, 1.25, 2])('repeat a loop of 2 ms as it is at %f×', rate => {
    const {output: [data]} = stretched([tone(333, 1)], sr, .3, {rate, position: .3, loop: {start: .3, end: .3 + 50 / sr}});
    for (let i = 50; i < data.length; i++) expect(data[i]).toBeCloseTo(data[i - 50], 3);
  });

  // There the filter that reads between two frames must hear what came before the loop, and not its end.
  it.each([
    [1, true, sr], [1, true, 22050], [1, true, 44100], [.8, true, sr], [.5, false, sr], [1, false, 22050], [2, false, sr],
  ])('are entered without a step by a sound from before them (%f×, pitch kept: %s, at %i Hz)', (rate, preservesPitch, outputRate) => {
    for (let k = 0; k < 6; k++) {
      const loop = {start: .3 + k * .00037, end: .5 + k * .00091}, setting = {rate, preservesPitch, position: .2, loop, outputRate};
      const {output} = stretched([tone(330, 1)], sr, .15 / rate, setting), pitch = preservesPitch ? 1 : rate;
      expect(largestStep(output[0], 24)).toBeLessThan(1.1 * pitch * slope(330) * sr / outputRate);
    }
  });

  // Such a loop is cut at the nearest frame, which moves the sound by half a frame at most.
  it.each([.5, .8, 1.25, 2])('go round without a click in direct resampling at %f× when they end between two frames', rate => {
    for (const cycles of [5, 12, 31]) for (const share of [-.475, -.25, .25, .425, .475]) {
      const frames = 109 * cycles + share, hz = sr * cycles / frames, loop = {start: .1, end: .1 + frames / sr};
      const {output} = stretched([tone(hz, .4)], sr, 2.5 * frames / rate / sr, {rate, preservesPitch: false, position: .1 + .6 * frames / sr, loop});
      expect(largestStep(output[0]), `${cycles} cycles in ${frames} frames`).toBeLessThan((rate + .6) * slope(hz));
    }
  });

  it('start every pass with the attack that they open with', () => {
    const data = groove(sr, 2, 0), kick = Math.round(.1 * sr), end = Math.round(.5 * sr);
    for (const early of [0, 24, 120]) {
      const loop = {start: (kick - early) / sr, end: end / sr};
      for (const [rate, pitchSemitones] of [[.75, 0], [1.25, 0], [1, 5], [.5, -12]]) {
        const pass = (loop.end - loop.start) * sr / rate;
        const {output} = stretched([data], sr, 3 * pass / sr, {rate, pitchSemitones, position: loop.start, loop});
        for (const start of [0, pass, 2 * pass]) {
          const at = start + early / rate, length = .01 * sr;
          const change = level(output, at, at + length / 2 ** (pitchSemitones / 12)) - level([data], kick, kick + length);
          expect(Math.abs(change), `${rate}× and ${pitchSemitones} semitones, ${early} frames early`).toBeLessThan(1);
        }
      }
    }
  });

  // Low strokes over a held sound, half a second apart. Neither end of a loop fits to the other.
  const struck = chord(sr, 2, .05).map((x, i) => {
    const time = i / sr % .5 - .1;
    return x + (time < 0 ? 0 : .5 * Math.sin(2 * Math.PI * (55 * time + 2.2 * (1 - Math.exp(-time / .02)))) * Math.exp(-time / .1) * Math.min(1, time / .0005));
  });
  const beats = [...stretchSource(createAudioClip({sampleRate: sr, channelData: [struck]})).hits];
  // How much sharper three wraps of a loop bend than the recording does near its ends.
  const wraps = (first: number, last: number, near: number, {rate = 1, pitchSemitones = 0}) => {
    const loop = {start: first / sr, end: last / sr}, pass = (last - first) / rate, pitch = 2 ** (pitchSemitones / 12);
    const {output: [data]} = stretched([struck], sr, 3.4 * pass / sr, {rate, pitchSemitones, position: loop.start, loop});
    const own = Math.max(sharpestBend(struck, first + 2, first + near), sharpestBend(struck, last - near, last - 2));
    const heard = [1, 2, 3].map(k => sharpestBend(data, k * pass - .003 * sr, k * pass + Math.min(near, .4 * pass)));
    return Math.max(...heard) / own / Math.max(1, pitch * pitch);
  };
  const paces = [{rate: .5}, {rate: .8}, {rate: 1.25}, {pitchSemitones: 4}];

  it('do not click when they start a little behind an attack', () => {
    for (const late of [.0011, .002, .0045, .008, .0095, .011, .018]) for (const length of [.0523, .2113, .6137]) for (const pace of paces) {
      const first = beats[1] + Math.round(late * sr), change = wraps(first, first + Math.round(length * sr), .025 * sr, pace);
      expect(change, `${late * 1000} ms behind it, ${length * 1000} ms long, ${JSON.stringify(pace)}`).toBeLessThan(3);
    }
  });

  it('do not click when they end a little behind an attack', () => {
    for (const late of [.0005, .001, .0015, .0019, .0025]) for (const length of [.0817, .4137]) for (const pace of paces) {
      const last = beats[2] + Math.round(late * sr), change = wraps(last - Math.round(length * sr), last, .003 * sr, pace);
      expect(change, `${late * 1000} ms behind it, ${length * 1000} ms long, ${JSON.stringify(pace)}`).toBeLessThan(8);
    }
  });

  const pad = chord(sr, 2);
  const cut = createAudioClip({sampleRate: sr, channelData: [groove(sr, 2, 8).map((x, i) => x + pad[i]), pad]}), strokes = [...stretchSource(cut).hits];
  // Any sample from beyond the ends of a loop would be far too loud.
  const seal = ({samples, attacks, width, margin}: StretchSource, first: number, last: number) => {
    const inside = (at: number) => at >= first && at < last, stride = width + 2 * margin;
    for (const data of samples) data.forEach((_, i) => { if (!inside(i)) data[i] = 100; });
    for (const data of attacks) {
      data.forEach((_, i) => { if (!inside(strokes[Math.floor(i / stride)] + i % stride - margin)) data[i] = 100; });
    }
  };
  const quiet = (output: Float32Array[]) => output.every(data => data.every(x => Math.abs(x) < 1.5));
  const stays = (first: number, last: number, settings: number[][], name: string) => {
    const source = stretchSource(cut);
    seal(source, first, last);
    for (const [rate, pitchSemitones] of settings) {
      const renderer = new StretchRenderer(source, sr), length = Math.max(.25 * sr, Math.ceil(2.2 * (last - first) / rate));
      const output = [new Float32Array(length), new Float32Array(length)];
      const anchor = {time: 0, position: first / sr, rate, playing: true, loop: {start: first / sr, end: last / sr}};
      renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: 1, reset: true});
      renderer.render(output, 0);
      expect(quiet(output), `${name} at ${rate}× and ${pitchSemitones} semitones`).toBe(true);
    }
  };

  it('read nothing from outside, whatever they cut through', () => {
    expect(strokes.length).toBeGreaterThan(4);
    for (const offset of [-24, 0, 96, 300]) for (const length of [.003, .012, .03, .15, .5]) {
      const first = strokes[2] + offset;
      stays(first, first + Math.round(length * sr), [[.5, 0], [1, 0], [1.25, 3], [4, -12], [1, 24]], `${offset}, ${length} s`);
    }
  });

  it('read nothing from outside between an attack near the end and one near the start', () => {
    for (const early of [.004, .006, .008]) for (const late of [.012, .014, .02, .026]) {
      const first = strokes[2] - Math.round(early * sr), last = strokes[3] + Math.round(late * sr);
      stays(first, last, [[1, 24], [.8, 24], [1.25, 12]], `${early} s and ${late} s`);
    }
  });

  it.each([.25, .8, 1, 2])('read nothing from outside when the pitch changes at %f×', rate => {
    const settings: Partial<StretchControl>[] = [{pitchSemitones: 12}, {pitchSemitones: 0}, {preservesPitch: false}, {preservesPitch: true}, {pitchSemitones: 24}, {pitchSemitones: 0}];
    for (const offset of [0, 216, 1500]) for (const length of [.0034, .0098, .0131, .08]) {
      const first = strokes[2] + offset, last = first + Math.round(length * sr), source = stretchSource(cut), renderer = new StretchRenderer(source, sr);
      seal(source, first, last);
      const anchor = {time: 0, position: first / sr, rate, playing: true, loop: {start: first / sr, end: last / sr}};
      let control: StretchControl = {anchor, pitchSemitones: 0, preservesPitch: true, revision: 1, reset: true}, frame = 0;
      renderer.update(control);
      // The changes come at any distance from the end of a pass. The pitch
      // follows the speed for one block only, so one fade turns into another.
      for (let k = 0; k < 60; k++) {
        const count = 128 * (k % 6 === 3 ? 1 : 4 + k % 5), output = [new Float32Array(count), new Float32Array(count)];
        renderer.render(output, frame);
        expect(quiet(output), `${offset}, ${length} s, change ${k}`).toBe(true);
        frame += count;
        renderer.update(control = {...control, ...settings[k % settings.length], revision: k + 2, reset: false});
      }
    }
  });

  // The sound comes from before the loop, which ends between two frames.
  it('read nothing from outside in direct resampling once it has gone round', () => {
    for (const offset of [0, 1500]) for (const share of [.2, .45]) for (const rate of [.25, .5, .8]) {
      const first = strokes[2] + offset, last = first + 480, source = stretchSource(cut), renderer = new StretchRenderer(source, sr);
      const anchor = {time: 0, position: (first - 240) / sr, rate, playing: true, loop: {start: first / sr, end: (last + share) / sr}};
      renderer.update({anchor, preservesPitch: false, revision: 1, reset: true});
      renderer.render([new Float32Array(480 / rate), new Float32Array(480 / rate)], 0);
      seal(source, first, last);
      const output = [new Float32Array(1200 / rate), new Float32Array(1200 / rate)];
      renderer.render(output, 480 / rate);
      expect(quiet(output), `${offset}, ${share} at ${rate}×`).toBe(true);
    }
  });

  it('are left by all channels, even for one that opens with an attack in some of them', () => {
    for (const length of [.0035, .006, .012, .05]) for (const rate of [.5, 1, 1.25, 2]) for (const pitchSemitones of [0, 5]) {
      const source = stretchSource(cut), renderer = new StretchRenderer(source, sr), first = strokes[2], last = first + Math.round(length * sr);
      const play = (start: number, end: number, frame: number) => renderer.update({
        anchor: {time: frame / sr, position: start / sr, rate, playing: true, loop: {start: start / sr, end: end / sr}},
        pitchSemitones, preservesPitch: true, revision: frame + 1, reset: !frame,
      });
      play(.6 * sr, .9 * sr, 0);
      renderer.render([new Float32Array(3200), new Float32Array(3200)], 0);
      play(first, last, 3200);
      renderer.render([new Float32Array(1920), new Float32Array(1920)], 3200);
      seal(source, first, last);
      const output = [new Float32Array(6400), new Float32Array(6400)];
      renderer.render(output, 5120);
      expect(quiet(output), `${length} s at ${rate}× and ${pitchSemitones} semitones`).toBe(true);
    }
  });
});
