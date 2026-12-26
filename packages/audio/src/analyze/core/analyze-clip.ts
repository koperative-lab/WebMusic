// ============================================================================
// One-shot clip analysis shared by the stateless API and stateful headless
// sessions. This module owns no cache or runtime resource: callers provide a
// clip and options and receive a newly computed result.
// ============================================================================

import {nextTask} from '@webmusic/kernel/tick';
import { silenceBroken } from "../../core/dsp/analysis-input";
import type { AudioClip, AudioPeaks, BeatGrid } from "../../core";
import { detectAudioChords, type AudioChordOptions } from "./chords";
import { detectDownbeats, type DownbeatOptions } from "./downbeats";
import { detectDrumHits, type DrumHitOptions } from "./drums";
import { computePeaks, type ComputePeaksOptions } from "./peaks";
import { measureLevels, type LoudnessOptions } from "./loudness";
import { detectTempo, type TempoOptions } from "./tempo";
import { hasBeat } from "./found";
import { detectAudioKey, type KeyOptions } from "./key";
import { measureOnsets, pickOnsets, type OnsetFrames, type OnsetOptions } from "./onsets";
import { segmentPitchNotes, trackPitch, type PitchNoteOptions, type PitchOptions } from "./pitch";
import { detectSections, type SectionOptions } from "./sections";
import { nearestPowerOfTwo } from "./signal";
import { computeSpectrogram } from "./spectrogram";
import { trackStereo, type StereoTrackOptions } from "./stereo";
import { computeBandEnvelopes, type BandEnvelopeOptions } from "./bands";
import { trackParts, type PartOptions } from "./parts";
import { extractFeatures, type ExtractFeaturesOptions } from "./features";
import type { AudioAnalysisResult, AudioAnalysisTask } from "./types";

export interface AudioAnalysisOptions {
  /** Which tasks to run. Default: peaks + loudness. */
  tasks?: readonly AudioAnalysisTask[];
  /** STFT window size for spectrogram, onsets and key. Default 2048 for the spectrogram, about 46 ms for the onsets (2048 at 44.1 and 48 kHz), and the key's own. */
  fftSize?: number;
  /** STFT hop size. Default a quarter of the window, and for the key its own. */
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
 * else the beats, else fixed windows. A tempo below the confidence of a beat
 * may be chance, and one without any brings only its fallback grid, 120 BPM
 * from the start: its bars have no confidence either, and nothing follows it.
 * Shared by the one-shot analysis and the incremental session, which
 * recomputes these in full after an edit.
 */
export async function analyzeMix(
  channels: readonly Float32Array[],
  sampleRate: number,
  tasks: ReadonlySet<AudioAnalysisTask>,
  options: AudioAnalysisOptions,
  result: AudioAnalysisResult,
  signal?: AbortSignal,
): Promise<void> {
  if (signal && tasks.has("drums")) await checkpoint(signal);
  if (tasks.has("drums")) result.drums = detectDrumHits(channels, sampleRate, options.drums);
  if (signal && tasks.has("downbeats")) await checkpoint(signal);
  if (tasks.has("downbeats")) {
    result.tempo ??= await detectTempo([...channels], sampleRate, options.tempo);
    result.downbeats = detectDownbeats(channels, sampleRate, result.tempo.grid, options.downbeats);
    if (!hasBeat(result.tempo.confidence)) result.downbeats.confidence = 0;
  }
  if (signal && tasks.has("notes")) await checkpoint(signal);
  if (tasks.has("notes")) {
    result.pitchTrack ??= await trackPitch(channels[0]!, sampleRate, options.pitch);
    result.notes = segmentPitchNotes(result.pitchTrack, options.notes);
  }
  const grid: BeatGrid | undefined = result.tempo && hasBeat(result.tempo.confidence) ? result.downbeats?.grid ?? result.tempo.grid : undefined;
  if (signal && tasks.has("chords")) await checkpoint(signal);
  if (tasks.has("chords")) {
    result.chords = detectAudioChords(channels, sampleRate, { ...options.chords, ...(grid ? { grid } : {}) });
  }
  if (signal && tasks.has("sections")) await checkpoint(signal);
  if (tasks.has("sections")) {
    result.sections = detectSections(channels, sampleRate, { ...options.sections, ...(grid ? { grid } : {}) });
  }
  if (signal && tasks.has("stereo")) await checkpoint(signal);
  if (tasks.has("stereo")) result.stereo = trackStereo(channels, sampleRate, options.stereo);
  if (signal && tasks.has("bands")) await checkpoint(signal);
  if (tasks.has("bands")) result.bands = computeBandEnvelopes(channels, sampleRate, options.bands);
  if (signal && tasks.has("parts")) await checkpoint(signal);
  if (tasks.has("parts")) {
    result.parts = await trackParts(channels, sampleRate, {
      ...options.parts,
      ...(options.drums ? { drums: options.drums } : {}),
      ...(result.drums ? { hits: result.drums } : {}),
    });
  }
}

// A shared request can be abandoned between estimators. A running
// synchronous estimator is allowed to finish before its output is discarded.
async function checkpoint(signal: AbortSignal) {
  if (!signal.aborted) await nextTask();
  if (signal.aborted) throw new Error('Analysis released.');
}

const DEFAULT_TASKS: readonly AudioAnalysisTask[] = ["peaks", "loudness"];

/** The clip's samples for one analysis: its own copy, a broken sample read as silence; null for a clip that is not decoded. */
export function clipPcm(clip: AudioClip): Float32Array[] | null {
  return clip.channels()?.map((channel) => silenceBroken(channel)) ?? null;
}

/** Compute a complete result without retaining clip or analysis state. */
export async function analyzeAudioClip(
  clip: AudioClip,
  options: AudioAnalysisOptions = {},
  signal?: AbortSignal,
): Promise<AudioAnalysisResult> {
  if (signal) await checkpoint(signal);
  return (await analyzeChannels(clipPcm(clip), clip.sampleRate, options, undefined, undefined, signal)).result;
}

/** Sessions can provide spliced peaks and unchanged onset measurements.
 * Full analysis and edits always apply the same options and channel rules. */
export async function analyzeChannels(
  channels: Float32Array[] | null,
  sampleRate: number,
  options: AudioAnalysisOptions,
  peaks?: AudioPeaks,
  reuse?: {previous: OnsetFrames; prefix: number; suffix: number},
  signal?: AbortSignal,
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
    loudness: measureLevels(channels, sampleRate, options.loudness, tasks.has("loudness")),
  };

