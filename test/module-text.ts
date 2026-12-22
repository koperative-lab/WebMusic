// Test notation for module records: `'metro 250'` names a module type and its
// options by a short word and its arguments, and `'tick:0'` a port by its
// position. The packages read neither (DEC-097): a record carries a module
// type and options by name, and a host such as Studio translates text like
// this. Tests keep the short notation so that a graph stays readable.

type Value = number | string;
interface Word { readonly value: Value; readonly float: boolean }
type Config = Record<string, unknown>;

interface Entry {
  readonly type: string;
  /** Options from the arguments and the saved state. */
  options?(words: readonly Word[], state: Config | undefined, text: string): Config;
  /** Input port IDs, by position; absent means `in0`, `in1`…. */
  readonly inputs?: readonly string[];
  /** Output port IDs, by position; absent means `out0`, `out1`…. */
  readonly outputs?: readonly string[];
}

function parse(text: string): Word[] {
  const words: Word[] = [];
  for (const match of text.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)) {
    if (match[1] !== undefined) { words.push({value: match[1].replace(/\\(.)/g, '$1'), float: false}); continue; }
    const word = match[2]!;
    if (/^[-+]?\d+$/.test(word)) words.push({value: Number(word), float: false});
    else if (/^[-+]?(\d+\.\d*|\.\d+|\d+\.?\d*[eE][-+]?\d+)$/.test(word)) words.push({value: Number(word), float: true});
    else words.push({value: word, float: false});
  }
  return words;
}

const number = (word: Word | undefined): number | undefined => typeof word?.value === 'number' ? word.value : undefined;
const isFloat = (word: Word | undefined) => word?.float === true;
const defined = (config: Config): Config => Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined));
const values = (words: readonly Word[]) => words.map(word => word.value);
const SLOTS: Record<string, string> = {i: 'int', f: 'float', s: 'symbol'};
const slots = (words: readonly Word[]) => words.length ? {slots: words.map(word => typeof word.value === 'string'
  ? SLOTS[word.value] ?? {type: 'symbol', value: word.value} : {type: word.float ? 'float' : 'int', value: word.value})} : {};
const TRIGGERS: Record<string, string> = {b: 'bang', i: 'int', f: 'float', s: 'symbol', l: 'list', a: 'any'};
const boundary = (type: string, kind: string, side: 'inputs' | 'outputs'): Entry =>
  ({type, options: words => ({kind, index: number(words[0]) ?? 0}), ...(side === 'outputs' ? {inputs: [], outputs: ['output']} : {inputs: ['input'], outputs: []})});
const numberValue = (control: string): Entry => ({
  type: 'webmusic.number', inputs: ['value'], outputs: ['value'],
  options: (words, state) => defined({control, min: number(words[0]), max: number(words[1]), float: isFloat(words[0]) || isFloat(words[1]), value: state?.value}),
});
const choice = (control: string): Entry => ({
  type: 'webmusic.choice', inputs: ['index'], outputs: ['index', 'item'],
  options: (words, state) => defined({control, items: words.map(word => String(word.value)), value: state?.value}),
});

