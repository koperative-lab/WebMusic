// User scripts in a Worker (DEC-078), as Max's js and its patcher
// scripting: code runs on its own thread with no DOM and no page state, and
// reaches the host only through messages and the functions the host offers.
//
// Scope of the isolation: a script cannot see or change the page, Studio or
// the audio graph except through what it is given, and an endless loop stalls
// only its own thread. `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`
// and `importScripts` are removed as a convenience, but a dynamic `import()`
// still reaches the network: this is not a security boundary for code you do
// not trust.
//
// A script may be given parameters and time (DEC-100): `params` holds the
// value of each parameter its host declares, `param(name, value)` is called
// when one changes, `messagetime` is the logical time of the message being
// handled, and `outletAt(time, index, …values)` sends from an outlet at a
// time, so what a script computes off the audio thread still lands on the
// clock.
//
// Ownership: a sandbox owns its Worker and Blob URL and terminates both on
// `terminate()`. Pending calls reject then.

import {floatAtom, intAtom, message, symbolAtom, type Atom, type Message} from '../module/message';
import type {NoteEvent} from '../module/note-port';

/** The part of a Worker a sandbox uses; injectable for tests. */
export interface ScriptWorkerLike {
  onmessage: ((event: {data: unknown}) => void) | null;
  onerror: ((event: {message?: string}) => void) | null;
  postMessage(data: unknown, transfer?: readonly unknown[]): void;
  terminate(): void;
}

/** Options of `ScriptSandbox`: the host functions a script may call, and the global name it calls them by. */
export interface ScriptSandboxOptions {
  /** Host functions the script may call as `<namespace>.<name>(...args)`; each returns a value or a promise. Arguments and results are structured-cloned. */
  readonly api?: Readonly<Record<string, (...args: never[]) => unknown>>;
  /** The global name of `api` in the script. Defaults to `host`. */
  readonly namespace?: string;
  /** Receives `post(...)` output from the script. */
  readonly onPost?: (text: string) => void;
  /** Receives `outlet(index, ...values)` from the script, and `outletAt(time, index, ...values)` with its time. */
  readonly onOutlet?: (index: number, values: readonly unknown[], time?: number) => void;
  /** Receives errors thrown by the script outside a call. */
  readonly onError?: (error: Error) => void;
  /** A message that met no function of the script (DEC-190): its inlet, its selector and its values. */
  readonly onIgnored?: (inlet: number, selector: string, values: readonly unknown[]) => void;
  /** Create the worker from the prelude's source text. Defaults to a module-less Worker from a Blob URL. */
  readonly createWorker?: (source: string) => ScriptWorkerLike;
}

