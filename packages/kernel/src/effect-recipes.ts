// ============================================================================
// The effects both families insert (DEC-158): eleven lazy recipes built from
// Web Audio nodes alone, with the parameters a panel turns and how far it
// sweeps them. Score's `Effect.*` and Audio's effect functions are these
// recipes under their own names, and `<score-effect>` and `<audio-effect>`
// read the same `type` and attributes through `effectFromAttributes`, so an
// insert sounds, reads and is offered alike on either side.
//
// A recipe touches no AudioContext until `createAudioNodes`. A graph of more
// than one node owns only the edges it made: `dispose()` takes them down and
// stops its oscillators, and leaves any branch a host added to its nodes.
// ============================================================================

import type {ParamDescriptor} from './module/parameter';
import type {Effect, EffectNodes} from './effect-chain';

/** The `type` values an effect declaration accepts, in the order a list shows them. */
export const EFFECT_TYPES = Object.freeze([
  'gain', 'panner', 'filter', 'delay', 'reverb', 'compressor', 'limiter', 'tremolo', 'chorus', 'distortion', 'bitcrusher',
] as const);
/** One of `EFFECT_TYPES`: the name of a built-in effect recipe. */
export type EffectType = typeof EFFECT_TYPES[number];

/** The attributes an effect declaration reads besides `target`. */
export const EFFECT_ATTRIBUTES = Object.freeze([
  'type', 'gain', 'pan', 'frequency', 'q', 'filter-type', 'time', 'feedback',
  'wet', 'dry', 'seconds', 'decay', 'threshold', 'ratio', 'knee', 'attack',
  'release', 'depth', 'amount', 'bits', 'drive',
] as const);

/** The filter shapes `filterEffect` and the `filter-type` attribute accept. */
export const EFFECT_FILTER_TYPES = Object.freeze([
  'lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass',
] as const);

/**
 * Options of `filterEffect`: the biquad shape, its frequency in hertz, its Q and,
 * for shelves and peaks, its gain in decibels.
 */
export interface FilterEffectOptions {
  type?: BiquadFilterType;
  /** Hz, default 1000. */
  frequency?: number;
  /** Default 1. */
  Q?: number;
  /** dB, for the shelving and peaking shapes. */
  gain?: number;
}

/**
 * Options of `delayEffect`: the delay in seconds, the feedback, and the levels of
 * the echoes and of the untouched signal.
 */
export interface DelayEffectOptions {
  /** Seconds from 0 to 179, default 0.25. */
  delaySeconds?: number;
  /** Linear, default 0.3. */
  feedback?: number;
  /** Linear level of the echoes, default 0.3. */
  wet?: number;
  /** Linear level of the untouched signal, default 1. */
  dry?: number;
}

/** Options of `reverbEffect`: the length and decay of the room's tail, and the wet and dry levels. */
export interface ReverbEffectOptions {
  /** Length of the room's tail in seconds, from 0.1 to 60, default 1.8. */
  seconds?: number;
  /** How fast the tail dies away, at least 0.1, default 2.2. */
  decay?: number;
  /** Linear, default 0.28. */
  wet?: number;
  /** Linear, default 0.82. */
  dry?: number;
}

/**
 * Options of `compressorEffect`: threshold and knee in decibels, ratio, attack and
 * release; a value left out keeps the node's default.
 */
export interface CompressorEffectOptions {
  /** dB. Unset values keep the node's own defaults (-24 dB, 30 dB knee, 12:1, 3 ms, 250 ms). */
  threshold?: number;
  knee?: number;
  ratio?: number;
  attack?: number;
  release?: number;
}

/** Options of `limiterEffect`: the ceiling in decibels and the release in seconds. */
export interface LimiterEffectOptions {
  /** dB, default -3. */
  threshold?: number;
  /** Seconds, default 0.1. */
  release?: number;
}

/** Options of `tremoloEffect`: the rate in hertz and the depth from 0 to 1. */
export interface TremoloEffectOptions {
  /** Hz, default 5. */
  frequency?: number;
  /**
   * How far the level falls at each trough, 0…1: 0 leaves the signal as it
   * is, 1 takes it down to silence. Default 0.5, which halves it.
   */
  depth?: number;
}

