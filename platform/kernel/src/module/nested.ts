// Nested components as project structure (DEC-076, DEC-089, DEC-097): a
// component inside a component. The project already nests contexts; a
// NestedComponent owns a child context whose modules are its contents, and
// lends that context a boundary — one channel per inlet and outlet, carrying
// messages, audio, notes or a source. InletModule and OutletModule inside
// connect to it. Nothing is flattened: the inner modules are ordinary records
// of the same project.
//
// Ownership: the shell owns its ports, relay nodes and the boundary; inner
// modules borrow a channel and release their own connection to it.

import {AudioOutputPort} from './audio-port';
import {createCapabilityKey, type CapabilityKey} from './capability';
import {routeModuleOutput, type ModuleContext} from './context';
import {GraphModule, numberedPort, type GraphModuleOptions, type ModuleOptionsJson} from './graph-module';
import {createConnectionLease, type ConnectionLease} from './lease';
import {MessageInputPort, MessageOutputPort, type Message} from './message';
import {NoteInputPort, NoteOutputPort, type NoteEvent} from './note-port';
import {ParamHandle, ParamSurface} from './parameter';
import {PUBLISHED_PARAMETERS, publishedParameterDescriptors, publishedParameterSpec, type PublishedParameterSpec} from './published-parameter';
import type {ProjectJson} from './project-types';
import type {ModuleHandle} from './registry';
import {SourceRelay} from './source-relay';
import {VoiceAllocator} from './voices';

/** What crosses a nested component's boundary: `message`, `audio`, `note` or `source`. */
export type BoundaryKind = 'message' | 'audio' | 'note' | 'source';
const BOUNDARY_KINDS: readonly BoundaryKind[] = ['message', 'audio', 'note', 'source'];

/**
 * One channel of a component's edge as it is published (DEC-147): what it
 * carries, and the name, description and words a host shows and an app picks
 * it by. The port keeps its number (`in<n>`, `out<n>`) whatever the channel
 * is called, so a choice made by ID survives a rename.
 */
export interface BoundaryChannel {
  readonly kind: BoundaryKind;
  /** A word a sentence can use, such as `result`: a letter, then letters, digits, `-` or `_`, 32 at most. Unique on its side. */
  readonly name?: string;
  /** One line on what it carries, 200 characters at most. */
  readonly description?: string;
  /** A message channel's words: the messages it takes or sends, each a usage such as `reset` or `seek <position>`. 32 at most, of 64 characters. */
  readonly words?: readonly string[];
  /**
   * Where it is listed and drawn on its side, from 0, when that is not its
   * number: a channel moved keeps its port (`in<n>`, `out<n>`), so what was
   * cabled or chosen to it holds. Channels without one keep their numbers'
   * places.
   */
  readonly order?: number;
}

/** The numbers of `channels` in the order they are listed and drawn: by `order`, else by number. */
export function channelOrder(channels: readonly Pick<BoundaryChannel, 'order'>[]): number[] {
  return channels.map((channel, index) => ({at: channel.order ?? index, index})).sort((a, b) => a.at - b.at || a.index - b.index).map(item => item.index);
}
/** A channel as options and projects give it: its kind alone, or the channel. */
export type BoundaryChannelSpec = BoundaryKind | BoundaryChannel;

const CHANNEL_NAME = /^[A-Za-z][\w-]{0,31}$/;

/**
 * Read one channel from untrusted data: a kind, or an object with a kind and
 * any of a name, a description, words and an order. Throws a `TypeError` or
 * `RangeError` that says what is wrong.
 */