const ENTRIES: Record<string, Entry> = {
  loadbang: {type: 'webmusic.load-bang', inputs: ['trigger'], outputs: ['bang']},
  metro: {type: 'webmusic.metro', inputs: ['control', 'interval'], outputs: ['ticks'],
    options: (words, state) => defined({interval: state?.interval ?? words[0]?.value, running: state?.running})},
  delay: {type: 'webmusic.delay', inputs: ['trigger', 'time'], outputs: ['bang'], options: words => defined({time: number(words[0])})},
  pipe: {type: 'webmusic.pipe', inputs: ['value', 'time'], outputs: ['value'], options: words => defined({time: number(words[0])})},
  line: {type: 'webmusic.line', inputs: ['target', 'time', 'grain'], outputs: ['value', 'done'],
    options: (words, state) => defined({value: state?.value ?? number(words[0]), grain: number(words[1]), float: isFloat(words[0])})},
  counter: {type: 'webmusic.counter', inputs: ['trigger', 'next'], outputs: ['count', 'wrap'],
    options: (words, state) => defined(words.length >= 2 ? {minimum: number(words[0]), maximum: number(words[1]), next: state?.next}
      : {maximum: number(words[0]), next: state?.next})},
  select: {type: 'webmusic.select', options: words => words.length ? {matches: values(words)} : {}},
  route: {type: 'webmusic.route', inputs: ['message'], options: words => words.length ? {keys: values(words)} : {}},
  gate: {type: 'webmusic.gate', inputs: ['open', 'message'],
    options: (words, state) => defined({count: number(words[0]), open: state?.open ?? number(words[1])})},
  switch: {type: 'webmusic.switch', outputs: ['message'],
    options: (words, state) => defined({count: number(words[0]), open: state?.open ?? number(words[1])})},
  trigger: {type: 'webmusic.trigger', inputs: ['message'],
    options: words => words.length ? {outputs: words.map(word => typeof word.value === 'string' ? TRIGGERS[word.value] ?? {value: word.value} : {value: word.value, float: word.float})} : {}},
  pack: {type: 'webmusic.pack', outputs: ['list'], options: slots},
  unpack: {type: 'webmusic.unpack', inputs: ['list'], options: slots},
  expr: {type: 'webmusic.expr', outputs: ['result'], options: (_words, _state, text) => ({expression: text})},
  scale: {type: 'webmusic.scale', inputs: ['value', 'inLow', 'inHigh', 'outLow', 'outHigh'], outputs: ['result'],
    options: words => defined({inLow: number(words[0]), inHigh: number(words[1]), outLow: number(words[2]), outHigh: number(words[3]),
      exponent: number(words[4]), float: words.slice(0, 4).some(isFloat)})},
  random: {type: 'webmusic.random', inputs: ['trigger', 'range'], outputs: ['value'], options: words => defined({range: number(words[0]), seed: number(words[1])})},
  print: {type: 'webmusic.print', inputs: ['value'], outputs: [], options: words => defined({name: typeof words[0]?.value === 'string' ? words[0].value : undefined})},
  sig: {type: 'webmusic.control-source', inputs: ['value'], outputs: [], options: (words, state) => defined({value: state?.value ?? number(words[0])})},
  ramp: {type: 'webmusic.control-ramp', inputs: ['target'], outputs: ['done'], options: (words, state) => defined({value: state?.value ?? number(words[0])})},
  button: {type: 'webmusic.button', inputs: ['trigger'], outputs: ['bang']},
  toggle: {type: 'webmusic.toggle', inputs: ['value'], outputs: ['value'], options: (_words, state) => defined({value: state ? state.value === 1 || state.value === true : undefined})},
  number: numberValue('number'), slider: numberValue('slider'), dial: numberValue('dial'),
  message: {type: 'webmusic.message-box', inputs: ['trigger'], outputs: ['message'], options: (_words, state, text) => ({text: state?.text ?? text})},
  menu: choice('menu'), tab: choice('tab'), list: choice('list'),
  multislider: {type: 'webmusic.value-list', inputs: ['values'], outputs: ['values'],
    options: (words, state) => defined({count: number(words[0]), min: number(words[1]), max: number(words[2]),
      float: words.length < 3 || isFloat(words[1]) || isFloat(words[2]), values: state?.values})},
  matrix: {type: 'webmusic.matrix', inputs: ['cell'], outputs: ['cell'],
    options: (words, state) => defined({columns: number(words[0]), rows: number(words[1]), cells: state?.cells})},
  preset: {type: 'webmusic.preset', inputs: ['control'], outputs: ['slot'], options: (words, state) => defined({count: number(words[0]), slots: state?.slots})},
  nodes: {type: 'webmusic.nodes', inputs: ['control'], outputs: ['weights'],
    options: (words, state) => defined({count: number(words[0]), nodes: state?.nodes, cursor: state?.cursor})},
  transport: {type: 'webmusic.transport-readout', inputs: ['trigger'], outputs: ['position', 'tempo', 'seconds', 'playing']},
  gamepad: {type: 'webmusic.gamepad', inputs: ['trigger'], outputs: ['events'], options: words => defined({index: number(words[0])})},
  hid: {type: 'webmusic.hid', inputs: ['control'], outputs: ['reports', 'device']},
  oscin: {type: 'webmusic.osc-in', inputs: [], outputs: ['messages', 'status'], options: words => defined({url: typeof words[0]?.value === 'string' ? words[0].value : undefined})},
  oscout: {type: 'webmusic.osc-out', inputs: ['messages'], outputs: ['status'], options: words => defined({url: typeof words[0]?.value === 'string' ? words[0].value : undefined})},
  js: {type: 'webmusic.script', options: (words, state) => defined({inputs: number(words[0]), outputs: number(words[1]), code: state?.code})},
  makenote: {type: 'webmusic.note-maker', inputs: ['pitch', 'velocity', 'duration'], outputs: ['notes'],
    options: words => defined({velocity: number(words[0]), duration: words[1]?.value})},
  seq: {type: 'webmusic.sequencer', inputs: ['control'], outputs: ['events', 'done'],
    options: (words, state) => defined({loop: state?.loop ?? (words[0]?.value === 'loop' ? true : undefined), running: state?.running})},
  component: {type: 'webmusic.nested'},
  poly: {type: 'webmusic.poly'},
  voice: {type: 'webmusic.voice', inputs: [], outputs: ['notes']},
  inlet: boundary('webmusic.inlet', 'message', 'outputs'), outlet: boundary('webmusic.outlet', 'message', 'inputs'),
  'inlet~': boundary('webmusic.inlet', 'audio', 'outputs'), 'outlet~': boundary('webmusic.outlet', 'audio', 'inputs'),
  'inlet.note': boundary('webmusic.inlet', 'note', 'outputs'), 'outlet.note': boundary('webmusic.outlet', 'note', 'inputs'),
  'inlet.source': boundary('webmusic.inlet', 'source', 'outputs'), 'outlet.source': boundary('webmusic.outlet', 'source', 'inputs'),
  'mc.pack': {type: 'webmusic.mc.pack', outputs: ['output']},
  'mc.unpack': {type: 'webmusic.mc.unpack', inputs: ['input']},
  // Audio: a named buffer and its users.
  buffer: {type: 'webmusic.buffer', inputs: ['control'], outputs: ['info'],
    options: words => defined({name: typeof words[0]?.value === 'string' ? words[0].value : undefined, seconds: number(words[1])})},
  groove: {type: 'webmusic.buffer-player', inputs: ['control'], outputs: ['done'], options: words => defined({name: typeof words[0]?.value === 'string' ? words[0].value : undefined})},
  record: {type: 'webmusic.buffer-recorder', inputs: ['control'], outputs: ['done'], options: words => defined({name: typeof words[0]?.value === 'string' ? words[0].value : undefined})},
  adc: {type: 'webmusic.microphone', inputs: [], outputs: ['output']},
  // Score: MIDI devices and a Sound as an instrument.
  notein: {type: 'webmusic.midi-note-source', inputs: [], outputs: ['notes'],
    options: words => defined({channel: words.map(number).find(value => value !== undefined), mpe: words.some(word => word.value === 'mpe') || undefined})},
  ctlin: {type: 'webmusic.midi-control-source', inputs: [], outputs: ['controls'], options: words => defined({channel: number(words[0])})},
  midiclock: {type: 'webmusic.midi-clock-source', inputs: [], outputs: ['clock']},
  noteout: {type: 'webmusic.midi-note-sink', inputs: ['notes'], outputs: [], options: words => defined({channel: number(words[0])})},
  midiout: {type: 'webmusic.midi-message-sink', inputs: ['midi'], outputs: []},
  midiclockout: {type: 'webmusic.midi-clock-sink', inputs: [], outputs: []},
  wavetable: {type: 'webmusic.sound', inputs: ['notes'], outputs: ['output'], options: () => ({sound: 'wavetable'})},
};

