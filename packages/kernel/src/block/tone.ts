// Tone.js as a provider of blocks (DEC-234). Nothing here imports Tone.js: the
// application hands its Tone over, and the types below name the few members
// that are used, all of them public.
//
// Every Tone.js node is made in a Tone.Context around the AudioContext the
// block is given, one for each AudioContext, so its blocks connect to native
// ones. Tone's Transport is not used: times are seconds of the AudioContext.

import type {ControlEnvelopeOptions} from '../module/control';
import {fitDisplayRange} from '../module/display-range';
import type {ConnectionLease} from '../module/lease';
import {heldValue} from '../module/native-rate';
import type {Effect, EffectNodes} from '../effect-chain';
import type {ParamHandle, ParamDescriptor} from '../module/parameter';
import {LONGEST_DELAY, LONGEST_TAIL} from '../effect-limits';
import {chorusEffect, delayEffect, distortionEffect, reverbEffect} from '../effect-recipes';
import {Block, LARGEST, blockParameter, option, runAll, type AudioBlock, type BlockParameter} from './block';
import {fadeParameter, gainParameter, panParameter, type CrossFadeBlock, type GainBlock, type PannerBlock} from './channel';
import {compressorParameters, gateValues, limiterParameter, type CompressorBlock, type CompressorOptions, type LimiterBlock} from './dynamics';
import {envelopeStages, type EnvelopeBlock} from './envelope';
import {delayValues, filterParameters, filterValues, type DelayBlock, type FilterBlock} from './filter';
import type {BlockProvider, EffectProvider} from './provider';
import {scaleLine} from './signal';
import {RestartedSource, checkNoise, checkWave, type OscillatorBlock, type PlayedOnce} from './source';

/** A node of Tone.js, as far as WebMusic uses one. */
export interface ToneNode {
  connect(destination: AudioNode): unknown;
  disconnect(destination?: AudioNode): unknown;
  dispose(): unknown;
}

/** The `Tone.Context` around an AudioContext. */
export interface ToneContext {
  readonly rawContext: unknown;
}

// Tone's constructors take several forms of arguments; WebMusic gives each one object.
type Made<T> = new (...options: any[]) => T;

/**
 * What `toneBlocks()` is given: `import * as Tone from 'tone'` fits as it is.
 * Only `Context` and `connect` are always needed. To keep a bundle small, pass
 * them with the classes you use; a block whose class is missing is refused.
 */
export interface ToneModule {
  readonly Context: Made<ToneContext>;
  readonly connect: (source: any, destination: any) => void;
  readonly Oscillator?: Made<ToneNode>;
  readonly Noise?: Made<ToneNode>;
  readonly Signal?: Made<ToneNode>;
  readonly Add?: Made<ToneNode>;
  readonly Multiply?: Made<ToneNode>;
  readonly Abs?: Made<ToneNode>;
  readonly Pow?: Made<ToneNode>;
  readonly GreaterThan?: Made<ToneNode>;
  readonly Filter?: Made<ToneNode>;
  readonly Delay?: Made<ToneNode>;
  readonly AmplitudeEnvelope?: Made<ToneNode>;
  readonly Gain?: Made<ToneNode>;
  readonly Panner?: Made<ToneNode>;
  readonly CrossFade?: Made<ToneNode>;
  readonly Compressor?: Made<ToneNode>;
  readonly Limiter?: Made<ToneNode>;
  readonly Gate?: Made<ToneNode>;
  readonly FeedbackDelay?: Made<ToneNode>;
  readonly Reverb?: Made<ToneNode>;
  readonly Chorus?: Made<ToneNode>;
  readonly Distortion?: Made<ToneNode>;
}

/** What a parameter of a Tone.js node is: its unit, and optionally a label, the sweep of a control and its default. */
export type ToneParameter = Partial<Omit<ParamDescriptor, 'id'>>;

/** Options of `ToneBlocks.block()` and `ToneBlocks.effect()`: which members of the node are parameters. */
export interface ToneNodeOptions {
  /**
   * Members of the node that hold a number for the audio thread, a
   * `Tone.Param` or a `Tone.Signal`, by name: a list of names, or a
   * description for each. A name in a list has to be one WebMusic knows.
   */
  readonly parameters?: readonly string[] | Readonly<Record<string, ToneParameter>>;
}

