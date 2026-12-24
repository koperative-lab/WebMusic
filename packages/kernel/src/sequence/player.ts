// SequencePlayer (DEC-095): plays a sequence against a borrowed transport.
// It reads positions from a time source (a Session's musical time), asks a
// borrowed clock to call it shortly before each event is due, and hands the
// events to sinks with their exact time. It makes no sound and owns no clock.
//
// It reads one pass of the transport's loop after another. What lies at the
// loop's end or beyond it is not reached in a pass; the jump releases what the
// sinks hold, at its own time, and the next pass begins with what lies at the
// loop's start. The passes come from the time source, and the arithmetic from
// `../module/transport-reader`, as for everything that follows a transport.
//
// Ownership: the player owns its subscription to the time source, the one
// clock event it has pending and nothing else. Sinks, the clock, the time
// source and the sequence are borrowed.

import {NoteOutputPort, type NoteEvent} from '../module/note-port';
import {message, floatAtom, parseMessage, type Message} from '../module/message';
import type {TransportChange, TransportPass} from '../module/musical-time';
import {CATCH_UP, GivenOut, SAME_PLACE, SAME_TIMELINE, TRANSPORT_LATE_LIMIT, beginsAt, halfPass, momentOf, nextPlace, passTimeAt, passesFrom, type PlaceAhead} from '../module/transport-reader';
import {TICKS_PER_QUARTER, loopIterationAt, type MusicalTempo, type TempoMap} from '../transport';
import {eventIndexAt, sequenceEnd, sequenceNote, sequenceSeconds, type Sequence, type SequenceEvent, type SequenceTrack} from './data';

/** What the player reads time from. A Kernel `MusicalTimeSource` is one. */
export interface SequenceTimeSource {
  tempo(): MusicalTempo;
  /** The Session's tempo map (DEC-143): a sequence in ticks follows its changes. */
  map?(): TempoMap;
  playing(): boolean;
  /** Transport position in seconds. */
  position(): number;
  /** Clock time at which the pass now playing reaches `position`; undefined while it is not playing. */
  timeAt(position: number): number | undefined;
  /** The passes the transport plays from clock time `from` on. A transport that never loops leaves it out. */
  passes?(from: number): Iterable<TransportPass>;
  /** Called after play, pause, stop, seek, a change of rate, tempo or loop, with what it was; without `passes`, also at each jump of a loop. */
  subscribe(listener: (change?: TransportChange) => void): () => void;
}

/** What the player schedules on. A Kernel `MessageClock` is one. */
export interface SequenceClock {
  now(): number;
  schedule(time: number, callback: (time: number) => void): () => void;
}

/** One event a `SequencePlayer` hands a sink: the track, the event, and its start and length on the clock. */
export interface SequencePlayedEvent {
  readonly track: SequenceTrack;
  readonly event: SequenceEvent;
  /** Clock time the event starts at: slightly ahead of `clock.now()`, or just behind it when the event is late. */
  readonly time: number;
  /** The event's duration in clock seconds, at the transport's current tempo and rate. A loop's jump may come first: `invalidate` ends it there. */
  readonly duration?: number;
  /** How many times the sequence had looped before this event; 0 on the first pass. */
  readonly pass: number;
}

/** Where a `SequencePlayer` sends the events of a track kind, and what it releases when the timeline breaks. */
export interface SequenceSink {
  event(played: SequencePlayedEvent): void;
  /**
   * The timeline broke at clock time `time` (pause, seek, loop jump, change of
   * tempo or rate, stop): release what is sounding and drop what was
   * scheduled. A jump is told a little ahead, as events are, with its own
   * time, before the events of the pass it begins. A sink without it cannot
   * take back what it was given: when the rate or the tempo changes in the
   * moment before an event starts, or puts it a moment ahead once more, it is
   * not given that event again.
   */
  invalidate?(time: number): void;
}

/**
 * Options of `SequencePlayer`: the sequence it reads, its time source and clock,
 * the sinks by track kind, and how far ahead it schedules.
 */
