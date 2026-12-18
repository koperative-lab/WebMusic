import type {TransportClockReader} from '@webmusic/kernel/transport';
import {BeatGrid} from '../../core/time/BeatGrid';
import {deviceLatency} from '../../core/time/output-latency';
import type {StreamingBeats} from '../core/streaming-beats';
import type {TempoWorkletReport} from '../core/tempo-worklet';
import type {TempoTrackerSnapshot} from './tempo-tracker';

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

export interface TempoTiming {
  /** AudioContext time on receipt, at least the end of the rendered block. */
  readonly contextTime: number;
  /** Capture time of the block end on the context axis, including input compensation. */
  readonly capturedAt: number;
  readonly inputLatencySeconds: number;
  readonly outputLatencySeconds: number;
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

function captureDelay(track: MediaStreamTrack) {
  try {
    const settings = track.getSettings?.() as (MediaTrackSettings & {latency?: number}) | undefined;
    const seconds = settings?.latency;
    if (seconds !== undefined && Number.isFinite(seconds) && seconds >= 0) return seconds;
  } catch { /* Some devices cannot report capture latency. */ }
  return 0;
}

// Preserve exact downbeat membership through non-linear, unwrapped clocks.
// A clock exposes only its current anchor. Extrapolating it backwards across
// a seek, pause or rate change would put old input on the new timeline.
function mapGrid(source: BeatGrid, offset: number, clock?: TransportClockReader) {
  const start = clock?.state.originTime ?? -Infinity;
  const beats: number[] = [], downbeats: number[] = [];
  const bars = source.downbeats && new Set(source.downbeats);
  for (const beat of source.beats) {
    const time = beat + offset;
    if (time < start) continue;
    const position = clock ? clock.positionAt(time) : time;
    if (beats.length && position <= beats[beats.length - 1]) continue;
    beats.push(position);
    if (bars?.has(beat)) downbeats.push(position);
  }
  if (beats.length) return new BeatGrid({
    bpm: source.bpm / (clock?.rate ?? 1), beats, downbeats: downbeats.length ? downbeats : undefined,
  });
}

/** The worklet frame clock is the only source of capture timestamps. */
export function createTempoTiming(context: AudioContext, track: MediaStreamTrack, options: TempoTimingOptions) {
  const {inputLatencySeconds = captureDelay(track), lookaheadSeconds = .02, playbackClock} = options;
  let lastSource: BeatGrid | undefined, contextGrid: BeatGrid | undefined;
  let lastOrigin = 0;
  return (report: TempoWorkletReport, state: TempoTrackerSnapshot, follower: StreamingBeats): TempoTiming => {
    const origin = report.originFrame / context.sampleRate;
    const end = origin + state.seconds;
    const contextTime = Math.max(end, context.currentTime);
    const outputLatencySeconds = options.outputLatencySeconds ?? deviceLatency(context, contextTime);
    const capturedAt = end - inputLatencySeconds;
    const offset = origin - inputLatencySeconds;
    const base = {contextTime, capturedAt, inputLatencySeconds, outputLatencySeconds, reportAgeSeconds: contextTime - end};
    if (!state.grid) return Object.freeze(base);
    if (lastSource !== state.grid || lastOrigin !== origin) {
      contextGrid = mapGrid(state.grid, offset);
      lastSource = state.grid;
      lastOrigin = origin;
    }
    // Advance the fitted pulse past the delivery queue and both device
    // delays. The detected attacks are already dated at the leading edge.
    const after = contextTime + lookaheadSeconds + outputLatencySeconds - offset;
    const prediction = context.state === 'running' ? follower.predictAfter(after) : undefined;
    if (prediction === undefined) return Object.freeze({...base, contextGrid});
    const nextBeatTime = offset + prediction;
    const scheduleTime = nextBeatTime - outputLatencySeconds;
    const live = {...base, contextGrid, nextBeatTime, scheduleTime};
    const clock = typeof playbackClock === 'function' ? playbackClock() : playbackClock;
    if (!clock || clock.paused || contextTime < clock.state.originTime) return Object.freeze(live);
    const playbackGrid = mapGrid(state.grid, offset - outputLatencySeconds, clock);
    return Object.freeze({...live, playbackGrid, nextBeatPosition: clock.positionAt(scheduleTime)});
  };
}
