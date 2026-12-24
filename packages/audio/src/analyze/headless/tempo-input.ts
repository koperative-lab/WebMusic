import {createTempoNode} from './tempo-node';
import type {CalibrationRoute} from './calibration-store';
import type {MicrophoneTempoTrackerOptions} from './microphone-tempo';

export type TempoInputRequest = MediaStream | MediaTrackConstraints;

function isStream(input: unknown): input is MediaStream {
  return typeof (input as MediaStream | null | undefined)?.getAudioTracks === 'function';
}

/** Refuse a wrong argument by name, before it can open a device or end a pending switch. */
export function validateInput(input: unknown, streamOnly = false) {
  if (isStream(input)) return;
  if (!streamOnly && input && typeof input === 'object' && !Array.isArray(input) && !('getSettings' in input)) return;
  throw new TypeError(`A tempo input is a MediaStream${streamOnly ? '' : ' or MediaTrackConstraints'}. ` +
    'Pass a single track as new MediaStream([track]).');
}

export interface TempoInput {
  node: AudioWorkletNode;
  borrowed: boolean;
  /** The one that is heard. Its settings, identity and end are the input's. */
  track: MediaStreamTrack;
  signal: AbortSignal;
  defaults: DeviceDefaults;
  /** Seconds that the tracker itself adds to the way of a probe. */
  probeDelay: number;
  /** Take the stream by a new source node, which starts with the present. */
  reconnect(): void;
}

export interface DeviceDefaults {input?: string; output?: string}

function alias(id: string) {
  return !id || id === 'default' || id === 'communications';
}

// Browsers can expose a default alias followed by the actual device in
// the same group. Never use a device label or the index as a persistent ID.
export async function readDefaults(signal: AbortSignal): Promise<DeviceDefaults> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    // A hidden document may not be allowed to finish enumeration. An
    // optional device hint must never leave a granted stream waiting forever.
    if (signal.aborted) return {};
    const listing = globalThis.navigator?.mediaDevices?.enumerateDevices?.();
    if (!listing) return {};
    const devices = await Promise.race([listing, new Promise<MediaDeviceInfo[]>(resolve => {
      cancel = () => { clearTimeout(timeout); resolve([]); };
      timeout = setTimeout(cancel, 1000);
      signal.addEventListener('abort', cancel, {once: true});
    })]);
    const first = (kind: MediaDeviceKind) => {
      const device = devices.find(d => d.kind === kind);
      if (!device) return;
      if (!alias(device.deviceId)) return device.deviceId;
      if (!device.groupId) return;
      return devices.find(d => d.kind === kind && d.groupId === device.groupId && !alias(d.deviceId))?.deviceId
        ?? 'group:' + device.groupId;
    };
    return {input: first('audioinput'), output: first('audiooutput')};
  } catch { return {}; }
  finally {
    clearTimeout(timeout);
    if (cancel) signal.removeEventListener('abort', cancel);
  }
}

export function inputRoute(context: AudioContext, input: TempoInput, options: MicrophoneTempoTrackerOptions): CalibrationRoute {
  let settings: MediaTrackSettings = {};
  try { settings = input.track.getSettings?.() ?? {}; } catch { /* device settings unavailable */ }
  const sink = (context as AudioContext & {sinkId?: unknown}).sinkId;
  const output = typeof sink === 'string' ? sink : '';
  const defaults = input.defaults;
  // Chromium names the stream of an audio graph anew each time, where
  // others report no device. As an identity it would never match again.
  const id = settings.deviceId?.startsWith('WebAudio-') ? '' : settings.deviceId ?? '';
  return {
    inputId: id === 'default' ? (defaults.input ?? id) : id,
    outputId: options.calibrationOutput ? '' :
      (!output || output === 'default') ? (defaults.output ?? output) : output,
    customOutput: !!options.calibrationOutput || typeof sink === 'object',
    sampleRate: context.sampleRate, inputSampleRate: settings.sampleRate,
    channelCount: settings.channelCount, echoCancellation: settings.echoCancellation,
    noiseSuppression: settings.noiseSuppression, autoGainControl: settings.autoGainControl,
    inputLatencySeconds: options.inputLatencySeconds, outputLatencySeconds: options.outputLatencySeconds,
  };
}

