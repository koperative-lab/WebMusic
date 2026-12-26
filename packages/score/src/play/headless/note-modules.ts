import {
  NoteInputPort,
  NoteOutputPort,
  assertModuleId,
  createConnectionLease,
  staysScheduled,
  type ConnectionLease,
  type ModuleContext,
  type ModuleHandle,
  type ModulePort,
  type NoteEvent,
} from '@webmusic/kernel/module';
import type {MidiInputLike} from './inputs';
import type {MidiOutputLike} from './sounds/contracts';
import {reportPlaybackOperationFailure} from './playback-events';
import {PortPresses, type ScoreRecorderSession} from './recorder';

const MIDI_AXIS = 'performance-seconds';
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;

/** Shared lifecycle for the note modules: fixed ports, idempotent disposal. */
abstract class NoteModule implements ModuleHandle {
  readonly id: string;
  #listeners = new Set<() => void>();
  protected disposed = false;

  constructor(id: string) {
    assertModuleId(id);
    this.id = id;
  }

  abstract ports(): readonly ModulePort[];
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }
  protected notify(): void {
    for (const listener of [...this.#listeners]) {
      try { listener(); } catch { /* Observers cannot undo committed note state. */ }
    }
  }
  protected finish(): void {
    this.notify();
    this.#listeners.clear();
  }
}

export interface MidiNoteSourceOptions {
  id?: string;
  /** Accept only this MIDI channel (0–15); default all channels. */
  channel?: number;
  /**
   * MPE (DEC-077): each channel carries one note, so a channel's pitch bend
   * just before a note-on detunes that note, by up to `bendRange` semitones
   * (48 by default, the MPE member-channel range). Bend during a note,
   * pressure and slide arrive as control events from `MidiControlSource`.
   */
  mpe?: {bendRange?: number};
}

/**
 * A Web MIDI input as a note source (DEC-068). Each note-on opens an
 * occurrence owned by this source; the matching note-off on the same channel
 * and pitch closes exactly that occurrence. Disposal cancels held notes and
 * restores the input's previous handler if it is still the installed one.
 */
export class MidiNoteSource extends NoteModule {
  readonly notes: NoteOutputPort;
  readonly #input: MidiInputLike;
  readonly #channel?: number;
  readonly #previous: MidiInputLike['onmidimessage'];
  readonly #handler: NonNullable<MidiInputLike['onmidimessage']>;
  readonly #held = new Map<string, string>();
  readonly #ports: readonly ModulePort[];
  readonly #bend = new Map<number, number>();
  #mpe?: {bendRange: number};
  #sequence = 0;

  constructor(input: MidiInputLike, options: MidiNoteSourceOptions = {}) {
    super(options.id ?? 'midi-in');
    if (options.channel !== undefined && (!Number.isInteger(options.channel) || options.channel < 0 || options.channel > 15)) {
      throw new RangeError('MIDI channel must be an integer within 0–15');
    }
    this.#input = input;
    this.#channel = options.channel;
    if (options.mpe) {
      const bendRange = options.mpe.bendRange ?? 48;
      if (!(bendRange > 0 && bendRange <= 96)) throw new RangeError('MPE bend range must be within 0–96 semitones');
      this.#mpe = {bendRange};
    }
    this.notes = new NoteOutputPort({id: 'notes'});
    this.#ports = Object.freeze([this.notes]);
    this.#previous = input.onmidimessage;
    this.#handler = (event) => this.#receive(event.data ?? [], (event as {timeStamp?: number}).timeStamp);
    input.onmidimessage = this.#handler;
  }

  ports(): readonly ModulePort[] { return this.#ports; }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.#input.onmidimessage === this.#handler) this.#input.onmidimessage = this.#previous;
    this.notes.dispose(now());
    this.#held.clear();
    this.finish();
  }

