// ============================================================================
// @webmusic/audio/view/headless — code-first audio view components.
//
// These objects calculate viewport state, waveform columns, spectrogram frames
// and meter values. They never create a surface or apply visual defaults, so a
// framework, terminal, native shell or custom renderer can consume the same
// results. Browser renderers are explicitly available from `/render`; styled
// Components live at `/element`.
// ============================================================================

export {
  LiveScrollBuffer,
  LiveViewController,
  createLiveViewController,
  frequencyColumn,
  pitchColumn,
  timeDomainColumn,
  type LiveColumn,
  type LiveProjectionType,
  type LiveScrollOptions,
  type LiveViewControllerOptions,
} from './live';

export {computeClipPeaks, peaksDuration} from './peaks';

export {
  computePitchContour,
  fitPitchRange,
  type PitchContourOptions,
  type PitchRange,
} from './pitch';

export {
  AudioTimeline,
  createAudioTimeline,
  type AudioTimelineOptions,
  type AudioTimelineSnapshot,
  type AudioTimelineHit,
  type AudioTimelineGeometryUpdate,
  type AudioTimelineSubscriber,
} from './timeline';

export {
  WaveformViewModel,
  createWaveformViewModel,
  fitWaveformColumns,
  type WaveformViewModelOptions,
  type WaveformColumn,
  type WaveformChannelPeak,
} from './waveform';

export {
  SpectrogramViewModel,
  createSpectrogramViewModel,
  type SpectrogramViewModelOptions,
  type SpectrogramFrameView,
} from './spectrogram';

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

export {
  bindPlayerToAudioTimeline,
  type AudioTimelineBinding,
  type BindAudioTimelineOptions,
  type PlayheadTarget,
} from './binding';

export {
  createAudioViewEditing, audioDocumentPlaybackCompatible,
  type AudioViewEditing, type AudioViewEditingOptions, type AudioViewEditingState,
} from './audio-editing';
export {
  createAudioSequenceWaveform, type AudioSequenceWaveform, type AudioSequenceWaveformOptions,
} from './sequence-waveform';

export {AudioClipEditor, createAudioClipEditor, type AudioClipEditorOptions} from './audio-clip-editor';
export {
  loadAudioClipEditor, type LoadAudioClipEditorOptions, type AudioClipEditorLoader, type AudioClipEditorLoadLimits,
} from './load-audio-clip-editor';
export {renderAudioClipEditor} from './buffer-editor';
