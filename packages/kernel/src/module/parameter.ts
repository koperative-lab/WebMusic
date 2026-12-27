import {createConnectionLease, type ConnectionLease} from './lease';
import {ParamAudioBus, type ControlSignal, type ParamAutomationEvent, type ParamMapping, type ParamMappingOptions, type ParamMeter} from './param-audio';

/**
 * What a parameter's number means (DEC-100). Every type keeps one numeric
 * base value, so presets, automation records, bindings and plugin hosts read
 * and write it the same way:
 *
 * - `number` (the default): any value in the range.
 * - `integer`: a whole number in a range with whole ends.
 * - `enum`: an index into `choices`, 0 to their count less one.
 * - `boolean`: 0 or 1.
 * - `trigger`: 0 at rest; a write above zero fires it once and it is 0 again.
 *
 * A write to any type but `number` is rounded to the nearest whole number.
 * Those types take no modulation and no scheduled automation.
 */
export type ParamType = 'number' | 'integer' | 'enum' | 'boolean' | 'trigger';

/** Metadata for one numeric base value; modulation mappings are separate. */
export interface ParamDescriptor {
  readonly id: string;
  readonly label?: string;
  readonly unit: string;
  readonly range: Readonly<{min: number; max: number}>;
  /** Optional UI viewport within the legal range; it never restricts writes. */
  readonly displayRange?: Readonly<{min: number; max: number}>;
  readonly defaultValue: number;
  /** Suggested UI increment, not an implicit quantization command. */
  readonly step?: number;
  readonly scale?: 'linear' | 'logarithmic';
  readonly updateTiming?: 'synchronous' | 'scheduled';
  readonly modulation?: 'none' | 'audio-rate' | 'control-rate';
  /** What the number means; `number` when absent. */
  readonly type?: ParamType;
  /** An `enum` parameter's choices, by index; required for one and refused for any other type. */
  readonly choices?: readonly string[];
  /**
   * False for running state: what a module is doing now and nobody set, such as whether a Session plays. A project
   * neither saves it nor sets it when it opens, and a preset leaves it as it is. Default true.
   */
  readonly saved?: boolean;
}

const PARAM_TYPES: readonly string[] = ['number', 'integer', 'enum', 'boolean', 'trigger'];

/** True for a parameter whose value is a whole number: every type but `number`. */
export function isWholeParameter(descriptor: Pick<ParamDescriptor, 'type'>): boolean {
  return descriptor.type !== undefined && descriptor.type !== 'number';
}

/**
 * Check a descriptor as `ParamHandle` does when it is made: its ID, unit,
 * range, step, scale, display range and default, and what its type asks of
 * them. Throws a `TypeError` or `RangeError` that says what is wrong.
 */
