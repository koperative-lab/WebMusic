// Published parameters (DEC-100): how a component made of modules names the
// parameters it offers. The component's shell declares each one in its
// options and owns its handle, as it owns the ports of its inlets and
// outlets; a PublishedParameter inside is the inside end of one: it sends the
// value into the graph and sets the inner parameters it names. In a
// component with no shell around it, the module owns the handle itself.
//
// Ownership: a PublishedParameter owns its ports, its subscriptions and a
// handle it made itself. A handle the enclosing component lends, and the
// parameters it sets, are borrowed.

import {createCapabilityKey, type CapabilityKey} from './capability';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from './graph-module';
import {floatMessage, numberOf, type Message} from './message';
import {followParameter, type ParameterEndpoint, type ParameterFollower} from './parameter-follow';
import {ParamHandle, ParamSurface, assertParamDescriptor, type ParamDescriptor, type ParamSnapshot, type ParamType} from './parameter';
import {ParameterAhead} from './parameter-ahead';
import type {ProjectJson, ProjectModuleRecord} from './project-types';

/** One published parameter, as options: what a project saves and a host reads. */
export interface PublishedParameterSpec {
  /** The parameter's ID on the component: letters, digits, `_`, `-` and `.`, starting with a letter or `_`. */
  readonly name: string;
  /** Shown in place of the name. */
  readonly label?: string;
  /** Default `value`. */
  readonly unit?: string;
  /** Default 0. */
  readonly min?: number;
  /** Default 1. */
  readonly max?: number;
  /** The value it starts with. Default `min`. */
  readonly value?: number;
  /** `logarithmic` needs a range above zero. Default `linear`. */
  readonly scale?: 'linear' | 'logarithmic';
  /** A suggested increment for a control. */
  readonly step?: number;
  /**
   * What the number means (DEC-100); `number` when absent. An `enum` has the
   * range 0 to its last choice and a `boolean` or `trigger` 0–1, so `min` and
   * `max` may be left out for those.
   */
  readonly type?: ParamType;
  /** An `enum`'s choices, by index. */
  readonly choices?: readonly string[];
}

/** An inner parameter a published one sets. */
export interface PublishedParameterTarget extends ParameterEndpoint {
  /**
   * With either end given, the published parameter's position in its own
   * range is mapped onto `min`…`max` in the target's unit; an end left out is
   * the target's display range. `min` above `max` reverses. With neither, the
   * target takes the value itself, moved into its legal range.
   */
  readonly min?: number;
  readonly max?: number;
}

/**
 * Options of `PublishedParameter`: the parameter it publishes, and the parameters
 * of the modules beside it that follow it.
 */
export interface PublishedParameterOptions extends GraphModuleOptions, PublishedParameterSpec {
  /** The parameters of modules in the same context that follow this one. */
  readonly targets?: readonly PublishedParameterTarget[];
}

const NAME = /^[A-Za-z_][\w.-]*$/;
const finite = (label: string, value: unknown, fallback: number): number => {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`A published parameter's ${label} is a number.`);
  return value;
};

