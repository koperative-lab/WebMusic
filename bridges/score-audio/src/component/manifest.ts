// Component manifests (DEC-081): what a host needs to place a component in a
// graph — its ports, its parameters and how it takes the size of its box —
// so Studio, `mountComponent` and an app place every component the same way,
// with no code for one component's kind.
//
// A code-authored component (one of the packages' Components) declares its
// manifest here, beside the Elements it names. Each port is bound through a
// public member the Element already has: an audio input through `analyser`,
// a source input through `inputModule`, a note output through `module`
// (DEC-063). A graph-authored component's manifest is derived from its inlet
// and outlet modules by `projectManifest`.
//
// Pure data and functions: no DOM is touched until an Element is defined.

import type {MeasureKind} from './measures';
import {defineAudioLevelAnalyzerElement, defineAudioMeterElement, defineAudioOscilloscopeElement, defineAudioSpectrumAnalyzerElement,
  defineAudioTransientAnalyzerElement} from '@webmusic/audio/analyze/element';
import {AUDIO_EFFECT_TYPES, defineAudioEffectElement, defineAudioMicrophoneElement, defineAudioMixerElement, defineAudioPanelElement, defineAudioPlayerElement, defineAudioPlaylistElement,
  defineAudioRecorderElement} from '@webmusic/audio/play/element';
import {defineAudioClipViewElement, defineAudioLiveViewElement, defineAudioViewElement} from '@webmusic/audio/view/element';
import type {ElementHeightFit} from '@webmusic/kernel/element';
import {BufferModule} from '@webmusic/audio/play/headless';
import {InletModule, NestedComponent, OutletModule, PolyComponent, boundaryChannel, edgeChannelOf, numberedPort, parseModuleProject, publishedParameterDescriptor, publishedParameterDescriptors, publishedParameterSpec,
  publishedParametersOf, type BoundaryChannel, type ModuleProject, type ParamDescriptor, type ProjectAssetReference, type PublishedParameterSpec} from '@webmusic/kernel/module';
import {defineChordAnalysisElement, defineIntervalAnalysisElement, defineRhythmAnalysisElement,
  defineScaleAnalysisElement} from '@webmusic/score/analyze/element';
import {RACK_PART_SOUNDS, SCORE_EFFECT_TYPES, defineNoteInputElement, defineRackControlElement, defineRackPartElement, defineScoreEffectElement, defineScoreMetronomeElement, defineScorePlayerElement, defineScoreRecorderElement,
  defineSynthPanelElement} from '@webmusic/score/play/element';
import {Effect} from '@webmusic/score/play/headless';
import {defineArrangementViewElement} from './arrangement-view';
import {definePitchViewElement, defineScoreGridViewElement, defineScoreViewElement, defineSheetViewElement} from '@webmusic/score/view/element';

/** A port of a component, as a graph sees it. */
export interface ComponentPort {
  readonly id: string;
  readonly family: 'audio' | 'note' | 'source' | 'message';
  readonly direction: 'input' | 'output';
  /** What a graph-authored component publishes the port as (DEC-147); its ID stays `in<n>` or `out<n>`. */
  readonly name?: string;
  /** One line on what it carries. */
  readonly description?: string;
  /** For a message port: the messages it takes or sends, each a usage such as `reset` or `seek <position>`. */
  readonly words?: readonly string[];
}

/** A port with what its channel is published as. */
const facePort = (id: string, direction: ComponentPort['direction'], channel: BoundaryChannel): ComponentPort => Object.freeze({
  id, family: channel.kind, direction,
  ...(channel.name !== undefined ? {name: channel.name} : {}),
  ...(channel.description !== undefined ? {description: channel.description} : {}),
  ...(channel.words?.length ? {words: channel.words} : {}),
});

/** A port of a code-authored component, with the Element member that carries it. */
export type ComponentPortBinding =
  /** Audio in: the host connects the cord to an AnalyserNode and hands it to the Element's `analyser`. */
  | (ComponentPort & {readonly family: 'audio'; readonly direction: 'input'; readonly bind: 'analyser'; readonly fftSize: number})
  /** A source in: the host hands the upstream module to the Element's `inputModule`. */
  | (ComponentPort & {readonly family: 'source'; readonly direction: 'input'; readonly bind: 'inputModule'})
  /** A source in, for a panel: the host hands the upstream module to the Element's `moduleTarget`, whose parameters and inserts it edits. */
  | (ComponentPort & {readonly family: 'source'; readonly direction: 'input'; readonly bind: 'moduleTarget'})
  /**
   * A source in, for a companion of an audio player: the host hands the
   * upstream box's Element to `player`, which then plays through that player
   * and its Session. With no cord it is linked to nothing, so it never plays
   * by itself outside the graph.
   */
  | (ComponentPort & {readonly family: 'source'; readonly direction: 'input'; readonly bind: 'player'})
  /** Audio in or out of an insert: the host connects the box's input to the Element's `input` and its `output` to the box's output, and gives it the graph's `context`. */
  | (ComponentPort & {readonly family: 'audio'; readonly bind: 'insert'})
  /**
   * Notes in: the host hands the Element's `inputModule` a module whose
   * `notes` output repeats the cords' notes, and whose `source` port publishes
   * the notes held as a Score playback source, so an Element that follows a
   * player shows them (DEC-107). Beside a source input bound the same way, the
   * Element follows the source while one is cabled and the notes otherwise.
   * `attributes` are those the Element has while the notes are what it
   * follows; a setting for one waits until then.
   */
  | (ComponentPort & {readonly family: 'note'; readonly direction: 'input'; readonly bind: 'inputModule'; readonly attributes?: Readonly<Record<string, string>>})
  /** Notes out: the host forwards the note output port of the Element's `module`. */
  | (ComponentPort & {readonly family: 'note'; readonly direction: 'output'; readonly bind: 'module'})
  /** What the component measures, sent out timed at a bounded rate (DEC-144). */
  | (ComponentPort & {readonly family: 'message'; readonly direction: 'output'; readonly bind: 'measure'; readonly measure: MeasureKind})
  /** A source out: a cord hands the Element's `module` to the `inputModule` of the companion it reaches (DEC-063). */
  | (ComponentPort & {readonly family: 'source'; readonly direction: 'output'; readonly bind: 'module'})
  /**
   * Audio out: the host lends the Element a module context with the graph's
   * audio environment and Session, whose default destination is this port
   * (DEC-084). A player in it joins the graph's Session; a desk's master plays into it.
   */
  | (ComponentPort & {readonly family: 'audio'; readonly direction: 'output'; readonly bind: 'context'})
  /**
   * Audio out of a source (DEC-108): the host sends the audio port `id` of the
   * Element's `module` into the box's output whenever the Element has one. The
   * output follows no default route: it reaches only what is cabled to it,
   * since a microphone played through the speakers would feed back.
   */
  | (ComponentPort & {readonly family: 'audio'; readonly direction: 'output'; readonly bind: 'source'})
  /** Audio in: the host admits the cord's audio as one channel of the Element's `module`, labelled `channel`. */
  | (ComponentPort & {readonly family: 'audio'; readonly direction: 'input'; readonly bind: 'admit'; readonly channel: string});

