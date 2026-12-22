// The custom elements the packages' official components are (DEC-081): the
// one place the component runtime reaches the families' Element entries
// (DEC-174). A manifest names its Element by tag and stays plain data; this
// registers the Element a tag names, at that tag.

import {defineAudioLevelAnalyzerElement, defineAudioMeterElement, defineAudioOscilloscopeElement, defineAudioSpectrumAnalyzerElement,
  defineAudioTransientAnalyzerElement} from '@webmusic/audio/analyze/element';
import {defineAudioEffectElement, defineAudioMicrophoneElement, defineAudioMixerElement, defineAudioPanelElement, defineAudioPlayerElement,
  defineAudioPlaylistElement, defineAudioRecorderElement} from '@webmusic/audio/play/element';
import {defineAudioClipElement, defineAudioLiveElement, defineAudioViewElement} from '@webmusic/audio/view/element';
import {defineChordAnalysisElement, defineIntervalAnalysisElement, defineRhythmAnalysisElement,
  defineScaleAnalysisElement} from '@webmusic/score/analyze/element';
import {defineNoteInputElement, defineRackControlElement, defineRackPartElement, defineScoreEffectElement, defineScoreMetronomeElement,
  defineScorePlayerElement, defineScoreRecorderElement, defineSynthPanelElement} from '@webmusic/score/play/element';
import {definePitchViewElement, defineScoreGridViewElement, defineScoreLiveElement, defineScoreViewElement,
  defineSheetViewElement} from '@webmusic/score/view/element';
import {defineArrangementViewElement} from './arrangement-view';
import {OFFICIAL_COMPONENTS} from './manifest';

/** Each official component's Element, by the tag its manifest names. */
const ELEMENTS: Readonly<Record<string, () => void>> = Object.freeze({
  'score-player': () => defineScorePlayerElement(),
  'score-rack-control': () => defineRackControlElement(),
  'score-rack-part': () => defineRackPartElement(),
  'score-note-input': () => defineNoteInputElement(),
  'score-synth-panel': () => defineSynthPanelElement(),
  'score-recorder': () => defineScoreRecorderElement(),
  'score-effect': () => defineScoreEffectElement(),
  'score-metronome': () => defineScoreMetronomeElement(),
  'score-view': () => defineScoreViewElement(),
  'score-grid': () => defineScoreGridViewElement(),
  'score-pitch': () => definePitchViewElement(),
  'score-live': () => defineScoreLiveElement(),
  'score-sheet': () => defineSheetViewElement(),
  'score-chord': () => defineChordAnalysisElement(),
  'score-interval': () => defineIntervalAnalysisElement(),
  'score-scale': () => defineScaleAnalysisElement(),
  'score-rhythm': () => defineRhythmAnalysisElement(),
  'audio-player': () => defineAudioPlayerElement(),
  'audio-playlist': () => defineAudioPlaylistElement(),
  'audio-mixer': () => defineAudioMixerElement(),
  'audio-recorder': () => defineAudioRecorderElement(),
  'audio-effect': () => defineAudioEffectElement(),
  'audio-microphone': () => defineAudioMicrophoneElement(),
  'audio-panel': () => defineAudioPanelElement(),
  'audio-view': () => defineAudioViewElement(),
  'audio-live': () => defineAudioLiveElement(),
  'audio-clip': () => defineAudioClipElement(),
  'audio-level': () => defineAudioLevelAnalyzerElement(),
  'audio-meter': () => defineAudioMeterElement(),
  'audio-oscilloscope': () => defineAudioOscilloscopeElement(),
  'audio-spectrum': () => defineAudioSpectrumAnalyzerElement(),
  'audio-transient': () => defineAudioTransientAnalyzerElement(),
  // The arrangement is the Bridge's own Element (DEC-145).
  'arrangement-view': () => defineArrangementViewElement(),
});

/** The tags whose Element this registers: every official component's, and the containers they sit in. */
export const OFFICIAL_ELEMENT_TAGS: readonly string[] = Object.freeze(Object.keys(ELEMENTS));

/**
 * Register the Element a manifest, or the container it sits in, names by its
 * tag; safe to call again. A tag that names no package Element throws.
 */
export function defineManifestElement(manifest: {readonly tag: string}): void {
  const define = ELEMENTS[manifest.tag];
  if (!define) throw new TypeError(`<${manifest.tag}> is not an Element of the packages' official components.`);
  define();
}

/** Register the Element of every official component; safe to call again. */
export function defineComponentElements(): void {
  for (const manifest of OFFICIAL_COMPONENTS) {
    defineManifestElement(manifest);
    if (manifest.container) defineManifestElement(manifest.container);
  }
}
