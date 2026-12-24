// A component as a Web Audio Module (DEC-100): the same project that runs
// as a page element, behind the WAM 2 interface a plugin host speaks. Its
// published parameters are the plugin's parameters, the audio a host feeds
// it reaches the audio inlets of its own level, the notes a host schedules
// reach its note inlets, the controllers, bends, program changes and
// pressures a host sends reach its bindings and mappings, and what it plays
// leaves through the plugin's node. The plugin listens to no MIDI input
// itself: in a host, the host has the devices.
//
// The adapter speaks WAM 2 structurally, as Kernel's `wamPlugin` hosts one,
// so the packages depend on no WAM library. A native plugin format — VST3,
// Audio Unit — is not this: a Web Audio graph does not run on a native
// host's audio thread.
//
// Ownership: each instance owns its two boundary nodes, its audio
// environment over the host's AudioContext, the element its interface is
// mounted in and the mounted component, and releases them in
// `audioNode.destroy()`. The AudioContext is the host's.

import {
  AudioOutputPort, ModuleAudioEnvironment, NoteOutputPort, PublishedParameter, isWholeParameter,
  type BoundaryInlet, type BoundaryOutlet, type ComponentBoundary, type NoteEvent, type ParamHandle, type PublishedParameterOptions,
  type WamConstructorLike, type WamInstanceLike, type WamNodeLike, type WamParameterInfoLike,
} from '@webmusic/kernel/module';
import {midiControlEvent} from './devices';
import {projectManifest, type ComponentPort} from './manifest';
import {mountComponent, type ComponentHandle, type MountComponentOptions} from './mount';
import {readComponentProject} from './saved-form';

/**
 * Options of `createComponentWam`: the plugin's name, vendor and version as a host
 * shows them, with the options of `mountComponent` but those a WAM host decides.
 */
export interface ComponentWamOptions extends Omit<MountComponentOptions, 'audio' | 'destination' | 'boundary' | 'place' | 'midiControls'> {
  /** The plugin's name in a host. Defaults to the project's ID. */
  readonly name?: string;
  /** Defaults to `WebMusic`. */
  readonly vendor?: string;
  /** The plugin's own version. Defaults to `1.0.0`. */
  readonly version?: string;
  /** A stable identifier for hosts that save sessions. Defaults to `webmusic.component.<project id>`. */
  readonly identifier?: string;
  /**
   * The one context whose inlet and outlet modules are the plugin's ports
   * and whose published parameters are its parameters, where that context is
   * part of the project's own level; by default the whole of that level, as
   * `projectManifest` reads it.
   */
  readonly context?: string;
}

/** What a WAM host reads of a plugin before it makes one. */
export interface ComponentWamDescriptor {
  readonly name: string;
  readonly vendor: string;
  readonly version: string;
  readonly apiVersion: '2.0.0';
  readonly identifier: string;
  readonly description: string;
  readonly isInstrument: boolean;
  readonly hasAudioInput: boolean;
  readonly hasAudioOutput: boolean;
  readonly hasMidiInput: boolean;
  readonly hasMidiOutput: boolean;
  readonly hasAutomationInput: boolean;
  readonly hasAutomationOutput: boolean;
  readonly hasMpeInput: boolean;
  readonly hasMpeOutput: boolean;
  readonly hasOscInput: boolean;
  readonly hasOscOutput: boolean;
  readonly hasSysexInput: boolean;
  readonly hasSysexOutput: boolean;
}

/** One parameter as a WAM host reads it, with an enum's choices. */
export interface ComponentWamParameterInfo extends WamParameterInfoLike {
  readonly normalize: (value: number) => number;
  readonly denormalize: (value: number) => number;
  readonly choices?: readonly string[];
}

/** The plugin's node: a `WamNode`, with what the adapter adds for a host that knows it. */
export interface ComponentWamNode extends WamNodeLike {
  readonly groupId: string;
  readonly moduleId: string;
  readonly instanceId: string;
  /** The mounted component: its runtime, its published parameters, `save()`. */
  readonly component: ComponentHandle;
  getParameterInfo(...ids: string[]): Promise<Readonly<Record<string, ComponentWamParameterInfo>>>;
  getParameterValues(normalized?: boolean, ...ids: string[]): Promise<Readonly<Record<string, {readonly id: string; readonly value: number; readonly normalized: boolean}>>>;
  getState(): Promise<{readonly params: Readonly<Record<string, number>>}>;
  setState(state: unknown): Promise<void>;
  getCompensationDelay(): Promise<number>;
  clearEvents(): void;
  connectEvents(): void;
  disconnectEvents(): void;
  destroy(): void;
}