  #receive(data: Uint8Array | number[], timeStamp?: number): void {
    if (this.disposed || data.length < 3) return;
    const status = data[0] & 0xf0;
    const channel = data[0] & 0x0f;
    if (status === 0xe0 && this.#mpe) { this.#bend.set(channel, ((data[2] & 0x7f) << 7 | (data[1] & 0x7f)) - 8192); return; }
    if (status !== 0x90 && status !== 0x80) return;
    if (this.#channel !== undefined && channel !== this.#channel) return;
    const midi = data[1] & 0x7f;
    const velocity = data[2] & 0x7f;
    const key = `${channel}:${midi}`;
    const time = timeStamp !== undefined ? timeStamp / 1000 : now();
    const bend = this.#mpe ? (this.#bend.get(channel) ?? 0) / 8192 * this.#mpe.bendRange * 100 : 0;
    const base = {sourceId: this.id, pitch: bend ? {midi, cents: bend} : {midi}, axis: MIDI_AXIS, time, epoch: 0};
    if (status === 0x90 && velocity > 0) {
      // A repeated note-on without a release closes the earlier occurrence first.
      const open = this.#held.get(key);
      if (open) this.notes.emit({...base, occurrenceId: open, velocity: 0, gate: 'off'});
      const occurrenceId = `${this.id}-${++this.#sequence}`;
      this.#held.set(key, occurrenceId);
      this.notes.emit({...base, occurrenceId, velocity: velocity / 127, gate: 'on'});
      return;
    }
    const occurrenceId = this.#held.get(key);
    if (!occurrenceId) return;
    this.#held.delete(key);
    this.notes.emit({...base, occurrenceId, velocity: velocity / 127, gate: 'off'});
  }
}

export interface MidiNoteSinkOptions {
  id?: string;
  /** MIDI channel 0–15. Default 0. */
  channel?: number;
  /**
   * Borrowed. Its audio clock and its Session say when a note given ahead is
   * due: each gate is sent then, and what a command to the Session withdraws is
   * not sent, or ended. Without one every gate is sent as it comes.
   */
  context?: ModuleContext;
}

/** A note of a sink: struck once its `on` was sent. */
interface SinkNote {
  readonly midi: number;
  readonly producer?: NoteOutputPort;
  /** Given for a time of its own, not as a live gesture, and whether its source follows the Session. */
  readonly scheduled: boolean;
  readonly follows?: boolean;
  struck: boolean;
  /** Takes back a gate that is still to be sent. */
  on?: () => void;
  off?: () => void;
  /** Its end where that waits: when, and what sends it. */
  ends?: {readonly time: number; readonly send: () => void};
}

/** A timer for longer than this many milliseconds fires at once: it is set again. */
const LONGEST_TIMER = 2 ** 31 - 1;

/**
 * Send note events to a Web MIDI output (DEC-068's MIDI-out sink). Each
 * occurrence keeps its own pitch; a `cancel` sends a note-off immediately, or
 * nothing for a note that is not struck yet. With a `context` a gate that is
 * given ahead of its time, as a sequence and a score give them, is sent when
 * the audio clock comes to it, on a main-thread timer.
 */
export class MidiNoteSink extends NoteModule {
  readonly notes: NoteInputPort;
  readonly #output: MidiOutputLike;
  readonly #channel: number;
  readonly #context?: ModuleContext;
  readonly #producers = new WeakMap<NoteOutputPort, number>();
  #nextProducer = 1;
  /** Notes whose end was not sent. */
  readonly #held = new Map<string, SinkNote>();
  readonly #ports: readonly ModulePort[];
  readonly #unsubscribe?: () => void;

