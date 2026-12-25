import {createCapabilityKey, type CapabilityKey} from './capability';
import type {ModuleSession, TransportCommand} from '../session';
import {actsAt, schedulePasses} from '../session-scheduling';
import {TempoMap, barsBeatsTicksAt, type BarsBeatsTicks, type MusicalTempo, type TempoChange} from '../transport';

/** What moved a transport: the command that did, `end` when it reached its own end, or `tempo` when its tempo or meter changed. */
export type TransportChange = TransportCommand['type'] | 'end' | 'tempo';

/**
 * A stretch a transport plays without a jump: one pass of its loop, or all
 * that is ahead of one that does not loop, which ends at `Infinity`.
 */
export interface TransportPass {
  /** Which pass of the loop it is: 0 is the first, with the way into it. */
  readonly iteration: number;
  /** Clock time it begins at. */
  readonly referenceStart: number;
  /** Clock time it ends at: the loop's jump, where the next pass begins. */
  readonly referenceEnd: number;
  /** Position it begins at, in seconds. */
  readonly positionStart: number;
  /** Position it ends at. What lies there or after it is not reached in this pass. */
  readonly positionEnd: number;
  /** Position seconds in one second of the clock. */
  readonly rate: number;
}

/**
 * The Session's musical time, lent to every module of a project (DEC-077):
 * its tempo and meter, the position in bars, beats and ticks, and the audio
 * time of a Session position, for timers that follow the transport.
 */
export interface MusicalTimeSource {
  /** Current tempo and meter. */
  tempo(): MusicalTempo;
  /** Whether the Session is playing. */
  playing(): boolean;
  /** Session position in seconds now. */
  position(): number;
  /** Bars, beats and ticks now. */
  barsBeatsTicks(): BarsBeatsTicks;
  /**
   * AudioContext time at which the pass now playing reaches a Session
   * position, reckoned on past either end of it; undefined while paused. A
   * loop ends the pass: `passes` says whether a position is reached, and when.
   */
  timeAt(position: number): number | undefined;
  /**
   * The passes the Session plays from clock time `from` on, one after another:
   * one without an end where it does not loop, none while it is paused, and as
   * many as are read where it loops. A source that never loops leaves it out;
   * one that loops without it calls its listeners at each jump.
   */
  passes?(from: number): Iterable<TransportPass>;
  /**
   * Called each time a command has moved the Session — play, pause, stop,
   * seek, rate, loop —, when it reached its end and after a change of tempo,
   * with what it was, and the clock time at which it was, `at`: what playback
   * came to before that time is as it was. A command that a message brings is
   * for the message's time, which may lie a moment ahead, or ago. Both are
   * undefined from a source that does not say. A Session that a stream keeps
   * waiting, at its start or for want of data, says `pause`, and `play` once it
   * goes on, or steps to the place the stream plays. A loop's own jump is not
   * called out: `passes` has it ahead of time.
   */
  subscribe(listener: (change?: TransportChange, at?: number) => void): () => void;
  /**
   * Change the Session's tempo or meter (DEC-108), as a metronome a person
   * taps or types into does. Present where whoever runs the Session lets its
   * modules change it — a project runtime does, saving the tempo with the
   * project — and absent where the tempo is only read. `at` is the clock time
   * it is for, where a message brings it: it has passed, or comes within a tenth
   * of a second; one further ahead means now, as it does for the Session's `pause`.
   */
  setTempo?(tempo: MusicalTempoEdit, at?: number): void;
  /**
   * The Session's tempo map (DEC-143): its downbeat and changes, through
   * which bars, beats and grid lines are found. One tempo from position 0
   * when the Session has no changes.
   */
  map?(): TempoMap;
}

/**
 * A change of the Session's tempo: its tempo and meter, and — where whoever
 * runs the Session keeps a tempo map (DEC-143, DEC-145) — its downbeat and its
 * changes, which an arrangement's tempo lane edits. What is not given stays.
 */
export type MusicalTempoEdit = Partial<MusicalTempo> & {readonly anchor?: number; readonly changes?: readonly TempoChange[]};

/** The capability a context lends its musical time under: tempo, meter and position over its Session. */
export const MUSICAL_TIME: CapabilityKey<MusicalTimeSource> = /* @__PURE__ */ createCapabilityKey<MusicalTimeSource>('webmusic.musical-time', {shared: true});

/** A musical-time source over a Session; `notify()` reports a tempo change, and `setTempo` makes one when given. */
export function createMusicalTimeSource(session: ModuleSession, tempo: () => MusicalTempo,
  setTempo?: (tempo: MusicalTempoEdit) => void, map?: () => TempoMap): MusicalTimeSource & {notify(change?: TransportChange): void} {
  // With a map, the tempo now is the one in force where the Session is, and bars count through its changes.
  const tempoNow = map ? () => map().tempoAt(session.position) : tempo;
  const mapOf = map ?? (() => new TempoMap(tempo()));
  const listeners = new Set<(change?: TransportChange, at?: number) => void>();
  const tell = (change?: TransportChange, at?: number) => { for (const listener of [...listeners]) { try { listener(change, at); } catch { /* Observers cannot stop a command or a tempo change. */ } } };
  // The passes are the ones the Session's own players play.
  const passes = (from: number) => schedulePasses(session.scheduling.snapshot, from);
  // The time a change of tempo is for: whoever makes it reports it while it is being made. Without one it is now, and
  // never before the last command to the Session.
  let made: number | undefined, commanded = Number.NEGATIVE_INFINITY;
  let release: (() => void) | undefined;
  const follow = () => {
    let subscribed = false, jumped: TransportChange | undefined;
    // The scheduling says when a command begins and when it has moved the Session, before any player follows. A command that
    // another overtakes says only that it begins: when it was a jump, the next notice is that jump's.
    const end = session.scheduling.subscribe(({type, cause, at, snapshot}) => {
      if (!subscribed) return;
      if (type === 'invalidate') { if (cause === 'stop' || cause === 'seek' && jumped !== 'stop') jumped = cause; return; }
      // What stands still for a stream is paused, whoever asked for it to play, and starts when the stream does.
      const moved = cause !== 'play' && cause !== 'waiting' ? cause : snapshot.paused ? 'pause' : 'play';
      const change = jumped ?? moved ?? (session.snapshot.ended ? 'end' : undefined);
      jumped = undefined;
      commanded = at ?? commanded;
      tell(change, at);
    });
    subscribed = true;
    return end;
  };
  return {
    tempo: tempoNow,
    map: mapOf,
    playing: () => !session.snapshot.paused,
    position: () => session.position,
    barsBeatsTicks: () => map ? map().barsBeatsTicksAt(session.position) : barsBeatsTicksAt(session.position, tempo()),
    timeAt(position: number) {
      const [pass] = passes(session.scheduling.snapshot.referenceTime);
      return pass && pass.referenceStart + (position - pass.positionStart) / pass.rate;
    },
    passes,
    subscribe(listener: (change?: TransportChange, at?: number) => void) {
      listeners.add(listener);
      release ??= follow();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) { release?.(); release = undefined; }
      };
    },
    notify: (change: TransportChange = 'tempo') => tell(change, change === 'tempo' ? Math.max(made ?? session.scheduling.snapshot.referenceTime, commanded) : undefined),
    ...(setTempo ? {setTempo(tempo: MusicalTempoEdit, at?: number) {
      const before = made;
      made = at === undefined ? undefined : actsAt(session.scheduling.snapshot.referenceTime, at);
      try { setTempo(tempo); } finally { made = before; }
    }} : {}),
  };
}
