import type {ModuleContext} from './module/context';
import type {PortDirection, PortFamily} from './module/port';
import {getModulePort, type ModuleHandle, type ModulePortMap} from './module/registry';
import {observeElementTarget, type ElementTargetState} from './element-target';
import type {CapabilityKey} from './module/capability';
import type {SourcePort} from './module/source-port';
import {sourceOrigin} from './module/source-relay';

const requestEvent = 'webmusic-context-request';
const contextEvent = 'webmusic:contextchange';
const moduleEvent = 'webmusic:modulechange';

/**
 * A table every copy of this package in the page shares. Script-tag bundles
 * each carry their own copy, and an Element of one has to know the provider
 * another has set up round it. It is kept on the global object, under a name
 * of the global symbol registry, from the first entry on: importing the
 * package leaves the global object alone.
 */
function pageTable<K extends object, V>(name: string): {get(key: K): V | undefined; set(key: K, value: V): void; has(key: K): boolean; delete(key: K): void} {
  const at = Symbol.for(name);
  const holder = globalThis as unknown as Record<symbol, WeakMap<K, V> | undefined>;
  return {
    get: key => holder[at]?.get(key),
    set: (key, value) => { (holder[at] ??= new WeakMap()).set(key, value); },
    has: key => holder[at]?.has(key) ?? false,
    delete: key => { holder[at]?.delete(key); },
  };
}

const providers = /* @__PURE__ */ pageTable<Element, () => ModuleContext | undefined>('webmusic.module-context.providers');

/** Whether an element has its module context: `ready`, `pending` while a provider may still answer, or `missing`. */
export type ModuleContextState = 'ready' | 'pending' | 'missing';
interface ContextRequest {
  requester: Element;
  claimed: boolean;
  context?: ModuleContext;
}

function parentElement(element: Element): Element | undefined {
  if (element.assignedSlot) return element.assignedSlot;
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode?.();
  return root && typeof root === 'object' && 'host' in root ? (root as ShadowRoot).host : undefined;
}

function unknownCustomElement(element: Element): boolean {
  return typeof element.localName === 'string' && element.localName.includes('-') &&
    !element.ownerDocument?.defaultView?.customElements.get(element.localName);
}

/** Whether a real provider sits above `element`. */
function providerAbove(element: Element): boolean {
  for (let ancestor = parentElement(element); ancestor; ancestor = parentElement(ancestor)) {
    if (providers.has(ancestor)) return true;
  }
  return false;
}

/**
 * The nearest boundary above `host`: a provider or a not-yet-defined custom
 * element that may upgrade into a provider. An
 * undefined element counts only inside a provider's scope, where borrowing
 * through it could reach the wrong authority; outside any provider an
 * undefined layout wrapper is just markup.
 */
function boundary(host: Element): Element | undefined {
  for (let element = parentElement(host); element; element = parentElement(element)) {
    if (providers.has(element) || (unknownCustomElement(element) && providerAbove(element))) return element;
  }
  return undefined;
}

function dispatch(host: Element, name: string, detail?: unknown): void {
  const Constructor = host.ownerDocument?.defaultView?.CustomEvent;
  if (Constructor && typeof host.dispatchEvent === 'function') host.dispatchEvent(new Constructor(name, {bubbles: true, composed: true, detail}));
}

