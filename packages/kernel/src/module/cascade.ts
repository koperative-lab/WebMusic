// A cascade is one message from outside, or one event of a module's own, and
// every delivery it sets off, however many messages are sent for it. Messages
// arrive at once and depth first, so a graph that feeds back into itself would
// hold the page for good. Two limits end it: how deep deliveries nest, and how
// many there are. Depth alone ends only a loop of one cord. With two, each
// level delivers twice as often as the one above, and every branch that is cut
// leaves as many to go. Calls between two deliveries, a page's or a host's, may
// fill the stack before the depth is reached: that ends a branch as the depth
// does.
//
// Deliveries are counted for the work they are. A list or a long text counts
// for more than a number, where it is made and wherever it goes: a loop that
// doubles a text at each round is over after thirty of them, and would have
// taken all the memory. So does a failure, which somebody is told of, and a
// command to the Session, which goes on after the message and is told to
// everything that follows the Session. What else a module does for a message no
// count can know, a voice of an instrument or a picture. So a cascade that goes
// round, or has made many deliveries, is also over when it has held the page
// for two seconds. One slow listener ends nothing.
//
// Time does not hide a loop. A clock event set for the same moment goes on with
// what is left of its cascade, so a loop through a timer of no length ends too.
// One a millisecond or more ahead begins afresh, so a metro outlives a tick
// that was cut; but it is still of the message it descends from, and a loop
// that multiplies from one moment to the next ends when too many events of one
// message wait.
//
// Nor does another thread. What a script says while it handles a message is of
// the same descent, which each names to the other by a number; so a loop that
// leads through scripts ends as a whole when too much waits for one of them.
//
// Nor does a promise. The Session does a command after the message that asked
// for it, and what it then says may lead to the next command, with no turn for
// the page between them. So what follows goes on with what is left of the
// cascade that asked, until the page has had a turn.
//
// Only what a message sets off is limited. However many come from outside, and
// however fast, each begins a cascade of its own.
//
// A cascade that was cut says so once, when it is over: from there a handler
// may send again, and the next message finds the graph as it was.

import {pageTurn} from '../turns';
import type {Message} from './message';

/** Nesting limit for synchronous deliveries, shared by every message port. */
export const MAX_MESSAGE_DEPTH = 512;
/**
 * How many deliveries one message from outside may set off, all levels
 * together. A message counts as one more for each 4 atoms and each 512
 * characters, when it is sent and at each delivery; a failure counts as 20, a
 * command to the Session and a branch cut at `MAX_MESSAGE_DEPTH` as 1,000. A
 * loop of several cords is over in milliseconds, and one whose deliveries cost
 * much when it has held the page for two seconds.
 */
export const MAX_MESSAGE_DELIVERIES = 200_000;
/** How many messages may wait: a module's clock events, those one message leads to, or what the page and a script, a drawing or a processor have not taken from each other. */
export const MAX_WAITING_MESSAGES = 100_000;

/** What ended a cascade: its nesting, its number of deliveries, how many messages waited, for their time or for another thread, or how long it held the page. */
export type MessageLimit = 'depth' | 'deliveries' | 'waiting' | 'time';

/**
 * How long a cascade that goes round may hold the page, in milliseconds, or one
 * that has made more deliveries than so many: far longer than the largest whose
 * deliveries cost what deliveries do. A few that are slow, a long score laid
 * out or a dialog, are what their listeners are.
 */
const LONGEST = 2000, FEW = 1000;
/** The time is looked at once in so many deliveries, and at each while the last ones took longer than so many milliseconds. */
const LOOK = 8, SLOW = 8;

const REASONS: Readonly<Record<MessageLimit, string>> = {
  depth: `Message delivery nested deeper than ${MAX_MESSAGE_DEPTH}`,
  deliveries: `One message used up the ${MAX_MESSAGE_DELIVERIES} deliveries it may set off`,
  waiting: `More than ${MAX_WAITING_MESSAGES} messages were waiting`,
  time: `What one message set off held the page for ${LONGEST / 1000} seconds`,
};

/** Raised when a message sets off more than the graph may deliver: `limit` says which of the limits it passed. */
export class MessageStackOverflowError extends Error {
  /** Stable across releases, as the families' error codes are (DEC-174). */
  readonly code = 'kernel-message-stack-overflow';
  readonly limit: MessageLimit;
  constructor(limit: MessageLimit = 'depth', reason = `${REASONS[limit]}; the graph is probably feeding back into itself.`) {
    super(reason);
    this.name = 'MessageStackOverflowError';
    this.limit = limit;
  }
}

type Report = (error: unknown) => void;

