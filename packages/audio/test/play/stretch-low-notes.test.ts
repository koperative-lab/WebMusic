import {describe, expect, it} from 'vitest';
import {StretchRenderer} from '../../src/play/core/stretch-worklet';

// The pitch between the first and the last rising zero crossing.
function pitch(samples: Float32Array, rate: number) {
  let first = 0, last = 0, cycles = -1;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    if (a >= 0 || b < 0) continue;
    last = i - b / (b - a);
    if (++cycles === 0) first = last;
  }
  return cycles * rate / (last - first);
}

describe('low notes at another speed or pitch', () => {
  // The lowest key of a piano repeats every 36.4 ms, longer than an overlap.
  it.each([44100, 48000, 96000, 192000])('keeps and moves the pitch of a low A at %i Hz', sr => {
    for (const hz of [27.5, 41.2]) {
      const tone = Float32Array.from({length: 1.5 * sr}, (_, i) => .5 * Math.sin(2 * Math.PI * hz * i / sr));
      for (const [rate, pitchSemitones] of [[.9, 0], [1.1, 0], [1, 1], [1, -2]]) {
        const renderer = new StretchRenderer({
          sampleRate: sr, samples: [tone], width: sr / 50, hits: new Uint32Array(0), attacks: [new Float32Array(0)],
        }, sr);
        const anchor = {time: 0, position: 0, rate, playing: true, loop: null};
        renderer.update({anchor, pitchSemitones, preservesPitch: true, revision: 1, reset: true});
        const output = new Float32Array(1.2 * sr);
        renderer.render([output], 0);
        const cents = 1200 * Math.log2(pitch(output, sr) / hz) - 100 * pitchSemitones;
        expect(Math.abs(cents), `${hz} Hz at ${rate}×, ${pitchSemitones} semitones`).toBeLessThan(3);
      }
    }
  });
});
