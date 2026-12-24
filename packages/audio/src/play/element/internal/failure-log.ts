/**
 * One failure, one `webaudio:error`. A failure reaches an Element on several
 * ways: as the engine's own event, as the rejection of every command that
 * waited for it, and as the event of a nested member, which bubbles to the
 * listeners of this Element too. It is the same error object each time, so an
 * Element tells each object once, until it is asked to start again.
 */
export class FailureLog {
  private told = new WeakSet<object>();

  /** Count what the members nested in `host` tell as told by it. Returns the release. */
  hear(host: Partial<EventTarget>): () => void {
    const note = (event: Event): void => { this.isNews((event as CustomEvent<unknown>).detail); };
    host.addEventListener?.('webaudio:error', note);
    return () => host.removeEventListener?.('webaudio:error', note);
  }

  /** The Element is asked to start: what fails now is told, also when it is what failed the last time. */
  renew(): void { this.told = new WeakSet(); }

  /** Whether `error` still has to be told; from now on it does not. */
  isNews(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return true;
    if (this.told.has(error)) return false;
    this.told.add(error);
    return true;
  }
}
