// ============================================================================
// Shared analysis result types. Pure data shapes — no DOM, no audio globals —
// so this module is safe to import from a worker, Node, or SSR.
// ============================================================================

import type {AudioPeaks, BeatGrid} from '../../core';
import type {AudioChordSegment} from './chords';
import type {DownbeatResult} from './downbeats';
import type {DrumHit} from './drums';
import type {SectionAnalysis} from './sections';
import type {StereoTrack} from './stereo';
import type {BandEnvelopes} from './bands';
import type {PartActivity} from './parts';
import type {PitchTrackResult} from '../../core/dsp/pitch';

/** The analysis tasks `createAudioAnalysisSession` can run, by name. */
export type AudioAnalysisTask =
  | 'peaks'
  | 'loudness'
  | 'tempo'
  | 'key'
  | 'onsets'
  | 'pitch'
  | 'spectrogram'
  | 'features'
  | 'drums'
  | 'downbeats'
  | 'notes'
  | 'chords'
  | 'sections'
  | 'stereo'
  | 'bands'
  | 'parts';

/** RMS / peak / LUFS loudness measures (see {@link measureLoudness}). */
export interface LoudnessResult {
  /** Linear root-mean-square amplitude over all decoded channels. */
  rms: number;
  /** Largest absolute decoded sample in dBFS across all channels. */
  samplePeakDb: number;
  /** Fourfold oversampled peak estimate in dBTP, including sample peaks. NaN in an analysis whose tasks do not include `loudness`. */
  truePeakDb: number;
  /** Integrated loudness in LUFS (ITU-R BS.1770 K-weighting + gating). NaN in the analysis of a clip below 3364 Hz. */
  integratedLufs: number;
  /** Optional momentary-loudness curve (LUFS per 400 ms window). */
  momentary?: Float32Array;
  /** Optional short-term loudness curve (LUFS per 3 s window, one value per 100 ms hop). */
  shortTerm?: Float32Array;
}

/** Tempo + beat grid estimate (see {@link detectTempo}). */
export interface TempoResult {
  /** Mean tempo of the tracked beats, at one of the levels at which the music can be counted. */
  bpm: number;
  /** 0..1. Treat a recording below 0.3 as one without a beat. */
  confidence: number;
  /** Beats in clip seconds, counted on through rests, and bar starts where the music marks them. */
  grid: BeatGrid;
}

/** Krumhansl–Schmuckler key estimate (see {@link detectAudioKey}). */
export interface AudioKeyResult {
  tonic: string;
  mode: 'major' | 'minor';
  /** 0..1 — gap between the best and runner-up candidate; 0 where no key was found, in silence and noise. */
  confidence: number;
  /** All 24 candidates ranked best-first (correlation score each). */
  scores?: Array<{tonic: string; mode: 'major' | 'minor'; score: number}>;
}

/** Per-frame fundamental-frequency track (see {@link trackPitch}); the package core's, shared with View (DEC-169). */
export type {PitchTrackResult};

/** One note of a pitch track (see {@link segmentPitchNotes}). */
export interface PitchNote {
  startSeconds: number;
  endSeconds: number;
  /** Nearest equal-tempered pitch number (A4 = 69). */
  midi: number;
  /** Median fundamental of the note in Hz. */
  frequency: number;
  /** Deviation of `frequency` from `midi`, in cents, −50…50. */
  cents: number;
  /** Mean clarity of the note's frames, 0…1. */
  confidence: number;
}

/** STFT magnitude spectrogram (see {@link computeSpectrogram}). */
export interface SpectrogramData {
  /** Frame center times in seconds. */
  times: Float32Array;
  /** Bin center frequencies in Hz (length = `binsPerFrame`). */
  frequencies: Float32Array;
  /** Row-major magnitudes: `magnitudes[frame * binsPerFrame + bin]`. */
  magnitudes: Float32Array;
  /** Number of frequency bins per frame. */
  binsPerFrame: number;
}

/** Single-channel frame features (see {@link extractFeatures}). */
export interface AudioFeatureFrames {
  /** Frame center times in seconds. */
  times: Float32Array;
  /** Resolved feature names in request order. */
  featureNames: string[];
  /**
   * Per-feature data. Scalar features map to a `Float32Array` of length
   * `frames`; vector features (e.g. `mfcc`, `chroma`) map to an array of
   * per-frame `Float32Array`s.
   */
  features: Record<string, Float32Array | Float32Array[]>;
}

/** Everything an {@link AudioAnalysisSession} can produce. */
export interface AudioAnalysisResult {
  peaks: AudioPeaks;
  loudness: LoudnessResult;
  tempo?: TempoResult;
  key?: AudioKeyResult;
  onsets?: number[];
  pitchTrack?: PitchTrackResult;
  spectrogram?: SpectrogramData;
  features?: AudioFeatureFrames;
  /** Kick, snare and hat hits (task `drums`). */
  drums?: DrumHit[];
  /** The tempo grid with its downbeats (task `downbeats`; also fills `tempo`). */
  downbeats?: DownbeatResult;
  /** Notes of the pitch track (task `notes`; also fills `pitchTrack`). */
  notes?: PitchNote[];
  /** Chord segments (task `chords`), read beat by beat when a grid was computed. */
  chords?: AudioChordSegment[];
  /** Sections and the novelty between segments (task `sections`), cut at bars or beats when a grid was computed. */
  sections?: SectionAnalysis;
  /** Correlation, width and balance over time (task `stereo`). */
  stereo?: StereoTrack;
  /** Each frequency band's level over time (task `bands`). */
  bands?: BandEnvelopes;
  /** Which parts sound over time: kick, snare, hat, bass, sustained and melodic (task `parts`). */
  parts?: PartActivity;
}
