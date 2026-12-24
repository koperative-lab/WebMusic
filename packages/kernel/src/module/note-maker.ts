// NoteMaker (DEC-077, DEC-097): numbers into timed notes on a note port. A
// pitch plays a note at the message's time and releases it a duration later.
//
// Ownership: it owns its note port and its pending note-offs; the clock, the
// Session and its musical time are borrowed.

import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from './graph-module';
import {atomsOf, isNumberAtom, numberOf, type Atom, type Message} from './message';
import {NoteOutputPort} from './note-port';
import {positionAt, tempoMapOf} from './transport-reader';
import {timeValueSeconds} from '../transport';

/** Options of `NoteMaker`: the next note's velocity, and how long a note sounds. */
export interface NoteMakerOptions extends GraphModuleOptions {
  /** Velocity of the next note, 0 to 127. Default 100. */
  readonly velocity?: number;
  /** How long a note sounds: milliseconds, or a time value such as `8n`. Default 250. */
  readonly duration?: number | string;
}

const text = (atom: Atom) => atom.type === 'symbol' ? atom.value : String(atom.value);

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
    // The tempo where the note plays, which a message comes a little ahead of.
    const seconds = timeValueSeconds(this.#duration, musical && tempoMapOf(musical).tempoAt(positionAt(musical, now, start)));
    const occurrenceId = `${this.id}-${++this.#count}`;
    const base = {occurrenceId, sourceId: this.id, pitch: {midi: Math.round(pitch)}, axis: 'audio-context-seconds', epoch: this.context?.session?.scheduling.epoch ?? 0} as const;
    // Its end is set first: a note whose end the clock refuses is not begun.
    this.clock.schedule(start + Math.max(0.001, seconds), when => {
      if (this.notes.held.some(event => event.occurrenceId === occurrenceId)) this.notes.emit({...base, velocity: 0, gate: 'off', time: when});
    });
    this.notes.emit({...base, velocity: Math.min(1, this.#velocity / 127), gate: 'on', time: start});
  }

  /** The options it was made with; a velocity or duration set later is not saved. */
  exportOptions(): ModuleOptionsJson { return this.#authored; }
  // Held notes are cancelled at the clock's time when it was ever read.
  protected override onDispose(): void { this.notes.dispose(this.#timed ? this.clock.now() : undefined); }

  #play(value: Message): void | false {
    const atoms = atomsOf(value).filter(isNumberAtom);
    const pitch = atoms[0]?.value;
    if (pitch === undefined || pitch < 0 || pitch > 127) return false;
    if (atoms[1]) this.#velocity = atoms[1].value;
    if (atoms[2]) this.#duration = String(atoms[2].value);
    this.play(pitch, value.time);
  }
}
