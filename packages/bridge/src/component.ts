// @webmusic/bridge/component — components made of modules, as data (DEC-174):
// the manifests that place the packages' Components in a graph (DEC-081),
// their settings, themes, decorations and style assets as project data
// (DEC-085, DEC-101, DEC-102), saved scores, the plugins and surfaces a
// project runs on, MIDI devices, what each level shows and the frame and
// stage round it, and the code that exports a component (DEC-078, DEC-095,
// DEC-100, DEC-175). No DOM is touched and no Element or UI Kit module is
// reached, so a build script, a server or an editor's model can use it.
// `@webmusic/bridge/component/element` runs a component on a page.
export {
  CLIP_PLUGIN, COMPONENT_PLUGIN_VERSION, KEYS_PLUGIN, LEVEL_PLUGIN, METER_PLUGIN, OFFICIAL_COMPONENTS, ROLL_PLUGIN, SCOPE_PLUGIN, SPECTRUM_PLUGIN,
  componentAssetRoles, componentManifestOf, componentParameterDescriptor, componentPorts, componentPublishedParameters, componentUsage, configOfArguments, findComponentManifest, isListener, manifestFor, parameterValue, projectManifest,
  publishedParameterStart,
  type ComponentAsset, type ComponentAssetSources, type ComponentFit, type ComponentManifest, type ComponentParameter, type ComponentPort, type ComponentPortBinding, type ComponentPublishedParameter, type ProjectManifest,
} from './component/manifest';
export {migrateBufferViews, readComponentProject} from './component/saved-form';
export {
  GRAPH_ATTRIBUTES, isColorAttribute, isStyleSetting, isStyleValue, withComponentSetting,
  type ComponentSettingKind, type ComponentSettings, styleSource, withStyleSource, type StyleSource,
} from './component/settings';
export {SAVED_SCORE_ENCODING, SAVED_SCORE_FORMAT, canSaveScores, decodeScore, encodeScore} from './component/document';
export {
  componentRules, componentTheme, ownRules, ownStyle, styleDeclarations, styleSettings, withComponentRules, withComponentTheme, withOwnRules, withStyleRule,
} from './component/theme';
export {
  STYLE_ASSET_MEDIA_TYPES, componentFonts, createStyleAssets, styleAssetAddress, styleAssetIds, styleAssetKind, styleAssetUrl, styleFonts, withComponentFonts, withStyleAssets,
  type StyleAssetKind, type StyleAssets, type StyleAssetsOptions,
} from './component/style-assets';
export {
  DECORATION_KINDS, componentDecorations, decorationPart, styleDecorations, withComponentDecoration, withComponentDecorations,
  type ComponentDecoration, type DecorationFit, type DecorationKind,
} from './component/decorations';
export {ComponentSurfaces, SurfaceSlot, type ComponentDocumentState, type SurfaceChannel, type SurfaceEntry, type SurfaceMedia} from './component/surfaces';
export {createComponentPlugins, keepComponentSessionPreloaded, resolveComponentAsset, type ComponentPluginOptions} from './component/plugins';
export {
  COMPONENT_FRAME, CONTROL_KINDS, componentContents, componentFrame, componentStage, controlCaption, controlKindOf, controlSize, withComponentStage,
  type ComponentContent, type ComponentFrameLayout, type ComponentFrameRect,
} from './component/layout';
export {listenToMidiControls, midiControlEvent, projectFollowsMidi} from './component/devices';
export {
  componentAssetDataUri, componentAssetMediaType, componentModuleSource, componentPageSource, componentResources,
  componentStandaloneModuleSource, componentStandalonePageSource, componentWamSource, embeddedProcessorPlugin, standardPluginIds,
  type ComponentExportOptions, type ComponentPageOptions, type ComponentStandaloneOptions, type ComponentWamExportOptions, type EmbeddedProcessor,
} from './component/export';
export {createComponentBench, projectChannelKinds, type BenchOutput, type ComponentBench, type ComponentBenchOptions} from './component/bench';
