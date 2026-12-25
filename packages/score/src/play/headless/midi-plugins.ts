// MIDI devices in a project (DEC-077, DEC-097): the restore registrations of
// Score's MIDI classes, so a component can take notes, controls and clock
// from a device and send them back out.
//
// One device input can feed several modules: a hub installs one handler on
// the real input and fans each message out to every module's own input. The
// modules never touch the device's handler themselves, so removing one leaves
// the others listening.
//
// Ownership: the access request is shared per `MidiAccessSource`; a hub lives
// while a module uses its input and restores the device's previous handler
// with its last user. Each registration owns the Score class it constructs.

import {
  MODULE_PLUGIN_VERSION, MUSICAL_TIME, ProjectModuleUnavailableError, assertStructuredOptions,
  type ModuleHandle, type ProjectFactoryRequest, type ProjectModuleInstance, type ProjectPluginFactory,
} from '@webmusic/kernel/module';
import {MidiControlSource} from './control-source';
import {MidiClockSink, MidiClockSource, MidiMessageSink} from './midi-clock';
import {MidiNoteSink, MidiNoteSource} from './note-modules';
import type {MidiInputLike} from './inputs';
import type {MidiOutputLike} from './sounds/contracts';

/** A Web MIDI port as a host and the MIDI modules see it. */
export interface MidiPortLike {
  readonly id: string;
  readonly name?: string | null;
  readonly manufacturer?: string | null;
}
export type MidiDeviceInput = MidiPortLike & MidiInputLike;
export type MidiDeviceOutput = MidiPortLike & MidiOutputLike;

/** The part of `MIDIAccess` the objects use. */
export interface MidiAccessLike {
  readonly inputs: {values(): Iterable<MidiDeviceInput>};
  readonly outputs: {values(): Iterable<MidiDeviceOutput>};
  onstatechange?: ((event: unknown) => void) | null;
}

/** A device for a picker: its id, and the name objects store. */
export interface MidiDeviceInfo { readonly id: string; readonly name: string; readonly direction: 'input' | 'output' }

/**
 * Where MIDI objects get devices. `request` asks for access once and shares
 * it; pass a fake `MidiAccessLike` in tests or a page that already has one.
 */
export class MidiAccessSource {
  readonly #request: () => Promise<MidiAccessLike>;
  #access?: Promise<MidiAccessLike>;
  readonly #hubs = new Map<MidiDeviceInput, {handler: NonNullable<MidiInputLike['onmidimessage']>; previous: MidiInputLike['onmidimessage']; users: Set<MidiInputLike>}>();

