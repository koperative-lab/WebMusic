// The events a clock holds, by time and then in the order they were set. A
// heap: a hundred thousand of them are set and run in a fraction of a second,
// where a sorted list moves all that wait for each one that comes or goes.

/** What the queue needs of an event. `over` is true once it was taken or cancelled. */
export interface QueuedEvent { time: number; readonly order: number; over: boolean }

const before = (a: QueuedEvent, b: QueuedEvent): boolean => a.time < b.time || (a.time === b.time && a.order < b.order);

/** Events in the order they run. */
export class EventQueue<T extends QueuedEvent> {
  /** Every event comes before the two at twice its place; a cancelled one stays until it is reached or most are cancelled. */
  #heap: T[] = [];
  #size = 0;

  /** How many events wait. */
  get size(): number { return this.#size; }

  push(event: T): void {
    const heap = this.#heap;
    let at = heap.length;
    heap.push(event);
    while (at > 0) {
      const above = (at - 1) >> 1;
      if (!before(event, heap[above]!)) break;
      heap[at] = heap[above]!;
      at = above;
    }
    heap[at] = event;
    this.#size++;
  }

  /** The next event, left where it is. */
  peek(): T | undefined {
    while (this.#heap.length && this.#heap[0]!.over) this.#drop();
    return this.#heap[0];
  }

  /** Take the next event. */
  shift(): T | undefined {
    const next = this.peek();
    if (!next) return undefined;
    this.#drop();
    this.#size--;
    next.over = true;
    return next;
  }

  /** Cancel an event; false when it was taken or cancelled before. */
  cancel(event: T): boolean {
    if (event.over) return false;
    event.over = true;
    this.#size--;
    if (this.#heap.length > 64 && this.#heap.length > this.#size * 2) this.#tidy();
    return true;
  }

  /** Move every event later by the same time, which keeps their order. */
  delay(seconds: number): void { for (const event of this.#heap) event.time += seconds; }

  #drop(): void {
    const last = this.#heap.pop()!;
    if (this.#heap.length) this.#settle(last, 0);
  }

  /** Put `event` at `at` or below, where it comes before what is under it. */
  #settle(event: T, at: number): void {
    const heap = this.#heap;
    for (;;) {
      let next = at * 2 + 1;
      if (next >= heap.length) break;
      if (next + 1 < heap.length && before(heap[next + 1]!, heap[next]!)) next++;
      if (!before(heap[next]!, event)) break;
      heap[at] = heap[next]!;
      at = next;
    }
    heap[at] = event;
  }

  #tidy(): void {
    this.#heap = this.#heap.filter(event => !event.over);
    for (let at = (this.#heap.length >> 1) - 1; at >= 0; at--) this.#settle(this.#heap[at]!, at);
  }
}