/** Options of `ToneBlocks.effect()`: its label and its parameters. */
export interface ToneEffectOptions extends ToneNodeOptions {
  /** What a control captions it with. */
  readonly label?: string;
}

/** Tone.js as a provider, with a way in for every other node of it. */
export interface ToneBlocks extends BlockProvider {
  /** The one `Tone.Context` around an AudioContext. Give it to what you make yourself, such as an instrument for `Sound.tone()`. */
  contextOf<C extends ToneContext = ToneContext>(context: BaseAudioContext): C;
  /** Any node of Tone.js as a block. `make` is called once, with the `Tone.Context` to make it in, and the block disposes what it returns. */
  block(context: BaseAudioContext, make: (context: any) => ToneNode, options?: ToneNodeOptions): AudioBlock;
  /** Any effect of Tone.js as a recipe for an insert chain, a player or a rack. `make` is called for each place that uses it. */
  effect(make: (context: any) => ToneNode, options?: ToneEffectOptions): Effect;
}

/** The members Tone.js has under one name in many of its nodes. The audio thread takes nearly any number for most of them, so each says what a control sweeps. */
const KNOWN: Readonly<Record<string, ToneParameter>> = {
  wet: {label: 'Wet', unit: 'linear-gain', range: {min: 0, max: 1}, step: 0.01},
  feedback: {label: 'Feedback', unit: 'linear-gain', range: {min: 0, max: 1}, displayRange: {min: 0, max: 0.95}, step: 0.01},
  delayTime: {label: 'Time', unit: 's', displayRange: {min: 0, max: 1}, step: 0.001},
  // The rate of an effect, which is what most of them mean by it.
  frequency: {label: 'Frequency', unit: 'Hz', displayRange: {min: 0, max: 20}},
  detune: {label: 'Detune', unit: 'cents', displayRange: {min: -1200, max: 1200}},
  Q: {label: 'Q', unit: 'ratio', displayRange: {min: 0.1, max: 20}},
  pan: {label: 'Pan', unit: 'pan', range: {min: -1, max: 1}, step: 0.01},
  gain: {label: 'Gain', unit: 'linear-gain', displayRange: {min: 0, max: 2}},
  width: {label: 'Width', unit: 'ratio', range: {min: 0, max: 1}, step: 0.01},
  fade: {label: 'Fade', unit: 'ratio', range: {min: 0, max: 1}, step: 0.01},
};

function described(parameters: ToneNodeOptions['parameters'] = []): Readonly<Record<string, ToneParameter>> {
  if (!Array.isArray(parameters)) return Object.fromEntries(Object.entries(parameters as Readonly<Record<string, ToneParameter>>).map(([name, own]) =>
    // Whoever states a range means a control to sweep it.
    [name, {...KNOWN[name], ...(own.range ? {displayRange: undefined} : {}), ...own}]));
  return Object.fromEntries(parameters.map((name: string) => {
    if (!KNOWN[name]) throw new TypeError(`WebMusic does not know what a Tone.js node means by "${name}". Describe it: {parameters: {${name}: {unit: 'ratio'}}}.`);
    return [name, KNOWN[name]!];
  }));
}

const isNativeParam = (value: object): value is AudioParam => typeof (value as Partial<AudioParam>).setValueAtTime === 'function' && !('input' in value);

/**
 * The AudioParam under a Tone.Param or a Tone.Signal: each keeps it, or another
 * of the two, at its public `input`. Tone.js schedules the first value it gives
 * a parameter, and a browser does not say it before it has rendered, so it is
 * written here once more.
 */
function nativeParam(node: ToneNode, name: string): AudioParam {
  const own = (node as unknown as Record<string, unknown>)[name] as {value?: unknown; units?: unknown; convert?: unknown} | undefined;
  let found: unknown = own;
  for (let step = 0; step < 4 && found && typeof found === 'object'; step++) {
    if (isNativeParam(found)) {
      const {value, units, convert} = own!;
      if (typeof value === 'number' && Number.isFinite(value)) {
        found.cancelScheduledValues(0);
        found.value = units === 'decibels' && convert ? 10 ** (value / 20) : value;
      }
      return found;
    }
    found = (found as {input?: unknown}).input;
  }
  throw new TypeError(`"${name}" is not a parameter of this Tone.js node that the audio thread reads. Set it on the node itself.`);
}

