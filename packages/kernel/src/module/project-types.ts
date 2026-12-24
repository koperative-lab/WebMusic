import type {SessionTransport} from '../session';
import type {ModuleAudioEnvironment, ModuleContext} from './context';
import type {ComponentBoundary} from './nested';
import type {ConnectionLease} from './lease';
import type {ControlSignal} from './param-audio';
import type {ModuleHandle} from './registry';

/** A value a project file holds: read-only JSON. */
export type ProjectJson = null | boolean | number | string | readonly ProjectJson[] | ProjectJsonObject;
/** An object in a project file: string keys with `ProjectJson` values. */
export interface ProjectJsonObject { readonly [key: string]: ProjectJson }
/** Which plugin makes a module: its ID and version. */
export interface ProjectPluginReference { readonly id: string; readonly version: string }
/** An asset a project declares: its ID and URI, and optionally its media type and integrity hash. */
export interface ProjectAssetReference {
  readonly id: string;
  readonly uri: string;
  readonly mediaType?: string;
  readonly integrity?: string;
}
/** A module context in a project: its ID, its parent, and the module that owns a nested one. */
export interface ProjectContextRecord {
  readonly id: string;
  readonly parentId?: string;
  /** An owner in the direct parent context supplies the nested audio/admission bus. */
  readonly ownerModuleId?: string;
}
/** A module in a project: its ID, plugin, context, label and config, and the assets it uses by role. */
export interface ProjectModuleRecord {
  readonly id: string;
  readonly plugin: ProjectPluginReference;
  readonly contextId: string;
  readonly label?: string;
  readonly config: ProjectJsonObject;
  /** Named asset roles point at project asset IDs; Kernel never fetches these URIs. */
  readonly assets?: Readonly<Record<string, string>>;
  readonly params?: Readonly<Record<string, number>>;
}
/** What a connection carries: `audio`, `control`, `note`, `transport`, `source` or `message`. */
export type ProjectSignalKind = 'audio' | 'control' | 'note' | 'transport' | 'source' | 'message';
/** One end of a connection: a module and its port. */
export interface ProjectEndpoint { readonly moduleId: string; readonly port: string }
/** A parameter in a project: a module and the parameter's ID. */
export interface ProjectParamEndpoint { readonly moduleId: string; readonly param: string }
/** A connection in a project: its ID, kind, ends and mode. */
export interface ProjectConnectionRecord {
  readonly id: string;
  readonly kind: ProjectSignalKind;
  readonly from: ProjectEndpoint;
  readonly to: ProjectEndpoint;
  readonly mode?: 'replace' | 'send' | 'tap';
}
/** A modulation in a project: its source, the parameter it drives, its depth and polarity. */
export interface ProjectModulationRecord {
  readonly id: string;
  readonly source: ProjectEndpoint;
  readonly target: ProjectParamEndpoint;
  readonly depth: number;
  readonly polarity?: 'bipolar' | 'unipolar';
}
/** A macro in a project: its value, and the parameters it moves, each with its range. */
export interface ProjectMacroRecord {
  readonly id: string;
  readonly label?: string;
  readonly value: number;
  readonly targets: readonly (ProjectParamEndpoint & {readonly min: number; readonly max: number})[];
}
/** One point of an automation track: set or ramp to a value at a time in Session seconds. */
export interface ProjectAutomationPoint {
  readonly type: 'set' | 'linear' | 'exponential';
  readonly value: number;
  readonly timeSeconds: number;
}
/** An automation track in a project: the parameter it drives, its points, how it loops, and whether it is suspended. */
export interface ProjectAutomationRecord {
  readonly id: string;
  readonly target: ProjectParamEndpoint;
  readonly points: readonly ProjectAutomationPoint[];
  readonly loop?: 'repeat' | 'once';
  /** A manual base edit can suspend a track without discarding its authored points. */
  readonly enabled?: boolean;
  /** Baseline before the first authored point; preserved independently of current base value. */
  readonly initialValue?: number;
}
/** Where a module's box is on the canvas or in the presentation, and its size once resized. */
export interface ProjectModuleLayout {
  readonly moduleId: string;
  readonly x: number;
  readonly y: number;
  readonly collapsed?: boolean;
  /** The box's width and height in canvas pixels, when it was resized; absent means its natural size. */
  readonly width?: number;
  readonly height?: number;
}
/** A text note on the canvas of one context (DEC-076). */
export interface ProjectComment {
  readonly id: string;
  readonly contextId: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
}
/**
 * One style rule (DEC-101): declarations for one named part, in one named
 * state or in all of them. Kernel only keeps it; the host that shows the
 * presentation decides which part and state names exist, which properties a
 * rule may set and which values it may give them.
 */
