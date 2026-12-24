// What waits for the Session's grid (DEC-143): a message passed on at the next
// beat, a command given to an app that acts at the next bar. It waits for the
// line, not for a clock time reckoned when it was given, and reads the lines as
// a metronome does: whatever moves the Session before the line comes — a seek,
// another tempo, rate or loop — puts it on the next line from the new place, a
// pause holds it until playback goes on and reaches a line, and a stop, or the
// Session's end, drops it. A stop that waited itself leaves what waits for the
// same line: a start given with it begins again there.
//
// Ownership: it borrows the musical time and the clock, and owns the clock
// events and the subscription it needs while something waits.

import type {MessageClock} from '../module/message';
import type {MusicalTimeSource, TransportChange} from '../module/musical-time';
import {COMMAND_LEAD, GridReader, SAME_MOMENT, TRANSPORT_LATE_LIMIT, lineAt, nextPlace, tempoMapOf, transportPasses, whenDue, type GridTime} from '../module/transport-reader';
import {DEFAULT_MUSICAL_TEMPO, TICKS_PER_QUARTER, timeValueSeconds, timeValueTicks, type MusicalTempo} from '../transport';

/** The length of a grid in Session seconds: `beat`, `bar`, or a time value such as `8n` or `16t`. */
export function gridSeconds(grid: string, tempo: MusicalTempo = DEFAULT_MUSICAL_TEMPO): number {
  const beat = 60 / tempo.bpm * 4 / tempo.beatUnit;
  if (grid === 'beat') return beat;
  if (grid === 'bar') return beat * tempo.beatsPerBar;
  const seconds = timeValueSeconds(grid, tempo);
  if (!(Number.isFinite(seconds) && seconds > 0)) throw new RangeError(`${grid} is not a grid: say beat, bar or a note value such as 8n.`);
  return seconds;
}

/** Musical time read at 60, where a quarter is a second: its lines count from position 0, and no tempo moves them. */
const inSeconds = (time: MusicalTimeSource): GridTime => ({
  tempo: () => ({...DEFAULT_MUSICAL_TEMPO, bpm: 60}),
  playing: () => time.playing(), position: () => time.position(), timeAt: position => time.timeAt(position),
  ...(time.passes ? {passes: (from: number) => time.passes!(from)} : {}),
});

/** Options of `GridWait.add`. */
export interface GridWaitItemOptions {
  /** The clock time it was given: its line is there or after it. Default now. */
  readonly from?: number;
  /** It is a command to the Session, done a hair before the line for the place the line is at, and not as far ahead as sound is scheduled. Default false. */
  readonly due?: boolean;
}

interface Waiting {
  readonly lines: GridReader;
  readonly from: number;
  readonly due: boolean;
  readonly work: (time: number) => void;
  /** The clock time of its line, and what takes the clock event back; none while playback is paused, or comes to no line. */
  line?: number;
  cancel?: () => void;
}

/** Holds what waits for a line of the Session's grid, through whatever moves the Session until the line comes. */
export class GridWait {
  readonly #time: MusicalTimeSource;
  readonly #clock: MessageClock;
  readonly #waiting = new Set<Waiting>();
  #release?: () => void;
  /** The line whose work is being done. */
  #doing?: number;

  constructor(time: MusicalTimeSource, clock: MessageClock) { this.#time = time; this.#clock = clock; }

  /** How many wait. */
  get size(): number { return this.#waiting.size; }

  /**
   * The clock time of the next line of `grid` — `beat`, `bar` or a time value
   * such as `8n` — that playback reaches at `from` or after it, now by default.
   * A line at a loop's end is the one the next pass begins on. Undefined while
   * the Session does not play, and when no pass of its loop has a line.
   */
  landing(grid: string, from = this.#clock.now()): number | undefined {
    if (!this.#time.playing()) return undefined;
    const {time, lines} = this.#grid(grid), map = tempoMapOf(time);
    return nextPlace(transportPasses(time, this.#clock.now(), from), position => lineAt(map, lines, position))?.time;
  }

  /** The time and the grid that the lines of `grid` are read on: a plain length of time, such as 250ms, has its own. */
  #grid(grid: string): {readonly time: GridTime; readonly lines: string} {
    if (grid === 'beat' || grid === 'bar' || timeValueTicks(grid) !== undefined) return {time: this.#time, lines: grid};
    return {time: inSeconds(this.#time), lines: `${(gridSeconds(grid) * TICKS_PER_QUARTER).toFixed(9)} ticks`};
  }

  /**
   * Do `work` at the next line of `grid`, with the line's time. Returns what
   * takes it back, or undefined when there is no line to wait for — the
   * Session does not play, or its loop has none — and it may be done at once.
   */
  add(grid: string, work: (time: number) => void, options: GridWaitItemOptions = {}): (() => void) | undefined {
    const {time, lines} = this.#grid(grid), {from = this.#clock.now(), due = false} = options;
    const item: Waiting = {lines: new GridReader(time, () => this.#clock.now(), () => lines), from, due, work};
    // The lines just before are read too: another tempo may put one ahead, and it has been.
    item.lines.start(from - TRANSPORT_LATE_LIMIT);
    const line = this.#next(item);
    if (line === undefined) return undefined;
    this.#release ??= this.#time.subscribe((change, at) => this.#moved(change, at));
    this.#waiting.add(item);
    this.#place(item, line);
    return () => this.#drop(item);
  }

  /** Forget everything that waits. */
  clear(): void { for (const item of [...this.#waiting]) this.#drop(item); }

  /**
   * The clock time of the line that comes next. One before the time the item was given has been, unless a change since,
   * at clock time `changed`, put it there: then it was still to come, and comes late.
   */
  #next({lines, from}: Waiting, changed = Number.NEGATIVE_INFINITY): number | undefined {
    let line = lines.next();
    for (; line && Math.max(line.time, changed) < from - SAME_MOMENT; line = lines.next()) lines.take(line);
    return line?.time;
  }

  #place(item: Waiting, line: number): void {
    const act = () => {
      item.cancel = undefined;
      this.#drop(item);
      this.#doing = line;
      try { item.work(line); } finally { this.#doing = undefined; }
    };
    item.line = line;
    item.cancel = item.due ? whenDue(this.#clock, line, act, COMMAND_LEAD) : this.#clock.schedule(line, act);
  }

  #drop(item: Waiting): void {
    item.cancel?.();
    this.#waiting.delete(item);
    if (this.#waiting.size) return;
    this.#release?.(); this.#release = undefined;
  }

  #moved(change?: TransportChange, at?: number): void {
    const now = this.#clock.now(), over = change === 'stop' || change === 'end', time = at ?? now;
    for (const item of [...this.#waiting]) {
      const come = item.line ?? Infinity;
      item.lines.changed(change, at);
      // It is about to be done: its line is the one whose work moved the Session, or came before that.
      if (Math.abs(come - (this.#doing ?? NaN)) < SAME_MOMENT || !over && come <= Math.min(now, time)) continue;
      if (over) { this.#drop(item); continue; }
      item.cancel?.();
      item.line = item.cancel = undefined;
      const line = this.#next(item, time);
      if (line !== undefined) this.#place(item, line);
    }
  }
}
