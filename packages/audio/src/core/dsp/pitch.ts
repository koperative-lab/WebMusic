// ============================================================================
// Pitch frames — monophonic fundamental-frequency tracking over a channel.
//
// Analyze's `trackPitch` and View's pitch drawing (DEC-169) both read a
// recording's pitch frame by frame, so the frame loop lives in the package
// core they may both import. The default detector is the native McLeod Pitch
// Method. A caller may hand in another one per frame.
// ============================================================================

import {nextTask} from '@webmusic/kernel/tick';
import {readable} from './analysis-input';
import {FundamentalTracker} from './fundamental';

/** Per-frame fundamental-frequency track. */
export interface PitchTrackResult {
  /** Frame center times in seconds. */
  times: Float32Array;
  /** Detected fundamental in Hz per frame (0 = unvoiced). */
  frequencies: Float32Array;
  /** 0..1 clarity / confidence per frame. */
  confidences: Float32Array;
}

export interface PitchFrameOptions {
  /** Analysis window length in samples (power of two). Default {@link pitchFrameSize}. */
  frameSize?: number;
  /** Samples between successive frames. Default `frameSize / 4`. */
  hopSize?: number;
  /** Discard detections below this clarity (0..1). Default 0.6. */
  clarityThreshold?: number;
  /** One frame's `[hz, clarity]`; the McLeod detector when omitted. */
  detect?: (frame: Float32Array) => readonly [number, number];
  /** Stops the loop between frames; the promise rejects with the signal's reason. */
  signal?: AbortSignal;
  /** Frames between yields to the event loop, so a page stays responsive; 0 (default) never yields. */
  yieldEvery?: number;
}

/**
 * A pitch window of about 43 ms, rounded up to a power of two: 2048 samples
 * at 44.1 and 48 kHz. A fixed count would hold four notes of a fast line at
 * 8 kHz, and at 96 kHz too little of a low one.
 */
export function pitchFrameSize(sampleRate: number): number {
  return Math.min(32768, Math.max(128, 2 ** Math.ceil(Math.log2(2048 * sampleRate / 48000))));
}

/**
 * Track the monophonic pitch of one channel, frame by frame; given several
 * channels, each frame is their average. `frequencies[f]` is 0 for unvoiced or
 * sub-threshold frames.
 */
export async function trackPitchFrames(
  channel: Float32Array | readonly Float32Array[],
  sampleRate: number,
  options: PitchFrameOptions = {},
): Promise<PitchTrackResult> {
  const frameSize = Math.max(2, Math.floor(options.frameSize ?? pitchFrameSize(sampleRate)));
  const hopSize = Math.max(1, Math.floor(options.hopSize ?? frameSize / 4));
  const clarityThreshold = options.clarityThreshold ?? 0.6;
  const yieldEvery = Math.max(0, Math.floor(options.yieldEvery ?? 0));
  const signal = options.signal;

  const channels = (channel instanceof Float32Array ? [channel] : channel).map(readable);
  const length = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0);
  const frameCount = length >= frameSize ? 1 + Math.floor((length - frameSize) / hopSize) : 1;
  const times = new Float32Array(frameCount);
  const frequencies = new Float32Array(frameCount);
  const confidences = new Float32Array(frameCount);

  const detector = options.detect ? undefined : new FundamentalTracker(frameSize, {clarityThreshold});
  const detect = options.detect;
  const frame = new Float32Array(frameSize);

  for (let f = 0; f < frameCount; f++) {
    if (yieldEvery > 0 && f > 0 && f % yieldEvery === 0) await nextTask();
    signal?.throwIfAborted();
    const start = f * hopSize;
    readFrame(channels, start, frame);
    times[f] = (start + frameSize / 2) / sampleRate;
    let pitch: number, clarity: number;
    if (detect) [pitch, clarity] = detect(frame);
    else ({frequency: pitch, clarity} = detector!.detect(frame, sampleRate));
    confidences[f] = clarity;
    frequencies[f] = clarity >= clarityThreshold && pitch > 0 ? pitch : 0;
  }
  signal?.throwIfAborted();
  return {times, frequencies, confidences};
}

/** The MIDI pitch of a frequency, fractional: A4 = 440 Hz = 69. */
export function frequencyToPitch(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/** Copy one frame starting at `start`, averaging the channels; past the end reads silence. */
function readFrame(channels: readonly Float32Array[], start: number, frame: Float32Array): void {
  const first = channels[0];
  if (channels.length === 1 && first) {
    const available = Math.max(0, Math.min(frame.length, first.length - start));
    frame.set(first.subarray(start, start + available));
    if (available < frame.length) frame.fill(0, available);
    return;
  }
  frame.fill(0);
  if (channels.length === 0) return;
  const weight = 1 / channels.length;
  for (const samples of channels) {
    const available = Math.max(0, Math.min(frame.length, samples.length - start));
    for (let i = 0; i < available; i++) frame[i]! += samples[start + i]! * weight;
  }
}
