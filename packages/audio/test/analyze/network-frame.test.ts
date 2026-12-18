import {describe, expect, it} from 'vitest';
import {BeatGrid} from '../../src/core/time/BeatGrid';
import {decodeBeatFrame, encodeBeatFrame} from '../../src/analyze/headless/network-frame';
import type {MicrophoneTempoTrackerSnapshot} from '../../src/analyze/headless/microphone-tempo';

function pulse(count = 12) {
  const beats = Array.from({length: count}, (_, i) => i / 2);
  const grid = new BeatGrid({bpm: 120, beats, downbeats: beats.filter((_, i) => i % 4 === 0)});
  const shifted = beats.map(t => t - .08);
  const contextGrid = new BeatGrid({bpm: 120, beats: shifted, downbeats: shifted.filter((_, i) => i % 4 === 0)});
  const seconds = count / 2 - .25;
  return {
    seconds, status: 'tracking', bpm: 120, confidence: .75, phase: .5, beatsPerBar: 4, nextBeat: seconds + .25, grid,
    timing: {
      contextTime: seconds + .02, capturedAt: seconds - .08, reportAgeSeconds: .02, inputLatencySeconds: .08,
      outputLatencySeconds: .05, driftPpm: 0, bpm: 120, contextGrid, nextBeatTime: seconds + .17,
      scheduleTime: seconds + .12, playbackGrid: grid, nextBeatPosition: 74,
    },
  } satisfies MicrophoneTempoTrackerSnapshot;
}

function roundTrip(frame: MicrophoneTempoTrackerSnapshot) {
  return decodeBeatFrame(JSON.parse(JSON.stringify(encodeBeatFrame(frame))));
}

describe('network beat frames', () => {
  it('sends only timing evidence and reconstructs independent grids on the receiver', () => {
    const source = {...pulse(), pcm: [1, 2, 3], deviceId: 'private'};
    const text = JSON.stringify(encodeBeatFrame(source));
    expect(text).not.toMatch(/pcm|private|scheduleTime|playbackGrid|nextBeatPosition|outputLatencySeconds/);
    const received = decodeBeatFrame(JSON.parse(text))!;
    expect(received).toEqual({...source, timing: {...source.timing, outputLatencySeconds: 0,
      scheduleTime: undefined, playbackGrid: undefined, nextBeatPosition: undefined},
      pcm: undefined, deviceId: undefined});
    expect(received.grid!.secondsToBeat(1)).toBe(2);
    expect(received.timing!.contextGrid!.beatToSeconds(0)).toBe(-.08);
    expect(received.timing!.contextGrid!.downbeats).toEqual(source.timing.contextGrid.downbeats);
    expect(Object.isFrozen(received)).toBe(true);
    expect(Object.isFrozen(received.timing)).toBe(true);
  });

  it('sends only the last 32 beats and retains the original bar phase', () => {
    const source = pulse(4095);
    const text = JSON.stringify(encodeBeatFrame(source));
    expect(new TextEncoder().encode(text).byteLength).toBeLessThan(16 * 1024);
    const received = decodeBeatFrame(JSON.parse(text))!;
    for (const [before, after] of [[source.grid, received.grid!], [source.timing.contextGrid, received.timing!.contextGrid!]]) {
      expect(before.beats).toHaveLength(4095);
      expect(after.beats).toEqual(before.beats.slice(-32));
      expect(after.downbeats).toEqual(before.downbeats!.slice(-8));
    }
  });

  it('allows timing withdrawal and reports without a tempo lock', () => {
    const source = pulse();
    expect(roundTrip({...source, timing: undefined})?.timing).toBeUndefined();
    expect(roundTrip({...source, timing: undefined})?.status).toBe('tracking');
    for (const status of ['lost', 'listening'] as const) {
      const state = {seconds: .01, status, bpm: 0, confidence: 0, timing: {
        contextTime: .01, capturedAt: -.08, reportAgeSeconds: 0, inputLatencySeconds: .09,
        outputLatencySeconds: 0, driftPpm: 0, bpm: 0,
      }};
      expect(roundTrip(state)).toEqual(state);
    }
  });

  it('rejects untrusted status, timing, tempo and forecasts outside the tracker horizon', () => {
    const frame = pulse();
    for (const data of [null, {}, [], false, 'pulse', 3]) expect(decodeBeatFrame(data)).toBeUndefined();
    for (const fields of [
      {seconds: -1}, {seconds: Infinity}, {status: 'foo'}, {status: 'lost'}, {bpm: 400}, {bpm: '120'},
      {confidence: NaN}, {confidence: 1.01}, {phase: 1}, {beatsPerBar: 1.5}, {nextBeat: frame.seconds},
      {nextBeat: frame.seconds + 60}, {timing: false},
    ]) expect(decodeBeatFrame({...frame, ...fields})).toBeUndefined();
    for (const fields of [
      {capturedAt: 1e8}, {contextTime: -1}, {driftPpm: 50000}, {inputLatencySeconds: -1},
      {reportAgeSeconds: 500}, {nextBeatTime: NaN}, {nextBeatTime: 20}, {nextBeatTime: frame.timing.contextTime},
    ]) expect(decodeBeatFrame({...frame, timing: {...frame.timing, ...fields}})).toBeUndefined();
  });

  it('rejects oversized or malformed marker lists without throwing', () => {
    const frame = pulse();
    for (const change of [
      {beats: []}, {beats: [1, 1]}, {beats: [2, 1]}, {beats: [Infinity]}, {beats: [99]},
      {beats: Array.from({length: 33}, (_, i) => i / 10)}, {downbeats: [1.001]}, {downbeats: [3, 2]},
      {downbeats: '0'}, {bpm: 0},
    ]) {
      const grid = {...frame.grid, ...change};
      expect(decodeBeatFrame({...frame, grid})).toBeUndefined();
      expect(decodeBeatFrame({...frame, timing: {...frame.timing, contextGrid: grid}})).toBeUndefined();
    }
  });
});