/** A project asset the box's module loads and the host hands to an Element property. */
export interface ComponentAsset {
  /** The asset role in the module record; for `entries` and `media`, the prefix of its roles (`entry1`, `entry2`, …). */
  readonly role: string;
  /**
   * What it loads as: a Score, an AudioClip, every matching role as a
   * playlist's `{id, label, clip}` entries, or as `media` — recordings and
   * scores, each `{id, label, clip}` or `{id, label, score}` (DEC-145) — in
   * role order.
   */
  readonly kind: 'score' | 'clip' | 'entries' | 'media';
  /** The Element property the loaded value is assigned to. */
  readonly property: string;
}

/** The project assets a host has for the music its components play, named by what each loads as. */
export interface ComponentAssetSources {
  /** The ID of the project asset a Score is loaded from. */
  readonly score?: string;
  /** The ID of the project asset an AudioClip is loaded from. */
  readonly clip?: string;
  /** The IDs of the project assets a playlist queues, in order; without it, `clip` once. */
  readonly entries?: readonly string[];
  /** The IDs of the recordings and scores an arrangement holds, in order; without it, `clip` then `score`. */
  readonly media?: readonly string[];
}

/**
 * The asset roles of a new box of a component (DEC-094): the `assets` of its
 * module record, so the box plays the host's music instead of waiting. A
 * manifest's `asset` says which role and what it loads as; the host says
 * which of its project assets that is. Returns `undefined` for a component
 * that plays no asset and for one whose kind the host gave no asset for.
 *
 * ```ts
 * const assets = componentAssetRoles(manifest, {score: 'arabesque-midi', clip: 'arabesque-wav'});
 * const record = {plugin: {id: manifest.plugin, version: COMPONENT_PLUGIN_VERSION}, config: {}, ...(assets && {assets})};
 * ```
 */
export function componentAssetRoles(manifest: Pick<ComponentManifest, 'asset'>, sources: ComponentAssetSources): Readonly<Record<string, string>> | undefined {
  const wanted = manifest.asset;
  if (!wanted) return undefined;
  if (wanted.kind === 'entries') {
    const entries = sources.entries ?? (sources.clip === undefined ? [] : [sources.clip]);
    if (entries.length === 0) return undefined;
    // `entry1`, `entry2`, …: the host reads them back in role order.
    return Object.freeze(Object.fromEntries(entries.map((id, index) => [`${wanted.role}${index + 1}`, id])));
  }
  if (wanted.kind === 'media') {
    const media = sources.media ?? [sources.clip, sources.score].filter((id): id is string => id !== undefined);
    return media.length ? Object.freeze(Object.fromEntries(media.map((id, index) => [`${wanted.role}${index + 1}`, id]))) : undefined;
  }
  const id = sources[wanted.kind];
  return id === undefined ? undefined : Object.freeze({[wanted.role]: id});
}

/** A value set from the box's arguments, by position. */
export interface ComponentParameter {
  /** The key in the module's config. */
  readonly name: string;
  /** The argument's name in the box's usage. */
  readonly label: string;
  readonly kind: 'number' | 'word';
  readonly fallback: number | string;
  readonly min?: number;
  readonly max?: number;
  /** The Element attribute the value is written to. */
  readonly attribute?: string;
  /**
   * The value names a shared buffer the host binds; empty binds nothing until
   * a name is given. `true`: an `<audio-clip-view>` shows and edits it.
   * `'clip'`: its samples are the Element's read-only `clip`. `'take'`: each
   * take the Element records (`webaudio:recorded`) is written to it.
   */
  readonly buffer?: true | 'clip' | 'take';
  /** The words a `word` parameter accepts; without it, any word. */
  readonly choices?: readonly string[];
  /** A comma-separated list, each item one of these words; empty is an empty list. */
  readonly list?: readonly string[];
}

/**
 * A parameter an official component publishes (DEC-100): one the page, a
 * cord, a control or a binding sets while the component runs. The manifest
 * names each one, because a box has its parameters before its Element is
 * there: the runtime restores their values and their cords when it makes the
 * box's module. Exactly one of `attribute` and `parameter` says where the
 * value goes on the Element; nothing the manifest does not name is a parameter.
 */
export interface ComponentPublishedParameter extends PublishedParameterSpec {
  /**
   * An attribute of the Element marked live: the host writes the value to it,
   * and follows a number the Element's own tools write there. A setting never
   * writes a marked attribute (DEC-085). When a box argument writes the same
   * attribute, the argument is the value the parameter starts with.
   */
  readonly attribute?: string;
  /**
   * A parameter of the `ParamSurface` the Element's `module` holds, by its ID:
   * it takes the value, moved into its own legal range, while it is there,
   * and a write the Element makes to it is taken back.
   */
  readonly parameter?: string;
  /** The range a control shows, inside `min`–`max`; the legal range still takes a value outside it. */
  readonly display?: {readonly min: number; readonly max: number};
}

/** How an Element takes the height of a resized box (DEC-080). Selectors name public parts. */
/** How a component's Element is made as tall as its box: Kernel's fit, which an Element declares itself (DEC-094). */
export type ComponentFit = ElementHeightFit;

/** A code-authored component: how a host places it in a graph. */
export interface ComponentManifest {
  /** The name typed into its box. */
  readonly name: string;
  readonly summary: string;
  /** The custom element's tag. */
  readonly tag: string;
  /** The project plugin ID of its module in a graph. */
  readonly plugin: string;
  /** Its ports; with `portsFor`, the ports it has with every argument at its fallback. */
  readonly ports: readonly ComponentPortBinding[];
  /**
   * Ports that follow the box's arguments (DEC-094), such as a desk's strips:
   * given a config, the ports a box with it has. {@link manifestFor} applies it.
   */
  portsFor?(config: Readonly<Record<string, unknown>>): readonly ComponentPortBinding[];
  readonly parameters: readonly ComponentParameter[];
  /**
   * The parameters it publishes (DEC-100), in the order a host lists them:
   * its box's module holds one `ParamHandle` for each, as its `params`.
   * Without it the component publishes none.
   */
  readonly params?: readonly ComponentPublishedParameter[];
  /** The music it plays, when it plays a project asset; without the asset it waits (DEC-082). */
  readonly asset?: ComponentAsset;
  /** Lend the graph's module context on the box although no audio output needs it: the Element then works in the graph's AudioContext. */
  readonly scope?: true;
  /**
   * An Element that works only inside another, as a declaration inside its
   * owner: the host places it in this container, which the box holds. The
   * manifest's attributes, settings and bindings apply to the inner Element;
   * the container takes its own attributes and lends the inner one its scope.
   */
  readonly container?: {readonly tag: string; readonly attributes?: Readonly<Record<string, string>>; define(): void};
  /** Set Element properties a config describes but no attribute carries, after its parameters are applied. */
  configure?(element: HTMLElement, config: Readonly<Record<string, unknown>>): void;
  /**
   * The host computes the Element's `.spectrogram` from the clip it shows —
   * its own, or its player's — while its `type` is `spectrogram`, because the
   * Element draws a spectrogram only from data given to it.
   */
  readonly spectrogram?: true;
  /** Attributes the Element starts with in a graph; a setting may replace one (DEC-085). */
  readonly attributes?: Readonly<Record<string, string>>;
  /**
   * Attributes a setting never writes: those the host needs as they are.
   */
  readonly locked?: readonly string[];
  /** Natural width in CSS pixels; its natural height is its own. */
  readonly width: number;
  /**
   * How it follows a resized box, in place of the fit its Element declares
   * (DEC-094): given when the manifest holds the Element to one layout, as
   * `keys` does. With neither it keeps its own height, and a box too small
   * for it shows it scaled down (DEC-099).
   */
  readonly fit?: ComponentFit;
  /**
   * The Element shows music longer or wider than itself and scrolls it
   * inside its own frame (DEC-099): notation, a piano roll, lanes of analysis
   * over a score, a recording zoomed into. Every other component shows all
   * of itself in whatever box it is given, and nothing in it scrolls.
   */
  readonly scrolls?: true;
  /**
   * Set when the Element edits a Score through `.editor` and `editable`
   * (DEC-086): while its `editable` attribute is on, its box lends it the
   * document of the box its `source` cord comes from.
   */
  readonly edits?: 'score';
  /**
   * Set when the Element's `module` holds a document the box saves (DEC-145):
   * `sequence`, an arrangement's, saved in the box's config under `sequence`
   * and given back to the Element when the box is made.
   */
  readonly keeps?: 'sequence';
  /** Register the custom element; safe to call again. */
  define(): void;
}

