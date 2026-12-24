import type {MessageClock} from '../module/message';
import {COMMAND_LEAD, SAME_MOMENT, TRANSPORT_LATE_LIMIT, lookaheadOf, whenDue} from '../module/transport-reader';
import type {ModuleSession} from '../session';

/** Whether a Session plays by clock time `time`: a start for then has nothing to do, and would only hold playback for a moment. */
export function playsBy({snapshot, scheduling}: Pick<ModuleSession, 'snapshot' | 'scheduling'>, time: number): boolean {
  const {holding, originTime} = scheduling.snapshot;
  return !snapshot.paused && (!holding || originTime <= time + SAME_MOMENT);
}

/** A command to a Session: what it does, for a clock time that comes or passed a moment ago, or at once. */
export interface TimedCommand {
  /** It starts the Session, which arms a start for its time: it may be run any time ahead of that. */
  readonly start?: boolean;
  /** Act; `time` is the moment it is for, a hair ahead or a moment ago. */
  run(time?: number): void;
}

/**
 * Commands to a Session that come by message (DEC-141). A message is delivered
 * a little ahead of its time, so that sound can be scheduled, and a Session
 * paused on delivery would stand short of the bar that paused it. Paused once
 * the bar has come, it would let the bar's first notes be heard. So each
 * command waits until a hair before its time and is told the time, for the
 * Session to do it at the place that playback has then: what is for an earlier
 * time goes out before it, and those of one time act in the order they came. A
 * start is told ahead, for the Session arms it, but not past a command that
 * waits, which it may be meant to follow.
 */
export class TimedCommands {
  readonly #clock: MessageClock;
  readonly #lead: number;
  readonly #waiting = new Set<() => void>();

  /** `lead` is how many seconds before its time a command is run at the earliest, by a clock that calls that far ahead: 0.04 by default, and with 0 never before. */
  constructor(clock: MessageClock, lead = COMMAND_LEAD) { this.#clock = clock; this.#lead = lead; }

  /** How many wait for their time. */
  get size(): number { return this.#waiting.size; }

  /** Run `command` for clock time `time`: at once without one, and when it has passed, which the command is told if that was a moment ago. */
  run(command: TimedCommand, time?: number): void {
    const now = this.#clock.now();
    if (time === undefined || time <= now + Math.min(this.#lead, lookaheadOf(this.#clock)) + 1e-6) { command.run(time !== undefined && time >= now - TRANSPORT_LATE_LIMIT ? time : undefined); return; }
    if (command.start && !this.#waiting.size) { command.run(time); return; }
    const wait = {cancel: () => {}}, drop = () => wait.cancel();
    this.#waiting.add(drop);
    wait.cancel = whenDue(this.#clock, time, at => { this.#waiting.delete(drop); command.run(at); }, this.#lead);
  }

  /** Forget those that wait. */
  clear(): void { for (const drop of this.#waiting) drop(); this.#waiting.clear(); }
}
