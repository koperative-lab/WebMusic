// Components placed in a graph (DEC-081): the runtime side of each official
// component's box, with no DOM. One project plugin per manifest makes the
// ports the manifest declares and hands the slot what the Element borrows.
// Studio and exported components use the same plugins.
//
// A slot outlives the runtime modules behind it. A rebuild creates the new
// module before it disposes the old one, and a failed rebuild disposes the new
// one and keeps the old, so a slot keeps every provided value in creation
// order and shows the newest one still provided. An edit of a running graph
// makes the new module beside the old one as well (DEC-186), but the old one
// plays until the rest of the edit is loaded. There is one Element for both,
// so what the new module provides waits behind the old one until that leaves,
// and the Element goes over in the step the edit is there in. What the Element
// plays into and listens to — its box's ends, below — it keeps: a new module
// takes over the ends of the one before it, so nothing that sounds is cabled
// again, and a desk or an insert is not heard to change.
//
// A player or desk (DEC-084) plays inside the graph: its box makes an output
// bus and lends the Element a module context with the graph's audio
// environment and Session whose default destination is that bus, so the
// player's engine joins the graph's Session. A desk's inputs are gain nodes,
// each offered to the Element as one channel to admit.
//
// A score a box plays can be edited from a view cabled to it (DEC-086): the
// first view that asks turns the box's score into a document, which the box
// then plays and lends to every editing view its `source` cords reach. The
// surfaces own each document for as long as its box is in the graph, so an
// edit outlives a rebuild of the graph.
//
// An edited score is saved with its box (DEC-087): the box's exported config
// holds it under `document`, compressed, and a box made from a config that
// holds one starts with that document. The asset is never written.
//
// A component's published parameters (DEC-100) are its box's: the module
// holds one `ParamHandle` for each the manifest names, made with the module so
// the runtime restores their saved values and their cords, and offers them to
// the slot. The host's binding writes each value to the Element.
//
// Ownership: each plugin instance owns its ports and parameter handles, and
// releases what it provided on dispose. The ends — analyser, buses, channels,
// the context lent — belong to every instance that has them, and the last to
// go releases them. Elements borrow; they never dispose a value. A loaded
// asset is data, not a resource.

import {AudioClip} from '@webmusic/audio';
import {
  AudioOutputPort, MessageOutputPort, NoteInputPort, NoteOutputPort, ParamHandle, ParamSurface, SOURCE_SCHEMAS, SourcePublisher, SourceRelay, createConnectionLease, routeModuleOutput, sourceOrigin,
  type ConnectionLease, type Message, type ModuleContext, type ModuleEnvironment, type ModuleHandle, type NoteEvent, type ProjectConnector,
  ProjectModuleUnavailableError,
  type ProjectFactoryRequest, type ProjectJson, type ProjectJsonObject, type ProjectModuleInstance, type ProjectPluginFactory, type ProjectPortDescriptor,
} from '@webmusic/kernel/module';
import {parseSequence} from '@webmusic/kernel/sequence';
import {Score, type ScorePlaybackNote, type ScorePlaybackSnapshot, type ScorePlaybackSource} from '@webmusic/score';
import {createScoreEditor, type ScoreEditor} from '@webmusic/score/view/headless';
import {decodeScore, encodeScore} from './document';
import {COMPONENT_PLUGIN_VERSION, OFFICIAL_COMPONENTS, componentParameterDescriptor, manifestFor, publishedParameterStart, type ComponentManifest} from './manifest';
import {startMeasuring, type MeasureKind} from './measures';
import {formerPlugins} from './saved-form';

/** Where a box says what failed inside it, with its ID. */
type SurfaceFailure = NonNullable<ModuleEnvironment['onError']>;

/** What a box's Element plays into or listens to, for as long as a module of the box holds it. */
interface End { readonly value: unknown; readonly release: () => void; holders: number }

/** A module of a box, from when it is made until it leaves its graph. */
interface Member {
  readonly session: ModuleContext['session'];
  /** The context it is made in. */
  readonly contextId?: string;
  /** The assets it names, as text. */
  readonly references: string;
  /** What a component's box loaded by them. */
  asset?: BoxAsset;
  /** Its ends, by what each is. */
  readonly ends: Map<string, End>;
  /** What waits for it to leave. */
  readonly left: (() => void)[];
}

/** One provided value: the newest wins while it is provided. Listeners are told when it is another one. */
class Provided<T> {
  readonly #values: {readonly value: T | undefined}[] = [];
  readonly #listeners = new Set<() => void>();
  get current(): T | undefined { return this.#values[this.#values.length - 1]?.value; }
  /**
   * Provide `value` until the result is called. `behind` the member that
   * plays, it waits until that one has withdrawn its own or, where that one
   * has none, until it has left.
   */
  provide(value: T, behind?: Member): () => void {
    const entry = {value};
    if (!behind) this.#change(() => { this.#values.push(entry); });
    else {
      if (!this.#values.length) {
        const none = {value: undefined};
        this.#values.push(none);
        behind.left.push(() => this.#withdraw(none));
      }
      this.#values.unshift(entry);
    }
    return () => this.#withdraw(entry);
  }
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }
  #withdraw(entry: {readonly value: T | undefined}): void {
    const index = this.#values.indexOf(entry);
    if (index >= 0) this.#change(() => { this.#values.splice(index, 1); });
  }
  #change(edit: () => void): void {
    const before = this.current;
    edit();
    if (this.current === before) return;
    for (const listener of [...this.#listeners]) {
      try { listener(); } catch (error) { queueMicrotask(() => { throw error; }); }
    }
  }
}

