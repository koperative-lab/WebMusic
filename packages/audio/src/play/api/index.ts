// ============================================================================
// @webmusic/audio/play/api — the stateless programming API of playback:
// offline render and transport helpers. Pure data in / data out — no DOM, no
// audio-engine state. Reading and writing audio is `@webmusic/audio/io`'s
// (DEC-172).
//
// The stateful and visual layers live in the companion subpaths:
//   @webmusic/audio/play/headless   — runtime objects (players, mixer, recorder,
//                               engines, effect factories)
//   @webmusic/audio/play/element    — styled Components
// ============================================================================

// ---- Effect contract types (the factories live at `@webmusic/audio/play/headless`) ----
export type {Effect, EffectNodes} from '../core/effect';

// ---- Headless class configuration/result contracts (type-only) ----
// Runtime constructors and factories remain exclusive to `/headless`.
export type {AdditiveVoiceOptions, StringVoiceOptions} from '../headless/voices';
export type {
  AudioPlayerOptions,
  AudioPlayerEvents,
  AudioPlayerSourceDetail,
  AudioPlayerTransport,
} from '../headless/audio-player';
export type {
  AudioClipPlayerOptions,
  BeatSyncTarget,
  AudioScratchSession,
  AudioClipPlayerEvents,
  PlayerTimeUpdate,
  PlayerEngineKind,
  PlaybackTimingCapabilities,
  PlaybackSchedulingMode,
  PlayerLike,
} from '../headless/player';
export type {
  AudioMixerOptions,
  AudioMixerEvents,
  AudioMixerSnapshot,
  AudioMixerMemberSnapshot,
  MixerMemberInit,
} from '../headless/mixer';
export type {
  AudioRecorderOptions,
  AudioRecorderEvents,
} from '../headless/recorder';
export type {
  PlaybackEngine,
  BufferEngineOptions,
} from '../headless/engines/buffer-engine';
export type {
  MediaEngineOptions,
  MediaPlaybackAdapter,
  MediaPlaybackAdapterFactory,
} from '../headless/engines/media-engine';
export type {
  GainOptions,
  FilterOptions,
  DelayOptions,
  CompressorOptions,
} from '../headless/effects';

// ---- Offline render ----
export {renderClipWithEffect} from './export';

// ---- Pure transport helpers (shared with custom UIs) ----
export {formatTime, parseLoopAttr} from '../core/format';

export {renderAudioSequence, exportAudioSequenceWav, renderAudioDocument, type AudioSequenceRenderOptions,
  type AudioSequenceWavOptions, type RenderedAudioSequence, type AudioDocumentHolder} from './render-sequence';

export {timeStretch, type TimeStretchOptions} from './time-stretch';
export type {TimeStretchAlgorithm, TimeStretchPoint} from '../core/time-stretch';
export {pitchShift, type PitchShiftOptions} from './pitch-shift';
