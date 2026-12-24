import {
  ProjectModuleUnavailableError,
  type ProjectFactoryRequest, type ProjectModuleInstance, type ProjectPluginFactory, type ProjectPortDescriptor,
} from '../module/project-types';
import {resolveProcessorDefinition, type ProcessorDefinition, type ResolvedProcessorDefinition} from './definition';
import {createProcessorModule, type ProcessorNodeFactory} from './module';
import {isProcessorPrepared, prepareProcessor, type ProcessorSource, type ProcessorWasmSource} from './prepare';

/** The ports a project sees on a processor's module: its audio inputs, its note input and its audio outputs. */
function portsOf(resolved: ResolvedProcessorDefinition): readonly ProjectPortDescriptor[] {
  return Object.freeze([
    ...resolved.audioInputs.map(port => Object.freeze({id: port.id, kind: 'audio' as const, direction: 'input' as const})),
    ...(resolved.noteInput ? [Object.freeze({id: 'notes', kind: 'note' as const, direction: 'input' as const})] : []),
    ...(resolved.messageInput ? [Object.freeze({id: 'messages', kind: 'message' as const, direction: 'input' as const})] : []),
    ...resolved.audioOutputs.map(port => Object.freeze({id: port.id, kind: 'audio' as const, direction: 'output' as const})),
    ...(resolved.messageOutput ? [Object.freeze({id: 'reports', kind: 'message' as const, direction: 'output' as const})] : []),
  ]);
}

/**
 * Options of `processorPlugin`: where to load the processor when a context has not
 * prepared it, and how its node is made.
 */
export interface ProcessorPluginOptions {
  /**
   * Where to load the processor when a project restores it into a context
   * where it is not yet prepared. Without it, the processor must already be
   * prepared there; otherwise the module stays unresolved.
   */
  readonly source?: ProcessorSource;
  readonly createNode?: ProcessorNodeFactory;
  /** Author-defined observations from any instance, with its module ID. */
  readonly onReport?: (moduleId: string, data: unknown) => void;
  /**
   * A processor that stopped on the audio thread — its `process` threw — with
   * its module ID, once for each instance. The module stays in the graph,
   * silent, and its `state` is `error`. Also what an instance goes on after: a
   * `MessageStackOverflowError` when its messages feed back into themselves.
   */
  readonly onError?: (error: Error, moduleId: string) => void;
}

/** Tell `report` what goes wrong beside the processor of the module `id`. */
const reportTo = (report: ((error: Error, moduleId: string) => void) | undefined, id: string) =>
  report && ((error: unknown) => report(error instanceof Error ? error : new Error(String(error)), id));

/** Tell `report` once when `module` fails on the audio thread. The module's `dispose` ends the subscription. */
function reportFailure(module: ReturnType<typeof createProcessorModule>, id: string, report: ((error: Error, moduleId: string) => void) | undefined): void {
  if (!report) return;
  let told = false;
  module.subscribe(() => {
    if (told || module.state !== 'error') return;
    told = true;
    try { report(new Error(`Processor ${id} stopped on the audio thread: ${module.error ?? 'unknown error'}`), id); } catch { /* A report never stops a module. */ }
  });
}

/**
 * A project plugin for one processor definition, registered under the
 * definition's `id` and `version`. Each module record becomes a processor
 * module in its context: the record's `config` is handed to the processor's
 * `create`, saved parameters restore through the module's parameter surface,
 * the first output follows the context's default route, and notes and audio
 * connect through its ports.
 *
 * When the processor cannot be prepared in the project's audio context — no
 * `source` and not prepared, `AudioWorklet` unavailable, or the load fails —
 * the module stays unresolved with the reason, and its record, parameters
 * and connections are kept for the next restore. A project saved with a
 * different processor version finds no plugin and stays unresolved too.
 */
