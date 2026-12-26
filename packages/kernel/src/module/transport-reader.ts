// Reading a transport ahead of time (DEC-077, DEC-143). Everything that follows
// one — a sequence, a timer on a note value, a metronome, what waits for the
// next bar — asks where the next place of its own is that playback reaches, and
// at which clock time, through every pass of a loop. The answer is found here
// and nowhere else, so that no reader keeps loop arithmetic of its own, and none
// takes a place that was reached in an earlier pass for one that is still ahead.

import type {MessageClock} from './message';
import type {MusicalTimeSource, TransportChange, TransportPass} from './musical-time';
import {actsAt} from '../session-scheduling';
import {TempoMap} from '../transport';

/** How far behind its time, in seconds, a place is still given out: a reader that fell further behind goes on from now, and plays no backlog. */
export const TRANSPORT_LATE_LIMIT = 0.1;
/** A reader that goes on from now still gives out what lay up to this many seconds back. */
export const CATCH_UP = 0.02;
/**
 * What is to sound within this many seconds is on its way: taken back now, it
 * would still be heard for a moment, for a page reads the clock of its sound a
 * little late.
 */
export const ON_ITS_WAY = 0.02;
/**
 * How long before its time, in seconds, a command to the Session is given: a
 * call of the clock before what begins at that time is on its way, and no
 * earlier than the clock calls for anything else, for what comes before it goes
 * out first. The Session does it for the place that playback has at the time
 * itself, and what was to begin there is taken back before any of it sounds.
 */
export const COMMAND_LEAD = 0.04;
/** Two positions this close, in seconds, are one place: the same place, reckoned in two ways, is never further apart. */
export const SAME_PLACE = 1e-7;
/** Two clock times this close, in seconds, are one moment: well under a sample at any rate a context runs at. */
export const SAME_MOMENT = 1e-5;
/** How far a time may drift, in seconds, while the timeline it was reckoned on is still the same one. */
export const SAME_TIMELINE = 1e-4;
/** A loop shorter than this, in clock seconds, is not followed: its passes would come faster than any clock calls. */
const SHORTEST_PASS = 0.001;
/** The same thing twice within this many seconds is heard as one, doubled. */
export const ONE_SOUND = 0.05;
/**
 * Moved by no more than this many seconds, a note that was given out begins as
 * it was to: nobody hears that, while a MIDI device or a hosted plug-in, which
 * cannot take a note back, would strike it twice.
 */
export const SAME_TO_THE_EAR = 0.02;

/** What a reader needs of a transport. A `MusicalTimeSource` has it. */
export type TransportTime = Pick<MusicalTimeSource, 'playing' | 'position' | 'timeAt' | 'passes'>;
/** What the reader of a grid needs: the tempo its lines follow as well. */
export type GridTime = TransportTime & Pick<MusicalTimeSource, 'tempo' | 'map'>;

/** The one pass of a source that lends none, which says the time of a position itself. */
interface OwnPass extends TransportPass { timeAt(position: number): number | undefined }

/** The clock time at which a pass reaches a position, reckoned on past either end of it. */
export function passTimeAt(pass: TransportPass, position: number): number {
  const into = position - pass.positionStart;
  // What lies where a pass begins comes when it begins, not a hair before: at a loop's jump that would be in the pass before.
  if (Math.abs(into) < SAME_PLACE) return pass.referenceStart;
  return (pass as Partial<OwnPass>).timeAt?.(position) ?? pass.referenceStart + into / pass.rate;
}

/** The passes of a loop up to ones that come faster than any clock calls. */
function* followed(passes: Iterable<TransportPass>): Generator<TransportPass, void, undefined> {
  let first = true;
  for (const pass of passes) {
    // Of the first there may be only the end.
    if (!first && pass.referenceEnd - pass.referenceStart < SHORTEST_PASS - SAME_MOMENT) return;
    yield pass;
    first = false;
  }
}

/**
 * The passes a transport plays from clock time `from` on, `now` by default:
 * those it lends, or, for a source that lends none, one without an end, reckoned
 * from its `position()` and `timeAt()`. A loop shorter than a millisecond is not
 * followed: only what is left of its present pass is given.
 */
export function transportPasses(source: TransportTime, now: number, from = now): Iterable<TransportPass> {
  if (source.passes) return followed(source.passes(from));
  const timeAt = (position: number) => { try { return source.timeAt(position); } catch { return undefined; } };
  const position = source.position(), here = source.playing() ? timeAt(position) : undefined;
  if (here === undefined || !Number.isFinite(here)) return [];
  const later = timeAt(position + 1), rate = later !== undefined && later > here ? 1 / (later - here) : 1;
  const pass = {iteration: 0, referenceEnd: Infinity, positionEnd: Infinity, rate};
  // A position folded into a loop, with times that count on through its passes, says it was here long ago. It is here now.
  if (here < now - TRANSPORT_LATE_LIMIT) return [{...pass, referenceStart: from, positionStart: position + (from - now) * rate}];
  // Here in a moment, it holds a start that is still to come.
  const start = here > now + SAME_MOMENT ? Math.max(from, here) : from;
  const own: OwnPass = {...pass, referenceStart: start, positionStart: position + (start - here) * rate, timeAt};
  return [own];
}