export function assertParamDescriptor(descriptor: ParamDescriptor): void {
  const {min, max} = descriptor.range ?? {};
  if (!descriptor.id || !descriptor.unit || !Number.isFinite(min) || !Number.isFinite(max) || min > max) {
    throw new TypeError('A parameter requires an id, unit and finite ordered range.');
  }
  if (descriptor.step !== undefined && (!Number.isFinite(descriptor.step) || descriptor.step <= 0)) {
    throw new RangeError('Parameter step must be finite and positive.');
  }
  if (descriptor.scale === 'logarithmic' && min <= 0) {
    throw new RangeError('A logarithmic parameter requires a positive range.');
  }
  const displayRange = descriptor.displayRange;
  if (displayRange && (!Number.isFinite(displayRange.min) || !Number.isFinite(displayRange.max) ||
    displayRange.min > displayRange.max || displayRange.min < min || displayRange.max > max)) {
    throw new RangeError('Parameter displayRange must be a finite ordered subset of its legal range.');
  }
  if (descriptor.saved !== undefined && typeof descriptor.saved !== 'boolean') throw new TypeError(`Parameter ${descriptor.id} is saved or not: true or false.`);
  const type = descriptor.type ?? 'number';
  if (!PARAM_TYPES.includes(type)) throw new TypeError(`Parameter ${descriptor.id} has an unknown type.`);
  if (descriptor.choices !== undefined && type !== 'enum') throw new TypeError(`Parameter ${descriptor.id} lists choices but is not an enum.`);
  if (type === 'number') return;
  if (!Number.isInteger(min) || !Number.isInteger(max)) throw new RangeError(`Parameter ${descriptor.id} is ${type === 'integer' ? 'an integer' : `a ${type}`} and needs whole ends to its range.`);
  if (!Number.isInteger(descriptor.defaultValue)) throw new RangeError(`Parameter ${descriptor.id} needs a whole default value.`);
  if (descriptor.modulation !== undefined && descriptor.modulation !== 'none') throw new TypeError(`Parameter ${descriptor.id} is not a plain number and takes no modulation.`);
  if (descriptor.updateTiming === 'scheduled') throw new TypeError(`Parameter ${descriptor.id} is not a plain number and takes no scheduled automation.`);
  if (type === 'integer') return;
  if (descriptor.scale === 'logarithmic') throw new TypeError(`Parameter ${descriptor.id} is ${type === 'enum' ? 'an enum' : `a ${type}`} and has no scale.`);
  if (type === 'enum') {
    const choices = descriptor.choices;
    if (!Array.isArray(choices) || !choices.length || choices.some(choice => typeof choice !== 'string' || !choice)) throw new TypeError(`Enum parameter ${descriptor.id} needs a list of named choices.`);
    if (min !== 0 || max !== choices.length - 1) throw new RangeError(`Enum parameter ${descriptor.id} needs the range 0–${choices.length - 1}, one value for each choice.`);
    return;
  }
  if (min !== 0 || max !== 1) throw new RangeError(`Parameter ${descriptor.id} is a ${type} and needs the range 0–1.`);
  if (type === 'trigger' && descriptor.defaultValue !== 0) throw new RangeError(`Trigger parameter ${descriptor.id} rests at 0.`);
}

/** A parameter's state: its base value, its revisions, whether it is disposed, and its live value. */
export interface ParamSnapshot {
  readonly baseValue: number;
  readonly revision: number;
  /** Advances only for committed base writes, not CV graph/automation notifications. */
  readonly baseRevision: number;
  readonly disposed: boolean;
  /** AudioParam.value is intrinsic state, not total effective readback: a snapshot never samples. `ParamHandle.meter()` does (DEC-104). */
  readonly effectiveReadback: Readonly<{status: 'unavailable'}>;
  /** Predicted bounds from declared sources, never sampled effective state. */
  readonly modulationRange?: Readonly<{min: number; max: number}>;
  readonly automation?: readonly ParamAutomationEvent[];
}

/** Options of `ParamHandle`: the base value it starts at, and the synchronous write to its backend. */
export interface ParamHandleOptions {
  readonly baseValue?: number;
  /** Synchronous backend write. A thrown failure leaves the snapshot unchanged. */
  readonly apply?: (value: number) => void;
  /** The context its audio belongs to, where that is known before a native parameter is bound; it creates no node. */
  readonly context?: BaseAudioContext;
}

/** Options of `ParamHandle.rampTo()`: when the ramp starts, and its shape. */
export interface ParamRampOptions {
  /** Absolute seconds on the AudioContext's clock; now when omitted or past. */
  readonly at?: number;
  /** `exponential` needs a value above zero at both ends. Default `linear`. */
  readonly shape?: 'linear' | 'exponential';
}

const nativeOwners = new WeakMap<AudioParam, ParamHandle>();

const unavailable = Object.freeze({status: 'unavailable' as const});

const NO_MAPPINGS: readonly ParamMapping[] = Object.freeze([]);

