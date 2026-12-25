// ModulationDepth (DEC-104): a control of how far one control signal carries
// a parameter of a module beside it — the depth of a modulation. Like
// ParameterControl (DEC-100) it is a view and holds no value: the depth is
// the mapping's own, a write goes to the mapping, and a write made anywhere
// else — another control of the same depth, an editor — is shown and sent
// on. A project saves the depth once, in its modulation record.
//
// Ownership: the control owns its ports and its subscriptions to the
// registry, the target module and the parameter, and releases them in
// `dispose()`. The parameter, the mapping and whoever connected it are
// borrowed and never released here.

import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {floatMessage, numberOf, type JsonValue, type Message} from './message';
import {ControlModule} from './module-control';
import type {ParamMapping} from './param-audio';
import {ParameterAhead} from './parameter-ahead';
import {followParameter, type ParameterFollower} from './parameter-follow';
import type {ParamHandle, ParamSnapshot} from './parameter';

/** The control that shows a `ModulationDepth`: a dial, a slider or a number. */
export type ModulationDepthKind = 'dial' | 'slider' | 'number';
const KINDS: readonly string[] = ['dial', 'slider', 'number'];

/**
 * Options of `ModulationDepth`: the module and parameter whose modulation depth it
 * shows, the modulation, its span, and the control that shows it.
 */
export interface ModulationDepthOptions extends GraphModuleOptions {
  /** The module whose parameter is modulated: a module ID in the control's own context. Without one the control is disabled. */
  readonly module?: string;
  /** The parameter's ID on that module. */
  readonly parameter?: string;
  /** Which of the parameter's modulations: the ID its project record has. Without one, the first that was connected. */
  readonly modulation?: string;
  /**
   * The most the depth can be set to, either way, in the parameter's unit.
   * By default the width of the range a control of the parameter shows,
   * which is more than a parameter with a wide range is usefully swept by.
   */
  readonly span?: number;
  /** The control that shows it; `dial` by default. */
  readonly control?: ModulationDepthKind;
}

const name = (label: string, value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value !== 'string' || !value) throw new TypeError(`A modulation depth's ${label} is an ID.`);
  return value;
};

/** A control that shows and sets the depth of one modulation of a parameter in the same context. Needs a context. */
export class ModulationDepth extends ControlModule {
  static readonly type = 'webmusic.modulation-depth';
  readonly kind: ModulationDepthKind;
  /** The target module's ID; empty when none was named. */
  readonly module: string;
  /** The modulated parameter's ID on that module. */
  readonly parameter: string;
  /** The modulation's ID; empty for the first one connected to the parameter. */
  readonly modulation: string;
  /** The most the depth can be set to either way; undefined for the parameter's own span. */
  readonly span?: number;
  readonly inputs = {value: this.input('value', 'a number sets the depth; set sets it without output; a bang sends it', value => this.receive(value))};
  readonly outputs = {value: this.output('value', 'the depth, on every change')};
  readonly #target: ParameterFollower;
  readonly #ahead = new ParameterAhead((time, action) => this.later(time, action));
  #mapping?: ParamMapping;
  #depth?: number;
  #silent = false;
  #time?: number;
  #releaseValue?: () => void;