/**
 * The position of a transport at a clock time near `now`, a little ahead or a
 * little back, through a loop's jump: where playback will be when a message
 * given out ahead of its time comes due. Before a start that is still to come,
 * and while the transport stands, it is the position it has.
 */
export function positionAt(source: TransportTime, now: number, time: number): number {
  const [pass] = transportPasses(source, now, time);
  return pass ? pass.positionStart : source.position();
}

/**
 * The passes from the one that plays at clock time `time` on, as they are read
 * from `now`: a pass that is still to begin is whole. The one before may come
 * first. A time may lie any number of passes ahead, for all but the first are as
 * long, and so only those about it are read.
 */
function passesAbout(source: TransportTime, now: number, time: number): Iterable<TransportPass> {
  if (time <= now) return transportPasses(source, now, time);
  const [present] = transportPasses(source, now);
  if (!present || present.referenceEnd > time) return transportPasses(source, now);
  const [pass, next] = transportPasses(source, now, time);
  // So far ahead that a clock has no number for it, nothing plays.
  if (!pass) return [];
  return transportPasses(source, now, next ? Math.max(now, time - (next.referenceEnd - next.referenceStart)) : now);
}

/** The most passes that are gone through to find a clock time: a minute of the shortest there are. */
const MOST_PASSES = 60 / SHORTEST_PASS;

/**
 * A transport as it plays now from clock time `from` on, whatever moves it
 * later: a reader comes to the end of this timeline before it turns to another.
 * Undefined for a source that lends no passes, for that one says no more how it
 * was.
 */
export function timelineOf(source: TransportTime, from: number): TransportTime | undefined {
  if (!source.passes) return undefined;
  const more = source.passes(from)[Symbol.iterator](), read: TransportPass[] = [];
  function* passes(time: number): Generator<TransportPass, void, undefined> {
    for (let index = 0; index < MOST_PASSES; index++) {
      if (index === read.length) { const next = more.next(); if (next.done) return; read.push(next.value); }
      const pass = read[index]!;
      if (pass.referenceEnd > time) yield pass.referenceStart < time ? {...pass, referenceStart: time, positionStart: pass.positionStart + (time - pass.referenceStart) * pass.rate} : pass;
    }
  }
  return {playing: () => true, position: () => NaN, timeAt: () => undefined, passes};
}

/** What a transport plays from a clock time on, as it was reckoned then: the pass reached so far, and the ones after it. */
interface Timeline { readonly start: number; pass: TransportPass; readonly after: Iterator<TransportPass> }

/**
 * The position that is heard, where sound reaches the ear some time after it is
 * scheduled: it is the one the transport had that long ago. At the start of a
 * loop's pass that is the end of the pass before, after a seek or a change of
 * rate what was playing before it, and until a start is heard the place it
 * starts from. Read it as time goes on, for it remembers what is on its way.
 */
export class HeardPosition {
  /** The timeline that is heard, and those that began since and will be, in order. */
  readonly #timelines: Timeline[] = [];

  /** The position heard at clock time `now`, `lag` seconds after it was scheduled; paused, where the transport stands. */
  at(source: TransportTime, now: number, lag: number): number {
    const timelines = this.#timelines, time = now - lag;
    if (!source.playing()) { timelines.length = 0; return source.position(); }
    const after = transportPasses(source, now, time)[Symbol.iterator](), first = after.next();
    if (first.done) return source.position();
    const pass = first.value, start = pass.referenceStart;
    // The one now is heard already, or an armed one has given way before it began.
    if (start <= time + SAME_MOMENT) timelines.length = 0;
    while (timelines.length && timelines[timelines.length - 1]!.start > now) timelines.pop();
    if (timelines[timelines.length - 1]?.start !== start) timelines.push({start, pass, after});
    while (timelines.length > 1 && timelines[1]!.start <= time) timelines.shift();
    const heard = timelines[0]!;
    while (heard.pass.referenceEnd <= time) {
      const next = heard.after.next();
      if (next.done) break;
      heard.pass = next.value;
    }
    return heard.pass.positionStart + Math.max(0, time - heard.pass.referenceStart) * heard.pass.rate;
  }
}

/** Where a transport reaches something: the position, the clock time, and the pass that reaches it. */
export interface PlaceAhead {
  /** The transport position, in seconds. */
  readonly position: number;
  /** The clock time it is reached. */
  readonly time: number;
  /** The pass that reaches it. */
  readonly pass: TransportPass;
  /** True for a loop's jump, which is the start of `pass`. */
  readonly jump?: true;
}

/**
 * Where reading begins for clock time `from`, which is now or a moment ahead:
 * the place the transport has then, in the pass that plays then, and the pass
 * after that one. Undefined while the transport does not play. A pass is the
 * one that is read from now on, also when reading begins further into it. With
 * `put`, a loop put playback there, at a time that may have passed a moment
 * ago: where that is the start of a pass, none ends there.
 */