/** One authoritative numeric parameter, shared by any number of controls. */
export class ParamHandle {
  /** What the parameter is: its ID, unit, range, default, display range, type and whether it takes modulation. */
  readonly descriptor: ParamDescriptor;
  private value: ParamSnapshot;
  private readonly apply?: (value: number) => void;
  /** Its value is a whole number (DEC-100): a write is rounded. */
  private readonly whole: boolean;
  private applying = false;
  private bus?: ParamAudioBus;
  private audioContext?: BaseAudioContext;
  private releasingAudio = false;
  private preparingAudio = false;
  private bindingAudio = false;
  /** The parameter that drives the native targets bound to this one, once it follows one. */
  private leader?: ParamHandle;
  private readonly audioTargets = new Set<{param: AudioParam; lease: ConnectionLease; binding?: ConnectionLease}>();
  private readonly listeners = new Set<{listener: (snapshot: ParamSnapshot) => void}>();

  /** A parameter at `options.baseValue` (its default when omitted); `apply` writes each new value to a backend, and a write it throws leaves the value unchanged. */
  constructor(descriptor: ParamDescriptor, options: ParamHandleOptions = {}) {
    assertParamDescriptor(descriptor);
    const {min, max} = descriptor.range;
    const displayRange = descriptor.displayRange;
    this.descriptor = Object.freeze({
      ...descriptor, range: Object.freeze({min, max}),
      ...(displayRange && {displayRange: Object.freeze({...displayRange})}),
      ...(descriptor.choices && {choices: Object.freeze([...descriptor.choices])}),
    });
    this.whole = isWholeParameter(descriptor);
    this.validate(descriptor.defaultValue);
    // A trigger rests at 0 whatever it was saved as.
    const baseValue = descriptor.type === 'trigger' ? 0 : this.settled(options.baseValue ?? descriptor.defaultValue);
    this.validate(baseValue);
    this.apply = options.apply;
    this.audioContext = options.context;
    this.value = Object.freeze({baseValue, revision: 0, baseRevision: 0, disposed: false, effectiveReadback: unavailable});
  }

  /** The committed base value, revision and whether it is disposed. */
  get snapshot(): ParamSnapshot {
    if (!this.bus?.active) return this.value;
    return Object.freeze({...this.value, baseValue: this.bus.baseValueAt(this.bus.context.currentTime),
      modulationRange: this.bus.estimatedRange, automation: this.bus.automation});
  }

  /**
   * A meter of this parameter's value with its modulation (DEC-104), for a control that shows it; undefined while
   * nothing modulates or automates it, since its value is then its base value. The caller releases the meter.
   */
  meter(): ParamMeter | undefined {
    return this.bus?.active ? this.bus.meter() : undefined;
  }

  /**
   * The control signals connected to this parameter now, in the order they
   * were connected (DEC-104): each mapping's `depth` is how far it carries
   * the value and `setDepth` changes it, which this parameter's observers
   * hear as a change of `modulationRange`. A mapping a project connected has
   * its modulation record's `id`.
   */
  get modulations(): readonly ParamMapping[] {
    return this.bus?.active ? this.bus.mappings : NO_MAPPINGS;
  }

  /** Lazily prepares one context's full-value CV bus. */
  audio(context: BaseAudioContext): ParamAudioBus {
    this.assertAudio(context);
    if (this.leader) return this.leader.audio(context);
    if (this.bus?.active) return this.bus;
    const previousContext = this.audioContext;
    let bus: ParamAudioBus | undefined;
    this.preparingAudio = true;
    try {
      bus = new ParamAudioBus(context, this.value.baseValue,
        this.descriptor.modulation === 'control-rate' ? 'k-rate' : 'a-rate', () => this.audioChanged());
      if (this.value.disposed) throw new Error('Parameter was disposed while preparing audio.');
      this.bus = bus;
      this.audioContext = context;
      for (const target of this.audioTargets) target.binding = bus.bind(target.param);
      if (this.value.disposed || !bus.active) throw new Error('Parameter was disposed while preparing audio.');
      return bus;
    } catch (error) {
      this.bus = undefined;
      this.audioContext = this.value.disposed ? undefined : previousContext;
      try { bus?.dispose(); } catch { /* Preserve preparation failure. */ }
      throw error;
    } finally { this.preparingAudio = false; }
  }

