// ModulationMatrix (DEC-106): the depths of several control signals on
// several parameters as one grid — a row for each source, a column for each
// parameter, and in each cell how far that source carries that parameter.
// Like ModulationDepth (DEC-104) it is a view and holds no value: a depth is
// its modulation's own, a write goes to the mapping, and a depth set
// anywhere else — a dial of the same depth, an editor — is shown and sent
// on. A project saves each depth once, in its modulation record.
//
// A cell nothing is connected in stands at zero. Writing another depth there
// connects the source to the parameter, where the context lends the making
// of modulations (`MODULATION_ROUTES`, as a project runtime does); the
// modulation is then the project's, like one that was cabled.
//
// Ownership: the matrix owns its ports and its subscriptions to the
// registry, the target modules and the parameters, and releases them in
// `dispose()`. The parameters, the mappings and whoever connected them are
// borrowed and never released here: a depth of zero leaves its modulation
// connected.

import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {floatAtom, intAtom, isNumberAtom, message, atomsOf, type JsonValue, type Message} from './message';
import {MODULATION_ROUTES} from './modulation-routes';
import {ControlModule} from './module-control';
import type {ParamMapping} from './param-audio';
import {ParameterAhead} from './parameter-ahead';
import {followParameter, type ParameterFollower} from './parameter-follow';
import type {ParamHandle} from './parameter';
import type {ProjectJson} from './project-types';

/** The most rows a matrix holds: the modules that make its control signals. */
export const MAX_MODULATION_MATRIX_SOURCES = 8;
/** The most columns a matrix holds: the parameters it modulates. */
export const MAX_MODULATION_MATRIX_TARGETS = 16;

/** One row: a module that makes a control signal. */
export interface ModulationMatrixSource {
  /** The module's ID in the matrix's own context. */
  readonly module: string;
  /** Its control outlet; `output` where none is named. */
  readonly port?: string;
  /** What the row is called; the module's ID where none is given. */
  readonly label?: string;
}

/** One column: a parameter of a module. */
export interface ModulationMatrixTarget {
  /** The module's ID in the matrix's own context. */
  readonly module: string;
  /** The parameter's ID on that module. */
  readonly parameter: string;
  /** What the column is called; the parameter's own label where none is given. */
  readonly label?: string;
  /**
   * The most a depth in this column can be set to, either way, in the
   * parameter's unit. By default the width of the range a control of the
   * parameter shows.
   */
  readonly span?: number;
}

/** Options of `ModulationMatrix`: its sources as rows and the parameters they modulate as columns. */
export interface ModulationMatrixOptions extends GraphModuleOptions {
  /** The rows, at most `MAX_MODULATION_MATRIX_SOURCES`: a module ID, or a module with its outlet and a label. */
  readonly sources?: readonly (string | ModulationMatrixSource)[];
  /** The columns, at most `MAX_MODULATION_MATRIX_TARGETS`. */
  readonly targets?: readonly ModulationMatrixTarget[];
}

interface Row { readonly module: string; readonly port: string; readonly label?: string }
/** A column with what it follows: the parameter now, and the subscriptions to it. */
interface Column extends ModulationMatrixTarget { handle?: ParamHandle; follower?: ParameterFollower; release?: () => void }

const name = (label: string, value: unknown): string => {
  if (typeof value !== 'string' || !value) throw new TypeError(`A modulation matrix's ${label} is an ID.`);
  return value;
};
const text = (label: string, value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new TypeError(`A modulation matrix's ${label} is text.`);
  return value;
};
const list = (label: string, value: unknown, most: number): readonly unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(`A modulation matrix's ${label} are a list.`);
  if (value.length > most) throw new RangeError(`A modulation matrix has at most ${most} ${label}.`);
  return value;
};
const takes = (handle: ParamHandle): boolean => handle.descriptor.modulation !== undefined && handle.descriptor.modulation !== 'none';

/** A grid that shows and sets how far each of several control signals carries each of several parameters. Needs a context. */
export class ModulationMatrix extends ControlModule {
  static readonly type = 'webmusic.modulation-matrix';
  readonly kind = 'modmatrix';
  /** The rows, in order. */
  readonly sources: readonly Readonly<{module: string; port: string; label?: string}>[];
  /** The columns, in order. */
  readonly targets: readonly ModulationMatrixTarget[];
  readonly inputs = {cell: this.input('cell', 'column row depth sets one depth, in its parameter\'s unit; set, clear, bang', value => this.receive(value))};
  readonly outputs = {cell: this.output('cell', 'column row depth, on every change')};
  readonly #rows: readonly Row[];
  readonly #columns: readonly Column[];
  /** Which rows' modules are in the registry now. */
  #present: boolean[];
  /** The depths last seen, by column then row: undefined where nothing is connected. */
  readonly #depths: (number | undefined)[][];
  /** The depths that wait for their time, by column then row. */
  readonly #ahead: readonly (readonly ParameterAhead[])[];
  readonly #releaseRegistry?: () => void;
  #silent = false;
  #time?: number;

