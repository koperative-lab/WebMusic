import {TransportClock} from '@webmusic/kernel/transport';
import type {BeatGrid} from '../../core/time/BeatGrid';
import {outputTime, reportedOutputLatency} from '../../core/time/output-latency';
import type {MicrophoneTempoTrackerSnapshot} from './microphone-tempo';
import {mapGrid, validateTiming, type TempoTimingOptions} from './tempo-timing';

export interface DeviceClockOptions extends Pick<TempoTimingOptions, 'playbackClock' | 'outputLatencySeconds' | 'lookaheadSeconds'> {
  /** Borrow this output's local render clock and optionally its playback transport. */
  context: AudioContext;
}

/** Seconds in the render clocks at the two ends of a reference → device → reference exchange. */
export interface DeviceClockExchange {
  readonly referenceSent: number;
  readonly deviceReceived: number;
  readonly deviceSent: number;
  readonly referenceReceived: number;
}

export interface DeviceClockEstimate {
  /** The fitted pair at the latest observation, in context seconds. */
  readonly referenceTime: number;
  readonly deviceTime: number;
  /** Device minus reference at the observation, in seconds. */
  readonly offsetSeconds: number;
  /** Relative clock skew. A faster device has positive drift. */
  readonly driftPpm: number;
  readonly samples: number;
}

export interface DeviceClockSync {
  connect(id: string, options: DeviceClockOptions): void;
  disconnect(id: string): void;
  /** In exchange mode only. False for invalid, too frequent, out-of-order or outlying samples. */
  observe(id: string, exchange: DeviceClockExchange): boolean;
  estimate(id: string): DeviceClockEstimate | undefined;
  /** Keep input-relative fields, projecting timing to this device's render and playback axes. */
  project(id: string, frame: MicrophoneTempoTrackerSnapshot): MicrophoneTempoTrackerSnapshot | undefined;
  /** Detach all listeners. Never pause, start or close borrowed resources. */
  dispose(): void;
}

function median(series: number[]) {
  series.sort((a, b) => a - b);
  return (series[series.length >> 1] + series[(series.length - 1) >> 1]) / 2;
}

interface Pair {reference: number; offset: number; delay: number}

/** A bounded affine map of reference seconds to device seconds. No musical clock is advanced. */
class DeviceFit {
  readonly clock = new TransportClock();
  private readonly pairs: Pair[] = [];
  private readonly pendingPath: Pair[] = [];
  private pathDelay = Infinity;
  private pathBias = 0;
  estimate?: DeviceClockEstimate;
  private suspect?: Pair;
  private stamp?: {time: number; delay: number};
  private markers = new Map<number, {captured: number; scheduled: number}>();
  private grid?: {source: BeatGrid; mapped?: BeatGrid; scheduled(t: number): number};

  constructor(public from = -Infinity, readonly deviceFrom = -Infinity) {}

  projectGrid(source: BeatGrid, latency: number) {
    // Keep only the current grid's markers. Subsequent drift or latency
    // estimates must not move pulses that were already heard.
    if (this.grid?.source !== source) {
      const previous = this.markers;
      const current = new Map<number, {captured: number; scheduled: number}>();
      const mapped = mapGrid(source, source.bpm / this.clock.rate, t => {
        const captured = this.clock.positionAt(t);
        const marker = previous.get(t) ?? {captured, scheduled: captured - latency};
        current.set(t, marker);
        return marker.captured;
      }, undefined, this.from);
      this.markers = current;
      this.grid = {source, mapped, scheduled: t => current.get(t)!.scheduled};
    }
    return this.grid;
  }

  latency(context: AudioContext, now: number) {
    const time = outputTime(context, now);
    if (time === undefined) return reportedOutputLatency(context);
    if (this.stamp && this.stamp.time >= time) return this.stamp.delay;
    this.stamp = {time, delay: now - time};
    return this.stamp.delay;
  }

  // Confirm a change in network path before treating it as clock evidence.
  // A shorter path only needs confirmation if undoing an earlier correction.
  private remoteTime(reference: number, device: number, delay: number) {
    const {pendingPath, estimate} = this;
    if (estimate && reference - estimate.referenceTime < .5) return;
    const difference = delay - this.pathDelay;
    if (difference > .02 || (difference < -.02 && this.pathBias !== 0)) {
      const recent = pendingPath[pendingPath.length - 1];
      if (recent && reference - recent.reference < .5) return;
      if (recent && (reference - recent.reference > 2 || (recent.delay - this.pathDelay) * difference < 0)) {
        pendingPath.length = 0;
      }
      pendingPath.push({reference, delay, offset: device - this.clock.positionAt(reference)});
      if (pendingPath.length < 3) return;
      // A one-way queue adds up to half the extra RTT to the midpoint.
      // Absorb only a plausible step relative to a settled clock. Larger
      // discontinuities still go through the ordinary offset jump check.
      const next = median(pendingPath.map(p => p.delay));
      const bias = median(pendingPath.map(p => p.offset));
      if (this.pairs.length >= 5 && Math.abs(bias - this.pathBias) <= Math.abs(next - this.pathDelay) / 2 + .004) {
        this.pathBias = Math.abs(bias) < .0001 ? 0 : bias;
      }
      this.pathDelay = next;
    }
    pendingPath.length = 0;
    this.pathDelay = Math.min(this.pathDelay, delay);
    return device - this.pathBias;
  }

