import {deviceLatency} from '../../core/time/output-latency';
import type {TempoCalibrationResult} from '../core/tempo-calibration';
import type {TempoTimingOptions} from './tempo-timing';

/**
 * The measured path includes acoustic propagation. Its one-way split is estimated,
 * and follows the output delay until the device first reports a settled one.
 */
export interface MicrophoneLatencyCalibration {
  /** AudioContext seconds when the result was received. */
  readonly contextTime: number;
  readonly roundTripSeconds: number;
  readonly inputLatencySeconds: number;
  readonly outputLatencySeconds: number;
  readonly confidence: number;
  /** Number of consistent probe returns. */
  readonly measurements: number;
  /**
   * Set once a suspension has followed the measurement, and on every result that comes from storage:
   * the delay can now differ from the measured one by some tens of milliseconds.
   */
  readonly approximate?: true;
}

type Measurement = Omit<MicrophoneLatencyCalibration, 'inputLatencySeconds' | 'outputLatencySeconds'>;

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
  private time = 0;
  /** What the device reports, before calibration. */
  delay = 0;
  slope = 0;

  private value(time: number) {
    return this.delay + this.offset + this.slope * Math.max(-24, Math.min(2, time - this.time));
  }

  at(time: number) { return Math.max(0, this.value(time)); }

  anchor(time: number, observed: number, calibrated = observed) {
    this.points.length = 0;
    this.points.push({time, delay: observed});
    this.delay = observed;
    this.time = time;
    this.offset = calibrated - observed;
    this.slope = 0;
  }

  /** Use this delay at `time`, and what the device reports from here on relative to it. */
  calibrate(time: number, seconds: number) { this.offset += seconds - this.value(time); }

  /** Begin the fit at the newest observations. Those before were not of this delay. */
  settle() { this.points.splice(0, this.points.length - 5); }

  observe(time: number, delay: number) {
    const points = this.points;
    if (!points.length || time < this.time || time - this.time > 2) {
      this.anchor(time, delay, delay + this.offset);
      return;
    }
    this.time = time;
    points.push({time, delay});
    if (points.length > 49) points.shift();
    // A persistent step means a new buffer depth, not a large clock skew.
    const recent = points.slice(-3);
    const prior = points.length >= 6 ? median(points.slice(-8, -3).map(p => p.delay)) : delay;
    if (recent.every(p => Math.abs(p.delay - prior) > .005 && Math.abs(p.delay - delay) < .004)) {
      points.splice(0, points.length - 3);
    }
    if (points.length < 3) {
      this.delay = delay;
      return;
    }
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

// A context that has just started, or changed its output, first says nothing
// about the output, then only its own buffer, and after some tens of
// milliseconds the delay that will stay.
const SETTLE_SECONDS = 1;

/** Per-run device estimates. No device identifiers, timers or audio history. */
export class TempoLatency {
  readonly input = new DelayTrend();
  readonly output = new DelayTrend();
  private sampledAt = -Infinity;
  private settling = true;
  private settlesAt?: number;
  calibration?: MicrophoneLatencyCalibration;

  constructor(private readonly context: AudioContext, private readonly track: MediaStreamTrack,
              private readonly options: TempoTimingOptions) {
    this.settle();
  }

  private inputDelay() { return this.options.inputLatencySeconds ?? captureDelay(this.track); }
  private outputDelay(time: number) {
    return this.options.outputLatencySeconds ?? deviceLatency(this.context, time);
  }

  /** Whether the output has begun to report. Its first stamps stand at zero. */
  private reportsOutput() {
    try {
      if ((this.context.getOutputTimestamp?.().contextTime ?? 0) > 0) return true;
    } catch { /* The reported latency remains. */ }
    return this.context.outputLatency > 0;
  }

  private settle() {
    this.settling = this.options.outputLatencySeconds === undefined;
    this.settlesAt = undefined;
  }

  update(time: number) {
    if (time >= this.sampledAt && time - this.sampledAt < (this.settling ? .02 : .5)) return;
    this.sampledAt = time;
    this.input.observe(time, this.inputDelay());
    this.output.observe(time, this.outputDelay(time));
    if (!this.settling) return;
    // The measurement already contains the delay that only now becomes
    // known. Keep its sum and move the boundary between its two sides.
    if (this.calibration) this.divide(time, this.calibration);
    if (this.settlesAt === undefined && this.reportsOutput()) this.settlesAt = time + SETTLE_SECONDS;
    if (this.settlesAt === undefined || time < this.settlesAt) return;
    this.settling = false;
    this.input.settle();
    this.output.settle();
  }

  private anchor() {
    this.sampledAt = this.context.currentTime;
    this.input.anchor(this.sampledAt, this.inputDelay());
    this.output.anchor(this.sampledAt, this.outputDelay(this.sampledAt));
    this.settle();
  }

  reset() {
    this.calibration = undefined;
    this.anchor();
  }

  private divide(time: number, measured: Measurement) {
    const {inputLatencySeconds: input, outputLatencySeconds: output} = this.options;
    const total = measured.roundTripSeconds, reported = this.input.delay;
    // Only the sum is identifiable from a single acoustic path. Prefer a
    // fixed side, then the output timestamp and finally track metadata.
    const estimate = this.output.delay || (reported ? Math.max(0, total - reported) : 0);
    const outputLatencySeconds = output ?? (input === undefined ? Math.min(total, estimate) : total - input);
    const inputLatencySeconds = input ?? total - outputLatencySeconds;
    this.input.calibrate(time, inputLatencySeconds);
    this.output.calibrate(time, outputLatencySeconds);
    const current = this.calibration;
    if (current === measured && current.outputLatencySeconds === outputLatencySeconds) return current;
    return this.calibration = Object.freeze({...measured, inputLatencySeconds, outputLatencySeconds});
  }

  /** Keep the calibration in use, but as one of a former connection. */
  markApproximate() {
    if (this.calibration) this.calibration = Object.freeze({...this.calibration, approximate: true});
    return this.calibration;
  }

  apply(report: TempoCalibrationResult, approximate?: true) {
    const {roundTripSeconds: total, confidence, measurements} = report;
    const {inputLatencySeconds: input, outputLatencySeconds: output} = this.options;
    if (!(total >= 0 && total <= .5 && confidence > 0 && confidence <= 1 &&
          Number.isInteger(measurements) && measurements >= 3 && measurements <= 5)) {
      throw new Error('Invalid calibration measurement.');
    }
    if ((input ?? 0) > total || (output ?? 0) > total) {
      throw new RangeError('Fixed latency exceeds the measured round trip.');
    }
    this.anchor();
    return this.divide(this.sampledAt, {
      contextTime: this.sampledAt, roundTripSeconds: total, confidence, measurements, ...(approximate && {approximate}),
    });
  }
}
