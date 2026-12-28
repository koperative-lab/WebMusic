import {seededRandom} from '../message/functions';
import type {ConnectionLease} from '../module/lease';
import type {ParamHandle} from '../module/parameter';
import {Block, blockParameter, option, runAll, type AudioBlock, type BlockParts} from './block';

/** A block that sounds between a start and a stop, any number of times. */
export interface SourceBlock extends AudioBlock {
  /** Sound from `time`, in seconds of the AudioContext's clock; now when omitted or past. Started again while it sounds, it begins anew. */
  start(time?: number): void;
  /** Fall silent at `time`, at once and without a fade; now when omitted or past. A start planned for later than that is taken back. */
  stop(time?: number): void;
}

/** An oscillator: a {@link SourceBlock} with a pitch. */
export interface OscillatorBlock extends SourceBlock {
  /** Hertz. */
  readonly frequency: ParamHandle;
  /** Cents added to the pitch. Vibrato belongs here, for it is then as wide at every pitch. */
  readonly detune: ParamHandle;
}

/** A waveform an oscillator makes by itself. */
export type OscillatorShape = 'sine' | 'square' | 'sawtooth' | 'triangle';

/** Options of an oscillator: its waveform or its partials, its frequency and its detune. */
export interface OscillatorOptions {
  /** Default `sine`. */
  readonly type?: OscillatorShape;
  /** The level of the first, second and following partials, in place of `type`. The loudest point of the wave is always 1. */
  readonly partials?: readonly number[];
  /** Hertz, from 0 to half the sample rate. Default 440. */
  readonly frequency?: number;
  /** Cents. Default 0. */
  readonly detune?: number;
}

/** @internal What sounds from one start to its end: a native source node, or a source of Tone.js in the place of one. */
export interface PlayedOnce {
  connect(output: AudioNode): unknown;
  disconnect(output: AudioNode): unknown;
  start(at: number): unknown;
  stop(at?: number): unknown;
  onended: ((event: Event) => unknown) | null;
}

interface Sounding<N extends PlayedOnce = PlayedOnce> { readonly node: N; readonly bindings: readonly ConnectionLease[]; readonly from: number }

/** @internal A source node plays once: each start makes one, bound to the parameters of the block. */
export abstract class RestartedSource<N extends PlayedOnce = PlayedOnce> extends Block implements SourceBlock {
  readonly #sounding: Set<Sounding<N>>;
  readonly #stops = new WeakMap<Sounding<N>, number>();
  readonly #out: AudioNode;

  protected constructor(context: BaseAudioContext, parts: Omit<BlockParts, 'output' | 'release' | 'range'>) {
    const output = context.createGain(), sounding = new Set<Sounding<N>>();
    super(context, {...parts, output, range: {min: -1, max: 1}, release: () => {
      runAll([...sounding].map(entry => () => end(entry, sounding, output)));
    }});
    this.#sounding = sounding;
    this.#out = output;
  }

  /** The node of one start, and the bindings of its parameters. */
  protected abstract make(): Omit<Sounding<N>, 'from'>;

  start(time?: number): void { this.begin(time, (node, at) => node.start(at)); }

