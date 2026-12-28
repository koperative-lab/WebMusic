// What every building block is (DEC-234): a small piece of Web Audio with one
// input or none, one output, and parameters that are ParamHandles. A block
// needs no project, no Session and no module context. The AudioContext and
// every node it is connected to are borrowed; its own nodes, its parameters
// and the connections it made are released by `dispose()`, which is repeatable.

import type {ControlSignal, ParamMapping} from '../module/param-audio';
import {connectAudioEdge, cutNative} from '../module/audio-edges';
import {createConnectionLease, type ConnectionLease} from '../module/lease';
import {nativeRate} from '../module/native-rate';
import {ParamHandle, ParamSurface, type ParamDescriptor} from '../module/parameter';

/** One building block of a sound: a source, a signal, a filter, an envelope, a level. A provider's blocks and your own have this shape. */
export interface AudioBlock {
  /** The context its nodes belong to; borrowed, never closed. */
  readonly context: BaseAudioContext;
  /** The native node sound or a signal enters; absent for a source. */
  readonly input?: AudioNode;
  /** The native node it leaves. */
  readonly output: AudioNode;
  /** Its parameters by ID. Each is also a member of the block. */
  readonly params: ParamSurface;
  /** The least and the most its output can be, where that is known. A sound lies between -1 and 1. */
  readonly range?: Readonly<{min: number; max: number}>;
  /** Connect the output to a parameter: the signal is added to its value, times `depth`. */
  connect(destination: ParamHandle, options?: ConnectOptions): ParamMapping;
  /** Connect the output to a block, a native node or a native parameter until the lease is released. */
  connect(destination: BlockDestination, options?: ConnectOptions): ConnectionLease;
  /** Release its nodes, its parameters and the connections made through `connect()`. Repeatable. */
  dispose(): void;
}

/** What a block can feed: another block, a native node or parameter, or a parameter of WebMusic. */
export type BlockDestination = AudioBlock | AudioNode | AudioParam | ParamHandle;

/** What can feed a block: a block, a native node, or a control generator such as `ControlLFO`. */
export type BlockSource = AudioBlock | AudioNode | ControlSignal | {readonly signal: ControlSignal};

/** Options of a connection: how much of the signal goes through it. */
export interface ConnectOptions {
  /** The signal is multiplied by this on its way. Default 1. */
  readonly depth?: number;
}

const paramEdges = new WeakMap<AudioNode, Map<AudioParam, {leases: number}>>();

/** Web Audio joins two equal connections to one, so they are counted and the last one released cuts it. */
function connectNativeParam(source: AudioNode, param: AudioParam): ConnectionLease {
  const outgoing = paramEdges.get(source) ?? new Map<AudioParam, {leases: number}>();
  const edge = outgoing.get(param) ?? {leases: 0};
  if (!edge.leases) source.connect(param);
  edge.leases++;
  outgoing.set(param, edge);
  paramEdges.set(source, outgoing);
  return createConnectionLease(() => {
    if (--edge.leases) return;
    outgoing.delete(param);
    cutNative(() => source.disconnect(param));
  });
}

const isBlock = (value: object): value is AudioBlock => 'output' in value && 'params' in value;

interface Origin { readonly node: AudioNode; readonly range?: Readonly<{min: number; max: number}> }

function originOf(source: BlockSource): Origin {
  if (source && typeof source === 'object') {
    if (isBlock(source)) return {node: source.output, range: source.range};
    if ('signal' in source) return {node: source.signal.output, range: source.signal.range};
    if ('output' in source) return {node: source.output, range: source.range};
    if (typeof (source as Partial<AudioNode>).connect === 'function') return {node: source};
  }
  throw new TypeError('A connection starts at a block, an AudioNode or a control signal.');
}

/**
 * Connect a source to a destination until the lease is released. To a
 * `ParamHandle` the signal is added to the parameter's own value, and the
 * lease is a `ParamMapping`, whose depth can be changed. Nodes of two
 * AudioContexts are refused. A loop is allowed where the browser allows one:
 * it is silent without a delay in it.
 */
export function connectAudio(source: BlockSource, destination: ParamHandle, options?: ConnectOptions): ParamMapping;
export function connectAudio(source: BlockSource, destination: BlockDestination, options?: ConnectOptions): ConnectionLease;
export function connectAudio(source: BlockSource, destination: BlockDestination, options: ConnectOptions = {}): ConnectionLease {
  const {node, range} = originOf(source);
  const depth = options.depth ?? 1;
  if (!Number.isFinite(depth)) throw new RangeError('The depth of a connection is a finite number.');
  if (!destination || typeof destination !== 'object') throw new TypeError('A connection ends at a block, an AudioNode, an AudioParam or a parameter.');
  if (destination instanceof ParamHandle) {
    // A range that begins at 0 or lies around it maps the signal onto itself, so its own value times the depth is what is added.
    const unipolar = range !== undefined && range.min >= 0;
    const reach = Math.max(Math.abs(range?.min ?? 1), Math.abs(range?.max ?? 1)) || 1;
    const mapping = destination.connectModulation({output: node, rate: 'a-rate', range: {min: unipolar ? 0 : -reach, max: reach}},
      {depth: reach * depth, polarity: unipolar ? 'unipolar' : 'bipolar'});
    return Object.freeze({
      get active() { return mapping.active; },
      get depth() { return mapping.depth / reach; },
      polarity: mapping.polarity,
      setDepth: (value: number) => mapping.setDepth(value * reach),
      release: () => mapping.release(),
    }) satisfies ParamMapping;
  }
  const end = isBlock(destination) ? destination.input : destination;
  if (!end) throw new TypeError('This block is a source and has no input. Connect to one of its parameters instead.');
  const join = (from: AudioNode): ConnectionLease => 'setValueAtTime' in end
    ? connectNativeParam(from, end) : connectAudioEdge(from, end, {loops: true});
  if (depth === 1) return join(node);
  const level = node.context.createGain();
  level.gain.value = depth;
  const leases: ConnectionLease[] = [];
  const release = () => {
    let failure: unknown;
    for (const lease of leases.reverse()) try { lease.release(); } catch (error) { failure ??= error; }
    if (failure !== undefined) throw failure;
  };
  try { leases.push(connectAudioEdge(node, level, {loops: true})); leases.push(join(level)); }
  catch (error) { try { release(); } catch { /* The failed connection is the error to report. */ } throw error; }
  return createConnectionLease(release);
}