/** Everything one message leads to, however much later. */
interface Lineage {
  waiting: number;
  over: boolean;
  /** Its name for other threads, once it was told to one. */
  number?: number;
  /** True for what another thread said, and all that comes of it. */
  heard?: boolean;
}

/** The deliveries of one moment. */
interface Cascade {
  readonly lineage: Lineage;
  /** Deliveries left; below 0 nothing is delivered any more. */
  left: number;
  /** The clock whose event it runs in, that event's time, and the time at which it last had its whole budget. */
  clock?: CascadeClock;
  at: number;
  since: number;
  limit?: MessageLimit;
  reason?: string;
  report?: Report;
  told: boolean;
  /** While it holds the page: how many deliveries it has made, at which of them the time is looked at, and when that was done first and last. */
  made: number;
  look: number;
  begun: number;
  looked: number;
  /** How often it went on from a promise. */
  rounds: number;
  /** True for what another thread said: what it sets for later is a descendant, though no delivery set it. */
  readonly heard?: boolean;
}

/** What a clock event keeps of the message that scheduled it: its descent, for the same moment its cascade, and where a limit is told. */
export interface CascadeOrigin { readonly lineage: Lineage; readonly cascade?: Cascade; readonly report?: Report }

interface CascadeClock { now(): number }

/** Closer than this, in seconds, is the same moment. A little under a millisecond: a sum of times is not exact. */
const MOMENT = 0.001 - 1e-9;
/** An audio clock moves on while messages are delivered: what is set for "now" may be so late when the clock looks again. */
const LATE = 0.02;
/** What a chain of moments may deliver is counted anew each second of its clock. */
const RENEWED = 1;
/** How many deliveries a branch cut for its depth counts as, a failure, and a command to the Session. */
const CUT_BRANCH = 1000;
export const FAILURE = 20, COMMAND = 1000;
/** A message counts as one more for each so many characters: a box needs some microseconds for them, as for a delivery. */
const LONG = 512;
/** Fewer levels than this do not fill a stack by themselves: a call without end in one module does. */
const NESTED = 8;
/** More events than a message that does not multiply has waiting. */
export const MANY = 1000;
/** So often one message does not go on from a promise unless each time leads to the next. */
const ROUNDS = 8;

let running: Cascade | undefined;
let depth = 0;
/** What each level delivers to, and where it reports: the handler of its port, or of the nearest port above that has one. */
const path: (Delivery | undefined)[] = [], reports: (Report | undefined)[] = [];
let telling = false;

const begin = (lineage: Lineage = {waiting: 0, over: false}): Cascade =>
  ({lineage, left: MAX_MESSAGE_DELIVERIES, at: 0, since: 0, told: false, made: 0, look: 2, begun: 0, looked: 0, rounds: 0});

/** How deep the message being delivered now is: 0 outside delivery, 1 for a first send. */
export function currentMessageDepth(): number { return depth; }

/** True while a cascade runs. */
export const inCascade = (): boolean => running !== undefined;

/** Note which limit the running cascade passed and where. A branch too deep is told only when nothing worse follows. */
function cut(limit: MessageLimit, report: Report | undefined, reason?: string): void {
  const cascade = running!;
  if (cascade.limit !== undefined && (limit === 'depth' || cascade.limit !== 'depth')) return;
  cascade.limit = limit;
  cascade.reason = reason;
  cascade.report = report ?? reports[depth];
}

function spend(cascade: Cascade, deliveries: number, report?: Report): boolean {
  if (cascade.left < 0) return false;
  cascade.left -= deliveries;
  if (cascade.left >= 0) return true;
  cut('deliveries', report);
  return false;
}

/** Whether what is delivered now leads back to a port that it comes from, or has gone on from one promise after the other. */
const goesRound = (cascade: Cascade): boolean => cascade.rounds > ROUNDS || new Set(path.slice(1, depth + 1)).size < depth;

/** Look at the time; false, and the cascade is over, when it has held the page for too long. The first delivery is not looked at: most messages make no other. */
function inTime(cascade: Cascade): boolean {
  const now = performance.now(), {made} = cascade;
  if (made === 2) cascade.begun = cascade.looked = now;
  const slow = made < 3 || now - cascade.looked > SLOW;
  cascade.looked = now;
  cascade.look = made + (slow ? 1 : LOOK);
  if (now - cascade.begun < LONGEST) return true;
  const round = goesRound(cascade);
  if (!round && made <= FEW) return true;
  cascade.left = -1;
  cut('time', undefined, round ? undefined : `${REASONS.time}.`);
  return false;
}

/** Count one delivery of the running cascade, for so many; false once it may make no more. */
function admit(cost: number): boolean {
  const cascade = running!;
  return spend(cascade, cost) && (++cascade.made < cascade.look || inTime(cascade));
}

