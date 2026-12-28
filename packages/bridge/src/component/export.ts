// Export a component as code (DEC-078): a JavaScript module that defines a
// custom element, for projects that install the packages, and a standalone
// HTML page that loads the published packages from a CDN. Under DEC-095 a
// component can also leave complete in one file: the page or module carries
// the runtime (`@webmusic/bridge/component/global`), its assets as data URIs
// and its DSP processors as text, so it runs with nothing installed and
// nothing published. Pure: strings in, strings out.

import type {ModuleProject, ProjectPluginFactory} from '@webmusic/kernel/module';
import {processorPlugin, type ProcessorDefinition} from '@webmusic/kernel/processor';
import {BRIDGE_VERSION} from '../version';
import {createComponentPlugins} from './plugins';
import {readComponentProject} from './saved-form';
import {STYLE_ASSET_MEDIA_TYPES} from './style-assets';
import {ComponentSurfaces} from './surfaces';

/** What every exporter takes: the custom element's tag, and the plugin IDs the host's own code supplies. */
export interface ComponentExportOptions {
  /** The custom element's tag: lowercase, with a hyphen. */
  readonly tag: string;
  /** Plugin IDs the code supplies through `extra`; others not in the standard set are listed as resources to provide. */
  readonly provided?: readonly string[];
}

/**
 * Options of `componentPageSource`: the page's title, where
 * `@webmusic/bridge/component/element` loads from, and the base its assets resolve
 * against.
 */
export interface ComponentPageOptions extends ComponentExportOptions {
  readonly title?: string;
  /** Where `@webmusic/bridge/component/element` loads from. Defaults to jsDelivr's ESM build of `version`. */
  readonly moduleUrl?: string;
  /** Package version for the default module URL. Defaults to the version of the `@webmusic/bridge` that writes the page. */
  readonly version?: string;
  /** Base URL that asset URIs resolve against in the page. Defaults to the page itself. */
  readonly assetBase?: string;
}

const TAG = /^[a-z][a-z0-9._]*-[a-z0-9._-]*$/;
const RESERVED = new Set(['annotation-xml', 'color-profile', 'font-face', 'font-face-src', 'font-face-uri', 'font-face-format', 'font-face-name', 'missing-glyph']);

function checkTag(tag: string): void {
  if (!TAG.test(tag) || RESERVED.has(tag)) throw new TypeError(`${tag} is not a custom element name: use lowercase letters with a hyphen, such as arabesque-player.`);
}

/** Plugin IDs the standard component plugins provide. */
export function standardPluginIds(): ReadonlySet<string> {
  return new Set(createComponentPlugins({surfaces: new ComponentSurfaces(), midi: undefined}).map(plugin => plugin.id));
}

/**
 * What a project needs beyond the packages: asset URIs it loads and plugin
 * IDs the standard set does not provide (a prepared DSP processor, a WAM host).
 */
export function componentResources(input: unknown, provided: readonly string[] = []): {assets: readonly string[]; plugins: readonly string[]} {
  const project = readComponentProject(input);
  const known = standardPluginIds();
  const plugins = [...new Set(project.modules.map(module => module.plugin.id))].filter(id => !known.has(id) && !provided.includes(id)).sort();
  return Object.freeze({assets: Object.freeze(project.assets.map(asset => asset.uri)), plugins: Object.freeze(plugins)});
}

/** The project as a component ships it (DEC-094): from the beginning, not where its author last stopped. */
const json = (project: ModuleProject) => JSON.stringify({...project, session: {...project.session, positionSeconds: 0}}, null, 2);
/** JSON is valid JavaScript, but not inside a `<script>`: a `</script>` in a string would end it. */
const scriptSafe = (text: string) => text.replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, character => character === '\u2028' ? '\\u2028' : '\\u2029');

/**
 * Text as it may stand in a `//` comment: on one line. A project file may come
 * from anyone, and its ID, an asset's URI or a plugin's ID may hold a line
 * break; written as it is, what follows the break would leave the comment and
 * run as code. Each control character is written as its escape instead.
 */
