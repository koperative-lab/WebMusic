import {EnvelopeFollower} from '../module/control';
import type {ParamHandle} from '../module/parameter';
import {Block, blockParameter, option, runAll, wire, type AudioBlock} from './block';
import {CompareSignal, SmoothSignal} from './signal';

/** A compressor: a block that turns down what is louder than its threshold. */
export interface CompressorBlock extends AudioBlock {
  /** Decibels under full level from which it works. */
  readonly threshold: ParamHandle;
  /** Decibels around the threshold over which it sets in. */
  readonly knee: ParamHandle;
  /** How many decibels over the threshold leave one. */
  readonly ratio: ParamHandle;
  /** Seconds. */
  readonly attack: ParamHandle;
  /** Seconds. */
  readonly release: ParamHandle;
}

/** Options of a compressor, in decibels, a ratio and seconds. */
export interface CompressorOptions {
  /** -100 to 0. Default -24. */
  readonly threshold?: number;
  /** 0 to 40. Default 30. */
  readonly knee?: number;
  /** 1 to 20. Default 12. */
  readonly ratio?: number;
  /** 0 to 1. Default 0.003. */
  readonly attack?: number;
  /** 0 to 1. Default 0.25. */
  readonly release?: number;
}

const COMPRESSOR = {
  threshold: {label: 'Threshold', unit: 'dB', range: {min: -100, max: 0}, displayRange: {min: -60, max: 0}},
  knee: {label: 'Knee', unit: 'dB', range: {min: 0, max: 40}},
  ratio: {label: 'Ratio', unit: 'ratio', range: {min: 1, max: 20}},
  attack: {label: 'Attack', unit: 's', range: {min: 0, max: 1}},
  release: {label: 'Release', unit: 's', range: {min: 0, max: 1}},
} as const;
type CompressorParameter = keyof typeof COMPRESSOR;

/** @internal A compressor's parameters over the native ones given; the browser reads them once a block. */
export function compressorParameters(context: BaseAudioContext, options: CompressorOptions, targets: Readonly<Record<CompressorParameter, AudioParam>>): Record<CompressorParameter, ParamHandle> {
  const defaults: Required<CompressorOptions> = {threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25};
  const make = (id: CompressorParameter) => blockParameter(context, id, options[id] ?? defaults[id], COMPRESSOR[id], targets[id]);
  return {threshold: make('threshold'), knee: make('knee'), ratio: make('ratio'), attack: make('attack'), release: make('release')};
}

/** The browser's own compressor. It holds the sound back by some 6 ms and makes up for the level it takes. */
export class Compressor extends Block implements CompressorBlock {
  readonly threshold: ParamHandle;
  readonly knee: ParamHandle;
  readonly ratio: ParamHandle;
  readonly attack: ParamHandle;
  readonly release: ParamHandle;

  constructor(context: BaseAudioContext, options: CompressorOptions = {}) {
    const node = context.createDynamicsCompressor(), made = compressorParameters(context, options, node);
    super(context, {input: node, output: node, params: Object.values(made)});
    this.threshold = made.threshold;
    this.knee = made.knee;
    this.ratio = made.ratio;
    this.attack = made.attack;
    this.release = made.release;
  }
}

/** A limiter: a block that lets little pass its threshold. */
export interface LimiterBlock extends AudioBlock {
  /** Decibels under full level. */
  readonly threshold: ParamHandle;
}

/** Options of a limiter: its threshold. */
export interface LimiterOptions {
  /** Decibels, -100 to 0. Default -3. */
  readonly threshold?: number;
}

/** @internal */
export const limiterParameter = (context: BaseAudioContext, options: LimiterOptions, target: AudioParam): ParamHandle =>
  blockParameter(context, 'threshold', options.threshold ?? -3, COMPRESSOR.threshold, target);

/** The browser's compressor at a ratio of 20 with no knee. It is fast, but not a brick wall: the first milliseconds of a sudden peak pass. */
export class Limiter extends Block implements LimiterBlock {
  readonly threshold: ParamHandle;

  constructor(context: BaseAudioContext, options: LimiterOptions = {}) {
    const node = context.createDynamicsCompressor();
    node.knee.value = 0;
    node.ratio.value = 20;
    node.attack.value = 0.002;
    node.release.value = 0.1;
    const threshold = limiterParameter(context, options, node.threshold);
    super(context, {input: node, output: node, params: [threshold]});
    this.threshold = threshold;
  }
}

/** Options of a noise gate: the level it opens at, and how fast it moves. */
export interface NoiseGateOptions {
  /** Decibels under full level, -100 to 0. Default -40. */
  readonly threshold?: number;
  /** Seconds it takes to open and to close, from 0.001 to 1. Default 0.02. */
  readonly smoothing?: number;
}

/** @internal */
export function gateValues(options: NoiseGateOptions): Required<NoiseGateOptions> {
  return {threshold: option('threshold', options.threshold, -40, -100, 0), smoothing: option('smoothing', options.smoothing, 0.02, 0.001, 1)};
}

/** Silent while the sound is under its threshold, which takes away the noise between two phrases. */
export class NoiseGate extends Block {
  constructor(context: BaseAudioContext, options: NoiseGateOptions = {}) {
    const {threshold, smoothing} = gateValues(options);
    const input = context.createGain(), gate = context.createGain();
    gate.gain.value = 0;
    const follower = new EnvelopeFollower(context, {smoothingHz: 1 / (2 * Math.PI * smoothing)});
    const open = new CompareSignal(context, {threshold: 10 ** (threshold / 20)}), any = new CompareSignal(context);
    // Each channel is compared for itself, and one that is loud enough opens the gate for all of them.
    any.input!.channelCount = 1;
    any.input!.channelCountMode = 'explicit';
    const smooth = new SmoothSignal(context, {seconds: Math.max(0.001, smoothing / 5)});
    const cut = wire([input, gate], [input, follower.input], [follower.signal.output, open.input!], [open.output, any.input!], [any.output, smooth.input!], [smooth.output, gate.gain]);
    super(context, {input, output: gate, release: () => runAll([cut, () => follower.dispose(), () => open.dispose(), () => any.dispose(), () => smooth.dispose()])});
  }
}
