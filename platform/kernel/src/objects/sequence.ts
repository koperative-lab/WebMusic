// `seq` (DEC-095): a sequence in a graph. It holds a Kernel sequence in its
// config, plays it on the graph's Session through a SequencePlayer, sends
// `note` tracks to its `notes` port and `message` tracks to its left outlet,
// and lends its SequenceDocument to whatever edits it.
//
// Ownership: the object owns its document, player, sinks and ports and
// releases them on dispose. The Session's musical time and the message clock
// are borrowed.

import {createCapabilityKey, ModuleCapabilities, type CapabilityKey} from '../module/capability';
import {
  MessageInputPort, MessageOutputPort, atomsOf, bang, formatMessage, isNumberAtom, message, messageClockFor, messageFromAtoms,
  type Atom, type Message, type MessageClock,
} from '../module/message';
import {MUSICAL_TIME} from '../module/musical-time';
import {NoteOutputPort} from '../module/note-port';
import {ProjectModuleUnavailableError} from '../module/project-types';
import type {ProjectFactoryRequest, ProjectJson, ProjectModuleInstance, ProjectPluginFactory} from '../module/project-types';
import type {ModuleHandle} from '../module/registry';
import {addTrack, insertEvents, setSequenceLength, type Sequence} from '../sequence/data';
import {SequenceDocument} from '../sequence/document';
import {SequencePlayer, createMessageSink, createNoteSink} from '../sequence/player';
import {OBJECT_PLUGIN_PREFIX, OBJECT_PLUGIN_VERSION, parseArgs, type ObjectEnvironment} from './core';

/** The capability under which a `seq` module lends the document it plays. */
export const SEQUENCE_DOCUMENT: CapabilityKey<SequenceDocument> = createCapabilityKey<SequenceDocument>('webmusic.sequence-document');

/** The sequence document of a `seq` module, to read, edit and subscribe to. */
export function sequenceDocumentOf(module: ModuleHandle | undefined): SequenceDocument | undefined {
  return module?.capabilities?.get(SEQUENCE_DOCUMENT);
}

export const SEQ_PLUGIN = `${OBJECT_PLUGIN_PREFIX}seq`;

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
 * `seq [loop]`: plays the sequence in its config while the transport plays.
 *
 * Left inlet: `start`/1 and `stop`/0 turn following on and off; `loop 0/1`;
 * `note track time duration pitch [velocity 0–127]` and `event track time
 * message…` add an event, on the sequence's own axis; `length n` sets where
 * it ends (`length` alone lets it end with its last event); `clear` empties
 * every track. Outlets: `notes`; each `message` track's events as
 * `<track> message…`; a bang when a sequence that does not loop ends.
 */
