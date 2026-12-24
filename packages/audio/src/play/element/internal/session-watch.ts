// What the state of a Session does not show to the Element that owns it: what
// it was told and has not carried out yet, for it is paused while it prepares
// a start and stays where it is until a waiting seek has its turn; and that
// its last source has left.

import type {SessionTransport, SessionTransportEvent} from '@webmusic/kernel/session';

export class SessionWatch {
  private start?: number;
  private move?: number;

  /** `stop` puts the Session back to its start. */
  constructor(private readonly session: SessionTransport, private readonly stop: () => void) {}

  /** A start is under way. */
  get starting(): boolean { return this.start !== undefined; }

  /** Nothing plays in the Session, nor is it about to come. */
  get empty(): boolean { return !this.session.participantCount && !this.session.snapshot.pendingSourceCount; }

  /** Whether the Session stands still at `seconds`, and no seek waits. */
  restsAt(seconds: number): boolean {
    return this.session.clock.paused && this.move === undefined && this.session.position === seconds;
  }

  /** Take in every event of the Session, in its order. */
  hear(event: SessionTransportEvent): void {
    if (event.type === 'participants') {
      // What takes the place of the last source in the same turn goes on with the Session.
      if (this.empty) queueMicrotask(() => { this.rest(); });
    } else if (event.type === 'invalidate') {
      const {type} = event.command;
      if (type === 'play') this.start = event.revision;
      else if (type === 'pause' || type === 'stop') this.start = undefined;
      else if (type === 'seek') this.move = event.revision;
    } else if (event.type === 'source-error') {
      // Every start that waits for its sources fails with one of them.
      this.start = undefined;
    } else {
      const settled = event.type === 'commit' ? event.commit.revision : event.type === 'error' ? event.revision : undefined;
      if (settled === this.start) this.start = undefined;
      if (settled === this.move) this.move = undefined;
    }
  }

  /** Without a source it would count on by itself, and what comes later would sound at once, in the middle. */
  private rest(): void {
    if (!this.session.snapshot.disposed && this.empty && (this.starting || !this.restsAt(0))) this.stop();
  }
}
