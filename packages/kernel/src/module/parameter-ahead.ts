// Values given to a parameter's control for a time to come. The parameter
// takes such a value at its time, as from a message cabled to it; what the
// control sends for it goes at once and carries the time, as every timed
// message does, so whatever schedules by it still has its time to do so.
//
// Ownership: the module's clock holds what waits, and `GraphModule.later`
// cancels it when the module is disposed.

import {isWholeParameter, type ParamDescriptor} from './parameter';

/** Do an action at a time: false when that is not ahead, and the caller does it now. */
type Later = (time: number | undefined, action: () => void) => boolean;

/** The values that wait for one control: a number for each parameter it writes. */
export class ParameterAhead {
  readonly #later: Later;
  #waiting = 0;
  #last: readonly number[] = [];

  constructor(later: Later) { this.#later = later; }

  /** What the parameters will hold when all that waits has come: `now` while nothing does. */
  expected(now: readonly number[]): readonly number[] { return this.#waiting ? this.#last : now; }

  /** Have `write` done at `time`, and `announce` now unless `next` is what they are to hold anyway. False when `time` is not ahead: nothing was done. */
  set(time: number | undefined, now: readonly number[], next: readonly number[], write: () => void, announce?: () => void): boolean {
    if (!this.#later(time, () => { this.#waiting--; write(); })) return false;
    const before = this.expected(now);
    this.#waiting++;
    this.#last = next;
    if (next.some((value, index) => value !== before[index])) announce?.();
    return true;
  }

  /** The same for one parameter: `value` as it will take it. A `trigger` is announced as it fires, and is at rest again. */
  number(descriptor: ParamDescriptor, now: number, value: number, options: {readonly silent?: boolean; readonly time?: number}, write: (value: number) => void, send: (value: number) => void): boolean {
    const {min, max} = descriptor.range, inside = Math.min(max, Math.max(min, value)), next = isWholeParameter(descriptor) ? Math.round(inside) : inside;
    const fires = descriptor.type === 'trigger' && next > 0;
    // A trigger that fired is a change each time: NaN equals nothing, and what rests after it is told with it.
    return this.set(options.time, [now], [fires ? NaN : next], () => write(next), options.silent || (descriptor.type === 'trigger' && !fires) ? undefined
      : () => { send(next); if (fires) send(0); });
  }
}