/** More short words, for the module types of other packages. */
export function defineModuleText(entries: Record<string, Entry>): void { Object.assign(ENTRIES, entries); }

function entryOf(text: string): {entry: Entry; rest: string} {
  const trimmed = text.trim();
  const space = trimmed.search(/\s/);
  const name = space < 0 ? trimmed : trimmed.slice(0, space);
  const entry = ENTRIES[name];
  if (!entry) throw new Error(`No module text entry for "${name}".`);
  return {entry, rest: space < 0 ? '' : trimmed.slice(space + 1).trim()};
}

/** The module type and options that `text` (`'metro 250'`) stands for; `state` is what the module saved. */
export function moduleOf(text: string, state?: unknown, extra: Config = {}): {plugin: {id: string; version: string}; config: Config} {
  const {entry, rest} = entryOf(text);
  const saved = state && typeof state === 'object' ? state as Config : undefined;
  return {plugin: {id: entry.type, version: '1.0.0'}, config: {...extra, ...(entry.options?.(parse(rest), saved, rest) ?? {})}};
}

const remembered = new Map<string, string>();

/** A module record for a project. Its text is remembered by ID, for {@link portOf}. */
export function moduleRecord(id: string, text: string, state?: unknown, extra: Config = {}, contextId = 'root'): {id: string; contextId: string; plugin: {id: string; version: string}; config: Config} {
  remembered.set(id, text);
  return {id, contextId, ...moduleOf(text, state, extra)};
}

/**
 * The port ID that a positional name (`in0`, `out1`) stands for on the module
 * last made with `id`; any other name, or an ID made elsewhere, is returned as it is.
 */
export function portOf(id: string, name: string): string {
  const text = remembered.get(id);
  const match = /^(in|out)(\d+)$/.exec(name);
  if (!text || !match) return name;
  return match[1] === 'in' ? inputOf(text, Number(match[2])) : outputOf(text, Number(match[2]));
}

/** The ID of the input at `index` of the module `text` stands for. */
export function inputOf(text: string, index: number): string {
  return entryOf(text).entry.inputs?.[index] ?? `in${index}`;
}

/** The ID of the output at `index` of the module `text` stands for. */
export function outputOf(text: string, index: number): string {
  return entryOf(text).entry.outputs?.[index] ?? `out${index}`;
}

/** The module type a short word stands for. */
export function typeOf(name: string): string { return entryOf(name).entry.type; }
