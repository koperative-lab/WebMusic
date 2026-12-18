import {expect, it, vi} from 'vitest';
import type {FFT} from '@webmusic/kernel/processor-worklet';
import {StretchRenderer} from '../../src/play/core/stretch-worklet';

// Count actual Kernel transforms per quantum. Host load and JIT warmup
// make a wall-time threshold unsuitable for a regression test.
const work = vi.hoisted(() => ({plans: 0, transforms: 0}));
vi.mock('@webmusic/kernel/processor-worklet', async getOriginal => {
  const kernel = await getOriginal<typeof import('@webmusic/kernel/processor-worklet')>();
  return {...kernel, createFFT(size: number): FFT {
    work.plans++;
    const fft = kernel.createFFT(size);
    return {
      size,
      forward(real, imag) { work.transforms++; fft.forward(real, imag); },
      inverse(real, imag) { work.transforms++; fft.inverse(real, imag); },
    };
  }};
});

const sampleRate = 48000;
function track(index: number) {
  const left = Float32Array.from({length: sampleRate}, (_, i) => {
    const t = 2 * Math.PI * (100 + 9 * index) * i / sampleRate;
    return .125 * (Math.sin(t) + Math.sin(4 * t) + Math.sin(8 * t) + Math.sin(11 * t));
  });
  const renderer = new StretchRenderer({
    sampleRate, samples: [left, left.map(x => -x)], hits: new Uint32Array(0),
    attacks: [new Float32Array(0), new Float32Array(0)], width: 960,
  }, sampleRate);
  const anchor = {time: 0, position: 0, playing: true, rate: 1.25, loop: null, session: true};
  renderer.update({anchor, revision: 1, reset: true, preservesPitch: true, pitchSemitones: 5, preservesFormants: true});
  return {renderer, output: [new Float32Array(128), new Float32Array(128)]};
}

it('shares plans across eight stereo tracks and spreads analysis and design over separate quanta', () => {
  const tracks = Array.from({length: 8}, (_, i) => track(i));
  expect(work.plans).toBe(2);
  const alone = track(3);
  let maxWork = 0, total = 0;
  for (let frame = 0; frame < 128 * 45; frame += 128) {
    work.transforms = 0;
    for (const {renderer, output} of tracks) renderer.render(output, frame);
    if (frame) maxWork = Math.max(maxWork, work.transforms);
    total += work.transforms;
    alone.renderer.render(alone.output, frame);
    // FFT tables may be shared, while grain and convolution histories are private.
    const [l, r] = tracks[3].output;
    expect(l.every((x, i) => Number.isFinite(x) && x === alone.output[0][i] && x === -r[i])).toBe(true);
    expect(l.some(x => Math.abs(x) > .01)).toBe(true);
  }
  // Ten 576-frame updates. Each uses one stereo analysis and three design
  // transforms. One extra analysis prepares the first update of the next block.
  expect(total).toBe((10 * 4 + 1) * tracks.length);
  expect(maxWork).toBeLessThanOrEqual(3 * tracks.length);
  expect(work.plans).toBe(2);
});

it('skips silent analysis windows and handles the unpaired channel when a voice enters', () => {
  const silent = new Float32Array(sampleRate);
  const voice = silent.map((_, i) => i < sampleRate / 2 ? 0 :
    .1 * (Math.sin(i / 20) + Math.sin(i / 5) + Math.sin(i / 3) + Math.sin(i / 2)));
  const renderer = new StretchRenderer({
    sampleRate, samples: [silent, silent, voice], hits: new Uint32Array(0),
    attacks: [new Float32Array(0), new Float32Array(0), new Float32Array(0)], width: 960,
  }, sampleRate);
  const anchor = {time: 0, position: 0, playing: true, rate: 1, loop: null};
  renderer.update({anchor, revision: 1, reset: true, preservesPitch: true, formantSemitones: -4});
  work.transforms = 0;
  const output = [silent.slice(), silent.slice(), silent.slice()];
  renderer.render(output.map(c => c.subarray(0, sampleRate / 4)), 0);
  expect(work.transforms).toBe(0);
  renderer.render(output.map(c => c.subarray(sampleRate / 4)), sampleRate / 4);
  expect(work.transforms).toBeGreaterThan(0);
  expect(output[0].every((x, i) => !x && !output[1][i])).toBe(true);
  expect(output[2].every(Number.isFinite)).toBe(true);
  expect(output[2].some((x, i) => Math.abs(x - voice[i]) > .02)).toBe(true);
});
