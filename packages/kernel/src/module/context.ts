import type {TickSource} from '../tick';
import {getAudioContextConstructor} from '../audio-context';
import type {ModuleSession} from '../session';
import type {AudioOutputPort} from './audio-port';
import {ModuleCapabilities} from './capability';
import {createConnectionLease, type ConnectionLease} from './lease';
import {assertModuleId, ModuleRegistry, type ModuleHandle} from './registry';
import {openedDestination} from './staged-scope';
import {createTransportPort, type TransportPort} from './transport-port';

// One lent port per Session, so every consumer of a scope observes the same object.
const sessionPorts = new WeakMap<ModuleSession, TransportPort>();
function sessionPort(session: ModuleSession): TransportPort {
  let port = sessionPorts.get(session);
  if (!port) { port = createTransportPort(session, {commands: true}); sessionPorts.set(session, port); }
  return port;
}

/**
 * Options of `ModuleAudioEnvironment`: a context to borrow or a factory that makes
 * one, whether a made one is owned, and the time driver its schedulers use.
 */
export interface ModuleAudioEnvironmentOptions {
  context?: BaseAudioContext;
  create?: () => BaseAudioContext;
  /** Factory-created contexts are owned by default. Explicitly injected contexts always remain borrowed. */
  owned?: boolean;
  /**
   * The time driver lookahead schedulers in this environment use. Absent, a
   * module uses Kernel's default tick source; an offline environment supplies
   * one it advances in rendered time.
   */
  createTickSource?: (intervalMs: number) => TickSource;
}

/** Explicit lazy allocation. Reading/discovering this environment never allocates or resumes audio. */
export class ModuleAudioEnvironment {
  #context?: BaseAudioContext;
  readonly #create: () => BaseAudioContext;
  readonly #owned: boolean;
  #disposed = false;
  #preparing = false;
  #refusal: unknown;
  /** Tick driver for lookahead schedulers; undefined selects the default. */
  readonly createTickSource?: (intervalMs: number) => TickSource;

