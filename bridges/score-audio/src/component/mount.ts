// A component as a page element (DEC-078, Max's standalone): a project made
// of modules runs in a ModuleProjectRuntime over the standard plugins and
// shows its presentation — the modules that show a control and the components placed
// where the author put them — and nothing else (DEC-098): no transport of its
// own and no room kept round the contents. A component that is played places
// a `player`, a `track` or a `playbar`; a host may also call `play()`.
//
// The parameters the component publishes (DEC-100) are its handle's `params`:
// the page that holds it turns them, as a graph that holds it would. The
// project's bindings and mappings are applied by its runtime, which listens
// to no device: a key pressed inside the component is handed to them here,
// and so is what the MIDI inputs send when the project follows a MIDI
// device (`./devices`), unless the host says it hands those over itself. A
// host that has another device hands its events to `runtime.control`.
//
// Ownership: `mountComponent` creates and disposes the runtime, its audio
// environment (unless one is lent), the view slots, the elements and their
// bindings, and the MIDI inputs it listens to. `destroy()` releases
// everything it made. A player, playbar or
// desk placed in the project borrows the runtime's Session (DEC-084), which
// this host preloads as members join (DEC-069).

import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import {MidiAccessSource} from '@webmusic/score/play/headless';
import {ModuleAudioEnvironment, ModuleProjectRuntime, NestedComponent, ParamSurface, PolyComponent, PublishedParameter, keepProjectSessionPreloaded, ProjectPluginRegistry, moduleControlOf, parseModuleProject,
  type ComponentBoundary, type ModuleProject, type ParamHandle, type ProjectAssetReference, type ProjectModuleRecord, type ProjectPluginFactory} from '@webmusic/kernel/module';
import {controlCaption, controlKindOf, controlSize, mountModuleControl, type ModuleControlView} from './controls';
import {listenToMidiControls, projectFollowsMidi} from './devices';
import {createComponentPlugins, resolveComponentAsset, type ComponentPluginOptions} from './plugins';
import {componentManifestOf, manifestFor, migrateBufferViews, ownLevelContexts} from './manifest';
import {ComponentSurfaces} from './surfaces';
import {COMPONENT_FRAME_CONTRACT, adoptStyleRules, boxStyleContracts, compileStyleRules, componentStyleContract, componentStyleContracts, controlStyleContract, ownRules,
  type AdoptedStyleRules, type StyleContract} from './rules';
import type {StyleSource} from './settings';
import {componentDecorations, decorationPart, type ComponentDecoration} from './decorations';
import {SKINNED_CONTROL_KINDS, componentSkins, controlSkin, skinAssetIds, skinStyleContract} from './skins';
import {createStyleAssets, loadStyleFonts, styleFonts} from './style-assets';
import {createLayeredSkin, type ControlSkin, type LayeredSkinDefinition} from '@webmusic/ui';
import {applyComponentStyle, ownStyle, styleDeclarations} from './theme';
import {bindComponentElement, componentTarget, configureComponentElement, createComponentElement, defineComponentElements, fitComponentElement} from './views';

export interface MountComponentOptions extends Omit<ComponentPluginOptions, 'surfaces'> {
  /** Replace the standard plugins entirely; `extra`, `midi`, `wam` and `modules` are then ignored. */
  readonly plugins?: readonly ProjectPluginFactory[];
  /**
   * Load an asset; defaults to `resolveComponentAsset` relative to `base`.
   * It is asked for the pictures and fonts a style names as well (DEC-101),
   * for which it gives an address as text, a `Blob` or the bytes.
   */
  readonly resolveAsset?: (asset: ProjectAssetReference, signal: AbortSignal) => unknown | Promise<unknown>;
  /** Base URL for asset URIs. Defaults to the page. */
  readonly base?: string | URL;
  /**
   * Assets carried with the component (DEC-095): a project asset URI mapped
   * to a `data:` URI of its bytes, read in place of the address. Ignored when
   * `resolveAsset` is given.
   */
  readonly embedded?: Readonly<Record<string, string>>;
  /** Lend an audio environment; by default the component owns one. */
  readonly audio?: ModuleAudioEnvironment;
  /** Where the component plays, in place of its AudioContext's destination: a node of the same context. */
  readonly destination?: () => AudioNode | undefined;
  /**
   * The outside of the component (DEC-100): what the inlet and outlet
   * modules of its own level reach — audio, notes and messages a host feeds it and
   * takes from it. `createComponentWam` lends a plugin's own ports here.
   */
  readonly boundary?: ComponentBoundary;
  /**
   * Whether the component hears the MIDI inputs for its bindings and
   * mappings (DEC-100). By default it does when its project follows a MIDI
   * device — a controller, a pitch bend, a program change or a pressure —
   * through `midi`, the access its MIDI modules share, and asks for none
   * otherwise; where the browser has no Web MIDI, or the user refuses it,
   * nothing is heard and nothing fails. `false` for a host that hands those
   * events to `runtime.control` itself, as a plugin host and an editor do.
   */
  readonly midiControls?: boolean;
  /** Let buffers shown by `clip` components be edited and written back. Default false. */
  readonly editableBuffers?: boolean;
  /** Label of the region. Defaults to the project ID. */
  readonly label?: string;
  /**
   * Whose style the component shows (DEC-090): its `own` theme and its boxes'
   * own styles, the default, or with `inherit` neither, so it takes the style
   * of the page or app that holds it. `ComponentHandle.setStyling` changes it.
   */
  readonly styling?: StyleSource;
  /**
   * Where each shown box goes in a page the host lays out itself (DEC-092):
   * given, the component draws no frame or stage of its own, and
   * each box's Element is put in the element this returns for its record. A
   * box given none is not shown. An official component fills the width of
   * its place; a control keeps its own size. The theme is written
   * on `host`.
   */
  readonly place?: (record: ProjectModuleRecord) => HTMLElement | null | undefined;
  /**
   * Start where the project's Session was when it was saved. By default a
   * component starts at the beginning (DEC-094): where its author last
   * stopped is the editor's state, not the component's.
   */
  readonly keepPosition?: boolean;
  readonly onError?: (error: unknown) => void;
}

