import {describe, expect, it} from 'vitest';
import {timeStretch} from '../../src/play';

const sr = 24000;
const notes = [110, 130.81, 164.81];
const tau = 2 * Math.PI;

// A short, repeatable noise burst with a 5 ms decay over a held bass chord.
function accentedChord() {
  let seed = 1;
  const hit = Float32Array.from({length: .028 * sr}, (_, i) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return .65 * (seed / 2 ** 31 - 1) * Math.exp(-i / (.005 * sr));
  });
  const input = Float32Array.from({length: 2.4 * sr}, (_, i) =>
    notes.reduce((sum, hz) => sum + .1 * Math.sin(tau * hz * i / sr), 0));
  for (const time of [.327, 1.2, 2.025]) {
    const start = Math.round(time * sr);
    for (let i = 0; i < hit.length; i++) input[start + i] += hit[i];
  }
  const rate = [{frame: 0, rate: .75}, {frame: 1.2 * sr, rate: 1.5}];
  const [output] = timeStretch([input], sr, {algorithm: 'hybrid', rate});
  return {hit, output};
}

// A second difference suppresses the chord so echoes can be measured even
// when the sustained notes are louder than the scattered attack.
function trebleEnergy(data: Float32Array, start = 1, end = data.length - 1) {
  let energy = 0;
  for (let i = start; i < end; i++) energy += (data[i - 1] - 2 * data[i] + data[i + 1]) ** 2;
  return energy;
}

describe('hybrid stretch with percussion over sustained notes', () => {
  it('keeps one sharp hit before, on and after the tempo change', () => {
    const {hit, output} = accentedChord();
    const original = trebleEnergy(hit);
    for (const time of [.436, 1.6, 2.15]) {
      const start = Math.round(time * sr);
      const attack = trebleEnergy(output, start - .002 * sr, start + .012 * sr);
      const total = trebleEnergy(output, start - .12 * sr, start + .12 * sr);
      expect(attack).toBeGreaterThan(.6 * original);
      expect(total).toBeLessThan(1.5 * original);
      expect(total - attack).toBeLessThan(.12 * total);
    }
  });

  it('retains the three original pitches between accents at both speeds', () => {
    const {output} = accentedChord();
    // Measure each note directly over a quarter second between successive hits.
    const count = sr / 4;
    for (const start of [.9 * sr, 1.75 * sr]) {
      for (const hz of notes) {
        let re = 0, im = 0;
        for (let i = 0; i < count; i++) {
          const x = output[start + i] * (1 - Math.cos(tau * i / count));
          re += x * Math.cos(tau * hz * i / sr);
          im += x * Math.sin(tau * hz * i / sr);
        }
        expect(2 * Math.hypot(re, im) / count).toBeGreaterThan(.07);
      }
    }
  });
});