const commentText = (text: string) => [...text].map(character => {
  const code = character.codePointAt(0)!;
  // The control characters, and the two separators JavaScript also ends a line at.
  const breaks = code < 0x20 || code === 0x7f || code === 0x85 || code === 0x2028 || code === 0x2029;
  return breaks ? `\\u${code.toString(16).padStart(4, '0')}` : character;
}).join('');

function resourceComment(resources: {assets: readonly string[]; plugins: readonly string[]}): string {
  const lines = [
    ...(resources.assets.length ? ['// Assets it loads, relative to the page:', ...resources.assets.map(uri => `//   ${commentText(uri)}`)] : []),
    ...(resources.plugins.length ? ['// Plugins to supply through `extra` (they stay unresolved until you do):', ...resources.plugins.map(id => `//   ${commentText(id)}`)] : []),
  ];
  return lines.length ? `${lines.join('\n')}\n` : '';
}

/**
 * A JavaScript module that defines `<tag>` for a project that installs the
 * packages: `npm install @webmusic/kernel @webmusic/ui @webmusic/score
 * @webmusic/audio @webmusic/bridge`, import the module, and write `<tag>`.
 */
export function componentModuleSource(input: unknown, options: ComponentExportOptions): string {
  checkTag(options.tag);
  const project = readComponentProject(input);
  return `// <${options.tag}> — a WebMusic component.
// Needs @webmusic/kernel, @webmusic/ui, @webmusic/score, @webmusic/audio and
// @webmusic/bridge. Import this module once, then write <${options.tag}></${options.tag}>.
${resourceComment(componentResources(project, options.provided))}import {defineComponentElement} from '@webmusic/bridge/component/element';

export const project = ${json(project)};

export default defineComponentElement(${JSON.stringify(options.tag)}, project);
`;
}

/** How an exported Web Audio Module names itself to a host. */
export interface ComponentWamExportOptions {
  /** The plugin's name. Defaults to the project's ID. */
  readonly name?: string;
  readonly vendor?: string;
  readonly version?: string;
  readonly identifier?: string;
  /** The context whose inlet and outlet modules are the plugin's ports; the project's own level by default, as `projectManifest` reads it. */
  readonly context?: string;
  /** Plugin IDs the page supplies, so they are not listed as missing. */
  readonly provided?: readonly string[];
}

/**
 * A JavaScript module whose default export is the component as a Web Audio
 * Module (DEC-100): a WAM host imports it and calls
 * `createInstance(hostGroupId, audioContext)`. Its published parameters are
 * the plugin's, the audio and note inlets of its own level the plugin's audio and
 * MIDI inputs. For a project that installs the packages, as
 * {@link componentModuleSource} is.
 */
export function componentWamSource(input: unknown, options: ComponentWamExportOptions = {}): string {
  const project = readComponentProject(input);
  const {provided, ...naming} = options;
  const named = Object.fromEntries(Object.entries(naming).filter(([, value]) => value !== undefined));
  return `// ${commentText(options.name ?? project.id)} — a WebMusic component as a Web Audio Module.
// Needs @webmusic/kernel, @webmusic/ui, @webmusic/score, @webmusic/audio and
// @webmusic/bridge. A WAM host imports this module's default export.
${resourceComment(componentResources(project, provided))}import {createComponentWam} from '@webmusic/bridge/component/element';

export const project = ${json(project)};

export default createComponentWam(project${Object.keys(named).length ? `, ${JSON.stringify(named)}` : ''});
`;
}

/** A standalone HTML page that runs the component from the published packages. */
export function componentPageSource(input: unknown, options: ComponentPageOptions): string {
  checkTag(options.tag);
  const project = readComponentProject(input);
  const title = (options.title ?? project.id).replace(/[<&]/g, character => character === '<' ? '&lt;' : '&amp;');
  const moduleUrl = options.moduleUrl ?? `https://cdn.jsdelivr.net/npm/@webmusic/bridge@${options.version ?? BRIDGE_VERSION}/component/element/+esm`;
  const resources = componentResources(project, options.provided);
  const base = options.assetBase === undefined ? '' : `, {base: ${scriptSafe(JSON.stringify(options.assetBase))}}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 16px; background: light-dark(#fff, #111); color: light-dark(#111, #eee); }
</style>
</head>
<body>
<${options.tag}></${options.tag}>
<script type="module">
${scriptSafe(resourceComment(resources))}import {defineComponentElement} from ${scriptSafe(JSON.stringify(moduleUrl))};
const project = ${scriptSafe(json(project))};
defineComponentElement(${JSON.stringify(options.tag)}, project${base});
</script>
</body>
</html>
`;
}