export interface ComponentHandle {
  readonly runtime: ModuleProjectRuntime;
  /** Settles when the project is restored; rejects with the restore failure. */
  readonly ready: Promise<void>;
  /**
   * The parameters the component publishes (DEC-100): the handle of each
   * `PublishedParameter` at its top level, by name, the first of a name
   * winning. Borrowed: set a value with `setBaseValue`, follow it with
   * `subscribe`, never dispose one. Empty until `ready` settles and after
   * `destroy()`; read it again after `ready`, since a restored project has
   * new handles. `save()` writes their values.
   */
  readonly params: ParamSurface;
  /**
   * The project as it stands: live parameter values and, in the config of
   * each box that plays one, the score as its views edited it (DEC-087).
   * Mounting what it resolves to gives the same component again.
   */
  save(): Promise<ModuleProject>;
  /** Choose whose style the component shows (DEC-090), in place: nothing is rebuilt. */
  setStyling(source: StyleSource): void;
  /**
   * Show the style of `project` in place (DEC-101): its theme's tokens,
   * rules, skins and fonts, and each box's own settings, style, rules and
   * skin, for the boxes this component already shows, with the pictures and
   * fonts read from that project's assets; and its text and media as they
   * now are (DEC-102), added, changed and removed in place. Nothing is rebuilt and nothing that sounds is
   * touched, so an editor calls it as a style is changed. A project with
   * other modules or connections is mounted anew instead.
   */
  restyle(project: unknown): void;
  /** Start the component's Session; call it from a user gesture so audio may start. */
  play(): Promise<void>;
  pause(): Promise<void>;
  destroy(): void;
}

/**
 * The frame `mountComponent` draws around a presentation (DEC-094, DEC-098),
 * in CSS pixels: the rule around the contents, the height past which its
 * stage scrolls, and the control height its contents are drawn with. The
 * frame holds nothing but the contents — no transport and no room round them
 * — so two boxes placed edge to edge stay edge to edge, and a box at the edge
 * of the presentation meets the rule. Boxes are placed in pixels, so the
 * frame sets `--wm-control-size` in pixels too: a strip is as high in a page
 * with another root font size as it was where its author placed a box under
 * it. A theme may set another size; a component that inherits its style
 * takes the page's. An editor that shows the component as it will be exported
 * reads them here, or asks {@link componentFrame}.
 */
export const COMPONENT_FRAME = Object.freeze({rule: 1, maxStageHeight: 640, controlSize: 32});
const {rule: RULE, maxStageHeight: MAX_STAGE, controlSize: CONTROL_SIZE} = COMPONENT_FRAME;

/** A rectangle in a presentation's coordinates. */
export interface ComponentFrameRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface ComponentFrameLayout {
  /** The whole frame: the stage and the rule round it. */
  readonly frame: ComponentFrameRect;
  /** The stage as it is shown: at most `COMPONENT_FRAME.maxStageHeight` high. */
  readonly stage: ComponentFrameRect;
  /** How high the stage's contents are; more than `stage.height` when it scrolls. */
  readonly contentHeight: number;
}

/**
 * Where `mountComponent` draws its frame around boxes placed at these
 * rectangles (DEC-098), in the same coordinates: the stage is the boxes'
 * bounds, from the box furthest up and left to the one furthest down and
 * right, and the rule runs round it. Give each box the size it is drawn at —
 * the size its presentation gives it, or its rendered one. With no boxes the
 * stage is empty at the origin. In a host narrower than the frame, the frame
 * is as wide as the host instead.
 *
 * `declared` is the stage the presentation's author sized
 * ({@link componentStage}, DEC-103): the stage is then that size with its
 * corner at the presentation's origin, it does not scroll, and what a box
 * or a decoration has outside it is not shown.
 */
export function componentFrame(boxes: readonly ComponentFrameRect[], declared?: Readonly<{width: number; height: number}>): ComponentFrameLayout {
  // A stage its author sized (DEC-103) is that size at the presentation's origin, wherever the boxes are and however high.
  if (declared) {
    const stage = Object.freeze({x: 0, y: 0, width: declared.width, height: declared.height});
    return Object.freeze({contentHeight: declared.height, stage,
      frame: Object.freeze({x: -RULE, y: -RULE, width: declared.width + 2 * RULE, height: declared.height + 2 * RULE})});
  }
  const left = boxes.length ? Math.min(...boxes.map(box => box.x)) : 0, top = boxes.length ? Math.min(...boxes.map(box => box.y)) : 0;
  const width = Math.max(0, ...boxes.map(box => box.x + box.width - left)), contentHeight = Math.max(0, ...boxes.map(box => box.y + box.height - top));
  const height = Math.min(contentHeight, MAX_STAGE);
  return Object.freeze({contentHeight, stage: Object.freeze({x: left, y: top, width, height}),
    frame: Object.freeze({x: left - RULE, y: top - RULE, width: width + 2 * RULE, height: height + 2 * RULE})});
}

/**
 * The stage a presentation's author sized (DEC-103): the project's
 * `layout.stage`, a width and a height from 1 to 16384 pixels. Undefined
 * when it declares none, or one that is malformed; the stage is then as
 * large as what it holds.
 */
export function componentStage(project: {readonly layout: {readonly stage?: unknown}}): Readonly<{width: number; height: number}> | undefined {
  const stage = project.layout.stage as {width?: unknown; height?: unknown} | undefined;
  const side = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 16384;
  return stage && typeof stage === 'object' && side(stage.width) && side(stage.height) ? Object.freeze({width: stage.width, height: stage.height}) : undefined;
}

/** `project` with its stage sized, or as large as what it holds again for undefined. */
export function withComponentStage(project: ModuleProject, stage: Readonly<{width: number; height: number}> | undefined): ModuleProject {
  const {stage: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: stage ? {...layout, stage: {width: stage.width, height: stage.height}} : layout});
}

/** Each mounted component's scope: its root and its boxes carry it, and its rules select by it. */
let componentCount = 0;
let boxCount = 0;