export function beginsAt(source: TransportTime, now: number, from: number, put = false): (PlaceAhead & {readonly next: TransportPass | undefined}) | undefined {
  let pass: TransportPass | undefined, next: TransportPass | undefined;
  for (const item of passesAbout(source, now, from)) {
    if (pass && pass.referenceEnd > from + (put ? SAME_MOMENT : 0)) { next = item; break; }
    pass = item;
  }
  if (!pass) return undefined;
  const time = Math.max(from, pass.referenceStart);
  return {position: pass.positionStart + (time - pass.referenceStart) * pass.rate, time, pass, next};
}

/**
 * The passes from the one that reaches a place on, read from now or from the
 * place's own time where that has come: a pass that is still to begin is whole.
 * None where the transport does not reach it at that time, as it does not reach
 * the end of a pass: from there the passes are the ones it plays now.
 */
export function* passesFrom(source: TransportTime, now: number, {position, time}: Pick<PlaceAhead, 'position' | 'time'>): Generator<TransportPass, void, undefined> {
  let found = false;
  for (const pass of passesAbout(source, now, time)) {
    // What lies at the end of a pass is not reached in it.
    found ||= position < pass.positionEnd - SAME_PLACE && Math.abs(passTimeAt(pass, position) - time) < SAME_TIMELINE;
    if (found) yield pass;
    else if (pass.referenceEnd > time + SAME_TIMELINE) return;
  }
}

/**
 * The pass that reaches a place the transport was read at before, when it did
 * then: playback goes on from it. Undefined when something put playback on
 * another timeline at clock time `at`, or somewhere else on this one.
 */
function samePass(source: TransportTime, now: number, at: number, place: PlaceAhead): TransportPass | undefined {
  const [then] = passesFrom(source, now, place), {pass} = place;
  const moved = (a: number, b: number) => Math.abs(a - b) >= SAME_TIMELINE;
  // Another loop may end the pass where playback has already gone on by then, or let it go on where it has already jumped.
  if (!then || moved(then.referenceEnd, pass.referenceEnd) && Math.min(then.referenceEnd, pass.referenceEnd) < at) return undefined;
  // And it may reach a place that is still ahead by another way: past a jump where there was none, or without the one there was.
  return Math.max(then.referenceStart, pass.referenceStart) > now + SAME_MOMENT && moved(then.referenceStart, pass.referenceStart) ? undefined : then;
}

/** Options of `nextPlace`: where the search begins, and whether a loop's jump is a place as well. */
export interface NextPlaceOptions {
  /** The position in the first pass to search from. Default where that pass begins. */
  readonly from?: number;
  /** Whether a place exactly at `from` is found; with false, only one after it. Default true. */
  readonly inclusive?: boolean;
  /** Find the loop's jump first, before anything in the pass it begins. */
  readonly jumps?: boolean;
}

/**
 * The next place playback reaches, in the first of `passes` or the one after
 * it. `find` gives the first place at a position or later — only later, with
 * `inclusive` false — and undefined when there is none. A place at the end of
 * a pass or beyond it is not reached in that pass, and the search goes on where
 * the next one begins. Undefined when a whole pass has none, for then no pass has.
 */
export function nextPlace<Place extends {readonly position: number}>(passes: Iterable<TransportPass>,
  find: (position: number, inclusive: boolean) => Place | undefined, options?: NextPlaceOptions & {readonly jumps?: false}): (Place & PlaceAhead) | undefined;
export function nextPlace<Place extends {readonly position: number}>(passes: Iterable<TransportPass>,
  find: (position: number, inclusive: boolean) => Place | undefined, options?: NextPlaceOptions): (Place & PlaceAhead) | (PlaceAhead & {readonly jump: true}) | undefined;
export function nextPlace<Place extends {readonly position: number}>(passes: Iterable<TransportPass>,
  find: (position: number, inclusive: boolean) => Place | undefined, {from, inclusive = true, jumps}: NextPlaceOptions = {}): (Place & PlaceAhead) | (PlaceAhead & {readonly jump: true}) | undefined {
  let first = true;
  for (const pass of passes) {
    if (!first && jumps) return {position: pass.positionStart, time: pass.referenceStart, pass, jump: true};
    const place = first ? find(from ?? pass.positionStart, inclusive) : find(pass.positionStart, true);
    if (place && place.position < pass.positionEnd - SAME_PLACE) return {...place, time: passTimeAt(pass, place.position), pass};
    if (!first) return undefined;
    first = false;
  }
  return undefined;
}

/** A line of a grid as playback reaches it, with the bar and beat it is. */
export interface GridLine extends PlaceAhead {
  /** Quarter notes from the downbeat of bar 1. */
  readonly quarter: number;
  /** The bar it lies in, from 1. */
  readonly bar: number;
  /** The beat of that bar it lies in, from 1. */
  readonly beat: number;
}

/** The clock time that a change is read for: when it acted, as it says, and `late` seconds ago at the most. */
export const changedAt = (now: number, at?: number, late = TRANSPORT_LATE_LIMIT) => Math.max(actsAt(now, at), now - late);

