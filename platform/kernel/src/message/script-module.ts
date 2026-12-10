// A script as a module (DEC-078, DEC-097): user code in a ScriptSandbox, with
// message inputs and outputs. A message at input i calls the function named
// by its selector (`bang`, `msg_int`, `msg_float`, `list`, or any word), else
// `anything(selector, …values)`, with `inlet` and `messagename` set. The
// script sends with `outlet(index, …values)` and writes with `post(…)`.
// Outputs arrive asynchronously and untimed.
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

import type {Message, MessageInputPort, MessageOutputPort} from '../module/message';
import {GraphModule, numberedPort, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {ParamHandle, ParamSurface} from '../module/parameter';
import type {ProjectJson} from '../module/project-types';
import {publishedParameterDescriptors, publishedParameterSpec, type PublishedParameterSpec} from '../module/published-parameter';
import {ScriptSandbox, scriptMessage, type ScriptWorkerLike} from './script';

/** Options of `ScriptModule`: how many inputs and outputs it has, and the script's source. */
export interface ScriptModuleOptions extends GraphModuleOptions {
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
  readonly code: string;
  readonly #counts: {inputs: number; outputs: number};
  readonly #handles: readonly ParamHandle[];
  readonly #surface?: ParamSurface;
  readonly #releases: (() => void)[] = [];
  #sandbox?: ScriptSandbox;

  constructor(options: ScriptModuleOptions = {}) {
    super(ScriptModule.type, options);
    this.code = typeof options.code === 'string' ? options.code : DEFAULT_CODE;
    this.#counts = {inputs: count(options.inputs, 1), outputs: count(options.outputs, 1)};
    // Made with the module, so a project's saved values and cords find them before the script has loaded.
    this.#handles = publishedParameterDescriptors(options.parameters).map(descriptor => new ParamHandle(descriptor));
    if (this.#handles.length) this.#surface = new ParamSurface(this.#handles);
    const inputs = Array.from({length: this.#counts.inputs}, (_, index) =>
      this.input(numberedPort('in', index), `messages to the script, inlet ${index}`, value => this.deliver(index, value)));
    const outputs = Array.from({length: this.#counts.outputs}, (_, index) => this.output(numberedPort('out', index), `outlet ${index}`));
    this.inputs = Object.freeze(Object.fromEntries(inputs.map(port => [port.id, port])));
    this.outputs = Object.freeze(Object.fromEntries(outputs.map(port => [port.id, port])));
    try {
      this.#sandbox = new ScriptSandbox({
        createWorker: options.createWorker,
        onPost: text => { if (options.print) options.print(text); else console.log(`js: ${text}`); },
        onOutlet: (index, values, time) => {
          if (this.disposed || !Number.isInteger(index) || index < 0 || index >= outputs.length) return;
          const output = outputs[index]!;
          if (time === undefined) { output.send(scriptMessage(values)); return; }
          // Timed output leaves on the clock, ahead of its time and carrying it; with no clock it leaves now, with its time.
          const clock = this.#clockOrNone();
          if (!clock || time <= clock.now()) { output.send(scriptMessage(values, time)); return; }
          clock.schedule(time, at => { if (!this.disposed) output.send(scriptMessage(values, at)); });
        },
        onError: error => this.fail(error),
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
      // A script still loading when its module is disposed was stopped on purpose: that is not a failure.
      sandbox.load(this.code).catch(error => { if (!this.disposed) this.fail(error); });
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