/** The source the Worker runs first. Exported for tests that run it elsewhere. */
export const SCRIPT_PRELUDE = String.raw`
'use strict';
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']) {
  try { Object.defineProperty(self, name, {value: undefined, configurable: false, writable: false}); } catch {}
}
const pending = new Map();
let nextCall = 0;
const format = value => {
  if (typeof value === 'string') return value;
  try { const text = JSON.stringify(value); return text === undefined ? String(value) : text; } catch { return String(value); }
};
const post = (...values) => postMessage({type: 'post', text: values.map(format).join(' ')});
const outlet = (index, ...values) => postMessage({type: 'outlet', index, values: JSON.parse(JSON.stringify(values))});
const outletAt = (time, index, ...values) => postMessage({type: 'outlet', index, time: Number(time), values: JSON.parse(JSON.stringify(values))});
// Keep the name 'parameters' free for an author's optional declaration.
// An editor evaluating a script without one must see it as absent.
let hostParameterValues = Object.freeze({});
const hostCall = (name, args) => new Promise((resolve, reject) => {
  const id = ++nextCall;
  pending.set(id, {resolve, reject});
  postMessage({type: 'host', id, name, args});
});
let program;
// Input with await runs in an async function, as a browser console does:
// top-level declarations become globals so later input sees them, and the
// last statement's value is returned when it is an expression.
const evaluateAsync = code => {
  const body = code.replace(/(^|[;\n{}])(\s*)(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=/g, '$1$2globalThis.$3 =').trim().replace(/;+\s*$/, '');
  const cut = body.lastIndexOf(';');
  const head = body.slice(0, cut + 1), tail = body.slice(cut + 1);
  const statement = /^\s*(if|for|while|do|switch|try|return|throw|function|class|async\s+function)\b|^\s*[{}]?\s*$/.test(tail);
  if (!statement) {
    try { return (0, eval)('(async () => {\n' + head + '\nreturn (' + tail + '\n);\n})()'); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  return (0, eval)('(async () => {\n' + body + '\n})()');
};
self.post = post;
self.outlet = outlet;
// Globals, not arguments of the script's function: a script that names its own variable so is not broken.
self.outletAt = outletAt;
self.params = hostParameterValues;
self.messagetime = 0;
const fail = (id, error) => postMessage({type: 'result', id, error: {name: error && error.name || 'Error', message: error && error.message || String(error)}});
self.onmessage = async ({data}) => {
  if (data.type === 'setup') {
    const space = {};
    for (const name of data.api) space[name] = (...args) => hostCall(name, args);
    self[data.namespace] = Object.freeze(space);
    return;
  }
  if (data.type === 'reply') {
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if (data.error) call.reject(Object.assign(new Error(data.error.message), {name: data.error.name}));
    else call.resolve(data.value);
    return;
  }
  if (data.type === 'params') {
    hostParameterValues = Object.freeze({...hostParameterValues, ...data.values});
    self.params = hostParameterValues;
    if (!program || data.silent) return;
    try {
      self.messagetime = typeof data.time === 'number' ? data.time : 0;
      const changed = program.find('param');
      if (changed) for (const name of Object.keys(data.values)) await changed(name, data.values[name]);
    } catch (error) { postMessage({type: 'error', error: {name: error && error.name || 'Error', message: error && error.message || String(error)}}); }
    return;
  }
  if (data.type === 'note') {
    const play = program && program.find('noteEvent');
    if (!play) return;
    try {
      self.messagetime = typeof data.time === 'number' ? data.time : 0;
      await play(Object.freeze({...data.event, pitch: Object.freeze({...data.event.pitch})}));
    } catch (error) { postMessage({type: 'error', error: {name: error && error.name || 'Error', message: error && error.message || String(error)}}); }
    return;
  }
  try {
    if (data.type === 'load') {
      program = new Function('outlet', 'post', 'let inlet = 0, messagename = "";\n' + data.code +
        '\n;return {enter(index, name) { inlet = index; messagename = name; },' +
        ' find(name) { return /^[A-Za-z_$][\\w$]*$/.test(name) ? eval("typeof " + name + " === \\"function\\" ? " + name + " : undefined") : undefined; }};')(outlet, post);
      postMessage({type: 'result', id: data.id, value: null});
    } else if (data.type === 'message') {
      if (!program) return;
      const {inlet, selector, values} = data;
      const named = selector === 'int' ? 'msg_int' : selector === 'float' ? 'msg_float' : selector;
      program.enter(inlet, selector);
      self.messagetime = typeof data.time === 'number' ? data.time : 0;
      const direct = program.find(named);
      if (direct) { await direct(...values); return; }
      const anything = program.find('anything');
      // One text sent alone arrives as symbol <text>: it is the word it is, as a message typed in a box is.
      if (selector === 'symbol' && typeof values[0] === 'string') {
        const own = program.find(values[0]);
        if (own) { program.enter(inlet, values[0]); await own(); }
        else if (anything) { program.enter(inlet, values[0]); await anything(values[0]); }
        else postMessage({type: 'ignored', inlet, selector, values});
      } else if (anything) await anything(selector, ...values);
      else postMessage({type: 'ignored', inlet, selector, values});
    } else if (data.type === 'eval') {
      const run = /\bawait\b/.test(data.code) ? evaluateAsync(data.code) : (0, eval)(data.code);
      const value = await run;
      postMessage({type: 'result', id: data.id, value: value === undefined ? null : JSON.parse(JSON.stringify(value) ?? 'null'), text: value === undefined ? 'undefined' : format(value)});
    }
  } catch (error) {
    if (data.id !== undefined) fail(data.id, error);
    else postMessage({type: 'error', error: {name: error && error.name || 'Error', message: error && error.message || String(error)}});
  }
};
`;

