import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {stretchPlan} from '../../src/play/core/stretch-plan';
import {stretchSource} from '../../src/play/core/stretch-source';
import {StretchRenderer, type StretchSource} from '../../src/play/core/stretch-worklet';
import {addAttacks, plainSource} from './stretch-music';

function source(rate: number, left: Float32Array) {
  return plainSource(rate, [left, left.map(x => -x)], 320);
}

function render(renderer: StretchRenderer, output: Float32Array[], first: number, end: number, sizes: number[]) {
  let block = 0;
  for (let frame = first; frame < end;) {
    const next = Math.min(end, frame + sizes[block++ % sizes.length]);
    const revision = renderer.render(output.map(channel => channel.subarray(frame, next)), frame);
    if (revision !== undefined) throw new Error('Unexpected end at frame ' + frame);
    frame = next;
  }
}

// Measure the period in output frames without using the renderer's clock.
function pitch(samples: Float32Array, rate: number, from: number, to: number) {
  const crossings: number[] = [];
  for (let i = Math.max(1, Math.floor(from * rate)); i < Math.floor(to * rate); i++) {
    const a = samples[i - 1], b = samples[i];
    if (a < 0 && b >= 0) crossings.push(i - b / (b - a));
  }
  return rate * (crossings.length - 1) / (crossings[crossings.length - 1] - crossings[0]);
}

// A second channel with one impulse, which marks a place in the source.
function mark(pcm: StretchSource, frame: number) {
  const attack = new Float32Array(pcm.width);
  attack[0] = 1;
  pcm.samples[1] = new Float32Array(pcm.samples[0].length);
  addAttacks(pcm, [frame], [new Float32Array(pcm.width), attack], 2);
}

function loudest(samples: Float32Array) {
  return samples.reduce((best, x, i) => Math.abs(x) > Math.abs(samples[best]) ? i : best, 0);
}

function largestStep(samples: Float32Array) {
  return samples.subarray(1).reduce((max, x, i) => Math.max(max, Math.abs(x - samples[i])), 0);
}

