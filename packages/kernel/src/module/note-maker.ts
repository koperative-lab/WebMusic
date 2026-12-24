// NoteMaker (DEC-077, DEC-097): numbers into timed notes on a note port. A
// pitch plays a note at the message's time and releases it a duration later.
//
// Ownership: it owns its note port, its pending note-offs and its subscription
// to the Session's musical time; the clock, the Session and that time are
// borrowed.

import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from './graph-module';
import {atomsOf, isNumberAtom, numberOf, type Atom, type Message} from './message';
import type {MusicalTimeSource, TransportChange} from './musical-time';
import {NoteOutputPort, type NoteEvent} from './note-port';
import {CATCH_UP, SAME_PLACE, TRANSPORT_LATE_LIMIT, positionAt, tempoMapOf} from './transport-reader';
import {timeValueSeconds} from '../transport';

/** Options of `NoteMaker`: the next note's velocity, and how long a note sounds. */
export interface NoteMakerOptions extends GraphModuleOptions {
  /** Velocity of the next note, 0 to 127. Default 100. */
  readonly velocity?: number;
  /** How long a note sounds: milliseconds, or a time value such as `8n`. Default 250. */
  readonly duration?: number | string;
}

const text = (atom: Atom) => atom.type === 'symbol' ? atom.value : String(atom.value);

/** A note it plays: when it ends, where the Session is when it begins, unless that stands still, and what takes its release back while that is not given. */
interface Sounding { readonly on: NoteEvent; readonly end: number; readonly place: number | undefined; readonly cancel: () => void }

/** Plays a note for each pitch it receives. A list is pitch, velocity, duration; velocity 0 plays nothing. */
export class NoteMaker extends GraphModule {
  static readonly type = 'webmusic.note-maker';
  readonly inputs = {
    pitch: this.input('pitch', 'pitch, or pitch velocity duration', value => this.#play(value)),
    velocity: this.input('velocity', 'velocity', value => { const n = numberOf(value); if (n === undefined) return false; this.#velocity = n; }),
    duration: this.input('duration', 'duration (ms or a time value)', value => { const atom = atomsOf(value)[0]; if (!atom) return false; this.#duration = text(atom); }),
  };
  /** The notes it plays, on the audio clock. */
  readonly notes = new NoteOutputPort({id: 'notes'});
  #velocity: number;
  #duration: string;
  readonly #authored: ModuleOptionsJson;
  /** The notes that have not ended by now, and those that were to begin right where the Session paused. */
  #sounding: Sounding[] = [];
  #paused: Sounding[] = [];
  #release?: () => void;
  #count = 0;
  #timed = false;

  constructor(options: NoteMakerOptions = {}) {
    super(NoteMaker.type, options);
    this.#velocity = typeof options.velocity === 'number' && Number.isFinite(options.velocity) ? options.velocity : 100;
    this.#duration = options.duration === undefined ? '250' : String(options.duration);
    const duration = Number(this.#duration);
    this.#authored = {velocity: this.#velocity, duration: this.#duration.trim() !== '' && Number.isFinite(duration) ? duration : this.#duration};
    this.addPort(this.notes, {id: 'notes', label: 'notes', kind: 'note', direction: 'output'});
  }

  /** Velocity of the next note, 0 to 127. */
  get velocity(): number { return this.#velocity; }
  set velocity(value: number) { this.#velocity = value; }
  /** Duration of the next note: milliseconds as text, or a time value. */
  get duration(): string { return this.#duration; }
  set duration(value: number | string) { this.#duration = String(value); }

  /** Play `pitch` (MIDI 0 to 127) at `time` (now by default) with the current velocity and duration. */
  play(pitch: number, time?: number): void {
    if (this.disposed || this.#velocity <= 0 || pitch < 0 || pitch > 127) return;
    this.#timed = true;
    const now = this.clock.now(), start = time ?? now, musical = this.musicalTime;
    // The place the note plays at, which a message comes a little ahead of, has its own tempo.
    const place = musical && positionAt(musical, now, start), seconds = timeValueSeconds(this.#duration, musical && tempoMapOf(musical).tempoAt(place!));
    this.#release ??= musical?.subscribe(change => this.#moved(musical, change));
    this.#sound({sourceId: this.id, pitch: {midi: Math.round(pitch)}, axis: 'audio-context-seconds', velocity: Math.min(1, this.#velocity / 127), gate: 'on', time: start}, start + Math.max(0.001, seconds), musical?.playing() ? place : undefined);
  }

  /** The options it was made with; a velocity or duration set later is not saved. */
  exportOptions(): ModuleOptionsJson { return this.#authored; }
  // Held notes are cancelled at the clock's time when it was ever read.
  protected override onDispose(): void { this.#release?.(); this.notes.dispose(this.#timed ? this.clock.now() : undefined); }

  #sound(note: Omit<NoteEvent, 'occurrenceId' | 'epoch'>, end: number, place: number | undefined): void {
    const on: NoteEvent = {...note, occurrenceId: `${this.id}-${++this.#count}`, epoch: this.context?.session?.scheduling.epoch ?? 0}, now = this.clock.now();
    this.notes.emit(on);
    this.#sounding = [...this.#sounding.filter(sounding => sounding.end > now), {on, end, place, cancel: this.clock.schedule(end, when => this.#end(on, 'off', when))}];
  }

  #end(on: NoteEvent, gate: 'off' | 'cancel', time: number): void {
    if (this.notes.held.some(event => event.occurrenceId === on.occurrenceId)) this.notes.emit({...on, velocity: 0, gate, time});
  }

  /**
   * An instrument drops at every command to the Session what it was to play, and the message for a note is not sent
   * again. Where playback goes on, a note that was still to come, or had just begun, is given again; one that was to
   * begin right where the Session paused begins when it plays on.
   */
  #moved(time: MusicalTimeSource, change?: TransportChange): void {
    if (change === undefined || change === 'tempo') return;
    if (change === 'seek' || change === 'stop' || change === 'end') { this.#paused = []; return; }
    const now = this.clock.now(), stands = change === 'pause' ? time.position() : undefined;
    const again = this.#sounding.filter(({on, end, place}) => stands === undefined ? on.time > now - CATCH_UP && end > now
      : place !== undefined && Math.abs(place - stands) < SAME_PLACE && on.time > now - TRANSPORT_LATE_LIMIT);
    this.#sounding = this.#sounding.filter(note => !again.includes(note));
    for (const {on, cancel} of again) { cancel(); this.#end(on, 'cancel', now); }
    if (stands !== undefined) { this.#paused.push(...again); return; }
    // A start is a moment ahead, and what is still to come moves with it.
    const held = change === 'play' ? Math.max(0, (time.timeAt(time.position()) ?? now) - now) : 0;
    const starts = [...change === 'play' ? this.#paused.splice(0).map(note => ({note, start: now + held})) : [], ...again.map(note => ({note, start: note.on.time + held}))];
    for (const {note: {on, end, place}, start} of starts) this.#sound({...on, time: start}, start + end - on.time, place);
  }

  #play(value: Message): void | false {
    const atoms = atomsOf(value).filter(isNumberAtom);
    const pitch = atoms[0]?.value;
    if (pitch === undefined || pitch < 0 || pitch > 127) return false;
    if (atoms[1]) this.#velocity = atoms[1].value;
    if (atoms[2]) this.#duration = String(atoms[2].value);
    this.play(pitch, value.time);
  }
}
