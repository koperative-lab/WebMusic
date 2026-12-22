import {describe, expect, it} from 'vitest';
import {pitchShift} from '../../src/play';
import {StretchRenderer} from '../../src/play/core/stretch-worklet';

const sr = 24000, f0 = 100;

// A periodic excitation with two known resonances. All other harmonics
// carry some energy, so a moving envelope can bring them forward.
function vowel(frames = sr) {
  const period = Float32Array.from({length: sr / f0}, (_, i) => {
    let value = 0;
    for (let n = 1; n <= 44; n++) {
      const hz = n * f0;
      const a = 1 / (1 + ((hz - 700) / 130) ** 2);
      const b = .8 / (1 + ((hz - 1900) / 190) ** 2);
      value += (.1 + a + b) * Math.sin(2 * Math.PI * hz * i / sr + n * n / 7);
    }
    return value / 20;
  });
  return Float32Array.from({length: frames}, (_, i) => period[i % period.length]);
}

// Use the waveform's repetition rate for pitch, then directly measure the
// strongest harmonic in each band. Neither measurement uses the processor.
function expectVowel(pcm: Float32Array, sampleRate: number, pitch: number, formants: number) {
  const expected = f0 * 2 ** (pitch / 12);
  let best = Infinity, period = 0;
  for (let lag = Math.floor(sampleRate / (expected + 5)); lag <= Math.ceil(sampleRate / (expected - 5)); lag++) {
    let error = 0, energy = 0;
    for (let i = lag; i < pcm.length; i++) {
      error += (pcm[i] - pcm[i - lag]) ** 2;
      energy += pcm[i] ** 2 + pcm[i - lag] ** 2;
    }
    if (error / energy < best) {
      best = error / energy;
      period = lag;
    }
  }
  expect(best).toBeLessThan(.15);
  expect(Math.abs(sampleRate / period - expected)).toBeLessThan(1);
  const scale = 2 ** (formants / 12);
  for (const [lo, hi, target] of [[300, 1250, 700], [1300, 3400, 1900]]) {
    let peak = 0, power = 0;
    for (let n = Math.ceil(lo / expected); n * expected <= hi; n++) {
      const step = 2 * Math.PI * n * expected / sampleRate;
      let real = 0, imag = 0;
      for (let i = 0; i < pcm.length; i++) {
        real += pcm[i] * Math.cos(i * step);
        imag += pcm[i] * Math.sin(i * step);
      }
      const magnitude = real * real + imag * imag;
      if (magnitude > power) {
        power = magnitude;
        peak = n * expected;
      }
    }
    // The envelope is only sampled at the output harmonics.
    expect(Math.abs(peak - target * scale), `${target} Hz resonance peaked at ${peak} Hz`).toBeLessThan(expected * 1.1);
  }
}

