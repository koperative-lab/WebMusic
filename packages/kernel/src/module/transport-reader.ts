// Reading a transport ahead of time (DEC-077, DEC-143). Everything that follows
// one — a sequence, a timer on a note value, a metronome, what waits for the
// next bar — asks where the next place of its own is that playback reaches, and
// at which clock time, through every pass of a loop. The answer is found here
// and nowhere else, so that no reader keeps loop arithmetic of its own, and none
// takes a place that was reached in an earlier pass for one that is still ahead.

import type {MessageClock} from './message';
import type {MusicalTimeSource, TransportChange, TransportPass} from './musical-time';
import {TempoMap} from '../transport';

/** How far behind its time, in seconds, a place is still given out: a reader that fell further behind goes on from now, and plays no backlog. */
export const TRANSPORT_LATE_LIMIT = 0.1;
/** A reader that goes on from now still gives out what lay up to this many seconds back. */
export const CATCH_UP = 0.02;
/** Two positions this close, in seconds, are one place: the same place, reckoned in two ways, is never further apart. */
export const SAME_PLACE = 1e-7;
/** Two clock times this close, in seconds, are one moment: well under a sample at any rate a context runs at. */
export const SAME_MOMENT = 1e-5;
/** How far a time may drift, in seconds, while the timeline it was reckoned on is still the same one. */
export const SAME_TIMELINE = 1e-4;
/** A loop shorter than this, in clock seconds, is not followed: its passes would come faster than any clock calls. */
const SHORTEST_PASS = 0.001;
/** The same thing twice within this many seconds is heard as one, doubled. */
const ONE_SOUND = 0.05;

/** What a reader needs of a transport. A `MusicalTimeSource` has it. */
export type TransportTime = Pick<MusicalTimeSource, 'playing' | 'position' | 'timeAt' | 'passes'>;

/** The one pass of a source that lends none, which says the time of a position itself. */
interface OwnPass extends TransportPass { timeAt(position: number): number | undefined }

/** The clock time at which a pass reaches a position, reckoned on past either end of it. */
export function passTimeAt(pass: TransportPass, position: number): number {
  const into = position - pass.positionStart;
  // What lies where a pass begins comes when it begins, not a hair before: at a loop's jump that would be in the pass before.
  if (Math.abs(into) < SAME_PLACE) return pass.referenceStart;
  return (pass as Partial<OwnPass>).timeAt?.(position) ?? pass.referenceStart + into / pass.rate;
}

/**
 * The passes a transport plays from clock time `from` on, `now` by default:
 * those it lends, or, for a source that lends none, one without an end, reckoned
 * from its `position()` and `timeAt()`.
 */