/** The parameter descriptor a spec stands for. Throws a `TypeError` or `RangeError` that says what is wrong. */
export function publishedParameterDescriptor(spec: PublishedParameterSpec): ParamDescriptor {
  if (!spec || typeof spec !== 'object') throw new TypeError('A published parameter is described by its options.');
  if (typeof spec.name !== 'string' || !NAME.test(spec.name)) throw new TypeError('A published parameter needs a name of letters, digits, _, - and ., starting with a letter or _.');
  const type = spec.type === undefined || spec.type === 'number' ? undefined : spec.type;
  if (spec.choices !== undefined && (!Array.isArray(spec.choices) || spec.choices.some(choice => typeof choice !== 'string'))) throw new TypeError('A published parameter\'s choices are a list of names.');
  // An enum's range is its choices', unless the options say otherwise and are then checked against them.
  const last = type === 'enum' && spec.choices?.length ? spec.choices.length - 1 : 1;
  const min = finite('min', spec.min, 0), max = finite('max', spec.max, last);
  if (min > max) throw new RangeError(`Published parameter ${spec.name} needs min no greater than max.`);
  const value = finite('value', spec.value, min);
  if (value < min || value > max) throw new RangeError(`Published parameter ${spec.name} starts outside its range.`);
  if (spec.scale !== undefined && spec.scale !== 'linear' && spec.scale !== 'logarithmic') throw new TypeError('A published parameter\'s scale is linear or logarithmic.');
  if (spec.scale === 'logarithmic' && min <= 0) throw new RangeError(`Published parameter ${spec.name} needs a range above zero to be logarithmic.`);
  if (spec.label !== undefined && typeof spec.label !== 'string') throw new TypeError('A published parameter\'s label is text.');
  if (spec.unit !== undefined && (typeof spec.unit !== 'string' || !spec.unit)) throw new TypeError('A published parameter\'s unit is text.');
  const step = spec.step === undefined ? undefined : finite('step', spec.step, 0);
  if (step !== undefined && step <= 0) throw new RangeError(`Published parameter ${spec.name} needs a step above zero.`);
  const descriptor: ParamDescriptor = {
    id: spec.name, unit: spec.unit ?? 'value', range: {min, max}, defaultValue: value,
    ...(spec.label ? {label: spec.label} : {}), ...(spec.scale === 'logarithmic' ? {scale: 'logarithmic' as const} : {}),
    ...(step !== undefined ? {step} : {}), updateTiming: 'synchronous', modulation: 'none',
    ...(type ? {type} : {}), ...(spec.choices !== undefined ? {choices: [...spec.choices]} : {}),
  };
  // What a type asks of the range and the first value is said as a parameter says it.
  if (type) assertParamDescriptor(descriptor);
  return descriptor;
}

/** The spec a descriptor made by {@link publishedParameterDescriptor} stands for, as plain options. */
export function publishedParameterSpec(descriptor: ParamDescriptor): PublishedParameterSpec {
  return {
    name: descriptor.id, ...(descriptor.label ? {label: descriptor.label} : {}), unit: descriptor.unit,
    min: descriptor.range.min, max: descriptor.range.max, value: descriptor.defaultValue,
    ...(descriptor.scale === 'logarithmic' ? {scale: 'logarithmic' as const} : {}), ...(descriptor.step !== undefined ? {step: descriptor.step} : {}),
    ...(descriptor.type !== undefined && descriptor.type !== 'number' ? {type: descriptor.type} : {}), ...(descriptor.choices ? {choices: [...descriptor.choices]} : {}),
  };
}

/** Read a list of specs from options; throws on one that is not a list, is malformed or repeats a name. */
export function publishedParameterDescriptors(value: unknown): ParamDescriptor[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError('A component\'s parameters are a list.');
  const descriptors = value.map(item => publishedParameterDescriptor(item as PublishedParameterSpec));
  const seen = new Set<string>();
  for (const descriptor of descriptors) {
    if (seen.has(descriptor.id)) throw new TypeError(`A component publishes ${descriptor.id} twice.`);
    seen.add(descriptor.id);
  }
  return descriptors;
}

/**
 * The parameters a set of module records publishes, in document order: the
 * options of each `webmusic.parameter` record, the first of a name winning.
 * A host uses it to keep a nested component's `parameters` in step with the
 * modules inside it, and to list what a component offers. A record whose
 * options do not describe a parameter is left out.
 */
export function publishedParametersOf(modules: readonly Pick<ProjectModuleRecord, 'plugin' | 'config'>[]): PublishedParameterSpec[] {
  const specs: PublishedParameterSpec[] = [];
  const seen = new Set<string>();
  for (const record of modules) {
    if (record.plugin.id !== PublishedParameter.type) continue;
    let descriptor: ParamDescriptor;
    try { descriptor = publishedParameterDescriptor(record.config as unknown as PublishedParameterSpec); } catch { continue; }
    if (seen.has(descriptor.id)) continue;
    seen.add(descriptor.id);
    specs.push(publishedParameterSpec(descriptor));
  }
  return specs;
}

