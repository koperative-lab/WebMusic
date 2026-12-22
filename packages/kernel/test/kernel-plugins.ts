import {createMessagePlugins} from '../src/message';
import {createStructurePlugins, type ModuleEnvironment, type ProjectPluginFactory} from '../src/module';
import {sequencerPlugin} from '../src/sequence';

/** Every module type Kernel registers, sharing one environment. */
export function createKernelPlugins(environment: ModuleEnvironment = {}): readonly ProjectPluginFactory[] {
  return [...createMessagePlugins(environment), ...createStructurePlugins(environment), sequencerPlugin(environment)];
}
