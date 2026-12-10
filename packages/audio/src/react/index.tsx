// ============================================================================
// @webmusic/audio/react — React bindings over @webmusic/audio, in the shape of
// @webmusic/score/react (DEC-173): a provider that owns one player for one
// clip, hooks that read the clip, the player and its position, views that
// follow and seek the player, player controls made of the UI Kit's objects,
// analysis, recording, loading, Kernel's module and Session readings, and
// ready-made presets. React is an optional peer; the audio work lives in the
// package's other entries, so these stay thin.
// ============================================================================

export {useClipFromUrl, type UseClipFromUrlResult} from './load';
export {
  AudioProvider,
  useAudioClip,
  useAudioCursor,
  useAudioPlayer,
  useOptionalAudioClip,
  type AudioProviderProps,
} from './context';
export {
  AudioPlayerControls,
  PitchView,
  SpectrogramView,
  WaveformView,
  type AudioViewProps,
  type PitchViewProps,
  type SpectrogramViewProps,
  type WaveformViewProps,
} from './views';
export {
  AudioAnalysisSummary,
  useAudioAnalysis,
  type AudioAnalysisSummaryProps,
  type UseAudioAnalysisOptions,
  type UseAudioAnalysisResult,
} from './analysis';
export {useAudioRecorder, type UseAudioRecorderResult} from './recorder';
export {useModulePorts, useSessionSnapshot} from './modules';
export {
  SimpleAudioPlayer,
  SimpleAudioWorkspace,
  SimplePitch,
  SimpleSpectrogram,
  SimpleWaveform,
  type SimpleAudioPlayerProps,
  type SimpleAudioWorkspaceProps,
  type SimplePitchProps,
  type SimpleSpectrogramProps,
  type SimpleWaveformProps,
} from './presets';