/** Tell a limit that was passed; what a handler sends in answer is not told in turn. */
function say(report: Report | undefined, limit: MessageLimit, reason?: string): void {
  if (telling) return;
  telling = true;
  try { report?.(new MessageStackOverflowError(limit, reason)); }
  catch { /* Diagnostics never re-enter delivery. */ }
  finally { telling = false; }
}

/** Tell the end of a cascade that was cut, once. */
function tell(cascade: Cascade): void {
  if (cascade.limit === undefined || cascade.told) return;
  cascade.told = true;
  say(cascade.report, cascade.limit, cascade.reason);
}

/** End the branch being delivered: what else the cascade reaches still arrives. */
function endBranch(report: Report | undefined, reason?: string): void {
  cut('depth', report, reason);
  spend(running!, CUT_BRANCH, report);
}

/**
 * Take the error of a full call stack for the end of a branch that is too deep;
 * false for any other, and where messages have hardly nested.
 */
export function stackWasFull(error: unknown, report?: Report): boolean {
  if (!running || depth < NESTED || !(error instanceof Error)) return false;
  if (error.name !== 'InternalError' && !error.message.startsWith('Maximum call stack')) return false;
  endBranch(report, `Message delivery filled the call stack ${depth} levels deep; the graph is probably feeding back into itself.`);
  return true;
}

/** To whom a message is delivered: each asks `admit` first, with what the message counts for. */
export interface Delivery { emit(value: Message, admit: (cost: number) => boolean, cost: number): void }

/**
 * Deliver a message of this weight, one level deeper, for as long as its
 * cascade may go on; a limit it passes here is told to `report`. The outermost
 * one begins a cascade and ends it. What it changed is set back without a call,
 * for which a full stack may have no room.
 */
export function deliver(value: Message, weight: number, to: Delivery, report: Report | undefined): void {
  const outermost = !running;
  if (outermost) running = begin();
  const cascade = running!, level = depth + 1;
  if (cascade.left < 0) return;
  if (level > MAX_MESSAGE_DEPTH) { endBranch(report); return; }
  depth = level;
  path[level] = to;
  reports[level] = report ?? reports[level - 1];
  try {
    if (!weight || spend(cascade, weight)) to.emit(value, admit, 1 + weight);
  } catch (error) {
    if (!stackWasFull(error)) throw error;
  } finally {
    depth = level - 1;
    path[level] = reports[level] = undefined;
    if (outermost) running = undefined;
  }
  if (outermost) tell(cascade);
}

/** What a message counts for beside each delivery of it. */
export function weightOf({selector, atoms}: Message): number {
  let characters = selector.length;
  for (const atom of atoms) if (atom.type === 'symbol') characters += atom.value.length;
  return (atoms.length >> 2) + Math.floor(characters / LONG);
}

/** Count work that costs as much as so many deliveries, a `FAILURE` or a `COMMAND`; false once the cascade may do no more. That is told to `report`, or else where the message arrived. */
export const countWork = (deliveries: number, report?: Report): boolean => !running || spend(running, deliveries, report);

/** Whether so many characters may be written into a message: they count before they are, for they may be more than the memory holds. */
export function mayWrite(characters: number, report: Report): boolean {
  let may = true;
  if (characters >= LONG) asOne(() => { may = countWork(Math.floor(characters / LONG), report); });
  return may;
}

/** Run `work` with `report` as the place to tell a limit it passes outside a port. */
export function reportingTo<T>(report: Report | undefined, work: () => T): T {
  const before = reports[depth];
  reports[depth] = report;
  try { return work(); } finally { reports[depth] = before; }
}

/** Deliver nothing more of what the running message led to, now or later: its events still run, but what they send goes nowhere. */
function endDescent(cascade: Cascade): void {
  cascade.lineage.over = true;
  cascade.left = -1;
}

/** A module has no room for another event. A message that has many waiting itself is what fills it, a loop that multiplies, and ends here. */
export function refuseEvent(): void { if (running && running.lineage.waiting > MANY) endDescent(running); }