describe('live stretch renderer', () => {
  it('retains high partials when overlapping grains at fractional positions without transposition', () => {
    const sr = 48000;
    const input = Float32Array.from({length: sr}, (_, i) => .5 * Math.sin(2 * Math.PI * 15222 * i / sr));
    const renderer = new StretchRenderer(source(sr, input), sr);
    const anchor = {time: 0, position: 0, rate: .9732, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, revision: 1, reset: true});
    const output = [new Float32Array(sr), new Float32Array(sr)];
    render(renderer, output, 0, sr, [73, 128]);
    const energy = (x: Float32Array) => x.subarray(sr / 5).reduce((sum, sample) => sum + sample * sample, 0);
    const db = 10 * Math.log10(energy(output[0]) / energy(input));
    expect(Math.abs(db)).toBeLessThan(.5);
    expect(output[0].every((value, i) => value === -output[1][i])).toBe(true);
  });

  it.each([3, 6])('finds a shared lag when the active signal moves between %i channels', count => {
    const sr = 48000;
    const pcm = source(sr, new Float32Array(sr));
    while (pcm.samples.length < count) pcm.samples.push(new Float32Array(sr));
    // The front pair is silent at first. After the handoff the old reference
    // goes silent, and the new pair must stay exactly opposite in phase.
    for (let i = 0; i < sr; i++) {
      const sample = .5 * Math.sin(2 * Math.PI * 110 * i / sr);
      if (i < sr / 2) pcm.samples[count - 1][i] = sample;
      else {
        pcm.samples[0][i] = sample;
        pcm.samples[1][i] = -sample;
      }
    }
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1.2, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(sr / anchor.rate));
    render(renderer, output, 0, output[0].length, [128, 127]);
    expect(Math.abs(pitch(output[count - 1], sr, .06, .36) - 110)).toBeLessThan(.2);
    expect(Math.abs(pitch(output[0], sr, .50, .77) - 110)).toBeLessThan(.2);
    expect(output[0].every((x, i) => x === -output[1][i])).toBe(true);
  });

  it('matches a periodic signal even when the nominal comparison stride is one period', () => {
    const sr = 48000;
    const pcm = source(sr, new Float32Array(sr));
    // A 16-frame period places every 16th input sample exactly at zero.
    const tone = Float32Array.from({length: sr}, (_, i) => Math.sin(2 * Math.PI * (i % 16) / 16));
    pcm.samples.push(tone);
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1.2, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(sr / 2));
    render(renderer, output, 0, sr / 2, [128]);
    const error = output[2].reduce((sum, x, i) => sum + (x - tone[i]) ** 2, 0);
    expect(Math.sqrt(error / output[2].length)).toBeLessThan(.03);
  });

  // Grains that meet out of phase cancel some harmonics, however smooth they sound.
  it.each([[.5, 0], [1, 5], [1, 12], [1, 24]])('keeps every harmonic of a bright note at its level at %f× and %i semitones', (rate, pitchSemitones) => {
    const sr = 48000, pitch = 2 ** (pitchSemitones / 12);
    for (const hz of [65.41, 98, 130.81]) {
      const partials = Array.from({length: Math.floor(8000 / hz)}, (_, k) => k + 1), level = .3 / Math.sqrt(partials.length);
      const note = Float32Array.from({length: sr}, (_, i) =>
        level * partials.reduce((sum, k) => sum + Math.sin(2 * Math.PI * hz * k * i / sr + k * k), 0));
      const renderer = new StretchRenderer(source(sr, note), sr);
      const anchor = {time: 0, position: 0, rate, playing: true, loop: null};
      renderer.update({anchor, preservesPitch: true, pitchSemitones, revision: 1, reset: true});
      const output = new Float32Array(sr);
      renderer.render([output], 0);
      for (const k of partials) {
        const step = 2 * Math.PI * hz * k * pitch / sr, length = .4 * sr;
        // The filter of the resampler already thins out what comes near the Nyquist limit.
        if (step > .6 * Math.PI) break;
        let re = 0, im = 0;
        for (let i = 0; i < length; i++) {
          const x = output[.5 * sr + i] * (2 - 2 * Math.cos(2 * Math.PI * i / length)) / length;
          re += x * Math.cos(step * i);
          im += x * Math.sin(step * i);
        }
        expect(20 * Math.log10(Math.hypot(re, im) / level), `harmonic ${k} of ${hz} Hz`).toBeGreaterThan(-.7);
      }
    }
  });

  it.each([
    {preservesPitch: true, rate: 1, sr: 24000, expected: 1000},
    {preservesPitch: false, rate: 2, sr: 48000, expected: 2000},
  ])('rejects aliases at zero shift with an output rate of $sr Hz and speed $rate×',
    ({preservesPitch, rate, sr, expected}) => {
      const sine = (hz: number) => Float32Array.from({length: 48000}, (_, i) => Math.sin(2 * Math.PI * hz * i / 48000));
      const pcm = source(48000, sine(1000));
      pcm.samples[1] = sine(16000);
      const renderer = new StretchRenderer(pcm, sr);
      const anchor = {time: 0, position: 0, rate, playing: true, loop: null};
      renderer.update({anchor, preservesPitch, revision: 1, reset: true});
      const output = pcm.samples.map(() => new Float32Array(sr / rate));
      render(renderer, output, 0, output[0].length, [128]);
      expect(Math.abs(pitch(output[0], sr, .05, .4) - expected)).toBeLessThan(.1);
      expect(output[0].some(x => x > .9)).toBe(true);
      // Both paths consume two input frames per output frame. A 16 kHz
      // input would fold back into the output without a low-pass filter.
      expect(output[1].subarray(100, -100).every(x => Math.abs(x) < .01)).toBe(true);
    });

  it('keeps the downsampling filter engaged while gliding through unison', () => {
    const sr = 24000;
    const pcm = source(48000, Float32Array.from({length: 48000}, (_, i) => Math.sin(2 * Math.PI * i / 3)));
    const renderer = new StretchRenderer(pcm, sr);
    const output = pcm.samples.map(() => new Float32Array(sr));
    for (const [index, pitchSemitones] of [-1, 0, 1, -1].entries()) {
      const anchor = {time: index / 4, position: index / 4, rate: 1, playing: true, loop: null};
      renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: index + 1, reset: !index});
      render(renderer, output, sr * index / 4, sr * (index + 1) / 4, [31, 128]);
    }
    expect(output[0].subarray(100, -1000).every(x => Math.abs(x) < .01)).toBe(true);
  });

  it('uses each local BeatGrid slope for direct resampling', () => {
    const sr = 48000;
    const pcm = source(sr, Float32Array.from({length: 1.5 * sr}, (_, i) => Math.sin(2 * Math.PI * i / 3)));
    pcm.grid = {bpm: 120, beats: [0, 1, 1.5]};
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: false, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(sr));
    render(renderer, output, 0, sr, [127, 128]);
    // 16 kHz is above the effective Nyquist frequency in the first beat
    // (2×), then well within the passband in the second beat (1×).
    expect(output[0].subarray(100, sr / 2 - 1).every(x => Math.abs(x) < .01)).toBe(true);
    expect(output[0].subarray(sr / 2).some(x => x > .8)).toBe(true);
  });

  it.each([[.75, 0], [1.2, 0], [.25, -6], [1, -12]])(
    'keeps the last overlap inside the clip at %f× and %f semitones',
    (rate, pitchSemitones) => {
      const sr = 24000;
      // The last sample is near a peak. Losing either half of the overlap
      // before the transport stops produces a click, even at zero shift.
      const pcm = source(sr, Float32Array.from({length: sr}, (_, i) => Math.cos(2 * Math.PI * 221 * i / sr)));
      pcm.samples[1].fill(.25);
      const renderer = new StretchRenderer(pcm, sr);
      const anchor = {time: 0, position: 0, rate, playing: true, loop: null};
      renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: 1, reset: true});
      const output = pcm.samples.map(() => new Float32Array(sr / rate));
      render(renderer, output, 0, output[0].length, [128, 37]);
      expect(largestStep(output[0].subarray(-sr * .08))).toBeLessThan(.08);
      expect(output[1].every(x => x === .25)).toBe(true);
    },
  );

  it('plays the original samples through a partial final grain at native speed', () => {
    const sr = 24000;
    const pcm = source(sr, Float32Array.from({length: 4013}, (_, i) => i / sr));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(channel => new Float32Array(channel.length));
    render(renderer, output, 0, output[0].length, [128]);
    expect(output[0]).toEqual(pcm.samples[0]);
  });

  it('keeps the first grain audible after seeking less than one hop from the end', () => {
    const sr = 48000;
    const pcm = source(sr, new Float32Array(sr).fill(.25));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 1 - 200 / sr, rate: .5, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(400));
    render(renderer, output, 0, 400, [128]);
    expect(output[0].every(x => x === .25)).toBe(true);
    expect(renderer.render([new Float32Array(1), new Float32Array(1)], 400)).toBe(1);
  });

  it('reflects only the playable tail after a seek with a shifted grain', () => {
    const sr = 48000;
    const pcm = source(sr, new Float32Array(sr).fill(-1).fill(.25, sr - 200));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 1 - 200 / sr, rate: .5, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, pitchSemitones: 24, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(400));
    render(renderer, output, 0, 400, [127, 31]);
    expect(output[0].every(x => x === .25)).toBe(true);
  });

  it('fits the shifted grain to a short clip without falling silent before its end', () => {
    const sr = 48000;
    const pcm = source(sr, new Float32Array(1234).fill(.25));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, pitchSemitones: 24, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(channel => new Float32Array(channel.length));
    render(renderer, output, 0, output[0].length, [128]);
    expect(output[0].every(x => x === .25)).toBe(true);
  });

  it('does not play a second hit beyond the loop end when the residual outpaces the transport', () => {
    const sr = 48000;
    const input = new Float32Array(sr);
    input[4800] = .6;
    input[5088] = .9;
    const renderer = new StretchRenderer(stretchSource(createAudioClip({sampleRate: sr, channelData: [input]})), sr);
    const anchor = {time: 0, position: 0, rate: .5, loop: {start: .05, end: .104}, playing: true};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
    const out = new Float32Array(16000);
    render(renderer, [out], 0, out.length, [128, 31]);
    for (const hit of [9600, 14784]) {
      expect(out[hit]).toBeCloseTo(.6);
      expect(out[hit + 288]).toBe(0);
    }
  });

  it('keeps the pitch of an uninterrupted grain at large loop counts', () => {
    const sr = 96000, outputRate = 48000;
    const input = Float32Array.from({length: sr * 1.5}, (_, i) => Math.sin(2 * Math.PI * 440 * i / sr));
    const renderer = new StretchRenderer(source(sr, input), outputRate);
    const anchor = {time: .1, position: .25, rate: 4, playing: true, session: true, loop: {start: .25, end: 1.15}};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
    // Start exactly 384000 passes later. The 120 ms observation is
    // entirely within one pass, even at 4x transport speed.
    const first = 24 * 3600 * outputRate + outputRate / 10;
    const output = new Float32Array(outputRate * .12);
    for (let i = 0; i < output.length; i += 128) renderer.render([output.subarray(i, i + 128)], first + i);
    expect(Math.abs(pitch(output, outputRate, .01, .11) - 440)).toBeLessThan(1);
  });

  it.each([true, false])('keeps an exact attack on its output frame after 24 hours (session %s)', session => {
    const sr = 96000;
    const pcm = source(sr, new Float32Array(2 * sr));
    pcm.grid = {bpm: 150, beats: [.25, .55, 1.05]};
    // Both paths have advanced by 400 ms of nominal time.
    // Only the independent clock translates that to 300 ms of PCM.
    pcm.width = 1;
    addAttacks(pcm, [sr * (session ? .65 : .55)], [Float32Array.of(.75), Float32Array.of(0)]);
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: .1, position: .25, rate: 4, playing: true, session, loop: {start: .25, end: 1.05}};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
    const output = new Float32Array(128);
    renderer.render([output], 24 * 3600 * sr + sr / 5 - 64);
    const expected = new Float32Array(output.length);
    expected[64] = .75;
    expect(output).toEqual(expected);
  });

  it('uses the transport loop tolerance for a hit just before a fractional restart', () => {
    const sr = 48000;
    const input = new Float32Array(sr);
    input[sr - 1] = .75;
    const pcm = stretchSource(createAudioClip({sampleRate: sr, channelData: [input]}));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 1 - (8 + 1e-6) / sr, rate: 2, loop: {start: 0, end: 1}, playing: true};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
    const output = new Float32Array(6);
    renderer.render([output], 0);
    expect(output).toEqual(Float32Array.of(0, 0, 0, .75, 0, 0));
  });

  it.each(['linear', 'loop', 'grid', 'session'])('keeps a final-frame attack when a fast pass steps over it (%s)', mode => {
    const looping = mode === 'loop';
    const sr = 48000, end = sr / 4;
    const quiet = new Float32Array(looping ? sr : end);
    const hit = quiet.slice();
    hit[end - 1] = .6;
    if (looping) hit[end + 1] = .9;
    const pcm = stretchSource(createAudioClip({sampleRate: sr, channelData: [quiet, quiet, hit]}));
    // A local beat takes twice its nominal duration. A Session that
    // already maps its positions to source seconds must ignore this warp.
    if (mode === 'grid' || mode === 'session') pcm.grid = {beats: [0, .25], bpm: 480};
    const renderer = new StretchRenderer(pcm, sr);
    const loop = looping ? {start: .125, end: end / sr} : null;
    const anchor = {time: 0, position: 0, rate: mode === 'grid' ? 1 : 2, loop, playing: true, session: mode === 'session'};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch: true});
    const length = looping ? end : end / 2;
    const output = pcm.samples.map(() => new Float32Array(length));
    render(renderer, output, 0, length, [37, 128]);
    const expected = new Float32Array(length);
    expected[end / 2 - 1] = .6;
    if (looping) expected[3 * end / 4 - 1] = expected[end - 1] = .6;
    expect(output[2][end / 2 - 1]).toBe(hit[end - 1]);
    expect(output[2].every((x, i) => x === expected[i])).toBe(true);
    expect(output[0].every(x => x === 0)).toBe(true);
  });

  it.each([true, false])('keeps residual filter taps inside loop and seek boundaries (preservesPitch %s)', preservesPitch => {
    const sr = 48000;
    const pcm = source(sr, new Float32Array(sr));
    const residual = new Float32Array(pcm.width);
    residual[0] = residual[193] = .9;
    addAttacks(pcm, [4799], [residual, residual]);
    for (const loop of [{start: .1, end: .104}, null]) {
      const renderer = new StretchRenderer(pcm, sr);
      const anchor = {time: 0, position: .1, rate: 2, loop, playing: true};
      renderer.update({anchor, revision: 1, reset: true, pitchSemitones: 12, preservesPitch});
      const out = new Float32Array(loop ? 240 : 32);
      render(renderer, [out, out.slice()], 0, out.length, [37, 128]);
      expect(out.every(x => x === 0)).toBe(true);
    }
  });

  it.each([true, false])('keeps a residual at a fractional loop start (preservesPitch %s)', preservesPitch => {
    const sr = 44100, loop = {start: .125, end: .25};
    const pcm = source(sr, new Float32Array(sr));
    const first = Math.round(loop.start * sr);
    const residual = new Float32Array(pcm.width).fill(-1).fill(.25, 10);
    addAttacks(pcm, [first - 10], [residual, residual]);
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: loop.start, rate: 1, loop, playing: true};
    renderer.update({anchor, revision: 1, reset: true, preservesPitch});
    const out = new Float32Array(64);
    render(renderer, [out, out.slice()], 0, out.length, [64]);
    expect(out.every(x => x === .25)).toBe(true);
  });

  it.each([5, 24])('protects a delayed attack at +%i semitones without gating a sustained channel', pitchSemitones => {
    const sr = 48000;
    const held = Float32Array.from({length: sr}, (_, i) => .25 * Math.sin(2 * Math.PI * 220 * i / sr));
    const delayed = Float32Array.from({length: sr}, (_, i) => i < sr / 2 ? 0 : .5 * Math.sin(2 * Math.PI * 440 * i / sr));
    const pcm = stretchSource(createAudioClip({sampleRate: sr, channelData: [held, delayed]}));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: .5, loop: null, playing: true};
    renderer.update({anchor, revision: 1, reset: true, pitchSemitones, preservesPitch: true});
    const out = pcm.samples.map(() => new Float32Array(sr + 2400));
    render(renderer, out, 0, out[0].length, [37, 128]);
    expect(out[0].subarray(sr - 1200, sr).some(x => x > .1)).toBe(true);
    expect(out[1].subarray(0, sr).every(x => x === 0)).toBe(true);
    const attack = out[1].subarray(sr, sr + Math.floor(360 / 2 ** (pitchSemitones / 12)));
    expect(attack.some(x => x > .4)).toBe(true);
    expect(attack.every(x => Math.abs(x) < .51)).toBe(true);
  });

  it('places transposed attacks on the transport clock and isolates adjacent packed residuals', () => {
    const sr = 24000;
    const pcm = source(sr, new Float32Array(sr));
    const pair = new Float32Array(2 * pcm.width).fill(.5, 0, pcm.width).fill(-.5, pcm.width);
    addAttacks(pcm, [3000, 18000], [pair, pair.map(x => -x)]);
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1.5, playing: true, loop: null};
    renderer.update({anchor, pitchSemitones: 12, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(sr / anchor.rate));
    render(renderer, output, 0, output[0].length, [37, 128]);
    for (const [index, hit] of pcm.hits.entries()) {
      const start = hit / anchor.rate, end = start + pcm.width / 2;
      expect(output[0][start - 1]).toBe(0);
      expect(output[0].subarray(start, end).every(x => x === (index ? -.5 : .5))).toBe(true);
      expect(output[0][end]).toBe(0);
    }
  });

  it.each([[-24, .75, 44100], [-7.5, 1, 48000], [7, 1.25, 44100], [24, 1.5, 48000]])(
    'shifts %f semitones at %f× from %i Hz while keeping the transport end and stereo phase',
    (pitchSemitones, rate, inputRate) => {
      const sr = 48000;
      const pcm = source(inputRate, Float32Array.from({length: 2 * inputRate}, (_, i) =>
        Math.sin(2 * Math.PI * 220 * i / inputRate)));
      const renderer = new StretchRenderer(pcm, sr);
      const anchor = {time: 0, position: 0, rate, playing: true, loop: null};
      renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: 1, reset: true});
      const end = Math.ceil(2 * sr / rate);
      const output = pcm.samples.map(() => new Float32Array(end));
      render(renderer, output, 0, end, [17, 128, 512]);
      expect(renderer.render([new Float32Array(1), new Float32Array(1)], end)).toBe(1);
      const [left, right] = output;
      expect(left.every((x, i) => Number.isFinite(x) && x === -right[i])).toBe(true);
      const expected = 220 * 2 ** (pitchSemitones / 12);
      expect(Math.abs(pitch(left, sr, .15, 1.1) - expected)).toBeLessThan(.4);
    },
  );

  it('rejects frequencies above the shifted Nyquist limit without silencing the other channel', () => {
    const sr = 24000;
    const sine = (hz: number) => Float32Array.from({length: sr}, (_, i) => Math.sin(2 * Math.PI * hz * i / sr));
    const pcm = source(sr, sine(400));
    pcm.samples[1] = sine(8000);
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, pitchSemitones: 12, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(sr));
    render(renderer, output, 0, sr, [128]);
    // Without anti-aliasing the shifted 16 kHz tone folds back to 8 kHz.
    const [left, right] = output.map(channel => channel.subarray(sr / 4, 3 * sr / 4));
    expect(left.some(x => x > .5)).toBe(true);
    expect(Math.sqrt(right.reduce((sum, x) => sum + x * x, 0) / right.length)).toBeLessThan(.01);
  });

  it.each([[96000, 24000], [192000, 8000]])(
    'rejects aliases when transposing two octaves from %i Hz to %i Hz',
    (inputRate, outputRate) => {
      const tone = (hz: number) => Float32Array.from({length: inputRate / 4}, (_, i) =>
        Math.sin(2 * Math.PI * hz * i / inputRate));
      // After transposition these reach 45% and 115% of output Nyquist.
      const pcm = source(inputRate, tone(.45 * outputRate / 8));
      pcm.samples[1] = tone(1.15 * outputRate / 8);
      const renderer = new StretchRenderer(pcm, outputRate);
      const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
      renderer.update({anchor, pitchSemitones: 24, preservesPitch: true, revision: 1, reset: true});
      const output = pcm.samples.map(() => new Float32Array(outputRate / 4));
      render(renderer, output, 0, output[0].length, [128]);
      const [pass, stop] = output.map(channel => {
        const mid = channel.subarray(outputRate / 20, -outputRate / 20);
        return Math.sqrt(mid.reduce((sum, x) => sum + x * x, 0) / mid.length);
      });
      expect(stop).toBeLessThan(.005);
      expect(pass).toBeGreaterThan(.6);
    },
  );

  it('retunes a held note between grain boundaries without restarting its waveform', () => {
    const sr = 48000;
    const pcm = source(sr, Float32Array.from({length: 2 * sr}, (_, i) => Math.sin(2 * Math.PI * 220 * i / sr)));
    const renderer = new StretchRenderer(pcm, sr);
    const output = pcm.samples.map(() => new Float32Array(sr * 2));
    const changes = [[0, 0], [20039, 12], [40717, -12], [62903, 3.5]];
    for (const [index, [first, pitchSemitones]] of changes.entries()) {
      const end = changes[index + 1]?.[0] ?? sr * 2;
      const anchor = {time: first / sr, position: first / sr, rate: 1, playing: true, loop: null};
      renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: index + 1, reset: !index});
      render(renderer, output, first, end, [128]);
      const measured = pitch(output[0], sr, first / sr + .08, end / sr - .08);
      expect(Math.abs(measured - 220 * 2 ** (pitchSemitones / 12))).toBeLessThan(.4);
    }
    // The steepest slope of this unit sine at 440 Hz is 0.058 per frame.
    expect(largestStep(output[0])).toBeLessThan(.1);
  });

  it('avoids a jump when an upward-shifted grain reaches a nonzero clip edge before the end', () => {
    const sr = 48000;
    // The source ends at a peak, so dropping a grain early is audible.
    const pcm = source(sr, Float32Array.from({length: 2 * sr}, (_, i) => Math.sin(2 * Math.PI * 221.125 * i / sr)));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, pitchSemitones: 24, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(sr * 2));
    render(renderer, output, 0, sr * 2, [128]);
    // The transposed sine itself moves by at most 0.116 per frame.
    const tail = output[0].subarray(-sr * .05);
    expect(tail.some(x => x > .5)).toBe(true);
    expect(largestStep(tail)).toBeLessThan(.18);
  });

  it.each([[1, -3.5], [.75, 0], [1.5, 0]])(
    'keeps a clean loop continuous at %f× and %f semitones', (rate, pitchSemitones) => {
    const sr = 48000;
    // The half-second loop contains exactly 110 cycles before shifting.
    const pcm = source(sr, Float32Array.from({length: sr / 2}, (_, i) => Math.sin(2 * Math.PI * 220 * i / sr)));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate, playing: true, loop: {start: 0, end: .5}};
    renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: 1, reset: true});
    const output = pcm.samples.map(() => new Float32Array(sr / rate));
    render(renderer, output, 0, output[0].length, [128]);
    const [left] = output;
    expect(Math.abs(pitch(left, sr, .55 / rate, .95 / rate) - 220 * 2 ** (pitchSemitones / 12))).toBeLessThan(.4);
    expect(largestStep(left)).toBeLessThan(.06);
  });

  it('repeats a transposed irregular BeatGrid on the original loop schedule', () => {
    const sr = 24000, loop = {start: .125, end: .75};
    const data = new Float32Array(sr).fill(-1);
    for (let i = loop.start * sr; i < loop.end * sr; i++) {
      data[i] = .5 * Math.cos(2 * Math.PI * 224 * (i / sr - loop.start));
    }
    const pcm = source(sr, data);
    pcm.grid = {bpm: 120, beats: [loop.start, .5, loop.end]};
    mark(pcm, .5 * sr);
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: loop.start, rate: 1.25, playing: true, loop};
    renderer.update({anchor, pitchSemitones: 12, preservesPitch: true, revision: 1, reset: true});
    const pass = .8 * sr;
    const output = pcm.samples.map(() => new Float32Array(3 * pass));
    render(renderer, output, 0, 3 * pass, [129, 31, 128]);
    const [left, right] = output;
    expect(left.every(x => Math.abs(x) < .51)).toBe(true);
    // The tone goes on across the seam, at any phase. The beat is on time.
    expect(largestStep(left)).toBeLessThan(1.1 * Math.PI * 448 / sr);
    for (const start of [0, pass, 2 * pass]) {
      const segment = left.subarray(start, start + pass);
      expect(loudest(right.subarray(start, start + pass))).toBe(.4 * sr);
      expect(Math.abs(pitch(segment, sr, .08, .32) - 448)).toBeLessThan(.4);
      expect(Math.abs(pitch(segment, sr, .48, .72) - 448)).toBeLessThan(.4);
    }
  });

  it('keeps the preceding frames when a rate message arrives ahead of its anchor', () => {
    const sr = 24000;
    const pcm = source(sr, Float32Array.from({length: sr}, (_, i) => i / sr));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: false, revision: 1, reset: true});
    renderer.update({anchor: {...anchor, time: .1, position: .1, rate: 2}, preservesPitch: false, revision: 2, reset: false});
    const out = pcm.samples.map(() => new Float32Array(sr / 4));
    render(renderer, out, 0, sr / 4, [127, 240]);
    expect(out[0][sr / 20]).toBeCloseTo(.05);
    expect(out[0][sr / 10]).toBeCloseTo(.1);
    expect(out[0][sr / 5]).toBeCloseTo(.3);
  });

  it('falls silent a tenth of a second after a Session has parked it, whatever was to come', () => {
    const sr = 48000, renderer = new StretchRenderer(source(sr, new Float32Array(sr).fill(.5)), sr);
    const anchor = {time: 0, position: .1, rate: .8, playing: true, loop: null}, same = {preservesPitch: true, revision: 1, reset: false};
    renderer.update({...same, anchor, reset: true});
    const output = [new Float32Array(sr / 2), new Float32Array(sr / 2)];
    render(renderer, output, 0, 4800, [128]);
    renderer.update({...same, anchor: {...anchor, time: .12, position: .196, rate: 1.2}});
    renderer.update({...same, anchor: {...anchor, time: .1, position: .18, playing: false}});
    render(renderer, output, 4800, sr / 2, [128]);
    expect(output[0].subarray(0, 9600).every(x => Math.abs(x - .5) < 1e-3)).toBe(true);
    expect(output[0].subarray(9728).every(x => x === 0)).toBe(true);
  });

  // A Session loop can end behind the clip.
  it.each([['takes up a new speed', true, .19], ['falls silent without a new anchor', false, .3]])('%s while the transport is behind the clip', (_what, playing, until) => {
    const sr = 48000, renderer = new StretchRenderer(source(sr, new Float32Array(sr).fill(.5)), sr);
    const anchor = {session: true, time: 0, position: .98, rate: 1, playing: true, loop: {start: .5, end: 1.1}};
    const same = {preservesPitch: false, revision: 1, reset: false};
    renderer.update({...same, anchor, reset: true});
    const output = [new Float32Array(.3 * sr), new Float32Array(.3 * sr)];
    render(renderer, output, 0, 480, [128]);
    renderer.update({...same, anchor: playing ? {...anchor, time: .05, position: 1.03, rate: .5} : {...anchor, playing}});
    render(renderer, output, 480, output[0].length, [128]);
    expect(output[0].subarray(0, 950).every(x => Math.abs(x - .5) < 1e-3)).toBe(true);
    expect(output[0].subarray(970, until * sr - 10).every(x => x === 0)).toBe(true);
    expect(output[0].subarray(until * sr + 10).every(x => Math.abs(x - .5) < 1e-3)).toBe(true);
  });

  // The host hears of the end a moment later. Until then it can set a loop.
  it.each([true, false])('starts anew in a loop that is set after the end of the clip (preservesPitch %s)', preservesPitch => {
    const sr = 48000, input = Float32Array.from({length: sr / 2}, (_, i) => .5 * Math.cos(2 * Math.PI * 220 * i / sr));
    const renderer = new StretchRenderer(source(sr, input), sr), block = [new Float32Array(128), new Float32Array(128)];
    const anchor = {time: 0, position: .49, rate: 1.3, playing: true, loop: null};
    renderer.update({anchor, preservesPitch, revision: 1, reset: true});
    let start = 128;
    while (renderer.render(block, start - 128) === undefined) start += 128;
    renderer.update({anchor: {...anchor, time: start / sr, position: .2, loop: {start: .1, end: .4}}, preservesPitch, revision: 2, reset: false});
    const output = [new Float32Array(start + sr), new Float32Array(start + sr)];
    render(renderer, output, start, start + sr, [128]);
    expect(output[0].every(Number.isFinite)).toBe(true);
    expect(output[0][start]).toBeCloseTo(input[.2 * sr], 4);
    expect(output[0].subarray(-sr / 100).some(x => x > .45)).toBe(true);
  });

  it.each([[44100, 48000], [48000, 44100]])(
    'changes speed during a held note at %i Hz into a %i Hz context without changing pitch',
    (inputRate, outputRate) => {
      const hz = 440;
      const pcm = source(inputRate, Float32Array.from({length: 2 * inputRate}, (_, i) =>
        Math.sin(2 * Math.PI * hz * i / inputRate)));
      const split = outputRate / 2 + 37;
      const time = split / outputRate;
      function play(sizes: number[]) {
        const renderer = new StretchRenderer(pcm, outputRate);
        const channels = pcm.samples.map(() => new Float32Array(outputRate));
        const anchor = {time: 0, position: 0, rate: .75, playing: true, loop: null};
        renderer.update({anchor, preservesPitch: true, revision: 1, reset: true});
        render(renderer, channels, 0, split, sizes);
        renderer.update({
          anchor: {...anchor, time, position: .75 * time, rate: 1.5},
          preservesPitch: true, revision: 2, reset: false,
        });
        render(renderer, channels, split, outputRate, sizes);
        // Pitch alone cannot tell whether the speed change was applied.
        // Count the remaining source seconds at the new rate until EOF.
        const end = Math.ceil(split + (2 - .75 * time) * outputRate / 1.5);
        const tail = channels.map(() => new Float32Array(end - outputRate));
        expect(renderer.render(tail, outputRate)).toBeUndefined();
        expect(renderer.render([new Float32Array(1), new Float32Array(1)], end)).toBe(2);
        return channels;
      }
      const [left, right] = play([128]);
      const [irregular] = play([17, 255, 64, 1021]);
      expect(left.every((x, i) => x === irregular[i] && x === -right[i])).toBe(true);
      for (const [from, to] of [[.05, .45], [.4, .6], [.55, .95]]) {
        expect(Math.abs(pitch(left, outputRate, from, to) - hz)).toBeLessThan(.1);
      }
      const jump = left.subarray(1).reduce((max, x, i) => Math.max(max, Math.abs(x - left[i])), 0);
      expect(jump).toBeLessThan(.09);
    },
  );

  it('keeps overlap continuity when a slowdown reaches the processor one block late', () => {
    const sr = 48000;
    const pcm = source(sr, Float32Array.from({length: 2 * sr}, (_, i) => Math.sin(2 * Math.PI * 440 * i / sr)));
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: 0, rate: 1.5, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, reset: true, revision: 1});
    const output = pcm.samples.map(() => new Float32Array(sr));
    const delivery = sr / 2 + 128;
    render(renderer, output, 0, delivery, [128]);
    // A late rate anchor can move the source target backwards by a few
    // samples. This correction must not restart the waveform like a seek.
    renderer.update({
      anchor: {...anchor, time: .5, position: .75, rate: .75},
      preservesPitch: true, reset: false, revision: 2,
    });
    render(renderer, output, delivery, sr, [128]);
    const [left] = output;
    expect(Math.abs(left[delivery] - left[delivery - 1])).toBeLessThan(.09);
    expect(Math.abs(pitch(left, sr, .4, .6) - 440)).toBeLessThan(.1);
  });

  it('repeats the warped loop on the same beat without reading adjacent material', () => {
    const sr = 24000;
    const loop = {start: .125, end: .75};
    const wave = new Float32Array(sr).fill(-1);
    for (let i = sr * loop.start; i < sr * loop.end; i++) {
      wave[i] = .5 * Math.cos(2 * Math.PI * 220 * (i / sr - loop.start));
    }
    const pcm = source(sr, wave);
    pcm.grid = {bpm: 120, beats: [loop.start, .5, loop.end]};
    const renderer = new StretchRenderer(pcm, sr);
    const anchor = {time: 0, position: loop.start, rate: 1.25, playing: true, loop};
    renderer.update({anchor, preservesPitch: true, reset: true, revision: 1});
    // Both source beat spans (.375 s and .25 s) occupy .4 s each.
    const pass = sr * .8;
    const output = pcm.samples.map(() => new Float32Array(3 * pass));
    render(renderer, output, 0, 3 * pass, [31, 128, 333]);
    const [left, right] = output;
    expect(left.every((x, i) => Math.abs(x) <= .5 && x === -right[i])).toBe(true);
    expect(largestStep(left)).toBeLessThan(1.1 * Math.PI * 220 / sr);
    for (const offset of [0, pass, 2 * pass]) {
      // Whole cycles of the tone fill a pass, so its phase returns with the beat.
      expect(left[offset]).toBeCloseTo(.5, 3);
      const segment = left.subarray(offset, offset + pass);
      expect(Math.abs(pitch(segment, sr, .05, .35) - 220)).toBeLessThan(.1);
      expect(Math.abs(pitch(segment, sr, .45, .75) - 220)).toBeLessThan(.1);
    }
  });

  it.each([[44100, .75], [48000, .75], [48000, 2]])(
    'keeps a constant loop seamless across overlapping grains at %i Hz and %f×',
    (sr, rate) => {
      // At 44.1 kHz the first source frame falls halfway between samples.
      // Both zero padding and blending with the adjacent -1 are audible.
      const loop = {start: .125, end: .75};
      const wave = new Float32Array(sr).fill(-1);
      wave.fill(.5, Math.round(loop.start * sr), Math.round(loop.end * sr));
      const renderer = new StretchRenderer(source(sr, wave), sr);
      const anchor = {time: 0, position: loop.start, rate, playing: true, loop};
      renderer.update({anchor, preservesPitch: true, revision: 1, reset: true});
      const frames = Math.ceil(3 * sr * (loop.end - loop.start) / rate);
      const output = [new Float32Array(frames), new Float32Array(frames)];
      render(renderer, output, 0, frames, [128, 235, 64]);
      expect(output[0].every(x => x === .5)).toBe(true);
    },
  );

  it('goes on after a broken sample in the recording', () => {
    const sr = 44100, wave = Float32Array.from({length: sr}, (_, i) => .2 * Math.sin(i * .05) + .6 * Math.exp(-(i % 11025) / 400) * Math.sin(i * .3));
    wave[10000] = NaN;
    // The attacks after it are found as well.
    expect([...stretchPlan([wave], sr).hits].filter(frame => frame > 10500)).toHaveLength(3);
    const clip = createAudioClip({sampleRate: sr, channelData: [wave]});
    const renderer = new StretchRenderer(stretchSource(clip), sr), output = [new Float32Array(sr / 2)];
    const anchor = {time: 0, position: 0, rate: 1, playing: true, loop: null};
    renderer.update({anchor, preservesPitch: true, pitchSemitones: 3, preservesFormants: true, revision: 1, reset: true});
    render(renderer, output, 0, sr / 2, [128]);
    expect(output[0].every(Number.isFinite)).toBe(true);
    expect(Math.max(...output[0].subarray(sr / 4))).toBeGreaterThan(.1);
    expect(clip.channelData(0)![10000]).toBeNaN();
  });
});
