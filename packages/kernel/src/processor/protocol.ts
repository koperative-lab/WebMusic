// Messages between a processor module (main thread) and its processor (audio
// thread). Types and constants only: both sides import this file, and it
// must stay free of runtime dependencies.

/** Bumped when a message shape changes incompatibly; the two sides must match. */
export const PROCESSOR_PROTOCOL_VERSION = 1;

/** `frame` of a note that plays as soon as possible: a live gesture with no scheduled time. */
export const PROCESSOR_IMMEDIATE_FRAME = -1;

/** `processorOptions` handed to the processor's constructor. */
export interface ProcessorNodeOptions {
  readonly protocol: number;
  /** The `id@version` the node was created for. */
  readonly name: string;
  /** Author-defined, structured-cloneable initial configuration. */
  readonly config?: unknown;
  /** The module compiled during preparation, when the source supplied `wasm`. */
  readonly wasm?: WebAssembly.Module;
  /** This node's shared ring, when the definition requests one and memory can be shared. */
  readonly ring?: SharedArrayBuffer;
  /**
   * How many of its reports may wait for the page. A page that says so also
   * says what it has taken ({@link ProcessorFlowMessage}); without it nothing
   * is counted.
   */
  readonly waiting?: number;
}

/** Author-defined configuration; never used for per-block control. */
export interface ProcessorConfigMessage {
  readonly type: 'config';
  readonly data: unknown;
  /** Given with a message of a graph: how much it counts among what waits for the processor. */
  readonly cost?: number;
  /** Given with a message of a graph: the number of the message it descends from. */
  readonly from?: number;
}

/**
 * The page's part in keeping the queue between the two from filling: `taken`
 * tells the `amount` of the processor's reports it has taken since it last said
 * so, and `drain`, after too much waited on either side, that both begin again.
 */
export interface ProcessorFlowMessage {
  readonly type: 'taken' | 'drain';
  readonly amount?: number;
}

/**
 * One gate change of one note occurrence, already converted for the audio
 * thread: an absolute context frame instead of seconds, an integer occurrence
 * instead of a string ID.
 */
export interface ProcessorNoteMessage {
  readonly type: 'note';
  readonly gate: 'on' | 'off' | 'cancel';
  readonly occurrence: number;
  readonly midi: number;
  readonly cents: number;
  /** Normalized 0–1. */
  readonly velocity: number;
  /**
   * Absolute frame on the context's sample clock, or {@link PROCESSOR_IMMEDIATE_FRAME}
   * for a live gesture that plays at the next block without counting as late.
   */
  readonly frame: number;
  readonly epoch: number;
  /** Whether the note's source follows the Session and ends the note itself: a flush where playback `goesOn` leaves it. */
  readonly follows?: boolean;
}

/** A Session anchor copied to the audio thread. The processor cannot write it. */
export interface ProcessorTransportMessage {
  readonly type: 'transport';
  /** Absolute frame at which the Session position is `originSeconds`; before it the position holds. */
  readonly originFrame: number;
  /** Session seconds at `originFrame`. */
  readonly originSeconds: number;
  readonly rate: number;
  readonly running: boolean;
  readonly loop: Readonly<{startSeconds: number; endSeconds: number}> | null;
  readonly epoch: number;
}

/**
 * The Session invalidated its schedule (seek, pause, stop, loop or rate
 * change): withdraw every queued scheduled onset and cancel every sounding
 * scheduled note. Live gestures (immediate frame) are untouched, and so is,
 * where playback goes on (a rate, a loop), a note that `follows` it.
 */
export interface ProcessorFlushMessage {
  readonly type: 'flush';
  readonly epoch: number;
  readonly goesOn?: boolean;
}

/** The owner released the node: the processor stops at its next block instead of waiting for collection. */
export interface ProcessorCloseMessage {
  readonly type: 'close';
}

/**
 * Asks the processor to answer with `synced` and this `id` once it has taken in
 * everything posted before (DEC-068). An offline render waits for the answer:
 * it would otherwise pass the frame of a note that is still on its way.
 */
export interface ProcessorSyncMessage {
  readonly type: 'sync';
  readonly id: number;
}

/**
 * A message of a graph as it crosses to and from a processor (DEC-109): its
 * selector — `list`, `float`, `bang` or a word — and the values of its atoms
 * in order. Plain data, so it is cloned between the threads.
 */
export interface ProcessorGraphMessage {
  readonly selector: string;
  readonly values: readonly (number | string)[];
}

/** Whether `data` is a `ProcessorGraphMessage`. */
export function isProcessorGraphMessage(data: unknown): data is ProcessorGraphMessage {
  if (data === null || typeof data !== 'object') return false;
  const {selector, values} = data as {selector?: unknown; values?: unknown};
  return typeof selector === 'string' && selector.length > 0 && Array.isArray(values)
    && values.every(value => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)));
}

/** Everything the main thread can post to a processor. */
export type ProcessorMessage = ProcessorConfigMessage | ProcessorNoteMessage | ProcessorTransportMessage | ProcessorFlushMessage | ProcessorFlowMessage | ProcessorCloseMessage | ProcessorSyncMessage;

/** The processor threw; Web Audio has stopped calling it. Sent once. */
export interface ProcessorErrorReport {
  readonly type: 'error';
  readonly message: string;
}

/** Note events that arrived after their frame since the last report. Posted at most four times a second. */
export interface ProcessorLateReport {
  readonly type: 'late';
  readonly count: number;
}

/** Author-defined observation, posted at a bounded rate. */
export interface ProcessorDataReport {
  readonly type: 'data';
  readonly data: unknown;
  /** Given when the page said how many may wait: how much it counts among them. */
  readonly cost?: number;
  /** Given with what is sent while a message is handled: that message's `from`. */
  readonly from?: number;
}

/**
 * The processor's part in keeping the queue between the two from filling:
 * `handled` tells the `amount` of the graph's messages it has taken since it
 * last said so, first of all 0, from which the page knows that it counts them;
 * `full` that too many of its reports wait and no more follow, and `drained`
 * that it begins again.
 */
export interface ProcessorFlowReport {
  readonly type: 'handled' | 'full' | 'drained';
  readonly amount?: number;
}

/** Everything posted before the `sync` with this `id` has been taken in. */
export interface ProcessorSyncedReport {
  readonly type: 'synced';
  readonly id: number;
}

/** Everything a processor can post to the main thread. */
export type ProcessorReport = ProcessorErrorReport | ProcessorLateReport | ProcessorDataReport | ProcessorFlowReport | ProcessorSyncedReport;