function defaultWorker(source: string): ScriptWorkerLike {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') throw new Error('Scripts need Web Workers.');
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
  const worker = new Worker(url);
  // The worker has read its source; the URL is not needed again.
  URL.revokeObjectURL(url);
  return worker as unknown as ScriptWorkerLike;
}

const toError = (error: {name?: string; message?: string} | undefined) => Object.assign(new Error(error?.message ?? 'Script error'), {name: error?.name ?? 'Error'});

/** One user script on its own thread. */
export class ScriptSandbox {
  readonly #worker: ScriptWorkerLike;
  readonly #options: ScriptSandboxOptions;
  readonly #calls = new Map<number, {resolve(value: {value: unknown; text?: string}): void; reject(error: Error): void}>();
  #next = 0;
  #terminated = false;

  constructor(options: ScriptSandboxOptions = {}) {
    this.#options = options;
    this.#worker = (options.createWorker ?? defaultWorker)(SCRIPT_PRELUDE);
    this.#worker.onmessage = event => this.#receive(event.data as Record<string, unknown>);
    this.#worker.onerror = event => options.onError?.(new Error(event.message ?? 'Script error'));
    const api = options.api ?? {};
    this.#worker.postMessage({type: 'setup', namespace: options.namespace ?? 'host', api: Object.keys(api)});
  }

