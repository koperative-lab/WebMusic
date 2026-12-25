// PresetModule and NodesModule (DEC-076, DEC-097): a bank of presets over
// the modules beside it, and an interpolation pad. A preset captures every
// parameter and every value-holding control of the other modules in its
// context's registry, and recalls or blends them; recalling a control makes
// it send its value.
//
// Ownership: the bank and the pad's nodes are the module's own; the modules
// it captures are borrowed through the context's registry.

import {curveToList, type CurvePoint} from './curve';
import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {atomsOf, floatAtom, intAtom, isNumberAtom, message, type JsonValue, type Message} from './message';
import {ControlModule, MODULE_CONTROL} from './module-control';
import {PresetBank, applyParameters, captureParameters, type PresetValues} from './preset';
import type {ProjectJson} from './project-types';
import type {ModuleHandle} from './registry';

/**
 * The one value a control holds, as a number or a list of numbers of a length
 * the control bounds, with how to set it back. What a plot draws and what a
 * text field holds is data that passes through them, of any length or of
 * words, and is no setting: a preset leaves both.
 */
function controlValue(module: ModuleHandle): {value: number | number[]; restore(value: number | readonly number[]): Message} | undefined {
  const control = module.capabilities?.get(MODULE_CONTROL);
  const snapshot = control?.snapshot() as Record<string, JsonValue> | null | undefined;
  if (!control || !snapshot || typeof snapshot !== 'object') return undefined;
  // A control of a parameter holds no value: the parameter is captured with the module that owns it (DEC-100).
  if (snapshot.target !== undefined) return undefined;
  const float = snapshot.float === true;
  const number = (value: number) => float ? floatAtom(value) : intAtom(Math.round(value));
  switch (control.kind) {
    case 'toggle': return {value: snapshot.on ? 1 : 0, restore: value => message('int', [intAtom(Number(value) >= 0.5 ? 1 : 0)])};
    case 'number': case 'slider': case 'dial':
      return typeof snapshot.value === 'number' ? {value: snapshot.value, restore: value => message(float ? 'float' : 'int', [number(Number(value))])} : undefined;
    case 'menu': case 'tab': case 'list':
      return typeof snapshot.index === 'number' ? {value: snapshot.index, restore: value => message('int', [intAtom(Math.round(Number(value)))])} : undefined;
    case 'multislider':
      return Array.isArray(snapshot.values) ? {value: snapshot.values.map(Number), restore: value => message('list', (value as readonly number[]).map(number))} : undefined;
    case 'range':
      return {value: [Number(snapshot.low), Number(snapshot.high)], restore: value => message('list', (value as readonly number[]).map(number))};
    case 'curve': {
      const points = snapshot.points as unknown as readonly CurvePoint[];
      return {value: curveToList(points), restore: value => message('list', (value as readonly number[]).map(item => floatAtom(item)))};
    }
    case 'matrix':
      return {value: (snapshot.cells as readonly number[]).slice(), restore: value => message('cells', (value as readonly number[]).map(item => intAtom(item >= 0.5 ? 1 : 0)))};
    default: return undefined;
  }
}

/** Options of `PresetModule`: how many slots, and the stored slots by number. */
export interface PresetModuleOptions extends GraphModuleOptions {
  /** How many slots, 1 to 64. Default 16. */
  readonly count?: number;
  /** The stored slots, by number. */
  readonly slots?: Readonly<Record<string, PresetValues>>;
}

/** Stores and recalls the values of the modules beside it. Needs a context. */
export class PresetModule extends ControlModule {
  static readonly type = 'webmusic.preset';
  readonly kind = 'preset';
  readonly inputs = {control: this.input('control', 'slot to recall, store n, clear n, interp a b f, weights …', value => this.receive(value))};
  readonly outputs = {slot: this.output('slot', 'the slot recalled')};
  readonly count: number;
  readonly bank: PresetBank;
  #current = 0;

