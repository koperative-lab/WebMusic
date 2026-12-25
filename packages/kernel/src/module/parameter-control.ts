// ParameterControl (DEC-100): a control of one parameter of a module beside
// it. It is a view of that parameter, not a value cabled to it: the range,
// unit, scale and label come from the parameter's descriptor, a write goes to
// the parameter, and a write made anywhere else — a preset, another control,
// a cord — is shown and sent on. It holds no value of its own.
//
// A parameter that is not a plain number (DEC-100) has a control of its own
// kind: a switch for a `boolean`, a menu or tabs for an `enum`, a button for
// a `trigger`. The snapshot carries what each of those draws beside the
// number's state, so any of them can show any parameter.
//
// Ownership: the control owns its ports and its subscriptions to the
// registry, the target module and the parameter, and releases them in
// `dispose()`. The parameter handle and the module that owns it are borrowed
// through the context's registry and never disposed here.

import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {floatMessage, numberOf, type JsonValue, type Message} from './message';
import {ControlModule} from './module-control';
import {modulationEditOf, type ModulationEditState} from './modulation-edit';
import type {ParamMapping} from './param-audio';
import {ParameterAhead} from './parameter-ahead';
import {followParameter, type ParameterFollower} from './parameter-follow';
import type {ParamMeter} from './param-audio';
import {isWholeParameter, type ParamHandle, type ParamSnapshot} from './parameter';

/** The control that shows a `ParameterControl`: a number, slider, dial, toggle, menu, tabs, list or button. */
export type ParameterControlKind = 'number' | 'slider' | 'dial' | 'toggle' | 'menu' | 'tab' | 'list' | 'button';

/** Options of `ParameterControl`: the module and parameter it shows, and the control that shows it. */
export interface ParameterControlOptions extends GraphModuleOptions {
  /** The module whose parameter this shows: a module ID in the control's own context. Without one the control is disabled. */
  readonly module?: string;
  /** The parameter's ID on that module. */
  readonly parameter?: string;
  /** Which control shows it. Default `dial`. */
  readonly control?: ParameterControlKind;
}

const KINDS: readonly string[] = ['number', 'slider', 'dial', 'toggle', 'menu', 'tab', 'list', 'button'];

const name = (label: string, value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new TypeError(`A parameter control's ${label} is an ID.`);
  return value;
};

/** How far a parameter's modulation reaches below and above its base value; empty when nothing modulates it. */
const reachOf = (snapshot: ParamSnapshot): string => {
  const range = snapshot.modulationRange;
  if (!range || !(range.max > range.min)) return '';
  return `${snapshot.baseValue - range.min}:${range.max - snapshot.baseValue}`;
};

/** A dial, slider or number box that shows and sets one parameter of a module in the same context. Needs a context. */
export class ParameterControl extends ControlModule {
  static readonly type = 'webmusic.parameter-control';
  readonly kind: ParameterControlKind;
  /** The target module's ID; empty when none was named. */
  readonly module: string;
  /** The target parameter's ID; empty when none was named. */
  readonly parameter: string;
  /** It holds no value: what drives it drives its parameter. */
  override get ofParameter(): boolean { return true; }
  readonly inputs = {value: this.input('value', 'a number sets the parameter, set, bang', value => this.receive(value))};
  readonly outputs = {value: this.output('value', 'the parameter\'s value, on every change')};
  readonly #target: ParameterFollower;
  readonly #ahead = new ParameterAhead((time, action) => this.later(time, action));
  #baseRevision = -1;
  /** How far the parameter's modulation reaches round its base value, as text: a change of it is a change of the snapshot. */
  #reach = '';
  /** The meter this control reads its parameter's modulated value from (DEC-104), made when first asked and released with the target. */
  #meter?: ParamMeter;
  #silent = false;
  #time?: number;
  #flashes = 0;
  #releaseValue?: () => void;
  /** Which modulation source the controls of this context are setting the depth of (DEC-104). */
  readonly #editing?: ModulationEditState;
  #releaseEditing?: () => void;
  /** The depth last shown of the modulation being set: a depth turned over reaches as far, and is still a change. */
  #depth?: number;