/**
 * The notes held on a box's note input, as a Score playback source (DEC-107):
 * an Element that follows a player — a view, an analysis — follows it the
 * same way and shows what is held. It has no score and no position, and reads
 * as playing, since a follower shows the notes of a source that plays.
 */
class HeldNotes implements ScorePlaybackSource {
  #revision = 0;
  #notes: readonly ScorePlaybackNote[] = Object.freeze([]);
  readonly #listeners = new Set<(snapshot: ScorePlaybackSnapshot) => void>();

  snapshot(): ScorePlaybackSnapshot {
    return Object.freeze({revision: this.#revision, sourceRevision: 0, readiness: 'ready', state: 'playing', nominalSeconds: null,
      nominalDurationSeconds: null, transportSeconds: null, transportDurationSeconds: null, rate: null, activeNotes: this.#notes});
  }

  /** Delivers the snapshot at once, then each change. */
  subscribe(listener: (snapshot: ScorePlaybackSnapshot) => void): () => void {
    this.#listeners.add(listener);
    try { listener(this.snapshot()); } catch (error) { this.#listeners.delete(listener); throw error; }
    return () => { this.#listeners.delete(listener); };
  }

  /** Replace what is held. A pitch outside MIDI's range is not one a follower can show, and is left out. */
  hold(held: readonly NoteEvent[]): void {
    const notes: ScorePlaybackNote[] = [];
    for (const event of held) {
      const midi = Math.round(event.pitch.midi);
      if (!(midi >= 0 && midi <= 127)) continue;
      notes.push(Object.freeze({occurrenceId: event.occurrenceId, noteId: event.occurrenceId, partId: event.sourceId, midi, nominalStartSeconds: 0, nominalEndSeconds: 0}));
    }
    if (!notes.length && !this.#notes.length) return;
    this.#notes = Object.freeze(notes);
    const revision = this.#revision += 1;
    const snapshot = this.snapshot();
    for (const listener of [...this.#listeners]) {
      // A listener that changed what is held has told the others already.
      if (revision !== this.#revision) break;
      if (!this.#listeners.has(listener)) continue;
      try { listener(snapshot); } catch (error) { queueMicrotask(() => { throw error; }); }
    }
  }
}

/** Told when a cord reaches a box's note input or leaves it. The port is frozen, so its listener is kept beside it. */
const cabling = new WeakMap<NoteInputPort, () => void>();

/** A note input that says when its cords change, so its box knows whether notes are cabled to it (DEC-107). */
class CabledNoteInput extends NoteInputPort {
  override connect(output: NoteOutputPort): ConnectionLease {
    const lease = super.connect(output);
    cabling.get(this)?.();
    return lease;
  }
}

/** One desk input offered to the Element: admit `port` as the channel of `module`. */
export interface SurfaceChannel {
  readonly module: ModuleHandle;
  readonly port: AudioOutputPort;
}

/** One playlist entry the box loaded: an asset role, the file's name and its clip. */
export interface SurfaceEntry {
  readonly id: string;
  readonly label: string;
  readonly clip: AudioClip;
}

/** One recording or score an arrangement's box loaded (DEC-145): its asset role, the file's name, and what it is. */
export type SurfaceMedia =
  | {readonly id: string; readonly label: string; readonly clip: AudioClip; readonly score?: undefined}
  | {readonly id: string; readonly label: string; readonly score: Score; readonly clip?: undefined};

/** What one component's Element borrows, by module ID: one value per binding. */
export class SurfaceSlot {
  /** The analyser an audio input hands the Element's `analyser`. */
  readonly analyser = new Provided<AnalyserNode>();
  /** The module a source input hands the Element's `inputModule`, through its `source` cord. */
  readonly source = new Provided<ModuleHandle>();
  /** The note output of the newest module; the Element's `module` plays into it. */
  readonly notes = new Provided<(event: NoteEvent) => void>();
  /** Sends what the Element measures out of the box's outlet of that kind (DEC-144). */
  readonly measure = new Provided<(kind: MeasureKind, value: Message) => void>();
  /** The module context lent to a player or desk: the graph's Session, with this box's output as its destination. */
  readonly context = new Provided<ModuleContext>();
  /** A desk's inputs, which the Element admits as channels. */
  readonly channels = new Provided<readonly SurfaceChannel[]>();
  /**
   * A module whose `notes` output repeats the notes cabled to this box, and
   * whose `source` port publishes the notes held as a playback source
   * (DEC-107); the Element's `inputModule` listens to one or follows the other.
   */
  readonly noteSource = new Provided<ModuleHandle>();
  /** Provided while a note cord reaches this box: a box that also takes a source follows its notes only then. */
  readonly notesCabled = new Provided<true>();
  /** The asset the box loaded for the Element: a Score, an AudioClip, or a playlist's entries. */
  readonly asset = new Provided<Score | AudioClip | readonly SurfaceEntry[] | readonly SurfaceMedia[]>();
  /** The Element's own module, provided by the host; a source cord from this box carries it. */
  readonly element = new Provided<ModuleHandle>();
  /** An insert's ends: the graph's AudioContext, the node the box's input feeds and the node its output plays from. */
  readonly insert = new Provided<{readonly context: BaseAudioContext; readonly input: AudioNode; readonly output: AudioNode}>();
  /** The bus of each audio output a source sends into (DEC-108), by the port of the Element's module it takes. */
  readonly sends = new Provided<ReadonlyMap<string, AudioNode>>();
  /** The Element itself, provided by the host, for a companion that links to its player. */
  readonly elementOwner = new Provided<object>();
  /** The Element of the box a `source` cord comes from, for a `player` binding. */
  readonly sourceOwner = new Provided<object>();
  /** The published parameters of the newest module of this box (DEC-100): the host's binding writes each value to the Element. */
  readonly params = new Provided<ParamSurface>();
  /** True when a source cord from this box carries the Element's module rather than the box's. */
  forwardsElement = false;
  /** The Score this box plays, when it plays one: what its document starts from. */
  readonly score = new Provided<Score>();
  /** The document this box's score became once a view asked to edit it (DEC-086): the box plays it. */
  readonly document = new Provided<ScoreEditor>();
  /**
   * For a box with a source input: lends the document of the box its cord
   * comes from, making it on the first call. A view calls it when it edits;
   * it returns nothing while that box has no score.
   */
  readonly lender = new Provided<() => ScoreEditor | undefined>();
}

/** The boxes whose saved sequence could not be read so far. */
const unread = new WeakSet<SurfaceSlot>();
/** A box whose saved sequence cannot be read or played stays unresolved with its config, so nothing is lost, as one with such a score does. */
function assertSequence(id: string, saved: unknown): void {
  if (saved === undefined || saved === null) return;
  try { if (parseSequence(saved).unit !== 'seconds') throw new TypeError('An arrangement\'s sequence is in seconds.'); } catch (error) {
    throw new ProjectModuleUnavailableError(`The saved sequence of ${id} cannot be read: ${error instanceof Error ? error.message : String(error)}`, {cause: error});
  }
}

/** A box's document and what the box saves of it. */
interface Kept {
  readonly editor: ScoreEditor;
  /** The content the document began with. */
  readonly initial: string;
  /** The saved score the document began as; none when it began as the box's asset. */
  readonly restored?: ProjectJson;
  /** The content last heard of. */
  seen: string;
  /** The content last encoded and its saved form, which is none when it cannot be saved. */
  saved?: {readonly contentId: string; readonly value: ProjectJsonObject | undefined};
  encoding: boolean;
  release: () => void;
}

/**
 * What a box that plays a score holds: `original` its asset as loaded,
 * `edited` a score that is saved with the box, `unsaved` an edited score
 * that cannot be saved (too large for a project, or no compression here).
 */
export type ComponentDocumentState = 'original' | 'edited' | 'unsaved';

type BoxAsset = Score | AudioClip | readonly SurfaceEntry[] | readonly SurfaceMedia[];
/** The assets a box names, as text. */
const referencesOf = ({record, asset}: ProjectFactoryRequest): string => JSON.stringify(Object.keys(record.assets ?? {}).sort().map(role => [role, asset(role)]));

/** The Elements that stand for a graph’s component boxes: one per box, made once and kept while the graph is rebuilt, with the score each holds. */
export class ComponentSurfaces {
  readonly #slots = new Map<string, SurfaceSlot>();
  readonly #byModule = new WeakMap<ModuleHandle, SurfaceSlot>();
  readonly #documents = new Map<string, Kept>();
  readonly #members = new Map<string, Member[]>();
  readonly #pending = new Set<Promise<void>>();
  readonly #listeners = new Set<() => void>();

  /**
   * The document of the box `id`: the editor that owns the score it plays
   * (DEC-086). Made from the box's score the first time it is asked for and
   * kept while the box is in the graph, whatever is rebuilt; undefined while
   * the box has no score. `peek` only looks.
   */
  document(id: string, peek = false): ScoreEditor | undefined {
    const known = this.#documents.get(id);
    if (known || peek) return known?.editor;
    const score = this.slot(id).score.current;
    if (!score) return undefined;
    return this.#keep(id, createScoreEditor(score)).editor;
  }

  /**
   * What the box `id` holds of the score it plays (DEC-087); undefined when
   * it plays none.
   */
  documentState(id: string): ComponentDocumentState | undefined {
    const kept = this.#documents.get(id);
    if (!kept) return this.#slots.get(id)?.score.current ? 'original' : undefined;
    const contentId = kept.editor.getSnapshot().contentId;
    if (contentId === kept.initial) return kept.restored === undefined ? 'original' : 'edited';
    // An encoding still under way is taken as one that will be saved.
    return kept.saved?.contentId === contentId && kept.saved?.value === undefined ? 'unsaved' : 'edited';
  }

  /**
   * `config` as the box `id` is saved (DEC-087): with its edited score under
   * `document`, and without one once the document is the asset again. A box
   * nobody edited keeps the config it has. The newest edit is encoded off
   * the call, so it is in the config once `settled` resolves; subscribers
   * are told when it is.
   */
  withDocument(id: string, config: ProjectJsonObject): ProjectJsonObject {
    const kept = this.#documents.get(id);
    if (!kept) return config;
    const {document: _previous, ...rest} = config;
    const value = kept.editor.getSnapshot().contentId === kept.initial ? kept.restored : kept.saved?.value ?? kept.restored;
    return value === undefined ? rest : {...rest, document: value};
  }

  /**
   * Start the box `id` from the score its `config` saved (DEC-087). A
   * document already edited here stays: it is newer than any config. For a
   * module an edit made, the last that entered, the box starts from it when
   * the module that one replaces has left. Rejects with
   * `ProjectModuleUnavailableError` when the saved score cannot be read, so
   * the box stays unresolved with its config, and nothing is lost.
   */
  async revive(id: string, config: ProjectJsonObject, signal?: AbortSignal): Promise<void> {
    const saved = config.document;
    if (saved === undefined || this.#edited(id)) return;
    const members = this.#members.get(id) ?? [], own = members[members.length - 1], behind = own && this.#before(id, own);
    let editor: ScoreEditor;
    try { editor = createScoreEditor(await decodeScore(saved)); } catch (error) {
      throw new ProjectModuleUnavailableError(`The saved score of ${id} cannot be read: ${error instanceof Error ? error.message : String(error)}`, {cause: error});
    }
    signal?.throwIfAborted();
    const start = () => {
      if (this.#edited(id)) return;
      // An untouched document made from the asset gives way; its views borrow the restored one.
      const untouched = this.#documents.get(id);
      this.#keep(id, editor, saved);
      untouched?.release();
      this.#notify();
    };
    if (behind) behind.left.push(() => { if (members.includes(own)) start(); });
    else start();
  }

  /**
   * Give the box `id` its asset back (DEC-087): its edited document is let
   * go and a new one, made from the score the box loaded, takes its place, so
   * the box plays the asset at once and the views that edit borrow it. The
   * box then saves no score. Nothing happens while the box has no document.
   */
  revert(id: string): void {
    const kept = this.#documents.get(id);
    if (!kept) return;
    const score = this.#slots.get(id)?.score.current;
    if (!score) { this.forget(id); return; }
    // The new document is provided before the old one is released: the box is never without one in between.
    this.#keep(id, createScoreEditor(score));
    kept.release();
    this.#notify();
  }

  /**
   * Let go of the document of the box `id`, or of every box, and make none.
   * A host calls it before it shows another project, whose boxes may have
   * the same IDs; `revert` is the one for a box that stays.
   */
  forget(id?: string): void {
    const ids = id === undefined ? [...this.#documents.keys()] : this.#documents.has(id) ? [id] : [];
    for (const key of ids) {
      const kept = this.#documents.get(key)!;
      this.#documents.delete(key);
      kept.release();
    }
    if (ids.length) this.#notify();
  }

  /**
   * Count a module of the box `id` as in a graph; call the result when it is
   * disposed. A rebuild makes the new module before it disposes the old one,
   * so the document goes only when the box itself does, and a new box that
   * is given the same ID does not inherit it. `request` is what the module is
   * made of. One made beside another of the same Session is there by an
   * edit, to take that one's place; and with other assets a document nobody
   * edited begins again from the score they give.
   */
  enter(id: string, request?: ProjectFactoryRequest): () => void { return this.#join(id, request).leave; }
  #join(id: string, request?: ProjectFactoryRequest): {readonly member: Member; readonly leave: () => void} {
    const member: Member = {session: request?.context.session, contextId: request?.record.contextId, references: request ? referencesOf(request) : '', ends: new Map(), left: []}, members = this.#members.get(id) ?? [];
    this.#members.set(id, members);
    members.push(member);
    return {member, leave: () => {
      const index = members.indexOf(member);
      if (index < 0) return;
      members.splice(index, 1);
      for (const follow of member.left.splice(0)) follow();
      const next = members[members.length - 1];
      if (!next) {
        this.#members.delete(id);
        this.forget(id);
      } else if (next.references !== member.references && !this.#edited(id)) this.revert(id);
    }};
  }
  /** The module of the box that `member` is to take the place of; none when a graph is opened, which has a Session of its own. */
  #before(id: string, member: Pick<ModuleContext, 'session'>): Member | undefined {
    const first = this.#members.get(id)?.find(other => other === member || (other.session !== undefined && other.session === member.session));
    return first === member ? undefined : first;
  }

  /** Told when what a box saves of its score changed: an edit, its encoding, a revert. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  /** Resolves once every edit made so far is encoded, so `withDocument` holds it. */
  async settled(): Promise<void> {
    while (this.#pending.size) await Promise.all([...this.#pending]);
  }

  #edited(id: string): boolean {
    const kept = this.#documents.get(id);
    return !!kept && (kept.restored !== undefined || kept.editor.getSnapshot().contentId !== kept.initial);
  }

  #keep(id: string, editor: ScoreEditor, restored?: ProjectJson): Kept {
    const initial = editor.getSnapshot().contentId;
    const kept: Kept = {editor, initial, ...(restored !== undefined ? {restored} : {}), seen: initial, encoding: false, release: () => {}};
    this.#documents.set(id, kept);
    const unsubscribe = editor.subscribe(() => this.#encode(id, kept));
    // Provided for as long as the document is kept: the box plays it.
    const unprovide = this.slot(id).document.provide(editor);
    kept.release = () => { unsubscribe(); unprovide(); };
    return kept;
  }

  /** Encode the document's content when it changed; one at a time, the newest last. */
  #encode(id: string, kept: Kept): void {
    if (this.#documents.get(id) !== kept) return;
    const {contentId, content, status} = kept.editor.getSnapshot();
    if (status === 'disposed') return;
    if (contentId !== kept.seen) { kept.seen = contentId; this.#notify(); }
    if (contentId === kept.initial || kept.encoding || kept.saved?.contentId === contentId) return;
    kept.encoding = true;
    const work: Promise<void> = encodeScore(content).catch(() => undefined).then(value => {
      kept.encoding = false;
      this.#pending.delete(work);
      kept.saved = {contentId, value};
      if (this.#documents.get(id) !== kept) return;
      this.#notify();
      this.#encode(id, kept);
    });
    this.#pending.add(work);
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) {
      try { listener(); } catch (error) { queueMicrotask(() => { throw error; }); }
    }
  }

  slot(id: string): SurfaceSlot {
    let slot = this.#slots.get(id);
    if (!slot) {
      const made = slot = new SurfaceSlot();
      this.#slots.set(id, made);
      // Which box an Element's module belongs to, so a cord that crossed component edges still finds that box (DEC-089).
      made.element.subscribe(() => { const module = made.element.current; if (module) this.#byModule.set(module, made); });
    }
    return slot;
  }

  /** The box whose Element's module is `module`'s origin, through any relays. */
  #boxOf(module: ModuleHandle | undefined): SurfaceSlot | undefined {
    const origin = sourceOrigin(module);
    return origin ? this.#byModule.get(origin) : undefined;
  }

  /**
   * One plugin per official component's manifest, and one more under each
   * identifier and version `0.4.0` saved it at, so a project restored without
   * `readComponentProject` keeps its boxes. `onError` hears, with the
   * box's ID, of what fails inside a box that stays: a setting it cannot
   * measure with, a message it cannot send. `createComponentPlugins` gives it
   * the one its modules have.
   */
  plugins({onError}: Pick<ModuleEnvironment, 'onError'> = {}): readonly ProjectPluginFactory[] {
    const fail: SurfaceFailure = (error, id) => {
      if (onError) { try { onError(error, id); } catch { /* Reporting never stops a box. */ } }
      else queueMicrotask(() => { throw error; });
    };
    return Object.freeze(OFFICIAL_COMPONENTS.flatMap(manifest => {
      const create = (request: ProjectFactoryRequest) => this.#create(manifest, request, fail);
      return [{id: manifest.plugin, version: COMPONENT_PLUGIN_VERSION, create}, ...formerPlugins(manifest).map(former => ({...former, create}))];
    }));
  }

  /**
   * The runtime connector for `source` cords: a source input follows the
   * upstream module. From a player's box it follows the player's own module,
   * which the host provides once the Element has one.
   */
  readonly connect: ProjectConnector = ({connection, from}) => {
    if (connection.kind !== 'source') return undefined;
    const reached = this.slot(connection.to.moduleId);
    const target = reached.source;
    const sourceId = connection.from.moduleId;
    const upstream = this.#slots.get(sourceId);
    // The cord also offers the source's document to a view that edits; offered again when the source's score
    // arrives and when its document is replaced or let go, so the view asks again. The new offer is made
    // before the old one is withdrawn: a view is never without one in between.
    const origin = this.slot(sourceId);
    let offered: (() => void) | undefined;
    const offer = () => { const previous = offered; offered = reached.lender.provide(() => this.document(sourceId)); previous?.(); };
    offer();
    const unoffers = [origin.score.subscribe(offer), origin.document.subscribe(offer)];
    const withdraw = () => { for (const unoffer of unoffers) unoffer(); offered?.(); offered = undefined; };
    if (!upstream?.forwardsElement) {
      const release = target.provide(from.module);
      const relay = from.module instanceof SourceRelay ? from.module : undefined;
      if (!relay) return createConnectionLease(() => { withdraw(); release(); });
      // Across component edges the cord carries a relay: its origin's box lends the Element a companion links to.
      let owned: (() => void) | undefined;
      const own = () => {
        owned?.();
        const element = this.#boxOf(relay)?.elementOwner.current;
        owned = element ? reached.sourceOwner.provide(element) : undefined;
      };
      own();
      const stop = relay.subscribe(own);
      return createConnectionLease(() => { withdraw(); stop(); owned?.(); owned = undefined; release(); });
    }
    // One provision of the Element's module and one of the Element, each replaced when it changes.
    const follow = <T>(source: Provided<T>, into: Provided<T>): (() => void) => {
      let provided: (() => void) | undefined;
      const apply = () => {
        provided?.();
        const value = source.current;
        provided = value !== undefined ? into.provide(value) : undefined;
      };
      apply();
      const unsubscribe = source.subscribe(apply);
      return () => { unsubscribe(); provided?.(); provided = undefined; };
    };
    const stops = [follow(upstream.element, target), follow(upstream.elementOwner, reached.sourceOwner)];
    return createConnectionLease(() => { withdraw(); for (const stop of stops) stop(); });
  };

  /** Synchronous unless the box has an asset to load; the asset loads first, so a failed load leaves nothing behind. */
  #create(manifest: ComponentManifest, request: ProjectFactoryRequest, fail: SurfaceFailure): ProjectModuleInstance | Promise<ProjectModuleInstance> {
    manifest = manifestFor(manifest, request.record.config);
    const wanted = manifest.asset;
    // An edit that leaves a box its assets leaves its Element what was loaded of them, so what plays plays on.
    const before = this.#before(request.record.id, request.context), kept = before?.references === referencesOf(request) ? before.asset : undefined;
    if (wanted?.kind === 'entries' || wanted?.kind === 'media') {
      // Every role with the prefix, in number order: `entry2` before `entry10`.
      const roles = Object.keys(request.record.assets ?? {}).filter(role => role.startsWith(wanted.role))
        .sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
      if (!roles.length) return this.#build(manifest, request, fail, undefined);
      if (Array.isArray(kept)) return this.#build(manifest, request, fail, kept);
      return Promise.all(roles.map(role => request.resolveAsset(role))).then(loaded => {
        request.signal.throwIfAborted();
        const entries = loaded.map((value, index) => {
          const role = roles[index]!;
          let label = (request.asset(role)?.uri ?? role).split(/[?#]/)[0]!.split('/').pop() || role;
          try { label = decodeURIComponent(label); } catch { /* Keep the raw name. */ }
          // An arrangement's media are recordings or scores; a playlist's entries are recordings.
          if (wanted.kind === 'media' && value instanceof Score) return Object.freeze({id: role, label, score: value});
          if (!(value instanceof AudioClip)) throw new TypeError(`The ${manifest.name} asset ${role} must resolve to an AudioClip${wanted.kind === 'media' ? ' or a Score' : ''}.`);
          return Object.freeze({id: role, label, clip: value});
        });
        return this.#build(manifest, request, fail, Object.freeze(entries) as readonly SurfaceEntry[] | readonly SurfaceMedia[]);
      });
    }
    if (!wanted || !request.asset(wanted.role)) return this.#build(manifest, request, fail, undefined);
    return Promise.resolve(kept ?? request.resolveAsset(wanted.role)).then(async asset => {
      request.signal.throwIfAborted();
      const loaded = wanted.kind === 'score' ? asset instanceof Score && asset : asset instanceof AudioClip && asset;
      if (!loaded) throw new TypeError(`The ${manifest.name} asset must resolve to ${wanted.kind === 'score' ? 'a Score' : 'an AudioClip'}.`);
      if (!(loaded instanceof Score)) return this.#build(manifest, request, fail, loaded);
      // A box that plays a score starts from the one saved with it (DEC-087).
      const joined = this.#join(request.record.id, request);
      try {
        await this.revive(request.record.id, request.record.config, request.signal);
        return this.#build(manifest, request, fail, loaded, joined);
      } catch (error) { joined.leave(); throw error; }
    });
  }

  /** The module of a box, or nothing of it: what was made before something fails is let go. */
  #build(manifest: ComponentManifest, request: ProjectFactoryRequest, fail: SurfaceFailure, asset: BoxAsset | undefined, joined = this.#join(request.record.id, request)): ProjectModuleInstance {
    const releases: (() => void)[] = [];
    try { return this.#assemble(manifest, request, fail, asset, joined, releases); } catch (error) {
      for (const release of releases.reverse()) release();
      joined.leave();
      throw error;
    }
  }
  #assemble(manifest: ComponentManifest, {record, context}: ProjectFactoryRequest, fail: SurfaceFailure, asset: BoxAsset | undefined, {member, leave}: {readonly member: Member; readonly leave: () => void}, releases: (() => void)[]): ProjectModuleInstance {
    const slot = this.slot(record.id), behind = this.#before(record.id, member);
    if (manifest.keeps === 'sequence') {
      try { assertSequence(record.id, record.config.sequence); } catch (error) { unread.add(slot); throw error; }
      // An Element made for a sequence that could not be read is empty and holds no edits: it starts from the one that can.
      const element = slot.elementOwner.current as {sequence?: unknown} | undefined;
      if (unread.delete(slot) && element) element.sequence = record.config.sequence;
    }
    member.asset = asset;
    /** One of the box's ends: the one the module before this has under `key`, unless the box moved to another context, or a new one. */
    const end = <T>(key: string, make: () => readonly [value: T, release: () => void]): T => {
      let held = behind?.contextId === member.contextId ? behind?.ends.get(key) : undefined;
      if (!held) { const [value, release] = make(); held = {value, release, holders: 0}; }
      const shared = held;
      shared.holders++;
      member.ends.set(key, shared);
      releases.push(() => { if (!--shared.holders) shared.release(); });
      return shared.value as T;
    };
    const node = <T extends AudioNode>(key: string, create: (audio: BaseAudioContext) => T): T => end(key, () => { const made = create(context.audio.prepare()); return [made, () => made.disconnect()]; });
    const lend = (destination?: AudioNode) => context.derive({id: `${record.id}:component`, ...(destination ? {destination: () => destination} : {}), admit: null, target: null});
    const ports: ProjectPortDescriptor[] = [];
    const inputs = new Map<string, AudioNode>();
    const outputs = new Map<string, AudioOutputPort>();
    const notePorts: NoteOutputPort[] = [];
    const noteInputs: NoteInputPort[] = [];
    const channels: SurfaceChannel[] = [];
    const routes: (() => ConnectionLease)[] = [];
    let insertEnds: {readonly context: BaseAudioContext; readonly input: GainNode; readonly output: GainNode} | undefined;
    const sends = new Map<string, AudioNode>();
    let carried: SourceRelay | undefined;
    const measures = new Map<MeasureKind, MessageOutputPort>();
    for (const port of manifest.ports) {
      if (port.bind === 'source') {
        // A source's audio reaches only its cords: the port has no default route, unlike a player's.
        const bus = node(`${port.id}:bus`, audio => audio.createGain());
        const output = new AudioOutputPort(bus, {id: port.id});
        outputs.set(port.id, output);
        sends.set(port.id, bus);
        releases.push(() => output.dispose());
        ports.push({id: port.id, kind: 'audio', direction: 'output'});
      } else if (port.bind === 'context') {
        const bus = node(`${port.id}:bus`, audio => audio.createGain());
        const output = new AudioOutputPort(bus, {id: port.id});
        outputs.set(port.id, output);
        routes.push(() => routeModuleOutput(context, module, output));
        // Released in reverse: the Element leaves the context before its bus closes.
        releases.push(() => output.dispose(), slot.context.provide(end(`${port.id}:context`, () => [lend(bus), () => {}]), behind));
        ports.push({id: port.id, kind: 'audio', direction: 'output'});
      } else if (port.bind === 'admit') {
        const input = node(`${port.id}:bus`, audio => audio.createGain());
        inputs.set(port.id, input);
        channels.push(end(`${port.id}:channel`, () => {
          const output = new AudioOutputPort(input, {id: port.id});
          return [Object.freeze({module: Object.freeze({id: port.channel}), port: output}), () => output.dispose()];
        }));
        ports.push({id: port.id, kind: 'audio', direction: 'input'});
      } else if (port.family === 'source' && port.direction === 'output') {
        slot.forwardsElement = true;
        // A cord from this box carries the Element's module, through a relay that follows it (DEC-089).
        if (!carried) {
          const relay = new SourceRelay(record.id);
          let followed: ConnectionLease | undefined;
          const follow = () => {
            const module = slot.element.current;
            const previous = followed;
            followed = module ? relay.follow(module) : undefined;
            previous?.release();
          };
          follow();
          const stop = slot.element.subscribe(follow);
          releases.push(() => { stop(); followed?.release(); relay.dispose(); });
          carried = relay;
        }
        ports.push({id: port.id, kind: 'source', direction: 'output'});
      } else if (port.bind === 'measure') {
        // What the component measures (DEC-144): sent from its analyser below, or by its Element through the slot.
        const out = new MessageOutputPort({id: port.id});
        measures.set(port.measure, out);
        releases.push(() => out.dispose());
        ports.push({id: port.id, kind: 'message', direction: 'output'});
      } else if (port.bind === 'analyser') {
        const analyser = node(`${port.id}:analyser of ${port.fftSize}`, audio => audio.createAnalyser());
        analyser.fftSize = port.fftSize;
        inputs.set(port.id, analyser);
        releases.push(slot.analyser.provide(analyser, behind));
        ports.push({id: port.id, kind: 'audio', direction: 'input'});
      } else if (port.family === 'note' && port.direction === 'input') {
        // The cords play into the box; the box repeats them on an output the Element listens to.
        const relay = new NoteOutputPort({id: 'notes'});
        // Whether a cord reaches the input, told to the slot when the first arrives and when the last leaves.
        let cabled: (() => void) | undefined;
        const recable = () => {
          if (input.producers.length > 0) cabled ??= slot.notesCabled.provide(true);
          else { cabled?.(); cabled = undefined; }
        };
        const input: NoteInputPort = new CabledNoteInput({accept: (event: NoteEvent) => {
          if (relay.disposed) return;
          if (event.gate !== 'on' && !relay.holds(event.occurrenceId)) return;
          relay.emit(event);
        }, disconnect: recable}, {id: port.id, multiplicity: 'sum'});
        cabling.set(input, recable);
        noteInputs.push(input);
        // What is held is also a playback source on the module's `source` port (DEC-107): a view or an analysis
        // follows it as it follows a player. The relay commits a gate before it notifies, so `held` is current.
        const held = new HeldNotes();
        const source = new SourcePublisher<ScorePlaybackSource>(SOURCE_SCHEMAS.score);
        source.ready(held);
        const unhold = relay.subscribe(() => held.hold(relay.held));
        const release = slot.noteSource.provide(Object.freeze({id: `${record.id}:notes`, ports: () => [relay, source]}), behind);
        // The Element lets go of the module first; what is still held is then let go with the relay.
        releases.push(() => { release(); input.dispose(); relay.dispose(); unhold(); held.hold([]); source.dispose(); cabled?.(); cabled = undefined; });
        ports.push({id: port.id, kind: 'note', direction: 'input'});
      } else if (port.bind === 'inputModule' || port.bind === 'moduleTarget' || port.bind === 'player') {
        ports.push({id: port.id, kind: 'source', direction: 'input'});
      } else if (port.bind === 'insert') {
        // Both ends are made once, by the first insert port; the Element's chain goes between them.
        insertEnds ??= end('insert', () => {
          const audio = context.audio.prepare(), input = audio.createGain(), output = audio.createGain();
          return [Object.freeze({context: audio, input, output}), () => { input.disconnect(); output.disconnect(); }];
        });
        if (port.direction === 'input') inputs.set(port.id, insertEnds.input);
        else {
          const output = new AudioOutputPort(insertEnds.output, {id: port.id});
          outputs.set(port.id, output);
          routes.push(() => routeModuleOutput(context, module, output));
          releases.push(() => output.dispose());
        }
        ports.push({id: port.id, kind: 'audio', direction: port.direction});
      } else {
        const notes = new NoteOutputPort({id: port.id});
        // A rebuild can drop the port while a key is held: the old port cancels it,
        // and the new one must not see a release it never started.
        const forward = (event: NoteEvent) => {
          if (notes.disposed) return;
          if (event.gate !== 'on' && !notes.holds(event.occurrenceId)) return;
          notes.emit(event);
        };
        const release = slot.notes.provide(forward, behind);
        notePorts.push(notes);
        releases.push(() => { release(); notes.dispose(); });
        ports.push({id: port.id, kind: 'note', direction: 'output'});
      }
    }
    // An audio analyzer measures its own analyser; another measure (a chord) is sent by its Element through the slot.
    if (measures.size) {
      const analyser = [...inputs.values()].find((node): node is AnalyserNode => typeof (node as AnalyserNode).getFloatTimeDomainData === 'function');
      const audio = new Map([...measures].filter(([kind]) => kind !== 'chord').map(([kind, out]) => [kind, (value: Message) => out.send(value)] as const));
      if (analyser && audio.size) releases.push(startMeasuring(analyser, audio, {id: record.id, config: record.config, onError: error => fail(error, record.id)}));
      releases.push(slot.measure.provide((kind, value) => measures.get(kind)?.send(value), behind));
    }
    // Published parameters (DEC-100): made with the module, before any Element, so saved values and cords find them.
    const handles = (manifest.params ?? []).map(parameter => new ParamHandle(componentParameterDescriptor(parameter),
      {baseValue: publishedParameterStart(manifest, parameter, record.config)}));
    const params = handles.length ? new ParamSurface(handles) : undefined;
    if (params) releases.push(() => { for (const handle of handles) handle.dispose(); }, slot.params.provide(params, behind));
    const module: ModuleHandle = {id: record.id,
      ...(params ? {params} : {}),
      ...(notePorts.length || noteInputs.length || measures.size ? {ports: () => [...notePorts, ...noteInputs, ...measures.values()]} : {}),
      ...(outputs.size ? {getPort: (name: string) => outputs.get(name)} : {})};
    if (notePorts.length || noteInputs.length) {
      const registration = context.registry.register(module);
      // The last to go: the Element has left the box's ports by then.
      releases.unshift(() => registration.release());
    }
    // The box's output plays to the graph like any module's until a cord replaces it.
    const leases = routes.map(route => route());
    if (insertEnds) releases.push(slot.insert.provide(insertEnds, behind));
    // No output needs the context, but the Element works in the graph's AudioContext.
    if (manifest.scope && !manifest.ports.some(port => port.bind === 'context')) releases.push(slot.context.provide(end('context', () => [lend(), () => {}]), behind));
    // The same ports in the same order are the same list.
    if (channels.length) releases.push(slot.channels.provide(end(`channels ${channels.map(({port}) => port.id).join()}`, () => [Object.freeze(channels), () => {}]), behind));
    if (sends.size) releases.push(slot.sends.provide(end(`sends ${[...sends.keys()].join()}`, () => [sends, () => {}]), behind));
    if (asset !== undefined) releases.push(slot.asset.provide(asset, behind));
    // A player's score is what a view cabled to it may edit.
    if (asset instanceof Score) releases.push(slot.score.provide(asset, behind));
    // An arrangement's sequence (DEC-145) is what its box saves: a host hears of each edit, and the box's config holds the newest.
    if (manifest.keeps === 'sequence') {
      let unwatch: (() => void) | undefined;
      const watch = () => {
        unwatch?.();
        const held = slot.element.current as {subscribe?: (listener: () => void) => () => void} | undefined;
        unwatch = typeof held?.subscribe === 'function' ? held.subscribe(() => this.#notify()) : undefined;
      };
      watch();
      const stop = slot.element.subscribe(watch);
      releases.push(() => { stop(); unwatch?.(); unwatch = undefined; });
    }
    const kept = manifest.keeps === 'sequence' ? (): ProjectJsonObject => {
      const sequence = (slot.element.current as {sequence?: unknown} | undefined)?.sequence;
      return sequence === undefined ? record.config : {...record.config, sequence: sequence as ProjectJson};
    } : undefined;
    const carries = carried;
    return {
      module,
      ports,
      ...(inputs.size ? {getInput: (name: string) => inputs.get(name)} : {}),
      ...(carries ? {sourceOutput: () => carries} : {}),
      ...(asset instanceof Score ? {exportConfig: () => this.withDocument(record.id, kept ? kept() : record.config)} : kept ? {exportConfig: kept} : {}),
      dispose: () => {
        for (const lease of leases) lease.release();
        // A desk's channels and the lent context go first, so the Element lets go of them before they close.
        for (const release of releases.reverse()) release();
        leave();
      },
    };
  }
}
