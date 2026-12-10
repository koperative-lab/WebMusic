// Internal reusable implementation for @webmusic/score/play. Public consumers use
// the API or headless entries; element code also shares the models here.
export {
  DEFAULT_SFZ_PARSE_LIMITS,
  parseSfz,
  parseSfzKey,
  resolveSfzZones,
  type SfzParseOptions,
  type SfzRegion,
  type SampleZone,
} from './sfz';
export {
  notesToScore,
  recordedNotesToScore,
  recorderNow,
  SCORE_RECORDER_VOICE,
  type RecordedNote,
  type RecordToScoreOptions,
  type ScoreRecorderNotationOptions,
} from './record';
export {appendTap, tapTempo, TAP_RESET_GAP, TAP_WINDOW} from './tempo';
export {LFO_SHAPES, lfoWave, type LfoShape} from './lfo';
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
} from './eq';
export {MIDI_CLOCK_PPQ, midiBytes, sendSysex, type MidiOutputLike} from './midi-bytes';
export {chooseZone, playbackRateFor} from './sample-zones';
export {formatTime} from './format';
export {pianoKeys, type PianoKey} from './piano-keys';
