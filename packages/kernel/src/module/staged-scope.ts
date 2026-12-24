// The place of a module that is made beside the graph it will join (DEC-186).
// It is lent the scope it will run in — the same registry, Session and
// capabilities — with two differences while it waits: what it plays reaches a
// closed gate, and it is not registered, so nothing that runs finds it or
// hears it, and the module it will replace, under the same ID, is where it was.
//
// Ownership: the place owns its gate and the registration it holds back. The
// module, the scope and the scope's destination are borrowed.

import type {AudioOutputPort} from './audio-port';
import type {ModuleAdmission, ModuleContext} from './context';
import {createConnectionLease, type ConnectionLease} from './lease';
import type {ModuleHandle, ModuleRegistry} from './registry';

/** A registration held back until its module takes its place. */
interface HeldRegistration {
  /** True while the module takes its place: the registration is then the registry's own, in the place of the one before. */
  readonly joining: boolean;
  take(module: ModuleHandle): ConnectionLease;
}
const held = new WeakMap<ModuleRegistry, Map<string, HeldRegistration>>();
/** The held registration of `id` in `registry`, while a module of that ID is made beside the graph. */
export const heldRegistration = (registry: ModuleRegistry, id: string): HeldRegistration | undefined => held.get(registry)?.get(id);

/** The admission of a module that has taken over the place of another in a scope, and the way back. */
export interface Succession { readonly lease: ConnectionLease; undo(): void }
/** What a scope says of the places it gives to the modules it admits, as a Rack gives each a channel. */
export interface ScopePlaces {
  /** Give `port` of `module` the place that `former` has, as it is; undefined where that has none. */
  succeed(former: AudioOutputPort, module: ModuleHandle, port: AudioOutputPort): Succession | undefined;
  /** The port that the scope's owner has for the module `id` while it is in. */
  portOf(id: string): string;
}
const places = new WeakMap<ModuleAdmission, ScopePlaces>();
/** Say what `admit` gives. A scope that does not say admits a module that is made again once the one before it has left. */
export const setScopePlaces = (admit: ModuleAdmission, says: ScopePlaces): void => { places.set(admit, says); };
/** The places a scope gives, if it says. */
export const scopePlaces = ({admit}: ModuleContext): ScopePlaces | undefined => admit && places.get(admit);

const opened = new WeakMap<AudioNode, AudioNode>();
/** Where what was routed to `destination` plays now: elsewhere than there only for the gate of a place that has opened. */
export const openedDestination = (destination: AudioNode): AudioNode => opened.get(destination) ?? destination;

/** A module's place beside the graph, until the module takes its place in it. */
export interface StagedScope {
  /** The context to make the module in. */
  readonly context: ModuleContext;
  /** The module that has registered itself, if it did. */
  readonly registered: ModuleHandle | undefined;
  /** Register the module, in the place of the one before; nobody is told yet. */
  join(): void;
  /** Whether the scope has yet to admit what the module plays. */
  readonly waits: boolean;
  /**
   * Let the module be heard: each of `outputs` that plays into the gate plays
   * where the scope does, and what asked to be admitted takes over the place
   * of one of `former`, where the scope can give it that. Call the result to
   * take it back.
   */
  open(outputs: Iterable<AudioOutputPort>, former?: ReadonlySet<AudioOutputPort>): () => void;
  /** Let through what reaches the gate without a port, or by one the module does not show. */
  pass(): void;
  /** Have the scope admit what asked to be admitted, once a module of the same ID has left it. */
  admit(): void;
  /** Close the place. What the module still plays through it is silent. */
  dispose(): void;
}

/** Make a place for a module named `id` beside those of `scope`. */
export function stageScope(scope: ModuleContext, id: string): StagedScope {
  let gate: GainNode | undefined, live = false;
  const destination = (): AudioNode => scope.destination?.() ?? scope.audio.prepare().destination;
  const muted = (): GainNode => {
    if (gate) return gate;
    const to = destination();
    gate = to.context.createGain();
    gate.gain.value = 0;
    gate.connect(to);
    return gate;
  };

  const waiting = new Set<{readonly module: ModuleHandle; readonly port: AudioOutputPort; lease?: ConnectionLease}>();
  const {admit} = scope;
  const wait: ModuleAdmission = (module, port) => {
    if (live) return admit!(module, port);
    const entry: {readonly module: ModuleHandle; readonly port: AudioOutputPort; lease?: ConnectionLease} = {module, port};
    port.setDefault(muted());
    waiting.add(entry);
    return createConnectionLease(() => {
      waiting.delete(entry);
      if (entry.lease) entry.lease.release();
      else if (!port.disposed && port.defaultDestination === gate) port.setDefault(undefined);
    });
  };

  const holds = held.get(scope.registry) ?? new Map<string, HeldRegistration>();
  held.set(scope.registry, holds);
  let registered: ModuleHandle | undefined, registration: ConnectionLease | undefined, joining = false;
  const hold: HeldRegistration = {
    get joining() { return joining; },
    take(module) {
      if (registered) throw new Error(`Module is already registered: ${id}`);
      registered = module;
      return createConnectionLease(() => { registered = undefined; registration?.release(); });
    },
  };
  holds.set(id, hold);
  const letGo = () => { if (holds.get(id) === hold) holds.delete(id); };

  return {
    context: scope.derive({id: scope.id, destination: () => live ? scope.destination?.() : muted(), ...(admit ? {admit: wait} : {})}),
    get registered() { return registered; },
    get waits() { return waiting.size > 0; },
    join() {
      joining = true;
      try { if (registered) registration = scope.registry.register(registered); } finally { letGo(); }
    },
    open(outputs, former = new Set()) {
      live = true;
      const steps: (() => void)[] = [], back = () => { for (const undo of steps.splice(0).reverse()) undo(); };
      const says = scopePlaces(scope);
      try {
        for (const entry of says ? waiting : []) {
          for (const port of former) {
            const succession = says!.succeed(port, entry.module, entry.port);
            if (!succession) continue;
            entry.lease = succession.lease;
            waiting.delete(entry);
            steps.push(succession.undo);
            break;
          }
        }
        const from = gate, asked = new Set([...waiting].map(entry => entry.port));
        if (from) {
          const to = destination();
          opened.set(from, to);
          for (const port of outputs) if (!port.disposed && port.defaultDestination === from && !asked.has(port)) { port.setDefault(to); steps.push(() => port.setDefault(from)); }
        }
      } catch (error) { back(); throw error; }
      return back;
    },
    pass() { if (gate && !waiting.size) gate.gain.value = 1; },
    admit() {
      for (const entry of waiting) entry.lease = admit!(entry.module, entry.port);
      if (gate) gate.gain.value = 1;
    },
    dispose() {
      letGo();
      gate?.disconnect();
    },
  };
}
