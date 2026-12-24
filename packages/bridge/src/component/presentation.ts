// What a component's Element accepts and how a page shows it (DEC-174): the
// DOM side of the component runtime. Which of a box's settings its Element
// takes reads the Element's observed attributes from a custom element
// registry; a style is written on an element; a theme's fonts are added to a
// document. The plain project data these read is `@webmusic/bridge/component`'s.

import type {ModuleProject, ProjectFont} from '@webmusic/kernel/module';
import {THEME_TOKENS} from '@webmusic/ui';
import {fontNames, type FontNames} from './font-names';
import type {ComponentManifest} from './manifest';
import {componentStyleContracts} from './rules';
import {GRAPH_ATTRIBUTES, MAX_VALUE, entries, isColorAttribute, isStyleSetting, styleSource, type ComponentSettings} from './settings';
import {styleAssetUrl} from './style-assets';
import {styleSettings} from './theme';

// The shared roles are the UI Kit's own list (DEC-094): this entry passes
// them on, so a host that mounts components need not import the kit for them.
export {THEME_TOKENS, themeToken, type ThemeToken, type ThemeTokenKind} from '@webmusic/ui';

/** A custom element registry, or the part of one a setting reads. */
export type Registry = Pick<CustomElementRegistry, 'get'>;
const registryOf = (registry?: Registry): Registry | undefined => registry ?? (globalThis as {customElements?: Registry}).customElements;

/**
 * The attributes a setting may write on a component's Element: those the
 * Element observes, less the graph's, the box arguments', the manifest's
 * locked ones and those it marks as published parameters (DEC-100). Empty
 * until the Element is defined.
 */
export function settableAttributes(manifest: ComponentManifest, registry?: Registry): readonly string[] {
  const observed = (registryOf(registry)?.get(manifest.tag) as {observedAttributes?: readonly string[]} | undefined)?.observedAttributes ?? [];
  const taken = new Set([...GRAPH_ATTRIBUTES, ...(manifest.locked ?? []), ...manifest.parameters.flatMap(parameter => parameter.attribute ? [parameter.attribute] : []),
    ...(manifest.params ?? []).flatMap(parameter => parameter.attribute ? [parameter.attribute] : [])]);
  return observed.filter(name => !taken.has(name));
}

/**
 * The settings in `config` that may be applied to the component's Element;
 * anything else in `attributes` or `style` is left out without an error, so
 * a project written for a later Element still loads. A box that inherits its
 * style (DEC-090) has none of its own applied, nor a colour an attribute
 * gives it ({@link isColorAttribute}); its other attributes stay.
 */
export function componentSettings(manifest: ComponentManifest, config: Readonly<Record<string, unknown>>, registry?: Registry): ComponentSettings {
  const settable = new Set(settableAttributes(manifest, registry));
  const own = styleSource(config) === 'own';
  const attributes: Record<string, string> = {};
  for (const [name, value] of entries(config.attributes)) {
    if (settable.has(name) && typeof value === 'string' && value.length <= MAX_VALUE && (own || !isColorAttribute(name))) attributes[name] = value;
  }
  const style: Record<string, string> = {};
  if (own) for (const [name, value] of entries(config.style)) if (isStyleSetting(name, value)) style[name] = value.trim();
  return {attributes, style};
}

const written = new WeakMap<HTMLElement, Map<string, string>>();

/**
 * Write `style` on `element` as custom properties and take back those an
 * earlier call wrote that it no longer holds. Used for a box's own style
 * and for a theme on a root the host owns.
 */
export function applyComponentStyle(element: HTMLElement, style: unknown): void {
  const next = styleSettings(style);
  const before = written.get(element) ?? new Map<string, string>();
  for (const name of before.keys()) if (!(name in next)) element.style.removeProperty(name);
  // Only what changed is written: a host applies the same style again every time it draws its boxes.
  for (const [name, value] of Object.entries(next)) if (before.get(name) !== value) element.style.setProperty(name, value);
  written.set(element, new Map(Object.entries(next)));
}

/** A theme's fonts in a document, under family names of the component's own. */
export interface LoadedStyleFonts {
  /**
   * `project` as it is drawn in this document: its styles name its fonts as
   * the faces here are named. Draw this one and save the project itself. A
   * project without fonts is returned as it is.
   */
  named(project: ModuleProject): ModuleProject;
  /** A style sheet, or the declarations of a `style`, that sets other text of the page in fonts of the project last `named`: with the names they have here. */
  css(text: string): string;
  /** Load `fonts` whose asset has an address and take back the faces that are no longer among them. */
  update(fonts: readonly ProjectFont[], address: (asset: string) => string | undefined): void;
  /** Take back every face this added. */
  release(): void;
}

interface FaceSet { add(face: unknown): unknown; delete(face: unknown): unknown }
type FontView = {FontFace?: new (family: string, source: string, descriptors?: Record<string, string>) => {load(): Promise<unknown>}};
/** How many components have named their fonts in a document: kept on it, so that two copies of this package in one page count together. */
const NAMED = Symbol.for('webmusic.component.fonts');

/**
 * Add a theme's fonts to `document` as font faces, which reach every shadow
 * root in it. A document has one list of faces for all its text, so each
 * family is added under a name of this component's own, `wm-font-1-1`: no
 * text of the page that holds the component is drawn with it, whatever the
 * project calls its fonts, and no other component's. Draw the project that
 * `named` gives, whose styles say those names. Where the document has no font
 * faces to add to, nothing is done.
 */
export function loadStyleFonts(document: Document, onError: (error: unknown) => void = () => {}): LoadedStyleFonts {
  const view = document.defaultView as (FontView & {customElements?: Registry}) | null;
  const faces = (document as unknown as {fonts?: FaceSet}).fonts;
  const able = typeof view?.FontFace === 'function' && !!faces && typeof faces.add === 'function' && typeof faces.delete === 'function';
  const names = new Map<string, string>(), held = new Map<string, unknown>();
  let own: number | undefined, written: FontNames | undefined;
  const nameOf = (family: string): string => {
    const page = document as Document & {[NAMED]?: number}, key = family.toLowerCase();
    own ??= page[NAMED] = (page[NAMED] ?? 0) + 1;
    if (!names.has(key)) names.set(key, `wm-font-${own}-${names.size + 1}`);
    return names.get(key)!;
  };
  return {
    named(project) {
      written = undefined;
      if (!able || !project.layout.fonts?.length) return project;
      const tokens = [...THEME_TOKENS, ...componentStyleContracts(view!.customElements).flatMap(contract => contract.tokens)];
      written = fontNames(project, nameOf, tokens.filter(token => token.kind === 'font').map(token => token.name));
      return written.project;
    },
    css: text => written ? written.css(text) : text,
    update(fonts, address) {
      if (!able) return;
      const wanted = new Map<string, {family: string; source: string; weight: string; style: string}>();
      for (const {family, asset, weight = 'normal', style = 'normal'} of fonts) {
        const source = address(asset);
        if (source !== undefined) wanted.set(JSON.stringify([nameOf(family), weight, style, source]), {family: nameOf(family), source, weight, style});
      }
      for (const [key, face] of [...held]) if (!wanted.has(key)) { held.delete(key); faces!.delete(face); }
      for (const [key, {family, source, weight, style}] of wanted) {
        if (held.has(key)) continue;
        try {
          const face = new view!.FontFace!(family, styleAssetUrl(source), {weight, style});
          held.set(key, face);
          faces!.add(face);
          void face.load().catch(onError);
        } catch (error) { onError(error); }
      }
    },
    release() {
      for (const face of held.values()) faces!.delete(face);
      held.clear();
    },
  };
}
