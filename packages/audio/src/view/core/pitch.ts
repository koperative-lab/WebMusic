// ============================================================================
// Pitch contours — what View's `pitch` drawing reads (DEC-169).
//
// A recording's pitch is tracked on its channels averaged into one, frame by
// frame, with the package core's tracker that Analyze's `trackPitch` also
// uses. The work yields to the page every few hundred frames and stops when
// its signal aborts, so a view can track a long recording while it stays
// responsive and drop the work when its source changes.
// ============================================================================

import type {AudioClip} from '../../core';
import {frequencyToPitch, pitchFrameSize, trackPitchFrames, type PitchTrackResult} from '../../core/dsp/pitch';
import type {PitchContourData} from './types';

export {frequencyToPitch};

/** How `computePitchContour` reads a clip. */
export interface PitchContourOptions {
  /** Analysis window in samples (power of two). Default: about 43 ms, 2048 at 44.1 and 48 kHz. */
  frameSize?: number;
  /** Samples between frames. Default: half the default window, about 43 frames a second at 44.1 kHz. */
  hopSize?: number;
  /** Clarity below which a frame counts as unpitched (0..1). Default 0.6. */
  clarityThreshold?: number;
  /** Stops the tracking; the promise rejects with the signal's reason. */
  signal?: AbortSignal;
}

/** A MIDI pitch range, bottom and top edge. */
export interface PitchRange {
  readonly minPitch: number;
  readonly maxPitch: number;
}

/** Frames tracked between yields to the event loop. */
const YIELD_EVERY = 256;

/**
 * Track a clip's pitch, its channels averaged into one. Resolves with the
 * shape of Analyze's `trackPitch`; a clip without samples resolves empty.
 */
export async function computePitchContour(clip: AudioClip, options: PitchContourOptions = {}): Promise<PitchTrackResult> {
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < clip.numberOfChannels; channel += 1) {
    const samples = clip.channelData(channel);
    if (samples) channels.push(samples);
  }
  if (channels.length === 0) {
    options.signal?.throwIfAborted();
    return {times: new Float32Array(0), frequencies: new Float32Array(0), confidences: new Float32Array(0)};
  }
  const frameSize = pitchFrameSize(clip.sampleRate);
  return trackPitchFrames(channels, clip.sampleRate, {
    frameSize: options.frameSize ?? frameSize,
    hopSize: options.hopSize ?? frameSize / 2,
    clarityThreshold: options.clarityThreshold,
    signal: options.signal,
    yieldEvery: YIELD_EVERY,
  });
}

/**
 * The range a contour spans: its pitched frames from the 2nd to the 98th
 * percentile, so a stray octave error does not set the scale, widened by a
 * whole tone each side and to at least an octave. Undefined when no frame is
 * pitched.
 */
export function fitPitchRange(data: PitchContourData): PitchRange | undefined {
  const pitches: number[] = [];
  const count = Math.min(data.times.length, data.frequencies.length);
  for (let frame = 0; frame < count; frame += 1) {
    const hz = Number(data.frequencies[frame]);
    if (hz > 0 && Number.isFinite(hz)) pitches.push(frequencyToPitch(hz));
  }
  if (pitches.length === 0) return undefined;
  pitches.sort((a, b) => a - b);
  const at = (fraction: number): number => pitches[Math.min(pitches.length - 1, Math.floor(fraction * (pitches.length - 1)))]!;
  let minPitch = Math.floor(at(0.02)) - 2;
  let maxPitch = Math.ceil(at(0.98)) + 2;
  if (maxPitch - minPitch < 12) {
    const middle = (minPitch + maxPitch) / 2;
    minPitch = Math.floor(middle - 6);
    maxPitch = minPitch + 12;
  }
  return clampRange(minPitch, maxPitch);
}

/** Keep a range inside MIDI's 0..127 and at least a semitone tall. */
export function clampRange(minPitch: number, maxPitch: number): PitchRange {
  const low = Math.max(0, Math.min(126, Math.round(minPitch)));
  const high = Math.max(low + 1, Math.min(127, Math.round(maxPitch)));
  return {minPitch: low, maxPitch: high};
}