  /** Borrow `options.context`, or create one lazily on `prepare()` and own it. */
  constructor(options: ModuleAudioEnvironmentOptions = {}) {
    this.#context = options.context;
    this.createTickSource = options.createTickSource;
    this.#owned = !options.context && (options.owned ?? true);
    this.#create = options.create ?? (() => {
      const Constructor = getAudioContextConstructor();
      if (!Constructor) throw new Error('AudioContext is unavailable');
      return new Constructor();
    });
  }
  /** True once `dispose()` has run. */
  get disposed(): boolean { return this.#disposed; }
  /** The context if it exists now; never creates or resumes one. */
  peek(): BaseAudioContext | undefined { return this.#context; }
  /**
   * The context, created on first call when none was given. Throws once disposed,
   * when re-entered, or when the context is closed or cannot be made: the same
   * error for as long as the reason is the same, so that those who share the
   * environment know it for one failure.
   */
  prepare(): BaseAudioContext {
    try {
      const context = this.#prepare();
      this.#refusal = undefined;
      return context;
    } catch (error) {
      if (String(error) !== String(this.#refusal)) this.#refusal = error;
      throw this.#refusal;
    }
  }
  #prepare(): BaseAudioContext {
    if (this.#disposed) throw new Error('ModuleAudioEnvironment is disposed');
    if (this.#preparing) throw new Error('Module audio preparation cannot re-enter');
    if (this.#context) {
      if (this.#context.state === 'closed') throw new Error('Module audio context is closed');
      return this.#context;
    }
    this.#preparing = true;
    try {
      const context = this.#create();
      if (this.#disposed) {
        if (this.#owned) this.#close(context);
        throw new Error('ModuleAudioEnvironment was disposed during preparation');
      }
      if (context.state === 'closed') throw new Error('Module audio context is closed');
      this.#context = context;
      return context;
    } finally { this.#preparing = false; }
  }
  /** Close a context it created; a borrowed one stays open. Repeatable. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const context = this.#context;
    this.#context = undefined;
    if (this.#owned && context) this.#close(context);
  }
  #close(context: BaseAudioContext): void {
    if (!('close' in context && typeof context.close === 'function') || context.state === 'closed') return;
    const close = () => { void Promise.resolve((context as AudioContext).close()).catch(() => {}); };
    // WebKit may still start a context that was closed while it was about to: it is closed again then.
    context.addEventListener?.('statechange', () => { if (context.state === 'running') close(); });
    close();
  }
}

/**
 * How a module context admits a module's audio output into its mix: it returns the
 * lease that connects it, released to disconnect.
 */
export type ModuleAdmission = (module: ModuleHandle, port: AudioOutputPort) => ConnectionLease;

/**
 * Options of `ModuleContext`: its ID, audio environment, registry, Session,
 * destination, admission, target, capabilities and transport.
 */
export interface ModuleContextOptions {
  id: string;
  audio: ModuleAudioEnvironment;
  registry?: ModuleRegistry;
  session?: ModuleSession;
  destination?: () => AudioNode | undefined;
  admit?: ModuleAdmission;
  target?: ModuleHandle;
  capabilities?: ModuleCapabilities;
  /** Transport lent to consumers. Defaults to the Session's command-enabled port; null lends none. */
  transport?: TransportPort | null;
}

/**
 * Options of `ModuleContext.derive`: what a child context replaces, inherits or,
 * given `null`, takes away from its parent.
 */
export interface DerivedModuleContextOptions {
  id: string;
  registry?: ModuleRegistry;
  session?: ModuleSession | null;
  destination?: () => AudioNode | undefined;
  admit?: ModuleAdmission | null;
  target?: ModuleHandle | null;
  capabilities?: ModuleCapabilities;
  /** Omit to inherit (or follow a replaced Session); null lends no transport. */
  transport?: TransportPort | null;
}

/** Explicit borrowed context. Inheritance is an explicit derive operation, never a DOM lookup. */
export class ModuleContext {
  /** The context's ID. */
  readonly id: string;
  /** The audio environment its members prepare from: borrowed, never closed by the context. */
  readonly audio: ModuleAudioEnvironment;
  /** The modules registered in this scope. */
  readonly registry: ModuleRegistry;
  /** The Session its members follow, if any. */
  readonly session?: ModuleSession;
  /** Where a member's audio output goes by default, read when it routes. */
  readonly destination?: () => AudioNode | undefined;
  /** Decides which modules may join this scope; none admits every module. */
  readonly admit?: ModuleAdmission;
  /** The module this scope lends companions as their owner, if any. */
  readonly target?: ModuleHandle;
  /** Capabilities lent by key, such as musical time or a component boundary. */
  readonly capabilities: ModuleCapabilities;
  readonly #transport?: TransportPort | null;

  /** A context over the given environment; the registry is a new one unless `registry` is given. */
  constructor(options: ModuleContextOptions) {
    assertModuleId(options.id);
    this.id = options.id;
    this.audio = options.audio;
    this.registry = options.registry ?? new ModuleRegistry();
    this.session = options.session;
    this.destination = options.destination;
    this.admit = options.admit;
    this.target = options.target;
    this.capabilities = options.capabilities ?? new ModuleCapabilities();
    this.#transport = options.transport;
    Object.freeze(this);
  }

  /** The transport port this scope lends, if any; observing it grants no command authority beyond its own `commands`. */
  get transport(): TransportPort | undefined {
    if (this.#transport === null) return undefined;
    return this.#transport ?? (this.session ? sessionPort(this.session) : undefined);
  }

  /** A child context with a new `id` that inherits every member it does not override; `null` clears an inherited Session, admission or target. Replacing the Session drops the inherited transport. */
  derive(options: DerivedModuleContextOptions): ModuleContext {
    const sessionChanged = options.session !== undefined && (options.session ?? undefined) !== this.session;
    // An explicit transport wins; a replaced Session drops the inherited one.
    const transport = options.transport !== undefined ? options.transport
      : sessionChanged ? undefined : this.#transport;
    return new ModuleContext({
      transport,
      id: options.id,
      audio: this.audio,
      registry: options.registry ?? this.registry,
      session: options.session === undefined ? this.session : options.session ?? undefined,
      destination: options.destination ?? this.destination,
      admit: options.admit === undefined ? this.admit : options.admit ?? undefined,
      target: options.target === undefined ? this.target : options.target ?? undefined,
      capabilities: options.capabilities ?? this.capabilities,
    });
  }
}

/**
 * How a republished context relates to the previous one. `none`: same audio
 * environment, Session, registry, admission and destination resolver (a new
 * target alone keeps the scope). `destination`: only the default destination
 * resolver changed, so existing members can re-route in place. `scope`: any
 * other change (including the lent transport port), or a missing side,
 * requires rebinding.
 */
export function moduleScopeChange(previous: ModuleContext | undefined, next: ModuleContext | undefined): 'none' | 'destination' | 'scope' {
  if (!previous || !next || previous.audio !== next.audio || previous.session !== next.session ||
    previous.registry !== next.registry || previous.admit !== next.admit ||
    previous.transport !== next.transport) return 'scope';
  return previous.destination === next.destination ? 'none' : 'destination';
}

/** Whether two contexts grant the same resource relationships; see {@link moduleScopeChange}. */
export function sameModuleScope(left: ModuleContext | undefined, right: ModuleContext | undefined): boolean {
  return moduleScopeChange(left, right) === 'none';
}

/**
 * Establish a module output's normal route in a scope: the scope's admission
 * when present, otherwise its default destination (or the audio environment's
 * speakers). Releasing the lease retracts only the default this call installed.
 */
export function routeModuleOutput(context: ModuleContext, module: ModuleHandle, port: AudioOutputPort): ConnectionLease {
  if (context.admit) return context.admit(module, port);
  const destination = context.destination?.() ?? context.audio.prepare().destination;
  port.setDefault(destination);
  return createConnectionLease(() => {
    if (!port.disposed && (port.defaultDestination === destination || port.defaultDestination === openedDestination(destination))) port.setDefault(undefined);
  });
}
