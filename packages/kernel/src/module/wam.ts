import {AudioOutputPort} from './audio-port';
import {createCapabilityKey, ModuleCapabilities, type CapabilityKey} from './capability';
import {routeModuleOutput, type ModuleContext} from './context';
import type {ConnectionLease} from './lease';
import {NoteInputPort, type NoteOutputPort} from './note-port';
import {noteAudioTime} from './note-time';
import {ParamHandle, ParamSurface} from './parameter';
import type {ModuleHandle} from './registry';
import {
  ProjectModuleUnavailableError,
  type ProjectFactoryRequest, type ProjectJsonObject, type ProjectModuleInstance, type ProjectPluginFactory, type ProjectPortDescriptor,
} from './project-types';

// ============================================================================
// Web Audio Modules 2.0 as project modules (DEC-078): the web's counterpart of
// VST and AU plugins in Max. The adapter speaks the WAM 2 API structurally, so
// the packages depend on no WAM library; the application supplies the host
// group (from `@webaudiomodules/sdk`) and decides which plugin URLs it trusts.
// A WAM's code runs in the page and its processor in the AudioWorklet.
// ============================================================================

/** The parameter description a WAM node reports. */
export interface WamParameterInfoLike {
  readonly id: string;
  readonly label?: string;
  readonly type?: 'float' | 'int' | 'boolean' | 'choice';
  readonly defaultValue: number;
  readonly minValue: number;
  readonly maxValue: number;
  readonly discreteStep?: number;
  readonly exponent?: number;
  readonly units?: string;
}

/** The part of a `WamNode` the adapter uses. */
export interface WamNodeLike extends AudioNode {
  getParameterInfo(...ids: string[]): Promise<Readonly<Record<string, WamParameterInfoLike>>>;
  getParameterValues(normalized?: boolean, ...ids: string[]): Promise<Readonly<Record<string, {readonly value: number}>>>;
  setParameterValues(values: Readonly<Record<string, {id: string; value: number; normalized: boolean}>>): Promise<void>;
  getState?(): Promise<unknown>;
  setState?(state: unknown): Promise<void>;
  scheduleEvents(...events: readonly {type: 'wam-midi'; time: number; data: {bytes: readonly [number, number, number]}}[]): void;
  destroy?(): void;
}

/** The part of a `WebAudioModule` instance the adapter uses. */
export interface WamInstanceLike {
  readonly audioNode: WamNodeLike;
  readonly descriptor?: {readonly name?: string; readonly hasAudioInput?: boolean; readonly hasAudioOutput?: boolean; readonly hasMidiInput?: boolean};
  createGui?(): Promise<Element>;
  destroyGui?(gui: Element): void;
}

/** A WAM module's default export. */
export interface WamConstructorLike {
  createInstance(groupId: string, context: BaseAudioContext, initialState?: unknown): Promise<WamInstanceLike>;
}

/** Options of `wamPlugin`: its plugin ID, the host group of each AudioContext, and which module URLs it may load. */
export interface WamPluginOptions {
  /** Plugin ID. Defaults to `webmusic.wam`. */
  readonly id?: string;
  /**
   * The host group of an AudioContext, from `initializeWamHost(context)` of
   * `@webaudiomodules/sdk`. Called once per AudioContext, and again only after it failed.
   */
  readonly hostGroup: (context: BaseAudioContext) => string | Promise<string>;
  /** Load a WAM module by URL. Defaults to a dynamic `import()` of the URL. */
  readonly load?: (url: string) => Promise<WamConstructorLike>;
  /** Accept or refuse a URL before loading it. Defaults to accepting any http(s) URL. */
  readonly allow?: (url: string) => boolean;
}

/** What a WAM module lends its editor: the instance and its own GUI. */
export interface WamModule {
  readonly instance: WamInstanceLike;
  readonly name: string;
  /** Create the plugin's own interface; destroy it with `destroyGui`. Undefined when the plugin has none. */
  createGui(): Promise<Element> | undefined;
  destroyGui(gui: Element): void;
}