/**
 * One instance of a component's Web Audio Module, as a WAM host holds it: its IDs,
 * descriptor, context, audio node, state and interface.
 */
export interface ComponentWamInstance extends WamInstanceLike {
  readonly isWebAudioModule: true;
  readonly groupId: string;
  readonly moduleId: string;
  readonly instanceId: string;
  readonly name: string;
  readonly vendor: string;
  readonly descriptor: ComponentWamDescriptor;
  readonly audioContext: BaseAudioContext;
  readonly audioNode: ComponentWamNode;
  readonly initialized: boolean;
  /** The element the component's interface is mounted in; the same one each time. */
  createGui(): Promise<Element>;
  /** Take the interface off the page. The component keeps running until `audioNode.destroy()`. */
  destroyGui(gui: Element): void;
}

/**
 * The class `createComponentWam` returns: a WAM constructor whose `descriptor`
 * says what the plugin is before any instance, and whose `createInstance` makes
 * one.
 */
export interface ComponentWamConstructor extends WamConstructorLike {
  readonly isWebAudioModuleConstructor: true;
  /** What the plugin is, before any instance: its name, and which ports the project gives it. */
  readonly descriptor: ComponentWamDescriptor;
  createInstance(groupId: string, context: BaseAudioContext, initialState?: unknown): Promise<ComponentWamInstance>;
}

const NUMBER = /\d+/;
const indexOf = (port: ComponentPort): number => Number(NUMBER.exec(port.id)?.[0] ?? 0);
let instances = 0;

/**
 * A component as a Web Audio Module (DEC-100, PARAM-A12): the default
 * export a WAM host imports. Each instance runs `project` in the host's
 * AudioContext and is the project's own outside:
 *
 * | The plugin's | Is the project's |
 * | --- | --- |
 * | Audio input | Every audio inlet of its own level |
 * | Audio output | Every audio outlet of its own level, and whatever plays to the default route |
 * | MIDI notes scheduled by the host | Every note inlet of its own level |
 * | MIDI controllers, bends, program changes and pressures from the host | Its bindings and mappings, when the event arrives |
 * | Parameters | The parameters it publishes: range, unit, type and choices |
 * | State | The values of those parameters |
 * | Interface | Its presentation, as `mountComponent` shows it |
 *
 * `options` are `mountComponent`'s, less what the plugin supplies itself.
 * The class needs a `document`, since the component's interface is part of
 * it; a host that never calls `createGui()` shows none.
 */