  constructor(options: PresetModuleOptions = {}) {
    super(PresetModule.type, options);
    const count = options.count;
    if (count !== undefined && !(typeof count === 'number' && Number.isFinite(count))) throw new TypeError('A preset count is a number.');
    this.count = Math.max(1, Math.min(64, Math.trunc(count ?? 16)));
    this.bank = new PresetBank(options.slots && typeof options.slots === 'object' ? options.slots : undefined);
  }

  /** The slot last stored or recalled; 0 after a blend. */
  get current(): number { return this.#current; }
  /** Capture the other modules into `slot`. */
  store(slot: number): void {
    if (slot < 1 || slot > this.count) return;
    this.bank.store(slot, this.#capture());
    this.#current = slot;
    this.changed();
  }
  /** Apply a stored slot and report it. With a `time` ahead on the module's clock, parameters are set then; controls send their values at once, carrying it. */
  recall(slot: number, time?: number): void {
    const values = this.bank.recall(slot);
    if (!values) return;
    this.#current = slot;
    this.#apply(values, time);
    this.changed();
    this.outputs.slot.send(message('int', [intAtom(slot)], time));
  }
  /** Apply a blend of stored slots, at `time` as `recall` does. */
  blend(values: PresetValues, time?: number): void { this.#apply(values, time); this.#current = 0; this.changed(); }

  snapshot(): JsonValue { return {count: this.count, stored: [...this.bank.slots], current: this.#current}; }
  exportOptions(): ModuleOptionsJson { return {count: this.count, slots: this.bank.toJSON() as ProjectJson}; }

  protected receive(value: Message): void | false {
    const numbers = atomsOf(value).filter(isNumberAtom).map(atom => atom.value);
    switch (value.selector) {
      case 'int': case 'float': this.recall(Math.trunc(numbers[0]!), value.time); return;
      case 'bang': if (this.#current) this.recall(this.#current, value.time); return;
      case 'store': this.store(Math.trunc(numbers[0] ?? 0)); return;
      case 'clear': this.bank.clear(Math.trunc(numbers[0] ?? 0)); this.changed(); return;
      case 'interp': {
        const [from, to, fraction] = numbers;
        if (from === undefined || to === undefined || fraction === undefined) return false;
        this.blend(this.bank.between(Math.trunc(from), Math.trunc(to), fraction), value.time);
        return;
      }
      case 'weights': this.blend(this.bank.interpolate(Object.fromEntries(numbers.map((weight, index) => [index + 1, weight]))), value.time); return;
      default: return false;
    }
  }

  #others(): ModuleHandle[] { return (this.context?.registry.snapshot() ?? []).filter(module => module.id !== this.id); }
  #capture(): PresetValues {
    const modules = this.#others();
    const values: Record<string, number | readonly number[]> = captureParameters(modules);
    for (const module of modules) {
      const held = controlValue(module);
      if (held) values[`${module.id}#value`] = held.value;
    }
    return values;
  }
  #apply(values: PresetValues, time?: number): void {
    const set = () => { applyParameters(this.#others(), values); };
    if (!this.later(time, set)) set();
    for (const module of this.#others()) {
      const value = values[`${module.id}#value`];
      const held = value === undefined ? undefined : controlValue(module);
      if (held) module.capabilities?.get(MODULE_CONTROL)?.interact({...held.restore(value!), ...(time !== undefined ? {time} : {})});
    }
  }
}

/** One node of an interpolation pad, in the unit square. */
export interface PadNode { readonly x: number; readonly y: number; readonly radius: number }

/** Each node's weight: how far the cursor reaches inside it, normalized to sum to 1. */
export function nodeWeights(nodes: readonly PadNode[], cursor: {x: number; y: number}): number[] {
  const raw = nodes.map(node => Math.max(0, 1 - Math.hypot(cursor.x - node.x, cursor.y - node.y) / node.radius));
  const total = raw.reduce((sum, weight) => sum + weight, 0);
  return total > 0 ? raw.map(weight => weight / total) : raw;
}

/** Options of `NodesModule`: how many nodes, where they are, and where the cursor starts. */
export interface NodesModuleOptions extends GraphModuleOptions {
  /** How many nodes, 2 to 12. Default 4. */
  readonly count?: number;
  /** The nodes; used when their number is `count`. Default: on a circle. */
  readonly nodes?: readonly PadNode[];
  readonly cursor?: {readonly x: number; readonly y: number};
}

/** An interpolation pad: a cursor among nodes, sent as one weight per node. */
export class NodesModule extends ControlModule {
  static readonly type = 'webmusic.nodes';
  readonly kind = 'nodes';
  readonly inputs = {control: this.input('control', 'cursor x y, node i x y', value => this.receive(value))};
  readonly outputs = {weights: this.output('weights', 'weights, one per node')};
  readonly #nodes: {x: number; y: number; radius: number}[];
  #cursor: {x: number; y: number};

  constructor(options: NodesModuleOptions = {}) {
    super(NodesModule.type, options);
    if (options.count !== undefined && !(typeof options.count === 'number' && Number.isFinite(options.count))) throw new TypeError('A node count is a number.');
    const count = Math.max(2, Math.min(12, Math.trunc(options.count ?? 4)));
    // Default nodes sit on a circle; the pad is the unit square.
    this.#nodes = Array.isArray(options.nodes) && options.nodes.length === count ? options.nodes.map(node => ({...node}))
      : Array.from({length: count}, (_, index) => {
        const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
        return {x: 0.5 + 0.3 * Math.cos(angle), y: 0.5 + 0.3 * Math.sin(angle), radius: 0.45};
      });
    this.#cursor = options.cursor && Number.isFinite(options.cursor.x) ? {...options.cursor} : {x: 0.5, y: 0.5};
  }

  get nodes(): readonly PadNode[] { return this.#nodes.map(node => ({...node})); }
  get cursor(): {readonly x: number; readonly y: number} { return {...this.#cursor}; }
  /** The weight of each node for the cursor where it is. */
  get weights(): number[] { return nodeWeights(this.#nodes, this.#cursor); }
  /** Move the cursor and send the weights. */
  moveCursor(x: number, y: number, time?: number): void { this.#cursor = {x: clamp(x), y: clamp(y)}; this.changed(); this.#send(time); }
  /** Move a node, and resize it when `radius` is given, and send the weights. */
  moveNode(index: number, x: number, y: number, radius?: number, time?: number): void {
    const node = this.#nodes[Math.trunc(index)];
    if (!node) return;
    node.x = clamp(x); node.y = clamp(y);
    if (radius !== undefined && radius > 0) node.radius = Math.min(1, radius);
    this.changed();
    this.#send(time);
  }

  snapshot(): JsonValue { return {nodes: this.nodes as unknown as JsonValue, cursor: {...this.#cursor}, weights: this.weights}; }
  exportOptions(): ModuleOptionsJson { return {count: this.#nodes.length, nodes: this.nodes as unknown as ProjectJson, cursor: {...this.#cursor}}; }
  protected receive(value: Message): void | false {
    const numbers = atomsOf(value).filter(isNumberAtom).map(atom => atom.value);
    if (value.selector === 'cursor' && numbers.length >= 2) { this.moveCursor(numbers[0]!, numbers[1]!, value.time); return; }
    if (value.selector === 'node' && numbers.length >= 3) { this.moveNode(numbers[0]!, numbers[1]!, numbers[2]!, numbers[3], value.time); return; }
    if (value.selector !== 'bang') return false;
    this.#send(value.time);
  }
  #send(time?: number): void { this.outputs.weights.send(message('list', this.weights.map(weight => floatAtom(weight)), time)); }
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