  accept(reference: number, device: number, delay: number, local: boolean) {
    const {clock, pairs, estimate} = this;
    if (!local) {
      const corrected = this.remoteTime(reference, device, delay);
      if (corrected === undefined) return false;
      device = corrected;
    }
    const offset = device - reference;
    if (estimate) {
      const elapsed = reference - estimate.referenceTime;
      // A single scheduling stall must not move the clock. If the new
      // offset persists, start another segment and discard its old slope.
      if (elapsed < 0 || Math.abs(device - clock.positionAt(reference)) > .035) {
        const suspect = this.suspect;
        this.suspect = {reference, offset, delay};
        if (!suspect || reference <= suspect.reference || Math.abs(offset - suspect.offset) > .01) return false;
        this.from = suspect.reference;
        this.markers = new Map();
        pairs.length = 0;
        pairs.push(suspect);
      } else if (elapsed < .5) {
        this.suspect = undefined;
        return local;
      }
    }
    this.suspect = undefined;
    this.grid = undefined;
    if (this.from === Infinity) this.from = reference;
    pairs.push({reference, offset, delay});
    if (pairs.length > 49) pairs.shift();

    // Median long-baseline slopes resist both transient clock read jitter
    // and asymmetric packet delays. Stay at unity until there is evidence.
    const span = reference - pairs[0].reference;
    const slopes: number[] = [];
    if (span >= 8 && pairs.length >= 5) {
      for (let i = 1; i < pairs.length; i++) {
        for (let j = 0; j < i; j++) {
          const elapsed = pairs[i].reference - pairs[j].reference;
          if (elapsed < span / 2) break;
          slopes.push((pairs[i].offset - pairs[j].offset) / elapsed);
        }
      }
    }
    let skew = slopes.length ? median(slopes) : 0;
    if (Math.abs(skew) > .002) skew = 0;
    let offsetSeconds = median(pairs.map(p => p.offset + (reference - p.reference) * skew));
    if (!local && estimate && slopes.length) {
      // Separate phase from frequency. Network noise should change the
      // oscillator estimate much more slowly than it can adjust the phase.
      const noise = median(pairs.map(p => Math.abs(p.offset + (reference - p.reference) * skew - offsetSeconds)));
      const elapsed = reference - estimate.referenceTime;
      const previous = clock.rate - 1;
      skew = previous + (skew - previous) * elapsed / (elapsed + Math.min(20, noise * 20000));
      const predicted = clock.positionAt(reference) - reference;
      const target = median(pairs.slice(-17).map(p => p.offset + (reference - p.reference) * skew));
      const adjustment = (target - predicted) * elapsed / (elapsed + Math.min(2, noise * 1000));
      const limit = elapsed * .002;
      offsetSeconds = predicted + Math.max(-limit, Math.min(limit, adjustment));
    }
    const deviceTime = reference + offsetSeconds;
    clock.setRate(1 + skew, reference);
    clock.start(reference, deviceTime);
    this.estimate = Object.freeze({referenceTime: reference, deviceTime, offsetSeconds,
      driftPpm: skew * 1e6, samples: pairs.length});
    return true;
  }
}

interface Device {
  options: DeviceClockOptions;
  fit: DeviceFit;
  reset(): void;
}

/**
 * A local reference takes paired render-clock readings on connect/project.
 * Omit the reference for host-delivered four-timestamp exchanges, sending
 * completed exchanges and microphone snapshots to each receiving device.
 * A device belongs to one mode only. No network, audio nodes or timers.
 */