export function createComponentWam(input: unknown, options: ComponentWamOptions = {}): ComponentWamConstructor {
  const project = readComponentProject(input);
  const manifest = projectManifest(project, options.context);
  const inlets = manifest.ports.filter(port => port.direction === 'input'), outlets = manifest.ports.filter(port => port.direction === 'output');
  const noteInlets = inlets.filter(port => port.family === 'note'), audioInlets = inlets.filter(port => port.family === 'audio');
  const descriptor: ComponentWamDescriptor = Object.freeze({
    name: options.name ?? project.id, vendor: options.vendor ?? 'WebMusic', version: options.version ?? '1.0.0', apiVersion: '2.0.0',
    identifier: options.identifier ?? `webmusic.component.${project.id}`, description: '',
    // An instrument makes sound from notes alone.
    isInstrument: noteInlets.length > 0 && audioInlets.length === 0,
    hasAudioInput: audioInlets.length > 0, hasAudioOutput: true, hasMidiInput: noteInlets.length > 0, hasMidiOutput: false,
    hasAutomationInput: manifest.parameters.length > 0, hasAutomationOutput: false,
    hasMpeInput: false, hasMpeOutput: false, hasOscInput: false, hasOscOutput: false, hasSysexInput: false, hasSysexOutput: false,
  });
  const {name: _name, vendor: _vendor, version: _version, identifier: _identifier, context: _context, ...mounting} = options;

  async function createInstance(groupId: string, context: BaseAudioContext, initialState?: unknown): Promise<ComponentWamInstance> {
    if (!context || typeof context.createGain !== 'function') throw new TypeError('A Web Audio Module is made in an AudioContext.');
    const instanceId = `${descriptor.identifier}#${++instances}`;
    // The node a host connects to and from: its input, with `connect` handed on to the output.
    const input = context.createGain(), feed = context.createGain(), output = context.createGain();
    input.connect(feed);
    const unfeed = input.disconnect.bind(input) as (node: AudioNode) => void;
    const outward = output.connect.bind(output) as AudioNode['connect'], apart = output.disconnect.bind(output) as AudioNode['disconnect'];
    const audioIn = new AudioOutputPort(feed, {id: 'input'});
    const noteIn = new NoteOutputPort({id: 'midi'});
    const held = new Map<string, string>();
    let pressed = 0;
    const boundary: ComponentBoundary = {
      inlet(index): BoundaryInlet | undefined {
        const port = inlets.find(item => indexOf(item) === index);
        if (port?.family === 'audio') return {kind: 'audio', audio: audioIn};
        if (port?.family === 'note') return {kind: 'note', notes: noteIn};
        return undefined;
      },
      outlet(index): BoundaryOutlet | undefined {
        const port = outlets.find(item => indexOf(item) === index);
        return port?.family === 'audio' ? {kind: 'audio', input: output} : undefined;
      },
    };
    const environment = new ModuleAudioEnvironment({context});
    const host = document.createElement('div');
    host.dataset.webmusicWam = descriptor.identifier;
    // The host has the devices: what it sends is handed to the project's bindings below, and no MIDI input is heard here.
    const component = mountComponent(host, project, {...mounting, label: mounting.label ?? descriptor.name, audio: environment, destination: () => output, boundary, midiControls: false});
    try { await component.ready; } catch (error) {
      component.destroy();
      environment.dispose();
      throw error;
    }

    // With one context chosen, the plugin's parameters are the ones published there.
    const published = options.context === undefined ? undefined : new Set(manifest.parameters.map(parameter => parameter.name));
    const handles = (): readonly ParamHandle[] => published ? [...component.params].filter(handle => published.has(handle.descriptor.id)) : [...component.params];
    const chosen = (ids: readonly string[]) => ids.length ? handles().filter(handle => ids.includes(handle.descriptor.id)) : handles();
    const {runtime} = component;
    /** Whether a parameter stands for what the component does now, as one published over a Session's `playing` does. */
    const isRunningState = (handle: ParamHandle): boolean => project.modules.some(record => {
      if (record.plugin.id !== PublishedParameter.type || runtime.getModule(record.id)?.params?.get(handle.descriptor.id) !== handle) return false;
      const [target] = (record.config as Partial<PublishedParameterOptions>).targets ?? [];
      return !!target && runtime.getModule(target.module)?.params?.get(target.parameter)?.descriptor.saved === false;
    });
    const span = (handle: ParamHandle) => handle.descriptor.range.max - handle.descriptor.range.min;
    const normalize = (handle: ParamHandle, value: number) => span(handle) === 0 ? 0 : (value - handle.descriptor.range.min) / span(handle);
    const denormalize = (handle: ParamHandle, value: number) => handle.descriptor.range.min + Math.min(1, Math.max(0, value)) * span(handle);
    const write = (handle: ParamHandle, value: number, normalized: boolean) => {
      if (!Number.isFinite(value) || handle.snapshot.disposed) return;
      const {min, max} = handle.descriptor.range;
      try { handle.setBaseValue(Math.min(max, Math.max(min, normalized ? denormalize(handle, value) : value))); } catch (error) { mounting.onError?.(error); }
    };
    // A seek or a start inside the project retires what was scheduled before it: a note carries the epoch it is sent in (DEC-192).
    const epoch = () => component.runtime.session?.scheduling.epoch ?? 0;
    const note = (bytes: readonly number[], time: number) => {
      const status = (bytes[0] ?? 0) & 0xf0, channel = (bytes[0] ?? 0) & 0x0f, midi = (bytes[1] ?? 0) & 0x7f, velocity = (bytes[2] ?? 0) & 0x7f;
      if (status !== 0x90 && status !== 0x80) return;
      const key = `${channel}:${midi}`;
      const on = status === 0x90 && velocity > 0;
      const base = {sourceId: instanceId, pitch: {midi}, axis: 'audio-context-seconds' as const, time, epoch: epoch()};
      const previous = held.get(key);
      // A key struck again before it was let go is let go first, so nothing is left sounding.
      if (previous !== undefined) { held.delete(key); noteIn.emit({...base, occurrenceId: previous, velocity: 0, gate: 'off'} as NoteEvent); }
      if (!on) return;
      const occurrenceId = `${instanceId}:${key}:${++pressed}`;
      held.set(key, occurrenceId);
      noteIn.emit({...base, occurrenceId, velocity: velocity / 127, gate: 'on'} as NoteEvent);
    };
    let destroyed = false;
    const node = Object.assign(input, {
      groupId, moduleId: descriptor.identifier, instanceId, component,
      connect: outward, disconnect: apart,
      async getParameterInfo(...ids: string[]) {
        return Object.fromEntries(chosen(ids).map(handle => {
          const {descriptor: param} = handle;
          const whole = isWholeParameter(param);
          const info: ComponentWamParameterInfo = {
            id: param.id, label: param.label ?? param.id,
            type: param.type === 'boolean' || param.type === 'trigger' ? 'boolean' : param.type === 'enum' ? 'choice' : param.type === 'integer' ? 'int' : 'float',
            defaultValue: param.defaultValue, minValue: param.range.min, maxValue: param.range.max,
            discreteStep: param.step ?? (whole ? 1 : 0), exponent: 1, units: param.unit,
            ...(param.choices ? {choices: [...param.choices]} : {}),
            normalize: value => normalize(handle, value), denormalize: value => denormalize(handle, value),
          };
          return [param.id, info];
        }));
      },
      async getParameterValues(normalized = false, ...ids: string[]) {
        return Object.fromEntries(chosen(ids).map(handle => {
          const value = handle.snapshot.baseValue;
          return [handle.descriptor.id, {id: handle.descriptor.id, value: normalized ? normalize(handle, value) : value, normalized}];
        }));
      },
      async setParameterValues(values: Readonly<Record<string, {id: string; value: number; normalized: boolean}>>) {
        const byId = new Map(handles().map(handle => [handle.descriptor.id, handle]));
        for (const item of Object.values(values ?? {})) {
          const handle = byId.get(item?.id);
          if (handle) write(handle, item.value, item.normalized === true);
        }
      },
      async getState() {
        return {params: Object.fromEntries(handles().filter(handle => !isRunningState(handle)).map(handle => [handle.descriptor.id, handle.snapshot.baseValue]))};
      },
      async setState(state: unknown) {
        const params = (state as {params?: unknown} | null | undefined)?.params;
        if (!params || typeof params !== 'object') return;
        const byId = new Map(handles().map(handle => [handle.descriptor.id, handle]));
        for (const [id, value] of Object.entries(params as Record<string, unknown>)) {
          const handle = byId.get(id);
          // Restoring a session fires no trigger and starts nothing.
          if (handle && typeof value === 'number' && handle.descriptor.type !== 'trigger' && !isRunningState(handle)) write(handle, value, false);
        }
      },
      async getCompensationDelay() { return 0; },
      scheduleEvents(...events: readonly {type: string; time?: number; data?: unknown}[]) {
        if (destroyed) return;
        for (const event of events) {
          const time = typeof event?.time === 'number' && Number.isFinite(event.time) ? event.time : context.currentTime;
          if (event?.type === 'wam-midi') {
            const bytes = (event.data as {bytes?: readonly number[]} | undefined)?.bytes;
            if (!bytes) continue;
            // A controller, a bend, a program change or a pressure drives the project's bindings, as a device in a page
            // does: a binding sets a value when its event arrives, so one scheduled ahead is applied now.
            const control = midiControlEvent(bytes);
            if (control) { try { component.runtime.control(control); } catch (error) { mounting.onError?.(error); } }
            else note(bytes, time);
          } else if (event?.type === 'wam-automation') {
            const data = event.data as {id?: string; value?: number; normalized?: boolean} | undefined;
            const handle = handles().find(item => item.descriptor.id === data?.id);
            if (handle && typeof data?.value === 'number') write(handle, data.value, data.normalized === true);
          }
        }
      },
      clearEvents() {
        const time = context.currentTime;
        for (const [key, occurrenceId] of [...held]) {
          held.delete(key);
          noteIn.emit({sourceId: instanceId, occurrenceId, pitch: {midi: Number(key.split(':')[1])}, velocity: 0, gate: 'off', axis: 'audio-context-seconds', time, epoch: epoch()} as NoteEvent);
        }
      },
      connectEvents() {},
      disconnectEvents() {},
      destroy() {
        if (destroyed) return;
        destroyed = true;
        try { node.clearEvents(); } catch (error) { mounting.onError?.(error); }
        host.remove();
        component.destroy();
        audioIn.dispose();
        noteIn.dispose();
        try { unfeed(feed); } catch { /* Already apart. */ }
        try { feed.disconnect(); } catch { /* Already apart. */ }
        try { apart(); } catch { /* Already apart. */ }
        environment.dispose();
      },
    }) as unknown as ComponentWamNode;

    const instance: ComponentWamInstance = {
      isWebAudioModule: true, groupId, moduleId: descriptor.identifier, instanceId, name: descriptor.name, vendor: descriptor.vendor,
      descriptor, audioContext: context, audioNode: node, initialized: true,
      async createGui() { return host; },
      destroyGui(gui) { if (gui === host) host.remove(); },
    };
    if (initialState !== undefined && initialState !== null) await node.setState(initialState);
    return instance;
  }

  return Object.freeze({isWebAudioModuleConstructor: true as const, descriptor, createInstance});
}
