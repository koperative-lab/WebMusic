// ============================================================================
// Worker plumbing shared by every family's worker clients: the minimal
// structural Worker surface, the pending-request correlation tracker and what
// keeps a request from waiting for ever when a worker or an answer fails.
// Family-specific policy — protocol versioning, cancellation, restart, error
// mapping — stays in each package by design.
// ============================================================================

/** Minimal Worker surface the client needs (a real `Worker` satisfies it). */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
}

/** Pending-request registry correlating worker responses by id. */
export interface RequestTracker<T> {
  /** Register a new request; returns its id and the promise to hand out. */
  add(): {id: number; promise: Promise<T>};
  /** Settle the request with the given id. Returns false for unknown ids. */
  resolve(id: number, value: T): boolean;
  /** Reject the request with the given id. Returns false for unknown ids. */
  reject(id: number, error: unknown): boolean;
  /** Reject every pending request (worker crashed / disposed). */
  rejectAll(error: unknown): void;
  /** Number of in-flight requests. */
  readonly size: number;
}

/** Create a {@link RequestTracker}. Pure bookkeeping, no worker involved. */
export function createRequestTracker<T>(): RequestTracker<T> {
  let nextId = 0;
  const pending = new Map<number, {resolve: (value: T) => void; reject: (error: unknown) => void}>();
  return {
    add() {
      const id = nextId++;
      const promise = new Promise<T>((resolve, reject) => {
        pending.set(id, {resolve, reject});
      });
      return {id, promise};
    },
    resolve(id, value) {
      const entry = pending.get(id);
      if (!entry) return false;
      pending.delete(id);
      entry.resolve(value);
      return true;
    },
    reject(id, error) {
      const entry = pending.get(id);
      if (!entry) return false;
      pending.delete(id);
      entry.reject(error);
      return true;
    },
    rejectAll(error) {
      const entries = [...pending.values()];
      pending.clear();
      for (const entry of entries) entry.reject(error);
    },
    get size() {
      return pending.size;
    },
  };
}

/**
 * Hear a worker fail in either of its ways: an error it did not catch, or an
 * answer the page cannot read, which does not say whose it was. Returns the
 * removal of both listeners.
 */
export function onWorkerFailure(
  worker: {addEventListener(type: 'error', listener: (event: {message?: string}) => void): void},
  listener: (reason: string) => void,
): () => void {
  type Hear = (event: {message?: string}) => void;
  const target = worker as {addEventListener(type: string, hear: Hear): void; removeEventListener?(type: string, hear: Hear): void};
  const listeners = Object.entries<Hear>({
    error: (event) => listener(event?.message || 'unknown error'),
    // A stand-in that is no EventTarget may refuse an event WorkerLike does not name.
    ...('dispatchEvent' in worker ? {messageerror: () => listener('the worker sent an answer that cannot be read')} : {}),
  });
  const stop = () => { for (const [type, hear] of listeners) target.removeEventListener?.(type, hear); };
  try {
    for (const [type, hear] of listeners) target.addEventListener(type, hear);
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

// ---------------------------------------------------------------------------
// Worker-scope detection. Every worker runtime entry is a declared side-effect
// entry: evaluating it registers a message handler. That registration must
// happen ONLY inside a real dedicated worker, so importing the same module
// from Node, SSR or a browser main thread stays a harmless no-op and the pure
// handler beside it remains unit-testable everywhere.
//
// Extracted after the four runtimes (score io/analyze, audio play/analyze)
// had drifted into two different guards: three used a heuristic (importScripts
// present / 'onmessage' in scope / a constructor-name regex), one used the
// stricter instanceof check below. The strict one is the better-reasoned
// variant — a name regex matches Service and Shared worker scopes too, and
// both inherit from WorkerGlobalScope without having the dedicated worker's
// global postMessage channel.
// ---------------------------------------------------------------------------

/** The dedicated-worker global surface a runtime needs to register itself. */
export interface DedicatedWorkerScope {
  addEventListener(type: 'message', listener: (event: {data: unknown}) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage?: ((event: {data: unknown}) => void) | null;
}

interface WorkerScopeGlobals {
  WorkerGlobalScope?: unknown;
  DedicatedWorkerGlobalScope?: unknown;
  self?: unknown;
}

/**
 * The current global scope when it is a real dedicated worker, else
 * `undefined`. Guard a worker runtime's registration on this.
 *
 * @param globals Injectable global object (tests); defaults to `globalThis`.
 */
export function dedicatedWorkerScope(
  globals: WorkerScopeGlobals = globalThis as WorkerScopeGlobals,
): DedicatedWorkerScope | undefined {
  const WorkerGlobalScopeConstructor = globals.WorkerGlobalScope;
  if (
    typeof WorkerGlobalScopeConstructor !== 'function' ||
    !(globals.self instanceof (WorkerGlobalScopeConstructor as new () => object))
  ) {
    return undefined;
  }

  const candidate = globals.self as Partial<DedicatedWorkerScope>;
  // ServiceWorkerGlobalScope and SharedWorkerGlobalScope also inherit from
  // WorkerGlobalScope, but neither has the dedicated worker's global
  // postMessage channel. Capability-check both methods before registering.
  if (
    typeof candidate.addEventListener !== 'function' ||
    typeof candidate.postMessage !== 'function'
  ) {
    return undefined;
  }

  // Where the dedicated-scope constructor is exposed, use it to exclude any
  // non-standard WorkerGlobalScope that happens to provide a postMessage-like
  // method. The capability check above remains the cross-runtime fallback.
  const DedicatedWorkerGlobalScopeConstructor = globals.DedicatedWorkerGlobalScope;
  if (
    typeof DedicatedWorkerGlobalScopeConstructor === 'function' &&
    !(globals.self instanceof (DedicatedWorkerGlobalScopeConstructor as new () => object))
  ) {
    return undefined;
  }
  return candidate as DedicatedWorkerScope;
}

/**
 * Post a worker's answer. One that cannot be made or posted, such as a result
 * too large to copy, is answered with `refusal(reason)` instead, so that its
 * caller does not wait for ever; if not even that can be posted, the worker
 * fails and its client hears it.
 */
export function postAnswer(
  scope: Pick<DedicatedWorkerScope, 'postMessage'>,
  answer: () => {message: unknown; transfer?: Transferable[]},
  refusal: (reason: Error) => unknown,
): void {
  try {
    const {message, transfer = []} = answer();
    scope.postMessage(message, transfer);
  } catch (error) {
    const reason = error instanceof Error ? error : new Error(String(error));
    // Out of the promise this may run in, which would keep a second failure to itself.
    queueMicrotask(() => scope.postMessage(refusal(reason)));
  }
}