  constructor(request?: () => Promise<MidiAccessLike>) {
    this.#request = request ?? (() => {
      const nav = typeof navigator !== 'undefined' ? navigator as Navigator & {requestMIDIAccess?: (options?: {sysex?: boolean}) => Promise<unknown>} : undefined;
      if (!nav?.requestMIDIAccess) return Promise.reject(new ProjectModuleUnavailableError('This browser has no Web MIDI.'));
      return nav.requestMIDIAccess({sysex: true}).catch(() => nav.requestMIDIAccess!()) as Promise<MidiAccessLike>;
    });
  }

  /**
   * The shared access; a refusal is not cached, so a later object can ask
   * again. A refusal leaves objects unresolved with the reason, never fails
   * the graph around them.
   */
  access(): Promise<MidiAccessLike> {
    this.#access ??= this.#request().catch(error => {
      this.#access = undefined;
      if (error instanceof ProjectModuleUnavailableError) throw error;
      throw new ProjectModuleUnavailableError(`MIDI access was not granted: ${error instanceof Error ? error.message : String(error)}`, {cause: error});
    });
    return this.#access;
  }

  /** The devices now present, inputs first. */
  async devices(): Promise<readonly MidiDeviceInfo[]> {
    const access = await this.access();
    const list = (ports: Iterable<MidiPortLike>, direction: 'input' | 'output') => [...ports].map(port => ({id: port.id, name: port.name || port.id, direction}));
    return Object.freeze([...list(access.inputs.values(), 'input'), ...list(access.outputs.values(), 'output')]);
  }

  /** The input named `device` (by name or id), or the first one. */
  async input(device?: string): Promise<MidiDeviceInput> {
    const inputs = [...(await this.access()).inputs.values()];
    const found = device ? inputs.find(port => port.name === device || port.id === device) : inputs[0];
    if (!found) throw new ProjectModuleUnavailableError(device ? `No MIDI input named ${device}.` : 'No MIDI input is connected.');
    return found;
  }

  async output(device?: string): Promise<MidiDeviceOutput> {
    const outputs = [...(await this.access()).outputs.values()];
    const found = device ? outputs.find(port => port.name === device || port.id === device) : outputs[0];
    if (!found) throw new ProjectModuleUnavailableError(device ? `No MIDI output named ${device}.` : 'No MIDI output is connected.');
    return found;
  }

  /** A private input fed by `device`; release it to stop listening. */
  listen(device: MidiDeviceInput): {readonly input: MidiInputLike; release(): void} {
    let hub = this.#hubs.get(device);
    if (!hub) {
      const users = new Set<MidiInputLike>();
      const created = {
        users, previous: device.onmidimessage,
        handler: (event: {data: Uint8Array | number[] | null}) => { for (const user of [...users]) user.onmidimessage?.(event); },
      };
      device.onmidimessage = created.handler;
      this.#hubs.set(device, created);
      hub = created;
    }
    const input: MidiInputLike = {onmidimessage: null};
    hub.users.add(input);
    let released = false;
    return {input, release: () => {
      if (released) return;
      released = true;
      const current = this.#hubs.get(device);
      if (!current) return;
      current.users.delete(input);
      if (current.users.size) return;
      this.#hubs.delete(device);
      if (device.onmidimessage === current.handler) device.onmidimessage = current.previous;
    }};
  }
}

const deviceOf = (request: ProjectFactoryRequest) => typeof request.record.config.device === 'string' && request.record.config.device ? request.record.config.device : undefined;
function channelOf(request: ProjectFactoryRequest): number | undefined {
  const channel = request.record.config.channel;
  if (channel === undefined) return undefined;
  // Channels count from 0, as in the messages a control source sends and a message sink reads.
  if (!(typeof channel === 'number' && Number.isInteger(channel) && channel >= 0 && channel <= 15)) throw new ProjectModuleUnavailableError('A MIDI channel is 0 to 15.');
  return channel;
}

type Wrapped = ModuleHandle & {dispose(): void};
function instance(request: ProjectFactoryRequest, module: Wrapped, ports: ProjectModuleInstance['ports'], release: () => void = () => {}): ProjectModuleInstance {
  const registration = request.context.registry.register(module);
  return {
    module, ports,
    exportConfig: () => request.record.config,
    dispose: () => { registration.release(); try { module.dispose(); } finally { release(); } },
  };
}

/** The module types of the MIDI classes, as a project saves them. */
export const MIDI_MODULE_TYPES = Object.freeze({
  noteSource: 'webmusic.midi-note-source',
  controlSource: 'webmusic.midi-control-source',
  clockSource: 'webmusic.midi-clock-source',
  noteSink: 'webmusic.midi-note-sink',
  messageSink: 'webmusic.midi-message-sink',
  clockSink: 'webmusic.midi-clock-sink',
});

