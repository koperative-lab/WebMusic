import {describe, expect, it} from 'vitest';
import {StretchRenderer, type StretchSource} from '../../src/play/core/stretch-worklet';

function source(rate: number, left: Float32Array): StretchSource {
  return {
    sampleRate: rate, samples: [left, left.map(x => -x)], width: 320,
    hits: new Uint32Array(0), attacks: [new Float32Array(0), new Float32Array(0)],
  };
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

describe('live stretch renderer', () => {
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
    for (const offset of [0, pass, 2 * pass]) {
      expect(left[offset]).toBeCloseTo(.5, 5);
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
});