export interface SequencePlayerOptions {
  /** The sequence to play now; read again whenever the player schedules. */
  read(): Sequence;
  time: SequenceTimeSource;
  clock: SequenceClock;
  /** Sinks by track kind. `'*'` receives the kinds that have no sink of their own. */
  sinks: Readonly<Record<string, SequenceSink>>;
  /** Repeat from the start when the sequence ends. Default false. Switched off later, it ends with the repetition that plays then. */
  loop?: boolean;
  /** Transport position, in seconds, at which the sequence begins. Default 0. */
  offset?: number;
  /**
   * Called when a sequence that does not loop reaches its end, with the clock
   * time: once, and again in each pass of the transport's loop that reaches it.
   */
  onEnd?(time: number): void;
  /** Receives a sink's or callback's failure; playback continues. */
  onError?(error: unknown): void;
  /**
   * When a start, a seek or a loop puts playback at a place, events that
   * started up to this many seconds before it still play, at once. Default 0.02.
   */
  catchUp?: number;
}

/** Events of the sequence that start together: which turn of its own loop they are in, from 0, and their time in it. */
interface Group { readonly own: number; readonly units: number }

/** A sequence laid out on the transport, at its tempo now. It plays a number of `turns`: one, or without end while it loops. */
interface Layout {
  readonly sequence: Sequence;
  /** Whether it begins again at its end, and the time of that end in its own unit. */
  readonly looping: boolean;
  readonly end: number;
  /** Seconds in one of its units, and the tempo map whose changes its ticks follow. */
  readonly scale: number;
  readonly map: TempoMap | undefined;
  /** The transport position of a group, and the units of the sequence played up to a position. */
  at(group: Group): number;
  units(position: number): number;
  /** The turn a transport position lies in, and the position where the last of its turns ends. */
  turn(position: number): number;
  over(turns: number): number;
  /** The first group at a transport position or after it. */
  from(position: number, turns: number): (Group & {readonly position: number}) | undefined;
  /** The first group after another, which was at `position`. */
  after(group: Group, position: number, turns: number): (Group & {readonly position: number}) | undefined;
}

/** How the sequence plays on in this pass of the transport. */
interface Course {
  /**
   * How many turns of its own loop it plays: all of them while it loops, else
   * the first, or up to the one it was in when its loop was switched off.
   */
  readonly turns: number;
  /** The transport position where the last of them ends. */
  readonly over: number;
  /** Whether that end was told. */
  readonly ended: boolean;
}

/**
 * How far the player has read: up to a group it handed out, up to the end it
 * told, or up to a place — a loop's jump, or where it began — whose own events
 * are still to come. With the units of the sequence up to there, for another
 * tempo moves that, and what its time was reckoned on.
 */
interface Mark extends PlaceAhead, Course {
  readonly group?: Group;
  readonly units: number;
  readonly end?: true;
  readonly scale: number;
  readonly map: TempoMap | undefined;
}

/** Where reading begins, and the pass after that one. */
type Beginning = NonNullable<ReturnType<typeof beginsAt>>;

/** What makes the player look again: a change of the transport, `unknown` from a source that does not say, a start, an edit of the sequence, or a clock that fell behind. */
type Cause = TransportChange | 'unknown' | 'start' | 'edit' | 'late';

const near = (a: number, b: number) => Math.abs(a - b) < SAME_PLACE;

/** Plays a sequence against a borrowed transport (DEC-095): it reads positions from a time source, asks a borrowed clock to call it shortly before each event is due, and hands the events to sinks with their exact time. It makes no sound and owns no clock. */
export class SequencePlayer {
  readonly #options: SequencePlayerOptions;
  readonly #catchUp: number;
  /** How far behind the clock an event still plays; a player that fell further behind rejoins the transport. */
  readonly #late: number;
  #loop: boolean;
  #offset: number;
  #running = false;
  /** The clock time it plays from. */
  #from = Number.NEGATIVE_INFINITY;
  #disposed = false;
  #cancel: (() => void) | undefined;
  #release: (() => void) | undefined;
  /** What was handed out, and stays so where the timeline breaks and playback goes on: a sink that cannot take it back has it. */
  readonly #out = new GivenOut<Mark>();
  /** The last group that was played, through every break of the timeline. */
  #last: Mark | undefined;
  /** Whether sinks may hold work from a timeline that is still current. */
  #live = false;
  /** The clock time of the last jump the sinks were told of: until it comes, they still sound what came before it. */
  #jumped = Number.NEGATIVE_INFINITY;
  /** Where the transport stands, until something is handed out again, and how the sequence plays on from there. */
  #rest: Course & {readonly position: number} | undefined;

