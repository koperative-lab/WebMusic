// The restore registrations of the modules that shape a graph (DEC-097):
// notes from numbers, nested components and their boundary, voices, presets,
// the multichannel pair and the control of a parameter.

import {ChannelPack, ChannelUnpack} from './multichannel';
import {modulePlugin, type ModuleEnvironment} from './module-plugin';
import {InletModule, NestedComponent, OutletModule, PolyComponent, VoiceNotes} from './nested';
import {NoteMaker} from './note-maker';
import {ParameterControl} from './parameter-control';
import {NodesModule, PresetModule} from './preset-modules';
import type {ProjectPluginFactory} from './project-types';

/** Project plugins for the note maker, nested and poly components, their inlets, outlets and voices, presets, nodes, the channel pair and the parameter control. */
export function createStructurePlugins(environment: ModuleEnvironment = {}): readonly ProjectPluginFactory[] {
  const classes = [NoteMaker, NestedComponent, PolyComponent, InletModule, OutletModule, VoiceNotes, PresetModule, NodesModule, ChannelPack, ChannelUnpack, ParameterControl] as const;
  return Object.freeze(classes.map(Type => modulePlugin<object>(Type.type, options => new Type(options as never), environment)));
}
