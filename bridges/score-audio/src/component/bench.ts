// A bench (DEC-147): the outside of a component, held by a host that tries
// it. A component's own inlets and outlets reach a `ComponentBoundary`; the
// bench is one that a person or a test feeds and reads — messages and notes
// in, audio and a score or recording to follow, and whatever comes out —
// without adding anything to the component. An editor lends it to the
// runtime it tries a component in; code lends it through `mountComponent`'s
// `boundary`.
//
// A channel is made the first time the component asks for it, by its index
// and kind, and kept while the kind stays the same, so a rebuilt graph finds
// the same channel and what feeds it goes on.
//
// Ownership: the bench owns its ports, relays, nodes and listeners, and
// releases them in `dispose()`, which is repeatable. The audio context is
// borrowed.

import {
  AudioOutputPort, MessageOutputPort, NoteInputPort, NoteOutputPort, SourceRelay,
  type BoundaryInlet, type BoundaryKind, type BoundaryOutlet, type ComponentBoundary, type ConnectionLease, type Message, type ModuleHandle, type NoteEvent,
} from '@webmusic/kernel/module';
import {projectManifest} from './manifest';

/** Options of `createComponentBench`: what each channel of the component under trial carries, and the audio context it plays in. */
export interface ComponentBenchOptions {
  /**
   * What crosses channel `index` of a side, as the component under trial
   * declares it now; undefined for a channel it does not have.
   */
  kindOf(side: 'inlet' | 'outlet', index: number): BoundaryKind | undefined;
  /** The audio context the component plays in, asked for the first time an audio channel is made. */
  audio(): BaseAudioContext;
}

/** What comes out of an outlet: a message or a note, with the time it carries. */
export type BenchOutput = {readonly kind: 'message'; readonly message: Message} | {readonly kind: 'note'; readonly note: NoteEvent};

/** A bench (DEC-147): the outside of a component, which a person or a test feeds through its inlets and reads at its outlets. */
export interface ComponentBench {
  /** Lend this to the runtime the component runs in. */
  readonly boundary: ComponentBoundary;
  /** Send a message into message inlet `index`. False when the component has no such inlet now. */
  send(index: number, message: Message): boolean;
  /** Play a note into note inlet `index`. */
  note(index: number, event: NoteEvent): boolean;
  /** The node to connect sound into for audio inlet `index`. */
  audioInput(index: number): AudioNode | undefined;
  /** Make source inlet `index` follow a player or any module with a source. */
  follow(index: number, upstream: ModuleHandle): ConnectionLease | undefined;
  /** Hear what leaves outlet `index`: each message or note as it comes. */
  listen(index: number, listener: (output: BenchOutput) => void): () => void;
  /** An analyser on audio outlet `index`, to read its level. */
  analyser(index: number): AnalyserNode | undefined;
  /** The source outlet `index` hands out, when it has one. */
  source(index: number): SourceRelay | undefined;
  dispose(): void;
}

interface Inlet { readonly kind: BoundaryKind; readonly channel: BoundaryInlet; readonly messages?: MessageOutputPort; readonly notes?: NoteOutputPort; readonly node?: GainNode; readonly relay?: SourceRelay; release(): void }
interface Outlet { readonly kind: BoundaryKind; readonly channel: BoundaryOutlet; readonly node?: GainNode; readonly analyser?: AnalyserNode; readonly relay?: SourceRelay; release(): void }

/**
 * The kinds a project's own level declares, by its inlet and outlet modules,
 * for a bench's `kindOf`. Read once: a host whose graph changes asks again.
 */
export function projectChannelKinds(project: unknown): ComponentBenchOptions['kindOf'] {
  const ports = projectManifest(project).ports;
  return (side, index) => ports.find(port => port.direction === (side === 'inlet' ? 'input' : 'output') && port.id === `${side === 'inlet' ? 'in' : 'out'}${index}`)?.family;
}

