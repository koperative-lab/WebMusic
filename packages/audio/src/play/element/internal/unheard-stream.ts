// ============================================================================
// A stream that plays unheard beside the engine it is to take over from, and
// has to be where the Session is. It is heard only some time after it was put
// somewhere, when the Session is further on: how long that takes differs from
// one browser to the next and is learnt by trying. And it halts whenever its
// data do not come.
// ============================================================================

import type {ModuleSession} from '@webmusic/kernel/session';
import type {AudioPlayer} from '../../headless/audio-player';

/** How far, in seconds, a stream may be from the Session when it joins. */
const IN_STEP_SECONDS = 0.03;
/** A stream further away than this, in seconds, plays another place. */
const ASTRAY_SECONDS = 0.25;
/** One that is behind for longer than this, in seconds, has waited for its data. */
const LONGEST_LEAD_SECONDS = 1;
/** How often a stream is put in its place until it counts as one that cannot be; halfway, near is good enough. */
const ATTEMPTS = 8;

export class UnheardStream {
  /** How often it was put somewhere since it was last in its place, or the Session last got a command. */
  attempts = 0;
  /** Seconds that pass between putting it somewhere and hearing it there. */
  private lead = 0;
  /** Where it was put: its clock shows that until it plays there. */
  private place?: number;
  /** The last command the Session had got by then. */
  private revision?: number;

  constructor(private readonly player: AudioPlayer, private readonly session: ModuleSession) {}

  /** Whether it plays. Until it does where it was put its clock stands, and what it played before may ring on. */
  get arrived(): boolean {
    return this.place === undefined || Math.abs(this.player.seconds - this.place) > 0.01;
  }

  /** Put it where the Session will be once it is heard there. */
  put(): void {
    const {position, clock: {rate}, snapshot: {revision}} = this.session;
    this.attempts += 1;
    this.revision = revision;
    this.place = position + this.lead * rate;
    this.player.seek(this.place);
  }

  /** Whether it is in step with the Session, or as near to that as it gets. */
  isInStep(): boolean {
    return this.isWithin(this.attempts < ATTEMPTS / 2 ? IN_STEP_SECONDS : ASTRAY_SECONDS);
  }

  /** Whether it goes on where the Session is. One that ran out of data goes on where that was, and is put in its place again. */
  keepsUp(): boolean {
    if (this.isWithin(ASTRAY_SECONDS)) return true;
    this.put();
    return false;
  }

  /** How many seconds of the clip it is behind the Session; in a loop, the shorter way round. */
  private get behind(): number {
    const {position, snapshot: {loop}} = this.session, behind = position - this.player.seconds;
    if (!loop) return behind;
    const pass = loop.endSeconds - loop.startSeconds;
    return behind - Math.round(behind / pass) * pass;
  }

  private isWithin(seconds: number): boolean {
    const {player, behind, session: {clock, snapshot}} = this;
    const within = Math.abs(behind) <= seconds;
    if (within || snapshot.revision !== this.revision) this.attempts = 0;
    else if (this.attempts >= ATTEMPTS) throw new Error(`The ${player.timingCapabilities.engine} engine does not play from where the clip is.`);
    else if (Math.abs(player.seconds - this.place!) <= ASTRAY_SECONDS) {
      // It went where it was put, and only just: so much longer does it take to be heard.
      const lead = this.lead + behind / clock.rate;
      if (Math.abs(lead) <= LONGEST_LEAD_SECONDS) this.lead = Math.max(0, lead);
    }
    return within;
  }
}