  constructor(options: ModulationMatrixOptions = {}) {
    super(ModulationMatrix.type, options);
    this.#rows = Object.freeze(list('sources', options.sources, MAX_MODULATION_MATRIX_SOURCES).map(item => {
      if (typeof item === 'string') return Object.freeze({module: name('source', item), port: 'output'});
      if (item === null || typeof item !== 'object') throw new TypeError('A modulation matrix\'s source is a module ID, or a module with its outlet and a label.');
      const given = item as ModulationMatrixSource, label = text('label', given.label);
      return Object.freeze({module: name('source', given.module), port: given.port === undefined ? 'output' : name('outlet', given.port), ...(label !== undefined ? {label} : {})});
    }));
    const columns = list('targets', options.targets, MAX_MODULATION_MATRIX_TARGETS).map(item => {
      if (item === null || typeof item !== 'object') throw new TypeError('A modulation matrix\'s target is a module and a parameter.');
      const given = item as ModulationMatrixTarget, label = text('label', given.label);
      if (given.span !== undefined && (typeof given.span !== 'number' || !Number.isFinite(given.span) || given.span <= 0)) throw new RangeError('A modulation matrix\'s span is a number above zero.');
      return {module: name('target', given.module), parameter: name('parameter', given.parameter), ...(label !== undefined ? {label} : {}), ...(given.span !== undefined ? {span: given.span} : {})};
    });
    this.sources = this.#rows;
    this.targets = Object.freeze(columns.map(column => Object.freeze({...column})));
    this.#depths = columns.map(() => this.#rows.map(() => undefined));
    this.#ahead = columns.map(() => this.#rows.map(() => new ParameterAhead((time, action) => this.later(time, action))));
    this.#present = this.#rows.map(() => false);
    this.#columns = Object.freeze(columns.map((column): Column => ({...column})));
    // Followed once every column is held: a parameter that is there already is told of at once.
    this.#columns.forEach((held, index) => {
      held.follower = followParameter(this.context, {module: held.module, parameter: held.parameter}, this, handle => {
        held.release?.();
        held.handle = handle;
        held.release = handle?.subscribe(() => this.#observed(index));
        this.#observed(index, true);
      });
    });
    const registry = this.context?.registry;
    // The registry tells of every module that joins or leaves; the first call sees who is there already.
    if (registry && !registry.disposed && this.#rows.length) this.#releaseRegistry = registry.subscribe(() => this.#sources());
  }

  /**
   * The depth in one cell, in its parameter's unit: undefined where nothing
   * is connected, where the parameter is not there, and outside the grid.
   */
  depth(column: number, row: number): number | undefined {
    const target = this.#columns[column], source = this.#rows[row];
    const handle = target ? this.#live(target) : undefined;
    return source && handle ? this.#mapping(handle, source)?.depth : undefined;
  }

  /**
   * Set the depth in one cell, moved into its column's span either way, and
   * send it; `silent` sets it without sending. With a `time` ahead on the
   * module's clock it is set then, and sent at once with that time. A cell
   * nothing is connected in is connected when the depth is not zero and the
   * context lends the making of modulations. Returns false for a cell outside
   * the grid, whose source or parameter is not there, whose parameter takes no
   * modulation, or that could not be connected.
   */
  set(column: number, row: number, depth: number, options: {silent?: boolean; time?: number} = {}): boolean {
    const target = this.#columns[column], source = this.#rows[row];
    const handle = target ? this.#live(target) : undefined;
    if (!target || !source || !handle || !Number.isFinite(depth) || !takes(handle)) return false;
    const span = this.#span(target, handle);
    const next = Math.min(span, Math.max(-span, depth)), now = this.#mapping(handle, source)?.depth;
    // What cannot be connected is refused now, as it is for a depth of this moment.
    if ((now !== undefined || this.#present[row]) && this.#ahead[column]![row]!.set(options.time, [now ?? 0], [next],
      () => { this.set(column, row, next, {silent: true}); }, options.silent ? undefined : () => this.#send(column, row, next, options.time))) return true;
    this.#silent = options.silent === true;
    this.#time = options.time;
    try {
      const mapping = this.#mapping(handle, source);
      if (mapping) { mapping.setDepth(next); return true; }
      // Nothing is connected and nothing is asked for: the cell stands at zero as it is.
      if (next === 0) return true;
      if (!this.#present[row]) return false;
      const made = this.context?.capabilities.get(MODULATION_ROUTES)?.connect({
        source: {moduleId: source.module, port: source.port}, target: {moduleId: target.module, param: target.parameter}, depth: next});
      // A lender tells the parameter, which tells this matrix; look once more for one that does not.
      if (made) this.#observed(column);
      return made !== undefined;
    } catch (error) { this.fail(error); return false; }
    finally { this.#silent = false; this.#time = undefined; }
  }

  /** Set every connected cell to zero. The modulations stay connected. */
  clear(options: {silent?: boolean; time?: number} = {}): void {
    this.#columns.forEach((_, column) => this.#rows.forEach((_, row) => { if (this.depth(column, row)) this.set(column, row, 0, options); }));
  }

  /**
   * The grid as a presenter draws it. `rows` has each source's `label` and
   * `module`, `disabled` while that module is not there. `columns` has each
   * parameter's `label`, `module`, `parameter` and `unit`, the `span` its
   * depths run over either way — widened to hold a depth that was set past
   * it elsewhere — and `disabled` while the parameter is not there or takes
   * no modulation. `depths` holds, by row and then column, each depth in its
   * parameter's unit, zero where nothing is connected. `disabled` is true
   * for a grid with no row or no column.
   */
  snapshot(): JsonValue {
    const columns = this.#columns.map((target, column) => {
      const handle = this.#live(target);
      const depths = this.#rows.map((_, row) => Math.abs(this.#depths[column]![row] ?? 0));
      return {label: target.label ?? handle?.descriptor.label ?? target.parameter, module: target.module, parameter: target.parameter, unit: handle?.descriptor.unit ?? '',
        span: handle ? Math.max(this.#span(target, handle), ...depths) : 1, disabled: !handle || !takes(handle)};
    });
    const rows = this.#rows.map((source, row) => ({label: source.label ?? source.module, module: source.module, disabled: !this.#present[row]}));
    return {rows, columns, depths: this.#rows.map((_, row) => this.#columns.map((_, column) => this.#depths[column]![row] ?? 0)), disabled: !rows.length || !columns.length};
  }

  /** The rows and the columns. Each depth is its modulation's own and is saved with it. */
  exportOptions(): ModuleOptionsJson {
    return {
      sources: this.#rows.map(source => ({module: source.module, ...(source.port !== 'output' ? {port: source.port} : {}), ...(source.label !== undefined ? {label: source.label} : {})})) as ProjectJson,
      targets: this.targets.map(target => ({...target})) as ProjectJson,
    };
  }

  /**
   * `column row depth` sets one depth, in its parameter's unit; `set` before
   * them sets it without sending. `clear` sets every connected cell to zero.
   * A bang sends every connected cell.
   */
  protected receive(input: Message): void | false {
    if (input.selector === 'clear') { this.clear({time: input.time}); return; }
    if (input.selector === 'bang') {
      this.#columns.forEach((_, column) => this.#rows.forEach((_, row) => { const depth = this.depth(column, row); if (depth !== undefined) this.#send(column, row, depth, input.time); }));
      return;
    }
    const silent = input.selector === 'set';
    const numbers = (silent ? input.atoms : atomsOf(input)).filter(isNumberAtom).map(atom => atom.value);
    if (numbers.length < 3) return false;
    this.set(Math.trunc(numbers[0]!), Math.trunc(numbers[1]!), numbers[2]!, {silent, time: input.time});
  }

  /** A graph that commits has prepared every module and then connects its modulations: look for all of them. */
  protected override onActivate(): void {
    this.#sources();
    this.#columns.forEach((column, index) => { column.follower?.resolve(); this.#observed(index); });
  }

  protected override onDispose(): void {
    this.#releaseRegistry?.();
    for (const column of this.#columns) { column.release?.(); column.release = undefined; column.handle = undefined; column.follower?.release(); }
  }

  #live(target: Column): ParamHandle | undefined {
    const handle = target.handle;
    return handle && !handle.snapshot.disposed ? handle : undefined;
  }

  /** How far a column's parameter can be carried either way: the span it was given, or the width of the range a control of the parameter shows. */
  #span(target: Column, handle: ParamHandle): number {
    if (target.span !== undefined) return target.span;
    const range = handle.descriptor.displayRange ?? handle.descriptor.range;
    const span = Math.abs(range.max - range.min);
    return Number.isFinite(span) && span > 0 ? span : 1;
  }

  /** The first modulation of the parameter that a source makes. */
  #mapping(handle: ParamHandle, source: Row): ParamMapping | undefined {
    return handle.modulations.find(mapping => mapping.source === source.module && mapping.active);
  }

  #sources(): void {
    if (this.disposed) return;
    const registry = this.context?.registry;
    const present = this.#rows.map(source => !!registry && !registry.disposed && source.module !== this.id && registry.get(source.module) !== undefined);
    if (present.every((value, row) => value === this.#present[row])) return;
    this.#present = present;
    this.changed();
  }

  /** A parameter says so when a signal is connected, released or given another depth; `always` for a column that is another parameter or none. */
  #observed(column: number, always = false): void {
    if (this.disposed) return;
    const target = this.#columns[column], seen = this.#depths[column];
    if (!seen) return;
    const handle = target ? this.#live(target) : undefined;
    let moved = always;
    this.#rows.forEach((source, row) => {
      const depth = handle ? this.#mapping(handle, source)?.depth : undefined;
      if (depth === seen[row]) return;
      seen[row] = depth;
      moved = true;
      if (depth !== undefined && !this.#silent) this.#send(column, row, depth, this.#time);
    });
    if (moved) this.changed();
  }

  #send(column: number, row: number, depth: number, time?: number): void {
    this.outputs.cell.send(message('list', [intAtom(column), intAtom(row), floatAtom(depth)], time));
  }
}
