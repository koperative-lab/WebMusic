// ParameterWavetable (DEC-105): a control of one parameter that is a position in
// a table of waves — the frame an oscillator reads — shown as the wave at
// that position. The frames are the control's own options: what the module
// it points at plays is that module's business, and the control shows the
// table its author gave it. Like ParameterControl (DEC-100) it holds no
// value: the position is the parameter's, a write goes to the parameter, and
// where a signal moves the parameter the wave shown moves with it.
//
// Ownership: the control owns its ports and what it watches of the
// parameters, and releases them in `dispose()`. The parameter handles and
// the module that owns them are borrowed through the context's registry.

import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {floatMessage, isNumberAtom, numberOf, type JsonValue, type Message} from './message';
import {ControlModule} from './module-control';
import {ParameterAhead} from './parameter-ahead';
import {watchParameter, type WatchedParameter} from './parameter-watch';

/** The most tables a wavetable control holds. */
export const MAX_WAVETABLE_TABLES = 16;
/** The most frames in one table. */
export const MAX_WAVETABLE_FRAMES = 64;
/** The most samples in one frame. */
export const MAX_WAVETABLE_SAMPLES = 512;

/** Options of `ParameterWavetable`: the module, and the parameter of the table position it shows. */
export interface ParameterWavetableOptions extends GraphModuleOptions {
  /** The module whose position this shows: a module ID in the control's own context. Without one the control is disabled. */
  readonly module?: string;
  /** The position's parameter, by its ID on that module: its range runs from the first frame to the last. */
  readonly parameter?: string;
  /** A parameter of the same module that chooses the table: its whole value counts `tables`. */
  readonly table?: string;
  /** One table: its frames in order, each one cycle of a wave as samples from −1 to 1. */
  readonly frames?: readonly (readonly number[])[];
  /** Several tables, for `table` to choose among; given, `frames` is not read. */
  readonly tables?: readonly (readonly (readonly number[])[])[];
}

const id = (label: string, value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new TypeError(`A wavetable control's ${label} is an ID.`);
  return value;
};

/** One table as it is kept: frames of the same length, every sample a finite number inside −1…1. */
function table(value: unknown, label: string): readonly (readonly number[])[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_WAVETABLE_FRAMES) throw new TypeError(`${label} holds 1 to ${MAX_WAVETABLE_FRAMES} frames.`);
  const frames = value.map(frame => {
    if (!Array.isArray(frame) || frame.length < 2 || frame.length > MAX_WAVETABLE_SAMPLES || !frame.every(sample => typeof sample === 'number' && Number.isFinite(sample))) {
      throw new TypeError(`A frame of ${label} is 2 to ${MAX_WAVETABLE_SAMPLES} numbers.`);
    }
    return Object.freeze(frame.map(sample => Math.min(1, Math.max(-1, sample as number))));
  });
  if (frames.some(frame => frame.length !== frames[0]!.length)) throw new TypeError(`The frames of ${label} are of one length.`);
  return Object.freeze(frames);
}

/** A flat line: what a wavetable control shows before it is given a table. */
const SILENCE = Object.freeze([Object.freeze([0, 0])]);

/**
 * The wave at `position` of a table, 0 at its first frame and 1 at its
 * last: the two frames beside it, mixed by how far between them it is.
 */
export function wavetableAt(frames: readonly (readonly number[])[], position: number): number[] {
  if (!frames.length) return [];
  const at = Math.min(1, Math.max(0, Number.isFinite(position) ? position : 0)) * (frames.length - 1);
  const low = Math.min(frames.length - 1, Math.floor(at)), high = Math.min(frames.length - 1, low + 1), part = at - low;
  const from = frames[low]!, to = frames[high]!;
  return from.map((sample, index) => sample + ((to[index] ?? sample) - sample) * part);
}

/** A wave that shows and sets the table position of a module in the same context. Needs a context. */
export class ParameterWavetable extends ControlModule {
  static readonly type = 'webmusic.parameter-wavetable';
  readonly kind = 'wavetable';
  /** The target module's ID; empty when none was named. */
  readonly module: string;
  /** The position's parameter, and the one that chooses the table; either is empty when not named. */
  readonly parameters: Readonly<{position: string; table: string}>;
  /** Every table it holds; one when it was given `frames`. */
  get tables(): readonly (readonly (readonly number[])[])[] { return this.#tables; }
  #tables: readonly (readonly (readonly number[])[])[];
  /** It holds no value: what drives it drives its parameter. */
  override get ofParameter(): boolean { return true; }
  readonly inputs = {value: this.input('value', 'a number sets the position, set, bang; frames, a table and its frames, replaces one table', value => this.receive(value))};
  readonly outputs = {value: this.output('value', 'the position, on every change')};
  readonly #position: WatchedParameter;
  readonly #table?: WatchedParameter;
  readonly #ahead = new ParameterAhead((time, action) => this.later(time, action));
  #several: boolean;
  #silent = false;
  #time?: number;

  constructor(options: ParameterWavetableOptions = {}) {
    super(ParameterWavetable.type, options);
    this.module = id('module', options.module);
    this.parameters = Object.freeze({position: id('parameter', options.parameter), table: id('table', options.table)});
    this.#several = options.tables !== undefined;
    if (options.tables !== undefined) {
      if (!Array.isArray(options.tables) || options.tables.length < 1 || options.tables.length > MAX_WAVETABLE_TABLES) throw new TypeError(`A wavetable control holds 1 to ${MAX_WAVETABLE_TABLES} tables.`);
      this.#tables = Object.freeze(options.tables.map((item, index) => table(item, `table ${index + 1}`)));
    } else this.#tables = Object.freeze([options.frames === undefined ? SILENCE : table(options.frames, 'the table')]);
    this.#position = watchParameter(this.context, {module: this.module, parameter: this.parameters.position}, this, base => {
      if (this.disposed) return;
      this.changed();
      if (base && !this.#silent) this.#send(this.#time);
    });
    if (this.parameters.table) this.#table = watchParameter(this.context, {module: this.module, parameter: this.parameters.table}, this, () => { if (!this.disposed) this.changed(); });
  }