/** Provide a pending boundary until read() returns a context. Disposal revokes only this provider. */
export function provideModuleContext(host: Element, read: () => ModuleContext | undefined): () => void {
  if (providers.has(host)) throw new Error('Element already provides a module context');
  providers.set(host, read);
  const onRequest = (event: Event): void => {
    const request = (event as CustomEvent<ContextRequest>).detail;
    if (!request || request.claimed || request.requester === host) return;
    // The composed path includes slot providers visible to this listener even in a closed root.
    const nearest = event.composedPath().find(candidate => {
      if (candidate === request.requester || !('nodeType' in candidate) || candidate.nodeType !== 1) return false;
      const element = candidate as Element;
      return providers.has(element) || unknownCustomElement(element);
    });
    if (nearest !== host) return;
    request.claimed = true;
    request.context = read();
  };
  // Native slotchange is not composed. A provider inside a closed root can
  // announce reassignment without exposing or scanning its private tree.
  const onSlotChange = (): void => notifyModuleContext(host);
  // A host outside a real DOM (server rendering, stubs) has no requests to answer.
  const listening = typeof host.addEventListener === 'function';
  if (listening) {
    host.addEventListener(requestEvent, onRequest);
    host.addEventListener('slotchange', onSlotChange);
  }
  notifyModuleContext(host);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (listening) {
      host.removeEventListener(requestEvent, onRequest);
      host.removeEventListener('slotchange', onSlotChange);
    }
    if (providers.get(host) === read) providers.delete(host);
    notifyModuleContext(host);
  };
}

function resolveContext(host: Element): {context?: ModuleContext; state: ModuleContextState} {
  const nearest = boundary(host);
  const request: ContextRequest = {requester: host, claimed: false};
  dispatch(host, requestEvent, request);
  return {context: request.context, state: request.context ? 'ready' : request.claimed || nearest ? 'pending' : 'missing'};
}

/** The context the nearest provider above `host` lends now, read once; `undefined` while it is pending or when there is none. */
export function requestModuleContext(host: Element): ModuleContext | undefined { return resolveContext(host).context; }
/** Whether a context reaches `host` now: `ready` with one, `pending` under a provider that has none yet, `missing` under no provider. */
export function getModuleContextState(host: Element): ModuleContextState { return resolveContext(host).state; }
/** True when `host` sits under a provider, or under a custom element not yet defined inside one, whether or not it lends a context yet. */
export function hasModuleContextBoundary(host: Element): boolean { return resolveContext(host).state !== 'missing'; }
/** Tell the observers below `host` that the context it provides changed, so they read it again. */
export function notifyModuleContext(host: Element): void { dispatch(host, contextEvent); }
/** Tell the companions that follow `host` that its `.module` changed, and remember `host` as that module's owner. */
export function notifyModuleChange(host: Element): void {
  rememberOwner(host);
  dispatch(host, moduleEvent);
}

/** Which Element exposes each module it announced (DEC-094): a companion given a module finds the Element that owns it. */
const owners = /* @__PURE__ */ pageTable<ModuleHandle, Element>('webmusic.module-context.owners');
function rememberOwner(host: Element): void {
  const module = (host as {module?: unknown}).module;
  if (module && typeof module === 'object') owners.set(module as ModuleHandle, host);
}

/**
 * The Element that exposes `module` (DEC-094), through any source relays it
 * stands behind: the one that announced it with `notifyModuleChange`, as long
 * as that Element still exposes it. Undefined for a module no Element owns.
 */
export function moduleOwner(module: ModuleHandle | undefined): Element | undefined {
  const origin = sourceOrigin(module);
  const owner = origin ? owners.get(origin) : undefined;
  return owner && (owner as {module?: unknown}).module === origin ? owner : undefined;
}

/**
 * Follow the `module` an Element exposes (DEC-094): `callback` runs with the
 * current module now, then each time the Element's `module` is another one.
 * An Element announces a new module with `webmusic:modulechange`, or a new
 * scope that makes one with `webmusic:contextchange`; this hears both, from
 * the Element and what it holds, and reports only a change of identity, so a
 * host binds to it without listening for either itself. Returns the release
 * function.
 */
export function observeElementModule(element: Element, callback: (module: ModuleHandle | undefined) => void): () => void {
  rememberOwner(element);
  let current = (element as {module?: ModuleHandle}).module;
  let active = true;
  const check = (): void => {
    if (!active) return;
    const next = (element as {module?: ModuleHandle}).module;
    if (next === current) return;
    current = next;
    rememberOwner(element);
    callback(next);
  };
  const listening = typeof element.addEventListener === 'function';
  if (listening) for (const name of [moduleEvent, contextEvent]) element.addEventListener(name, check);
  callback(current);
  return () => {
    if (!active) return;
    active = false;
    if (listening) for (const name of [moduleEvent, contextEvent]) element.removeEventListener(name, check);
  };
}

