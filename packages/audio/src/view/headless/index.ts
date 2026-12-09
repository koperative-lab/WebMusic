// ============================================================================
// @webmusic/audio/view/headless — code-first audio view components.
//
// These objects keep viewport state, waveform columns, spectrogram frames and a
// live window. They never create a surface or apply visual defaults, so a
// framework, terminal, native shell or custom renderer can consume the same
// results. Browser renderers are explicitly available from `/render`; styled
// Components live at `/element`.
// ============================================================================

export {
  createAudioView,
  type AudioView,
  type AudioViewListener,
  type AudioViewOptions,
  type AudioViewPitchStatus,
  type AudioViewState,
  type AudioViewType,
} from './audio-view';

export {
  LiveScrollBuffer,
  LiveAudioView,
  createLiveAudioView,
  type LiveColumn,
  type LiveProjectionType,
  type LiveScrollOptions,
  type LiveAudioViewOptions,
} from './live';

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
