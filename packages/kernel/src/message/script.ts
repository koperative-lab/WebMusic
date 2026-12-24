// User scripts in a Worker (DEC-078), as Max's js and its patcher
// scripting: code runs on its own thread with no DOM and no page state, and
// reaches the host only through messages and the functions the host offers.
//
// Scope of the isolation: a script cannot see or change the page, Studio or
// the audio graph except through what it is given. An endless loop stalls only
// its own thread: while it lasts the script takes nothing more, and one that
// sends in the loop is cut as soon as MAX_WAITING_MESSAGES of its messages wait
// (`worker-link.ts`). `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`
// and `importScripts` are removed as a convenience, but the Worker belongs to
// the page's own site: a script can still reach the network, with the
// visitor's cookies, and the site's stored data. This is not a security
// boundary for code you do not trust.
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
import type {ThreadData} from '../thread-link';
import {WorkerLink, workerError, workerSource, type ScriptWorkerLike} from './worker-link';

export type {ScriptWorkerLike} from './worker-link';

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
  /** Receives errors thrown by the script outside a call, and a `MessageStackOverflowError` each time more than `MAX_WAITING_MESSAGES` messages waited on either side. */
  readonly onError?: (error: Error) => void;
  /** A message that met no function of the script (DEC-190): its inlet, its selector and its values. */
  readonly onIgnored?: (inlet: number, selector: string, values: readonly unknown[]) => void;
  /** Create the worker from the prelude's source text. Defaults to a module-less Worker from a Blob URL. */
  readonly createWorker?: (source: string) => ScriptWorkerLike;
}

/** The source the Worker runs first. Exported for tests that run it elsewhere. */
export const SCRIPT_PRELUDE = workerSource(String.raw`
const pending = new Map();
let nextCall = 0;
const outletAt = (time, index, ...values) => leave(index, values, {time: Number(time)});
// Keep the name 'parameters' free for an author's optional declaration.
// An editor evaluating a script without one must see it as absent.
let hostParameterValues = Object.freeze({});
// About how many bytes a value takes.
const weigh = value => typeof value === 'string' ? value.length : ArrayBuffer.isView(value) ? value.byteLength
  : !Array.isArray(value) ? 8 : typeof value[0] === 'number' ? value.length * 8 : value.reduce((sum, item) => sum + weigh(item), 8);
const hostCall = (name, args) => new Promise((resolve, reject) => {
  const id = ++nextCall;
  // Refused, the promise says so.
  say({type: 'host', id, name, args}, weigh(args));
  pending.set(id, {resolve, reject});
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
// Globals, not arguments of the script's function: a script that names its own variable so is not broken.
self.outletAt = outletAt;
self.params = hostParameterValues;
self.messagetime = 0;
self.onmessage = async ({data}) => {
  if (taken(data)) return;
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
  try {
    if (data.type === 'params') {
      hostParameterValues = Object.freeze({...hostParameterValues, ...data.values});
      self.params = hostParameterValues;
      if (!program || data.silent) return;
      self.messagetime = typeof data.time === 'number' ? data.time : 0;
      const changed = program.find('param');
      if (changed) for (const name of Object.keys(data.values)) await changed(name, data.values[name]);
    } else if (data.type === 'note') {
      const play = program && program.find('noteEvent');
      if (!play) return;
      self.messagetime = typeof data.time === 'number' ? data.time : 0;
      await play(Object.freeze({...data.event, pitch: Object.freeze({...data.event.pitch})}));
    } else if (data.type === 'load') {
      program = compile(data.code, 'let inlet = 0, messagename = "";\n');
      send({type: 'result', id: data.id, value: null});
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
        else count({type: 'ignored', inlet, selector, values});
      } else if (anything) await anything(selector, ...values);
      else count({type: 'ignored', inlet, selector, values});
    } else if (data.type === 'eval') {
      const value = await (/\bawait\b/.test(data.code) ? evaluateAsync(data.code) : (0, eval)(data.code));
      send({type: 'result', id: data.id, value: value === undefined ? null : JSON.parse(JSON.stringify(value) ?? 'null'), text: value === undefined ? 'undefined' : format(value)});
    }
  } catch (error) {
    if (data.id !== undefined) send({type: 'result', id: data.id, error: told(error)});
    else failed(error);
  }
};
`);