// The five that DEC-078 placed as view objects keep their plugin IDs, so saved
// projects and exported components load unchanged.
export const KEYS_PLUGIN = 'webmusic.surface.keys';
export const SCOPE_PLUGIN = 'webmusic.surface.scope';
export const METER_PLUGIN = 'webmusic.surface.meter';
export const SPECTRUM_PLUGIN = 'webmusic.surface.spectrum';
export const ROLL_PLUGIN = 'webmusic.surface.roll';
/** Components placed after DEC-081 take their plugin ID from their tag. */
export const CLIP_PLUGIN = 'webmusic.component.audio-clip-view';
export const LEVEL_PLUGIN = 'webmusic.component.audio-level-analyzer';

const audioIn = (fftSize: number): ComponentPortBinding => ({id: 'input', family: 'audio', direction: 'input', bind: 'analyser', fftSize});
/** A measurement out (DEC-144): `level`, `pitch`, `bands`, `onset` or `chord`, timed, twenty a second at most. */
const measureOut = (measure: MeasureKind, description: string, words: readonly string[]): ComponentPortBinding =>
  ({id: measure, family: 'message', direction: 'output', bind: 'measure', measure, description, words});
const LEVEL_OUT = measureOut('level', 'RMS and peak in dB, as they move', ['level <rms dB> <peak dB>']);
const sourceIn: ComponentPortBinding = {id: 'source', family: 'source', direction: 'input', bind: 'inputModule'};
/** The notes a box plays into the graph: the note output of its Element's `module`. */
const notesOut: ComponentPortBinding = {id: 'notes', family: 'note', direction: 'output', bind: 'module'};
/** The velocity a note surface plays at, live (DEC-100); `value` is the Element's own for its layout. */
const velocityParam = (value: number): ComponentPublishedParameter =>
  ({name: 'velocity', label: 'Velocity', unit: 'velocity', min: 1, max: 127, value, step: 1, type: 'integer', attribute: 'velocity'});
/**
 * The notes a pad grid starts with (DEC-107): its three rows of ten a semitone
 * apart from C2 at the bottom left, where a General MIDI drum kit begins. The
 * Element plays only the cells its `map` names, so a grid with none is silent.
 */
const PAD_MAP = ['z', 'a', 'q'].flatMap((row, index) => Array.from({length: 10}, (_, column) => `${row}${column + 1}=${36 + index * 10 + column}`)).join(',');
const pluginOf = (tag: string): string => `webmusic.component.${tag}`;
const audioOut: ComponentPortBinding = {id: 'output', family: 'audio', direction: 'output', bind: 'context'};
/** A desk's inputs: each cord is one channel strip, named by its number. */
// Four strips and the master fit in 424 px.
const channelsIn = (count: number): ComponentPortBinding[] => Array.from({length: count}, (_, index) =>
  ({id: `in${index + 1}`, family: 'audio', direction: 'input', bind: 'admit', channel: String(index + 1)}));
/** How many strips a desk has: its first argument, 1–16 (DEC-094). */
const DESK_INPUTS: ComponentParameter = {name: 'inputs', label: 'inputs', kind: 'number', fallback: 4, min: 1, max: 16};
const deskPorts = (config: Readonly<Record<string, unknown>>): readonly ComponentPortBinding[] => {
  const value = parameterValue(DESK_INPUTS, config) as number;
  const count = Math.min(DESK_INPUTS.max!, Math.max(DESK_INPUTS.min!, Math.round(value)));
  return Object.freeze([...channelsIn(count), audioOut]);
};
/** How many outputs an arrangement has (DEC-145): 0 plays one mix; 1–16 play each track from its own, for a desk. */
const ARRANGE_OUTPUTS: ComponentParameter = {name: 'outputs', label: 'outputs', kind: 'number', fallback: 0, min: 0, max: 16, attribute: 'outputs'};
const arrangePorts = (config: Readonly<Record<string, unknown>>): readonly ComponentPortBinding[] => {
  const count = Math.min(16, Math.max(0, Math.round(Number(parameterValue(ARRANGE_OUTPUTS, config)) || 0)));
  if (!count) return Object.freeze([audioOut]);
  // A track's output reaches only what it is cabled to, as a microphone's does: a desk's strip.
  return Object.freeze(Array.from({length: count}, (_, index): ComponentPortBinding => ({id: `track${index + 1}`, family: 'audio', direction: 'output', bind: 'source'})));
};
/** The Elements given their saved sequence once, when their box is made: a later config never replaces their edits. */
const seeded = new WeakSet<HTMLElement>();

/**
 * A player's live attributes (DEC-100): its volume, which the Elements take
 * above unity, and its pan. Its rate and loop are the Session's in a graph.
 */
const PLAYER_PARAMS: readonly ComponentPublishedParameter[] = Object.freeze([
  {name: 'volume', label: 'Volume', unit: 'gain', min: 0, max: 4, value: 1, display: {min: 0, max: 1}, attribute: 'volume'},
  {name: 'pan', label: 'Pan', unit: 'pan', min: -1, max: 1, value: 0, attribute: 'pan'},
]);

/** The insert types a Score effect names, in the order a library lists them. */
// The packages name their own choices (DEC-094); a manifest lists them as they do.
const SCORE_EFFECTS = SCORE_EFFECT_TYPES;

