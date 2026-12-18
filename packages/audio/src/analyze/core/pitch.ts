import {frameCountOption} from './analysis-input';
import {
  acceptedPitch, FundamentalTracker, validatePitchInput, validatePitchOptions, type PitchDetectionOptions,
} from './fundamental';
import type {PitchTrackResult} from './types';

/** The former 'pitchy' selector remains a source-compatible alias for native. */
export type PitchEngine = 'native' | 'pitchy' | 'pitchfinder' | 'aubio';

export interface PitchOptions extends PitchDetectionOptions {
  /** Native Kernel FFT analysis by default. */
  engine?: PitchEngine;
  /** Analysis window length, 2–32768 samples. The native default grows from
   * 2048 above 48 kHz or to cover two periods of a requested minFrequency. */
  frameSize?: number;
  /** Samples between successive frames. Default floor(frameSize / 4), at least 1. */
  hopSize?: number;
}

function nativeFrameSize(sampleRate: number, minFrequency?: number) {
  // Keep at least the duration of a 48 kHz frame at higher rates. Rounding
  // up uses the full window available at the same Kernel FFT cost.
  const needed = Math.max(2048 * (sampleRate / 48000), minFrequency ? 2 * (sampleRate / minFrequency) : 0);
  let size = 2048;
  while (size < 32768 && size < needed) size *= 2;
  return size;
}

/**
 * Track the monophonic pitch of a single channel over time.
 *
 * ```ts
 * const {times, frequencies, confidences} = await trackPitch(clip.channelData(0)!, clip.sampleRate);
 * ```
 *
 * `frequencies[f]` is 0 for unvoiced / sub-threshold frames.
 */
export async function trackPitch(
  channel: Float32Array,
  sampleRate: number,
  options: PitchOptions = {},
): Promise<PitchTrackResult> {
  validatePitchInput(channel, sampleRate);
  const {engine = 'native'} = options;
  const external = engine === 'pitchfinder' || engine === 'aubio';
  const {
    frameSize = external ? 2048 : nativeFrameSize(sampleRate, options.minFrequency),
    hopSize = Math.max(1, Math.floor(frameSize / 4)),
  } = options;
  validatePitchOptions(frameSize, options);
  frameCountOption(hopSize, 'Pitch hopSize');
  const perFrame = external ? await tryAdvancedEngine(engine, sampleRate, frameSize) : null;
  const tracker = perFrame ? null : new FundamentalTracker(frameSize, options);
  const frame = perFrame ? new Float32Array(frameSize) : null;
  const frameCount = Math.max(1, 1 + Math.floor((channel.length - frameSize) / hopSize));
  const times = new Float32Array(frameCount);
  const frequencies = new Float32Array(frameCount);
  const confidences = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    times[f] = (start + frameSize / 2) / sampleRate;
    if (tracker) {
      const {frequency, clarity} = tracker.detect(channel, sampleRate, start);
      frequencies[f] = frequency;
      confidences[f] = clarity;
    } else if (perFrame && frame) {
      for (let i = 0; i < frameSize; i++) frame[i] = channel[start + i] ?? 0;
      const [hz, confidence] = perFrame(frame);
      const clarity = Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0;
      frequencies[f] = acceptedPitch(hz, clarity, options);
      confidences[f] = clarity;
    }
  }
  return {times, frequencies, confidences};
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
    console.warn(`[WebAudio] pitch engine "${engine}" unavailable, falling back to native pitch detection`, error);
  }
  return null;
}
