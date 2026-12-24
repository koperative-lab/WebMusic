import {MAX_WAITING_MESSAGES} from '../module/cascade';
import type {ParamDescriptor, ParamHandle} from '../module/parameter';
import {holdOfflineRender, isOfflineModuleContext} from '../render-ticks';
import {ThreadLink, type ThreadPort, type ThreadData} from '../thread-link';
import type {ResolvedProcessorDefinition} from './definition';
import {preparedWasm, ProcessorUnavailableError} from './prepare';
import {processorCapabilities, ProcessorRing} from './ring';
import {PROCESSOR_PROTOCOL_VERSION, type ProcessorMessage, type ProcessorNodeOptions, type ProcessorReport} from './protocol';

/** Builds the node; injectable for tests and for applications that wrap node creation. */
export type ProcessorNodeFactory = (context: BaseAudioContext, name: string, options: AudioWorkletNodeOptions) => AudioWorkletNode;

function defaultNodeFactory(context: BaseAudioContext, name: string, options: AudioWorkletNodeOptions): AudioWorkletNode {
  const Constructor = (globalThis as {AudioWorkletNode?: typeof AudioWorkletNode}).AudioWorkletNode;
  if (typeof Constructor !== 'function') throw new ProcessorUnavailableError('AudioWorkletNode is unavailable in this environment.');
  return new Constructor(context, name, options);
}

/** @internal Shared by processor modules and processor effects. */
export function createProcessorNode(
  audio: BaseAudioContext,
  definition: ResolvedProcessorDefinition,
  options: {
    readonly config?: unknown;
    readonly baseValues: Readonly<Record<string, number>>;
    readonly createNode?: ProcessorNodeFactory;
    /** Fix every input to this channel count (an insert has exactly one input bus). */
    readonly inputChannels?: number;
    /** Give the node the definition's shared ring when memory can be shared. Default true. */
    readonly ring?: boolean;
  },
): AudioWorkletNode {
  const wasm = preparedWasm(audio, definition);
  const ring = definition.sharedRing && options.ring !== false && processorCapabilities().sharedMemory
    ? ProcessorRing.create(definition.sharedRing.capacity) : undefined;
  const processorOptions: ProcessorNodeOptions = {
    protocol: PROCESSOR_PROTOCOL_VERSION, name: definition.name, config: options.config, waiting: MAX_WAITING_MESSAGES,
    ...(wasm && {wasm}), ...(ring && {ring: ring.buffer}),
  };
  const node = (options.createNode ?? defaultNodeFactory)(audio, definition.name, {
    numberOfInputs: definition.audioInputs.length,
    numberOfOutputs: definition.audioOutputs.length,
    outputChannelCount: definition.audioOutputs.map(port => port.channels),
    ...(options.inputChannels !== undefined && {
      channelCount: options.inputChannels, channelCountMode: 'explicit' as const, channelInterpretation: 'speakers' as const,
    }),
    parameterData: {...options.baseValues},
    processorOptions,
  });
  if (ring) rings.set(node, ring);
  if (isOfflineModuleContext(audio)) arrivals.set(node, new RenderArrivals(audio, node));
  return node;
}

const rings = new WeakMap<AudioWorkletNode, ProcessorRing>();

/** @internal The reader side of the node's shared ring, if it has one. */
export function processorRingOf(node: AudioWorkletNode): ProcessorRing | undefined { return rings.get(node); }

/** How long an offline render waits for a first answer. The kit of 0.4 gives none, and a saved project can hold a worklet file bundled with it. */
const FIRST_ANSWER_MS = 2000;

/**
 * What an offline render waits for: the processor's answer that it has taken
 * in everything posted so far. A note that is on its way while the render
 * passes its frame would play late, the sooner the machine renders the later.
 */
class RenderArrivals {
  readonly #audio: BaseAudioContext;
  readonly #node: AudioWorkletNode;
  #posted = 0;
  #asking = false;
  /** Whether the processor answers; unknown until it has, or has let the time for it pass. */
  #answers?: boolean;
  #limit?: ReturnType<typeof setTimeout>;
  #arrived?: () => void;
  #closed = false;

