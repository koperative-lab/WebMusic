// Sequencer (DEC-095, DEC-097): a sequence as a module. It holds a Kernel
// sequence, plays it on its context's Session through a SequencePlayer, sends
// `note` tracks to its `notes` port and `message` tracks to its `events`
// output, and lends its SequenceDocument to whatever edits it.
//
// Ownership: it owns its document, player, sinks and ports and releases them
// on dispose. The Session's musical time and the clock are borrowed.

import {createCapabilityKey, ModuleCapabilities, type CapabilityKey} from '../module/capability';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {
  atomsOf, bang, formatMessage, isNumberAtom, message, messageFromAtoms,
  type Atom, type Message, type MessageOutputPort,
} from '../module/message';
import {modulePlugin, type ModuleEnvironment} from '../module/module-plugin';
import {NoteOutputPort} from '../module/note-port';
import {ProjectModuleUnavailableError, type ProjectJson, type ProjectPluginFactory} from '../module/project-types';
import type {ModuleHandle} from '../module/registry';
import {TimedCommands} from '../message/timed-commands';
import {addTrack, insertEvents, setSequenceLength, type Sequence} from './data';
import {SequenceDocument} from './document';
import {SequencePlayer, createMessageSink, createNoteSink} from './player';

/** The capability under which a sequencer lends the document it plays. */
export const SEQUENCE_DOCUMENT: CapabilityKey<SequenceDocument> = /* @__PURE__ */ createCapabilityKey<SequenceDocument>('webmusic.sequence-document', {shared: true});

/** The sequence document of a sequencer module, to read, edit and subscribe to. */
export function sequenceDocumentOf(module: ModuleHandle | undefined): SequenceDocument | undefined {
  return module?.capabilities?.get(SEQUENCE_DOCUMENT);
}

/** Options of `Sequencer`: the sequence it holds, and whether it loops. */
export interface SequencerOptions extends GraphModuleOptions {
  /** The sequence to hold: a `Sequence`, or its saved JSON. Default: an empty one. */
  readonly sequence?: unknown;
  /** Start again from the beginning at the end. Default false. */
  readonly loop?: boolean;
  /** Follow the transport when activated. Default true. */
  readonly running?: boolean;
}

const number = (atom: Atom | undefined): number | undefined => isNumberAtom(atom) ? atom.value : undefined;
const word = (atom: Atom | undefined): string | undefined => atom?.type === 'symbol' ? atom.value : isNumberAtom(atom) ? String(atom.value) : undefined;

/** The track to add an event to, made with `kind` when the sequence has none of that ID. */
function ensureTrack(sequence: Sequence, id: string, kind: string): Sequence {
  const found = sequence.tracks.find(track => track.id === id);
  if (!found) return addTrack(sequence, {id, kind});
  if (found.kind !== kind) throw new Error(`Track ${id} holds ${found.kind} events, not ${kind}.`);
  return sequence;
}

/**
 * Plays the sequence it holds while the transport plays. Needs the musical
 * time of a Session, from its context or the `musicalTime` option.
 *
 * `control` input: `start`/1 and `stop`/0 turn following on and off; `loop
 * 0/1`; `note track time duration pitch [velocity 0–127]` and `event track
 * time message…` add an event, on the sequence's own axis; `length n` sets
 * where it ends (`length` alone lets it end with its last event); `clear`
 * empties every track. Outputs: `notes`; `events`, each `message` track's
 * events as `<track> message…`; `done`, a bang when a sequence that does not
 * loop ends.
 */
export class Sequencer extends GraphModule {
  /** The module type a project saves it as. */
  static readonly type = 'webmusic.sequencer';
  /** Its control inlet: `start`, `stop`, `loop`, `note`, `event`, `length` and `clear` messages. */
  readonly inputs = {control: this.input('control', 'start, stop, loop, note, event, length, clear', value => this.#receive(value))};
  /** The notes of the `note` tracks, on the audio clock. */
  readonly notes: NoteOutputPort;
  /** `events`: each event of a message track as `<track> message…` as it plays; `done`: a bang when a sequence that does not loop ends. */
  readonly outputs: {readonly events: MessageOutputPort; readonly done: MessageOutputPort};
  /** The sequence it plays, to read, edit and subscribe to. */
  readonly document: SequenceDocument;
  readonly #player: SequencePlayer;
  readonly #noteSink: ReturnType<typeof createNoteSink>;
  readonly #unsubscribe: () => void;
  readonly #capabilities: ModuleCapabilities;
  /** The switches of its loop that came by message, until their time and no sooner: the repetition that plays then is the last. */
  readonly #loops = new TimedCommands(this.clock, 0);
  #running: boolean;

  constructor(options: SequencerOptions = {}) {
    super(Sequencer.type, options);
    const musical = this.musicalTime;
    if (!musical) throw new TypeError('A sequencer needs the musical time of a Session; this graph has none.');
    this.document = new SequenceDocument(options.sequence === undefined ? undefined : options.sequence as never);
    this.#running = typeof options.running === 'boolean' ? options.running : true;
    this.notes = new NoteOutputPort({id: 'notes', onListenerError: error => this.fail(error)});
    this.addPort(this.notes, {id: 'notes', label: 'notes', kind: 'note', direction: 'output'});
    this.outputs = {events: this.output('events', 'track message…'), done: this.output('done', 'bang at the end')};
    this.#capabilities = new ModuleCapabilities().with(SEQUENCE_DOCUMENT, this.document);
    const clock = this.clock;
    this.#noteSink = createNoteSink({port: this.notes, clock, sourceId: this.id, epoch: () => this.context?.session?.scheduling.epoch ?? 0});
    this.#player = new SequencePlayer({
      read: () => this.document.snapshot.sequence,
      time: musical,
      clock,
      sinks: {
        note: this.#noteSink,
        message: createMessageSink((track, value) => this.outputs.events.send(message(track.id, atomsOf(value), value.time))),
      },
      loop: options.loop === true,
      onEnd: time => this.outputs.done.send(bang(time)),
      onError: error => this.fail(error),
    });
    this.#unsubscribe = this.document.subscribe(() => { if (!this.disposed) this.#player.refresh(); });
  }