export function processorPlugin(
  definition: ProcessorDefinition | ResolvedProcessorDefinition,
  options: ProcessorPluginOptions = {},
): ProjectPluginFactory {
  const resolved = resolveProcessorDefinition(definition);
  const ports = portsOf(resolved);
  return Object.freeze({
    id: resolved.id,
    version: resolved.version,
    async create({record, context, signal}: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
      const audio = context.audio.prepare();
      if (!isProcessorPrepared(audio, resolved)) {
        if (!options.source) {
          throw new ProjectModuleUnavailableError(`Processor ${resolved.name} is not prepared in this audio context and the plugin has no source.`);
        }
        try {
          await prepareProcessor(audio, resolved, options.source);
        } catch (error) {
          if (signal.aborted) throw error;
          const reason = error instanceof Error ? error.message : String(error);
          throw new ProjectModuleUnavailableError(`Processor ${resolved.name} could not be prepared: ${reason}`, {cause: error});
        }
      }
      if (signal.aborted) throw signal.reason ?? new Error('Project restoration was aborted.');
      const module = createProcessorModule(context, resolved, {
        id: record.id,
        config: record.config,
        createNode: options.createNode,
        onReport: options.onReport ? data => options.onReport!(record.id, data) : undefined,
        onCleanupError: reportTo(options.onError, record.id),
      });
      reportFailure(module, record.id, options.onError);
      return {
        module,
        ports,
        getInput: name => module.getInput(name)?.node,
        dispose: () => module.dispose(),
      };
    },
  });
}

// --- a processor a project carries ------------------------------------------------

/** The module type of a processor restored from a project's own options and asset (DEC-100). */
export const PROCESSOR_MODULE_TYPE = 'webmusic.processor';
/** The asset role of its worklet module. */
export const PROCESSOR_WORKLET_ROLE = 'worklet';
/** The asset role of its WebAssembly binary, when its definition declares one. */
export const PROCESSOR_WASM_ROLE = 'wasm';
const PROCESSOR_MODULE_VERSION = '1.0.0';

/** Options of `projectProcessorPlugin`: how a node is made, and where an instance's reports and failures go. */
export interface ProjectProcessorPluginOptions {
  readonly createNode?: ProcessorNodeFactory;
  /** Author-defined observations from any instance, with its module ID. */
  readonly onReport?: (moduleId: string, data: unknown) => void;
  /** A processor that stopped on the audio thread, once for each instance, and messages that feed back into themselves, with the module ID; see `ProcessorPluginOptions.onError`. */
  readonly onError?: (error: Error, moduleId: string) => void;
  /**
   * Turn a worklet module's source text into a URL `audioWorklet.addModule`
   * can load. Defaults to a Blob URL, kept for the page's life: a registered
   * worklet module cannot be unloaded.
   */
  readonly moduleUrl?: (text: string) => string;
}

/**
 * A stable version for a processor from its source text: the same text gives
 * the same version, and any change another. A processor is registered once in
 * an audio context under `id@version` and cannot be replaced there, so an
 * editor that reloads authored code gives each text its own version, in the
 * definition it saves and in the worklet module it builds.
 */
export function processorSourceVersion(text: string): string {
  if (typeof text !== 'string') throw new TypeError('A processor source is text.');
  // Two FNV-1a passes with different offsets: 64 bits, enough to tell one edit of a file from the next.
  let low = 0x811c9dc5, high = 0xcbf29ce4;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    low = Math.imul(low ^ code, 0x01000193) >>> 0;
    high = Math.imul(high ^ (code + index), 0x01000193) >>> 0;
  }
  return `h${high.toString(16).padStart(8, '0')}${low.toString(16).padStart(8, '0')}`;
}

const blobUrls = new Map<string, string>();
function blobUrl(text: string): string {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('A worklet module given as text needs Blob URLs, or a `moduleUrl` option.');
  }
  return URL.createObjectURL(new Blob([text], {type: 'text/javascript'}));
}