/** The packages' Components a graph can hold, in the order a library lists them. */
export const OFFICIAL_COMPONENTS: readonly ComponentManifest[] = Object.freeze<ComponentManifest[]>([
  {name: 'keys', summary: 'Piano keyboard: play notes into a synth', tag: 'score-note-input', plugin: KEYS_PLUGIN,
    ports: [notesOut],
    parameters: [
      {name: 'low', label: 'low', kind: 'number', fallback: 48, min: 0, max: 127, attribute: 'start'},
      {name: 'high', label: 'high', kind: 'number', fallback: 72, min: 0, max: 127, attribute: 'end'},
    ],
    params: [velocityParam(100)],
    attributes: {layout: 'piano', routing: 'manual', 'aria-label': 'Keyboard'},
    // The box is a piano whose notes the host forwards: its fit and width are a piano's.
    locked: ['layout', 'routing'],
    width: 320, fit: {kind: 'token', property: '--wm-note-height', content: '[part~="root"]', surface: '[part~="viewport"]', least: 24},
    define: () => defineNoteInputElement()},
  // The note input's other two layouts (DEC-107), each a box of its own as `playbar` is of the player: a box is
  // held to one layout, since its size is that layout's. Neither has a height of its own to follow a box with,
  // so each keeps its height and a box too small shows it scaled down (DEC-099).
  {name: 'pads', summary: 'Pad grid: play notes into a synth or a sampler', tag: 'score-note-input', plugin: pluginOf('score-note-input-grid'),
    ports: [notesOut], parameters: [],
    params: [velocityParam(110)],
    // A setting may give another `map`: which cells play, and what.
    attributes: {layout: 'grid', routing: 'manual', map: PAD_MAP, 'aria-label': 'Pads'},
    locked: ['layout', 'routing'], width: 320,
    define: () => defineNoteInputElement()},
  {name: 'chordpad', summary: 'Chord buttons: each plays a whole chord into a synth', tag: 'score-note-input', plugin: pluginOf('score-note-input-chords'),
    ports: [notesOut], parameters: [],
    params: [velocityParam(100)],
    attributes: {layout: 'chords', routing: 'manual', 'aria-label': 'Chord pad'},
    locked: ['layout', 'routing'], width: 320,
    define: () => defineNoteInputElement()},
  {name: 'roll', summary: 'Piano roll following a score', tag: 'score-grid', plugin: ROLL_PLUGIN,
    ports: [{id: 'source', family: 'source', direction: 'input', bind: 'inputModule'}],
    parameters: [], attributes: {height: '176', 'note-height': '6'},
    edits: 'score',
    scrolls: true, width: 320,
    define: () => defineScoreGridViewElement()},
  // A chart for a game (DEC-143): the score's notes falling in equal lanes, a note's lane its pitch modulo their count.
  {name: 'lanes', summary: 'A score\'s notes falling in lanes, following a player: the chart of a game played on the beat', tag: 'score-view', plugin: pluginOf('lanes'),
    ports: [{id: 'source', family: 'source', direction: 'input', bind: 'inputModule'}],
    parameters: [{name: 'lanes', label: 'lanes', kind: 'number', fallback: 4, min: 1, max: 16, attribute: 'lanes'}],
    attributes: {type: 'waterfall', height: '320', 'pixels-per-second': '160'},
    locked: ['type'],
    scrolls: true, width: 320,
    define: () => defineScoreViewElement()},
  {name: 'scope', summary: 'Oscilloscope of the incoming audio', tag: 'audio-oscilloscope', plugin: SCOPE_PLUGIN,
    ports: [audioIn(2048)],
    parameters: [{name: 'timebaseMs', label: 'milliseconds', kind: 'number', fallback: 10, min: 1, max: 40, attribute: 'timebase-ms'}],
    params: [
      {name: 'timebaseMs', label: 'Timebase', unit: 'ms', min: 1, max: 40, value: 10, attribute: 'timebase-ms'},
      {name: 'triggerLevel', label: 'Trigger level', unit: 'amplitude', min: -1, max: 1, value: 0, attribute: 'trigger-level'},
    ],
    width: 288,
    define: () => defineAudioOscilloscopeElement()},
  {name: 'meter', summary: 'Level meter of the incoming audio', tag: 'audio-meter', plugin: METER_PLUGIN,
    ports: [audioIn(2048), LEVEL_OUT], parameters: [],
    width: 224,
    define: () => defineAudioMeterElement()},
  {name: 'spectrum', summary: 'Spectrum of the incoming audio', tag: 'audio-spectrum-analyzer', plugin: SPECTRUM_PLUGIN,
    ports: [audioIn(4096), measureOut('pitch', 'The pitch sounding, while it is clear', ['pitch <midi> <hz> <clarity>']),
      measureOut('bands', 'Low, middle and high energy, 0 to 1', ['bands <low> <mid> <high>'])], parameters: [],
    width: 288,
    define: () => defineAudioSpectrumAnalyzerElement()},
  {name: 'level', summary: 'RMS, peak and crest of the incoming audio', tag: 'audio-level-analyzer', plugin: LEVEL_PLUGIN,
    ports: [audioIn(2048), LEVEL_OUT],
    parameters: [{name: 'thresholdDbfs', label: 'threshold dBFS', kind: 'number', fallback: -12, min: -60, max: 0, attribute: 'threshold-dbfs'}],
    params: [{name: 'thresholdDbfs', label: 'Threshold', unit: 'dBFS', min: -60, max: 0, value: -12, attribute: 'threshold-dbfs'}],
    width: 288,
    define: () => defineAudioLevelAnalyzerElement()},
  // A buffer's waveform: `buffer` holds the samples and shows nothing (DEC-081).
  {name: 'clip', summary: 'Show and edit the samples of a named buffer', tag: 'audio-clip-view', plugin: CLIP_PLUGIN,
    ports: [],
    parameters: [{name: 'buffer', label: 'name', kind: 'word', fallback: '', buffer: true}],
    attributes: {height: '120'},
    scrolls: true, width: 320,
    define: () => defineAudioClipViewElement()},
  // Placed after those: the packages' other Components that take their data
  // from a cord.
  // The sheet and pitch boxes keep the plugin identifiers saved projects hold, which name the tags before DEC-128.
  {name: 'sheet', summary: 'Engraved sheet music following a score', tag: 'score-sheet', plugin: pluginOf('score-sheet-view'),
    ports: [sourceIn], parameters: [], attributes: {layout: 'flow', height: '160'},
    edits: 'score',
    scrolls: true, width: 320,
    define: () => defineSheetViewElement()},
  {name: 'view', summary: 'Staff, piano roll, waterfall or guitar tab of a score', tag: 'score-view', plugin: pluginOf('score-view'),
    ports: [sourceIn],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'staff', choices: ['staff', 'piano-roll', 'waterfall', 'tab'], attribute: 'type'}],
    attributes: {height: '120'},
    scrolls: true, width: 320,
    define: () => defineScoreViewElement()},
  // These two also take notes (DEC-107): what is played into the box is shown as what a player sounds is.
  {name: 'pitch', summary: 'The pitches sounding now, on keys, a staff or frets', tag: 'score-pitch', plugin: pluginOf('score-pitch-view'),
    ports: [sourceIn, {id: 'notes', family: 'note', direction: 'input', bind: 'inputModule'}],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'keyboard', choices: ['keyboard', 'staff', 'fretboard'], attribute: 'type'}],
    width: 320,
    define: () => definePitchViewElement()},
  // The four Analyze boxes keep the plugin identifiers saved projects hold, which name the tags before DEC-112.
  // Notes have no score to lay out in lanes: while they are what the box follows, it names the chord held.
  {name: 'chords', summary: 'Chords of a score as it plays, or the chord of the notes held', tag: 'score-chord', plugin: pluginOf('score-chord-analysis'),
    ports: [sourceIn, {id: 'notes', family: 'note', direction: 'input', bind: 'inputModule', attributes: {mode: 'live'}}, measureOut('chord', 'The chord sounding, when it changes', ['chord <name> <midi…>', 'chord none'])],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'name', choices: ['name', 'track', 'wheel', 'tonnetz'], attribute: 'type'}], width: 320,
    define: () => defineChordAnalysisElement()},
  {name: 'intervals', summary: 'Intervals of a score as it plays', tag: 'score-interval', plugin: pluginOf('score-interval-analysis'),
    ports: [sourceIn],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'clock', choices: ['clock', 'ladder', 'contour'], attribute: 'type'}], width: 320,
    define: () => defineIntervalAnalysisElement()},
  {name: 'rhythm', summary: 'Rhythm of a score against its beats', tag: 'score-rhythm', plugin: pluginOf('score-rhythm-analysis'),
    ports: [sourceIn],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'necklace', choices: ['necklace', 'grid', 'radar'], attribute: 'type'}], width: 320,
    define: () => defineRhythmAnalysisElement()},
  {name: 'degrees', summary: 'Pitches of a score as degrees of a scale', tag: 'score-scale', plugin: pluginOf('score-scale-analysis'),
    ports: [sourceIn],
    parameters: [
      {name: 'type', label: 'type', kind: 'word', fallback: 'chroma', choices: ['chroma', 'necklace', 'keyscape'], attribute: 'type'},
      {name: 'scale', label: 'scale', kind: 'word', fallback: 'major',
        choices: ['major', 'natural-minor', 'harmonic-minor', 'melodic-minor-ascending', 'melodic-minor-descending'], attribute: 'scale'},
      {name: 'tonic', label: 'tonic', kind: 'word', fallback: '', attribute: 'tonic'},
    ],
    width: 320,
    define: () => defineScaleAnalysisElement()},
  {name: 'transients', summary: 'Onsets in the incoming audio', tag: 'audio-transient-analyzer', plugin: pluginOf('audio-transient-analyzer'),
    ports: [audioIn(2048), measureOut('onset', 'Each attack, with its strength', ['onset <strength>'])], parameters: [], width: 288,
    define: () => defineAudioTransientAnalyzerElement()},
  {name: 'live', summary: 'Scrolling waveform or spectrogram of the incoming audio', tag: 'audio-live-view', plugin: pluginOf('audio-live-view'),
    ports: [audioIn(2048)],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'waveform', choices: ['waveform', 'spectrogram'], attribute: 'type'}],
    attributes: {height: '64'},
    width: 320,
    define: () => defineAudioLiveViewElement()},
  // Players and desks (DEC-084): each plays in the graph's Session through the
  // module context its box lends it, so its transport and the graph's are one.
  {name: 'player', summary: 'Play a score with its own transport, in the graph\'s Session', tag: 'score-player', plugin: pluginOf('score-player'),
    // `scored` gives out the score's notes as they are committed to sound, ahead of their time (DEC-143): what a judge expects.
    ports: [audioOut, {id: 'source', family: 'source', direction: 'output', bind: 'module'}, {id: 'scored', family: 'note', direction: 'output', bind: 'module'}], parameters: [],
    asset: {role: 'source', kind: 'score', property: 'score'},
    params: PLAYER_PARAMS,
    attributes: {controls: 'show', 'aria-label': 'Score player'}, width: 320,
    define: () => defineScorePlayerElement()},
  {name: 'track', summary: 'Play a recording with its own transport, in the graph\'s Session', tag: 'audio-player', plugin: pluginOf('audio-player'),
    ports: [audioOut, {id: 'source', family: 'source', direction: 'output', bind: 'module'}], parameters: [],
    asset: {role: 'source', kind: 'clip', property: 'clip'},
    params: PLAYER_PARAMS,
    attributes: {controls: 'show', 'aria-label': 'Audio player'}, width: 320,
    define: () => defineAudioPlayerElement()},
  // The microphone as a source (DEC-108): its box's output reaches only what it is cabled to, so it never plays
  // through the speakers by itself. It works in the graph's AudioContext, which its box lends it.
  {name: 'mic', summary: 'The microphone, as audio to cable to an analyzer, a view or an effect', tag: 'audio-microphone', plugin: pluginOf('audio-microphone'),
    ports: [{id: 'output', family: 'audio', direction: 'output', bind: 'source'}], parameters: [], scope: true,
    attributes: {'aria-label': 'Microphone'}, width: 224,
    define: () => defineAudioMicrophoneElement()},
  // The Session's metronome (DEC-108): it clicks on the graph's beats while the Session plays, into its own
  // output, and a tempo typed or tapped into it is the graph's, which it saves.
  {name: 'metronome', summary: 'Click on the beats of the graph\'s Session, and type or tap its tempo', tag: 'score-metronome', plugin: pluginOf('score-metronome'),
    ports: [audioOut], parameters: [],
    attributes: {'aria-label': 'Metronome'}, width: 288,
    define: () => defineScoreMetronomeElement()},
  // A transport alone (DEC-098), named `playbar` because `transport` is the word editors give the object that
  // reads musical time: a player told to conduct the Session it is lent, so the box plays, pauses and
  // seeks whatever the graph holds, a clock with nothing timed on it included. A component draws no transport of
  // its own; one that is played by hand places this, a `player` or a `track`.
  {name: 'playbar', summary: 'Play, pause and seek the graph\'s Session', tag: 'score-player', plugin: pluginOf('score-player-conduct'),
    ports: [], parameters: [], scope: true,
    attributes: {controls: 'show', session: 'conduct', 'time-control': 'full', 'aria-label': 'Transport'}, locked: ['session'], width: 320,
    define: () => defineScorePlayerElement()},
  {name: 'rack', summary: 'Mixing desk: a fader, mute and solo for each cord in, and a master', tag: 'score-rack-control', plugin: pluginOf('score-rack-control'),
    ports: deskPorts({}), portsFor: deskPorts, parameters: [DESK_INPUTS],
    // The Rack the Element holds has this parameter already: the box's follows it.
    params: [{name: 'masterVolume', label: 'Master volume', unit: 'gain', min: 0, max: 1, value: 1, parameter: 'master-volume'}],
    attributes: {'aria-label': 'Rack'}, width: 424,
    define: () => defineRackControlElement()},
  {name: 'mixer', summary: 'Audio mixer: a fader, mute and solo for each cord in, and a master', tag: 'audio-mixer', plugin: pluginOf('audio-mixer'),
    ports: deskPorts({}), portsFor: deskPorts, parameters: [DESK_INPUTS],
    params: [{name: 'masterVolume', label: 'Master volume', unit: 'gain', min: 0, max: 4, value: 1, display: {min: 0, max: 1}, attribute: 'master-volume'}],
    attributes: {'aria-label': 'Mixer'}, width: 424,
    define: () => defineAudioMixerElement()},
  // A recorder takes the notes cabled to it and plays its take into the graph.
  {name: 'recorder', summary: 'Record the incoming notes as a score, replay and export the take', tag: 'score-recorder', plugin: pluginOf('score-recorder'),
    ports: [{id: 'notes', family: 'note', direction: 'input', bind: 'inputModule'}, audioOut], parameters: [],
    attributes: {'aria-label': 'Score recorder'}, width: 320,
    define: () => defineScoreRecorderElement()},
  // A panel attached to the module its cord comes from; without one it shows no controls.
  {name: 'panel', summary: 'Sound, envelope and effect controls of the player cabled to it', tag: 'score-synth-panel', plugin: pluginOf('score-synth-panel'),
    ports: [{id: 'target', family: 'source', direction: 'input', bind: 'moduleTarget'}], parameters: [],
    attributes: {sections: 'sound,envelope,effects', 'aria-label': 'Synth panel'}, width: 320,
    define: () => defineSynthPanelElement()},
  // A read-only waveform of a named buffer; `clip` is the one that edits. The Element's spectrogram and meter types
  // need data a buffer does not carry, so the type stays `waveform`.
  // A read-only drawing: of a named buffer, or of the track cabled to it, following its playhead.
  {name: 'wave', summary: 'Waveform or spectrogram of a named buffer, or of the track cabled to it', tag: 'audio-view', plugin: pluginOf('audio-view'),
    // Its source is its player (DEC-094): the module the cord carries, whose owner the view follows.
    ports: [sourceIn],
    parameters: [
      {name: 'buffer', label: 'name', kind: 'word', fallback: '', buffer: 'clip'},
      {name: 'type', label: 'type', kind: 'word', fallback: 'waveform', choices: ['waveform', 'spectrogram'], attribute: 'type'},
    ],
    spectrogram: true, attributes: {height: '96', 'aria-label': 'Audio view'},
    width: 320,
    define: () => defineAudioViewElement()},
  // The two companions of `track`: cabled from it, they play through it and its Session.
  {name: 'take', summary: 'Record the microphone; the take goes to a named buffer and plays through the track cabled to it', tag: 'audio-recorder', plugin: pluginOf('audio-recorder'),
    ports: [{id: 'player', family: 'source', direction: 'input', bind: 'player'}],
    parameters: [{name: 'buffer', label: 'name', kind: 'word', fallback: '', buffer: 'take'}],
    scope: true, attributes: {'aria-label': 'Audio recorder'}, width: 320,
    define: () => defineAudioRecorderElement()},
  {name: 'playlist', summary: 'A queue of recordings, played in order through the track cabled to it', tag: 'audio-playlist', plugin: pluginOf('audio-playlist'),
    ports: [{id: 'player', family: 'source', direction: 'input', bind: 'player'}, audioOut], parameters: [],
    asset: {role: 'entry', kind: 'entries', property: 'entries'},
    attributes: {'aria-label': 'Playlist'}, width: 320,
    define: () => defineAudioPlaylistElement()},
  // The panel's insert mode: the audio cabled in passes through its effects, then its EQ.
  {name: 'eq', summary: 'Insert: the effects it names, then a three-band equalizer, with their controls', tag: 'score-synth-panel', plugin: pluginOf('score-synth-panel-eq'),
    ports: [{id: 'input', family: 'audio', direction: 'input', bind: 'insert'}, {id: 'output', family: 'audio', direction: 'output', bind: 'insert'}],
    parameters: [{name: 'effects', label: 'effects', kind: 'word', fallback: '', list: SCORE_EFFECTS}],
    attributes: {mode: 'insert', sections: 'effects,eq', 'aria-label': 'Equalizer'}, locked: ['mode'], width: 320,
    configure: (element, config) => {
      const names = String(config.effects ?? '').split(',').map(name => name.trim()).filter(name => (SCORE_EFFECTS as readonly string[]).includes(name));
      (element as HTMLElement & {effects?: unknown[]}).effects = names.map(name => {
        const recipe = (Effect as unknown as Record<string, () => {label?: string}>)[name]!();
        recipe.label = name;
        return recipe;
      });
    },
    define: () => defineSynthPanelElement()},
  // Declarations wrapped as components (DEC-089). An effect is one insert on the player its cord comes from.
  {name: 'effect', summary: 'One insert on the score player cabled to it; its controls are the player\'s panel', tag: 'score-effect', plugin: pluginOf('score-effect'),
    ports: [{id: 'target', family: 'source', direction: 'input', bind: 'moduleTarget'}],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'gain', choices: SCORE_EFFECTS, attribute: 'type'}],
    attributes: {'aria-label': 'Effect'}, width: 160,
    define: () => defineScoreEffectElement()},
  {name: 'audio-effect', summary: 'One insert on the track cabled to it', tag: 'audio-effect', plugin: pluginOf('audio-effect'),
    ports: [{id: 'target', family: 'source', direction: 'input', bind: 'moduleTarget'}],
    parameters: [{name: 'type', label: 'type', kind: 'word', fallback: 'gain', choices: AUDIO_EFFECT_TYPES, attribute: 'type'}],
    attributes: {'aria-label': 'Audio effect'}, width: 160,
    define: () => defineAudioEffectElement()},
  // Audio's own panel (DEC-108): the parameters of the track cabled to it and of each of its inserts.
  {name: 'audio-panel', summary: 'The parameters of the track cabled to it and of each of its inserts', tag: 'audio-panel', plugin: pluginOf('audio-panel'),
    ports: [{id: 'target', family: 'source', direction: 'input', bind: 'moduleTarget'}], parameters: [],
    attributes: {'aria-label': 'Audio panel'}, width: 320,
    define: () => defineAudioPanelElement()},
  // One voice of a desk: placed in a desk of its own, which gives it a strip and plays it into the box's output.
  {name: 'part', summary: 'One voice: a score and an oscillator, with its own fader, in the graph\'s Session', tag: 'score-rack-part', plugin: pluginOf('score-rack-part'),
    ports: [audioOut, {id: 'source', family: 'source', direction: 'output', bind: 'module'}],
    parameters: [{name: 'sound', label: 'sound', kind: 'word', fallback: 'triangle', choices: RACK_PART_SOUNDS, attribute: 'sound'}],
    asset: {role: 'source', kind: 'score', property: 'score'},
    container: {tag: 'score-rack-control', attributes: {master: 'false', 'aria-label': 'Part'}, define: () => defineRackControlElement()},
    width: 96,
    define: () => defineRackPartElement()},
  // The arrangement (DEC-145): clip tracks along the graph's Session, saved with its box. A take recorded into a
  // named buffer, a buffer loaded with a recording, or a recording or score the box holds is placed at the Session's position.
  {name: 'arrange', summary: 'Clip tracks along the graph\'s Session: place recordings and scores, move, trim and split them, and automate', tag: 'arrangement-view', plugin: pluginOf('arrangement-view'),
    ports: arrangePorts({}), portsFor: arrangePorts, parameters: [ARRANGE_OUTPUTS], keeps: 'sequence', scope: true,
    // Its recordings and scores (`media1`, `media2`, …) are what its regions play, beside the graph's named buffers.
    asset: {role: 'media', kind: 'media', property: 'media'},
    attributes: {'aria-label': 'Arrangement'}, width: 480,
    configure: (element, config) => {
      if (seeded.has(element)) return;
      seeded.add(element);
      if (config.sequence !== undefined) (element as HTMLElement & {sequence?: unknown}).sequence = config.sequence;
    },
    define: () => defineArrangementViewElement()},
]);



