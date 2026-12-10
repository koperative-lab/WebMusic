// Message functions (DEC-097): pure computations on values, each also usable
// as a module through `functionModule`. A function is called with plain
// values; its `module` binding says which ports it has in a graph and how
// messages reach it. Hot inputs produce output; the others store an operand,
// and every output carries the time of the message that caused it.

import {
  atomsOf, bang, floatAtom, formatMessage, intAtom, isNumberAtom, message, messageFromAtoms, numberOf, symbolAtom,
  type Atom, type Message, type MessageInputPort, type MessageOutputPort,
} from '../module/message';
import type {ProjectJsonObject} from '../module/project-types';
import {compileExpr} from './expr';
import {GraphModule, numberedPort, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';

// --- values --------------------------------------------------------------------

/** A number or a word, as options and function arguments carry them. */
export type MessageValue = number | string;

/** The atom of a value: an integer is an int, another number a float, a string a symbol. */
export function atomOf(value: MessageValue, float = false): Atom {
  if (typeof value === 'string') return symbolAtom(value);
  return float || !Number.isInteger(value) ? floatAtom(value) : intAtom(value);
}

const isValue = (value: unknown): value is MessageValue => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
const sameAtom = (a: Atom | undefined, b: Atom | undefined) =>
  !!a && !!b && (isNumberAtom(a) && isNumberAtom(b) ? a.value === b.value : a.type === b.type && JSON.stringify(a.value) === JSON.stringify(b.value));
const textOf = (atom: Atom) => formatMessage(messageFromAtoms([atom]));
/** A number message of the right type. */
export const numberMessage = (value: number, float: boolean, time?: number): Message =>
  float ? message('float', [floatAtom(value)], time) : message('int', [intAtom(Math.round(value))], time);

const record = (input: unknown): Record<string, unknown> => input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
function values(name: string, key: string, input: unknown, what: string): readonly MessageValue[] {
  if (!Array.isArray(input) || !input.length || !input.every(isValue)) throw new TypeError(`${name} needs ${what} in "${key}".`);
  return Object.freeze([...input]);
}

// --- the binding and its adapter ---------------------------------------------

/** One port of a function module: its ID and the label a host shows. */
export interface FunctionPortSpec { readonly id: string; readonly label: string }

/** What a function's module instance may use. */
export interface FunctionHost {
  /** Send from output `index`. */
  send(index: number, message: Message): void;
  /** Uniform numbers in [0, 1). */
  readonly random: () => number;
  /** Write one line for the function named `name`. */
  print(name: string, text: string): void;
}

/** One function at work in a graph: it holds the operands its inputs store. */
export interface FunctionInstance {
  receive(index: number, message: Message): void;
}

/** How a function is placed in a graph: its module type, options and ports. */
export interface FunctionBinding<Options> {
  /** The module type it is saved as, such as `webmusic.scale`. */
  readonly type: string;
  /** Complete options from partial or saved ones. Throws a TypeError, RangeError or SyntaxError that names the problem. */
  options(input: unknown): Options;
  inputs(options: Options): readonly FunctionPortSpec[];
  outputs(options: Options): readonly FunctionPortSpec[];
  bind(options: Options, host: FunctionHost): FunctionInstance;
}

/** A function a graph can place. */
export interface MessageFunction<Options> { readonly module: FunctionBinding<Options> }

/**
 * Options of a function module: the function's options, the random numbers a
 * function draws, and what every graph module takes.
 */
export interface FunctionModuleOptions<Options> extends GraphModuleOptions {
  /** The function's options; absent ones take their defaults. */
  readonly options?: Partial<Options>;
  /** Uniform numbers in [0, 1) for functions that draw one. Defaults to `Math.random`. */
  readonly random?: () => number;
  /** Where a printing function writes. Defaults to `console.log`. */
  readonly print?: (name: string, text: string) => void;
}

/** The one Headless adapter that gives a message function ports. */
export class FunctionModule<Options extends object = object> extends GraphModule {
  /** The message inputs, by port ID. */
  readonly inputs: Readonly<Record<string, MessageInputPort>>;
  /** The message outputs, by port ID. */
  readonly outputs: Readonly<Record<string, MessageOutputPort>>;
  readonly #options: Options;

  constructor(fn: MessageFunction<Options>, init: FunctionModuleOptions<Options> = {}) {
    super(fn.module.type, init);
    const options = this.#options = fn.module.options(init.options ?? {});
    const holder: {instance?: FunctionInstance} = {};
    this.inputs = Object.freeze(Object.fromEntries(fn.module.inputs(options).map((spec, index) =>
      [spec.id, this.input(spec.id, spec.label, value => holder.instance?.receive(index, value))])));
    const outputs = fn.module.outputs(options).map(spec => this.output(spec.id, spec.label));
    this.outputs = Object.freeze(Object.fromEntries(outputs.map(port => [port.id, port])));
    holder.instance = fn.module.bind(options, {
      send: (index, value) => { if (!this.disposed) outputs[index]?.send(value); },
      random: init.random ?? Math.random,
      print: init.print ?? ((name, text) => console.log(`${name}: ${text}`)),
    });
  }

  /** The options it was made with. Operands stored through an input are not saved. */
  get options(): Options { return this.#options; }
  exportOptions(): ModuleOptionsJson { return this.#options as unknown as ProjectJsonObject; }
}

/** A module with ports that calls `fn` as messages arrive. */
export function functionModule<Options extends object>(fn: MessageFunction<Options>, init: FunctionModuleOptions<Options> = {}): FunctionModule<Options> {
  return new FunctionModule(fn, init);
}

const bind = <F extends (...args: never[]) => unknown, Options>(fn: F, module: FunctionBinding<Options>): F & MessageFunction<Options> =>
  Object.freeze(Object.assign(fn, {module: Object.freeze(module)}));
const port = (id: string, label: string): FunctionPortSpec => ({id, label});
const numbered = (direction: 'in' | 'out', labels: readonly string[]): FunctionPortSpec[] => labels.map((label, index) => port(numberedPort(direction, index), label));

// --- scale -----------------------------------------------------------------------

/**
 * Options of `scale`: the input and output ranges, the curve's exponent, and
 * whether a graph sends floats for an int.
 */
export interface ScaleOptions {
  readonly inLow: number;
  readonly inHigh: number;
  readonly outLow: number;
  readonly outHigh: number;
  /** Curve of the mapping; 1 is linear. */
  readonly exponent?: number;
  /** In a graph, send floats even for an int input. */
  readonly float?: boolean;
}

/** Map `value` from the input range onto the output range. Values outside the input range extend the line. */
export const scale = bind(function scale(value: number, range: ScaleOptions): number {
  const span = range.inHigh - range.inLow;
  const fraction = span === 0 ? 0 : (value - range.inLow) / span;
  const exponent = range.exponent ?? 1;
  const shaped = exponent === 1 ? fraction : Math.sign(fraction) * Math.abs(fraction) ** exponent;
  return range.outLow + shaped * (range.outHigh - range.outLow);
}, {
  type: 'webmusic.scale',
  options(input): ScaleOptions {
    const {inLow, inHigh, outLow, outHigh, exponent, float} = record(input);
    if (!finite(inLow) || !finite(inHigh) || !finite(outLow) || !finite(outHigh)) throw new TypeError('scale needs inLow, inHigh, outLow and outHigh.');
    return {inLow, inHigh, outLow, outHigh, exponent: finite(exponent) ? exponent : 1, float: float === true};
  },
  inputs: () => [port('value', 'value to scale'), port('inLow', 'input low'), port('inHigh', 'input high'), port('outLow', 'output low'), port('outHigh', 'output high')],
  outputs: () => [port('result', 'scaled value')],
  bind(options, host) {
    const range: {-readonly [Key in keyof ScaleOptions]: ScaleOptions[Key]} = {...options};
    const keys = ['inLow', 'inHigh', 'outLow', 'outHigh'] as const;
    return {
      receive(index, value) {
        const number = numberOf(value);
        if (number === undefined) return;
        if (index > 0) { range[keys[index - 1]!] = number; return; }
        host.send(0, numberMessage(scale(number, range), range.float === true || value.selector === 'float', value.time));
      },
    };
  },
});

// --- select and route --------------------------------------------------------------

/** Options of `select`: the values that each send a bang from their own output. */
export interface SelectOptions { readonly matches: readonly MessageValue[] }

/** The index of the first of `matches` that equals `value`, or -1. Numbers compare by value, whatever their type. */
export const select = bind(function select(value: MessageValue | Atom | undefined, matches: readonly MessageValue[]): number {
  const subject = value === undefined || typeof value === 'object' ? value : atomOf(value);
  return matches.findIndex(match => sameAtom(atomOf(match), subject));
}, {
  type: 'webmusic.select',
  options: (input): SelectOptions => ({matches: values('select', 'matches', record(input).matches, 'at least one value to match')}),
  inputs: options => numbered('in', options.matches.length === 1 ? ['value to test', 'value to match'] : ['value to test']),
  outputs: options => numbered('out', [...options.matches.map(match => `bang on ${textOf(atomOf(match))}`), 'anything else']),
  bind(options, host) {
    const matches = [...options.matches];
    return {
      receive(index, value) {
        const atoms = atomsOf(value);
        if (index === 1) { const first = atoms[0]; if (first && (first.type === 'int' || first.type === 'float' || first.type === 'symbol')) matches[0] = first.value; return; }
        const found = select(value.selector === 'bang' ? symbolAtom('bang') : atoms[0], matches);
        if (found >= 0 && atoms.length <= 1) host.send(found, bang(value.time));
        else host.send(matches.length, value);
      },
    };
  },
});

/** Options of `route`: the first atoms that each send the rest of a message from their own output. */
export interface RouteOptions { readonly keys: readonly MessageValue[] }

/**
 * Route a message by its first element: the index of the key it starts with
 * and the rest of the message, or -1 and the message itself.
 */
export const route = bind(function route(value: Message, keys: readonly MessageValue[]): {index: number; message: Message} {
  const atoms = atomsOf(value);
  const index = keys.findIndex(key => sameAtom(atomOf(key), atoms[0]));
  return index < 0 ? {index, message: value} : {index, message: messageFromAtoms(atoms.slice(1), value.time)};
}, {
  type: 'webmusic.route',
  options: (input): RouteOptions => ({keys: values('route', 'keys', record(input).keys, 'at least one value to route')}),
  inputs: () => [port('message', 'message to route')],
  outputs: options => numbered('out', [...options.keys.map(key => `rest of ${textOf(atomOf(key))}`), 'anything else']),
  bind: (options, host) => ({
    receive(_index, value) {
      const routed = route(value, options.keys);
      host.send(routed.index < 0 ? options.keys.length : routed.index, routed.message);
    },
  }),
});

// --- trigger -----------------------------------------------------------------------

/** What one trigger output sends: a conversion of the input, or a fixed value. */
export type TriggerOutput = 'bang' | 'int' | 'float' | 'symbol' | 'list' | 'any' | {readonly value: MessageValue; readonly float?: boolean};
/** Options of `trigger`: what each output sends, right to left. */
export interface TriggerOptions { readonly outputs: readonly TriggerOutput[] }

const TRIGGER_KINDS: readonly string[] = ['bang', 'int', 'float', 'symbol', 'list', 'any'];
function convert(kind: TriggerOutput, value: Message): Message {
  if (typeof kind === 'object') return messageFromAtoms([atomOf(kind.value, kind.float)], value.time);
  const atoms = atomsOf(value);
  const first = atoms[0];
  switch (kind) {
    case 'bang': return bang(value.time);
    case 'int': return message('int', [intAtom(isNumberAtom(first) ? first.value : 0)], value.time);
    case 'float': return message('float', [floatAtom(isNumberAtom(first) ? first.value : 0)], value.time);
    case 'symbol': { const named = atoms.find(atom => atom.type === 'symbol'); return message('symbol', [symbolAtom(named?.type === 'symbol' ? named.value : value.selector)], value.time); }
    case 'list': return message('list', atoms, value.time);
    default: return value;
  }
}

/** One message per output, each a conversion of `value`, in output order. A graph sends them right to left. */
export const trigger = bind(function trigger(value: Message, outputs: readonly TriggerOutput[]): Message[] {
  return outputs.map(kind => convert(kind, value));
}, {
  type: 'webmusic.trigger',
  options(input): TriggerOptions {
    const given = record(input).outputs;
    if (given === undefined) return {outputs: ['bang', 'bang']};
    const valid = (item: unknown) => TRIGGER_KINDS.includes(item as string) || (!!item && typeof item === 'object' && isValue((item as {value?: unknown}).value));
    if (!Array.isArray(given) || !given.length || !given.every(valid)) throw new TypeError('trigger needs "outputs": bang, int, float, symbol, list, any or {value}.');
    return {outputs: Object.freeze([...given]) as readonly TriggerOutput[]};
  },
  inputs: () => [port('message', 'message to distribute')],
  outputs: options => numbered('out', options.outputs.map(kind => typeof kind === 'object' ? textOf(atomOf(kind.value, kind.float)) : kind)),
  bind: (options, host) => ({
    receive(_index, value) {
      const sent = trigger(value, options.outputs);
      // Right to left: the last output fires first.
      for (let index = sent.length - 1; index >= 0; index--) host.send(index, sent[index]!);
    },
  }),
});

// --- pack and unpack ---------------------------------------------------------------

/** The type of one slot of `pack` or `unpack`: `int`, `float` or `symbol`. */
export type SlotType = 'int' | 'float' | 'symbol';
/** One element of a packed list: its type, and the value it holds until one arrives. */
export type Slot = SlotType | {readonly type: SlotType; readonly value?: MessageValue};
/** Options of `pack` and `unpack`: the slots, each a type or a type with the value it starts with. */
export interface SlotOptions { readonly slots: readonly Slot[] }

const SLOT_TYPES: readonly string[] = ['int', 'float', 'symbol'];
function slotAtom(slot: Slot): Atom {
  const type = typeof slot === 'string' ? slot : slot.type;
  const value = typeof slot === 'string' ? undefined : slot.value;
  if (type === 'symbol') return symbolAtom(value === undefined ? '' : String(value));
  const number = typeof value === 'number' ? value : 0;
  return type === 'float' ? floatAtom(number) : intAtom(number);
}
function coerce(slot: Atom, value: Atom): Atom {
  if (slot.type === 'int') return isNumberAtom(value) ? intAtom(value.value) : slot;
  if (slot.type === 'float') return isNumberAtom(value) ? floatAtom(value.value) : slot;
  if (slot.type === 'symbol') return value.type === 'symbol' ? value : symbolAtom(textOf(value));
  return value;
}
function slotOptions(name: string, input: unknown): SlotOptions {
  const given = record(input).slots;
  if (given === undefined) return {slots: ['int', 'int']};
  const valid = (item: unknown) => SLOT_TYPES.includes(item as string) || (!!item && typeof item === 'object' && SLOT_TYPES.includes((item as {type?: string}).type as string)
    && ((item as {value?: unknown}).value === undefined || isValue((item as {value?: unknown}).value)));
  if (!Array.isArray(given) || !given.length || !given.every(valid)) throw new TypeError(`${name} needs "slots": int, float, symbol or {type, value}.`);
  return {slots: Object.freeze([...given]) as readonly Slot[]};
}
const asAtom = (value: MessageValue | Atom): Atom => typeof value === 'object' ? value : atomOf(value);

/** A list of `values`, each made the type of its slot; a slot with no value keeps its own. */
export const pack = bind(function pack(slots: readonly Slot[], values: readonly (MessageValue | Atom)[] = [], time?: number): Message {
  return message('list', slots.map((slot, index) => values[index] === undefined ? slotAtom(slot) : coerce(slotAtom(slot), asAtom(values[index]!))), time);
}, {
  type: 'webmusic.pack',
  options: (input): SlotOptions => slotOptions('pack', input),
  inputs: options => numbered('in', options.slots.map((_, index) => index === 0 ? 'first element, outputs the list' : `element ${index + 1}`)),
  outputs: () => [port('list', 'list')],
  bind(options, host) {
    const held = options.slots.map(slotAtom);
    const store = (atoms: readonly Atom[]) => atoms.forEach((atom, offset) => { if (offset < held.length) held[offset] = coerce(held[offset]!, atom); });
    return {
      receive(index, value) {
        const atoms = atomsOf(value);
        if (index > 0) { if (atoms[0]) held[index] = coerce(held[index]!, atoms[0]); return; }
        if (value.selector === 'bang') { host.send(0, message('list', held, value.time)); return; }
        if (value.selector === 'set') { store(atoms.slice(1)); return; }
        store(atoms);
        host.send(0, message('list', held, value.time));
      },
    };
  },
});

/** One message per slot from a list, each made the type of its slot; undefined where the list is shorter. */
export const unpack = bind(function unpack(value: Message, slots: readonly Slot[]): (Message | undefined)[] {
  const atoms = atomsOf(value);
  return slots.map((slot, index) => atoms[index] === undefined ? undefined : messageFromAtoms([coerce(slotAtom(slot), atoms[index]!)], value.time));
}, {
  type: 'webmusic.unpack',
  options: (input): SlotOptions => slotOptions('unpack', input),
  inputs: () => [port('list', 'list to split')],
  outputs: options => numbered('out', options.slots.map((_, index) => `element ${index + 1}`)),
  bind: (options, host) => ({
    receive(_index, value) {
      const sent = unpack(value, options.slots);
      for (let index = sent.length - 1; index >= 0; index--) { const part = sent[index]; if (part) host.send(index, part); }
    },
  }),
});

// --- expr --------------------------------------------------------------------------

/** Options of `expr`: the expression it evaluates over its inlets. */
export interface ExprOptions { readonly expression: string }

/**
 * Evaluate an expression of the `compileExpr` language with `inputs` as
 * `$i1`, `$f2`…. Compile once with `compileExpr` to evaluate many times.
 */
export const expr = bind(function expr(expression: string, inputs: readonly number[] = [], random?: () => number): number {
  return compileExpr(expression).evaluate(inputs, random).value;
}, {
  type: 'webmusic.expr',
  options(input): ExprOptions {
    const expression = record(input).expression;
    if (typeof expression !== 'string') throw new TypeError('expr needs an "expression".');
    compileExpr(expression);
    return {expression};
  },
  inputs: options => numbered('in', Array.from({length: compileExpr(options.expression).inlets}, (_, index) => index === 0 ? '$1, evaluates' : `$${index + 1}`)),
  outputs: () => [port('result', 'result')],
  bind(options, host) {
    const compiled = compileExpr(options.expression);
    const inputs = new Array<number>(compiled.inlets).fill(0);
    const evaluate = (time?: number) => {
      const result = compiled.evaluate(inputs, host.random);
      host.send(0, numberMessage(result.value, result.float, time));
    };
    return {
      receive(index, value) {
        if (index === 0 && value.selector === 'bang') { evaluate(value.time); return; }
        // A list into the first input fills the inputs in order.
        atomsOf(value).forEach((atom, offset) => { if (isNumberAtom(atom) && index + offset < inputs.length) inputs[index + offset] = atom.value; });
        if (index === 0) evaluate(value.time);
      },
    };
  },
});

// --- random ------------------------------------------------------------------------

/** A repeatable generator of uniform numbers in [0, 1) from a seed (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Options of `random`: the range of its results, and a seed that makes the series repeat. */
export interface RandomOptions {
  /** Results are 0 to `range` − 1. Default 2. */
  readonly range?: number;
  /** A seed makes the series repeat; without one each instance draws from its host. */
  readonly seed?: number;
}

/** A random integer from 0 to `range` − 1, drawn from `next`. */
export const random = bind(function random(range: number, next: () => number = Math.random): number {
  return Math.floor(next() * range);
}, {
  type: 'webmusic.random',
  options(input): RandomOptions {
    const {range, seed} = record(input);
    return {range: Math.max(1, Math.trunc(finite(range) ? range : 2)), ...(finite(seed) ? {seed} : {})};
  },
  inputs: () => [port('trigger', 'bang for a number, seed'), port('range', 'range')],
  outputs: () => [port('value', 'random int from 0')],
  bind(options, host) {
    let range = options.range ?? 2;
    let seed = options.seed;
    let next = seed === undefined ? host.random : seededRandom(seed);
    return {
      receive(index, value) {
        const number = numberOf(value);
        if (index === 1) { if (number !== undefined && number >= 1) range = Math.trunc(number); return; }
        if (value.selector === 'seed') {
          seed = number === undefined || number === 0 ? undefined : number;
          next = seed === undefined ? host.random : seededRandom(seed);
          return;
        }
        if (value.selector === 'bang') host.send(0, message('int', [intAtom(random(range, next))], value.time));
      },
    };
  },
});

// --- print -------------------------------------------------------------------------

/** Options of `print`: the name each printed line starts with. */
export interface PrintOptions { readonly name?: string }

/** Write a message as text, as `name: text`, and return that line. */
export const print = bind(function print(value: Message, name = 'print', write: (line: string) => void = line => console.log(line)): string {
  const line = `${name}: ${formatMessage(value)}`;
  write(line);
  return line;
}, {
  type: 'webmusic.print',
  options(input): PrintOptions {
    const name = record(input).name;
    return {name: typeof name === 'string' && name ? name : 'print'};
  },
  inputs: () => [port('value', 'anything to print')],
  outputs: () => [],
  bind: (options, host) => ({
    receive(_index, value) { host.print(options.name ?? 'print', formatMessage(value)); },
  }),
});

/** Every message function, for a host that registers or lists them. */
export const MESSAGE_FUNCTIONS: readonly MessageFunction<never>[] = Object.freeze([select, route, trigger, pack, unpack, expr, scale, random, print] as unknown as MessageFunction<never>[]);