/**
 * The project plugin of `webmusic.processor` (DEC-100): a processor a project
 * carries itself, so authored DSP is saved, shared and exported with the
 * component that uses it and needs no plugin written for it.
 *
 * | In the module record | Holds |
 * | --- | --- |
 * | `config.definition` | The `ProcessorDefinition`, as plain data |
 * | `config.options` | What the processor's `create` receives as its config; `{}` when absent |
 * | `assets.worklet` | The worklet module: a script that imports nothing and calls `defineProcessor` with the same definition |
 * | `assets.wasm` | The WebAssembly binary, when the definition declares `wasm` |
 *
 * The host's asset resolver gives the worklet as its source text, a `Blob` of
 * it, or a `URL` to load; a project string holds 65,536 characters, which is
 * why the code is an asset and not an option. The binary is whatever
 * `ProcessorSource.wasm` accepts. The module's ports, parameters, saved
 * values and routing are a processor module's.
 *
 * A record whose definition does not read, whose asset is missing or does
 * not load, or whose worklet registers another name than `id@version` stays
 * unresolved with the reason, and keeps its config, parameters and cords for
 * the next restore. Processor code runs on the audio thread of the page that
 * opens the project: a host opens only code it trusts.
 */
export function projectProcessorPlugin(options: ProjectProcessorPluginOptions = {}): ProjectPluginFactory {
  const unavailable = (record: {readonly id: string}, reason: string, cause?: unknown) =>
    new ProjectModuleUnavailableError(`Processor ${record.id} ${reason}`, cause === undefined ? undefined : {cause});
  const message = (error: unknown) => error instanceof Error ? error.message : String(error);
  return Object.freeze({
    id: PROCESSOR_MODULE_TYPE,
    version: PROCESSOR_MODULE_VERSION,
    async create({record, context, signal, asset, resolveAsset}: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
      let resolved: ResolvedProcessorDefinition;
      try { resolved = resolveProcessorDefinition(record.config.definition as unknown as ProcessorDefinition); }
      catch (error) { throw unavailable(record, `has a definition that does not read: ${message(error)}`, error); }
      const audio = context.audio.prepare();
      if (!isProcessorPrepared(audio, resolved)) {
        if (!asset(PROCESSOR_WORKLET_ROLE)) throw unavailable(record, `names no ${PROCESSOR_WORKLET_ROLE} asset.`);
        if (resolved.wasm && !asset(PROCESSOR_WASM_ROLE)) throw unavailable(record, `declares wasm and names no ${PROCESSOR_WASM_ROLE} asset.`);
        try {
          const loaded = await resolveAsset(PROCESSOR_WORKLET_ROLE);
          const text = typeof loaded === 'string' ? loaded : typeof Blob !== 'undefined' && loaded instanceof Blob ? await loaded.text() : undefined;
          let module: string | URL;
          if (text !== undefined) {
            if (!text.trim()) throw new TypeError('its worklet module is empty.');
            // One URL for one text: another text under the same name is another file to load.
            const key = `${resolved.name}:${processorSourceVersion(text)}`;
            module = blobUrls.get(key) ?? (options.moduleUrl ?? blobUrl)(text);
            blobUrls.set(key, String(module));
          } else if (typeof URL !== 'undefined' && loaded instanceof URL) module = loaded;
          else throw new TypeError('its worklet asset must resolve to source text, a Blob or a URL.');
          const wasm = resolved.wasm ? await resolveAsset(PROCESSOR_WASM_ROLE) as ProcessorWasmSource : undefined;
          await prepareProcessor(audio, resolved, {module, ...(wasm !== undefined ? {wasm} : {})});
        } catch (error) {
          if (signal.aborted) throw error;
          throw unavailable(record, `could not be prepared: ${message(error)}`, error);
        }
      }
      if (signal.aborted) throw signal.reason ?? new Error('Project restoration was aborted.');
      const config = record.config.options;
      let module: ReturnType<typeof createProcessorModule>;
      try {
        module = createProcessorModule(context, resolved, {
          id: record.id,
          config: config !== null && typeof config === 'object' && !Array.isArray(config) ? config : {},
          createNode: options.createNode,
          onReport: options.onReport ? data => options.onReport!(record.id, data) : undefined,
          onCleanupError: reportTo(options.onError, record.id),
        });
      } catch (error) {
        // The worklet loaded and registered something else, or nothing: the name a node is made by is not there.
        throw unavailable(record, `could not be made as ${resolved.name}; its worklet module must register that name: ${message(error)}`, error);
      }
      reportFailure(module, record.id, options.onError);
      return {
        module,
        ports: portsOf(resolved),
        getInput: name => module.getInput(name)?.node,
        dispose: () => module.dispose(),
      };
    },
  });
}
