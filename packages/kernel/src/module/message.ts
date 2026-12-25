import {currentMessageDepth, deliver, eventLeft, planEvent, runEvent, stackWasFull, weightOf, type CascadeOrigin, type Delivery} from './cascade';
import {listenerJoined} from './delivery-order';
import {EventQueue} from './event-queue';
import {createConnectionLease, type ConnectionLease} from './lease';
import type {PortMultiplicity, PortReadiness} from './port';
import type {ParamHandle} from './parameter';
import {Turns, mayGoOn} from '../turns';
import {wakeEvery} from '../wake';

export {MAX_MESSAGE_DELIVERIES, MAX_MESSAGE_DEPTH, MAX_WAITING_MESSAGES, MessageStackOverflowError, currentMessageDepth, type MessageLimit} from './cascade';

// ============================================================================
// The `message` port family (DEC-075): discrete values between modules, as in
// Max. A message is a selector and typed atoms with an optional logical time.
// Delivery is synchronous and depth first, inputs in connection order.
// ============================================================================

/** A value JSON holds: null, a boolean, a number, a string, or an array or object of them. */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {readonly [key: string]: JsonValue};

/** One element of a message. Ints and floats stay distinct, as in Max. */
export type Atom =
  | {readonly type: 'int'; readonly value: number}
  | {readonly type: 'float'; readonly value: number}
  | {readonly type: 'symbol'; readonly value: string}
  | {readonly type: 'dict'; readonly value: {readonly [key: string]: JsonValue}}
  | {readonly type: 'array'; readonly value: readonly JsonValue[]};

/** A graph message: its selector, its atoms and, for a timed event, its logical time in AudioContext seconds. */
export interface Message {
  /** `bang`, `int`, `float`, `symbol`, `list`, or the leading word of any other message. */
  readonly selector: string;
  readonly atoms: readonly Atom[];
  /** Logical time in AudioContext seconds; absent for an untimed (immediate) event. */
  readonly time?: number;
}

const freezeAtoms = (atoms: readonly Atom[]): readonly Atom[] => Object.freeze(atoms.map(atom => Object.freeze({...atom})));

/** An `int` atom: the value truncated toward zero. Throws a `RangeError` for a value that is not finite. */
export function intAtom(value: number): Atom {
  if (!Number.isFinite(value)) throw new RangeError('An int atom requires a finite number.');
  return Object.freeze({type: 'int', value: Math.trunc(value)});
}
/** A `float` atom. Throws a `RangeError` for a value that is not finite. */
export function floatAtom(value: number): Atom {
  if (!Number.isFinite(value)) throw new RangeError('A float atom requires a finite number.');
  return Object.freeze({type: 'float', value});
}
/** A `symbol` atom. Throws a `TypeError` for a value that is not a string. */
export function symbolAtom(value: string): Atom {
  if (typeof value !== 'string') throw new TypeError('A symbol atom requires a string.');
  return Object.freeze({type: 'symbol', value});
}

/** A message with an explicit selector. */
export function message(selector: string, atoms: readonly Atom[] = [], time?: number): Message {
  if (typeof selector !== 'string' || !selector) throw new TypeError('A message requires a selector.');
  if (time !== undefined && !Number.isFinite(time)) throw new RangeError('Message time must be finite.');
  return Object.freeze({selector, atoms: freezeAtoms(atoms), ...(time === undefined ? {} : {time})});
}

/** A `bang` message, at `time` on the message clock when given. */
export const bang = (time?: number): Message => message('bang', [], time);
/** An `int` message of one atom, at `time` when given. */
export const intMessage = (value: number, time?: number): Message => message('int', [intAtom(value)], time);
/** A `float` message of one atom, at `time` when given. */
export const floatMessage = (value: number, time?: number): Message => message('float', [floatAtom(value)], time);
/** A `symbol` message of one atom, at `time` when given. */
export const symbolMessage = (value: string, time?: number): Message => message('symbol', [symbolAtom(value)], time);

