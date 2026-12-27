// @webmusic/score/play/headless/instrument
//
// What sounds a note: `Sound`, the synths behind it, a Sound as a module of a
// graph, and the pitch of a voice.

export {PitchVoices, type PitchVoicesOptions} from '../pitch-voices';
export {
  Sound,
  RangeSampler,
  type SoundOptions,
  type Soundfont2Options,
  type SfzOptions,
  type FmOptions,
  type WavetableOptions,
  type NoiseOptions,
  type MidiOutOptions,
  type ProcessorSoundOptions,
  type SampleZone,
  type ToneInstrumentLike,
  type ToneInstrumentFactory,
  type ToneInstrumentKind,
  type ToneInstruments,
  type ToneSoundOptions,
  type BlockNote,
  type BlockSoundOptions,
  type BlockVoice,
} from '../sound';
export {
  createOscillatorSynth,
  createSoundfontSynth,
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
} from '../audio';
export {SpessaSynthSynth} from '../synth';
export {SOUND_MODULE_TYPE, SoundModule, soundModulePlugin, type SoundModuleOptions} from '../sound-module';