  /** The position's base value; undefined while the parameter is not there. */
  get value(): number | undefined { return this.#position.handle?.snapshot.baseValue; }
  /** Which table is shown now, counted from 0: the one its parameter chooses, else the first. */
  get shown(): number {
    const chosen = this.#table?.handle;
    return chosen ? Math.min(this.tables.length - 1, Math.max(0, Math.round(chosen.snapshot.baseValue - chosen.descriptor.range.min))) : 0;
  }

  /**
   * Set the position, moved into the parameter's legal range, and send it;
   * `silent` sets it without sending. With a `time` ahead on the module's
   * clock the parameter takes it then, and it is sent at once and carries the
   * time. Returns false when the parameter is not there or refuses the write.
   */
  set(value: number, options: {silent?: boolean; time?: number} = {}): boolean {
    const handle = this.#position.handle;
    if (handle && Number.isFinite(value)
      && this.#ahead.number(handle.descriptor, handle.snapshot.baseValue, value, options, next => { this.set(next, {silent: true}); }, next => this.outputs.value.send(floatMessage(next, options.time)))) return true;
    this.#silent = options.silent === true;
    this.#time = options.time;
    try { return this.#position.write(value); }
    catch (error) { this.fail(error); return false; }
    finally { this.#silent = false; this.#time = undefined; }
  }

  /**
   * Give it another table in place of the one at `index`, counted from 0, or
   * one more after the last (DEC-109): what plays a table may be the one
   * that says what it is. The table is the control's own from then on and
   * is saved with it. Throws for frames that are no table and for an index
   * past the next free one.
   */
  setTable(index: number, frames: readonly (readonly number[])[]): void {
    if (!Number.isInteger(index) || index < 0 || index > this.#tables.length || index >= MAX_WAVETABLE_TABLES) throw new RangeError(`A wavetable control has no table ${index} to replace or add.`);
    const next = [...this.#tables];
    next[index] = table(frames, `table ${index + 1}`);
    if (next.length > 1) this.#several = true;
    this.#tables = Object.freeze(next);
    this.changed();
  }

  /**
   * The position's `value` with its parameter's range (`min`, `max`),
   * `scale` and `label`; the `frames` of the table shown and which `table`
   * that is; `modulation`, the positions a signal can carry it to; the
   * `target` it names; and `disabled` while the position's parameter is not
   * there.
   */
  snapshot(): JsonValue {
    const target = {module: this.module, parameter: this.parameters.position, ...(this.parameters.table ? {table: this.parameters.table} : {})};
    const shown = this.shown, frames = this.tables[shown]!.map(frame => [...frame]);
    const axis = this.#position.axis();
    if (!axis) return {value: 0, min: 0, max: 1, scale: 'linear', label: '', frames, table: shown, disabled: true, target};
    const reach = this.#position.reach();
    return {value: axis.value, min: axis.min, max: axis.max, scale: axis.scale, label: axis.label, frames, table: shown, disabled: false, target, ...(reach ? {modulation: reach} : {})};
  }

  /** Where the modulation has the position now (DEC-104); nothing when no signal moves it. */
  override live(): JsonValue | undefined {
    const value = this.#position.live();
    return value === undefined ? undefined : {value};
  }

  /** The target and the tables. The position is the parameter's own and is saved with the module that owns it. */
  exportOptions(): ModuleOptionsJson {
    return {...(this.module ? {module: this.module} : {}), ...(this.parameters.position ? {parameter: this.parameters.position} : {}),
      ...(this.parameters.table ? {table: this.parameters.table} : {}),
      ...(this.#several ? {tables: this.tables.map(item => item.map(frame => [...frame]))} : this.tables[0] === SILENCE ? {} : {frames: this.tables[0]!.map(frame => [...frame])})};
  }

  /**
   * A number sets the position; `set` before it writes without sending; a
   * bang sends the position as it is. `frames table count` and then the
   * samples of `count` frames of one length, one after another, is another
   * table in place of that one.
   */
  protected receive(input: Message): void | false {
    if (input.selector === 'bang') { this.#send(input.time); return; }
    if (input.selector === 'frames') {
      const numbers = input.atoms.filter(isNumberAtom).map(atom => atom.value);
      const [index, count] = numbers, samples = numbers.slice(2);
      if (index === undefined || count === undefined || !Number.isInteger(count) || count < 1 || samples.length % count !== 0) throw new TypeError('frames is a table, how many frames, and the samples of that many frames of one length.');
      const size = samples.length / count;
      this.setTable(index, Array.from({length: count}, (_, frame) => samples.slice(frame * size, (frame + 1) * size)));
      return;
    }
    const value = numberOf(input);
    if (value === undefined) return false;
    this.set(value, {silent: input.selector === 'set', time: input.time});
  }

  protected override onActivate(): void { this.#position.resolve(); this.#table?.resolve(); }
  protected override onDispose(): void { this.#position.release(); this.#table?.release(); }

  #send(time?: number): void {
    const value = this.value;
    if (value !== undefined) this.outputs.value.send(floatMessage(value, time));
  }
}