export function boundaryChannel(value: unknown, at = 'A channel'): BoundaryChannel {
  if (typeof value === 'string') {
    if (!BOUNDARY_KINDS.includes(value as BoundaryKind)) throw new TypeError(`${at} carries message, audio, note or source.`);
    return Object.freeze({kind: value as BoundaryKind});
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${at} is a kind or an object with a kind.`);
  const {kind, name, description, words, order} = value as Record<string, unknown>;
  if (order !== undefined && (typeof order !== 'number' || !Number.isInteger(order) || order < 0 || order > 1023)) throw new RangeError(`${at}'s order is a whole number from 0 to 1023.`);
  if (!BOUNDARY_KINDS.includes(kind as BoundaryKind)) throw new TypeError(`${at} carries message, audio, note or source.`);
  if (name !== undefined && (typeof name !== 'string' || !CHANNEL_NAME.test(name))) {
    throw new TypeError(`${at}'s name is a letter followed by letters, digits, - or _, 32 at most.`);
  }
  if (description !== undefined && (typeof description !== 'string' || description.length > 200)) throw new RangeError(`${at}'s description is text of 200 characters at most.`);
  if (words !== undefined) {
    if (kind !== 'message') throw new TypeError(`${at} carries ${String(kind)}: only a message channel has words.`);
    if (!Array.isArray(words) || words.length > 32 || words.some(word => typeof word !== 'string' || !word.trim() || word.length > 64)) {
      throw new RangeError(`${at}'s words are 32 at most, each a usage of 64 characters at most.`);
    }
  }
  const text = typeof description === 'string' ? description.trim() : '';
  return Object.freeze({kind: kind as BoundaryKind, ...(name !== undefined ? {name} : {}), ...(text ? {description: text} : {}),
    ...(Array.isArray(words) && words.length ? {words: Object.freeze((words as string[]).map(word => word.trim()))} : {}),
    ...(typeof order === 'number' ? {order} : {})});
}

/** A channel as a project saves it: its kind alone when it says nothing else, so a file written before names reads the same. */
export function boundaryChannelJson(channel: BoundaryChannel): ProjectJson {
  if (channel.name === undefined && channel.description === undefined && !channel.words?.length && channel.order === undefined) return channel.kind;
  return {kind: channel.kind, ...(channel.name !== undefined ? {name: channel.name} : {}), ...(channel.description !== undefined ? {description: channel.description} : {}),
    ...(channel.words?.length ? {words: [...channel.words]} : {}), ...(channel.order !== undefined ? {order: channel.order} : {})};
}

/**
 * The channel an inlet or outlet module declares, from its record's options:
 * `kind` (message when absent), and its name, description and words. A host
 * keeps a nested component's channels in step with these, and Bridge reads a
 * component's face from them. Undefined for options that do not read.
 */
export function edgeChannelOf(config: Readonly<Record<string, unknown>>): BoundaryChannel | undefined {
  try {
    return boundaryChannel({kind: config.kind ?? 'message', name: config.name, description: config.description, words: config.words, order: config.order});
  } catch {
    return undefined;
  }
}

/** One inlet channel, seen from inside the component. */
export interface BoundaryInlet {
  readonly kind: BoundaryKind;
  /** Messages arriving at the component's inlet. */
  readonly messages?: MessageOutputPort;
  /** Audio arriving at the component's inlet. */
  readonly audio?: AudioOutputPort;
  /** Notes arriving at the component's inlet. */
  readonly notes?: NoteOutputPort;
  /** The module cabled into the component's source inlet, as a relay. */
  readonly source?: SourceRelay;
}
/** One outlet channel, seen from inside the component. */
export interface BoundaryOutlet {
  readonly kind: BoundaryKind;
  /** Send a message out of the component's outlet. */
  send?(message: Message): void;
  /** Connect audio here to leave through the component's outlet. */
  readonly input?: AudioNode;
  /** Play notes out of the component's outlet. */
  readonly notes?: NoteInputPort;
  /** The relay a source outlet carries: it follows whatever is cabled to the source outlet inside. */
  readonly source?: SourceRelay;
}
/** What a component lends its child context. */
export interface ComponentBoundary {
  inlet(index: number): BoundaryInlet | undefined;
  outlet(index: number): BoundaryOutlet | undefined;
}

/** The capability a nested component lends its child context: the inlets and outlets its inlet and outlet modules reach (DEC-077). */
export const COMPONENT_BOUNDARY: CapabilityKey<ComponentBoundary> = createCapabilityKey<ComponentBoundary>('webmusic.component-boundary');

/** What a PolyComponent lends each voice's context (DEC-077): its index and the notes allocated to it. */
export interface PolyVoice {
  readonly index: number;
  readonly voices: number;
  readonly notes: NoteOutputPort;
}
/** The capability a `PolyComponent` lends each voice's context: its index, the voice count and the notes allocated to it. */
export const POLY_VOICE: CapabilityKey<PolyVoice> = createCapabilityKey<PolyVoice>('webmusic.poly-voice');

function channels(value: unknown, side: 'inlets' | 'outlets'): BoundaryChannel[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(`component ${side} must list message, audio, note or source channels.`);
  const read = value.map((item, index) => boundaryChannel(item, `component ${side} channel ${index + 1}`));
  const names = new Set<string>();
  for (const channel of read) {
    if (channel.name === undefined) continue;
    if (names.has(channel.name)) throw new TypeError(`component ${side} has two channels named ${channel.name}.`);
    names.add(channel.name);
  }
  return read;
}
function requireContext(module: string, context: ModuleContext | undefined): ModuleContext {
  if (!context) throw new Error(`${module} needs a module context.`);
  return context;
}
// Repeat notes onto `relay`; a release the relay never started is dropped (a rebuild can lose a press).
const repeat = (relay: NoteOutputPort) => (event: NoteEvent) => {
  if (relay.disposed) return;
  if (event.gate !== 'on' && !relay.held.some(held => held.occurrenceId === event.occurrenceId)) return;
  relay.emit(event);
};

/** Options of `NestedComponent`: the kind of each inlet and outlet channel, in order. */
export interface NestedComponentOptions extends GraphModuleOptions {
  /** Each inlet channel, in order: its kind, or the channel with its name (DEC-147). Ports `in0`, `in1`…. */
  readonly inlets?: readonly BoundaryChannelSpec[];
  /** Each outlet channel, in order. Ports `out0`, `out1`…. */
  readonly outlets?: readonly BoundaryChannelSpec[];
  /** The parameters the component publishes (DEC-100), each the inside end of a `PublishedParameter` of the same name. */
  readonly parameters?: readonly PublishedParameterSpec[];
}

/**
 * The shell of a nested component. The record that owns the child context is
 * the component; its contents are the modules of that context. A host keeps
 * `inlets` and `outlets` in step with the inlet and outlet modules inside,
 * and `parameters` with the published parameters inside
 * (`publishedParametersOf`). Needs a context.
 */
export class NestedComponent extends GraphModule {
  static readonly type: string = 'webmusic.nested';
  /** Each inlet channel's kind, in order. */
  readonly inlets: readonly BoundaryKind[];
  /** Each outlet channel's kind, in order. */
  readonly outlets: readonly BoundaryKind[];
  /** Each inlet channel with what it is published as (DEC-147). */
  readonly inletChannels: readonly BoundaryChannel[];
  /** Each outlet channel with what it is published as. */
  readonly outletChannels: readonly BoundaryChannel[];
  /** The boundary lent to the child context. */
  readonly boundary: ComponentBoundary;
  /** The parameters the component publishes; undefined when it publishes none. The shell owns their handles. */
  readonly params?: ParamSurface;
  readonly #inlets: {kind: BoundaryKind; node?: AudioNode; relay?: SourceRelay; channel: BoundaryInlet}[];
  readonly #outlets: {kind: BoundaryKind; node?: AudioNode; port?: AudioOutputPort; relay?: SourceRelay; channel: BoundaryOutlet}[];
  readonly #disposers: (() => void)[] = [];
  readonly #leases: ConnectionLease[] = [];
  readonly #voicePorts: NoteOutputPort[];
  /** The `notes` input of a component played by voices. */
  protected readonly voiceInput?: NoteInputPort;
  #voicesLent = 0;
  #audio?: BaseAudioContext;

  /** `type` and `voices` are for {@link PolyComponent}: voices make the shell own one child context per voice. */
  constructor(options: NestedComponentOptions = {}, type: string = NestedComponent.type, voices = 0) {
    super(type, options);
    requireContext(type, this.context);
    this.inletChannels = Object.freeze(channels(options.inlets, 'inlets'));
    this.outletChannels = Object.freeze(channels(options.outlets, 'outlets'));
    this.inlets = Object.freeze(this.inletChannels.map(channel => channel.kind));
    this.outlets = Object.freeze(this.outletChannels.map(channel => channel.kind));
    const published = publishedParameterDescriptors(options.parameters).map(descriptor => new ParamHandle(descriptor));
    if (published.length) {
      this.params = new ParamSurface(published);
      this.#disposers.push(() => { for (const handle of published) handle.dispose(); });
    }
    this.#voicePorts = Array.from({length: voices}, (_, index) => new NoteOutputPort({id: `voice-${index}`}));
    if (voices) {
      const allocator = new VoiceAllocator(voices);
      const held = new Map<string, NoteEvent>();
      const ports = this.#voicePorts;
      this.voiceInput = new NoteInputPort({accept: event => {
        if (event.gate === 'on') {
          const {voice, stolen} = allocator.noteOn(event.occurrenceId);
          if (voice === undefined) return;
          if (stolen) {
            const previous = held.get(stolen);
            held.delete(stolen);
            const port = ports[voice]!;
            if (previous && port.held.some(item => item.occurrenceId === stolen)) port.emit({...previous, gate: 'cancel', time: event.time, axis: event.axis});
          }
          held.set(event.occurrenceId, event);
          ports[voice]!.emit(event);
          return;
        }
        const voice = allocator.noteOff(event.occurrenceId);
        held.delete(event.occurrenceId);
        const port = voice === undefined ? undefined : ports[voice];
        if (port?.held.some(item => item.occurrenceId === event.occurrenceId)) port.emit(event);
      }}, {id: 'notes'});
      this.addPort(this.voiceInput, {id: 'notes', label: 'notes, one voice each', kind: 'note', direction: 'input'});
    }
    const audio = () => this.#audio ??= this.audio();
    // Each port is added where its channel is listed, under its own number.
    const inOrder = <T>(channels: readonly BoundaryChannel[], make: (index: number) => T): T[] => {
      const made: T[] = new Array(channels.length);
      for (const index of channelOrder(channels)) made[index] = make(index);
      return made;
    };
    const makeInlet = (kind: BoundaryKind, index: number) => {
      const id = numberedPort('in', index);
      const label = this.inletChannels[index]!.name ?? `${kind} in ${index + 1}`;
      if (kind === 'note') {
        const relay = new NoteOutputPort({id: `inner-${id}`});
        const port = new NoteInputPort({accept: repeat(relay)}, {id, multiplicity: 'sum'});
        this.#disposers.push(() => { port.dispose(); relay.dispose(); });
        this.addPort(port, {id, label, kind, direction: 'input'});
        return {kind, channel: {kind, notes: relay}};
      }
      if (kind === 'source') {
        const relay = new SourceRelay(`${this.id}:${id}`);
        this.#disposers.push(() => relay.dispose());
        this.addPort(undefined, {id, label, kind, direction: 'input'});
        return {kind, relay, channel: {kind, source: relay}};
      }
      if (kind === 'message') {
        const relay = new MessageOutputPort({id: `inner-${id}`});
        const port = new MessageInputPort(value => relay.send(value), {id});
        this.#disposers.push(() => { port.dispose(); relay.dispose(); });
        this.addPort(port, {id, label, kind, direction: 'input'});
        return {kind, channel: {kind, messages: relay}};
      }
      const node = audio().createGain();
      const relay = new AudioOutputPort(node, {id: `inner-${id}`});
      this.#disposers.push(() => { relay.dispose(); node.disconnect(); });
      this.addPort(undefined, {id, label, kind, direction: 'input'});
      return {kind, node, channel: {kind, audio: relay}};
    };
    this.#inlets = inOrder(this.inletChannels, index => makeInlet(this.inlets[index]!, index));
    const makeOutlet = (kind: BoundaryKind, index: number) => {
      const id = numberedPort('out', index);
      const label = this.outletChannels[index]!.name ?? `${kind} out ${index + 1}`;
      if (kind === 'note') {
        const port = new NoteOutputPort({id});
        const inner = new NoteInputPort({accept: repeat(port)}, {id: `inner-${id}`, multiplicity: 'sum'});
        this.#disposers.push(() => { inner.dispose(); port.dispose(); });
        this.addPort(port, {id, label, kind, direction: 'output'});
        return {kind, channel: {kind, notes: inner}};
      }
      if (kind === 'source') {
        const relay = new SourceRelay(`${this.id}:${id}`);
        this.#disposers.push(() => relay.dispose());
        this.addPort(undefined, {id, label, kind, direction: 'output'});
        return {kind, relay, channel: {kind, source: relay}};
      }
      if (kind === 'message') {
        const port = new MessageOutputPort({id});
        this.#disposers.push(() => port.dispose());
        this.addPort(port, {id, label, kind, direction: 'output'});
        return {kind, channel: {kind, send: (value: Message) => port.send(value)}};
      }
      const node = audio().createGain();
      const port = new AudioOutputPort(node, {id});
      this.#disposers.push(() => { port.dispose(); node.disconnect(); });
      // Audio outputs are reached through `getPort`, as on every audio module.
      this.addPort(undefined, {id, label, kind, direction: 'output'});
      return {kind, node, port, channel: {kind, input: node}};
    };
    this.#outlets = inOrder(this.outletChannels, index => makeOutlet(this.outlets[index]!, index));
    this.boundary = Object.freeze({
      inlet: (index: number) => this.#inlets[index]?.channel,
      outlet: (index: number) => this.#outlets[index]?.channel,
    });
  }

  getPort(name: string): AudioOutputPort | undefined {
    return this.#outlets.find((item, index) => item.kind === 'audio' && numberedPort('out', index) === name)?.port;
  }
  /** The first audio outlet follows the context's default route, like any other audio module. */
  prepare(): void {
    if (this.disposed || this.#leases.length) return;
    const first = this.#outlets.find(item => item.kind === 'audio');
    if (first?.port) this.#leases.push(routeModuleOutput(requireContext(this.type, this.context), this, first.port));
  }
  getInput(name: string): AudioNode | undefined {
    return this.#inlets.find((item, index) => item.kind === 'audio' && numberedPort('in', index) === name)?.node;
  }
  /** A source cord into an inlet is followed by that inlet's relay. */
  connectSource(name: string, upstream: ModuleHandle): ConnectionLease | undefined {
    return this.#inlets.find((item, index) => item.kind === 'source' && numberedPort('in', index) === name)?.relay?.follow(upstream);
  }
  /** A source cord from an outlet carries the outlet's relay. */
  sourceOutput(name: string): ModuleHandle | undefined {
    return this.#outlets.find((item, index) => item.kind === 'source' && numberedPort('out', index) === name)?.relay;
  }
  /**
   * Inner modules keep the parent's destination and admission, so a module
   * not wired to an audio outlet sounds through the parent's default route.
   */
  childContext(child: ModuleContext): ModuleContext {
    let capabilities = child.capabilities.with(COMPONENT_BOUNDARY, this.boundary);
    // Every voice of a poly is lent the same handles, so one published parameter sets them all.
    const params = this.params;
    if (params) capabilities = capabilities.with(PUBLISHED_PARAMETERS, (name: string) => params.get(name));
    if (this.#voicePorts.length) {
      // Child contexts are prepared in document order: the first is voice 0.
      const index = this.#voicesLent++;
      const port = this.#voicePorts[index];
      // A context beyond the voice count gets no notes.
      if (port) capabilities = capabilities.with(POLY_VOICE, Object.freeze({index, voices: this.#voicePorts.length, notes: port}));
    }
    return child.derive({id: child.id, registry: child.registry, capabilities});
  }

  exportOptions(): ModuleOptionsJson {
    return {inlets: this.inletChannels.map(boundaryChannelJson), outlets: this.outletChannels.map(boundaryChannelJson),
      ...(this.params ? {parameters: this.params.handles.map(handle => publishedParameterSpec(handle.descriptor)) as unknown as ProjectJson} : {})};
  }
  protected override onDispose(): void {
    for (const lease of this.#leases.splice(0)) lease.release();
    this.voiceInput?.dispose();
    for (const port of this.#voicePorts) port.dispose();
    for (const dispose of this.#disposers.splice(0)) dispose();
  }
}

/** Options of `PolyComponent`: a nested component's options, and how many voices, 1 to 64. */
export interface PolyComponentOptions extends NestedComponentOptions {
  /** How many voices, 1 to 64. Default 4. */
  readonly voices?: number;
}

/**
 * A nested component played by several voices (DEC-077): it owns one child
 * context per voice, each a copy of the same contents, and each note into its
 * `notes` input goes to one voice at a time.
 */
export class PolyComponent extends NestedComponent {
  static override readonly type = 'webmusic.poly';
  readonly voices: number;

  constructor(options: PolyComponentOptions = {}) {
    const voices = Math.trunc(Number(options.voices ?? 4));
    if (!(voices >= 1 && voices <= 64)) throw new RangeError('poly needs 1 to 64 voices.');
    super(options, PolyComponent.type, voices);
    this.voices = voices;
  }

  /** Notes in, one voice each. */
  get notes(): NoteInputPort { return this.voiceInput!; }
  override exportOptions(): ModuleOptionsJson { return {...super.exportOptions(), voices: this.voices}; }
}

// --- the modules at the boundary, inside a component ------------------------------------

/**
 * Options of `InletModule` and `OutletModule`: what crosses the boundary there,
 * and which of the enclosing component's channels.
 */
export interface BoundaryModuleOptions extends GraphModuleOptions {
  /** What crosses the boundary here. Default `message`. */
  readonly kind?: BoundaryKind;
  /** Which of the enclosing component's channels, from 0. Default 0. */
  readonly index?: number;
  /** What the channel is published as (DEC-147): a word, as {@link BoundaryChannel} says. */
  readonly name?: string;
  /** One line on what it carries. */
  readonly description?: string;
  /** A message channel's words. */
  readonly words?: readonly string[];
  /** Where the channel is listed on its side when that is not its index (CE-3); the port keeps its index. */
  readonly order?: number;
}

function boundaryOptions(options: BoundaryModuleOptions): {channel: BoundaryChannel; index: number} {
  const kind = options.kind ?? 'message';
  if (!BOUNDARY_KINDS.includes(kind)) throw new TypeError('A boundary carries message, audio, note or source.');
  const index = options.index;
  if (index !== undefined && !(typeof index === 'number' && Number.isFinite(index))) throw new TypeError('A boundary index is a number.');
  const channel = boundaryChannel({kind, name: options.name, description: options.description, words: options.words, order: options.order}, 'The boundary');
  return {channel, index: Math.max(0, Math.trunc(index ?? 0))};
}
/** An edge module's options as a project saves them: what it declares, and nothing it leaves out. */
const edgeOptions = (channel: BoundaryChannel, index: number): ModuleOptionsJson => {
  const saved = boundaryChannelJson(channel);
  return typeof saved === 'string' ? {kind: channel.kind, index} : {...(saved as Record<string, ProjectJson>), index};
};
const what = (kind: BoundaryKind) => kind === 'message' ? 'messages' : kind === 'audio' ? 'audio' : kind === 'note' ? 'notes' : 'a source';

/** Inside a component: what arrives at inlet `index` of the enclosing component, on the port `output`. Needs a context. */
export class InletModule extends GraphModule {
  static readonly type = 'webmusic.inlet';
  readonly kind: BoundaryKind;
  readonly index: number;
  /** What this inlet is published as. */
  readonly channel: BoundaryChannel;
  readonly #channel?: BoundaryInlet;
  readonly #port?: AudioOutputPort;
  readonly #release: (() => void)[] = [];

  constructor(options: BoundaryModuleOptions = {}) {
    super(InletModule.type, options);
    const {channel: declared, index} = boundaryOptions(options);
    const kind = declared.kind;
    this.kind = kind; this.index = index; this.channel = declared;
    const found = requireContext(InletModule.type, this.context).capabilities.get(COMPONENT_BOUNDARY)?.inlet(index);
    const channel = this.#channel = found?.kind === kind ? found : undefined;
    const descriptor = {id: 'output', label: `${what(kind)} from outside`, kind, direction: 'output'} as const;
    if (kind === 'message') {
      const port = new MessageOutputPort({id: 'output', onListenerError: error => this.fail(error)});
      const stop = channel?.messages?.subscribe(value => port.send(value));
      this.#release.push(() => stop?.());
      this.addPort(port, descriptor);
    } else if (kind === 'note') {
      const notes = new NoteOutputPort({id: 'output'});
      const stop = channel?.notes?.subscribe(repeat(notes));
      this.#release.push(() => { stop?.(); notes.dispose(); });
      this.addPort(notes, descriptor);
    } else if (kind === 'audio') {
      const node = this.audio().createGain();
      const lease = channel?.audio?.send(node) ?? createConnectionLease(() => {});
      this.#port = new AudioOutputPort(node, {id: 'output'});
      const port = this.#port;
      this.#release.push(() => { lease.release(); port.dispose(); node.disconnect(); });
      this.addPort(undefined, descriptor);
    } else this.addPort(undefined, descriptor);
  }

  getPort(name: string): AudioOutputPort | undefined { return name === 'output' ? this.#port : undefined; }
  /** A source inlet carries the component's inlet relay. */
  sourceOutput(name: string): ModuleHandle | undefined { return name === 'output' && this.kind === 'source' ? this.#channel?.source : undefined; }
  exportOptions(): ModuleOptionsJson { return edgeOptions(this.channel, this.index); }
  protected override onDispose(): void { for (const release of this.#release.splice(0)) release(); }
}

/** Inside a component: what reaches its port `input` leaves through outlet `index` of the enclosing component. Needs a context. */
export class OutletModule extends GraphModule {
  static readonly type = 'webmusic.outlet';
  readonly kind: BoundaryKind;
  readonly index: number;
  /** What this outlet is published as. */
  readonly channel: BoundaryChannel;
  readonly #channel?: BoundaryOutlet;
  readonly #node?: AudioNode;
  readonly #release: (() => void)[] = [];

  constructor(options: BoundaryModuleOptions = {}) {
    super(OutletModule.type, options);
    const {channel: declared, index} = boundaryOptions(options);
    const kind = declared.kind;
    this.kind = kind; this.index = index; this.channel = declared;
    const found = requireContext(OutletModule.type, this.context).capabilities.get(COMPONENT_BOUNDARY)?.outlet(index);
    const channel = this.#channel = found?.kind === kind ? found : undefined;
    const label = `${what(kind)} to send outside`;
    if (kind === 'message') this.input('input', label, value => channel?.send?.(value));
    else if (kind === 'note') {
      const notes = new NoteInputPort({accept: event => channel?.notes?.accept(event)}, {id: 'input', multiplicity: 'sum'});
      this.#release.push(() => notes.dispose());
      this.addPort(notes, {id: 'input', label, kind, direction: 'input'});
    } else if (kind === 'audio') {
      const node = this.#node = this.audio().createGain();
      const target = channel?.input;
      if (target) node.connect(target);
      this.#release.push(() => { if (target) { try { node.disconnect(target); } catch { /* Already disconnected. */ } } node.disconnect(); });
      this.addPort(undefined, {id: 'input', label, kind, direction: 'input'});
    } else this.addPort(undefined, {id: 'input', label, kind, direction: 'input'});
  }

  getInput(name: string): AudioNode | undefined { return name === 'input' ? this.#node : undefined; }
  /** A source outlet hands what reaches it to the component's outlet relay. */
  connectSource(name: string, upstream: ModuleHandle): ConnectionLease | undefined {
    return name === 'input' && this.kind === 'source' ? this.#channel?.source?.follow(upstream) : undefined;
  }
  exportOptions(): ModuleOptionsJson { return edgeOptions(this.channel, this.index); }
  protected override onDispose(): void { for (const release of this.#release.splice(0)) release(); }
}

/** Inside a PolyComponent's voice: the notes allocated to that voice, on the port `notes`. Needs a context. */
export class VoiceNotes extends GraphModule {
  static readonly type = 'webmusic.voice';
  readonly notes = new NoteOutputPort({id: 'notes'});
  /** The voice this module sits in, when it is inside a poly. */
  readonly voice?: PolyVoice;
  readonly #release?: () => void;

  constructor(options: GraphModuleOptions = {}) {
    super(VoiceNotes.type, options);
    this.voice = requireContext(VoiceNotes.type, this.context).capabilities.get(POLY_VOICE);
    this.#release = this.voice?.notes.subscribe(repeat(this.notes));
    this.addPort(this.notes, {id: 'notes', label: `notes for voice ${this.voice ? this.voice.index + 1 : '—'}`, kind: 'note', direction: 'output'});
  }
  exportOptions(): ModuleOptionsJson { return {}; }
  protected override onDispose(): void { this.#release?.(); }
}
