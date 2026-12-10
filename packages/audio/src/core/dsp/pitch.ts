// ============================================================================
// Pitch frames — monophonic fundamental-frequency tracking over a channel.
//
// Analyze's `trackPitch` and View's pitch drawing (DEC-169) both read a
// recording's pitch frame by frame, so the frame loop lives in the package
// core they may both import. The default detector is `pitchy` (McLeod Pitch
// Method, pure TS); a caller may hand in another one per frame.
// ============================================================================

import {PitchDetector} from 'pitchy';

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
  /** Analysis window length in samples (power of two). Default 2048. */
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
 * Track the monophonic pitch of one channel, frame by frame; given several
 * channels, each frame is their average. `frequencies[f]` is 0 for unvoiced or
 * sub-threshold frames.
 */
export async function trackPitchFrames(
  channel: Float32Array | readonly Float32Array[],
  sampleRate: number,
  options: PitchFrameOptions = {},
): Promise<PitchTrackResult> {
  const frameSize = Math.max(2, Math.floor(options.frameSize ?? 2048));
  const hopSize = Math.max(1, Math.floor(options.hopSize ?? frameSize / 4));
  const clarityThreshold = options.clarityThreshold ?? 0.6;
  const yieldEvery = Math.max(0, Math.floor(options.yieldEvery ?? 0));
  const signal = options.signal;

  const channels: readonly Float32Array[] = channel instanceof Float32Array ? [channel] : channel;
  const length = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0);
  const frameCount = length >= frameSize ? 1 + Math.floor((length - frameSize) / hopSize) : 1;
  const times = new Float32Array(frameCount);
  const frequencies = new Float32Array(frameCount);
  const confidences = new Float32Array(frameCount);

  const detector = options.detect ? undefined : PitchDetector.forFloat32Array(frameSize);
  const detect = options.detect ?? ((frame: Float32Array) => detector!.findPitch(frame, sampleRate));
  const frame = new Float32Array(frameSize);

  for (let f = 0; f < frameCount; f++) {
    if (yieldEvery > 0 && f > 0 && f % yieldEvery === 0) await nextTask();
    signal?.throwIfAborted();
    const start = f * hopSize;
    readFrame(channels, start, frame);
    times[f] = (start + frameSize / 2) / sampleRate;
    const [pitch, clarity] = detect(frame);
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

/** Resolve after the current task, letting input and painting run. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
