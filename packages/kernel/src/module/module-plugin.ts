// Restore registrations (DEC-097): how a saved module record becomes a
// Headless instance. A registration owns nothing the module does not: it
// reads the record's options by name, constructs the class and hands the
// runtime the instance's own ports, export and disposal.

import type {ConnectionLease} from './lease';
import type {ModuleContext} from './context';
import type {MessageClock} from './message';
import {messageClockFor} from './message';
import {ProjectModuleUnavailableError} from './project-types';
import type {ProjectFactoryRequest, ProjectJsonObject, ProjectModuleInstance, ProjectPluginFactory} from './project-types';
import type {ModuleHandle} from './registry';
import type {GraphModule, GraphModuleOptions, IgnoredMessage} from './graph-module';

/** Version of the module types the packages register. */
export const MODULE_PLUGIN_VERSION = '1.0.0';

/** Shared services for the modules of one plugin set. */
export interface ModuleEnvironment {
  /** The clock for timed output. Defaults to the shared clock of the module context's AudioContext. */
  readonly clock?: (context: BaseAudioContext) => MessageClock;
  /** Where the `print` function and scripts write. Defaults to `console.log`. */
  readonly print?: (name: string, text: string, moduleId: string) => void;
  /** A source of uniform numbers in [0, 1) for modules without a seed. Defaults to `Math.random`. */
  readonly random?: () => number;
  /** Receives failures inside module behavior and message delivery. */
  readonly onError?: (error: unknown, moduleId: string) => void;
  /** Told of each message a module's input had no use for (DEC-190). */
  readonly onIgnored?: (ignored: IgnoredMessage, moduleId: string) => void;
  /** Creates the Worker a script module runs in, from its source text. Defaults to a Worker from a Blob URL (DEC-078). */
  readonly createScriptWorker?: (source: string) => import('../message/script').ScriptWorkerLike;
  /** The named buffers a script may read and write (DEC-144), for the context a module is made in; none by default. */
  readonly scriptBuffers?: (context: BaseAudioContext) => import('../message/script-module').ScriptBuffers;
}

/** What a module may add to its project instance beyond ports and options. */
export interface ModuleProjectHooks {
  getInput?(port: string): AudioNode | undefined;
  childContext?(context: ModuleContext): ModuleContext;
  sourceOutput?(port: string): ModuleHandle | undefined;
  connectSource?(port: string, module: ModuleHandle): ConnectionLease | undefined;
  takeOver?(): void;
}

/** The base options a registration gives the class it constructs. */
export function moduleBaseOptions(request: ProjectFactoryRequest, environment: ModuleEnvironment = {}): GraphModuleOptions {
  const {record, context} = request;
  let shared: MessageClock | undefined;
  // The audio context is made on first use, so a graph that is only opened makes none.
  const clock = () => shared ??= (environment.clock ?? messageClockFor)(context.audio.prepare());
  return {
    id: record.id,
    context,
    clock: {
      now: () => clock().now(), schedule: (time, callback) => clock().schedule(time, callback),
      get lookahead() { return clock().lookahead; }, get context() { return clock().context; },
    },
    ...(environment.onError ? {onError: (error: unknown) => environment.onError!(error, record.id)} : {}),
    ...(environment.onIgnored ? {onIgnored: (ignored: IgnoredMessage) => environment.onIgnored!(ignored, record.id)} : {}),
  };
}

/**
 * Refuse a record saved in the earlier form (DEC-097): object argument text
 * is Studio's, and a module's options are saved by name.
 */
export function assertStructuredOptions(config: ProjectJsonObject): void {
  if ('args' in config) {
    throw new ProjectModuleUnavailableError('This module was saved with object argument text ("args"). The packages read a module\'s options by name; open the file in the editor that wrote it to migrate it.');
  }
}

/** A module's own options from a saved config and the registration's base options. */
export type RestoredOptions<Options> = Options & GraphModuleOptions;

/**
 * The project plugin of one module type. `create` constructs the class from
 * the record's options; a `TypeError`, `RangeError` or `SyntaxError` it throws
 * leaves the module unresolved with that reason, keeping its record and cords.
 */
export function modulePlugin<Options extends object>(
  type: string,
  create: (options: RestoredOptions<Options>, request: ProjectFactoryRequest) => GraphModule & ModuleProjectHooks,
  environment: ModuleEnvironment = {},
): ProjectPluginFactory {
  return Object.freeze({
    id: type,
    version: MODULE_PLUGIN_VERSION,
    create(request: ProjectFactoryRequest): ProjectModuleInstance {
      const {record} = request;
      let module: GraphModule & ModuleProjectHooks;
      try {
        assertStructuredOptions(record.config);
        module = create({...record.config, ...moduleBaseOptions(request, environment)} as RestoredOptions<Options>, request);
      } catch (error) {
        if (error instanceof ProjectModuleUnavailableError) throw error;
        if (error instanceof TypeError || error instanceof RangeError || error instanceof SyntaxError) {
          throw new ProjectModuleUnavailableError(error.message, {cause: error});
        }
        throw error;
      }
      const control = module.control;
      // Keys a host keeps beside the options, such as a control's own style, survive an export. A key the module once
      // wrote is its own: left out later it was cleared, and the record's old value must not come back in its place.
      const own = new Set<string>();
      const exported = () => {
        const options = module.exportOptions();
        for (const key of Object.keys(options)) own.add(key);
        return options;
      };
      return {
        module,
        ports: module.describePorts(),
        ...(control ? {getControl: (name: string) => name === 'output' ? control : undefined} : {}),
        ...(module.getInput ? {getInput: (port: string) => module.getInput!(port)} : {}),
        ...(module.childContext ? {childContext: (context: ModuleContext) => module.childContext!(context)} : {}),
        ...(module.sourceOutput ? {sourceOutput: (port: string) => module.sourceOutput!(port)} : {}),
        ...(module.connectSource ? {connectSource: (port: string, upstream: ModuleHandle) => module.connectSource!(port, upstream)} : {}),
        exportConfig: () => {
          const options = exported();
          return {...Object.fromEntries(Object.entries(record.config).filter(([key]) => !own.has(key))), ...options};
        },
        ...(module.takeOver ? {takeOver: () => module.takeOver!()} : {}),
        activate: () => { exported(); module.activate(); },
        dispose: () => module.dispose(),
      };
    },
  });
}