  get terminated(): boolean { return this.#terminated; }

  /** Compile `code` as a module script; rejects with its syntax or top-level error. */
  async load(code: string): Promise<void> { await this.#request({type: 'load', code}); }

  /** Run REPL input in the script's global scope; resolves with the value and its printed form. `await` makes it async. */
  async evaluate(code: string): Promise<{value: unknown; text: string}> {
    const result = await this.#request({type: 'eval', code});
    return {value: result.value, text: result.text ?? 'undefined'};
  }

  /**
   * Hand a message to the loaded script's handler; fire and forget. The
   * script reads its logical time as `messagetime`: the message's own, or
   * `now` for an untimed one, or 0 when neither is known.
   */
  deliver(inlet: number, value: Message, now?: number): void {
    if (this.#terminated) return;
    const time = value.time ?? now;
    this.#worker.postMessage({type: 'message', inlet, selector: value.selector, values: value.atoms.map(atom => atom.value), ...(time === undefined ? {} : {time})});
  }

  /**
   * Hand a note's gate to the script's `noteEvent(event)`, when it has one
   * (DEC-188). `messagetime` is the note's own time where that is on the
   * audio clock, else `now`.
   */
  deliverNote(event: NoteEvent, now?: number): void {
    if (this.#terminated) return;
    const time = event.axis === 'audio-context-seconds' ? event.time : now;
    this.#worker.postMessage({type: 'note', event: {...event, pitch: {...event.pitch}}, ...(time === undefined ? {} : {time})});
  }

  /**
   * Give the script parameter values (DEC-100): `params` holds them, and
   * its `param(name, value)` function, when it has one, is called for each
   * once it is loaded. `silent` only updates `params`, as for the values a
   * script starts with.
   */
  setParameters(values: Readonly<Record<string, number>>, options: {readonly silent?: boolean; readonly time?: number} = {}): void {
    if (this.#terminated) return;
    this.#worker.postMessage({type: 'params', values: {...values}, ...(options.silent ? {silent: true} : {}), ...(options.time === undefined ? {} : {time: options.time})});
  }

  terminate(): void {
    if (this.#terminated) return;
    this.#terminated = true;
    this.#worker.onmessage = null;
    this.#worker.onerror = null;
    this.#worker.terminate();
    for (const call of this.#calls.values()) call.reject(new Error('The script was stopped.'));
    this.#calls.clear();
  }

  #request(data: Record<string, unknown>): Promise<{value: unknown; text?: string}> {
    if (this.#terminated) return Promise.reject(new Error('The script was stopped.'));
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      this.#calls.set(id, {resolve, reject});
      this.#worker.postMessage({...data, id});
    });
  }

  #receive(data: Record<string, unknown>): void {
    if (this.#terminated || !data || typeof data !== 'object') return;
    switch (data.type) {
      case 'post': this.#options.onPost?.(String(data.text)); return;
      case 'outlet': this.#options.onOutlet?.(Number(data.index), Array.isArray(data.values) ? data.values : [],
        typeof data.time === 'number' && Number.isFinite(data.time) ? data.time : undefined); return;
      case 'ignored': this.#options.onIgnored?.(Number(data.inlet), String(data.selector), Array.isArray(data.values) ? data.values : []); return;
      case 'error': this.#options.onError?.(toError(data.error as never)); return;
      case 'result': {
        const call = this.#calls.get(Number(data.id));
        if (!call) return;
        this.#calls.delete(Number(data.id));
        if (data.error) call.reject(toError(data.error as never));
        else call.resolve({value: data.value, text: typeof data.text === 'string' ? data.text : undefined});
        return;
      }
      case 'host': void this.#host(Number(data.id), String(data.name), Array.isArray(data.args) ? data.args : []);
    }
  }

  async #host(id: number, name: string, args: unknown[]): Promise<void> {
    const fn = this.#options.api?.[name];
    try {
      if (!fn) throw new Error(`No host function ${name}.`);
      const value = await fn(...(args as never[]));
      if (!this.#terminated) this.#worker.postMessage({type: 'reply', id, value: value === undefined ? null : value});
    } catch (error) {
      if (!this.#terminated) this.#worker.postMessage({type: 'reply', id, error: {name: error instanceof Error ? error.name : 'Error', message: error instanceof Error ? error.message : String(error)}});
    }
  }
}

/** A script value as an atom: integers stay ints, other numbers floats, strings symbols. */
export function scriptAtom(value: unknown): Atom {
  if (typeof value === 'number') return Number.isInteger(value) ? intAtom(value) : floatAtom(value);
  if (typeof value === 'string') return symbolAtom(value);
  if (typeof value === 'boolean') return intAtom(value ? 1 : 0);
  if (Array.isArray(value)) return {type: 'array', value: value as never} as Atom;
  return {type: 'dict', value: (value ?? null) as never} as Atom;
}

/** Values from `outlet(...)` as a message: one number, one word as the message of that name, any other text as a symbol, a leading word as selector, else a list; at `time` when one is given. */
export function scriptMessage(values: readonly unknown[], time?: number): Message {
  if (!values.length) return message('bang', [], time);
  const atoms = values.map(scriptAtom);
  const [first, ...rest] = atoms;
  // One word alone is the message of that name, as it is typed in a box: `play`, not `symbol play`. A text with a space in it is a symbol.
  if (atoms.length === 1 && first!.type === 'symbol' && /^[^\s,;]+$/.test((first as {value: string}).value) && !/^-?\d/.test((first as {value: string}).value)) return message((first as {value: string}).value, [], time);
  if (atoms.length === 1) return message(first!.type === 'int' ? 'int' : first!.type === 'float' ? 'float' : first!.type === 'symbol' ? 'symbol' : 'list', atoms, time);
  if (first!.type === 'symbol') return message((first as {value: string}).value, rest, time);
  return message('list', atoms, time);
}
