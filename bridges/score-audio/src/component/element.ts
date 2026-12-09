// @webmusic/bridge/component/element — a component on a page (DEC-166): its
// project mounted in a host or defined as a custom element (DEC-078), the
// packages' Components it places, their controls, a box's settings applied to
// its Element, style rules and skins compiled against the UI Kit's style
// contracts (DEC-101), a theme's fonts in a document, and a component as a Web
// Audio Module (DEC-100). It uses the UI Kit and the packages' Elements, so it
// needs @webmusic/ui installed; `@webmusic/bridge/component` holds the same
// components as data and needs neither.
export {CONTROL_KINDS, controlCaption, controlKindOf, controlSize, mountModuleControl, padResponseTrace, type ModuleControlView} from './controls';
export {
  COMPONENT_FRAME_CONTRACT, STYLE_CONTRACTS, STYLE_PROPERTIES, adoptStyleRules, boxStyleContracts, compileStyleRules, componentRules, componentStyleContract, componentStyleContracts,
  controlStyleContract, isRuleDeclaration, ownRules, styleContract, styleContractsOf, styleProperty, stylePropertiesOf, styleRules, withComponentRules, withOwnRules, withStyleRule,
  type AdoptedStyleRules, type SkinKind, type StyleContract, type StylePart, type StylePartKind, type StyleProperty, type StylePropertyGroup, type StyleRule, type StyleState,
  type StyleToken, type StyleValueKind,
} from './rules';
export {
  SKINNED_CONTROL_KINDS, SKIN_LAYER_KINDS, componentSkins, controlSkin, ownSkin, skinAssetIds, skinStyleContract, styleSkin, withComponentSkin, withOwnSkin,
  type LayeredSkinDefinition, type SkinLayer, type SkinLayerKind,
} from './skins';
export {
  bindBufferView, bindComponentElement, componentTarget, configureComponentElement, createComponentElement, fitComponentElement, rebindsOnConfig,
  type BufferViewOptions, type ComponentBindOptions,
} from './views';
export {COMPONENT_FRAME, componentContents, componentFrame, componentStage, withComponentStage, defineComponentElement, keepComponentSessionPreloaded, mountComponent,
  type ComponentContent, type ComponentFrameLayout, type ComponentFrameRect, type ComponentHandle, type MountComponentOptions} from './mount';
export {
  createComponentWam,
  type ComponentWamConstructor, type ComponentWamDescriptor, type ComponentWamInstance, type ComponentWamNode, type ComponentWamOptions, type ComponentWamParameterInfo,
} from './wam';
export {
  THEME_TOKENS, applyComponentStyle, componentSettings, loadStyleFonts, settableAttributes, themeToken,
  type LoadedStyleFonts, type Registry, type ThemeToken, type ThemeTokenKind,
} from './presentation';
export {OFFICIAL_ELEMENT_TAGS, defineComponentElements, defineManifestElement} from './registry';
