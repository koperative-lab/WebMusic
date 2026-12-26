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
// It counts twice what it handed out. A message is gone once it is sent, and no
// sink is sent one again, also where playback stops before its time. What a sink can take back it lets go of where the
// Session stops or is put somewhere else, and is handed again when playback
// comes to it. Where playback goes on, at another tempo or rate or in another
// loop, a sink that can `retime` keeps what sounds and what comes when it was to,
// so that a note on the line of a command is struck once; one that cannot lets
// go of everything, and is handed again what is still to begin.
//
// Ownership: the player owns its subscription to the time source, the one
// clock event it has pending and nothing else. Sinks, the clock, the time
// source and the sequence are borrowed.

import {NoteOutputPort, type NoteEvent} from '../module/note-port';
import {message, floatAtom, parseMessage, type Message} from '../module/message';
import type {TransportChange, TransportPass} from '../module/musical-time';
import {CATCH_UP, GivenOut, ONE_SOUND, ON_ITS_WAY, SAME_MOMENT, SAME_PLACE, SAME_TIMELINE, SAME_TO_THE_EAR, TRANSPORT_LATE_LIMIT, beginsAt, changedAt, halfPass, momentOf, nextPlace, passTimeAt, passesFrom, timelineOf, whenOver, type PlaceAhead, type TransportTime} from '../module/transport-reader';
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
  /** Called after play, pause, stop, seek, a change of rate, tempo or loop, with what it was and the clock time at which it was, a moment ahead or ago; without `passes`, also at each jump of a loop. */
  subscribe(listener: (change?: TransportChange, at?: number) => void): () => void;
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
  /**
   * The event's duration in clock seconds, at the transport's current tempo and rate. A loop's jump may come first:
   * `invalidate` ends it there. One that comes so late that hardly anything is left of it lasts half as long as it is
   * from now on, up to 0.025 s: a short note is heard.
   */
  readonly duration?: number;
  /** How many times the sequence had looped before this event; 0 on the first pass. */
  readonly pass: number;
}

/** Where a `SequencePlayer` sends the events of a track kind, and what it releases when the timeline breaks. */
export interface SequenceSink {
  event(played: SequencePlayedEvent): void;
  /**
   * The timeline broke at clock time `time` (pause, stop, seek, loop jump, and
   * for a sink without `retime` a change of tempo, rate or loop): release at
   * that time what began before it, and drop what was scheduled for later. What
   * playback comes to again is handed out again, and so is, where it goes on,
   * what had begun only a moment before. A jump is told a little ahead, as
   * events are, with its own time, before the events of the pass it begins.
   *
   * A sink without `invalidate` cannot take back what it was given, and is not
   * given the same event again when a command finds it still ahead, a pause
   * included. A seek, a stop, and another tempo set in the pause begin anew.
   */
  invalidate?(time: number): void;
  /**
   * From clock time `time` on playback goes on where it was at another tempo or
   * rate, or in another loop, and nothing that sounds need stop: ask `until` of
   * everything there is. What it gives a clock time for sounds on until then,
   * `Infinity` for an event without a duration; what has not begun yet begins as
   * it was to. Where it gives none, let go of it, for playback is no longer in it
   * or comes to it at another time, and then it is handed out again. A loop's
   * jump comes like this where something moved it a little after the first events
   * of its pass were handed out: they stay, and what came before it ends. A sink
   * with `retime` has `invalidate` as well; one that has that alone is told to let
   * go of everything, and is handed again what is still to begin.
   */
  retime?(time: number, until: (played: SequencePlayedEvent) => number | undefined): void;
}

/**
 * Options of `SequencePlayer`: the sequence it reads, its time source and clock,
 * and the sinks by track kind.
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
   * started up to this many seconds before it still play, at once. So does an
   * event that a sink without `retime` let go of at another tempo, rate or loop
   * no later than this after it had begun. Default 0.02.
   */
  catchUp?: number;
}

/** Events of the sequence that start together: which turn of its own loop they are in, from 0, and their time in it. */
interface Group { readonly own: number; readonly units: number }

/**
 * A group the sinks that can take it back were handed, for the clock time `time`: how far from that it still is the same
 * beat, and when the loop's jump that ends its pass comes, once they were told of that. What of it a timeline before this
 * one ended is `over` as it was there: the clock time when, for the units an event of it lasts to. It is `unheard` where a
 * pause, told ahead, took it back before it began, and `kept` where only the sinks that can `retime` still have it.
 */
interface Lent extends Group, PlaceAhead { readonly moment: number; readonly ends?: number; over?(units: number): number | undefined; readonly unheard?: true; readonly kept?: true }

/** What playback came to on a timeline before this one, at that clock time, and nobody was handed yet, though it was read up to there: a group, or the end of the sequence. */
interface Owed { readonly time: number; readonly mark: Mark; readonly group?: Lent }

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
  /** Where reading began: the place of playback at the time of the change that began it, a moment ahead or ago. */
  readonly began?: PlaceAhead;
}

/** Where reading begins, and the pass after that one. */
type Beginning = NonNullable<ReturnType<typeof beginsAt>>;