  /**
   * @internal Have `leader`, a parameter like this one, drive every native
   * target bound to this one now and later: its base, its automation and its
   * modulations reach them through its one bus, as they reach its own. What
   * this parameter is set to reaches its backend alone.
   */
  follow(leader: ParamHandle): void {
    if (leader === this || this.leader || this.value.disposed) return;
    this.leader = leader;
    for (const target of this.audioTargets) {
      target.binding?.release();
      if (nativeOwners.get(target.param) === this) nativeOwners.delete(target.param);
      target.binding = leader.bindAudioParam(this.audioContext!, target.param, {lazy: true});
    }
  }

  /** Borrow a native target; lazy bindings need no nodes until modulation starts. */
  bindAudioParam(context: BaseAudioContext, param: AudioParam, options: {lazy?: boolean} = {}): ConnectionLease {
    this.assertAudio(context);
    if (this.leader) {
      const binding = this.leader.bindAudioParam(context, param, options);
      const target = {param, binding, lease: createConnectionLease(() => { this.audioTargets.delete(target); binding.release(); })};
      this.audioContext = context;
      this.audioTargets.add(target);
      return target.lease;
    }
    const owner = nativeOwners.get(param);
    if (owner && owner !== this) throw new Error('AudioParam already belongs to another parameter handle.');
    const rate = this.descriptor.modulation === 'control-rate' ? 'k-rate' : 'a-rate';
    if ('automationRate' in param && param.automationRate !== rate) throw new Error(`Parameter requires ${rate}; native AudioParam declares ${param.automationRate}.`);
    const target: {param: AudioParam; lease: ConnectionLease; binding?: ConnectionLease} = {
      param,
      lease: createConnectionLease(() => {
        this.audioTargets.delete(target);
        if (![...this.audioTargets].some(candidate => candidate.param === param) && nativeOwners.get(param) === this) nativeOwners.delete(param);
        target.binding?.release();
      }),
    };
    const bus = !options.lazy || this.bus?.active ? this.audio(context) : undefined;
    this.bindingAudio = true;
    try {
      if (bus) target.binding = bus.bind(param);
      else param.value = this.value.baseValue;
      if (this.value.disposed || (bus && !bus.active)) throw new Error('Parameter was disposed while binding audio.');
      this.audioContext = context;
      this.audioTargets.add(target);
      nativeOwners.set(param, this);
      return target.lease;
    } catch (error) {
      try { target.binding?.release(); } catch { /* Preserve binding failure. */ }
      throw error;
    } finally { this.bindingAudio = false; }
  }

  /** Modulate the parameter by a control signal, mapped through `options`; the returned mapping disconnects it. */
  connectModulation(signal: ControlSignal, options: ParamMappingOptions): ParamMapping {
    return this.audio(signal.output.context).connect(signal, options);
  }

  /**
   * Replaces base automation using a clock captured before planning the events.
   * referenceTime is absolute AudioContext seconds and defaults to call entry;
   * it must be finite, nonnegative and no
   * later than context.currentTime. Events must be ordered at or after it.
   * Clock advance during submission evaluates elapsed ramps and retains their
   * future endpoints. An empty schedule holds the current modeled base.
   * Native clock crossings receive bounded repair; prolonged stalls can underrun.
   */
  scheduleAutomation(context: BaseAudioContext, events: readonly ParamAutomationEvent[], referenceTime = context.currentTime): void {
    if (this.descriptor.updateTiming !== 'scheduled') throw new Error('Parameter does not support scheduled automation.');
    this.assertAudio(context);
    if (!Number.isFinite(referenceTime) || referenceTime < 0 || referenceTime > context.currentTime) {
      throw new RangeError('Automation reference time must be finite, nonnegative and no later than the current audio time.');
    }
    let time = referenceTime;
    let value = this.bus?.baseValueAt(referenceTime) ?? this.value.baseValue;
    for (const event of events) {
      this.validate(event.value);
      if (!['set', 'linear', 'exponential'].includes(event.type)) throw new TypeError('Unknown automation event type.');
      if (!Number.isFinite(event.time) || event.time < time) throw new RangeError('Automation events require nondecreasing finite future times.');
      if (event.type === 'exponential' && (value <= 0 || event.value <= 0)) throw new RangeError('Exponential automation requires positive endpoints.');
      time = event.time; value = event.value;
    }
    this.audio(context).schedule(events, referenceTime);
  }

