import {describe, expect, it} from 'vitest';
import {BeatGrid} from '../../src/core';
import {detectDownbeats} from '../../src/analyze/core/downbeats';
import {detectTempo} from '../../src/analyze/core/tempo';
import {beatFixture} from './beat-fixture';
import {midiToHz, silence} from './signals';

describe('detectDownbeats', () => {
  const fixture = beatFixture();
  const channels = [fixture.left, fixture.right];
  const trueBeats = Array.from({length: fixture.bars * 4}, (_, index) => fixture.firstDownbeat + index * fixture.beatSeconds);

  it('finds the first beat of the bar whichever beat the grid starts on', () => {
    for (let skipped = 0; skipped < 4; skipped++) {
      const grid = new BeatGrid({bpm: fixture.bpm, beats: trueBeats.slice(skipped)});
      const result = detectDownbeats(channels, fixture.sampleRate, grid);
      expect(result.beatsPerBar).toBe(4);
      expect(result.firstDownbeat).toBe((4 - skipped) % 4);
      expect(result.scores.length).toBe(4);
      expect(Math.max(...result.scores)).toBe(result.scores[result.firstDownbeat]);
      expect(result.confidence).toBeGreaterThan(0.15);
      // Every reported downbeat is a true bar line.
      for (const downbeat of result.grid.downbeats!) {
        const bars = (downbeat - fixture.firstDownbeat) / fixture.barSeconds;
        expect(Math.abs(bars - Math.round(bars))).toBeLessThan(1e-6);
      }
      expect(result.grid.beats).toEqual(grid.beats);
      expect(result.grid.bpm).toBe(grid.bpm);
    }
  });

  it('gives bar and beat for a time once the downbeats are known', () => {
    const grid = new BeatGrid({bpm: fixture.bpm, beats: trueBeats.slice(3)});
    const bars = detectDownbeats(channels, fixture.sampleRate, grid).grid;
    // Bar 10, beat 1 of the piece is bar index 8 from the first downbeat of this grid (bar 2).
    const position = bars.positionAt(fixture.firstDownbeat + 9 * fixture.barSeconds + 0.02);
    expect(position).toMatchObject({bar: 8, beatInBar: 0});
    expect(bars.positionAt(trueBeats[3]!)).toMatchObject({bar: -1, beatInBar: 3});
  });

  it('works on the beats a tempo tracker returns', async () => {
    const tempo = await detectTempo(channels, fixture.sampleRate);
    const result = detectDownbeats(channels, fixture.sampleRate, tempo.grid);
    for (const downbeat of result.grid.downbeats!) {
      const bars = (downbeat - fixture.firstDownbeat) / fixture.barSeconds;
      expect(Math.abs(bars - Math.round(bars)) * fixture.barSeconds).toBeLessThan(0.05);
    }
  }, 30000);

  it('follows a bar of three', () => {
    // A waltz: a bass note on one, a chord on two and three, a new harmony each bar.
    const sr = 22050, beat = 0.5, bars = 12;
    const channel = new Float32Array(Math.round((bars * 3 * beat + 0.5) * sr));
    const add = (midi: number, at: number, seconds: number, gain: number): void => {
      const start = Math.round(at * sr);
      for (let index = 0; index < seconds * sr && start + index < channel.length; index++) {
        const t = index / sr;
        channel[start + index] += gain * Math.sin(2 * Math.PI * midiToHz(midi) * t) * Math.min(1, t / 0.005) * Math.exp(-t / 0.25);
      }
    };
    const roots = [36, 41, 43, 36];
    for (let bar = 0; bar < bars; bar++) {
      const root = roots[bar % 4]!;
      add(root, bar * 3 * beat, beat * 0.9, 0.5);
      for (const offset of [1, 2]) for (const tone of [24, 28, 31]) add(root + tone, (bar * 3 + offset) * beat, beat * 0.8, 0.12);
    }
    const beats = Array.from({length: bars * 3}, (_, index) => index * beat);
    for (let skipped = 0; skipped < 3; skipped++) {
      const result = detectDownbeats(channel, sr, new BeatGrid({bpm: 120, beats: beats.slice(skipped)}), {beatsPerBar: 3});
      expect(result.firstDownbeat).toBe((3 - skipped) % 3);
    }
  });

  it('reports no confidence where nothing marks the bar, and validates its options', () => {
    const grid = BeatGrid.fromTempo(120, 4);
    const quiet = detectDownbeats(silence(4), 44100, grid);
    expect(quiet.confidence).toBe(0);
    expect(quiet.firstDownbeat).toBe(0);
    expect(detectDownbeats(silence(4), 44100, grid, {beatsPerBar: 1})).toMatchObject({firstDownbeat: 0, confidence: 1});
    expect(() => detectDownbeats(silence(1), 44100, grid, {beatsPerBar: 0})).toThrow(RangeError);
    expect(() => detectDownbeats(silence(1), 44100, grid, {beatsPerBar: 2.5})).toThrow(RangeError);
    expect(() => detectDownbeats(silence(1), 0, grid)).toThrow(RangeError);
  });
});
