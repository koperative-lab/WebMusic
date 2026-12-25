// ============================================================================
// Audible scrubbing of the only player in a Session. The scratch of the player
// sounds; the Session is held, follows the gesture and plays on after it. A
// command from anywhere else ends the gesture and is carried out where that
// is heard.
// ============================================================================

import type {ModuleSession, SessionTransportEvent} from '@webmusic/kernel/session';
import type {AudioScratchSession, ScratchHost} from '../../headless/player';

/** What a gesture needs of the Element whose Session it holds. */
export interface SessionScratchOwner {
  readonly session: ModuleSession;
  /** Whether the Session plays, or is about to. */
  sounds(): boolean;
  seek(seconds: number): void;
  /** Give the Session a command, and report its failure. */
  command(run: (session: ModuleSession) => Promise<unknown>): void;
}

export class SessionScratch implements ScratchHost {
  /** The gesture, once the player has begun it. */
  gesture?: AudioScratchSession;
  private commanding = false;
  private ended = false;
  /** Where the gesture was heard when it ended. */
  private heard?: number;
  /** The command from elsewhere that ended it and names no place. The Session has gone ahead to the end of the run-out by then. */
  private left?: {readonly revision: number; readonly seconds: number};

  constructor(private readonly owner: SessionScratchOwner) {}

  get rate(): number { return this.owner.session.clock.rate; }
  get loop(): boolean | {start: number; end: number} {
    const {loop} = this.owner.session.snapshot;
    return loop ? {start: loop.startSeconds, end: loop.endSeconds} : false;
  }

  hold(): boolean {
    const sounds = this.owner.sounds();
    if (this.runs) this.command((session) => session.pause());
    return sounds;
  }
  seek(seconds: number): void { this.run(() => this.owner.seek(seconds)); }
  play(seconds: number, when?: number): void {
    this.seek(seconds);
    this.command((session) => session.play(when));
  }
  rest(seconds: number): void {
    this.heard = seconds;
    if (!this.runs) return;
    this.command((session) => session.pause());
    this.seek(seconds);
  }

  /** The Session was told to play, pause, stop or seek. Returns whether by this gesture; if not, that is its end. */
  commanded({command: {type}, revision}: Extract<SessionTransportEvent, {type: 'invalidate'}>): boolean {
    if (this.commanding) return true;
    // A second command in the same turn finds the gesture over, and the place not yet returned to.
    const seconds = this.end() ?? this.left?.seconds;
    this.left = seconds !== undefined && (type === 'play' || type === 'pause') ? {revision, seconds} : undefined;
    return false;
  }

  /** The Session has carried out a command. After the one that ended the gesture it goes to where that was heard. */
  settled({commit}: Extract<SessionTransportEvent, {type: 'commit'}>): void {
    const {left} = this;
    if (commit.revision !== left?.revision) return;
    this.left = undefined;
    if (commit.status === 'committed' && this.owner.session.position !== left.seconds) this.owner.seek(left.seconds);
  }

  /** Stop the gesture where it is heard, and let the Session rest there. */
  cancel(): void { void this.gesture?.end(false); }

  /** The gesture is over; the Session is no longer its own. Returns where it was heard, if it was still under way. */
  end(): number | undefined {
    this.ended = true;
    this.heard = undefined;
    this.cancel();
    return this.heard;
  }

  /** The Session plays, or a start of it is under way. */
  private get runs(): boolean { return this.owner.sounds() || !this.owner.session.clock.paused; }

  private command(run: (session: ModuleSession) => Promise<unknown>): void { this.run(() => this.owner.command(run)); }

  private run(command: () => void): void {
    if (this.ended) return;
    this.commanding = true;
    try { command(); } finally { this.commanding = false; }
  }
}
