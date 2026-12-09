// ============================================================================
// @webmusic/audio/io — audio I/O (DEC-164): reading audio into an AudioClip
// and writing one back as bytes, as `@webmusic/score/io` reads and writes
// scores. Stateless functions only; every capability that loads audio — Play,
// View, Analyze — loads it here.
//
// The decode worker is opt-in and stateful: its client lives at
// `@webmusic/audio/io/worker-client`, its message shapes at
// `@webmusic/audio/io/worker-protocol` and its self-registering runtime at
// `@webmusic/audio/io/worker`.
// ============================================================================

// ---- Load / format detection ----
export {
  loadClip,
  loadClipFromUrl,
  detectAudioFormat,
  formatFromExtension,
  type LoadClipOptions,
  type LoadClipFromUrlOptions,
} from './load';
export {
  DEFAULT_MAX_INPUT_BYTES,
  DEFAULT_MAX_DECODED_FRAMES,
  DEFAULT_MAX_DECODED_BYTES,
  DEFAULT_MAX_CHANNELS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  type AudioResourceLimits,
  type AudioFetchOptions,
} from './resource-limits';

// ---- Decode ----
export {decodeAudio, decodeAudioChunked, type DecodedAudio, type DecodeOptions} from './decode';

// ---- WAV (pure-JS, the testable byte-level core) ----
export {parseWav, serializeWav, type DecodedWav, type WavBitDepth} from './wav';
export {clipToWav, clipToBlob, type ClipToWavOptions} from './export';
