// ============================================================================
// @webmusic/score/play/headless — code-only playback components and actions. This
// entry owns no UI: it does not create or mutate DOM, define Custom Elements,
// or install styles. Browser input binding lives in `@webmusic/score/play/drivers`.
//
// Pair with:
//   @webmusic/score/play/api      — public data/configuration facade
//   @webmusic/score/play/element  — styled Components built on these engines
// ============================================================================

// ---- Score Player (THE playback engine: scheduling + transport surface) ----
export type {PlaybackListenerError, PlaybackOperationError} from './playback-events';

export {SCORE_NOTE_INPUT, NoteInputController, type NoteInputControllerOptions} from './note-input';
export {MidiNoteSource, MidiNoteSink, recordNoteOutput, type MidiNoteSourceOptions, type MidiNoteSinkOptions} from './note-modules';
export {MidiControlSource, type MidiControlSourceOptions} from './control-source';
export {MIDI_CLOCK_PPQ, MidiClockSink, MidiClockSource, MidiMessageSink, midiBytes, sendSysex, type MidiClockSinkOptions, type MidiClockSourceOptions, type MidiClockTransport} from './midi-clock';
export type {NoteInputOccurrence, NoteInputTarget} from '../core/note-input-model';

export {
  ParamLfoController, getParamLfoController,
  ParameterMacroController, getParameterMacroController,
  type ParamLfoConfig, type ParamLfoState,
  type ParameterMacroTarget, type ParameterMacroConfig, type ParameterMacroState,
} from './param-controls';

export {
  ScorePlayer,
  createScorePlayer,
  createScorePlayerFromUrl,
  playScore,
  playScoreFromUrl,
  type ScorePlayerOptions,
  type ScoreSessionRequests,
  type ScorePlayerEvents,
  type ScoreScheduledNote,
  type PlayerOptions,
  type PlayerEvents,
  type PlayerTimeUpdate,
} from './audio';

// ---- Sound: uniform timbre wrapper (samples / sfz / sf2 / synth / custom) ----
export {
  Sound,
  RangeSampler,
  chooseZone,
  playbackRateFor,
  type SoundOptions,
  type Soundfont2Options,
  type SfzOptions,
  type FmOptions,
  type WavetableOptions,
  type NoiseOptions,
  type MidiOutOptions,
  type ProcessorSoundOptions,
  type MidiOutputLike,
  type SampleZone,
  type ToneInstrumentLike,
} from './sound';

// ---- Live input drivers for the pull engine (clock + Web MIDI) ----
export {
  Metronome,
  bindMidiInput,
  type ClockOptions,
  type MidiInputOptions,
  type MidiInputLike,
} from './inputs';

// ---- Synths, reverb, and the synth contract ----
export {
  createOscillatorSynth,
  createSoundfontSynth,
  createReverbNode,
  OscillatorSynth,
  SoundfontSynth,
  type HeadlessSynth,
  type ScoreSchedulingCapabilities,
  type PreloadableHeadlessSynth,
  type SynthBackend,
  type SynthOwnership,
  type SynthRouteCleanup,
  type OscillatorSynthOptions,
  type SoundfontSynthOptions,
  type SoundfontSample,
  type ReverbOptions,
} from './audio';

// ---- `SpessaSynthSynth` adopts an *existing* spessasynth instance
// (`Sound.soundfont2` builds one from a source). ----
export {SpessaSynthSynth} from './synth';


// ---- Transport controllers driven by external input ----
export {
  PlayerController,
  type ControllerEvent,
  type ControllerEvents,
  type PlayerTransportState,
} from './controller';

// ---- Borrowed Rack transport state and clock ----
export {
  RackTransportController,
  createRackTransportController,
  type RackTransportEvents,
  type RackTransportOptions,
  type RackTransportState,
} from './rack-transport';

// ---- DOM-free tap tempo / conducted-play controller ----
export {
  TempoController,
  appendTap,
  tapBpm,
  TAP_RESET_GAP,
  TAP_WINDOW,
  type AdvanceTarget,
  type TempoConductMode,
  type TempoControllerConfig,
  type TempoControllerOptions,
  type TempoControllerState,
  type TempoMode,
  type TempoPressResult,
} from './tempo';

