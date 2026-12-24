// The input clock (DEC-143): when a person did something, on the audio
// clock. A pointer, a key or a touch carries a `timeStamp` on the page's
// performance clock; a judge compares it with notes scheduled on the
// AudioContext's clock. The context's output timestamp says which context
// time was leaving the speakers at which performance time, so a gesture is
// placed against what the person heard. One calibration offset per device —
// the latency the browser does not report, measured by tapping along — is
// taken away from every gesture.
//
// The browsers do not mean the same by that timestamp. `outputStampOf` is
// the one reading of it: the input clock places gestures by it, and Audio
// reckons from it what a player is heard to play.
//
// Ownership: the clock borrows its AudioContext and owns nothing else.
//
// Its types are structural, so the DOM-free `transport` entry that exports
// it names no DOM type: an AudioContext is an InputClockContext as it is.

const LIMIT = 0.5;

/** How long a page may work at a stretch, in seconds: how old a time it reads may be. */
const WORKING = 0.1;

/** How long a page may hold an event back, in milliseconds, before its browser offers to end it. */
const HELD = 10000;

/** Options of `InputClock`: the device's measured offset and the performance clock it reads. */
export interface InputClockOptions {
  /** Seconds taken away from every gesture: the device's own latency, measured. Default 0. */
  readonly offset?: number;
  /** The performance clock in milliseconds; `performance.now()` by default. */
  readonly now?: () => number;
}

/** What the clock reads of an AudioContext: its time and, where it gives them, its state, its output timestamp and its latencies. */
export interface InputClockContext {
  readonly currentTime: number;
  readonly state?: string;
  getOutputTimestamp?(): {contextTime?: number; performanceTime?: number};
  readonly outputLatency?: number;
  readonly baseLatency?: number;
}

/** Where a page keeps the device's offset: `localStorage`, or a store like it. */
export interface InputOffsetStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const performanceNow = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
const positive = (value: number | undefined): number => value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
/** A latency as a context reports it, in seconds. WebKit gives one of days for the first moments of a new context: what no output takes is not reported. */
const latency = (value: number | undefined): number => { const seconds = positive(value); return seconds < 10 ? seconds : 0; };

/**
 * When a gesture was made, on the page's performance clock in milliseconds:
 * its event's `timeStamp`. A time still to come, one longer ago than a page
 * holds an event back, and none at all are not of this clock: a MIDI driver may
 * date a message from its own start, and WebKit under automation dates a click
 * years ahead. They count as now.
 */
export function gestureTime(event: {readonly timeStamp?: number | undefined}, now: number = performanceNow()): number {
  const at = event.timeStamp;
  return at !== undefined && at < now + 2 && now - at < HELD ? Math.min(at, now) : now;
}

/** What is heard and when: the context time, in seconds, that leaves the speakers at a time of the performance clock, in milliseconds. */
export interface OutputStamp { readonly contextTime: number; readonly performanceTime: number }

/** The delay a context reports between rendering a sound and its being heard, in seconds: `baseLatency` and `outputLatency`, each counted where the browser gives it. */
export function reportedOutputDelay(context: InputClockContext): number { return latency(context.baseLatency) + latency(context.outputLatency); }

/** For a context whose time stands still while the page works: the time read last and, in this stretch of two seconds and in the one before, the most it was ahead of the page's clock; in milliseconds. */
const reached = new WeakMap<InputClockContext, {readonly time: number; readonly from: number; readonly ahead: number; readonly before: number}>();

/**
 * When a context came to the time it gives, on the page's clock, in
 * milliseconds. Firefox moves `currentTime` on between the page's tasks and
 * never within one, so a time read late in a task is an old one: how old, the
 * freshest reading of the last seconds tells. Where the context has stood still
 * for longer than a page works, what was read before says nothing any more.
 */
function reachedAt(context: InputClockContext, now: number): number {
  const time = context.currentTime * 1000, ahead = time - now, last = reached.get(context);
  const best = last ? Math.max(last.ahead, last.before) : -Infinity;
  if (time === last?.time) return time - best;
  const seen = !last || best - ahead > WORKING * 1000 ? {time, from: time, ahead, before: ahead}
    : time - last.from > 2000 ? {time, from: time, ahead, before: last.ahead}
      : {...last, time, ahead: Math.max(last.ahead, ahead)};
  reached.set(context, seen);
  return time - Math.max(seen.ahead, seen.before);
}

/**
 * What a context's `getOutputTimestamp()` says is heard, made to mean the
 * same in every browser. Chromium counts the device's output latency into its
 * pair; Firefox moves both times back by it and WebKit leaves it out, so there
 * the pair says that a sound is heard as it is rendered: the `outputLatency`
 * the context reports is counted in. A context that gives the context time
 * alone says what is heard as it is asked. Undefined where it gives none, as
 * before its first output.
 */