/** @internal The largest number an AudioParam holds. */
export const LARGEST = 3.4028234663852886e38;

/** @internal What a block says of one of its parameters. */
export type BlockParameter = Partial<Omit<ParamDescriptor, 'id'>> & {readonly unit: string; readonly range: ParamDescriptor['range']};

/** @internal The parameter of a block over a native one, which keeps its value until something modulates or automates it. */
export function blockParameter(context: BaseAudioContext, id: string, value: number, parameter: BlockParameter, ...targets: AudioParam[]): ParamHandle {
  const {min, max} = parameter.range;
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${id} is a number from ${min} to ${max}, not ${value}.`);
  const once = targets[0] && nativeRate(targets[0]) === 'k-rate';
  const handle = new ParamHandle({
    id, updateTiming: 'scheduled', modulation: once ? 'control-rate' : 'audio-rate', defaultValue: value, ...parameter,
  }, {baseValue: value, context});
  try { for (const target of targets) handle.bindAudioParam(context, target, {lazy: true}); }
  catch (error) { handle.dispose(); throw error; }
  return handle;
}

/** @internal A number an option gives, or the default; refused outside its range. */
export function option(name: string, value: number | undefined, fallback: number, min = -LARGEST, max = LARGEST): number {
  const number = value ?? fallback;
  if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max) throw new RangeError(`${name} is a number from ${min} to ${max}, not ${String(number)}.`);
  return number;
}

/** @internal The nodes, parameters and edges a block made. */
export interface BlockParts {
  readonly input?: AudioNode;
  readonly output: AudioNode;
  readonly params?: readonly ParamHandle[];
  /** Runs once, first, when the block is disposed. */
  readonly release?: () => void;
  readonly range?: Readonly<{min: number; max: number}>;
}

/** @internal Run every step, then throw the first failure. */
export function runAll(steps: Iterable<() => void>): void {
  let failure: unknown;
  for (const step of steps) try { step(); } catch (error) { failure ??= error; }
  if (failure !== undefined) throw failure;
}

/** @internal The base of the packages' own blocks. */
export abstract class Block implements AudioBlock {
  readonly context: BaseAudioContext;
  /** The native node sound or a signal enters; absent for a source. */
  readonly input?: AudioNode;
  /** The native node it leaves. */
  readonly output: AudioNode;
  readonly params: ParamSurface;
  readonly range?: Readonly<{min: number; max: number}>;
  readonly #release?: () => void;
  readonly #connections = new Set<ConnectionLease>();
  #disposed = false;

  protected constructor(context: BaseAudioContext, parts: BlockParts) {
    this.context = context;
    this.input = parts.input;
    this.output = parts.output;
    this.params = new ParamSurface(parts.params ?? []);
    this.range = parts.range && Object.freeze({...parts.range});
    this.#release = parts.release;
  }

  /** True once `dispose()` has run. */
  get disposed(): boolean { return this.#disposed; }

  connect(destination: ParamHandle, options?: ConnectOptions): ParamMapping;
  connect(destination: BlockDestination, options?: ConnectOptions): ConnectionLease;
  connect(destination: BlockDestination, options?: ConnectOptions): ConnectionLease {
    this.assertLive();
    const lease = connectAudio(this, destination, options);
    this.#connections.add(lease);
    for (const former of this.#connections) if (!former.active) this.#connections.delete(former);
    return lease;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const connections = [...this.#connections];
    this.#connections.clear();
    runAll([
      ...connections.map(lease => () => lease.release()),
      () => this.#release?.(),
      ...this.params.handles.map(handle => () => handle.dispose()),
    ]);
  }

  protected assertLive(): void {
    if (this.#disposed) throw new Error('This block has been disposed.');
  }
}

/** @internal Join nodes in the order given and return what cuts exactly those edges. */
export function wire(...edges: ReadonlyArray<readonly [AudioNode, AudioNode | AudioParam]>): () => void {
  const made: Array<readonly [AudioNode, AudioNode | AudioParam]> = [];
  const cut = () => runAll(made.splice(0).reverse().map(([from, to]) => () => from.disconnect(to as AudioNode)));
  try { for (const edge of edges) { made.push(edge); edge[0].connect(edge[1] as AudioNode); } }
  catch (error) { try { cut(); } catch { /* The failed connection is the error to report. */ } throw error; }
  return cut;
}

/** @internal A constant that runs from now on, and what stops it. */
export function constant(context: BaseAudioContext, value: number): {readonly node: ConstantSourceNode; stop(): void} {
  const node = context.createConstantSource();
  node.offset.value = value;
  node.start();
  return {node, stop: () => { node.stop(); node.disconnect(); }};
}
