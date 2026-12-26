import type {StaffInkBounds} from './staff-spacing';

const CELL = 120;
/** A box over more cells than this is kept in one list instead: the staff lines, a long slur's hull. */
const WIDE = 24;

/**
 * Ink of a staff that later marks have to keep clear of, found by where it
 * lies along the staff. A long score holds tens of thousands of boxes and
 * hundreds of marks, each of which only meets the ink next to it.
 */
export class StaffInkIndex<T extends StaffInkBounds = StaffInkBounds> {
  /** Every box, in the order it was added. */
  readonly all: T[] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly wide: number[] = [];

  constructor(boxes: Iterable<T> = []) { this.add(boxes); }

  add(boxes: Iterable<T>): void {
    for (const box of boxes) {
      const index = this.all.push(box) - 1;
      const first = Math.floor(box.left / CELL); const last = Math.floor(box.right / CELL);
      if (!(last - first <= WIDE)) { this.wide.push(index); continue; }
      for (let cell = first; cell <= last; cell += 1) {
        const here = this.cells.get(cell);
        if (here) here.push(index); else this.cells.set(cell, [index]);
      }
    }
  }

  /** Every box that reaches into the span, and perhaps some just beside it; each once, in the order they were added. */
  near(left: number, right: number): T[] {
    const found = new Set(this.wide);
    for (let cell = Math.floor(left / CELL); cell <= Math.floor(right / CELL); cell += 1) for (const index of this.cells.get(cell) ?? []) found.add(index);
    return [...found].sort((a, b) => a - b).map((index) => this.all[index]!);
  }
}
