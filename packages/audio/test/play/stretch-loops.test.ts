import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {stretchSource} from '../../src/play/core/stretch-source';
import {StretchRenderer} from '../../src/play/core/stretch-worklet';
import {largestStep} from './stretch-context';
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

  // Any sample from beyond the ends would be far too loud.
  const stays = (first: number, last: number, settings: number[][], name: string) => {
    const source = stretchSource(cut), inside = (at: number) => at >= first && at < last;
    source.samples[0].forEach((_, i, samples) => { if (!inside(i)) samples[i] = 100; });
    const margin = source.margin ?? 0, stride = source.width + 2 * margin;
    source.attacks[0].forEach((_, i, attacks) => {
      if (!inside(strokes[Math.floor(i / stride)] + i % stride - margin)) attacks[i] = 100;
    });
    for (const [rate, pitchSemitones] of settings) {
      const renderer = new StretchRenderer(source, sr), output = new Float32Array(Math.max(.25 * sr, Math.ceil(2.2 * (last - first) / rate)));
      const anchor = {time: 0, position: first / sr, rate, playing: true, loop: {start: first / sr, end: last / sr}};
      renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: 1, reset: true});
      renderer.render([output], 0);
      expect(output.every(x => Math.abs(x) < 1.5), `${name} at ${rate}× and ${pitchSemitones} semitones`).toBe(true);
    }
  };
  const pad = chord(sr, 2);
  const cut = createAudioClip({sampleRate: sr, channelData: [groove(sr, 2, 8).map((x, i) => x + pad[i])]}), strokes = [...stretchSource(cut).hits];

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
});
