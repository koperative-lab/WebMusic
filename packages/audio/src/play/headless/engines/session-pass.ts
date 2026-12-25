import type {SessionSchedulingBinding, SessionSchedulingEvent} from '@webmusic/kernel/session';

/** Positions closer than this, in seconds, are the same place: they are read back from a clock. A Session finds its end that much before it. */
export const SAME_PLACE = 1e-6;

/** What a clip gives from an anchor on: nothing, the rest of it once, or its part of every pass of a loop. */
export type SessionPart = 'none' | 'once' | 'loop';

/**
 * One clip on the schedule of a Session, which may last longer than the clip. It
 * is started only where something of it is left, and each start that reaches its
 * end tells it once: an anchor that finds the position behind the end is as good a
 * witness as the browser, whose own word comes late or, for a source that was
 * stopped by the next command, never.
 */
export class SessionPass {
  /** It was started and has not told its end. */
  private open = false;
  /** It had played to its end when its last anchor was taken back. */
  private over = false;

  constructor(private readonly duration: number, private readonly ended: () => void) {}

  /** Read an event of the schedule, in order; answers what is to sound from there on. */
  follow(binding: SessionSchedulingBinding, {type, snapshot}: SessionSchedulingEvent): SessionPart {
    const {loop, paused, holding, originTime, referenceTime} = snapshot;
    const position = binding.positionAt(holding ? Math.max(referenceTime, originTime) : referenceTime);
    const loops = loop !== null && loop.endSeconds > 0 && loop.startSeconds < this.duration - SAME_PLACE;
    const behind = position >= this.duration - SAME_PLACE;
    if (type !== 'anchor' || snapshot.phase !== 'ready') {
      if (this.open && !paused && !loops && behind) this.over = true;
      return 'none';
    }
    if (this.over && this.finish()) this.ended();
    if (paused) { this.open = false; return 'none'; }
    // Moved behind its end it is over.
    if (behind && !loops && this.finish()) this.ended();
    // A loop that ends before the clip begins never comes to it.
    if (!loops && (behind || loop !== null && loop.endSeconds <= 0)) return 'none';
    this.open = true;
    return loops ? 'loop' : 'once';
  }

  /** The browser or the processor says that it has played out. False when an anchor found that first. */
  finish(): boolean {
    const {open} = this;
    this.open = this.over = false;
    return open;
  }
}