describe('independent formant control', () => {
  it('keeps a drum onset out of the vowel filter and its ringing tail', () => {
    const width = Math.round(.02 * sr), hit = sr / 2;
    const impulse = new Float32Array(width);
    impulse[0] = .7;
    const renderer = new StretchRenderer({
      sampleRate: sr, samples: [vowel(), new Float32Array(sr)], width,
      hits: Uint32Array.of(hit), attacks: [new Float32Array(width), impulse],
    }, sr);
    const anchor = {time: 0, position: 0, rate: 1.25, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, pitchSemitones: -7, preservesFormants: true, reset: true, revision: 1});
    const output = [new Float32Array(sr / 2), new Float32Array(sr / 2)];
    renderer.render(output, 0);
    const transient = output[1], at = hit / anchor.rate;
    expect(transient[at]).toBeCloseTo(.7, 4);
    // The pitch sampler itself has a short window. No vocal resonance
    // should keep ringing on a channel with only a percussive residual.
    expect(transient.subarray(at + 32).every(x => Math.abs(x) < 1e-6)).toBe(true);
    expectVowel(output[0].subarray(sr * .15, sr * .35), sr, -7, 0);
  });

  it('controls peaks across both channels on a full-scale changing vowel', () => {
    const input = vowel();
    const peak = input.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
    for (let i = 0; i < input.length; i++) input[i] = input[i] / peak * (i < sr / 3 ? .1 : 1);
    const [left, right] = pitchShift([input, input.map(x => -.5 * x)], sr, {
      semitones: -5, preservesFormants: true, formantSemitones: 4,
    });
    expect(left.every((x, i) => Math.abs(x) <= 1 && Math.abs(right[i] + .5 * x) < 1e-5)).toBe(true);
    expect(left.some(x => Math.abs(x) > .3)).toBe(true);
  });

  it.each([-7, 0, 5])('preserves isolated offline percussion beside a filtered voice at %i semitones', semitones => {
    const drum = new Float32Array(sr);
    drum[sr / 2] = .65;
    const [, dry] = pitchShift([vowel(), drum], sr, {semitones});
    const [, wet] = pitchShift([vowel(), drum], sr, {semitones, preservesFormants: true, formantSemitones: 3});
    const difference = wet.reduce((sum, x, i) => sum + (x - dry[i]) ** 2, 0);
    expect(Math.sqrt(difference)).toBeLessThan(.01);
  });

  it('clears filter history on a seek and isolates the new loop from adjacent material', () => {
    const input = vowel();
    input.fill(0, sr / 2, sr * .75);
    const renderer = new StretchRenderer({
      sampleRate: sr, samples: [input], hits: new Uint32Array(0), attacks: [new Float32Array(0)], width: 320,
    }, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    const control = {preservesPitch: true, pitchSemitones: 5, preservesFormants: true, reset: true};
    renderer.update({...control, anchor, revision: 1});
    const output = new Float32Array(sr / 4);
    renderer.render([output], 0);
    expect(output.some(x => Math.abs(x) > .01)).toBe(true);
    const loop = {start: .5, end: .75};
    renderer.update({...control, anchor: {...anchor, time: .25, position: loop.start, loop}, revision: 2});
    for (let pass = 1; pass <= 2; pass++) {
      renderer.render([output], pass * output.length);
      expect(output.every(x => x === 0)).toBe(true);
    }
  });

  it.each([7, -5])('keeps both resonances in place when transposing by %f semitones', semitones => {
    const input = vowel(sr + 17);
    const copy = input.slice();
    const [left, right] = pitchShift([input, input.map(x => -x)], sr, {semitones, preservesFormants: true});
    expect(left).toHaveLength(input.length);
    expect(right).toHaveLength(input.length);
    expect(left.every((x, i) => Number.isFinite(x) && Math.abs(x + right[i]) < 1e-5)).toBe(true);
    expect(input.every((x, i) => x === copy[i])).toBe(true);
    expectVowel(left.subarray(sr * .4, sr * .6), sr, semitones, 0);
  });

  it.each([
    {semitones: 0, preservesFormants: false, formantSemitones: -4.5, shift: -4.5},
    {semitones: 7, preservesFormants: true, formantSemitones: 3.5, shift: 3.5},
    {semitones: -5, preservesFormants: false, formantSemitones: 8, shift: 3},
  ])('moves resonances by $shift semitones at a pitch offset of $semitones',
    ({semitones, preservesFormants, formantSemitones, shift}) => {
      const [out] = pitchShift([vowel()], sr, {semitones, preservesFormants, formantSemitones});
      expectVowel(out.subarray(sr * .4, sr * .6), sr, semitones, shift);
    });

  it('retains the default pitch-following envelope and copies unison without colour', () => {
    const input = vowel();
    const [normal] = pitchShift([input], sr, {semitones: 7});
    const [off] = pitchShift([input], sr, {semitones: 7, preservesFormants: false, formantSemitones: 0});
    expect(normal.every((x, i) => x === off[i])).toBe(true);
    expectVowel(normal.subarray(sr * .4, sr * .6), sr, 7, 7);
    const [neutral] = pitchShift([input], sr, {semitones: 0, preservesFormants: true});
    expect(neutral).not.toBe(input);
    expect(neutral.every((x, i) => x === input[i])).toBe(true);
  });

  it('validates the controls even on a short unshifted input', () => {
    const input = new Float32Array(1);
    for (const formantSemitones of [NaN, Infinity, -Infinity, 12.001, -12.001]) {
      expect(() => pitchShift([input], sr, {semitones: 0, formantSemitones})).toThrow(RangeError);
    }
    expect(() => pitchShift([input], sr, {semitones: 0, preservesFormants: 1 as unknown as boolean})).toThrow(TypeError);
  });

  it('keeps silence silent at the control limits, including incomplete analysis windows', () => {
    for (const formantSemitones of [-12, 12]) {
      for (const length of [0, 1, 13, 573, 4099]) {
        const [out] = pitchShift([new Float32Array(length)], sr, {semitones: 7, preservesFormants: true, formantSemitones});
        expect(out).toHaveLength(length);
        expect(out.every(x => x === 0)).toBe(true);
      }
    }
  });

  it('bypasses formant processing in direct resampling mode', () => {
    const input = vowel(sr / 4);
    const source = {
      sampleRate: sr, samples: [input], hits: new Uint32Array(0), attacks: [new Float32Array(0)], width: 320,
    };
    const renderer = new StretchRenderer(source, sr);
    const anchor = {time: 0, position: 0, rate: 1.5, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: false, pitchSemitones: 7, preservesFormants: true,
      formantSemitones: -4, reset: true, revision: 1});
    const output = new Float32Array(input.length / anchor.rate);
    renderer.render([output], 0);
    const dry = new StretchRenderer(source, sr);
    dry.update({anchor, preservesPitch: false, reset: true, revision: 1});
    const reference = new Float32Array(output.length);
    dry.render([reference], 0);
    expect(output.some(x => Math.abs(x) > .01)).toBe(true);
    expect(output).toEqual(reference);
  });

  it('starts a live formant change from the dry signal without a dropout', () => {
    const input = vowel();
    const renderer = new StretchRenderer({
      sampleRate: sr, samples: [input], hits: new Uint32Array(0), attacks: [new Float32Array(0)], width: 320,
    }, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    const output = new Float32Array(sr);
    renderer.update({anchor, preservesPitch: true, reset: true, revision: 1});
    renderer.render([output.subarray(0, sr / 2)], 0);
    renderer.update({anchor, preservesPitch: true, reset: false, revision: 2, formantSemitones: 4});
    renderer.render([output.subarray(sr / 2)], sr / 2);
    const energy = (data: Float32Array) => data.subarray(sr / 2, sr / 2 + sr / 1000).reduce((sum, x) => sum + x * x, 0);
    expect(energy(output)).toBeGreaterThan(.25 * energy(input));
    expectVowel(output.subarray(sr * .65, sr * .85), sr, 0, 4);
  });

  it('keeps attacks on scheduled beats through a live formant change', () => {
    const width = 320, attacks = new Float32Array(2 * width);
    attacks[0] = attacks[width] = 1;
    const renderer = new StretchRenderer({
      sampleRate: sr, samples: [new Float32Array(2 * sr)], width,
      hits: new Uint32Array([.375 * sr, sr]), attacks: [attacks],
      grid: {bpm: 120, beats: [0, .375, 1, 1.375, 2]},
    }, sr);
    const anchor = {time: .1, position: 0, rate: 1.25, playing: true, loop: null};
    const output = new Float32Array(sr);
    const control = {anchor, preservesPitch: true, pitchSemitones: 7, preservesFormants: true};
    renderer.update({...control, reset: true, revision: 1});
    renderer.render([output.subarray(0, sr * .7)], 0);
    renderer.update({...control, formantSemitones: -3.5, reset: false, revision: 2});
    renderer.render([output.subarray(sr * .7)], sr * .7);
    // At 150 BPM each of the two unequal source intervals lasts 400 ms.
    for (const beat of [.5, .9]) {
      const i = beat * sr;
      expect(Math.abs(output[i])).toBeGreaterThan(.1);
      expect(Math.abs(output[i - 1])).toBeLessThan(Math.abs(output[i]));
      expect(Math.abs(output[i + 1])).toBeLessThan(Math.abs(output[i]));
    }
  });

  it('changes the live envelope without changing pitch, speed or the end frame', () => {
    const rate = 32000, input = vowel(2 * sr);
    const renderer = new StretchRenderer({
      sampleRate: sr, samples: [input], hits: new Uint32Array(0), attacks: [new Float32Array(0)], width: 320,
    }, rate);
    const anchor = {time: 0, position: 0, rate: 1.25, playing: true, loop: null};
    const output = new Float32Array(rate * 2 / anchor.rate);
    const changes = [
      {preservesFormants: false, formantSemitones: 0, shift: 7},
      {preservesFormants: true, formantSemitones: 0, shift: 0},
      {preservesFormants: true, formantSemitones: 3.5, shift: 3.5},
      {preservesFormants: false, formantSemitones: 0, shift: 7},
    ];
    const span = output.length / changes.length;
    for (const [index, {preservesFormants, formantSemitones, shift}] of changes.entries()) {
      renderer.update({anchor, preservesPitch: true, pitchSemitones: 7, preservesFormants, formantSemitones,
        reset: index === 0, revision: index + 1});
      const start = index * span;
      for (let frame = start; frame < start + span; frame += 128) {
        expect(renderer.render([output.subarray(frame, frame + 128)], frame)).toBeUndefined();
      }
      expectVowel(output.subarray(start + rate * .15, start + rate * .35), rate, 7, shift);
    }
    expect(output.every(Number.isFinite)).toBe(true);
    expect(renderer.render([new Float32Array(1)], output.length)).toBe(changes.length);
  });
});
