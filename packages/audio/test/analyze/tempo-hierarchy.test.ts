import {describe, expect, it} from 'vitest';
import {createTempoTracker} from '../../src/analyze/headless';
import {clickTrain, silence} from './signals';

const sampleRate = 16000;

// Bass articulates the pulse under faster notes with overlapping tails.
function arpeggio(bpm: number, divisions: number, level: number, pickup = 0) {
  const period = 60 / bpm;
  const pcm = silence(16 * period, sampleRate);
  function note(time: number, hz: number, gain: number, decay: number) {
    const start = Math.round(time * sampleRate);
    for (let i = 0; i < 6 * decay * sampleRate && start + i < pcm.length; i++) {
      const t = i / sampleRate;
      pcm[start + i] += gain * Math.exp(-t / decay) * Math.sin(2 * Math.PI * hz * t);
    }
  }
  if (pickup) note(.08, 880, .6, .05);
  for (let beat = 0; beat < 16; beat++) {
    const time = (beat + pickup) * period;
    note(time, beat % 2 ? 110 : 82, .5, .10);
    for (let i = 0; i < divisions; i++) {
      note(time + period * i / divisions, [330, 440, 554, 660][i], i ? level : .3, .08);
    }
    // Add a syncopated accent before the second beat in each bar.
    if (pickup && beat % 4 === 0) note(time + .75 * period, 660, .45, .05);
  }
  return pcm;
}

function follow(pcm: Float32Array) {
  const tracker = createTempoTracker({sampleRate});
  const locks = [];
  for (let i = 0; i < pcm.length; i += 512) {
    const state = tracker.push(pcm.subarray(i, i + 512));
    if (state.status === 'tracking') locks.push(state);
  }
  return locks;
}

describe('streaming pulse hierarchy', () => {
  it.each([
    [120, 3, .30, 0],
    [96, 2, .20, 0],
    [112, 3, .24, .5],
    [72, 3, .5, 0],
    [88, 4, .3, 0],
    [105, 2, .5, 0],
  ])('locks to the %i BPM bass pulse under %i notes per beat', (bpm, divisions, level, pickup) => {
    const period = 60 / bpm;
    const locks = follow(arpeggio(bpm, divisions, level, pickup));
    // Inspect every published estimate. A correct final BPM can hide an
    // initial double-time lock or repeated switches between 120 and 180.
    expect(locks.length).toBeGreaterThan(0);
    expect(locks[0].seconds).toBeLessThan((8 + pickup) * period);
    expect(Math.max(...locks.map(s => Math.abs(s.bpm - bpm)))).toBeLessThan(5);
    const last = locks[locks.length - 1];
    expect(last.seconds).toBeGreaterThan(15 * period);
    const tail = last.grid!.beats.slice(-6);
    expect(tail).toHaveLength(6);
    tail.forEach((time, i) => expect(Math.abs(time - (10 + pickup + i) * period)).toBeLessThan(.03));
  });

  it('avoids binary/ternary jumps over dense unaccented triplets with timing jitter', () => {
    const pcm = silence(9, sampleRate);
    const hit = clickTrain(120, .005, sampleRate);
    for (let i = 0; i < 54; i++) {
      const time = .04 + i / 6 + .008 * Math.sin(4 * i);
      pcm.set(hit.map(x => x * (.75 + .18 * Math.cos(i))), Math.round(time * sampleRate));
    }
    const locks = follow(pcm);
    expect(locks[0].seconds).toBeLessThan(3.5);
    const first = locks[0].grid!.beats[0];
    for (const {bpm, grid} of locks) {
      expect(Math.abs(bpm - 120)).toBeLessThan(6);
      const elapsed = (grid!.beats.at(-1)! - first) / .5;
      expect(Math.abs(elapsed - Math.round(elapsed))).toBeLessThan(.08);
    }
  });

  it('keeps a genuinely fast pulse with no competing accents', () => {
    const bpm = 196;
    const locks = follow(clickTrain(bpm, 6, sampleRate));
    expect(locks.length).toBeGreaterThan(0);
    expect(locks[0].seconds).toBeLessThan(2);
    expect(Math.max(...locks.map(s => Math.abs(s.bpm - bpm)))).toBeLessThan(3);
  });
});
