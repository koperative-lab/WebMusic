// The plugins and assets a component made in Studio needs (DEC-078), from
// public entries only, so the same project runs in Studio and in any page
// that installs the packages, and the preloading of its runtime's Session.

import {loadClipFromUrl} from '@webmusic/audio/io';
import {
  keepProjectSessionPreloaded, multichannelPlugin, wamPlugin,
  type ModuleEnvironment, type ModuleProjectRuntime, type ProjectAssetReference, type ProjectFactoryRequest, type ProjectModuleInstance, type ProjectPluginFactory,
  type WamPluginOptions,
} from '@webmusic/kernel/module';
import {projectProcessorPlugin} from '@webmusic/kernel/processor';
import {loadScoreFromUrl} from '@webmusic/score/io';
import type {MidiAccessSource, ScorePlayerModule} from '@webmusic/score/play/headless';
import type {ScoreEditor} from '@webmusic/score/view/headless';
import {createWebMusicProjectPlugins} from '../project';
import type {ComponentSurfaces} from './surfaces';

/**
 * Options of `createComponentPlugins`: where module failures go, the surfaces of
 * the official components, Web MIDI, Web Audio Modules and the plugins a host
 * adds.
 */
export interface ComponentPluginOptions {
  /** Where printing, script output and module failures go; see Kernel's `ModuleEnvironment`. */
  readonly modules?: ModuleEnvironment;
  /** The slots of the official components placed in a graph; omit for a component without them. */
  readonly surfaces?: ComponentSurfaces;
  /** Web MIDI for the MIDI modules; one is made when omitted. */
  readonly midi?: MidiAccessSource;
  /** Web Audio Modules: the host group and which URLs to load. Without it, `webmusic.wam` modules stay unresolved. */
  readonly wam?: WamPluginOptions;
  /** More factories, such as prepared DSP processors (`processorPlugin`). */
  readonly extra?: readonly ProjectPluginFactory[];
}

/**
 * Every plugin a component may use: the standard set of
 * `createWebMusicProjectPlugins` — the Bridge's players, racks, effects and
 * LFO with the module types Kernel, Score and Audio register — `mc.` effects,
 * the official components (DEC-081), a processor the project carries itself
 * (`webmusic.processor`, DEC-100), Web Audio Modules when configured, and
 * `extra`.
 */
export function createComponentPlugins(options: ComponentPluginOptions = {}): readonly ProjectPluginFactory[] {
  // A score player also offers its playback source, for a roll that follows it.
  const bridge = createWebMusicProjectPlugins({modules: options.modules, midi: options.midi}).map(factory => factory.id === 'webmusic.score-player' ? withSourceOutlet(factory, options.surfaces) : factory);
  const effect = bridge.find(factory => factory.id === 'webmusic.effect')!;
  return Object.freeze([
    ...bridge,
    multichannelPlugin(effect),
    ...(options.surfaces ? options.surfaces.plugins({onError: options.modules?.onError}) : []),
    // Authored DSP saved with the project: its definition in the module's options, its worklet in an asset.
    // One that stops on the audio thread is reported where a module's other failures are.
    projectProcessorPlugin({onError: options.modules?.onError}),
    ...(options.wam ? [wamPlugin(options.wam)] : []),
    ...(options.extra ?? []),
  ]);
}

/**
 * The score player with its `source` outlet. With `surfaces`, its box also
 * says which score it plays and plays the document that score becomes once a
 * view edits it (DEC-086): the engine, clock and route stay. The edited
 * score is saved in the box's config and read from it (DEC-087).
 */
function withSourceOutlet(factory: ProjectPluginFactory, surfaces?: ComponentSurfaces): ProjectPluginFactory {
  const source = {id: 'source', kind: 'source' as const, direction: 'output' as const};
  if (!surfaces) return Object.freeze({...factory, create: async (request: ProjectFactoryRequest) => {
    const instance = await factory.create(request);
    return {...instance, ports: [...(instance.ports ?? []), source]};
  }});
  return Object.freeze({...factory, create: async (request: ProjectFactoryRequest) => {
    const {id, config} = request.record;
    const leave = surfaces.enter(id);
    let instance: ProjectModuleInstance | undefined;
    try {
      await surfaces.revive(id, config, request.signal);
      instance = await factory.create(request);
      const created = instance;
      const ports = [...(created.ports ?? []), source];
      const module = created.module as Partial<ScorePlayerModule>;
      const score = module.player?.playback.snapshot().score;
      if (!score || typeof module.setDocumentSource !== 'function') return {...created, ports, dispose: () => { leave(); return created.dispose(); }};
      const slot = surfaces.slot(id);
      let playing: ScoreEditor | undefined;
      // The document when there is one; the constructed score again once it is let go.
      const play = () => {
        const document = slot.document.current;
        if (document === playing) return;
        playing = document;
        module.setDocumentSource!(document);
      };
      const releaseScore = slot.score.provide(score);
      // A box rebuilt after its score was edited, or made from a saved one, plays the document at once.
      play();
      const unsubscribe = slot.document.subscribe(play);
      return {...created, ports,
        exportConfig: () => surfaces.withDocument(id, created.exportConfig?.() ?? config),
        dispose: () => { unsubscribe(); releaseScore(); leave(); return created.dispose(); }};
    } catch (error) {
      leave();
      try { instance?.dispose(); } catch { /* The creation failure is the one to report. */ }
      throw error;
    }
  }});
}

