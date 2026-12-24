// SequencePlayer (DEC-095): plays a sequence against a borrowed transport.
// It reads positions from a time source (a Session's musical time), asks a
// borrowed clock to call it shortly before each event is due, and hands the
// events to sinks with their exact time. It makes no sound and owns no clock.
//
// Ownership: the player owns its subscription to the time source, the one
// clock event it has pending and nothing else. Sinks, the clock, the time
// source and the sequence are borrowed.

import {NoteOutputPort, type NoteEvent} from '../module/note-port';
import {message, floatAtom, parseMessage, type Message} from '../module/message';
import {TICKS_PER_QUARTER, type MusicalTempo, type TempoMap} from '../transport';
import {eventIndexAt, sequenceEnd, sequenceNote, sequenceSeconds, type Sequence, type SequenceEvent, type SequenceTrack} from './data';

/** What the player reads time from. A Kernel `MusicalTimeSource` is one. */
export interface SequenceTimeSource {
  tempo(): MusicalTempo;
  /** The Session's tempo map (DEC-143): a sequence in ticks follows its changes. */
  map?(): TempoMap;
  playing(): boolean;
  /** Transport position in seconds. */
  position(): number;
  /** Clock time at which the transport reaches `position`; undefined while it is not playing. */
  timeAt(position: number): number | undefined;
  /** Notified after play, pause, seek, a loop jump and a tempo change. */
  subscribe(listener: () => void): () => void;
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
  /** The event's duration in clock seconds, at the transport's current tempo and rate. */
  readonly duration?: number;
  /** How many times the sequence had looped before this event; 0 on the first pass. */
  readonly pass: number;
}

/** Where a `SequencePlayer` sends the events of a track kind, and what it releases when the timeline breaks. */
export interface SequenceSink {
  event(played: SequencePlayedEvent): void;
  /**
   * The timeline broke at clock time `time` (pause, seek, loop jump, tempo
   * change, stop): release what is sounding and drop what was scheduled.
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
  /** Repeat from the start when the sequence ends. Default false. */
  loop?: boolean;
  /** Transport position, in seconds, at which the sequence begins. Default 0. */
  offset?: number;
  /** Called once when a sequence that does not loop reaches its end, with the clock time. */
  onEnd?(time: number): void;
  /** Receives a sink's or callback's failure; playback continues. */
  onError?(error: unknown): void;
  /**
   * After the timeline breaks, events that started up to this many seconds
   * before the new position still play, at once. Default 0.02.
   */
  catchUp?: number;
}

/** How far behind the clock a continuing event may be before the player rejoins the transport instead. */
const LATE_LIMIT = 0.1;

/** The last event group handed out, used to continue without repeating or skipping. */
interface Mark { pass: number; time: number; position: number; when: number; scale: number; map?: TempoMap; fired: number }

/** Plays a sequence against a borrowed transport (DEC-095): it reads positions from a time source, asks a borrowed clock to call it shortly before each event is due, and hands the events to sinks with their exact time. It makes no sound and owns no clock. */
export class SequencePlayer {
  readonly #options: SequencePlayerOptions;
  readonly #catchUp: number;
  #loop: boolean;
  #offset: number;
  #running = false;
  #disposed = false;
  #cancel: (() => void) | undefined;
  #release: (() => void) | undefined;
  #mark: Mark | undefined;
  /** Whether sinks may hold work from a timeline that is still current. */
  #live = false;
  #ended = false;
  /** Where the transport stood when it was last seen not playing. */
  #pausedAt: number | undefined;

  constructor(options: SequencePlayerOptions) {
    if (typeof options?.read !== 'function') throw new TypeError('A sequence player needs read().');
    if (!options.time || !options.clock || !options.sinks) throw new TypeError('A sequence player needs a time source, a clock and sinks.');
    const offset = options.offset ?? 0, catchUp = options.catchUp ?? 0.02;
    if (!Number.isFinite(offset)) throw new RangeError('offset must be finite.');
    if (!(catchUp >= 0) || !Number.isFinite(catchUp)) throw new RangeError('catchUp must be a finite number that is not negative.');
    this.#options = options;
    this.#loop = options.loop ?? false;
    this.#offset = offset;
    this.#catchUp = catchUp;
  }

