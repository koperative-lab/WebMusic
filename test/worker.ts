// A Worker for tests: a package's own runtime entry, evaluated on this thread
// in a stand-in for a dedicated worker's scope. Messages are cloned and
// transferred both ways, as `postMessage` does, so the real client and the
// real runtime meet as they do in a page.

import {vi} from 'vitest';

type Listener = (event: never) => void;

export class TestWorker {
  readonly #page = new EventTarget();
  readonly #heard = new Map<string, Set<unknown>>();
  readonly #scope = new Set<Listener>();
  /** What the runtime's next posts throw, one after another, where a browser would refuse them. */
  readonly refusals: unknown[] = [];
  terminated = false;

  /** Evaluate a worker entry; `load` is its `import()`. */
  static async run(load: () => Promise<unknown>): Promise<TestWorker> {
    const worker = new TestWorker();
    class WorkerGlobalScope {
      addEventListener(type: string, listener: Listener): void { if (type === 'message') worker.#scope.add(listener); }
      postMessage(message: unknown, transfer?: Transferable[]): void {
        if (worker.refusals.length) throw worker.refusals.shift();
        const data: unknown = structuredClone(message, {transfer});
        queueMicrotask(() => worker.emit('message', {data}));
      }
    }
    const before = ['WorkerGlobalScope', 'self'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    Object.defineProperty(globalThis, 'WorkerGlobalScope', {configurable: true, value: WorkerGlobalScope});
    Object.defineProperty(globalThis, 'self', {configurable: true, value: new WorkerGlobalScope()});
    try {
      vi.resetModules();
      await load();
    } finally {
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
      vi.resetModules();
    }
    return worker;
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    const data: unknown = structuredClone(message, {transfer});
    queueMicrotask(() => {
      if (this.terminated) return;
      for (const listener of this.#scope) {
        // What a worker does not catch reaches the page as `error`.
        try { listener({data} as never); } catch (error) { this.emit('error', {message: (error as Error).message}); }
      }
    });
  }
  terminate(): void { this.terminated = true; }
  addEventListener(type: string, listener: Listener): void {
    this.#heard.set(type, (this.#heard.get(type) ?? new Set()).add(listener));
    this.#page.addEventListener(type, listener as EventListener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.#heard.get(type)?.delete(listener);
    this.#page.removeEventListener(type, listener as EventListener);
  }
  dispatchEvent(event: Event): boolean { return this.#page.dispatchEvent(event); }

  /** How many listeners the page has for an event. */
  listening(type: string): number { return this.#heard.get(type)?.size ?? 0; }
  /** Raise an event at the page's end. */
  emit(type: 'message' | 'error' | 'messageerror', init: object = {}): void {
    this.dispatchEvent(Object.assign(new Event(type), init));
  }
}

/** How a request ended: `'answered'`, the message it was rejected with, or `'pending'` for one that nobody answers. */
export function outcome(request: Promise<unknown>): Promise<string> {
  let timer: ReturnType<typeof setTimeout>;
  const waited = new Promise<string>((resolve) => { timer = setTimeout(resolve, 1000, 'pending'); });
  return Promise.race([request.then(() => 'answered', (error: Error) => error.message), waited]).finally(() => clearTimeout(timer));
}