/** Where `value` sits in a parameter's range, 0 to 1, by ratio for a logarithmic one. */
function position(descriptor: ParamDescriptor, value: number): number {
  const {min, max} = descriptor.range;
  if (max === min) return 0;
  const bounded = Math.min(max, Math.max(min, value));
  return descriptor.scale === 'logarithmic' && min > 0 ? Math.log(bounded / min) / Math.log(max / min) : (bounded - min) / (max - min);
}

/** The value a target takes for a published value: the published position mapped onto the target's ends, or the value itself. */
export function publishedTargetValue(published: ParamDescriptor, value: number, target: PublishedParameterTarget, descriptor: ParamDescriptor): number {
  const legal = descriptor.range;
  const clamp = (next: number) => Math.min(legal.max, Math.max(legal.min, next));
  if (target.min === undefined && target.max === undefined) return clamp(value);
  const shown = descriptor.displayRange ?? legal;
  const low = target.min ?? shown.min, high = target.max ?? shown.max;
  const at = position(published, value);
  const byRatio = descriptor.scale === 'logarithmic' && low > 0 && high > 0;
  return clamp(byRatio ? low * Math.pow(high / low, at) : low + at * (high - low));
}

/**
 * The published value a target's value stands for: the inverse of
 * {@link publishedTargetValue}, moved into the published parameter's range.
 * A published parameter reads its first target back with it when the target
 * changes by itself — a judge's accuracy it computes, a value a message set.
 */
export function publishedValueOf(published: ParamDescriptor, value: number, target: PublishedParameterTarget, descriptor: ParamDescriptor): number {
  const own = published.range;
  const clamp = (next: number) => Math.min(own.max, Math.max(own.min, next));
  if (target.min === undefined && target.max === undefined) return clamp(value);
  const shown = descriptor.displayRange ?? descriptor.range;
  const low = target.min ?? shown.min, high = target.max ?? shown.max;
  if (high === low) return own.min;
  const byRatio = descriptor.scale === 'logarithmic' && low > 0 && high > 0 && value > 0;
  const at = Math.min(1, Math.max(0, byRatio ? Math.log(value / low) / Math.log(high / low) : (value - low) / (high - low)));
  return clamp(published.scale === 'logarithmic' && own.min > 0 ? own.min * Math.pow(own.max / own.min, at) : own.min + at * (own.max - own.min));
}

function targetsOf(value: unknown): PublishedParameterTarget[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError('A published parameter\'s targets are a list.');
  return value.map((item: PublishedParameterTarget) => {
    if (!item || typeof item.module !== 'string' || !item.module || typeof item.parameter !== 'string' || !item.parameter) {
      throw new TypeError('A published parameter\'s target names a module and a parameter.');
    }
    const min = item.min === undefined ? undefined : finite('target min', item.min, 0);
    const max = item.max === undefined ? undefined : finite('target max', item.max, 0);
    return Object.freeze({module: item.module, parameter: item.parameter, ...(min !== undefined ? {min} : {}), ...(max !== undefined ? {max} : {})});
  });
}

/** What a component lends its child context: the handle of each parameter it declares, by name. */
export type PublishedParameterLender = (name: string) => ParamHandle | undefined;
/** The capability a component lends its child context: the handle of each parameter it publishes, by name (DEC-100). */
export const PUBLISHED_PARAMETERS: CapabilityKey<PublishedParameterLender> = createCapabilityKey<PublishedParameterLender>('webmusic.published-parameters');

/**
 * Inside a component: one parameter the component publishes. It sends the
 * value into the graph on its `value` output, at activation and on every
 * change, and sets the parameters it names as targets. Inside a nested
 * component that declares a parameter of this name it borrows that handle;
 * anywhere else it owns one and offers it as its own `params`.
 */
