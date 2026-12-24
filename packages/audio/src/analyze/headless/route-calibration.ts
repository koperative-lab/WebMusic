import type {TempoCalibrationReport} from '../core/tempo-worklet';
import {createCalibrationStore, type CalibrationStore} from './calibration-store';
import type {MicrophoneTempoTrackerOptions, CalibrationSource} from './microphone-tempo';
import {inputRoute, readDefaults, type TempoInput} from './tempo-input';
import {TempoLatency, type MicrophoneLatencyCalibration} from './tempo-latency';

interface Probe {
  id: number;
  automatic: boolean;
  ready: Promise<MicrophoneLatencyCalibration>;
  resolve(value: MicrophoneLatencyCalibration): void;
  reject(error: unknown): void;
}

/** Bound to one connected input. A changed route invalidates both pending
 * measurements and their storage destination before it can issue a new probe. */
export class RouteCalibration {
  readonly latency: TempoLatency;
  source?: CalibrationSource;
  private store?: CalibrationStore;
  private pending?: Probe;
  private sequence = 0;
  private revision = 0;
  private invalidated = false;
  private clearedAt = -1;
  /** The route in force, and as the last event since then found it. */
  private identity = '';
  private seen = '';
  /** Whether an event left the route's name as it was. */
  private renewed = false;
  private inputId?: string;
  private pollAt = 0;
  private waiting = false;
  private retryOnGap = false;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;

  constructor(private readonly context: AudioContext, private readonly input: TempoInput,
              private readonly options: MicrophoneTempoTrackerOptions,
              private readonly withdraw: (reason: 'timing' | 'restart' | 'interruption') => void,
              private readonly fail: (error: unknown) => void) {
    this.latency = new TempoLatency(context, input.track, options);
  }

  get calibrating() { return !!this.pending; }
  get acceptsReports() { return !this.invalidated && !this.pending && !this.disposed; }

  // A borrowed digital return may receive a synthetic device ID. The
  // render clock pauses both ends of that loop together.
  get liveInput() {
    return !this.input.borrowed || (!!this.inputId && !this.options.calibrationOutput);
  }

  private cancel() {
    this.waiting = false;
    clearTimeout(this.timer);
    this.pending?.reject(new DOMException('Audio route changed.', 'AbortError'));
  }

  dispose() {
    this.disposed = true;
    this.cancel();
  }

  clear() {
    this.clearedAt = this.revision;
    this.cancel();
    this.source = undefined;
    this.latency.reset();
    if (!this.invalidated) this.store?.clear();
    this.withdraw('timing');
  }

  private notify(value: MicrophoneLatencyCalibration, source: CalibrationSource) {
    if (this.disposed) return;
    this.source = source;
    try { this.options.onCalibration?.(value, source); }
    catch (error) { this.fail(error); }
  }

  activate(changed: boolean, cleared = false) {
    this.invalidated = false;
    const route = inputRoute(this.context, this.input, this.options);
    const previous = this.identity;
    this.identity = this.seen = JSON.stringify(route);
    // The same opaque ID after a sinkchange can denote different hardware.
    // Never restore the measurement that this event just retired. A route
    // that was left and is back under its name keeps its measurement.
    const retired = this.renewed && previous === this.identity;
    this.renewed = false;
    const changedInput = this.inputId !== undefined && this.inputId !== route.inputId;
    this.inputId = route.inputId;
    this.store = createCalibrationStore(this.options.persistCalibration, route);
    if (changedInput) this.withdraw('interruption');
    if (this.disposed || this.invalidated) return;
    if (cleared || retired) this.store?.clear();
    if (cleared) return;
    const cached = retired ? undefined : this.store?.load();
    if (this.disposed || this.invalidated || this.clearedAt === this.revision) return;
    if (changed && this.options.autoRecalibrate) {
      this.retryOnGap = true;
      this.waiting = true;
      this.resume();
    }
    if (cached) this.notify(this.latency.apply(cached), 'restored');
  }

  private invalidate() {
    this.invalidated = true;
    this.cancel();
    this.source = this.store = undefined;
    this.latency.reset();
    this.withdraw('timing');
  }

