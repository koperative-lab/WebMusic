import type {ParamHandle} from '../module/parameter';
import {Block, LARGEST, blockParameter, constant, option, runAll, wire} from './block';

const ANY = {min: -LARGEST, max: LARGEST} as const;

/** Options of a constant: its value. */
export interface ConstantSignalOptions {
  /** Default 0. */
  readonly value?: number;
}

/** A number as a signal. Ramp, automate or modulate its `value`, and connect it to as many parameters as should move together. */
export class ConstantSignal extends Block {
  readonly value: ParamHandle;

  constructor(context: BaseAudioContext, options: ConstantSignalOptions = {}) {
    const number = option('value', options.value, 0), source = constant(context, number);
    const value = blockParameter(context, 'value', number, {label: 'Value', unit: 'native', range: ANY}, source.node.offset);
    super(context, {output: source.node, params: [value], release: source.stop});
    this.value = value;
  }
}

/** Options of a sum: the number that is added. */
export interface AddSignalOptions {
  /** Default 0. */
  readonly value?: number;
}

/** The input plus `value`. Connect a second signal to `value`, or to the input beside the first, to add the two. */
export class AddSignal extends Block {
  readonly value: ParamHandle;

  constructor(context: BaseAudioContext, options: AddSignalOptions = {}) {
    const number = option('value', options.value, 0), sum = context.createGain(), source = constant(context, number);
    const cut = wire([source.node, sum]);
    const value = blockParameter(context, 'value', number, {label: 'Value', unit: 'native', range: ANY}, source.node.offset);
    super(context, {input: sum, output: sum, params: [value], release: () => runAll([cut, source.stop])});
    this.value = value;
  }
}

/** Options of a product: the number the input is multiplied by. */
export interface MultiplySignalOptions {
  /** Default 1. */
  readonly factor?: number;
}

/** The input times `factor`. With a factor of 0 and a second signal connected to it, the product of the two; with -1, the input turned over. */
export class MultiplySignal extends Block {
  readonly factor: ParamHandle;

  constructor(context: BaseAudioContext, options: MultiplySignalOptions = {}) {
    const number = option('factor', options.factor, 1), product = context.createGain();
    const factor = blockParameter(context, 'factor', number, {label: 'Factor', unit: 'ratio', range: ANY}, product.gain);
    super(context, {input: product, output: product, params: [factor]});
    this.factor = factor;
  }
}

/** Options of a scale: the range the input has, and the range it is moved to. */
export interface ScaleSignalOptions {
  /** Default 0. */
  readonly inMin?: number;
  /** Default 1. */
  readonly inMax?: number;
  /** Default 0. */
  readonly outMin?: number;
  /** Default 1. */
  readonly outMax?: number;
}

/** @internal The straight line of a scale: `input * slope + offset`. */
export function scaleLine(options: ScaleSignalOptions): {slope: number; offset: number; range: {min: number; max: number}} {
  const inMin = option('inMin', options.inMin, 0), inMax = option('inMax', options.inMax, 1);
  const outMin = option('outMin', options.outMin, 0), outMax = option('outMax', options.outMax, 1);
  if (inMin === inMax) throw new RangeError('The input range of a scale has two different ends.');
  const slope = (outMax - outMin) / (inMax - inMin);
  return {slope, offset: outMin - inMin * slope, range: {min: Math.min(outMin, outMax), max: Math.max(outMin, outMax)}};
}

/** Moves a signal from one range to another in a straight line. What lies outside the input range lies outside the output range too. */
export class ScaleSignal extends Block {
  constructor(context: BaseAudioContext, options: ScaleSignalOptions = {}) {
    const {slope, offset, range} = scaleLine(options);
    const input = context.createGain(), sum = context.createGain(), source = constant(context, offset);
    input.gain.value = slope;
    const cut = wire([input, sum], [source.node, sum]);
    super(context, {input, output: sum, range, release: () => runAll([cut, source.stop])});
  }
}

/** Options of a shape: the function, the range of its input, and how finely it is drawn. */
export interface ShapeSignalOptions {
  /** What comes out for each input. It is read once, when the block is made. */
  readonly map: (input: number) => number;
  /** Default -1. What lies under it is read as this. */
  readonly min?: number;
  /** Default 1. What lies above it is read as this. */
  readonly max?: number;
  /** How many points are read, 2 to 65536, with straight lines between them. Default 4097. */
  readonly points?: number;
}