/** Options of `chorusEffect`: the delay and its sweep in seconds, the rate in hertz, and the wet level. */
export interface ChorusEffectOptions {
  /** Seconds, default 0.025. */
  delaySeconds?: number;
  /** Seconds of sweep, default 0.005. */
  depth?: number;
  /** Hz, default 0.8. */
  frequency?: number;
  /** Linear, default 0.5. */
  wet?: number;
}

/**
 * Options of `distortionEffect`: the curve's amount, oversampling, the drive into
 * the shaper, and the wet and dry levels.
 */
export interface DistortionEffectOptions {
  /** Shape of the curve, default 0.4. */
  amount?: number;
  oversample?: OverSampleType;
  /** Linear gain into the shaper, default 1: more drive saturates harder. */
  drive?: number;
  /** Linear level of the distorted signal, default 1. */
  wet?: number;
  /** Linear level of the untouched signal, default 0. */
  dry?: number;
}

/** Options of `bitcrusherEffect`: the bit depth, and the wet and dry levels. */
export interface BitcrusherEffectOptions {
  /** Bit depth 1–16, default 6: fewer bits sound crunchier. */
  bits?: number;
  /** Linear level of the crushed signal, default 1. */
  wet?: number;
  /** Linear level of the untouched signal, default 0. */
  dry?: number;
}

/** A delay line of Web Audio is shorter than three minutes; here is room for a second more than the delay. */
const LONGEST_DELAY = 179;
/** A browser computes a convolution of this many seconds in less than one, and holds it in some 250 MB. */
const LONGEST_TAIL = 60;

type Descriptor = Partial<Omit<ParamDescriptor, 'id'>>;
type Descriptors = Readonly<Record<string, Descriptor>>;

const sweep = (unit: string, min: number, max: number, step: number, defaultValue: number, extra: Descriptor = {}): Descriptor =>
  ({unit, displayRange: {min, max}, step, defaultValue, ...extra});

function recipe(label: string, descriptors: Descriptors, build: (context: BaseAudioContext) => EffectNodes): Effect {
  return {label, parameterDescriptors: Object.freeze(descriptors), createAudioNodes: build};
}

/** Connect `edges` in order; undo the ones made if one fails, and return what takes them down. */
function ownEdges(edges: ReadonlyArray<readonly [AudioNode, AudioNode | AudioParam]>): () => void {
  const made: Array<readonly [AudioNode, AudioNode | AudioParam]> = [];
  try {
    for (const edge of edges) {
      // Registered before connecting: a custom connect() may commit the route and still throw.
      made.push(edge);
      edge[0].connect(edge[1] as AudioNode);
    }
  } catch (error) {
    for (const [source, destination] of made.reverse()) {
      try { source.disconnect(destination as AudioNode); } catch { /* The connect failure stays the error. */ }
    }
    throw error;
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    let failure: unknown;
    for (const [source, destination] of [...made].reverse()) {
      try { source.disconnect(destination as AudioNode); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  };
}

function stop(oscillator: OscillatorNode): void {
  try { oscillator.stop(); } catch { /* Already stopped, or never started. */ }
}

/** Take the edges down and stop the oscillators; the first failure is thrown after every step was tried. */
function disposer(release: () => void, oscillators: readonly OscillatorNode[] = []): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    let failure: unknown;
    try { release(); } catch (error) { failure = error; }
    for (const oscillator of oscillators) stop(oscillator);
    if (failure !== undefined) throw failure;
  };
}

/** A gain stage. */
export function gainEffect(value = 1): Effect {
  return recipe('Gain', {gain: sweep('linear-gain', 0, 2, 0.01, value)}, (context) => {
    const gain = context.createGain();
    gain.gain.value = value;
    return {input: gain, output: gain, params: {gain: gain.gain}};
  });
}

/** A stereo panner, -1 left to 1 right. */
export function pannerEffect(pan = 0): Effect {
  const position = Math.max(-1, Math.min(1, pan));
  return recipe('Panner', {pan: sweep('pan', -1, 1, 0.01, position)}, (context) => {
    const panner = context.createStereoPanner();
    panner.pan.value = position;
    return {input: panner, output: panner, params: {pan: panner.pan}};
  });
}

