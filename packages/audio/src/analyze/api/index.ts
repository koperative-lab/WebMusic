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
export {measureLoudness} from "../core";
export {
  computeSpectrogram,
  createFftJsBackend,
  type FFTBackend,
  type SpectrogramOptions,
} from "../core";
export {
  detectOnsets,
  histogramOnsetIntervals,
  type OnsetOptions,
  type OnsetIntervalBin,
  type OnsetIntervalHistogramOptions,
} from "../core";
export {detectAudioKey, computeChromagram, keyFromChroma, type KeyOptions} from "../core";
export {detectTempo, type TempoEngine, type TempoOptions} from "../core";
export {trackPitch, type PitchEngine, type PitchOptions} from "../core";
export {extractFeatures, DEFAULT_FEATURES, type ExtractFeaturesOptions} from "../core";
export {summarizeClip, type ClipSummary} from "../core";
export type {
  AudioAnalysisResult,
  AudioAnalysisTask,
  AudioFeatureFrames,
  AudioKeyResult,
  LoudnessResult,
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