  /**
   * Move the base value to `value` over `seconds`. Until the ramp starts the
   * parameter holds the value it has now. A ramp takes the place of any
   * automation that was scheduled: for a curve of several points use `scheduleAutomation`. The parameter has
   * to belong to an AudioContext, as those of a block, a synth or an insert do.
   */
  rampTo(value: number, seconds: number, options: ParamRampOptions = {}): void {
    const context = this.audioContext;
    if (!context) throw new Error(`Parameter ${this.descriptor.id} belongs to no AudioContext yet, so it has no clock to ramp on.`);
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('A ramp takes zero or more seconds.');
    const {at, shape = 'linear'} = options;
    if (at !== undefined && (!Number.isFinite(at) || at < 0)) throw new RangeError('A ramp starts at a time of the AudioContext.');
    if (shape !== 'linear' && shape !== 'exponential') throw new TypeError('A ramp is linear or exponential.');
    const now = context.currentTime;
    const start = Math.max(now, at ?? now);
    const from = this.snapshot.baseValue;
    this.scheduleAutomation(context, [
      ...(start > now ? [{type: 'set' as const, value: from, time: start}] : []),
      seconds > 0 ? {type: shape, value, time: start + seconds} : {type: 'set', value, time: start},
    ], now);
  }

  /** Cancels the future trajectory and holds its current modeled base. */
  cancelAutomation(): void {
    if (this.value.disposed) throw new Error('Parameter is disposed.');
    if (!this.bus?.active || !this.bus.automation.length) return;
    this.setBaseValue(this.bus.baseValueAt(this.bus.context.currentTime));
  }

  /** Dispose only this context's CV graph, keeping the shared parameter reusable. */
  releaseAudio(context: BaseAudioContext): void {
    if (this.audioContext !== context || this.releasingAudio) return;
    this.releasingAudio = true;
    const bus = this.bus;
    const baseValue = bus?.baseValueAt(context.currentTime) ?? this.value.baseValue;
    this.bus = undefined;
    this.audioContext = undefined;
    this.value = Object.freeze({...this.value, baseValue});
    let failure: unknown;
    for (const target of [...this.audioTargets]) {
      try { target.lease.release(); } catch (error) { failure ??= error; }
    }
    try { bus?.dispose(); } catch (error) { failure ??= error; }
    this.releasingAudio = false;
    this.audioChanged();
    if (failure) throw failure;
  }

  /**
   * Commit a base value. A parameter that is not a plain number (DEC-100)
   * takes the nearest whole number; a `trigger` written above zero fires —
   * its backend and its observers see 1 — and is then 0 again, with a second
   * notification.
   */
  setBaseValue(value: number): void {
    if (this.value.disposed) throw new Error('Parameter is disposed.');
    if (this.applying) throw new Error('Parameter updates cannot re-enter a backend write.');
    value = this.settled(value);
    this.validate(value);
    if (value === this.value.baseValue && !this.bus?.automation.length) return;
    this.applying = true;
    try {
      const result: unknown = this.apply?.(value);
      if (result != null && typeof (result as {then?: unknown}).then === 'function') {
        // Consume a mistaken async rejection without accepting an async write.
        void Promise.resolve(result).catch(() => {});
        throw new TypeError('Parameter apply must be synchronous.');
      }
      if (this.value.disposed) throw new Error('Parameter was disposed during its backend write.');
      if (this.bus?.active) this.bus.setBaseValue(value);
      else if (!this.leader) for (const target of this.audioTargets) target.param.value = value;
      if (this.value.disposed) throw new Error('Parameter was disposed during its backend write.');
      this.value = Object.freeze({...this.value, baseValue: value, revision: this.value.revision + 1,
        baseRevision: this.value.baseRevision + 1});
    } finally {
      this.applying = false;
    }
    this.notify();
    // A trigger does not stay on: whoever fired it need not release it.
    if (this.descriptor.type === 'trigger' && this.value.baseValue !== 0 && !this.value.disposed) {
      this.value = Object.freeze({...this.value, baseValue: 0, revision: this.value.revision + 1, baseRevision: this.value.baseRevision + 1});
      this.notify();
    }
  }