export interface ProjectStyleRule {
  /** The part's name, as a style contract declares it. */
  readonly part?: string;
  /** A state of that part; absent for every state. */
  readonly state?: string;
  /** CSS property names, custom properties included, and the text each is given. */
  readonly declarations: Readonly<Record<string, string>>;
}
/**
 * A font of the presentation (DEC-101): a family name and the project asset
 * its face loads from. Kernel only keeps it; a host that shows the
 * presentation decides which assets it loads as a font.
 */
export interface ProjectFont {
  readonly family: string;
  /** The ID of a project asset. */
  readonly asset: string;
  /** A CSS font weight or range, such as `400` or `100 900`. */
  readonly weight?: string;
  /** A CSS font style, such as `italic`. */
  readonly style?: string;
}
/** Modules selected and moved together. */
export interface ProjectGroup { readonly id: string; readonly moduleIds: readonly string[] }
/**
 * A project's layout: the canvas, the presentation, comments and groups, and the
 * stage, theme, rules, skins, fonts, decorations and page a component keeps there.
 */
export interface ProjectLayout {
  readonly modules: readonly ProjectModuleLayout[];
  /**
   * The presentation view (DEC-076): the modules it shows and where. A module
   * without an entry is absent from presentation.
   */
  readonly presentation?: readonly ProjectModuleLayout[];
  readonly comments?: readonly ProjectComment[];
  readonly groups?: readonly ProjectGroup[];
  /**
   * The size of the presentation's stage, when its author declares one
   * (DEC-103): a width and a height in CSS pixels, from 1 to 16384. Its
   * corner is then the presentation's origin, and what lies outside is not
   * shown. Without it the stage is as large as what it holds (DEC-098).
   */
  readonly stage?: Readonly<{width: number; height: number}>;
  /**
   * Custom properties of the presentation as a whole (DEC-088): their names
   * and the CSS values they are given. Kernel only keeps them; a host that
   * shows the presentation decides which it applies.
   */
  readonly style?: Readonly<Record<string, string>>;
  /**
   * Style rules of the presentation as a whole (DEC-101), in the order they
   * apply. Kernel only keeps them, as it keeps `style`.
   */
  readonly rules?: readonly ProjectStyleRule[];
  /**
   * Skins of the presentation as a whole (DEC-101): for a kind of control,
   * by its name, the data its drawing is made of. Kernel keeps each as plain
   * data, under the project's limits; what a skin is, and what of it is safe
   * to draw, is the host's.
   */
  readonly skins?: Readonly<Record<string, ProjectJsonObject>>;
  /** Fonts of the presentation as a whole (DEC-101), in the order they are declared. */
  readonly fonts?: readonly ProjectFont[];
  /**
   * Text and media placed in the presentation beside its modules (DEC-102):
   * they play nothing and are not modules. Kernel keeps each as plain data,
   * under the project's limits; what one is, and what of it is safe to show,
   * is the host's.
   */
  readonly decorations?: readonly ProjectJsonObject[];
  /**
   * The page a host lays the presentation out in (DEC-092): a tree of its
   * own design that says where each shown module sits among whatever else
   * the page holds. Kernel keeps it as plain data, under the project's
   * limits; what it means, and what of it is safe to show, is the host's.
   */
  readonly page?: ProjectJsonObject;
}
/** What drives a mapped parameter: a MIDI controller, pitch bend, program change or a computer key. */
export type ProjectMappingSource =
  | {readonly kind: 'cc'; readonly controller: number; readonly channel?: number}
  | {readonly kind: 'pitchbend'; readonly channel?: number}
  | {readonly kind: 'program'; readonly channel?: number}
  | {readonly kind: 'pressure'; readonly channel?: number}
  | {readonly kind: 'key'; readonly key: string};
/** One mapping from a control source to a parameter (DEC-076). */
export interface ProjectMappingRecord {
  readonly id: string;
  readonly source: ProjectMappingSource;
  readonly target: ProjectParamEndpoint;
  /** Target range the source's 0–1 maps onto; defaults to the parameter's display range. */
  readonly min?: number;
  readonly max?: number;
}
/**
 * A source a binding reads (DEC-100): a control device, as a mapping's; the
 * base value of a parameter; or the first number of each message a module
 * sends from one of its message outputs.
 */
