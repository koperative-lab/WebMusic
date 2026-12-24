// ============================================================================
// Another engine for the clip that plays. What it needs first may take long:
// the stretch engine analyses the whole clip, a stream has to arrive. So the
// player with the next engine is prepared beside the one that sounds, joins
// the Session unheard at the place where that one is, and takes over once it
// can be heard. If it cannot be prepared the last one stays; it has not
// stopped meanwhile.
// ============================================================================

import type {ModuleSession, SessionParticipantLease} from '@webmusic/kernel/session';
import type {AudioPlayer} from '../../headless/audio-player';

/** Milliseconds between two looks at the engines. */
const LOOK_MS = 20;
/** A level below −80 dB counts as silence. */
const SILENCE = 1e-4;
/** After so many seconds of silence nobody hears which engine plays. */
const SILENT_SECONDS = 0.5;
/** So many seconds without a sound, and an engine will give none; one that keeps halting for so long is as good as it gets. */
const PATIENCE_SECONDS = 5;
/** How far, in seconds, a stream may be from the last engine when it joins. */
const IN_STEP_SECONDS = 0.03;
/** A stream that a Session still puts in step halts again within so many seconds. */
const STEADY_SECONDS = 0.5;

/** Whether `player`, a member of `session`, sounds or is about to: that runs, and the clip is not over. A stream halts for a moment when it is put in step. */
export const soundsIn = (session: ModuleSession, player: AudioPlayer): boolean =>
  !session.clock.paused && (player.playing || session.position < player.duration);

/** What a change of engine needs of the Element that makes it. */
export interface EngineChangeHost {
  /** The Session the last player sounds in. */
  readonly session: ModuleSession;
  /** The Element's membership in it. */
  membership(): SessionParticipantLease | undefined;
  /** Make the next player a member too. Undefined when that failed, which has been reported. */
  join(): SessionParticipantLease | undefined;
  /** The next player is the Element's from now on: a member already, or to be made one while nothing plays. */
  adopt(membership: SessionParticipantLease | undefined): void;
  /** The last player stays, for this reason if it has not been told yet. */
  failed(error?: unknown): void;
  /** The change is over, however it went. */
  ended(): void;
  report(error: unknown): void;
}

export class EngineChange {
  /** The player that goes when the change ends, with its membership: the next one, and once that has taken over the last one. */
  private leaving: {player: AudioPlayer; membership?: SessionParticipantLease};
  private timer?: ReturnType<typeof setTimeout>;
  private ended = false;

  /** `next` already plays into the output of `last`, unheard. */
  constructor(private readonly last: AudioPlayer, readonly next: AudioPlayer, private readonly host: EngineChangeHost) {
    this.leaving = {player: next};
    void this.run();
  }

  /** How many members of the Session this Element has. */
  get members(): number { return this.leaving.membership ? 2 : 1; }

  /** End it now, whoever has to go. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    const {player, membership} = this.leaving;
    for (const release of [() => membership?.release(), () => player.dispose()]) {
      try { release(); } catch (error) { this.host.report(error); }
    }
    this.host.ended();
  }

  private async run(): Promise<void> {
    const {last, next, host} = this;
    try {
      await next.preload();
      do {
        // A scratch of the last engine holds the Session, which rests or goes on after it.
        while (!this.ended && last.scratching) await this.look();
        if (next.timingCapabilities.engine === 'media' && !this.leaving.membership) await this.tryOut();
        if (this.sounding) {
          const membership = this.leaving.membership ??= host.join();
          if (!membership) { this.fail(); return; }
          await membership.ready;
          await this.heard(next.timingCapabilities.sharedSessionClock ? 0 : STEADY_SECONDS);
          await this.playedOut();
        }
      } while (!this.ended && last.scratching);
    } catch (error) {
      if (!this.ended) this.fail(error);
      return;
    }
    if (!this.ended) this.takeOver();
  }

  private fail(error?: unknown): void {
    this.end();
    this.host.failed(error);
  }

  /** There is something to keep going. */
  private get sounding(): boolean {
    return !this.ended && soundsIn(this.host.session, this.last);
  }

  /**
   * A stream can fail after it was opened, and one that fails as it joins
   * would stop the Session. So it plays for itself first, unheard, until it is
   * in step with the last engine.
   */
  private async tryOut(): Promise<void> {
    const {last, next} = this;
    let ahead = 0;
    for (let attempt = 0; attempt < 3 && this.sounding; attempt += 1) {
      next.setRate(this.host.session.clock.rate);
      next.seek(last.seconds + ahead);
      await next.play();
      await this.heard(0, true);
      const behind = last.seconds - next.seconds;
      if (Math.abs(behind) <= IN_STEP_SECONDS) return;
      ahead += behind;
    }
  }

  /**
   * Settles once the next engine sounds as the last one does and has not
   * halted for `steady` seconds, or neither has given a sound for a while.
   */
  private async heard(steady = 0, alone = false): Promise<void> {
    const {last, next} = this;
    const {audioContext} = next;
    const since = audioContext.currentTime;
    let silentSince = since, soundAt = since, soundSince: number | undefined;
    for (; this.sounding && !(alone && !next.playing); await this.look()) {
      const now = audioContext.currentTime, level = next.engineLevel, lastLevel = last.engineLevel;
      if (level > SILENCE && level >= lastLevel / 2) {
        soundAt = now;
        soundSince ??= now;
        if (now - soundSince >= steady || now - since >= PATIENCE_SECONDS) return;
      } else if (level <= SILENCE && lastLevel > SILENCE) soundSince = undefined;
      if (lastLevel > SILENCE) silentSince = now;
      if (now - silentSince >= SILENT_SECONDS) return;
      if (now - soundAt >= PATIENCE_SECONDS) throw new Error(`The ${next.timingCapabilities.engine} engine gives no sound.`);
    }
  }

  /** The last engine may come to the end of the clip first. The next one, a moment behind, would tell the same end again. */
  private async playedOut(): Promise<void> {
    const {last, next, host} = this;
    while (!this.ended && !host.session.clock.paused && !last.playing && next.playing && last.seconds >= last.duration - 0.05) await this.look();
  }

  private look(): Promise<void> {
    return new Promise((resolve) => { setTimeout(resolve, LOOK_MS); });
  }

  private takeOver(): void {
    const {last, next, host, sounding} = this;
    const {membership} = this.leaving;
    // Tried out only: it waits where the Session is.
    if (!membership) next.stop();
    const silentAt = next.takeOver(sounding ? last : undefined);
    this.leaving = {player: last, membership: host.membership()};
    host.adopt(membership);
    if (!sounding) this.end();
    else if (!this.ended) this.timer = setTimeout(() => this.end(), (silentAt - next.audioContext.currentTime) * 1000 + LOOK_MS);
  }
}