/** The first line of `grid` at a position of `map` or after it — only after it, with `inclusive` false. */
export function lineAt(map: TempoMap, grid: string, position: number, inclusive = true): Omit<GridLine, keyof PlaceAhead> & {readonly position: number} {
  const line = map.nextLine(position, grid, inclusive), {bar, beat} = map.barsBeatsTicksAt(line);
  return {position: line, quarter: map.quarterAt(line), bar, beat};
}

/** The tempo map of a source: its own, or its one tempo from position 0. */
export const tempoMapOf = (source: Pick<MusicalTimeSource, 'tempo' | 'map'>): TempoMap => source.map?.() ?? new TempoMap(source.tempo());

/** How far from its time a place is still the same beat to the ear, where the next one comes `step` seconds later: nearer to it than to the next, a tenth of a second at most. */
export const momentOf = (step = Infinity) => Math.min(TRANSPORT_LATE_LIMIT, Math.max(ONE_SOUND, step / 2));

/** How far from its time a position can be and still be in the same pass: half of one, where `next` is the next pass of a loop. What lies before the loop comes on the way into it, and never again. */
export const halfPass = (next: TransportPass | undefined, position: number) => next && position > next.positionStart - SAME_PLACE ? (next.referenceEnd - next.referenceStart) / 2 : Infinity;

/** How far a reader has read, and in which lap: the passes of a loop counted from where it began, whatever changed since. */
interface Read<Item> { readonly item: Item; readonly lap: number }

/** Something given out: also when playback comes to its place at the rate now, and how far from the time it was for that place still is the same beat to the ear. */
interface Given<Item> extends Read<Item> { readonly due: number; readonly moment: number }

/** Whether something given out can still be the same beat as a place that comes now, or comes late. */
const recent = ({item, due}: Given<PlaceAhead>, now: number) => Math.max(item.time, due) > now - 2 * TRANSPORT_LATE_LIMIT;

/**
 * What a reader has given out, so that it goes on after it and gives nothing
 * twice: `last` is how far it has read on the timeline now. What it gave out on
 * the timelines before, ahead of its time or a moment ago, stays given, and
 * `known` finds it where this one reaches it, in the same lap.
 */
export class GivenOut<Item extends PlaceAhead> {
  /** On the timeline now: where reading began or what came last, and then what is ahead. And so on those before it, up to where each was left for another that began further on. */
  #read: Read<Item>[] = [];
  #left: Read<Item>[] = [];
  /** Given out on the timeline now, and on those before it in the order playback comes to it. */
  #given: Given<Item>[] = [];
  #before: Given<Item>[] = [];
  /** How many of those before were found again, or were to come before one that was. */
  #found = 0;
  /** The lap that a pass of the timeline now is, counted as the source counts them. */
  #laps = 0;
  /** The clock time from which the timeline now is the one, the time it begins at if that was a start still to come, and its rate. */
  #turned = Number.NEGATIVE_INFINITY;
  #begins = Number.NEGATIVE_INFINITY;
  #rate = 1;
  /** The position playback stands at, once it stopped. */
  #stands?: number;