  if (signal && tasks.has("tempo")) await checkpoint(signal);
  if (tasks.has("tempo"))
    result.tempo = await detectTempo(channels, sampleRate, options.tempo);
  if (signal && tasks.has("key")) await checkpoint(signal);
  if (tasks.has("key"))
    result.key = detectAudioKey(channels, sampleRate, { fftSize: options.fftSize, hopSize: options.hopSize, ...options.key });
  let onsetFrames: OnsetFrames | undefined;
  if (signal && tasks.has("onsets")) await checkpoint(signal);
  if (tasks.has("onsets")) {
    // A window of one duration at every rate: a fixed count misses notes at
    // 8 kHz and reports ripples at 96 kHz.
    const size = options.fftSize ?? nearestPowerOfTwo(0.0464 * sampleRate);
    const settings = { fftSize: size, hopSize: options.hopSize ?? Math.max(1, Math.floor(size / 4)), ...options.onsets };
    onsetFrames = measureOnsets(channels, sampleRate, settings, reuse);
    result.onsets = pickOnsets(onsetFrames, sampleRate, settings).map(event => event.seconds);
  }
  if (signal && tasks.has("pitch")) await checkpoint(signal);
  if (tasks.has("pitch"))
    result.pitchTrack = await trackPitch(mono, sampleRate, options.pitch);
  if (signal && tasks.has("spectrogram")) await checkpoint(signal);
  if (tasks.has("spectrogram")) {
    result.spectrogram = computeSpectrogram(mono, sampleRate, {
      fftSize,
      hopSize,
    });
  }
  if (signal && tasks.has("features")) await checkpoint(signal);
  if (tasks.has("features")) {
    result.features = extractFeatures(
      mono,
      sampleRate,
      options.features?.names,
      options.features,
    );
  }
  await analyzeMix(channels, sampleRate, tasks, options, result, signal);
  return { result, onsetFrames };
}
