import {describe, expect, it} from 'vitest';
import {
  TempoClock, TransportClock, createTempoGrid, snapToTempoGrid, tapTempo, tempoGridBeatPosition, tempoGridJump,
  tempoGridLines, tempoGridMapping, tempoGridPosition,
} from '../src/transport';

describe('TempoGrid', () => {
  it('validates and freezes a grid with 4/4 and anchor 0 by default', () => {
    const grid = createTempoGrid({bpm: 120});
    expect(grid).toEqual({bpm: 120, anchor: 0, beatsPerBar: 4});
    expect(Object.isFrozen(grid)).toBe(true);
    expect(() => createTempoGrid({bpm: 0})).toThrow(RangeError);
    expect(() => createTempoGrid({bpm: 1001})).toThrow(RangeError);
    expect(() => createTempoGrid({bpm: 120, anchor: Number.NaN})).toThrow(RangeError);
    expect(() => createTempoGrid({bpm: 120, beatsPerBar: 2.5})).toThrow(RangeError);
  });

  it('reports beat, bar, beat in bar and phase on both sides of the anchor', () => {
    const grid = createTempoGrid({bpm: 120, anchor: 1, beatsPerBar: 4});
    expect(tempoGridPosition(grid, 1)).toEqual({beat: 0, bar: 0, beatInBar: 0, phase: 0});
    const later = tempoGridPosition(grid, 1 + 0.5 * 5 + 0.125);
    expect(later.bar).toBe(1);
    expect(later.beatInBar).toBe(1);
    expect(later.phase).toBeCloseTo(0.25);
    const earlier = tempoGridPosition(grid, 0.75);
    expect(earlier.bar).toBe(-1);
    expect(earlier.beatInBar).toBe(3);
    expect(earlier.phase).toBeCloseTo(0.5);
    expect(tempoGridBeatPosition(grid, 3)).toBeCloseTo(2.5);
  });

  it('snaps to beats or subdivisions in each direction', () => {
    const grid = createTempoGrid({bpm: 60, anchor: 0.2});
    expect(snapToTempoGrid(grid, 1.6)).toBeCloseTo(1.2);
    expect(snapToTempoGrid(grid, 1.3, {direction: 'forward'})).toBeCloseTo(2.2);
    expect(snapToTempoGrid(grid, 1.9, {direction: 'backward'})).toBeCloseTo(1.2);
    expect(snapToTempoGrid(grid, 1.6, {division: 2})).toBeCloseTo(1.7);
    expect(snapToTempoGrid(grid, 2.2, {direction: 'forward'})).toBeCloseTo(2.2);
  });

  it('keeps the beat phase across a quantized jump', () => {
    const grid = createTempoGrid({bpm: 120});
    // From a quarter into beat 3, jump near beat 10: land a quarter into beat 10.
    expect(tempoGridJump(grid, 1.5 + 0.125, 4.9)).toBeCloseTo(5.125);
  });

  it('lists grid lines in a window and marks downbeats', () => {
    const grid = createTempoGrid({bpm: 120, beatsPerBar: 3});
    const lines = tempoGridLines(grid, 0, 2);
    expect(lines.map((line) => line.beat)).toEqual([0, 1, 2, 3, 4]);
    expect(lines.filter((line) => line.downbeat).map((line) => line.beat)).toEqual([0, 3]);
    expect(tempoGridLines(grid, 0, 0.5, 2).map((line) => line.position)).toEqual([0, 0.25, 0.5]);
  });

  it('maps beats to positions as a TimelineMapping', () => {
    const mapping = tempoGridMapping(createTempoGrid({bpm: 90, anchor: 0.5}));
    expect(mapping.positionToSeconds(3)).toBeCloseTo(2.5);
    expect(mapping.secondsToPosition(2.5)).toBeCloseTo(3);
  });

  it('estimates tap tempo from the latest run of taps', () => {
    expect(tapTempo([1])).toBeUndefined();
    expect(tapTempo([0, 0.5, 1, 1.5])).toBeCloseTo(120);
    // A gap longer than the reset starts a new run.
    expect(tapTempo([0, 0.5, 10, 10.6, 11.2])).toBeCloseTo(100);
    // The median ignores one late tap.
    expect(tapTempo([0, 0.5, 1, 1.7, 2.2])).toBeCloseTo(120);
    // Unrounded, for a grid as exact as the taps; a caller rounds for a readout.
    expect(tapTempo([0, 0.49, 0.98])).toBeCloseTo(122.449, 3);
    expect(tapTempo([0, 3, 6], 4)).toBeCloseTo(20);
  });

  it('keeps one tap history for every caller (DEC-167)', async () => {
    const {TAP_RESET_GAP, TAP_WINDOW, appendTap} = await import('../src/transport');
    expect([TAP_RESET_GAP, TAP_WINDOW]).toEqual([2, 6]);
    const start: readonly number[] = Object.freeze([0, 0.5]);
    // A tap past the reset gap starts again; the input is never changed.
    expect(appendTap(start, 4)).toEqual([4]);
    expect(start).toEqual([0, 0.5]);
    // The window keeps the latest intervals, so the tempo follows the player.
    let taps: number[] = [];
    for (let index = 0; index < 12; index += 1) taps = appendTap(taps, index * 0.5);
    expect(taps).toEqual([2.5, 3, 3.5, 4, 4.5, 5, 5.5]);
    expect(tapTempo(taps)).toBeCloseTo(120);
    taps = [];
    for (let index = 0; index < 20; index += 1) taps = appendTap(taps, index * 0.4, TAP_RESET_GAP, 15);
    expect(taps).toHaveLength(16);
    expect(tapTempo(taps)).toBeCloseTo(150);
    // Speeding up: six intervals at the new pace outvote the old.
    for (let index = 1; index <= 6; index += 1) taps = appendTap(taps, 7.6 + index * 0.3);
    expect(tapTempo(taps)).toBeCloseTo(200);
    expect(appendTap([0], 0.5, 2, Number.NaN)).toEqual([0, 0.5]);
  });
});

