// ============================================================================
// LiveViewController — the headless half of a live, scrolling projection.
//
// Every offline surface in this capability draws data that already exists.
// A live one has the opposite shape: one column arrives per animation frame
// and the oldest falls off the left edge. That is a ring buffer plus a clock,
// and it is entirely DOM-free — which is what keeps the drawing side a thin
// painter over a model that can be tested without a canvas. The ring is the
// package core's LiveScrollBuffer, re-exported here (DEC-159).
// ============================================================================

import {PitchDetector} from 'pitchy';
import {LiveScrollBuffer} from '../../core/live-scroll';
import {frequencyToPitch} from '../../core/dsp/pitch';

export {LiveScrollBuffer};
export type {LiveColumn, LiveScrollOptions} from '../../core/live-scroll';

/**
 * What a live column holds: a min/max band (`waveform`), one level per
 * frequency bin (`spectrogram`), or the frame's MIDI pitch and its clarity,
 * the pitch NaN when nothing is pitched (`pitch`, DEC-161).
 */
export type LiveProjectionType = 'waveform' | 'spectrogram' | 'pitch';

/** Clarity below which a live frame counts as unpitched. */
const PITCH_CLARITY = 0.8;

export interface LiveViewControllerOptions {
  /** Borrowed analyser. The controller never mutates or disconnects it. */
  analyser?: AnalyserNode;
  type?: LiveProjectionType;
  windowSeconds?: number;
  columnsPerSecond?: number;
}

/**
 * DOM-free owner of a live projection's analyser scratch buffers, clock and
 * fixed-capacity history. A presenter decides when to call `capture()` and how
 * to paint `buffer`; this controller never schedules a frame or creates DOM.
 */
export class LiveViewController {
  #analyser?: AnalyserNode;
  #type: LiveProjectionType;
  #windowSeconds: number;
  #columnsPerSecond: number;
  #buffer?: LiveScrollBuffer;
  #frame?: Uint8Array<ArrayBuffer>;
  #spectrum?: Float32Array;
  #samples?: Float32Array<ArrayBuffer>;
  #detector?: PitchDetector<Float32Array<ArrayBuffer>>;
  #startedAt?: number;

  constructor(options: LiveViewControllerOptions = {}) {
    this.#analyser = options.analyser;
    this.#type = options.type ?? 'waveform';
    this.#windowSeconds = Math.max(0.5, options.windowSeconds ?? 5);
    this.#columnsPerSecond = Math.max(1, options.columnsPerSecond ?? 60);
  }

  get analyser(): AnalyserNode | undefined {
    return this.#analyser;
  }

  setAnalyser(analyser: AnalyserNode | undefined): void {
    if (analyser === this.#analyser) return;
    this.#analyser = analyser;
    this.clear();
  }

  get type(): LiveProjectionType {
    return this.#type;
  }

  setType(type: LiveProjectionType): void {
    if (type === this.#type) return;
    this.#type = type;
    this.clear();
  }

  get windowSeconds(): number {
    return this.#windowSeconds;
  }

  setWindowSeconds(windowSeconds: number): void {
    const next = Math.max(0.5, Number.isFinite(windowSeconds) ? windowSeconds : 5);
    if (next === this.#windowSeconds) return;
    this.#windowSeconds = next;
    this.clear();
  }

  get buffer(): LiveScrollBuffer | undefined {
    return this.#buffer;
  }

  /** Capture one analyser frame at a caller-supplied monotonic timestamp. */
  capture(nowMs: number): LiveScrollBuffer | undefined {
    const analyser = this.#analyser;
    if (!analyser) return undefined;
    const timestamp = Number.isFinite(nowMs) ? nowMs : 0;
    this.#startedAt ??= timestamp;
    const seconds = Math.max(0, (timestamp - this.#startedAt) / 1_000);
    const buffer = this.#ensureBuffer(analyser);

    if (this.#type === 'pitch') {
      const size = analyser.fftSize;
      if (!this.#samples || this.#samples.length !== size) {
        this.#samples = new Float32Array(size);
        this.#detector = PitchDetector.forFloat32Array(size);
      }
      analyser.getFloatTimeDomainData(this.#samples);
      const [hz, clarity] = this.#detector!.findPitch(this.#samples, analyser.context.sampleRate);
      buffer.push(seconds, pitchColumn(hz, clarity));
      return buffer;
    }

    if (this.#type === 'waveform') {
      const size = analyser.fftSize;
      if (!this.#frame || this.#frame.length !== size) this.#frame = new Uint8Array(size);
      analyser.getByteTimeDomainData(this.#frame);
      buffer.push(seconds, timeDomainColumn(this.#frame));
      return buffer;
    }

    const bins = analyser.frequencyBinCount;
    if (!this.#frame || this.#frame.length !== bins) this.#frame = new Uint8Array(bins);
    if (!this.#spectrum || this.#spectrum.length !== bins) this.#spectrum = new Float32Array(bins);
    analyser.getByteFrequencyData(this.#frame);
    buffer.push(seconds, frequencyColumn(this.#frame, this.#spectrum));
    return buffer;
  }

  /** Drop history and scratch state, e.g. when source or projection changes. */
  clear(): void {
    this.#buffer = undefined;
    this.#frame = undefined;
    this.#spectrum = undefined;
    this.#samples = undefined;
    this.#detector = undefined;
    this.#startedAt = undefined;
  }

  #ensureBuffer(analyser: AnalyserNode): LiveScrollBuffer {
    const rows = this.#type === 'spectrogram' ? analyser.frequencyBinCount : 2;
    const current = this.#buffer;
    if (
      current &&
      current.rows === rows &&
      current.windowSeconds === this.#windowSeconds
    ) {
      return current;
    }
    this.#buffer = new LiveScrollBuffer({
      rows,
      windowSeconds: this.#windowSeconds,
      columnsPerSecond: this.#columnsPerSecond,
    });
    return this.#buffer;
  }
}

export function createLiveViewController(
  options?: LiveViewControllerOptions,
): LiveViewController {
  return new LiveViewController(options);
}

/** Reduce a time-domain frame to one min/max band, both normalized to -1..1. */
export function timeDomainColumn(frame: Uint8Array): [min: number, max: number] {
  let min = 1;
  let max = -1;
  for (let index = 0; index < frame.length; index += 1) {
    // getByteTimeDomainData centres silence at 128.
    const value = (frame[index]! - 128) / 128;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min > max ? [0, 0] : [min, max];
}

/** One pitch column: the MIDI pitch, NaN below the clarity a live reading needs, and the clarity. */
export function pitchColumn(hz: number, clarity: number): Float32Array {
  const pitched = hz > 0 && Number.isFinite(hz) && clarity >= PITCH_CLARITY;
  return Float32Array.of(pitched ? frequencyToPitch(hz) : Number.NaN, Number.isFinite(clarity) ? clarity : 0);
}

/** Normalize a byte frequency frame to 0..1, in place into `out`. */
export function frequencyColumn(frame: Uint8Array, out: Float32Array): Float32Array {
  const limit = Math.min(frame.length, out.length);
  for (let index = 0; index < limit; index += 1) out[index] = frame[index]! / 255;
  for (let index = limit; index < out.length; index += 1) out[index] = 0;
  return out;
}
