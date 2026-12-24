import type {SessionSchedulingEvent} from '../session-scheduling';
import {createConnectionLease, type ConnectionLease} from './lease';
import {PortListeners, type PortMultiplicity, type PortReadiness} from './port';

/** MIDI note number plus an optional detune; no other pitch unit is implied. */
export interface NotePitch {
  readonly midi: number;
  readonly cents?: number;
}

/**
 * One gate change of one note occurrence. `off` and `cancel` target the
 * occurrence, never "whatever plays this pitch": two sources may hold the same
 * pitch at once, and releasing one must not release the other.
 */
export interface NoteEvent {
  readonly occurrenceId: string;
  readonly sourceId: string;
  readonly pitch: NotePitch;
  /** Normalized 0–1. Ignored by `off`/`cancel` consumers that do not use release velocity. */
  readonly velocity: number;
  /** `cancel` withdraws scheduled or sounding work without a release phase. */
  readonly gate: 'on' | 'off' | 'cancel';
  /**
   * Named time axis of `time`. The packages use `audio-context-seconds` (scheduled on the audio clock),
   * `session-seconds` (scheduled on the Session's clock, which counts on through a loop's passes) and
   * `performance-seconds` (a live gesture, on the page's performance clock, played at once). One number is
   * another moment on each: a consumer that needs the time places it by its axis, and refuses a name it cannot place.
   */
  readonly axis: string;
  readonly time: number;
  /**
   * Scheduling epoch the event was produced in; consumers drop an `on` of a stale epoch, and an `off` or a `cancel` ends
   * its occurrence whatever its epoch. On a scheduled axis a producer in a Session gives that Session's
   * `scheduling.epoch`; without a Session it is 0.
   */
  readonly epoch: number;
  /**
   * An `on` that takes a note up in its middle — after a seek into it, a pause, or where a loop starts inside it —
   * so that it sounds on; the note itself began earlier. Absent for a note that begins at `time`.
   */
  readonly continued?: boolean;
  /**
   * Which note of its source's music this is, where the source can say. A source announces a note again after a pause,
   * an edit or a change of tempo, perhaps for another time: a new occurrence under the same name, by which a judge
   * knows the note it was told of. The name is `sourceId`'s own: another source may use the same.
   */
  readonly noteId?: string;
  /**
   * Whether the note's source follows the Session itself, and ends the note or takes it back where playback goes on and
   * the note does not: an instrument leaves it to that ({@link staysScheduled}). Absent for a source that gives a note
   * once, whose notes an instrument withdraws at every command to the Session.
   */
  readonly follows?: boolean;
}

/**
 * Whether an instrument keeps what it has scheduled of a note when the Session invalidates its schedule, for the `cause`
 * that its scheduling event names. At a `rate` and a `loop` playback goes on, and a note that `follows` the Session stays,
 * begun or not: its source ends it, or takes it back, itself, and gives it no second time. At any other command, which
 * stops playback or begins it, and where no cause is named, everything goes.
 */
export function staysScheduled({follows}: Pick<NoteEvent, 'follows'>, cause: SessionSchedulingEvent['cause']): boolean {
  return follows === true && (cause === 'rate' || cause === 'loop');
}