  protected begin(time: number | undefined, play: (node: N, at: number) => void): void {
    this.assertLive();
    const at = this.#at(time);
    const entry: Sounding<N> = {...this.make(), from: at};
    this.#sounding.add(entry);
    try {
      entry.node.connect(this.#out);
      play(entry.node, at);
    } catch (error) {
      try { end(entry, this.#sounding, this.#out); } catch { /* The failed start is the error to report. */ }
      throw error;
    }
    entry.node.onended = () => { try { end(entry, this.#sounding, this.#out); } catch { /* Whoever disposed the context took it down. */ } };
    // One start sounds at a time: it ends the one before it, and ends where a later one begins.
    for (const other of this.#sounding) {
      if (other === entry) continue;
      if (other.from <= at) this.#end(other, at); else this.#end(entry, other.from);
    }
  }

  stop(time?: number): void {
    this.assertLive();
    const at = this.#at(time);
    for (const entry of this.#sounding) this.#end(entry, at);
  }

  /** The earliest of several ends counts. */
  #end(entry: Sounding<N>, at: number): void {
    if (this.#stops.get(entry)! <= at) return;
    this.#stops.set(entry, at);
    entry.node.stop(at);
  }

  #at(time: number | undefined): number {
    const now = this.context.currentTime;
    if (time !== undefined && (!Number.isFinite(time) || time < 0)) throw new RangeError('A source starts and stops at a time of the AudioContext, in seconds.');
    return Math.max(now, time ?? now);
  }
}

function end(entry: Sounding, sounding: Set<Sounding>, output: AudioNode): void {
  if (!sounding.delete(entry)) return;
  entry.node.onended = null;
  runAll([
    () => { try { entry.node.stop(); } catch { /* It was never started. */ } },
    () => entry.node.disconnect(output),
    ...entry.bindings.map(binding => () => binding.release()),
  ]);
}

/** A native oscillator that can be started again, with its frequency and detune as parameters. */
export class Oscillator extends RestartedSource<OscillatorNode> implements OscillatorBlock {
  readonly frequency: ParamHandle;
  readonly detune: ParamHandle;
  readonly #wave: {type?: OscillatorShape; custom?: PeriodicWave};

  constructor(context: BaseAudioContext, options: OscillatorOptions = {}) {
    const wave = waveOf(context, options);
    const frequency = blockParameter(context, 'frequency', options.frequency ?? 440,
      {label: 'Frequency', unit: 'Hz', range: {min: 0, max: context.sampleRate / 2}, displayRange: {min: 0, max: Math.min(12_000, context.sampleRate / 2)}, modulation: 'audio-rate'});
    const detune = blockParameter(context, 'detune', options.detune ?? 0,
      {label: 'Detune', unit: 'cents', range: {min: -153_600, max: 153_600}, displayRange: {min: -1200, max: 1200}, modulation: 'audio-rate'});
    super(context, {params: [frequency, detune]});
    this.frequency = frequency;
    this.detune = detune;
    this.#wave = wave;
  }

  /** The waveform; undefined where the partials were given. */
  get type(): OscillatorShape | undefined { return this.#wave.type; }

  protected make() {
    const node = this.context.createOscillator();
    if (this.#wave.custom) node.setPeriodicWave(this.#wave.custom); else node.type = this.#wave.type!;
    return {node, bindings: [
      this.frequency.bindAudioParam(this.context, node.frequency, {lazy: true}),
      this.detune.bindAudioParam(this.context, node.detune, {lazy: true}),
    ]};
  }
}

const SHAPES: readonly OscillatorShape[] = ['sine', 'square', 'sawtooth', 'triangle'];

function waveOf(context: BaseAudioContext, {type, partials}: OscillatorOptions): {type?: OscillatorShape; custom?: PeriodicWave} {
  checkWave(type, partials);
  if (!partials) return {type: type ?? 'sine'};
  const imag = Float32Array.from([0, ...partials]);
  return {custom: context.createPeriodicWave(new Float32Array(imag.length), imag)};
}

/** @internal Refuse a waveform no oscillator has. */
export function checkWave(type: unknown, partials: readonly number[] | undefined): void {
  if (type !== undefined && !SHAPES.includes(type as OscillatorShape)) throw new TypeError(`An oscillator is a ${SHAPES.join(', a ')}, or it is given its partials.`);
  if (partials && (type !== undefined || !partials.length || partials.some(level => !Number.isFinite(level)))) {
    throw new TypeError('The partials of an oscillator are one or more numbers, given without a type.');
  }
}

/** A colour of noise: `white` is even over all frequencies, `pink` falls by 3 dB and `brown` by 6 dB an octave. */
export type NoiseType = 'white' | 'pink' | 'brown';

/** Options of a noise: its colour, and a seed that makes it the same each time. */
export interface NoiseOptions {
  /** Default `white`. */
  readonly type?: NoiseType;
  /** A whole number that makes the noise repeatable, for a render that has to come out the same. */
  readonly seed?: number;
}

/** Noise repeats after this long, which is too long to be heard as a pattern. */
const NOISE_SECONDS = 5;
const NOISES: readonly NoiseType[] = ['white', 'pink', 'brown'];

/** @internal Refuse a colour of noise there is none of. */
export function checkNoise(type: unknown): asserts type is NoiseType | undefined {
  if (type !== undefined && !NOISES.includes(type as NoiseType)) throw new TypeError('A noise is white, pink or brown.');
}

/** One channel of noise between -1 and 1. */
function noiseSamples(length: number, type: NoiseType, random: () => number): Float32Array {
  const samples = new Float32Array(length);
  // Paul Kellet's filter for pink noise, and a leaky sum for brown.
  let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, sum = 0, peak = 0;
  for (let index = 0; index < length; index++) {
    const white = random() * 2 - 1;
    let value = white;
    if (type === 'pink') {
      a = 0.99886 * a + white * 0.0555179; b = 0.99332 * b + white * 0.0750759; c = 0.969 * c + white * 0.153852;
      d = 0.8665 * d + white * 0.3104856; e = 0.55 * e + white * 0.5329522; f = -0.7616 * f - white * 0.016898;
      value = a + b + c + d + e + f + g + white * 0.5362;
      g = white * 0.115926;
    } else if (type === 'brown') value = sum = (sum + 0.02 * white) / 1.02;
    samples[index] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  if (type !== 'white' && peak > 0) for (let index = 0; index < length; index++) samples[index]! /= peak;
  return samples;
}

const noises = new WeakMap<BaseAudioContext, Map<NoiseType, AudioBuffer>>();

/** A source of noise. Without a seed every noise of one colour in an AudioContext shares its samples, and each start begins at another place in them. */
export class Noise extends RestartedSource<AudioBufferSourceNode> {
  readonly type: NoiseType;
  readonly #buffer: AudioBuffer;
  readonly #seeded: boolean;

  constructor(context: BaseAudioContext, options: NoiseOptions = {}) {
    checkNoise(options.type);
    const type = options.type ?? 'white', {seed} = options;
    if (seed !== undefined && !Number.isInteger(seed)) throw new TypeError('The seed of a noise is a whole number.');
    super(context, {});
    this.type = type;
    this.#seeded = seed !== undefined;
    const shared = noises.get(context) ?? new Map<NoiseType, AudioBuffer>();
    let buffer = this.#seeded ? undefined : shared.get(type);
    if (!buffer) {
      const length = Math.ceil(context.sampleRate * NOISE_SECONDS);
      buffer = context.createBuffer(1, length, context.sampleRate);
      buffer.getChannelData(0).set(noiseSamples(length, type, seed === undefined ? Math.random : seededRandom(seed)));
      if (!this.#seeded) noises.set(context, shared.set(type, buffer));
    }
    this.#buffer = buffer;
  }

  override start(time?: number): void {
    this.begin(time, (node, at) => node.start(at, this.#seeded ? 0 : Math.random() * (NOISE_SECONDS - 1)));
  }

  protected make() {
    const node = this.context.createBufferSource();
    node.buffer = this.#buffer;
    node.loop = true;
    return {node, bindings: []};
  }
}

/** Options of `SampleSource`: the samples, their loop and the rate they are read at. */
export interface SampleSourceOptions {
  /** Borrowed, and never written to. */
  readonly buffer: AudioBuffer;
  readonly loop?: boolean;
  /** Seconds into the buffer. Default 0. */
  readonly loopStart?: number;
  /** Seconds into the buffer. Default its end. */
  readonly loopEnd?: number;
  /** 1 is as recorded, 2 an octave higher and twice as fast. Default 1. */
  readonly playbackRate?: number;
}

/** Plays the samples of an AudioBuffer, any number of times. To play a recording with a position, take Audio's players. */
export class SampleSource extends RestartedSource<AudioBufferSourceNode> {
  /** How fast the samples are read. The browser reads this parameter once in a block of 128 samples. */
  readonly playbackRate: ParamHandle;
  readonly #options: SampleSourceOptions;

  constructor(context: BaseAudioContext, options: SampleSourceOptions) {
    if (!options?.buffer) throw new TypeError('A SampleSource plays an AudioBuffer.');
    const {duration} = options.buffer;
    const loopStart = option('loopStart', options.loopStart, 0, 0, duration);
    option('loopEnd', options.loopEnd, duration, loopStart, duration);
    const rate = blockParameter(context, 'playbackRate', options.playbackRate ?? 1,
      {label: 'Rate', unit: 'ratio', range: {min: 0, max: 1024}, displayRange: {min: 0.25, max: 4}, modulation: 'control-rate'});
    super(context, {params: [rate]});
    this.playbackRate = rate;
    this.#options = Object.freeze({...options});
  }

  /** Play from `offset` seconds into the buffer, for `duration` seconds of it or to its end; a loop plays until it is stopped. */
  override start(time?: number, offset = 0, duration?: number): void {
    option('offset', offset, 0, 0, this.#options.buffer.duration);
    if (duration !== undefined) option('duration', duration, 0, 0);
    this.begin(time, (node, at) => {
      if (duration === undefined) node.start(at, offset);
      else node.start(at, offset, duration);
    });
  }

  protected make() {
    const {buffer, loop = false, loopStart = 0, loopEnd = buffer.duration} = this.#options;
    const node = this.context.createBufferSource();
    node.buffer = buffer;
    Object.assign(node, {loop, loopStart, loopEnd});
    return {node, bindings: [this.playbackRate.bindAudioParam(this.context, node.playbackRate, {lazy: true})]};
  }
}