  constructor(output: MidiOutputLike, options: MidiNoteSinkOptions = {}) {
    super(options.id ?? 'midi-out');
    const channel = options.channel ?? 0;
    if (!Number.isInteger(channel) || channel < 0 || channel > 15) throw new RangeError('MIDI channel must be an integer within 0–15');
    this.#output = output;
    this.#channel = channel;
    this.#context = options.context;
    this.notes = new NoteInputPort({
      accept: (event, producer) => this.#accept(event, producer),
      // An `off` that came ahead is no longer the port's to take back.
      disconnect: producer => this.#endWhere(note => note.producer === producer),
    }, {id: 'notes'});
    this.#ports = Object.freeze([this.notes]);
    this.#unsubscribe = options.context?.session?.scheduling.subscribe(event => {
      if (event.type !== 'anchor') this.#endWhere(note => note.scheduled && !(event.type === 'invalidate' && staysScheduled(note, event.cause)));
    });
  }

  ports(): readonly ModulePort[] { return this.#ports; }

  dispose(): void {
    if (this.disposed) return;
    let failure: unknown;
    for (const cleanup of [() => this.#unsubscribe?.(), () => this.notes.dispose(), () => this.#endWhere(() => true)]) {
      try { cleanup(); } catch (error) { failure ??= error; }
    }
    this.disposed = true;
    this.finish();
    if (failure !== undefined) throw failure;
  }

  #accept(event: NoteEvent, producer?: NoteOutputPort): void {
    if (this.disposed) return;
    let from = producer ? this.#producers.get(producer) : 0;
    if (producer && from === undefined) this.#producers.set(producer, from = this.#nextProducer++);
    // Two producers may use the same labels.
    const key = JSON.stringify([from, event.sourceId, event.occurrenceId]), held = this.#held.get(key);
    if (event.gate === 'cancel') { if (held) this.#end(key, held); return; }
    const scheduled = event.axis !== 'performance-seconds', binding = this.#context?.session?.scheduling;
    if (event.gate === 'off') {
      if (!held || held.off) return;
      const send = () => this.#end(key, held, event.velocity);
      held.ends = {time: event.time, send};
      held.off = this.#at(event, send);
      return;
    }
    if (held || scheduled && binding && (event.epoch !== binding.epoch || binding.snapshot.phase !== 'ready')) return;
    if (event.axis === 'session-seconds' && binding?.clock.paused) return;
    const note: SinkNote = {midi: Math.max(0, Math.min(127, Math.round(event.pitch.midi))), producer, scheduled, follows: event.follows, struck: false};
    this.#held.set(key, note);
    note.on = this.#at(event, () => {
      note.on = undefined;
      // Two timers for one moment come in any order, and a key is let go before it is struck again.
      for (const other of [...this.#held.values()]) if (other.struck && other.midi === note.midi && other.ends && other.ends.time < event.time + 0.001) other.ends.send();
      note.struck = true;
      this.#output.send([0x90 | this.#channel, note.midi, Math.max(1, Math.min(127, Math.round(event.velocity * 127)))]);
    });
  }

  /** Send a gate when the audio clock comes to its time, or now. Returns what takes it back while it waits. */
  #at(event: NoteEvent, send: () => void): (() => void) | undefined {
    const audio = this.#context?.audio.peek(), clock = this.#context?.session?.clock;
    const time = event.axis === 'audio-context-seconds' ? event.time : event.axis === 'session-seconds' && clock && !clock.paused ? clock.timeAt(event.time) : undefined;
    if (!audio || time === undefined || time <= audio.currentTime) { send(); return undefined; }
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      // A clock that stands still is looked at now and then: the note waits with it.
      const left = (time - audio.currentTime) * 1000;
      timer = setTimeout(() => {
        if (audio.currentTime < time && audio.state !== 'closed') { wait(); return; }
        try { send(); } catch (error) { reportPlaybackOperationFailure('MidiNoteSink', 'send', error); }
      }, audio.state === 'running' ? Math.min(left, LONGEST_TIMER) : 50);
    };
    wait();
    return () => clearTimeout(timer);
  }

  /** The note is over: what waits of it is not sent, and one that was struck ends. */
  #end(key: string, note: SinkNote, velocity = 0): void {
    note.on?.(); note.off?.();
    this.#held.delete(key);
    if (note.struck) this.#output.send([0x80 | this.#channel, note.midi, Math.round(velocity * 127)]);
  }

  #endWhere(matches: (note: SinkNote) => boolean): void {
    let failure: unknown;
    for (const [key, note] of [...this.#held]) {
      if (matches(note)) try { this.#end(key, note); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  }
}

/**
 * Capture a note source into a recorder take. Each occurrence pairs its own
 * on and off, and a `cancel` takes back that one alone: a sequence withdraws a
 * note it had given ahead, and a source that goes cancels all it holds.
 * Releasing the lease stops capturing without finishing the take; what is held
 * then is not recorded.
 */
export function recordNoteOutput(recorder: ScoreRecorderSession, notes: NoteOutputPort): ConnectionLease {
  const presses = new PortPresses(recorder);
  let active = true;
  const stop = notes.subscribe((event) => { if (active) presses.accept(event, notes); });
  return createConnectionLease(() => { active = false; presses.release(notes); stop(); });
}