type MutationListener = (records: readonly MutationRecord[]) => void;
const rootObservers = new WeakMap<Node, {observer: MutationObserver; listeners: Set<MutationListener>}>();

/**
 * One shared observer per Document/ShadowRoot fans out to every discovering
 * element. Each consumer filters records by its own ancestry, so unrelated
 * DOM churn costs an ancestor walk instead of a context request per element.
 */
function observeRootMutations(Observer: typeof MutationObserver, root: Node, listener: MutationListener): () => void {
  let entry = rootObservers.get(root);
  if (!entry) {
    const listeners = new Set<MutationListener>();
    const observer = new Observer((records) => {
      for (const callback of [...listeners]) {
        if (!listeners.has(callback)) continue;
        // One consumer's failure must not starve the others of this batch.
        try { callback(records); } catch (error) { queueMicrotask(() => { throw error; }); }
      }
    });
    observer.observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: ['slot', 'name']});
    entry = {observer, listeners};
    rootObservers.set(root, entry);
  }
  const owned = entry;
  owned.listeners.add(listener);
  return () => {
    if (!owned.listeners.delete(listener) || owned.listeners.size > 0) return;
    owned.observer.disconnect();
    if (rootObservers.get(root) === owned) rootObservers.delete(root);
  };
}

function ancestorsOf(host: Element): Element[] {
  const chain: Element[] = [];
  for (let element = parentElement(host); element; element = parentElement(element)) chain.push(element);
  return chain;
}

/** Discovery is synchronous; observations re-evaluate after provider changes, upgrades and layout moves. */
export function observeModuleContext(
  host: Element,
  callback: (context: ModuleContext | undefined, state: ModuleContextState) => void,
): () => void {
  let active = true;
  let initialized = false;
  let previous: ModuleContext | undefined;
  let previousState: ModuleContextState | undefined;
  let ancestry: readonly Element[] = [];
  const waiting = new Map<string, {ready?: () => void}>();
  const registry = host.ownerDocument?.defaultView?.customElements;
  const roots = new Map<EventTarget, (() => void) | undefined>();
  const Observer = host.ownerDocument?.defaultView?.MutationObserver;
  // Context depends only on this host's composed ancestry, the composition/
  // slot attributes along it, upgrades and provider notifications. Mutations
  // elsewhere in the document cannot change it.
  const onMutation = (records: readonly MutationRecord[]): void => {
    if (!active) return;
    const chain = ancestorsOf(host);
    const moved = chain.length !== ancestry.length || chain.some((element, index) => element !== ancestry[index]);
    if (moved || records.some((record) => record.type === 'attributes' &&
      (record.target === host || ancestry.includes(record.target as Element)))) resolve();
  };
  const unobserveRoot = (root: EventTarget, unobserve: (() => void) | undefined): void => {
    root.removeEventListener(contextEvent, resolve);
    root.removeEventListener('slotchange', resolve);
    unobserve?.();
  };
  const refreshRoots = (chain: readonly Element[]): void => {
    // Hosts outside a real document (server rendering, stubs) have no roots to observe.
    const next = new Set<EventTarget>();
    const add = (root: unknown) => {
      if (root && typeof (root as EventTarget).addEventListener === 'function') next.add(root as EventTarget);
    };
    add(host.ownerDocument);
    add(host.getRootNode?.());
    for (const element of chain) add(element.getRootNode?.());
    if (next.size === roots.size && [...next].every(root => roots.has(root))) return;
    for (const [root, unobserve] of [...roots]) {
      if (next.has(root)) continue;
      roots.delete(root);
      unobserveRoot(root, unobserve);
    }
    for (const root of next) {
      if (roots.has(root)) continue;
      root.addEventListener(contextEvent, resolve);
      root.addEventListener('slotchange', resolve);
      roots.set(root, Observer && 'nodeType' in root ? observeRootMutations(Observer, root as Node, onMutation) : undefined);
    }
  };
  const resolve = (): void => {
    if (!active) return;
    const chain = ancestorsOf(host);
    ancestry = chain;
    refreshRoots(chain);
    for (const element of chain) {
      if (unknownCustomElement(element) && registry && !waiting.has(element.localName)) {
        const name = element.localName;
        const entry = {ready: resolve as (() => void) | undefined};
        waiting.set(name, entry);
        // A never-defined custom element must not retain a released host.
        void registry.whenDefined(name).then(() => {
          const ready = entry.ready;
          entry.ready = undefined;
          ready?.();
        }, () => { entry.ready = undefined; });
      }
    }
    const {context, state} = resolveContext(host);
    if (initialized && context === previous && state === previousState) return;
    initialized = true;
    previous = context;
    previousState = state;
    callback(context, state);
  };
  const dispose = (): void => {
    if (!active) return;
    active = false;
    for (const [root, unobserve] of roots) unobserveRoot(root, unobserve);
    roots.clear();
    for (const entry of waiting.values()) entry.ready = undefined;
    waiting.clear();
  };
  try { resolve(); } catch (error) { dispose(); throw error; }
  return dispose;
}

