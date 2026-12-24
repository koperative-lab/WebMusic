/** What the Elements that play in a Session have told, until one of them is asked to start again. */
const sessions = new WeakMap<object, WeakSet<object>>();

/**
 * One failure, one `webaudio:error`. A failure reaches an Element on several
 * ways: as the engine's own event, as the rejection of every command that
 * waited for it, and as the event of a nested member, which bubbles to the
 * listeners of this Element too. A Session prepares every member for each of
 * them, so the others in it meet the same failure. It is the same error object
 * each time, and the first Element that tells it tells it for all of them.
 */
export class FailureLog {
  private own = new WeakSet<object>();

  /** `session` finds the Session that the Element plays in. */
  constructor(private readonly session: () => object | undefined = () => undefined) {}

  private get told(): WeakSet<object> {
    const session = this.session();
    if (!session) return this.own;
    let told = sessions.get(session);
    if (!told) sessions.set(session, told = new WeakSet());
    return told;
  }

  /** Count what the members nested in `host` tell as told by it. Returns the release. */
  hear(host: Partial<EventTarget>): () => void {
    const note = (event: Event): void => { this.isNews((event as CustomEvent<unknown>).detail); };
    host.addEventListener?.('webaudio:error', note);
    return () => host.removeEventListener?.('webaudio:error', note);
  }

  /** The Element is asked to start: what fails now is told, also when it is what failed the last time. */
  renew(): void {
    const session = this.session();
    if (session) sessions.delete(session); else this.own = new WeakSet();
  }

  /**
   * The error of an attempt that failed with `error` after one that failed with
   * `last`. For the same reason it is still the same failure, whose error stays
   * `last` as long as that is told and `error` is not.
   */
  again(error: unknown, last: Error | undefined): Error {
    const {told} = this, found = error instanceof Error ? error : new Error(String(error));
    return last && told.has(last) && !told.has(found) && String(found) === String(last) ? last : found;
  }

  /** Whether `error` still has to be told; from now on it does not. */
  isNews(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return true;
    const {told} = this;
    if (told.has(error)) return false;
    told.add(error);
    return true;
  }
}
