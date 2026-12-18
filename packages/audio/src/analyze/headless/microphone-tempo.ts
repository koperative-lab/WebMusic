import {createWebAudioContext} from '@webmusic/kernel/audio-context';
import {createTempoNode, type TempoWorkletReport} from './tempo-node';
import {beatFollowerFactory, type TempoTrackerOptions, type TempoTrackerSnapshot} from './tempo-tracker';
import {createTempoTiming, validateTiming, type TempoTiming, type TempoTimingOptions} from './tempo-timing';

export interface MicrophoneTempoTrackerSnapshot extends TempoTrackerSnapshot {
  /** Available after a connected worklet report. Withdrawn on suspension. */
  readonly timing?: TempoTiming;
}

export interface MicrophoneTempoTrackerOptions extends Omit<TempoTrackerOptions, 'sampleRate'>, TempoTimingOptions {
  /** Borrow a context. Otherwise start() opens one and stop() closes it. */
  context?: AudioContext;
  /** Borrow an existing audio stream instead of requesting a microphone. */
  stream?: MediaStream;
  /** Audio-only capture preferences, ignored for borrowed streams. */
  constraints?: MediaTrackConstraints;
  /** Input sample time starts at zero. The analysis output is silent. */
  onUpdate?: (snapshot: MicrophoneTempoTrackerSnapshot) => void;
  /** Runtime failures after start resolves. Startup failures reject start(). */
  onError?: (error: Error) => void;
}

export interface MicrophoneTempoTracker {
  readonly state: 'idle' | 'starting' | 'running';
  readonly snapshot: MicrophoneTempoTrackerSnapshot | undefined;
  /** Call in a user gesture. Concurrent starts share one request. */
  start(): Promise<void>;
  /** Cancel pending startup, detach listeners and release owned resources. */
  stop(): void;
}

interface Capture {
  ready: Promise<void>;
  reject: (reason: unknown) => void;
  running: boolean;
  cleanups: (() => void)[];
}

function releaseNode(node: AudioWorkletNode) {
  node.port.onmessage = null;
  node.onprocessorerror = null;
  try { node.port.postMessage({type: 'close'}); }
  finally {
    node.port.close();
    node.disconnect();
  }
}

/** No audio resources or permission requests until the caller explicitly starts. */
export function createMicrophoneTempoTracker(options: MicrophoneTempoTrackerOptions = {}): MicrophoneTempoTracker {
  const {context: borrowed, stream, constraints, onUpdate, onError, ...settings} = options;
  let active: Capture | undefined;
  let snapshot: MicrophoneTempoTrackerSnapshot | undefined;

  function finish(run: Capture, error: unknown, stopped = false) {
    if (run !== active) return;
    active = undefined;
    snapshot = undefined;
    // A previously closed graph must never prevent turning off the device.
    for (const release of run.cleanups.reverse()) {
      try { release(); } catch { /* continue releasing independent resources */ }
    }
    run.cleanups.length = 0;
    if (!run.running) run.reject(error);
    else if (!stopped) onError?.(error instanceof Error ? error : new Error(String(error)));
  }

  async function connect(run: Capture) {
    validateTiming(settings, borrowed);
    const devices = stream ? undefined : globalThis.navigator?.mediaDevices;
    if (!stream && !devices?.getUserMedia) throw new Error('Microphone input requires getUserMedia in a secure context.');
    const context = borrowed ?? createWebAudioContext('Microphone tempo tracking requires Web Audio.');
    if (!borrowed) run.cleanups.push(() => { void context.close().catch(() => {}); });
    const createFollower = beatFollowerFactory({...settings, sampleRate: context.sampleRate});
    let follower = createFollower();
    if (context.state === 'closed') throw new Error('Cannot start with a closed AudioContext.');
    const checkContext = () => {
      if (context.state === 'closed') finish(run, new Error('Tempo tracking context closed.'));
      // A suspended worklet may never send a final block to retire its deadline.
      else if (run === active && context.state !== 'running' && snapshot?.timing) {
        snapshot = Object.freeze({...snapshot, timing: undefined});
        try { onUpdate?.(snapshot); }
        catch (error) { finish(run, error); }
      }
    };
    context.addEventListener('statechange', checkContext);
    run.cleanups.push(() => context.removeEventListener('statechange', checkContext));

    // Resume in the original user gesture. A late registration or permission
    // grant belongs only to this attempt, even if another start has succeeded.
    const resumed = context.state === 'running' ? Promise.resolve() : context.resume();
    const prepared = createTempoNode(context).then(node => {
      if (run !== active) releaseNode(node);
      else {
        run.cleanups.push(() => releaseNode(node));
        node.onprocessorerror = () => finish(run, new Error('Tempo analysis worklet failed.'));
      }
      return node;
    });
    const [node] = await Promise.all([prepared, resumed]);
    if (active !== run) return;
    if (context.state !== 'running') throw new Error('Tempo tracking context did not start.');

    const input = stream ?? await devices!.getUserMedia({
      audio: constraints ?? {echoCancellation: false, noiseSuppression: false, autoGainControl: false},
    });
    if (!stream) {
      for (const track of input.getTracks()) {
        if (active !== run) track.stop();
        else run.cleanups.push(() => track.stop());
      }
    }
    if (active !== run) return;
    const tracks = input.getAudioTracks();
    if (!tracks.length || tracks.some(track => track.readyState === 'ended')) {
      throw new Error('Tempo tracking requires a live audio track.');
    }
    const ended = () => finish(run, new Error('Tempo input ended.'));
    for (const track of tracks) {
      track.addEventListener('ended', ended);
      run.cleanups.push(() => track.removeEventListener('ended', ended));
    }
    const source = context.createMediaStreamSource(input);
    run.cleanups.push(() => source.disconnect());
    const project = createTempoTiming(context, tracks[0], settings);
    node.port.onmessage = ({data}: MessageEvent<TempoWorkletReport>) => {
      if (active !== run) return;
      // Calling MediaStreamTrack.stop() directly need not fire "ended".
      if (tracks.some(track => track.readyState === 'ended')) return ended();
      try {
        if (data.reset) follower = createFollower();
        for (const pulse of data.pulses) follower.accept(pulse);
        const state = follower.read(data.frames / context.sampleRate);
        const timing = project(data, state, follower);
        if (active !== run) return;
        snapshot = Object.freeze({...state, timing});
        onUpdate?.(snapshot);
      } catch (error) { finish(run, error); }
    };
    source.connect(node);
    // Only the worklet's silent output reaches the destination.
    node.connect(context.destination);
    snapshot = Object.freeze(follower.read(0));
  }

  return {
    get state() { return active ? (active.running ? 'running' : 'starting') : 'idle'; },
    get snapshot() { return snapshot; },
    start() {
      if (active) return active.ready;
      let started!: () => void;
      let failed!: (error: unknown) => void;
      const ready = new Promise<void>((resolve, reject) => {
        started = resolve;
        failed = reject;
      });
      const run: Capture = {running: false, cleanups: [], ready, reject: failed};
      active = run;
      void connect(run).then(() => {
        if (active !== run) return;
        run.running = true;
        started();
      }, error => finish(run, error));
      return ready;
    },
    stop() {
      if (active) finish(active, new DOMException('Tempo tracking cancelled.', 'AbortError'), true);
    },
  };
}
