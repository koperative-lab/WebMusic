// @webmusic/score/play/api — public configuration and stateless data facade.
// Executable playback components/actions live in `@webmusic/score/play/headless`.
export {
  DEFAULT_SFZ_PARSE_LIMITS,
  parseSfz,
  parseSfzKey,
  resolveSfzZones,
  type SfzParseOptions,
  type SfzRegion,
  type SampleZone,
  notesToScore,
  type RecordedNote,
  type RecordToScoreOptions,
} from '../core';

// Stateless functions are the API's, even where a Headless class computes
// with them (DEC-172, DEC-173): tap tempo, LFO waves, the equalizer's scales,
// MIDI bytes, sample-zone choice, recording to a Score and transport text.
export {appendTap, tapTempo, TAP_RESET_GAP, TAP_WINDOW} from '../core';
export {LFO_SHAPES, lfoWave, type LfoShape} from '../core';
export {
  DEFAULT_EQ_BANDS,
  EQ_MAX_FREQUENCY,
  EQ_MAX_GAIN,
  EQ_MIN_FREQUENCY,
  EQ_RESPONSE_SAMPLES,
  eqFrequencyToX,
  eqGainToY,
  eqXToFrequency,
  eqYToGain,
  type EqBand,
  type EqResponsePoint,
} from '../core';
export {MIDI_CLOCK_PPQ, midiBytes, sendSysex, type MidiOutputLike} from '../core';
export {
  pitchRatio, centsToHz, hzToCents, createTuning, compileRatioSequence,
  type PitchRatio, type TuningOptions, type PitchTuning, type GlideCurve,
  type RatioSequenceOptions, type RatioSequence,
} from '../core/tuning';
export {chooseZone, playbackRateFor} from '../core';
export {
  recordedNotesToScore,
  recorderNow,
  SCORE_RECORDER_VOICE,
  type ScoreRecorderNotationOptions,
} from '../core';
export {formatTime, pianoKeys, type PianoKey} from '../core';
export {
  renderScoreToBuffer,
  renderScoreToWav,
  bufferToWav,
  type RenderOptions,
} from '../headless/render';
export type {
  HeadlessSynth,
  OscillatorSynthOptions,
  PlayerEvents,
  PlayerOptions,
  PlayerTimeUpdate,
  ReverbOptions,
  ScorePlayerEvents,
  ScorePlayerOptions,
  SoundfontSynthOptions,
  SynthBackend,
  SynthOwnership,
} from '../headless/audio-contracts';
export type {
  InteractivePlayerEvents,
  InteractivePlayerOptions,
  AddSourceOptions,
  AddVoiceOptions,
  AdvanceOptions,
} from '../headless/interactive/contracts';
export type {RackAddOptions, RackEvents, RackOptions} from '../headless/rack/contracts';

// Stateless note-surface mappings shared by Elements and custom renderers.
export {
  DEFAULT_CHORDS,
  DEFAULT_TR808_GRID_MAP,
  GRID_ROW_LETTERS,
  gridCellMidi,
  gridIndexToRef,
  gridKeyboardMidi,
  gridPadIndex,
  gridPadMidi,
  gridQwertyCellMidi,
  gridRefToCoords,
  gridRefToIndex,
  normalizeNoteInputLayout,
  parseGridMap,
  qwertyLabelMap,
  qwertyMidi,
  qwertyOffsetIsBlack,
  QWERTY_GRID_COLS,
  QWERTY_GRID_KEYS,
  QWERTY_GRID_ROWS,
  QWERTY_KEY_LABEL,
  QWERTY_KEY_MAP,
  QWERTY_SPAN,
  type NoteInputChord,
  type NoteInputDetail,
  type NoteInputLayout,
  type NoteInputPad,
} from '../core/note-input-model';