/** A copy of `value` at `time` (or untimed when `time` is undefined). */
export function withTime(value: Message, time: number | undefined): Message {
  if (value.time === time) return value;
  return message(value.selector, value.atoms, time);
}

/**
 * The atoms a message carries, as a list would: a number, symbol or list
 * message gives its atoms; any other message gives its selector as a leading
 * symbol, then its atoms; a bang gives none.
 */
export function atomsOf(value: Message): readonly Atom[] {
  switch (value.selector) {
    case 'bang': return [];
    case 'int': case 'float': case 'symbol': case 'list': return value.atoms;
    default: return [symbolAtom(value.selector), ...value.atoms];
  }
}

/**
 * The message a list of atoms makes, as Max forms it: nothing is a bang, one
 * number is an int or float, a leading number makes a list, and a leading
 * symbol becomes the selector — alone, it is a message with no atoms.
 */
export function messageFromAtoms(atoms: readonly Atom[], time?: number): Message {
  if (!atoms.length) return bang(time);
  const [first, ...rest] = atoms;
  if (atoms.length === 1) {
    if (first.type === 'int') return message('int', atoms, time);
    if (first.type === 'float') return message('float', atoms, time);
    // A lone word is its own selector, as in Max: `stop` is the message stop, not `symbol stop`.
    if (first.type === 'symbol') return first.value === 'bang' ? bang(time) : message(first.value, [], time);
    return message('list', atoms, time);
  }
  if (first.type === 'symbol') return message(first.value, rest, time);
  return message('list', atoms, time);
}

/** The first number a message carries, or undefined. */
export function numberOf(value: Message): number | undefined {
  const atom = atomsOf(value).find(item => item.type === 'int' || item.type === 'float');
  return atom ? atom.value as number : undefined;
}

/** True for an int or float atom. */
export const isNumberAtom = (atom: Atom | undefined): atom is Extract<Atom, {type: 'int' | 'float'}> =>
  atom?.type === 'int' || atom?.type === 'float';

/** Parse one word of message-box text into an atom. */
export function parseAtom(word: string): Atom {
  if (/^[-+]?\d+$/.test(word)) return intAtom(Number(word));
  // Each run of digits ends at a point, an exponent or the end: two that could share one would try every place to part them.
  if (/^[-+]?(\d+\.\d*|\.\d+|\d+(?:\.\d*)?[eE][-+]?\d+)$/.test(word)) return floatAtom(Number(word));
  return symbolAtom(word);
}

const LINE_END = /[\n\r\u2028\u2029]/;

/** Where the quotation that begins before `at` ends; -1 when it is not closed. An expression that kept every place it passed would run out of them in a long one. */
function quoteEnd(text: string, at: number): number {
  for (; at < text.length; at++) {
    const letter = text[at];
    if (letter === '"') return at;
    if (letter === '\\' && (++at === text.length || LINE_END.test(text[at]!))) return -1;
  }
  return -1;
}

/**
 * Parse message-box text: space-separated atoms; a double-quoted word keeps its
 * spaces. `parseMessage('set 3 4.5')` is a `set` message with an int and a float.
 */
export function parseMessage(text: string, time?: number): Message {
  const words: string[] = [];
  const pattern = /\S+/g;
  const quoted = new Set<number>();
  for (let match; (match = pattern.exec(text));) {
    const [word] = match, start = match.index + 1, end = word[0] === '"' ? quoteEnd(text, start) : -1;
    if (end < 0) { words.push(word); continue; }
    quoted.add(words.length);
    words.push(text.slice(start, end).replace(/\\(.)/g, '$1'));
    pattern.lastIndex = end + 1;
  }
  const atoms = words.map((word, index) => quoted.has(index) ? symbolAtom(word) : parseAtom(word));
  // One quoted word stays a symbol: `"two words"` is data, not a command.
  if (atoms.length === 1 && quoted.has(0)) return message('symbol', atoms, time);
  return messageFromAtoms(atoms, time);
}

