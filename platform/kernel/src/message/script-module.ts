// A script as a module (DEC-078, DEC-097): user code in a ScriptSandbox, with
// message inputs and outputs. A message at input i calls the function named
// by its selector (`bang`, `msg_int`, `msg_float`, `list`, or any word), else
// `anything(selector, …values)`, with `inlet` and `messagename` set. The
// script sends with `outlet(index, …values)` and writes with `post(…)`.
// Outputs arrive asynchronously and untimed.
//
// Ownership: the module owns its sandbox and terminates it on dispose.

import type {Message, MessageInputPort, MessageOutputPort} from '../module/message';
import {GraphModule, numberedPort, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {ScriptSandbox, scriptMessage, type ScriptWorkerLike} from './script';

export interface ScriptModuleOptions extends GraphModuleOptions {
  /** How many inputs, 1 to 16. Default 1. */
  readonly inputs?: number;
  /** How many outputs, 1 to 16. Default 1. */
  readonly outputs?: number;
  /** The script's source. Default: a `bang` function that sends a bang. */
  readonly code?: string;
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
  #sandbox?: ScriptSandbox;

  constructor(options: ScriptModuleOptions = {}) {
    super(ScriptModule.type, options);
    this.code = typeof options.code === 'string' ? options.code : DEFAULT_CODE;
    this.#counts = {inputs: count(options.inputs, 1), outputs: count(options.outputs, 1)};
    const inputs = Array.from({length: this.#counts.inputs}, (_, index) =>
      this.input(numberedPort('in', index), `messages to the script, inlet ${index}`, value => this.deliver(index, value)));
    const outputs = Array.from({length: this.#counts.outputs}, (_, index) => this.output(numberedPort('out', index), `outlet ${index}`));
    this.inputs = Object.freeze(Object.fromEntries(inputs.map(port => [port.id, port])));
    this.outputs = Object.freeze(Object.fromEntries(outputs.map(port => [port.id, port])));
    try {
      this.#sandbox = new ScriptSandbox({
        createWorker: options.createWorker,
        onPost: text => { if (options.print) options.print(text); else console.log(`js: ${text}`); },
        onOutlet: (index, values) => { if (!this.disposed && Number.isInteger(index) && index >= 0 && index < outputs.length) outputs[index]!.send(scriptMessage(values)); },
        onError: error => this.fail(error),
      });
      this.#sandbox.load(this.code).catch(error => this.fail(error));
    } catch (error) { this.fail(error); }
  }

  /** Hand a message to the script's handler for input `index`. */
  deliver(index: number, value: Message): void { this.#sandbox?.deliver(index, value); }
  exportOptions(): ModuleOptionsJson { return {inputs: this.#counts.inputs, outputs: this.#counts.outputs, code: this.code}; }
  protected override onDispose(): void { this.#sandbox?.terminate(); }
}
