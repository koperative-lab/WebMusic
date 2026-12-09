// ============================================================================
// @webmusic/audio/view/api — stable programmatic surface.
//
// This entry exposes data contracts plus reusable colour and viewport math.
// It does not create DOM nodes or install a visual skin. Imperative, unstyled
// Code-only view models live at `@webmusic/audio/view/headless`; browser drawing
// adapters live at `@webmusic/audio/view/render`; styled Components live at
// `@webmusic/audio/view/element`.
// ============================================================================

// The core surface, re-exported BY NAME so an addition to core does not
// become public semver surface by accident. This list mirrors the curated
// barrel in ../core/index.ts; extending it is an API decision.
export {
  viridis,
  magma,
  grayscale,
  colormapByName,
  type RGB,
  type Colormap,
  type ColormapName,
} from '../core';
export {
  bufferedScrollRange,
  visibleColumnRange,
  visibleTimeRange,
  pixelToSeconds,
  secondsToPixel,
  clampCanvasBackingSize,
  DEFAULT_BUFFER_SCREENS,
  MAX_CANVAS_DIMENSION,
  type IndexRange,
  type CanvasBackingSize,
} from '../core';
// BBC `audiowaveform` v2 interop, the same hydration `<audio-view peaks-src>`
// performs — re-exported so a code-only consumer can reach it without an
// element or a dependency on the package root.
export {peaksFromWaveformData} from '../../core';

export type {
  AudioWaveformSource,
  AudioViewportSnapshot,
  AudioViewportUpdate,
  AudioViewportSubscriber,
  AudioViewportHandle,
  RenderedAudioVisualizer,
  ViewportAudioVisualizer,
  TimelineRenderOptions,
  WaveformRenderOptions,
  SpectrogramRenderOptions,
  SpectrogramData,
  PitchContourData,
  PitchRenderOptions,
  ViewPlayerBinding,
  PlayerLike,
} from '../core';

// Code-component contracts are exposed type-only so applications can define
// configuration and result boundaries without pulling stateful runtimes into
// the API entry.
export type {
  AudioTimelineOptions,
  AudioTimelineSnapshot,
  AudioTimelineHit,
  AudioTimelineGeometryUpdate,
  AudioTimelineSubscriber,
} from '../headless/timeline';
export type {
  WaveformViewModelOptions,
  WaveformColumn,
  WaveformChannelPeak,
} from '../headless/waveform';
export type {
  SpectrogramViewModelOptions,
  SpectrogramFrameView,
} from '../headless/spectrogram';
export type {
  AudioTimelineBinding,
  BindAudioTimelineOptions,
  PlayheadTarget,
} from '../headless/binding';
export type {
  AudioViewEditing, AudioViewEditingOptions, AudioViewEditingState,
} from '../headless/audio-editing';
export type {
  AudioSequenceWaveform, AudioSequenceWaveformOptions,
} from '../headless/sequence-waveform';

// Document editing is a View feature: stateless operations, range-processor
// recipes and Core contracts here; AudioClipEditor and loadAudioClipEditor in
// /view/headless. Rendering and WAV export live in Play.
export {applyAudioOperations} from '../core/edit-operations';
export {
  AUDIO_FADE_CURVES, audioFadeGain, audioRangeFadeOperations, audioRangeGainOperations, audioRangeSilenceOperations,
  audioFadeLength, audioSegmentFadeEnvelope, audioSegmentSpans, audioSplitOperations, decibelsToGain, editAudioEnvelope,
  gainToDecibels, nearestAudioZeroCrossing,
  type AudioFadeCurve, type AudioSegmentIdFactory, type AudioSegmentSpan,
} from '../core/clip-edits';
export {AUDIO_RANGE_PROCESSOR_KINDS, createAudioRangeProcessor, type AudioRangeProcessorKind} from './processor';
export * from '../../core/editing';
export * from '../../core/audio-position-map';
export * from '../../core/sequence';

// ---- Whether a player's position reads on a document (DEC-165), as Score's ----
export {audioDocumentPlaybackCompatible} from '../core/document-playback';

// ---- Stateless reductions of a clip or a frame (DEC-164) ----
// What the Headless view models, the live view and <audio-view> compute from,
// exposed as data functions as Score's view layouts are.
export {computeClipPeaks, peaksDuration} from '../core/peaks';
export {
  computePitchContour,
  fitPitchRange,
  type PitchContourOptions,
  type PitchRange,
} from '../core/pitch';
export {PITCH_CLARITY, frequencyColumn, pitchColumn, timeDomainColumn} from '../core/live-columns';
export {fitWaveformColumns} from '../core/peaks';
