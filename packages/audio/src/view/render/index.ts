// Browser surface adapters. Retained visualizers create/manage drawing nodes;
// `paint*` adapters draw into presenter-owned frames. Code-only view models
// live at `@webmusic/audio/view/headless`.
export {renderWaveformVisualizer} from './waveform';
export {renderSpectrogramVisualizer} from './spectrogram-view';
export {renderLoudnessMeter} from './meter';
export {
  paintWaveformOverview,
  type AudioCanvasFrame,
  type WaveformOverviewOptions,
} from './overview';
export {paintLiveProjection, type LiveProjectionRenderOptions} from './live';
export {
  createAudioMeterPainter,
  paintAudioMeterDisplay,
  paintVuMeter,
  paintLoudnessMeter,
  paintPpmMeter,
  paintPeakMeter,
  paintLoudnessHistory,
  paintWaveformHistory,
  paintRtaBands,
  paintSpectrogramHistory,
  paintStereometer,
  paintTuner,
  vuDialLayout,
  defaultAudioMeterPalette,
  meterRampColor,
  meterHueColor,
  parseCssColor,
  VU_SCALE_MARKS,
  type AudioMeterPainter,
  type AudioMeterPalette,
  type AudioMeterTheme,
} from './meter-display';
export {bindPlayerToWaveform, type BindWaveformOptions, type WaveformBinding} from './binding';
export {
  bindAudioTimelineViewport,
  type AudioTimelineViewportBinding,
} from './viewport-binding';
export {
  mountAudioTimeline,
  createAudioTimelinePresenterBinding,
  audioTimelineTicks,
  formatAudioTimelinePosition,
  type AudioTimelineRange,
  type AudioTimelinePresenterBindingOptions,
  type MountAudioTimelineOptions,
  type AudioTimelinePresenterHandle,
} from './audio-timeline';
export {
  AUDIO_CLIP_FEATURES,
  AUDIO_CLIP_GRID_METERS,
  AUDIO_CLIP_SNAPS,
  mountAudioClip,
  parseAudioClipFeatures,
  type AudioClipContent,
  type AudioClipFeature,
  type AudioClipHandle,
  type AudioClipOptions,
  type AudioClipPlayback,
  type AudioClipSettings,
  type AudioClipSnap,
  type AudioClipTool,
} from './audio-clip';