describe('TempoClock', () => {
  it('reads beats from a transport clock at its rate', () => {
    const clock = new TransportClock();
    clock.start(10, 0);
    const tempo = new TempoClock(clock, createTempoGrid({bpm: 120}));
    expect(tempo.beatAt(11)).toBeCloseTo(2);
    clock.setRate(2, 11);
    expect(tempo.beatAt(12)).toBeCloseTo(6);
    expect(tempo.effectiveBpm).toBe(240);
  });

  it('returns the reference time of the next grid line and of a beat', () => {
    const clock = new TransportClock();
    clock.start(100, 0.1);
    const tempo = new TempoClock(clock, createTempoGrid({bpm: 120}));
    expect(tempo.nextGridTime(100)).toBeCloseTo(100.4);
    expect(tempo.nextGridTime(100.4)).toBeCloseTo(100.9);
    expect(tempo.nextGridTime(100, 4)).toBeCloseTo(100.025);
    expect(tempo.timeAtBeat(4)).toBeCloseTo(101.9);
  });

  it('cannot schedule against a paused clock and swaps grids without touching the clock', () => {
    const clock = new TransportClock();
    const tempo = new TempoClock(clock, createTempoGrid({bpm: 120}));
    expect(() => tempo.nextGridTime(0)).toThrow(RangeError);
    const next = tempo.withGrid(createTempoGrid({bpm: 60}));
    expect(next.clock).toBe(clock);
    expect(next.grid.bpm).toBe(60);
    expect(tempo.grid.bpm).toBe(120);
  });
});

describe('formatTime (DEC-166, DEC-167)', () => {
  it('writes seconds as m:ss, dropping fractions and reading negatives as zero', async () => {
    const {formatTime} = await import('../src/transport');
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(9.99)).toBe('0:09');
    expect(formatTime(212.4)).toBe('3:32');
    expect(formatTime(-4)).toBe('0:00');
    expect(formatTime(3600)).toBe('60:00');
    expect([formatTime(Number.NaN), formatTime(Number.POSITIVE_INFINITY)]).toEqual(['0:00', '0:00']);
  });

  it('writes as fine a step as an editor asks for, cut and never rounded up', async () => {
    const {formatTime} = await import('../src/transport');
    expect(formatTime(212.4567, 0.1)).toBe('3:32.4');
    expect(formatTime(212.4567, 0.01)).toBe('3:32.45');
    expect(formatTime(212.4567, 0.001)).toBe('3:32.456');
    expect(formatTime(1.005, 0.001)).toBe('0:01.005');
    expect(formatTime(59.9996, 0.001)).toBe('0:59.999');
    expect(formatTime(0.1 * 3, 0.1)).toBe('0:00.3');
    expect(formatTime(2.9999999999999996, 0.1)).toBe('0:03.0');
    expect(formatTime(75, 0.5)).toBe('1:15.0');
    expect(formatTime(75, 5)).toBe('1:15');
  });
});
