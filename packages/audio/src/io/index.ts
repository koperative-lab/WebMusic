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

// ---- Load / format detection, limits and typed failures (`./load`) ----
export {
  loadClip,
  loadClipFromUrl,
  clipFromAudioBuffer,
  detectAudioFormat,
  formatFromExtension,
  DEFAULT_MAX_INPUT_BYTES,
  DEFAULT_MAX_DECODED_FRAMES,
  DEFAULT_MAX_DECODED_BYTES,
  DEFAULT_MAX_CHANNELS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  AudioDecodeLimitError,
  AudioInputLimitError,
  AudioLoadAbortError,
  AudioLoadTimeoutError,
  type AudioBufferLike,
  type AudioFetchOptions,
  type AudioResourceLimits,
  type ClipFromAudioBufferOptions,
  type LoadClipOptions,
  type LoadClipFromUrlOptions,
} from './load';

// ---- Decode and the WAV codec (`./formats`) ----
export * from './formats';