/** A biquad filter, lowpass by default. */
export function filterEffect(options: FilterEffectOptions = {}): Effect {
  const shape = options.type ?? 'lowpass';
  return recipe('Filter', {
    frequency: sweep('Hz', 20, 12_000, 1, options.frequency ?? 1000),
    Q: sweep(shape === 'lowpass' || shape === 'highpass' ? 'dB' : 'ratio', 0.1, 20, 0.1, options.Q ?? 1),
    gain: sweep('dB', -24, 24, 0.1, options.gain ?? 0),
  }, (context) => {
    const filter = context.createBiquadFilter();
    filter.type = shape;
    filter.frequency.value = options.frequency ?? 1000;
    filter.Q.value = options.Q ?? 1;
    if (options.gain != null) filter.gain.value = options.gain;
    return {input: filter, output: filter, params: {frequency: filter.frequency, Q: filter.Q, gain: filter.gain}};
  });
}

/** A feedback delay with its echoes mixed over the untouched signal. */
export function delayEffect(options: DelayEffectOptions = {}): Effect {
  const seconds = Math.min(LONGEST_DELAY, Math.max(0, options.delaySeconds ?? 0.25)), most = Math.min(LONGEST_DELAY, Math.max(1, seconds + 1));
  return recipe('Delay', {
    time: sweep('s', 0, 1, 0.01, seconds, {range: {min: 0, max: most}}),
    feedback: sweep('linear-gain', 0, 0.95, 0.01, options.feedback ?? 0.3),
    wet: sweep('linear-gain', 0, 1, 0.01, options.wet ?? 0.3),
    dry: sweep('linear-gain', 0, 1, 0.01, options.dry ?? 1),
  }, (context) => {
    const input = context.createGain();
    const output = context.createGain();
    const delay = context.createDelay(most);
    delay.delayTime.value = seconds;
    const feedback = context.createGain();
    feedback.gain.value = options.feedback ?? 0.3;
    const wet = context.createGain();
    wet.gain.value = options.wet ?? 0.3;
    const dry = context.createGain();
    dry.gain.value = options.dry ?? 1;
    const release = ownEdges([[input, dry], [dry, output], [input, delay], [delay, feedback], [feedback, delay], [delay, wet], [wet, output]]);
    return {input, output, params: {time: delay.delayTime, feedback: feedback.gain, wet: wet.gain, dry: dry.gain}, dispose: disposer(release)};
  });
}

/** A convolution room, its impulse a decaying noise tail. */
export function reverbEffect(options: ReverbEffectOptions = {}): Effect {
  return recipe('Reverb', {
    wet: sweep('linear-gain', 0, 1, 0.01, options.wet ?? 0.28),
    dry: sweep('linear-gain', 0, 1, 0.01, options.dry ?? 0.82),
  }, (context) => {
    const input = context.createGain();
    const output = context.createGain();
    const dry = context.createGain();
    dry.gain.value = options.dry ?? 0.82;
    const wet = context.createGain();
    wet.gain.value = options.wet ?? 0.28;
    const convolver = context.createConvolver();
    convolver.buffer = reverbImpulse(context, options);
    const release = ownEdges([[input, dry], [dry, output], [input, convolver], [convolver, wet], [wet, output]]);
    return {input, output, params: {wet: wet.gain, dry: dry.gain}, dispose: disposer(release)};
  });
}

/** A dynamics compressor. */
export function compressorEffect(options: CompressorEffectOptions = {}): Effect {
  return recipe('Compressor', {
    threshold: sweep('dB', -60, 0, 0.1, options.threshold ?? -24),
    knee: sweep('dB', 0, 40, 0.1, options.knee ?? 30),
    ratio: sweep('ratio', 1, 20, 0.1, options.ratio ?? 12),
    attack: sweep('s', 0, 1, 0.001, options.attack ?? 0.003),
    release: sweep('s', 0, 1, 0.01, options.release ?? 0.25),
  }, (context) => {
    const compressor = context.createDynamicsCompressor();
    if (options.threshold != null) compressor.threshold.value = options.threshold;
    if (options.knee != null) compressor.knee.value = options.knee;
    if (options.ratio != null) compressor.ratio.value = options.ratio;
    if (options.attack != null) compressor.attack.value = options.attack;
    if (options.release != null) compressor.release.value = options.release;
    return {input: compressor, output: compressor, params: {
      threshold: compressor.threshold, knee: compressor.knee, ratio: compressor.ratio, attack: compressor.attack, release: compressor.release,
    }};
  });
}