/** A bench for a component under trial (DEC-147). */
export function createComponentBench(options: ComponentBenchOptions): ComponentBench {
  const inlets = new Map<number, Inlet>();
  const outlets = new Map<number, Outlet>();
  const listeners = new Map<number, Set<(output: BenchOutput) => void>>();
  let disposed = false;
  const hear = (index: number, output: BenchOutput) => { for (const listener of [...(listeners.get(index) ?? [])]) { try { listener(output); } catch { /* A listener cannot stop the component. */ } } };

  const makeInlet = (index: number, kind: BoundaryKind): Inlet => {
    if (kind === 'message') {
      const messages = new MessageOutputPort({id: `bench-in${index}`});
      return {kind, messages, channel: {kind, messages}, release: () => messages.dispose()};
    }
    if (kind === 'note') {
      const notes = new NoteOutputPort({id: `bench-in${index}`});
      return {kind, notes, channel: {kind, notes}, release: () => notes.dispose()};
    }
    if (kind === 'audio') {
      const node = options.audio().createGain();
      const audio = new AudioOutputPort(node, {id: `bench-in${index}`});
      return {kind, node, channel: {kind, audio}, release: () => { audio.dispose(); node.disconnect(); }};
    }
    const relay = new SourceRelay(`bench:in${index}`);
    return {kind, relay, channel: {kind, source: relay}, release: () => relay.dispose()};
  };
  const makeOutlet = (index: number, kind: BoundaryKind): Outlet => {
    if (kind === 'message') return {kind, channel: {kind, send: message => hear(index, {kind: 'message', message})}, release: () => {}};
    if (kind === 'note') {
      const notes = new NoteInputPort({accept: event => hear(index, {kind: 'note', note: event})}, {id: `bench-out${index}`, multiplicity: 'sum'});
      return {kind, channel: {kind, notes}, release: () => notes.dispose()};
    }
    if (kind === 'audio') {
      const context = options.audio();
      const node = context.createGain(), analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      node.connect(analyser);
      return {kind, node, analyser, channel: {kind, input: node}, release: () => { node.disconnect(); analyser.disconnect(); }};
    }
    const relay = new SourceRelay(`bench:out${index}`);
    return {kind, relay, channel: {kind, source: relay}, release: () => relay.dispose()};
  };
  /** The channel of a side at `index`: the one kept while its kind is the same, made again when it changed. */
  const channel = <T extends Inlet | Outlet>(store: Map<number, T>, side: 'inlet' | 'outlet', index: number, make: (index: number, kind: BoundaryKind) => T): T | undefined => {
    if (disposed) return undefined;
    const kind = options.kindOf(side, index);
    const kept = store.get(index);
    if (kept && kept.kind === kind) return kept;
    kept?.release();
    store.delete(index);
    if (!kind) return undefined;
    const made = make(index, kind);
    store.set(index, made);
    return made;
  };
  const inlet = (index: number) => channel(inlets, 'inlet', index, makeInlet);
  const outlet = (index: number) => channel(outlets, 'outlet', index, makeOutlet);

  return {
    boundary: Object.freeze({inlet: (index: number) => inlet(index)?.channel, outlet: (index: number) => outlet(index)?.channel}),
    send(index, message) { const found = inlet(index); if (!found?.messages) return false; found.messages.send(message); return true; },
    note(index, event) { const found = inlet(index); if (!found?.notes) return false; found.notes.emit(event); return true; },
    audioInput: index => inlet(index)?.node,
    follow: (index, upstream) => inlet(index)?.relay?.follow(upstream),
    listen(index, listener) {
      const set = listeners.get(index) ?? new Set();
      listeners.set(index, set);
      set.add(listener);
      return () => { set.delete(listener); };
    },
    analyser: index => outlet(index)?.analyser,
    source: index => outlet(index)?.relay,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const item of [...inlets.values(), ...outlets.values()]) { try { item.release(); } catch { /* Released already. */ } }
      inlets.clear(); outlets.clear(); listeners.clear();
    },
  };
}
