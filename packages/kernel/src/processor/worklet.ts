import {
  processorAudioParams, processorSignature, resolveProcessorDefinition,
  type ProcessorAudioParamDescriptor, type ProcessorDefinition, type ResolvedProcessorDefinition,
} from './definition';
import {
  PROCESSOR_IMMEDIATE_FRAME, PROCESSOR_PROTOCOL_VERSION,
  type ProcessorConfigMessage, type ProcessorMessage, type ProcessorNodeOptions, type ProcessorNoteMessage, type ProcessorReport,
  type ProcessorTransportMessage,
} from './protocol';
import {ProcessorRing} from './ring';
import {weigh} from '../weigh';

// Audio-thread authoring kit. An author's worklet file imports this entry and
// calls defineProcessor(); the author's bundler emits the worklet file. Nothing
// here touches a global at import time, so the entry stays importable in Node,
// SSR and on the main thread.

/**
 * One render quantum. The object and its arrays are reused between calls:
 * read and write them only inside `process`, and never keep a reference.
 */
export interface ProcessorBlock {
  /** `inputs[port][channel]`; a disconnected port has no channels. */
  inputs: readonly (readonly Float32Array[])[];
  /** `outputs[port][channel]`, zero-filled before each call. */
  outputs: readonly (readonly Float32Array[])[];
  /**
   * `params[id]` holds one value for a k-rate parameter, or for an a-rate
   * parameter that is constant in this block, and one value per frame
   * otherwise. Automation and connected modulators are already summed in.
   */
  params: Readonly<Record<string, Float32Array>>;
  /** Absolute frame of the block's first sample; `frame / sampleRate` is audio reference time. */
  frame: number;
  sampleRate: number;
  /** The Session transport at the block's first frame, when the definition declares `transport`. */
  transport?: ProcessorTransport;
}

/**
 * The Session transport as the audio thread sees it, derived each block from
 * the last anchor the module posted. Reused between calls; read-only.
 */
export interface ProcessorTransport {
  /** False while paused, stopped, invalidated or before a scheduled start. */
  playing: boolean;
  /** Session seconds at the block's first frame, folded into the loop when one is set. */
  position: number;
  rate: number;
  loop: Readonly<{startSeconds: number; endSeconds: number}> | null;
  /** The Session's scheduling epoch; it changes whenever earlier timing became invalid. */
  epoch: number;
}

/**
 * One gate change of one note occurrence, delivered just before the `process`
 * call of the block it falls in. The object is reused: copy what you keep.
 */
export interface ProcessorNoteEvent {
  gate: 'on' | 'off' | 'cancel';
  /** Small integer, stable while the note is held; `off` and `cancel` name the `on` they end. */
  occurrence: number;
  midi: number;
  cents: number;
  /** Normalized 0–1. */
  velocity: number;
  /** Frame within the coming block (0 to block length − 1) at which the change applies. */
  frameOffset: number;
  epoch: number;
}

/** What `create` receives. Allocate every buffer, table and voice here. */
export interface ProcessorSetup {
  readonly definition: ResolvedProcessorDefinition;
  readonly sampleRate: number;
  /** The `config` the module was created with, if any. */
  readonly config: unknown;
  /** Post an author-defined observation to the main thread. Not for per-block use. */
  report(data: unknown): void;
  /**
   * The compiled module from `source.wasm`, if any. Instantiate it here with
   * `new WebAssembly.Instance(setup.wasm, imports)`; the instance and its
   * memory belong to this processor.
   */
  readonly wasm?: WebAssembly.Module;
  /**
   * The writer side of this node's shared ring, when the definition requests
   * one and the page can share memory. Absent otherwise: a processor whose
   * ring is optional must work without it. `write` never blocks or allocates.
   */
  readonly ring?: ProcessorRing;
}

/**
 * The author's DSP. `process` and `note` run on the audio thread once per
 * render quantum: they must not allocate, create closures or strings, or post
 * messages.
 */
export interface ProcessorImplementation<State> {
  create(setup: ProcessorSetup): State;
  process(state: State, block: ProcessorBlock): void;
  /**
   * Required when the definition declares `noteInput`. Called in time order
   * for every note change in the coming block, before `process`. `cancel`
   * means stop at once, without a release phase.
   */
  note?(state: State, event: ProcessorNoteEvent): void;
  /** Non-real-time configuration posted by the module. */
  message?(state: State, data: unknown): void;
}