  constructor(options: SequencePlayerOptions) {
    if (typeof options?.read !== 'function') throw new TypeError('A sequence player needs read().');
    if (!options.time || !options.clock || !options.sinks) throw new TypeError('A sequence player needs a time source, a clock and sinks.');
    const offset = options.offset ?? 0, catchUp = options.catchUp ?? CATCH_UP;
    if (!Number.isFinite(offset)) throw new RangeError('offset must be finite.');
    if (!(catchUp >= 0) || !Number.isFinite(catchUp)) throw new RangeError('catchUp must be a finite number that is not negative.');
    this.#options = options;
    this.#loop = options.loop ?? false;
    this.#offset = offset;
    this.#catchUp = catchUp;
    this.#late = Math.max(TRANSPORT_LATE_LIMIT, catchUp);
  }

  /** True between `start()` and `stop()`. */
  get running(): boolean { return this.#running; }
  /** True once `dispose()` has run. */
  get disposed(): boolean { return this.#disposed; }
  /** Whether it plays the sequence again from its start when it reaches its length. Switched off while a repetition plays, that one is the last. */
  get loop(): boolean { return this.#loop; }
  set loop(value: boolean) { this.#alive(); if (this.#loop === value) return; this.#loop = value; if (this.#running) this.#schedule('edit'); }
  /** The transport position, in seconds, at which the sequence begins. */
  get offset(): number { return this.#offset; }
  set offset(value: number) {
    this.#alive();
    if (!Number.isFinite(value)) throw new RangeError('offset must be finite.');
    if (this.#offset === value) return;
    this.#offset = value;
    this.#break(this.#options.clock.now());
    if (this.#running) this.#schedule('start');
  }

  /** Follow the transport: events play while it plays, from clock time `time` on, now by default. Starting twice changes nothing. */
  start(time?: number): void {
    this.#alive();
    if (this.#running) return;
    this.#running = true;
    this.#from = time ?? Number.NEGATIVE_INFINITY;
    this.#rest = undefined;
    this.#release = this.#options.time.subscribe(change => { if (this.#running) this.#schedule(change ?? 'unknown'); });
    this.#schedule('start');
  }

  /** Stop following the transport and release what the sinks hold, at clock time `time`, now by default: a message asks for it a moment ahead. */
  stop(time?: number): void {
    if (!this.#running) return;
    this.#running = false;
    this.#release?.(); this.#release = undefined;
    this.#cancel?.(); this.#cancel = undefined;
    const now = this.#options.clock.now();
    this.#break(time === undefined ? now : Math.max(now, time));
  }

  /** The sequence changed: schedule again from what `read()` returns now. Sounding events finish, and an event put where playback has been does not play. */
  refresh(): void {
    this.#alive();
    if (this.#running) this.#schedule('edit');
  }

  /** Stop and refuse further use. Repeatable. */
  dispose(): void {
    if (this.#disposed) return;
    this.stop();
    this.#disposed = true;
  }

  #alive(): void { if (this.#disposed) throw new Error('SequencePlayer is disposed.'); }

  #guard(work: () => void): void {
    try { work(); } catch (error) { try { this.#options.onError?.(error); } catch { /* Reporting never stops playback. */ } }
  }

  /** The timeline broke at `now`: tell the sinks, and forget what was handed out, unless playback goes on from it at another tempo or rate, or in another loop. */
  #break(now: number, goesOn = false): void {
    const played = this.#out.come(now);
    if (played?.group) this.#last = played;
    if (!goesOn) this.#out.clear();
    if (this.#live || now < this.#jumped) this.#invalidate(now);
    this.#jumped = Number.NEGATIVE_INFINITY;
  }

  #invalidate(time: number): void {
    this.#live = false;
    for (const sink of new Set(Object.values(this.#options.sinks))) this.#guard(() => sink.invalidate?.(time));
  }

  /** For a source that does not say what moved it: whether playback is where it would be by now from what was read last. */
  #goesOn(now: number): boolean {
    const pass = this.#out.last?.pass;
    return pass !== undefined && Math.abs(pass.positionStart + Math.max(0, now - pass.referenceStart) * pass.rate - this.#options.time.position()) < 0.001;
  }

  /** The transport stands still. `moved` says that it was put there, and nothing at that place has played. */
  #stand(now: number, moved: boolean): void {
    const position = this.#options.time.position(), {turns, over, ended}: Course = !moved && this.#out.come(now) || {turns: 1, over: position, ended: false};
    this.#break(now, !moved);
    this.#out.stop(now, position);
    if (moved || !this.#rest || !near(this.#rest.position, position)) this.#rest = {position, turns, over, ended};
  }

  /** Where reading begins on a timeline that is new, after a break or a start; `kept` is how the sequence played on where the clock fell behind. */
  #begin(layout: Layout, now: number, {position: here, time, pass: first, next: second}: Beginning, moved: boolean, kept?: Course): Mark {
    // What was handed out last, where playback goes on from it; where it paused, only what was handed out right there.
    const come = this.#out.turn(now, first), given = come?.group;
    const rest = this.#rest, resumed = rest !== undefined && near(rest.position, here);
    // How far it had read, where playback goes on from there: at another tempo that lies somewhere else.
    const read = come && !moved && Math.abs(passTimeAt(first, come.position) - come.time) < SAME_TIMELINE ? layout.at(given ?? {own: 0, units: come.units}) : undefined;
    const course = resumed ? rest : read === undefined ? kept : come, turns = turnsFrom(layout, course, here);
    let position = here, group: Group | undefined;
    if (resumed) {
      // Resuming where it paused repeats nothing.
      if (given && near(layout.at(given), here)) group = given;
    } else {
      this.#rest = undefined;
      // Put somewhere else, it still plays what started there a moment ago, if that is of this pass, is not from before its own start, and was not handed out.
      const pass = second && here > second.positionStart - SAME_PLACE ? second.positionStart : Number.NEGATIVE_INFINITY, least = here - Math.min(this.#catchUp * Math.min(1, first.rate), (time - this.#from) * first.rate);
      if (read === undefined) {
        position = Math.max(least, pass);
        const last = this.#last && now - this.#last.time < this.#catchUp ? this.#last.group : undefined, before = here + (moved ? -SAME_PLACE : SAME_PLACE);
        for (let next = last && layout.from(position, turns); next && next.position < before; next = layout.after(next, next.position, turns)) {
          if (next.units === last!.units) { position = next.position; group = next; }
        }
      } else if (read < here + SAME_PLACE) {
        // What another tempo passes over by no more than a moment is late, as if the clock were. Further on, playback is somewhere else.
        const {units, scale, map} = come!, passed = here - layout.at({own: 0, units: units + (map ? (map.quarterAt(here) - map.quarterAt(come!.position)) * TICKS_PER_QUARTER : (here - come!.position) / scale)});
        position = Math.max(passed < TRANSPORT_LATE_LIMIT * first.rate ? here - this.#late * first.rate : least, pass, read);
        if (near(position, read)) group = given;
      }
    }
    const ended = (course ?? (moved ? undefined : come))?.ended === true && layout.over(turns) < here + SAME_PLACE;
    const mark = markAt(layout, first, position, {turns, ended, group});
    if (group) this.#last = mark;
    this.#out.read(mark, now);
    return mark;
  }

  /** Schedule what comes next: a group of events, the end of the sequence or the loop's jump. Each schedules the one after it. */
  #schedule(cause?: Cause, kept?: Course): void {
    this.#cancel?.(); this.#cancel = undefined;
    if (!this.#running) return;
    const {time, clock} = this.#options, now = clock.now(), out = this.#out;
    // Whether playback was put somewhere else, instead of going on from where it was.
    const moved = cause === 'seek' || cause === 'stop' || cause === 'end' || cause === 'unknown' && !this.#goesOn(now);
    if (!time.playing()) { this.#stand(now, moved); return; }
    const layout = this.#layout();
    if (!layout) return;

    // Go on after what was handed out last, as long as the transport still reaches it at the same time.
    // Without a cause nothing has moved since: whatever a source says to that, it is not handed out again.
    const last = out.last, held = last && !out.stopped ? this.#held(last, layout, now) ?? (cause === undefined ? last.pass : undefined) : undefined;
    const here = beginsAt(time, now, Math.max(now, this.#from));
    if (last && !held) this.#break(now, !moved);
    if (!here) return;
    const {pass: present, next: after} = here;
    let mark = held ? out.hold(held) : this.#begin(layout, now, here, moved, kept);
    if (held && (cause === 'edit' || layout.looping !== (mark.turns === Infinity))) {
      // Its loop may have been switched on or off, and its end put somewhere else, ahead of playback. Past a jump that is told already, no turn has begun.
      const {group, position, pass} = mark, own = group && near(layout.at(group), position) ? group.own : 0, jumped = pass.iteration !== present.iteration;
      const turns = turnsFrom(layout, mark, jumped ? Number.NEGATIVE_INFINITY : here.position, own), end = layout.over(turns);
      out.read(mark = {...mark, turns, over: end, ended: mark.ended && (end < (jumped ? position : here.position) + SAME_PLACE || mark.end === true && near(position, end))}, now);
    }
    const [first = present, second = after] = passesFrom(time, now, mark);
    const {group, turns} = mark, end = layout.over(turns), next = nextPlace(second ? [first, second] : [first],
      position => group ? layout.after(group, position, turns) : layout.from(position, turns), {from: mark.position, inclusive: !group, jumps: true});
    if (held && next && now - next.time > this.#late) {
      // Playback is long past it. An edit put it there, or the clock fell behind: go on from now.
      if (cause === 'edit' && present.iteration === first.iteration) out.read(markAt(layout, present, here.position, {turns, ended: mark.ended}), now);
      else this.#break(now);
      this.#schedule(cause ?? 'late', now < first.referenceEnd ? mark : undefined);
      return;
    }

    const over = !layout.looping && !mark.ended && this.#options.onEnd !== undefined && (!next || next.jump) && end < first.positionEnd - SAME_PLACE;
    // A jump with nothing to release, and nothing after it, need not be waited for.
    if (!over && (!next || next.jump && !this.#live && layout.looping && !nextPlace([next.pass], position => layout.from(position, turns)))) return;
    let reached: Mark, due: number;
    if (over) {
      due = passTimeAt(first, end);
      reached = markAt(layout, first, end, {turns, group: {own: turns - 1, units: layout.end}, end: true, ended: true});
      // Told before the tempo, the rate or the loop changed, it is not told again.
      const known = () => out.known(due, mark => mark.end === true, halfPass(second, end));
      let told = known();
      // One that lies before the place reading began at, or further back than something late, is told where playback is, or begins.
      if (end < mark.position - SAME_PLACE || now - due > this.#late) {
        due = here.time;
        reached = markAt(layout, present, here.position, {turns, end: true, ended: true});
        told ||= known();
      }
      if (told) { out.read(reached, now); this.#schedule(); return; }
    } else {
      due = next!.time;
      const anew = turnsFrom(layout);
      reached = markAt(layout, next!.pass, next!.position, next!.jump ? {turns: anew, ended: layout.over(anew) < next!.position - SAME_PLACE} : {turns, ended: mark.ended, group: {own: next!.own, units: next!.units}});
    }
    this.#cancel = clock.schedule(due, at => {
      this.#cancel = undefined;
      if (!this.#running) return;
      const called = clock.now();
      // The clock fell far behind (a throttled page): do not play the backlog at once, rejoin the transport.
      if (called - Math.max(due, now) > this.#late) { this.#break(called); this.#schedule('late', called < first.referenceEnd ? mark : undefined); return; }
      this.#rest = undefined;
      if (over) { out.give(reached, called, momentOf()); this.#guard(() => this.#options.onEnd!(at)); }
      else if (next!.jump) { out.read(reached, called); if (this.#live) { this.#invalidate(due); this.#jumped = due; } }
      else {
        // Handed out already, ahead of a change of rate, tempo or loop that finds it still ahead, or just before another tempo puts it ahead once more.
        const {units, position, pass} = next!, had = out.known(next!.time, mark => mark.group?.units === units && !mark.end, halfPass(second, position)), then = layout.after(next!, position, turns);
        if (had) out.read(reached, called); else out.give(reached, called, momentOf(then && (then.position - position) / pass.rate));
        this.#live = true;
        // A late event keeps its own time, so events that were due together stay apart.
        this.#emit(layout, next!, Math.min(at, due), had);
      }
      this.#schedule();
    });
  }

  /** The pass that reaches what was handed out, when the transport still does at the time it was handed out for, at the same rate and tempo. */
  #held(mark: Mark, layout: Layout, now: number): TransportPass | undefined {
    // On a map with changes the tempo in force moves as the Session passes each one, and the events are placed by the
    // map's quarters: only another map breaks the timeline there, so a note held through a change is held.
    if (layout.map ? mark.map !== layout.map : mark.map !== undefined || mark.scale !== layout.scale) return undefined;
    const pass = this.#out.held(this.#options.time, now);
    return pass && Math.abs(pass.rate / mark.pass.rate - 1) < 1e-6 ? pass : undefined;
  }

  /** Lay out the sequence as `read()` gives it now. Undefined when that failed, which is reported. */
  #layout(): Layout | undefined {
    const {time} = this.#options, offset = this.#offset;
    let sequence: Sequence;
    try { sequence = this.#options.read(); } catch (error) { this.#guard(() => { throw error; }); return undefined; }
    const scale = sequenceSeconds(sequence, 1, time.tempo()), end = sequenceEnd(sequence);
    // Ticks follow the tempo map's changes (DEC-143): positions are found through its quarters, from where the sequence starts.
    const lent = sequence.unit === 'ticks' ? time.map?.() : undefined, map = lent && !lent.simple ? lent : undefined;
    const start = map ? map.quarterAt(offset) : 0;
    const at = ({own, units}: Group) => map ? map.secondsAtQuarter(start + (own * end + units) / TICKS_PER_QUARTER) : offset + (own * end + units) * scale;
    const over = (turns: number) => turns === Infinity ? Infinity : at({own: turns - 1, units: end});
    // A loop shorter than a millisecond would never let the clock catch up.
    const looping = this.#loop && over(1) - offset >= 0.001;
    const find = (own: number, cursor: number, inclusive: boolean, turns: number) => {
      let units = this.#next(sequence, cursor, inclusive, end);
      if (units === undefined && own + 1 < turns) { own++; units = this.#next(sequence, 0, true, end); }
      return units === undefined ? undefined : {own, units, position: at({own, units})};
    };
    const units = (position: number) => map ? (map.quarterAt(position) - start) * TICKS_PER_QUARTER : (position - offset) / scale;
    const turn = (position: number) => position > offset ? loopIterationAt(units(position), 0, end) : 0;
    const from = (position: number, turns: number) => {
      const own = Math.min(turn(position), turns - 1), into = Math.max(0, units(position) - own * end), close = SAME_PLACE / scale;
      // The last event of a sequence without a length of its own may lie at its very end, where the next turn begins: that one is first.
      return own > 0 && into < close ? find(own - 1, end - close, true, turns) : find(own, into - close, true, turns);
    };
    return {sequence, looping, end, scale, map, at, units, turn, over, from,
      // An edit may have moved the group handed out, or taken it away: what comes after the place it was at goes on.
      after: (group, position, turns) => near(at(group), position) ? find(group.own, group.units, false, turns) : from(position + 2 * SAME_PLACE, turns)};
  }

  /** The earliest start among unmuted tracks at or after `cursor`, before the sequence's end. */
  #next(sequence: Sequence, cursor: number, inclusive: boolean, end: number): number | undefined {
    let found: number | undefined;
    for (const track of sequence.tracks) {
      if (track.muted) continue;
      const entry = track.events[eventIndexAt(track.events, cursor, inclusive)];
      if (!entry) continue;
      // An event at or past a set length belongs to no pass.
      if (sequence.length !== undefined && entry.time >= end) continue;
      if (found === undefined || entry.time < found) found = entry.time;
    }
    return found;
  }

  /** Hand a group to the sinks; those that cannot take back what they were given are left out when they `had` it. */
  #emit(layout: Layout, {own, units, position, pass}: Group & PlaceAhead, time: number, had: boolean): void {
    const {sinks} = this.#options;
    for (const track of layout.sequence.tracks) {
      if (track.muted) continue;
      const sink = sinks[track.kind] ?? sinks['*'];
      if (!sink || had && !sink.invalidate) continue;
      const events = track.events;
      for (let index = eventIndexAt(events, units); index < events.length && events[index]!.time === units; index++) {
        const event = events[index]!;
        const duration = event.duration === undefined ? undefined : Math.max(0, passTimeAt(pass, layout.at({own, units: units + event.duration})) - passTimeAt(pass, position));
        const played: SequencePlayedEvent = Object.freeze(duration === undefined ? {track, event, time, pass: own} : {track, event, time, duration, pass: own});
        this.#guard(() => sink.event(played));
      }
    }
  }
}

/** How far the player has read on a layout, and what there is at that position. */
const markAt = (layout: Layout, pass: TransportPass, position: number, there: Pick<Mark, 'turns' | 'ended' | 'group' | 'end'>): Mark =>
  ({...there, over: layout.over(there.turns), position, units: layout.units(position), time: passTimeAt(pass, position), pass, scale: layout.scale, map: layout.map});

/**
 * How many turns the sequence plays where playback is at `here`, and has handed
 * out something of the turn `own`. When its loop was switched off in a later
 * one, that is the last, wherever another tempo or another length has put it;
 * once that is over, and wherever playback is put, it lies where it begins.
 */
const turnsFrom = (layout: Layout, course?: Course, here = 0, own = 0): number => layout.looping ? Infinity
  : !course || course.turns === 1 || here > course.over - SAME_PLACE ? 1 : Math.max(layout.turn(here), own) + 1;

/**
 * Options of `createNoteSink`: the borrowed port the notes leave from, the clock,
 * their `sourceId`, and their scheduling generation.
 */
export interface NoteSinkOptions {
  /** The port the notes leave from; borrowed. */
  port: NoteOutputPort;
  clock: SequenceClock;
  /** The `sourceId` of every note. Defaults to the port's ID. */
  sourceId?: string;
  /** Scheduling generation at attack; defaults to 0 without a Session. */
  epoch?(): number;
  /** Seconds a note without a duration sounds. Default 0.1. */
  defaultDuration?: number;
  /** Velocity of a note that names none, 0 to 1. Default 0.8. */
  defaultVelocity?: number;
}

/**
 * A sink for `note` tracks: each event becomes a note on the port at its
 * time and is released after its duration. Invalidating releases every note
 * this sink still holds; it never touches another producer's notes.
 */
export function createNoteSink(options: NoteSinkOptions): SequenceSink & {dispose(): void} {
  const {port, clock} = options;
  const sourceId = options.sourceId ?? port.id;
  const defaultDuration = options.defaultDuration ?? 0.1, defaultVelocity = options.defaultVelocity ?? 0.8;
  const pending = new Map<string, {cancel: () => void; on: NoteEvent}>();
  let count = 0;
  let disposed = false;
  const release = (id: string, time: number) => {
    const held = pending.get(id);
    if (!held) return;
    pending.delete(id);
    held.cancel();
    if (!port.disposed && port.held.some(event => event.occurrenceId === id)) port.emit({...held.on, velocity: 0, gate: 'off', time: Math.max(time, held.on.time)});
  };
  return {
    event(played) {
      if (disposed || port.disposed) return;
      const note = sequenceNote(played.event.value);
      if (!note) return;
      const occurrenceId = `${sourceId}-${played.track.id}-${++count}`;
      const on: NoteEvent = {
        occurrenceId, sourceId, pitch: {midi: note.pitch}, velocity: note.velocity ?? defaultVelocity,
        gate: 'on', axis: 'audio-context-seconds', time: played.time, epoch: options.epoch?.() ?? 0,
      };
      const end = played.time + Math.max(0.001, played.duration ?? defaultDuration);
      // Its end is set first: a note whose end the clock refuses is not begun.
      pending.set(occurrenceId, {on, cancel: clock.schedule(end, at => release(occurrenceId, at))});
      port.emit(on);
    },
    invalidate(time) { for (const id of [...pending.keys()]) release(id, time); },
    dispose() {
      if (disposed) return;
      for (const id of [...pending.keys()]) release(id, clock.now());
      disposed = true;
    },
  };
}

/**
 * A sink for `message` tracks: a text value is parsed as a message, a number
 * becomes a `float`, and anything else is skipped. `send` receives the
 * message stamped with the event's time.
 */
export function createMessageSink(send: (track: SequenceTrack, value: Message, played: SequencePlayedEvent) => void): SequenceSink {
  return {
    event(played) {
      const value = played.event.value;
      if (typeof value === 'number') send(played.track, message('float', [floatAtom(value)], played.time), played);
      else if (typeof value === 'string' && value.trim()) send(played.track, parseMessage(value, played.time), played);
    },
  };
}
