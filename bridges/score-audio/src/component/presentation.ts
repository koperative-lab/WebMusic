// What a component's Element accepts and how a page shows it (DEC-174): the
// DOM side of the component runtime. Which of a box's settings its Element
// takes reads the Element's observed attributes from a custom element
// registry; a style is written on an element; a theme's fonts are added to a
// document. The plain project data these read is `@webmusic/bridge/component`'s.

import type {ProjectFont} from '@webmusic/kernel/module';
import type {ComponentManifest} from './manifest';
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

/** The faces a component has added to a document. */
export interface LoadedStyleFonts {
  /** Load `fonts` whose asset has an address and take back the faces that are no longer among them. */
  update(fonts: readonly ProjectFont[], address: (asset: string) => string | undefined): void;
  /** Take back every face this added; one another component still uses stays. */
  release(): void;
}

interface FaceSet { add(face: unknown): unknown; delete(face: unknown): unknown }
type FontView = {FontFace?: new (family: string, source: string, descriptors?: Record<string, string>) => {load(): Promise<unknown>}};
const shared = new WeakMap<Document, Map<string, {face: unknown; count: number}>>();

/**
 * Add a theme's fonts to `document` as font faces, which reach every shadow
 * root in it. A face is shared by the components that declare the same
 * family, weight, style and address, and leaves the document with the last
 * of them. Where the document has no font faces to add to, nothing is done.
 */
export function loadStyleFonts(document: Document, onError: (error: unknown) => void = () => {}): LoadedStyleFonts {
  const view = document.defaultView as FontView | null;
  const faces = (document as unknown as {fonts?: FaceSet}).fonts;
  const able = typeof view?.FontFace === 'function' && !!faces && typeof faces.add === 'function' && typeof faces.delete === 'function';
  const held = new Set<string>();
  const registry = () => { let found = shared.get(document); if (!found) shared.set(document, found = new Map()); return found; };
  const drop = (key: string) => {
    const all = registry(), entry = all.get(key);
    held.delete(key);
    if (!entry || (entry.count -= 1) > 0) return;
    all.delete(key);
    faces!.delete(entry.face);
  };
  return {
    update(fonts, address) {
      if (!able) return;
      const wanted = new Map<string, {font: ProjectFont; source: string}>();
      for (const font of fonts) {
        const source = address(font.asset);
        if (source !== undefined) wanted.set(JSON.stringify([font.family, font.weight ?? 'normal', font.style ?? 'normal', source]), {font, source});
      }
      for (const key of [...held]) if (!wanted.has(key)) drop(key);
      for (const [key, {font, source}] of wanted) {
        if (held.has(key)) continue;
        const all = registry(), entry = all.get(key);
        held.add(key);
        if (entry) { entry.count += 1; continue; }
        try {
          const face = new view!.FontFace!(font.family, styleAssetUrl(source), {weight: font.weight ?? 'normal', style: font.style ?? 'normal'});
          all.set(key, {face, count: 1});
          faces!.add(face);
          void face.load().catch(onError);
        } catch (error) { held.delete(key); onError(error); }
      }
    },
    release() { if (able) for (const key of [...held]) drop(key); },
  };
}
