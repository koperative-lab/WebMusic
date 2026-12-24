// A script as a module (DEC-078, DEC-097): user code in a ScriptSandbox, with
// message inputs and outputs. A message at input i calls the function named
// by its selector (`bang`, `msg_int`, `msg_float`, `list`, or any word), else
// `anything(selector, …values)`, with `inlet` and `messagename` set. The
// script sends with `outlet(index, …values)` and writes with `post(…)`.
// Outputs arrive asynchronously and untimed.
//
// A note cord enters at `notes` (DEC-188): each gate calls the script's
// `noteEvent(event)` with the event a note port carries, as a drawing's does.
//
// A script declares parameters in its options (DEC-100): the module holds a
// handle for each as its `params`, so they are turned, cabled, bound and
// saved like any module's, and the script reads them as `params.<name>` and
// hears each change in `param(name, value)`. `messagetime` is the logical
// time of what it is handling, and `outletAt(time, index, …values)` sends
// at a time: the module schedules it on its clock, so the message leaves
// ahead of its time and carries it, as a timer's does. A time already past
// leaves at once.
//
// Ownership: the module owns its sandbox, which it terminates on dispose,
// its parameter handles and the clock events it scheduled.

import {MessageStackOverflowError, message, type Message, type MessageInputPort, type MessageOutputPort} from '../module/message';
import {GraphModule, numberedPort, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {NoteInputPort} from '../module/note-port';
import {ParamHandle, ParamSurface} from '../module/parameter';
import type {ProjectJson} from '../module/project-types';
import {publishedParameterDescriptors, publishedParameterSpec, type PublishedParameterSpec} from '../module/published-parameter';
import {ScriptSandbox, scriptAtom, scriptMessage, type ScriptWorkerLike} from './script';
import {scriptHandlerFor} from './script-words';

/**
 * Named buffers a script reads and writes (DEC-144), as copies: what a host
 * lends; `read` hands over the channels themselves, and the script module
 * copies them. A script calls `await buffers.read(name)` for its sample rate
 * and channels as arrays of samples, or null, and `await buffers.write(name,
 * sampleRate, channels)`.
 */
export interface ScriptBuffers {
  read(name: string): {readonly sampleRate: number; readonly channels: readonly Float32Array[]} | undefined;
  write(name: string, sampleRate: number, channels: readonly Float32Array[]): void;
}
/**
 * What a project's plugin adds to the options. The script loads while its
 * project is made, but until the module begins the names of the buffers still
 * belong to what plays, so a read or a write waits for that.
 */
export const BUFFERS_WAIT = /* @__PURE__ */ Symbol('buffers wait');
/** The most samples, all channels together, one read or write may move: about 20 s of stereo at 48 kHz. */
export const SCRIPT_BUFFER_LIMIT = 2_000_000;

/** Options of `ScriptModule`: how many inputs and outputs it has, and the script's source. */
export interface ScriptModuleOptions extends GraphModuleOptions {
  /** The named buffers the script may read and write; none by default. */
  readonly buffers?: ScriptBuffers;
  /** How many inputs, 1 to 16. Default 1. */
  readonly inputs?: number;
  /** How many outputs, 1 to 16. Default 1. */
  readonly outputs?: number;
  /** The script's source. Default: a `bang` function that sends a bang. */
  readonly code?: string;
  /**
   * The parameters the script declares (DEC-100), as a component's published
   * ones are described: a name, a range, a unit, a first value, a scale and a
   * type. The script reads `params.<name>`.
   */
  readonly parameters?: readonly PublishedParameterSpec[];
  /** Creates the Worker from the sandbox's source text. Defaults to a Worker from a Blob URL. */
  readonly createWorker?: (source: string) => ScriptWorkerLike;
  /** Receives `post(…)` output. Defaults to `console.log`. */
  readonly print?: (text: string) => void;
}

const DEFAULT_CODE = 'function bang() { outlet(0, "bang"); }';
const count = (value: unknown, fallback: number) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 16 ? value : fallback;

/** One user script on its own thread, between message ports. */
export class ScriptModule extends GraphModule {
  static readonly type = 'webmusic.script';
  /** `in0`, `in1`…. */
  readonly inputs: Readonly<Record<string, MessageInputPort>>;
  /** `out0`, `out1`…. */
  readonly outputs: Readonly<Record<string, MessageOutputPort>>;
  /** Notes for the script's `noteEvent(event)`. */
  readonly notes: NoteInputPort;
  readonly code: string;
  readonly #counts: {inputs: number; outputs: number};
  readonly #handles: readonly ParamHandle[];
  readonly #surface?: ParamSurface;
  readonly #releases: (() => void)[] = [];
  #sandbox?: ScriptSandbox;
  /** Lets go what waits for the module to begin. */
  #begin?: () => void;

  constructor(options: ScriptModuleOptions = {}) {
    super(ScriptModule.type, options);
    this.code = typeof options.code === 'string' ? options.code : DEFAULT_CODE;
    this.#counts = {inputs: count(options.inputs, 1), outputs: count(options.outputs, 1)};
    // Made with the module, so a project's saved values and cords find them before the script has loaded.
    this.#handles = publishedParameterDescriptors(options.parameters).map(descriptor => new ParamHandle(descriptor));
    if (this.#handles.length) this.#surface = new ParamSurface(this.#handles);
    const inputs = Array.from({length: this.#counts.inputs}, (_, index) =>
      this.input(numberedPort('in', index), `messages to the script, inlet ${index}`, value => this.deliver(index, value)));
    this.notes = new NoteInputPort({accept: event => this.#sandbox?.deliverNote(this.noteOnClock(event), this.#now())});
    this.addPort(this.notes, {id: this.notes.id, label: 'notes for noteEvent(event)', kind: 'note', direction: 'input'});
    const outputs = Array.from({length: this.#counts.outputs}, (_, index) => this.output(numberedPort('out', index), `outlet ${index}`));
    this.inputs = Object.freeze(Object.fromEntries(inputs.map(port => [port.id, port])));
    this.outputs = Object.freeze(Object.fromEntries(outputs.map(port => [port.id, port])));
    try {
      const buffers = options.buffers;
      const begun = BUFFERS_WAIT in options ? new Promise<void>(resolve => { this.#begin = resolve; }) : undefined;
      this.#sandbox = new ScriptSandbox({
        createWorker: options.createWorker,
        // A buffer moves as a copy under a size limit: a sandbox is lent no shared memory.
        ...(buffers ? {namespace: 'buffers', api: {
          read: async (name: string) => {
            await begun;
            const found = buffers.read(String(name));
            // A buffer that is not there reads as null: what crosses to the script is cloned, and undefined does not survive it.
            if (!found) return null;
            if (found.channels.reduce((sum, channel) => sum + channel.length, 0) > SCRIPT_BUFFER_LIMIT) throw new RangeError(`${name} is larger than a script may read at once.`);
            return {sampleRate: found.sampleRate, channels: found.channels.map(channel => Array.from(channel))};
          },
          write: async (name: string, sampleRate: number, channels: readonly (readonly number[])[]) => {
            if (!Array.isArray(channels) || !channels.length || channels.length > 32) throw new TypeError('A buffer is written as one to 32 channels of samples.');
            if (channels.reduce((sum, channel) => sum + (Array.isArray(channel) ? channel.length : Number.POSITIVE_INFINITY), 0) > SCRIPT_BUFFER_LIMIT) throw new RangeError(`${name} is larger than a script may write at once.`);
            if (!(Number.isFinite(sampleRate) && sampleRate >= 3000 && sampleRate <= 384000)) throw new RangeError('A buffer\'s sample rate is between 3000 and 384000.');
            await begun;
            buffers.write(String(name), sampleRate, channels.map(channel => Float32Array.from(channel as readonly number[], value => typeof value === 'number' && Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0)));
          },
        }} : {}),
        onPost: text => { if (options.print) options.print(text); else console.log(`js: ${text}`); },
        onOutlet: (index, values, time) => {
          if (this.disposed || !Number.isInteger(index) || index < 0 || index >= outputs.length) return;
          const output = outputs[index]!;
          if (time === undefined) { output.send(scriptMessage(values)); return; }
          // Timed output leaves on the clock, ahead of its time and carrying it; with no clock it leaves now, with its time.
          const clock = this.#clockOrNone();
          if (!clock || time <= clock.now()) { output.send(scriptMessage(values, time)); return; }
          this.guard(() => { clock.schedule(time, at => { if (!this.disposed) output.send(scriptMessage(values, at)); }); });
        },
        onError: error => this.fail(error),
        onIgnored: (inlet, selector, values) => {
          if (!this.disposed) this.ignored({port: numberedPort('in', inlet), message: message(selector, values.map(scriptAtom)), takes: scriptHandlerFor(selector, values[0])});
        },
      });
      const sandbox = this.#sandbox;
      // The script starts with every value, and hears each later change of a base value.
      const values = () => Object.fromEntries(this.#handles.map(handle => [handle.descriptor.id, handle.snapshot.baseValue]));
      if (this.#handles.length) sandbox.setParameters(values(), {silent: true});
      for (const handle of this.#handles) {
        let revision = handle.snapshot.baseRevision;
        this.#releases.push(handle.subscribe(snapshot => {
          if (snapshot.disposed || snapshot.baseRevision === revision) return;
          revision = snapshot.baseRevision;
          sandbox.setParameters({[handle.descriptor.id]: snapshot.baseValue}, {time: this.#now()});
          this.changed();
        }));
      }
      // A script still loading when its module is disposed was stopped on purpose: that is not a failure. One that sent too much was told of already.
      sandbox.load(this.code).catch(error => { if (!this.disposed && !(error instanceof MessageStackOverflowError)) this.fail(error); });
    } catch (error) { this.fail(error); }
  }

  /** The parameters the script declares, when it declares any. */
  get params(): ParamSurface | undefined { return this.#surface; }

  /** Hand a message to the script's handler for input `index`. */
  deliver(index: number, value: Message): void { this.#sandbox?.deliver(index, value, value.time === undefined ? this.#now() : undefined); }
  exportOptions(): ModuleOptionsJson {
    return {inputs: this.#counts.inputs, outputs: this.#counts.outputs, code: this.code,
      ...(this.#handles.length ? {parameters: this.#handles.map(handle => publishedParameterSpec(handle.descriptor)) as unknown as ProjectJson} : {})};
  }
  protected override onActivate(): void { this.#begin?.(); }
  protected override onDispose(): void {
    for (const release of this.#releases.splice(0)) release();
    this.#sandbox?.terminate();
    for (const handle of this.#handles) handle.dispose();
  }

  /** The module's clock, or none for a script made with neither a clock nor a context. */
  #clockOrNone(): {now(): number; schedule(time: number, callback: (time: number) => void): unknown} | undefined {
    // The clock is found when it is first asked the time, so ask it.
    try { const clock = this.clock; clock.now(); return clock; } catch { return undefined; }
  }
  #now(): number | undefined {
    try { return this.#clockOrNone()?.now(); } catch { return undefined; }
  }
}
