import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {stretchPlan} from '../../src/play/core/stretch-plan';
import {stretchSource} from '../../src/play/core/stretch-source';
import {StretchRenderer} from '../../src/play/core/stretch-worklet';

const sampleRate = 48000;

describe('stretch attack separation', () => {
  it.each([44100, 48000])('keeps a chord audible up to a new attack in a slowed loop at %i Hz', sr => {
    // The chord has no single repeating period within the prediction window.
    const partials = [278, 441, 519, 623];
    const chord = Float32Array.from({length: sr / 2}, (_, i) =>
      partials.reduce((sum, hz) => sum + .04 * Math.sin(2 * Math.PI * hz * i / sr), 0));
    const hit = Math.round(sr * .22841);
    chord[hit] += .8;
    const pcm = stretchSource(createAudioClip({sampleRate: sr, channelData: [chord, chord.map(x => -x)]}));
    const renderer = new StretchRenderer(pcm, sampleRate);
    const anchor = {time: 0, position: 0, rate: .75, playing: true, loop: {start: 0, end: .5}};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
    const pass = sampleRate * .5 / anchor.rate;
    const left = new Float32Array(2 * pass), right = left.slice();
    for (let i = 0; i < left.length; i += 128) {
      renderer.render([left.subarray(i, i + 128), right.subarray(i, i + 128)], i);
    }
    expect(left.every((x, i) => x === -right[i])).toBe(true);
    for (const start of [0, pass]) {
      const at = start + Math.ceil(hit * sampleRate / sr / anchor.rate);
      expect(left[at]).toBeGreaterThan(.5);
      expect(left.subarray(start, at).some(x => Math.abs(x) > .5)).toBe(false);
      // Both overlap reads can reach the separated region before the clock.
      for (let i = at - 960; i < at; i += 48) {
        expect(left.subarray(i, i + 48).some(x => Math.abs(x) > .001)).toBe(true);
      }
    }
  });

  it('does not reflect a previous sound across a short rest on one stereo channel', () => {
    const hit = sampleRate / 4;
    const left = Float32Array.from({length: hit * 2}, (_, i) => .05 * Math.sin(i * .05 + i * i * .00001));
    const right = left.slice();
    right.fill(0, hit - 240);
    left[hit] = right[hit] = 1;
    const pcm = stretchSource(createAudioClip({sampleRate, channelData: [left, right]}));
    expect([...pcm.hits]).toEqual([hit]);
    expect(pcm.samples[0].subarray(hit, hit + 480).some(x => Math.abs(x) > .01)).toBe(true);
    expect(pcm.samples[1].subarray(hit, hit + 480).every(x => x === 0)).toBe(true);
    const renderer = new StretchRenderer(pcm, sampleRate);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
    const output = [new Float32Array(left.length), new Float32Array(right.length)];
    renderer.render(output, 0);
    for (const [c, input] of [left, right].entries()) {
      expect(output[c].every((x, i) => Math.abs(x - input[i]) < 1e-6)).toBe(true);
    }
  });

  it.each([0, 240, 512])('keeps a sustained channel intact beside an opening hit at %i', frame => {
    const tone = Float32Array.from({length: 9600}, (_, i) => .3 * Math.sin(2 * Math.PI * 220 * i / sampleRate));
    const click = new Float32Array(tone.length);
    click[frame] = .5;
    const partner = new Float32Array(tone.length);
    partner[frame + 9] = -.09;
    const source = stretchSource(createAudioClip({sampleRate, channelData: [tone, click, partner]}));
    expect([...source.hits]).toEqual([frame]);
    expect(source.samples[0].every((x, i) => x === tone[i])).toBe(true);
    // The packed frames start a margin before the hit.
    expect(source.attacks[1][source.margin!]).toBe(click[frame]);
    expect(source.attacks[2][source.margin! + 9]).toBe(partner[frame + 9]);
  });

  it('finds the next quiet onset after silent windows and keeps alternating tracks separate', () => {
    const left = new Float32Array(sampleRate), right = left.slice();
    left[216] = 1;
    right[21039] = -.005;
    left[sampleRate - 1] = .003;
    const plan = stretchPlan([left, right], sampleRate);
    expect([...plan.hits]).toEqual([216, 21039, sampleRate - 1]);
    expect([...plan.masks]).toEqual([1, 2, 1]);
    expect([...plan.lags]).toEqual([0, 0, 0]);
  });

  function recording(noise: number, level: number) {
    const start = sampleRate / 2;
    let state = 1;
    const noisy = Float32Array.from({length: sampleRate}, (_, i) => {
      state = state * 16807 % 2147483647;
      return i < start ? noise * (state / 1073741824 - 1) : level * Math.sin(2 * Math.PI * 440 * (i - start) / sampleRate);
    });
    return noisy;
  }

  it('leaves audible backgrounds and low-contrast attacks outside the quiet guard', () => {
    for (const pcm of [recording(.0002, .5), recording(.00003, .025)]) {
      const plan = stretchPlan([pcm], sampleRate);
      expect(plan.hits.length).toBe(1);
      expect(plan.quietFrames).toBeUndefined();
    }
  });

  it('reproduces original floor samples at unity and interpolates through zero values', () => {
    const noisy = recording(.00003, .5);
    noisy[0] = 0;
    const pcm = stretchSource(createAudioClip({sampleRate, channelData: [noisy]}));
    const renderer = new StretchRenderer(pcm, sampleRate);
    for (const rate of [1, .5]) {
      const anchor = {time: 0, position: 0, rate, loop: null, playing: true};
      renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
      const output = new Float32Array(128);
      renderer.render([output], 0);
      expect(output[1]).toBe(noisy[1] * rate);
    }
  });

  it('retains the noise floor without leaking the next note when shifting up two octaves', () => {
    const noisy = recording(.00003, .5);
    const pcm = stretchSource(createAudioClip({sampleRate, channelData: [noisy]}));
    const renderer = new StretchRenderer(pcm, sampleRate);
    const anchor = {time: 0, position: 0, rate: .5, loop: null, playing: true};
    renderer.update({anchor, revision: 1, reset: true, pitchSemitones: 24, preservesPitch: true});
    const output = new Float32Array(sampleRate + 256);
    for (let i = 0; i < output.length; i += 128) renderer.render([output.subarray(i, i + 128)], i);
    const rest = output.subarray(sampleRate - 4800, sampleRate);
    expect(rest.every(x => Math.abs(x) < .0001)).toBe(true);
    expect(rest.some(x => Math.abs(x) > .000005)).toBe(true);
    expect(output.subarray(sampleRate).some(x => x > .4)).toBe(true);
  });
});
