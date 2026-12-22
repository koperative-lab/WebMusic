// ============================================================================
// @webmusic/audio/analyze/api — stable programmatic analysis surface.
//
// One-shot algorithms and worker-backed calls live here. Stateful realtime and
// incremental engines are published at `/headless`; styled Components are
// at `/element`.
// ============================================================================

// The core surface, re-exported BY NAME so an addition to core does not
// become public semver surface by accident. This list mirrors the curated
// barrel in ../core/index.ts; extending it is an API decision.
export {computePeaks, type ComputePeaksOptions} from "../core";
export {measureLoudness, type LoudnessOptions} from "../core";
export {
  computeSpectrogram,
  createFftJsBackend,
  type FFTBackend,
  type SpectrogramOptions,
} from "../core";
export {
  detectOnsets,
  detectOnsetEvents,
  histogramOnsetIntervals,
  type OnsetEvent,
  type OnsetOptions,
  type OnsetIntervalBin,
  type OnsetIntervalHistogramOptions,
} from "../core";
export {detectNoteOnsets, type NoteOnset, type NoteOnsetOptions} from "../core";
export {detectDrumHits, type DrumHit, type DrumHitOptions, type DrumKind} from "../core";
export {detectDownbeats, type DownbeatOptions, type DownbeatResult} from "../core";
export {detectAudioKey, computeChromagram, keyFromChroma, type KeyOptions} from "../core";
export {detectTempo, type TempoEngine, type TempoOptions} from "../core";
export {detectPitch, type PitchDetection, type PitchDetectionOptions} from "../core";
export {trackPitch, segmentPitchNotes, type PitchEngine, type PitchNoteOptions, type PitchOptions} from "../core";
export {verifyPitchCurve, type PitchTarget, type PitchVerificationOptions, type PitchCheck, type PitchVerification} from "../core";
export {
  computeChromaFrames,
  chromaFromSpectrum,
  type ChromaFrames,
  type ChromaOptions,
  type ChromaSpectrumOptions,
} from "../core";
export {
  chordFromChroma,
  detectAudioChords,
  type AudioChordCandidate,
  type AudioChordOptions,
  type AudioChordResult,
  type AudioChordSegment,
  type ChordOptions,
  type ChordQuality,
} from "../core";
export {
  measureStereo,
  trackStereo,
  measureStereoBands,
  type StereoBand,
  type StereoBandOptions,
  type StereoField,
  type StereoTrack,
  type StereoTrackOptions,
} from "../core";
export {
  detectSections,
  type AudioSection,
  type SectionAnalysis,
  type SectionOptions,
  type SectionRole,
} from "../core";
export {
  computeBandEnvelopes,
  BAND_FLOOR_DECIBELS,
  type BandEnvelopeOptions,
  type BandEnvelopes,
} from "../core";
export {
  trackParts,
  PART_NAMES,
  type PartActivity,
  type PartName,
  type PartOptions,
} from "../core";
export type {AnalysisInput} from "../core";
export {extractFeatures, DEFAULT_FEATURES, AUDIO_FEATURE_NAMES, type AudioFeatureName, type ExtractFeaturesOptions} from "../core";
export {summarizeClip, type ClipSummary} from "../core";
export type {
  AudioAnalysisResult,
  AudioAnalysisTask,
  AudioFeatureFrames,
  AudioKeyResult,
  LoudnessResult,
  PitchNote,
  PitchTrackResult,
  SpectrogramData,
  TempoResult,
} from "../core";

// Stateful engine contracts are available here as types for option/result
// authoring. Their runtime factories stay exclusive to `/headless`.
export type {
  AudioAnalysisSession,
  AudioAnalysisSessionOptions,
} from "../headless/session";
export type {
  TempoTracker,
  TempoTrackerOptions,
  TempoTrackerSnapshot,
} from "../headless/tempo-tracker";
export type {
  MicrophoneTempoTracker,
  MicrophoneTempoTrackerOptions,
  MicrophoneTempoTrackerSnapshot,
  CalibrationSource,
} from "../headless/microphone-tempo";
export type {CalibrationPersistenceOptions, CalibrationStorage} from "../headless/calibration-store";
export type {TempoTiming, TempoTimingOptions} from "../headless/tempo-timing";
export type {MicrophoneLatencyCalibration} from "../headless/tempo-latency";
export type {
  RealtimeAnalyzer,
  RealtimeAnalyzerOptions,
  RealtimeFrame,
  RealtimeSource,
} from "../headless/realtime";

// The analysis worker's client is Headless (`/analyze/headless` and
// `/analyze/worker-client`), its message shapes `/analyze/worker-protocol`'s
// (DEC-172).

// ---- Meter arithmetic (DEC-172): what `<audio-meter>`'s displays reduce a window to ----
export {
  AUDIO_METER_DISPLAY_TYPES,
  PPM_MARKS,
  alignTrigger,
  bandLevels,
  calculateLevelMeter,
  calculateSpectrumBars,
  decibelsFromLinear,
  describeFrequency,
  fractionOf,
  frequencyAt,
  kWeightingRatio,
  peakFrequency,
  ppmDeflection,
  ppmMarkDeflection,
  projectSpectrum,
  spectralCentroid,
  stereoCorrelation,
  stereoField,
  vuDeflection,
  vuFromRms,
  windowLevel,
  type AudioMeterBandResolution,
  type AudioMeterDisplayType,
  type AudioMeterFrequencyScale,
  type AudioMeterLoudnessMode,
  type AudioMeterTrigger,
  type LevelMeterFrame,
  type LevelMeterOptions,
  type SpectrumBarsOptions,
} from "../core/meter-math";

// What an analysis job finds and the messages it sends (DEC-144); `AnalysisJob` is Headless.
export {ANALYSIS_KINDS, analysisItems, analysisMessage, type AnalysisKind, type AnalysisResult} from "../core";

export type {AudioFrameOptions, AudioTimeline, AudioTimelineData, AudioTimelineOptions} from '../core/timeline';
export type {AudioAnalysisLease} from '../headless/shared';
export type {AudioFrameReader} from '../headless/timeline';
