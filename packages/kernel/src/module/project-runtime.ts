import type {NoteInputPort, NoteOutputPort} from './note-port';
import {connectMessageToParameter, currentMessageDepth, type MessageInputPort, type MessageOutputPort} from './message';
import type {ProbeEvent, SignalProbe} from './observe';
import {attachSessionAutomation, SessionTransport, type SessionAutomationLease} from '../session';
import type {TransportCommit} from '../sync';
import type {AudioOutputPort} from './audio-port';
import {ModuleContext} from './context';
import {ModuleCapabilities} from './capability';
import {MODULATION_ROUTES, type ModulationRoute} from './modulation-routes';
import {MUSICAL_TIME, createMusicalTimeSource} from './musical-time';
import {PROJECT_AUTOMATION, type AutomatableParameter} from './project-automation';
import {COMPONENT_BOUNDARY} from './nested';
import {TempoMap, createMusicalTempo, type MusicalTempo} from '../transport';
import {createConnectionLease, type ConnectionLease} from './lease';
import {ParameterBindings, type ParameterBindingState} from './binding';
import {ControlMappings, type ControlEvent} from './mapping';
import {CONTROL_VALUE, controlValueParameter} from './module-control';
import {ParamMacro} from './param-macro';
import type {ParamMapping} from './param-audio';
import type {ParamHandle} from './parameter';
import {createModuleHandle, getModulePort, ModuleRegistry, type ModuleHandle} from './registry';
import {parseModuleProject} from './project-schema';
import type {
  ProjectSessionState, ModuleProject, ProjectAssetReference, ProjectJson, ProjectJsonObject, ProjectConnectionRecord, ProjectContextRecord, ProjectDiagnostic, ProjectModuleRecord,
  ProjectLayout, ProjectModuleInstance, ProjectModulationRecord, ProjectPreloadOptions, ProjectRestoreOptions,
  ProjectRestoreResult, ProjectUpdateResult, ProjectRuntimeOptions, ProjectRuntimeResources, ProjectRuntimeSnapshot,
  ProjectAutomationRecord, ProjectBindingRecord, ProjectMappingRecord,
} from './project-types';
import {isProjectModuleUnavailable} from './project-types';

// Older automation lanes and switches could write native float limits to a project.
// A scheduled value may be outside the display range, but if moving by the entire
// sweep cannot change a single sample, it cannot be a usable offset on that target.
function checkSavedValue(handle: ParamHandle, value: number): void {
  const {displayRange, updateTiming, id} = handle.descriptor;
  if (!displayRange || updateTiming !== 'scheduled' || (value >= displayRange.min && value <= displayRange.max)) return;
  const span = displayRange.max - displayRange.min;
  const sample = Math.fround(value);
  if (span > 0 && Math.fround(value + span) === sample && Math.fround(value - span) === sample) {
    throw new RangeError(`Saved ${id} value is too large to resolve its control range on the audio clock.`);
  }
}

interface Graph {
  project: ModuleProject;
  readonly controller: AbortController;
  readonly gate: GainNode;
  readonly session: SessionTransport;
  readonly context: ModuleContext;
  readonly contexts: Map<string, ModuleContext>;
  readonly defaultOwners: Map<string, string | undefined>;
  readonly instances: Map<string, ProjectModuleInstance>;
  readonly handles: Map<string, ModuleHandle>;
  readonly macros: Map<string, ParamMacro>;
  readonly leases: ConnectionLease[];
  /** The leases each module's creation took, so one module can leave without the rest (DEC-094). */
  readonly moduleLeases: Map<string, ConnectionLease[]>;
  readonly connectionLeases: Map<string, ConnectionLease>;
  readonly modulationLeases: Map<string, ParamMapping>;
  readonly automationLeases: Map<string, SessionAutomationLease>;
  readonly diagnostics: ProjectDiagnostic[];
  disposed: boolean;
  musicalListeners?: Set<() => void>;
  /** The Session's tempo map, with the project tempo it was made from. */
  tempoMap?: {source: unknown; map: TempoMap};
  /** The project's bindings (DEC-100) and its mappings, applied to this graph's parameters; made once the graph is wired. */
  bindings?: ParameterBindings;
  controls?: ControlMappings;
  /** The bindings and the mappings last handed to those, as text: an edit that leaves them alone re-subscribes nothing. */
  boundBindings?: string;
  boundMappings?: string;
  /** The keys of each module's saved config changed without a rebuild (DEC-103): written over whatever its instance exports. */
  readonly looks: Map<string, Record<string, ProjectJson | undefined>>;
}
/** `config` with each key of `look` written, or taken out for undefined. */
function withLook(config: ProjectJsonObject, look: Readonly<Record<string, ProjectJson | undefined>> | undefined): ProjectJsonObject {
  if (!look) return config;
  const next: Record<string, ProjectJson> = {...config};
  for (const [key, value] of Object.entries(look)) { if (value === undefined) delete next[key]; else next[key] = value; }
  return next;
}
interface Pending { readonly controller: AbortController; readonly generation: number }

/** A connection lease that also removes its observation tap. */
function tapped(untap: () => void, connect: () => ConnectionLease): ConnectionLease {
  let lease: ConnectionLease;
  try { lease = connect(); } catch (error) { untap(); throw error; }
  return createConnectionLease(() => { try { lease.release(); } finally { untap(); } });
}

/** A value as text with its keys in order: two records that say the same are the same text. */
function stableText(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0)) : item) ?? 'undefined';
}

function aborted(): Error { const error = new Error('Project restoration was cancelled.'); error.name = 'AbortError'; return error; }
function assertSignal(signal: AbortSignal): void { if (signal.aborted) throw aborted(); }
async function abortable<T>(value: T | Promise<T>, signal: AbortSignal, retireLate?: (value: T) => void): Promise<T> {
  if (signal.aborted) {
    void Promise.resolve(value).then(result => retireLate?.(result), () => {});
    throw aborted();
  }
  let finished = false;
  let acquired: {value: T} | undefined;
  let retired = false;
  const retire = (result: T) => { if (!retired) { retired = true; retireLate?.(result); } };
  let rejectAbort!: (error: unknown) => void;
  const cancellation = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(aborted());
  signal.addEventListener('abort', onAbort, {once: true});
  const task = Promise.resolve(value);
  void task.then(result => { acquired = {value: result}; if (signal.aborted && !finished) retire(result); }, () => {});
  try {
    const result = await Promise.race([task, cancellation]);
    assertSignal(signal);
    finished = true;
    return result;
  } catch (error) {
    if (!finished && acquired) retire(acquired.value);
    throw error;
  } finally { signal.removeEventListener('abort', onAbort); }
}

/**
 * Owns one active graph and at most one muted candidate. It borrows its audio
 * environment; applications own file access, persistence, undo and user gestures.
 */
export class ModuleProjectRuntime {
  readonly #options: ProjectRuntimeOptions;
  readonly #listeners = new Set<(snapshot: ProjectRuntimeSnapshot) => void>();
  readonly #automationListeners = new Set<() => void>();
  readonly #ownedInstances = new WeakSet<ProjectModuleInstance>();
  #graph?: Graph;
  #pending?: Pending;
  #generation = 0;
  #revision = 0;
  #disposed = false;
  #editing = false;
  #editObserved = false;
  #preparedEdit?: {graph: Graph; project: ModuleProject};
  #committing = false;
  /** A module being made is given its saved parameters: what they set is not an edit of the project. */
  #writingSaved = false;
  readonly #observers = new Set<(event: ProbeEvent) => void>();
  #sequence = 0;
  readonly #signalProbes = new Set<{endpoint: {moduleId: string; port: string}; analyser: AnalyserNode; lease?: ConnectionLease; graph?: Graph}>();

  #stopPreload?: () => void;

  constructor(options: ProjectRuntimeOptions) {
    this.#options = options;
    const preload = options.preload;
    if (preload) {
      const given = typeof preload === 'object' ? preload : {};
      this.#stopPreload = keepProjectSessionPreloaded(this, {...given, onError: given.onError ?? options.onCleanupError});
    }
  }