// --- complete in one file (DEC-095) ----------------------------------------------

/** A DSP processor carried inside an exported file: its definition and its worklet module as text. */
export interface EmbeddedProcessor {
  readonly definition: ProcessorDefinition;
  /** The worklet module, bundled into one script that imports nothing. */
  readonly worklet: string;
}

/**
 * Options of `componentStandalonePageSource` and
 * `componentStandaloneModuleSource`: the text of the global runtime to carry, the
 * page's title, and the assets and processors to embed.
 */
export interface ComponentStandaloneOptions extends ComponentExportOptions {
  /**
   * The text of `@webmusic/bridge/component/global`: the file
   * `dist/component.global.js` of the installed `@webmusic/bridge`.
   */
  readonly runtime: string;
  /** The page's title; the project's ID when omitted. Ignored by the module. */
  readonly title?: string;
  /**
   * Assets to carry inside the file: a project asset URI mapped to a `data:`
   * URI of its bytes (see {@link componentAssetDataUri}). The file hands them
   * to the element as `embedded`; the project keeps its own URIs. An asset
   * left out is loaded from its URI, relative to the page. The pictures and
   * fonts a style names travel the same way (DEC-101).
   */
  readonly assets?: Readonly<Record<string, string>>;
  /** DSP processors to carry inside the file. Their plugins need no `extra`. */
  readonly processors?: readonly EmbeddedProcessor[];
}

const MEDIA_TYPES: Readonly<Record<string, string>> = Object.freeze({
  mid: 'audio/midi', midi: 'audio/midi', mxl: 'application/vnd.recordare.musicxml', musicxml: 'application/vnd.recordare.musicxml+xml',
  xml: 'application/vnd.recordare.musicxml+xml', abc: 'text/vnd.abc', wav: 'audio/wav', wave: 'audio/wav', mp3: 'audio/mpeg',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac',
  webm: 'audio/webm', weba: 'audio/webm', aif: 'audio/aiff', aiff: 'audio/aiff', aifc: 'audio/aiff',
  // A processor the project carries (DEC-100): its worklet module and its WebAssembly binary.
  js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm',
  // The pictures and fonts a style loads (DEC-101).
  ...STYLE_ASSET_MEDIA_TYPES,
});

/**
 * The media type an asset's file name implies, for the loaders
 * `resolveComponentAsset` chooses between and for the pictures and fonts a
 * style shows.
 */
export function componentAssetMediaType(uri: string): string | undefined {
  const extension = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(uri)?.[1]?.toLowerCase();
  return extension && Object.prototype.hasOwnProperty.call(MEDIA_TYPES, extension) ? MEDIA_TYPES[extension] : undefined;
}

/**
 * An asset's bytes as a `data:` URI to embed in an exported file. The media
 * type is `type`, else what the URI's file name implies, so the right loader
 * reads it back.
 */
export function componentAssetDataUri(uri: string, bytes: Uint8Array, type?: string): string {
  const mediaType = type || componentAssetMediaType(uri) || 'application/octet-stream';
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return `data:${mediaType};base64,${btoa(binary)}`;
}

const blobUrls = new Map<string, string>();

/**
 * The project plugin of a processor whose worklet module is text: the text
 * becomes a Blob URL, made once per processor version and kept for the
 * page's life, since a registered worklet module cannot be unloaded.
 */
export function embeddedProcessorPlugin(definition: ProcessorDefinition, worklet: string): ProjectPluginFactory {
  if (typeof worklet !== 'string' || !worklet.trim()) throw new TypeError('An embedded processor needs its worklet module as text.');
  const key = `${definition.id}@${definition.version}`;
  return processorPlugin(definition, {source: {
    get module() {
      let url = blobUrls.get(key);
      if (!url) { url = URL.createObjectURL(new Blob([worklet], {type: 'text/javascript'})); blobUrls.set(key, url); }
      return url;
    },
  }});
}

