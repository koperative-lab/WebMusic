// What the state of a Session does not show to the Element that owns it: what
// it was told and has not carried out yet, for it is paused while it prepares
// a start and stays where it is until a waiting seek has its turn; that it is
// over, which it notices a moment later; and that its last source has left.
// It is paused as well while a stream has no data, but that goes on by itself:
// here it counts as playing.

import type {ModuleSession, SessionTransport, SessionTransportEvent, SessionTransportSnapshot} from '@webmusic/kernel/session';

/** Whether a stream that has run out of data holds the Session up. A start that is not heard yet is a command that is still under way. */
const stalls = ({waiting, pending}: SessionTransportSnapshot): boolean => waiting === true && !pending;

/** Whether a Session plays: its clock runs, or stands still until a stream has data again. */
export const plays = (session: ModuleSession): boolean => !session.clock.paused || stalls(session.snapshot);

export class SessionWatch {
  /** The start that is under way, by its revision. */
  start?: number;
  private readonly starts = new Set<number>();
  private move?: {readonly revision: number; readonly seconds: number};
  /** Its last source has come to the end, and nothing was started or moved since. */
  over = false;
  /** So has its only one, but the Session runs on because the next one is still to come. */
  idle = false;
  /** It stands still until a stream has data again. */
  stalled = false;
  /** Where it stands still, by the last event: a seek during a start, or a start at the end, puts it elsewhere before it is told. */
  private stood?: number;

  /** `stop` puts the Session back to its start. */
  constructor(private readonly session: SessionTransport, private readonly stop: () => void) {}

  /** A start is under way. */
  get starting(): boolean { return this.start !== undefined; }

  /** Whether a start has yet to end, be it one that another command has replaced. */
  get waits(): boolean { return this.starts.size > 0; }

  /** Whether it runs on in silence: its only source is over, and it goes on with the next one once that has come. */
  get awaitsNext(): boolean { return this.idle && !this.session.clock.paused && this.session.snapshot.pendingSourceCount > 0; }

  /** Whether it plays, or is about to. */
  get sounds(): boolean { return this.starting || !this.over && (this.stalled || !this.session.clock.paused); }

  /** Where it stands, once a seek that waits has had its turn. The end is its start again. */
  get place(): number {
    const {clock, position} = this.session;
    return this.over || this.idle ? 0 : this.move?.seconds ?? (clock.paused ? this.stood : undefined) ?? position;
  }

  /** Nothing plays in the Session, nor is it about to come. */
  get empty(): boolean { return !this.session.participantCount && !this.session.snapshot.pendingSourceCount; }

  /** Whether the Session stands still at `seconds`, and no seek waits. */
  restsAt(seconds: number): boolean {
    return this.session.clock.paused && !this.stalled && this.move === undefined && this.session.position === seconds;
  }

  /** A source has come to its end after `seconds`. With that the Session is over, unless it loops, has a longer source or waits for the next one. */
  end(seconds: number): void {
    const {loop, durationSeconds, pendingSourceCount} = this.session.snapshot;
    this.over = !loop && durationSeconds !== null && seconds >= durationSeconds;
    this.idle = !loop && pendingSourceCount > 0 && this.session.participantCount === 1;
  }

  /** Take in every event of the Session, in its order. */
  hear(event: SessionTransportEvent): void {
    if (event.type === 'participants') {
      // What takes the place of the last source in the same turn goes on with the Session.
      if (this.empty) queueMicrotask(() => { this.rest(); });
    } else if (event.type === 'invalidate') {
      const {command, revision} = event, {type} = command;
      if (type === 'play') { this.start = revision; this.starts.add(revision); }
      else if (type === 'pause' || type === 'stop') { this.start = undefined; this.stalled = false; }
      else if (type === 'seek') this.move = {revision, seconds: command.position};
      // A stop comes after a seek that still waits, and leaves nothing of it.
      if (type === 'stop' && this.move) this.move = {...this.move, seconds: 0};
      if (type === 'play' || type === 'stop' || type === 'seek') this.over = this.idle = false;
    } else if (event.type === 'source-error') {
      // Every start that waits for its sources fails with one of them.
      this.start = undefined;
    } else {
      const settled = event.type === 'commit' ? event.commit.revision : event.type === 'error' ? event.revision : undefined;
      if (settled !== undefined) this.starts.delete(settled);
      if (settled === this.start) this.start = undefined;
      if (settled === this.move?.revision) this.move = undefined;
    }
    // A command that begins has changed the state already: what it finds was told before it.
    if (event.type !== 'invalidate') this.stalled = stalls(event.snapshot);
    this.stood = this.session.clock.paused && !(event.type === 'invalidate' && event.command.type === 'stop') ? this.session.position : undefined;
  }

  /** Without a source it would count on by itself, and what comes later would sound at once, in the middle. */
  private rest(): void {
    if (!this.session.snapshot.disposed && this.empty && (this.starting || !this.restsAt(0))) this.stop();
  }
}
