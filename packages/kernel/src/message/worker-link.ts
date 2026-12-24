// The Worker that runs an author's code, a script's or a drawing's: what both
// kinds share of its source, which has the Worker's end of the exchange that
// `thread-link.ts` tells of, and how it is started.
//
// The source of a Worker runs in a scope of its own. The author's code sees
// what it was given and the Worker's own globals, but a message, which calls a
// function by its name, calls only one the code has: never `close`, `eval` or
// another that was there before it.

import {MAX_WAITING_MESSAGES, MessageStackOverflowError} from '../module/cascade';
import {LONG_MESSAGE, MOST_WAITED, TAKEN_STEP, ThreadLink, type ThreadLinkOptions} from '../thread-link';
import {FUNCTION_NAME} from './script-words';

/** The part of a Worker a sandbox uses; injectable for tests. */
export interface ScriptWorkerLike {
  onmessage: ((event: {data: unknown}) => void) | null;
  onerror: ((event: {message?: string}) => void) | null;
  postMessage(data: unknown, transfer?: readonly unknown[]): void;
  terminate(): void;
}

/**
 * The source of a Worker: what both kinds share, and then `own`, all in one
 * scope. `own` sets `self.onmessage`, which first gives each message to
 * `taken(data)` and does nothing with one it returns true for. It sends what
 * the author's code asks for by `say(data, size)`, what else that code brings
 * about by `count(data, size)`, with about how many bytes `weigh(values)` says
 * its values take, and answers by `send(data)`. `failed(error)` tells
 * what the code throws, and `compile(code, head)` runs the code and returns how
 * to find its functions.
 */
export const workerSource = (own: string): string => String.raw`(() => {
'use strict';
const send = typeof postMessage === 'function' ? postMessage.bind(self) : () => {};
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']) {
  try { Object.defineProperty(self, name, {value: undefined, configurable: false, writable: false}); } catch {}
}
// What the page counts goes through count. And code that means a function of its own by close() must not end its thread.
for (const name of ['postMessage', 'close']) for (let at = globalThis; at; at = Object.getPrototypeOf(at)) try { delete at[name]; } catch {}

const now = () => typeof performance === 'undefined' ? Date.now() : performance.now();
let sent = 0, handled = 0, spoke = now(), full = false;
// What the message being handled descends from. What the code says before it returns or waits is of the same.
let from;
// One error for every message that is refused, so that it is known where it ends up: the page has been told.
const overflow = Object.assign(new Error('${MOST_WAITED} for the page to take them.'), {name: 'MessageStackOverflowError'});
const count = (data, size = 0) => {
  if (!full && sent >= ${MAX_WAITING_MESSAGES}) { full = true; send({type: 'full'}); }
  if (full) return false;
  const cost = 1 + Math.floor(size / ${LONG_MESSAGE});
  send(from === undefined ? {...data, cost} : {...data, cost, from});
  sent += cost;
  return true;
};
// About how many bytes a value takes on its way: weigh.ts, for this thread.
const weigh = value => {
  const parts = [[value]];
  let bytes = 0;
  for (let at = 0; at < parts.length; at++) {
    const part = parts[at];
    if (typeof part.byteLength === 'number') { bytes += part.byteLength; continue; }
    for (const item of Array.isArray(part) ? part : Object.values(part)) {
      bytes += typeof item === 'string' ? item.length : 8;
      if (item && typeof item === 'object' && parts.length < 1000) parts.push(item);
    }
  }
  return bytes;
};
// Refused, it ends the code that asked, which may go on for good.
const say = (data, size) => { if (!count(data, size)) throw overflow; };
const taken = data => {
  if (data.type === 'taken') { sent -= data.amount; return true; }
  if (data.type === 'drain') { sent = handled = 0; full = false; send({type: 'drained'}); return true; }
  if (data.cost) {
    from = data.from;
    if (from !== undefined) queueMicrotask(() => { from = undefined; });
    handled += data.cost;
    if (handled >= ${TAKEN_STEP} || now() - spoke > 500) { send({type: 'handled', amount: handled}); handled = 0; spoke = now(); }
  }
  return false;
};
const told = error => ({name: error && error.name || 'Error', message: error && error.message || String(error)});
const failed = error => { if (error !== overflow) count({type: 'error', error: told(error)}); };
for (const type of ['error', 'unhandledrejection']) if (self.addEventListener) self.addEventListener(type, event => {
  if ((type === 'error' ? event.error : event.reason) === overflow) event.preventDefault();
});

const format = value => {
  if (typeof value === 'string') return value;
  try { const text = JSON.stringify(value); return text === undefined ? String(value) : text; } catch { return String(value); }
};
const post = (...values) => { const text = values.map(format).join(' '); say({type: 'post', text}, text.length); };
const leave = (index, values, time) => { const text = JSON.stringify(values); say({type: 'outlet', index, ...time, values: JSON.parse(text)}, text.length); };
const outlet = (index, ...values) => leave(index, values);
self.post = post;
self.outlet = outlet;

// A word can name a function only where it can be a name: no part of a program is made of a message.
const word = ${FUNCTION_NAME};
const born = new Map();
/** Run the code in a function of its own. At its end that hands out how to look into its scope, by arguments alone: a name would hide one of the code's. */
const compile = (code, head = '') => {
  let look, enter = () => {};
  new Function('outlet', 'post', head + code + '\n;arguments[2](function () { return eval(arguments[0]); }' +
    (head && ', function () { inlet = arguments[0]; messagename = arguments[1]; }') + ');')(outlet, post, (into, set = enter) => { look = into; enter = set; });
  if (look && look('1') !== 1) throw new SyntaxError('A function cannot be named eval here: a message finds the functions by it.');
  const find = name => {
    // Code that returned by itself has run, and keeps its functions to itself.
    if (!look || !word.test(name)) return undefined;
    let found;
    try { found = look('typeof ' + name + ' === "function" ? ' + name + ' : undefined'); } catch { return undefined; }
    if (!found) return undefined;
    // One the Worker had before the code came is not the code's, unless the code has put its own in its place.
    const theirs = born.get(name);
    if (theirs !== undefined && found === (theirs === true ? globalThis[name] : theirs)) return undefined;
    // Nor is a class something to call: its prototype cannot be replaced, as a function's can.
    const own = Object.getOwnPropertyDescriptor(found, 'prototype');
    return own && !own.writable ? undefined : found;
  };
  return {find, enter};
};
${own}
for (let at = globalThis; at; at = Object.getPrototypeOf(at)) for (const [name, own] of Object.entries(Object.getOwnPropertyDescriptors(at))) {
  if (!born.has(name) && (own.get || typeof own.value === 'function')) born.set(name, own.get ? true : globalThis[name]);
}
send({type: 'ready'});
})();
`;

