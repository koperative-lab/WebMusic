import {createWebAudioContext} from '@webmusic/kernel/audio-context';
import type {TempoWorkletReport} from './tempo-node';
import {prepareTempoInput, validateInput, type TempoInputRequest} from './tempo-input';
import {validatePersistence, type CalibrationPersistenceOptions} from './calibration-store';
import {RouteCalibration} from './route-calibration';
import type {TempoCalibrationReport} from '../core/tempo-worklet';
import type {MicrophoneLatencyCalibration} from './tempo-latency';
import {InputBeats} from './input-beats';
import {beatFollowerFactory, type TempoTrackerOptions, type TempoTrackerSnapshot} from './tempo-tracker';
import {createTempoTiming, validateTiming, type TempoTiming, type TempoTimingOptions} from './tempo-timing';

/** After a suspension `confidence` is zero and `nextBeat` absent until an attack has confirmed the beat. */
export interface MicrophoneTempoTrackerSnapshot extends TempoTrackerSnapshot {
  /** Available after a connected worklet report. Withdrawn on suspension. */
  readonly timing?: TempoTiming;
}

/** Where the latency in use comes from: asked for, measured after a change of device, or read back from storage. */
export type CalibrationSource = 'manual' | 'automatic' | 'restored';

/** The input, latency and tempo bounds of `createMicrophoneTempoTracker`. */
export interface MicrophoneTempoTrackerOptions extends Omit<TempoTrackerOptions, 'sampleRate'>, TempoTimingOptions {
  /** Borrow a context. Otherwise start() opens one and stop() closes it. */
  context?: AudioContext;
  /** Borrow an existing audio stream instead of requesting a microphone. Its first live audio track is heard. */
  stream?: MediaStream;
  /** Audio-only capture preferences, ignored for borrowed streams. Voice processing stays off unless they ask for it. */
  constraints?: MediaTrackConstraints;
  /** Borrow a probe destination on the supplied context. Defaults to the speakers. */
  calibrationOutput?: AudioNode;
  /** Opt in to audible probes after device switches, and to renew a calibration after a suspension. Never probes on initial startup. */
  autoRecalibrate?: boolean;
  /** Persist successful measurements by audio route. Disabled unless explicitly enabled. */
  persistCalibration?: boolean | CalibrationPersistenceOptions;
  /** Receives each result that comes into force, and the one in force once more when a suspension has made it approximate. */
  onCalibration?: (result: MicrophoneLatencyCalibration, source: CalibrationSource) => void;
  /** Nonfatal failures of automatic probes. Manual probe failures reject calibrate(). */
  onCalibrationError?: (error: Error) => void;
  /** Input sample time starts at zero. Only calibration emits sound. */
  onUpdate?: (snapshot: MicrophoneTempoTrackerSnapshot) => void;
  /** Runtime failures after start resolves. Startup failures reject start(). */
  onError?: (error: Error) => void;
}

/** A live tempo reading of a microphone, with the latency it has measured. `createMicrophoneTempoTracker` returns it. */
export interface MicrophoneTempoTracker {
  readonly state: 'idle' | 'starting' | 'running';
  readonly snapshot: MicrophoneTempoTrackerSnapshot | undefined;
  readonly calibrating: boolean;
  readonly calibration: MicrophoneLatencyCalibration | undefined;
  readonly calibrationSource: CalibrationSource | undefined;
  /** Replace the running input. Streams are borrowed, constraint-based requests are owned and keep voice processing off. */
  switchInput(input: MediaStream | MediaTrackConstraints): Promise<void>;
  /** Forget this route's active and persisted calibration and cancel pending probes. */
  clearCalibration(): void;
  /** On explicit user request, pause tracking and measure five short probe returns. */
  calibrate(): Promise<MicrophoneLatencyCalibration>;
  /** Call in a user gesture. Concurrent starts share one request. While its context is suspended, the same run resumes. */
  start(): Promise<void>;
  /** Cancel pending startup, detach listeners and release owned resources. */
  stop(): void;
}