interface WorkletPort {
  onmessage: ((event: {data: unknown}) => void) | null;
  postMessage(message: unknown): void;
}

/** The part of `AudioWorkletGlobalScope` the kit uses; injectable for tests. */
export interface ProcessorWorkletScope {
  registerProcessor(name: string, processor: unknown): void;
  AudioWorkletProcessor: new () => {readonly port: WorkletPort};
  readonly currentFrame: number;
  readonly sampleRate: number;
}

function workletScope(): ProcessorWorkletScope {
  const scope = globalThis as unknown as Partial<ProcessorWorkletScope>;
  if (typeof scope.registerProcessor !== 'function' || typeof scope.AudioWorkletProcessor !== 'function') {
    throw new Error('defineProcessor must run inside an AudioWorklet module loaded by prepareProcessor.');
  }
  return scope as ProcessorWorkletScope;
}

/** Render quantum length when a processor has no output channel to measure. */
const QUANTUM = 128;

/**
 * Pending note changes in frame order. All allocation happens on message
 * arrival; dispatch inside `process` only advances an index and touches a Set.
 */
class NoteQueue {
  #events: ProcessorNoteMessage[] = [];
  #head = 0;

  #compact(): void {
    if (this.#head === 0) return;
    this.#events.splice(0, this.#head);
    this.#head = 0;
  }

