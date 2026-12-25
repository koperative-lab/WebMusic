import type {NoteInputPort, NoteOutputPort} from './note-port';
import {atAudioTime, connectMessageToParameter, currentMessageDepth, type MessageInputPort, type MessageOutputPort} from './message';
import type {ProbeEvent, SignalProbe} from './observe';
import {attachSessionAutomation, SessionTransport, type SessionAutomationLease} from '../session';
import type {TransportCommit} from '../sync';
import {changeAudioEdges} from './audio-edges';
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
import {arrangeListeners, noteListeners, ownListeners} from './delivery-order';
import {giveSaved, isGivenSaved} from './opening';
import {chosenProject, creationOrder, defaultsOf, mergeProject, only, own, remade, same, stableText, withoutModule, type CarriedKeys, type ProjectMerge, type ProjectModuleState} from './project-merge';
import {joinModuleProject, parseModuleProject} from './project-schema';
import {scopePlaces, stageScope, type StagedScope} from './staged-scope';
import type {
  ProjectSessionState, ModuleProject, ProjectAssetReference, ProjectJson, ProjectJsonObject, ProjectConnectionRecord, ProjectContextRecord, ProjectDiagnostic, ProjectEndpoint, ProjectModuleRecord,
  ProjectLayout, ProjectModuleInstance, ProjectModulationRecord, ProjectPreloadOptions, ProjectRestoreOptions,
  ProjectRestoreResult, ProjectUpdateOptions, ProjectUpdateResult, ProjectRuntimeOptions, ProjectRuntimeResources, ProjectRuntimeSnapshot,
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
  /** The modules that run, in the order they are made. */
  instances: Map<string, ProjectModuleInstance>;
  handles: Map<string, ModuleHandle>;
  readonly macros: Map<string, ParamMacro>;
  readonly leases: ConnectionLease[];
  /** The leases each module's creation took, so one module can leave without the rest (DEC-094). */
  moduleLeases: Map<string, readonly ConnectionLease[]>;
  connectionLeases: Map<string, ConnectionLease>;
  modulationLeases: Map<string, ParamMapping>;
  automationLeases: Map<string, SessionAutomationLease>;
  diagnostics: ProjectDiagnostic[];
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
  looks: Map<string, Look>;
  /** What each module said by itself when it was made, under the names its record left out: a value it says otherwise since was chosen (DEC-186). */
  readonly defaults: Map<string, ProjectModuleState>;
}
/** A graph as an edit will leave it, with the modules that leave, and which of its cords, modulations and lanes are the ones that run. */
interface NextGraph extends Graph {
  readonly removed: readonly string[];
  readonly stays: {readonly connections: ReadonlySet<string>; readonly modulations: ReadonlySet<string>; readonly automation: ReadonlySet<string>};
}
/** A module that was made. It is its maker's until a graph takes it. */
interface MadeModule {
  /** Its record, with the parameters it was given. */
  readonly record: ProjectModuleRecord;
  /** Absent, with the handle, when the record is unresolved. */
  readonly instance?: ProjectModuleInstance;
  readonly handle?: ModuleHandle;
  /** Why it is unresolved. */
  readonly reason?: string;
  /** What its plugin said when it would not make it. */
  readonly refused?: unknown;
  readonly leases: readonly ConnectionLease[];
}
/** A module made beside the graph that runs, in a place of its own. */
interface StagedModule extends MadeModule {
  readonly place?: StagedScope;
  /** What it was asked to be: the project may change what the module keeps of it before it takes its place. */
  readonly asked: ProjectModuleRecord;
  /** Why it has none of what was changed in the one before. */
  readonly gaveUp?: Error;
}
/** What came of a cord: its lease, and the reason when it is unresolved. */
interface MadeCord { readonly lease?: ConnectionLease; readonly reason?: string }
/** A cord two ports make by themselves, without waiting for anything. */
interface PortCord {
  connect(): MadeCord;
  /** The output whose main route it takes. */
  readonly claims?: AudioOutputPort;
  /** The message or note ports it joins. */
  readonly source?: object;
  readonly target?: {readonly multiplicity: string};
}
/** An edit that makes what is new beside the graph that runs, until the graph takes it in, all at once. */
interface Stage {
  readonly controller: AbortController;
  readonly modules: Map<string, StagedModule>;
  /** The cords only a module or the host can make, with the ends they were made between. */
  readonly cords: Map<string, MadeCord & {readonly record: ProjectConnectionRecord; readonly from?: ProjectModuleInstance; readonly to?: ProjectModuleInstance}>;
}
/** How often an edit makes a module again because the project changed what the module carries while it loaded. */
const STAGE_ROUNDS = 4;
/** The keys of a module's config that its host changed without a rebuild, with undefined for one it took out. */
type Look = Readonly<Record<string, ProjectJson | undefined>>;
/** Whether one module serves for both records: its parameters are given to it once it is made, and its label and its `look` are the host's. */
function madeAlike(first: ProjectModuleRecord, second: ProjectModuleRecord, look: Look = {}): boolean {
  const shown = new Set(Object.keys(look)), making = ({params: _params, label: _label, config, ...record}: ProjectModuleRecord) => ({...record, config: only(config, key => !shown.has(key))});
  return same(making(first), making(second));
}
/** `config` with each key of `look` written, or taken out for undefined. */
function withLook(config: ProjectJsonObject, look: Look | undefined): ProjectJsonObject {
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

const unresolvedCord = (id: string, cord?: MadeCord): ProjectDiagnostic[] => cord?.reason === undefined ? [] : [{kind: 'connection', id, reason: cord.reason}];
/** The audio outputs a module shows. */
function audioOutputs({module, ports}: ProjectModuleInstance): Set<AudioOutputPort> {
  const outputs = new Set<AudioOutputPort>();
  for (const {id, kind, direction} of ports ?? []) { const port = kind === 'audio' && direction === 'output' ? module.getPort?.(id) : undefined; if (port) outputs.add(port); }
  for (const port of module.ports?.() ?? []) if (port.family === 'audio' && port.direction === 'output') outputs.add(port as AudioOutputPort);
  return outputs;
}

function abortError(message: string): Error { const error = new Error(message); error.name = 'AbortError'; return error; }
const overlap = () => new Error('Project edits cannot overlap restore or another edit.');
const aborted = () => abortError('Project restoration was cancelled.');
const superseded = () => abortError('The project edit was superseded: another project was opened, or the runtime was disposed.');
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
  #stage?: Stage;
  /** The last whole document the host gave or took: an edit is made from it when the host names no other. */
  #document?: ModuleProject;
  #generation = 0;
  #revision = 0;
  #disposed = false;
  #editing = false;
  #editObserved = false;
  #preparedEdit?: {graph: Graph; project: ModuleProject};
  #committing = false;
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

  /**
   * The active project with its modules' current parameters, configs, macros,
   * modulation depths and Session position: the document to save, or to edit
   * and give to {@link update}, which takes it as the one the edit was made
   * from. To look at the project, read `snapshot().project`. Throws before the
   * first commit.
   */
  exportProject(): ModuleProject {
    return this.#document = this.#exportGraph(this.#requireGraph());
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
      automation: this.#followed(graph, graph.project.automation),
      session: {positionSeconds: graph.session.clock.positionAt(transport.referenceTime), rate: transport.rate, loop: transport.loop,
        ...(graph.project.session.tempo ? {tempo: graph.project.session.tempo} : {})},
    });
  }

  /** The project that runs, with what somebody chose of its modules: what each has by itself is left out. */
  #chosen(graph: Graph): ModuleProject { return chosenProject(this.#exportGraph(graph), graph.defaults); }

  /** `records` as they are followed now: a lane a hand took over is off, and one that runs says where it started. */
  #followed(graph: Graph, records: readonly ProjectAutomationRecord[]): readonly ProjectAutomationRecord[] {
    return Object.freeze(records.map(record => {
      const lease = graph.automationLeases.get(record.id);
      return lease ? Object.freeze({...record, enabled: lease.active, initialValue: lease.initialValue}) : record;
    }));
  }

  /** Build/prepare a private candidate. A failed factory, asset, parameter or route leaves the active graph intact. */
  async restore(input: unknown, options: ProjectRestoreOptions = {}): Promise<ProjectRestoreResult> {
    this.#assertActive();
    const document = parseModuleProject(input);
    return this.#open(document, options, document);
  }
  /** Open `project`. A `document` the host gave for it is the last it gave once that is the active one. */
  async #open(project: ModuleProject, options: ProjectRestoreOptions, document?: ModuleProject): Promise<ProjectRestoreResult> {
    if (this.#committing) throw new Error('Project restoration cannot re-enter activation.');
    if (options.signal?.aborted) return {status: 'cancelled', snapshot: this.snapshot()};
    const previousPending = this.#pending;
    const pending = {controller: new AbortController(), generation: ++this.#generation};
    this.#pending = pending;
    previousPending?.controller.abort();
    this.#supersede();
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
      for (const [id, says] of defaultsOf(project, prepared.project!)) candidate.defaults.set(id, says);
      this.#assertPending(pending);
      const snapshot = this.#activate(candidate, pending, prepared, document);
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
    return this.#open(this.#chosen(this.#requireGraph()), options);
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
    const graph = this.#requireWritable();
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
    const graph = this.#requireWritable();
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
    const graph = this.#requireWritable();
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
    this.#setTempo(this.#requireWritable(), tempo);
  }
  /** Change the tempo, as the host or a module asks for it. */
  #setTempo(graph: Graph, tempo: Parameters<ModuleProjectRuntime['updateTempo']>[0]): void {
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
    const graph = this.#requireWritable();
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
    this.#automate(this.#requireWritable(), automation);
  }
  /** Replace the automation, as the host or a module that draws it asks for it. */
  #automate(graph: Graph, automation: readonly ProjectAutomationRecord[]): void {
    const project = parseModuleProject({...graph.project, automation});
    for (const lease of graph.automationLeases.values()) this.#retire(lease);
    graph.automationLeases.clear();
    graph.diagnostics = graph.diagnostics.filter(item => item.kind !== 'automation');
    graph.project = project;
    this.#attachAutomation(graph, project.automation);
    this.#changed();
    this.#tellAutomation();
  }
  #tellAutomation(): void {
    for (const listener of [...this.#automationListeners]) { try { listener(); } catch { /* A listener cannot undo an update. */ } }
  }
  /**
   * Replace the parameter bindings (DEC-100); bindings are data and rebuild
   * nothing. A new or changed binding from a parameter sets its target at
   * once; one that is in the list as it was goes on from where it is.
   */
  updateBindings(bindings: readonly ProjectBindingRecord[]): void {
    const graph = this.#requireWritable();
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
  /** Hand the graph's bindings and mappings the project's lists when they changed, and look for their endpoints again. `settled` parameters have the value they are to have. */
  #syncBindings(graph: Graph, settled?: ReadonlySet<ParamHandle>): void {
    if (graph.disposed || !graph.bindings || !graph.controls) return;
    const mappings = JSON.stringify(graph.project.mappings ?? []), bindings = JSON.stringify(graph.project.bindings ?? []);
    if (mappings !== graph.boundMappings) { graph.boundMappings = mappings; graph.controls.set(graph.project.mappings ?? []); }
    if (bindings !== graph.boundBindings) { graph.boundBindings = bindings; graph.bindings.set(graph.project.bindings ?? [], settled); }
    else graph.bindings.refresh(settled);
  }
  /** Change module labels and the layout without rebuilding anything. */
  updatePresentation(options: {modules?: readonly {id: string; label?: string}[]; layout?: ProjectLayout}): void {
    const graph = this.#requireWritable();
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
    const graph = this.#requireEditable(), stage = this.#beginStage();
    let cord: MadeCord | undefined, committed: ProjectRuntimeSnapshot | undefined;
    try {
      const {connections} = parseModuleProject({...graph.project, connections: [...graph.project.connections, connection]});
      const record = connections[connections.length - 1]!;
      this.#validateAudioTopology(graph, {...graph.project, connections});
      this.#assertStage(graph, stage);
      cord = this.#cordOf(graph, record)?.connect() ?? await this.#askCord(graph, record, stage.controller.signal);
      this.#assertStage(graph, stage);
      this.#editing = true;
      // What runs may have changed the project while a connector was asked: the cord joins it as it is now.
      const next = parseModuleProject({...graph.project, connections: [...graph.project.connections, record]});
      const diagnostics = [...graph.diagnostics, ...unresolvedCord(record.id, cord)];
      const prepared = this.#prepareEdit(graph, next, diagnostics);
      this.#assertStage(graph, stage);
      if (cord.lease) graph.connectionLeases.set(record.id, cord.lease);
      committed = this.#commitEdit(graph, next, diagnostics, prepared);
      this.#stage = undefined;
      this.#arrange(graph);
      return committed;
    } catch (error) { this.#retire(cord?.lease); throw stage.controller.signal.aborted ? superseded() : error; }
    finally { if (this.#stage === stage) this.#stage = undefined; this.#finishEdit(committed); }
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
  async connectModulation(record: ProjectModulationRecord): Promise<ProjectRuntimeSnapshot> {
    return this.#connectModulationNow(this.#requireEditable(), record);
  }
  /** The whole of `connectModulation`, which waits for nothing: a module that asks for a modulation is given it at once (DEC-106). */
  #connectModulationNow(graph: Graph, record: ProjectModulationRecord): ProjectRuntimeSnapshot {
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
    this.#assertSettled();
    const used = new Set([...graph.project.connections, ...graph.project.modulations].map(item => item.id));
    let count = 1;
    while (used.has(`m${count}`)) count += 1;
    const id = `m${count}`;
    this.#connectModulationNow(graph, {id, source: {moduleId: route.source.moduleId, port: route.source.port}, target: {moduleId: route.target.moduleId, param: route.target.param},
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
   * The module loads beside the graph, as those of {@link update} do, and a
   * failure leaves the graph as it was.
   */
  async addModule(record: ProjectModuleRecord, options: {readonly assets?: readonly ProjectAssetReference[]; readonly layout?: ProjectLayout} = {}): Promise<ProjectRuntimeSnapshot> {
    const graph = this.#requireEditable(), now = this.#chosen(graph);
    const next = parseModuleProject({...now, modules: [...now.modules, record],
      ...(options.assets ? {assets: [...now.assets, ...options.assets]} : {}), ...(options.layout ? {layout: options.layout} : {})});
    return (await this.#transact(graph, now, now, next, false))!.snapshot;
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
      const next = parseModuleProject({...withoutModule(current, id), ...(options.layout ? {layout: options.layout} : {})});
      const gone = (items: readonly {readonly id: string}[], kept: readonly {readonly id: string}[]) => { const left = new Set(items.map(item => item.id)); for (const item of kept) left.delete(item.id); return left; };
      const connections = gone(current.connections, next.connections), modulations = gone(current.modulations, next.modulations), automation = gone(current.automation, next.automation);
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
      const ends = this.#audioEnds(graph);
      for (const lease of retired.reverse()) this.#retire(lease);
      for (const probe of this.#signalProbes) {
        if (probe.endpoint.moduleId !== id || !probe.lease) continue;
        this.#retire(probe.lease);
        probe.lease = undefined;
      }
      this.#discardModule(graph, id);
      this.#cleanup(() => this.#rejoin(graph, ends));
      return committed = Object.freeze({...committed, unresolved: Object.freeze([...graph.diagnostics])});
    } finally { this.#finishEdit(committed); }
  }

  /**
   * Make an edited project the active one by changing only what the edit
   * changed (DEC-186): modules whose options, parameters or assets differ
   * are made again, those that are new are added and those that are gone
   * leave, and the cords, modulations and automation that touch them are
   * connected again, in the document's order. Every other instance, its
   * state, its voices and the Session stay as they are.
   *
   * What `input` says otherwise than the document it was made `from` is the
   * edit's, and everything else stays as it runs: a step set by hand, a dial
   * turned. Without `from` that is the last whole document this runtime was
   * given, by {@link restore} or here, or gave, by {@link exportProject}; a
   * snapshot is none. A project of another `id` is taken as it is written.
   * A module made again that refuses what was changed in it starts as the
   * document says, and `onCleanupError` is told.
   *
   * It is one transaction. What is new is made and loaded beside the graph
   * that runs, unheard, and takes its place in one step once all of it is
   * ready. When anything fails, what was made is let go, the graph runs on
   * untouched, and the failure is thrown. Values may be changed meanwhile and
   * stay changed; another edit of the structure is refused, and `restore` and
   * `dispose` end this one with an `AbortError`.
   *
   * `undefined`, with nothing changed, where the edit reaches further — a
   * context, a macro, the Session's rate, loop or tempo, or a module that
   * owns a context or that a macro turns: `restore` the project then.
   */
  async update(input: unknown, options: ProjectUpdateOptions = {}): Promise<ProjectUpdateResult | undefined> {
    const graph = this.#requireEditable(), last = this.#document, next = parseModuleProject(input), now = this.#chosen(graph);
    const from = options.from !== undefined ? parseModuleProject(options.from) : last?.id === next.id ? last : now;
    // One the host takes while this one loads is a later one.
    return this.#transact(graph, from, now, next, true, () => { if (this.#document === last) this.#document = next; });
  }

  /**
   * Take the graph, which is at `now`, to what `next` changes of the document
   * `from`: make the new modules beside it, then let it take them in at once
   * and say it is `there`. Undefined for an edit only a restore can make;
   * `placed` says one that has a module where the graph has no context is such
   * an edit, and not a module that stays unresolved.
   */
  async #transact(graph: Graph, from: ModuleProject, now: ModuleProject, next: ModuleProject, placed: boolean, there?: () => void): Promise<ProjectUpdateResult | undefined> {
    const stage = this.#beginStage(), {signal} = stage.controller;
    const transient = (id: string, param: string) => graph.instances.get(id)?.module.params?.get(param)?.descriptor.saved === false;
    try {
      // What runs goes on changing while modules load, and the host may write values: each round starts from what is there
      // now, and the graph takes the edit in once a round had nothing to wait for.
      for (let round = 0; ; round++) {
        this.#assertStage(graph, stage);
        if (round) now = this.#chosen(graph);
        const merge = mergeProject(from, now, graph.defaults, next, transient);
        if (!merge) return undefined;
        const asked = new Map(creationOrder(merge.project).filter(({id}) => merge.made.has(id)).map(record => [record.id, record]));
        if (placed && [...asked.values()].some(record => !graph.contexts.has(record.contextId))) return undefined;
        for (const [id, made] of [...stage.modules]) {
          const record = asked.get(id);
          if (record && (madeAlike(made.asked, record, graph.looks.get(id)) || round >= STAGE_ROUNDS)) continue;
          stage.modules.delete(id);
          this.#letGo(made);
        }
        if ([...asked.keys()].some(id => !stage.modules.has(id))) {
          const project = joinModuleProject(merge.project), assets = new Map(project.assets.map(asset => [asset.id, asset])), authored = new Map(next.modules.map(record => [record.id, record]));
          for (const record of creationOrder(project)) {
            if (!asked.has(record.id) || stage.modules.has(record.id)) continue;
            stage.modules.set(record.id, await this.#stageModule(graph, record, authored.get(record.id) ?? record, merge.carried.get(record.id), assets, signal));
          }
          continue;
        }
        const view = this.#nextGraph(graph, stage, merge, now);
        const ends = ({from, to}: ProjectConnectionRecord) => ({from: view.instances.get(from.moduleId), to: view.instances.get(to.moduleId)});
        const asking = view.project.connections.filter(record => !view.stays.connections.has(record.id) && !this.#cordOf(view, record));
        const ready = stage.cords.size === asking.length && asking.every(record => {
          const cord = stage.cords.get(record.id), {from, to} = ends(record);
          return cord !== undefined && same(cord.record, record) && cord.from === from && cord.to === to;
        });
        if (ready) {
          const lost = [...stage.modules.values()].flatMap(({gaveUp}) => gaveUp ?? []), result = this.#takeIn(graph, stage, view, now, there);
          for (const error of lost) this.#report(error);
          return result;
        }
        // All of them again, so that an input that follows its newest cord ends with the document's last.
        for (const cord of [...stage.cords.values()].reverse()) this.#retire(cord.lease);
        stage.cords.clear();
        for (const record of asking) stage.cords.set(record.id, {...await this.#askCord(view, record, signal), record, ...ends(record)});
      }
    } catch (error) { throw signal.aborted ? superseded() : error; }
    finally {
      if (this.#stage === stage) this.#stage = undefined;
      for (const cord of [...stage.cords.values()].reverse()) this.#retire(cord.lease);
      for (const made of [...stage.modules.values()].reverse()) this.#letGo(made);
    }
  }

  /**
   * Make one module beside the graph. When it refuses what it keeps of the
   * project that runs, it is made as its author wrote it: a pattern set by
   * hand gives way to an edit that leaves no room for it, and the host is told
   * once that is so. For a file that cannot be read nothing is given up.
   */
  async #stageModule(graph: Graph, record: ProjectModuleRecord, authored: ProjectModuleRecord, carried: CarriedKeys | undefined,
    assets: ReadonlyMap<string, ProjectAssetReference>, signal: AbortSignal): Promise<StagedModule> {
    const scope = graph.contexts.get(record.contextId);
    let unread = false;
    const make = async (from: ProjectModuleRecord): Promise<StagedModule> => {
      const place = scope && stageScope(scope, record.id);
      return {...await this.#createModule(graph, from, scope, signal, assets, place, carried?.params, () => { unread = true; }), ...(place ? {place} : {}), asked: record};
    };
    if (!carried?.config.size || authored === record) return make(record);
    let kept: StagedModule | undefined, refused: unknown;
    try {
      kept = await make(record);
      if (unread || kept.refused === undefined) return kept;
      ({refused} = kept);
    } catch (error) { if (unread || signal.aborted) throw error; refused = error; }
    const made = await make({...record, config: authored.config});
    if (kept && !made.instance) return kept;
    const why = refused instanceof Error ? refused.message : String(refused);
    return {...made, gaveUp: Object.assign(new Error(`Module ${record.id} starts as the document says, without what was changed in it since: ${why}`), {cause: refused})};
  }

  /** The graph as the edit leaves it, with nothing connected yet that is not connected now. */
  #nextGraph(graph: Graph, stage: Stage, merge: ProjectMerge, now: ModuleProject): NextGraph {
    const {made, removed} = merge, gone = new Set(removed), touched = (id: string) => made.has(id) || gone.has(id);
    const looks: Graph['looks'] = new Map([...graph.looks].filter(([id]) => !touched(id)));
    const project = joinModuleProject({...merge.project, modules: merge.project.modules.map(record => {
      const fresh = stage.modules.get(record.id);
      if (!fresh?.instance) return record;
      // How its host has the box look may have changed while the module loaded: that is written over what the module says, as ever.
      const look: Look = Object.fromEntries(Object.keys(graph.looks.get(record.id) ?? {}).filter(key => !same(own(record.config, key), own(fresh.record.config, key))).map(key => [key, own(record.config, key)]));
      if (Object.keys(look).length) looks.set(record.id, look);
      // A parameter that moved while its module loaded is given to it now. One it was made with and the project no longer
      // holds has been set back meanwhile, to what the module had there by itself: it gets that, and no record says so.
      const back = only(graph.defaults.get(record.id)?.params, param => own(fresh.record.params, param) !== undefined && own(record.params, param) === undefined);
      const kept = new Set([...merge.carried.get(record.id)?.params ?? [], ...Object.keys(back)]);
      const params = this.#giveParameters({...record, params: {...back, ...record.params}}, fresh.instance.module, kept, fresh.record.params);
      return {...record, config: withLook(fresh.record.config, look), params: only(params, param => own(back, param) === undefined)};
    })});
    const instances: Graph['instances'] = new Map(), handles: Graph['handles'] = new Map(), moduleLeases: Graph['moduleLeases'] = new Map();
    for (const {id} of creationOrder(project)) {
      const {instance, handle, leases} = made.has(id) ? stage.modules.get(id)! : {instance: graph.instances.get(id), handle: graph.handles.get(id), leases: graph.moduleLeases.get(id) ?? []};
      if (!instance || !handle) continue;
      instances.set(id, instance); handles.set(id, handle); moduleLeases.set(id, leases);
    }
    // One stays when neither its record nor an end of it changed; `group` is what it shares the order of with others.
    const staying = <T extends {readonly id: string}>(running: readonly T[], next: readonly T[], ends: (item: T) => string[], group: (item: T) => string = item => item.id): Set<string> => {
      const before = new Map(running.map(item => [item.id, item]));
      const again = remade(running, next, item => ends(item).some(touched) || !same(before.get(item.id), item), group);
      return new Set(next.filter(({id}) => !again.has(id)).map(({id}) => id));
    };
    const native = new Set(['audio', 'message', 'note']);
    const stays = {
      connections: staying(now.connections, project.connections, item => [item.from.moduleId, item.to.moduleId], item => native.has(item.kind) ? item.id : stableText(item.to)),
      modulations: staying(now.modulations, project.modulations, item => [item.source.moduleId, item.target.moduleId], item => stableText(item.target)),
      automation: staying(now.automation, project.automation, item => [item.target.moduleId]),
    };
    const leased = <T>(leases: ReadonlyMap<string, T>, ids: ReadonlySet<string>) => new Map([...leases].filter(([id]) => ids.has(id)));
    const reasons = project.modules.flatMap(({id}): ProjectDiagnostic[] => { const reason = made.has(id) ? stage.modules.get(id)?.reason : undefined; return reason === undefined ? [] : [{kind: 'module', id, reason}]; });
    return {...graph, project, instances, handles, moduleLeases, removed, stays, connectionLeases: leased(graph.connectionLeases, stays.connections),
      modulationLeases: leased(graph.modulationLeases, stays.modulations), automationLeases: leased(graph.automationLeases, stays.automation),
      looks,
      diagnostics: [...graph.diagnostics.filter(({kind, id}) => kind === 'module' ? !touched(id) : kind === 'connection' ? stays.connections.has(id)
        : kind === 'modulation' ? stays.modulations.has(id) : kind === 'automation' ? stays.automation.has(id) : true), ...reasons]};
  }

  /**
   * Let the graph take in what was made beside it, in one step: nothing that
   * runs hears a graph that is half the old one and half the new. Whatever
   * the document or a plugin can refuse is asked first, and a cord that fails
   * after that puts the old ones back.
   */
  #takeIn(graph: Graph, stage: Stage, view: NextGraph, now: ModuleProject, there?: () => void): ProjectUpdateResult {
    const {project, removed, stays} = view;
    const cords = new Map(project.connections.flatMap(record => { const cord = this.#cordOf(view, record); return cord ? [[record.id, cord] as const] : []; }));
    const leaving = now.connections.filter(({id}) => !stays.connections.has(id));
    // The cords of ports alone can be put back: one a module or the host made is let go once the new one is there.
    const between = leaving.flatMap(record => { const cord = this.#cordOf(graph, record); return cord ? [{record, cord}] : []; });
    for (const {id, contextId} of project.modules) {
      const registered = stage.modules.has(id) ? graph.contexts.get(contextId)?.registry.get(id) : undefined;
      if (registered && registered !== graph.instances.get(id)?.module) throw new Error(`Different module is already registered: ${id}.`);
    }
    const ends = this.#audioEnds(view);
    const left = [...graph.instances].filter(([id, instance]) => view.instances.get(id) !== instance).map(([id, instance]) => ({id, instance, leases: graph.moduleLeases.get(id) ?? []}));
    const fresh = [...view.instances].filter(([id]) => stage.modules.has(id)).map(([id, instance]) => ({id, instance, place: stage.modules.get(id)!.place}));
    const leaves = new Set(left.map(({id}) => id)), comes = new Set(fresh.filter(({place}) => place?.waits).map(({id}) => id));
    const ports = this.#scopePorts(graph, now.modules.filter(({id}) => leaves.has(id)), project.modules.filter(({id}) => comes.has(id)));
    // A route is made from its sources down, so that what is heard goes over to one that is whole.
    const down = new Map(this.#validateAudioTopology(view, project, ports).map((id, index) => [id, index]));
    const depth = ({kind, to}: ProjectConnectionRecord) => kind === 'audio' ? down.get(to.moduleId) ?? down.size : -1;
    const arriving = project.connections.filter(({id}) => !stays.connections.has(id)).sort((a, b) => depth(a) - depth(b));
    this.#validateCords(project, cords, stays.connections, new Set(between.flatMap(({cord}) => cord.claims ?? [])));

    const result = {made: project.modules.filter(({id}) => stage.modules.has(id)).map(({id}) => id), removed};
    const drawn = !same(now.automation, project.automation);
    const modulations = project.modulations.filter(({id}) => !stays.modulations.has(id)), lanes = project.automation.filter(({id}) => !stays.automation.has(id));
    const follows = new Set([...modulations, ...lanes].filter(({target}) => stage.modules.has(target.moduleId)));
    const followers = ({modulationLeases, automationLeases}: Graph): ConnectionLease[] =>
      [...[...modulationLeases].filter(([id]) => !stays.modulations.has(id)), ...[...automationLeases].filter(([id]) => !stays.automation.has(id))].map(([, lease]) => lease);
    // A parameter of a module made again that has the value it had is as its binding left it, or as a hand did since.
    const settled = new Set(left.flatMap(({id, instance}) => [...view.instances.get(id)?.module.params ?? []].filter(parameter =>
      instance.module.params?.get(parameter.descriptor.id)?.snapshot.baseValue === parameter.snapshot.baseValue)));
    let committed: ProjectRuntimeSnapshot | undefined;
    this.#editing = true;
    this.#editObserved = false;
    try {
      let prepared: ProjectRuntimeSnapshot, made: Map<string, MadeCord>;
      try {
        // What the parameters of a new module follow is there before the module is heard.
        this.#openModulations(modulations.filter(record => follows.has(record)), view);
        this.#attachAutomation(graph, lanes.filter(record => follows.has(record)), view);
        prepared = this.#captureSnapshot(view, this.#exportGraph(view));
        this.#preparedEdit = {graph, project: prepared.project!};
        this.#assertStage(graph, stage);
        made = this.#recable(graph, stage, view, between, arriving, cords, left, fresh);
      } catch (error) {
        // What is let go with them was never there to be heard of.
        const observed = this.#editObserved;
        for (const lease of followers(view)) this.#retire(lease);
        this.#editObserved = observed;
        throw error;
      }
      const retired = [...leaving.map(({id}) => graph.connectionLeases.get(id)), ...followers(graph)], modulated = graph.modulationLeases;
      graph.connectionLeases = new Map(project.connections.flatMap(({id}) => { const lease = made.get(id)?.lease ?? view.connectionLeases.get(id); return lease ? [[id, lease] as const] : []; }));
      const {instances, handles, moduleLeases, modulationLeases, automationLeases, looks} = view;
      Object.assign(graph, {project, instances, handles, moduleLeases, modulationLeases, automationLeases, looks,
        diagnostics: [...view.diagnostics, ...project.connections.flatMap(({id}) => unresolvedCord(id, made.get(id)))]});
      for (const {id} of left) graph.defaults.delete(id);
      for (const [id, says] of defaultsOf(project, prepared.project!, id => stage.modules.has(id))) graph.defaults.set(id, says);
      there?.();
      stage.modules.clear(); stage.cords.clear();
      this.#stage = undefined;

      // From here the edit is there: what fails now is reported, and does not undo it.
      this.#takeOver(graph, fresh.map(({id}) => id));
      for (const {place} of fresh) this.#cleanup(() => place?.join());
      // A parameter that stays is never without what moves it: the new modulation is there, then the former one goes.
      for (const record of modulations) if (!follows.has(record)) { this.#openModulations([record], graph); this.#retire(modulated.get(record.id)); }
      for (const lease of retired.reverse()) this.#retire(lease);
      this.#attachAutomation(graph, lanes.filter(record => !follows.has(record)));
      // A scope of the host's that admits what plays in it may have one of an ID at a time: there each leaves right before the next one comes.
      const places = new Map(fresh.map(({id, place}) => [id, place])), followed = new Map(left.filter(({id}) => places.get(id)?.waits).map(module => [module.id, module]));
      for (const module of left.reverse()) if (!followed.has(module.id)) { this.#cleanup(() => places.get(module.id)?.pass()); this.#letGo(module); }
      for (const {id, place} of fresh) { if (followed.has(id)) this.#letGo(followed.get(id)!); this.#cleanup(() => place?.admit()); }
      this.#cleanup(() => this.#rejoin(graph, ends));
      this.#arrange(graph);
      const exported = Object.freeze({...prepared.project!, automation: this.#followed(graph, prepared.project!.automation)});
      committed = Object.freeze({...prepared, project: exported, unresolved: Object.freeze([...graph.diagnostics]), revision: ++this.#revision});
      return {snapshot: committed, ...result};
    } finally {
      this.#finishEdit(committed, () => {
        if (left.length || fresh.length) for (const context of graph.contexts.values()) this.#cleanup(() => context.registry.refresh());
        this.#syncBindings(graph, settled);
        for (const probe of this.#signalProbes) {
          if (!left.some(({id}) => id === probe.endpoint.moduleId) && !fresh.some(({id}) => id === probe.endpoint.moduleId)) continue;
          this.#retire(probe.lease);
          probe.lease = undefined;
          probe.graph = undefined;
          this.#wireProbe(probe);
        }
        if (drawn) this.#tellAutomation();
      }, fresh.map(({id}) => id));
    }
  }

  /**
   * Take what is sent and heard over to `view`, or throw with everything back
   * in its place: the cords, and the routes of the modules that come and go.
   * The old way to the speakers is whole until the new one is.
   */
  #recable(graph: Graph, stage: Stage, view: NextGraph, leaving: readonly {readonly record: ProjectConnectionRecord; readonly cord: PortCord}[], arriving: readonly ProjectConnectionRecord[],
    cords: ReadonlyMap<string, PortCord>, left: readonly {readonly id: string; readonly instance: ProjectModuleInstance}[], fresh: readonly {readonly id: string; readonly instance: ProjectModuleInstance; readonly place?: StagedScope}[]): Map<string, MadeCord> {
    const made = new Map<string, MadeCord>(), released: typeof leaving[number][] = [], opened: (() => void)[] = [];
    // The routes that are replaced lose their normal ones together, so no order of the cords makes a cycle of its own.
    const routes = new Map<AudioOutputPort, {readonly normal?: AudioNode; readonly stays: boolean}>();
    const hush = (port?: AudioOutputPort, from?: ProjectEndpoint) => {
      if (!port?.defaultDestination || routes.has(port)) return;
      routes.set(port, {normal: port.defaultDestination, stays: from !== undefined && view.instances.get(from.moduleId)?.module.getPort?.(from.port) === port});
      port.setDefault(undefined);
    };
    return changeAudioEdges(settle => {
      try {
        for (const {record, cord} of leaving) hush(cord.claims, record.from);
        for (const {id, from} of arriving) hush(cords.get(id)?.claims, from);
        for (const cord of [...leaving].reverse()) { released.push(cord); this.#retire(graph.connectionLeases.get(cord.record.id)); }
        for (const {id} of arriving) made.set(id, cords.get(id)?.connect() ?? stage.cords.get(id)!);
        for (const [port, {normal, stays}] of routes) if (stays) port.setDefault(normal);
        const before = new Map(left.map(({id, instance}) => [id, audioOutputs(instance)]));
        for (const {id, instance, place} of fresh) if (place) opened.push(place.open(audioOutputs(instance), before.get(id)));
        // One that a scope of the host's has to admit waits until the one before it has left, which is heard until then.
        const waiting = new Set(fresh.filter(({place}) => place?.waits).map(({id}) => id));
        const heard = new Set(fresh.flatMap(({instance}) => [...audioOutputs(instance)]));
        for (const [id, outputs] of before) if (!waiting.has(id)) this.#cleanup(() => { for (const port of outputs) if (!heard.has(port)) hush(port); });
        this.#assertStage(graph, stage);
        settle();
        return made;
      } catch (error) {
        for (const [id, cord] of [...made].reverse()) if (cords.has(id)) this.#retire(cord.lease);
        for (const close of opened.reverse()) this.#cleanup(close);
        if (!graph.disposed) {
          for (const {record, cord} of released.reverse()) this.#cleanup(() => { const {lease} = cord.connect(); if (lease) graph.connectionLeases.set(record.id, lease); });
          for (const [port, {normal}] of routes) this.#cleanup(() => port.setDefault(normal));
          this.#arrange(graph);
        }
        throw error;
      }
    }, error => this.#report(error));
  }

  /** The ends of each audio cord of the graph's project, as its modules have them now. */
  #audioEnds(graph: Graph): ReadonlyMap<string, readonly unknown[]> {
    return new Map(graph.project.connections.flatMap(({id, kind, from, to}) => kind === 'audio'
      ? [[id, [graph.instances.get(from.moduleId)?.module.getPort?.(from.port), graph.instances.get(to.moduleId)?.getInput?.(to.port)]] as const] : []));
  }
  /** Make again the audio cords with another end than in `before`: a module that stays may have one by another that came or left, as a Rack has the output of each channel. */
  #rejoin(graph: Graph, before: ReadonlyMap<string, readonly unknown[]>): void {
    const ends = this.#audioEnds(graph);
    for (const record of graph.project.connections) {
      if (!ends.get(record.id)?.some((end, index) => end !== before.get(record.id)?.[index])) continue;
      this.#retire(graph.connectionLeases.get(record.id));
      graph.connectionLeases.delete(record.id);
      let cord: MadeCord | undefined;
      try { cord = this.#cordOf(graph, record)?.connect(); }
      catch (error) { cord = {reason: `Connection cannot be made: ${error instanceof Error ? error.message : String(error)}`}; }
      if (cord?.lease) graph.connectionLeases.set(record.id, cord.lease);
      graph.diagnostics = [...graph.diagnostics.filter(({kind, id}) => kind !== 'connection' || id !== record.id), ...unresolvedCord(record.id, cord)];
    }
  }

  /** Refuse a project with a cord that ports cannot make, before any is touched: a main route claimed twice, or an input given more than it takes. */
  #validateCords(project: ModuleProject, cords: ReadonlyMap<string, PortCord>, stays: ReadonlySet<string>, freed: ReadonlySet<AudioOutputPort>): void {
    const claimed = new Set<AudioOutputPort>(), joined = new Map<object, Set<object>>();
    for (const {id, to} of project.connections) {
      const {claims, source, target} = cords.get(id) ?? {};
      if (claims) {
        if (claimed.has(claims)) throw new Error('Aliased audio output ports cannot have multiple replacement claims.');
        if (!stays.has(id) && claims.replaced && !freed.has(claims)) throw new Error('The main route already has a replacement claimant');
        claimed.add(claims);
      }
      if (!source || !target) continue;
      const sources = joined.get(target) ?? new Set();
      if (sources.has(source)) throw new Error(`Connection ${id} joins two ports that are connected already.`);
      if (target.multiplicity === 'single' && sources.size) throw new Error(`Connection ${id} is one more than ${to.moduleId}.${to.port} accepts.`);
      joined.set(target, sources.add(source));
    }
  }

  /** Have every output deliver in the order the project lists its cords in, as when it is opened. */
  #arrange(graph: Graph): void {
    arrangeListeners([...graph.instances.values(), ...graph.project.connections.flatMap(({id}) => graph.connectionLeases.get(id) ?? [])]);
  }
  #beginStage(): Stage {
    return this.#stage = {controller: new AbortController(), modules: new Map(), cords: new Map()};
  }
  #assertStage(graph: Graph, stage: Stage): void {
    if (stage.controller.signal.aborted || this.#graph !== graph || graph.disposed) throw superseded();
  }
  /** End an edit that is still making what is new: another project, or none, takes the place of the one it edits. */
  #supersede(): void {
    const stage = this.#stage;
    this.#stage = undefined;
    stage?.controller.abort();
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
    if (this.#graph !== graph || this.#generation !== generation || graph.disposed) throw superseded();
  }
  #commitEdit(graph: Graph, project: ModuleProject, diagnostics: ProjectDiagnostic[], prepared: ProjectRuntimeSnapshot): ProjectRuntimeSnapshot {
    graph.project = project;
    graph.diagnostics = diagnostics;
    return Object.freeze({...prepared, revision: ++this.#revision});
  }
  /** Close an edit: `settle` puts the rest of the graph in step with a committed one, then it is told of, the modules it made start, and it is told of again once they have acted. */
  #finishEdit(committed?: ProjectRuntimeSnapshot, settle: (graph: Graph) => void = graph => this.#syncBindings(graph), started: readonly string[] = []): void {
    this.#editing = false;
    const observed = this.#editObserved;
    this.#editObserved = false;
    this.#preparedEdit = undefined;
    // Reuse the validated snapshot: a committed edit must not fail a second read.
    if (committed) {
      const graph = this.#graph;
      // The edit may have added, replaced or removed what a binding names.
      if (graph) settle(graph);
      this.#notify(committed.revision, committed);
      if (graph && started.length) { this.#start(graph, started); this.#notify(committed.revision, committed); }
      // Retirement may write parameters after capture. Publish that later state
      // separately; observer/export failures cannot undo the committed command.
      if (observed && this.#graph) this.#observe(this.#graph);
    } else if (observed) this.#changed();
  }

  /**
   * Call `listener` with the snapshot now and after every change; returns the
   * unsubscribe. It is told of a restored project, and of a module an edit
   * adds, before they act and again once they have: what follows their
   * outlets from the first call hears what they send as they start.
   */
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
    this.#supersede();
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
    // A dial of it that is given its saved value asks for nothing: the tempo is the project's own (DEC-143).
    const asks = () => { if (this.#graph !== graph || isGivenSaved()) return false; this.#assertSettled(); return true; };
    const musical = createMusicalTimeSource(session, () => this.#graphTempo(graph), tempo => { if (asks()) this.#setTempo(graph, tempo); }, () => this.#graphMap(graph));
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
          update: (records: readonly ProjectAutomationRecord[]) => { if (asks()) this.#automate(graph, records); },
          subscribe: (listener: () => void) => { this.#automationListeners.add(listener); return () => { this.#automationListeners.delete(listener); }; },
        }))});
    const graph: Graph = {project, controller, gate, session, context, contexts: new Map([[root.id, context]]), defaultOwners: new Map([[root.id, undefined]]),
      instances: new Map(), handles: new Map(), macros: new Map(), leases: [], moduleLeases: new Map(), connectionLeases: new Map(), modulationLeases: new Map(), automationLeases: new Map(), diagnostics: [], disposed: false, looks: new Map(), defaults: new Map()};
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
          const {instance, handle, leases, reason} = await this.#createModule(graph, moduleRecord, scope, signal, assets);
          if (reason !== undefined) graph.diagnostics.push({kind: 'module', id: moduleRecord.id, reason});
          if (!instance || !handle) continue;
          graph.instances.set(moduleRecord.id, instance); graph.handles.set(moduleRecord.id, handle); graph.moduleLeases.set(moduleRecord.id, leases);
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
        const cord = this.#cordOf(graph, connection)?.connect() ?? await this.#askCord(graph, connection, signal);
        if (cord.lease) graph.connectionLeases.set(connection.id, cord.lease);
        graph.diagnostics.push(...unresolvedCord(connection.id, cord));
        assertSignal(signal);
      }
      for (const [source, normal] of normalRoutes) source.setDefault(normal);
      for (const record of project.modulations) {
        this.#openModulations([record], graph);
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
      this.#attachAutomation(graph, project.automation);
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
        later: (time, action) => atAudioTime(graph.gate.context, time, action),
        onError: error => this.#report(error),
      }, project.bindings ?? []);
      graph.boundBindings = JSON.stringify(project.bindings ?? []);
      graph.boundMappings = JSON.stringify(project.mappings ?? []);
      return graph;
    } catch (error) { this.#disposeGraph(graph); throw error; }
  }

  /**
   * Create, register and prepare one module in `scope`, with its saved
   * parameters: in the graph that is being built, or in a `place` beside the
   * one that runs, with the parameters it has `kept` from that. An absent
   * scope, a missing plugin or an unavailable module leaves the record
   * unresolved, with the reason. A failure lets go of what was made, and
   * `unread` is told of one to read a file.
   */
  async #createModule(graph: Graph, record: ProjectModuleRecord, scope: ModuleContext | undefined, signal: AbortSignal,
    assets: ReadonlyMap<string, ProjectAssetReference>, place?: StagedScope, kept?: ReadonlySet<string>, unread?: () => void): Promise<MadeModule> {
    assertSignal(signal);
    const {id, plugin} = record;
    const factory = this.#options.plugins.get(plugin.id, plugin.version);
    // The place is the first the module takes and the last it leaves.
    const leases: ConnectionLease[] = place ? [createConnectionLease(() => place.dispose())] : [];
    const unresolved = (reason: string): MadeModule => { this.#letGo({leases}); return {record, reason, leases: []}; };
    if (!scope || !factory) return unresolved(!scope ? 'Module context is unresolved.' : `Missing plugin ${plugin.id}@${plugin.version}.`);
    const asset = (role: string) => { const reference = record.assets?.[role]; return reference === undefined ? undefined : assets.get(reference); };
    let instance: ProjectModuleInstance | undefined;
    try {
      // A module lives as long as its graph, so that is the signal it is lent; only the waiting ends with an edit.
      const life = graph.controller.signal;
      const {value, joined} = noteListeners(() => factory.create({record, context: place?.context ?? scope, signal: life, asset,
        resolveAsset: async (role) => {
          assertSignal(life);
          const reference = asset(role);
          if (!reference) throw new Error(`Missing asset role ${role} for ${id}.`);
          if (!this.#options.resolveAsset) throw new Error('No project asset resolver was supplied.');
          try { return await abortable(Promise.resolve(this.#options.resolveAsset(reference, life)), life); }
          catch (error) { unread?.(); throw error; }
        },
      }));
      const made = await abortable(value, signal, late => { if (!this.#ownedInstances.has(late)) this.#disposeInstance(late); });
      if (this.#ownedInstances.has(made)) throw new Error('Project factories must return fresh owned instances.');
      this.#ownedInstances.add(made);
      instance = made;
      ownListeners(made, joined);
    } catch (error) {
      // An unavailable module stays a retained, unresolved record, like a missing plugin.
      if (!signal.aborted && isProjectModuleUnavailable(error)) return {...unresolved(error.message), refused: error};
      this.#letGo({leases});
      throw error;
    }
    try {
      const {module} = instance;
      if (module.id !== id || typeof instance.dispose !== 'function') throw new Error('Plugin instance must preserve its stable module ID and provide disposal.');
      const handle = createModuleHandle(module);
      const registered = place ? place.registered : scope.registry.get(id);
      if (registered && registered !== module) throw new Error(`Different module is already registered: ${id}.`);
      if (!registered) leases.push(scope.registry.register(module));
      await abortable(module.prepare?.(), signal);
      const params = this.#giveParameters(record, module, kept);
      assertSignal(signal);
      // What a module says before it is in the graph, or after it left, is not the project's.
      const speaks = () => graph.instances.get(id) === instance;
      for (const parameter of module.params ?? []) {
        let baseRevision = parameter.snapshot.baseRevision;
        leases.push(createConnectionLease(parameter.subscribe(snapshot => {
          const baseChanged = snapshot.baseRevision !== baseRevision;
          baseRevision = snapshot.baseRevision;
          if (speaks()) this.#observe(graph, baseChanged || snapshot.disposed || this.#uncapturedParameterState(graph, id, parameter.descriptor.id, snapshot.baseValue));
        })));
      }
      // A module that says it changed may have published a parameter a binding was waiting for.
      if (module.subscribe) leases.push(createConnectionLease(module.subscribe(() => { if (speaks()) { graph.bindings?.refresh(); this.#observe(graph); } })));
      return {record: params ? {...record, params} : record, instance, handle, leases};
    } catch (error) { this.#letGo({instance, leases}); throw error; }
  }
  /**
   * Give a module the parameters `record` saves, and say which it has. One it
   * `kept` from the project that runs may be gone from it after an edit, or
   * out of its range: it is left out, or moved into the range. One that is as
   * `given` before is not written again.
   */
  #giveParameters(record: ProjectModuleRecord, module: ModuleHandle, kept?: ReadonlySet<string>, given?: ProjectModuleRecord['params']): ProjectModuleRecord['params'] {
    if (!record.params) return undefined;
    const params: Record<string, number> = {};
    for (const [id, saved] of Object.entries(record.params)) {
      const parameter = module.params?.get(id), authored = !kept?.has(id);
      if (!parameter) { if (authored) throw new Error(`Unknown saved parameter ${record.id}.${id}.`); continue; }
      const {descriptor: {range, type, saved: lasting}} = parameter;
      const value = params[id] = authored ? saved : Math.min(range.max, Math.max(range.min, saved));
      // Opening a project fires no trigger (DEC-100) and takes up no running state: an earlier version wrote `playing`.
      if (type === 'trigger' || lasting === false || given?.[id] === value) continue;
      checkSavedValue(parameter, value);
      giveSaved(() => parameter.setBaseValue(value));
    }
    return params;
  }

  /** Let go of a module that left its graph or never joined one: the leases its making took, then the instance. */
  #letGo({instance, leases}: Pick<MadeModule, 'instance' | 'leases'>): void {
    for (const lease of [...leases].reverse()) this.#retire(lease);
    if (instance) this.#disposeInstance(instance);
  }
  /** Take one module out of a graph and let go of it. */
  #discardModule(graph: Graph, id: string): void {
    const module = {instance: graph.instances.get(id), leases: graph.moduleLeases.get(id) ?? []};
    graph.moduleLeases.delete(id); graph.instances.delete(id); graph.handles.delete(id); graph.defaults.delete(id);
    this.#letGo(module);
  }

  /** The cord two ports make by themselves; undefined where the module it reaches or the host has to make it. */
  #cordOf(graph: Graph, connection: ProjectConnectionRecord): PortCord | undefined {
    const {kind, from, to} = connection, module = graph.instances.get(from.moduleId)?.module, reached = graph.instances.get(to.moduleId);
    if (kind === 'audio') {
      const output = module?.getPort?.(from.port), input = reached?.getInput?.(to.port), mode = connection.mode ?? 'replace';
      const claims = mode === 'replace' ? output : undefined;
      if (output && input) return {...(claims ? {claims} : {}), connect: () => ({lease: output[mode](input)})};
      const reason = 'Audio source or destination is unresolved.';
      if (!claims) return {connect: () => ({reason})};
      // A source told to play elsewhere than its normal route is silent until there is an elsewhere.
      return {claims, connect: () => {
        const silence = claims.context.createGain();
        let replacement: ConnectionLease;
        try { replacement = claims.replace(silence); }
        catch (error) { this.#cleanup(() => silence.disconnect()); throw error; }
        return {reason, lease: createConnectionLease(() => { try { replacement.release(); } finally { silence.disconnect(); } })};
      }};
    }
    if (!module || !reached) return undefined;
    const listening = (connect: () => ConnectionLease): MadeCord => { const {value: lease, joined} = noteListeners(connect); ownListeners(lease, joined); return {lease}; };
    if (kind === 'note') {
      // Note edges are native Kernel ports (DEC-068); a released lease cancels
      // only the occurrences it delivered.
      const source = getModulePort(module, from.port, 'note', 'output') as NoteOutputPort | undefined;
      const target = getModulePort(reached.module, to.port, 'note', 'input') as NoteInputPort | undefined;
      if (source && target) return {source, target, connect: () => listening(() => tapped(source.subscribe(this.#tap(connection, 'note')), () => target.connect(source)))};
    }
    if (kind === 'message') {
      // Message edges are native Kernel ports (DEC-075). A `param:<id>` target
      // sets that parameter's base value from each message's first number.
      const source = getModulePort(module, from.port, 'message', 'output') as MessageOutputPort | undefined;
      if (source && to.port.startsWith('param:')) {
        const handle = this.#parameter(graph, {moduleId: to.moduleId, param: to.port.slice('param:'.length)});
        if (handle) return {source, connect: () => listening(() => connectMessageToParameter(source, handle, graph.gate.context))};
      }
      const target = getModulePort(reached.module, to.port, 'message', 'input') as MessageInputPort | undefined;
      // The tap subscribes just before the cord, so it reports each delivery
      // first and in order, even among several cords from one outlet.
      if (source && target) return {source, target, connect: () => listening(() => tapped(source.subscribe(this.#tap(connection, 'message')), () => target.connect(source)))};
    }
    return undefined;
  }
  /** Have the module a cord reaches make it, or else the host's connector. */
  async #askCord(graph: Graph, connection: ProjectConnectionRecord, signal: AbortSignal): Promise<MadeCord> {
    const from = graph.instances.get(connection.from.moduleId), to = graph.instances.get(connection.to.moduleId);
    let source = from;
    // A source cord carries the module its outlet names, and a box that accepts sources follows it itself (DEC-089).
    if (connection.kind === 'source' && from && to) {
      const carried = from.sourceOutput?.(connection.from.port) ?? from.module;
      if (carried !== from.module) source = {...from, module: carried};
      const {value: lease, joined} = noteListeners(() => to.connectSource?.(connection.to.port, carried));
      if (lease) { ownListeners(lease, joined); return {lease}; }
    }
    if (source && to && this.#options.connect) {
      const request = {connection, from: source, to, context: graph.context, signal: graph.controller.signal};
      const {value, joined} = noteListeners(() => this.#options.connect!(request));
      const lease = await abortable(value, signal, late => this.#retire(late));
      if (lease !== undefined) {
        if (!lease || lease.active !== true || typeof lease.release !== 'function') {
          this.#retire(lease);
          throw new Error('A project connector must return an active connection lease.');
        }
        ownListeners(lease, joined);
        return {lease};
      }
    }
    return {reason: 'Signal endpoints or a matching connector are unavailable.'};
  }
  #connectModulation(graph: Graph, record: ProjectModulationRecord, diagnostics: ProjectDiagnostic[]): ParamMapping | undefined {
    const source = graph.instances.get(record.source.moduleId)?.getControl?.(record.source.port);
    const target = this.#parameter(graph, record.target);
    if (!source || !target) { diagnostics.push({kind: 'modulation', id: record.id, reason: 'Control source or parameter is unresolved.'}); return undefined; }
    // Named for its record, so a control beside the parameter can find this one among its modulations (DEC-104).
    return target.connectModulation(source, {depth: record.depth, polarity: record.polarity, id: record.id, source: record.source.moduleId});
  }
  /** Connect the modulations a project holds. One its parameter refuses is unresolved, as its automation would be, and the rest of the project plays. */
  #openModulations(records: readonly ProjectModulationRecord[], graph: Graph): void {
    for (const record of records) {
      try {
        const lease = this.#connectModulation(graph, record, graph.diagnostics);
        if (lease) graph.modulationLeases.set(record.id, lease);
      } catch (error) { graph.diagnostics.push({kind: 'modulation', id: record.id, reason: `Modulation cannot be connected: ${error instanceof Error ? error.message : String(error)}`}); }
    }
  }
  /** Of the ports that the owner of a scope has for each module in it, as a Rack has its channels: whether those will be there that go with `left` and come with `admitted`. */
  #scopePorts(graph: Graph, left: readonly ProjectModuleRecord[], admitted: readonly ProjectModuleRecord[]): ReadonlyMap<string, boolean> {
    const ports = new Map<string, boolean>();
    for (const [records, there] of [[left, false], [admitted, true]] as const) for (const {id, contextId} of records) {
      const scope = graph.contexts.get(contextId), port = scope && scopePlaces(scope)?.portOf(id);
      if (port !== undefined) ports.set(JSON.stringify({moduleId: graph.defaultOwners.get(contextId), port}), there);
    }
    return ports;
  }
  /** Refuse audio routes that run in a circle; returns the modules on them from the sources down. `ports` says of those that come and go whether they will be there. */
  #validateAudioTopology(graph: Graph, project: ModuleProject, ports: ReadonlyMap<string, boolean> = new Map()): readonly string[] {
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
      if ((ports.get(JSON.stringify(connection.from)) ?? graph.instances.get(connection.from.moduleId)?.module.getPort?.(connection.from.port))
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
    return ready;
  }
  #parameter(graph: Graph, target: {moduleId: string; param: string}): ParamHandle | undefined { return graph.instances.get(target.moduleId)?.module.params?.get(target.param); }
  /** Attach each enabled record to its parameter, on the Session of `graph`: to those of `into`, which the graph is to become. */
  #attachAutomation(graph: Graph, records: readonly ProjectAutomationRecord[], into: Graph = graph): void {
    const audio = this.#options.audio.prepare();
    for (const record of records) {
      if (record.enabled === false) continue;
      const target = this.#parameter(into, record.target);
      if (!target) { into.diagnostics.push({kind: 'automation', id: record.id, reason: 'Automation parameter is unresolved.'}); continue; }
      // A record that cannot follow its parameter is reported and the rest still follow theirs.
      try {
        if (record.initialValue !== undefined) checkSavedValue(target, record.initialValue);
        for (const point of record.points) checkSavedValue(target, point.value);
        const lease = attachSessionAutomation(graph.session.scheduling, audio, target, record.points, {loop: record.loop, initialValue: record.initialValue,
          onRelease: () => this.#observe(graph), onError: error => {
          graph.diagnostics.push({kind: 'automation', id: record.id, reason: `Automation stopped: ${String(error)}`});
          this.#observe(graph);
        }});
        into.automationLeases.set(record.id, lease);
      } catch (error) { into.diagnostics.push({kind: 'automation', id: record.id, reason: `Automation cannot follow: ${error instanceof Error ? error.message : String(error)}`}); }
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
  #activate(candidate: Graph, pending: Pending, prepared: ProjectRuntimeSnapshot, document?: ModuleProject): ProjectRuntimeSnapshot {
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
    if (document) this.#document = document;
    const ids = [...candidate.instances.keys()];
    this.#takeOver(candidate, ids);
    if (previous) this.#disposeGraph(previous);
    for (const probe of this.#signalProbes) this.#wireProbe(probe);
    this.#notify(committed.revision, committed);
    this.#start(candidate, ids);
    this.#notify(committed.revision, committed);
    return committed;
  }
  /**
   * Have new modules of the active graph take what exists only once from those
   * that had it. These are still there, so nobody who looks finds it gone.
   */
  #takeOver(graph: Graph, ids: readonly string[]): void { this.#each(graph, ids, instance => instance.takeOver?.()); }
  /**
   * Start modules of the active graph, in the order given. Only a committed
   * one acts, and only once listeners have heard of it: one that follows its
   * outlets from that call also hears what it sends as it starts.
   */
  #start(graph: Graph, ids: readonly string[]): void { this.#each(graph, ids, instance => instance.activate?.()); }
  /** Call modules of the active graph in turn, for as long as it is that. */
  #each(graph: Graph, ids: readonly string[], call: (instance: ProjectModuleInstance) => void): void {
    for (const id of ids) {
      if (this.#graph !== graph) return;
      const instance = graph.instances.get(id);
      if (instance) this.#cleanup(() => call(instance));
    }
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
    for (const [id, instance] of [...graph.instances].reverse()) this.#letGo({instance, leases: graph.moduleLeases.get(id) ?? []});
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
  /** The graph, for an edit of its structure: one at a time. */
  #requireEditable(): Graph {
    if (this.#stage) { this.#requireGraph(); throw overlap(); }
    return this.#requireWritable();
  }
  /** The graph, for a value the host writes: also while an edit loads what is new. */
  #requireWritable(): Graph {
    const graph = this.#requireGraph();
    if (this.#pending) throw overlap();
    this.#assertSettled();
    return graph;
  }
  /** Refuse to change the project in the middle of a step that does. */
  #assertSettled(): void { if (this.#editing || this.#committing) throw overlap(); }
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
