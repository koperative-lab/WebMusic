import type {TransportClockReader} from '@webmusic/kernel/transport';
import {BeatGrid} from '../../core/time/BeatGrid';
import type {TempoLatency} from './tempo-latency';
import type {InputBeats} from './input-beats';
import type {TempoWorkletReport} from '../core/tempo-worklet';
import type {TempoTrackerSnapshot} from './tempo-tracker';

/** The latencies and the lead used to place heard beats on the playback clock. */
export interface TempoTimingOptions {
  /** Capture delay in seconds. Defaults to track settings, then zero. */
  inputLatencySeconds?: number;
  /** Output delay in seconds. Defaults to the same device estimate as stretch playback. */
  outputLatencySeconds?: number;
  /** Minimum scheduling lead in seconds. Defaults to 0.02. */
  lookaheadSeconds?: number;
  /** Borrow the transport using this AudioContext. A getter can follow player preparation or replacement. */
  playbackClock?: TransportClockReader | (() => TransportClockReader | undefined);
}

/** The beats heard through a microphone, moved to the AudioContext’s clock with its latencies taken out. */
export interface TempoTiming {
  /** AudioContext time on receipt, at least the end of the rendered block. */
  readonly contextTime: number;
  /** Capture time of the block end on the context axis, including input compensation. */
  readonly capturedAt: number;
  readonly inputLatencySeconds: number;
  readonly outputLatencySeconds: number;
  /** Signed rate of change of the observed input and output delays, in parts per million. */
  readonly driftPpm: number;
  /** Local BPM on the compensated scheduling clock. Zero without a lock. */
  readonly bpm: number;
  /** Time between the end of the worklet block and its receipt. */
  readonly reportAgeSeconds: number;
  /** Observed beats in compensated AudioContext seconds. */
  readonly contextGrid?: BeatGrid;
  /** Predicted audible pulse and the earlier time to schedule it, both in context seconds. */
  readonly nextBeatTime?: number;
  readonly scheduleTime?: number;
  /** Beats on the current playback anchor's unwrapped position axis. */
  readonly playbackGrid?: BeatGrid;
  /** Unwrapped playback position at scheduleTime. */
  readonly nextBeatPosition?: number;
}

export function validateTiming(options: TempoTimingOptions, context?: AudioContext) {
  for (const key of ['inputLatencySeconds', 'outputLatencySeconds', 'lookaheadSeconds'] as const) {
    const value = options[key];
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      throw new RangeError(key + ' must be finite, nonnegative seconds.');
    }
  }
  if (options.playbackClock && !context) throw new Error('A playback clock requires its shared AudioContext.');
}

// Preserve exact downbeat membership through non-linear, unwrapped clocks.
// A clock exposes only its current anchor. Extrapolating it backwards across
// a seek, pause or rate change would put old input on the new timeline.
function mapGrid(source: BeatGrid, bpm: number, project: (beat: number) => number, clock?: TransportClockReader) {
  const start = clock?.state.originTime ?? -Infinity;
  const beats: number[] = [], downbeats: number[] = [];
  const bars = source.downbeats && new Set(source.downbeats);
  for (const beat of source.beats) {
    const time = project(beat);
    if (time < start) continue;
    const position = clock ? clock.positionAt(time) : time;
    if (beats.length && position <= beats[beats.length - 1]) continue;
    beats.push(position);
    if (bars?.has(beat)) downbeats.push(position);
  }
  if (beats.length) return new BeatGrid({
    bpm: bpm / (clock?.rate ?? 1), beats, downbeats: downbeats.length ? downbeats : undefined,
  });
}

/** The worklet frame clock is the only source of capture timestamps. */
export function createTempoTiming(context: AudioContext, latency: TempoLatency, options: TempoTimingOptions) {
  const {lookaheadSeconds = .02, playbackClock} = options;
  let lastSource: BeatGrid | undefined, contextGrid: BeatGrid | undefined;
  let lastOrigin = 0;
  // Retain only the active grid's dates. New delay estimates must not move
  // previously captured beats, especially at the far end of a long history.
  let markers = new Map<number, {captured: number; scheduled: number}>();
  return (report: TempoWorkletReport, state: TempoTrackerSnapshot, follower: InputBeats): TempoTiming => {
    const origin = report.originFrame / context.sampleRate;
    const end = origin + state.seconds;
    const contextTime = Math.max(end, context.currentTime);
    latency.update(contextTime);
    const {input, output} = latency;
    const inputLatencySeconds = input.at(end);
    const outputLatencySeconds = output.at(contextTime);
    const capturedAt = end - inputLatencySeconds;
    const drift = input.slope + output.slope;
    const bpm = state.bpm / (1 - drift);
    const base = {contextTime, capturedAt, inputLatencySeconds, outputLatencySeconds,
      reportAgeSeconds: contextTime - end, driftPpm: drift * 1e6, bpm};
    if (report.reset || lastOrigin !== origin || !state.grid) {
      markers.clear();
      lastSource = contextGrid = undefined;
      lastOrigin = origin;
    }
    if (!state.grid) return Object.freeze(base);
    if (lastSource !== state.grid) {
      const current = new Map<number, {captured: number; scheduled: number}>();
      for (const beat of state.grid.beats) {
        const raw = beat + origin;
        const captured = raw - input.at(raw);
        current.set(beat, markers.get(beat) ?? {captured, scheduled: captured - output.at(raw)});
      }
      markers = current;
      contextGrid = mapGrid(state.grid, state.bpm / (1 - input.slope), beat => markers.get(beat)!.captured);
      lastSource = state.grid;
    }
    // Find the first forecast that clears the lead after both device
    // delays. Querying cannot consume a pulse or feed it back as evidence.
    const deadline = contextTime + lookaheadSeconds;
    let prediction = context.state === 'running' ? follower.predictAfter(deadline - origin) : undefined;
    while (prediction !== undefined) {
      const raw = origin + prediction;
      const nextBeatTime = raw - input.at(raw);
      const scheduleTime = nextBeatTime - output.at(raw);
      if (scheduleTime > deadline) {
        const live = {...base, contextGrid, nextBeatTime, scheduleTime};
        const clock = typeof playbackClock === 'function' ? playbackClock() : playbackClock;
        if (!clock || clock.paused || contextTime < clock.state.originTime) return Object.freeze(live);
        const playbackGrid = mapGrid(state.grid, bpm, beat => markers.get(beat)!.scheduled, clock);
        return Object.freeze({...live, playbackGrid, nextBeatPosition: clock.positionAt(scheduleTime)});
      }
      prediction = follower.predictAfter(prediction);
    }
    return Object.freeze({...base, contextGrid});
  };
}
