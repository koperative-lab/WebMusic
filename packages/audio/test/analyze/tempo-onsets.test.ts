import {describe, expect, it} from 'vitest';
import {detectTempo} from '../../src/analyze/core/tempo';
import {createTempoTracker} from '../../src/analyze/headless/tempo-tracker';
import {sine} from './signals';

describe('sub-bass tempo evidence', () => {
  it.each([[22, 16000], [27.5, 44100], [30, 48000]])(
    'does not infer a pulse from a steady %f Hz tone at %i Hz',
    async (frequency, sampleRate) => {
      const pcm = sine(frequency, 6, sampleRate, .7);
      const tracker = createTempoTracker({sampleRate});
      for (let i = 0; i < pcm.length; i += 4096) {
        expect(tracker.push(pcm.subarray(i, i + 4096)).bpm).toBe(0);
      }
      expect(tracker.flush().confidence).toBe(0);
      expect((await detectTempo(pcm, sampleRate)).confidence).toBe(0);
    },
  );

  it('retains repeated attacks at the same sub-bass frequency', async () => {
    const sampleRate = 48000;
    const pcm = sine(30, 6, sampleRate, .7);
    for (let i = 0; i < pcm.length; i++) pcm[i] *= Math.exp(-(i / sampleRate % .5) / .06);
    const tracker = createTempoTracker({sampleRate});
    tracker.push(pcm);
    for (const result of [await detectTempo(pcm, sampleRate), tracker.flush()]) {
      expect(result.confidence).toBeGreaterThan(0);
      expect(result.bpm).toBeCloseTo(120, 0);
      expect(result.grid!.beats).toHaveLength(12);
      result.grid!.beats.forEach((time, i) => expect(Math.abs(time - i / 2)).toBeLessThan(.015));
    }
  });
});
