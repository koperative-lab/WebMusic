// The restore registrations of the modules that shape a graph (DEC-097):
// notes from numbers, nested components and their boundary, voices, presets
// and the multichannel pair.

import {ChannelPack, ChannelUnpack} from './multichannel';
import {modulePlugin, type ModuleEnvironment} from './module-plugin';
import {InletModule, NestedComponent, OutletModule, PolyComponent, VoiceNotes} from './nested';
import {NoteMaker} from './note-maker';
import {NodesModule, PresetModule} from './preset-modules';
import type {ProjectPluginFactory} from './project-types';

/** Project plugins for the note maker, nested and poly components, their inlets, outlets and voices, presets, nodes and the channel pair. */
export function createStructurePlugins(environment: ModuleEnvironment = {}): readonly ProjectPluginFactory[] {
  const classes = [NoteMaker, NestedComponent, PolyComponent, InletModule, OutletModule, VoiceNotes, PresetModule, NodesModule, ChannelPack, ChannelUnpack] as const;
  return Object.freeze(classes.map(Type => modulePlugin<object>(Type.type, options => new Type(options as never), environment)));
}