/** The capability a Web Audio Module's module lends: the plugin instance with its own GUI. */
export const WAM_MODULE: CapabilityKey<WamModule> = /* @__PURE__ */ createCapabilityKey<WamModule>('webmusic.wam-module', {shared: true});

async function defaultLoad(url: string): Promise<WamConstructorLike> {
  const module = await import(/* @vite-ignore */ url) as {default?: WamConstructorLike};
  if (!module.default || typeof module.default.createInstance !== 'function') throw new ProjectModuleUnavailableError(`${url} is not a Web Audio Module.`);
  return module.default;
}

const MIDI_AXIS = 'audio-context-seconds';

/**
 * A plugin's note input: each note as MIDI, at its time on the audio clock.
 * What was sent to a plugin cannot be taken back, and MIDI names a note by its
 * pitch alone. So a note that was begun is ended once, and never before it
 * begins, and the end of one that was not begun is not sent.
 */
function wamNotes(node: WamNodeLike, audio: BaseAudioContext, context: ModuleContext): NoteInputPort {
  /** The notes not ended yet, by their producer, since two may use the same labels. */
  const begun = new Map<NoteOutputPort | undefined, Map<string, {readonly time: number; readonly pitch: number}>>();
  const send = (time: number, ...bytes: readonly [number, number, number]) => node.scheduleEvents({type: 'wam-midi', time, data: {bytes}});
  return new NoteInputPort({
    accept(event, producer) {
      const {session} = context, now = audio.currentTime, key = `${event.sourceId}\u0000${event.occurrenceId}`;
      const notes = begun.get(producer) ?? new Map<string, {readonly time: number; readonly pitch: number}>();
      // A scheduled note plays at its time, and any other at once.
      const scheduled = event.axis === MIDI_AXIS || event.axis === 'session-seconds' && session !== undefined;
      const at = scheduled ? noteAudioTime(event, {session, audio: () => audio}) : now;
      if (event.gate === 'on') {
        if (at === undefined) return; // The Session does not come to it.
        const time = Math.max(now, at), pitch = Math.max(0, Math.min(127, Math.round(event.pitch.midi)));
        begun.set(producer, notes.set(key, {time, pitch}));
        send(time, 0x90, pitch, Math.max(1, Math.round(event.velocity * 127)));
        return;
      }
      const note = notes.get(key);
      if (!note) return;
      notes.delete(key);
      // One taken back ends at once: on the Session's axis it names its own place, which the Session may come to again.
      const end = event.gate === 'cancel' && event.axis === 'session-seconds' ? now : at ?? now;
      send(Math.max(now, note.time, end), 0x80, note.pitch, 0);
    },
    disconnect: producer => { begun.delete(producer); },
  }, {id: 'notes'});
}

/**
 * A project plugin that runs Web Audio Modules. A record's `config.url` names
 * the WAM; `config.state`, when present, is passed to `createInstance` and
 * refreshed from the plugin after parameter changes. The module has an
 * `input` and an `output` when the plugin declares audio in and out, a
 * `notes` input when it takes MIDI, and one parameter per WAM parameter.
 * A plugin that cannot load leaves the module unresolved with the reason.
 */