  /**
   * Observe every message and note as it is about to cross a cord of the
   * active graph (DEC-078). Delivery is unchanged: listeners run first, in
   * delivery order, and cannot stop or alter it; a throwing listener is
   * reported, not propagated. Returns an unsubscribe function.
   */
  observe(listener: (event: ProbeEvent) => void): () => void {
    this.#assertActive();
    if (typeof listener !== 'function') throw new TypeError('An observer must be a function.');
    this.#observers.add(listener);
    return () => { this.#observers.delete(listener); };
  }

  /**
   * Listen to an audio or control output with an analyser that follows the
   * endpoint across rebuilds; it never changes the output's routes. The probe
   * owns the analyser; release it to disconnect.
   */
  probeSignal(endpoint: {moduleId: string; port: string}, options: {fftSize?: number} = {}): SignalProbe {
    this.#assertActive();
    const analyser = this.#options.audio.prepare().createAnalyser();
    analyser.fftSize = options.fftSize ?? 2048;
    const entry: {endpoint: {moduleId: string; port: string}; analyser: AnalyserNode; lease?: ConnectionLease; graph?: Graph} = {endpoint: {...endpoint}, analyser};
    this.#signalProbes.add(entry);
    this.#wireProbe(entry);
    let released = false;
    return Object.freeze({
      analyser,
      get connected() { return !released && entry.lease !== undefined; },
      release: () => {
        if (released) return;
        released = true;
        this.#signalProbes.delete(entry);
        if (entry.lease) this.#retire(entry.lease);
        entry.lease = undefined;
        this.#cleanup(() => analyser.disconnect());
      },
    });
  }

  #wireProbe(entry: {endpoint: {moduleId: string; port: string}; analyser: AnalyserNode; lease?: ConnectionLease; graph?: Graph}): void {
    const graph = this.#graph;
    if (entry.lease && entry.graph === graph) return;
    if (entry.lease) { this.#retire(entry.lease); entry.lease = undefined; }
    entry.graph = graph;
    const instance = graph?.instances.get(entry.endpoint.moduleId);
    if (!instance) return;
    const port = instance.module.getPort?.(entry.endpoint.port) as AudioOutputPort | undefined;
    if (port && typeof port.send === 'function') { this.#cleanup(() => { entry.lease = port.send(entry.analyser); }); return; }
    const control = instance.getControl?.(entry.endpoint.port);
    if (control) {
      this.#cleanup(() => {
        control.output.connect(entry.analyser);
        entry.lease = createConnectionLease(() => { try { control.output.disconnect(entry.analyser); } catch { /* Already gone. */ } });
      });
    }
  }

