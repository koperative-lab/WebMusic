// ============================================================================
// LiveAudioView — the headless half of a live, scrolling projection, as
// Score's LiveNoteView is of <score-live> (DEC-172).
//
// Every offline surface in this capability draws data that already exists.
// A live one has the opposite shape: one column arrives per animation frame
// and the oldest falls off the left edge. That is a ring buffer plus a clock,
// and it is entirely DOM-free — which is what keeps the drawing side a thin
// painter over a model that can be tested without a canvas. The ring is the
// package core's LiveScrollBuffer, re-exported here (DEC-167).
// ============================================================================

import {AnalyserMeter} from '@webmusic/kernel/meter';
import {FundamentalTracker} from '../../core/dsp/fundamental';
import {LiveScrollBuffer} from '../../core/live-scroll';
import {frequencyColumn, pitchColumn, timeDomainColumn} from '../core/live-columns';

export {LiveScrollBuffer};
export type {LiveColumn, LiveScrollOptions} from '../../core/live-scroll';

/**
 * What a live column holds: a min/max band (`waveform`), one level per
 * frequency bin (`spectrogram`), or the frame's MIDI pitch and its clarity,
 * the pitch NaN when nothing is pitched (`pitch`, DEC-169).
 */
export type LiveProjectionType = 'waveform' | 'spectrogram' | 'pitch';

/** The analyser `createLiveAudioView` reads, and what it keeps of the signal. */
export interface LiveAudioViewOptions {
  /** Borrowed analyser. The live view never mutates or disconnects it. */
  analyser?: AnalyserNode;
  type?: LiveProjectionType;
  windowSeconds?: number;
  columnsPerSecond?: number;
}

/**
 * DOM-free owner of a live projection's analyser scratch buffers, clock and
 * fixed-capacity history. A presenter decides when to call `capture()` and how
 * to paint `buffer`; this live view never schedules a frame or creates DOM.
 */
export class LiveAudioView {
  #meter?: AnalyserMeter;
  #type: LiveProjectionType;
  #windowSeconds: number;
  #columnsPerSecond: number;
  #buffer?: LiveScrollBuffer;
  #spectrum?: Float32Array;
  #detector?: FundamentalTracker;
  #startedAt?: number;

  constructor(options: LiveAudioViewOptions = {}) {
    this.#meter = options.analyser && new AnalyserMeter({analyser: options.analyser});
    this.#type = options.type ?? 'waveform';
    this.#windowSeconds = Math.max(0.5, options.windowSeconds ?? 5);
    this.#columnsPerSecond = Math.max(1, options.columnsPerSecond ?? 60);
  }

  get analyser(): AnalyserNode | undefined {
    return this.#meter?.analyser;
  }

  setAnalyser(analyser: AnalyserNode | undefined): void {
    if (analyser === this.analyser) return;
    this.#meter = analyser && new AnalyserMeter({analyser});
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
    const meter = this.#meter, analyser = meter?.analyser;
    if (!meter || !analyser) return undefined;
    const timestamp = Number.isFinite(nowMs) ? nowMs : 0;
    this.#startedAt ??= timestamp;
    const seconds = Math.max(0, (timestamp - this.#startedAt) / 1_000);
    const buffer = this.#ensureBuffer(analyser);

    if (this.#type === 'pitch') {
      const samples = meter.readTimeDomain();
      if (this.#detector?.frameSize !== samples.length) this.#detector = new FundamentalTracker(samples.length);
      const {frequency: hz, clarity} = this.#detector.detect(samples, analyser.context.sampleRate);
      buffer.push(seconds, pitchColumn(hz, clarity));
      return buffer;
    }

    if (this.#type === 'waveform') {
      buffer.push(seconds, timeDomainColumn(meter.readTimeDomain()));
      return buffer;
    }

    const bytes = meter.readFrequencyBytes();
    if (this.#spectrum?.length !== bytes.length) this.#spectrum = new Float32Array(bytes.length);
    buffer.push(seconds, frequencyColumn(bytes, this.#spectrum));
    return buffer;
  }

  /** Drop history and scratch state, e.g. when source or projection changes. */
  clear(): void {
    this.#buffer = undefined;
    this.#spectrum = undefined;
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

/** A view of a signal as it arrives: a scrolling waveform, spectrogram or pitch without any drawing of its own. */
export function createLiveAudioView(
  options?: LiveAudioViewOptions,
): LiveAudioView {
  return new LiveAudioView(options);
}