  override get capabilities(): ModuleCapabilities { return this.#capabilities; }
  /** Whether it follows the transport. */
  get running(): boolean { return this.#running; }
  /** Whether it plays the sequence again when it reaches its length. Switched off while a repetition plays, that one is the last. */
  get loop(): boolean { return this.#player.loop; }
  set loop(value: boolean) { this.#player.loop = value; }
  /** Follow the transport from clock time `time` on, now by default. Activates the module if it is not yet active. */
  start(time?: number): void { this.#running = true; if (!this.active) this.activate(); else this.#follow(time); }
  /** Stop playing and release the notes that sound, at clock time `time`, now by default. */
  stop(time?: number): void { this.#running = false; this.#follow(time); }

  exportOptions(): ModuleOptionsJson {
    return {sequence: this.document.snapshot.sequence as unknown as ProjectJson, running: this.#running, loop: this.#player.loop};
  }
  protected override onActivate(): void { this.#follow(); }
  protected override onDispose(): void {
    this.#unsubscribe();
    this.#loops.clear();
    this.#player.dispose();
    this.#noteSink.dispose();
    this.notes.dispose();
    this.document.dispose();
  }

  #follow(time?: number): void { if (this.#running && this.active && !this.disposed) this.#player.start(time); else this.#player.stop(time); }

  #receive(value: Message): void {
    const atoms = value.atoms;
    const document = this.document;
    switch (value.selector) {
      // At the message's own time, which lies a little ahead.
      case 'start': this.#running = true; this.#follow(value.time); return;
      case 'stop': this.#running = false; this.#follow(value.time); return;
      case 'int': case 'float': this.#running = number(atoms[0]) !== 0; this.#follow(value.time); return;
      // Switched off, the repetition that plays at that time is the last, and not the one before it.
      case 'loop': { const on = number(atoms[0]) !== 0; this.#loops.run({start: on, run: () => { this.#player.loop = on; }}, value.time); return; }
      case 'clear':
        document.commit(current => ({...current, tracks: current.tracks.map(track => ({...track, events: []}))}));
        return;
      case 'length': document.commit(current => setSequenceLength(current, number(atoms[0]))); return;
      case 'note': {
        const track = word(atoms[0]), time = number(atoms[1]), duration = number(atoms[2]), pitch = number(atoms[3]);
        if (track === undefined || time === undefined || duration === undefined || pitch === undefined) throw new Error('sequencer: note needs track time duration pitch [velocity].');
        const velocity = number(atoms[4]);
        document.commit(current => insertEvents(ensureTrack(current, track, 'note'), track, [{
          time, duration, value: velocity === undefined ? {pitch} : {pitch, velocity: Math.min(1, Math.max(0, velocity / 127))},
        }]));
        return;
      }
      case 'event': {
        const track = word(atoms[0]), time = number(atoms[1]);
        if (track === undefined || time === undefined || atoms.length < 3) throw new Error('sequencer: event needs track time message….');
        const text = formatMessage(messageFromAtoms(atoms.slice(2)));
        document.commit(current => insertEvents(ensureTrack(current, track, 'message'), track, [{time, value: text}]));
        return;
      }
      default: throw new Error(`A sequencer does not understand ${value.selector}.`);
    }
  }
}

/** The project plugin that restores a {@link Sequencer} from a record's options. */
export function sequencerPlugin(environment: ModuleEnvironment = {}): ProjectPluginFactory {
  return modulePlugin<SequencerOptions>(Sequencer.type, options => {
    // A sequence that does not read leaves the module unresolved with the reason.
    try { return new Sequencer(options); }
    catch (error) { throw new ProjectModuleUnavailableError(error instanceof Error ? error.message : String(error), {cause: error}); }
  }, environment);
}