/** A brick-wall limiter: a compressor at 20:1 with no knee and a fast attack. */
export function limiterEffect(options: LimiterEffectOptions = {}): Effect {
  return recipe('Limiter', {
    threshold: sweep('dB', -60, 0, 0.1, options.threshold ?? -3),
    ratio: sweep('ratio', 1, 20, 0.1, 20),
  }, (context) => {
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = options.threshold ?? -3;
    compressor.knee.value = 0;
    compressor.ratio.value = 20;
    compressor.attack.value = 0.002;
    compressor.release.value = options.release ?? 0.1;
    return {input: compressor, output: compressor, params: {threshold: compressor.threshold, ratio: compressor.ratio}};
  });
}

/**
 * A tremolo: the level falls and rises at `frequency`, between the signal as
 * it is and `depth` of the way down to silence. The level never goes below
 * zero, so the signal is never turned over, and the one `depth` parameter
 * sets the whole fall: turning it moves nothing else.
 */
export function tremoloEffect(options: TremoloEffectOptions = {}): Effect {
  const depth = Math.max(0, Math.min(1, options.depth ?? 0.5));
  return recipe('Tremolo', {
    rate: sweep('Hz', 0.1, 12, 0.1, options.frequency ?? 5),
    depth: sweep('linear-gain', 0, 1, 0.01, depth),
  }, (context) => {
    const vca = context.createGain();
    vca.gain.value = 1;
    const oscillator = context.createOscillator();
    oscillator.frequency.value = options.frequency ?? 5;
    // The oscillator's swing, -1…1, moved to -1…0: the share of the depth taken off the level at each moment.
    const fall = context.createWaveShaper();
    fall.curve = tremoloCurve();
    const amount = context.createGain();
    amount.gain.value = depth;
    const release = ownEdges([[oscillator, fall], [fall, amount], [amount, vca.gain]]);
    oscillator.start();
    return {input: vca, output: vca, params: {rate: oscillator.frequency, depth: amount.gain}, dispose: disposer(release, [oscillator])};
  });
}

/** The line a tremolo's oscillator is read through: -1 at its trough, 0 at its crest, straight between. */
function tremoloCurve() {
  const curve = new Float32Array(new ArrayBuffer(2 * Float32Array.BYTES_PER_ELEMENT));
  curve[0] = -1;
  curve[1] = 0;
  return curve;
}

/** A chorus: a short delay swept by a slow oscillator, mixed over the untouched signal. */
export function chorusEffect(options: ChorusEffectOptions = {}): Effect {
  return recipe('Chorus', {
    rate: sweep('Hz', 0.1, 12, 0.1, options.frequency ?? 0.8),
    depth: sweep('s', 0, 0.02, 0.001, options.depth ?? 0.005),
    wet: sweep('linear-gain', 0, 1, 0.01, options.wet ?? 0.5),
  }, (context) => {
    const input = context.createGain();
    const output = context.createGain();
    const delay = context.createDelay(1);
    delay.delayTime.value = options.delaySeconds ?? 0.025;
    const oscillator = context.createOscillator();
    oscillator.frequency.value = options.frequency ?? 0.8;
    const modulation = context.createGain();
    modulation.gain.value = options.depth ?? 0.005;
    const wet = context.createGain();
    wet.gain.value = options.wet ?? 0.5;
    const release = ownEdges([[oscillator, modulation], [modulation, delay.delayTime], [input, output], [input, delay], [delay, wet], [wet, output]]);
    oscillator.start();
    return {input, output, params: {rate: oscillator.frequency, depth: modulation.gain, wet: wet.gain}, dispose: disposer(release, [oscillator])};
  });
}