export function transportPasses(source: TransportTime, now: number, from = now): Iterable<TransportPass> {
  if (source.passes) return source.passes(from);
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
 * one that is read from now on, also when reading begins further into it.
 */
export function beginsAt(source: TransportTime, now: number, from: number): (PlaceAhead & {readonly next: TransportPass | undefined}) | undefined {
  let pass: TransportPass | undefined, next: TransportPass | undefined;
  for (const item of transportPasses(source, now)) {
    if (pass && pass.referenceEnd > from) { next = item; break; }
    // It is not looked for through passes too short to follow.
    if (pass && item.referenceEnd - item.referenceStart < SHORTEST_PASS) break;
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
  for (const pass of transportPasses(source, now, Math.min(now, time))) {
    // What lies at the end of a pass is not reached in it.
    found ||= position < pass.positionEnd - SAME_PLACE && Math.abs(passTimeAt(pass, position) - time) < SAME_TIMELINE;
    if (found) yield pass;
    else if (pass.referenceEnd > time + SAME_TIMELINE) return;
  }
}

/**
 * The pass that reaches a place the transport was read at before, when it did
 * then: playback goes on from it. Undefined when something put playback on
 * another timeline since, or somewhere else on this one.
 */
function samePass(source: TransportTime, now: number, place: PlaceAhead): TransportPass | undefined {
  const [then] = passesFrom(source, now, place), {pass} = place;
  const moved = (a: number, b: number) => Math.abs(a - b) >= SAME_TIMELINE;
  // Another loop may end the pass where playback has already gone on, or let it go on where it has already jumped.
  if (!then || moved(then.referenceEnd, pass.referenceEnd) && Math.min(then.referenceEnd, pass.referenceEnd) < now) return undefined;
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
    if (!first && pass.referenceEnd - pass.referenceStart < SHORTEST_PASS - SAME_MOMENT) return undefined;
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

/** The first line of `grid` at a position of `map` or after it — only after it, with `inclusive` false. */
export function lineAt(map: TempoMap, grid: string, position: number, inclusive = true): Omit<GridLine, keyof PlaceAhead> & {readonly position: number} {
  const line = map.nextLine(position, grid, inclusive), {bar, beat} = map.barsBeatsTicksAt(line);
  return {position: line, quarter: map.quarterAt(line), bar, beat};
}

/** The tempo map of a source: its own, or its one tempo from position 0. */
export const tempoMapOf = (source: Pick<MusicalTimeSource, 'tempo' | 'map'>): TempoMap => source.map?.() ?? new TempoMap(source.tempo());

/** Something given out: when playback comes to its place at the rate now, and how far from the time it was for that place still is the same beat to the ear. */
interface Given<Item> { readonly item: Item; readonly due: number; readonly moment: number }

/** How far from its time a place is still the same beat to the ear, where the next one comes `step` seconds later: nearer to it than to the next, a tenth of a second at most. */
export const momentOf = (step = Infinity) => Math.min(TRANSPORT_LATE_LIMIT, Math.max(ONE_SOUND, step / 2));

/** Whether something given out can still be the same beat as a place that comes now, or comes late. */
const recent = ({item, due}: Given<PlaceAhead>, now: number) => Math.max(item.time, due) > now - 2 * TRANSPORT_LATE_LIMIT;

/** How far from its time a position can be and still be in the same pass: half of one, where `next` is the next pass of a loop. What lies before the loop comes on the way into it, and never again. */
export const halfPass = (next: TransportPass | undefined, position: number) => next && position > next.positionStart - SAME_PLACE ? (next.referenceEnd - next.referenceStart) / 2 : Infinity;

/**
 * What a reader has given out, so that it goes on after it and gives nothing
 * twice: `last` is how far it has read on the timeline now. What it gave out on
 * the timelines before, ahead of its time or a moment ago, stays given, and
 * `known` finds it where this one reaches it.
 */
export class GivenOut<Item extends PlaceAhead> {
  /** On the timeline now: where reading began or what came last, and then what is ahead. */
  #read: Item[] = [];
  /** Given out on the timeline now, and on those before it in the order playback comes to it. */
  #given: Given<Item>[] = [];
  #before: Given<Item>[] = [];
  /** How many of those before were found again, or were to come before one that was. */
  #found = 0;
  /** The clock time it turned to the timeline now, the one that began or begins, and its rate. */
  #turned = Number.NEGATIVE_INFINITY;
  #from = Number.NEGATIVE_INFINITY;
  #rate = 1;
  #stopped = false;

  /** How far it has read. */
  get last(): Item | undefined { return this.#read[this.#read.length - 1]; }
  /** Whether playback stopped since it was read. */
  get stopped(): boolean { return this.#stopped; }

  /** What came last at clock time `now`, or where reading began. */
  come(now: number): Item | undefined { return this.#come(now).pop(); }
  #come(now: number): Item[] { return this.#read.filter((item, index) => !index || item.time <= now + SAME_MOMENT); }

  /** The pass that reaches how far it has read, while playback goes on there: at the same time as before, and by the same way. */
  held(source: TransportTime, now: number): TransportPass | undefined {
    const last = this.last, come = this.come(now);
    // A loop half as long comes to its end at the same time, past other places.
    return last && (come === last || samePass(source, now, come!)) ? samePass(source, now, last) : undefined;
  }

  /** How far it has read lies where it did, in what is `pass` on the timeline now. */
  hold(pass: TransportPass): Item { const last = {...this.#read.pop()!, pass}; this.#read.push(last); return last; }

  /** At clock time `now` it has read up to `item`, which is where it began, or was given out before. */
  read(item: Item, now: number): void {
    this.#read.push(item);
    while (this.#read.length > 1 && this.#read[1]!.time <= now + SAME_MOMENT) this.#read.shift();
  }

  /** At clock time `now` it gives `item` out, which stays given as long as it comes no further than `moment` seconds from its time. */
  give(item: Item, now: number, moment: number): void {
    this.#given = [...this.#given.filter(given => recent(given, now)), {item, due: item.time, moment}];
    this.read(item, now);
  }

  /**
   * At clock time `now` playback goes on from `present`, on another timeline.
   * Returns what came last, at the time it would have there: whatever changed,
   * it is as far from here in position as it was.
   */
  turn(now: number, present: TransportPass): Item | undefined {
    const from = Math.max(now, this.#from), start = present.referenceStart > now + SAME_MOMENT ? present.referenceStart : now, stopped = this.#stopped, come = this.come(now);
    const there = (time: number, rate: number) => start + (stopped ? 0 : (time - from) * rate / present.rate);
    // A jump that has come is over, and the next one is another. One that comes this very moment is the same at no other time.
    const still = (given: Given<Item>) => stopped || (given.item.jump ? given.due > now - SAME_MOMENT : recent(given, now));
    const moved = ({item, due, moment}: Given<Item>) => ({item, due: there(due, this.#rate), moment: item.jump && due <= now + SAME_MOMENT ? 0 : moment});
    this.#before = [...this.#before, ...this.#given].filter(still).map(moved).sort((a, b) => a.due - b.due);
    this.#given = []; this.#read = []; this.#found = 0;
    this.#turned = now; this.#from = start; this.#rate = present.rate; this.#stopped = false;
    return come && {...come, pass: present, time: there(come.time, come.pass.rate)};
  }

  /**
   * Whether what comes at clock time `time` was given out on a timeline before:
   * for that very moment, where `exact` allows it, or, where `same` says it is
   * that, no further than `within` from it, as long as it is the same beat to
   * the ear. It is found once, and nothing that was to come before it after it.
   */
  known(time: number, same: (item: Item) => boolean, within: number, exact = same): boolean {
    // What the change itself put behind playback comes now, and not again if it was on its way, however far.
    const behind = time < this.#turned - SAME_MOMENT, comes = behind ? this.#turned : time;
    let found = -1, nearest = Infinity, moment = 0;
    for (let index = this.#before.length - 1; index >= 0; index--) {
      const {item, due, moment: own} = this.#before[index]!, from = (at: number) => Math.min(Math.abs(due - at), Math.abs(item.time - at));
      // What came before something that is the same beat still belongs to it: the notes of a strum come again together, or not at all.
      moment = Math.max(moment, own);
      const most = behind && item.time > this.#turned + SAME_MOMENT ? Infinity : Math.min(item.jump ? own : moment, within);
      const away = from(time) < SAME_MOMENT && exact(item) ? 0 : index >= this.#found && from(comes) < most && same(item) ? from(comes) : Infinity;
      if (away < nearest) { nearest = away; found = index; }
    }
    this.#found = Math.max(this.#found, found + 1);
    return found >= 0;
  }

  /** What was given out for a time after `now` was taken back, and comes again. */
  back(now: number): void {
    const come = ({item}: Given<Item>) => item.time <= now + SAME_MOMENT;
    this.#read = this.#come(now); this.#given = this.#given.filter(come); this.#before = this.#before.filter(come);
  }

  /** Playback stands at `position` since clock time `now`. Returns what was given out right there: what lies after it is still to come. */
  stop(now: number, position: number): Item | undefined {
    const there = this.#come(now).filter(item => Math.abs(item.position - position) < SAME_PLACE).pop();
    this.clear();
    if (there) { this.#read.push(there); this.#given.push({item: there, due: now, moment: 0}); }
    this.#stopped = true;
    return there;
  }

  /** Forget all of it. */
  clear(): void { this.#read = []; this.#given = []; this.#before = []; this.#found = 0; this.#stopped = false; this.#turned = this.#from = Number.NEGATIVE_INFINITY; this.#rate = 1; }
}

/** How far a reader has read: up to a line it gave out, or up to a place whose own line is still to come. With the quarter it is at, for another tempo moves that. */
interface ReadMark extends PlaceAhead { readonly line?: true; readonly quarter: number }

/**
 * Reads the lines of a grid as playback reaches them, each once in every pass:
 * a timer's ticks, a metronome's clicks, the beats a Session sends. `next` says
 * which line to schedule, and `take` that it was given out. Tell it with
 * `changed` what moved the transport, as the time source says it. A line given
 * out is not given out again when a change of rate, tempo or loop puts it a
 * moment ahead; playback paused on a line and played again goes on after it; a
 * seek or a stop begins with whatever lies at the new place.
 */
export class GridReader<Line extends PlaceAhead = GridLine> {
  readonly #time: MusicalTimeSource;
  readonly #now: () => number;
  readonly #grid: () => string;
  readonly #jumps: boolean;
  readonly #out = new GivenOut<ReadMark>();
  /** Whether something moved the transport since it was read. */
  #changed = false;
  /** The clock time it was switched on. */
  #from = Number.NEGATIVE_INFINITY;
  /** The tempo it was read at. */
  #map?: TempoMap;

  /**
   * `now` reads the clock the times are on, and `grid` is asked at each line:
   * `beat`, `bar` or a note value such as `8n`. With `jumps`, the loop's jumps
   * are read as well, each before the line it lands on.
   */
  constructor(time: MusicalTimeSource, now: () => number, grid: () => string, jumps = false) {
    this.#time = time; this.#now = now; this.#grid = grid; this.#jumps = jumps;
  }

  /** Read from clock time `from` on, now by default, whatever was given out before. */
  start(from = this.#now()): void { this.#out.clear(); this.#from = from; }

  /** Something moved the transport: what it was, as the time source says. */
  changed(change?: TransportChange): void {
    this.#changed = true;
    if (change === 'seek' || change === 'stop' || change === 'end') this.start(Number.NEGATIVE_INFINITY);
  }

  /** `line` was given out: what comes next is after it. */
  take(line: Line): void {
    const map = tempoMapOf(this.#time), {position, pass, jump} = line;
    this.#out.give(this.#mark(line, map), this.#now(), momentOf(jump ? undefined : (map.nextLine(position, this.#grid(), false) - position) / pass.rate));
  }
  #mark(line: Line & {readonly quarter?: number}, map: TempoMap): ReadMark {
    return line.jump ? {...line, quarter: map.quarterAt(line.position)} : {...line, quarter: line.quarter!, line: true};
  }

  /** Leave out `line`, and what follows it up to clock time `time`. */
  skip({pass}: Line, time: number): void {
    this.#out.add({position: pass.positionStart + (time - pass.referenceStart) * pass.rate, time, pass}, this.#now());
  }

  /** The lines given out for a time still to come were taken back: they come again, wherever they lie now. */
  back(): void { this.#out.back(this.#now()); }

  /** Whether a line is more than a tenth of a second behind its time: then it is not given out, and `next` goes on from now. */
  late(line: Line): boolean { return this.#now() - line.time > TRANSPORT_LATE_LIMIT; }

  /**
   * What comes next and was not given out yet: undefined while the transport
   * does not play, and when no pass has a line.
   */
  next(): Line | undefined {
    const time = this.#time, now = this.#now(), out = this.#out;
    // Playback stopped before what was given out ahead: that is still to come.
    if (!time.playing()) { out.stop(now, time.position()); return undefined; }
    const here = beginsAt(time, now, Math.max(now, this.#from));
    if (!here) return undefined;
    const {pass: present, next: second} = here, map = tempoMapOf(time), grid = this.#grid();
    const markAt = (pass: TransportPass, position = pass.positionStart, at = pass.referenceStart): ReadMark => ({position, quarter: map.quarterAt(position), time: at, pass});
    if (this.#changed || !out.held(time, now)) { this.#changed = false; this.#turn(map, markAt(present, here.position, here.time), second, now); }
    for (;;) {
      const last = out.last!, [first = present, then = second] = passesFrom(time, now, last);
      const line = nextPlace(then ? [first, then] : [first], (place, inclusive) => lineAt(map, grid, place, inclusive), {from: last.position, inclusive: !last.line, jumps: this.#jumps}) as Line & Partial<GridLine> | undefined;
      if (!line) return undefined;
      // It has read up to where the pass of that line begins.
      if (!line.jump && line.pass !== first) { out.read(markAt(line.pass), now); continue; }
      const given = (mark: ReadMark) => line.jump ? mark.jump === true : mark.line === true;
      if (this.late(line)) {
        // It fell behind: go on from now.
        const [pass = present] = transportPasses(time, now, now - CATCH_UP);
        out.read(markAt(pass), now);
      } else if (out.known(line.time, mark => given(mark) && (line.jump === true || Math.abs(mark.quarter - line.quarter!) < 1e-6), halfPass(second, line.position), given)) {
        out.read(this.#mark(line, map), now);
      } else return line;
    }
  }

  /** Go on from what it has read, where playback goes on from there, or from `here` on. */
  #turn(map: TempoMap, here: ReadMark, second: TransportPass | undefined, now: number): void {
    const out = this.#out, {pass} = here, {stopped} = out, last = out.turn(now, pass), before = this.#map ?? map;
    this.#map = map;
    if (last) {
      // Another tempo puts the same quarter somewhere else, and what it passes over by no more than a moment is late. Further on, playback is somewhere else.
      const position = map.secondsAtQuarter(last.quarter), passed = here.position - map.secondsAtQuarter(before.quarterAt(here.position));
      const goesOn = Math.abs(passTimeAt(pass, stopped ? position : last.position) - last.time) < (stopped ? SAME_MOMENT : SAME_TIMELINE) && passed < TRANSPORT_LATE_LIMIT * pass.rate;
      // Nothing is given out that lies behind the place a start begins at, or before the loop playback is in.
      const least = here.time > now + SAME_MOMENT || second && here.position > second.positionStart - SAME_PLACE && position < second.positionStart ? here.position : -Infinity;
      if (goesOn && position < here.position + SAME_PLACE && position > least - SAME_PLACE) { out.read({...last, position, time: passTimeAt(pass, position)}, now); return; }
    }
    out.read(here, now);
  }
}

/**
 * Call back once the clock has reached `time`, and not before: a message clock
 * calls a little ahead, so that sound can be scheduled at the time, and a
 * command to the transport must wait for it. Called with that time, moved by
 * as long as the clock was held in between. Returns a cancel function.
 */
export function whenDue(clock: MessageClock, time: number, callback: (time: number) => void): () => void {
  // How far ahead it calls: as it says, or as it is found to.
  let lead = (clock as {readonly lookahead?: number}).lookahead ?? 0, cancel = () => {};
  const wait = () => {
    const asked = time + lead;
    cancel = clock.schedule(asked, at => {
      const early = time - clock.now();
      // Stepped by hand, it says now instead of the time that was asked for, and it is to be done now.
      if (early > 1e-6 && at >= asked) { lead += Math.max(early, 0.001); wait(); } else callback(time + Math.max(0, at - asked));
    });
  };
  wait();
  return () => cancel();
}
