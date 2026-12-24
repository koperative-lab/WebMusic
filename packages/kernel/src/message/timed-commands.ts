import type {MessageClock} from '../module/message';
import {TRANSPORT_LATE_LIMIT, whenDue} from '../module/transport-reader';

/** A command to a Session: what it does, at a clock time that has come, or at once. */
export interface TimedCommand {
  /** It starts the Session, which arms a start for its time: it may be run ahead of that. */
  readonly start?: boolean;
  /** Act; `time` is the moment it was for, now or a moment ago, and for a start the moment it is for. */
  run(time?: number): void;
}

/**
 * Commands to a Session that come by message (DEC-141). A message is delivered
 * a little ahead of its time, so that sound can be scheduled, and a Session
 * paused on delivery would stand short of the bar that paused it: each command
 * waits for its own time, and those of one time act in the order they came. A
 * start is told ahead, for the Session arms it, but not past a command that
 * waits, which it may be meant to follow.
 */
export class TimedCommands {
  readonly #clock: MessageClock;
  readonly #waiting = new Set<() => void>();

  constructor(clock: MessageClock) { this.#clock = clock; }

  /** How many wait for their time. */
  get size(): number { return this.#waiting.size; }

  /** Run `command` at clock time `time`: at once without one, and when it has passed, which the command is told if that was a moment ago. */
  run(command: TimedCommand, time?: number): void {
    const now = this.#clock.now();
    if (time === undefined || time <= now + 1e-6) { command.run(time !== undefined && time >= now - TRANSPORT_LATE_LIMIT ? time : undefined); return; }
    if (command.start && !this.#waiting.size) { command.run(time); return; }
    const wait = {cancel: () => {}}, drop = () => wait.cancel();
    this.#waiting.add(drop);
    wait.cancel = whenDue(this.#clock, time, at => { this.#waiting.delete(drop); command.run(at); });
  }

  /** Forget those that wait. */
  clear(): void { for (const drop of this.#waiting) drop(); this.#waiting.clear(); }
}