const STYLE = `
:host { display: block; max-width: 100%; }
/* How the frame and a nested box look is at zero specificity (DEC-101), so a rule for component-root or
   component-nested restyles it; how the boxes are laid out is not a rule's to change, and keeps its selectors. */
:where(.wmc) { color: var(--wm-foreground, light-dark(#111, #eee)); background: var(--wm-background, var(--wm-surface, light-dark(#fff, #111))); border: var(--wm-component-border, ${RULE}px solid var(--wm-border, light-dark(#111, #eee))); border-radius: var(--wm-component-radius, var(--wm-control-radius, 0)); font: 12px/1.4 var(--wm-font-family, ui-monospace, monospace); }
.wmc { box-sizing: border-box; display: flex; flex-direction: column; width: max-content; max-width: 100%; }
.wmc__stage { position: relative; overflow: auto; scrollbar-width: none; }
/* A stage its author sized (DEC-103) shows what is on it and nothing else. */
.wmc__stage[data-sized] { overflow: hidden; max-width: 100%; }
.wmc__extent { pointer-events: none; }
.wmc__stage::-webkit-scrollbar { display: none; }
.wmc__item { position: absolute; box-sizing: border-box; }
/* A nested component's contents sit inside its cell, framed as Studio frames them. */
/* The frame's rule is one pixel in componentFrame's arithmetic too (DEC-098), so it reads no line width. */
:where(.wmc__nested) { border: 1px solid var(--wm-border, light-dark(#111, #eee)); }
/* Text and media placed beside the boxes (DEC-102): where and how large is the author's; how one looks is a rule's. */
.wmc__decor { position: absolute; box-sizing: border-box; margin: 0; }
:where(.wmc__decor) { display: block; overflow: hidden; }
:where(.wmc__decor[data-kind="text"]) { white-space: pre-wrap; overflow-wrap: anywhere; }
:where(.wmc__decor[data-kind="picture"], .wmc__decor[data-kind="video"]) { object-fit: contain; pointer-events: none; }
:where(.wmc__decor[data-fit="cover"]) { object-fit: cover; }
:where(.wmc__decor[data-fit="fill"]) { object-fit: fill; }
/* Each Element is a block, as in Studio's boxes, so the width it is given holds. A control lays out
   its own cells to fill its box: made a block, its button, switch or grid shrinks to nothing. */
.wmc__item:not([data-kind="control"]) > :not(style) { display: block; }
/* The box carries the width, natural or resized, and the Element fills it: an Element may own its inline width. */
.wmc__item > :not(style) { box-sizing: border-box; width: 100%; }
.wmc__item[data-sized] { overflow: hidden; }
/* Placed by the host in a page of its own (DEC-092): in the flow, a component as wide as its place. */
.wmc__placed { position: relative; box-sizing: border-box; max-width: 100%; }
.wmc__placed > :not(style) { box-sizing: border-box; width: 100%; }
.wmc__placed:not([data-kind="control"]) > :not(style) { display: block; }
.wmc__placed[data-kind="component"] { width: 100% !important; }
/* A place that asks to be filled (DEC-155): the face covers it, and a component made of objects places its boxes in proportion. */
.wmc__placed[data-fill] { position: absolute; inset: 0; width: 100% !important; height: 100% !important; max-width: none; }
:where(.wmc__nested[data-fill]) { border: 0; }
.wmc__item[data-fill] > :not(style) { width: 100%; height: 100%; }
/* A drawing in a resized box may be shorter than it would choose to be. */
.wmc__item[data-sized] [part~="plot"] { min-height: 32px; }
`;

/** One thing a level of a component shows, where its presentation puts it. */
export interface ComponentContent {
  readonly record: ProjectModuleRecord;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  /** A module that shows a control, an official component, or a nested component set to show what it holds. */
  readonly kind: 'control' | 'component' | 'nested';
}

const isShell = (record: ProjectModuleRecord | undefined) => record?.plugin.id === NestedComponent.type || record?.plugin.id === PolyComponent.type;

/** What a module shows in a presentation, if anything. */
function contentKind(record: ProjectModuleRecord): ComponentContent['kind'] | undefined {
  if (componentManifestOf(record.plugin.id)) return 'component';
  if (controlKindOf(record)) return 'control';
  return isShell(record) && record.config.embed === true ? 'nested' : undefined;
}

/**
 * What one level of a component shows (DEC-089): its controls, its
 * official components and the nested components set to show what they hold,
 * each where the presentation puts it — or, when nothing of that level is
 * placed, where it sits on the canvas. `shell` names a nested component; by
 * default the level is the component itself, everything not inside a nested
 * one. Studio's boxes and `mountComponent` show the same things.
 */
export function componentContents(input: unknown, shell?: string): readonly ComponentContent[] {
  const project = parseModuleProject(input);
  const byId = new Map(project.modules.map(record => [record.id, record]));
  const contexts = new Map(project.contexts.map(context => [context.id, context]));
  // A context belongs to the nearest nested component that owns it or one of its parents.
  const owner = (contextId: string): string | undefined => {
    for (let context = contexts.get(contextId); context; context = context.parentId ? contexts.get(context.parentId) : undefined) {
      if (context.ownerModuleId && isShell(byId.get(context.ownerModuleId))) return context.ownerModuleId;
    }
    return undefined;
  };
  // Copies of a poly's voices repeat the first voice; show none of them.
  const members = project.modules.filter(record => owner(record.contextId) === shell && !record.id.includes('~v'));
  const shown = new Map(members.flatMap(record => { const kind = contentKind(record); return kind ? [[record.id, kind] as const] : []; }));
  const placed = (project.layout.presentation ?? []).filter(item => shown.has(item.moduleId));
  if (placed.length) {
    return placed.map(item => ({record: byId.get(item.moduleId)!, x: item.x, y: item.y, kind: shown.get(item.moduleId)!,
      ...(item.width !== undefined ? {width: item.width} : {}), ...(item.height !== undefined ? {height: item.height} : {})}));
  }
  const positions = new Map(project.layout.modules.map(item => [item.moduleId, item]));
  return members.filter(record => shown.has(record.id)).map(record => {
    const at = positions.get(record.id);
    return {record, x: at?.x ?? 0, y: at?.y ?? 0, kind: shown.get(record.id)!,
      ...(at?.width !== undefined ? {width: at.width} : {}), ...(at?.height !== undefined ? {height: at.height} : {})};
  });
}

