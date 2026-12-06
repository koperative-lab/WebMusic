// ============================================================================
// One-shot clip analysis shared by the stateless API and stateful headless
// sessions. This module owns no cache or runtime resource: callers provide a
// clip and options and receive a newly computed result.
// ============================================================================

import type { AudioClip, BeatGrid } from "../../core";
import { detectAudioChords, type AudioChordOptions } from "./chords";
import { detectDownbeats, type DownbeatOptions } from "./downbeats";
import { detectDrumHits, type DrumHitOptions } from "./drums";
import { computePeaks, type ComputePeaksOptions } from "./peaks";
import { measureLoudness } from "./loudness";
import { detectTempo, type TempoOptions } from "./tempo";
import { detectAudioKey } from "./key";
import { detectOnsets, type OnsetOptions } from "./onsets";
import { segmentPitchNotes, trackPitch, type PitchNoteOptions, type PitchOptions } from "./pitch";
import { detectSections, type SectionOptions } from "./sections";
import { computeSpectrogram } from "./spectrogram";
import { trackStereo, type StereoTrackOptions } from "./stereo";
import { computeBandEnvelopes, type BandEnvelopeOptions } from "./bands";
import { trackParts, type PartOptions } from "./parts";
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
  /** Drum hit detector overrides. */
  drums?: DrumHitOptions;
  /** Downbeat estimator overrides. */
  downbeats?: DownbeatOptions;
  /** Note segmentation overrides; the track segmented is the one `pitch` configures. */
  notes?: PitchNoteOptions;
  /** Chord follower overrides. The grid is the one this analysis computed, when it computed one. */
  chords?: Omit<AudioChordOptions, "grid">;
  /** Section detector overrides. The grid is the one this analysis computed, when it computed one. */
  sections?: Omit<SectionOptions, "grid">;
  /** Stereo track overrides. */
  stereo?: StereoTrackOptions;
  /** Band envelope overrides. */
  bands?: BandEnvelopeOptions;
  /** Part activity overrides. The drum hits are the ones this analysis detected, when it detected them. */
  parts?: Omit<PartOptions, "hits">;
}

/**
 * Run the estimators that read a whole mix — drum hits, downbeats, notes,
 * chords, sections, stereo, bands, parts — into `result`, in the order their inputs need.
 *
 * `downbeats` needs the tempo grid and `notes` the pitch track, so either
 * computes and returns the one it needs when the caller did not ask for it.
 * Chords and sections follow the best grid at hand: the one with downbeats,
 * else the beats, else fixed windows. Shared by the one-shot analysis and the
 * incremental session, which recomputes these in full after an edit.
 */
export async function analyzeMix(
  channels: readonly Float32Array[],
  sampleRate: number,
  tasks: ReadonlySet<AudioAnalysisTask>,
  options: AudioAnalysisOptions,
  result: AudioAnalysisResult,
): Promise<void> {
  if (tasks.has("drums")) result.drums = detectDrumHits(channels, sampleRate, options.drums);
  if (tasks.has("downbeats")) {
    result.tempo ??= await detectTempo([...channels], sampleRate, options.tempo);
    result.downbeats = detectDownbeats(channels, sampleRate, result.tempo.grid, options.downbeats);
  }
  if (tasks.has("notes")) {
    result.pitchTrack ??= await trackPitch(channels[0]!, sampleRate, options.pitch);
    result.notes = segmentPitchNotes(result.pitchTrack, options.notes);
  }
  const grid: BeatGrid | undefined = result.downbeats?.grid ?? result.tempo?.grid;
  if (tasks.has("chords")) {
    result.chords = detectAudioChords(channels, sampleRate, { ...options.chords, ...(grid ? { grid } : {}) });
  }
  if (tasks.has("sections")) {
    result.sections = detectSections(channels, sampleRate, { ...options.sections, ...(grid ? { grid } : {}) });
  }
  if (tasks.has("stereo")) result.stereo = trackStereo(channels, sampleRate, options.stereo);
  if (tasks.has("bands")) result.bands = computeBandEnvelopes(channels, sampleRate, options.bands);
  if (tasks.has("parts")) {
    result.parts = await trackParts(channels, sampleRate, {
      ...options.parts,
      ...(options.drums ? { drums: options.drums } : {}),
      ...(result.drums ? { hits: result.drums } : {}),
    });
  }
}

const DEFAULT_TASKS: readonly AudioAnalysisTask[] = ["peaks", "loudness"];

/** Compute a complete result without retaining clip or analysis state. */
export async function analyzeAudioClip(
  clip: AudioClip,
  options: AudioAnalysisOptions = {},
): Promise<AudioAnalysisResult> {
  const channels = clip.channels();
  if (!channels || channels.length === 0) {
    throw new Error(
      "AudioAnalysisSession: clip has no decoded samples to analyze",
    );
  }
  const tasks = new Set(options.tasks ?? DEFAULT_TASKS);
  const sampleRate = clip.sampleRate;
  const mono = channels[0];
  const fftSize = options.fftSize ?? 2048;
  const hopSize = options.hopSize ?? fftSize / 4;

  const result: AudioAnalysisResult = {
    peaks: computePeaks(channels, sampleRate, options.peaks),
    loudness: measureLoudness(channels, sampleRate),
  };

  if (tasks.has("tempo"))
    result.tempo = await detectTempo(channels, sampleRate, options.tempo);
  if (tasks.has("key"))
    result.key = detectAudioKey(channels, sampleRate, { fftSize, hopSize });
  if (tasks.has("onsets")) {
    const onsetChannel = channels.length === 1 ? mono : new Float32Array(mono.length);
    if (channels.length > 1) {
      const gain = 1 / channels.length;
      for (const channel of channels) {
        for (let index = 0; index < onsetChannel.length; index++) {
          onsetChannel[index] += channel[index] * gain;
        }
      }
    }
    result.onsets = detectOnsets(onsetChannel, sampleRate, {
      fftSize,
      hopSize,
      ...options.onsets,
    });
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
  await analyzeMix(channels, sampleRate, tasks, options, result);
  return result;
}
