// ============================================================================
// One-shot clip analysis shared by the stateless API and stateful headless
// sessions. This module owns no cache or runtime resource: callers provide a
// clip and options and receive a newly computed result.
// ============================================================================

import type { AudioClip, AudioPeaks } from "../../core";
import { computePeaks, type ComputePeaksOptions } from "./peaks";
import { measureLoudness, type LoudnessOptions } from "./loudness";
import { detectTempo, type TempoOptions } from "./tempo";
import { detectAudioKey, type KeyOptions } from "./key";
import { measureOnsets, pickOnsets, type OnsetFrames, type OnsetOptions } from "./onsets";
import { trackPitch, type PitchOptions } from "./pitch";
import { computeSpectrogram } from "./spectrogram";
import { extractFeatures, type ExtractFeaturesOptions } from "./features";
import type { AudioAnalysisResult, AudioAnalysisTask } from "./types";

export interface AudioAnalysisOptions {
  /** Which tasks to run. Default: peaks + loudness. */
  tasks?: readonly AudioAnalysisTask[];
  /** STFT window size for spectrogram/onset/key. Default 2048. */
  fftSize?: number;
  /** STFT hop size. Default `fftSize / 4`. */
  hopSize?: number;
  /** Override base samples-per-peak for the peaks pyramid. */
  peaks?: ComputePeaksOptions;
  /** Power weights in channel order for gated and momentary loudness. */
  loudness?: LoudnessOptions;
  /** Key and chromagram overrides. */
  key?: KeyOptions;
  /**
   * Tempo detector overrides — notably `engine`, which selects an optional
   * peer with a guarded fall-back to the bundled default. Without this field
   * the choice was unreachable from every layer above core.
   */
  tempo?: TempoOptions;
  /** Onset detector overrides. */
  onsets?: OnsetOptions;
  /** Pitch tracker overrides. */
  pitch?: PitchOptions;
  /** Feature extractor overrides + names. */
  features?: ExtractFeaturesOptions & { names?: readonly string[] };
}

const DEFAULT_TASKS: readonly AudioAnalysisTask[] = ["peaks", "loudness"];

/** Compute a complete result without retaining clip or analysis state. */
export async function analyzeAudioClip(
  clip: AudioClip,
  options: AudioAnalysisOptions = {},
): Promise<AudioAnalysisResult> {
  return (await analyzeChannels(clip.channels(), clip.sampleRate, options)).result;
}

/** Sessions can provide spliced peaks and unchanged onset measurements.
 * Full analysis and edits always apply the same options and channel rules. */
export async function analyzeChannels(
  channels: Float32Array[] | null,
  sampleRate: number,
  options: AudioAnalysisOptions,
  peaks?: AudioPeaks,
  reuse?: {previous: OnsetFrames; prefix: number; suffix: number},
) {
  if (!channels || channels.length === 0) {
    throw new Error(
      "AudioAnalysisSession: clip has no decoded samples to analyze",
    );
  }
  const tasks = new Set(options.tasks ?? DEFAULT_TASKS);
  const mono = channels[0];
  const fftSize = options.fftSize ?? 2048;
  const hopSize = options.hopSize ?? Math.max(1, Math.floor(fftSize / 4));

  const result: AudioAnalysisResult = {
    peaks: peaks ?? computePeaks(channels, sampleRate, options.peaks),
    loudness: measureLoudness(channels, sampleRate, options.loudness),
  };

  if (tasks.has("tempo"))
    result.tempo = await detectTempo(channels, sampleRate, options.tempo);
  if (tasks.has("key"))
    result.key = detectAudioKey(channels, sampleRate, { fftSize, hopSize, ...options.key });
  let onsetFrames: OnsetFrames | undefined;
  if (tasks.has("onsets")) {
    const settings = { fftSize, hopSize, ...options.onsets };
    onsetFrames = measureOnsets(channels, settings, reuse);
    result.onsets = pickOnsets(onsetFrames, sampleRate, settings);
  }
  if (tasks.has("pitch"))
    result.pitchTrack = await trackPitch(mono, sampleRate, options.pitch);
  if (tasks.has("spectrogram")) {
    result.spectrogram = computeSpectrogram(mono, sampleRate, {
      fftSize,
      hopSize,
    });
  }
  if (tasks.has("features")) {
    result.features = extractFeatures(
      mono,
      sampleRate,
      options.features?.names,
      options.features,
    );
  }
  return { result, onsetFrames };
}
