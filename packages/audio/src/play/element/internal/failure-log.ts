import type {ModuleContext} from '@webmusic/kernel/module';

interface Log {
  readonly told: WeakSet<object>;
  /** Why the audio context refused, and the error that tells it. */
  readonly refusals: Map<string, Error>;
}
const emptyLog = (): Log => ({told: new WeakSet(), refusals: new Map()});
const asError = (error: unknown): Error => error instanceof Error ? error : new Error(String(error));

/** What the Elements that play in a Session have told, until one of them is asked to start again. */
const sessions = new WeakMap<object, Log>();

/**
 * One failure, one `webaudio:error`. A failure reaches an Element on several
 * ways: as the engine's own event, as the rejection of every command that
 * waited for it, and as the event of a nested member, which bubbles to the
 * listeners of this Element too. A Session prepares every member for each of
 * them, so the others in it meet the same failure. It is the same error object
 * each time, and the first Element that tells it tells it for all of them.
 */
export class FailureLog {
  private own = emptyLog();

  /** `scope` finds the module context of the Element, whose Session and audio context others share. */
  constructor(private readonly scope: () => Pick<ModuleContext, 'audio' | 'session'> | undefined = () => undefined) {}

  private get log(): Log {
    const session = this.scope()?.session;
    if (!session) return this.own;
    let log = sessions.get(session);
    if (!log) sessions.set(session, log = emptyLog());
    return log;
  }

  /** Count what the members nested in `host` tell as told by it. Returns the release. */
  hear(host: Partial<EventTarget>): () => void {
    const note = (event: Event): void => { this.isNews((event as CustomEvent<unknown>).detail); };
    host.addEventListener?.('webaudio:error', note);
    return () => host.removeEventListener?.('webaudio:error', note);
  }

  /** The Element is asked to start: what fails now is told, also when it is what failed the last time. */
  renew(): void {
    const session = this.scope()?.session;
    if (session) sessions.delete(session); else this.own = emptyLog();
  }

  /**
   * The error of an attempt that failed with `error` after one that failed with
   * `last`. For the same reason it is still the same failure, whose error stays
   * `last` as long as that is told and `error` is not.
   */
  again(error: unknown, last: Error | undefined): Error {
    const {told} = this.log, found = asError(error);
    return last && told.has(last) && !told.has(found) && String(found) === String(last) ? last : found;
  }

  /**
   * The error of an audio context that does not start or is closed. All who
   * share it find that out for themselves, each with an error of its own: the
   * first one for this reason stands for the others. The words tell the reason,
   * except that an engine, its worklet and the environment each have their own
   * for a context that is closed.
   */
  refusal(error: unknown): Error {
    const {refusals} = this.log, found = asError(error), words = String(found);
    const reason = /context is closed/i.test(words) ? 'closed' : words, first = refusals.get(reason) ?? found;
    refusals.set(reason, first);
    return first;
  }

  /** Whether `error` still has to be told; from now on it does not. */
  isNews(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return true;
    const {told} = this.log, failure = this.scope()?.audio.peek()?.state === 'closed' ? this.refusal(error) : error;
    if (told.has(failure)) return false;
    told.add(failure);
    return true;
  }
}
