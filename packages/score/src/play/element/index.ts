// ============================================================================
// @webmusic/score/play/element — Components: every custom element @webmusic/score/play
// ships, as ONE flat set. Imported via `@webmusic/score/play/element`, kept separate
// from the package's main entry so the data API tree-shakes free of any DOM /
// custom-element code for code-only consumers.
//
// Elements cover the capability, one per job:
//   <score-player>         play a Score back
//   <score-rack-control>   mix the members of a shared Rack
//   <score-rack-part>      declare one member of the desk it sits in
//   <score-note-input>     play notes by hand (piano / grid / chords / QWERTY)
//   <score-recorder>       capture a performance into a Score
//   <score-synth-panel>    shape the sound (sections sound / effects / …)
//
// `defineAllElements()` registers every element below; the drop-in
// `@webmusic/score/play/auto` entry just calls it for you.
// ============================================================================

export type {ParameterMacroTarget, ParameterMacroConfig, ParameterMacroState} from '../headless/param-controls';

export {
  ScoreRecorderElement,
  defineScoreRecorderElement,
  type ScoreRecorderErrorDetail,
  type ScoreRecorderRecordedDetail,
} from "./score-recorder";


export {
  NoteInputElement,
  defineNoteInputElement,
  qwertyMidi,
  qwertyOffsetIsBlack,
  gridCellMidi,
  gridPadIndex,
  gridPadMidi,
  gridRefToCoords,
  gridRefToIndex,
  gridIndexToRef,
  parseGridMap,
  GRID_ROW_LETTERS,
  DEFAULT_TR808_GRID_MAP,
  gridQwertyCellMidi,
  gridKeyboardMidi,
  DEFAULT_CHORDS,
  QWERTY_KEY_MAP,
  QWERTY_GRID_KEYS,
  QWERTY_GRID_ROWS,
  QWERTY_GRID_COLS,
  type NoteInputLayout,
  type NoteInputDetail,
  type NoteInputChord,
  type NoteInputPad,
} from "./score-note-input";


export {
  SynthPanelElement,
  defineSynthPanelElement,
  parseSections,
  lfoWave,
  type SynthPanelSection,
  type SoundParam,
  type Envelope,
  type EnvelopeRanges,
  type EqBand,
  type LfoShape,
  type LfoTarget,
  type MacroTarget,
  type SynthMacro,
  type MacroDetail,
  type SynthPanelEnvelopeErrorDetail,
  type SynthPanelLfoConfig,
  type SynthPanelLfoEventDetail,
  type SynthPanelChainDetail,
  type SynthPanelLfoErrorDetail,
  type SynthPanelLfoState,
} from "./score-synth-panel";




// Players & transports
export {
  ScorePlayerElement,
  defineScorePlayerElement,
  type ScorePlayerPlaybackSnapshot,
  type ScorePlayerNoteEventDetail,
  type ScorePlayerTimeUpdateEventDetail,
} from "./score-player";
export {
  RackControlElement,
  defineRackControlElement,
  type RackControlErrorDetail,
} from "./score-rack-control";
export {
  RACK_PART_SOUNDS,
  RackPartElement,
  defineRackPartElement,
  type RackPartErrorDetail,
} from "./score-rack-part";
export {SCORE_EFFECT_TYPES, ScoreEffectElement, defineScoreEffectElement, type ScoreEffectType} from './score-effect';
export {ScoreMetronomeElement, defineScoreMetronomeElement, type ScoreMetronomeBeatDetail, type ScoreMetronomeEventMap} from './score-metronome';

// Note input — `<score-note-input layout="…">` covers every discrete-note layout.

// ---- Imperative widget mounters (build a player UI without a custom element) ----
export {
  mountControllerPlayer,
  mountPresetPlayer,
  mountRackPlayer,
  type ControllerPlayerOptions,
  type PresetPlayerHandle,
  type PresetPlayerOptions,
  type RackPlayerOptions,
} from "./internal/preset-player";
export { createPlayerIcon } from "./internal/player-icon";

// ---- Pure helpers shared with custom UIs ----
export { pianoKeys, type PianoKey } from "../core/piano-keys";
export { formatTime } from "./internal/transport-format";

// ---- Registration ----
import { defineScoreRecorderElement } from "./score-recorder";
import { defineNoteInputElement } from "./score-note-input";
import { defineSynthPanelElement } from "./score-synth-panel";
import {
  defineScorePlayerElement,
} from "./score-player";
import { defineRackControlElement } from "./score-rack-control";
import { defineRackPartElement } from "./score-rack-part";
import {defineScoreEffectElement} from './score-effect';
import {defineScoreMetronomeElement} from './score-metronome';

/**
 * Register every `@webmusic/score/play` custom element at its default tag — the
 * one-call path behind the drop-in `@webmusic/score/play/auto` bundle. Call it once in
 * the browser, or import `@webmusic/score/play/auto` to have it called for you.
 * Idempotent: each `define*` skips a tag that is already defined.
 */
export function defineAllElements(): void {
  defineScoreRecorderElement();
  defineNoteInputElement();
  defineSynthPanelElement();
  defineScorePlayerElement();
  defineRackControlElement();
  defineRackPartElement();
  defineScoreEffectElement();
  defineScoreMetronomeElement();
}