  constructor(options: ModulationDepthOptions = {}) {
    super(ModulationDepth.type, options);
    if (options.control !== undefined && !KINDS.includes(options.control)) throw new TypeError('A modulation depth is shown as dial, slider or number.');
    this.kind = options.control ?? 'dial';
    this.module = name('module', options.module);
    this.parameter = name('parameter', options.parameter);
    this.modulation = name('modulation', options.modulation);
    if (options.span !== undefined) {
      if (typeof options.span !== 'number' || !Number.isFinite(options.span) || options.span <= 0) throw new RangeError('A modulation depth\'s span is a number above zero.');
      this.span = options.span;
    }
    this.#target = followParameter(this.context, {module: this.module, parameter: this.parameter}, this, handle => {
      this.#releaseValue?.();
      this.#mapping = handle ? this.#find(handle) : undefined;
      this.#depth = this.#mapping?.depth;
      this.#releaseValue = handle?.subscribe(snapshot => this.#observed(handle, snapshot));
      this.changed();
    });
  }

  /** The modulated parameter, borrowed; undefined while the target is not there. */
  get handle(): ParamHandle | undefined { return this.#target.handle; }
  /** The depth, in the parameter's unit; undefined while the modulation is not there. */
  get value(): number | undefined { return this.#mapping?.active ? this.#mapping.depth : undefined; }

  /**
   * Set the depth, moved into the parameter's span either way, and send it;
   * `silent` sets it without sending. With a `time` ahead on the module's
   * clock it is set then, and sent at once with that time.
   * Returns false when the modulation is not there or refuses the write.
   */
  set(value: number, options: {silent?: boolean; time?: number} = {}): boolean {
    const handle = this.#target.handle, mapping = this.#mapping;
    if (!handle || !mapping?.active || !Number.isFinite(value)) return false;
    const span = this.#span(handle), next = Math.min(span, Math.max(-span, value));
    if (this.#ahead.set(options.time, [mapping.depth], [next], () => { this.set(next, {silent: true}); }, options.silent ? undefined : () => this.outputs.value.send(floatMessage(next, options.time)))) return true;
    this.#silent = options.silent === true;
    this.#time = options.time;
    try { mapping.setDepth(next); return true; }
    catch (error) { this.fail(error); return false; }
    finally { this.#silent = false; this.#time = undefined; }
  }

  /**
   * The number control's state: `value`, the depth, from `min` to `max` —
   * the parameter's whole span downward and upward, with `origin` 0 for a
   * slider that fills from its middle (DEC-109), since a depth below zero
   * turns the signal over — with `float`, the parameter's `unit`, a `label`,
   * the `target` it names and `disabled` while that modulation is not there.
   */
  snapshot(): JsonValue {
    const target = {module: this.module, parameter: this.parameter, ...(this.modulation ? {modulation: this.modulation} : {})};
    const handle = this.#target.handle, mapping = this.#mapping;
    if (!handle || handle.snapshot.disposed || !mapping?.active) {
      return {value: 0, min: -1, max: 1, float: true, label: this.parameter, unit: '', scale: 'linear', disabled: true, target};
    }
    const span = Math.max(this.#span(handle), Math.abs(mapping.depth));
    return {value: mapping.depth, min: -span, max: span, origin: 0, float: true, label: `${handle.descriptor.label ?? handle.descriptor.id} depth`, unit: handle.descriptor.unit,
      scale: 'linear', disabled: false, target};
  }

  /** The target and the control that shows it. The depth is the modulation's own and is saved with it. */
  exportOptions(): ModuleOptionsJson {
    return {...(this.module ? {module: this.module} : {}), ...(this.parameter ? {parameter: this.parameter} : {}), ...(this.modulation ? {modulation: this.modulation} : {}),
      ...(this.span !== undefined ? {span: this.span} : {}), control: this.kind};
  }

  protected receive(input: Message): void | false {
    if (input.selector === 'bang') {
      const value = this.value;
      if (value !== undefined) this.outputs.value.send(floatMessage(value, input.time));
      return;
    }
    const number = numberOf(input);
    if (number === undefined) return false;
    this.set(number, {silent: input.selector === 'set', time: input.time});
  }

  /** A graph that commits has prepared every module and then connects its modulations: look for both. */
  protected override onActivate(): void {
    this.#target.resolve();
    const handle = this.#target.handle;
    if (handle) this.#observed(handle, handle.snapshot);
  }

  protected override onDispose(): void {
    this.#releaseValue?.();
    this.#releaseValue = undefined;
    this.#mapping = undefined;
    this.#target.release();
  }

  /** How far the parameter can be carried either way: the span the control was given, or the width of the range a control of the parameter shows. */
  #span(handle: ParamHandle): number {
    if (this.span !== undefined) return this.span;
    const range = handle.descriptor.displayRange ?? handle.descriptor.range;
    const span = Math.abs(range.max - range.min);
    return Number.isFinite(span) && span > 0 ? span : 1;
  }

  #find(handle: ParamHandle): ParamMapping | undefined {
    const all = handle.modulations;
    return this.modulation ? all.find(mapping => mapping.id === this.modulation) : all[0];
  }

  #observed(handle: ParamHandle, snapshot: ParamSnapshot): void {
    if (this.disposed || handle !== this.#target.handle || snapshot.disposed) return;
    // A parameter says so when a signal is connected, released or given another depth.
    const mapping = this.#find(handle), depth = mapping?.depth;
    if (mapping === this.#mapping && depth === this.#depth) return;
    const moved = depth !== undefined && depth !== this.#depth;
    this.#mapping = mapping;
    this.#depth = depth;
    this.changed();
    if (moved && !this.#silent) this.outputs.value.send(floatMessage(depth, this.#time));
  }
}
