import {outputTime, reportedOutputLatency} from '../../core/time/output-latency';
import type {TempoCalibrationReport} from '../core/tempo-worklet';
import type {TempoTimingOptions} from './tempo-timing';

/** The measured path includes acoustic propagation. Its one-way split is estimated. */
export interface MicrophoneLatencyCalibration {
  /** AudioContext seconds when the result was received. */
  readonly contextTime: number;
  readonly roundTripSeconds: number;
  readonly inputLatencySeconds: number;
  readonly outputLatencySeconds: number;
  readonly confidence: number;
  /** Number of consistent probe returns. */
  readonly measurements: number;
}

function captureDelay(track: MediaStreamTrack) {
  try {
    const settings = track.getSettings?.() as (MediaTrackSettings & {latency?: number}) | undefined;
    const seconds = settings?.latency;
    if (seconds !== undefined && Number.isFinite(seconds) && seconds >= 0) return seconds;
  } catch { /* Some devices cannot report capture latency. */ }
  return 0;
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const i = values.length >> 1;
  return (values[i] + values[(values.length - 1) >> 1]) / 2;
}

// Fit observed path delay, never musical tempo, port arrival jitter or the
// difference between a suspended AudioContext and an advancing wall clock.
class DelayTrend {
  private readonly points: {time: number; delay: number}[] = [];
  private offset = 0;
  private delay = 0;
  private time = 0;
  slope = 0;

  at(time: number) {
    return Math.max(0, this.delay + this.offset + this.slope * Math.max(-24, Math.min(2, time - this.time)));
  }

  anchor(time: number, observed: number, calibrated = observed) {
    this.points.length = 0;
    this.points.push({time, delay: observed});
    this.delay = observed;
    this.time = time;
    this.offset = calibrated - observed;
    this.slope = 0;
  }

  observe(time: number, delay: number) {
    const points = this.points;
    if (!points.length || time < this.time || time - this.time > 2) {
      this.anchor(time, delay, delay + this.offset);
      return;
    }
    points.push({time, delay});
    if (points.length > 49) points.shift();
    // A persistent step means a new buffer depth, not a large clock skew.
    const recent = points.slice(-3);
    const prior = points.length >= 6 ? median(points.slice(-8, -3).map(p => p.delay)) : delay;
    if (recent.every(p => Math.abs(p.delay - prior) > .005 && Math.abs(p.delay - delay) < .004)) {
      this.anchor(time, delay, delay + this.offset);
      return;
    }
    this.time = time;
    if (points.length < 3) return;
    const span = time - points[0].time;
    const slopes: number[] = [];
    if (span >= 8) {
      // Long baselines suppress render-quantum jitter. Ignore isolated
      // stale stamps and require a trend larger than the residual noise.
      for (let i = 1; i < points.length; i++) {
        const end = points[i];
        for (let j = 0; j < i; j++) {
          const start = points[j], elapsed = end.time - start.time;
          if (elapsed < span / 2) break;
          slopes.push((end.delay - start.delay) / elapsed);
        }
      }
    }
    let slope = slopes.length ? median(slopes) : 0;
    const delays = points.map(p => p.delay + slope * (time - p.time));
    const fitted = median(delays);
    if (Math.abs(slope) > .001 || Math.abs(slope) * span <= 2 * median(delays.map(d => Math.abs(d - fitted)))) slope = 0;
    this.slope = slope;
    this.delay = slope ? fitted : median(points.slice(-5).map(p => p.delay));
  }
}

/** Per-run device estimates. No device identifiers, timers or audio history. */
export class TempoLatency {
  readonly input = new DelayTrend();
  readonly output = new DelayTrend();
  private sampledAt = -Infinity;
  private lastStamp?: {at: number; delay: number};
  calibration?: MicrophoneLatencyCalibration;

  constructor(private readonly context: AudioContext, private readonly track: MediaStreamTrack,
              private readonly options: TempoTimingOptions) {}

  private inputDelay() { return this.options.inputLatencySeconds ?? captureDelay(this.track); }
  private outputDelay(time: number) {
    if (this.options.outputLatencySeconds !== undefined) return this.options.outputLatencySeconds;
    const at = outputTime(this.context, time);
    // Reusing one frozen stamp on successive reports would add every
    // elapsed second to the delay and eventually suppress every forecast.
    if (at === undefined) return reportedOutputLatency(this.context);
    if (this.lastStamp && at <= this.lastStamp.at) return this.lastStamp.delay;
    const delay = time - at;
    this.lastStamp = {at, delay};
    return delay;
  }

  update(time: number) {
    if (time >= this.sampledAt && time - this.sampledAt < .5) return;
    this.sampledAt = time;
    this.input.observe(time, this.inputDelay());
    this.output.observe(time, this.outputDelay(time));
  }

  reset() {
    this.calibration = undefined;
    this.lastStamp = undefined;
    this.sampledAt = this.context.currentTime;
    this.input.anchor(this.sampledAt, this.inputDelay());
    this.output.anchor(this.sampledAt, this.outputDelay(this.sampledAt));
  }

  apply(report: Exclude<TempoCalibrationReport, {error: string}>) {
    const {roundTripSeconds: total, confidence, measurements} = report;
    const {inputLatencySeconds: input, outputLatencySeconds: output} = this.options;
    if (!(total >= 0 && total <= .5 && confidence > 0 && confidence <= 1 &&
          Number.isInteger(measurements) && measurements >= 3 && measurements <= 5)) {
      throw new Error('Invalid calibration measurement.');
    }
    if ((input ?? 0) > total || (output ?? 0) > total) {
      throw new RangeError('Fixed latency exceeds the measured round trip.');
    }
    const now = this.context.currentTime;
    const reportedInput = this.inputDelay(), reportedOutput = this.outputDelay(now);
    // Only the sum is identifiable from a single acoustic path. Prefer a
    // fixed side, then the output timestamp and finally track metadata.
    const estimate = reportedOutput || (reportedInput ? Math.max(0, total - reportedInput) : 0);
    const out = output ?? (input === undefined ? Math.min(total, estimate) : total - input);
    const capture = input ?? total - out;
    this.sampledAt = now;
    this.input.anchor(now, reportedInput, capture);
    this.output.anchor(now, reportedOutput, out);
    return this.calibration = Object.freeze({
      contextTime: now, roundTripSeconds: total, inputLatencySeconds: capture, outputLatencySeconds: out,
      confidence, measurements,
    });
  }
}