  /** Call `listener` after every committed change; returns the unsubscribe. A disposed parameter calls nothing. */
  subscribe(listener: (snapshot: ParamSnapshot) => void): () => void {
    if (this.value.disposed) return () => {};
    const subscription = {listener};
    this.listeners.add(subscription);
    return () => { this.listeners.delete(subscription); };
  }

  /** Release its audio bus and notify once; later writes throw. Repeatable. */
  dispose(): void {
    if (this.value.disposed) return;
    this.value = Object.freeze({...this.value, disposed: true, revision: this.value.revision + 1});
    try {
      if (this.audioContext) this.releaseAudio(this.audioContext);
    } finally {
      this.notify();
      this.listeners.clear();
    }
  }

  private assertAudio(context: BaseAudioContext): void {
    if (this.value.disposed) throw new Error('Parameter is disposed.');
    if (this.applying || this.releasingAudio || this.preparingAudio || this.bindingAudio) throw new Error('Parameter audio cannot re-enter a backend write, preparation, binding or release.');
    if (!this.descriptor.modulation || this.descriptor.modulation === 'none') throw new Error('Parameter does not support native modulation.');
    if (this.audioContext && this.audioContext !== context) throw new Error('Parameter is already attached to another AudioContext; release it explicitly first.');
  }

  private audioChanged(): void {
    if (this.value.disposed || this.releasingAudio) return;
    this.value = Object.freeze({...this.value, revision: this.value.revision + 1});
    this.notify();
  }

  /** The value a write commits: itself, or the nearest whole number for a parameter that holds one. */
  private settled(value: number): number {
    return this.whole && Number.isFinite(value) ? Math.round(value) : value;
  }

  private validate(value: number): void {
    if (!Number.isFinite(value) || value < this.descriptor.range.min || value > this.descriptor.range.max) {
      throw new RangeError(`Parameter ${this.descriptor.id} requires a finite value in its declared range.`);
    }
  }

  private notify(): void {
    const value = this.value;
    const snapshot = this.snapshot;
    for (const subscription of [...this.listeners]) {
      // A listener may synchronously commit a newer value. Never send the old
      // snapshot to remaining controls after they have received that update.
      if (value !== this.value) break;
      if (!this.listeners.has(subscription)) continue;
      try {
        const result: unknown = subscription.listener(snapshot);
        if (result != null && typeof (result as {then?: unknown}).then === 'function') {
          void Promise.resolve(result).catch(() => {});
        }
      } catch { /* An observer cannot undo a committed value. */ }
    }
  }
}

/** A borrowed enumeration; creating a surface never transfers handle ownership. */
export class ParamSurface implements Iterable<ParamHandle> {
  /** Every parameter, in the order given. */
  readonly handles: readonly ParamHandle[];
  private readonly byId = new Map<string, ParamHandle>();

  /** A surface over `handles`; two with the same ID throw. */
  constructor(handles: Iterable<ParamHandle>) {
    const entries = [...handles];
    for (const handle of entries) {
      if (this.byId.has(handle.descriptor.id)) throw new Error(`Duplicate parameter id: ${handle.descriptor.id}`);
      this.byId.set(handle.descriptor.id, handle);
    }
    this.handles = Object.freeze(entries);
  }

  /** The parameter with descriptor ID `id`. */
  get(id: string): ParamHandle | undefined { return this.byId.get(id); }

  [Symbol.iterator](): Iterator<ParamHandle> { return this.handles[Symbol.iterator](); }
}
