// ============================================================================
// LiveScrollBuffer — a fixed-capacity ring of timed columns.
//
// A live drawing gains one column per animation frame and the oldest falls
// off the left edge: a ring buffer plus a clock, entirely DOM-free. View's
// live projections and Analyze's meter histories both keep one (DEC-159), so
// it lives in the package core they may both read.
// ============================================================================

/** One captured column. `values` is normalized to 0..1. */
export interface LiveColumn {
  /** Seconds since capture began — the column's own timestamp. */
  seconds: number;
  values: Float32Array;
}

export interface LiveScrollOptions {
  /** How much history to keep, in seconds. Default 5. */
  windowSeconds?: number;
  /** Expected columns per second, used to size the ring. Default 60. */
  columnsPerSecond?: number;
  /** Rows per column: 1 for a min/max pair band, N for a spectrum slice. */
  rows: number;
}

/**
 * A fixed-capacity ring of columns covering the most recent
 * `windowSeconds`. Capacity is derived once and never grows: a live view runs
 * for as long as the page is open, so an unbounded history is a leak with a
 * pretty name.
 */
export class LiveScrollBuffer {
  readonly rows: number;
  readonly capacity: number;
  #windowSeconds: number;
  #columns: Float32Array;
  #times: Float64Array;
  #count = 0;
  #next = 0;

  constructor(options: LiveScrollOptions) {
    this.rows = Math.max(1, Math.floor(options.rows));
    this.#windowSeconds = Math.max(0.1, options.windowSeconds ?? 5);
    const perSecond = Math.max(1, options.columnsPerSecond ?? 60);
    this.capacity = Math.max(2, Math.ceil(this.#windowSeconds * perSecond));
    this.#columns = new Float32Array(this.capacity * this.rows);
    this.#times = new Float64Array(this.capacity);
  }

  get windowSeconds(): number {
    return this.#windowSeconds;
  }

  /** Columns currently held, oldest first. */
  get length(): number {
    return this.#count;
  }

  /** Seconds of the newest column, or 0 before anything arrived. */
  get latestSeconds(): number {
    if (this.#count === 0) return 0;
    const newest = (this.#next - 1 + this.capacity) % this.capacity;
    return this.#times[newest]!;
  }

  /**
   * Append one column. `values` is copied — the caller almost always owns a
   * single scratch array it refills every frame, and keeping a reference would
   * make every stored column the same live buffer.
   */
  push(seconds: number, values: ArrayLike<number>): void {
    const base = this.#next * this.rows;
    const limit = Math.min(this.rows, values.length);
    for (let row = 0; row < limit; row += 1) this.#columns[base + row] = Number(values[row]);
    for (let row = limit; row < this.rows; row += 1) this.#columns[base + row] = 0;
    this.#times[this.#next] = seconds;
    this.#next = (this.#next + 1) % this.capacity;
    if (this.#count < this.capacity) this.#count += 1;
  }

  /**
   * Walk the held columns oldest-first. A callback rather than an array so a
   * 60 Hz repaint allocates nothing.
   */
  forEach(visit: (column: LiveColumn, index: number) => void): void {
    const scratch = new Float32Array(this.rows);
    const start = (this.#next - this.#count + this.capacity) % this.capacity;
    for (let offset = 0; offset < this.#count; offset += 1) {
      const slot = (start + offset) % this.capacity;
      const base = slot * this.rows;
      for (let row = 0; row < this.rows; row += 1) scratch[row] = this.#columns[base + row]!;
      visit({seconds: this.#times[slot]!, values: scratch}, offset);
    }
  }

  /** Read one held column by age index (0 = oldest). */
  at(index: number): LiveColumn | undefined {
    if (index < 0 || index >= this.#count) return undefined;
    const start = (this.#next - this.#count + this.capacity) % this.capacity;
    const slot = (start + index) % this.capacity;
    const base = slot * this.rows;
    return {seconds: this.#times[slot]!, values: this.#columns.slice(base, base + this.rows)};
  }

  /** Drop everything, e.g. when the source changes. */
  clear(): void {
    this.#count = 0;
    this.#next = 0;
  }
}