export type ProjectBindingInput =
  | ProjectMappingSource
  | {readonly kind: 'parameter'; readonly moduleId: string; readonly param: string}
  | {readonly kind: 'message'; readonly moduleId: string; readonly port: string};
/**
 * What drives a bound parameter (DEC-100): one input, or an expression over
 * up to nine of them, read as `$f1`…`$f9` in the order listed and compiled by
 * `compileExpr`.
 */
export type ProjectBindingSource =
  | ProjectBindingInput
  | {readonly kind: 'expression'; readonly expression: string; readonly inputs: readonly ProjectBindingInput[]};
/**
 * One binding from a source to a parameter (DEC-100), applied by the project
 * runtime wherever the project runs.
 *
 * A device is a position, 0 to 1: it is mapped onto `min`…`max`, which
 * default to the target's display range. Any other source is a number. With
 * no range given — none of `inMin`, `inMax`, `min` and `max` — the target
 * takes the number itself, moved into its legal range. With any of them, the
 * number's position in `inMin`…`inMax` (a source parameter's display range by
 * default, 0–1 for a message or an expression) is mapped onto `min`…`max`.
 * `min` above `max` reverses. A logarithmic source or target is mapped by
 * ratio. `curve` raises the position to that power before it is mapped: 1 is
 * straight, above 1 starts slowly, below 1 starts fast.
 */
export interface ProjectBindingRecord {
  readonly id: string;
  readonly source: ProjectBindingSource;
  readonly target: ProjectParamEndpoint;
  readonly inMin?: number;
  readonly inMax?: number;
  readonly min?: number;
  readonly max?: number;
  /** A power above zero. Default 1. */
  readonly curve?: number;
  /** False keeps the binding in the project without applying it. Default true. */
  readonly enabled?: boolean;
}
/** The Session state a project saves: its position, rate, loop and tempo. */
export interface ProjectSessionState {
  /** Unwrapped Session seconds, preserving once-only automation and LFO phase across loop passes. */
  readonly positionSeconds: number;
  readonly rate: number;
  readonly loop?: Readonly<{startSeconds: number; endSeconds: number}> | null;
  /**
   * The Session's tempo and meter at its downbeat (DEC-077), 120 bpm in 4/4
   * when absent, and (DEC-143) where that downbeat is — `anchor`, Session
   * seconds — the changes after it, each at a Session position, and in words
   * what the tempo follows.
   */
  readonly tempo?: Readonly<{bpm: number; beatsPerBar: number; beatUnit: number; anchor?: number;
    changes?: readonly Readonly<{at: number; bpm?: number; beatsPerBar?: number; beatUnit?: number}>[]; follows?: string}>;
}
/** Serializable project state. DSP objects, DOM, storage and undo history are deliberately absent. */
export interface ModuleProject {
  readonly schema: 'webmusic.module-project';
  readonly version: 1;
  readonly id: string;
  readonly contexts: readonly ProjectContextRecord[];
  readonly modules: readonly ProjectModuleRecord[];
  readonly assets: readonly ProjectAssetReference[];
  readonly connections: readonly ProjectConnectionRecord[];
  readonly modulations: readonly ProjectModulationRecord[];
  readonly macros: readonly ProjectMacroRecord[];
  readonly automation: readonly ProjectAutomationRecord[];
  readonly session: ProjectSessionState;
  readonly layout: ProjectLayout;
  /** Control mappings (DEC-076); absent means none. The runtime applies them to `control` events as device bindings. */
  readonly mappings?: readonly ProjectMappingRecord[];
  /** Parameter bindings (DEC-100); absent means none. A project that has them is not read by `0.4.0`. */
  readonly bindings?: readonly ProjectBindingRecord[];
}

/** A port a running module declares: its ID, label, kind and direction. */
export interface ProjectPortDescriptor {
  readonly id: string;
  readonly label?: string;
  readonly kind: ProjectSignalKind;
  readonly direction: 'input' | 'output';
}
/**
 * What a plugin factory's `create` receives: the module record, its context,
 * the signal that aborts when the graph the module is for is let go, and the
 * module's assets by role.
 */
