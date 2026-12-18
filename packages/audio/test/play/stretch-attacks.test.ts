import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {stretchPlan} from '../../src/play/core/stretch-plan';
import {stretchSource} from '../../src/play/core/stretch-source';
import {StretchRenderer} from '../../src/play/core/stretch-worklet';

const sampleRate = 48000;

describe('stretch attack separation', () => {
  it.each([0, 240, 512])('keeps a sustained channel intact beside an opening hit at %i', frame => {
    const tone = Float32Array.from({length: 9600}, (_, i) => .3 * Math.sin(2 * Math.PI * 220 * i / sampleRate));
    const click = new Float32Array(tone.length);
    click[frame] = .5;
    const partner = new Float32Array(tone.length);
    partner[frame + 9] = -.09;
    const source = stretchSource(createAudioClip({sampleRate, channelData: [tone, click, partner]}));
    expect([...source.hits]).toEqual([frame]);
    expect(source.samples[0].every((x, i) => x === tone[i])).toBe(true);
    expect(source.attacks[1][0]).toBe(click[frame]);
    expect(source.attacks[2][9]).toBe(partner[frame + 9]);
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