/**
 * Project plugins that restore the MIDI classes. Each record names a `device`
 * (a device name; the first device when absent):
 *
 * - `webmusic.midi-note-source` — `MidiNoteSource`: notes from a device, on
 *   `channel` when given, MPE detuned with `mpe: true`.
 * - `webmusic.midi-control-source` — `MidiControlSource`: `cc`, `bend`,
 *   `program`, `pressure`, `polypressure` and `sysex` messages, on `channel`
 *   when given.
 * - `webmusic.midi-clock-source` — `MidiClockSource`: `start`, `stop`,
 *   `continue`, `position`, `beat` and `tempo` from a device's clock.
 * - `webmusic.midi-note-sink` — `MidiNoteSink`: notes to a device, on
 *   `channel` (0 by default), each gate at its time on the project's audio clock.
 * - `webmusic.midi-message-sink` — `MidiMessageSink`: `cc`, `bend`,
 *   `program`, `note`, `sysex` and raw byte lists to a device.
 * - `webmusic.midi-clock-sink` — `MidiClockSink`: the Session's musical time
 *   as MIDI clock.
 */
export function createMidiPlugins(access: MidiAccessSource = new MidiAccessSource()): readonly ProjectPluginFactory[] {
  const plugin = (id: string, create: (request: ProjectFactoryRequest) => Promise<ProjectModuleInstance>): ProjectPluginFactory =>
    Object.freeze({id, version: MODULE_PLUGIN_VERSION, create: async (request: ProjectFactoryRequest) => { assertStructuredOptions(request.record.config); return create(request); }});
  const listening = async (request: ProjectFactoryRequest) => access.listen(await access.input(deviceOf(request)));
  return Object.freeze([
    plugin(MIDI_MODULE_TYPES.noteSource, async request => {
      const channel = channelOf(request);
      const mpe = request.record.config.mpe === true;
      const lease = await listening(request);
      const module = new MidiNoteSource(lease.input, {id: request.record.id, ...(channel === undefined ? {} : {channel}), ...(mpe ? {mpe: {}} : {})});
      return instance(request, module, [{id: 'notes', label: 'notes', kind: 'note', direction: 'output'}], lease.release);
    }),
    plugin(MIDI_MODULE_TYPES.controlSource, async request => {
      const channel = channelOf(request);
      const lease = await listening(request);
      const module = new MidiControlSource(lease.input, {id: request.record.id, ...(channel === undefined ? {} : {channel})});
      return instance(request, module, [{id: 'controls', label: 'cc, bend, program, pressure, sysex', kind: 'message', direction: 'output'}], lease.release);
    }),
    plugin(MIDI_MODULE_TYPES.clockSource, async request => {
      const lease = await listening(request);
      const module = new MidiClockSource(lease.input, {id: request.record.id});
      return instance(request, module, [{id: 'clock', label: 'start, stop, continue, position, beat, tempo', kind: 'message', direction: 'output'}], lease.release);
    }),
    plugin(MIDI_MODULE_TYPES.noteSink, async request => {
      const channel = channelOf(request) ?? 0;
      const module = new MidiNoteSink(await access.output(deviceOf(request)), {id: request.record.id, channel, context: request.context});
      return instance(request, module, [{id: 'notes', label: 'notes', kind: 'note', direction: 'input'}]);
    }),
    plugin(MIDI_MODULE_TYPES.messageSink, async request => {
      const module = new MidiMessageSink(await access.output(deviceOf(request)), {id: request.record.id});
      return instance(request, module, [{id: 'midi', label: 'cc, bend, program, note, sysex or bytes', kind: 'message', direction: 'input'}]);
    }),
    plugin(MIDI_MODULE_TYPES.clockSink, async request => {
      const output = await access.output(deviceOf(request));
      const musical = request.context.capabilities.get(MUSICAL_TIME);
      if (!musical) throw new ProjectModuleUnavailableError('A MIDI clock sink needs the musical time of a Session.');
      // It tells the device to start as soon as it exists, so it exists once its graph is the one that plays: the sink of
      // the graph before has then told the device to stop.
      let sink: MidiClockSink | undefined;
      const module: Wrapped = {id: request.record.id, dispose: () => sink?.dispose()};
      return {...instance(request, module, []), activate: () => { sink ??= new MidiClockSink(output, musical); }};
    }),
  ]);
}