/**
 * A member whose score is a document still being applied (DEC-086) cannot
 * prepare yet: a moment, not a failure.
 */
const notYetApplied = (error: unknown): boolean => (error as {name?: unknown; code?: unknown} | null)?.name === 'ScoreDocumentApplicationError'
  && (error as {code?: unknown}).code === 'not-ready';

/**
 * Preload a runtime's Session as members join it (DEC-069): the host owns that
 * Session, so a placed player's sound, parameters and inserts are real before
 * the first play. Kernel's `keepProjectSessionPreloaded` with the Score
 * documents' wait (DEC-094); a runtime made with `preload` needs neither.
 * Returns the release function.
 */
export function keepComponentSessionPreloaded(runtime: ModuleProjectRuntime, onError: (error: unknown) => void = () => {}): () => void {
  return keepProjectSessionPreloaded(runtime, {transient: notYetApplied, onError});
}

/** Run `project` in `host` and show its presentation. */
export function mountComponent(host: HTMLElement | ShadowRoot, input: unknown, options: MountComponentOptions = {}): ComponentHandle {
  // A presented buffer showed its samples before DEC-081; a `clip` shows them now.
  const project = migrateBufferViews(parseModuleProject(input));
  const document = (host as Node).ownerDocument ?? globalThis.document;
  const report = options.onError ?? ((error: unknown) => console.error(error));
  const surfaces = new ComponentSurfaces();
  const audio = options.audio ?? new ModuleAudioEnvironment();
  const registry = new ProjectPluginRegistry();
  // One access to MIDI for the project's MIDI modules and for the devices its bindings follow.
  const midi = options.midi ?? new MidiAccessSource();
  const registrations = (options.plugins ?? createComponentPlugins({...options, midi, surfaces, modules: {onError: report, ...options.modules}}))
    .map(plugin => registry.register(plugin));
  const runtime = new ModuleProjectRuntime({
    audio, plugins: registry, connect: surfaces.connect, onCleanupError: report,
    ...(options.destination ? {destination: options.destination} : {}), ...(options.boundary ? {boundary: options.boundary} : {}),
    // The runtime preloads the Session it owns as members join (DEC-069, DEC-094).
    preload: {transient: notYetApplied, onError: report},
    // A compressed recording is decoded by the browser, in the context the component plays in.
    resolveAsset: options.resolveAsset ?? ((asset, signal) => resolveComponentAsset(asset, signal, options.base, options.embedded, () => audio.prepare())),
  });
  defineComponentElements();

  // Whose rules are whose (DEC-101): the component's root and every box it places carry its scope, so the
  // theme's rules reach its boxes wherever a host puts them and no other component's.
  const scope = `c${componentCount += 1}`;
  const root = document.createElement('div');
  root.className = 'wmc';
  root.dataset.wmc = scope;
  root.setAttribute('part', 'component-root');
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', options.label ?? project.id);
  const style = document.createElement('style');
  // The component's theme (DEC-088) sits at its host from inside a shadow root, where a rule the page writes for the
  // element wins over it; mounted in a plain host, it is written on the root this function makes.
  const shadowed = typeof (host as ShadowRoot).host === 'object' && (host as ShadowRoot).host !== null;
  // The project whose style is shown: the mounted one, until `restyle` gives another.
  let look = project;
  let records = new Map(project.modules.map(record => [record.id, record]));
  // Whose style is shown (DEC-090): inheriting, neither the theme nor any box's own style is written.
  let styling: StyleSource = options.styling === 'inherit' ? 'inherit' : 'own';
  const configOf = (mounted: ProjectModuleRecord) => {
    const record = records.get(mounted.id) ?? mounted;
    return styling === 'own' ? record.config : {...record.config, styling: 'inherit'};
  };
  const styled: (() => void)[] = [];
  // Each box's rules, in the order the boxes were placed: its scope, what it shows, and the Element whose
  // shadow root holds its parts, when it has one.
  const ruled: {record: ProjectModuleRecord; box: string; contracts: readonly StyleContract[]; kind?: string; element?: HTMLElement; target?: HTMLElement}[] = [];
  const contracts = componentStyleContracts(document.defaultView?.customElements);
  // The pictures and fonts a style names (DEC-101), read from the assets of the project whose style is shown.
  let restyleAll = () => {};
  const assets = createStyleAssets({
    assets: project.assets, base: options.base, embedded: options.embedded, resolve: options.resolveAsset,
    onChange: () => restyleAll(), onError: report,
  });
  const image = (id: string) => assets.address(id, 'image');
  const fonts = loadStyleFonts(document, report);
  /** The theme's skins, and the one a control's box is drawn with: none while the component inherits its style. */
  let themed: {of: ModuleProject; skins: Readonly<Record<string, LayeredSkinDefinition>>} | undefined;
  const themeSkins = () => styling !== 'own' ? {} : (themed?.of === look ? themed : themed = {of: look, skins: componentSkins(look)}).skins;
  const skinFor = (record: ProjectModuleRecord, kind: string, theme = themeSkins()) => styling === 'own' ? controlSkin(kind, configOf(record), theme) : undefined;
  /** A skin as a control takes it, and what tells one drawing of it from another: its data and where its pictures are. */
  const drawn = (definition: LayeredSkinDefinition | undefined): {skin?: ControlSkin; signature: string} => definition
    ? {skin: createLayeredSkin(definition, image), signature: JSON.stringify([definition, skinAssetIds(definition).map(id => image(id) ?? null)])}
    : {signature: ''};
  const inRoots = new Map<ShadowRoot, AdoptedStyleRules>();
  let sheet: AdoptedStyleRules | undefined;
  // What was last compiled: the component's own stylesheet, and for each box the one its Element's shadow root takes.
  let compiled = {css: '', inner: new Map<object, string>()};
  /**
   * Put each box's rules in the shadow root of its Element, when it has one (DEC-101). An Element makes its
   * shadow root when it is connected, which may be after it was placed, so this runs again as boxes are laid
   * out; it writes only what changed.
   */
  const spreadRules = () => {
    for (const item of ruled) {
      const text = compiled.inner.get(item) ?? '';
      for (const element of new Set([item.element, item.target])) {
        const inner = element?.shadowRoot;
        if (!inner) continue;
        const held = inRoots.get(inner);
        // A stylesheet is made only when there is something to say, and kept, empty, once it has been.
        if (held) held.update(text); else if (text) inRoots.set(inner, adoptStyleRules(inner, inner, text));
      }
    }
  };
  /**
   * Compile the theme's rules and each box's own and adopt them (DEC-101): one stylesheet in the root that
   * holds the component, scoped to it, and one in the shadow root of each Element that has one, which is
   * that box's alone. A component that inherits its style has neither.
   */
  const applyRules = () => {
    const own = styling === 'own';
    const theme = own ? look.layout.rules : undefined;
    // A skin's named layers are parts of what it draws: the theme may name those of every skin shown, a box its own.
    const skins = themeSkins();
    const boxes = ruled.map(item => {
      const skin = item.kind ? skinFor(item.record, item.kind, skins) : undefined;
      return {item, skin, rules: own ? ownRules(configOf(item.record)) : [], named: skin ? [...item.contracts, skinStyleContract([skin])] : item.contracts};
    });
    const all = [skinStyleContract([...Object.values(skins), ...boxes.flatMap(({skin}) => skin ? [skin] : [])]), ...contracts];
    const css = [compileStyleRules(theme, all, `[data-wmc="${scope}"]`, image),
      ...boxes.map(({item, rules, named}) => compileStyleRules(rules, named, `[data-wmc-box="${item.box}"]`, image)),
      // A decoration's own rules reach it alone, after the theme's (DEC-102).
      ...(own ? decorated().map(item => compileStyleRules(item.rules, [COMPONENT_FRAME_CONTRACT], `[data-wmc-decoration="${scope}-${item.id}"]`, image)) : []),
    ].filter(Boolean).join('\n');
    const everywhere = compileStyleRules(theme, all, '', image);
    compiled = {css, inner: new Map(boxes.map(({item, rules, named}) => [item, [everywhere, compileStyleRules(rules, named, '', image)].filter(Boolean).join('\n')]))};
    if (css || sheet) {
      // The root the host is in when it is in one; otherwise the host itself, after everything it holds.
      const top = (host as Node).getRootNode?.() ?? host;
      sheet ??= adoptStyleRules(top.nodeType === 9 || top.nodeType === 11 ? top : host, host);
      sheet.update(css);
    }
    spreadRules();
  };
  // A host that places the boxes itself (DEC-092) is given no frame: the root stays off the page.
  const placing = typeof options.place === 'function';
  const themeHost = placing && typeof (host as HTMLElement).style === 'object' ? host as HTMLElement : root;
  // The control size in pixels (DEC-098), under the theme: written where the theme is, before it. Not for a
  // component that inherits its style, nor for boxes a host lays out in its own flow.
  const sized = `${shadowed ? ':host' : '.wmc'} { --wm-control-size: ${CONTROL_SIZE}px; }\n`;
  const applyTheme = () => {
    const own = styling === 'own';
    const themed = styleDeclarations(look.layout.style);
    style.textContent = `${STYLE}${own && !placing ? sized : ''}${shadowed && themed && own ? `:host { ${themed} }\n` : ''}`;
    if (!shadowed) applyComponentStyle(themeHost, styling === 'own' ? look.layout.style : undefined);
  };
  applyTheme();
  const stage = document.createElement('div');
  stage.className = 'wmc__stage';
  stage.setAttribute('part', 'component-stage');
  root.append(stage);
  host.append(style);
  if (!placing) host.append(root);

  const resume = () => {
    const context = audio.peek() as AudioContext | undefined;
    if (context?.state === 'suspended' && typeof context.resume === 'function') void context.resume();
  };
  const gestures: EventTarget = placing ? host : root;
  gestures.addEventListener('pointerdown', resume);
  gestures.addEventListener('keydown', resume);
  // A key pressed inside the component goes to the project's key bindings and mappings (DEC-100): one plain
  // character, as an editor learns it, and never one typed into a field of the component.
  const typing = (target: EventTarget | null): boolean => {
    const element = target as (HTMLElement & {isContentEditable?: boolean}) | null;
    const tag = element?.localName;
    return tag === 'input' || tag === 'textarea' || tag === 'select' || element?.isContentEditable === true;
  };
  const keyed = (event: Event) => {
    const key = event as KeyboardEvent;
    if (key.metaKey || key.ctrlKey || key.altKey || key.repeat || typeof key.key !== 'string' || key.key.length !== 1) return;
    if (typing(key.composedPath?.()[0] ?? key.target)) return;
    try { runtime.control({kind: 'key', key: key.key.toLowerCase(), down: key.type === 'keydown'}); } catch (error) { report(error); }
  };
  gestures.addEventListener('keydown', keyed);
  gestures.addEventListener('keyup', keyed);
  // A MIDI device the project's bindings or mappings follow (DEC-100) is heard here too, so a controller bound in
  // an editor drives the component in a page. A project that follows none asks for no access to MIDI, and a
  // browser without Web MIDI, or a user who refuses it, leaves the component as it is: nothing is reported.
  const stopMidi = options.midiControls !== false && projectFollowsMidi(project)
    ? listenToMidiControls(midi, event => { try { runtime.control(event); } catch (error) { report(error); } }) : undefined;

  // One element per shown module, made once; a rebuild rebinds controls in place.
  const controls = new Map<string, ModuleControlView>();
  // Each control a skin may draw, with what it was last drawn with and how to give its box its natural size.
  const skinned: {record: ProjectModuleRecord; kind: string; view: ModuleControlView; signature: string; resize?: (skin: LayeredSkinDefinition | undefined) => void}[] = [];
  const releases: (() => void)[] = [];
  const buffers = () => { const context = audio.prepare(); return {store: sharedBuffersFor(context), context}; };
  const shown = componentContents(project);
  // The stage's corner, as componentFrame places it: the box furthest up and left. Sizes do not move it.
  // Text and media count as the boxes do (DEC-102); a host that lays the boxes out itself has its own page for them.
  const decorated = () => placing ? [] : componentDecorations(look);
  // A stage its author sized (DEC-103) has its corner at the presentation's origin. Whether there is one is
  // settled here, since it says where every box is; its size may follow a restyle.
  const sizedStage = () => placing ? undefined : componentStage(look);
  const origin = sizedStage();
  if (origin) stage.dataset.sized = 'true';
  const {x: minX, y: minY} = origin ? {x: 0, y: 0} : componentFrame([...shown, ...decorated()].map(item => ({x: item.x, y: item.y, width: 0, height: 0}))).stage;
  // The stage is exactly as large as what it holds (DEC-098), up to its host's
  // width and 640 px high, and scrolls beyond that. Sizes start from each
  // element's nominal size and follow the rendered ones.
  const extent = document.createElement('div');
  extent.className = 'wmc__extent';
  stage.append(extent);
  const cells: {cell: HTMLElement; x: number; y: number; width: number; height: number}[] = [];
  /** Each decoration's node, by its ID, and the room each takes on the stage. */
  const decor = new Map<string, {node: HTMLElement; kind: ComponentDecoration['kind']}>();
  let decorCells: {cell: HTMLElement; x: number; y: number; width: number; height: number}[] = [];
  const fit = () => {
    const declared = origin && (sizedStage() ?? origin);
    if (declared) {
      extent.style.width = `${declared.width}px`;
      extent.style.height = `${declared.height}px`;
      stage.style.width = `${declared.width}px`;
      stage.style.height = `${declared.height}px`;
      return;
    }
    let width = 0, height = 0;
    for (const item of [...cells, ...decorCells]) {
      width = Math.max(width, item.x + (item.cell.offsetWidth || item.width));
      height = Math.max(height, item.y + (item.cell.offsetHeight || item.height));
    }
    extent.style.width = `${width}px`;
    extent.style.height = `${height}px`;
    stage.style.height = `${Math.min(height, MAX_STAGE)}px`;
  };
  /**
   * Show one level's contents in `container`, offset by `left` and `top`. A
   * nested component set to show what it holds is a cell of its own, as large
   * as its contents; only the top level's cells size the stage.
   */
  const placeLevel = (contents: readonly ComponentContent[], container: HTMLElement, left: number, top: number, topLevel: boolean,
    proportion?: Readonly<{width: number; height: number}>) => {
  for (const {record, x, y, width: sizedWidth, height: sizedHeight, kind} of contents) {
    const cell = document.createElement('div');
    cell.className = 'wmc__item';
    const box = `${scope}-${boxCount += 1}`;
    cell.dataset.wmc = scope;
    cell.dataset.wmcBox = box;
    cell.setAttribute('part', kind === 'nested' ? 'component-box component-nested' : 'component-box');
    // What the cell holds decides how it is laid out: an Element is a block, a control fills its cell.
    cell.dataset.kind = kind;
    cell.style.left = `${x - left}px`;
    cell.style.top = `${y - top}px`;
    // Placed by the host: in the element it gives, in its flow, or not shown at all.
    const place = topLevel && placing ? options.place!(record) : undefined;
    if (topLevel && placing && !place) continue;
    if (place) {
      cell.className = 'wmc__placed';
      cell.style.left = cell.style.top = '';
      releases.push(() => cell.remove());
    }
    const stage = place ?? container;
    const at = {x: x - left, y: y - top};
    // A place that asks to be filled (DEC-155) is covered by the face it holds.
    const fill = !!place && place.dataset.fit === 'fill';
    if (fill) cell.dataset.fill = '';
    /** In a filled place, a box of a component made of objects stands in proportion to what holds it. */
    const proportional = (width: number, height: number) => {
      if (!proportion) return;
      const share = (value: number, of: number) => `${Math.round(value / Math.max(1, of) * 1e5) / 1e3}%`;
      cell.style.left = share(at.x, proportion.width);
      cell.style.top = share(at.y, proportion.height);
      cell.style.width = share(width, proportion.width);
      cell.style.height = share(height, proportion.height);
      cell.dataset.fill = '';
    };
    const keep = (item: {cell: HTMLElement; x: number; y: number; width: number; height: number}) => { if (topLevel) cells.push(item); };
    if (kind === 'nested') {
      // What a nested component holds, laid out by its own presentation (DEC-089).
      const inner = componentContents(project, record.id);
      // As the component itself (DEC-098): from the box furthest up and left, with no room kept before it.
      const {x: innerLeft, y: innerTop} = componentFrame(inner.map(item => ({x: item.x, y: item.y, width: 0, height: 0}))).stage;
      cell.classList.add('wmc__nested');
      cell.setAttribute('role', 'group');
      cell.setAttribute('aria-label', record.label ?? record.id);
      stage.append(cell);
      ruled.push({record, box, contracts: boxStyleContracts(undefined)});
      const width = Math.max(0, ...inner.map(item => item.x - innerLeft + (item.width ?? 0)));
      const height = Math.max(0, ...inner.map(item => item.y - innerTop + (item.height ?? 0)));
      placeLevel(inner, cell, innerLeft, innerTop, false, fill ? {width, height} : undefined);
      // Filled, it is the place's size, and what it holds stands in proportion to it.
      if (fill) { keep({cell, ...at, width, height}); continue; }
      // The cell takes what its contents take once drawn; until then, what their sizes say.
      const measure = () => {
        let right = width, bottom = height;
        for (const child of cell.children) {
          const element = child as HTMLElement;
          right = Math.max(right, element.offsetLeft + element.offsetWidth);
          bottom = Math.max(bottom, element.offsetTop + element.offsetHeight);
        }
        cell.style.width = `${right}px`;
        cell.style.height = `${bottom}px`;
      };
      measure();
      const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
      for (const child of cell.children) observer?.observe(child);
      releases.push(() => observer?.disconnect());
      keep({cell, ...at, width, height});
      continue;
    }
    // A box resized in Studio keeps its size here; its element fills it, as it fills a place that asks to be filled.
    const sized = (sizedWidth !== undefined && sizedHeight !== undefined) || fill || !!proportion;
    if (sized && !fill) { cell.style.width = `${sizedWidth ?? 0}px`; cell.style.height = `${sizedHeight ?? 0}px`; cell.dataset.sized = 'true'; }
    if (fill) cell.dataset.sized = 'true';
    const found = componentManifestOf(record.plugin.id);
    const manifest = found && manifestFor(found, configOf(record));
    if (manifest) {
      const element = createComponentElement(manifest, configOf(record), document);
      styled.push(() => configureComponentElement(element, manifest, configOf(record)));
      ruled.push({record, box, element, target: componentTarget(element, manifest),
        contracts: boxStyleContracts(componentStyleContract(manifest, document.defaultView?.customElements))});
      if (!sized) cell.style.width = `${manifest.width}px`;
      proportional(sizedWidth ?? manifest.width, sizedHeight ?? 180);
      cell.append(element);
      keep({cell, ...at, width: sizedWidth ?? manifest.width, height: sizedHeight ?? 180});
      const needsBuffers = manifest.parameters.some(parameter => parameter.buffer);
      releases.push(bindComponentElement(element, manifest, surfaces.slot(record.id), record.config, {
        onGesture: resume, onError: report, editableBuffers: options.editableBuffers, ...(needsBuffers ? {buffers: buffers()} : {}),
      }));
      // Bound before it connects, a player finds the graph's Session on its box at once (DEC-084).
      stage.append(cell);
      // In a resized box the component draws as tall as the box.
      if (sized) releases.push(fitComponentElement(element, manifest, cell));
    } else {
      const kind = controlKindOf(record)!;
      const label = record.label ?? kind;
      // A control fills its cell: the size its author gave it, or its natural one, which is its skin's when it has one.
      const definition = skinFor(record, kind);
      const natural = controlSize(kind, record.config, definition);
      stage.append(cell);
      if (!sized) { cell.style.width = `${natural.width}px`; cell.style.height = `${natural.height}px`; }
      proportional(sizedWidth ?? natural.width, sizedHeight ?? natural.height);
      const placed = {cell, ...at, width: sizedWidth ?? natural.width, height: sizedHeight ?? natural.height};
      keep(placed);
      ruled.push({record, box, kind, contracts: boxStyleContracts(controlStyleContract(kind))});
      // A control takes its own style as a component does (DEC-088).
      const restyle = () => applyComponentStyle(cell, ownStyle(configOf(record)));
      restyle();
      styled.push(restyle);
      const {skin, signature} = drawn(definition);
      const caption = kind === 'dial' ? controlCaption(record.config) : undefined;
      const view = mountModuleControl(cell, kind, {label, cardHost: place ? cell : root, onError: report, ...(caption ? {caption} : {}), ...(skin ? {skin} : {})});
      controls.set(record.id, view);
      if (SKINNED_CONTROL_KINDS.includes(kind)) skinned.push({record, kind, view, signature, ...(sized ? {} : {resize: next => {
        const size = controlSize(kind, (records.get(record.id) ?? record).config, next);
        cell.style.width = `${size.width}px`;
        cell.style.height = `${size.height}px`;
        placed.width = size.width;
        placed.height = size.height;
      }})});
    }
  }
  };
  placeLevel(shown, stage, minX, minY, true);
  fit();
  /**
   * Draw each control with the skin it now has (DEC-101): its box's own, else the theme's for its kind, else
   * its own drawing. A control is mounted again only when its skin or the address of one of its pictures
   * changed; a box its author did not size takes the skin's size.
   */
  const applySkins = () => {
    const theme = themeSkins();
    let moved = false;
    for (const item of skinned) {
      const definition = skinFor(records.get(item.record.id) ?? item.record, item.kind, theme);
      const {skin, signature} = drawn(definition);
      if (signature === item.signature) continue;
      item.signature = signature;
      item.resize?.(definition);
      moved ||= !!item.resize;
      item.view.setSkin(skin);
    }
    if (moved) fit();
  };
  /**
   * Show the presentation's text and media (DEC-102): a node for each decoration, kept by its ID, so a text
   * that is edited or a box that is moved is changed in place and a playing video is not started again. A
   * picture or a video is drawn once its asset has an address.
   */
  const applyDecorations = () => {
    const wanted = decorated();
    const ids = new Set(wanted.map(item => item.id));
    for (const [id, held] of decor) if (!ids.has(id) || held.kind !== wanted.find(item => item.id === id)!.kind) { held.node.remove(); decor.delete(id); }
    decorCells = [];
    const attribute = (node: HTMLElement, name: string, value: string | undefined) => {
      if (value === undefined) node.removeAttribute(name); else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
    };
    for (const item of wanted) {
      let held = decor.get(item.id);
      if (!held) {
        const node = document.createElement(item.kind === 'text' ? 'div' : item.kind === 'picture' ? 'img' : 'video');
        node.className = 'wmc__decor';
        node.dataset.kind = item.kind;
        node.dataset.wmc = scope;
        node.dataset.wmcDecoration = `${scope}-${item.id}`;
        node.setAttribute('part', decorationPart(item.kind));
        if (item.kind === 'picture') (node as HTMLImageElement).draggable = false;
        if (item.kind === 'video') {
          // A component's sound comes from its graph alone: a video is silent, and it loops without controls.
          const video = node as HTMLVideoElement;
          video.muted = video.loop = video.playsInline = true;
          // A browser may put a video in the tab order; a decoration takes no focus.
          video.tabIndex = -1;
          video.setAttribute('muted', '');
          video.setAttribute('disablepictureinpicture', '');
          video.autoplay = !document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        }
        held = {node, kind: item.kind};
        decor.set(item.id, held);
      }
      const {node} = held;
      const at = {x: item.x - minX, y: item.y - minY};
      node.style.left = `${at.x}px`;
      node.style.top = `${at.y}px`;
      node.style.width = `${item.width}px`;
      node.style.height = `${item.height}px`;
      if (item.kind === 'text') { if (node.textContent !== item.text) node.textContent = item.text ?? ''; }
      else {
        const address = assets.address(item.asset!, item.kind === 'picture' ? 'image' : 'video');
        attribute(node, 'src', address);
        attribute(node, 'data-fit', item.fit);
        // Named, it is a picture to assistive technology; unnamed, it is decoration and is passed over.
        if (item.kind === 'picture') attribute(node, 'alt', item.alt ?? '');
        else attribute(node, 'aria-label', item.alt);
        attribute(node, 'aria-hidden', item.alt === undefined ? 'true' : undefined);
      }
      // In the order the presentation lists them, after the boxes.
      stage.append(node);
      decorCells.push({cell: node, ...at, width: item.width, height: item.height});
    }
    fit();
  };
  applyDecorations();
  /** Load the theme's fonts whose asset is a declared font, and take back the ones it no longer names. */
  const applyFonts = () => fonts.update(styling === 'own' ? styleFonts(look.layout.fonts, look.assets) : [], id => assets.address(id, 'font'));
  applyFonts();
  applyRules();

  // An Element makes its shadow root when it is connected, which may be after this: its rules follow it there.
  const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { fit(); spreadRules(); }) : undefined;
  for (const {cell} of cells) resized?.observe(cell);

  const refresh = () => {
    for (const [id, control] of controls) control.refresh(moduleControlOf(runtime.getModule(id)));
  };
  const stopRuntime = runtime.subscribe(refresh);

  let destroyed = false;
  // A picture or a font a host loads arrives later: what named it is drawn again, and nothing once the component is gone.
  restyleAll = () => { if (destroyed) return; applyFonts(); applySkins(); applyDecorations(); applyRules(); };
  // The published parameters (DEC-100): the handles the `PublishedParameter` modules of the project's own level own —
  // at the top, or in the context of a bus there, but not inside a nested component — as one surface that is made
  // again only when a handle is another one.
  const topLevel = ownLevelContexts(project);
  const publishers = project.modules.filter(record => record.plugin.id === PublishedParameter.type && topLevel.has(record.contextId));
  let published = new ParamSurface([]);
  const publishedParameters = (): ParamSurface => {
    const handles: ParamHandle[] = [];
    const seen = new Set<string>();
    if (!destroyed) for (const record of publishers) {
      for (const handle of runtime.getModule(record.id)?.params ?? []) {
        if (handle.snapshot.disposed || seen.has(handle.descriptor.id)) continue;
        seen.add(handle.descriptor.id);
        handles.push(handle);
      }
    }
    if (handles.length !== published.handles.length || handles.some((handle, index) => handle !== published.handles[index])) published = new ParamSurface(handles);
    return published;
  };
  // A component starts at the beginning unless its host keeps the saved position (DEC-094).
  const ready = runtime.restore(options.keepPosition ? project : {...project, session: {...project.session, positionSeconds: 0}}).then(() => { refresh(); if (!destroyed) spreadRules(); });
  ready.catch(report);
  const handle: ComponentHandle = {
    runtime, ready,
    get params() { return publishedParameters(); },
    setStyling(source) {
      const next: StyleSource = source === 'inherit' ? 'inherit' : 'own';
      if (destroyed || next === styling) return;
      styling = next;
      applyTheme();
      for (const restyle of styled) restyle();
      restyleAll();
    },
    restyle(next) {
      if (destroyed) return;
      look = parseModuleProject(next);
      records = new Map(look.modules.map(record => [record.id, record]));
      assets.declare(look.assets);
      applyTheme();
      for (const restyle of styled) restyle();
      restyleAll();
    },
    async save() {
      await ready;
      // An edit is encoded off the call that made it.
      await surfaces.settled();
      return runtime.exportProject();
    },
    async play() {
      await ready;
      const context = audio.prepare() as AudioContext;
      if (context.state === 'suspended' && typeof context.resume === 'function') await context.resume();
      const session = runtime.session;
      if (!session) return;
      if (session.snapshot.ended) await session.seek(0);
      await session.play();
    },
    async pause() { await runtime.session?.pause(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      resized?.disconnect();
      stopRuntime();
      for (const control of controls.values()) control.destroy();
      // Off the page first: a player that loses its lent Session then is
      // leaving, and does not start a Session of its own.
      root.remove();
      style.remove();
      sheet?.remove();
      for (const adopted of inRoots.values()) adopted.remove();
      inRoots.clear();
      fonts.release();
      assets.release();
      for (const release of releases) { try { release(); } catch (error) { report(error); } }
      runtime.dispose();
      for (const registration of registrations) registration.release();
      if (!options.audio) audio.dispose();
      gestures.removeEventListener('pointerdown', resume);
      gestures.removeEventListener('keydown', resume);
      gestures.removeEventListener('keydown', keyed);
      gestures.removeEventListener('keyup', keyed);
      stopMidi?.();
    },
  };
  return handle;
}