// ---- DOM-free low-frequency modulation controller ----
export {
  LfoController,
  createLfoController,
  lfoWave,
  LFO_SHAPES,
  type LfoCancelFrame,
  type LfoControllerConfig,
  type LfoControllerOptions,
  type LfoControllerState,
  type LfoFrameCallback,
  type LfoRequestFrame,
  type LfoShape,
  type LfoTarget,
} from './lfo';

// ---- Graphic equalizer graph and response controller ----
export {
  EqController,
  createEqController,
  eqFrequencyToX,
  eqGainToY,
  eqXToFrequency,
  eqYToGain,
  DEFAULT_EQ_BANDS,
  EQ_MAX_FREQUENCY,
  EQ_MAX_GAIN,
  EQ_MIN_FREQUENCY,
  EQ_RESPONSE_SAMPLES,
  type EqBand,
  type EqControllerOptions,
  type EqControllerState,
  type EqResponsePoint,
} from './eq';

export {
  LevelMeterController,
  createLevelMeterController,
  type LevelMeterControllerOptions,
  type LevelMeterFrame,
} from './meter';

// ---- Rack (compose single-instrument players into a synchronised group) ----
export {
  Rack,
  createRack,
  type RackOptions,
  type RackAddOptions,
  type RackMember,
  type RackMemberMode,
  type RackEvents,
} from './rack';

// ---- Effects (post-processing chain) ----
export {
  Effect,
  insertEffect,
  resolveEffect,
  type EffectNode,
  type DelayOptions,
  type FilterOptions,
  type DistortionOptions,
  type CompressorOptions,
  type LimiterOptions,
  type AnalyserOptions,
  type BitcrusherOptions,
  type TremoloOptions,
  type ChorusOptions,
} from './effects';

// ---- Interactive (event-driven, signal-input) player ----
export {
  InteractivePlayer,
  createInteractivePlayer,
  type InteractivePlayerOptions,
  type InteractivePlayerEvents,
  type BeatNote,
  type NoteInput,
  type VoiceResolver,
  type SourceRoute,
  type AddSourceOptions,
  type AddVoiceOptions,
  type AdvanceOptions,
} from './interactive-player';

// ---- DOM-free score recording take/session model ----
export {
  ScoreRecorderSession,
  recordedNotesToScore,
  recorderNow,
  SCORE_RECORDER_VOICE,
  type ScoreRecorderNotationOptions,
  type ScoreRecorderRecordedDetail,
} from './recorder';

// ---- Reusable Web Audio resource owner for composed synth panels ----
export {
  SynthPanelAudioGraph,
  type SynthPanelAudioOptions,
  type SynthPanelSection,
} from './synth-panel-audio';

// ---- Modular composition over the same native engines and audio buses ----
export {ScorePlayerModule, type ScorePlayerModuleOptions} from './score-module';
export {ScoreRackModule, type ScoreRackModuleChannel} from './score-rack-module';

// ---- Offline code-only rendering / encoding actions -----------------------
export {
  renderScoreToBuffer,
  renderScoreToWav,
  bufferToWav,
  type RenderOptions,
} from './render';
import type {PlayerLikeKernelContract} from './playerlike-contract';

// Keep the compile-time kernel contract reachable without emitting a bare
// runtime import into otherwise side-effect-free bundles.
type _PlayerLikeKernelContractAnchor = PlayerLikeKernelContract;
export {
  MIDI_MODULE_TYPES, MidiAccessSource, createMidiPlugins,
  type MidiAccessLike, type MidiDeviceInfo, type MidiDeviceInput, type MidiDeviceOutput, type MidiPortLike,
} from './midi-plugins';
export {SOUND_MODULE_TYPE, SoundModule, soundModulePlugin, type SoundModuleOptions} from './sound-module';
export {playScoreRegion, type ScoreRegionPlay} from './regions';