  async refresh(sinkChanged = false) {
    const revision = ++this.revision, route = this.describe();
    if (sinkChanged && route === this.seen) this.renewed = true;
    this.seen = route;
    if (sinkChanged || this.routeChanged()) this.invalidate();
    if (this.disposed) return;
    if (this.options.persistCalibration || this.options.autoRecalibrate) {
      const defaults = await readDefaults(this.input.signal);
      if (this.disposed || revision !== this.revision) return;
      this.input.defaults = defaults;
    }
    if (this.disposed) return;
    // A devicechange can supersede an outstanding sinkchange enumeration
    // even when the new sink has exactly the same opaque identifier.
    if (!this.invalidated) {
      if (!this.routeChanged()) return;
      this.invalidate();
    }
    if (!this.disposed && revision === this.revision) this.activate(true, this.clearedAt === revision);
  }

  private describe() { return JSON.stringify(inputRoute(this.context, this.input, this.options)); }
  private routeChanged() { return this.identity !== this.describe(); }

  private replaceChangedRoute() {
    if (!this.routeChanged()) return false;
    const revision = ++this.revision;
    this.invalidate();
    if (!this.disposed && revision === this.revision) this.activate(true, this.clearedAt === revision);
    return true;
  }

  // Some browsers update track settings without a device list event.
  check(now: number) {
    if (now < this.pollAt || this.disposed || this.invalidated) return;
    this.pollAt = now + .5;
    this.replaceChangedRoute();
  }

  suspend() {
    clearTimeout(this.timer);
    if (this.pending?.automatic) this.waiting = true;
    this.pending?.reject(new DOMException('Context suspended during calibration.', 'AbortError'));
  }

  resume() {
    if (!this.waiting || this.disposed || this.context.state !== 'running') return;
    clearTimeout(this.timer);
    // Coalesce the sink and device list notifications for a single switch.
    this.timer = setTimeout(() => {
      if (!this.waiting || this.disposed || this.context.state !== 'running') return;
      this.waiting = false;
      void this.measure(true).catch(error => {
        if (this.disposed || error?.name === 'AbortError') return;
        try { this.options.onCalibrationError?.(error instanceof Error ? error : new Error(String(error))); }
        catch (failure) { this.fail(failure); }
      });
    }, 350);
  }

  measure(automatic = false): Promise<MicrophoneLatencyCalibration> {
    if (this.invalidated || this.replaceChangedRoute()) {
      return Promise.reject(new DOMException('Audio route changed.', 'AbortError'));
    }
    if (this.pending) return this.pending.ready;
    if (this.disposed || this.context.state !== 'running' || this.input.track.readyState === 'ended') {
      return Promise.reject(new Error('Calibration requires a running audio input.'));
    }
    if (this.options.inputLatencySeconds !== undefined && this.options.outputLatencySeconds !== undefined) {
      return Promise.reject(new Error('Calibration needs at least one automatic latency.'));
    }
    this.waiting = false;
    clearTimeout(this.timer);
    const id = ++this.sequence, {node} = this.input;
    let resolve!: (value: MicrophoneLatencyCalibration) => void, reject!: (error: unknown) => void;
    const ready = new Promise<MicrophoneLatencyCalibration>((yes, no) => { resolve = yes; reject = no; });
    const timer = setTimeout(() => {
      if (this.pending?.id === id) this.pending.reject(new Error('Calibration timed out waiting for audio.'));
    }, 8000);
    const clear = () => { clearTimeout(timer); this.pending = undefined; };
    this.pending = {
      id, automatic, ready,
      resolve(value) { clear(); resolve(value); },
      reject(error) {
        clear();
        try { node.port.postMessage({type: 'cancelCalibration', id}); }
        catch { /* The port may already have failed. */ }
        reject(error);
      },
    };
    try {
      node.port.postMessage({type: 'calibrate', id});
      this.withdraw('restart');
    } catch (error) { this.pending?.reject(error); }
    return ready;
  }

  receive(data: TempoCalibrationReport) {
    const pending = this.pending;
    if (!pending || data.id !== pending.id || this.disposed) return;
    if (this.replaceChangedRoute()) return;
    if ('error' in data && data.interrupted && pending.automatic && this.retryOnGap) {
      // A digital stream may renegotiate channels after it starts. Discard
      // the partial capture and allow one more settled measurement.
      this.retryOnGap = false;
      pending.reject(new DOMException(data.error, 'AbortError'));
      this.waiting = true;
      this.resume();
      return;
    }
    try {
      if ('error' in data) throw new Error(data.error);
      if (this.context.state !== 'running') throw new Error('Calibration interrupted.');
      const value = this.latency.apply(data);
      pending.resolve(value);
      this.store?.save(value);
      this.notify(value, pending.automatic ? 'automatic' : 'manual');
    } catch (error) { pending.reject(error); }
  }
}