export interface ProjectFactoryRequest {
  readonly record: ProjectModuleRecord;
  readonly context: ModuleContext;
  readonly signal: AbortSignal;
  asset(role: string): ProjectAssetReference | undefined;
  resolveAsset(role: string): Promise<unknown>;
}
/**
 * Exclusively owned by one staged graph, or by an edit until the graph takes
 * it in. What it plays reaches `context.destination`, which may not be heard
 * yet. What it does beside the graph waits, because it may never be in a graph
 * that plays, and the module it is to replace is playing on: a name that
 * others find is taken in `takeOver`, and what it does to a device begins in
 * `activate`.
 */
export interface ProjectModuleInstance {
  readonly module: ModuleHandle;
  readonly ports?: readonly ProjectPortDescriptor[];
  getInput?(port: string): AudioNode | undefined;
  getControl?(port: string): ControlSignal | undefined;
  /** Enrich a fresh child scope; keep its ID, registry and shared AudioEnvironment. */
  childContext?(context: ModuleContext): ModuleContext;
  /**
   * The module a `source` cord from `port` carries (DEC-089). Without it, or
   * when it returns undefined, the cord carries this instance's module.
   */
  sourceOutput?(port: string): ModuleHandle | undefined;
  /**
   * Accept a `source` cord on `port`: follow `module` until the lease is
   * released (DEC-089). Return undefined to leave the cord to the runtime's
   * connector.
   */
  connectSource?(port: string, module: ModuleHandle): ConnectionLease | undefined;
  /** Capture live serializable configuration such as oscillator waveform. */
  exportConfig?(): ProjectJsonObject;
  /**
   * Take what exists only once and others find by its name, such as a shared
   * buffer. Called once, when the graph holding this instance commits, for
   * each of its new instances in turn: those it replaces are still there, and
   * nothing of the graph has acted yet. Before that the name belongs to
   * whoever has it, because an instance may be made for nothing.
   */
  takeOver?(): void;
  /**
   * Called once after the graph holding this instance commits and the
   * runtime's listeners have heard of it, so what follows its outlets by then
   * hears its first message; a candidate graph that never commits is disposed
   * without activation. Message modules start timers and send load-time
   * output here.
   */
  activate?(): void;
  dispose(): void;
}
/**
 * Thrown by a plugin factory when its module cannot exist in this environment
 * (a capability, preparation or resource it needs is unavailable). Restoration
 * keeps the record unresolved with this message, exactly like a missing
 * plugin, instead of failing; any other error still fails the restore.
 */
export class ProjectModuleUnavailableError extends Error {
  /** Stable across releases, as the families' error codes are (DEC-174). */
  readonly code = 'kernel-project-module-unavailable';
  /** The underlying failure, when there is one. */
  readonly cause?: unknown;
  constructor(message: string, options?: {cause?: unknown}) {
    super(message);
    this.name = 'ProjectModuleUnavailableError';
    if (options && 'cause' in options) this.cause = options.cause;
  }
}

/** True for {@link ProjectModuleUnavailableError}, also across duplicate package copies. */
export function isProjectModuleUnavailable(error: unknown): error is ProjectModuleUnavailableError {
  return error instanceof ProjectModuleUnavailableError || (error instanceof Error && error.name === 'ProjectModuleUnavailableError');
}

/** A project plugin: its ID and version, and `create`, which makes a fresh module instance for a record. */
export interface ProjectPluginFactory extends ProjectPluginReference {
  /**
   * Must return a fresh, exclusively owned instance, even when replacing the
   * same stable ID. Throw {@link ProjectModuleUnavailableError} to leave the
   * module unresolved.
   */
  create(request: ProjectFactoryRequest): ProjectModuleInstance | Promise<ProjectModuleInstance>;
}
/**
 * What a runtime's `connect` receives for a connection its modules cannot make
 * themselves: the record, both instances, the context and an abort signal.
 */
export interface ProjectConnectionRequest {
  readonly connection: ProjectConnectionRecord;
  readonly from: ProjectModuleInstance;
  readonly to: ProjectModuleInstance;
  readonly context: ModuleContext;
  readonly signal: AbortSignal;
}
/** Adapters explicitly opt in to domain signals; undefined means retained unresolved. */
export type ProjectConnector = (request: ProjectConnectionRequest) => ConnectionLease | undefined | Promise<ConnectionLease | undefined>;
/**
 * Options of `ModuleProjectRuntime`: the borrowed audio environment, the plugins,
 * the destination, and how it connects, preloads and resolves assets.
 */
