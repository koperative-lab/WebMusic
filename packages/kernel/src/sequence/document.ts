// SequenceDocument (DEC-095): the one owner that commits a sequence's content
// and its revision, with optional bounded history. It owns no clock, player
// or view; those borrow its snapshot and subscribe.

import {createSequence, parseSequence, type Sequence} from './data';

/** A sequence document's state: the sequence, its revision, and whether it can undo or redo. */
export interface SequenceDocumentSnapshot {
  readonly sequence: Sequence;
  /** Rises by one with every commit, undo and redo. */
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/**
 * Options of `SequenceDocument`: how many earlier sequences undo can return to,
 * and where a listener's failure goes.
 */
export interface SequenceDocumentOptions {
  /** How many earlier sequences undo can return to. 0 keeps no history. Default 100. */
  readonly historyLimit?: number;
  /** Receives a listener's failure; a failing listener never stops a commit. */
  readonly onListenerError?: (error: unknown) => void;
}

/** The one owner that commits a sequence's content and its revision, with optional bounded history (DEC-095); clocks, players and views borrow its snapshot and subscribe. */
export class SequenceDocument {
  #sequence: Sequence;
  #revision = 0;
  #disposed = false;
  readonly #limit: number;
  readonly #undo: Sequence[] = [];
  readonly #redo: Sequence[] = [];
  readonly #listeners = new Set<{listener: () => void}>();
  readonly #onListenerError?: (error: unknown) => void;
  #snapshot: SequenceDocumentSnapshot | undefined;

  /** `initial` is validated as untrusted JSON; an empty sequence in ticks when omitted. */
  constructor(initial?: unknown, options: SequenceDocumentOptions = {}) {
    const limit = options.historyLimit ?? 100;
    if (!Number.isInteger(limit) || limit < 0) throw new RangeError('historyLimit must be an integer that is not negative.');
    this.#limit = limit;
    this.#onListenerError = options.onListenerError;
    this.#sequence = initial === undefined ? createSequence() : parseSequence(initial);
  }

  /** True once `dispose()` has run. */
  get disposed(): boolean { return this.#disposed; }

  /** The committed state; the same object until the next change. */
  get snapshot(): SequenceDocumentSnapshot {
    return this.#snapshot ??= Object.freeze({
      sequence: this.#sequence, revision: this.#revision, canUndo: this.#undo.length > 0, canRedo: this.#redo.length > 0,
    });
  }

  /**
   * Replace the sequence with `next`, or with what `next` makes of the
   * current one. The result is validated before anything changes; a change
   * that throws leaves the document as it was. Returning the current
   * sequence commits nothing. Returns the revision now current.
   */
  commit(next: Sequence | ((current: Sequence) => Sequence)): number {
    this.#alive();
    const candidate = typeof next === 'function' ? next(this.#sequence) : next;
    if (candidate === this.#sequence) return this.#revision;
    const sequence = parseSequence(candidate);
    if (this.#limit > 0) {
      this.#undo.push(this.#sequence);
      if (this.#undo.length > this.#limit) this.#undo.shift();
    }
    this.#redo.length = 0;
    return this.#install(sequence);
  }

  /** Return to the sequence before the last commit. False when there is none. */
  undo(): boolean {
    this.#alive();
    const previous = this.#undo.pop();
    if (!previous) return false;
    this.#redo.push(this.#sequence);
    this.#install(previous);
    return true;
  }

  /** Reapply the commit last undone. False when there is none. */
  redo(): boolean {
    this.#alive();
    const next = this.#redo.pop();
    if (!next) return false;
    this.#undo.push(this.#sequence);
    this.#install(next);
    return true;
  }

  /** Called after every change, with the new state already readable from `snapshot`. */
  subscribe(listener: () => void): () => void {
    this.#alive();
    if (typeof listener !== 'function') throw new TypeError('Listener must be a function.');
    const entry = {listener};
    this.#listeners.add(entry);
    return () => { this.#listeners.delete(entry); };
  }

  /** Drop history and listeners. The last snapshot stays readable; changes throw. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#listeners.clear();
    this.#snapshot = undefined;
  }

  #alive(): void { if (this.#disposed) throw new Error('SequenceDocument is disposed.'); }

  #install(sequence: Sequence): number {
    this.#sequence = sequence;
    this.#revision++;
    this.#snapshot = undefined;
    for (const entry of [...this.#listeners]) {
      if (!this.#listeners.has(entry)) continue;
      try { entry.listener(); } catch (error) { try { this.#onListenerError?.(error); } catch { /* Reporting never stops a commit. */ } }
    }
    return this.#revision;
  }
}