function nonempty(value: unknown, name: string): void {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${name} must be a nonempty string`);
}

/** Reject malformed events before any consumer sees them. */
export function assertNoteEvent(event: NoteEvent): void {
  if (!event || typeof event !== 'object') throw new TypeError('Note event must be an object');
  nonempty(event.occurrenceId, 'occurrenceId');
  nonempty(event.sourceId, 'sourceId');
  nonempty(event.axis, 'axis');
  const {midi, cents} = event.pitch ?? ({} as NotePitch);
  if (!Number.isFinite(midi) || midi < 0 || midi > 127) throw new RangeError('pitch.midi must be within 0–127');
  if (cents !== undefined && !Number.isFinite(cents)) throw new RangeError('pitch.cents must be finite');
  if (!Number.isFinite(event.velocity) || event.velocity < 0 || event.velocity > 1) throw new RangeError('velocity must be within 0–1');
  if (event.gate !== 'on' && event.gate !== 'off' && event.gate !== 'cancel') throw new TypeError(`Unknown note gate: ${String(event.gate)}`);
  if (!Number.isFinite(event.time)) throw new RangeError('time must be finite');
  if (!Number.isInteger(event.epoch) || event.epoch < 0) throw new RangeError('epoch must be a nonnegative integer');
  if (event.continued !== undefined && typeof event.continued !== 'boolean') throw new TypeError('continued must be a boolean');
  if (event.noteId !== undefined) nonempty(event.noteId, 'noteId');
  if (event.follows !== undefined && typeof event.follows !== 'boolean') throw new TypeError('follows must be a boolean');
}

/** Options of `NoteOutputPort`: its ID, and where a listener's failure goes. */
export interface NoteOutputPortOptions {
  id?: string;
  onListenerError?: (error: unknown) => void;
}

/**
 * Producer side of the note family. It tracks held occurrences so that a
 * disconnect or disposal can release exactly what this producer started.
 */
export class NoteOutputPort {
  readonly id: string;
  readonly family = 'note' as const;
  readonly direction = 'output' as const;
  readonly multiplicity = 'sum' as const;
  readonly schemaVersion = 1 as const;
  readonly #listeners: PortListeners<NoteEvent>;
  readonly #disposeListeners: PortListeners<void>;
  readonly #held = new Map<string, NoteEvent>();
  #disposed = false;

  constructor(options: NoteOutputPortOptions = {}) {
    this.id = options.id ?? 'notes';
    this.#listeners = new PortListeners(options.onListenerError);
    this.#disposeListeners = new PortListeners(options.onListenerError);
    Object.freeze(this);
  }

  get disposed(): boolean { return this.#disposed; }
  get readiness(): PortReadiness { return this.#disposed ? 'detached' : 'ready'; }
  /** Occurrences whose `on` has not yet been followed by `off` or `cancel`. */
  get held(): readonly NoteEvent[] { return Object.freeze([...this.#held.values()]); }
  /** Whether an occurrence is one of those. */
  holds(occurrenceId: string): boolean { return this.#held.has(occurrenceId); }

  /** Commit the gate change, then notify. An `off`/`cancel` for an unknown occurrence is rejected. */
  emit(event: NoteEvent): void {
    if (this.#disposed) throw new Error('NoteOutputPort is disposed');
    assertNoteEvent(event);
    const frozen = Object.freeze({...event, pitch: Object.freeze({...event.pitch})});
    if (frozen.gate === 'on') {
      if (this.#held.has(frozen.occurrenceId)) throw new Error(`Note occurrence is already held: ${frozen.occurrenceId}`);
      this.#held.set(frozen.occurrenceId, frozen);
    } else if (!this.#held.delete(frozen.occurrenceId)) {
      throw new Error(`Unknown note occurrence: ${frozen.occurrenceId}`);
    }
    this.#listeners.emit(frozen);
  }

  /** The optional terminal callback runs after held notes are cancelled. */
  subscribe(listener: (event: NoteEvent) => void, onDispose?: () => void): () => void {
    if (this.#disposed) throw new Error('NoteOutputPort is disposed');
    const unsubscribe = this.#listeners.add(listener);
    let unsubscribeDispose: (() => void) | undefined;
    try { if (onDispose) unsubscribeDispose = this.#disposeListeners.add(onDispose); }
    catch (error) { unsubscribe(); throw error; }
    return () => { unsubscribe(); unsubscribeDispose?.(); };
  }

  /** Cancel every held occurrence at `time` on its own axis, then detach all consumers. */
  dispose(time?: number): void {
    if (this.#disposed) return;
    if (time !== undefined && !Number.isFinite(time)) throw new RangeError('time must be finite');
    const held = [...this.#held.values()];
    this.#held.clear();
    // Terminal before callbacks: a listener cannot add another held note or
    // recursively dispose while this output is releasing its consumers.
    this.#disposed = true;
    try {
      for (const event of held) {
        this.#listeners.emit(Object.freeze({...event, gate: 'cancel', time: time ?? event.time}));
      }
      this.#disposeListeners.emit();
    } finally { this.#listeners.clear(); this.#disposeListeners.clear(); }
  }
}

/** What an instrument or note sink does with admitted events. */
export interface NoteInputHandler {
  /** The producer is supplied for connected outputs, absent for direct accept(). */
  accept(event: NoteEvent, producer?: NoteOutputPort): void;
  /** Withdraw any producer-owned work, including a previously scheduled off. */
  disconnect?(producer: NoteOutputPort): void;
}

/** Options of `NoteInputPort`: its ID, and how many producers it accepts. */
export interface NoteInputPortOptions {
  id?: string;
  multiplicity?: PortMultiplicity;
}

/**
 * Consumer side of the note family. Each connection remembers the occurrences
 * it delivered, so releasing the connection cancels only those.
 */
export class NoteInputPort {
  readonly id: string;
  readonly family = 'note' as const;
  readonly direction = 'input' as const;
  readonly multiplicity: PortMultiplicity;
  readonly schemaVersion = 1 as const;
  readonly #handler: NoteInputHandler;
  readonly #connections = new Map<NoteOutputPort, ConnectionLease>();
  readonly #disconnecting = new Set<NoteOutputPort>();
  #disposed = false;

  constructor(handler: NoteInputHandler, options: NoteInputPortOptions = {}) {
    if (!handler || typeof handler.accept !== 'function') throw new TypeError('Note input needs a handler with accept()');
    const multiplicity = options.multiplicity ?? 'sum';
    if (multiplicity !== 'single' && multiplicity !== 'sum') throw new TypeError(`Unknown port multiplicity: ${String(multiplicity)}`);
    this.#handler = handler;
    this.id = options.id ?? 'notes';
    this.multiplicity = multiplicity;
    Object.freeze(this);
  }

  get disposed(): boolean { return this.#disposed; }
  get readiness(): PortReadiness { return this.#disposed ? 'detached' : 'ready'; }
  get producers(): readonly NoteOutputPort[] { return Object.freeze([...this.#connections.keys()]); }

  /** Deliver one event directly, for a producer that is not a port (for example a test or a UI). */
  accept(event: NoteEvent): void {
    if (this.#disposed) throw new Error('NoteInputPort is disposed');
    assertNoteEvent(event);
    this.#handler.accept(event);
  }

  connect(output: NoteOutputPort): ConnectionLease {
    if (this.#disposed) throw new Error('NoteInputPort is disposed');
    if (output.disposed) throw new Error('NoteOutputPort is disposed');
    if (this.#disconnecting.has(output)) throw new Error('Note output is disconnecting from this input');
    if (this.#connections.has(output)) throw new Error(`Note output is already connected to input: ${this.id}`);
    if (this.multiplicity === 'single' && this.#connections.size > 0) {
      throw new Error(`Note input accepts a single producer: ${this.id}`);
    }
    const delivered = new Map<string, NoteEvent>();
    const unsubscribe = output.subscribe((event) => {
      if (!lease.active) return;
      if (event.gate === 'on') delivered.set(event.occurrenceId, event);
      else if (!delivered.delete(event.occurrenceId)) return;
      this.#handler.accept(event, output);
    }, () => lease.release());
    const lease = createConnectionLease(() => {
      if (this.#connections.get(output) === lease) this.#connections.delete(output);
      unsubscribe();
      this.#disconnecting.add(output);
      try {
        let failure: unknown;
        for (const event of [...delivered.values()]) {
          try { this.#handler.accept({...event, gate: 'cancel'}, output); } catch (error) { failure ??= error; }
        }
        delivered.clear();
        try { this.#handler.disconnect?.(output); } catch (error) { failure ??= error; }
        if (failure !== undefined) throw failure;
      } finally { this.#disconnecting.delete(output); }
    });
    this.#connections.set(output, lease);
    return lease;
  }

  /** Release every connection; each cancels only the occurrences it delivered. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    let failure: unknown;
    for (const lease of [...this.#connections.values()]) {
      try { lease.release(); } catch (error) { failure ??= error; }
    }
    this.#connections.clear();
    if (failure !== undefined) throw failure;
  }
}