/** Observe an explicit same-root selector's .module and its public capability invalidations. */
export function observeModuleTarget(
  host: Element,
  selector: string,
  callback: (target: ModuleHandle | undefined) => void,
): () => void {
  let active = true;
  let target: Element | undefined;
  let stopModule: (() => void) | undefined;
  let stopElement: (() => void) | undefined;
  let module: ModuleHandle | undefined;
  let subscription: object | undefined;
  let reading = false;
  let dirty = false;
  let selectionRoot: Node | undefined;
  const Observer = host.ownerDocument?.defaultView?.MutationObserver;
  const observer = Observer ? new Observer(() => refreshSelection()) : undefined;

  const dispose = (): void => {
    if (!active) return;
    active = false;
    subscription = undefined;
    observer?.disconnect();
    target?.removeEventListener(moduleEvent, onChange);
    target = undefined;
    module = undefined;
    const releases = [stopElement, stopModule];
    stopElement = stopModule = undefined;
    let failure: unknown;
    for (const release of releases) {
      try { release?.(); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  };

  const read = (): void => {
    if (!active) return;
    if (reading) { dirty = true; return; }
    reading = true;
    try {
      do {
        dirty = false;
        const current = (target as (Element & {module?: ModuleHandle}) | undefined)?.module;
        if (!active) return;
        if (current !== module || (current !== undefined && subscription === undefined)) {
          // Invalidate callbacks before any external unsubscribe can re-enter.
          subscription = undefined;
          module = current;
          const release = stopModule;
          stopModule = undefined;
          release?.();
          if (!active) return;
          if (dirty) continue;
          const token = {};
          subscription = token;
          let subscribing = true;
          const stop = current?.subscribe?.(() => {
            if (!active || subscription !== token) return;
            // Coalesce immediate subscription delivery until its disposer is
            // available, so an initial callback failure can release it.
            if (!subscribing) read();
          });
          subscribing = false;
          if (active && subscription === token) stopModule = stop;
          else stop?.();
        }
        if (!active) return;
        if (dirty) continue;
        callback(module);
      } while (active && dirty);
    } catch (error) {
      try { dispose(); } catch { /* Preserve the callback/subscription failure. */ }
      throw error;
    } finally {
      reading = false;
    }
  };
  const onChange = (event: Event): void => {
    if (event.composedPath()[0] === target) read();
  };

  const bind = (next: Element | undefined): void => {
    if (!active) return;
    target?.removeEventListener(moduleEvent, onChange);
    target = next;
    target?.addEventListener(moduleEvent, onChange);
    read();
  };

  const refreshSelection = (): void => {
    if (!active) return;
    const root = host.getRootNode();
    if (root === selectionRoot) return;
    selectionRoot = root;
    observer?.disconnect();
    observer?.observe(root, {childList: true, subtree: true});
    if (host.ownerDocument && root !== host.ownerDocument) observer?.observe(host.ownerDocument, {childList: true, subtree: true});
    const previous = stopElement;
    stopElement = undefined;
    try {
      previous?.();
      const stop = observeElementTarget(host, selector, bind);
      if (active && selectionRoot === root) stopElement = stop;
      else stop();
    } catch (error) {
      try { dispose(); } catch { /* Preserve the setup failure. */ }
      throw error;
    }
  };
  try { refreshSelection(); } catch (error) {
    try { dispose(); } catch { /* See above. */ }
    throw error;
  }
  return dispose;
}

/** What an input-observing Element currently borrows. */
export interface ModuleInputState<F extends PortFamily> {
  readonly module?: ModuleHandle;
  readonly port?: ModulePortMap[F];
  readonly error?: unknown;
}

/**
 * Options of `observeModuleInput`: the port family and direction, the port's name,
 * an explicit module binding, and the host's generation guard.
 */
export interface ObserveModuleInputOptions<F extends PortFamily> {
  family: F;
  direction?: PortDirection;
  /** Port name when the host has no `port` attribute. */
  port: string;
  /** Explicit object binding: a module binds it, null unbinds, undefined discovers. */
  assigned?: ModuleHandle | null;
  /** Host-level generation guard; a false result stops the observation. */
  isCurrent?: () => boolean;
}

/**
 * Resolve the module an Element consumes — explicit object, then the `input`
 * selector, then the nearest provider's target — and the named port of one
 * family on it. `update` runs when the module or the port identity changes,
 * including when a port detaches. The caller owns whatever it builds on the
 * port (a tap, a subscription); this observation owns only its discovery.
 */
export function observeModuleInput<F extends PortFamily>(
  host: Element,
  options: ObserveModuleInputOptions<F>,
  update: (state: ModuleInputState<F>) => void,
): () => void {
  const isCurrent = options.isCurrent ?? (() => true);
  let active = true;
  let generation = 0;
  let initialized = false;
  let target: ModuleHandle | undefined;
  let port: ModulePortMap[F] | undefined;
  let unsubscribe: (() => void) | undefined;
  let stopDiscovery: (() => void) | undefined;
  let resolving = false;
  let dirty = false;
  const current = (revision: number) => active && isCurrent() && generation === revision;
  const dispose = (): void => {
    if (!active) return;
    active = false;
    generation++;
    const discovery = stopDiscovery;
    const subscription = unsubscribe;
    stopDiscovery = unsubscribe = undefined;
    target = port = undefined;
    try { discovery?.(); } finally { subscription?.(); }
  };
  const resolvePort = (): void => {
    const module = target;
    if (!active || !isCurrent() || !module) return;
    if (resolving) { dirty = true; return; }
    resolving = true;
    const revision = generation;
    try {
      do {
        dirty = false;
        let next: ModulePortMap[F] | undefined;
        try {
          next = getModulePort(module, host.getAttribute('port') ?? options.port, options.family, options.direction);
        } catch (error) {
          if (!current(revision)) return;
          port = undefined;
          update({module, error});
          continue;
        }
        if (!current(revision)) return;
        if (next && next.readiness === 'detached') next = undefined;
        if (next === port) continue;
        port = next;
        update(next ? {module, port: next} : {module});
      } while (dirty && current(revision));
    } finally {
      if (generation === revision) resolving = false;
      if (active && !isCurrent()) dispose();
    }
  };
  const attach = (module: ModuleHandle | undefined): void => {
    if (!active || !isCurrent()) return;
    if (initialized && target === module) { resolvePort(); return; }
    initialized = true;
    const revision = ++generation;
    resolving = false;
    const previous = unsubscribe;
    unsubscribe = undefined;
    target = module;
    port = undefined;
    previous?.();
    if (!current(revision)) return;
    update(module ? {module} : {});
    if (!current(revision) || !module) return;
    const subscription = module.subscribe?.(() => resolvePort());
    if (!current(revision)) { subscription?.(); return; }
    unsubscribe = subscription;
    resolvePort();
  };
  try {
    if (options.assigned !== undefined) attach(options.assigned ?? undefined);
    else {
      const discovery = host.hasAttribute('input')
        ? observeModuleTarget(host, host.getAttribute('input') ?? '', attach)
        : observeModuleContext(host, (context) => attach(context?.target));
      if (active && isCurrent()) stopDiscovery = discovery;
      else discovery();
    }
    if (!isCurrent()) dispose();
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}

/** What a companion (a view or analysis that borrows a player) currently follows. */
export interface CompanionInput {
  /** Owner element: the `input` selector's target, or the owner a provider lends by containment. */
  readonly element?: Element;
  /** Module whose named source port is followed (explicit object or a `port` attribute). */
  readonly module?: ModuleHandle;
  /** The resolved source port, once its module publishes it. */
  readonly port?: SourcePort<unknown>;
  /** `pending`: a module was found but has not published the port yet. */
  readonly state: ElementTargetState | 'pending';
  readonly error?: unknown;
}

/**
 * Options of `observeCompanionInput`: the capability a provider lends companions,
 * an explicit binding, and the schema the follower accepts.
 */
export interface ObserveCompanionInputOptions {
  /** Capability a provider scope lends to companions found by containment. */
  readonly capability: CapabilityKey<unknown>;
  /** Explicit object binding: a module binds its source port, null unbinds, undefined discovers. */
  readonly assigned?: ModuleHandle | null;
  /** Schema the followed source port must publish. */
  readonly schemaId?: string;
  /** Source port name when the host has no `port` attribute. */
  readonly port?: string;
  /** False when the host's `port` attribute names another family (an audio tap), so it never selects the source path. */
  readonly portAttribute?: boolean;
  readonly isCurrent?: () => boolean;
}

/**
 * Resolve what a companion follows, in the DEC-068 order: an explicit module
 * (its named source port), then the `input` selector, then the owner the
 * nearest provider lends. A `port` attribute selects the module path for a
 * selector or containment too: the companion follows that module's source
 * port instead of the owner element. Only discovery is owned here.
 */
export function observeCompanionInput(
  host: Element,
  options: ObserveCompanionInputOptions,
  update: (input: CompanionInput) => void,
): () => void {
  if (options.assigned !== undefined || (options.portAttribute !== false && host.getAttribute('port') !== null)) {
    return observeModuleInput(host, {
      family: 'source', direction: 'output', port: options.port ?? 'source',
      assigned: options.assigned, isCurrent: options.isCurrent,
    }, (state) => {
      const {module, error} = state;
      const port = state.port as SourcePort<unknown> | undefined;
      if (error !== undefined) update({module, state: 'invalid', error});
      else if (!port) update(module ? {module, state: 'pending'} : {state: 'missing'});
      else if (options.schemaId && port.schemaId !== options.schemaId) {
        update({module, state: 'invalid', error: new TypeError(`Port ${port.id} publishes ${port.schemaId}, not ${options.schemaId}.`)});
      } else update({module, port, state: 'ready'});
    });
  }
  const selector = host.getAttribute('input');
  if (selector) return observeElementTarget(host, selector, (element, state) => update(element ? {element, state} : {state}));
  return observeModuleContext(host, (context) => {
    const owner = context?.capabilities.get(options.capability);
    update(owner && typeof owner === 'object' ? {element: owner as Element, state: 'ready'} : {state: 'missing'});
  });
}