const HELD_PARAMS = ['gain', 'offset', 'frequency', 'detune', 'Q', 'delayTime', 'pan', 'playbackRate', 'threshold', 'knee', 'ratio', 'attack', 'release'];

/**
 * Firefox's AudioParam has no `cancelAndHoldAtTime`. Tone.js calls it where a
 * change falls exactly on the last thing it has scheduled, and on the next line
 * sets the value itself. Nothing is left for the call to do, so the parameters
 * of this one Tone.Context are given a call that does nothing. Without it a
 * source cannot be disposed while it sounds, and a note in time with its
 * envelope is lost. No other AudioParam of the page is touched.
 */
function giveHold(made: ToneContext): void {
  if (typeof AudioParam !== 'function' || 'cancelAndHoldAtTime' in AudioParam.prototype) return;
  const factories = made as unknown as Record<string, unknown>;
  for (const name of ['Gain', 'ConstantSource', 'Oscillator', 'BiquadFilter', 'Delay', 'StereoPanner', 'BufferSource', 'DynamicsCompressor'].map(kind => `create${kind}`)) {
    const create = factories[name];
    if (typeof create !== 'function') continue;
    factories[name] = (...values: unknown[]): unknown => {
      const node = create.apply(made, values) as Record<string, unknown>;
      for (const key of HELD_PARAMS) {
        const param = node[key];
        if (param instanceof AudioParam) Object.assign(param, {cancelAndHoldAtTime: () => param});
      }
      return node;
    };
  }
}

/**
 * A Tone.Context around an AudioContext. Tone.js puts its own handler in the
 * place of the page's `onstatechange`: the page gets its own back, and Tone.js
 * listens beside it. The clock of a Tone.Context is a Worker that Tone.js ends
 * only together with the AudioContext it would close, so it is ended here, once
 * the AudioContext is closed or an offline one has rendered.
 */
function contextAround(tone: ToneModule, context: BaseAudioContext): ToneContext {
  const own = context.onstatechange, made = new tone.Context(context) as ToneContext & {clockSource?: string};
  const theirs = context.onstatechange;
  if (theirs && theirs !== own) {
    context.onstatechange = own;
    context.addEventListener('statechange', theirs);
  }
  const end = (): void => { made.clockSource = 'offline'; };
  context.addEventListener('statechange', () => { if (context.state === 'closed') end(); });
  context.addEventListener('complete', end);
  return made;
}

/** Several nodes one after the other, as one that begins at `first`. */
interface ToneRow extends ToneNode { readonly first?: ToneNode }

/** A Tone.js node between two native ones, which any block can connect to. */
interface Wrapped { readonly input: GainNode; readonly output: GainNode; readonly dispose: () => void }

function wrap(tone: ToneModule, context: BaseAudioContext, node: ToneNode, hasInput = true): Wrapped {
  const input = context.createGain(), output = context.createGain();
  const dispose = () => runAll([() => input.disconnect(), () => { node.dispose(); }, () => output.disconnect()]);
  try {
    if (hasInput) tone.connect(input, (node as ToneRow).first ?? node);
    node.connect(output);
  } catch (error) { try { dispose(); } catch { /* The failed connection is the error to report. */ } throw error; }
  return {input, output, dispose};
}

class ToneBlock extends Block {
  constructor(context: BaseAudioContext, wrapped: Wrapped, params: readonly ParamHandle[], hasInput = true, range?: Readonly<{min: number; max: number}>, stop?: () => void) {
    super(context, {
      ...(hasInput ? {input: wrapped.input} : {}), output: wrapped.output, params, range,
      release: () => runAll([() => stop?.(), wrapped.dispose]),
    });
  }
}

type Scheduled = ToneNode & {start(time: number): unknown; stop(time: number): unknown; onstop: (source: unknown) => void};

