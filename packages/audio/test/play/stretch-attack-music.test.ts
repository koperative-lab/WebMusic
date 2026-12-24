import {describe, expect, it} from 'vitest';
import {largestStep} from './stretch-context';
import {chord, groove, joined, level, noise, stretched} from './stretch-music';

const sr = 48000;
const settings = [[.25, 0], [.5, 0], [.8, 0], [.9, 0], [1.25, 0], [1, 3], [1, -5], [.75, 7]];

// The quietest four milliseconds in a stretch of sound.
function quietest(data: Float32Array, from: number, to: number) {
  let least = Infinity;
  for (let i = Math.round(from); i + 192 < to; i += 24) least = Math.min(least, level([data], i, i + 192));
  return least;
}

function peak(data: Float32Array) {
  return data.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
}

describe('attacks of stretched music', () => {
  it.each(settings)('leave no hole between two strokes over a chord at %f× and %i semitones', (rate, pitchSemitones) => {
    for (const gap of [12, 22, 26, 30, 35, 39, 45, 60]) {
      const data = chord(sr, 1), random = noise(7), strokes = [.4, .4 + gap / 1000].map(time => Math.round(time * sr));
      for (const first of strokes) for (let i = 0; i < .012 * sr; i++) data[first + i] += .5 * random() * Math.exp(-i / (.003 * sr));
      const [output] = stretched([data], sr, .7 / rate, {rate, pitchSemitones}).output;
      const own = quietest(data, .3 * sr, .6 * sr);
      expect(quietest(output, .37 * sr / rate, .55 * sr / rate), `${gap} ms`).toBeGreaterThan(own - 6);
      for (const first of strokes) {
        const at = first / rate;
        expect(largestStep(output, Math.round(at) - 48, Math.round(at) + 96), `${gap} ms`)
          .toBeLessThan(1.3 * largestStep(data, first - 48, first + 96));
      }
    }
  });

  it.each(settings)('let a hat come shortly after a kick without a click at %f× and %i semitones', (rate, pitchSemitones) => {
    for (const gap of [12, 24, 30, 40, 60]) {
      const data = new Float32Array(sr), random = noise(3), kick = .3 * sr, hat = kick + gap * sr / 1000;
      for (let i = 0; i < .35 * sr; i++) {
        const t = i / sr;
        data[kick + i] += .8 * Math.sin(2 * Math.PI * (55 * t + 2.2 * (1 - Math.exp(-t / .02)))) * Math.exp(-t / .12) * Math.min(1, i / 24);
      }
      for (let i = 0; i < .03 * sr; i++) data[hat + i] += .12 * random() * Math.exp(-i / (.006 * sr));
      const [output] = stretched([data], sr, .7 / rate, {rate, pitchSemitones}).output, at = Math.round(hat / rate);
      expect(largestStep(output, at - 48, at + 96), `${gap} ms`).toBeLessThan(1.7 * largestStep(data, hat - 48, hat + 96));
    }
  });

  // The formant filter does not see the onset, but the held note must not leave it at once.
  it.each([[1, 4], [1, -4], [.8, 4], [1.25, -4]])('join a held note without a click at %f× with formants moved by %i semitones', (rate, formantSemitones) => {
    for (const first of [19200, 19300, 19406]) {
      const data = joined(sr, .7, first);
      const {output: [output], hits} = stretched([data], sr, .5 / rate, {rate, formantSemitones}), at = Math.round(hits[0] / rate);
      expect(hits[0] - first).toBeLessThan(48);
      expect(largestStep(output, at - 96, at + 24), `${first}`).toBeLessThan(2.5 * largestStep(data, first - 480, first + 48));
    }
  });

  // Every sound breaks off shortly before the next stroke, as in chopped drums.
  it.each(settings)('leave a rest before them at its own length at %f× and %i semitones', (rate, pitchSemitones) => {
    for (const rest of [3, 10]) {
      const random = noise(17), strokes = Array.from({length: 12}, (_, k) => Math.round((.1 + .127 * k) * sr));
      const data = new Float32Array(1.7 * sr);
      strokes.forEach((first, k) => {
        const end = (strokes[k + 1] ?? data.length) - rest * sr / 1000;
        for (let i = first; i < end; i++) data[i] = (.12 + .4 * Math.exp((first - i) / 300)) * random();
      });
      const {output: [output], hits} = stretched([data], sr, 1.6 / rate, {rate, pitchSemitones});
      expect([...hits]).toEqual(expect.arrayContaining(strokes.slice(1).map(first => expect.toSatisfy((hit: number) => Math.abs(hit - first) < 24))));
      for (const first of strokes.slice(1, -1)) {
        let at = Math.round(first / rate) - 2;
        while (Math.abs(output[at - 1]) < .002) at--;
        // Its own length, and the fade out into it.
        expect(first / rate - at, `${rest} ms at ${first}`).toBeLessThan((rest / rate + 1) * sr / 1000);
      }
    }
  });

  // A drum hit replaces a sound that has no period. It is not added to one.
  it.each([[.5, 0], [.75, 0], [.9, 0], [1.1, 0], [1.25, 0], [1, -3], [1, 2]])(
    'are as loud as recorded and stay within full scale at %f× and %i semitones', (rate, pitchSemitones) => {
      const drums = groove(sr, 6, 15, 1.35), room = noise(5);
      let low = 0;
      const bed = drums.map(() => low += .2 * (room() - low));
      const data = [drums.map((x, i) => x + .25 * bed[i]), drums.map((x, i) => x + .25 * bed[bed.length - 1 - i])];
      expect(Math.max(...data.map(peak))).toBeGreaterThan(.85);
      const {output, hits} = stretched(data, sr, 5.8 / rate, {rate, pitchSemitones}), length = .01 * sr;
      const changes = hits.filter(hit => hit < 5.4 * sr).map(hit =>
        Math.abs(level(output, hit / rate, hit / rate + length / 2 ** (pitchSemitones / 12)) - level(data, hit, hit + length))).sort((a, b) => a - b);
      expect(changes.length).toBeGreaterThan(15);
      expect(changes[changes.length >> 1]).toBeLessThan(1);
      expect(changes[Math.floor(.9 * changes.length)]).toBeLessThan(2);
      expect(output.every(channel => channel.every(x => Math.abs(x) <= 1))).toBe(true);
    });

  // A limiter has left no headroom above a held bass, which is elsewhere in
  // its cycle now when a stroke comes.
  it.each([.5, .75, 1.25])('raise the peak of a loud master by at most about 1 dB at %f×', rate => {
    for (const drive of [3, 4]) {
      const data = groove(sr, 6, 8).map((x, i) => {
        const t = 2 * Math.PI * 41.2 * i / sr;
        return Math.tanh(drive * (x + .4 * Math.sin(t) + .16 * Math.sin(2 * t + 1) + .08 * Math.sin(3 * t + 2)));
      });
      const {output: [output]} = stretched([data], sr, 5.8 / rate, {rate});
      expect(peak(output), `driven ${drive} times`).toBeLessThan(1.13 * peak(data));
    }
  });

  // Some of these strokes are too loud to be added to the bass. They replace it,
  // so the sound moves to where the bass is in the recording.
  it.each([.5, .75, .9, 1.25])('come softly over a held bass without a click before them at %f×', rate => {
    const random = noise(7), strokes = Array.from({length: 20}, (_, k) => Math.round((.3 + .171 * k) * sr));
    const data = Float32Array.from({length: 4 * sr}, (_, i) => .5 * Math.sin(2 * Math.PI * 41.2 * i / sr)), own = largestStep(data);
    for (const first of strokes) for (let i = 0; i < .02 * sr; i++) data[first + i] += .2 * random() * Math.exp(-i / (.003 * sr));
    const {output: [output]} = stretched([data], sr, 3.7 / rate, {rate});
    for (const first of strokes) {
      const at = Math.round(first / rate);
      expect(largestStep(output, at - 480, at - 4), `${first / sr} s`).toBeLessThan(2.2 * own);
    }
  });

  it('are the recording itself at its own speed and pitch', () => {
    const drums = groove(sr, 3, 15), held = chord(sr, 3);
    const data = [drums.map((x, i) => x + held[i]), held, drums];
    const {output, hits} = stretched(data, sr, 2.9, {});
    expect(hits.length).toBeGreaterThan(8);
    expect(output.every((channel, c) => channel.every((x, i) => x === data[c][i]))).toBe(true);
  });

  it.each([20.5, 21.5, 23, 24.5])('are the recording itself where another channel has one %f ms later', gap => {
    const random = noise(5), first = [.5 * sr, (.5 + gap / 1000) * sr];
    const data = first.map(() => Float32Array.from({length: sr}, (_, i) => .4 * Math.sin(2 * Math.PI * 100 * i / sr)));
    data.forEach((channel, c) => { for (let i = 0; i < .08 * sr; i++) channel[first[c] + i] += .15 * random() * Math.exp(-i / (.015 * sr)); });
    const {output, hits} = stretched(data, sr, .9, {});
    expect(hits).toHaveLength(2);
    expect(output.every((channel, c) => channel.every((x, i) => x === data[c][i]))).toBe(true);
  });
});