/** The manifest of a plugin ID, if it is an official component's. */
export function componentManifestOf(plugin: string): ComponentManifest | undefined {
  return OFFICIAL_COMPONENTS.find(manifest => manifest.plugin === plugin);
}

/**
 * A manifest as it applies to one box (DEC-094): with `portsFor`, its ports
 * are the ones the box's config gives; otherwise the manifest itself.
 */
export function manifestFor(manifest: ComponentManifest, config: Readonly<Record<string, unknown>>): ComponentManifest {
  if (!manifest.portsFor) return manifest;
  return Object.freeze({...manifest, ports: manifest.portsFor(config)});
}

/** The manifest of a box name, if it names an official component. */
export function findComponentManifest(name: string): ComponentManifest | undefined {
  return OFFICIAL_COMPONENTS.find(manifest => manifest.name === name);
}

const PORT_FAMILIES: readonly ComponentPort['family'][] = ['message', 'audio', 'note', 'source'];

/**
 * The ports of a component placed in a project, by what it is (DEC-081 rule 3,
 * DEC-089): an official component's from its manifest, a graph-authored one's
 * — a `NestedComponent` — from the channels its options list, as `in<n>`
 * and `out<n>` with the name, description and words each is published as
 * (DEC-147). Undefined for a module that is not a component. A host that
 * connects components, such as an app's inspector (DEC-092), reads both the
 * same way.
 */
