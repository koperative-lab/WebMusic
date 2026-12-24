// Work on the page's thread, in turns. What fills a queue faster than the page
// empties it, a clock far behind or a script that never stops sending, would
// hold the page for good; working a turn at a time leaves room between turns
// for input, for a frame and for whatever ends the flood. Promises leave no
// room at all: work that goes on from one to the next asks here whether the
// page has had a turn since.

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
    // Time the page had to itself gives the turn back, so what comes now and then never waits. A clock that was set back takes nothing.
    this.#used = Math.min(WORK, Math.max(0, this.#used - (now - this.#at) * WORK / REST));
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

/** One turn of the page: a task, and all that goes on from it by promises. */
export interface PageTurn { readonly over: boolean }
let turn: {over: boolean} | undefined;

/** The turn the page is at. It is over when the page comes to a task that it is given now. */
export function pageTurn(): PageTurn {
  if (turn) return turn;
  const now = {over: false};
  turn = now;
  void nextTask().then(() => { now.over = true; turn = undefined; });
  return now;
}

/** So many times work may go on from a promise before the page must have had a turn. */
const ROUNDS = 100;
let rounds = 0, asked: PageTurn | undefined;

/** Whether work may go on from a promise once more: not after so many times in one turn of the page. */
export function mayGoOn(): boolean {
  if (asked && !asked.over) return false;
  asked = undefined;
  if (++rounds < ROUNDS) return true;
  rounds = 0;
  asked = pageTurn();
  return true;
}
