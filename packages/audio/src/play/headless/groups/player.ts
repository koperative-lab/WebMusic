// @webmusic/audio/play/headless/player
//
// Play recordings: the player, the clip player, the playlist, their engines,
// and a region of a buffer.

export {
  AudioPlayer,
  createAudioPlayer,
  createAudioPlayerFromUrl,
  type AudioPlayerFromUrlOptions,
  type AudioPlayerOptions,
  type AudioPlayerPreparation,
  type AudioPlayerTransport,
  type AudioPlayerEvents,
  type AudioPlayerSourceDetail,
} from '../audio-player';
export {
  AudioClipPlayer,
  createAudioClipPlayer,
  type AudioClipPlayerOptions,
  type BeatSyncTarget,
  type AudioScratchSession,
  type AudioClipPlayerEvents,
  type PlayerTimeUpdate,
  type PlayerEngineKind,
  type PlaybackTimingCapabilities,
  type PlaybackSchedulingMode,
  type PlayerLike,
} from '../player';
export {BufferEngine, type PlaybackEngine, type BufferEngineOptions} from '../engines/buffer-engine';
export {
  MediaEngine,
  type MediaEngineOptions,
  type MediaPlaybackAdapter,
  type MediaPlaybackAdapterFactory,
} from '../engines/media-engine';
export {
  AudioPlaylist,
  createAudioPlaylist,
  type AudioPlaylistOptions,
  type AudioPlaylistEvents,
  type AudioPlaylistEntry,
  type AudioPlaylistEntryStatus,
} from '../playlist';
export {playBufferRegion, type BufferRegionPlay} from '../regions';