/** Inside a classic `<script>`, `</script` ends the element and `<!--` opens a comment state. */
export const inlineScript = (text: string) => text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

function standalone(input: unknown, options: ComponentStandaloneOptions) {
  checkTag(options.tag);
  const project = readComponentProject(input);
  const {runtime, carried, settings, embedded} = carriedResources(project, options);
  const provided = [...(options.provided ?? []), ...(options.processors ?? []).map(processor => processor.definition.id)];
  const resources = componentResources(project, provided);
  const outside = {assets: resources.assets.filter(uri => !(uri in embedded)), plugins: resources.plugins};
  const extra = settings.length ? `, {${settings.join(', ')}}` : '';
  return {project, outside, extra, carried, runtime};
}

/** The two exporters carry the same runtime, assets and processors. */
export function carriedResources(project: ModuleProject, options: Pick<ComponentStandaloneOptions, 'runtime' | 'assets' | 'processors'>) {
  if (typeof options.runtime !== 'string' || !options.runtime.includes('WebMusicComponent')) {
    throw new TypeError('A complete export needs the text of @webmusic/bridge/component/global as `runtime`.');
  }
  // The bundle's source map stays with the package: a file that carries the runtime names no file beside it.
  const runtime = options.runtime.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, '\n');
  // The project keeps its own asset URIs (its schema refuses long ones); the bytes travel beside it.
  const embedded: Record<string, string> = Object.create(null);
  for (const [uri, data] of Object.entries(options.assets ?? {})) {
    if (typeof data !== 'string' || !data.startsWith('data:')) throw new TypeError(`The embedded asset ${uri} must be a data: URI.`);
    if (project.assets.some(asset => asset.uri === uri)) embedded[uri] = data;
  }
  const processors = options.processors ?? [];
  const carriesAssets = Object.keys(embedded).length > 0;
  const settings = [
    ...(carriesAssets ? ['embedded: assets'] : []),
    ...(processors.length ? ['extra: processors.map(processor => WebMusicComponent.embeddedProcessorPlugin(processor.definition, processor.worklet))'] : []),
  ];
  const carried = `${carriesAssets ? `const assets = ${JSON.stringify(embedded)};\n` : ''}${processors.length
    ? `const processors = ${JSON.stringify(processors.map(processor => ({definition: processor.definition, worklet: processor.worklet})))};\n`
    : ''}`;
  return {runtime, carried, settings, embedded};
}

/**
 * A component complete in one HTML page: the runtime, the project, its
 * embedded assets and processors. Open the file, or serve it from anywhere;
 * it installs nothing and loads nothing it does not carry, apart from assets
 * left out of `assets` and optional engines a feature may ask for.
 */
export function componentStandalonePageSource(input: unknown, options: ComponentStandaloneOptions): string {
  const {project, outside, extra, carried, runtime} = standalone(input, options);
  const title = (options.title ?? project.id).replace(/[<&]/g, character => character === '<' ? '&lt;' : '&amp;');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 16px; background: light-dark(#fff, #111); color: light-dark(#111, #eee); }
</style>
</head>
<body>
<${options.tag}></${options.tag}>
<script>
${inlineScript(runtime)}
</script>
<script>
${scriptSafe(resourceComment(outside))}(() => {
const project = ${scriptSafe(json(project))};
${scriptSafe(carried)}WebMusicComponent.defineComponentElement(${JSON.stringify(options.tag)}, project${extra});
})();
</script>
</body>
</html>
`;
}

/**
 * A component complete in one JavaScript module: import the file, with a
 * `<script type="module">` or a bundler, and write `<tag>`. It carries the
 * runtime, so the project that uses it installs no package.
 */
export function componentStandaloneModuleSource(input: unknown, options: ComponentStandaloneOptions): string {
  const {project, outside, extra, carried, runtime} = standalone(input, options);
  return `// <${options.tag}> — a WebMusic component, complete in this file.
// Import this module once, then write <${options.tag}></${options.tag}>. Nothing else is installed.
${resourceComment(outside)}${runtime}
export const project = ${json(project)};
${carried}
export default WebMusicComponent.defineComponentElement(${JSON.stringify(options.tag)}, project${extra});
`;
}