/** The time at which an event asked for `time` runs, and what it goes on with: nothing, outside a cascade and for a moment of its own. */
export function planEvent(clock: CascadeClock, time: number): {readonly time: number; readonly origin?: CascadeOrigin} {
  const cascade = running;
  if (!cascade) return {time};
  const now = clock.now();
  if (!cascade.clock) { cascade.clock = clock; cascade.at = cascade.since = now; }
  const at = cascade.clock === clock ? cascade.at : now;
  // A message without a time is set for now, and now has moved on since the moment began.
  const same = time - at < MOMENT || (depth > 0 && time - now < MOMENT && now - time < LATE);
  // What a timer sets for itself, outside any delivery, is no descendant.
  if (!same && !depth && !cascade.heard) return {time};
  const {lineage} = cascade, report = reports[depth];
  if (++lineage.waiting >= MAX_WAITING_MESSAGES && !lineage.over) {
    endDescent(cascade);
    cut('waiting', report);
  }
  if (!same) return {time, origin: {lineage, report}};
  // With its budget gone a chain may still set itself going without a send: it moves on in time, so the clock comes to an end.
  return {time: cascade.left < 0 ? Math.max(time, at + 0.001) : time, origin: {lineage, cascade, report}};
}

/** An event no longer waits: it runs, or it was cancelled. */
export function eventLeft(origin: CascadeOrigin | undefined): void { if (origin) origin.lineage.waiting--; }

/** Run a clock's event at `time` as one cascade: the one it was scheduled in for the same moment, else a new one. */
export function runEvent(clock: CascadeClock, time: number, origin: CascadeOrigin | undefined, work: (time: number) => void): void {
  const cascade = origin?.cascade ?? begin(origin?.lineage);
  if (!origin?.cascade || time - cascade.since >= RENEWED) {
    cascade.left = MAX_MESSAGE_DELIVERIES;
    cascade.since = time;
    cascade.limit = undefined;
    cascade.told = false;
  }
  cascade.clock = clock;
  cascade.at = time;
  within(cascade, () => {
    if (origin?.cascade) spend(cascade, 1, origin.report);
    work(time);
  });
}

/** Run what a module does for something from outside as one cascade, however many messages it sends for it. */
export function asOne(work: () => void): void { if (running) work(); else within(begin(), work); }

/** Run `work` with all it sends in `cascade`, and end that. It has the page for itself anew, unless it `goesOn` in the same turn. */
function within(cascade: Cascade, work: () => void, goesOn = false): void {
  const outer = running;
  if (cascade.lineage.over) cascade.left = -1;
  if (goesOn) cascade.rounds++; else { cascade.made = 0; cascade.look = 2; }
  running = cascade;
  try { work(); } finally {
    running = outer;
    tell(cascade);
  }
}

/**
 * How what a promise will bring of the running message is run: with the cascade
 * until the page has had a turn, as what a clock sets off in the same moment,
 * and later as another of the same descent. What follows from a cascade that
 * was cut goes nowhere. Undefined outside a cascade.
 */
export function following(): ((work: () => void) => void) | undefined {
  const cascade = running, report = reports[depth];
  if (!cascade) return undefined;
  const turn = pageTurn();
  return work => {
    const goesOn = !turn.over || cascade.left < 0;
    within(goesOn ? cascade : begin(cascade.lineage), () => reportingTo(report, work), goesOn);
  };
}

/** The descents another thread was told of lately, by number. One that goes on is told again and again; of the others the last few thousand are enough. */
let named = new Map<number, Lineage>(), earlier = named, last = 0;
const NAMED = 5000;
const lineageOf = (number: unknown): Lineage | undefined => named.get(number as number) ?? earlier.get(number as number);

/** The number by which another thread names what the running message descends from; undefined outside a cascade. */
export function descent(): number | undefined {
  const lineage = running?.lineage;
  if (!lineage) return undefined;
  const number = lineage.number ??= ++last;
  if (!named.has(number)) {
    if (named.size >= NAMED) { earlier = named; named = new Map(); }
    named.set(number, lineage);
  }
  return number;
}

/** Take what another thread said, by `work`, as one cascade: of the descent it names, or one of its own. */
export function hear(number: unknown, work: () => void): void {
  const lineage = lineageOf(number) ?? {waiting: 0, over: false};
  lineage.heard = true;
  within({...begin(lineage), heard: true}, work);
}

/** Whether the running message comes of what another thread said. */
export const comesOfThread = (): boolean => running?.lineage.heard === true;

/** Whether the descent of this number was ended. */
export const isOver = (number: unknown): boolean => lineageOf(number)?.over === true;

/** Of the descents that messages dropped from a full queue had, end those that filled it: no other of theirs is delivered anywhere. */
export function endThoseWithMany(numbers: readonly unknown[]): void {
  const counts = new Map<Lineage, number>();
  for (const number of numbers) {
    const lineage = lineageOf(number);
    if (lineage) counts.set(lineage, (counts.get(lineage) ?? 0) + 1);
  }
  for (const [lineage, count] of counts) if (count > MANY) {
    lineage.over = true;
    if (running?.lineage === lineage) running.left = -1;
  }
}
