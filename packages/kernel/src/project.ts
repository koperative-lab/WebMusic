// @webmusic/kernel/project
//
// A graph of modules as versioned JSON: read and write it, register the plugins
// that restore each type, run it, edit it while it runs, automate and observe
// it. `/module` exports the same names.

export * from './module/project-types';
export {copyProjectJson, parseModuleProject, serializeModuleProject} from './module/project-schema';
export * from './module/project-registry';
export * from './module/project-runtime';
export * from './module/project-editor';
export * from './module/project-automation';
export * from './module/module-plugin';
export * from './module/structure-plugins';
export * from './module/observe';
