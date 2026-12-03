// The assets a style loads (DEC-101): an image a rule or a skin shows, and
// the face of a font a theme declares; and the picture or the video of a
// decoration placed in a presentation (DEC-102). Each is a project asset like a score
// or a recording, named by its ID — `asset(<id>)` in a rule's value, a
// layer's `asset`, a font's `asset` — so a rule or a skin loads nothing the
// project does not declare.
//
// A project file may come from anyone, so nothing here trusts it. Only an
// image (PNG, JPEG, WebP, AVIF, GIF, and SVG shown as an image) or a font
// (WOFF2, WOFF, TTF, OTF) is resolved for a style, and a video (MP4, or WebM
// by its media type) for a video decoration alone, by its media type or, with
// none, its file name; an ID the project does not declare, an asset of
// another kind and bytes carried under another type resolve to nothing. The
// address is written by the Bridge, quoted, and an SVG is only ever shown as
// an image, so nothing in it runs.
//
// Pure except `createStyleAssets`, which may make object URLs and releases
// the ones it made, and `loadStyleFonts`, which adds faces to a document and
// takes back the ones it added.

import {parseModuleProject, type ModuleProject, type ProjectAssetReference, type ProjectFont} from '@webmusic/kernel/module';

/** What a style may load. */
export type StyleAssetKind = 'image' | 'font' | 'video';

/** The media type of each file a style may load, by its extension. */
export const STYLE_ASSET_MEDIA_TYPES: Readonly<Record<string, string>> = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', svg: 'image/svg+xml',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf',
  // A video decoration's (DEC-102). A `.webm` file is audio by its name, as a recording is; it is a video by its media type.
  mp4: 'video/mp4', m4v: 'video/mp4',
});

const kindOfType = (type: string): StyleAssetKind => type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : 'font';
const KIND_OF_TYPE = new Map<string, StyleAssetKind>([...Object.values(STYLE_ASSET_MEDIA_TYPES), 'video/webm'].map(type => [type, kindOfType(type)]));