/** What makes the player look again: a change of the transport, `unknown` from a source that does not say, a start, an edit of the sequence, or a clock that fell behind. */
type Cause = TransportChange | 'unknown' | 'start' | 'edit' | 'late';

const near = (a: number, b: number) => Math.abs(a - b) < SAME_PLACE;

/** Whether two passes of one timeline are the same one. */
const sameEnd = (a: TransportPass, b: TransportPass) => a.referenceEnd === b.referenceEnd || near(a.referenceEnd, b.referenceEnd);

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
  /** What the sinks that can take it back have of this moment. */
  #lent: Lent[] = [];
  /** What a change made them let go of, and reading does not come to again: they are handed it before anything else. */
  #again: Lent[] = [];
  /** What a clock that calls late had not called for when something moved the transport: it comes first, at the time it had. */
  #owed: Owed[] = [];
  /** The timeline it reads, and the sequence as it was laid out on it. */
  #timeline: TransportTime | undefined;
  #laid: Layout | undefined;
  /** Whether sinks may hold work from a timeline that is still current. */
  #live = false;
  /** The clock time of the last jump that was read: until it comes, the sinks still sound what came before it. */
  #jumped = Number.NEGATIVE_INFINITY;
  /** The clock time from which another tempo or rate holds, where it was told ahead: what that puts behind playback comes then, and no sooner. */
  #turned = Number.NEGATIVE_INFINITY;
  /** Where the transport stands, until something is handed out again, and how the sequence plays on from there. */
  #rest: Course & {readonly position: number} | undefined;
  /** Where the transport stood as this was stopped: what was handed out ahead of that pause stays so while it stands there. */
  #left: number | undefined;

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
    const {time: transport, clock} = this.#options, left = this.#left;
    this.#left = undefined;
    if (left !== undefined && (transport.playing() || !near(transport.position(), left))) this.#break(clock.now());
    this.#release = this.#options.time.subscribe((change, at) => { if (this.#running) this.#schedule(change ?? 'unknown', undefined, at); });
    this.#schedule('start');
  }

  /** Stop following the transport and release what the sinks hold, at clock time `time`, now by default: a message asks for it a moment ahead. */
  stop(time?: number): void {
    if (!this.#running) return;
    this.#running = false;
    this.#release?.(); this.#release = undefined;
    this.#cancel?.(); this.#cancel = undefined;
    const {time: transport, clock} = this.#options, now = clock.now(), stands = !transport.playing();
    this.#left = stands ? transport.position() : undefined;
    this.#break(time === undefined ? now : Math.max(now, time), stands);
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

  /** The timeline broke at `now`, by a change for clock time `at`: tell the sinks, and forget what was handed out, unless playback goes on from it in another way. */
  #break(now: number, goesOn = false, at = now): void {
    const lent = goesOn ? this.#lentOf(now, at) : [];
    this.#came(at);
    if (!goesOn) { this.#out.clear(); this.#owed = []; }
    this.#again = goesOn ? [...this.#again, ...lent] : [];
    this.#lent = [];
    if (this.#live || now < this.#jumped) this.#invalidate(now);
    this.#jumped = Number.NEGATIVE_INFINITY;
  }

  /** Keep in mind what was played last, for the timeline breaks. */
  #came(now: number): void { const played = this.#out.come(now); if (played?.group) this.#last = played; }

  /** What the sinks have at `now` of what begins before clock time `at`, and of the rest of the pass that plays then: a jump they were told of may end that in a moment, and is read again. */
  #lentOf(now: number, at: number): Lent[] {
    const lent = this.#lent.filter(item => (item.ends ?? Infinity) > now), ends = at < this.#jumped ? Math.min(...lent.map(item => item.ends ?? Infinity).filter(ends => ends > at)) : Infinity;
    // Begun longer ago than that, it was heard.
    const taken = (item: Lent): Lent => item.unheard && item.time < now - this.#catchUp ? {...item, unheard: undefined} : item;
    return lent.flatMap(item => (item.ends ?? Infinity) === ends ? [{...taken(item), ends: undefined}] : item.time < at - SAME_MOMENT ? [taken(item)] : []);
  }

  /** The loop's jump at clock time `time` ends the pass before it, and what the sinks have of that, laid out as `layout`. What they have of the pass it begins, given before something moved the jump, they keep. */
  #jump(time: number, layout: Layout): void {
    const lent = this.#lent, begins = ({pass}: Lent) => pass.referenceEnd > time + SAME_MOMENT;
    this.#lent = lent.map(item => item.ends === undefined && !begins(item) ? {...item, ends: time} : item);
    if (lent.some(begins)) {
      this.#retime(time, ({event, time: given}) => {
        const item = lent.find(item => item.units === event.time && Math.abs(item.time - given) < SAME_TIMELINE);
        if (event.duration === undefined || !item) return item && begins(item) ? Infinity : undefined;
        const end = endOf(item, layout, event.time + event.duration);
        return begins(item) ? heardTo(given, passTimeAt(item.pass, layout.at(item)), end) : end < time ? end : undefined;
      });
    } else if (this.#live) this.#invalidate(time);
    this.#jumped = time;
  }

  get #sinks(): ReadonlySet<SequenceSink> { return new Set(Object.values(this.#options.sinks)); }
  /** Whether there is a sink that can only let go of everything. */
  get #breaks(): boolean { return [...this.#sinks].some(sink => sink.invalidate && !sink.retime); }

  #invalidate(time: number): void {
    this.#live = false;
    for (const sink of this.#sinks) this.#guard(() => sink.invalidate?.(time));
  }

  /** At clock time `time` what the sinks have goes on to where it ends now, or ends then; one that can only let go of everything has nothing after it. */
  #retime(time: number, until: (played: SequencePlayedEvent) => number | undefined): void {
    this.#live = true;
    for (const sink of this.#sinks) this.#guard(() => { if (sink.invalidate && sink.retime) sink.retime(time, until); else sink.invalidate?.(time); });
  }

  /**
   * Playback goes on where it was at clock time `time`, at another tempo or rate or in another loop, and reading from
   * `mark`. What began before then sounds on, to its end as it lies now, while playback is still in it, and what was over
   * by then in the pass `before` is as long as it was. What is still to begin stays as it was given where it comes at the
   * same time to the ear, or is on its way by now and the same beat still; the rest is let go of. So it is with a sink that
   * can `retime`; any other has nothing then. What they lack, and reading does not come to again, is handed out again.
   */
  #soundOn(time: number, now: number, layout: Layout, there: Beginning, mark: Mark, before = there.pass): void {
    const {position: here, pass, next} = there, {group, position: read} = mark, breaks = this.#breaks;
    // Given of the next pass, past a jump that is still to come.
    const later = ({pass}: Lent) => pass.referenceEnd > before.referenceEnd + SAME_MOMENT;
    const laid = this.#laid ?? layout, begun = (item: Lent) => item.time < time - SAME_MOMENT, from = read + (group ? SAME_PLACE : -SAME_PLACE), {away, turned} = laidOn(layout, there, mark.turns, laid, item => next && later(item) ? next : pass);
    // Playback does not come to where it began, or does so soon that it is the same beat still.
    const within = (group: Group, item?: Lent) => layout.at(group) < from || item !== undefined && away(item) < item.moment;
    // What the change puts behind playback, by no more than what still comes late, comes with the change.
    const moves = (item: Lent) => { const due = passTimeAt(item.pass, layout.at(item)); return due < time - TRANSPORT_LATE_LIMIT ? Infinity : Math.abs(Math.max(due, time) - item.time); };
    const inside = (item: Lent) => (item.pass === pass || item.pass === next && layout.at(item) > next.positionStart - SAME_PLACE)
      && layout.at(item) < item.pass.positionEnd - SAME_PLACE && item.time < item.pass.referenceEnd - SAME_MOMENT;
    const comes = (item: Lent) => inside(item) && moves(item) < (item.time < now + ON_ITS_WAY ? item.moment : SAME_TO_THE_EAR);
    const stays = (item: Lent) => item.ends !== undefined || (begun(item) ? within(item, item) : comes(item));
    // What a jump ends that is told already is no longer theirs to take back, and sounds until then: in this pass, unless that is over by the time of the change, or still to begin.
    const lies = (item: Lent) => later(item) ? next ?? item.pass : (item.ends ?? Infinity) > time + SAME_MOMENT ? pass : item.pass;
    const lent = this.#lent.filter(item => (item.ends ?? Infinity) > now).map(item => ({...turned(item), over: left(item, laid, time).over, pass: lies(item)}));
    this.#lent = lent.filter(stays).map(item => breaks ? {...item, kept: true} : item);
    const until = ({event, pass: turn, time: given}: SequencePlayedEvent) => {
      const units = event.time, item = lent.find(item => item.units === units && Math.abs(item.time - given) < SAME_TIMELINE), own = item?.own ?? turn;
      const lasts = units + (event.duration ?? 0), was = event.duration === undefined ? undefined : item ? item.over!(lasts) : passTimeAt(before, laid.at({own, units: lasts}));
      if (given > time - SAME_MOMENT) { if (!item || !comes(item)) return undefined; }
      else if (was !== undefined && was < time) return was;
      else if (!within({own, units}, item)) return undefined;
      if (event.duration === undefined) return Infinity;
      const end = layout.at({own, units: lasts});
      if (item && given > time - SAME_MOMENT) return heardTo(given, passTimeAt(item.pass, layout.at({own, units})), passTimeAt(item.pass, end));
      return end > here + SAME_PLACE ? passTimeAt(pass, end) : undefined;
    };
    this.#retime(time, until);
    // What begins right then reading does not come to again, nor to what a pause had taken back unheard, which lies before the place it plays on from.
    const least = here - TRANSPORT_LATE_LIMIT * pass.rate, again = lent.filter(item => item.ends === undefined).flatMap((item): Lent[] => {
      if (begun(item)) return breaks && stays(item) && item.time > now - this.#catchUp ? [item] : [];
      if (item.pass !== pass || !breaks && comes(item)) return [];
      if (item.own === group?.own && item.units === group.units) return [{...item, position: read, time: mark.time}];
      const position = layout.at(item);
      return item.unheard && position < read && position > least ? [{...item, position, time: passTimeAt(pass, position)}] : [];
    });
    this.#again = [...this.#again, ...again].sort((a, b) => a.time - b.time);
  }

  /** For a source that does not say what moved it: whether playback is where it would be by now from what was read last. */
  #goesOn(now: number): boolean {
    const pass = this.#out.last?.pass;
    return pass !== undefined && Math.abs(pass.positionStart + Math.max(0, now - pass.referenceStart) * pass.rate - this.#options.time.position()) < 0.001;
  }

  /** The transport stands still. `moved` says that it was put there, and nothing at that place has played. */
  #stand(now: number, at: number, moved: boolean, cause?: Cause): void {
    this.#disown();
    const position = this.#options.time.position(), come = moved ? undefined : this.#out.come(at);
    this.#break(now, !moved, at);
    this.#again = this.#again.map(item => item.time > now + SAME_MOMENT ? {...item, unheard: true} : item);
    this.#timeline = undefined;
    const {turns, over, ended}: Course = this.#out.stop(at, position, cause === 'tempo' || cause === 'loop' ? cause : undefined) ?? come ?? {turns: 1, over: position, ended: false};
    if (moved || !this.#rest || !near(this.#rest.position, position)) this.#rest = {position, turns, over, ended};
  }

  /**
   * What comes after `mark` on a timeline: the pass that reaches it and the one after it, the next group or jump, and whether
   * the sequence ends before that, and where.
   */
  #ahead(time: TransportTime, now: number, layout: Layout, mark: Mark, {pass, next: after}: Partial<Beginning> = {}) {
    const [first = pass, second = after] = passesFrom(time, now, mark);
    if (!first) return undefined;
    const {group, turns} = mark, end = layout.over(turns), next = nextPlace(second ? [first, second] : [first],
      position => group ? layout.after(group, position, turns) : layout.from(position, turns), {from: mark.position, inclusive: !group, jumps: true});
    const over = !layout.looping && !mark.ended && this.#options.onEnd !== undefined && (!next || next.jump === true) && end < first.positionEnd - SAME_PLACE;
    return {first, second, next, end, over};
  }

  /**
   * Something moved the transport at clock time `until`, to `there`, and a clock that calls late had not called for all that
   * playback came to before: that is owed, at the time it had on the timeline before. A jump right then is read as well,
   * where that is what put playback there.
   */
  #finish(now: number, until: number, there: PlaceAhead): void {
    const time = this.#timeline, layout = this.#laid, out = this.#out;
    if (!time || !layout || this.#from >= until) return;
    for (let mark = out.last; mark; mark = out.last) {
      const ahead = this.#ahead(time, now, layout, mark);
      if (!ahead) return;
      const {first, second, next, end, over} = ahead, ends = passTimeAt(first, end);
      // An end that is long past, or lies before the place reading began at, is told where playback goes on, or at the jump that comes before that.
      const behind = over && (now - ends > this.#late || end < mark.position - SAME_PLACE), due = over && !behind ? ends : next ? next.time : Infinity;
      if (due > until + (!over && next?.jump && near(next.position, there.position) ? SAME_MOMENT : -SAME_PLACE)) return;
      if (now - due > this.#late) {
        // Longer ago than something late: go on from a moment before now.
        const [pass = first] = time.passes!(now - this.#catchUp);
        out.read(markAt(layout, pass, pass.positionStart, pass.iteration === first.iteration ? mark : freshAt(layout, pass.positionStart)), now);
        if (pass.iteration !== first.iteration) this.#lent = [];
        continue;
      }
      const reached = behind ? {...mark, end: true as const, ended: true} : over ? endAt(layout, first, end, mark.turns) : reachedAt(layout, next!, mark);
      if (!over && next!.jump) {
        out.read(reached, now);
        this.#jump(due, layout);
        this.#owe(group => ({...left(group, layout, due, true), ends: group.ends ?? due}));
      } else if (out.known({time: due, pass: first}, over ? mark => mark.end === true : mark => mark.group?.units === reached.group!.units && !mark.end, over ? halfPass(second, end) : halfWay(layout, reached, second))) out.read(reached, now);
      else {
        const moment = over ? momentOf() : momentAt(layout, reached.group!, reached);
        out.give(reached, now, moment);
        this.#owed.push({time: due, mark: reached, ...(over ? {} : {group: {...reached.group!, position: reached.position, pass: first, time: due, moment}})});
      }
    }
  }

  /** What is owed from clock time `from` on was not handed out: where playback comes to it yet, it comes then. */
  #disown(from = Number.NEGATIVE_INFINITY): void {
    this.#owed = this.#owed.filter(({time, mark: {group, end}, mark}) => time < from - SAME_PLACE
      || this.#out.forget(mark, read => read.group && read.group.own === group?.own && read.group.units === group.units ? {...read, group: undefined, end: undefined, ended: read.ended && !end} : read));
  }

  #owe(change: (group: Lent) => Lent): void { this.#owed = this.#owed.map(item => item.group ? {...item, group: change(item.group)} : item); }

  /**
   * Where reading begins on a timeline that is new, after a break or a start: from clock time `at` on, which is now or a
   * moment before it or after it. `kept` is how the sequence played on where the clock fell behind.
   */
  #begin(layout: Layout, now: number, at: number, there: Beginning, moved: boolean, kept?: Course): Mark {
    const {position: here, time, pass: first, next: second} = there;
    // What was handed out last, where playback goes on from it; where it paused, only what was handed out right there.
    const come = this.#out.turn(now, at, there), given = come?.group;
    const rest = this.#rest, resumed = rest !== undefined && near(rest.position, here), armed = first.referenceStart > at + SAME_MOMENT;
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
        // In the pass before, it was another time that it played.
        const last = this.#last && this.#last.pass.referenceEnd > time + SAME_MOMENT && at - this.#last.time < this.#catchUp ? this.#last.group : undefined, before = here + (moved ? -SAME_PLACE : SAME_PLACE);
        for (let next = last && layout.from(position, turns); next && next.position < before; next = layout.after(next, next.position, turns)) {
          if (next.units === last!.units) { position = next.position; group = next; }
        }
      } else if (read < here + SAME_PLACE) {
        // What another tempo passes over by no more than a moment is late, as if the clock were. Further on, playback is somewhere else.
        const {units, scale, map} = come!, passed = here - layout.at({own: 0, units: units + (map ? (map.quarterAt(here) - map.quarterAt(come!.position)) * TICKS_PER_QUARTER : (here - come!.position) / scale)});
        position = Math.max(passed < TRANSPORT_LATE_LIMIT * first.rate ? here - this.#late * first.rate : least, pass, read);
        if (near(position, read)) group = given;
      }
      // Where another tempo puts playback back, what lies behind it still was read before, and only what lies ahead comes again.
    }
    const ended = (course ?? (moved ? undefined : come))?.ended === true && layout.over(turns) < here + SAME_PLACE;
    const mark = {...markAt(layout, first, position, {turns, ended, group}), began: there};
    if (group) this.#last = mark;
    this.#out.read(mark, now);
    // What had just begun, or was to begin before this, or right where it paused or starts, begins again; what a pause took back
    // unheard does as far before that place as it lies. What lies further on, reading comes to.
    const goesOn = read !== undefined && !resumed && !armed, since = here - (resumed || armed ? 0 : this.#catchUp * first.rate) - SAME_PLACE, until = mark.position + (group ? SAME_PLACE : -SAME_PLACE);
    // What the timeline before has begun by then, or was still to, goes on in this one, or, where this is somewhere else, ends there.
    const laid = this.#laid ?? layout, {away, turned} = laidOn(layout, there, mark.turns, laid);
    const goingOn = (group: Lent): Lent => {
      if (group.ends !== undefined) return left(group, laid, group.ends, true);
      const item = turned(group), position = layout.at(item);
      return read !== undefined && (position < until || away(item) < item.moment) ? {...item, over: left(group, laid, at).over, position, pass: first} : {...left(group, laid, at, true), ends: at};
    };
    this.#owe(goingOn);
    this.#again = this.#again.flatMap(item => {
      if (goesOn && item.time < at - SAME_MOMENT) return item.time < now - this.#catchUp ? [] : [goingOn(item)];
      const position = layout.at(item);
      return item.ends === undefined && position > (item.unheard ? here - TRANSPORT_LATE_LIMIT * first.rate : since) && position < until ? [{...item, over: undefined, position, pass: first, time: passTimeAt(first, position)}] : [];
    }).sort((a, b) => a.time - b.time);
    return mark;
  }

  /** Schedule what comes next: a group of events, the end of the sequence or the loop's jump. Each schedules the one after it. */
  #schedule(cause?: Cause, kept?: Course, at?: number): void {
    this.#cancel?.(); this.#cancel = undefined;
    if (!this.#running) return;
    const {time, clock} = this.#options, now = clock.now(), out = this.#out;
    // Whether playback was put somewhere else, instead of going on from where it was.
    const moved = cause === 'seek' || cause === 'stop' || cause === 'end' || cause === 'unknown' && !this.#goesOn(now);
    // A change is one at the time it is for, a moment ahead or ago: the new timeline is read from there on, and what
    // playback came to before it, and no clock has called for, it came to on the timeline before.
    const turned = changedAt(now, at, this.#late);
    if (!time.playing()) { this.#stand(now, turned, moved, cause); return; }
    const layout = this.#layout();
    if (!layout) return;

    // Go on after what was handed out last, as long as the transport still reaches it at the same time.
    // Without a cause nothing has moved since: whatever a source says to that, it is not handed out again.
    const last = out.last, goes = last && !out.stopped ? this.#goes(last, now, turned) : undefined, same = last !== undefined && sameTempo(last, layout);
    const here = beginsAt(time, now, Math.max(now, this.#from)), there = at === undefined ? here : beginsAt(time, now, Math.max(turned, this.#from), true);
    // Though a command moved nothing, instruments have dropped what they had: all of it at a start, and at a rate or a loop what comes from a sink that can only let go of everything.
    const anew = cause === 'play' || (cause === 'rate' || cause === 'loop') && this.#breaks;
    let held = same && !anew ? goes : undefined;
    if (cause === undefined && last && !out.stopped) held ??= last.pass;
    if (last && !held && !moved && !out.stopped && there && cause !== 'late') {
      // A change before this one was for a time ahead, which this one comes before.
      this.#disown(turned);
      this.#finish(now, turned, there);
    }
    // Where playback goes on from the place it had come to, nothing that sounds need stop.
    const come = held || moved || out.stopped || cause === 'play' ? undefined : out.come(turned);
    const retimed = come !== undefined && there !== undefined && Math.abs(come.position + (there.time - come.time) * come.pass.rate - there.position) < SAME_TIMELINE * come.pass.rate;
    if (retimed) this.#came(turned); else if (last && !held) this.#break(now, !moved, turned);
    if (!held) this.#turned = retimed && turned > now + SAME_MOMENT ? turned : Number.NEGATIVE_INFINITY;
    if (!here || !there) return;
    const {pass: present} = here;
    let mark = held ? out.hold(held) : this.#begin(layout, now, turned, there, moved, kept);
    // What the sinks have of the pass it goes on in is of that pass as it ends now.
    if (held) this.#lent = this.#lent.map(item => sameEnd(item.pass, last!.pass) ? {...item, pass: held!} : item);
    if (retimed) this.#soundOn(turned, now, layout, there, mark, come.pass);
    if (held && (cause === 'edit' || layout.looping !== (mark.turns === Infinity))) {
      // Its loop may have been switched on or off, and its end put somewhere else, ahead of playback. Past a jump that is told already, no turn has begun.
      const {group, position, pass} = mark, own = group && near(layout.at(group), position) ? group.own : 0, jumped = pass.iteration !== present.iteration;
      const turns = turnsFrom(layout, mark, jumped ? Number.NEGATIVE_INFINITY : here.position, own), end = layout.over(turns);
      out.read(mark = {...mark, began: undefined, turns, over: end, ended: mark.ended && (end < (jumped ? position : here.position) + SAME_PLACE || mark.end === true && near(position, end))}, now);
    }
    this.#timeline = timelineOf(time, Math.min(now, out.come(now)?.time ?? now));
    this.#laid = layout;
    const {first, second, next, end, over} = this.#ahead(time, now, layout, mark, here)!, {turns} = mark;
    if (held && next && now - next.time > this.#late) {
      // Playback is long past it. An edit put it there, or the clock fell behind: go on from now.
      if (cause === 'edit' && present.iteration === first.iteration) out.read(markAt(layout, present, here.position, {turns, ended: mark.ended}), now);
      else this.#break(now);
      this.#schedule(cause ?? 'late', now < first.referenceEnd ? mark : undefined);
      return;
    }

    const [owed] = this.#owed;
    if (owed) {
      this.#cancel = clock.schedule(owed.time, () => {
        this.#cancel = undefined;
        if (!this.#running) return;
        this.#owed.shift();
        this.#rest = undefined;
        const {group} = owed;
        if (clock.now() - Math.max(owed.time, now) > this.#late) { /* Too late by now. */ }
        else if (!group) this.#guard(() => this.#options.onEnd!(owed.time));
        else this.#emit(layout, group, owed.time, false, group.moment);
        this.#schedule();
      });
      return;
    }
    const [again] = this.#again;
    if (again) {
      this.#cancel = clock.schedule(again.time, at => {
        this.#cancel = undefined;
        if (!this.#running) return;
        this.#again.shift();
        this.#rest = undefined;
        if (clock.now() - Math.max(again.time, now) <= this.#late) this.#emit(layout, again, Math.min(at, again.time), true, again.moment, !again.unheard);
        this.#schedule();
      });
      return;
    }
    // A jump with nothing to release, and nothing after it, need not be waited for.
    if (!over && (!next || next.jump && !this.#live && layout.looping && !nextPlace([next.pass], position => layout.from(position, turns)))) return;
    let reached: Mark, due: number;
    if (over) {
      due = passTimeAt(first, end);
      reached = endAt(layout, first, end, turns);
      // Told before the tempo, the rate or the loop changed, it is not told again.
      const known = () => out.known({time: due, pass: reached.pass}, mark => mark.end === true, halfPass(second, end));
      let told = known();
      // One that lies before the place reading began at, or further back than something late, is told where playback was then, or is now.
      if (end < mark.position - SAME_PLACE || now - due > this.#late) {
        const place = end < mark.position - SAME_PLACE && mark.began || here, gone = place.pass.iteration !== first.iteration;
        // Past the jump already, that is still to be read, and what comes after it.
        due = gone ? first.referenceEnd : place.time;
        reached = gone ? {...mark, end: true, ended: true} : markAt(layout, place.pass, place.position, {turns, end: true, ended: true});
        told ||= known();
      }
      if (told) { out.read(reached, now); this.#schedule(); return; }
    } else {
      due = next!.time;
      reached = reachedAt(layout, next!, mark);
    }
    this.#cancel = clock.schedule(due, at => {
      this.#cancel = undefined;
      if (!this.#running) return;
      const called = clock.now();
      // The clock fell far behind (a throttled page): do not play the backlog at once, rejoin the transport.
      if (called - Math.max(due, now) > this.#late) { this.#break(called); this.#schedule('late', called < first.referenceEnd ? mark : undefined); return; }
      this.#rest = undefined;
      if (over) { out.give(reached, called, momentOf()); this.#guard(() => this.#options.onEnd!(at)); }
      else if (next!.jump) {
        out.read(reached, called);
        this.#jump(due, layout);
      }
      else {
        // Handed out already, ahead of a change of rate, tempo or loop that finds it still ahead, or just before another tempo puts it ahead once more.
        const {units} = next!, had = out.known(next!, mark => mark.group?.units === units && !mark.end, halfWay(layout, reached, second)), moment = momentAt(layout, next!, reached);
        if (had) out.read(reached, called); else out.give(reached, called, moment);
        // A late event keeps its own time, so events that were due together stay apart.
        this.#emit(layout, next!, Math.max(Math.min(at, due), this.#turned), had, moment);
      }
      this.#schedule();
    });
  }

  /** The pass that reaches what was handed out, when the transport still does at the time it was handed out for, at the same rate, after a change at clock time `at`. */
  #goes(mark: Mark, now: number, at: number): TransportPass | undefined {
    const pass = this.#out.held(this.#options.time, now, at);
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

  /**
   * Hand a group to the sinks: to those that cannot take back what they were given unless they `had` it, and to the others
   * unless they still have it. Where it was `cut`, some of it was heard, and it ends when it was to.
   */
  #emit(layout: Layout, group: Group & PlaceAhead & Partial<Lent>, time: number, had: boolean, moment: number, cut = false): void {
    const {own, units, position, pass, ends, over, unheard} = group, {sinks} = this.#options, now = this.#options.clock.now();
    // In this very pass, which a change may have given another end than a jump had told them. What a change has ended by now is no longer held.
    const has = this.#lent.find(item => item.own === own && item.units === units && (item.ends === undefined || item.ends > time + SAME_MOMENT && sameEnd(item.pass, pass)));
    if (!has) this.#lent = [...this.#lent.filter(item => item.time > now - 2 * TRANSPORT_LATE_LIMIT), {own, units, position, pass, moment, time: group.time, ends, over, unheard}];
    else if (has.kept) this.#lent = this.#lent.map(item => item === has ? {...item, kept: undefined} : item);
    this.#live = true;
    for (const track of layout.sequence.tracks) {
      if (track.muted) continue;
      const sink = sinks[track.kind] ?? sinks['*'];
      if (!sink || (sink.invalidate ? has && (sink.retime || !has.kept) : had)) continue;
      const events = track.events;
      for (let index = eventIndexAt(events, units); index < events.length && events[index]!.time === units; index++) {
        const event = events[index]!, lasts = event.duration === undefined ? undefined : endOf(group, layout, units + event.duration);
        // What the loop's jump has ended is over, however little of it was heard.
        const duration = lasts === undefined ? undefined : Math.max(0, (cut || ends !== undefined ? lasts : heardTo(now, group.time, lasts)) - time);
        const played: SequencePlayedEvent = Object.freeze(duration === undefined ? {track, event, time, pass: own} : {track, event, time, duration, pass: own});
        this.#guard(() => sink.event(played));
      }
    }
  }
}

/**
 * Whether a layout has the tempo of a mark. On a map with changes the tempo in force moves as the Session passes each one,
 * and the events are placed by the map's quarters: only another map moves them there, so a note held through a change is held.
 */
const sameTempo = (mark: Pick<Mark, 'map' | 'scale'>, layout: Layout) => layout.map ? mark.map === layout.map : mark.map === undefined && mark.scale === layout.scale;

/** What began on a timeline before, laid out as `before`, where playback goes on from `there` on a layout of so many `turns`: how far from its time a group comes, and the group as it lies now. */
const laidOn = (layout: Layout, {pass}: Beginning, turns: number, before: Layout, passOf = (_item: Lent) => pass) => {
  const away = (item: Lent, own = item.own) => Math.abs(passTimeAt(passOf(item), layout.at({own, units: item.units})) - item.time);
  // At another tempo the same beat may come in another turn of its own loop, as when a loop of a bar goes twice as fast from a bar on.
  const turned = (item: Lent): Lent => {
    if (sameTempo(before, layout)) return item;
    const {positionStart, referenceStart, rate} = passOf(item), turn = layout.turn(positionStart + (item.time - referenceStart) * rate), [own = item.own] = [item.own, turn - 1, turn, turn + 1].filter(own => own >= 0 && own < turns).sort((a, b) => away(item, a) - away(item, b));
    return away(item, own) < item.moment ? {...item, own} : item;
  };
  return {away, turned};
};

/** The clock time at which an event of a group ends that lasts to `units`: as it did on a timeline before, where it was over by then, else as the group lies now. */
const endOf = (group: Group & PlaceAhead & Partial<Lent>, layout: Layout, units: number): number => group.over?.(units) ?? passTimeAt(group.pass, layout.at({own: group.own, units}));

/** When an event that lasts from `start` to `end` ends where it comes at clock time `from` only: then, and no sooner than half of it was heard, or 0.025 s. */
const heardTo = (from: number, start: number, end: number) => Math.max(end, from + Math.min(end - start, ONE_SOUND) / 2);

/** A group that a timeline is left with at clock time `at`, on which it was laid out as `layout`: what of it was over by then is as long as it was, and with `all` the rest ends then. */
const left = (group: Lent, layout: Layout, at: number, all = false): Lent =>
  ({...group, over: units => { const end = endOf(group, layout, units); return end < at ? end : all ? at : undefined; }});

/** How far the player has read on a layout, and what there is at that position. */
const markAt = (layout: Layout, pass: TransportPass, position: number, there: Pick<Mark, 'turns' | 'ended' | 'group' | 'end'>): Mark =>
  ({...there, over: layout.over(there.turns), position, units: layout.units(position), time: passTimeAt(pass, position), pass, scale: layout.scale, map: layout.map});

/** How far from its time a group can be and still be the same one: half the way to the next pass, or to the next of its `turns`, that has it as well. */
const halfWay = (layout: Layout, {position, pass, turns}: Mark, next: TransportPass | undefined) => Math.min(halfPass(next, position), turns > 1 ? layout.end * layout.scale / pass.rate / 2 : Infinity);

/** How far from its time a group that comes at a mark still is the same beat, the next one being where it is. */
const momentAt = (layout: Layout, group: Group, {position, pass, turns}: Mark) => { const then = layout.after(group, position, turns); return momentOf(then && (then.position - position) / pass.rate); };

/** The end of the last of its `turns`, told. */
const endAt = (layout: Layout, pass: TransportPass, end: number, turns: number): Mark => markAt(layout, pass, end, {turns, group: {own: turns - 1, units: layout.end}, end: true, ended: true});

/** Put at a position by a jump, it begins the sequence anew from there. */
const freshAt = (layout: Layout, position: number): Pick<Mark, 'turns' | 'ended'> => { const turns = turnsFrom(layout); return {turns, ended: layout.over(turns) < position - SAME_PLACE}; };

/** How far it has read with a group, or with a jump, that comes after `mark`. */
const reachedAt = (layout: Layout, next: (Group & PlaceAhead) | (PlaceAhead & {readonly jump: true}), {turns, ended}: Mark): Mark =>
  markAt(layout, next.pass, next.position, 'own' in next ? {turns, ended, group: {own: next.own, units: next.units}} : freshAt(layout, next.position));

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
 * this sink still holds and cancels those that have not begun; at another
 * tempo, rate or loop a note that sounds, or is about to, goes on to its new
 * end, which is why its notes say that they follow the Session. It never
 * touches another producer's notes. A note's `noteId` names its track, its
 * event and the pass of the sequence, so it is the same whenever that event is
 * played again there.
 */
export function createNoteSink(options: NoteSinkOptions): SequenceSink & {dispose(): void} {
  const {port, clock} = options;
  const sourceId = options.sourceId ?? port.id;
  const defaultDuration = options.defaultDuration ?? 0.1, defaultVelocity = options.defaultVelocity ?? 0.8;
  const pending = new Map<string, {readonly on: NoteEvent; readonly played: SequencePlayedEvent; end: number; cancel: () => void}>();
  let count = 0;
  let disposed = false;
  const release = (id: string, time: number) => {
    const held = pending.get(id);
    if (!held) return;
    pending.delete(id);
    held.cancel();
    if (port.disposed || !port.holds(id)) return;
    // One that has not begun by then is not to be heard at all, not even its release.
    port.emit({...held.on, velocity: 0, gate: held.on.time < time - SAME_MOMENT ? 'off' : 'cancel', time: Math.max(time, held.on.time)});
  };
  const endAt = (id: string, on: NoteEvent, end: number) => whenOver(clock, on.time, end, at => release(id, at));
  return {
    event(played) {
      if (disposed || port.disposed) return;
      const note = sequenceNote(played.event.value);
      if (!note) return;
      const occurrenceId = `${sourceId}-${played.track.id}-${++count}`;
      const on: NoteEvent = {
        occurrenceId, sourceId, pitch: {midi: note.pitch}, velocity: note.velocity ?? defaultVelocity,
        gate: 'on', axis: 'audio-context-seconds', time: played.time, epoch: options.epoch?.() ?? 0, follows: true,
        noteId: JSON.stringify([played.track.id, played.event.id, played.pass]),
      };
      const end = played.time + Math.max(0.001, played.duration ?? defaultDuration);
      // Its end is set first: a note whose end the clock refuses is not begun.
      pending.set(occurrenceId, {on, played, end, cancel: endAt(occurrenceId, on, end)});
      port.emit(on);
    },
    invalidate(time) {
      // What ends before a break that is told ahead ends when it was to.
      for (const [id, {end}] of [...pending]) release(id, Math.min(time, end));
    },
    retime(time, until) {
      const now = clock.now();
      for (const [id, note] of [...pending]) {
        const end = until(note.played);
        if (end === undefined || end <= now) { release(id, end === undefined ? time : now); continue; }
        // One without a duration has the end this sink gave it.
        if (end === Infinity || end === note.end) continue;
        note.cancel();
        note.end = end;
        note.cancel = endAt(id, note.on, end);
      }
    },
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
