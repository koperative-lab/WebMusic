import {describe, expect, it} from 'vitest';
import {BeatGrid} from '../../src/core/time/BeatGrid';

describe('BeatGrid', () => {
  it('fromTempo generates a uniform grid', () => {
    const grid = BeatGrid.fromTempo(120, 4);
    expect(grid.secondsPerBeat()).toBeCloseTo(0.5);
    // beats at 0, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4(.0)
    expect(grid.beats.length).toBeGreaterThanOrEqual(8);
  });

  it('maps seconds ↔ beat consistently for a uniform grid', () => {
    const grid = BeatGrid.fromTempo(120, 10);
    expect(grid.secondsToBeat(1)).toBeCloseTo(2); // 1s at 120bpm = beat 2
    expect(grid.beatToSeconds(2)).toBeCloseTo(1);
    expect(grid.secondsToBeat(grid.beatToSeconds(3.5))).toBeCloseTo(3.5, 3);
  });

  it('interpolates within an irregular grid', () => {
    const grid = new BeatGrid({bpm: 100, beats: [0, 0.6, 1.0, 1.8]});
    expect(grid.beatToSeconds(0.5)).toBeCloseTo(0.3);
    expect(grid.secondsToBeat(0.8)).toBeCloseTo(1.5, 3);
  });

  it('round-trips through JSON', () => {
    const grid = new BeatGrid({bpm: 128, beats: [0, 0.47, 0.94], downbeats: [0]});
    const back = BeatGrid.fromJSON(grid.toJSON());
    expect(back.bpm).toBe(128);
    expect(back.downbeats).toEqual([0]);
  });

  it('reads bar, beat in the bar and phase, counting bars from the first beat when no downbeat is known', () => {
    const grid = BeatGrid.fromTempo(120, 10); // a beat every 0.5 s
    expect(grid.positionAt(0)).toEqual({beat: 0, bar: 0, beatInBar: 0, phase: 0});
    const later = grid.positionAt(2.75); // beat 5.5: bar 1, its second beat, halfway
    expect(later.bar).toBe(1);
    expect(later.beatInBar).toBe(1);
    expect(later.phase).toBeCloseTo(0.5);
    expect(later.beat).toBeCloseTo(5.5);
    expect(grid.positionAt(2.75, 3)).toMatchObject({bar: 1, beatInBar: 2});
    // Before the first beat the bars count down.
    expect(grid.positionAt(-0.25)).toMatchObject({bar: -1, beatInBar: 3});
    expect(grid.positionAt(-0.25).phase).toBeCloseTo(0.5);
    expect(() => grid.positionAt(1, 0)).toThrow(/positive integer/);
  });

  it('starts each bar at a downbeat, and carries on past the last and before the first', () => {
    const beats = Array.from({length: 12}, (_, index) => 1 + index * 0.5);
    // A pickup of one beat, then downbeats on beats 1, 5 and 9.
    const grid = new BeatGrid({bpm: 120, beats, downbeats: [beats[1], beats[5], beats[9]]});
    expect(grid.positionAt(beats[1])).toMatchObject({bar: 0, beatInBar: 0, beat: 0});
    expect(grid.positionAt(beats[4] + 0.25)).toMatchObject({bar: 0, beatInBar: 3});
    expect(grid.positionAt(beats[5])).toMatchObject({bar: 1, beatInBar: 0});
    expect(grid.positionAt(beats[11])).toMatchObject({bar: 2, beatInBar: 2});
    // Beyond the last downbeat: bar 3 starts four beats after beat 9.
    expect(grid.positionAt(beats[9] + 4 * 0.5)).toMatchObject({bar: 3, beatInBar: 0});
    expect(grid.positionAt(beats[9] + 9 * 0.5)).toMatchObject({bar: 4, beatInBar: 1});
    // The pickup belongs to the bar before the first downbeat.
    expect(grid.positionAt(beats[0])).toMatchObject({bar: -1, beatInBar: 3});
    expect(grid.positionAt(beats[0]).beat).toBeCloseTo(-1);
  });

  it('lets downbeats, not a count, set the length of a bar', () => {
    const beats = Array.from({length: 10}, (_, index) => index * 0.5);
    // A bar of three, then bars of four.
    const grid = new BeatGrid({bpm: 120, beats, downbeats: [beats[0], beats[3], beats[7]]});
    expect(grid.positionAt(beats[2])).toMatchObject({bar: 0, beatInBar: 2});
    expect(grid.positionAt(beats[3])).toMatchObject({bar: 1, beatInBar: 0});
    expect(grid.positionAt(beats[6])).toMatchObject({bar: 1, beatInBar: 3});
    expect(grid.positionAt(beats[7])).toMatchObject({bar: 2, beatInBar: 0});
  });

  it('rejects non-finite tempo and malformed timelines without looping', () => {
    expect(() => BeatGrid.fromTempo(Number.POSITIVE_INFINITY, 4)).toThrow(/finite and positive/);
    expect(() => BeatGrid.fromTempo(Number.MIN_VALUE, 4)).toThrow(/finite beat interval/);
    expect(() => BeatGrid.fromTempo(120, Number.POSITIVE_INFINITY)).toThrow(/durationSeconds/);
    expect(() => new BeatGrid({bpm: 120, beats: [0, 0.5, 0.5, 1]})).toThrow(/strictly ascending/);
    expect(() => new BeatGrid({bpm: 120, beats: [0, Number.NaN]})).toThrow(/finite/);
    expect(() => new BeatGrid({bpm: 120, beats: [0, 1], downbeats: [0.5]})).toThrow(/also appear/);
  });
});
