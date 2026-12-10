// ============================================================================
// trackPitch — per-frame monophonic fundamental-frequency tracking.
//
// Default engine: `pitchy` (McLeod Pitch Method, pure TS). The signal is cut
// into overlapping windows; each window yields one (frequency, clarity) pair.
// Optional engines ('pitchfinder' / 'aubio') dynamically import their peer,
// guarded so the build/typecheck pass without them (graceful fallback to the
// default engine on a missing peer).
// ============================================================================

import {trackPitchFrames} from '../../core/dsp/pitch';
import type {PitchTrackResult} from './types';

export type PitchEngine = 'pitchy' | 'pitchfinder' | 'aubio';

export interface PitchOptions {
  engine?: PitchEngine;
  /** Analysis window length in samples (power of two). Default 2048. */
  frameSize?: number;
  /** Samples between successive frames. Default `frameSize / 4`. */
  hopSize?: number;
  /** Discard detections below this clarity (0..1). Default 0.6. */
  clarityThreshold?: number;
}

/**
 * Track the monophonic pitch of a single channel over time.
 *
 * ```ts
 * const {times, frequencies, confidences} = await trackPitch(clip.channelData(0)!, clip.sampleRate);
 * ```
 *
 * `frequencies[f]` is 0 for unvoiced / sub-threshold frames. The frame loop is
 * the package core's, shared with View's pitch drawing (DEC-169).
 */
export async function trackPitch(
  channel: Float32Array,
  sampleRate: number,
  options: PitchOptions = {},
): Promise<PitchTrackResult> {
  const engine = options.engine ?? 'pitchy';
  const frameSize = Math.max(2, Math.floor(options.frameSize ?? 2048));
  // Optional engines fall back to pitchy if their peer is not installed.
  const detect = engine !== 'pitchy' ? await tryAdvancedEngine(engine, sampleRate, frameSize) : null;
  return trackPitchFrames(channel, sampleRate, {
    frameSize,
    hopSize: options.hopSize,
    clarityThreshold: options.clarityThreshold,
    ...(detect ? {detect} : {}),
  });
}

/**
 * Per-frame pitch function from an optional peer, or null when unavailable.
 * Loosely typed (`any`) so the build never needs the peer's types.
 */
async function tryAdvancedEngine(
  engine: PitchEngine,
  sampleRate: number,
  frameSize: number,
): Promise<((frame: Float32Array) => [number, number]) | null> {
  try {
    if (engine === 'pitchfinder') {
      const mod: any = await import('pitchfinder' as string);
      const factory = mod.YIN ?? mod.default?.YIN ?? mod.default;
      const detect = factory({sampleRate});
      return (frame: Float32Array) => {
        const hz = detect(frame);
        return [hz ?? 0, hz ? 1 : 0];
      };
    }
    if (engine === 'aubio') {
      const mod: any = await import('aubiojs' as string);
      const aubio = await (mod.default ?? mod)();
      const pitch = new aubio.Pitch('default', frameSize, frameSize, sampleRate);
      return (frame: Float32Array) => {
        const hz = pitch.do(frame);
        const conf = pitch.getConfidence ? pitch.getConfidence() : hz ? 1 : 0;
        return [hz ?? 0, conf];
      };
    }
  } catch (error) {
    console.warn(`[WebAudio] pitch engine "${engine}" unavailable, falling back to pitchy`, error);
  }
  return null;
}