/** A shaper inside a wet/dry mix, with an optional drive before it, so its level and blend are live. */
function shaperMix(context: BaseAudioContext, shaper: WaveShaperNode, options: {drive?: number; wet?: number; dry?: number}, drive: boolean): EffectNodes {
  const input = context.createGain();
  const output = context.createGain();
  const wet = context.createGain();
  const dry = context.createGain();
  wet.gain.value = options.wet ?? 1;
  dry.gain.value = options.dry ?? 0;
  const pre = drive ? context.createGain() : undefined;
  if (pre) pre.gain.value = options.drive ?? 1;
  const release = ownEdges([
    ...(pre ? [[input, pre], [pre, shaper]] as const : [[input, shaper]] as const),
    [shaper, wet], [wet, output], [input, dry], [dry, output],
  ]);
  return {input, output, params: {...(pre ? {drive: pre.gain} : {}), wet: wet.gain, dry: dry.gain}, dispose: disposer(release)};
}

/** A wave-shaping distortion, its drive and blend live. */
export function distortionEffect(options: DistortionEffectOptions = {}): Effect {
  return recipe('Distortion', {
    drive: sweep('linear-gain', 0, 4, 0.01, options.drive ?? 1),
    wet: sweep('linear-gain', 0, 1, 0.01, options.wet ?? 1),
    dry: sweep('linear-gain', 0, 1, 0.01, options.dry ?? 0),
  }, (context) => {
    const shaper = context.createWaveShaper();
    shaper.curve = distortionCurve(options.amount ?? 0.4);
    shaper.oversample = options.oversample ?? '2x';
    return shaperMix(context, shaper, options, true);
  });
}

/** A bit crusher: the signal stepped to `bits` of depth. */
export function bitcrusherEffect(options: BitcrusherEffectOptions = {}): Effect {
  return recipe('Bitcrusher', {
    wet: sweep('linear-gain', 0, 1, 0.01, options.wet ?? 1),
    dry: sweep('linear-gain', 0, 1, 0.01, options.dry ?? 0),
  }, (context) => {
    const shaper = context.createWaveShaper();
    shaper.curve = bitcrushCurve(options.bits ?? 6);
    return shaperMix(context, shaper, options, false);
  });
}

/** The transfer curve a bit crusher steps the signal through. */
export function bitcrushCurve(bits: number) {
  const steps = Math.max(2, Math.pow(2, Math.max(1, Math.min(16, bits))));
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  for (let index = 0; index < samples; index += 1) {
    const input = (index * 2) / (samples - 1) - 1;
    curve[index] = Math.round(((input + 1) / 2) * (steps - 1)) / (steps - 1) * 2 - 1;
  }
  return curve;
}

/** The transfer curve a distortion bends the signal through. */
export function distortionCurve(amount: number) {
  const strength = amount * 100;
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  for (let index = 0; index < samples; index += 1) {
    const input = (index * 2) / (samples - 1) - 1;
    curve[index] = ((3 + strength) * input * 20 * (Math.PI / 180)) / (Math.PI + strength * Math.abs(input));
  }
  return curve;
}

/** The tail a reverb convolves the signal with: stereo noise that dies away over `seconds`, from 0.1 to 60, by `decay`. */
export function reverbImpulse(context: BaseAudioContext, options: Pick<ReverbEffectOptions, 'seconds' | 'decay'> = {}): AudioBuffer {
  const seconds = Math.min(LONGEST_TAIL, Math.max(0.1, options.seconds ?? 1.8));
  const decay = Math.max(0.1, options.decay ?? 2.2);
  const length = Math.max(1, Math.floor(context.sampleRate * seconds));
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < impulse.numberOfChannels; channel += 1) {
    const data = impulse.getChannelData(channel);
    // The level falls in straight pieces of about a millisecond: a power for every sample of a long tail would hold the page.
    for (let index = 0, level = 1; index < length;) {
      const end = Math.min(length, index + 64), next = Math.pow(1 - end / length, decay), step = (next - level) / (end - index);
      for (; index < end; index += 1, level += step) data[index] = (Math.random() * 2 - 1) * level;
      level = next;
    }
  }
  return impulse;
}

/** Which attribute sets each parameter, where its name differs. */
const PARAMETER_ATTRIBUTE: Readonly<Record<string, string>> = {Q: 'q', rate: 'frequency'};