  /**
   * Withdraw every scheduled change still queued, and queue an immediate
   * cancel for each sounding scheduled occurrence. Immediate gestures stay,
   * and so does, where playback goes on, a note that follows it.
   */
  flush(scheduled: Set<number>, epoch: number, goesOn = false): void {
    this.#compact();
    const withdrawn = new Set<number>();
    for (const event of this.#events) if (event.gate === 'on' && event.frame !== PROCESSOR_IMMEDIATE_FRAME && !(goesOn && event.follows)) withdrawn.add(event.occurrence);
    this.#events = this.#events.filter(event => !withdrawn.has(event.occurrence) && !scheduled.has(event.occurrence));
    for (const occurrence of scheduled) {
      this.#events.unshift({type: 'note', gate: 'cancel', occurrence, midi: 0, cents: 0, velocity: 0, frame: PROCESSOR_IMMEDIATE_FRAME, epoch});
    }
    scheduled.clear();
  }

  /** Admit one change. Returns false when it ends nothing. */
  admit(message: ProcessorNoteMessage, active: ReadonlySet<number>): boolean {
    this.#compact();
    if (message.gate === 'cancel' && !active.has(message.occurrence)) {
      // Cancelled before its onset: withdraw it entirely, so it never sounds.
      this.#events = this.#events.filter(event => event.occurrence !== message.occurrence);
      return false;
    }
    if (message.gate === 'off') {
      // A later release replaces one still queued, so a scheduled end can move
      // earlier or later until it is reached.
      this.#events = this.#events.filter(event => event.occurrence !== message.occurrence || event.gate !== 'off');
    }
    if (message.gate !== 'on') {
      // A release never overtakes its own onset, even with an earlier time:
      // it takes the onset's frame instead.
      for (let last = this.#events.length - 1; last >= 0; last--) {
        const onset = this.#events[last];
        if (onset.occurrence !== message.occurrence) continue;
        if (onset.frame > message.frame) message = {...message, frame: onset.frame};
        break;
      }
    }
    let index = this.#events.length;
    while (index > 0 && this.#events[index - 1].frame > message.frame) index--;
    this.#events.splice(index, 0, message);
    return true;
  }

  /** The next change due before `end`, or undefined. */
  next(end: number): ProcessorNoteMessage | undefined {
    const event = this.#events[this.#head];
    if (event === undefined || event.frame >= end) return undefined;
    this.#head++;
    return event;
  }
}

/** Each end says what it has taken after so much of it; a report counts as one more for each so many bytes. */
const STEP = 250, LONG = 1024;

/**
 * The processor's end of its exchange with the page: what `thread-link.ts` says
 * of a thread. Nothing here throws, so a report that finds no room is dropped.
 */
class PageLink {
  readonly #post: (report: ProcessorReport) => void;
  readonly #most: number | undefined;
  #sent = 0;
  #handled = 0;
  #full = false;
  /** What the message being handled descends from: a report sent in answer is of the same. */
  #from: number | undefined;

  constructor(post: (report: ProcessorReport) => void, most: number | undefined) {
    this.#post = post;
    this.#most = most;
    // The page holds nothing back for a processor that does not say what it has come to: say first that this one does.
    if (most !== undefined) post({type: 'handled', amount: 0});
  }

  report(data: unknown): void {
    if (this.#most === undefined) { this.#post({type: 'data', data}); return; }
    if (this.#full) return;
    const cost = 1 + Math.floor(weigh(data, this.#most * LONG) / LONG);
    if (this.#sent + cost > this.#most) { this.#full = true; this.#post({type: 'full'}); return; }
    this.#post(this.#from === undefined ? {type: 'data', data, cost} : {type: 'data', data, cost, from: this.#from});
    this.#sent += cost;
  }

  /** Run `work`, by which the author's code handles `message`. */
  answering(message: ProcessorConfigMessage, work: () => void): void {
    this.#from = message.from;
    try { work(); } finally { this.#from = undefined; }
  }

  /** Take note of a message from the page; true when it was about the exchange alone. */
  take(message: ProcessorMessage): boolean {
    if (message.type === 'taken') { this.#sent -= message.amount ?? 0; return true; }
    if (message.type === 'drain') { this.#sent = this.#handled = 0; this.#full = false; this.#post({type: 'drained'}); return true; }
    if (message.type === 'config' && message.cost) {
      this.#handled += message.cost;
      if (this.#handled >= STEP) { this.#post({type: 'handled', amount: this.#handled}); this.#handled = 0; }
    }
    return false;
  }
}

/** What one definition's subclass hands the shared processor class. */
interface ProcessorSpec {
  readonly resolved: ResolvedProcessorDefinition;
  readonly implementation: ProcessorImplementation<unknown>;
  readonly lateInterval: number;
}

type ProcessorBase = new (options?: {processorOptions?: ProcessorNodeOptions}) => {readonly port: WorkletPort};
const bases = new WeakMap<ProcessorWorkletScope, ProcessorBase>();

/**
 * The processor logic, created once per worklet scope. Every definition is a
 * thin subclass carrying its descriptors and spec, so a worklet file that
 * defines several processors holds one copy of the per-block code.
 */
function processorBase(scope: ProcessorWorkletScope): ProcessorBase {
  const cached = bases.get(scope);
  if (cached) return cached;
  class SharedProcessor extends scope.AudioWorkletProcessor {
    readonly #spec: ProcessorSpec;
    #state: unknown;
    #failed = false;
    /** The owner disposed the node; `process` returns false so Web Audio can release it. */
    #closed = false;
    readonly #block: ProcessorBlock = {inputs: [], outputs: [], params: {}, frame: 0, sampleRate: scope.sampleRate};
    readonly #notes = new NoteQueue();
    readonly #active = new Set<number>();
    /** Sounding occurrences that came from a schedule rather than a live gesture, and those whose source follows the Session and ends them itself. */
    readonly #scheduled = new Set<number>();
    readonly #following = new Set<number>();
    #anchor: ProcessorTransportMessage | undefined;
    readonly #transport: ProcessorTransport = {playing: false, position: 0, rate: 1, loop: null, epoch: 0};
    readonly #event: ProcessorNoteEvent = {gate: 'on', occurrence: 0, midi: 0, cents: 0, velocity: 0, frameOffset: 0, epoch: 0};
    #late = 0;
    #lateReported = -Infinity;
    /** The frame that the browser gave the last block, and the one that the next block begins with. */
    #given = -1;
    #next = 0;

    constructor(options?: {processorOptions?: ProcessorNodeOptions}) {
      super();
      const spec = (new.target as unknown as {spec: ProcessorSpec}).spec;
      this.#spec = spec;
      const {resolved, implementation} = spec;
      const node = options?.processorOptions;
      const page = new PageLink(report => this.port.postMessage(report), node?.waiting);
      try {
        if (node && node.protocol !== PROCESSOR_PROTOCOL_VERSION) {
          throw new Error(`Processor ${resolved.name} speaks protocol ${PROCESSOR_PROTOCOL_VERSION}; its module sent ${node.protocol}.`);
        }
        this.#state = implementation.create({
          definition: resolved,
          sampleRate: scope.sampleRate,
          config: node?.config,
          report: data => page.report(data),
          ...(node?.wasm && {wasm: node.wasm}),
          ...(node?.ring && {ring: new ProcessorRing(node.ring)}),
        });
      } catch (error) { this.#fail(error); }
      this.port.onmessage = event => {
        const message = event.data as ProcessorMessage | undefined;
        if (this.#failed || !message || page.take(message)) return;
        if (message.type === 'note') {
          if (resolved.noteInput) this.#notes.admit(message, this.#active);
        } else if (message.type === 'flush') {
          if (!message.goesOn) { for (const occurrence of this.#following) this.#scheduled.add(occurrence); this.#following.clear(); }
          if (resolved.noteInput) this.#notes.flush(this.#scheduled, message.epoch, message.goesOn);
        } else if (message.type === 'transport') {
          if (resolved.transport) this.#anchor = message;
        } else if (message.type === 'close') {
          this.#closed = true;
        } else if (message.type === 'sync') {
          this.port.postMessage({type: 'synced', id: message.id} satisfies ProcessorReport);
        } else if (message.type === 'config' && implementation.message) {
          try { page.answering(message, () => implementation.message!(this.#state, message.data)); } catch (error) { this.#fail(error); }
        }
      };
    }

    process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean {
      if (this.#failed || this.#closed) return false;
      const {resolved, implementation} = this.#spec;
      const block = this.#block;
      block.inputs = inputs;
      block.outputs = outputs;
      block.params = parameters;
      const length = outputs[0]?.[0]?.length ?? QUANTUM, given = scope.currentFrame;
      // While a page changes its audio graph, Chromium can give a block the frame of the one before it.
      block.frame = given === this.#given ? this.#next : given;
      this.#given = given;
      this.#next = block.frame + length;
      if (resolved.transport) block.transport = this.#readTransport(block.frame);
      try {
        if (resolved.noteInput) this.#dispatch(block.frame, length);
        implementation.process(this.#state, block);
      } catch (error) {
        for (const port of outputs) for (const channel of port) channel.fill(0);
        this.#fail(error);
        return false;
      }
      return true;
    }

    #dispatch(frame: number, length: number): void {
      const {implementation, lateInterval} = this.#spec;
      const event = this.#event;
      for (let message = this.#notes.next(frame + length); message; message = this.#notes.next(frame + length)) {
        if (message.gate === 'on') {
          if (this.#active.has(message.occurrence)) continue;
          this.#active.add(message.occurrence);
          if (message.frame !== PROCESSOR_IMMEDIATE_FRAME) (message.follows ? this.#following : this.#scheduled).add(message.occurrence);
        } else {
          if (!this.#active.delete(message.occurrence)) continue;
          this.#scheduled.delete(message.occurrence);
          this.#following.delete(message.occurrence);
        }
        if (message.frame === PROCESSOR_IMMEDIATE_FRAME) event.frameOffset = 0;
        else if (message.frame < frame) {
          event.frameOffset = 0;
          // A cancel means "stop now"; a producer releasing its held notes
          // sends them with past times, which is not a scheduling failure.
          if (message.gate !== 'cancel') this.#late++;
        } else event.frameOffset = message.frame - frame;
        event.gate = message.gate;
        event.occurrence = message.occurrence;
        event.midi = message.midi;
        event.cents = message.cents;
        event.velocity = message.velocity;
        event.epoch = message.epoch;
        implementation.note!(this.#state, event);
      }
      if (this.#late > 0 && frame - this.#lateReported >= lateInterval) {
        const report: ProcessorReport = {type: 'late', count: this.#late};
        this.port.postMessage(report);
        this.#late = 0;
        this.#lateReported = frame;
      }
    }

    #readTransport(frame: number): ProcessorTransport {
      const transport = this.#transport;
      const anchor = this.#anchor;
      if (!anchor) return transport;
      const started = anchor.running && frame >= anchor.originFrame;
      let position = started ? anchor.originSeconds + ((frame - anchor.originFrame) / scope.sampleRate) * anchor.rate : anchor.originSeconds;
      const loop = anchor.loop;
      if (loop && loop.endSeconds > loop.startSeconds && position >= loop.endSeconds) {
        position = loop.startSeconds + ((position - loop.startSeconds) % (loop.endSeconds - loop.startSeconds));
      }
      transport.playing = started;
      transport.position = position;
      transport.rate = anchor.rate;
      transport.loop = loop;
      transport.epoch = anchor.epoch;
      return transport;
    }

    #fail(error: unknown): void {
      if (this.#failed) return;
      this.#failed = true;
      const report: ProcessorReport = {type: 'error', message: error instanceof Error ? error.message : String(error)};
      try { this.port.postMessage(report); } catch { /* The main thread may already be gone. */ }
    }
  }

  bases.set(scope, SharedProcessor);
  return SharedProcessor;
}

// What the copies of this kit have registered in one worklet scope, by name. An AudioContext has one scope and a
// name is registered in it once, for good; but a page and a plugin it hosts — a component exported as a Web Audio
// Module — each carry their own copy of the packages, and each prepares the processors it uses in the host's context.
// The key is in the global symbol registry, so every copy finds the same list on the scope.
const REGISTRATIONS = Symbol.for('webmusic.processor.registrations');

function registrations(scope: ProcessorWorkletScope): Map<string, string> {
  const holder = scope as unknown as Record<symbol, Map<string, string> | undefined>;
  return holder[REGISTRATIONS] ??= new Map<string, string>();
}

/**
 * Register a processor for `definition` in the current worklet scope. Call it
 * once at the top level of the worklet file, with the same definition object
 * the main thread passes to `prepareProcessor`.
 *
 * A second copy of this kit in the same scope that defines the same
 * `id@version` with the same definition registers nothing: the class already
 * there serves both, as `prepareProcessor` shares one load on the main
 * thread. A different definition under that name throws; change its version.
 *
 * If `create`, `note` or `process` throws, the processor reports the error
 * once, goes silent and stops; it does not restart itself.
 *
 * With `noteInput`, the kit keeps a queue of note changes sorted by frame and
 * delivers each one to `note` before the `process` call of its block, with
 * its frame offset. A change that arrives after its frame plays at the start
 * of the next block and is counted (a late `cancel` is not counted: it means
 * stop now); the counts reach the main thread at most
 * four times a second. `cancel` before an onset withdraws that note entirely.
 * When the module's Session invalidates its schedule, the kit withdraws every
 * queued scheduled onset and cancels every sounding scheduled note; live
 * gestures continue. With `transport`, `block.transport` gives the Session
 * position at each block's first frame.
 */
export function defineProcessor<State>(
  definition: ProcessorDefinition | ResolvedProcessorDefinition,
  implementation: ProcessorImplementation<State>,
  scope: ProcessorWorkletScope = workletScope(),
): void {
  const resolved = resolveProcessorDefinition(definition);
  if (typeof implementation?.create !== 'function' || typeof implementation.process !== 'function') {
    throw new TypeError('A processor implementation needs create() and process().');
  }
  if (resolved.noteInput && typeof implementation.note !== 'function') {
    throw new TypeError(`Processor ${resolved.name} declares note input, so its implementation needs note().`);
  }
  // The same processor, defined by another copy of the kit that speaks the same protocol: nothing to register.
  const registered = registrations(scope), mark = `${PROCESSOR_PROTOCOL_VERSION}:${processorSignature(resolved)}`;
  const earlier = registered.get(resolved.name);
  if (earlier === mark) return;
  if (earlier !== undefined) {
    throw new Error(`Processor ${resolved.name} is already registered in this audio context with a different definition; change its version.`);
  }
  const parameterDescriptors: readonly ProcessorAudioParamDescriptor[] = processorAudioParams(resolved);
  const lateInterval = Math.max(QUANTUM, Math.floor(scope.sampleRate / 4));

  const spec: ProcessorSpec = Object.freeze({resolved, implementation: implementation as ProcessorImplementation<unknown>, lateInterval});
  class AuthoredProcessor extends processorBase(scope) {
    static readonly spec = spec;
    static get parameterDescriptors(): readonly ProcessorAudioParamDescriptor[] { return parameterDescriptors; }
  }
  scope.registerProcessor(resolved.name, AuthoredProcessor);
  registered.set(resolved.name, mark);
}