  /** True between `start()` and `stop()`. */
  get running(): boolean { return this.#running; }
  /** True once `dispose()` has run. */
  get disposed(): boolean { return this.#disposed; }
  /** Whether it plays the sequence again from its start when it reaches its length. */
  get loop(): boolean { return this.#loop; }
  set loop(value: boolean) { this.#alive(); if (this.#loop === value) return; this.#loop = value; this.#ended = false; if (this.#running) this.#schedule(); }
  /** The transport position, in seconds, at which the sequence begins. */
  get offset(): number { return this.#offset; }
  set offset(value: number) {
    this.#alive();
    if (!Number.isFinite(value)) throw new RangeError('offset must be finite.');
    if (this.#offset === value) return;
    this.#offset = value;
    this.#break();
    if (this.#running) this.#schedule();
  }

  /** Follow the transport: events play while it plays. Starting twice changes nothing. */
  start(): void {
    this.#alive();
    if (this.#running) return;
    this.#running = true;
    this.#release = this.#options.time.subscribe(() => { if (this.#running) this.#schedule(); });
    this.#schedule();
  }

  /** Stop following the transport and release what the sinks hold. */
  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#release?.(); this.#release = undefined;
    this.#cancel?.(); this.#cancel = undefined;
    this.#break();
  }

  /** The sequence changed: schedule again from what `read()` returns now. Sounding events finish. */
  refresh(): void {
    this.#alive();
    this.#ended = false;
    if (this.#running) this.#schedule();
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

  /** Forget the continuation point and tell the sinks the timeline broke. */
  #break(): void {
    this.#mark = undefined;
    this.#ended = false;
    if (!this.#live) return;
    this.#live = false;
    const now = this.#options.clock.now();
    for (const sink of new Set(Object.values(this.#options.sinks))) this.#guard(() => sink.invalidate?.(now));
  }

  #schedule(): void {
    this.#cancel?.(); this.#cancel = undefined;
    const {time, clock} = this.#options;
    if (!this.#running) { this.#break(); return; }
    if (!time.playing()) { this.#pausedAt = time.position(); this.#break(); return; }
    // Resuming where it paused repeats nothing; any other break may arrive a moment late.
    const resumed = this.#pausedAt !== undefined && Math.abs(time.position() - this.#pausedAt) < 1e-6;
    this.#pausedAt = undefined;
    let sequence: Sequence;
    try { sequence = this.#options.read(); } catch (error) { this.#guard(() => { throw error; }); return; }
    const scale = sequenceSeconds(sequence, 1, time.tempo());
    const end = sequenceEnd(sequence);
    // Ticks follow the tempo map's changes (DEC-143): positions are found through its quarters, from where the sequence starts.
    const map = sequence.unit === 'ticks' ? time.map?.() : undefined;
    const curved = map && !map.simple ? map : undefined;
    const start = curved ? curved.quarterAt(this.#offset) : 0;
    const positionOf = (units: number) => curved ? curved.secondsAtQuarter(start + units / TICKS_PER_QUARTER) : this.#offset + units * scale;
    const unitsAt = (position: number) => curved ? (curved.quarterAt(position) - start) * TICKS_PER_QUARTER : (position - this.#offset) / scale;
    const length = positionOf(end) - this.#offset;
    // A loop shorter than a millisecond would never let the clock catch up.
    const looping = this.#loop && length >= 0.001;

    // Continue after the last group only if the transport still maps it to the same instant.
    const mark = this.#mark;
    let recent: Mark | undefined;
    if (mark) {
      const when = time.timeAt(mark.position);
      // On a map with changes the tempo in force moves as the Session passes each one, and the events are placed by the
      // map's quarters: only another map breaks the timeline there, so a note held through a change is held.
      const retimed = curved ? mark.map !== curved : mark.map !== undefined || mark.scale !== scale;
      if (when === undefined || Math.abs(when - mark.when) > 1e-4 || retimed) { recent = mark; this.#break(); }
    }

    let pass: number, cursor: number, inclusive: boolean, exact: number;
    if (this.#mark) {
      pass = this.#mark.pass; cursor = this.#mark.time; inclusive = false; exact = cursor;
    } else {
      const local = unitsAt(time.position());
      pass = looping && local > 0 ? Math.floor(local / end) : 0;
      const within = Math.max(0, local - pass * end);
      exact = within;
      // A group that just started still plays; one this player already handed out does not.
      cursor = Math.max(0, within - (resumed ? 0 : this.#catchUp / scale) - 1e-9);
      inclusive = true;
    }

    let next = this.#next(sequence, cursor, inclusive, end);
    if (next !== undefined && recent && next < exact - 1e-9 && next === recent.time && clock.now() - recent.fired < this.#catchUp) {
      next = this.#next(sequence, next, false, end);
    }
    if (next === undefined && looping) {
      const wrapped = this.#next(sequence, 0, true, end);
      if (wrapped === undefined) return;
      pass++; next = wrapped;
    }
    if (next === undefined) {
      // Nothing left: tell the owner once when the end passes.
      if (this.#ended || !this.#options.onEnd) return;
      const when = time.timeAt(this.#offset + length);
      if (when === undefined) return;
      this.#cancel = clock.schedule(when, at => {
        this.#cancel = undefined;
        if (!this.#running || this.#ended) return;
        this.#ended = true;
        this.#guard(() => this.#options.onEnd!(at));
      });
      return;
    }

    const at = next, position = positionOf(pass * end + at);
    const when = time.timeAt(position);
    if (when === undefined) return;
    // The clock fell far behind (a throttled page): do not play the backlog at once, rejoin the transport.
    if (this.#mark && clock.now() - when > LATE_LIMIT) { this.#break(); this.#schedule(); return; }
    const group = pass;
    // A late event keeps its own time, so events that were due together stay apart.
    this.#cancel = clock.schedule(when, fired => {
      this.#cancel = undefined;
      if (!this.#running) return;
      if (clock.now() - when > LATE_LIMIT) { this.#break(); this.#schedule(); return; }
      this.#mark = {pass: group, time: at, position, when, scale, ...(curved ? {map: curved} : {}), fired: clock.now()};
      this.#live = true;
      this.#emit(sequence, at, fired, group, position, units => positionOf(group * end + units) - position, scale);
      this.#schedule();
    });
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

  #emit(sequence: Sequence, at: number, fired: number, pass: number, position: number, after: (units: number) => number, scale: number): void {
    const {time, sinks} = this.#options;
    for (const track of sequence.tracks) {
      if (track.muted) continue;
      const sink = sinks[track.kind] ?? sinks['*'];
      if (!sink) continue;
      const events = track.events;
      for (let index = eventIndexAt(events, at); index < events.length && events[index]!.time === at; index++) {
        const event = events[index]!;
        let duration: number | undefined;
        if (event.duration !== undefined) {
          const until = time.timeAt(position + after(at + event.duration));
          const from = time.timeAt(position);
          duration = until !== undefined && from !== undefined ? Math.max(0, until - from) : event.duration * scale;
        }
        const played: SequencePlayedEvent = Object.freeze(duration === undefined ? {track, event, time: fired, pass} : {track, event, time: fired, duration, pass});
        this.#guard(() => sink.event(played));
      }
    }
  }
}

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