/** A policy of the page keeps the Worker from starting: one browser throws when it is made, another tells it later, often without a word. */
const notStarted = (name: string, message?: string): Error =>
  new Error(`The Worker of a ${name} did not start${message ? `: ${message.replace(/\.$/, '')}` : ''}. A page with a Content-Security-Policy allows it by worker-src blob:, or gives a createWorker of its own.`);

function blobWorker(source: string, name: string): ScriptWorkerLike {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') throw new Error(`A ${name} needs Web Workers.`);
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
  // The Worker has read its source when it was made; the URL is not needed again.
  try { return new Worker(url) as unknown as ScriptWorkerLike; }
  catch (error) { throw notStarted(name, error instanceof Error ? error.message : String(error)); }
  finally { URL.revokeObjectURL(url); }
}

/** An error as the Worker told it. */
export const workerError = (error: unknown, fallback: string): Error => {
  const {name = 'Error', message = fallback} = (error ?? {}) as {name?: string; message?: string};
  return name === 'MessageStackOverflowError' ? new MessageStackOverflowError('waiting', message) : Object.assign(new Error(message), {name});
};

/** What a `WorkerLink` needs beside what a `ThreadLink` does: the Worker's source, and who hears that it did not start. */
export interface WorkerLinkOptions extends Omit<ThreadLinkOptions, 'port' | 'counts'> {
  readonly source: string;
  readonly createWorker?: (source: string) => ScriptWorkerLike;
  /** Told that the Worker did not start: it will never answer. */
  readonly lost: (error: Error) => void;
}

/** The page's end of a Worker that runs an author's code. */
export class WorkerLink extends ThreadLink {
  readonly #worker: ScriptWorkerLike;

  constructor({source, createWorker, lost, ...options}: WorkerLinkOptions) {
    const {name, fail, arrived} = options, worker = createWorker ? createWorker(source) : blobWorker(source, name);
    let heard = false;
    super({...options, port: worker, counts: true, arrived: data => { heard = true; arrived?.(data); }});
    this.#worker = worker;
    worker.onerror = event => {
      if (heard) fail(new Error(event?.message || `Error in a ${name}`));
      else lost(notStarted(name, event?.message));
    };
  }

  /** End the Worker as well. */
  override end(): void {
    super.end();
    this.#worker.onerror = null;
    this.#worker.terminate();
  }
}
