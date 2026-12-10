// ============================================================================
// Offline render — `renderClipWithEffect` runs a clip through an Effect chain
// offline via an `OfflineAudioContext` (browser-only, guarded) and returns a
// fresh, effected clip — the bounce/print step. Writing a clip as bytes is
// I/O's (`clipToWav`, `clipToBlob` at `@webmusic/audio/io`).
// ============================================================================

import {createAudioClip, type AudioClip} from '../../core';
import {type Effect, insertEffect} from '../core/effect';

/**
 * Render `clip` through `effect` offline and return a new, effected clip. Needs
 * `OfflineAudioContext` (browser), so it is guarded — callers get a clear error
 * in Node. Tail seconds extend the render so reverb/delay tails aren't clipped.
 */
export async function renderClipWithEffect(
  clip: AudioClip,
  effect: Effect | undefined,
  options: {tailSeconds?: number} = {},
): Promise<AudioClip> {
  const channels = clip.channels();
  if (!channels) throw new Error('renderClipWithEffect: clip has no samples');

  const Ctor = (globalThis as {OfflineAudioContext?: typeof OfflineAudioContext}).OfflineAudioContext ??
    (globalThis as {webkitOfflineAudioContext?: typeof OfflineAudioContext}).webkitOfflineAudioContext;
  if (!Ctor) throw new Error('renderClipWithEffect requires OfflineAudioContext (browser only)');

  const tail = Math.max(0, options.tailSeconds ?? 0);
  const renderFrames = clip.length + Math.ceil(tail * clip.sampleRate);
  const context = new Ctor(clip.numberOfChannels, Math.max(1, renderFrames), clip.sampleRate);

  const buffer = clip.toAudioBuffer(context);
  const source = context.createBufferSource();
  source.buffer = buffer;
  insertEffect(context, source, context.destination, effect);
  source.start();

  const rendered = await context.startRendering();
  const out: Float32Array[] = [];
  for (let c = 0; c < rendered.numberOfChannels; c++) {
    out.push(Float32Array.from(rendered.getChannelData(c)));
  }
  return createAudioClip({
    sampleRate: rendered.sampleRate,
    channelData: out,
    metadata: clip.metadata,
    regions: clip.regions,
    ...(clip.beatGrid ? {beatGrid: clip.beatGrid} : {}),
  });
}
