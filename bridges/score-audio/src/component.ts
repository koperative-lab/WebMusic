// @webmusic/bridge/component — components made of modules, as page elements
// and exported code (DEC-078), and the manifests that place the packages'
// Components in a graph (DEC-081) and their own settings there (DEC-085). Uses the UI Kit and the packages' Elements, so
// it needs @webmusic/ui installed; the Bridge's main entry does not.
export {CONTROL_KINDS, controlCaption, controlKindOf, controlSize, mountModuleControl, padResponseTrace, type ModuleControlView} from './component/controls';
export {
  CLIP_PLUGIN, COMPONENT_PLUGIN_VERSION, KEYS_PLUGIN, LEVEL_PLUGIN, METER_PLUGIN, OFFICIAL_COMPONENTS, ROLL_PLUGIN, SCOPE_PLUGIN, SPECTRUM_PLUGIN,
  componentAssetRoles, componentManifestOf, componentParameterDescriptor, componentPorts, componentPublishedParameters, componentUsage, configOfArguments, findComponentManifest, isListener, manifestFor, migrateBufferViews, parameterValue, projectManifest,
  publishedParameterStart,
  type ComponentAsset, type ComponentAssetSources, type ComponentFit, type ComponentManifest, type ComponentParameter, type ComponentPort, type ComponentPortBinding, type ComponentPublishedParameter, type ProjectManifest,
} from './component/manifest';
export {
  GRAPH_ATTRIBUTES, componentSettings, isColorAttribute, isStyleSetting, isStyleValue, settableAttributes, withComponentSetting,
  type ComponentSettingKind, type ComponentSettings, styleSource, withStyleSource, type StyleSource,
} from './component/settings';
export {SAVED_SCORE_ENCODING, SAVED_SCORE_FORMAT, canSaveScores, decodeScore, encodeScore} from './component/document';
export {
  THEME_TOKENS, applyComponentStyle, componentTheme, ownStyle, styleDeclarations, styleSettings, themeToken, withComponentTheme,
  type ThemeToken, type ThemeTokenKind,
} from './component/theme';
export {
  COMPONENT_FRAME_CONTRACT, STYLE_CONTRACTS, STYLE_PROPERTIES, adoptStyleRules, boxStyleContracts, compileStyleRules, componentRules, componentStyleContract, componentStyleContracts,
  controlStyleContract, isRuleDeclaration, ownRules, styleContract, styleContractsOf, styleProperty, stylePropertiesOf, styleRules, withComponentRules, withOwnRules, withStyleRule,
  type AdoptedStyleRules, type SkinKind, type StyleContract, type StylePart, type StylePartKind, type StyleProperty, type StylePropertyGroup, type StyleRule, type StyleState,
  type StyleToken, type StyleValueKind,
} from './component/rules';
export {
  SKINNED_CONTROL_KINDS, SKIN_LAYER_KINDS, componentSkins, controlSkin, ownSkin, skinAssetIds, skinStyleContract, styleSkin, withComponentSkin, withOwnSkin,
  type LayeredSkinDefinition, type SkinLayer, type SkinLayerKind,
} from './component/skins';
export {
  STYLE_ASSET_MEDIA_TYPES, componentFonts, createStyleAssets, loadStyleFonts, styleAssetAddress, styleAssetIds, styleAssetKind, styleAssetUrl, styleFonts, withComponentFonts, withStyleAssets,
  type LoadedStyleFonts, type StyleAssetKind, type StyleAssets, type StyleAssetsOptions,
} from './component/style-assets';
export {
  DECORATION_KINDS, componentDecorations, decorationPart, styleDecorations, withComponentDecoration, withComponentDecorations,
  type ComponentDecoration, type DecorationFit, type DecorationKind,
} from './component/decorations';
export {ComponentSurfaces, SurfaceSlot, type ComponentDocumentState, type SurfaceChannel, type SurfaceEntry, type SurfaceMedia} from './component/surfaces';
export {
  bindBufferView, bindComponentElement, componentTarget, configureComponentElement, createComponentElement, defineComponentElements, fitComponentElement, rebindsOnConfig,
  type BufferViewOptions, type ComponentBindOptions,
} from './component/views';
export {createComponentPlugins, resolveComponentAsset, type ComponentPluginOptions} from './component/plugins';
export {listenToMidiControls, midiControlEvent, projectFollowsMidi} from './component/devices';
export {COMPONENT_FRAME, componentContents, componentFrame, componentStage, withComponentStage, defineComponentElement, keepComponentSessionPreloaded, mountComponent,
  type ComponentContent, type ComponentFrameLayout, type ComponentFrameRect, type ComponentHandle, type MountComponentOptions} from './component/mount';
export {
  componentAssetDataUri, componentAssetMediaType, componentModuleSource, componentPageSource, componentResources,
  componentStandaloneModuleSource, componentStandalonePageSource, componentWamSource, embeddedProcessorPlugin, standardPluginIds,
  type ComponentExportOptions, type ComponentPageOptions, type ComponentStandaloneOptions, type ComponentWamExportOptions, type EmbeddedProcessor,
} from './component/export';
export {ARRANGEMENT_VIEW_STYLE_CONTRACT, ArrangementViewElement, defineArrangementViewElement, type ArrangementViewEventMap} from './component/arrangement-view';
export {createComponentBench, projectChannelKinds, type BenchOutput, type ComponentBench, type ComponentBenchOptions} from './component/bench';
export {
  createComponentWam,
  type ComponentWamConstructor, type ComponentWamDescriptor, type ComponentWamInstance, type ComponentWamNode, type ComponentWamOptions, type ComponentWamParameterInfo,
} from './component/wam';
