// Values with a control (DEC-097): Headless values a program reads, writes
// and watches, each offering `MODULE_CONTROL` so a UI Kit `/controls`
// presenter can show it. The module holds the value; the presenter is the
// host's. A value sent to the input is stored and sent on; `set` stores it
// silently, and a bang sends what is held.

import {
  atomsOf, bang, floatAtom, formatMessage, intAtom, isNumberAtom, message, messageFromAtoms, numberOf, parseMessage, symbolAtom,
  type Atom, type JsonValue, type Message,
} from '../module/message';
import {mayWrite} from '../module/cascade';
import {ControlModule} from '../module/module-control';
import type {ProjectJson} from '../module/project-types';
import {numberMessage} from './functions';
import type {GraphModuleOptions, ModuleOptionsJson} from '../module/graph-module';

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const whole = (name: string, value: unknown, fallback: number, least: number, most: number): number => {
  if (value === undefined) return fallback;
  if (!finite(value)) throw new TypeError(`${name} must be a number.`);
  return Math.max(least, Math.min(most, Math.trunc(value)));
};

// --- button and toggle -----------------------------------------------------------

/** Sends a bang for anything it receives and counts its flashes. */
export class Button extends ControlModule {
  static readonly type = 'webmusic.button';
  readonly kind = 'button';
  readonly inputs = {trigger: this.input('trigger', 'anything flashes and outputs a bang', value => this.receive(value))};
  readonly outputs = {bang: this.output('bang', 'bang')};
  #flashes = 0;
  constructor(options: GraphModuleOptions = {}) { super(Button.type, options); }
  /** How many times it has fired. */
  get flashes(): number { return this.#flashes; }
  /** Fire: flash and send a bang at `time`. */
  press(time?: number): void { this.#flashes++; this.changed(); this.outputs.bang.send(bang(time)); }
  snapshot(): JsonValue { return {flashes: this.#flashes}; }
  exportOptions(): ModuleOptionsJson { return {}; }
  protected receive(value: Message): void { this.press(value.time); }
}

/** Options of `Toggle`: whether it starts on. */
export interface ToggleOptions extends GraphModuleOptions {
  /** Whether it starts on. Default false. */
  readonly value?: boolean;
}

/** An on/off value: a bang flips it, a number sets it. */
export class Toggle extends ControlModule {
  static readonly type = 'webmusic.toggle';
  readonly kind = 'toggle';
  readonly inputs = {value: this.input('value', 'bang flips, a number sets, set', value => this.receive(value))};
  readonly outputs = {value: this.output('value', '0 or 1')};
  #on: boolean;
  constructor(options: ToggleOptions = {}) { super(Toggle.type, options); this.#on = options.value === true; }
  get value(): boolean { return this.#on; }
  /** Set the value and send it; `silent` stores it without sending. */
  set(on: boolean, options: {silent?: boolean; time?: number} = {}): void {
    this.#on = on;
    this.changed();
    if (!options.silent) this.outputs.value.send(message('int', [intAtom(on ? 1 : 0)], options.time));
  }
  snapshot(): JsonValue { return {on: this.#on}; }
  exportOptions(): ModuleOptionsJson { return {value: this.#on}; }
  protected receive(value: Message): void | false {
    const number = numberOf(value);
    if (value.selector === 'set') { if (number === undefined) return false; this.set(number !== 0, {silent: true}); return; }
    if (value.selector === 'bang') this.set(!this.#on, {time: value.time});
    else if (number !== undefined) this.set(number !== 0, {time: value.time});
    else return false;
  }
}

// --- number ------------------------------------------------------------------------

/** Options of `NumberValue`: the control that shows it, its range and step, and whether it holds floats. */
export interface NumberValueOptions extends GraphModuleOptions {
  /** Which control shows it. Default `number`, a number box. */
  readonly control?: 'number' | 'slider' | 'dial';
  /** Lowest value. Default: none for a number box, 0 for a slider or dial. */
  readonly min?: number;
  /** Highest value. Default: none for a number box, 127 for a slider or dial. */
  readonly max?: number;
  /** Hold and send floats; otherwise values are rounded to ints. Default false. */
  readonly float?: boolean;
  /** The value it starts with. Default 0, moved into the range. */
  readonly value?: number;
  /**
   * Where a slider's fill starts (DEC-109): the fill runs from there to the
   * value, to either side, so 0 in a range from below zero to above it is a
   * bipolar slider. Moved into the range. Without it the fill starts at
   * `min`. A number box and a dial ignore it.
   */
  readonly origin?: number;
}

const NUMBER_CONTROLS: readonly string[] = ['number', 'slider', 'dial'];

/** A number within a range, shown as a number box, a slider or a dial. */
export class NumberValue extends ControlModule {
  static readonly type = 'webmusic.number';
  readonly kind: 'number' | 'slider' | 'dial';
  readonly inputs = {value: this.input('value', 'value to set and output, set, bang', value => this.receive(value))};
  readonly outputs = {value: this.output('value', 'value')};
  readonly min: number;
  readonly max: number;
  readonly float: boolean;
  /** Where a slider's fill starts; undefined for one that fills from its lowest value. */
  readonly origin?: number;
  #value: number;

  constructor(options: NumberValueOptions = {}) {
    super(NumberValue.type, options);
    if (options.control !== undefined && !NUMBER_CONTROLS.includes(options.control)) throw new TypeError('A number is shown as number, slider or dial.');
    this.kind = options.control ?? 'number';
    const box = this.kind === 'number';
    this.min = finite(options.min) ? options.min : box ? -Infinity : 0;
    this.max = finite(options.max) ? options.max : box ? Infinity : 127;
    this.float = options.float === true;
    this.#value = this.#clamp(finite(options.value) ? options.value : Math.min(Math.max(0, Math.min(this.min, this.max)), Math.max(this.min, this.max)));
    if (options.origin !== undefined) {
      if (!finite(options.origin)) throw new TypeError('A number\'s origin is a number.');
      this.origin = Math.min(Math.max(this.min, this.max), Math.max(Math.min(this.min, this.max), options.origin));
    }
  }

  get value(): number { return this.#value; }
  /** Set the value, moved into the range, and send it; `silent` stores it without sending. */
  set(value: number, options: {silent?: boolean; time?: number} = {}): void {
    this.#value = this.#clamp(value);
    this.changed();
    if (!options.silent) this.outputs.value.send(numberMessage(this.#value, this.float, options.time));
  }
  snapshot(): JsonValue { return {value: this.#value, min: this.min, max: this.max, float: this.float, ...(this.origin !== undefined ? {origin: this.origin} : {})}; }
  exportOptions(): ModuleOptionsJson {
    return {control: this.kind, ...(Number.isFinite(this.min) ? {min: this.min} : {}), ...(Number.isFinite(this.max) ? {max: this.max} : {}), float: this.float, value: this.#value,
      ...(this.origin !== undefined ? {origin: this.origin} : {})};
  }
  protected receive(input: Message): void | false {
    const number = numberOf(input);
    if (input.selector === 'bang') { this.outputs.value.send(numberMessage(this.#value, this.float, input.time)); return; }
    if (number === undefined) return false;
    this.set(number, {silent: input.selector === 'set', time: input.time});
  }
  #clamp(value: number): number {
    const bounded = Math.min(Math.max(this.min, this.max), Math.max(Math.min(this.min, this.max), value));
    return this.float ? bounded : Math.round(bounded);
  }
}

// --- span --------------------------------------------------------------------------

/** Options of `SpanValue`: the range either end may take, whether the ends are floats, and where they start. */
export interface SpanValueOptions extends GraphModuleOptions {
  /** The lowest value either end can have. Default 0. */
  readonly min?: number;
  /** The highest. Default 127. */
  readonly max?: number;
  /** Hold and send floats; otherwise the ends are whole numbers. Default false. */
  readonly float?: boolean;
  /** The lower end it starts with. Default `min`. */
  readonly low?: number;
  /** The upper end it starts with. Default `max`. */
  readonly high?: number;
}

/**
 * Two numbers that are the ends of a part of a range (DEC-109) — the keys or
 * the velocities something answers to — shown as a slider with two handles.
 * The lower end is never above the upper.
 */
export class SpanValue extends ControlModule {
  static readonly type = 'webmusic.span';
  readonly kind = 'range';
  readonly inputs = {span: this.input('span', 'two numbers set the lower and the upper end; low or high and a number set one; set, bang', value => this.receive(value))};
  readonly outputs = {span: this.output('span', 'the two ends as a list'), low: this.output('low', 'the lower end'), high: this.output('high', 'the upper end')};
  readonly min: number;
  readonly max: number;
  readonly float: boolean;
  #low: number;
  #high: number;

  constructor(options: SpanValueOptions = {}) {
    super(SpanValue.type, options);
    const min = finite(options.min) ? options.min : 0, max = finite(options.max) ? options.max : 127;
    this.min = Math.min(min, max);
    this.max = Math.max(min, max);
    this.float = options.float === true;
    this.#low = this.#clamp(finite(options.low) ? options.low : this.min);
    this.#high = Math.max(this.#low, this.#clamp(finite(options.high) ? options.high : this.max));
  }

  get low(): number { return this.#low; }
  get high(): number { return this.#high; }
  /**
   * Set either end or both, each moved into the range, and send them;
   * `silent` stores them without sending. Given in the wrong order they are
   * taken in the right one; one end alone stops at the other.
   */
  set(ends: {low?: number; high?: number}, options: {silent?: boolean; time?: number} = {}): void {
    let low = finite(ends.low) ? this.#clamp(ends.low) : this.#low, high = finite(ends.high) ? this.#clamp(ends.high) : this.#high;
    if (low > high) {
      if (finite(ends.low) && finite(ends.high)) [low, high] = [high, low];
      else if (finite(ends.low)) low = high;
      else high = low;
    }
    this.#low = low;
    this.#high = high;
    this.changed();
    if (!options.silent) this.#send(options.time);
  }
  snapshot(): JsonValue { return {low: this.#low, high: this.#high, min: this.min, max: this.max, float: this.float}; }
  exportOptions(): ModuleOptionsJson { return {min: this.min, max: this.max, float: this.float, low: this.#low, high: this.#high}; }
  protected receive(input: Message): void | false {
    if (input.selector === 'bang') { this.#send(input.time); return; }
    const silent = input.selector === 'set';
    const atoms = silent ? input.atoms : atomsOf(input);
    const first = atoms[0];
    const named = input.selector === 'low' || input.selector === 'high' ? input.selector
      : first?.type === 'symbol' && (first.value === 'low' || first.value === 'high') ? first.value : undefined;
    const numbers = (named && input.selector === named ? input.atoms : atoms).filter(isNumberAtom).map(atom => atom.value);
    if (!numbers.length) return false;
    if (named) this.set({[named]: numbers[0]}, {silent, time: input.time});
    else if (numbers.length > 1) this.set({low: numbers[0], high: numbers[1]}, {silent, time: input.time});
    else return false;
  }
  #clamp(value: number): number {
    const bounded = Math.min(this.max, Math.max(this.min, value));
    return this.float ? bounded : Math.round(bounded);
  }
  #send(time?: number): void {
    const atom = (value: number) => this.float ? floatAtom(value) : intAtom(value);
    // Right to left, as a box's outlets fire: the single ends first, then the pair.
    this.outputs.high.send(numberMessage(this.#high, this.float, time));
    this.outputs.low.send(numberMessage(this.#low, this.float, time));
    this.outputs.span.send(message('list', [atom(this.#low), atom(this.#high)], time));
  }
}

// --- choice ------------------------------------------------------------------------

/** Options of `Choice`: the control that shows it, the items, and the index chosen at the start. */
export interface ChoiceOptions extends GraphModuleOptions {
  /** Which control shows it: a menu, tabs or a list of rows (DEC-114). Default `menu`. */
  readonly control?: 'menu' | 'tab' | 'list';
  /** The items to choose among; at least one. */
  readonly items: readonly string[];
  /** The index chosen at the start. Default 0. */
  readonly value?: number;
}

/** One of several named items, shown as a menu, as tabs or as a list. */
export class Choice extends ControlModule {
  static readonly type = 'webmusic.choice';
  readonly kind: 'menu' | 'tab' | 'list';
  readonly inputs = {index: this.input('index', 'index to choose and output, set, bang', value => this.receive(value))};
  readonly outputs = {index: this.output('index', 'index'), item: this.output('item', 'item')};
  readonly items: readonly string[];
  #index: number;

  constructor(options: ChoiceOptions) {
    super(Choice.type, options);
    if (options.control !== undefined && options.control !== 'menu' && options.control !== 'tab' && options.control !== 'list') throw new TypeError('A choice is shown as menu, tab or list.');
    this.kind = options.control ?? 'menu';
    if (!Array.isArray(options.items) || !options.items.length || !options.items.every(item => typeof item === 'string')) {
      throw new TypeError(`${this.kind} needs at least one item.`);
    }
    this.items = Object.freeze([...options.items]);
    this.#index = this.#clamp(finite(options.value) ? options.value : 0);
  }

  /** The chosen index. */
  get value(): number { return this.#index; }
  /** Choose an index and send it; `silent` stores it without sending. */
  set(index: number, options: {silent?: boolean; time?: number} = {}): void {
    this.#index = this.#clamp(index);
    this.changed();
    if (!options.silent) this.#send(options.time);
  }
  snapshot(): JsonValue { return {items: this.items, index: this.#index}; }
  exportOptions(): ModuleOptionsJson { return {control: this.kind, items: this.items, value: this.#index}; }
  protected receive(value: Message): void | false {
    const number = numberOf(value);
    if (value.selector === 'bang') { this.#send(value.time); return; }
    if (number === undefined) return false;
    this.set(number, {silent: value.selector === 'set', time: value.time});
  }
  #send(time?: number): void {
    // Right to left: the item, then the index.
    this.outputs.item.send(messageFromAtoms([symbolAtom(this.items[this.#index]!)], time));
    this.outputs.index.send(message('int', [intAtom(this.#index)], time));
  }
  #clamp(value: number): number { return Math.max(0, Math.min(this.items.length - 1, Math.trunc(value))); }
}

// --- message box ---------------------------------------------------------------------

/** Options of `MessageBox`: the message text, where commas separate messages and `$1`…`$9` take the input's values. */
export interface MessageBoxOptions extends GraphModuleOptions {
  /** The message text; commas separate messages sent one after another, and `$1`…`$9` take the input's values. */
  readonly text?: string;
}

/** A message kept as text and sent when triggered. */
export class MessageBox extends ControlModule {
  static readonly type = 'webmusic.message-box';
  readonly kind = 'message';
  readonly inputs = {trigger: this.input('trigger', 'bang outputs, $1… fill from any message, set', value => this.receive(value))};
  readonly outputs = {message: this.output('message', 'the message')};
  #text: string;
  constructor(options: MessageBoxOptions = {}) {
    super(MessageBox.type, options);
    if (options.text !== undefined && typeof options.text !== 'string') throw new TypeError('A message box holds text.');
    this.#text = options.text ?? '';
  }
  get text(): string { return this.#text; }
  set text(value: string) { this.#text = value; this.changed(); }
  /** Send the text as messages, with `$1`… taken from `values`. */
  send(values: readonly Atom[] = [], time?: number): void {
    const texts: string[] = [];
    const text = (place: number) => { const atom = values[place]; return texts[place] ??= atom ? formatMessage(messageFromAtoms([atom])) : '0'; };
    for (const part of this.#text.split(',')) {
      const pieces = part.split(/\$([1-9])/).map((piece, index) => index % 2 ? text(Number(piece) - 1) : piece);
      if (!mayWrite(pieces.reduce((sum, piece) => sum + piece.length, 0), error => this.fail(error))) return;
      const filled = pieces.join('').trim();
      if (filled) this.outputs.message.send(parseMessage(filled, time));
    }
  }
  snapshot(): JsonValue { return {text: this.#text}; }
  exportOptions(): ModuleOptionsJson { return {text: this.#text}; }
  protected receive(value: Message): void | false {
    if (value.selector === 'set') { this.text = value.atoms.map(atom => formatMessage(messageFromAtoms([atom]))).join(' '); return; }
    this.send(value.selector === 'bang' ? [] : atomsOf(value), value.time);
  }
}

// --- value list --------------------------------------------------------------------

/** Options of `ValueList`: how many values, their range, whether they are floats, and the values it starts with. */
export interface ValueListOptions extends GraphModuleOptions {
  /** How many values, 1 to 128. Default 8. */
  readonly count?: number;
  readonly min?: number;
  readonly max?: number;
  /** Hold floats. Default true. */
  readonly float?: boolean;
  /** The values it starts with; missing ones are `min`. */
  readonly values?: readonly number[];
}

/** A list of numbers within one range, shown as a row of sliders. */
export class ValueList extends ControlModule {
  static readonly type = 'webmusic.value-list';
  readonly kind = 'multislider';
  readonly inputs = {values: this.input('values', 'list to set and output, set, bang', value => this.receive(value))};
  readonly outputs = {values: this.output('values', 'list of values')};
  readonly min: number;
  readonly max: number;
  readonly float: boolean;
  readonly #values: number[];

  constructor(options: ValueListOptions = {}) {
    super(ValueList.type, options);
    const count = whole('count', options.count, 8, 1, 128);
    this.min = finite(options.min) ? options.min : 0;
    this.max = finite(options.max) ? options.max : 1;
    this.float = options.float !== false;
    const saved = options.values;
    this.#values = Array.from({length: count}, (_, index) => this.#clamp(Array.isArray(saved) && finite(saved[index]) ? saved[index] : this.min));
  }

  get values(): readonly number[] { return [...this.#values]; }
  /** Set values from the first on and send the list; `silent` stores them without sending. */
  set(values: readonly number[], options: {silent?: boolean; time?: number} = {}): void {
    values.forEach((value, index) => { if (finite(value) && index < this.#values.length) this.#values[index] = this.#clamp(value); });
    this.changed();
    if (!options.silent) this.#send(options.time);
  }
  snapshot(): JsonValue { return {values: [...this.#values], min: this.min, max: this.max, float: this.float}; }
  exportOptions(): ModuleOptionsJson { return {count: this.#values.length, min: this.min, max: this.max, float: this.float, values: [...this.#values]}; }
  protected receive(value: Message): void | false {
    const atoms = atomsOf(value);
    if (value.selector === 'bang') { this.#send(value.time); return; }
    const silent = value.selector === 'set';
    const given = silent ? atoms.slice(1) : atoms;
    if (!silent && !given.some(isNumberAtom)) return false;
    // A value that is not a number leaves its place as it is.
    this.set(given.map(atom => isNumberAtom(atom) ? atom.value : NaN), {silent, time: value.time});
  }
  #send(time?: number): void {
    this.outputs.values.send(message('list', this.#values.map(value => this.float ? floatAtom(value) : intAtom(value)), time));
  }
  #clamp(value: number): number {
    const bounded = Math.min(Math.max(this.min, this.max), Math.max(Math.min(this.min, this.max), value));
    return this.float ? bounded : Math.round(bounded);
  }
}

// --- matrix ------------------------------------------------------------------------

/** Options of `Matrix`: its columns and rows, and its cells by row. */
export interface MatrixOptions extends GraphModuleOptions {
  /** 1 to 32. Default 4. */
  readonly columns?: number;
  /** 1 to 32. Default 4. */
  readonly rows?: number;
  /** The cells by row, 0 or 1 each. */
  readonly cells?: readonly number[];
}

/** A grid of on/off cells. */
export class Matrix extends ControlModule {
  static readonly type = 'webmusic.matrix';
  readonly kind = 'matrix';
  readonly inputs = {cell: this.input('cell', 'column row value, cells and a value for each by row, clear, bang', value => this.receive(value))};
  readonly outputs = {cell: this.output('cell', 'column row value')};
  readonly columns: number;
  readonly rows: number;
  readonly #cells: number[];

  constructor(options: MatrixOptions = {}) {
    super(Matrix.type, options);
    this.columns = whole('columns', options.columns, 4, 1, 32);
    this.rows = whole('rows', options.rows, 4, 1, 32);
    const saved = options.cells;
    this.#cells = Array.from({length: this.columns * this.rows}, (_, index) => Array.isArray(saved) && saved[index] === 1 ? 1 : 0);
  }

  /** The cells by row, 0 or 1 each. */
  get cells(): readonly number[] { return [...this.#cells]; }
  /** Set one cell and send it; `silent` stores it without sending. Cells outside the grid are ignored. */
  set(column: number, row: number, on: boolean, options: {silent?: boolean; time?: number} = {}): void {
    if (column < 0 || column >= this.columns || row < 0 || row >= this.rows) return;
    this.#cells[row * this.columns + column] = on ? 1 : 0;
    this.changed();
    if (!options.silent) this.#send(column, row, on ? 1 : 0, options.time);
  }
  /** Set every cell, by row, and send each; `silent` stores them without sending. A list of another length is refused with `false`. */
  setCells(cells: readonly number[], options: {silent?: boolean; time?: number} = {}): boolean {
    if (cells.length !== this.#cells.length) return false;
    cells.forEach((cell, index) => { this.#cells[index] = cell ? 1 : 0; });
    this.changed();
    // What it sends is what it was given: a cell that is set in answer sends for itself.
    if (!options.silent) cells.forEach((cell, index) => this.#send(index % this.columns, Math.floor(index / this.columns), cell ? 1 : 0, options.time));
    return true;
  }
  clear(): void { this.#cells.fill(0); this.changed(); }
  snapshot(): JsonValue { return {columns: this.columns, rows: this.rows, cells: [...this.#cells]}; }
  exportOptions(): ModuleOptionsJson { return {columns: this.columns, rows: this.rows, cells: [...this.#cells] as ProjectJson}; }
  protected receive(value: Message): void | false {
    if (value.selector === 'clear') { this.clear(); return; }
    if (value.selector === 'cells') return this.setCells(value.atoms.filter(isNumberAtom).map(atom => atom.value), {time: value.time}) ? undefined : false;
    if (value.selector === 'bang') {
      for (let row = 0; row < this.rows; row++) for (let column = 0; column < this.columns; column++) if (this.#cells[row * this.columns + column]) this.#send(column, row, 1, value.time);
      return;
    }
    const silent = value.selector === 'set';
    const numbers = (silent ? value.atoms : atomsOf(value)).filter(isNumberAtom).map(atom => Math.trunc(atom.value));
    if (numbers.length < 3) return false;
    const [column, row, on] = numbers as [number, number, number];
    if (column < 0 || column >= this.columns || row < 0 || row >= this.rows) return false;
    this.set(column, row, on !== 0, {silent, time: value.time});
  }
  #send(column: number, row: number, value: number, time?: number): void {
    this.outputs.cell.send(message('list', [intAtom(column), intAtom(row), intAtom(value)], time));
  }
}

/** Options of `Plot`: how it draws, the ends of what it draws, and the values it starts with. */
export interface PlotOptions extends GraphModuleOptions {
  /** `line` (default), `bars` or `map` (a strip of cells, darker for more). */
  readonly mode?: 'line' | 'bars' | 'map';
  /** The ends of what is drawn; from the values themselves by default. */
  readonly min?: number;
  readonly max?: number;
  /** The values it starts with, saved with the project. */
  readonly values?: readonly number[];
}

/** The most values a plot keeps. */
export const PLOT_MOST = 4096;

/**
 * A list of numbers drawn (DEC-144): a level over time, an analysis's bands,
 * a table a script made. A list sets what is drawn, a number is added at its
 * end (the oldest leaves after `PLOT_MOST`), `mode line|bars|map`, `clear`.
 * It draws and sends nothing: what moves it is what comes in.
 */
export class Plot extends ControlModule {
  static readonly type = 'webmusic.plot';
  readonly kind = 'plot';
  readonly inputs = {values: this.input('values', 'a list sets, a number adds, mode line|bars|map, clear', value => this.receive(value))};
  #values: number[];
  #mode: 'line' | 'bars' | 'map';
  readonly min?: number;
  readonly max?: number;

  constructor(options: PlotOptions = {}) {
    super(Plot.type, options);
    this.#mode = options.mode === 'bars' || options.mode === 'map' ? options.mode : 'line';
    if (finite(options.min)) this.min = options.min;
    if (finite(options.max)) this.max = options.max;
    this.#values = Array.isArray(options.values) ? options.values.filter(finite).slice(-PLOT_MOST) : [];
  }

  get values(): readonly number[] { return [...this.#values]; }
  get mode(): 'line' | 'bars' | 'map' { return this.#mode; }
  /** Draw `values` in place of what it holds. */
  set(values: readonly number[]): void { this.#values = values.filter(finite).slice(-PLOT_MOST); this.changed(); }
  /** Add one value at the end. */
  add(value: number): void { if (!finite(value)) return; this.#values.push(value); if (this.#values.length > PLOT_MOST) this.#values.shift(); this.changed(); }
  snapshot(): JsonValue {
    const low = this.min ?? (this.#values.length ? Math.min(...this.#values) : 0);
    const high = this.max ?? (this.#values.length ? Math.max(...this.#values) : 1);
    return {values: [...this.#values], mode: this.#mode, min: low, max: high > low ? high : low + 1};
  }
  exportOptions(): ModuleOptionsJson {
    return {mode: this.#mode, ...(this.min !== undefined ? {min: this.min} : {}), ...(this.max !== undefined ? {max: this.max} : {}), values: [...this.#values]};
  }
  protected receive(value: Message): void | false {
    const word = value.atoms[0]?.type === 'symbol' ? value.atoms[0].value : undefined;
    if (value.selector === 'clear') { this.set([]); return; }
    if (value.selector === 'mode' && (word === 'line' || word === 'bars' || word === 'map')) { this.#mode = word; this.changed(); return; }
    const numbers = value.atoms.filter(atom => atom.type === 'int' || atom.type === 'float').map(atom => atom.value as number);
    if (value.selector === 'int' || value.selector === 'float') { if (numbers[0] !== undefined) this.add(numbers[0]); return; }
    if (!numbers.length) return false;
    this.set(numbers);
  }
}

// --- text field ---------------------------------------------------------------------

/** Options of `TextField`: the text it starts with, what it says while it is empty, and the files it opens. */
export interface TextFieldOptions extends GraphModuleOptions {
  readonly text?: string;
  /** Said in it while it is empty. */
  readonly hint?: string;
  /** The files it opens, as an input's `accept` names them: `.csv,text/plain`. Any text file by default; empty for none. */
  readonly accept?: string;
}

/** The most characters a text field keeps. A project saves a text of up to `TEXT_FIELD_SAVED`. */
export const TEXT_FIELD_MOST = 2_000_000;
/** The longest text a project saves with a text field, the longest its format takes; a longer one is reported and saved as empty. */
export const TEXT_FIELD_SAVED = 65_536;

/** A file a text field offers: its name and what is in it. */
export interface OfferedFile { readonly name: string; readonly text?: string; readonly bytes?: readonly number[] }

/**
 * A text a person types, pastes or opens from a file, and a file they may
 * save (DEC-186): data into a graph and out of it. What is entered leaves as
 * `text <the text>`, and again on a bang; `text …` sets and sends, `set …`
 * sets. `offer <name> <text>` or `offer <name> <byte> <byte> …` offers a file,
 * which is saved only when the person presses it; `offer` alone takes it back.
 */
export class TextField extends ControlModule {
  static readonly type = 'webmusic.text-field';
  readonly kind = 'document';
  readonly inputs = {text: this.input('text', 'text sets and sends, set sets, bang sends, offer name data offers a file, clear', value => this.receive(value))};
  readonly outputs = {text: this.output('text', 'text and the whole text, as one symbol')};
  readonly hint: string;
  readonly accept: string;
  #text: string;
  /** Whether it was said that its text is too long to be saved: once, until a text that is saved is in it again. */
  #reported = false;
  #offer?: OfferedFile;

  constructor(options: TextFieldOptions = {}) {
    super(TextField.type, options);
    this.#text = typeof options.text === 'string' ? options.text.slice(0, TEXT_FIELD_MOST) : '';
    this.hint = typeof options.hint === 'string' ? options.hint : '';
    this.accept = typeof options.accept === 'string' ? options.accept : 'text/*,.csv,.tsv,.json,.txt';
  }

  get text(): string { return this.#text; }
  /** The file offered now, for what shows the field to save. */
  get offered(): OfferedFile | undefined { return this.#offer; }
  /** Hold `text` and, unless `quiet`, send it. */
  enter(text: string, quiet = false, time?: number): void {
    this.#text = text.slice(0, TEXT_FIELD_MOST);
    this.changed();
    if (!quiet) this.send(time);
  }
  send(time?: number): void { this.outputs.text.send(message('text', [symbolAtom(this.#text)], time)); }
  snapshot(): JsonValue {
    return {text: this.#text, hint: this.hint, accept: this.accept, ...(this.#offer ? {offer: {name: this.#offer.name, ...(this.#offer.text !== undefined ? {text: this.#offer.text} : {bytes: [...this.#offer.bytes ?? []]})}} : {})};
  }
  exportOptions(): ModuleOptionsJson {
    const {length} = this.#text, kept = length <= TEXT_FIELD_SAVED;
    if (!kept && !this.#reported) {
      // After the export: a host told in the middle of one could ask for another.
      queueMicrotask(() => { if (!this.disposed) this.fail(new RangeError(`This text field holds ${length} characters and a project saves at most ${TEXT_FIELD_SAVED}: it is saved empty.`)); });
    }
    this.#reported = !kept;
    return {text: kept ? this.#text : '', ...(this.hint ? {hint: this.hint} : {}), accept: this.accept};
  }
  protected receive(value: Message): void | false {
    const words = (atoms: readonly Atom[]) => atoms.map(atom => String(atom.value)).join(' ');
    if (value.selector === 'bang') { this.send(value.time); return; }
    if (value.selector === 'clear') { this.enter('', true); return; }
    if (value.selector === 'set') { this.enter(words(value.atoms), true); return; }
    if (value.selector === 'offer') {
      const [name, ...rest] = value.atoms;
      const bytes = rest.length > 0 && rest.every(atom => atom.type === 'int' || atom.type === 'float') ? rest.map(atom => (atom.value as number) & 255) : undefined;
      // A name is a name and no path: what saves it chooses the folder.
      const file = name === undefined ? '' : [...String(name.value)].map(letter => letter < ' ' || '\\/:*?"<>|'.includes(letter) ? '-' : letter).join('').slice(0, 120);
      this.#offer = file && rest.length ? Object.freeze({name: file, ...(bytes ? {bytes} : {text: words(rest)})}) : undefined;
      this.changed();
      return;
    }
    if (value.selector === 'text' || value.selector === 'symbol' || value.selector === 'list') this.enter(words(value.atoms), false, value.time);
    else return false;
  }
}
