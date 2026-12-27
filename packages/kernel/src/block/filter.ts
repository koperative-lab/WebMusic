import type {ParamHandle} from '../module/parameter';
import {Block, LARGEST, blockParameter, option, wire, type AudioBlock} from './block';

/** A filter: a block with a frequency, a resonance, a gain and a detune. */
export interface FilterBlock extends AudioBlock {
  /** Hertz. */
  readonly frequency: ParamHandle;
  /** The resonance: decibels at the frequency for a lowpass and a highpass, a ratio for the other types. */
  readonly Q: ParamHandle;
  /** Decibels, for `lowshelf`, `highshelf` and `peaking`. */
  readonly gain: ParamHandle;
  /** Cents added to the frequency. A sweep of so many octaves belongs here. */
  readonly detune: ParamHandle;
}

/** How steep a filter is, in decibels an octave. */
export type FilterRolloff = -12 | -24 | -48 | -96;

/** Options of a filter: its type, its steepness, and where its parameters begin. */
export interface FilterOptions {
  /** Default `lowpass`. */
  readonly type?: BiquadFilterType;
  /** Hertz, from 0 to half the sample rate. Default 1000. */
  readonly frequency?: number;
  /** Default 1. */
  readonly Q?: number;
  /** Decibels. Default 0. */
  readonly gain?: number;
  /** Cents. Default 0. */
  readonly detune?: number;
  /** Default -12. A steeper one is several filters in a row, each with the same resonance and gain. */
  readonly rolloff?: FilterRolloff;
}

/** @internal Each step doubles the steepness. */
const STAGES: Readonly<Record<FilterRolloff, number>> = {[-12]: 1, [-24]: 2, [-48]: 4, [-96]: 8};
const TYPES: readonly BiquadFilterType[] = ['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'];

/** @internal The values of a filter's options, checked. */
export function filterValues(context: BaseAudioContext, options: FilterOptions) {
  const {type = 'lowpass', rolloff = -12} = options;
  if (!TYPES.includes(type)) throw new TypeError(`A filter is one of ${TYPES.join(', ')}.`);
  if (!(rolloff in STAGES)) throw new RangeError('The rolloff of a filter is -12, -24, -48 or -96 decibels an octave.');
  return {
    type, rolloff, stages: STAGES[rolloff],
    frequency: option('frequency', options.frequency, 1000, 0, context.sampleRate / 2),
    Q: option('Q', options.Q, 1), gain: option('gain', options.gain, 0, -1000, 1000), detune: option('detune', options.detune, 0, -153_600, 153_600),
  };
}

/** @internal A filter's parameters over the native ones given. */
export function filterParameters(context: BaseAudioContext, values: ReturnType<typeof filterValues>, targets: Readonly<Record<'frequency' | 'Q' | 'gain' | 'detune', readonly AudioParam[]>>) {
  const {frequency, Q, gain, detune, type} = values, top = context.sampleRate / 2;
  return {
    frequency: blockParameter(context, 'frequency', frequency, {label: 'Frequency', unit: 'Hz', range: {min: 0, max: top}, displayRange: {min: 20, max: Math.min(12_000, top)}}, ...targets.frequency),
    Q: blockParameter(context, 'Q', Q, {label: 'Q', unit: type === 'lowpass' || type === 'highpass' ? 'dB' : 'ratio', range: {min: -LARGEST, max: LARGEST}, displayRange: {min: 0.1, max: 20}}, ...targets.Q),
    gain: blockParameter(context, 'gain', gain, {label: 'Gain', unit: 'dB', range: {min: -1000, max: 1000}, displayRange: {min: -24, max: 24}}, ...targets.gain),
    detune: blockParameter(context, 'detune', detune, {label: 'Detune', unit: 'cents', range: {min: -153_600, max: 153_600}, displayRange: {min: -4800, max: 4800}}, ...targets.detune),
  };
}

/** The browser's own filter, once or several times in a row. */
export class Filter extends Block implements FilterBlock {
  readonly frequency: ParamHandle;
  readonly Q: ParamHandle;
  readonly gain: ParamHandle;
  readonly detune: ParamHandle;
  readonly type: BiquadFilterType;
  readonly rolloff: FilterRolloff;

  constructor(context: BaseAudioContext, options: FilterOptions = {}) {
    const values = filterValues(context, options);
    const stages = Array.from({length: values.stages}, () => {
      const stage = context.createBiquadFilter();
      stage.type = values.type;
      return stage;
    });
    const cut = wire(...stages.slice(1).map((stage, index) => [stages[index]!, stage] as const));
    const {frequency, Q, gain, detune} = filterParameters(context, values, {
      frequency: stages.map(stage => stage.frequency), Q: stages.map(stage => stage.Q), gain: stages.map(stage => stage.gain), detune: stages.map(stage => stage.detune),
    });
    super(context, {input: stages[0]!, output: stages[stages.length - 1]!, params: [frequency, Q, gain, detune], release: cut});
    this.frequency = frequency; this.Q = Q; this.gain = gain; this.detune = detune;
    this.type = values.type;
    this.rolloff = values.rolloff;
  }
}

/** A delay: a block with the time it holds the signal back. */
export interface DelayBlock extends AudioBlock {
  /** Seconds. */
  readonly time: ParamHandle;
}

/** Options of a delay: its time, and the longest it can be set to. */
export interface DelayLineOptions {
  /** Seconds. Default 0.25. */
  readonly time?: number;
  /** Seconds, under 180. Default 1, or the time where that is longer. */
  readonly maxTime?: number;
}

/** @internal */
export function delayValues(options: DelayLineOptions): {time: number; maxTime: number} {
  const time = option('time', options.time, 0.25, 0, 179);
  return {time, maxTime: option('maxTime', options.maxTime, Math.max(1, time), Math.max(time, 1e-3), 179)};
}

/**
 * Holds the signal back. It gives the delayed signal alone, with no echo and
 * nothing of the input beside it: connect its output through a `Gain` back to
 * itself for a feedback. A loop takes 128 samples at least, and in Chrome and
 * Safari 128 more than the time says: some 3 ms, which an echo does not show but
 * the pitch of a comb filter would.
 */
export class DelayLine extends Block implements DelayBlock {
  readonly time: ParamHandle;

  constructor(context: BaseAudioContext, options: DelayLineOptions = {}) {
    const values = delayValues(options), delay = context.createDelay(values.maxTime);
    const time = blockParameter(context, 'time', values.time, {label: 'Time', unit: 's', range: {min: 0, max: values.maxTime}}, delay.delayTime);
    super(context, {input: delay, output: delay, params: [time]});
    this.time = time;
  }
}