export class PublishedParameter extends GraphModule {
  static readonly type = 'webmusic.parameter';
  readonly name: string;
  readonly descriptor: ParamDescriptor;
  readonly targets: readonly PublishedParameterTarget[];
  /** The parameter itself: the enclosing component's, or this module's own. */
  readonly handle: ParamHandle;
  /** True when the enclosing component declares this parameter and owns its handle. */
  readonly lent: boolean;
  readonly inputs = {value: this.input('value', 'a number sets the parameter, set, bang', value => this.receive(value))};
  readonly outputs = {value: this.output('value', 'the parameter\'s value, at activation and on every change')};
  readonly #surface?: ParamSurface;
  readonly #followers: {target: PublishedParameterTarget; follower: ParameterFollower}[] = [];
  #baseRevision: number;
  #silent = false;
  /** True while this parameter writes its targets, so their change is not read back as their own. */
  #applying = false;
  /** While the targets are written: the first of them to write once more, for a value that came meanwhile; none so far. */
  #writing?: {again: number};
  readonly #ahead = new ParameterAhead((time, action) => this.later(time, action));
  /** True while it reads its first target back, so that is not written to the targets again. */
  #reflecting = false;
  #watched?: {handle: ParamHandle; release: () => void};
  #time?: number;
  #release?: () => void;

  constructor(options: PublishedParameterOptions) {
    super(PublishedParameter.type, options);
    this.descriptor = Object.freeze(publishedParameterDescriptor(options));
    this.name = this.descriptor.id;
    this.targets = Object.freeze(targetsOf(options.targets));
    const borrowed = this.context?.capabilities.get(PUBLISHED_PARAMETERS)?.(this.name);
    this.lent = !!borrowed && !borrowed.snapshot.disposed;
    this.handle = this.lent ? borrowed! : new ParamHandle(this.descriptor);
    if (!this.lent) this.#surface = new ParamSurface([this.handle]);
    this.#baseRevision = this.handle.snapshot.baseRevision;
    this.#release = this.handle.subscribe(snapshot => this.#observed(snapshot));
    for (const target of this.targets) {
      const entry = {target, follower: undefined as unknown as ParameterFollower};
      this.#followers.push(entry);
      // A target that appears later takes the value as soon as it is there.
      const first = this.#followers.length === 1;
      entry.follower = followParameter(this.context, target, this, handle => {
        if (first) this.#watch(target, handle);
        if (handle && this.active) this.#meet(target, handle);
      });
    }
  }

