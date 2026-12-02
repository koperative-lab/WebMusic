// ParameterControl (DEC-100): a control of one parameter of a module beside
// it. It is a view of that parameter, not a value cabled to it: the range,
// unit, scale and label come from the parameter's descriptor, a write goes to
// the parameter, and a write made anywhere else — a preset, another control,
// a cord — is shown and sent on. It holds no value of its own.
//
// Ownership: the control owns its ports and its subscriptions to the
// registry, the target module and the parameter, and releases them in
// `dispose()`. The parameter handle and the module that owns it are borrowed
// through the context's registry and never disposed here.

import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {floatMessage, numberOf, type JsonValue, type Message} from './message';
import {ControlModule} from './module-control';
import {followParameter, type ParameterFollower} from './parameter-follow';
import type {ParamHandle, ParamSnapshot} from './parameter';

export type ParameterControlKind = 'number' | 'slider' | 'dial';

export interface ParameterControlOptions extends GraphModuleOptions {
  /** The module whose parameter this shows: a module ID in the control's own context. Without one the control is disabled. */
  readonly module?: string;
  /** The parameter's ID on that module. */
  readonly parameter?: string;
  /** Which control shows it. Default `dial`. */
  readonly control?: ParameterControlKind;
}

const KINDS: readonly string[] = ['number', 'slider', 'dial'];

const name = (label: string, value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new TypeError(`A parameter control's ${label} is an ID.`);
  return value;
};

/** A dial, slider or number box that shows and sets one parameter of a module in the same context. Needs a context. */
export class ParameterControl extends ControlModule {
  static readonly type = 'webmusic.parameter-control';
  readonly kind: ParameterControlKind;
  /** The target module's ID; empty when none was named. */
  readonly module: string;
  /** The target parameter's ID; empty when none was named. */
  readonly parameter: string;
  readonly inputs = {value: this.input('value', 'a number sets the parameter, set, bang', value => this.receive(value))};
  readonly outputs = {value: this.output('value', 'the parameter\'s value, on every change')};
  readonly #target: ParameterFollower;
  #baseRevision = -1;
  #silent = false;
  #time?: number;
  #releaseValue?: () => void;

  constructor(options: ParameterControlOptions = {}) {
    super(ParameterControl.type, options);
    if (options.control !== undefined && !KINDS.includes(options.control)) throw new TypeError('A parameter is shown as number, slider or dial.');
    this.kind = options.control ?? 'dial';
    this.module = name('module', options.module);
    this.parameter = name('parameter', options.parameter);
    this.#target = followParameter(this.context, {module: this.module, parameter: this.parameter}, this, handle => {
      this.#releaseValue?.();
      this.#baseRevision = handle?.snapshot.baseRevision ?? -1;
      this.#releaseValue = handle?.subscribe(snapshot => this.#observed(handle, snapshot));
      this.changed();
    });
  }

  /** The parameter this control shows, borrowed; undefined while the target is not there. */
  get handle(): ParamHandle | undefined { return this.#target.handle; }
  /** The parameter's base value; undefined while the target is not there. */
  get value(): number | undefined { return this.#target.handle?.snapshot.baseValue; }

  /**
   * Set the parameter, moved into its legal range, and send the new value;
   * `silent` sets it without sending, and `time` is carried by what is sent.
   * Returns false when there is no target or the parameter refuses the write.
   */
  set(value: number, options: {silent?: boolean; time?: number} = {}): boolean {
    const handle = this.#target.handle;
    if (!handle || handle.snapshot.disposed || !Number.isFinite(value)) return false;
    const {min, max} = handle.descriptor.range;
    this.#silent = options.silent === true;
    this.#time = options.time;
    try { handle.setBaseValue(Math.min(max, Math.max(min, value))); return true; }
    catch (error) { this.fail(error); return false; }
    finally { this.#silent = false; this.#time = undefined; }
  }

  /**
   * The number control's state — `value`, `min`, `max`, `float` — from the
   * parameter's display range, widened to hold a value outside it, with the
   * parameter's `label`, `unit`, `scale` and `step`, the `target` it names and
   * `disabled` while that target is not there.
   */
  snapshot(): JsonValue {
    const target = {module: this.module, parameter: this.parameter};
    const handle = this.#target.handle;
    if (!handle || handle.snapshot.disposed) return {value: 0, min: 0, max: 1, float: true, label: this.parameter, unit: '', scale: 'linear', disabled: true, target};
    const {descriptor} = handle;
    const range = descriptor.displayRange ?? descriptor.range;
    const value = handle.snapshot.baseValue;
    const min = Math.min(range.min, value), max = Math.max(range.max, value);
    return {
      value, min, max, float: true,
      label: descriptor.label ?? descriptor.id, unit: descriptor.unit,
      scale: descriptor.scale === 'logarithmic' && min > 0 ? 'logarithmic' : 'linear',
      ...(descriptor.step !== undefined ? {step: descriptor.step} : {}),
      disabled: false, target,
    };
  }

  /** The target and the control that shows it. The value is the parameter's own and is saved with the module that owns it. */
  exportOptions(): ModuleOptionsJson {
    return {...(this.module ? {module: this.module} : {}), ...(this.parameter ? {parameter: this.parameter} : {}), control: this.kind};
  }

  protected receive(input: Message): void {
    if (input.selector === 'bang') {
      const value = this.value;
      if (value !== undefined) this.outputs.value.send(floatMessage(value, input.time));
      return;
    }
    const number = numberOf(input);
    if (number !== undefined) this.set(number, {silent: input.selector === 'set', time: input.time});
  }

  /** A graph that commits has prepared every module: bind a target that published its parameters without saying so. */
  protected override onActivate(): void { this.#target.resolve(); }

  protected override onDispose(): void {
    this.#releaseValue?.();
    this.#releaseValue = undefined;
    this.#target.release();
  }

  #observed(handle: ParamHandle, snapshot: ParamSnapshot): void {
    if (this.disposed || handle !== this.#target.handle || snapshot.disposed) return;
    if (snapshot.baseRevision === this.#baseRevision) return;
    this.#baseRevision = snapshot.baseRevision;
    this.changed();
    if (!this.#silent) this.outputs.value.send(floatMessage(snapshot.baseValue, this.#time));
  }
}