export function componentPorts(record: {readonly plugin: {readonly id: string}; readonly config: Readonly<Record<string, unknown>>}): readonly ComponentPort[] | undefined {
  const found = componentManifestOf(record.plugin.id);
  const manifest = found && manifestFor(found, record.config);
  if (manifest) return Object.freeze(manifest.ports.map(({id, family, direction}) => Object.freeze({id, family, direction})));
  if (record.plugin.id !== NestedComponent.type) return undefined;
  // A channel is its kind or an object naming it (DEC-147); one that does not read is left out, as an unknown kind was.
  // Listed where each channel's order puts it; its port is its number (DEC-147).
  const side = (value: unknown, direction: ComponentPort['direction']): ComponentPort[] => Array.isArray(value)
    ? value.flatMap((item, index) => {
      let channel: BoundaryChannel;
      try { channel = boundaryChannel(item); } catch { return []; }
      return PORT_FAMILIES.includes(channel.kind) ? [{at: channel.order ?? index, index, port: facePort(numberedPort(direction === 'input' ? 'in' : 'out', index), direction, channel)}] : [];
    }).sort((a, b) => a.at - b.at || a.index - b.index).map(item => item.port)
    : [];
  return Object.freeze([...side(record.config.inlets, 'input'), ...side(record.config.outlets, 'output')]);
}