/** What an effect declaration builds from its attributes: its type, its recipe, and the parameters a panel turns. */
export interface DeclaredEffect {
  readonly type: EffectType;
  readonly recipe: Effect;
  /**
   * Each parameter's name, unit, step and range. The range is the recipe's
   * sweep, widened to hold a value an attribute set outside it, so a declared
   * value is never clamped by its own panel.
   */
  readonly parameterDescriptors: Descriptors;
}

/**
 * Read an effect declaration — `<score-effect>`, `<audio-effect>` or a host's
 * own — from its attributes. `read(name)` returns an attribute's text or
 * `null`; `owner` names the declaration in the errors thrown for an unknown
 * `type` or `filter-type` or a number that is not finite. Building is lazy:
 * nothing touches an AudioContext.
 */
export function effectFromAttributes(read: (name: string) => string | null, owner = 'effect'): DeclaredEffect {
  const number = (name: string): number | undefined => {
    const raw = read(name);
    if (raw === null) return undefined;
    const value = Number(raw);
    if (!raw.trim() || !Number.isFinite(value)) throw new TypeError(`${owner} ${name} must be a finite number.`);
    return value;
  };
  const type = read('type') ?? 'gain';
  let recipe: Effect;
  switch (type) {
    case 'gain': recipe = gainEffect(number('gain')); break;
    case 'panner': recipe = pannerEffect(number('pan')); break;
    case 'filter': {
      const shape = read('filter-type') ?? 'lowpass';
      if (!(EFFECT_FILTER_TYPES as readonly string[]).includes(shape)) throw new TypeError(`Unknown ${owner} filter-type: ${shape}`);
      recipe = filterEffect({type: shape as BiquadFilterType, frequency: number('frequency'), Q: number('q'), gain: number('gain')});
      break;
    }
    case 'delay': recipe = delayEffect({delaySeconds: number('time'), feedback: number('feedback'), wet: number('wet'), dry: number('dry')}); break;
    case 'reverb': recipe = reverbEffect({seconds: number('seconds'), decay: number('decay'), wet: number('wet'), dry: number('dry')}); break;
    case 'compressor': recipe = compressorEffect({threshold: number('threshold'), ratio: number('ratio'), knee: number('knee'), attack: number('attack'), release: number('release')}); break;
    case 'limiter': recipe = limiterEffect({threshold: number('threshold'), release: number('release')}); break;
    case 'tremolo': recipe = tremoloEffect({frequency: number('frequency'), depth: number('depth')}); break;
    case 'chorus': recipe = chorusEffect({delaySeconds: number('time'), frequency: number('frequency'), depth: number('depth'), wet: number('wet')}); break;
    case 'distortion': recipe = distortionEffect({amount: number('amount'), drive: number('drive'), wet: number('wet'), dry: number('dry')}); break;
    case 'bitcrusher': recipe = bitcrusherEffect({bits: number('bits'), wet: number('wet'), dry: number('dry')}); break;
    default: throw new TypeError(`Unknown ${owner} type: ${type}`);
  }
  // A panel titles the insert by what it is.
  recipe.label = type;
  const parameterDescriptors: Record<string, Descriptor> = {};
  for (const [name, descriptor] of Object.entries(recipe.parameterDescriptors ?? {})) {
    const sweepRange = descriptor.displayRange ?? descriptor.range;
    if (!sweepRange) continue;
    let declared = number(PARAMETER_ATTRIBUTE[name] ?? name);
    // What the recipe cannot reach, it does not have.
    if (declared !== undefined && descriptor.range) declared = Math.min(descriptor.range.max, Math.max(descriptor.range.min, declared));
    parameterDescriptors[name] = {
      label: name,
      ...(descriptor.unit ? {unit: descriptor.unit} : {}),
      range: {min: declared === undefined ? sweepRange.min : Math.min(sweepRange.min, declared), max: declared === undefined ? sweepRange.max : Math.max(sweepRange.max, declared)},
      ...(descriptor.step !== undefined ? {step: descriptor.step} : {}),
    };
  }
  return Object.freeze({type: type as EffectType, recipe, parameterDescriptors: Object.freeze(parameterDescriptors)});
}
