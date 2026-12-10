import type {ReverbOptions} from '../audio-contracts';

import type {
  BitcrusherEffectOptions,
  ChorusEffectOptions,
  CompressorEffectOptions,
  DelayEffectOptions,
  DistortionEffectOptions,
  EffectNodes,
  FilterEffectOptions,
  LimiterEffectOptions,
  TremoloEffectOptions,
} from '@webmusic/kernel/effect';

/** A built effect sub-graph: signal enters `input`, leaves `output`.
 * Alias of the kernel contract's node bundle (structurally identical); the
 * historical score-family name is preserved for the public API. */
export type EffectNode = EffectNodes;

export type EffectFactory = (context: AudioContext) => EffectNode;

export interface EffectRecipe {
  build(context: BaseAudioContext): EffectNode;
}

/** The options of the insert effects, which are Kernel's recipes (DEC-158), under their Score names. */
export type DelayOptions = DelayEffectOptions;
export type FilterOptions = FilterEffectOptions;
export type DistortionOptions = DistortionEffectOptions;
export type CompressorOptions = CompressorEffectOptions;
export type LimiterOptions = LimiterEffectOptions;
export type BitcrusherOptions = BitcrusherEffectOptions;
export type TremoloOptions = TremoloEffectOptions;
export type ChorusOptions = ChorusEffectOptions;

export interface AnalyserOptions {
  fftSize?: number;
  smoothing?: number;
  /** Receives the live AnalyserNode for frequency or waveform reads. */
  onReady?: (node: AnalyserNode) => void;
}

export type {ReverbOptions};