const typeOfData = (uri: string): string | undefined => /^data:([^;,]*)/i.exec(uri)?.[1]?.trim().toLowerCase();
const extensionOf = (uri: string): string | undefined => /\.([a-z0-9]+)$/i.exec(uri.replace(/[?#].*$/, ''))?.[1]?.toLowerCase();

/**
 * What kind of style asset `asset` is, or undefined when a style may not
 * load it. Its media type decides; with none, a `data:` URI's own type, and
 * then its file name.
 */
export function styleAssetKind(asset: Pick<ProjectAssetReference, 'uri' | 'mediaType'>): StyleAssetKind | undefined {
  if (!asset || typeof asset.uri !== 'string') return undefined;
  const declared = asset.mediaType ?? (asset.uri.startsWith('data:') ? typeOfData(asset.uri) ?? '' : undefined);
  if (declared !== undefined) return KIND_OF_TYPE.get(declared.trim().toLowerCase());
  const extension = extensionOf(asset.uri);
  return extension ? KIND_OF_TYPE.get(STYLE_ASSET_MEDIA_TYPES[extension] ?? '') : undefined;
}

/**
 * Where a style asset is read from without asking a host: the `data:` URI of
 * its bytes when `embedded` carries one for its URI (DEC-095), else its URI
 * resolved against `base` (the page by default). Undefined for an asset that
 * is no image or font, for carried bytes of another kind than the asset's,
 * and for a URI that does not resolve.
 */
export function styleAssetAddress(asset: ProjectAssetReference, base?: string | URL, embedded?: Readonly<Record<string, string>>): string | undefined {
  const kind = styleAssetKind(asset);
  if (!kind) return undefined;
  const carried = embedded && Object.prototype.hasOwnProperty.call(embedded, asset.uri) ? embedded[asset.uri] : undefined;
  if (carried !== undefined) return typeof carried === 'string' && KIND_OF_TYPE.get(typeOfData(carried) ?? '') === kind ? carried : undefined;
  if (asset.uri.startsWith('data:')) return asset.uri;
  try { return new URL(asset.uri, base ?? globalThis.location?.href ?? 'http://localhost/').href; } catch { return undefined; }
}

/** `address` as a CSS `url()`: quoted, with what would end the string escaped. */
export function styleAssetUrl(address: string): string {
  return `url("${address.replace(/[\\"\n\r\f]/g, character => `\\${character.charCodeAt(0).toString(16)} `)}")`;
}

// --- asset() in a value --------------------------------------------------------------

const ASSET = /\basset\(\s*(?:"([^"]*)"|'([^']*)'|([^()"']*?))\s*\)/g;
const idOf = (match: RegExpMatchArray): string => (match[1] ?? match[2] ?? match[3] ?? '').trim();

/** The asset IDs a value names with `asset(<id>)`, in order; an ID may be quoted. */
export function styleAssetIds(value: string): readonly string[] {
  return typeof value === 'string' ? [...value.matchAll(ASSET)].map(idOf) : [];
}

/** True when `value` names an asset at all, well formed or not. */
export function namesStyleAsset(value: unknown): value is string {
  return typeof value === 'string' && /\basset\s*\(/i.test(value);
}

/**
 * `value` with each `asset(<id>)` replaced by `to(id)`; undefined when it
 * names none that is well formed, when one is left over that is not, or when
 * `to` has nothing for an ID.
 */
export function withStyleAssets(value: string, to: (id: string) => string | undefined): string | undefined {
  let missing = false, found = false;
  const out = value.replace(ASSET, (...match) => {
    found = true;
    const id = idOf(match as unknown as RegExpMatchArray), next = id ? to(id) : undefined;
    if (next === undefined) missing = true;
    return next ?? '';
  });
  return !found || missing || namesStyleAsset(out) ? undefined : out;
}

// --- resolving -------------------------------------------------------------------------

export interface StyleAssetsOptions {
  /** The project's declared assets, until {@link StyleAssets.declare} gives others. */
  readonly assets: readonly ProjectAssetReference[];
  readonly base?: string | URL;
  readonly embedded?: Readonly<Record<string, string>>;
  /**
   * The host's own loader, used in place of `base` and `embedded`. For a
   * style asset it gives an address as text, or the bytes as a `Blob`, an
   * `ArrayBuffer` or a typed array, which become an object URL.
   */
  readonly resolve?: (asset: ProjectAssetReference, signal: AbortSignal) => unknown | Promise<unknown>;
  /** Called when an asset the host loads has arrived, so what named it is drawn again. */
  readonly onChange?: () => void;
  readonly onError?: (error: unknown) => void;
}

/** The style assets of one mounted component. */
export interface StyleAssets {
  /**
   * The address of the declared asset `id` when it is of `kind`; undefined
   * for an undeclared ID, another kind, or one a host has not delivered yet.
   * Asking starts the host's loader for it, once.
   */
  address(id: string, kind: StyleAssetKind): string | undefined;
  /** Take another list of declared assets; addresses of assets that left or changed are dropped. */
  declare(assets: readonly ProjectAssetReference[]): void;
  /** Stop loading and revoke every object URL made here. */
  release(): void;
}

const same = (a: ProjectAssetReference, b: ProjectAssetReference) => a.uri === b.uri && a.mediaType === b.mediaType && a.integrity === b.integrity;

/**
 * Resolve style assets for one component, lazily: nothing is read until a
 * rule, a skin or a font names it. Without a host loader an address is known
 * at once; with one it arrives later, `onChange` is called, and it is dropped
 * if the component is gone by then.
 */
export function createStyleAssets(options: StyleAssetsOptions): StyleAssets {
  let declared = new Map(options.assets.map(asset => [asset.id, asset]));
  const known = new Map<string, {asset: ProjectAssetReference; address?: string; owned?: boolean}>();
  const abort = new AbortController();
  let released = false;
  const revoke = (entry: {address?: string; owned?: boolean}) => { if (entry.owned && entry.address) { try { URL.revokeObjectURL(entry.address); } catch { /* already gone */ } } };
  const deliver = (asset: ProjectAssetReference, kind: StyleAssetKind, value: unknown): {address: string; owned: boolean} => {
    if (typeof value === 'string' && value.trim()) return {address: value, owned: false};
    const type = asset.mediaType ?? STYLE_ASSET_MEDIA_TYPES[extensionOf(asset.uri) ?? ''] ?? '';
    const blob = typeof Blob === 'function' && value instanceof Blob ? value
      : value instanceof ArrayBuffer || ArrayBuffer.isView(value) ? new Blob([value as BlobPart], {type}) : undefined;
    if (!blob) throw new TypeError(`The ${kind} asset ${asset.id} resolved to nothing a style can show: give an address, a Blob or its bytes.`);
    return {address: URL.createObjectURL(blob), owned: true};
  };
  return {
    address(id, kind) {
      const asset = declared.get(id);
      if (released || !asset || styleAssetKind(asset) !== kind) return undefined;
      const held = known.get(id);
      if (held) return held.address;
      if (!options.resolve) {
        const address = styleAssetAddress(asset, options.base, options.embedded);
        known.set(id, {asset, ...(address !== undefined ? {address} : {})});
        return address;
      }
      const entry: {asset: ProjectAssetReference; address?: string; owned?: boolean} = {asset};
      known.set(id, entry);
      void Promise.resolve().then(() => options.resolve!(asset, abort.signal)).then(value => {
        const made = deliver(asset, kind, value);
        // Late for a component that is gone, or for an asset that has been replaced since.
        if (released || known.get(id) !== entry) { revoke(made); return; }
        Object.assign(entry, made);
        options.onChange?.();
      }).catch(error => { if (!released && known.get(id) === entry) options.onError?.(error); });
      return undefined;
    },
    declare(assets) {
      declared = new Map(assets.map(asset => [asset.id, asset]));
      for (const [id, entry] of known) {
        const now = declared.get(id);
        if (now && same(now, entry.asset)) continue;
        revoke(entry);
        known.delete(id);
      }
    },
    release() {
      if (released) return;
      released = true;
      abort.abort();
      for (const entry of known.values()) revoke(entry);
      known.clear();
    },
  };
}

// --- fonts ---------------------------------------------------------------------------------

const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
const WEIGHT = /^(?:normal|bold|[1-9]\d{0,2}(?: [1-9]\d{0,2})?)$/;
const STYLE = /^(?:normal|italic|oblique)$/;

/**
 * The fonts in `fonts` that may be loaded: a family of letters, digits,
 * spaces, hyphens and underscores, a weight that is `normal`, `bold`, a
 * number or a range of two, a style that is `normal`, `italic` or `oblique`,
 * and — when `assets` is given — an asset the project declares as a font.
 * Anything else is left out without an error.
 */
export function styleFonts(fonts: unknown, assets?: readonly ProjectAssetReference[]): readonly ProjectFont[] {
  if (!Array.isArray(fonts)) return [];
  const declared = assets && new Map(assets.map(asset => [asset.id, asset]));
  const out: ProjectFont[] = [];
  for (const font of fonts as readonly Partial<ProjectFont>[]) {
    if (!font || typeof font !== 'object' || typeof font.family !== 'string' || !FAMILY.test(font.family) || font.family !== font.family.trim() || typeof font.asset !== 'string') continue;
    if (font.weight !== undefined && (typeof font.weight !== 'string' || !WEIGHT.test(font.weight))) continue;
    if (font.style !== undefined && (typeof font.style !== 'string' || !STYLE.test(font.style))) continue;
    if (declared) { const asset = declared.get(font.asset); if (!asset || styleAssetKind(asset) !== 'font') continue; }
    out.push({family: font.family, asset: font.asset, ...(font.weight !== undefined ? {weight: font.weight} : {}), ...(font.style !== undefined ? {style: font.style} : {})});
  }
  return out;
}

/** A theme's fonts as its project keeps them: `layout.fonts`, unchecked. */
export function componentFonts(project: Pick<ModuleProject, 'layout'>): readonly ProjectFont[] {
  return project.layout.fonts ?? [];
}

/** `project` with its theme's fonts replaced; none drops the key. */
export function withComponentFonts(project: ModuleProject, fonts: readonly ProjectFont[]): ModuleProject {
  const {fonts: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: fonts.length ? {...layout, fonts} : layout});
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