/**
 * The descriptor of a parameter an official component publishes: Kernel's
 * `publishedParameterDescriptor` of its spec, with the range a control shows.
 * Throws as that function does, and when `display` is not inside the range.
 */
export function componentParameterDescriptor(parameter: ComponentPublishedParameter): ParamDescriptor {
  const descriptor = publishedParameterDescriptor(parameter);
  const display = parameter.display;
  if (!display) return descriptor;
  if (!Number.isFinite(display.min) || !Number.isFinite(display.max) || display.min > display.max || display.min < descriptor.range.min || display.max > descriptor.range.max) {
    throw new RangeError(`Published parameter ${parameter.name} shows a range outside its own.`);
  }
  return {...descriptor, displayRange: {min: display.min, max: display.max}};
}

/**
 * The value a published parameter of a new box starts with, before any saved
 * value: for a marked attribute, the box argument that writes the attribute,
 * or the number a setting saved for it before it was marked (`0.4.0` wrote
 * `volume` as a setting); otherwise the manifest's. Moved into the legal range.
 */
export function publishedParameterStart(manifest: Pick<ComponentManifest, 'parameters'>, parameter: ComponentPublishedParameter, config: Readonly<Record<string, unknown>>): number {
  const {range, defaultValue} = componentParameterDescriptor(parameter);
  let value = defaultValue;
  if (parameter.attribute !== undefined) {
    const argument = manifest.parameters.find(item => item.kind === 'number' && item.attribute === parameter.attribute);
    const settings = config.attributes;
    const saved = settings !== null && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>)[parameter.attribute] : undefined;
    if (argument) value = parameterValue(argument, config) as number;
    else if (typeof saved === 'string' && saved.trim() !== '' && Number.isFinite(Number(saved))) value = Number(saved);
  }
  return Math.min(range.max, Math.max(range.min, value));
}

/**
 * The parameters a component placed in a project publishes, by what it is
 * (DEC-100): an official component's from its manifest, a graph-authored
 * one's — a `NestedComponent` or `PolyComponent` — from the `parameters` its
 * options list. Undefined for a module that is not a component; empty for a
 * component that publishes none. A host reads both the same way, as it reads
 * {@link componentPorts}; the live values are on the `params` of the module.
 */
export function componentPublishedParameters(record: {readonly plugin: {readonly id: string}; readonly config: Readonly<Record<string, unknown>>}): readonly PublishedParameterSpec[] | undefined {
  const manifest = componentManifestOf(record.plugin.id);
  if (manifest) return Object.freeze((manifest.params ?? []).map(parameter => Object.freeze(publishedParameterSpec(componentParameterDescriptor(parameter)))));
  if (record.plugin.id !== NestedComponent.type && record.plugin.id !== PolyComponent.type) return undefined;
  // A shell whose list is malformed makes no module; it publishes nothing a host could turn.
  try { return Object.freeze(publishedParameterDescriptors(record.config.parameters).map(descriptor => Object.freeze(publishedParameterSpec(descriptor)))); } catch { return Object.freeze([]); }
}

/** True when a component only listens: its audio cords are sends, never a replaced route. */
export function isListener(plugin: string): boolean {
  const manifest = componentManifestOf(plugin);
  return !!manifest && manifest.ports.length > 0 && manifest.ports.every(port => port.bind === 'analyser');
}

/** A parameter's value from a config, or its fallback when absent or out of kind. */
export function parameterValue(parameter: ComponentParameter, config: Readonly<Record<string, unknown>>): number | string {
  const value = config[parameter.name];
  if (parameter.kind === 'number') return typeof value === 'number' && Number.isFinite(value) ? value : parameter.fallback;
  if (typeof value !== 'string') return parameter.fallback;
  if (parameter.list) return listed(parameter.list, value) ?? parameter.fallback;
  return !parameter.choices || parameter.choices.includes(value) ? value : parameter.fallback;
}

/** A comma-separated word list, when every item is one of `words`; undefined otherwise. */
function listed(words: readonly string[], value: string): string | undefined {
  const items = value.split(',').map(item => item.trim()).filter(Boolean);
  return items.every(item => words.includes(item)) ? items.join(',') : undefined;
}

/**
 * A config from a box's argument words, by position. A number out of its
 * range is clamped and a word that is not a number keeps the fallback; either
 * is reported. Returns the config and the first problem, if any.
 */
export function configOfArguments(manifest: ComponentManifest, words: readonly string[]): {config: Record<string, number | string>; error?: string} {
  const config: Record<string, number | string> = {};
  let error: string | undefined;
  if (words.length > manifest.parameters.length) error = `${manifest.name} takes ${manifest.parameters.length || 'no'} argument${manifest.parameters.length === 1 ? '' : 's'}.`;
  manifest.parameters.forEach((parameter, index) => {
    const word = words[index];
    if (word === undefined) { config[parameter.name] = parameter.fallback; return; }
    if (parameter.kind === 'word') {
      if (parameter.list) {
        const value = listed(parameter.list, word);
        if (value === undefined) error ??= `${manifest.name} ${parameter.label} must list ${parameter.list.join(', ')}, separated by commas.`;
        config[parameter.name] = value ?? parameter.fallback;
      } else if (parameter.choices && !parameter.choices.includes(word)) {
        error ??= `${manifest.name} ${parameter.label} must be one of ${parameter.choices.join(', ')}.`;
        config[parameter.name] = parameter.fallback;
      } else config[parameter.name] = word;
      return;
    }
    const number = Number(word);
    if (!Number.isFinite(number)) { error ??= `${parameter.label} must be a number.`; config[parameter.name] = parameter.fallback; return; }
    const min = parameter.min ?? -Infinity, max = parameter.max ?? Infinity;
    if (number < min || number > max) error ??= `${manifest.name} ${parameter.label} must be within ${min}–${max}.`;
    config[parameter.name] = Math.min(max, Math.max(min, number));
  });
  return error ? {config, error} : {config};
}