export function wamPlugin(options: WamPluginOptions): ProjectPluginFactory {
  const groups = new WeakMap<BaseAudioContext, Promise<string>>();
  const allow = options.allow ?? (url => /^https?:\/\//i.test(url) || url.startsWith('/') || url.startsWith('./'));
  return Object.freeze({
    id: options.id ?? 'webmusic.wam',
    version: '1.0.0',
    async create(request: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
      const {record, context, signal} = request;
      const url = typeof record.config.url === 'string' ? record.config.url : '';
      if (!url) throw new ProjectModuleUnavailableError('Give the Web Audio Module a URL.');
      if (!allow(url)) throw new ProjectModuleUnavailableError(`This page does not load Web Audio Modules from ${url}.`);
      const audio = context.audio.prepare();
      let instance: WamInstanceLike;
      try {
        let group = groups.get(audio);
        if (!group) {
          group = Promise.resolve(options.hostGroup(audio));
          groups.set(audio, group);
          // A failed one is forgotten, so that restoring again asks again.
          group.catch(() => { groups.delete(audio); });
        }
        const constructor = await (options.load ?? defaultLoad)(url);
        signal.throwIfAborted();
        instance = await constructor.createInstance(await group, audio, record.config.state);
      } catch (error) {
        // Only the signal says that the restoration was cancelled: a worklet the page refuses to load is an AbortError too.
        if (signal.aborted) throw error;
        throw new ProjectModuleUnavailableError(`The Web Audio Module did not load: ${error instanceof Error ? error.message : String(error)}`, {cause: error});
      }
      const node = instance.audioNode;
      const destroy = () => { try { node.disconnect(); } catch { /* Already detached. */ } try { node.destroy?.(); } catch { /* Best effort. */ } };
      try {
        signal.throwIfAborted();
        const info = await node.getParameterInfo();
        const values = await node.getParameterValues(false).catch(() => ({} as Record<string, {value: number}>));
        signal.throwIfAborted();
        let state = record.config.state;
        const refreshState = () => { void node.getState?.().then(next => { try { state = JSON.parse(JSON.stringify(next ?? null)); } catch { /* Keep the last state that was data. */ } }, () => {}); };
        const handles = Object.values(info).map(param => {
          const min = Number(param.minValue), max = Number(param.maxValue);
          const integer = param.type === 'int' || param.type === 'boolean' || param.type === 'choice';
          return new ParamHandle({
            id: param.id, label: param.label || param.id, unit: param.units || (integer ? 'step' : 'value'),
            range: {min, max}, defaultValue: Number(param.defaultValue),
            ...(integer ? {step: 1} : param.discreteStep ? {step: param.discreteStep} : {}),
            // An exponent of 1 is a straight line, the WAM default; a curved one is shown by ratio where the range allows.
            ...(param.exponent !== undefined && param.exponent !== 0 && param.exponent !== 1 && min > 0 ? {scale: 'logarithmic' as const} : {}),
          }, {
            baseValue: values[param.id]?.value ?? Number(param.defaultValue),
            apply: value => { void node.setParameterValues({[param.id]: {id: param.id, value, normalized: false}}).then(refreshState, () => {}); },
          });
        });
        const params = new ParamSurface(handles);
        const descriptor = instance.descriptor ?? {};
        const output = descriptor.hasAudioOutput === false ? undefined : new AudioOutputPort(node, {id: 'output'});
        const notes = descriptor.hasMidiInput ? wamNotes(node, audio, context) : undefined;
        const lend: WamModule = Object.freeze({
          instance, name: descriptor.name || url,
          createGui: () => instance.createGui?.(),
          destroyGui: (gui: Element) => { try { instance.destroyGui?.(gui); } catch { /* The plugin's own view. */ } },
        });
        let route: ConnectionLease | undefined;
        let disposed = false;
        const module: ModuleHandle = {
          id: record.id, params,
          capabilities: new ModuleCapabilities().with(WAM_MODULE, lend),
          ports: () => notes ? [notes] : [],
          getPort: id => id === 'output' ? output : undefined,
          prepare: () => { if (!disposed && output && !route) route = routeModuleOutput(context, module, output); },
        };
        const registration = context.registry.register(module);
        const ports: ProjectPortDescriptor[] = [
          ...(descriptor.hasAudioInput === false ? [] : [{id: 'input', label: 'audio in', kind: 'audio' as const, direction: 'input' as const}]),
          ...(notes ? [{id: 'notes', label: 'notes', kind: 'note' as const, direction: 'input' as const}] : []),
          ...(output ? [{id: 'output', label: 'audio out', kind: 'audio' as const, direction: 'output' as const}] : []),
        ];
        return {
          module, ports,
          getInput: id => id === 'input' && descriptor.hasAudioInput !== false ? node : undefined,
          exportConfig: () => ({...record.config, ...(state === undefined ? {} : {state: state as ProjectJsonObject})}),
          dispose: () => {
            if (disposed) return;
            disposed = true;
            registration.release();
            route?.release();
            notes?.dispose();
            output?.dispose();
            for (const handle of handles) handle.dispose();
            destroy();
          },
        };
      } catch (error) { destroy(); throw error; }
    },
  });
}