  constructor(options: ParameterControlOptions = {}) {
    super(ParameterControl.type, options);
    if (options.control !== undefined && !KINDS.includes(options.control)) throw new TypeError('A parameter is shown as number, slider, dial, toggle, menu, tab, list or button.');
    this.kind = options.control ?? 'dial';
    this.module = name('module', options.module);
    this.parameter = name('parameter', options.parameter);
    this.#target = followParameter(this.context, {module: this.module, parameter: this.parameter}, this, handle => {
      this.#releaseValue?.();
      this.#meter?.release();
      this.#meter = undefined;
      this.#reach = handle ? reachOf(handle.snapshot) : '';
      this.#baseRevision = handle?.snapshot.baseRevision ?? -1;
      this.#releaseValue = handle?.subscribe(snapshot => this.#observed(handle, snapshot));
      this.changed();
    });
    this.#editing = modulationEditOf(this.context);
    // A source chosen or let go changes what a drag on this control writes, and how it is drawn.
    this.#releaseEditing = this.#editing?.subscribe(() => { if (!this.disposed) this.changed(); });
  }

  /** The modulation of this parameter whose depth this control is setting now (DEC-104): the chosen source's, if it modulates it. */
  get editedModulation(): ParamMapping | undefined {
    const source = this.#editing?.source, handle = this.#target.handle;
    return source && handle && !handle.snapshot.disposed ? handle.modulations.find(mapping => mapping.source === source && mapping.active) : undefined;
  }

  /**
   * Set the depth of the modulation this control is setting (DEC-104), moved
   * into the control's span either way. Returns false when no source is
   * chosen, the chosen one does not modulate this parameter, or the write is
   * refused. The parameter's value is not touched and nothing is sent.
   */
  setDepth(depth: number): boolean {
    const handle = this.#target.handle, mapping = this.editedModulation;
    if (!handle || !mapping || !Number.isFinite(depth)) return false;
    const range = handle.descriptor.displayRange ?? handle.descriptor.range, span = Math.abs(range.max - range.min) || 1;
    try { mapping.setDepth(Math.min(span, Math.max(-span, depth))); return true; }
    catch (error) { this.fail(error); return false; }
  }

  /** The parameter this control shows, borrowed; undefined while the target is not there. */
  get handle(): ParamHandle | undefined { return this.#target.handle; }
  /** The parameter's base value; undefined while the target is not there. */
  get value(): number | undefined { return this.#target.handle?.snapshot.baseValue; }

  /**
   * Set the parameter, moved into its legal range, and send the new value;
   * `silent` sets it without sending. With a `time` ahead on the module's
   * clock the parameter takes the value then, and the value is sent at once
   * and carries the time. Returns false when there is no target or the
   * parameter refuses the write.
   */
  set(value: number, options: {silent?: boolean; time?: number} = {}): boolean {
    const handle = this.#target.handle;
    if (!handle || handle.snapshot.disposed || !Number.isFinite(value)) return false;
    const {min, max} = handle.descriptor.range;
    if (this.#ahead.number(handle.descriptor, handle.snapshot.baseValue, value, options, next => { this.set(next, {silent: true}); }, next => this.outputs.value.send(floatMessage(next, options.time)))) return true;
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
   * `disabled` while that target is not there. Beside it, what the other
   * controls draw (DEC-100): `on` for a switch, `items` and `index` for a
   * menu or tabs — an `enum`'s choices, or the whole numbers of a small
   * range — and `flashes`, which counts the times a `trigger` fired. `type`
   * and `choices` are the parameter's own; `float` is false and `step` 1 for
   * a parameter that holds a whole number.
   */
  snapshot(): JsonValue {
    const target = {module: this.module, parameter: this.parameter};
    const handle = this.#target.handle;
    if (!handle || handle.snapshot.disposed) {
      return {value: 0, min: 0, max: 1, float: true, label: this.parameter, unit: '', scale: 'linear', on: false, items: [], index: 0, flashes: this.#flashes, disabled: true, target};
    }
    const {descriptor} = handle;
    const whole = isWholeParameter(descriptor);
    const range = descriptor.displayRange ?? descriptor.range;
    const value = handle.snapshot.baseValue;
    const reach = handle.snapshot.modulationRange;
    const edited = this.editedModulation;
    const min = Math.min(range.min, value), max = Math.max(range.max, value);
    // A menu lists an enum's choices; any other whole parameter of a small range lists its values.
    const {min: first, max: last} = descriptor.range;
    const items = descriptor.choices ? [...descriptor.choices]
      : whole && last - first < 64 ? Array.from({length: last - first + 1}, (_, index) => String(first + index)) : [];
    return {
      value, min, max, float: !whole,
      label: descriptor.label ?? descriptor.id, unit: descriptor.unit,
      scale: descriptor.scale === 'logarithmic' && min > 0 ? 'logarithmic' : 'linear',
      ...(descriptor.step !== undefined ? {step: descriptor.step} : whole ? {step: 1} : {}),
      ...(descriptor.type !== undefined && descriptor.type !== 'number' ? {type: descriptor.type} : {}),
      ...(descriptor.choices ? {choices: [...descriptor.choices]} : {}),
      // On is the upper half of the range, so a switch shows any parameter.
      on: value > range.min / 2 + range.max / 2,
      items, index: whole ? Math.round(value) - first : 0, flashes: this.#flashes,
      // How far its modulation can carry it (DEC-104), inside what the control shows; and, while the control is setting
      // one modulation's depth, that depth, whether or not it is wider than a point yet.
      ...(edited || (reach && reach.min < reach.max) ? {modulation: {
        min: Math.min(max, Math.max(min, reach?.min ?? value)), max: Math.min(max, Math.max(min, reach?.max ?? value)),
        ...(edited ? {depth: edited.depth, editing: true} : {})}} : {}),
      disabled: false, target,
    };
  }

  /**
   * The parameter's value with its modulation, now (DEC-104): `{value}` in
   * the parameter's unit, sampled from its AudioContext and kept inside the
   * parameter's range, as the parameter keeps it. Undefined while
   * nothing modulates it, its context is not running or there is no target.
   * The first call makes the meter; it is released with the control.
   */
  override live(): JsonValue | undefined {
    const handle = this.#target.handle;
    if (!handle || handle.snapshot.disposed || !this.#reach) return undefined;
    this.#meter ??= handle.meter();
    const value = this.#meter?.read();
    if (value === undefined) return undefined;
    // The signals may ask for more than the parameter has: what it takes is inside its range.
    const {min, max} = handle.descriptor.range;
    return {value: Math.min(max, Math.max(min, value))};
  }

  /** The target and the control that shows it. The value is the parameter's own and is saved with the module that owns it. */
  exportOptions(): ModuleOptionsJson {
    return {...(this.module ? {module: this.module} : {}), ...(this.parameter ? {parameter: this.parameter} : {}), control: this.kind};
  }

  /**
   * A number sets the parameter. What it means follows the control: a switch
   * sends 0 or 1, the ends of the display range; a menu or tabs
   * send an index, counted from the range's lowest value; anything else the
   * value itself. A bang fires a `trigger`, and sends any other parameter's
   * value.
   */
  protected receive(input: Message): void | false {
    const handle = this.#target.handle;
    if (input.selector === 'bang') {
      if (handle?.descriptor.type === 'trigger') { this.set(1, {time: input.time}); return; }
      const value = this.value;
      if (value !== undefined) this.outputs.value.send(floatMessage(value, input.time));
      return;
    }
    const number = numberOf(input);
    if (number === undefined) return false;
    if (!handle) return;
    // `depth` sets how far the chosen modulation carries the parameter, and leaves the parameter where it is.
    if (input.selector === 'depth') { if (!this.later(input.time, () => this.setDepth(number))) this.setDepth(number); return; }
    const {range, displayRange} = handle.descriptor;
    const sweep = displayRange ?? range;
    const value = this.kind === 'toggle' ? (number > 0 ? sweep.max : sweep.min)
      : this.kind === 'menu' || this.kind === 'tab' || this.kind === 'list' ? range.min + Math.round(number) : number;
    this.set(value, {silent: input.selector === 'set', time: input.time});
  }

  /** A graph that commits has prepared every module: bind a target that published its parameters without saying so. */
  protected override onActivate(): void { this.#target.resolve(); }

  protected override onDispose(): void {
    this.#releaseValue?.();
    this.#releaseValue = undefined;
    this.#meter?.release();
    this.#meter = undefined;
    this.#releaseEditing?.();
    this.#releaseEditing = undefined;
    this.#target.release();
  }

  #observed(handle: ParamHandle, snapshot: ParamSnapshot): void {
    if (this.disposed || handle !== this.#target.handle || snapshot.disposed) return;
    // A cord of modulation that came, went or changed its depth changes what the control draws, and sends nothing.
    const reach = reachOf(snapshot), depth = this.editedModulation?.depth;
    if (reach !== this.#reach || depth !== this.#depth) {
      this.#reach = reach;
      this.#depth = depth;
      if (!reach) { this.#meter?.release(); this.#meter = undefined; }
      if (snapshot.baseRevision === this.#baseRevision) { this.changed(); return; }
    }
    if (snapshot.baseRevision === this.#baseRevision) return;
    this.#baseRevision = snapshot.baseRevision;
    // A trigger that fired: a button over it flashes.
    if (handle.descriptor.type === 'trigger' && snapshot.baseValue !== 0) this.#flashes++;
    this.changed();
    if (!this.#silent) this.outputs.value.send(floatMessage(snapshot.baseValue, this.#time));
  }
}