/** Any function of one number as a signal: `map` is drawn as a curve once, and the browser reads the curve for every sample. */
export class ShapeSignal extends Block {
  constructor(context: BaseAudioContext, options: ShapeSignalOptions) {
    if (typeof options?.map !== 'function') throw new TypeError('A ShapeSignal needs a map, a function of one number.');
    const min = option('min', options.min, -1), max = option('max', options.max, 1), points = option('points', options.points, 4097, 2, 65_536);
    if (min >= max) throw new RangeError('The input range of a shape goes from its min up to its max.');
    if (!Number.isInteger(points)) throw new RangeError('A shape has a whole number of points.');
    const curve = new Float32Array(points);
    const range = {min: Infinity, max: -Infinity};
    for (let index = 0; index < points; index++) {
      const value = options.map(min + (max - min) * index / (points - 1));
      if (!Number.isFinite(value) || Math.abs(value) > LARGEST) throw new RangeError('The map of a shape gives a finite number for each input of its range.');
      curve[index] = value;
      range.min = Math.min(range.min, value);
      range.max = Math.max(range.max, value);
    }
    // A WaveShaperNode reads its curve from -1 to 1.
    const input = context.createGain(), shaper = context.createWaveShaper(), centre = constant(context, -(max + min) / (max - min));
    input.gain.value = 2 / (max - min);
    shaper.curve = curve;
    const cut = wire([input, shaper], [centre.node, shaper]);
    super(context, {input, output: shaper, range, release: () => runAll([cut, centre.stop])});
  }
}

/** Options of a clamp: the least and the most that passes. */
export interface ClampSignalOptions {
  /** Default 0. */
  readonly min?: number;
  /** Default 1. */
  readonly max?: number;
}

/** Holds a signal between two limits. */
export class ClampSignal extends ShapeSignal {
  constructor(context: BaseAudioContext, {min = 0, max = 1}: ClampSignalOptions = {}) {
    super(context, {map: input => input, min, max, points: 2});
  }
}

/** Options of an absolute value and of a power: how large the input may be. */
export interface AbsSignalOptions {
  /** The largest input, on either side of 0; a larger one is read as this. Default 1. */
  readonly max?: number;
}

/** The input without its sign. */
export class AbsSignal extends ShapeSignal {
  constructor(context: BaseAudioContext, options: AbsSignalOptions = {}) {
    const max = option('max', options.max, 1, Number.MIN_VALUE);
    super(context, {map: Math.abs, min: -max, max, points: 3});
  }
}

/** Options of a power: its exponent, and how large the input may be. */
export interface PowerSignalOptions extends AbsSignalOptions {
  /** 0 or more. Default 2. */
  readonly exponent?: number;
}

/** The input without its sign, raised to a power. It bends an envelope: above 1 it stays low for longer, below 1 it rises sooner. */
export class PowerSignal extends ShapeSignal {
  constructor(context: BaseAudioContext, options: PowerSignalOptions = {}) {
    const max = option('max', options.max, 1, Number.MIN_VALUE), exponent = option('exponent', options.exponent, 2, 0);
    super(context, {map: input => Math.abs(input) ** exponent, min: -max, max, points: 8193});
  }
}

/** Options of a comparison: what the input is compared with. */
export interface CompareSignalOptions {
  /** Default 0. */
  readonly threshold?: number;
}

/** 1 while the input is above `threshold`, and 0 while it is not. An input less than 0.00001 above it lies between the two. */
export class CompareSignal extends Block {
  readonly threshold: ParamHandle;

  constructor(context: BaseAudioContext, options: CompareSignalOptions = {}) {
    const number = option('threshold', options.threshold, 0);
    const difference = context.createGain(), minus = context.createGain(), step = context.createWaveShaper(), source = constant(context, number);
    difference.gain.value = 1e5;
    minus.gain.value = -1;
    step.curve = new Float32Array([0, 0, 1]);
    const input = context.createGain();
    const cut = wire([source.node, minus], [minus, difference], [input, difference], [difference, step]);
    const threshold = blockParameter(context, 'threshold', number, {label: 'Threshold', unit: 'native', range: ANY}, source.node.offset);
    super(context, {input, output: step, params: [threshold], range: {min: 0, max: 1}, release: () => runAll([cut, source.stop])});
    this.threshold = threshold;
  }
}

/** Options of a smoothing: how long a step takes. */
export interface SmoothSignalOptions {
  /** After this many seconds a step has gone 63 % of its way, after five times as long 99 %. Default 0.01. */
  readonly seconds?: number;
}

/** Rounds the steps of a signal, so that a value that jumps does not click. */
export class SmoothSignal extends Block {
  constructor(context: BaseAudioContext, options: SmoothSignalOptions = {}) {
    const seconds = option('seconds', options.seconds, 0.01, 1 / context.sampleRate, 60);
    const pole = Math.exp(-1 / (seconds * context.sampleRate));
    const filter = context.createIIRFilter([1 - pole], [1, -pole]);
    super(context, {input: filter, output: filter});
  }
}