  /** Read the first target back when it changes by itself: what it computes is what an app reads (DEC-100's refinement). */
  #watch(target: PublishedParameterTarget, handle: ParamHandle | undefined): void {
    if (this.#watched?.handle === handle) return;
    this.#watched?.release();
    this.#watched = undefined;
    if (!handle) return;
    let revision = handle.snapshot.baseRevision;
    const release = handle.subscribe(snapshot => {
      if (snapshot.disposed || snapshot.baseRevision === revision) return;
      revision = snapshot.baseRevision;
      // Before the graph is whole the target is only being given its own saved value, or belongs to a graph this module has not joined.
      if (!this.#applying && this.active) this.#reflect(target, handle);
    });
    this.#watched = {handle, release};
  }

  /** Take the value the first target has. */
  #reflect(target: PublishedParameterTarget, handle: ParamHandle): void {
    if (this.disposed || this.handle.snapshot.disposed) return;
    const value = publishedValueOf(this.handle.descriptor, handle.snapshot.baseValue, target, handle.descriptor);
    if (Math.abs(value - this.value) < 1e-9) return;
    this.#reflecting = true;
    try { this.handle.setBaseValue(value); } catch (error) { this.fail(error); } finally { this.#reflecting = false; }
  }

  /** This module's own parameter surface; undefined when the enclosing component owns the handle. */
  get params(): ParamSurface | undefined { return this.#surface; }
  get value(): number { return this.handle.snapshot.baseValue; }

  /**
   * Set the parameter, moved into its range; `silent` sets it without
   * sending. With a `time` ahead on the module's clock the parameter and its
   * targets take the value then, and the value is sent at once and carries
   * the time. Returns false when the write is refused.
   */
  set(value: number, options: {silent?: boolean; time?: number} = {}): boolean {
    if (this.disposed || this.handle.snapshot.disposed || !Number.isFinite(value)) return false;
    const {min, max} = this.handle.descriptor.range;
    if (this.#ahead.number(this.handle.descriptor, this.value, value, options, next => { this.set(next, {silent: true}); }, next => this.outputs.value.send(floatMessage(next, options.time)))) return true;
    this.#silent = options.silent === true;
    this.#time = options.time;
    try { this.handle.setBaseValue(Math.min(max, Math.max(min, value))); return true; }
    catch (error) { this.fail(error); return false; }
    finally { this.#silent = false; this.#time = undefined; }
  }

  /** The parameter as it was authored and its targets. Its value is saved with whichever module owns the handle. */
  exportOptions(): ModuleOptionsJson {
    return {...publishedParameterSpec(this.descriptor), ...(this.targets.length ? {targets: this.targets as unknown as ProjectJson} : {})} as ModuleOptionsJson;
  }

  protected receive(input: Message): void | false {
    if (input.selector === 'bang') { this.outputs.value.send(floatMessage(this.value, input.time)); return; }
    const number = numberOf(input);
    if (number === undefined) return false;
    this.set(number, {silent: input.selector === 'set', time: input.time});
  }

  /** The graph is whole: the targets take the value, and the graph inside hears it once. */
  protected override onActivate(): void {
    this.#silent = true;
    try {
      for (const entry of this.#followers) entry.follower.resolve();
      for (const {target, follower} of this.#followers) if (follower.handle) this.#meet(target, follower.handle);
    } finally { this.#silent = false; }
    this.outputs.value.send(floatMessage(this.value));
  }

  protected override onDispose(): void {
    this.#release?.();
    this.#release = undefined;
    this.#watched?.release();
    this.#watched = undefined;
    for (const entry of this.#followers.splice(0)) entry.follower.release();
    if (!this.lent) this.handle.dispose();
  }

  #observed(snapshot: ParamSnapshot): void {
    if (this.disposed || snapshot.disposed || snapshot.baseRevision === this.#baseRevision) return;
    this.#baseRevision = snapshot.baseRevision;
    this.changed();
    if (!this.active) return;
    // A value read back from the first target is not written to it again; the others still follow it.
    this.#applyFrom(this.#reflecting ? 1 : 0);
    // A newer value that came while the targets took this one was sent already.
    if (!this.#silent && this.handle.snapshot.baseRevision === snapshot.baseRevision) this.outputs.value.send(floatMessage(snapshot.baseValue, this.#time));
  }

  /**
   * Write the targets from the one at `first` on. A value that comes back
   * while they are written, as from a graph that rounds what a target has, is
   * written once more and no further: two parameters that set each other to
   * values that do not agree would go round for ever.
   */
  #applyFrom(first: number): void {
    if (this.#writing) { this.#writing.again = Math.min(this.#writing.again, first); return; }
    const writing = this.#writing = {again: Infinity};
    const write = (from: number) => { for (const {target, follower} of this.#followers.slice(from)) if (follower.handle) this.#apply(target, follower.handle); };
    try { write(first); if (writing.again < Infinity) write(writing.again); }
    finally { this.#writing = undefined; }
  }

  /**
   * A target that is there now takes the value. Running state, such as whether
   * the Session plays, is not set by a graph that opens but by the next change:
   * until then the parameter says what its first target does.
   */
  #meet(target: PublishedParameterTarget, handle: ParamHandle): void {
    if (handle.descriptor.saved !== false) this.#apply(target, handle);
    else if (this.#watched?.handle === handle) this.#reflect(target, handle);
  }

  #apply(target: PublishedParameterTarget, handle: ParamHandle): void {
    if (handle.snapshot.disposed) return;
    // A parameter that refuses a write keeps its value; the others still follow.
    this.#applying = true;
    try { handle.setBaseValue(publishedTargetValue(this.handle.descriptor, this.value, target, handle.descriptor)); }
    catch (error) { this.fail(error); }
    finally { this.#applying = false; }
  }
}