const SCORE = /\.(mid|midi|mxl|musicxml|xml)$/i;
const AUDIO = /\.(wav|mp3|ogg|oga|flac|m4a|aac|webm)$/i;
/** A processor's worklet module (DEC-100), read as its source text; and its WebAssembly binary, as bytes. */
const SCRIPT = /\.(js|mjs)$/i;
const WASM = /\.wasm$/i;

/**
 * Load a project asset by its URI, relative to `base` (the page by default):
 * MIDI and MusicXML as a Score, audio files as an AudioClip, a script as its
 * source text and a WebAssembly binary as its bytes, which are what a
 * `webmusic.processor` module asks for (DEC-100). The media type
 * decides when the file name does not. `embedded` maps an asset URI to a
 * `data:` URI of its bytes, read in its place and by its media type alone.
 * A project's own asset URIs stay short: its schema refuses long ones.
 * `context` is the audio context, or what gives it, that decodes a
 * compressed recording (MP3, AAC, Ogg, FLAC) with the browser's own decoder;
 * without one, or when it fails, the optional decoders are tried. WAV is
 * read without either.
 */
export async function resolveComponentAsset(
  asset: ProjectAssetReference, signal: AbortSignal, base?: string | URL, embedded?: Readonly<Record<string, string>>,
  context?: BaseAudioContext | (() => BaseAudioContext | undefined),
): Promise<unknown> {
  signal.throwIfAborted();
  // An asset carried with the component (DEC-095) is read from its data: URI; the project keeps its own URI.
  const carried = embedded?.[asset.uri];
  const url = carried ?? new URL(asset.uri, base ?? globalThis.location?.href ?? 'http://localhost/').href;
  const inline = url.startsWith('data:');
  // Carried bytes have no file name; their media type says what they are.
  const path = inline ? '' : new URL(url).pathname;
  const type = asset.mediaType ?? (inline ? /^data:([^;,]+)/.exec(url)?.[1] ?? '' : '');
  if (SCORE.test(path) || /midi|musicxml/.test(type)) return loadScoreFromUrl(url);
  if (/^(?:image\/|font\/|application\/(?:octet-stream|json)$)/.test(type) || /\.(?:woff2?|ttf|otf|png|jpe?g|gif|webp|avif|svg|bin|json)$/i.test(path)) {
    const response = await fetch(url, {signal});
    if (!response.ok) throw new Error(`Could not load resource ${asset.id} (${response.status}).`);
    return response.blob();
  }
  if (AUDIO.test(path) || type.startsWith('audio/')) {
    let decoder: BaseAudioContext | undefined;
    try { decoder = typeof context === 'function' ? context() : context; } catch { decoder = undefined; }
    return loadClipFromUrl(url, {signal, ...(decoder ? {context: decoder} : {})});
  }
  if (SCRIPT.test(path) || /javascript|ecmascript/.test(type) || WASM.test(path) || type === 'application/wasm') {
    const binary = WASM.test(path) || type === 'application/wasm';
    const response = await fetch(url, {signal});
    if (!response.ok) throw new Error(`The asset ${asset.uri} failed to load (${response.status}).`);
    return binary ? response.arrayBuffer() : response.text();
  }
  throw new Error(`No loader for the asset ${inline ? `${carried === undefined ? '' : `${asset.uri}, `}embedded as ${type || 'an unknown type'}` : asset.uri}.`);
}

/**
 * A member whose score is a document still being applied (DEC-086) cannot
 * prepare yet: a moment, not a failure.
 */
export const notYetApplied = (error: unknown): boolean => (error as {name?: unknown; code?: unknown} | null)?.name === 'ScoreDocumentApplicationError'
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
