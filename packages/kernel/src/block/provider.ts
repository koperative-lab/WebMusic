import type {ControlEnvelopeOptions} from '../module/control';
import type {Effect} from '../effect-chain';
import {
  chorusEffect, delayEffect, distortionEffect, reverbEffect,
  type ChorusEffectOptions, type DelayEffectOptions, type DistortionEffectOptions, type ReverbEffectOptions,
} from '../effect-recipes';
import type {AudioBlock} from './block';
import {CrossFade, Gain, Panner, type CrossFadeBlock, type CrossFadeOptions, type GainBlock, type GainOptions, type PannerBlock, type PannerOptions} from './channel';
import {Compressor, Limiter, NoiseGate, type CompressorBlock, type CompressorOptions, type LimiterBlock, type LimiterOptions, type NoiseGateOptions} from './dynamics';
import {AmplitudeEnvelope, type EnvelopeBlock} from './envelope';
import {DelayLine, Filter, type DelayBlock, type DelayLineOptions, type FilterBlock, type FilterOptions} from './filter';
import {
  AbsSignal, AddSignal, CompareSignal, ConstantSignal, MultiplySignal, PowerSignal, ScaleSignal,
  type AbsSignalOptions, type AddSignalOptions, type CompareSignalOptions, type ConstantSignalOptions, type MultiplySignalOptions,
  type PowerSignalOptions, type ScaleSignalOptions,
} from './signal';
import {Noise, Oscillator, type NoiseOptions, type OscillatorBlock, type OscillatorOptions, type SourceBlock} from './source';
import type {ParamHandle} from '../module/parameter';

/** Four effects a provider makes as insert recipes, with one set of options and parameters. */
export interface EffectProvider {
  delay(options?: DelayEffectOptions): Effect;
  reverb(options?: ReverbEffectOptions): Effect;
  chorus(options?: ChorusEffectOptions): Effect;
  distortion(options?: DistortionEffectOptions): Effect;
}

/**
 * Who makes the blocks of a sound: `nativeBlocks` from the browser's own
 * nodes, `toneBlocks(Tone)` from Tone.js, or an object of your own. Each
 * function takes the same options from every provider and gives a block with
 * the same parameters, so code written against a provider does not change with
 * it. The blocks of two providers connect to each other.
 */
export interface BlockProvider {
  /** `native`, `tone`, or a name of your own. */
  readonly name: string;
  oscillator(context: BaseAudioContext, options?: OscillatorOptions): OscillatorBlock;
  noise(context: BaseAudioContext, options?: NoiseOptions): SourceBlock;
  constant(context: BaseAudioContext, options?: ConstantSignalOptions): AudioBlock & {readonly value: ParamHandle};
  add(context: BaseAudioContext, options?: AddSignalOptions): AudioBlock & {readonly value: ParamHandle};
  multiply(context: BaseAudioContext, options?: MultiplySignalOptions): AudioBlock & {readonly factor: ParamHandle};
  scale(context: BaseAudioContext, options?: ScaleSignalOptions): AudioBlock;
  abs(context: BaseAudioContext, options?: AbsSignalOptions): AudioBlock;
  power(context: BaseAudioContext, options?: PowerSignalOptions): AudioBlock;
  compare(context: BaseAudioContext, options?: CompareSignalOptions): AudioBlock & {readonly threshold: ParamHandle};
  filter(context: BaseAudioContext, options?: FilterOptions): FilterBlock;
  delay(context: BaseAudioContext, options?: DelayLineOptions): DelayBlock;
  envelope(context: BaseAudioContext, options?: ControlEnvelopeOptions): EnvelopeBlock;
  gain(context: BaseAudioContext, options?: GainOptions): GainBlock;
  panner(context: BaseAudioContext, options?: PannerOptions): PannerBlock;
  crossFade(context: BaseAudioContext, options?: CrossFadeOptions): CrossFadeBlock;
  compressor(context: BaseAudioContext, options?: CompressorOptions): CompressorBlock;
  limiter(context: BaseAudioContext, options?: LimiterOptions): LimiterBlock;
  gate(context: BaseAudioContext, options?: NoiseGateOptions): AudioBlock;
  readonly effects: EffectProvider;
}

/** The browser's own nodes, with nothing to install. */
export const nativeBlocks: BlockProvider = Object.freeze({
  name: 'native',
  oscillator: (context, options) => new Oscillator(context, options),
  noise: (context, options) => new Noise(context, options),
  constant: (context, options) => new ConstantSignal(context, options),
  add: (context, options) => new AddSignal(context, options),
  multiply: (context, options) => new MultiplySignal(context, options),
  scale: (context, options) => new ScaleSignal(context, options),
  abs: (context, options) => new AbsSignal(context, options),
  power: (context, options) => new PowerSignal(context, options),
  compare: (context, options) => new CompareSignal(context, options),
  filter: (context, options) => new Filter(context, options),
  delay: (context, options) => new DelayLine(context, options),
  envelope: (context, options) => new AmplitudeEnvelope(context, options),
  gain: (context, options) => new Gain(context, options),
  panner: (context, options) => new Panner(context, options),
  crossFade: (context, options) => new CrossFade(context, options),
  compressor: (context, options) => new Compressor(context, options),
  limiter: (context, options) => new Limiter(context, options),
  gate: (context, options) => new NoiseGate(context, options),
  effects: Object.freeze({delay: delayEffect, reverb: reverbEffect, chorus: chorusEffect, distortion: distortionEffect}),
} satisfies BlockProvider);