/** One user script on its own thread. */
export class ScriptSandbox {
  readonly #link: WorkerLink;
  readonly #options: ScriptSandboxOptions;
  readonly #calls = new Map<number, {resolve(value: {value: unknown; text?: string}): void; reject(error: Error): void}>();
  #next = 0;
  /** Why nothing runs here any more. */
  #over?: Error;

  constructor(options: ScriptSandboxOptions = {}) {
    this.#options = options;
    this.#link = new WorkerLink({
      name: 'script', source: SCRIPT_PRELUDE, createWorker: options.createWorker,
      take: data => this.#receive(data),
      fail: error => options.onError?.(error),
      lost: error => { if (!this.#end(error)) options.onError?.(error); },
    });
    const api = options.api ?? {};
    this.#link.post({type: 'setup', namespace: options.namespace ?? 'host', api: Object.keys(api)});
  }

  get terminated(): boolean { return this.#over !== undefined; }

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
   * `now` for an untimed one, or 0 when neither is known. While
   * `MAX_WAITING_MESSAGES` wait for a script that does not come to them, a
   * message is dropped, which `onError` is told of once.
   */
  deliver(inlet: number, value: Message, now?: number): void {
    const time = value.time ?? now;
    this.#link.tell({type: 'message', inlet, selector: value.selector, values: value.atoms.map(atom => atom.value), ...(time === undefined ? {} : {time})}, value.atoms.length);
  }

  /**
   * Hand a note's gate to the script's `noteEvent(event)`, when it has one
   * (DEC-188). `messagetime` is the note's own time where that is on the
   * audio clock, else `now`.
   */
  deliverNote(event: NoteEvent, now?: number): void {
    const time = event.axis === 'audio-context-seconds' ? event.time : now;
    this.#link.tell({type: 'note', event: {...event, pitch: {...event.pitch}}, ...(time === undefined ? {} : {time})});
  }

  /**
   * Give the script parameter values (DEC-100): `params` holds them, and
   * its `param(name, value)` function, when it has one, is called for each
   * once it is loaded. `silent` only updates `params`, as for the values a
   * script starts with.
   */
  setParameters(values: Readonly<Record<string, number>>, options: {readonly silent?: boolean; readonly time?: number} = {}): void {
    this.#link.setValues(values, {...(options.silent ? {silent: true} : {}), ...(options.time === undefined ? {} : {time: options.time})});
  }

  terminate(): void { this.#end(new Error('The script was stopped.')); }

  /** End the script and what waits for it; true when something did. */
  #end(reason: Error): boolean {
    if (this.#over) return false;
    this.#over = reason;
    this.#link.end();
    const calls = [...this.#calls.values()];
    this.#calls.clear();
    for (const call of calls) call.reject(reason);
    return calls.length > 0;
  }

  #request(data: Record<string, unknown>): Promise<{value: unknown; text?: string}> {
    if (this.#over) return Promise.reject(this.#over);
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      this.#calls.set(id, {resolve, reject});
      this.#link.post({...data, id});
    });
  }

  #receive(data: ThreadData): void {
    switch (data.type) {
      case 'post': this.#options.onPost?.(String(data.text)); return;
      case 'outlet': this.#options.onOutlet?.(Number(data.index), Array.isArray(data.values) ? data.values : [],
        typeof data.time === 'number' && Number.isFinite(data.time) ? data.time : undefined); return;
      case 'ignored': this.#options.onIgnored?.(Number(data.inlet), String(data.selector), Array.isArray(data.values) ? data.values : []); return;
      case 'error': this.#options.onError?.(workerError(data.error, 'Script error')); return;
      case 'result': {
        const call = this.#calls.get(Number(data.id));
        if (!call) return;
        this.#calls.delete(Number(data.id));
        if (data.error) call.reject(workerError(data.error, 'Script error'));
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
      this.#link.post({type: 'reply', id, value: value === undefined ? null : value});
    } catch (error) {
      this.#link.post({type: 'reply', id, error: {name: error instanceof Error ? error.name : 'Error', message: error instanceof Error ? error.message : String(error)}});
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