export function outputStampOf(context: InputClockContext, now: () => number = performanceNow): OutputStamp | undefined {
  let stamp: {contextTime?: number; performanceTime?: number} | undefined;
  try { stamp = typeof context.getOutputTimestamp === 'function' ? context.getOutputTimestamp() : undefined; } catch { return undefined; }
  const contextTime = stamp?.contextTime, given = positive(stamp?.performanceTime);
  // Before the first output both are 0.
  if (contextTime === undefined || !Number.isFinite(contextTime) || contextTime <= 0 && !given) return undefined;
  const output = latency(context.outputLatency), behind = context.currentTime - contextTime, asked = now(), performanceTime = given || asked;
  if (output > 0 && contextTime > 0) {
    // WebKit's pair is what was rendered last: the output is still to come.
    if (behind < output / 2) return {contextTime: contextTime - output, performanceTime};
    // Firefox's is what is heard as the last is rendered, with the time of asking moved back as far.
    if (given && Math.abs(behind - output) < 1e-6 && Math.abs(asked - given - output * 1000) < 10) return {contextTime, performanceTime: reachedAt(context, asked)};
  }
  return {contextTime, performanceTime};
}

/** Map gesture times to the audio clock of one context. */
export class InputClock {
  readonly #context: InputClockContext;
  readonly #now: () => number;
  #offset: number;

  constructor(context: InputClockContext, options: InputClockOptions = {}) {
    this.#context = context;
    this.#now = options.now ?? performanceNow;
    this.#offset = clamp(options.offset ?? 0);
  }

  /** The device's offset in seconds, between -0.5 and 0.5. */
  get offset(): number { return this.#offset; }
  setOffset(seconds: number): void { this.#offset = clamp(seconds); }

  /**
   * The audio-clock time a performance time (in milliseconds, as
   * `performance.now()` and an event's `timeStamp` give it) corresponds to,
   * as heard: against what the context's output timestamp says leaves the
   * speakers, else against its current time less the delay it reports. What
   * is done while the context does not run belongs to where it stands.
   */
  audioTimeOf(performanceMs: number): number {
    const context = this.#context, stamp = outputStampOf(context, this.#now), now = this.#now();
    const heard = stamp ? stamp.contextTime + (performanceMs - stamp.performanceTime) / 1000
      : context.currentTime - (now - performanceMs) / 1000 - reportedOutputDelay(context);
    const runs = context.state === undefined || context.state === 'running';
    return (performanceMs <= now ? Math.min(heard, context.currentTime + (runs ? WORKING : 0)) : heard) - this.#offset;
  }

  /** The audio-clock time of an event, by its `timeStamp` as `gestureTime` reads it. */
  timeOfEvent(event: {readonly timeStamp: number}): number { return this.audioTimeOf(gestureTime(event, this.#now())); }

  /** The audio-clock time of now, as heard. */
  now(): number { return this.audioTimeOf(this.#now()); }
}

/** Not a static member of the class: a private one keeps all of it in every page that imports anything beside it. */
function clamp(seconds: number): number { return Number.isFinite(seconds) ? Math.max(-LIMIT, Math.min(LIMIT, seconds)) : 0; }

const clocks = new WeakMap<InputClockContext, InputClock>();

/** The one input clock of a context, made with the device's stored offset the first time it is asked for. */
export function inputClockFor(context: InputClockContext): InputClock {
  let clock = clocks.get(context);
  if (!clock) { clock = new InputClock(context, {offset: readInputOffset() ?? 0}); clocks.set(context, clock); }
  return clock;
}

/** Where a page keeps the device's offset. */
export const INPUT_OFFSET_KEY = 'webmusic-input-offset';

const storage = (): InputOffsetStore | undefined => { try { return (globalThis as {localStorage?: InputOffsetStore}).localStorage ?? undefined; } catch { return undefined; } };

/** The device's offset in seconds, as a page stored it; undefined when none was. */
export function readInputOffset(store: Pick<InputOffsetStore, 'getItem'> | undefined = storage()): number | undefined {
  let text: string | null | undefined;
  try { text = store?.getItem(INPUT_OFFSET_KEY); } catch { text = undefined; }
  const value = text === null || text === undefined ? Number.NaN : Number(text);
  return Number.isFinite(value) && Math.abs(value) <= LIMIT ? value : undefined;
}

/** Keep the device's offset for this page's origin. */
export function writeInputOffset(seconds: number, store: Pick<InputOffsetStore, 'setItem'> | undefined = storage()): void {
  if (!Number.isFinite(seconds) || Math.abs(seconds) > LIMIT) throw new RangeError('A device offset is a number of seconds between -0.5 and 0.5.');
  try { store?.setItem(INPUT_OFFSET_KEY, String(seconds)); } catch { /* A page that keeps nothing measures again next time. */ }
}