  /** A tap that reports a delivery along `connection` before it happens. */
  #tap(connection: ProjectConnectionRecord, kind: 'message' | 'note'): (value: unknown) => void {
    return value => {
      if (!this.#observers.size) return;
      const base = {connectionId: connection.id, from: connection.from, to: connection.to, sequence: ++this.#sequence};
      const event: ProbeEvent = kind === 'message'
        ? Object.freeze({...base, kind, message: value as never, depth: currentMessageDepth()})
        : Object.freeze({...base, kind, event: value as never});
      for (const observer of [...this.#observers]) { try { observer(event); } catch (error) { this.#report(error); } }
    };
  }
  /** The active graph's module context; none before the first restore commits. */
  get context(): ModuleContext | undefined { return this.#graph?.context; }
  /** The active graph's Session: the only command authority of its transport. */
  get session(): SessionTransport | undefined { return this.#graph?.session; }
  /** The active graph's context, Session and a module lookup, together. */
  get resources(): ProjectRuntimeResources | undefined {
    const graph = this.#graph;
    return graph && Object.freeze({context: graph.context, session: graph.session, module: (id: string) => graph.handles.get(id)});
  }
  /** The running module saved under `id` in the active graph. */
  getModule(id: string): ModuleHandle | undefined { return this.#graph?.handles.get(id); }
  /** The macro saved under `id` in the active graph. */
  getMacro(id: string): ParamMacro | undefined { return this.#graph?.macros.get(id); }

  /** The active project as it would be saved, each module's status and ports, and what could not be resolved. */
  snapshot(): ProjectRuntimeSnapshot {
    const graph = this.#graph;
    return this.#captureSnapshot(graph, graph ? this.#exportGraph(graph) : undefined);
  }

  #captureSnapshot(graph: Graph | undefined, project: ModuleProject | undefined): ProjectRuntimeSnapshot {
    return Object.freeze({
      project, revision: this.#revision,
      restoring: this.#pending !== undefined, disposed: this.#disposed,
      modules: Object.freeze((graph?.project.modules ?? []).map(record => {
        const instance = graph?.instances.get(record.id);
        const diagnostic = graph?.diagnostics.find(item => item.kind === 'module' && item.id === record.id)?.reason;
        const defaultOwnerModuleId = graph?.defaultOwners.get(record.contextId);
        return Object.freeze({record, status: instance ? 'ready' as const : 'unresolved' as const,
          ports: Object.freeze((instance?.ports ?? []).map(port => Object.freeze({...port}))),
          ...(defaultOwnerModuleId ? {defaultOwnerModuleId} : {}), ...(diagnostic ? {diagnostic} : {})});
      })),
      unresolved: Object.freeze([...(graph?.diagnostics ?? [])]),
    });
  }

  /** The active project with its modules' current parameters, configs, macros, modulation depths and Session position. Throws before the first commit. */
  exportProject(): ModuleProject {
    return this.#exportGraph(this.#requireGraph());
  }

  #exportGraph(graph: Graph): ModuleProject {
    const transport = graph.session.snapshot;
    return parseModuleProject({...graph.project,
      modules: graph.project.modules.map(record => {
        const instance = graph.instances.get(record.id);
        if (!instance) return record;
        const params: Record<string, number> = {...record.params};
        for (const {descriptor, snapshot} of instance.module.params ?? []) {
          // Running state is not the project's: whether it plays now says nothing about how it opens.
          if (descriptor.saved === false) delete params[descriptor.id];
          // A trigger rests at 0 (DEC-100): one caught while it fires is not saved as fired.
          else params[descriptor.id] = descriptor.type === 'trigger' ? 0 : snapshot.baseValue;
        }
        return {...record, config: withLook(instance.exportConfig?.() ?? record.config, graph.looks.get(record.id)), params};
      }),
      macros: graph.project.macros.map(record => ({...record, value: graph.macros.get(record.id)?.value ?? record.value})),
      modulations: graph.project.modulations.map(record => ({...record, depth: graph.modulationLeases.get(record.id)?.depth ?? record.depth})),
      automation: graph.project.automation.map(record => ({...record, ...(graph.automationLeases.has(record.id) ? {enabled: graph.automationLeases.get(record.id)!.active, initialValue: graph.automationLeases.get(record.id)!.initialValue} : {})})),
      session: {positionSeconds: graph.session.clock.positionAt(transport.referenceTime), rate: transport.rate, loop: transport.loop,
        ...(graph.project.session.tempo ? {tempo: graph.project.session.tempo} : {})},
    });
  }

  /** Build/prepare a private candidate. A failed factory, asset, parameter or route leaves the active graph intact. */
  async restore(input: unknown, options: ProjectRestoreOptions = {}): Promise<ProjectRestoreResult> {
    this.#assertActive();
    if (this.#committing) throw new Error('Project restoration cannot re-enter activation.');
    const project = parseModuleProject(input);
    if (options.signal?.aborted) return {status: 'cancelled', snapshot: this.snapshot()};
    const previousPending = this.#pending;
    const pending = {controller: new AbortController(), generation: ++this.#generation};
    this.#pending = pending;
    previousPending?.controller.abort();
    const cancel = () => { if (this.#pending === pending) this.cancelRestore(); };
    options.signal?.addEventListener('abort', cancel, {once: true});
    this.#changed();
    let candidate: Graph | undefined;
    try {
      this.#assertPending(pending);
      candidate = await this.#build(project, pending.controller);
      this.#assertPending(pending);
      if (options.play) await this.#command(candidate.session.play(), pending.controller.signal);
      this.#assertPending(pending);
      // Plugin exports, parameter reads and port descriptors may fail or re-enter.
      // Validate the complete result before making the candidate audible.
      const prepared = this.#captureSnapshot(candidate, this.#exportGraph(candidate));
      this.#assertPending(pending);
      const snapshot = this.#activate(candidate, pending, prepared);
      candidate = undefined;
      return {status: 'committed', snapshot};
    } catch (error) {
      if (candidate) this.#disposeGraph(candidate);
      if (this.#pending !== pending || this.#disposed) return {status: 'cancelled', snapshot: this.snapshot()};
      throw error;
    } finally {
      options.signal?.removeEventListener('abort', cancel);
      if (this.#pending === pending) { this.#pending = undefined; this.#changed(); }
    }
  }

  /** Restore the active project again, so plugins registered since resolve the modules that were missing. */
  retryMissing(options: ProjectRestoreOptions = {}): Promise<ProjectRestoreResult> {
    return this.restore(this.exportProject(), options);
  }
  /** Abandon the restore in progress; the active graph stays as it is. */
  cancelRestore(): void {
    const pending = this.#pending;
    if (!pending) return;
    this.#pending = undefined;
    ++this.#generation;
    pending.controller.abort();
    this.#changed();
  }

  /** Presentation-only mutations preserve all instances, routes, voices and Session state. */
  updateLayout(layout: ProjectLayout): void {
    const graph = this.#requireEditable();
    graph.project = parseModuleProject({...graph.project, layout});
    this.#changed();
  }
  /**
   * Change keys of one module's saved config that only its host reads — how
   * its box looks (DEC-103): its rules, its skin, its style settings — with
   * `undefined` taking a key out. Nothing is rebuilt: every instance, route,
   * voice and the Session stay as they are, and the module's own instance is
   * neither made again nor told. A key the module itself reads therefore
   * belongs in `restore`, not here; given one, the saved config would say
   * what the running module does not do until the project is loaded again.
   */
  updateModuleLook(moduleId: string, look: Readonly<Record<string, ProjectJson | undefined>>): void {
    const graph = this.#requireEditable();
    if (!graph.project.modules.some(record => record.id === moduleId)) throw new Error(`Unknown module ${moduleId}.`);
    // Parsed first, so a value a project cannot hold changes nothing.
    const project = parseModuleProject({...graph.project, modules: graph.project.modules.map(record => record.id === moduleId ? {...record, config: withLook(record.config, look)} : record)});
    graph.looks.set(moduleId, {...graph.looks.get(moduleId), ...look});
    graph.project = project;
    this.#changed();
  }
  /**
   * Change how far one modulation carries its parameter (DEC-104), as an
   * editor's depth field does. Nothing is rebuilt: the connected mapping is
   * given the depth, the parameter's observers hear its new range, and the
   * project keeps it. A modulation that is not connected keeps it for when
   * it is.
   */
  updateModulationDepth(id: string, depth: number): void {
    const graph = this.#requireEditable();
    if (!graph.project.modulations.some(record => record.id === id)) throw new Error(`Unknown project modulation ${id}.`);
    if (!Number.isFinite(depth)) throw new RangeError('Modulation depth must be finite.');
    // Parsed first, so a depth a project cannot hold changes nothing.
    const project = parseModuleProject({...graph.project, modulations: graph.project.modulations.map(record => record.id === id ? {...record, depth} : record)});
    graph.modulationLeases.get(id)?.setDepth(depth);
    graph.project = project;
    this.#changed();
  }
  /** Change the Session's tempo and meter (DEC-077) without rebuilding; timers that follow musical time adjust. */
  updateTempo(tempo: Partial<MusicalTempo> & Partial<Pick<NonNullable<ProjectSessionState['tempo']>, 'anchor' | 'changes' | 'follows'>>): void {
    const graph = this.#requireEditable();
    const current = graph.project.session.tempo;
    const next = createMusicalTempo({...this.#graphTempo(graph), ...tempo});
    // The downbeat, the changes and what the tempo follows stay unless they are given (DEC-143).
    const kept = Object.fromEntries((['anchor', 'changes', 'follows'] as const).flatMap(key => {
      const value = key in tempo ? tempo[key] : current?.[key];
      return value === undefined ? [] : [[key, value]];
    }));
    graph.project = parseModuleProject({...graph.project, session: {...graph.project.session, tempo: {...next, ...kept}}});
    graph.musicalListeners?.forEach(listener => { try { listener(); } catch (error) { this.#report(error); } });
    this.#changed();
  }
  #graphTempo(graph: Graph): MusicalTempo {
    return createMusicalTempo(graph.project.session.tempo ?? {});
  }
  /** The Session's tempo map, made again only when the project's tempo changed. */
  #graphMap(graph: Graph): TempoMap {
    const tempo = graph.project.session.tempo;
    if (graph.tempoMap && graph.tempoMap.source === tempo) return graph.tempoMap.map;
    const map = new TempoMap(this.#graphTempo(graph), {anchor: tempo?.anchor, changes: tempo?.changes});
    graph.tempoMap = {source: tempo, map};
    return map;
  }

  /** Replace the control mappings (DEC-076); mappings are data and rebuild nothing. */
  updateMappings(mappings: readonly ProjectMappingRecord[]): void {
    const graph = this.#requireEditable();
    graph.project = parseModuleProject({...graph.project, mappings});
    this.#syncBindings(graph);
    this.#changed();
  }
  /**
   * Replace the project's automation (DEC-145): each record is validated with
   * the project, the tracks running now are let go and the new ones follow
   * the Session at once. Throws, changing nothing, when a record does not read.
   */
  updateAutomation(automation: readonly ProjectAutomationRecord[]): void {
    const graph = this.#requireEditable();
    const project = parseModuleProject({...graph.project, automation});
    for (const lease of graph.automationLeases.values()) this.#retire(lease);
    graph.automationLeases.clear();
    for (let index = graph.diagnostics.length - 1; index >= 0; index--) if (graph.diagnostics[index]!.kind === 'automation') graph.diagnostics.splice(index, 1);
    graph.project = project;
    this.#attachAutomation(graph);
    this.#changed();
    for (const listener of [...this.#automationListeners]) { try { listener(); } catch { /* A listener cannot undo an update. */ } }
  }
  /**
   * Replace the parameter bindings (DEC-100); bindings are data and rebuild
   * nothing. Each source is subscribed again, and a binding from a parameter
   * sets its target at once.
   */
  updateBindings(bindings: readonly ProjectBindingRecord[]): void {
    const graph = this.#requireEditable();
    graph.project = parseModuleProject({...graph.project, bindings});
    this.#syncBindings(graph);
    this.#changed();
  }
  /** Whether each binding of the active project is applied now, in the project's order. */
  bindingStates(): readonly ParameterBindingState[] {
    return this.#graph?.bindings?.states() ?? [];
  }
  /**
   * Hand one device event — a MIDI controller, pitch bend, program change or
   * pressure, or a computer key — to the active project's bindings and
   * mappings (DEC-100), which set the parameters they name. The runtime
   * listens to no device itself: a host that has one calls this. Returns
   * true when the event set at least one parameter.
   */
  control(event: ControlEvent): boolean {
    this.#assertActive();
    const graph = this.#graph;
    if (!graph || graph.disposed) return false;
    const mapped = graph.controls?.handle(event) ?? false;
    const bound = graph.bindings?.control(event) ?? false;
    return mapped || bound;
  }
  /** Hand the graph's bindings and mappings the project's lists when they changed, and look for their endpoints again. */
  #syncBindings(graph: Graph): void {
    if (graph.disposed || !graph.bindings || !graph.controls) return;
    const mappings = JSON.stringify(graph.project.mappings ?? []), bindings = JSON.stringify(graph.project.bindings ?? []);
    if (mappings !== graph.boundMappings) { graph.boundMappings = mappings; graph.controls.set(graph.project.mappings ?? []); }
    if (bindings !== graph.boundBindings) { graph.boundBindings = bindings; graph.bindings.set(graph.project.bindings ?? []); }
    else graph.bindings.refresh();
  }
  /** Change module labels and the layout without rebuilding anything. */
  updatePresentation(options: {modules?: readonly {id: string; label?: string}[]; layout?: ProjectLayout}): void {
    const graph = this.#requireEditable();
    const records = new Map(graph.project.modules.map(record => [record.id, record]));
    const modules = options.modules?.map(item => {
      const record = records.get(item.id);
      if (!record) throw new Error(`Unknown presentation module ${item.id}.`);
      records.delete(item.id);
      const {label: _previousLabel, ...rest} = record;
      return {...rest, ...(item.label !== undefined ? {label: item.label} : {})};
    });
    if (modules && records.size) throw new Error('Presentation updates must retain every module ID.');
    graph.project = parseModuleProject({...graph.project, ...(modules ? {modules} : {}), ...(options.layout ? {layout: options.layout} : {})});
    this.#changed();
  }

  /** Add one explicit edge without recreating playing modules. The backend still validates context/routing. */
  async connect(connection: ProjectConnectionRecord): Promise<ProjectRuntimeSnapshot> {
    const graph = this.#requireEditable();
    const generation = this.#generation;
    this.#editing = true;
    let lease: ConnectionLease | undefined;
    let committed: ProjectRuntimeSnapshot | undefined;
    try {
      const next = parseModuleProject({...graph.project, connections: [...graph.project.connections, connection]});
      this.#validateAudioTopology(graph, next);
      this.#assertEdit(graph, generation);
      const record = next.connections[next.connections.length - 1]!;
      const diagnostics = [...graph.diagnostics];
      lease = await this.#connect(graph, record, diagnostics);
      this.#assertEdit(graph, generation);
      const prepared = this.#prepareEdit(graph, next, diagnostics);
      this.#assertEdit(graph, generation);
      if (lease) graph.connectionLeases.set(record.id, lease);
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      return committed;
    } catch (error) { this.#retire(lease); throw error; }
    finally { this.#finishEdit(committed); }
  }
  /** Remove the connection `id` without recreating playing modules. */
  disconnect(id: string): ProjectRuntimeSnapshot {
    const graph = this.#requireEditable();
    const generation = this.#generation;
    this.#editing = true;
    let committed: ProjectRuntimeSnapshot | undefined;
    try {
      if (!graph.project.connections.some(connection => connection.id === id)) throw new Error(`Unknown project connection ${id}.`);
      const next = parseModuleProject({...graph.project, connections: graph.project.connections.filter(connection => connection.id !== id)});
      this.#validateAudioTopology(graph, next);
      this.#assertEdit(graph, generation);
      const diagnostics = graph.diagnostics.filter(item => !(item.kind === 'connection' && item.id === id));
      const prepared = this.#prepareEdit(graph, next, diagnostics);
      this.#assertEdit(graph, generation);
      const lease = graph.connectionLeases.get(id);
      graph.connectionLeases.delete(id);
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      this.#retire(lease);
      return committed;
    } finally { this.#finishEdit(committed); }
  }

  /** Connect one modulation of a control output to a parameter (DEC-104), without rebuilding. */
  async connectModulation(record: ProjectModulationRecord): Promise<ProjectRuntimeSnapshot> { return this.#connectModulationNow(record); }
  /** The whole of `connectModulation`, which waits for nothing: a module that asks for a modulation is given it at once (DEC-106). */
  #connectModulationNow(record: ProjectModulationRecord): ProjectRuntimeSnapshot {
    const graph = this.#requireEditable();
    const generation = this.#generation;
    this.#editing = true;
    let lease: ParamMapping | undefined;
    let committed: ProjectRuntimeSnapshot | undefined;
    try {
      const next = parseModuleProject({...graph.project, modulations: [...graph.project.modulations, record]});
      const modulation = next.modulations[next.modulations.length - 1]!;
      const diagnostics = [...graph.diagnostics];
      lease = this.#connectModulation(graph, modulation, diagnostics);
      this.#assertEdit(graph, generation);
      const mappings = new Map(graph.modulationLeases);
      if (lease) mappings.set(modulation.id, lease);
      const prepared = this.#prepareEdit(graph, next, diagnostics, mappings);
      this.#assertEdit(graph, generation);
      if (lease) graph.modulationLeases.set(modulation.id, lease);
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      return committed;
    } catch (error) { this.#retire(lease); throw error; }
    finally { this.#finishEdit(committed); }
  }
  /**
   * What a module asked to have connected (DEC-106), as one more modulation
   * of the project under an ID nothing has. Nothing is changed when an end
   * is not there: a module asks about what is in front of a user, and a
   * record that connects nothing would only be a fault in the document.
   */
  #route(graph: Graph, route: ModulationRoute): ParamMapping | undefined {
    if (this.#graph !== graph || graph.disposed) return undefined;
    if (!graph.instances.get(route.source.moduleId)?.getControl?.(route.source.port) || !this.#parameter(graph, route.target)) return undefined;
    const used = new Set([...graph.project.connections, ...graph.project.modulations].map(item => item.id));
    let count = 1;
    while (used.has(`m${count}`)) count += 1;
    const id = `m${count}`;
    this.#connectModulationNow({id, source: {moduleId: route.source.moduleId, port: route.source.port}, target: {moduleId: route.target.moduleId, param: route.target.param},
      depth: route.depth, ...(route.polarity ? {polarity: route.polarity} : {})});
    return graph.modulationLeases.get(id);
  }
  /** Remove the modulation `id`; its parameter returns to its base value. */
  disconnectModulation(id: string): ProjectRuntimeSnapshot {
    const graph = this.#requireEditable();
    const generation = this.#generation;
    this.#editing = true;
    let committed: ProjectRuntimeSnapshot | undefined;
    try {
      if (!graph.project.modulations.some(record => record.id === id)) throw new Error(`Unknown project modulation ${id}.`);
      const next = parseModuleProject({...graph.project, modulations: graph.project.modulations.filter(record => record.id !== id)});
      const diagnostics = graph.diagnostics.filter(item => !(item.kind === 'modulation' && item.id === id));
      const prepared = this.#prepareEdit(graph, next, diagnostics);
      this.#assertEdit(graph, generation);
      const lease = graph.modulationLeases.get(id);
      graph.modulationLeases.delete(id);
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      this.#retire(lease);
      return committed;
    } finally { this.#finishEdit(committed); }
  }

  /**
   * Add one module without rebuilding (DEC-094): every other instance, route
   * and voice, and the Session's state, stay as they are. The record joins a
   * context the project already has; `assets` adds the references it names,
   * and `layout` replaces the layout in the same edit, so the new box has its
   * place. A missing plugin leaves the record unresolved, as a restore does.
   * A failure leaves the graph as it was.
   */
  async addModule(record: ProjectModuleRecord, options: {readonly assets?: readonly ProjectAssetReference[]; readonly layout?: ProjectLayout} = {}): Promise<ProjectRuntimeSnapshot> {
    const graph = this.#requireEditable();
    const generation = this.#generation;
    this.#editing = true;
    let committed: ProjectRuntimeSnapshot | undefined;
    let added: string | undefined;
    try {
      const next = parseModuleProject({...graph.project, modules: [...graph.project.modules, record],
        ...(options.assets ? {assets: [...graph.project.assets, ...options.assets]} : {}), ...(options.layout ? {layout: options.layout} : {})});
      const parsed = next.modules[next.modules.length - 1]!;
      const diagnostics = [...graph.diagnostics];
      added = parsed.id;
      await this.#createModule(graph, parsed, graph.contexts.get(parsed.contextId), graph.controller.signal, new Map(next.assets.map(asset => [asset.id, asset])), diagnostics);
      this.#assertEdit(graph, generation);
      this.#validateAudioTopology(graph, next);
      const prepared = this.#prepareEdit(graph, next, diagnostics);
      this.#assertEdit(graph, generation);
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      added = undefined;
      // The module joined its registry before it was prepared: what follows it by name looks again now that its parameters are there.
      const joined = graph.contexts.get(parsed.contextId)?.registry;
      if (joined) this.#cleanup(() => joined.refresh());
      for (const probe of this.#signalProbes) this.#wireProbe(probe);
      // Only a committed module acts: its timers start and its loadbang fires now.
      const instance = graph.instances.get(parsed.id);
      if (instance?.activate) this.#cleanup(() => instance.activate!());
      return committed;
    } catch (error) {
      // A graph disposed meanwhile has already retired what it held.
      if (added !== undefined && !graph.disposed) this.#discardModule(graph, added);
      throw error;
    } finally { this.#finishEdit(committed); }
  }
  /**
   * Remove one module without rebuilding (DEC-094), with the cords,
   * modulations, automation and mappings that touch it and its place in the
   * layout (a group left with one member is dissolved); `layout` replaces the layout instead. Everything else keeps
   * playing. A module that owns a context, or that a macro targets, is not
   * removed this way: restore the edited project.
   */
  removeModule(id: string, options: {readonly layout?: ProjectLayout} = {}): ProjectRuntimeSnapshot {
    const graph = this.#requireEditable();
    const generation = this.#generation;
    this.#editing = true;
    let committed: ProjectRuntimeSnapshot | undefined;
    try {
      const current = graph.project;
      if (!current.modules.some(record => record.id === id)) throw new Error(`Unknown project module ${id}.`);
      if (current.contexts.some(context => context.ownerModuleId === id)) throw new Error(`Module ${id} owns a context: restore the edited project to remove it.`);
      if (current.macros.some(macro => macro.targets.some(target => target.moduleId === id))) throw new Error(`A macro targets module ${id}: restore the edited project to remove it.`);
      const connections = new Set(current.connections.filter(item => item.from.moduleId === id || item.to.moduleId === id).map(item => item.id));
      const modulations = new Set(current.modulations.filter(item => item.source.moduleId === id || item.target.moduleId === id).map(item => item.id));
      const automation = new Set(current.automation.filter(item => item.target.moduleId === id).map(item => item.id));
      const layout = options.layout ?? {...current.layout,
        modules: current.layout.modules.filter(item => item.moduleId !== id),
        ...(current.layout.presentation ? {presentation: current.layout.presentation.filter(item => item.moduleId !== id)} : {}),
        // A group is at least two modules: one that would hold fewer is dissolved.
        ...(current.layout.groups ? {groups: current.layout.groups.map(group => ({...group, moduleIds: group.moduleIds.filter(member => member !== id)})).filter(group => group.moduleIds.length > 1)} : {})};
      const next = parseModuleProject({...current, layout,
        modules: current.modules.filter(record => record.id !== id),
        connections: current.connections.filter(item => !connections.has(item.id)),
        modulations: current.modulations.filter(item => !modulations.has(item.id)),
        automation: current.automation.filter(item => !automation.has(item.id)),
        ...(current.mappings ? {mappings: current.mappings.filter(item => item.target.moduleId !== id)} : {}),
        // A binding goes with its target, and with any module it reads.
        ...(current.bindings ? {bindings: current.bindings.filter(item => item.target.moduleId !== id
          && !(item.source.kind === 'expression' ? item.source.inputs : [item.source]).some(input => (input.kind === 'parameter' || input.kind === 'message') && input.moduleId === id))} : {})});
      // Releasing its cords gives each source its default route back: check the graph without the module.
      const remaining = new Map(graph.instances);
      remaining.delete(id);
      this.#validateAudioTopology({...graph, instances: remaining}, next);
      this.#assertEdit(graph, generation);
      const diagnostics = graph.diagnostics.filter(item => !(item.kind === 'module' && item.id === id) && !(item.kind === 'connection' && connections.has(item.id))
        && !(item.kind === 'modulation' && modulations.has(item.id)) && !(item.kind === 'automation' && automation.has(item.id)));
      const mappings = new Map([...graph.modulationLeases].filter(([key]) => !modulations.has(key)));
      const prepared = this.#prepareEdit(graph, next, diagnostics, mappings);
      this.#assertEdit(graph, generation);
      const retired: (ConnectionLease | undefined)[] = [];
      for (const key of connections) { retired.push(graph.connectionLeases.get(key)); graph.connectionLeases.delete(key); }
      for (const key of modulations) { retired.push(graph.modulationLeases.get(key)); graph.modulationLeases.delete(key); }
      for (const key of automation) { retired.push(graph.automationLeases.get(key)); graph.automationLeases.delete(key); }
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      for (const lease of retired.reverse()) this.#retire(lease);
      for (const probe of this.#signalProbes) {
        if (probe.endpoint.moduleId !== id || !probe.lease) continue;
        this.#retire(probe.lease);
        probe.lease = undefined;
      }
      this.#discardModule(graph, id);
      return committed;
    } finally { this.#finishEdit(committed); }
  }

  /**
   * Make an edited project the active one by changing only what the edit
   * changed (DEC-186): modules whose records differ are made again, those
   * that are new are added and those that are gone leave, and the cords,
   * modulations and automation that touch them are connected again. Every
   * other instance, its state, its voices and the Session stay as they are.
   * `undefined`, with nothing changed, where the edit reaches further — a
   * context, a macro, the Session's state, or a module that owns a context:
   * `restore` the project then. A failure restores what was active, whole,
   * and rejects.
   */
  async update(input: unknown): Promise<ProjectUpdateResult | undefined> {
    const graph = this.#requireEditable();
    const next = parseModuleProject(input), now = this.#exportGraph(graph);
    const same = (first: unknown, second: unknown) => stableText(first) === stableText(second);
    const session = ({positionSeconds: _at, ...rest}: ProjectSessionState) => rest;
    if (!same(now.contexts, next.contexts) || !same(now.macros, next.macros) || !same(session(now.session), session(next.session))) return undefined;
    const before = new Map(now.modules.map(record => [record.id, record])), after = new Map(next.modules.map(record => [record.id, record]));
    const references = (project: ModuleProject) => new Map(project.assets.map(asset => [asset.id, asset]));
    const had = references(now), has = references(next);
    const made = next.modules.filter(record => {
      const was = before.get(record.id);
      return !was || !same(was, record) || Object.values(record.assets ?? {}).some(id => !same(had.get(id), has.get(id)));
    }).map(record => record.id);
    const removed = now.modules.filter(record => !after.has(record.id)).map(record => record.id);
    const touched = new Set([...made, ...removed]);
    if (next.contexts.some(context => context.ownerModuleId !== undefined && touched.has(context.ownerModuleId))) return undefined;
    if (next.macros.some(macro => macro.targets.some(target => touched.has(target.moduleId)))) return undefined;
    // A module in a context the graph has not got is the restore's to say. One whose kind is not here is made as one: it stays unresolved.
    if (made.some(id => !graph.contexts.has(after.get(id)!.contextId))) return undefined;

    const keptCords = new Set(now.connections.filter(item => !touched.has(item.from.moduleId) && !touched.has(item.to.moduleId)
      && next.connections.some(other => other.id === item.id && same(other, item))).map(item => item.id));
    const keptModulations = new Set(now.modulations.filter(item => !touched.has(item.source.moduleId) && !touched.has(item.target.moduleId)
      && next.modulations.some(other => other.id === item.id && same(other, item))).map(item => item.id));
    const automated = !same(now.automation, next.automation) || now.automation.some(item => touched.has(item.target.moduleId));
    const playing = !graph.session.snapshot.paused;
    const generation = this.#generation;
    this.#editing = true;
    let committed: ProjectRuntimeSnapshot | undefined, begun = false, failure: {readonly error: unknown} | undefined;
    try {
      const diagnostics = graph.diagnostics.filter(item => item.kind === 'module' ? !touched.has(item.id) : item.kind === 'connection' ? keptCords.has(item.id)
        : item.kind === 'modulation' ? keptModulations.has(item.id) : item.kind === 'automation' ? !automated : true);
      begun = true;
      for (const [id, lease] of [...graph.connectionLeases]) if (!keptCords.has(id)) { graph.connectionLeases.delete(id); this.#retire(lease); }
      for (const [id, lease] of [...graph.modulationLeases]) if (!keptModulations.has(id)) { graph.modulationLeases.delete(id); this.#retire(lease); }
      if (automated) { for (const lease of graph.automationLeases.values()) this.#retire(lease); graph.automationLeases.clear(); }
      for (const id of touched) { this.#discardModule(graph, id); graph.looks.delete(id); }
      for (const record of next.modules) {
        if (!touched.has(record.id)) continue;
        await this.#createModule(graph, record, graph.contexts.get(record.contextId), graph.controller.signal, has, diagnostics);
        this.#assertEdit(graph, generation);
      }
      this.#validateAudioTopology(graph, next);
      for (const record of next.connections) {
        if (keptCords.has(record.id)) continue;
        const lease = await this.#connect(graph, record, diagnostics);
        if (lease) graph.connectionLeases.set(record.id, lease);
        this.#assertEdit(graph, generation);
      }
      for (const record of next.modulations) {
        if (keptModulations.has(record.id)) continue;
        const lease = this.#openModulation(graph, record, diagnostics);
        if (lease) graph.modulationLeases.set(record.id, lease);
      }
      const prepared = this.#prepareEdit(graph, next, diagnostics);
      this.#assertEdit(graph, generation);
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      if (automated) this.#attachAutomation(graph);
      for (const context of graph.contexts.values()) this.#cleanup(() => context.registry.refresh());
      for (const probe of this.#signalProbes) if (touched.has(probe.endpoint.moduleId)) {
        this.#retire(probe.lease);
        probe.lease = undefined;
        probe.graph = undefined;
        this.#wireProbe(probe);
      }
      for (const id of made) { const instance = graph.instances.get(id); if (instance?.activate) this.#cleanup(() => instance.activate!()); }
    } catch (error) { failure = {error}; }
    finally { this.#finishEdit(committed); }
    if (!failure) return {snapshot: committed!, made, removed};
    // Part of the graph was already let go: what was active comes back as a whole, unless something newer has replaced it.
    if (begun && this.#graph === graph && this.#generation === generation && !graph.disposed) await this.restore(now, {play: playing});
    throw failure.error;
  }

  #prepareEdit(graph: Graph, project: ModuleProject, diagnostics: ProjectDiagnostic[], modulationLeases = graph.modulationLeases): ProjectRuntimeSnapshot {
    // Exporters and port getters are plugin code. Validate their result before
    // publishing the document or retiring a route that cannot be reacquired.
    const candidate = {...graph, project, diagnostics, modulationLeases};
    const observed = this.#editObserved;
    this.#editObserved = false;
    try {
      const project = this.#exportGraph(candidate);
      const snapshot = this.#captureSnapshot(candidate, project);
      this.#preparedEdit = {graph, project};
      return snapshot;
    } catch (error) { this.#editObserved ||= observed; throw error; }
  }
  #assertEdit(graph: Graph, generation: number): void {
    if (this.#graph !== graph || this.#generation !== generation || graph.disposed) throw aborted();
  }
  #commitEdit(graph: Graph, project: ModuleProject, diagnostics: ProjectDiagnostic[], prepared: ProjectRuntimeSnapshot): ProjectRuntimeSnapshot {
    graph.project = project;
    graph.diagnostics.splice(0, graph.diagnostics.length, ...diagnostics);
    return Object.freeze({...prepared, revision: ++this.#revision});
  }
  #finishEdit(committed?: ProjectRuntimeSnapshot): void {
    this.#editing = false;
    const observed = this.#editObserved;
    this.#editObserved = false;
    this.#preparedEdit = undefined;
    // Reuse the validated snapshot: a committed edit must not fail a second read.
    if (committed) {
      // The edit may have added, replaced or removed what a binding names.
      if (this.#graph) this.#syncBindings(this.#graph);
      this.#notify(committed.revision, committed);
      // Retirement may write parameters after capture. Publish that later state
      // separately; observer/export failures cannot undo the committed command.
      if (observed && this.#graph) this.#observe(this.#graph);
    } else if (observed) this.#changed();
  }

  /** Call `listener` with the snapshot now and after every change; returns the unsubscribe. */
  subscribe(listener: (snapshot: ProjectRuntimeSnapshot) => void): () => void {
    this.#assertActive();
    this.#listeners.add(listener);
    this.#call(listener);
    return () => { this.#listeners.delete(listener); };
  }
  /** Abort a restore in progress, dispose the active graph and every probe. The borrowed audio environment stays open. Repeatable. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#stopPreload?.();
    this.#stopPreload = undefined;
    const pending = this.#pending, graph = this.#graph;
    this.#pending = undefined; this.#graph = undefined; ++this.#generation;
    pending?.controller.abort();
    if (graph) this.#disposeGraph(graph);
    for (const probe of this.#signalProbes) { if (probe.lease) this.#retire(probe.lease); probe.lease = undefined; this.#cleanup(() => probe.analyser.disconnect()); }
    this.#signalProbes.clear(); this.#observers.clear();
    this.#changed(); this.#listeners.clear();
  }

  async #build(project: ModuleProject, controller: AbortController): Promise<Graph> {
    const signal = controller.signal;
    assertSignal(signal);
    const audio = this.#options.audio.prepare();
    assertSignal(signal);
    const gate = audio.createGain();
    gate.gain.value = 0;
    const root = project.contexts.find(context => !context.parentId)!;
    const session = new SessionTransport(() => audio.currentTime);
    // Every module may read the Session's musical time (DEC-077); it follows updateTempo, which a module may ask for (DEC-108).
    const musical = createMusicalTimeSource(session, () => this.#graphTempo(graph), (tempo) => { if (!this.#writingSaved) this.updateTempo(tempo); }, () => this.#graphMap(graph));
    const context = new ModuleContext({id: root.id, audio: this.#options.audio, session, destination: () => gate,
      // A host may lend the project an outside (DEC-100): its top-level inlets and outlets then reach it.
      // A module may ask for one more modulation (DEC-106), which is then the project's.
      capabilities: (this.#options.boundary
        ? new ModuleCapabilities().with(MUSICAL_TIME, musical).with(COMPONENT_BOUNDARY, this.#options.boundary)
        : new ModuleCapabilities().with(MUSICAL_TIME, musical)).with(MODULATION_ROUTES, Object.freeze({connect: (route: ModulationRoute) => this.#route(graph, route)}))
        // A module may read and edit the project's automation (DEC-145): an arrangement's lanes.
        .with(PROJECT_AUTOMATION, Object.freeze({
          records: () => graph.project.automation,
          parameters: () => this.#automatable(graph),
          update: (records: readonly ProjectAutomationRecord[]) => { if (this.#graph === graph) this.updateAutomation(records); },
          subscribe: (listener: () => void) => { this.#automationListeners.add(listener); return () => { this.#automationListeners.delete(listener); }; },
        }))});
    const graph: Graph = {project, controller, gate, session, context, contexts: new Map([[root.id, context]]), defaultOwners: new Map([[root.id, undefined]]),
      instances: new Map(), handles: new Map(), macros: new Map(), leases: [], moduleLeases: new Map(), connectionLeases: new Map(), modulationLeases: new Map(), automationLeases: new Map(), diagnostics: [], disposed: false, looks: new Map()};
    graph.musicalListeners = new Set([() => musical.notify()]);
    try {
      const destination = this.#options.destination?.() ?? audio.destination;
      if (destination.context !== audio || destination === gate) throw new Error('Project output destination must belong to its AudioContext.');
      gate.connect(destination);
      const assets = new Map(project.assets.map(asset => [asset.id, asset]));
      const prepareContext = async (record: ProjectContextRecord): Promise<void> => {
        assertSignal(signal);
        const parent = record.parentId ? graph.contexts.get(record.parentId) : context;
        let scope: ModuleContext | undefined = record.parentId ? undefined : context;
        if (record.parentId && parent) {
          const fresh = parent.derive({id: record.id, registry: new ModuleRegistry()});
          try {
            let defaultOwner = graph.defaultOwners.get(record.parentId);
            if (!record.ownerModuleId) scope = fresh;
            else {
              const owner = graph.instances.get(record.ownerModuleId);
              if (owner?.childContext) {
                scope = owner.childContext(fresh);
                if (scope && (scope.admit !== fresh.admit || scope.destination !== fresh.destination)) {
                  defaultOwner = owner.ports?.some(port => port.kind === 'audio' && port.direction === 'input') ? record.ownerModuleId : undefined;
                }
              }
            }
            if (scope && (scope.id !== fresh.id || scope.registry !== fresh.registry || scope.audio !== fresh.audio || scope.session !== fresh.session)) throw new Error('A project child context must preserve its ID, registry, audio and Session ownership.');
            if (scope) { graph.contexts.set(record.id, scope); graph.defaultOwners.set(record.id, defaultOwner); }
            else this.#cleanup(() => fresh.registry.dispose());
          } catch (error) { this.#cleanup(() => fresh.registry.dispose()); throw error; }
        }
        if (!scope) graph.diagnostics.push({kind: 'context', id: record.id, reason: 'Parent context or owner plugin is unresolved.'});
        for (const moduleRecord of project.modules.filter(module => module.contextId === record.id)) {
          await this.#createModule(graph, moduleRecord, scope, signal, assets, graph.diagnostics);
        }
        for (const child of project.contexts.filter(child => child.parentId === record.id)) await prepareContext(child);
      };
      await prepareContext(root);
      this.#validateAudioTopology(graph, project);
      // Replacement intentions break their normal routes together, so document
      // ordering cannot create an intermediate cycle in an otherwise valid graph.
      const normalRoutes = new Map<AudioOutputPort, AudioNode | undefined>();
      for (const connection of project.connections) {
        if (connection.kind !== 'audio' || (connection.mode ?? 'replace') !== 'replace') continue;
        const source = graph.instances.get(connection.from.moduleId)?.module.getPort?.(connection.from.port);
        if (!source) continue;
        if (normalRoutes.has(source)) throw new Error('Aliased audio output ports cannot have multiple replacement claims.');
        normalRoutes.set(source, source.defaultDestination);
        source.setDefault(undefined);
      }
      for (const connection of project.connections) {
        const lease = await this.#connect(graph, connection, graph.diagnostics);
        if (lease) graph.connectionLeases.set(connection.id, lease);
        assertSignal(signal);
      }
      for (const [source, normal] of normalRoutes) source.setDefault(normal);
      for (const record of project.modulations) {
        const lease = this.#openModulation(graph, record, graph.diagnostics);
        if (lease) graph.modulationLeases.set(record.id, lease);
        assertSignal(signal);
      }
      for (const record of project.macros) {
        const targets = record.targets.map(target => ({target: this.#parameter(graph, target), min: target.min, max: target.max}));
        if (targets.some(target => !target.target)) { graph.diagnostics.push({kind: 'macro', id: record.id, reason: 'Macro parameter is unresolved.'}); continue; }
        const macro = new ParamMacro(targets as {target: ParamHandle; min: number; max: number}[], {value: record.value});
        graph.macros.set(record.id, macro);
        graph.leases.push(createConnectionLease(macro.subscribe(() => this.#observe(graph))));
      }
      await this.#command(session.setRate(project.session.rate), signal);
      if (project.session.loop) await this.#command(session.setLoop(project.session.loop), signal);
      await this.#command(session.seek(project.session.positionSeconds), signal);
      this.#attachAutomation(graph);
      assertSignal(signal);
      graph.leases.push(createConnectionLease(session.subscribe(() => this.#observe(graph))));
      // Bindings and mappings (DEC-100) are applied to this graph's own parameters; a binding from a parameter sets its target now.
      // A mapping also reaches the value a control module holds itself, which is no parameter: `#value`.
      graph.controls = new ControlMappings({
        resolve: target => target.param === CONTROL_VALUE ? controlValueParameter(graph.instances.get(target.moduleId)?.module) : this.#parameter(graph, target),
      }, project.mappings ?? []);
      graph.bindings = new ParameterBindings({
        parameter: target => this.#parameter(graph, target),
        output: endpoint => {
          const module = graph.instances.get(endpoint.moduleId)?.module;
          return module ? getModulePort(module, endpoint.port, 'message', 'output') as MessageOutputPort | undefined : undefined;
        },
        onError: error => this.#report(error),
      }, project.bindings ?? []);
      graph.boundBindings = JSON.stringify(project.bindings ?? []);
      graph.boundMappings = JSON.stringify(project.mappings ?? []);
      return graph;
    } catch (error) { this.#disposeGraph(graph); throw error; }
  }

  /**
   * Create, register and prepare one module in `scope`, with its saved
   * parameters. An absent scope, a missing plugin or an unavailable module
   * leaves the record unresolved, with a diagnostic. A failure after the
   * instance exists leaves it in the graph for the caller to dispose.
   */
  async #createModule(graph: Graph, moduleRecord: ProjectModuleRecord, scope: ModuleContext | undefined, signal: AbortSignal,
    assets: ReadonlyMap<string, ProjectAssetReference>, diagnostics: ProjectDiagnostic[]): Promise<void> {
    assertSignal(signal);
    const factory = this.#options.plugins.get(moduleRecord.plugin.id, moduleRecord.plugin.version);
    if (!scope || !factory) {
      diagnostics.push({kind: 'module', id: moduleRecord.id, reason: !scope ? 'Module context is unresolved.' : `Missing plugin ${moduleRecord.plugin.id}@${moduleRecord.plugin.version}.`});
      return;
    }
    const asset = (role: string) => { const id = moduleRecord.assets?.[role]; return id === undefined ? undefined : assets.get(id); };
    let instance: ProjectModuleInstance;
    try {
      instance = await abortable(factory.create({record: moduleRecord, context: scope, signal, asset,
        resolveAsset: async (role) => {
          assertSignal(signal);
          const reference = asset(role);
          if (!reference) throw new Error(`Missing asset role ${role} for ${moduleRecord.id}.`);
          if (!this.#options.resolveAsset) throw new Error('No project asset resolver was supplied.');
          return abortable(Promise.resolve(this.#options.resolveAsset(reference, signal)), signal);
        },
      }), signal, value => { if (!this.#ownedInstances.has(value)) this.#disposeInstance(value); });
    } catch (error) {
      // An unavailable module stays a retained, unresolved record, like a missing plugin.
      if (signal.aborted || !isProjectModuleUnavailable(error)) throw error;
      diagnostics.push({kind: 'module', id: moduleRecord.id, reason: error.message});
      return;
    }
    if (this.#ownedInstances.has(instance)) throw new Error('Project factories must return fresh owned instances.');
    this.#ownedInstances.add(instance);
    graph.instances.set(moduleRecord.id, instance);
    const own: ConnectionLease[] = [];
    graph.moduleLeases.set(moduleRecord.id, own);
    const keep = (lease: ConnectionLease): void => { own.push(lease); graph.leases.push(lease); };
    if (instance.module.id !== moduleRecord.id || typeof instance.dispose !== 'function') throw new Error('Plugin instance must preserve its stable module ID and provide disposal.');
    graph.handles.set(moduleRecord.id, createModuleHandle(instance.module));
    const registered = scope.registry.get(moduleRecord.id);
    if (registered && registered !== instance.module) throw new Error(`Different module is already registered: ${moduleRecord.id}.`);
    if (!registered) keep(scope.registry.register(instance.module));
    await abortable(instance.module.prepare?.(), signal);
    for (const [id, value] of Object.entries(moduleRecord.params ?? {})) {
      const parameter = instance.module.params?.get(id);
      if (!parameter) throw new Error(`Unknown saved parameter ${moduleRecord.id}.${id}.`);
      // Opening a project fires no trigger (DEC-100) and takes up no running state: an earlier version wrote `playing`.
      if (parameter.descriptor.type === 'trigger' || parameter.descriptor.saved === false) continue;
      checkSavedValue(parameter, value);
      // The tempo is the project's own (DEC-143): a saved dial of it that says another one does not set it back.
      this.#writingSaved = true;
      try { parameter.setBaseValue(value); } finally { this.#writingSaved = false; }
      assertSignal(signal);
    }
    for (const parameter of instance.module.params ?? []) {
      let baseRevision = parameter.snapshot.baseRevision;
      keep(createConnectionLease(parameter.subscribe(snapshot => {
        const baseChanged = snapshot.baseRevision !== baseRevision;
        baseRevision = snapshot.baseRevision;
        this.#observe(graph, baseChanged || snapshot.disposed || this.#uncapturedParameterState(graph, moduleRecord.id, parameter.descriptor.id, snapshot.baseValue));
      })));
    }
    // A module that says it changed may have published a parameter a binding was waiting for.
    if (instance.module.subscribe) keep(createConnectionLease(instance.module.subscribe(() => { graph.bindings?.refresh(); this.#observe(graph); })));
  }

  /** Take one module out of a graph: the leases its creation took, then the instance. */
  #discardModule(graph: Graph, id: string): void {
    const own = graph.moduleLeases.get(id) ?? [];
    graph.moduleLeases.delete(id);
    for (const lease of [...own].reverse()) this.#retire(lease);
    if (own.length) {
      const gone = new Set(own);
      graph.leases.splice(0, graph.leases.length, ...graph.leases.filter(lease => !gone.has(lease)));
    }
    const instance = graph.instances.get(id);
    graph.instances.delete(id);
    graph.handles.delete(id);
    if (instance) this.#disposeInstance(instance);
  }

  async #connect(graph: Graph, connection: ProjectConnectionRecord, diagnostics: ProjectDiagnostic[]): Promise<ConnectionLease | undefined> {
    assertSignal(graph.controller.signal);
    const from = graph.instances.get(connection.from.moduleId), to = graph.instances.get(connection.to.moduleId);
    if (connection.kind === 'audio') {
      const source = from?.module.getPort?.(connection.from.port), target = to?.getInput?.(connection.to.port);
      if (source && target) return source[connection.mode ?? 'replace'](target);
      diagnostics.push({kind: 'connection', id: connection.id, reason: 'Audio source or destination is unresolved.'});
      if (source && (connection.mode ?? 'replace') === 'replace') {
        const silence = source.context.createGain();
        let replacement: ConnectionLease;
        try { replacement = source.replace(silence); }
        catch (error) { this.#cleanup(() => silence.disconnect()); throw error; }
        return createConnectionLease(() => { try { replacement.release(); } finally { silence.disconnect(); } });
      }
      return undefined;
    }
    if (connection.kind === 'note' && from && to) {
      // Note edges are native Kernel ports (DEC-068); a released lease cancels
      // only the occurrences it delivered.
      const source = getModulePort(from.module, connection.from.port, 'note', 'output') as NoteOutputPort | undefined;
      const target = getModulePort(to.module, connection.to.port, 'note', 'input') as NoteInputPort | undefined;
      if (source && target) return tapped(source.subscribe(this.#tap(connection, 'note')), () => target.connect(source));
    }
    if (connection.kind === 'message' && from && to) {
      // Message edges are native Kernel ports (DEC-075). A `param:<id>` target
      // sets that parameter's base value from each message's first number.
      const source = getModulePort(from.module, connection.from.port, 'message', 'output') as MessageOutputPort | undefined;
      if (source && connection.to.port.startsWith('param:')) {
        const handle = this.#parameter(graph, {moduleId: connection.to.moduleId, param: connection.to.port.slice('param:'.length)});
        if (handle) return connectMessageToParameter(source, handle, graph.gate.context);
      }
      const target = getModulePort(to.module, connection.to.port, 'message', 'input') as MessageInputPort | undefined;
      // The tap subscribes just before the cord, so it reports each delivery
      // first and in order, even among several cords from one outlet.
      if (source && target) return tapped(source.subscribe(this.#tap(connection, 'message')), () => target.connect(source));
    }
    // A source cord carries the module its outlet names, and a box that accepts sources follows it itself (DEC-089).
    let source = from;
    if (connection.kind === 'source' && from && to) {
      const carried = from.sourceOutput?.(connection.from.port) ?? from.module;
      if (carried !== from.module) source = {...from, module: carried};
      const accepted = to.connectSource?.(connection.to.port, carried);
      if (accepted) return accepted;
    }
    if (source && to && this.#options.connect) {
      const lease = await abortable(this.#options.connect({connection, from: source, to, context: graph.context, signal: graph.controller.signal}), graph.controller.signal, value => this.#retire(value));
      if (lease !== undefined) {
        if (!lease || lease.active !== true || typeof lease.release !== 'function') {
          this.#retire(lease);
          throw new Error('A project connector must return an active connection lease.');
        }
        return lease;
      }
    }
    diagnostics.push({kind: 'connection', id: connection.id, reason: 'Signal endpoints or a matching connector are unavailable.'});
    return undefined;
  }
  #connectModulation(graph: Graph, record: ProjectModulationRecord, diagnostics: ProjectDiagnostic[]): ParamMapping | undefined {
    const source = graph.instances.get(record.source.moduleId)?.getControl?.(record.source.port);
    const target = this.#parameter(graph, record.target);
    if (!source || !target) { diagnostics.push({kind: 'modulation', id: record.id, reason: 'Control source or parameter is unresolved.'}); return undefined; }
    // Named for its record, so a control beside the parameter can find this one among its modulations (DEC-104).
    return target.connectModulation(source, {depth: record.depth, polarity: record.polarity, id: record.id, source: record.source.moduleId});
  }
  /** Connect a modulation a project holds. One the parameter refuses is unresolved, as its automation would be, and the rest of the project plays. */
  #openModulation(graph: Graph, record: ProjectModulationRecord, diagnostics: ProjectDiagnostic[]): ParamMapping | undefined {
    try { return this.#connectModulation(graph, record, diagnostics); }
    catch (error) {
      diagnostics.push({kind: 'modulation', id: record.id, reason: `Modulation cannot be connected: ${error instanceof Error ? error.message : String(error)}`});
      return undefined;
    }
  }
  #validateAudioTopology(graph: Graph, project: ModuleProject): void {
    const routes = new Map<string, Set<string>>();
    const replaced = new Set(project.connections.filter(connection => connection.kind === 'audio' && (connection.mode ?? 'replace') === 'replace').map(connection => JSON.stringify(connection.from)));
    const add = (from: string, to: string) => { const targets = routes.get(from) ?? new Set<string>(); targets.add(to); routes.set(from, targets); };
    for (const record of project.modules) {
      const owner = graph.defaultOwners.get(record.contextId), instance = graph.instances.get(record.id);
      if (!owner || !instance) continue;
      for (const descriptor of instance.ports ?? []) {
        if (descriptor.kind !== 'audio' || descriptor.direction !== 'output') continue;
        if (replaced.has(JSON.stringify({moduleId: record.id, port: descriptor.id}))) continue;
        if (instance.module.getPort?.(descriptor.id)?.defaultDestination) add(record.id, owner);
      }
    }
    for (const connection of project.connections) {
      if (connection.kind !== 'audio') continue;
      if (graph.instances.get(connection.from.moduleId)?.module.getPort?.(connection.from.port)
        && graph.instances.get(connection.to.moduleId)?.getInput?.(connection.to.port)) add(connection.from.moduleId, connection.to.moduleId);
    }
    const degrees = new Map<string, number>();
    for (const [source, targets] of routes) {
      if (!degrees.has(source)) degrees.set(source, 0);
      for (const target of targets) degrees.set(target, (degrees.get(target) ?? 0) + 1);
    }
    const ready = [...degrees.keys()].filter(id => degrees.get(id) === 0);
    for (let index = 0; index < ready.length; index++) for (const target of routes.get(ready[index]!) ?? []) {
      const remaining = degrees.get(target)! - 1;
      degrees.set(target, remaining);
      if (remaining === 0) ready.push(target);
    }
    if (ready.length !== degrees.size) throw new Error('Project routes would create feedback through a nested default bus.');
  }
  #parameter(graph: Graph, target: {moduleId: string; param: string}): ParamHandle | undefined { return graph.instances.get(target.moduleId)?.module.params?.get(target.param); }
  /** Each enabled automation record of `graph`, attached to its parameter on the Session. */
  #attachAutomation(graph: Graph): void {
    const audio = this.#options.audio.prepare();
    for (const record of graph.project.automation) {
      if (record.enabled === false) continue;
      const target = this.#parameter(graph, record.target);
      if (!target) { graph.diagnostics.push({kind: 'automation', id: record.id, reason: 'Automation parameter is unresolved.'}); continue; }
      // A record that cannot follow its parameter is reported and the rest still follow theirs.
      try {
        if (record.initialValue !== undefined) checkSavedValue(target, record.initialValue);
        for (const point of record.points) checkSavedValue(target, point.value);
        const lease = attachSessionAutomation(graph.session.scheduling, audio, target, record.points, {loop: record.loop, initialValue: record.initialValue,
          onRelease: () => this.#observe(graph), onError: error => {
          graph.diagnostics.push({kind: 'automation', id: record.id, reason: `Automation stopped: ${String(error)}`});
          this.#observe(graph);
        }});
        graph.automationLeases.set(record.id, lease);
      } catch (error) { graph.diagnostics.push({kind: 'automation', id: record.id, reason: `Automation cannot follow: ${error instanceof Error ? error.message : String(error)}`}); }
    }
  }
  /** The parameters of `graph`'s modules that automation can follow, in the project's order. */
  #automatable(graph: Graph): readonly AutomatableParameter[] {
    const found: AutomatableParameter[] = [];
    for (const record of graph.project.modules) {
      const params = graph.instances.get(record.id)?.module.params;
      if (!params) continue;
      for (const handle of params) {
        // Only a parameter scheduled on the audio clock follows the Session's automation.
        const {id, label, range, displayRange, updateTiming, modulation} = handle.descriptor;
        if (updateTiming !== 'scheduled' || !modulation || modulation === 'none') continue;
        found.push(Object.freeze({moduleId: record.id, param: id, label: `${record.label ?? record.id} ${label ?? id}`, min: range.min, max: range.max,
          ...(displayRange && {displayRange}), baseValue: handle.snapshot.baseValue}));
      }
    }
    return Object.freeze(found);
  }
  async #command(command: Promise<TransportCommit>, signal: AbortSignal): Promise<void> {
    const result = await abortable(command, signal);
    if (result.status !== 'committed') throw new Error('Project Session preparation was superseded.');
  }
  #activate(candidate: Graph, pending: Pending, prepared: ProjectRuntimeSnapshot): ProjectRuntimeSnapshot {
    this.#assertPending(pending);
    const previous = this.#graph;
    const time = candidate.gate.context.currentTime;
    let committed!: ProjectRuntimeSnapshot;
    this.#committing = true;
    try {
      candidate.gate.gain.setValueAtTime(1, time);
      this.#assertPending(pending);
      previous?.gate.gain.setValueAtTime(0, time);
      this.#assertPending(pending);
      committed = Object.freeze({...prepared, revision: this.#revision + 1, restoring: false, disposed: false});
      this.#graph = candidate;
      this.#pending = undefined;
      this.#revision = committed.revision;
    } catch (error) {
      try { candidate.gate.gain.setValueAtTime(0, time); } catch (cleanup) { this.#report(cleanup); }
      try { previous?.gate.gain.setValueAtTime(1, time); } catch (cleanup) { this.#report(cleanup); }
      throw error;
    } finally { this.#committing = false; }
    if (previous) this.#disposeGraph(previous);
    for (const probe of this.#signalProbes) this.#wireProbe(probe);
    // Only a committed graph acts: timers start and loadbangs fire after the
    // previous graph has stopped, in creation order.
    for (const instance of candidate.instances.values()) {
      if (instance.activate) this.#cleanup(() => instance.activate!());
    }
    this.#notify(committed.revision, committed);
    return committed;
  }
  #disposeGraph(graph: Graph): void {
    if (graph.disposed) return;
    graph.disposed = true;
    this.#cleanup(() => { graph.gate.gain.value = 0; });
    this.#cleanup(() => graph.controller.abort());
    this.#cleanup(() => graph.session.dispose());
    this.#cleanup(() => graph.bindings?.dispose());
    for (const lease of [...graph.connectionLeases.values()].reverse()) this.#retire(lease);
    for (const lease of graph.modulationLeases.values()) this.#retire(lease);
    for (const lease of graph.automationLeases.values()) this.#retire(lease);
    for (const lease of graph.leases.reverse()) this.#retire(lease);
    for (const macro of graph.macros.values()) this.#cleanup(() => macro.dispose());
    for (const instance of [...graph.instances.values()].reverse()) this.#disposeInstance(instance);
    for (const context of [...graph.contexts.values()].reverse()) this.#cleanup(() => context.registry.dispose());
    this.#cleanup(() => graph.gate.disconnect());
  }
  #disposeInstance(instance: ProjectModuleInstance): void { this.#cleanup(() => instance?.dispose?.()); }
  #retire(lease?: ConnectionLease): void { this.#cleanup(() => lease?.release()); }
  #cleanup(callback: () => void): void { try { callback(); } catch (error) { this.#report(error); } }
  #report(error: unknown): void {
    try {
      const result: unknown = this.#options.onCleanupError?.(error);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') void Promise.resolve(result).catch(() => {});
    } catch { /* Diagnostics do not own resources. */ }
  }
  #assertActive(): void { if (this.#disposed) throw new Error('ModuleProjectRuntime is disposed.'); }
  #requireGraph(): Graph { this.#assertActive(); if (!this.#graph) throw new Error('No module project is active.'); return this.#graph; }
  #requireEditable(): Graph {
    const graph = this.#requireGraph();
    if (this.#pending || this.#editing || this.#committing) throw new Error('Project edits cannot overlap restore or another edit.');
    return graph;
  }
  #assertPending(pending: Pending): void {
    if (this.#disposed || this.#pending !== pending || pending.generation !== this.#generation) throw aborted();
    assertSignal(pending.controller.signal);
  }
  #uncapturedParameterState(graph: Graph, moduleId: string, parameterId: string, baseValue: number): boolean {
    const captured = this.#preparedEdit;
    if (!captured || captured.graph !== graph) return true;
    // Immediate automation can change the modeled base without a manual base
    // write, so its value also needs comparison with the saved capture.
    return captured.project.modules.find(record => record.id === moduleId)?.params?.[parameterId] !== baseValue || captured.project.modulations.some(record => {
      const mapping = graph.modulationLeases.get(record.id);
      return mapping !== undefined && mapping.depth !== record.depth;
    }) || captured.project.automation.some(record => {
      const automation = graph.automationLeases.get(record.id);
      return automation !== undefined && automation.active !== (record.enabled !== false);
    });
  }
  #observe(graph: Graph, affectsSavedState = true): void {
    if (this.#graph !== graph || graph.disposed) return;
    // The prepared project already captures this edit's CV metadata changes;
    // actual base writes still need delivery if they occur after that capture.
    if (this.#editing) { if (affectsSavedState) this.#editObserved = true; }
    else this.#changed();
  }
  #changed(): void {
    this.#notify(++this.#revision);
  }
  #notify(revision: number, snapshot?: ProjectRuntimeSnapshot): void {
    for (const listener of [...this.#listeners]) {
      if (revision !== this.#revision) break;
      if (this.#listeners.has(listener)) this.#call(listener, snapshot);
    }
  }
  #call(listener: (snapshot: ProjectRuntimeSnapshot) => void, snapshot?: ProjectRuntimeSnapshot): void {
    try {
      const result: unknown = listener(snapshot ?? this.snapshot());
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') void Promise.resolve(result).catch(error => this.#report(error));
    } catch (error) { this.#report(error); }
  }
}

/**
 * Preload a runtime's Session as members join it, and the Session that
 * replaces it after a rebuild (DEC-069, DEC-094). A failure `transient` names
 * is asked again 100 ms later, twenty times at most, before it is reported.
 * It creates no AudioContext of its own and resumes none. The runtime does
 * this itself when it is given `preload`; a host whose runtime was not calls
 * it. Returns the release function.
 */
export function keepProjectSessionPreloaded(runtime: ModuleProjectRuntime, options: ProjectPreloadOptions = {}): () => void {
  const onError = options.onError ?? (() => {});
  let released = false, scheduled = false;
  let session = runtime.session;
  let unwatch: (() => void) | undefined;
  let waits = 0;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const failed = (error: unknown, current: unknown): void => {
    if (released || runtime.session !== current) return;
    if (!options.transient?.(error) || waits >= 20) { onError(error); return; }
    waits += 1;
    waiting = setTimeout(() => { waiting = undefined; schedule(); }, 100);
  };
  const run = (): void => {
    scheduled = false;
    const current = runtime.session;
    if (released || !current) return;
    let pending: Promise<void>;
    try { pending = current.preload(); } catch (error) { failed(error, current); return; }
    void pending.then(() => { waits = 0; }, error => failed(error, current));
  };
  const schedule = (): void => { if (!scheduled && !released) { scheduled = true; queueMicrotask(run); } };
  const watch = (): void => {
    unwatch?.();
    session = runtime.session;
    unwatch = session?.subscribe(event => { if (event.type === 'participants') schedule(); });
    if (session) schedule();
  };
  watch();
  // A rebuild replaces the Session; follow the new one.
  const stop = runtime.subscribe(() => { if (runtime.session !== session) watch(); });
  return () => {
    released = true;
    if (waiting !== undefined) clearTimeout(waiting);
    stop();
    unwatch?.();
    unwatch = undefined;
  };
}
