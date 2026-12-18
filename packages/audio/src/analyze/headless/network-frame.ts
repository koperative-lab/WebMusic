import {BeatGrid} from '../../core/time/BeatGrid';
import type {MicrophoneTempoTrackerSnapshot} from './microphone-tempo';
import type {TempoTiming} from './tempo-timing';

const HISTORY = 32;
const MAX_TIME = 2 ** 32;
const MAX_DELAY = 10;

function encodeGrid(grid?: BeatGrid) {
  if (!grid) return;
  const beats = grid.beats.slice(-HISTORY);
  const downbeats = grid.downbeats?.slice(-HISTORY).filter(time => time >= beats[0]);
  return {bpm: grid.bpm, beats, downbeats};
}

/** Send only input observations and reference-clock predictions. Output
 * latency, render deadlines and playback positions belong to the receiver. */
export function encodeBeatFrame(frame: MicrophoneTempoTrackerSnapshot): unknown {
  const {seconds, status, bpm, confidence, phase, beatsPerBar, nextBeat, grid, timing} = frame;
  return {
    seconds, status, bpm, confidence, phase, beatsPerBar, nextBeat, grid: encodeGrid(grid),
    timing: timing && {
      contextTime: timing.contextTime, capturedAt: timing.capturedAt, bpm: timing.bpm,
      reportAgeSeconds: timing.reportAgeSeconds, inputLatencySeconds: timing.inputLatencySeconds,
      driftPpm: timing.driftPpm, nextBeatTime: timing.nextBeatTime, contextGrid: encodeGrid(timing.contextGrid),
    },
  };
}

function record(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null && !Array.isArray(data);
}

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

function decodeGrid(data: unknown, bpm: number, first: number, last: number) {
  if (!record(data) || !bpm) return;
  const {beats, downbeats} = data;
  if (!within(data.bpm, bpm * .99, bpm * 1.01) ||
      !Array.isArray(beats) || beats.length > HISTORY || !beats.every(t => within(t, first, last)) ||
      (downbeats !== undefined && (!Array.isArray(downbeats) || downbeats.length > beats.length))) return;
  // BeatGrid checks strict ordering and exact downbeat membership, copies
  // the arrays and restores the time conversion methods lost in transit.
  try { return new BeatGrid({bpm: data.bpm, beats, downbeats}); }
  catch { return; }
}

// StreamingBeats predicts three intervals. Allow the fitted phase and
// tempo ramp to move that boundary slightly, even at the slowest tempo.
function forecast(value: unknown, now: number, bpm: number): value is number | undefined {
  return value === undefined || (bpm > 0 && within(value, now, now + Math.min(6.5, 3.5 * 60 / bpm)) && value > now);
}

function decodeTiming(data: unknown, inputBpm: number): TempoTiming | undefined {
  if (!record(data)) return;
  const {contextTime, capturedAt, bpm, inputLatencySeconds, reportAgeSeconds, driftPpm, nextBeatTime} = data;
  if (!within(contextTime, 0, MAX_TIME) || !within(capturedAt, -MAX_DELAY, contextTime) ||
      !within(inputLatencySeconds, 0, MAX_DELAY) || !within(reportAgeSeconds, 0, MAX_DELAY) ||
      !within(driftPpm, -2000, 2000) || !within(bpm, inputBpm * .997, inputBpm * 1.003) ||
      !forecast(nextBeatTime, contextTime, bpm)) return;
  const contextGrid = decodeGrid(data.contextGrid, bpm, -MAX_DELAY, contextTime);
  if (data.contextGrid !== undefined && !contextGrid) return;
  return Object.freeze({contextTime, capturedAt, bpm, inputLatencySeconds, outputLatencySeconds: 0,
    reportAgeSeconds, driftPpm, nextBeatTime, contextGrid});
}

/** Validate a parsed JSON frame before allowing it to update device timing. */
export function decodeBeatFrame(data: unknown): MicrophoneTempoTrackerSnapshot | undefined {
  if (!record(data)) return;
  const {seconds, status, bpm, confidence, phase, beatsPerBar, nextBeat} = data;
  if (status !== 'tracking' && status !== 'listening' && status !== 'lost') return;
  if (!within(seconds, 0, MAX_TIME) || !within(confidence, 0, 1) || !within(bpm, 0, 300) ||
      (status === 'tracking' ? bpm < 30 : bpm !== 0 || confidence !== 0) ||
      (phase !== undefined && (!bpm || !within(phase, 0, 1) || phase === 1)) ||
      (beatsPerBar !== undefined && (!bpm || !within(beatsPerBar, 2, 12) || !Number.isInteger(beatsPerBar))) ||
      !forecast(nextBeat, seconds, bpm)) return;
  const grid = decodeGrid(data.grid, bpm, 0, seconds);
  const timing = decodeTiming(data.timing, bpm);
  if ((data.grid !== undefined && !grid) || (data.timing !== undefined && !timing)) return;
  return Object.freeze({seconds, status, bpm, confidence, phase, beatsPerBar, nextBeat, grid, timing});
}
