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
  /** It puts playback elsewhere, as a seek or a stop does: what came before it for the same time is run first, also what waits for the time itself. */
  readonly moves?: boolean;
  /** Whether it waits for `time` itself, because playback goes on through it and would be heard to change early. Asked a hair before. */
  waits?(time: number): boolean;
  /** Act; `time` is the moment it is for, a hair ahead or a moment ago. */
  run(time?: number): void;
}

interface Waiting {
  readonly command: TimedCommand;
  readonly time: number;
  cancel(): void;
}

/**
 * Commands to a Session that come by message (DEC-141). A message is delivered
 * a little ahead of its time, so that sound can be scheduled, and a Session
 * paused on delivery would stand short of the bar that paused it. Paused once
 * the bar has come, it would let the bar's first notes be heard. So each
 * command waits until a hair before its time and is told the time, for the
 * Session to do it at the place that playback has then: what is for an earlier
 * time goes out before it, and those of one time act in the order they came.
 * What playback goes on through, another rate, waits for the time itself, and
 * a pause that came after it goes first, for the place on the line. A start is
 * told ahead, for the Session arms it, but not past a command that waits,
 * which it may be meant to follow.
 */
export class TimedCommands {
  readonly #clock: MessageClock;
  readonly #lead: number;
  /** In the order they came. */
  readonly #waiting = new Set<Waiting>();

  /** `lead` is how many seconds before its time a command is run at the earliest, by a clock that calls that far ahead: 0.04 by default, and with 0 never before. */
  constructor(clock: MessageClock, lead = COMMAND_LEAD) { this.#clock = clock; this.#lead = lead; }

  /** How many wait for their time. */
  get size(): number { return this.#waiting.size; }

  /** Run `command` for clock time `time`: at once without one, and when it has passed, which the command is told if that was a moment ago. */
  run(command: TimedCommand, time?: number): void {
    const now = this.#clock.now();
    if (time === undefined || time < now - TRANSPORT_LATE_LIMIT) { command.run(); return; }
    if (command.start && !this.#waiting.size) { command.run(time); return; }
    const wait: Waiting = {command, time, cancel: () => {}};
    this.#waiting.add(wait);
    if (time <= now + Math.min(this.#lead, lookaheadOf(this.#clock)) + 1e-6) this.#come(wait, time);
    else wait.cancel = whenDue(this.#clock, time, at => this.#come(wait, at), this.#lead);
  }

  /** Forget those that wait. */
  clear(): void { for (const wait of this.#waiting) wait.cancel(); this.#waiting.clear(); }

  /** Its time comes in a hair: run it, unless it waits for the time itself. */
  #come(wait: Waiting, time: number): void {
    if (this.#clock.now() < time - 1e-6 && wait.command.waits?.(time)) wait.cancel = whenDue(this.#clock, time, at => this.#act(wait, at));
    else this.#act(wait, time);
  }

  #act(wait: Waiting, time: number): void {
    // One that was run before it may have cleared what waits.
    if (!this.#waiting.has(wait)) return;
    const first = wait.command.moves ? [...this.#waiting].find(other => other === wait || other.time <= wait.time + SAME_MOMENT)! : wait;
    // Whatever it throws, the ones after it are run.
    if (first !== wait) { try { this.#act(first, first.time); } finally { this.#act(wait, time); } return; }
    this.#waiting.delete(wait);
    wait.cancel();
    wait.command.run(time);
  }
}