// Processing made for a voice cancels, gates and levels music. A browser
// applies it unless asked not to, also to a request that only names a device.
function musicConstraints(request: MediaTrackConstraints): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {echoCancellation: false, noiseSuppression: false, autoGainControl: false};
  // Inherited fields too: the fields of a listed device belong to its class.
  for (const name in request) {
    const value = request[name as keyof MediaTrackConstraints];
    if (value !== undefined) Object.assign(constraints, {[name]: value});
  }
  return constraints;
}

async function openMicrophone(request: MediaTrackConstraints) {
  try { return await navigator.mediaDevices.getUserMedia({audio: musicConstraints(request)}); }
  catch (error) {
    // Firefox calls a device that does not start an AbortError. From a
    // tracker that name says that the page itself has cancelled.
    if (!(error instanceof DOMException) || error.name !== 'AbortError') throw error;
    throw new DOMException(error.message, 'NotReadableError');
  }
}

function releaseNode(node: AudioWorkletNode) {
  node.port.onmessage = null;
  node.onprocessorerror = null;
  try { node.port.postMessage({type: 'close'}); }
  finally { node.port.close(); node.disconnect(); }
}

/** Prepare a replacement in isolation. Discarding an attempt also retires late grants. */
export function prepareTempoInput(context: AudioContext, request: TempoInputRequest,
                                  options: MicrophoneTempoTrackerOptions, resumed: Promise<void>) {
  const controller = new AbortController();
  const releases = [() => controller.abort()];
  let disposed = false;
  let cancel!: (error: unknown) => void;
  const cancelled = new Promise<never>((_, reject) => { cancel = reject; });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancel(new DOMException('Tempo input superseded.', 'AbortError'));
    for (const release of releases.reverse()) {
      try { release(); } catch { /* independent resources still need releasing */ }
    }
    releases.length = 0;
  };
  async function prepare(): Promise<TempoInput> {
    const checkRunning = () => {
      if (disposed) throw new DOMException('Tempo input cancelled.', 'AbortError');
      if (context.state !== 'running') throw new Error('Tempo tracking context is not running.');
    };
    const ready = createTempoNode(context).then(node => {
      if (disposed) releaseNode(node);
      else {
        releases.push(() => releaseNode(node));
        node.onprocessorerror = () => cancel(new Error('Tempo analysis worklet failed.'));
      }
      return node;
    });
    const [node] = await Promise.all([ready, resumed]);
    checkRunning();
    const borrowed = isStream(request);
    if (!borrowed && !globalThis.navigator?.mediaDevices?.getUserMedia) {
      throw new Error('Microphone input requires getUserMedia in a secure context.');
    }
    const stream = borrowed ? request : await openMicrophone(request);
    if (!borrowed) {
      for (const track of stream.getTracks()) {
        if (disposed) track.stop();
        else releases.push(() => track.stop());
      }
    }
    // The permission prompt and device listing can each outlive the
    // running context. Retire a late grant before replacing the old graph.
    checkRunning();
    const {signal} = controller;
    const defaults = options.autoRecalibrate || options.persistCalibration ? await readDefaults(signal) : {};
    checkRunning();
    const tracks = stream.getAudioTracks();
    const track = tracks.find(track => track.readyState === 'live');
    if (!track) throw new Error('Tempo tracking requires a live audio track.');
    // A source node plays one track. Which one of several differs between
    // browsers, and can be one that has ended. Leave it no choice.
    const open = () => {
      const [first, second] = stream.getAudioTracks();
      return context.createMediaStreamSource(first === track && !second ? stream : new MediaStream([track]));
    };
    let source = open();
    releases.push(() => source.disconnect());
    source.connect(node);
    const reconnect = () => {
      const next = open();
      source.disconnect();
      source = next;
      source.connect(node);
    };
    const {calibrationOutput} = options;
    let probeDelay = 0;
    if (!calibrationOutput) node.connect(context.destination);
    else {
      // Firefox mutes a cycle in the audio graph that holds no delay, and a
      // digital return closes one. Add the least that a cycle can have.
      probeDelay = 128 / context.sampleRate;
      const delay = context.createDelay(probeDelay);
      delay.delayTime.value = probeDelay;
      releases.push(() => delay.disconnect());
      node.connect(delay);
      delay.connect(calibrationOutput);
    }
    return {node, borrowed, track, defaults, signal, probeDelay, reconnect};
  }
  const ready = Promise.race([prepare(), cancelled]);
  return {ready, dispose};
}