function deferred() {
  let resolve!: () => void, reject!: (reason: unknown) => void;
  const ready = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return {ready, resolve, reject};
}

interface Capture extends ReturnType<typeof deferred> {
  running: boolean;
  context?: AudioContext;
  /** A start() that waits for the suspended context of a running tracker. */
  resuming?: ReturnType<typeof deferred>;
  /** Why the run is over: a failure, or the AbortError of stop(). */
  ended?: unknown;
  cleanups: (() => void)[];
  calibration?: RouteCalibration;
  switchInput?: MicrophoneTempoTracker['switchInput'];
}

/** No audio resources or permission requests until the caller explicitly starts. */
export function createMicrophoneTempoTracker(options: MicrophoneTempoTrackerOptions = {}): MicrophoneTempoTracker {
  const {context: borrowed, stream, constraints = {}, calibrationOutput, onUpdate, onError, ...settings} = options;
  let active: Capture | undefined;
  let snapshot: MicrophoneTempoTrackerSnapshot | undefined;

  function finish(run: Capture, error: unknown, stopped = false) {
    if (run !== active) return;
    active = undefined;
    snapshot = undefined;
    run.ended = error;
    run.calibration?.dispose();
    // A previously closed graph must never prevent turning off the device.
    for (const release of run.cleanups.reverse()) {
      try { release(); } catch { /* continue releasing independent resources */ }
    }
    run.cleanups.length = 0;
    run.resuming?.reject(error);
    if (!run.running) run.reject(error);
    else if (!stopped) onError?.(error instanceof Error ? error : new Error(String(error)));
  }

  // A browser may refuse to run the context outside a user gesture, and the
  // system can suspend it at any time. Ask again within this very call.
  function resume(run: Capture) {
    const {context} = run;
    if (!context || context.state === 'running') return run.ready;
    const asked = context.resume();
    if (!run.running) {
      // This one lets the first request of the run through, which decides.
      asked.catch(() => {});
      return run.ready;
    }
    const waiting = run.resuming ??= deferred();
    const done = () => { if (run.resuming === waiting) run.resuming = undefined; };
    asked.then(() => { done(); waiting.resolve(); }, error => { done(); waiting.reject(error); });
    return waiting.ready;
  }

  async function connect(run: Capture) {
    validateInput(stream === undefined ? constraints : stream, stream !== undefined);
    validateTiming(settings, borrowed);
    validatePersistence(settings.persistCalibration);
    if (settings.autoRecalibrate !== undefined && typeof settings.autoRecalibrate !== 'boolean') {
      throw new TypeError('autoRecalibrate must be a boolean.');
    }
    if (calibrationOutput && (!borrowed || calibrationOutput.context !== borrowed)) {
      throw new Error('A calibration output requires its shared AudioContext.');
    }
    const devices = globalThis.navigator?.mediaDevices;
    if (!stream && !devices?.getUserMedia) throw new Error('Microphone input requires getUserMedia in a secure context.');
    const context = run.context = borrowed ?? createWebAudioContext('Microphone tempo tracking requires Web Audio.');
    if (!borrowed) run.cleanups.push(() => { void context.close().catch(() => {}); });
    const createBeats = beatFollowerFactory({...settings, sampleRate: context.sampleRate});
    const createFollower = (begin?: number) => new InputBeats(createBeats(), begin);
    let follower = createFollower();
    let suspended = false;
    /** Whether the last event has left the context running. */
    let ran = context.state === 'running';
    let firstFrame = 0, lastFrame = 0, pausedFrame = 0;
    // The input clock starts with the first report of each processor.
    let originFrame: number | undefined;
    const boundary = () => Math.max(lastFrame, Math.round(context.currentTime * context.sampleRate));
    const inputSecond = (frame: number) => originFrame === undefined ? 0 : (frame - originFrame) / context.sampleRate;
    const lead = () => performance.now() / 1000 - context.currentTime;
    // Notify consumers immediately. There may be no normal reports while
    // suspended or probing, and the previous deadline is no longer usable.
    const withdraw = (reason: 'timing' | 'restart' | 'interruption' = 'timing', from?: number) => {
      if (active !== run || !snapshot) return;
      const {timing, status, confidence, seconds} = snapshot;
      let notify = !!timing;
      if (reason === 'timing') {
        const state = follower.read(seconds);
        notify ||= state.confidence !== confidence;
        if (notify) snapshot = Object.freeze({...state, timing: undefined});
      } else {
        // A worklet restart creates a new timeline. A change of physical
        // input invalidates the evidence but keeps the existing frame axis.
        const interrupted = reason === 'interruption';
        notify ||= interrupted && status !== 'listening';
        firstFrame = interrupted ? from ?? boundary() : 0;
        if (!interrupted) {
          lastFrame = 0;
          originFrame = undefined;
        }
        follower = createFollower(inputSecond(boundary()));
        snapshot = Object.freeze(follower.read(interrupted ? seconds : 0));
      }
      if (!notify) return;
      try { onUpdate?.(snapshot); }
      catch (error) { finish(run, error); }
    };
    if (context.state === 'closed') throw new Error('Cannot start with a closed AudioContext.');
    const pause = (since?: number) => {
      if (!suspended) {
        suspended = true;
        pausedFrame = boundary();
        follower.suspend(inputSecond(since ?? pausedFrame), inputSecond(pausedFrame));
      }
      run.calibration?.suspend();
      withdraw();
    };
    const checkContext = () => {
      if (context.state === 'closed') finish(run, new Error('Tempo tracking context closed.'));
      else if (run === active && context.state !== 'running') pause();
      else if (run === active && suspended) {
        suspended = false;
        // Wall time tells how long a performer went on unheard. It never
        // advances the sample clock and never dates a beat. A busy page learns
        // late that the context runs: the clock counts from the pause on, an
        // attack only from now on, when the former connection ends.
        const live = !!run.calibration?.liveInput, patience = settings.minBpm ? 180 / settings.minBpm : 6;
        if (!follower.resume(live, lead(), patience, inputSecond(boundary()))) withdraw('interruption', pausedFrame);
        run.calibration?.resume();
      }
    };
    const stateChanged = () => {
      // Both changes of a page that suspends and resumes in one go can come
      // before their events, which then find the context running all along. Its
      // clock stood still at some time since the last report.
      const running = context.state === 'running';
      if (running && ran && run === active) pause(lastFrame);
      ran = running;
      checkContext();
    };
    context.addEventListener('statechange', stateChanged);
    run.cleanups.push(() => context.removeEventListener('statechange', stateChanged));

    // Resume in the original user gesture. A late registration or permission
    // grant belongs only to this attempt, even if another start has succeeded.
    const resumed = context.state === 'running' ? Promise.resolve() : context.resume();
    let current: (() => void) | undefined;
    let preparing: ReturnType<typeof prepareTempoInput> | undefined;
    const refresh = (sink: boolean) => {
      if (active !== run) return;
      const route = run.calibration;
      void route?.refresh(sink).catch(error => {
        if (route === run.calibration) finish(run, error);
      });
    };
    const sinkChanged = () => refresh(true);
    const devicesChanged = () => refresh(false);
    context.addEventListener('sinkchange', sinkChanged);
    devices?.addEventListener?.('devicechange', devicesChanged);
    run.cleanups.push(() => context.removeEventListener('sinkchange', sinkChanged));
    run.cleanups.push(() => devices?.removeEventListener?.('devicechange', devicesChanged));
    run.cleanups.push(() => { preparing?.dispose(); current?.(); });

    async function attach(request: TempoInputRequest, initial = false) {
      preparing?.dispose();
      const attempt = prepareTempoInput(context, request, options, initial ? resumed : Promise.resolve());
      preparing = attempt;
      try {
        const input = await attempt.ready;
        if (active !== run || preparing !== attempt) throw new DOMException('Tempo input superseded.', 'AbortError');
        const {node, track} = input;
        const fail = (error: unknown) => {
          if (run.calibration === route) finish(run, error);
        };
        const route = new RouteCalibration(context, input, options, withdraw, fail);
        const project = createTempoTiming(context, route.latency, settings);
        const ended = () => fail(new Error('Tempo input ended.'));
        node.onprocessorerror = () => fail(new Error('Tempo analysis worklet failed.'));
        node.port.onmessage = ({data}: MessageEvent<TempoWorkletReport | TempoCalibrationReport>) => {
          if (active !== run || run.calibration !== route) return;
          if (track.readyState === 'ended') return ended();
          try {
            if ('type' in data) return route.receive(data);
            if (context.state !== 'running' || suspended) checkContext();
            route.check(context.currentTime);
            if (active !== run || run.calibration !== route || !route.acceptsReports) return;
            // Already posted reports and delayed onset decisions can refer
            // to samples from the old device even after a new block arrives.
            if (data.originFrame + data.frames <= firstFrame) return;
            lastFrame = data.originFrame + data.frames;
            originFrame = data.originFrame;
            if (data.reset) follower = createFollower();
            if (!suspended) follower.sync(lead());
            for (const pulse of data.pulses) {
              if (data.originFrame + pulse.time * context.sampleRate >= firstFrame) follower.accept(pulse);
            }
            // The last reports before a pause can arrive in it or after it.
            if (suspended || lastFrame <= pausedFrame) return;
            const state = follower.read(data.frames / context.sampleRate);
            const timing = project(data, state, follower);
            if (active !== run || run.calibration !== route || !route.acceptsReports || context.state !== 'running') return;
            snapshot = Object.freeze({...state, timing});
            onUpdate?.(snapshot);
          } catch (error) { fail(error); }
        };
        track.addEventListener('ended', ended);

        // Commit only after the new graph is connected. The old port and
        // callbacks cease to own the tracker before their teardown begins.
        const previous = current;
        preparing = undefined;
        run.calibration = route;
        current = () => {
          route.dispose();
          track.removeEventListener('ended', ended);
          attempt.dispose();
        };
        previous?.();
        if (initial) snapshot = Object.freeze(follower.read(0));
        else withdraw('restart');
        if (active === run && run.calibration === route) route.activate(!initial);
        // The caller's own callbacks have run in between.
        if (active !== run) throw run.ended;
      } catch (error) {
        if (preparing === attempt) preparing = undefined;
        attempt.dispose();
        throw error;
      }
    }

    run.switchInput = async input => {
      validateInput(input);
      await attach(input);
    };
    await attach(stream ?? constraints, true);
  }

  return {
    get state() { return active ? (active.running ? 'running' : 'starting') : 'idle'; },
    get snapshot() { return snapshot; },
    get calibrating() { return !!active?.calibration?.calibrating; },
    get calibration() { return active?.calibration?.latency.calibration; },
    get calibrationSource() { return active?.calibration?.source; },
    clearCalibration() { active?.calibration?.clear(); },
    switchInput(input) {
      if (!active?.running || !active.switchInput) return Promise.reject(new Error('Switching input requires a running tracker.'));
      return active.switchInput(input);
    },
    calibrate() {
      if (!active?.running || !active.calibration) return Promise.reject(new Error('Calibration requires a running tracker.'));
      return active.calibration.measure();
    },
    start() {
      if (active) return resume(active);
      const run: Capture = active = {...deferred(), running: false, cleanups: []};
      void connect(run).then(() => {
        if (active !== run) return;
        run.running = true;
        run.resolve();
      }, error => finish(run, error));
      return run.ready;
    },
    stop() {
      if (active) finish(active, new DOMException('Tempo tracking cancelled.', 'AbortError'), true);
    },
  };
}