  /** How far it has read. */
  get last(): Item | undefined { return this.#read[this.#read.length - 1]?.item; }
  /** Whether playback stopped since it was read. */
  get stopped(): boolean { return this.#stands !== undefined; }

  /** What came last at clock time `now`, or where reading began. */
  come(now: number): Item | undefined { return this.#come(now).pop()?.item; }
  #come(now: number, read = this.#read): Read<Item>[] { return read.filter(({item}, index) => !index || item.time <= now + SAME_MOMENT); }

  /** The pass that reaches how far it has read, while playback goes on there after a change at clock time `at`: at the same time as before, and by the same way. */
  held(source: TransportTime, now: number, at = now): TransportPass | undefined {
    const last = this.last, come = this.come(now);
    // A loop half as long comes to its end at the same time, past other places.
    return last && (come === last || samePass(source, now, at, come!)) ? samePass(source, now, at, last) : undefined;
  }

  /** How far it has read lies where it did, in what is `pass` on the timeline now, and so does what it read in that pass before. */
  hold(pass: TransportPass): Item {
    const {lap} = this.#read[this.#read.length - 1]!;
    this.#laps = lap - pass.iteration;
    this.#read = this.#read.map(read => read.lap === lap ? {lap, item: {...read.item, pass}} : read);
    return this.last!;
  }

  /** At clock time `now` it has read up to `item`, which is where it began, or was given out before. */
  read(item: Item, now: number): void {
    this.#read.push({item, lap: this.#laps + item.pass.iteration});
    // A change may be for a time a moment ago.
    while (this.#read.length > 1 && this.#read[1]!.item.time <= now - TRANSPORT_LATE_LIMIT) this.#read.shift();
  }

  /** At clock time `now` it gives `item` out, which stays given as long as it comes no further than `moment` seconds from its time. */
  give(item: Item, now: number, moment: number): void {
    this.#given = [...this.#given.filter(given => recent(given, now)), {item, lap: this.#laps + item.pass.iteration, due: item.time, moment}];
    this.read(item, now);
  }

  /**
   * From clock time `at` on, which is `now` or a moment before it or after it,
   * playback is on another timeline and goes on from `here`. Returns what came
   * last by then, at the time it would have there: whatever changed, it is as
   * far from the place of the change in position as it was.
   */
  turn(now: number, at: number, here: PlaceAhead & {readonly next: TransportPass | undefined}): Item | undefined {
    const present = here.pass, armed = present.referenceStart > at + SAME_MOMENT, start = armed ? present.referenceStart : at, {stopped} = this, from = stopped ? 0 : Math.max(at, this.#begins);
    const there = (time: number, rate: number) => start + (time - from) * rate / present.rate;
    // The timeline now may have been for a time still to come: until then the one before it holds.
    const early = this.#turned > at + SAME_MOMENT && this.#left.length > 0, read = early ? this.#left : [...this.#turned > now ? this.#left : [], ...this.#read];
    const come = this.#come(at, early ? read : this.#read).pop(), last = come && {...come.item, pass: present, time: stopped ? start : there(come.item.time, come.item.pass.rate)};
    // Put somewhere else it is in another lap, as past a loop's jump.
    const apart = last !== undefined && Math.abs(passTimeAt(present, last.position) - last.time) > Math.min(TRANSPORT_LATE_LIMIT, halfPass(here.next, here.position));
    this.#before = [...this.#before, ...this.#given].filter(given => stopped || recent(given, Math.min(now, at)))
      .map(given => ({...given, due: there(given.due, this.#rate)})).sort((a, b) => a.lap - b.lap || a.due - b.due);
    this.#laps = (come ? come.lap + (apart ? 1 : 0) : 0) - present.iteration;
    this.#left = at > now + SAME_MOMENT ? read.filter(({item}) => item.time <= at + SAME_MOMENT) : [];
    this.#given = []; this.#read = []; this.#found = 0;
    this.#turned = at; this.#begins = armed ? start : Number.NEGATIVE_INFINITY; this.#rate = present.rate; this.#stands = undefined;
    return last;
  }

  /**
   * Whether what playback comes to at a place was given out on a timeline
   * before: for that very moment, where `exact` allows it, or, where `same`
   * says it is that, in the same lap and no further than `within` from it, as
   * long as it is the same beat to the ear. It is found once, and nothing that
   * was to come before it after it.
   */
  known({time, pass}: Pick<PlaceAhead, 'time' | 'pass'>, same: (item: Item) => boolean, within: number, exact = same): boolean {
    // What the change itself put behind playback comes now, and not again if it was on its way, however far.
    const behind = time < this.#turned - SAME_MOMENT, comes = behind ? this.#turned : time, lap = this.#laps + pass.iteration;
    let found = -1, nearest = Infinity, moment = 0;
    for (let index = this.#before.length - 1; index >= 0; index--) {
      const given = this.#before[index]!, {item, due} = given, from = Math.min(Math.abs(due - comes), Math.abs(item.time - comes));
      // What came before something that is the same beat still belongs to it: the notes of a strum come again together, or not at all.
      if (given.lap === lap) moment = Math.max(moment, given.moment);
      const most = behind && item.time > this.#turned + SAME_MOMENT ? Infinity : Math.min(item.jump ? given.moment : moment, within);
      const away = Math.abs(item.time - time) < SAME_MOMENT && exact(item) ? 0 : given.lap === lap && index >= this.#found && from < most && same(item) ? from : Infinity;
      if (away < nearest) { nearest = away; found = index; }
    }
    if (found < 0) return false;
    this.#found = Math.max(this.#found, found + 1);
    // Whatever changed the way there, it is of this lap now.
    this.#before[found] = {...this.#before[found]!, lap};
    return true;
  }

  /** An item that was to be given out will not be. `short` makes of a mark that was read up to it one that was read up to its place, and leaves the others. */
  forget(item: Item, short: (read: Item) => Item): void {
    const other = (given: Given<Item>) => given.item !== item, back = ({item, lap}: Read<Item>) => ({item: short(item), lap});
    this.#given = this.#given.filter(other); this.#before = this.#before.filter(other);
    this.#read = this.#read.map(back); this.#left = this.#left.map(back);
  }

  /** What was given out for a time after `time` was taken back, and comes again. */
  back(time: number): void {
    const come = ({item}: Given<Item>) => item.time <= time + SAME_MOMENT;
    this.#read = this.#come(time); this.#given = this.#given.filter(come); this.#before = this.#before.filter(come);
  }

  /**
   * Playback stands at `position`, since clock time `now` or a moment before or after it. What was given out stays given,
   * also what lies a moment ahead, for as far as it lies from there, unless playback is put somewhere else since. `change`
   * is what made it stop, or was changed while it stands: another tempo has what lies ahead come again, wherever that
   * puts it, and another loop what lies past a jump. Returns what was given out right there, also for the moment ahead
   * that it was to stop at.
   */
  stop(now: number, position: number, change?: TransportChange | 'unknown'): Item | undefined {
    // Each pass of a loop comes to the same place: it stands in the one that is there about now, and not where another was or will be.
    const away = ({time}: Item) => Math.abs(time - now), {stopped} = this, near = (item: Item) => stopped || away(item) < Math.min(TRANSPORT_LATE_LIMIT + SAME_MOMENT, (item.pass.referenceEnd - item.pass.referenceStart) / 2);
    const there = this.#read.map(({item}) => item).filter(item => Math.abs(item.position - position) < SAME_PLACE && near(item)).reduce<Item | undefined>((found, item) => found && away(item) > away(found) + SAME_MOMENT ? found : item, undefined);
    // Counted from the lap it stands in, and from the time it stopped.
    const lap = this.#come(now).pop()?.lap ?? 0, rate = this.#rate, since = Math.max(now, this.#begins);
    const given = !stopped ? [...this.#before, ...this.#given].filter(given => recent(given, now)).map(given => ({...given, lap: given.lap - lap, due: given.due - since}))
      : Math.abs(position - this.#stands!) < SAME_PLACE ? this.#given : [];
    const stays = ({due, lap}: Given<Item>) => due <= SAME_MOMENT || change !== 'tempo' && (change !== 'loop' || lap <= 0);
    this.clear();
    if (there) this.#read.push({item: there, lap: 0});
    this.#given = given.filter(stays); this.#rate = rate; this.#stands = position;
    return there;
  }

  /** Forget all of it. */
  clear(): void {
    this.#read = []; this.#left = []; this.#given = []; this.#before = []; this.#found = this.#laps = 0; this.#stands = undefined;
    this.#turned = this.#begins = Number.NEGATIVE_INFINITY; this.#rate = 1;
  }
}

/** How far a reader has read: up to a line it gave out, or up to a place whose own line is still to come. With the quarter it is at, for another tempo moves that. */
interface ReadMark extends PlaceAhead { readonly line?: true; readonly quarter: number }

/** Options of a `GridReader`. */
export interface GridReaderOptions<Line> {
  /** Read the loop's jumps as well, each before the line it lands on. Default false. */
  readonly jumps?: boolean;
  /**
   * Whether a line given out for the very moment at which another loop now has playback reach a different one stands for that one:
   * one tick does for both, as it does by default, and a beat that says its number does not.
   */
  readonly stands?: (given: Partial<GridLine>, line: Line) => boolean;
}

/**
 * Reads the lines of a grid as playback reaches them, each once in every pass:
 * a timer's ticks, a metronome's clicks, the beats a Session sends. `next` says
 * which line to schedule, and `take` that it was given out. Tell it with
 * `changed` what moved the transport, as the time source says it. A line given
 * out is not given out again when a change of rate, tempo or loop puts it a
 * moment ahead, and one that playback had come to before the change, and no
 * clock had called for yet, still comes, at the time it had; playback paused on
 * a line, or a moment before one that was given out, and played again goes on
 * after it; a seek or a stop begins with whatever lies at the new place, and
 * another tempo, set while it stands, with what lies ahead. What sounds, and was
 * silenced by a pause, comes again: say so with `back`.
 */
export class GridReader<Line extends PlaceAhead = GridLine> {
  readonly #time: GridTime;
  readonly #now: () => number;
  readonly #grid: () => string;
  readonly #jumps: boolean;
  readonly #stands: (given: Partial<GridLine>, line: Line) => boolean;
  readonly #out = new GivenOut<ReadMark>();
  /** What moved the transport since it was read, `unknown` from a source that does not say, and the clock time at which it did. */
  #changed?: TransportChange | 'unknown';
  #at?: number;
  /** The clock time it was switched on. */
  #from = Number.NEGATIVE_INFINITY;
  /** The timeline and the tempo it was read at. */
  #timeline?: TransportTime;
  #map?: TempoMap;
  /** What playback came to on a timeline before this one, and nobody took yet. */
  #owed: {readonly line: Line; readonly mark: ReadMark}[] = [];

  /**
   * `now` reads the clock the times are on, and `grid` is asked at each line:
   * `beat`, `bar` or a note value such as `8n`.
   */
  constructor(time: GridTime, now: () => number, grid: () => string, {jumps = false, stands = () => true}: GridReaderOptions<Line> = {}) {
    this.#time = time; this.#now = now; this.#grid = grid; this.#jumps = jumps; this.#stands = stands;
  }

  /** Read from clock time `from` on, now by default and at most a tenth of a second ago, whatever was given out before. */
  start(from = this.#now()): void {
    this.#out.clear(); this.#owed = []; this.#timeline = this.#changed = undefined; this.#from = from;
    this.#at = from < this.#now() ? from : undefined;
  }

  /** Something moved the transport: what it was, and the time at which it did, as the time source says. */
  changed(change?: TransportChange, at?: number): void {
    if (change === 'seek' || change === 'stop' || change === 'end') this.start(this.#from);
    this.#changed = change ?? 'unknown';
    this.#at = at === undefined ? undefined : changedAt(this.#now(), at);
  }

  /** `line` was given out: what comes next is after it. */
  take(line: Line): void {
    if (line === this.#owed[0]?.line) this.#owed.shift(); else this.#give(line, tempoMapOf(this.#time));
  }
  #give(line: Line, map: TempoMap): ReadMark {
    const {position, pass, jump} = line, mark = this.#mark(line, map);
    this.#out.give(mark, this.#now(), momentOf(jump ? undefined : (map.nextLine(position, this.#grid(), false) - position) / pass.rate));
    return mark;
  }
  #mark(line: Line & {readonly quarter?: number}, map: TempoMap): ReadMark {
    return line.jump ? {...line, quarter: map.quarterAt(line.position)} : {...line, quarter: line.quarter!, line: true};
  }

  /** Leave out `line`, and what follows it up to clock time `time`. */
  skip({pass}: Line, time: number): void {
    const position = pass.positionStart + (time - pass.referenceStart) * pass.rate;
    this.#out.read({position, quarter: tempoMapOf(this.#time).quarterAt(position), time, pass}, this.#now());
  }

  /**
   * The lines given out for a time still to come are taken back, and come again wherever they lie now. Those before the
   * time of the change stay given, and the one right on it where that is another tempo; and so does, where playback goes
   * on at another tempo or rate or in another loop, one less than 0.02 s ahead: it is on its way, and would be heard for a
   * moment all the same. Returns the clock time after which they are taken back. Call it after `changed`.
   */
  back(): number {
    const tempo = this.#changed === 'tempo', from = Math.max(this.#now() + (tempo || this.#changed === 'rate' || this.#changed === 'loop' ? ON_ITS_WAY : 0), (this.#at ?? -Infinity) + (tempo ? 1 : -2) * SAME_MOMENT);
    this.#out.back(from);
    this.#owed = this.#owed.filter(({line}) => line.time <= from + SAME_MOMENT);
    return from;
  }

  /** What is owed from clock time `from` on was not given out: where playback comes to it yet, it comes then. */
  #disown(from = Number.NEGATIVE_INFINITY): void {
    this.#owed = this.#owed.filter(({line, mark}) => line.time < from - SAME_PLACE
      || this.#out.forget(mark, read => read.line && mark.line && Math.abs(read.quarter - mark.quarter) < 1e-6 ? {...read, line: undefined} : read));
  }

  /** Whether a line is more than a tenth of a second behind its time: then it is not given out, and `next` goes on from now. */
  late(line: Line): boolean { return this.#now() - line.time > TRANSPORT_LATE_LIMIT; }

  /**
   * What comes next and was not given out yet: undefined while the transport
   * does not play, and when no pass has a line.
   */
  next(): Line | undefined {
    const time = this.#time, now = this.#now(), out = this.#out;
    // A change is one at the time it is for, a moment ahead or ago, and the new timeline is read from there on.
    const change = this.#changed, at = Math.max(this.#at ?? now, now - TRANSPORT_LATE_LIMIT);
    // What is owed was not given out: that is still to come.
    if (!time.playing()) { this.#disown(); out.stop(at, time.position(), change); this.#timeline = undefined; return undefined; }
    const here = beginsAt(time, now, Math.max(at, this.#from), change !== undefined);
    if (!here) return undefined;
    const map = tempoMapOf(time);
    if (change || !out.held(time, now, at)) {
      // A change before this one was for a time ahead, which this one comes before.
      this.#disown(at);
      // What playback came to before it, and no clock has called for, it came to on the timeline before.
      if (change && this.#timeline && this.#map && !out.stopped && this.#from < at) {
        for (let line = this.#read(this.#timeline, this.#map, now, at, here); line; line = this.#read(this.#timeline, this.#map, now, at, here)) this.#owed.push({line, mark: this.#give(line, this.#map)});
      }
      this.#changed = this.#at = undefined;
      this.#turn(map, here, now, at);
    }
    const line = this.#read(time, map, now);
    this.#timeline = timelineOf(time, Math.min(now, out.come(now)?.time ?? now));
    while (this.#owed.length && this.late(this.#owed[0]!.line)) this.#owed.shift();
    return this.#owed[0]?.line ?? line;
  }

  /** What comes next on a timeline, before clock time `until`, and was not given out yet: with a loop's jump right then, where that is what put playback `there`. */
  #read(time: TransportTime, map: TempoMap, now: number, until = Infinity, there?: PlaceAhead): Line | undefined {
    const out = this.#out, grid = this.#grid(), here = beginsAt(time, now, Math.max(now, this.#from));
    const markAt = (pass: TransportPass): ReadMark => ({position: pass.positionStart, quarter: map.quarterAt(pass.positionStart), time: pass.referenceStart, pass});
    for (;;) {
      const last = out.last!, [first = here?.pass, then = here?.next] = passesFrom(time, now, last);
      if (!first) return undefined;
      const line = nextPlace(then ? [first, then] : [first], (place, inclusive) => lineAt(map, grid, place, inclusive), {from: last.position, inclusive: !last.line, jumps: this.#jumps}) as Line & Partial<GridLine> | undefined;
      if (!line) return undefined;
      // It has read up to where the pass of that line begins.
      if (!line.jump && line.pass !== first && line.pass.referenceStart < until) { out.read(markAt(line.pass), now); continue; }
      if (line.time > until + (line.jump && there && Math.abs(line.position - there.position) < SAME_PLACE ? SAME_MOMENT : -SAME_PLACE)) return undefined;
      const given = (mark: ReadMark) => line.jump ? mark.jump === true : mark.line === true;
      if (this.late(line)) {
        // It fell behind: go on from now.
        const [pass = here?.pass ?? first] = transportPasses(time, now, now - CATCH_UP);
        out.read(markAt(pass), now);
      } else if (out.known(line, mark => given(mark) && (line.jump === true || Math.abs(mark.quarter - line.quarter!) < 1e-6), halfPass(here?.next, line.position), mark => given(mark) && (line.jump === true || this.#stands(mark, line)))) {
        out.read(this.#mark(line, map), now);
      } else return line;
    }
  }

  /** At clock time `at` the transport was moved: go on from what it has read by then, where playback goes on from there, or from `here` on. */
  #turn(map: TempoMap, here: PlaceAhead & {readonly next: TransportPass | undefined}, now: number, at: number): void {
    const out = this.#out, {pass, next: second} = here, {stopped} = out, last = out.turn(now, at, here), before = this.#map ?? map;
    this.#map = map;
    if (last) {
      // Another tempo puts the same quarter somewhere else, and what it passes over by no more than a moment is late. Further on, playback is somewhere else.
      const position = map.secondsAtQuarter(last.quarter), passed = here.position - map.secondsAtQuarter(before.quarterAt(here.position));
      const goesOn = Math.abs(passTimeAt(pass, stopped ? position : last.position) - last.time) < (stopped ? SAME_MOMENT : SAME_TIMELINE) && passed < TRANSPORT_LATE_LIMIT * pass.rate;
      // Nothing is given out that lies behind the place a start begins at, or before the loop playback is in.
      const least = pass.referenceStart > at + SAME_MOMENT ? here.position : second && here.position > second.positionStart - SAME_PLACE ? second.positionStart : -Infinity;
      if (goesOn && position < here.position + SAME_PLACE) {
        out.read(position > least - SAME_PLACE ? {...last, position, time: passTimeAt(pass, position)} : {position: least, quarter: map.quarterAt(least), time: passTimeAt(pass, least), pass}, now);
        return;
      }
    }
    out.read({position: here.position, quarter: map.quarterAt(here.position), time: here.time, pass}, now);
  }
}

/**
 * Where playback next comes to another tempo or meter: a change of the map, or
 * the jump of a loop that has one, which goes back before it. With `after`, a
 * place found before, the one that follows it. Undefined while the transport
 * stands, and where the tempo stays as it is.
 */
export function nextTempoPlace(source: GridTime, now: number, after?: PlaceAhead): PlaceAhead | undefined {
  const {changes} = tempoMapOf(source);
  if (!changes.length) return undefined;
  const later = (position: number) => { const change = changes.find(({at}) => at > position + SAME_PLACE); return change && {position: change.at}; };
  const place = nextPlace(after ? passesFrom(source, now, after) : transportPasses(source, now), later, {from: after?.position, jumps: true});
  // A loop with no change in it stays at one tempo from its first jump on, and playback came to any before it already.
  return place?.jump && !((later(place.position)?.position ?? Infinity) < place.pass.positionEnd - SAME_PLACE) ? undefined : place;
}

/** How far ahead of its time a clock says that it calls; none, for one that says nothing. */
export const lookaheadOf = (clock: MessageClock): number => clock.lookahead ?? 0;

/**
 * Call back once the clock has reached `time`, and not before: a message clock
 * calls a little ahead, so that sound can be scheduled at the time, which is
 * too early for what acts at once. With `ahead` it may be called up to so many
 * seconds before, by a clock that calls that far ahead, after everything that
 * is for an earlier time. Called with the time, moved by as long as the clock
 * was held in between. Returns a cancel function.
 */
export function whenDue(clock: MessageClock, time: number, callback: (time: number) => void, ahead = 0): () => void {
  // How far ahead it calls: as it says, or as it is found to.
  let lead = lookaheadOf(clock), cancel = () => {};
  const wait = () => {
    const asked = time + Math.max(0, lead - ahead);
    cancel = clock.schedule(asked, at => {
      const now = clock.now();
      // Stepped by hand, it says now instead of the time that was asked for, and it is to be done now.
      if (now < time - ahead - 1e-6 && at >= asked) { lead = Math.max(lead + 0.001, asked - now); wait(); } else callback(time + Math.max(0, at - asked));
    });
  };
  wait();
  return () => cancel();
}

/**
 * Call back for the end of a sound that begins at clock time `start`: as early
 * as the clock calls for anything at `end`, but not before the sound is on its
 * way, for one that was given its end already cannot be taken back any more.
 * Called with the time of the end, moved by as long as the clock was held in
 * between: a tenth of a microsecond before it, so that a key is let go before
 * the next note strikes it at the same place, which two readings of the
 * transport can put a last digit apart. Returns a cancel function.
 */
export function whenOver(clock: MessageClock, start: number, end: number, callback: (time: number) => void): () => void {
  let cancel = clock.schedule(Math.max(start, end - SAME_PLACE), at => {
    if (clock.now() < start - ON_ITS_WAY - 1e-6) cancel = whenDue(clock, start, when => callback(at + when - start), ON_ITS_WAY);
    else callback(at);
  });
  return () => cancel();
}
