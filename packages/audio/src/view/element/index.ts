// Styled Component entry — imported via `@webmusic/audio/view/element`.
// Kept separate from the package's main entry so the renderer/binding API tree-shakes free of
// any custom-element / DOM registration code for code-only consumers.
//
// Side-effect free: nothing registers until `defineAudioViewElement()` (or the
// aggregate `defineAllAudioElements()`) runs.
//
// Three elements, one job each (DEC-161):
//   <audio-view>   a recording along its time axis: waveform / spectrogram / pitch
//   <audio-live>   a live signal scrolling past: waveform / spectrogram / pitch
//   <audio-clip>   the waveform editor over a borrowed AudioClipEditor
// <audio-meter> is Analyze's (DEC-159); this entry keeps its names.

export {
  AudioViewElement,
  defineAudioViewElement,
  type AudioViewOptions,
  type AudioViewType,
  type AudioViewDragMode,
} from './audio-view';
export {
  AudioLiveElement,
  defineAudioLiveElement,
  type AudioLiveType,
} from './audio-live';

export {
  AudioClipElement,
  AUDIO_CLIP_FEATURES,
  defineAudioClipElement,
  type AudioClipFeature,
  type AudioClipSettings,
  type AudioClipSettingsChangeDetail,
  type AudioClipSnap,
  type AudioClipTool,
} from './audio-clip';
export {AudioMeterElement, defineAudioMeterElement} from './audio-meter';
export type {AudioMeterPlayer} from './audio-meter';

import {defineAudioMeterElement} from './audio-meter';
import {defineAudioViewElement} from './audio-view';
import {defineAudioLiveElement} from './audio-live';
import {defineAudioClipElement} from './audio-clip';

/**
 * Register every `@webmusic/audio/view` custom element at its default tag — the
 * one-call path behind the drop-in `@webmusic/audio/view/auto` bundle. Call it once
 * in the browser, or import `@webmusic/audio/view/auto` to have it called for you.
 * Idempotent: each `define*` skips a tag that is already defined.
 */
export function defineAllAudioElements(): void {
  defineAudioMeterElement();
  defineAudioViewElement();
  defineAudioLiveElement();
  defineAudioClipElement();
}
