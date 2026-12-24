import type {InsertChain} from '../effect';
import type {AudioInputPort, AudioOutputPort} from './audio-port';
import type {ControlPort} from './control-port';
import type {NoteInputPort, NoteOutputPort} from './note-port';
import type {MessageInputPort, MessageOutputPort} from './message';
import type {PortDirection, PortFamily} from './port';
import type {SourcePort} from './source-port';
import type {TransportPort} from './transport-port';
import type {ModuleCapabilities} from './capability';
import {createConnectionLease, type ConnectionLease} from './lease';
import type {ParamSurface} from './parameter';
import {heldRegistration} from './staged-scope';

/** Ports by family; each family's input and output types. */
export interface ModulePortMap {
  audio: AudioOutputPort | AudioInputPort;
  note: NoteOutputPort | NoteInputPort;
  control: ControlPort;
  transport: TransportPort;
  source: SourcePort;
  message: MessageOutputPort | MessageInputPort;
}

/** Any port a module can expose. */
export type ModulePort = ModulePortMap[PortFamily];

/** Borrowed module view. Commands are explicit capabilities; disposal rights are not included. */
export interface ModuleHandle {
  readonly id: string;
  readonly params?: ParamSurface;
  readonly inserts?: InsertChain;
  readonly capabilities?: ModuleCapabilities;
  /** Audio output shortcut; the same port also appears in {@link ModuleHandle.ports}. */
  getPort?(name: string): AudioOutputPort | undefined;
  /** Every currently available port of every family. Order is stable for one revision. */
  ports?(): readonly ModulePort[];
  prepare?(): Promise<void> | void;
  /** Called after any port, parameter or readiness change. */
  subscribe?(listener: () => void): () => void;
}

/**
 * Resolve a module's port by name and family (and optionally direction).
 * Enumerated ports win; an audio output falls back to the `getPort` shortcut.
 */
export function getModulePort<F extends PortFamily>(
  module: ModuleHandle,
  name: string,
  family: F,
  direction?: PortDirection,
): ModulePortMap[F] | undefined {
  const listed = module.ports?.().find(port => port.id === name && port.family === family &&
    (direction === undefined || port.direction === direction));
  if (listed) return listed as ModulePortMap[F];
  if (family === 'audio' && direction !== 'input') return module.getPort?.(name) as ModulePortMap[F] | undefined;
  return undefined;
}

/** A frozen handle that delegates to `module`, after checking its ID: what a registry stores, so a caller cannot replace a member of the module it registered. */
export function createModuleHandle(module: ModuleHandle): ModuleHandle {
  assertModuleId(module.id);
  // Delegate to the original receiver: copying a class prototype would break its private fields.
  return Object.freeze({
    id: module.id,
    get params() { return module.params; },
    get inserts() { return module.inserts; },
    get capabilities() { return module.capabilities; },
    getPort: module.getPort?.bind(module),
    ports: module.ports?.bind(module),
    prepare: module.prepare?.bind(module),
    subscribe: module.subscribe?.bind(module),
  });
}

/** Throw a `TypeError` unless `id` is a nonempty string without leading or trailing spaces, as every module ID must be. */
export function assertModuleId(id: string): void {
  if (typeof id !== 'string' || !id.trim() || id !== id.trim()) {
    throw new TypeError('Module ID must be a nonempty trimmed string');
  }
}

/** Options of `ModuleRegistry`: where an observer's failure goes. */
export interface ModuleRegistryOptions { onObserverError?: (error: unknown) => void }

/** One explicit scope. Registration borrows modules and never transfers their disposal rights. */
export class ModuleRegistry {
  readonly #entries = new Map<string, {module: ModuleHandle; lease: ConnectionLease}>();
  readonly #listeners = new Set<{callback: () => void}>();
  readonly #onError?: (error: unknown) => void;
  #disposed = false;
  #revision = 0;

  /** An empty scope; `onObserverError` receives a subscriber's throw. */
  constructor(options: ModuleRegistryOptions = {}) { this.#onError = options.onObserverError; }
  /** True once `dispose()` has run. */
  get disposed(): boolean { return this.#disposed; }
  /** Counts every registration, removal and disposal. */
  get revision(): number { return this.#revision; }
  /** The module registered under `id`. */
  get(id: string): ModuleHandle | undefined { return this.#entries.get(id)?.module; }
  /** Every registered module, in registration order. */
  snapshot(): readonly ModuleHandle[] { return Object.freeze([...this.#entries.values()].map(entry => entry.module)); }

  /** Borrow `module` under its ID; the lease removes it. Throws for a duplicate ID or once disposed. The registry never disposes a module. */
  register(module: ModuleHandle): ConnectionLease {
    if (this.#disposed) throw new Error('ModuleRegistry is disposed');
    assertModuleId(module.id);
    const id = module.id;
    // A module made beside the one it will replace joins when it takes its place, and nobody is told before the whole edit is there.
    const held = heldRegistration(this, id);
    if (held && !held.joining) return held.take(module);
    if (!held && this.#entries.has(id)) throw new Error(`Module is already registered: ${id}`);
    const lease = createConnectionLease(() => {
      if (this.#entries.get(id)?.lease !== lease) return;
      this.#entries.delete(id);
      this.#revision++;
      this.#notify();
    });
    this.#entries.set(id, {module, lease});
    this.#revision++;
    if (!held) this.#notify();
    return lease;
  }

  /**
   * Tell every subscriber to look again, though no module joined or left: a
   * registered module has published something — its parameters, once it was
   * prepared — and has no way to say so itself.
   */
  refresh(): void {
    if (this.#disposed) return;
    this.#notify();
  }

  /** Call `callback` now and after every change; returns the unsubscribe. */
  subscribe(callback: () => void): () => void {
    if (this.#disposed) throw new Error('ModuleRegistry is disposed');
    const entry = {callback};
    this.#listeners.add(entry);
    this.#call(callback);
    return () => { this.#listeners.delete(entry); };
  }

  /** Release every registration and notify once; the modules themselves stay their owners'. Repeatable. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    for (const entry of entries) entry.lease.release();
    this.#revision++;
    this.#notify();
    this.#listeners.clear();
  }

  #call(callback: () => void): void {
    try {
      const result: unknown = callback();
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch(error => this.#report(error));
      }
    } catch (error) { this.#report(error); }
  }

  #report(error: unknown): void {
    try {
      const result: unknown = this.#onError?.(error);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch(() => {});
      }
    } catch { /* Diagnostics cannot undo a committed registration. */ }
  }

  #notify(): void {
    const revision = this.#revision;
    for (const entry of [...this.#listeners]) {
      if (this.#revision !== revision) break;
      if (this.#listeners.has(entry)) this.#call(entry.callback);
    }
  }
}
