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
import {plays} from './session-watch';
import {UnheardStream} from './unheard-stream';

/** Milliseconds between two looks at the engines. */
const LOOK_MS = 20;
/** A level below −80 dB counts as silence. */
const SILENCE = 1e-4;
/** After so many seconds of silence nobody hears which engine plays. */
const SILENT_SECONDS = 0.5;
/** So many seconds without a sound, and an engine will give none; one that keeps halting for so long is as good as it gets. */
const PATIENCE_SECONDS = 5;
/** A Session puts a stream in step once more after it has joined, if it has to: a stream that halts again does so within so many seconds. */
const STEADY_SECONDS = 1;
/** Seconds until a stream that is not in its place is put there again, twice as many each time: a server may send a file from the start only, and a place in it can be had once it has come so far. */
const RETRY_SECONDS = 0.02;

/** Whether `player`, a member of `session`, has to go on: that plays, and the clip is not over. A stream halts for a moment when it is put in step. */
export const playsIn = (session: ModuleSession, player: AudioPlayer): boolean =>
  plays(session) && (player.playing || session.position < player.duration);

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
  private ended = false;
  /** Since when the last engine has given no sound. */
  private silentSince?: number;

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
      const stream = next.timingCapabilities.engine === 'media' ? new UnheardStream(next, host.session) : undefined;
      do {
        // A scratch of the last engine holds the Session, which rests or goes on after it.
        while (!this.ended && last.scratching) await this.look();
        if (stream && !this.leaving.membership) await this.tryOut(stream);
        await this.contextRuns();
        if (this.sounding) {
          const membership = this.leaving.membership ??= host.join();
          if (!membership) { this.fail(); return; }
          await membership.ready;
          await this.heard(stream);
        }
        await this.playedOut();
        await this.contextRuns();
      } while (!this.ended && (last.scratching || this.sounding && !this.leaving.membership));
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

  /** There is something to keep going. While the Session stands still for a stream nothing is, and the next engine can take over at once. */
  private get sounding(): boolean {
    const {session} = this.host;
    return !this.ended && !session.clock.paused && playsIn(session, this.last);
  }

  /** The context is its host's to stop. A player that starts, joins or takes over resumes it, so all of that waits until the host does. */
  private async contextRuns(): Promise<void> {
    const {audioContext} = this.next;
    while (this.sounding && audioContext.state !== 'running' && audioContext.state !== 'closed') await this.look();
  }

  /**
   * A stream can fail after it was opened, and one that fails as it joins
   * would stop the Session. So it plays for itself first, unheard, until it is
   * in step with the Session.
   */
  private async tryOut(stream: UnheardStream): Promise<void> {
    const {next, host} = this, {audioContext} = next;
    while (this.sounding) {
      await this.contextRuns();
      if (!this.sounding) return;
      next.setRate(host.session.clock.rate);
      stream.put();
      await next.play();
      await this.heard(stream);
      if (stream.isInStep()) return;
      const again = audioContext.currentTime + RETRY_SECONDS * 2 ** stream.attempts;
      while (this.sounding && audioContext.currentTime < again) await this.look();
    }
  }

  /**
   * Settles once the next engine sounds as the last one does, or neither has
   * given a sound for a while. A stream that has joined the Session must go on
   * where that is for a while, without a halt.
   */
  private async heard(stream?: UnheardStream): Promise<void> {
    const {last, next} = this, {audioContext} = next, joined = !!this.leaving.membership;
    const since = audioContext.currentTime;
    let soundAt = since, soundSince: number | undefined;
    for (; this.sounding && (joined || next.playing); await this.look()) {
      const now = audioContext.currentTime, level = next.engineLevel, lastLevel = last.engineLevel;
      if (lastLevel > SILENCE) this.silentSince = undefined;
      else soundAt = now;
      const silent = lastLevel <= SILENCE && now - (this.silentSince ??= now) >= SILENT_SECONDS;
      if ((silent || level > SILENCE && level >= lastLevel / 2) && (!stream || stream.arrived)) {
        soundAt = now;
        if (joined && stream && !stream.keepsUp()) soundSince = undefined;
        else if (silent || !joined || !stream || now - (soundSince ??= now) >= STEADY_SECONDS || now - since >= PATIENCE_SECONDS) return;
      } else if (level <= SILENCE && lastLevel > SILENCE) soundSince = undefined;
      if (now - soundAt >= PATIENCE_SECONDS) throw new Error(`The ${next.timingCapabilities.engine} engine gives no sound.`);
    }
  }

  /**
   * The last engine may come to the end of the clip first. The next one would
   * tell the same end again while it is a moment behind, or while a Session
   * that is over with this clip has yet to notice that and goes on.
   */
  private async playedOut(): Promise<void> {
    const {last, next, host: {session}} = this;
    const over = () => !session.clock.paused && !session.snapshot.loop && !last.playing && last.seconds >= last.duration - 0.05;
    const goesOn = () => this.leaving.membership && next.playing || (session.snapshot.durationSeconds ?? Infinity) <= last.duration;
    while (!this.ended && over() && goesOn()) await this.look();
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
    else void this.fadedOut(silentAt);
  }

  private async fadedOut(silentAt: number): Promise<void> {
    while (!this.ended && this.next.audioContext.currentTime < silentAt) await this.look();
    this.end();
  }
}