export function seqPlugin(environment: ObjectEnvironment = {}): ProjectPluginFactory {
  return Object.freeze({
    id: SEQ_PLUGIN,
    version: OBJECT_PLUGIN_VERSION,
    create({record, context}: ProjectFactoryRequest): ProjectModuleInstance {
      const musical = context.capabilities.get(MUSICAL_TIME);
      if (!musical) throw new ProjectModuleUnavailableError('seq needs the musical time of a Session; this graph has none.');
      let document: SequenceDocument;
      let args: readonly Atom[];
      try {
        args = parseArgs(record.config);
        document = new SequenceDocument(record.config.sequence === undefined ? undefined : record.config.sequence);
      } catch (error) {
        throw new ProjectModuleUnavailableError(error instanceof Error ? error.message : String(error), {cause: error});
      }
      const saved = (record.config.state ?? {}) as {running?: unknown; loop?: unknown};
      let running = typeof saved.running === 'boolean' ? saved.running : true;
      let active = false;
      let disposed = false;
      const fail = (error: unknown) => {
        if (environment.onError) { try { environment.onError(error, record.id); } catch { /* Reporting never stops a patch. */ } }
        else queueMicrotask(() => { throw error; });
      };
      let shared: MessageClock | undefined;
      // The audio context is made on first use, so a graph that is only opened makes none.
      const clock: MessageClock = {
        now: () => (shared ??= (environment.clock ?? messageClockFor)(context.audio.prepare())).now(),
        schedule: (time, callback) => (shared ??= (environment.clock ?? messageClockFor)(context.audio.prepare())).schedule(time, callback),
      };
      const notes = new NoteOutputPort({id: 'notes', onListenerError: fail});
      const events = new MessageOutputPort({id: 'out0', onListenerError: fail});
      const done = new MessageOutputPort({id: 'out1', onListenerError: fail});
      const noteSink = createNoteSink({port: notes, clock, sourceId: record.id, epoch: () => context.session?.scheduling.epoch ?? 0});
      const player = new SequencePlayer({
        read: () => document.snapshot.sequence,
        time: musical,
        clock,
        sinks: {
          note: noteSink,
          message: createMessageSink((track, value) => events.send(message(track.id, atomsOf(value), value.time))),
        },
        loop: typeof saved.loop === 'boolean' ? saved.loop : word(args[0]) === 'loop',
        onEnd: time => done.send(bang(time)),
        onError: fail,
      });
      const follow = () => { if (running && active && !disposed) player.start(); else player.stop(); };
      const unsubscribe = document.subscribe(() => { if (!disposed) player.refresh(); });

      const receive = (value: Message) => {
        const atoms = value.atoms;
        switch (value.selector) {
          case 'start': running = true; follow(); return;
          case 'stop': running = false; follow(); return;
          case 'int': case 'float': running = number(atoms[0]) !== 0; follow(); return;
          case 'loop': player.loop = number(atoms[0]) !== 0; return;
          case 'clear':
            document.commit(current => ({...current, tracks: current.tracks.map(track => ({...track, events: []}))}));
            return;
          case 'length': document.commit(current => setSequenceLength(current, number(atoms[0]))); return;
          case 'note': {
            const track = word(atoms[0]), time = number(atoms[1]), duration = number(atoms[2]), pitch = number(atoms[3]);
            if (track === undefined || time === undefined || duration === undefined || pitch === undefined) throw new Error('seq: note needs track time duration pitch [velocity].');
            const velocity = number(atoms[4]);
            document.commit(current => insertEvents(ensureTrack(current, track, 'note'), track, [{
              time, duration, value: velocity === undefined ? {pitch} : {pitch, velocity: Math.min(1, Math.max(0, velocity / 127))},
            }]));
            return;
          }
          case 'event': {
            const track = word(atoms[0]), time = number(atoms[1]);
            if (track === undefined || time === undefined || atoms.length < 3) throw new Error('seq: event needs track time message….');
            const text = formatMessage(messageFromAtoms(atoms.slice(2)));
            document.commit(current => insertEvents(ensureTrack(current, track, 'message'), track, [{time, value: text}]));
            return;
          }
          default: throw new Error(`seq does not understand ${value.selector}.`);
        }
      };
      const inlet = new MessageInputPort(value => {
        if (disposed) return;
        try { receive(value); } catch (error) { fail(error); }
      }, {id: 'in0'});

      const ports = [inlet, notes, events, done];
      const module: ModuleHandle = {
        id: record.id,
        ports: () => ports,
        capabilities: new ModuleCapabilities().with(SEQUENCE_DOCUMENT, document),
      };
      const registration = context.registry.register(module);
      return {
        module,
        ports: [
          {id: 'in0', label: 'start, stop, loop, note, event, length, clear', kind: 'message', direction: 'input'},
          {id: 'notes', label: 'notes', kind: 'note', direction: 'output'},
          {id: 'out0', label: 'track message…', kind: 'message', direction: 'output'},
          {id: 'out1', label: 'bang at the end', kind: 'message', direction: 'output'},
        ],
        exportConfig: () => {
          const {state: _state, sequence: _sequence, ...rest} = record.config;
          return {...rest, sequence: document.snapshot.sequence as unknown as ProjectJson, state: {running, loop: player.loop}};
        },
        activate: () => { if (disposed || active) return; active = true; follow(); },
        dispose: () => {
          if (disposed) return;
          disposed = true;
          unsubscribe();
          player.dispose();
          noteSink.dispose();
          for (const port of [inlet, events, done]) port.dispose();
          notes.dispose();
          document.dispose();
          registration.release();
        },
      };
    },
  });
}
