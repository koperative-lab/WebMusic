import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createBeatContinuity} from '../../src/analyze/headless/beat-continuity';
import type {MicrophoneTempoTrackerSnapshot} from '../../src/analyze/headless';

const context = {state: 'running', get currentTime() { return Date.now() / 1000; }} as AudioContext;

function frame(nextBeatTime: number, bpm = 120): MicrophoneTempoTrackerSnapshot {
  const seconds = context.currentTime;
  return {
    seconds, bpm, status: 'tracking', confidence: .9,
    timing: {contextTime: seconds, capturedAt: seconds, bpm, driftPpm: 0, reportAgeSeconds: 0,
      inputLatencySeconds: 0, outputLatencySeconds: 0, nextBeatTime, scheduleTime: nextBeatTime},
  };
}

describe('network beat continuation', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.useRealTimers(); });

  it('preserves a short beat after the last imminent target without fabricating observations', () => {
    const updates: MicrophoneTempoTrackerSnapshot[] = [];
    const clock = createBeatContinuity({context}, f => updates.push(f), vi.fn());
    clock.accept(frame(.04, 300));
    clock.bridge();
    vi.advanceTimersByTime(170);
    const held = updates.at(-1)!;
    expect(held.timing?.nextBeatTime).toBeCloseTo(.24);
    expect(held.timing?.scheduleTime).toBeGreaterThan(context.currentTime + .02);
    expect(held.timing?.contextGrid).toBeUndefined();
    expect(held.seconds).toBe(0);
    clock.clear();
  });

  it('completes the phase transition even when reports arrive once per beat', () => {
    const offsets: number[] = [];
    const clock = createBeatContinuity({context}, f => {
      if (!clock.holding) offsets.push(f.timing!.nextBeatTime! - context.currentTime);
    }, vi.fn());
    clock.accept(frame(.5));
    clock.bridge();
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(500);
      clock.accept(frame(context.currentTime + .58));
    }
    expect(offsets).toHaveLength(7);
    for (const [i, offset] of offsets.slice(1).entries()) expect(offset).toBeCloseTo(.5 + .02 * Math.min(i, 4));
    clock.clear();
  });

  it('respects explicit source withdrawal during an ordinary reporting gap', () => {
    const deliver = vi.fn();
    const clock = createBeatContinuity({context}, deliver, vi.fn());
    clock.accept(frame(.5));
    vi.advanceTimersByTime(300);
    clock.accept({status: 'lost', seconds: .3, confidence: 0, bpm: 0});
    expect(deliver).toHaveBeenLastCalledWith(expect.objectContaining({status: 'lost'}));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the last safe pulse when a late packet precedes disconnection without extending its lifetime', () => {
    const deliver = vi.fn();
    const clock = createBeatContinuity({context}, deliver, vi.fn());
    clock.accept(frame(.5));
    vi.advanceTimersByTime(450);
    const report = frame(.5);
    clock.accept({...report, timing: {...report.timing!, nextBeatTime: undefined, scheduleTime: undefined}});
    clock.bridge();
    vi.advanceTimersByTime(200);
    expect(deliver.mock.lastCall![0].timing.nextBeatTime).toBeCloseTo(1);
    vi.advanceTimersByTime(3400);
    expect(deliver).toHaveBeenLastCalledWith(expect.objectContaining({status: 'lost'}));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not rearm after the playback clock getter tears down a handover', () => {
    const deliver = vi.fn();
    const clock = createBeatContinuity({context, playbackClock: () => { clock.clear(); return undefined; }}, deliver, vi.fn());
    clock.accept(frame(.5));
    clock.bridge();
    clock.accept(frame(.53));
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