const formatAtom = (atom: Atom): string => {
  switch (atom.type) {
    case 'int': return String(atom.value);
    case 'float': return Number.isInteger(atom.value) ? `${atom.value}.` : String(atom.value);
    case 'symbol': return /\s|^$/.test(atom.value) || /^[-+]?[\d.]/.test(atom.value) ? JSON.stringify(atom.value) : atom.value;
    default: return JSON.stringify(atom.value);
  }
};

/** Message-box text for a message; `parseMessage(formatMessage(m))` gives an equal message for int, float and symbol atoms. */
export function formatMessage(value: Message): string {
  return atomsOf(value).map(formatAtom).join(' ') || 'bang';
}

/** Options of `MessageOutputPort`: its ID, and where a listener's failure goes. */
export interface MessageOutputPortOptions {
  id?: string;
  /** Receives a listener's failure, after which delivery goes on to the next input, and a cascade that was cut here, once it is over. */
  onListenerError?: (error: unknown) => void;
}

/** Who hears an output. Each is asked for by `admit` before it is called, and what one throws or rejects with does not starve the others. */
class MessageListeners implements Delivery {
  readonly #entries = new Set<{readonly listener: (value: Message) => void}>();
  readonly #report: (error: unknown) => void;
  constructor(report: (error: unknown) => void) { this.#report = error => { try { report(error); } catch { /* Delivery goes on after a failure to report one. */ } }; }

  add(listener: (value: Message) => void): () => void {
    if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
    const entry = {listener};
    this.#entries.add(entry);
    listenerJoined(this.#entries, entry);
    return () => { this.#entries.delete(entry); };
  }

  emit(value: Message, admit: (cost: number) => boolean, cost: number): void {
    for (const entry of [...this.#entries]) {
      // One that was removed meanwhile is not called.
      if (!this.#entries.has(entry)) continue;
      if (!admit(cost)) return;
      try {
        const result: unknown = entry.listener(value);
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') void Promise.resolve(result).catch(this.#report);
      } catch (error) { this.#report(error); }
    }
  }

  clear(): void { this.#entries.clear(); }
}

/** Producer side of the message family. */
export class MessageOutputPort {
  readonly id: string;
  readonly family = 'message' as const;
  readonly direction = 'output' as const;
  readonly multiplicity = 'sum' as const;
  readonly schemaVersion = 1 as const;
  readonly #listeners: MessageListeners;
  readonly #onError?: (error: unknown) => void;
  #disposed = false;

  constructor(options: MessageOutputPortOptions = {}) {
    this.id = options.id ?? 'outlet';
    this.#onError = options.onListenerError;
    this.#listeners = new MessageListeners(error => { if (!stackWasFull(error, this.#onError)) this.#onError?.(error); });
    Object.freeze(this);
  }

  get disposed(): boolean { return this.#disposed; }
  get readiness(): PortReadiness { return this.#disposed ? 'detached' : 'ready'; }

  /**
   * Deliver to every connected input in connection order, each depth first. A
   * disposed port drops the message, and so does a cascade that has used up
   * `MAX_MESSAGE_DEPTH` or `MAX_MESSAGE_DELIVERIES`.
   */
  send(value: Message): void { if (!this.#disposed) deliver(value, weightOf(value), this.#listeners, this.#onError); }

  subscribe(listener: (value: Message) => void): () => void {
    if (this.#disposed) throw new Error('MessageOutputPort is disposed');
    return this.#listeners.add(listener);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#listeners.clear();
  }
}

/** Options of `MessageInputPort`: its ID, and how many producers it accepts. */
export interface MessageInputPortOptions {
  id?: string;
  multiplicity?: PortMultiplicity;
}

/** Consumer side of the message family. */
export class MessageInputPort {
  readonly id: string;
  readonly family = 'message' as const;
  readonly direction = 'input' as const;
  readonly multiplicity: PortMultiplicity;
  readonly schemaVersion = 1 as const;
  readonly #handler: (value: Message) => void;
  readonly #delivery: Delivery = {emit: (value, admit, cost) => { if (admit(cost)) this.#handler(value); }};
  readonly #connections = new Map<MessageOutputPort, ConnectionLease>();
  #disposed = false;

  constructor(handler: (value: Message) => void, options: MessageInputPortOptions = {}) {
    if (typeof handler !== 'function') throw new TypeError('Message input needs a handler.');
    const multiplicity = options.multiplicity ?? 'sum';
    if (multiplicity !== 'single' && multiplicity !== 'sum') throw new TypeError(`Unknown port multiplicity: ${String(multiplicity)}`);
    this.#handler = handler;
    this.id = options.id ?? 'inlet';
    this.multiplicity = multiplicity;
    Object.freeze(this);
  }

  get disposed(): boolean { return this.#disposed; }
  get readiness(): PortReadiness { return this.#disposed ? 'detached' : 'ready'; }
  get connectionCount(): number { return this.#connections.size; }

  /** Deliver a message directly, as an untimed or programmatic event. Called while another is delivered, it nests as one that is sent. */
  receive(value: Message): void {
    if (this.#disposed) return;
    // Whoever hands it on was given it by a delivery, which counted what it carries.
    if (currentMessageDepth()) deliver(value, 0, this.#delivery, undefined); else this.#handler(value);
  }

  /** Connect one output. Releasing the lease stops delivery from that output. */
  connect(source: MessageOutputPort): ConnectionLease {
    if (this.#disposed) throw new Error('MessageInputPort is disposed');
    if (!(source instanceof MessageOutputPort) || source.disposed) throw new TypeError('A message input connects to a live message output.');
    if (this.#connections.has(source)) throw new Error('That message output is already connected to this input.');
    if (this.multiplicity === 'single' && this.#connections.size) throw new Error('This message input accepts one connection.');
    const unsubscribe = source.subscribe(this.#handler);
    const lease = createConnectionLease(() => {
      unsubscribe();
      this.#connections.delete(source);
    });
    this.#connections.set(source, lease);
    return lease;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const lease of [...this.#connections.values()]) lease.release();
    this.#connections.clear();
  }
}

// ----------------------------------------------------------------------------
// Clocks: timed events are delivered ahead of their time and carry it.
// ----------------------------------------------------------------------------

/** Schedules timed message events on an AudioContext-seconds axis. */
export interface MessageClock {
  /** Current time on the clock's axis. */
  now(): number;
  /** Call `callback(time)` once, no later than `time` and at most the clock's lookahead early. Returns a cancel function. */
  schedule(time: number, callback: (time: number) => void): () => void;
  /** How early it may call, in seconds. A clock that names none calls at the time itself. */
  readonly lookahead?: number | undefined;
  /** The audio context whose `currentTime` it reads, so that what it schedules can be set against what is heard; none on a clock of another kind. */
  readonly context?: BaseAudioContext | undefined;
}

interface ScheduledEvent { time: number; readonly order: number; readonly callback: (time: number) => void; readonly origin?: CascadeOrigin; over: boolean }

/** Shared queue logic for clocks: events run in time order, then scheduling order. */
abstract class QueueClock implements MessageClock {
  readonly #events = new EventQueue<ScheduledEvent>();
  #order = 0;
  #running = false;
  protected readonly onError?: (error: unknown) => void;

  constructor(onError?: (error: unknown) => void) { this.onError = onError; }

  abstract now(): number;

  schedule(time: number, callback: (time: number) => void): () => void {
    if (!Number.isFinite(time)) throw new RangeError('A clock event requires a finite time.');
    if (typeof callback !== 'function') throw new TypeError('A clock event requires a callback.');
    const event: ScheduledEvent = {...planEvent(this, time), order: this.#order++, callback, over: false};
    // New events keep time order while held; resume shifts them with the rest.
    this.#events.push(event);
    this.wake();
    return () => { if (this.#events.cancel(event)) eventLeft(event.origin); };
  }

  #heldAt: number | undefined;

  /** True while the clock holds its events (a debugger's break). */
  get held(): boolean { return this.#heldAt !== undefined; }

  /**
   * Stop delivering scheduled events; they stay queued. The event running now
   * finishes its depth-first delivery first. Untimed messages still flow.
   */
  hold(): void { if (this.#heldAt === undefined) this.#heldAt = this.now(); }

  /**
   * Deliver again. Held events move later by the time spent holding, so a
   * metro resumes its rhythm instead of catching up in a burst.
   */
  resume(): void {
    const heldAt = this.#heldAt;
    if (heldAt === undefined) return;
    this.#heldAt = undefined;
    this.#events.delay(Math.max(0, this.now() - heldAt));
    this.wake();
  }

  /** While held, deliver the next queued event now; false when none is queued. */
  step(): boolean {
    if (this.#heldAt === undefined || this.#running) return false;
    const event = this.#events.shift();
    if (!event) return false;
    this.#running = true;
    try { this.#run(event, this.now()); } finally { this.#running = false; }
    // Time passes while stepping; events made since keep their places relative to now.
    this.#heldAt = this.now();
    return true;
  }

  /** Run every event due by `horizon`, including events they schedule within it, or as many as one of `turns` allows. */
  protected flush(horizon: number, turns?: Turns): void {
    if (this.#running || this.#heldAt !== undefined) return;
    this.#running = true;
    try {
      // A break during delivery holds the rest of the queue.
      while (this.#heldAt === undefined && (this.#events.peek()?.time ?? Infinity) <= horizon) {
        const event = this.#events.shift()!;
        this.#run(event, event.time);
        if (turns?.over()) break;
      }
    } finally { this.#running = false; }
  }

  #run(event: ScheduledEvent, time: number): void {
    eventLeft(event.origin);
    try { runEvent(this, time, event.origin, event.callback); } catch (error) { try { this.onError?.(error); } catch { /* Keep the clock running. */ } }
  }

  protected get pending(): number { return this.#events.size; }
  /** When the next event that waits is due; `Infinity` when none does. */
  get next(): number { return this.#events.peek()?.time ?? Infinity; }
  protected wake(): void {}
}

/** A clock advanced by hand, for tests and offline rendering. */
export class ManualMessageClock extends QueueClock {
  #now: number;
  constructor(start = 0, onError?: (error: unknown) => void) { super(onError); this.#now = start; }
  now(): number { return this.#now; }
  /** Move to `time`, running every event due by then in order. */
  advance(time: number): void {
    if (!Number.isFinite(time) || time < this.#now) throw new RangeError('A manual clock only moves forward.');
    this.#now = time;
    this.flush(time);
  }
  get pendingEvents(): number { return this.pending; }
}

/** Options of `AudioMessageClock`: how early timed messages are delivered, the polling period, and where errors go. */
export interface AudioMessageClockOptions {
  /** How early events are delivered, in seconds. Defaults to 0.05. */
  readonly lookahead?: number;
  /** Polling period in milliseconds. Defaults to 15. */
  readonly interval?: number;
  readonly onError?: (error: unknown) => void;
}

/**
 * A clock on an AudioContext's `currentTime`, polled while events are pending.
 * A worker wakes it where there is one (DEC-187): a browser slows a hidden
 * page's own timers to as little as one a minute, and the audio goes on.
 */
export class AudioMessageClock extends QueueClock {
  readonly context: BaseAudioContext;
  readonly lookahead: number;
  readonly #interval: number;
  readonly #turns = new Turns();
  #sleep?: () => void;
  #disposed = false;

  constructor(context: BaseAudioContext, options: AudioMessageClockOptions = {}) {
    super(options.onError);
    this.context = context;
    this.lookahead = options.lookahead ?? 0.05;
    this.#interval = options.interval ?? 15;
    if (!(this.lookahead >= 0) || !(this.#interval > 0)) throw new RangeError('Clock lookahead and interval must be positive.');
  }

  now(): number { return this.context.currentTime; }

  protected override wake(): void {
    if (this.#disposed || this.#sleep) return;
    const tick = () => { if (this.#turns.begin()) this.#tick(this.#turns); };
    this.#sleep = wakeEvery(this.#interval, tick);
    // What is due now need not wait for the timer, unless promises have set it so often that the page waits.
    if (mayGoOn()) queueMicrotask(tick);
  }

  /** Deliver all that is due now. A renderer that moves the context itself calls it at each step; the clock's own timer leaves the page room when it is far behind. */
  tick(): void { this.#tick(); }

  #tick(turns?: Turns): void {
    if (this.#disposed) return;
    this.flush(this.now() + this.lookahead, turns);
    if (!this.pending && this.#sleep) { this.#sleep(); this.#sleep = undefined; }
  }

  dispose(): void {
    this.#disposed = true;
    this.#sleep?.();
    this.#sleep = undefined;
  }
}

const sharedClocks = new WeakMap<BaseAudioContext, AudioMessageClock>();

/** The clocks of offline contexts that deliver at the time itself and not before it. */
const dueClocks = new WeakMap<BaseAudioContext, AudioMessageClock>();

/**
 * Let an offline render move `context`'s message clocks (DEC-186): the
 * returned function delivers what is due, is called at each rendered step,
 * and says when the next message that waits is due, `Infinity` when none
 * does. Without it a timed message waits on the page's timers, which say
 * nothing of rendered time.
 */
export function offlineMessageSteps(context: BaseAudioContext): () => number {
  const due = new AudioMessageClock(context, {lookahead: 0}), clocks = [due, messageClockFor(context)];
  dueClocks.set(context, due);
  return () => {
    for (const clock of clocks) clock.tick();
    return Math.min(...clocks.map(clock => clock.next));
  };
}

/** The clocks that deliver timed parameter values when they fall due, whatever the page's own timers do. */
const punctualClocks = new WeakMap<BaseAudioContext, AudioMessageClock>();
function punctualClockFor(context: BaseAudioContext): AudioMessageClock {
  let clock = punctualClocks.get(context);
  if (!clock) { clock = new AudioMessageClock(context, {lookahead: 0}); punctualClocks.set(context, clock); }
  return clock;
}

/** The one shared message clock of an AudioContext. */
export function messageClockFor(context: BaseAudioContext): AudioMessageClock {
  let clock = sharedClocks.get(context);
  if (!clock) { clock = new AudioMessageClock(context); sharedClocks.set(context, clock); }
  return clock;
}

/**
 * Do `action` once when `context` reaches `time`, not ahead of it as a message clock calls, also in a hidden page and
 * in an offline render. The returned function takes it back; undefined, with nothing done, when that time is not ahead:
 * the caller does it now.
 */
export function atAudioTime(context: BaseAudioContext, time: number | undefined, action: () => void): (() => void) | undefined {
  const wait = time === undefined ? 0 : time - context.currentTime;
  if (wait <= 0.002) return undefined;
  const rendered = dueClocks.get(context);
  if (rendered) return rendered.schedule(time!, action);
  // The page's timer is the more exact while the page is shown; the polled clock delivers when that timer is held back.
  const timer = setTimeout(() => arrive(), wait * 1000);
  const late = punctualClockFor(context).schedule(time!, () => arrive());
  const drop = () => { clearTimeout(timer); late(); };
  const arrive = () => { drop(); action(); };
  return drop;
}

/**
 * Set a parameter's base value from each message's first number, clamped to
 * its legal range, at the message's time: an untimed message applies at once,
 * a timed one when it falls due, also in a hidden page. Releasing the lease
 * stops delivery and drops pending timed values.
 */
export function connectMessageToParameter(source: MessageOutputPort, handle: ParamHandle, context: BaseAudioContext): ConnectionLease {
  const waiting = new Set<() => void>();
  const {min, max} = handle.descriptor.range;
  const apply = (value: number) => {
    if (handle.snapshot.disposed) return;
    handle.setBaseValue(Math.min(max, Math.max(min, value)));
  };
  const unsubscribe = source.subscribe(value => {
    const number = numberOf(value);
    if (number === undefined) return;
    const cancel = atAudioTime(context, value.time, () => { waiting.delete(cancel!); apply(number); });
    if (cancel) waiting.add(cancel); else apply(number);
  });
  return createConnectionLease(() => {
    unsubscribe();
    for (const cancel of [...waiting]) cancel();
    waiting.clear();
  });
}
