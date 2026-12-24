// Work on the page's thread, in turns. What fills a queue faster than the page
// empties it, a clock far behind or a script that never stops sending, would
// hold the page for good; working a turn at a time leaves room between turns
// for input, for a frame and for whatever ends the flood. Promises leave no
// room at all: work that goes on from one to the next is counted, so that it
// can tell when the page waits.

import {nextTask} from './tick';

/** How long one turn works, and how long the page then has to itself, in milliseconds. */
const WORK = 100, REST = 25;

/** The turns of one queue, in however many of the page's tasks it is worked off. */
export class Turns {
  /** How much of the turn is used, in milliseconds, at `#at`. */
  #used = 0;
  #at = 0;
  #over = false;

  /** Go on with the turn, or begin another; false while the page has the time to itself. */
  begin(): boolean {
    const now = performance.now();
    // Time the page had to itself gives the turn back, so what comes now and then never waits.
    this.#used = Math.max(0, this.#used - (now - this.#at) * WORK / REST);
    this.#at = now;
    if (this.#over && this.#used > 0) return false;
    this.#over = false;
    return true;
  }

  /** True once the turn is used up: what is left waits for the next one. */
  over(): boolean {
    const now = performance.now();
    this.#used = Math.min(WORK, this.#used + now - this.#at);
    this.#at = now;
    return this.#over ||= this.#used >= WORK;
  }
}

/** After so many rounds without one the page is asked for a turn. */
const ROUNDS = 100;
let rounds = 0;
/** What begins before the next promise goes on is one round. */
let counted = false;
/** When the page was asked for the turn it has not had yet. */
let asked: number | undefined;

/** Say that the page has its turn: this runs in a task of its own, not in a promise. */
export function pageTurn(): void { rounds = 0; }

/**
 * Count a round of work that may go on from a promise, and return how long the
 * page has waited, in milliseconds, for a turn it was asked for; undefined
 * while it has had one lately.
 */
export function pageWait(): number | undefined {
  if (!counted) {
    counted = true;
    rounds++;
    queueMicrotask(() => { counted = false; });
  }
  if (rounds < ROUNDS) return undefined;
  if (asked !== undefined) return performance.now() - asked;
  asked = performance.now();
  rounds = 0;
  void nextTask().then(() => { asked = undefined; rounds = 0; });
  return undefined;
}