  constructor(audio: BaseAudioContext, node: AudioWorkletNode) { this.#audio = audio; this.#node = node; }

  posted(): void {
    this.#posted++;
    if (this.#closed || this.#asking) return;
    this.#asking = true;
    // One question for all that is posted in this turn.
    queueMicrotask(() => {
      this.#asking = false;
      if (!this.#closed) this.#node.port.postMessage({type: 'sync', id: this.#posted} satisfies ProcessorMessage);
    });
    if (this.#arrived || this.#answers === false) return;
    holdOfflineRender(this.#audio, new Promise<void>(resolve => { this.#arrived = resolve; }));
    if (this.#answers === undefined) this.#limit ??= setTimeout(() => { this.#answers = false; this.#settle(); }, FIRST_ANSWER_MS);
  }

  answered(id: number): void {
    this.#answers = true;
    clearTimeout(this.#limit);
    if (id === this.#posted) this.#settle();
  }

  /** No answer comes any more. */
  close(): void {
    this.#closed = true;
    clearTimeout(this.#limit);
    this.#settle();
  }

  #settle(): void {
    this.#arrived?.();
    this.#arrived = undefined;
  }
}

const arrivals = new WeakMap<AudioWorkletNode, RenderArrivals>();

/** @internal Post to the processor. An offline render does not go on before it has arrived. */
export function postToProcessor(node: AudioWorkletNode, message: ProcessorMessage): void { portOf(node).postMessage(message); }

/** The page's side of a node's port, by which an offline render learns what is on its way. */
function portOf(node: AudioWorkletNode): ThreadPort {
  const port = node.port as unknown as ThreadPort, underway = arrivals.get(node);
  if (!underway) return port;
  return {
    get onmessage() { return port.onmessage; },
    set onmessage(listener) { port.onmessage = listener; },
    postMessage: (...message) => { port.postMessage(...message); underway.posted(); },
  };
}

/** @internal The page's end of a processor: takes its reports, and hands it what a graph sends, until `end` stops it. */
export class ProcessorLink extends ThreadLink {
  readonly #node: AudioWorkletNode;

  /** `audio` is the context the node was made for: one that a host makes itself need not name it. */
  constructor(audio: BaseAudioContext, node: AudioWorkletNode, handlers: {
    readonly fail: (message: string) => void;
    readonly data?: (data: unknown) => void;
    readonly late?: (count: number) => void;
    /** Told what a handler of the data threw, and that too much waited on either side. */
    readonly report?: (error: unknown) => void;
  }) {
    const fail = (message: string): void => { arrivals.get(node)?.close(); handlers.fail(message); };
    const report = (error: unknown) => { try { handlers.report?.(error); } catch { /* A diagnostic cannot stop delivery. */ } };
    super({
      name: 'processor', port: portOf(node), fail: report,
      // A render waits for what has been posted, not for what is still held on the page.
      holds: 'startRendering' in audio ? 'none' : 'heard',
      take: said => {
        const message = said as unknown as ProcessorReport;
        if (message.type === 'error') fail(String(message.message));
        else if (message.type === 'synced') arrivals.get(node)?.answered(message.id);
        else if (message.type === 'late') handlers.late?.(Number(message.count) || 0);
        else if (message.type === 'data' && handlers.data) try { handlers.data(message.data); } catch (error) { report(error); }
      },
    });
    this.#node = node;
    node.onprocessorerror = () => fail('The processor stopped with an uncaught error.');
  }

  /** Hand over a note, a flush or where the Session is: after every message of the graph that was sent before it. */
  play(message: ProcessorMessage): void { this.postTimed(message as unknown as ThreadData); }

  /** Stop the processor now: a disconnected node otherwise keeps rendering until it is collected. */
  override end(): void {
    super.end();
    const node = this.#node, close: ProcessorMessage = {type: 'close'};
    arrivals.get(node)?.close();
    node.port.postMessage(close);
    node.onprocessorerror = null;
    node.port.close();
  }
}

/** @internal The node's AudioParam for a declared parameter, or a clear mismatch error. */
export function processorParam(node: AudioWorkletNode, definition: ResolvedProcessorDefinition, id: string): AudioParam {
  const param = node.parameters.get(id);
  if (!param) throw new Error(`Processor ${definition.name} node has no AudioParam ${id}; its worklet file may use another definition.`);
  return param;
}

function nativeModulation(descriptor: ParamDescriptor): boolean {
  return descriptor.modulation === 'audio-rate' || descriptor.modulation === 'control-rate';
}

/**
 * @internal Drive the node's `AudioParam`s from their handles, pushing each
 * binding's release onto `cleanups`. Parameters declared `audio-rate` or
 * `control-rate` bind through the handle and accept modulation; others write
 * the base value directly.
 */
export function bindProcessorParams(
  audio: BaseAudioContext,
  node: AudioWorkletNode,
  definition: ResolvedProcessorDefinition,
  handles: Iterable<ParamHandle>,
  cleanups: (() => void)[],
): void {
  for (const handle of handles) {
    const param = processorParam(node, definition, handle.descriptor.id);
    if (nativeModulation(handle.descriptor)) {
      const lease = handle.bindAudioParam(audio, param, {lazy: true});
      cleanups.push(() => lease.release());
    } else {
      param.value = handle.snapshot.baseValue;
      const stop = handle.subscribe(snapshot => {
        if (!snapshot.disposed) param.setValueAtTime(snapshot.baseValue, audio.currentTime);
      });
      cleanups.push(stop);
    }
  }
}