/** The usage shown for a component's box: its name and arguments with their fallbacks. */
export function componentUsage(manifest: ComponentManifest): string {
  return [manifest.name, ...manifest.parameters.map(parameter => parameter.fallback === '' ? `[${parameter.label}]` : `[${parameter.label}=${parameter.fallback}]`)].join(' ');
}

/** What a graph-authored component offers a host: the ports its inlet and outlet modules make, the parameters it publishes and the resources it loads. */
export interface ProjectManifest {
  readonly ports: readonly ComponentPort[];
  /** The parameters its `webmusic.parameter` modules publish (DEC-100), in document order; the first of a name wins. */
  readonly parameters: readonly PublishedParameterSpec[];
  readonly assets: readonly ProjectAssetReference[];
}

// Messages, audio, notes and sources cross a component's edge (DEC-076, DEC-089).
const EDGE_FAMILIES: readonly ComponentPort['family'][] = ['message', 'audio', 'note', 'source'];

/**
 * The contexts that are a project's own level (DEC-100): its top-level
 * contexts, and every context beneath them that no nested component owns. A
 * bus or a rack that holds a context of its own is a place to route within
 * the component; only a `NestedComponent` or a `PolyComponent` begins
 * another component, whose inlets, outlets and published parameters are its
 * own. So a project whose modules sit in the context of its output bus, as
 * an editor may keep them, publishes and receives as one that keeps them at
 * the top.
 */
export function ownLevelContexts(project: ModuleProject): ReadonlySet<string> {
  const shells = new Set(project.modules.filter(record => record.plugin.id === NestedComponent.type || record.plugin.id === PolyComponent.type).map(record => record.id));
  const own = new Set(project.contexts.filter(context => context.parentId === undefined).map(context => context.id));
  // Contexts are few: walk until no context joins, whatever order the project lists them in.
  for (let grew = true; grew;) {
    grew = false;
    for (const context of project.contexts) {
      if (own.has(context.id) || context.parentId === undefined || !own.has(context.parentId)) continue;
      if (context.ownerModuleId !== undefined && shells.has(context.ownerModuleId)) continue;
      own.add(context.id);
      grew = true;
    }
  }
  return own;
}

/**
 * The manifest of a graph-authored component: the ports its inlet and outlet
 * modules make (an inlet of index n is `in<n>`, an outlet `out<n>`, as a
 * `NestedComponent` names them), each with the name, description and words
 * its module declares (DEC-147), the parameters its `PublishedParameter`
 * modules publish and its assets. `contextId` picks one context; by default
 * the project's own level — its top-level contexts and every context beneath
 * them that no nested component owns.
 */
export function projectManifest(input: unknown, contextId?: string): ProjectManifest {
  const project: ModuleProject = parseModuleProject(input);
  const top = contextId !== undefined ? new Set([contextId]) : ownLevelContexts(project);
  const ports = new Map<string, ComponentPort>();
  // Where each is listed: its channel's order, else its number (a moved channel keeps its port).
  const places = new Map<string, number>();
  for (const record of project.modules) {
    const direction = record.plugin.id === InletModule.type ? 'input' : record.plugin.id === OutletModule.type ? 'output' : undefined;
    if (!top.has(record.contextId) || !direction) continue;
    // The channel the edge module declares: its kind, and what it is published as (DEC-147).
    const channel = edgeChannelOf(record.config);
    if (!channel || !EDGE_FAMILIES.includes(channel.kind)) continue;
    const index = record.config.index;
    const number = typeof index === 'number' && Number.isFinite(index) ? Math.max(0, Math.trunc(index)) : 0;
    const id = numberedPort(direction === 'input' ? 'in' : 'out', number);
    if (!ports.has(id)) { ports.set(id, facePort(id, direction, channel)); places.set(id, channel.order ?? number); }
  }
  // Inputs before outputs, then each side by its place, then by its number.
  const side = (port: ComponentPort) => port.direction === 'input' ? 0 : 1;
  const number = (port: ComponentPort) => Number(port.id.replace(/\D+/g, ''));
  return Object.freeze({
    ports: Object.freeze([...ports.values()].sort((a, b) => side(a) - side(b) || (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0) || number(a) - number(b))),
    parameters: Object.freeze(publishedParametersOf(project.modules.filter(record => top.has(record.contextId))).map(spec => Object.freeze(spec))),
    assets: Object.freeze([...project.assets]),
  });
}

const BUFFER_PLUGIN = BufferModule.type;
/** Plugin version of the components' modules. */
export const COMPONENT_PLUGIN_VERSION = '1.0.0';

/**
 * Move a buffer's waveform out of its box (DEC-081). Before the split a
 * buffer placed in the presentation showed its samples; each such buffer
 * gets a `clip` bound to its name, beside it on the canvas and in its place
 * in the presentation. A project with no presented buffer is returned as
 * it is, so running this again changes nothing.
 */
export function migrateBufferViews(input: unknown): ModuleProject {
  const project = parseModuleProject(input);
  const byId = new Map(project.modules.map(record => [record.id, record]));
  const presentation = project.layout.presentation ?? [];
  if (!presentation.some(item => byId.get(item.moduleId)?.plugin.id === BUFFER_PLUGIN)) return project;
  const ids = new Set(project.modules.map(record => record.id));
  const positions = new Map(project.layout.modules.map(item => [item.moduleId, item]));
  const modules = [...project.modules];
  const layout = [...project.layout.modules];
  const clips = new Map<string, string>();
  for (const item of presentation) {
    const record = byId.get(item.moduleId);
    if (record?.plugin.id !== BUFFER_PLUGIN || clips.has(record.id)) continue;
    const name = record.config.name;
    if (typeof name !== 'string' || !name) continue;
    let id = `${record.id}-clip`;
    while (ids.has(id)) id = `${id}_`;
    ids.add(id);
    clips.set(record.id, id);
    modules.push({id, contextId: record.contextId, plugin: {id: CLIP_PLUGIN, version: COMPONENT_PLUGIN_VERSION}, label: `clip ${name}`, config: {buffer: name}});
    const at = positions.get(record.id);
    layout.push({moduleId: id, x: at?.x ?? 0, y: (at?.y ?? 0) + (at?.height ?? 32) + 16});
  }
  return parseModuleProject({
    ...project,
    modules,
    layout: {
      ...project.layout,
      modules: layout,
      // A buffer that names nothing has no waveform to show: it leaves the presentation.
      presentation: presentation.flatMap(item => {
        if (byId.get(item.moduleId)?.plugin.id !== BUFFER_PLUGIN) return [item];
        const clip = clips.get(item.moduleId);
        return clip ? [{...item, moduleId: clip}] : [];
      }),
    },
  });
}