/**
 * One Tone.js node for each start, as a native source has. A single one takes
 * its starts only in the order of their times, and takes back only the last.
 */
class ToneSource extends RestartedSource {
  readonly #make: () => {readonly node: Scheduled; readonly bindings: readonly ConnectionLease[]};

  constructor(context: BaseAudioContext, make: () => {node: Scheduled; bindings: readonly ConnectionLease[]}, params: readonly ParamHandle[] = []) {
    super(context, {params});
    this.#make = make;
  }

  protected make(): {node: PlayedOnce; bindings: readonly ConnectionLease[]} {
    const {node, bindings} = this.#make(), level = this.context.createGain();
    node.connect(level);
    return {bindings, node: {
      connect: output => level.connect(output),
      disconnect: () => runAll([() => level.disconnect(), () => { node.dispose(); }]),
      start: time => node.start(time),
      stop: (time = this.context.currentTime) => {
        // The noise of Tone.js hears only the first of several stops.
        level.gain.cancelScheduledValues(time);
        level.gain.setValueAtTime(0, time);
        node.stop(time);
      },
      set onended(ended: ((event: Event) => unknown) | null) { node.onstop = () => { ended?.(new Event('ended')); }; },
    }};
  }
}

type Struck = ToneNode & {
  triggerAttack(time: number, velocity: number): unknown; triggerRelease(time: number): unknown;
  getValueAtTime(time: number): number; cancel(after: number): unknown;
};

class ToneEnvelope extends ToneBlock implements EnvelopeBlock {
  readonly stages: Readonly<Required<ControlEnvelopeOptions>>;
  readonly #node: Struck;

  constructor(context: BaseAudioContext, wrapped: Wrapped, node: Struck, stages: Readonly<Required<ControlEnvelopeOptions>>) {
    super(context, wrapped, []);
    this.#node = node;
    this.stages = stages;
  }

  trigger(time?: number, velocity = 1): void {
    this.assertLive();
    if (!Number.isFinite(velocity) || velocity < 0 || velocity > 1) throw new RangeError('Envelope velocity must be in [0, 1].');
    this.#node.triggerAttack(this.#at(time), velocity);
  }

  release(time?: number): void {
    this.assertLive();
    const at = this.#at(time);
    // Tone.js releases what sounds at that time. Where nothing does, what is planned for later is taken back.
    if (this.#node.getValueAtTime(at) > 0) this.#node.triggerRelease(at); else this.#node.cancel(at);
  }

  #at(time: number | undefined): number {
    const now = this.context.currentTime;
    if (time !== undefined && (!Number.isFinite(time) || time < 0)) throw new RangeError('Envelope time must be a finite context time.');
    return Math.max(now, time ?? now);
  }
}

/** An effect of Tone.js fully wet inside a blend of WebMusic's, so that `wet` and `dry` mean what they mean in a native recipe. */
function blended(context: BaseAudioContext, tone: ToneModule, node: ToneNode, levels: {wet: number; dry: number; drive?: number}, own: Record<string, AudioParam> = {}): EffectNodes {
  const {input: into, output: from, dispose} = wrap(tone, context, node);
  const input = context.createGain(), wet = context.createGain(), dry = context.createGain(), output = context.createGain();
  wet.gain.value = levels.wet;
  dry.gain.value = levels.dry;
  into.gain.value = levels.drive ?? 1;
  const edges = [[input, into], [from, wet], [wet, output], [input, dry], [dry, output]] as const;
  for (const [source, destination] of edges) source.connect(destination);
  let done = false;
  return {
    input, output, params: {...own, ...(levels.drive === undefined ? {} : {drive: into.gain}), wet: wet.gain, dry: dry.gain},
    dispose: () => {
      if (done) return;
      done = true;
      runAll([() => input.disconnect(into), () => input.disconnect(dry), () => dry.disconnect(output), () => wet.disconnect(output), dispose]);
    },
  };
}

/** The descriptors of a native recipe, for the parameters given. */
const like = (recipe: Effect, ...names: string[]): NonNullable<Effect['parameterDescriptors']> =>
  Object.freeze(Object.fromEntries(names.map(name => [name, recipe.parameterDescriptors![name]!])));

