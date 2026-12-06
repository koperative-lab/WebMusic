// ============================================================================
// @webmusic/audio/analyze/headless — stateful analysis engines without Custom
// Elements or a visual skin.
//
//   createRealtimeAnalyzer — a live main-thread AnalyserNode tap (owns a timer,
//                            ring buffers, and a pitch detector).
//   createAudioAnalysisSession — incremental analysis over an evolving clip;
//                            `update` recomputes only what a sample edit touched.
//   AudioMeterController, AudioMeterDisplay — <audio-meter>'s analyser tap and
//                            its per-type reductions (DEC-159); the painters
//                            are at `@webmusic/audio/analyze/render`.
//
// No DOM — pair with your own UI, or the styled Components at
// `@webmusic/audio/analyze/element`. The one-shot analyzers live at the
// `@webmusic/audio/analyze` package root.
// ============================================================================

export {
  createRealtimeAnalyzer,
  type RealtimeAnalyzer,
  type RealtimeAnalyzerOptions,
  type RealtimeFrame,
  type RealtimeSource,
} from './realtime';

export {
  createAudioAnalysisSession,
  type AudioAnalysisSession,
  type AudioAnalysisSessionOptions,
} from './session';

export {
  createTransientDetector,
  type TransientDetector,
  type TransientInput,
  type TransientObservation,
} from './transient';

// <audio-meter>'s Headless half, here since DEC-159; `@webmusic/audio/view/headless`
// re-exports the same names.
export {
  AudioMeterController,
  createAudioMeterController,
  type AudioMeterControllerOptions,
  type AudioMeterConfiguration,
  type AudioMeterLevelFrame,
  type AudioMeterStereoFrame,
  type AudioMeterFrequencyInfo,
  calculateLevelMeter,
  calculateSpectrumBars,
  type LevelMeterFrame,
  type LevelMeterOptions,
  type SpectrumBarsOptions,
} from './meter';

export {
  AudioMeterDisplay,
  createAudioMeterDisplay,
  AUDIO_METER_DISPLAY_TYPES,
  LoudnessEstimator,
  LoudnessHistogram,
  PPM_MARKS,
  alignTrigger,
  bandLevels,
  decibelsFromLinear,
  describeFrequency,
  fractionOf,
  frequencyAt,
  kWeightingRatio,
  peakFrequency,
  projectSpectrum,
  spectralCentroid,
  stereoCorrelation,
  stereoField,
  ppmDeflection,
  ppmMarkDeflection,
  vuDeflection,
  vuFromRms,
  windowLevel,
  type AudioMeterDisplayOptions,
  type AudioMeterDisplaySource,
  type AudioMeterDisplaySnapshot,
  type AudioMeterDisplayType,
  type AudioMeterFrequencyScale,
  type AudioMeterLoudnessMode,
  type AudioMeterTrigger,
  type AudioMeterVuSnapshot,
  type AudioMeterLoudnessSnapshot,
  type AudioMeterPpmSnapshot,
  type AudioMeterPpmChannel,
  type AudioMeterRtaSnapshot,
  type AudioMeterBandResolution,
  type AudioMeterStereometerSnapshot,
  type AudioMeterPeakSnapshot,
  type AudioMeterPeakChannel,
  type AudioMeterHistorySnapshot,
  type AudioMeterTunerSnapshot,
} from './meter-display';
