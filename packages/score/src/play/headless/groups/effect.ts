// @webmusic/score/play/headless/effect
//
// What changes the sound after the instrument: the effect recipes, the reverb,
// the equalizer, and the chain a synth panel owns.

export {createReverbNode, type ReverbOptions} from '../audio';
export {
  EqController,
  createEqController,
  type EqBand,
  type EqControllerOptions,
  type EqControllerState,
  type EqResponsePoint,
} from '../eq';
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
} from '../effects';
export {SynthPanelAudioGraph, type SynthPanelAudioOptions, type SynthPanelSection} from '../synth-panel-audio';