export function createDeviceClockSync(reference?: AudioContext): DeviceClockSync {
  const devices = new Map<string, Device>();
  let disposed = false;
  const reset = () => { for (const device of devices.values()) device.reset(); };
  reference?.addEventListener('statechange', reset);
  reference?.addEventListener('sinkchange', reset);

  function current(id: string) {
    const device = devices.get(id);
    if (!device) return;
    const {context} = device.options;
    if (context.state !== 'running' || (reference && reference.state !== 'running')) return;
    const previous = device.fit.estimate;
    if (previous && (context.currentTime - previous.deviceTime > 10 ||
        (reference && reference.currentTime - previous.referenceTime > 10))) {
      device.fit = new DeviceFit(reference?.currentTime ?? Infinity, device.fit.deviceFrom);
    }
    return device;
  }

  function sample(device: Device) {
    if (!reference) return !!device.fit.estimate;
    const start = reference.currentTime;
    const peer = device.options.context.currentTime;
    const end = reference.currentTime;
    if (end < start || end - start > .02) return false;
    return device.fit.accept((start + end) / 2, peer, end - start, true);
  }

  function disconnect(id: string) {
    const device = devices.get(id);
    if (!device) return;
    devices.delete(id);
    device.options.context.removeEventListener('statechange', device.reset);
    device.options.context.removeEventListener('sinkchange', device.reset);
  }

  return {
    connect(id, options) {
      if (disposed) throw new Error('Device clock sync has been disposed.');
      if (!id.trim() || devices.has(id)) throw new Error('A device needs a unique, nonempty id.');
      const {context} = options;
      if (context.state === 'closed' || reference?.state === 'closed') throw new Error('Cannot sync a closed context.');
      validateTiming(options, context);
      const device: Device = {
        options: {...options}, fit: new DeviceFit(),
        // In exchange mode the first fresh pair establishes the new
        // reference boundary. Reject in-flight packets from the old sink.
        reset() { device.fit = new DeviceFit(reference?.currentTime ?? Infinity, context.currentTime); },
      };
      devices.set(id, device);
      context.addEventListener('statechange', device.reset);
      context.addEventListener('sinkchange', device.reset);
      if (current(id)) sample(device);
    },
    disconnect,
    observe(id, exchange) {
      const device = current(id);
      if (!device || reference) return false;
      const {referenceSent: a, deviceReceived: b, deviceSent: c, referenceReceived: d} = exchange;
      if (![a, b, c, d].every(t => Number.isFinite(t) && t >= 0) || a > d || b > c) return false;
      const delay = (d - a) - (c - b);
      const now = device.options.context.currentTime;
      if (delay < 0 || delay > .25 || c > now + .02 || now - b > 10 || b < device.fit.deviceFrom) return false;
      return device.fit.accept(a + (d - a) / 2, b + (c - b) / 2, delay, false);
    },
    estimate(id) { return current(id)?.fit.estimate; },
    project(id, frame) {
      const device = current(id);
      if (!device || !sample(device) || !frame.timing) return;
      const {fit, options} = device;
      const {context, playbackClock, lookaheadSeconds = .02} = options;
      const source = frame.timing;
      const now = context.currentTime;
      const map = (t: number) => fit.clock.positionAt(t);
      const receipt = map(source.contextTime);
      if (receipt > now + .035 || source.contextTime < fit.from) return;
      const contextTime = Math.max(now, receipt);
      const outputLatencySeconds = options.outputLatencySeconds ??
        (context === reference ? source.outputLatencySeconds : fit.latency(context, now));
      const rate = fit.clock.rate;
      // contextGrid is input-compensated. Its nominal tempo excludes any
      // changes in the reference output delay, which are local to that sink.
      const inputBpm = source.contextGrid?.bpm ?? source.bpm;
      const bpm = inputBpm / rate;
      const grid = source.contextGrid && fit.projectGrid(source.contextGrid, outputLatencySeconds);
      const timing = {
        contextTime, capturedAt: map(source.capturedAt), bpm, contextGrid: grid?.mapped, outputLatencySeconds,
        driftPpm: inputBpm ? (1 - frame.bpm / inputBpm) * 1e6 : 0,
        reportAgeSeconds: source.reportAgeSeconds * rate + contextTime - receipt,
        inputLatencySeconds: source.inputLatencySeconds * rate,
      };
      const nextBeatTime = source.nextBeatTime === undefined ? undefined : map(source.nextBeatTime);
      if (nextBeatTime === undefined || nextBeatTime - outputLatencySeconds <= contextTime + lookaheadSeconds) {
        return Object.freeze({...frame, timing: Object.freeze(timing)});
      }
      const scheduleTime = nextBeatTime - outputLatencySeconds;
      const clock = typeof playbackClock === 'function' ? playbackClock() : playbackClock;
      if (current(id) !== device || device.fit !== fit) return;
      const active = clock && !clock.paused && contextTime >= clock.state.originTime;
      const playbackGrid = active && grid
        ? mapGrid(grid.source, bpm, grid.scheduled, clock, fit.from) : undefined;
      const nextBeatPosition = active ? clock.positionAt(scheduleTime) : undefined;
      return Object.freeze({...frame, timing: Object.freeze({...timing, nextBeatTime, scheduleTime,
        playbackGrid, nextBeatPosition})});
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of devices.keys()) disconnect(id);
      reference?.removeEventListener('statechange', reset);
      reference?.removeEventListener('sinkchange', reset);
    },
  };
}
