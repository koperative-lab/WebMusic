// What the state of a Session does not show to the Element that owns it: what
// it was told and has not carried out yet, for it is paused while it prepares
// a start and stays where it is until a waiting seek has its turn; that it is
// over, which it notices a moment later; and that its last source has left.

import type {SessionTransport, SessionTransportEvent} from '@webmusic/kernel/session';

type Loop = {readonly startSeconds: number; readonly endSeconds: number} | null | undefined;

/** Where `seconds` lie once a Session with this `loop` has them: past its end they are in one of its passes. */
export const foldIntoLoop = (seconds: number, loop: Loop): number => loop && seconds >= loop.endSeconds
  ? loop.startSeconds + (seconds - loop.startSeconds) % (loop.endSeconds - loop.startSeconds) : seconds;

export class SessionWatch {
  /** The start that is under way, by its revision. */
  start?: number;
  private readonly starts = new Set<number>();
  private move?: {readonly revision: number; readonly seconds: number};
  private region?: {readonly revision: number; readonly loop: Loop};
  /** Its last source has come to the end, and nothing was started or moved since. */
  over = false;
  /** So has its only one, but the Session runs on because the next one is still to come. */
  idle = false;

  /** `stop` puts the Session back to its start. */
  constructor(private readonly session: SessionTransport, private readonly stop: () => void) {}

  /** A start is under way. */
  get starting(): boolean { return this.start !== undefined; }

  /** Whether a start has yet to end, be it one that another command has replaced. */
  get waits(): boolean { return this.starts.size > 0; }

  /** Whether it plays, or is about to. */
  get sounds(): boolean { return this.starting || !this.session.clock.paused && !this.over; }

  /** Its loop, once one that waits has had its turn. */
  get loop(): Loop { return this.region ? this.region.loop : this.session.snapshot.loop; }

  /** Where it stands, once a seek and a loop that wait have had their turn. The end is its start again. */
  get place(): number { return this.over || this.idle ? 0 : foldIntoLoop(this.move?.seconds ?? this.session.position, this.loop); }

  /** Nothing plays in the Session, nor is it about to come. */
  get empty(): boolean { return !this.session.participantCount && !this.session.snapshot.pendingSourceCount; }

  /** Whether the Session stands still at `seconds`, and no seek waits. */
  restsAt(seconds: number): boolean {
    return this.session.clock.paused && this.move === undefined && this.session.position === seconds;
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
      else if (type === 'pause' || type === 'stop') this.start = undefined;
      else if (type === 'seek') this.move = {revision, seconds: command.position};
      else if (type === 'loop') this.region = {revision, loop: command.loop};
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
      if (settled === this.region?.revision) this.region = undefined;
    }
  }

  /** Without a source it would count on by itself, and what comes later would sound at once, in the middle. */
  private rest(): void {
    if (!this.session.snapshot.disposed && this.empty && (this.starting || !this.restsAt(0))) this.stop();
  }
}