/**
 * Define a custom element that runs `project`: each instance mounts it in its
 * shadow root when connected and releases it when disconnected. An instance
 * offers the running component as `component` and its published parameters
 * (DEC-100) as `params`. Returns the
 * element class; an already defined tag is left as it is.
 */
export function defineComponentElement(tag: string, project: unknown, options: MountComponentOptions = {}): CustomElementConstructor {
  const existing = customElements.get(tag);
  if (existing) return existing;
  const document = parseModuleProject(project);
  const source = (element: HTMLElement): StyleSource => element.getAttribute('styling') === 'inherit' ? 'inherit' : 'own';
  class WebMusicComponentElement extends HTMLElement {
    /** `styling="inherit"` sets the component's own theme and styles aside for those of what holds it (DEC-090). */
    static readonly observedAttributes = ['styling'];
    #handle?: ComponentHandle;
    attributeChangedCallback(): void { this.#handle?.setStyling(source(this)); }
    /** The running component, while connected. */
    get component(): ComponentHandle | undefined { return this.#handle; }
    /** The parameters the component publishes (DEC-100), while connected: `component.params`. */
    get params(): ParamSurface | undefined { return this.#handle?.params; }
    connectedCallback(): void {
      if (this.#handle) return;
      const root = this.shadowRoot ?? this.attachShadow({mode: 'open'});
      this.#handle = mountComponent(root, document, {...options, label: this.getAttribute("aria-label") ?? options.label,
        styling: this.hasAttribute('styling') ? source(this) : options.styling});
    }
    disconnectedCallback(): void { this.#handle?.destroy(); this.#handle = undefined; }
  }
  customElements.define(tag, WebMusicComponentElement);
  return WebMusicComponentElement;
}