export interface ProjectRuntimeOptions {
  /** Borrowed environment/context. Disposing a project never closes it. */
  readonly audio: ModuleAudioEnvironment;
  readonly plugins: ProjectPluginLookup;
  readonly destination?: () => AudioNode | undefined;
  /**
   * The outside of the project (DEC-100): what its top-level inlet and
   * outlet modules reach, as a nested component's reach its shell. A host
   * that is itself a plugin — a Web Audio Module — lends its own audio input,
   * its notes and its output here. Borrowed; a nested component still lends
   * its contents its own.
   */
  readonly boundary?: ComponentBoundary;
  readonly resolveAsset?: (asset: ProjectAssetReference, signal: AbortSignal) => unknown | Promise<unknown>;
  readonly connect?: ProjectConnector;
  /**
   * Told what failed without failing the call: a module or route that could
   * not be let go or started, and a module an edit made again without what
   * the project had changed in it, because it refused that.
   */
  readonly onCleanupError?: (error: unknown) => void;
  /**
   * Preload the active graph's Session as members join it (DEC-069,
   * DEC-094): the runtime owns that Session, so its players' sound,
   * parameters and inserts are real before the first play. `true`, or the
   * options of {@link keepProjectSessionPreloaded}.
   */
  readonly preload?: boolean | ProjectPreloadOptions;
}
/** How a runtime preloads its Session. */
export interface ProjectPreloadOptions {
  /** A failure that is a moment, not an error (a member not ready yet): the preload is asked again shortly, at most twenty times. */
  readonly transient?: (error: unknown) => boolean;
  /** Where a preload that failed is reported; by default the runtime's `onCleanupError`, else nowhere. */
  readonly onError?: (error: unknown) => void;
}
/** Where a runtime finds the factory for a plugin ID and version, such as a `ProjectPluginRegistry`. */
export interface ProjectPluginLookup { get(id: string, version: string): ProjectPluginFactory | undefined }
/** Why part of a project did not resolve: its kind, its ID and the reason. */
export interface ProjectDiagnostic {
  readonly kind: 'module' | 'context' | 'connection' | 'modulation' | 'macro' | 'automation';
  readonly id: string;
  readonly reason: string;
}
/** A module as a running project holds it: its record, whether it is ready, its ports, and its audio owner. */
export interface ProjectRuntimeModule {
  readonly record: ProjectModuleRecord;
  readonly status: 'ready' | 'unresolved';
  readonly ports: readonly ProjectPortDescriptor[];
  /** Effective audio owner established by the context's destination/admission, inherited through organizational scopes. */
  readonly defaultOwnerModuleId?: string;
  readonly diagnostic?: string;
}
/**
 * A running project's state: the project and its revision, whether it is restoring
 * or disposed, its modules, and what did not resolve.
 */
export interface ProjectRuntimeSnapshot {
  readonly project?: ModuleProject;
  readonly revision: number;
  readonly restoring: boolean;
  readonly disposed: boolean;
  readonly modules: readonly ProjectRuntimeModule[];
  readonly unresolved: readonly ProjectDiagnostic[];
}
/** Options of `ModuleProjectRuntime.restore`: an abort signal, and whether to play once restored. */
export interface ProjectRestoreOptions {
  readonly signal?: AbortSignal;
  /** Restore remains paused by default; the caller owns any user-gesture resume policy. */
  readonly play?: boolean;
}
/** What a restore ended in: committed or cancelled, with the snapshot. */
export interface ProjectRestoreResult {
  readonly status: 'committed' | 'cancelled';
  readonly snapshot: ProjectRuntimeSnapshot;
}
/** Where an edited document comes from (DEC-186). */
export interface ProjectUpdateOptions {
  /**
   * The document the edit was made from: what the edited one says otherwise is
   * the edit's. Default: the last whole document the runtime was given, by
   * `restore` or `update`, or gave, by `exportProject`; a snapshot is none.
   */
  readonly from?: ModuleProject;
}
/** What an update changed (DEC-186): the modules made or made again, and those that left. */
export interface ProjectUpdateResult {
  readonly snapshot: ProjectRuntimeSnapshot;
  readonly made: readonly string[];
  readonly removed: readonly string[];
}
/** Borrowed current resources; disposal stays with ModuleProjectRuntime. */
export interface ProjectRuntimeResources {
  readonly context: ModuleContext;
  readonly session: SessionTransport;
  module(id: string): ModuleHandle | undefined;
}
