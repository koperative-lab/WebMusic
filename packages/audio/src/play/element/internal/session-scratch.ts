// ============================================================================
// Audible scrubbing of the only player in a Session. The scratch of the player
// sounds; the Session is held, follows the gesture and plays on after it. A
// command from anywhere else ends the gesture and is carried out where that
// has come to.
// ============================================================================

import type {ModuleSession} from '@webmusic/kernel/session';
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
    if (!this.runs) return;
    this.command((session) => session.pause());
    this.seek(seconds);
  }

  /** The Session was told to play, pause, stop or seek. Returns whether by this gesture; if not, that is its end. */
  commanded(): boolean {
    if (!this.commanding) this.end();
    return this.commanding;
  }

  /** Stop the gesture where it is heard, and let the Session rest there. */
  cancel(): void { void this.gesture?.end(false); }

  /** The gesture is over; the Session is no longer its own. */
  end(): void {
    this.ended = true;
    this.cancel();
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
