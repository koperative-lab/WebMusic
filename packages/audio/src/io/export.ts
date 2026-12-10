// ============================================================================
// Export — turn an AudioClip back into bytes. `clipToWav` reuses the pure-JS
// serializer (works in Node / workers); `clipToBlob` wraps it for download.
// ============================================================================

import type {AudioClip} from '../core';
import {serializeWav, type WavBitDepth} from './wav';

export interface ClipToWavOptions {
  bitDepth?: WavBitDepth;
  /** Emit 32-bit IEEE float (requires bitDepth 32). */
  float?: boolean;
}

/** Serialize a decoded clip to a WAV ArrayBuffer. Throws for a streaming clip. */
export function clipToWav(clip: AudioClip, options: ClipToWavOptions = {}): ArrayBuffer {
  const channels = clip.channels();
  if (!channels) throw new Error('clipToWav: clip has no samples (streaming clip cannot be serialized)');
  return serializeWav(channels, clip.sampleRate, options.bitDepth ?? 16, {float: options.float ?? false});
}

/** Serialize a clip to a `Blob` for download / object-URL playback. */
export function clipToBlob(clip: AudioClip, options: ClipToWavOptions = {}): Blob {
  const wav = clipToWav(clip, options);
  return new Blob([wav], {type: 'audio/wav'});
}

