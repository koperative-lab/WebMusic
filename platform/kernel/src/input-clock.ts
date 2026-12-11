// The input clock (DEC-143): when a person did something, on the audio
// clock. A pointer, a key or a touch carries a `timeStamp` on the page's
// performance clock; a judge compares it with notes scheduled on the
// AudioContext's clock. The context's output timestamp says which context
// time was leaving the speakers at which performance time, so a gesture is
// placed against what the person heard. One calibration offset per device —
// the latency the browser does not report, measured by tapping along — is
// taken away from every gesture.
//
// Ownership: the clock borrows its AudioContext and owns nothing else.
//
// Its types are structural, so the DOM-free `transport` entry that exports
// it names no DOM type: an AudioContext is an InputClockContext as it is.

const LIMIT = 0.5;

/** Options of `InputClock`: the device's measured offset and the performance clock it reads. */
export interface InputClockOptions {
  /** Seconds taken away from every gesture: the device's own latency, measured. Default 0. */
  readonly offset?: number;
  /** The performance clock in milliseconds; `performance.now()` by default. */
  readonly now?: () => number;
}

/** What the clock reads of an AudioContext: its time and, where it gives them, its output timestamp and latencies. */
export interface InputClockContext {
  readonly currentTime: number;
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

/** Map gesture times to the audio clock of one context. */
export class InputClock {
  readonly #context: InputClockContext;
  readonly #now: () => number;
  #offset: number;

  constructor(context: InputClockContext, options: InputClockOptions = {}) {
    this.#context = context;
    this.#now = options.now ?? performanceNow;
    this.#offset = InputClock.#clamp(options.offset ?? 0);
  }

  static #clamp(seconds: number): number { return Number.isFinite(seconds) ? Math.max(-LIMIT, Math.min(LIMIT, seconds)) : 0; }

  /** The device's offset in seconds, between -0.5 and 0.5. */
  get offset(): number { return this.#offset; }
  setOffset(seconds: number): void { this.#offset = InputClock.#clamp(seconds); }

  /**
   * The audio-clock time a performance time (in milliseconds, as
   * `performance.now()` and an event's `timeStamp` give it) corresponds to,
   * as heard: against the output timestamp when the context gives one, else
   * against its current time less its reported output latency.
   */
  audioTimeOf(performanceMs: number): number {
    const context = this.#context;
    let stamp: {contextTime?: number; performanceTime?: number} | undefined;
    try { stamp = typeof context.getOutputTimestamp === 'function' ? context.getOutputTimestamp() : undefined; } catch { stamp = undefined; }
    if (stamp && Number.isFinite(stamp.contextTime) && Number.isFinite(stamp.performanceTime) && (stamp.performanceTime ?? 0) > 0) {
      return stamp.contextTime! + (performanceMs - stamp.performanceTime!) / 1000 - this.#offset;
    }
    const latency = context.outputLatency ?? context.baseLatency ?? 0;
    return context.currentTime - (this.#now() - performanceMs) / 1000 - (Number.isFinite(latency) ? latency : 0) - this.#offset;
  }

  /** The audio-clock time of an event, by its `timeStamp`. */
  timeOfEvent(event: {readonly timeStamp: number}): number { return this.audioTimeOf(event.timeStamp); }

  /** The audio-clock time of now, as heard. */
  now(): number { return this.audioTimeOf(this.#now()); }
}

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