/**
 * Tone.js as a provider of blocks: `toneBlocks(Tone)`, with Tone.js from
 * `import * as Tone from 'tone'`. Its functions take the options of
 * `nativeBlocks` and give blocks with the same parameters. `block()` and
 * `effect()` take every other node of Tone.js. Set a parameter through the
 * block, not through the Tone.js node: Tone.js does not see what WebMusic
 * writes, and its own `value` is then out of date.
 */
export function toneBlocks(tone: ToneModule): ToneBlocks {
  if (typeof tone?.Context !== 'function' || typeof tone.connect !== 'function') {
    throw new TypeError("toneBlocks() is given Tone.js: import * as Tone from 'tone', then toneBlocks(Tone).");
  }
  const contexts = new WeakMap<BaseAudioContext, ToneContext>();
  /** A class of Tone.js, which an application that keeps its bundle small may not have given. */
  const classOf = (name: Exclude<keyof ToneModule, 'Context' | 'connect'>): Made<ToneNode> => {
    const constructor = tone[name];
    if (typeof constructor !== 'function') throw new TypeError(`toneBlocks() was not given Tone.${name}, which this block is made of.`);
    return constructor;
  };
  const contextOf = <C extends ToneContext>(context: BaseAudioContext): C => {
    let made = contexts.get(context);
    if (!made) {
      made = contextAround(tone, context);
      giveHold(made);
      contexts.set(context, made);
    }
    return made as C;
  };
  const make = <T extends ToneNode>(name: Exclude<keyof ToneModule, 'Context' | 'connect'>, context: BaseAudioContext, options: object): T =>
    new (classOf(name))({context: contextOf(context), ...options}) as T;
  /** Wrap a node with its parameters; what was made is taken down again where one of them fails. */
  const build = <B extends AudioBlock>(context: BaseAudioContext, node: ToneNode, finish: (wrapped: Wrapped) => B, hasInput = true): B => {
    const wrapped = wrap(tone, context, node, hasInput);
    try { return finish(wrapped); }
    catch (error) { try { wrapped.dispose(); } catch { /* The failure to build is the error to report. */ } throw error; }
  };
  const withParameters = <P extends Record<string, ParamHandle>>(context: BaseAudioContext, node: ToneNode, parameters: () => P, range?: Readonly<{min: number; max: number}>) =>
    build(context, node, (wrapped) => {
      const made = parameters();
      return Object.assign(new ToneBlock(context, wrapped, Object.values(made), true, range), made);
    });
  const any = (label: string): BlockParameter => ({label, unit: 'native', range: {min: -LARGEST, max: LARGEST}});

  const provider: ToneBlocks = {
    name: 'tone',
    contextOf,
    oscillator(context, options = {}) {
      checkWave(options.type, options.partials);
      const top = context.sampleRate / 2, frequency = option('frequency', options.frequency, 440, 0, top), detune = option('detune', options.detune, 0, -153_600, 153_600);
      const wave = options.partials ? {type: 'custom', partials: [...options.partials]} : {type: options.type ?? 'sine'};
      classOf('Oscillator');
      const parameters = {
        frequency: blockParameter(context, 'frequency', frequency, {label: 'Frequency', unit: 'Hz', range: {min: 0, max: top}, displayRange: {min: 0, max: Math.min(12_000, top)}}),
        detune: blockParameter(context, 'detune', detune, {label: 'Detune', unit: 'cents', range: {min: -153_600, max: 153_600}, displayRange: {min: -1200, max: 1200}}),
      };
      return Object.assign(new ToneSource(context, () => {
        const node = make<Scheduled>('Oscillator', context, wave);
        return {node, bindings: Object.entries(parameters).map(([name, handle]) => handle.bindAudioParam(context, nativeParam(node, name), {lazy: true}))};
      }, Object.values(parameters)), parameters) satisfies OscillatorBlock;
    },
    noise(context, options = {}) {
      checkNoise(options.type);
      if (options.seed !== undefined) throw new TypeError('The noise of Tone.js takes no seed. Use nativeBlocks.noise() for one that repeats.');
      classOf('Noise');
      return new ToneSource(context, () => ({node: make<Scheduled>('Noise', context, {type: options.type ?? 'white'}), bindings: []}));
    },
    constant(context, options = {}) {
      const value = option('value', options.value, 0), node = make('Signal', context, {value});
      return build(context, node, (wrapped) => {
        const parameters = {value: blockParameter(context, 'value', value, any('Value'), nativeParam(node, 'input'))};
        return Object.assign(new ToneBlock(context, wrapped, Object.values(parameters), false), parameters);
      }, false);
    },
    add(context, options = {}) {
      const value = option('value', options.value, 0), node = make('Add', context, {value});
      return withParameters(context, node, () => ({value: blockParameter(context, 'value', value, any('Value'), nativeParam(node, 'addend'))}));
    },
    multiply(context, options = {}) {
      const value = option('factor', options.factor, 1), node = make('Multiply', context, {value});
      return withParameters(context, node, () => ({factor: blockParameter(context, 'factor', value, {...any('Factor'), unit: 'ratio'}, nativeParam(node, 'factor'))}));
    },
    scale(context, options = {}) {
      const {slope, offset, range} = scaleLine(options);
      return build(context, inRow(() => make('Multiply', context, {value: slope}), () => make('Add', context, {value: offset})).node,
        wrapped => new ToneBlock(context, wrapped, [], true, range));
    },
    abs(context, options = {}) {
      const max = option('max', options.max, 1, Number.MIN_VALUE);
      return scaled(context, make('Abs', context, {}), max, max);
    },
    power(context, options = {}) {
      const max = option('max', options.max, 1, Number.MIN_VALUE), exponent = option('exponent', options.exponent, 2, 0);
      return scaled(context, make('Pow', context, {value: exponent}), max, max ** exponent);
    },
    compare(context, options = {}) {
      const value = option('threshold', options.threshold, 0), node = make('GreaterThan', context, {value});
      return withParameters(context, node, () => ({threshold: blockParameter(context, 'threshold', value, any('Threshold'), nativeParam(node, 'comparator'))}), {min: 0, max: 1});
    },
    filter(context, options = {}): FilterBlock {
      const values = filterValues(context, options), {type, frequency, Q, gain, detune, stages} = values;
      // Tone.js calls three filters in a row -48 and four -96; each is 12 dB an octave steep.
      const rolloff = ({1: -12, 2: -24, 4: -96} as const)[Math.min(4, stages) as 1 | 2 | 4];
      // It refuses a Q below 0, which for a lowpass is one in decibels. The parameter writes the real one.
      const one = () => make('Filter', context, {type, frequency, Q: Math.max(0, Q), gain, detune, rolloff});
      const {node, parts} = inRow(...Array.from({length: Math.max(1, stages / 4)}, () => one));
      const targets = (name: string) => parts.map(part => nativeParam(part, name));
      return withParameters(context, node, () => filterParameters(context, values, {
        frequency: targets('frequency'), Q: targets('Q'), gain: targets('gain'), detune: targets('detune'),
      }));
    },
    delay(context, options = {}): DelayBlock {
      const {time, maxTime} = delayValues(options), node = make('Delay', context, {delayTime: time, maxDelay: maxTime});
      return withParameters(context, node, () => ({time: blockParameter(context, 'time', time, {label: 'Time', unit: 's', range: {min: 0, max: maxTime}}, nativeParam(node, 'delayTime'))}));
    },
    envelope(context, options = {}) {
      // Tone.js leaves out a stage of no length: without a decay it would stay at the top, and without a release go on with what is planned.
      const stages = envelopeStages(options), least = 1 / context.sampleRate;
      const node = make<Struck>('AmplitudeEnvelope', context, {...stages, decay: Math.max(least, stages.decay), release: Math.max(least, stages.release)});
      return build(context, node, wrapped => new ToneEnvelope(context, wrapped, node, stages));
    },
    gain(context, options = {}): GainBlock {
      const gain = option('gain', options.gain, 1), node = make('Gain', context, {gain});
      return withParameters(context, node, () => ({gain: gainParameter(context, gain, nativeParam(node, 'gain'))}));
    },
    panner(context, options = {}): PannerBlock {
      const pan = option('pan', options.pan, 0, -1, 1), node = make<ToneNode & {channelCount: number; channelCountMode: string}>('Panner', context, {pan});
      // It mixes its input to one channel, which a sound of two does not come back from.
      node.channelCount = 2;
      node.channelCountMode = 'clamped-max';
      return withParameters(context, node, () => ({pan: panParameter(context, pan, nativeParam(node, 'pan'))}));
    },
    crossFade(context, options = {}): CrossFadeBlock {
      const value = option('fade', options.fade, 0.5, 0, 1);
      const node = make<ToneNode & {readonly a: unknown; readonly b: unknown}>('CrossFade', context, {fade: value});
      return build(context, node, (wrapped) => {
        const b = context.createGain();
        tone.connect(wrapped.input, node.a);
        tone.connect(b, node.b);
        const fade = fadeParameter(context, value, nativeParam(node, 'fade'));
        return Object.assign(new ToneBlock(context, wrapped, [fade], true, undefined, () => b.disconnect()), {a: wrapped.input, b, fade});
      }, false);
    },
    compressor(context, options = {}): CompressorBlock {
      const values: CompressorOptions = {threshold: options.threshold ?? -24, knee: options.knee ?? 30, ratio: options.ratio ?? 12, attack: options.attack ?? 0.003, release: options.release ?? 0.25};
      const node = make('Compressor', context, values);
      return withParameters(context, node, () => compressorParameters(context, values, {
        threshold: nativeParam(node, 'threshold'), knee: nativeParam(node, 'knee'), ratio: nativeParam(node, 'ratio'), attack: nativeParam(node, 'attack'), release: nativeParam(node, 'release'),
      }));
    },
    limiter(context, options = {}): LimiterBlock {
      const node = make('Limiter', context, {threshold: options.threshold ?? -3});
      return withParameters(context, node, () => ({threshold: limiterParameter(context, options, nativeParam(node, 'threshold'))}));
    },
    gate(context, options = {}) {
      return withParameters(context, make('Gate', context, gateValues(options)), () => ({}));
    },
    effects: Object.freeze<EffectProvider>({
      delay(options = {}) {
        const seconds = Math.min(LONGEST_DELAY, Math.max(0, option('delaySeconds', options.delaySeconds, 0.25))), maxDelay = Math.min(LONGEST_DELAY, Math.max(1, seconds + 1));
        const feedback = option('feedback', options.feedback, 0.3), {wet = 0.3, dry = 1} = options;
        return {label: 'Delay', parameterDescriptors: like(delayEffect(options), 'time', 'feedback', 'wet', 'dry'), createAudioNodes: (context) => {
          const node = make('FeedbackDelay', context, {delayTime: seconds, maxDelay, wet: 1});
          const params = {time: nativeParam(node, 'delayTime'), feedback: nativeParam(node, 'feedback')};
          // Tone.js refuses a feedback that turns the sound over or grows, which its nodes play as the native ones do.
          params.feedback.value = feedback;
          return blended(context, tone, node, {wet, dry}, params);
        }};
      },
      reverb(options = {}) {
        const seconds = Math.min(LONGEST_TAIL, Math.max(0.1, option('seconds', options.seconds, 1.8))), {wet = 0.28, dry = 0.82} = options;
        return {label: 'Reverb', parameterDescriptors: like(reverbEffect(options), 'wet', 'dry'), createAudioNodes: context =>
          blended(context, tone, make('Reverb', context, {decay: seconds, preDelay: 0, wet: 1}), {wet, dry})};
      },
      chorus(options = {}) {
        const {delaySeconds = 0.025, depth = 0.005, wet = 0.5} = options, frequency = option('frequency', options.frequency, 0.8, 0);
        return {label: 'Chorus', parameterDescriptors: like(chorusEffect(options), 'rate', 'wet'), createAudioNodes: (context) => {
          const node = make<ToneNode & {start(time: number): unknown}>('Chorus', context, {
            frequency, delayTime: delaySeconds * 1000, depth: delaySeconds > 0 ? Math.min(1, depth / delaySeconds) : 0, feedback: 0, spread: 0, wet: 1,
          });
          node.start(context.currentTime);
          const nodes = blended(context, tone, node, {wet, dry: 1}, {rate: nativeParam(node, 'frequency')});
          // The native chorus has no dry parameter: its input always passes.
          const {dry: _dry, ...params} = nodes.params!;
          return {...nodes, params};
        }};
      },
      distortion(options = {}) {
        const {amount = 0.4, oversample = '2x', drive = 1, wet = 1, dry = 0} = options;
        return {label: 'Distortion', parameterDescriptors: like(distortionEffect(options), 'drive', 'wet', 'dry'), createAudioNodes: context =>
          blended(context, tone, make('Distortion', context, {distortion: amount, oversample, wet: 1}), {wet, dry, drive})};
      },
    }),
    block(context, build_, options = {}) {
      const parameters = described(options.parameters), node = checked(build_(contextOf(context)), context);
      return withParameters(context, node, () => Object.fromEntries(Object.entries(parameters).map(([name, own]) => {
        const target = nativeParam(node, name), range = own.range ?? rangeOf(target), value = heldValue(target, range);
        return [name, blockParameter(context, name, value, fitDisplayRange({id: name, unit: 'native', defaultValue: value, ...own, range}), target)];
      })));
    },
    effect(build_, options = {}) {
      const parameters = described(options.parameters);
      return {
        ...(options.label === undefined ? {} : {label: options.label}),
        parameterDescriptors: Object.freeze(parameters),
        createAudioNodes: (context) => {
          const node = checked(build_(contextOf(context)), context), {input, output, dispose} = wrap(tone, context, node);
          try {
            return {input, output, dispose, params: Object.fromEntries(Object.keys(parameters).map(name => [name, nativeParam(node, name)]))};
          } catch (error) { try { dispose(); } catch { /* The missing parameter is the error to report. */ } throw error; }
        },
      };
    },
  };

  /** Several nodes one after the other, as one. */
  function inRow(...makers: ReadonlyArray<() => ToneNode>): {node: ToneRow; parts: readonly ToneNode[]} {
    const parts: ToneNode[] = [];
    const dispose = () => runAll(parts.map(part => () => { part.dispose(); }));
    try {
      for (const maker of makers) {
        parts.push(maker());
        if (parts.length > 1) tone.connect(parts[parts.length - 2], parts[parts.length - 1]);
      }
    } catch (error) { try { dispose(); } catch { /* The failure to build is the error to report. */ } throw error; }
    const first = parts[0]!, last = parts[parts.length - 1]!;
    if (parts.length === 1) return {node: first, parts};
    return {parts, node: {connect: destination => last.connect(destination), disconnect: destination => last.disconnect(destination), dispose, first}};
  }

  /** A shaper of Tone.js reads from -1 to 1: a wider input is made smaller before it and its result larger after. */
  function scaled(context: BaseAudioContext, node: ToneNode, max: number, top: number): AudioBlock {
    return build(context, node, (wrapped) => {
      wrapped.input.gain.value = 1 / max;
      wrapped.output.gain.value = top;
      return new ToneBlock(context, wrapped, [], true, {min: 0, max: top});
    });
  }
  return Object.freeze(provider);
}

const rangeOf = (param: AudioParam): {min: number; max: number} => ({
  min: Number.isFinite(param.minValue) ? param.minValue : -LARGEST, max: Number.isFinite(param.maxValue) ? param.maxValue : LARGEST,
});

function checked(node: ToneNode, context: BaseAudioContext): ToneNode {
  if (['connect', 'disconnect', 'dispose'].some(name => typeof (node as unknown as Record<string, unknown> | undefined)?.[name] !== 'function')) {
    throw new TypeError('The function has to return a node of Tone.js.');
  }
  const raw = (node as {context?: {rawContext?: unknown}}).context?.rawContext;
  if (raw !== undefined && raw !== context) {
    try { node.dispose(); } catch { /* The refusal is the error to report. */ }
    throw new Error('This Tone.js node belongs to another AudioContext. Make it in the one that is given: (context) => new Tone.Phaser({context}).');
  }
  return node;
}
