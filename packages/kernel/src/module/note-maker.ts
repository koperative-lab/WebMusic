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
import {CATCH_UP, SAME_MOMENT, SAME_PLACE, TRANSPORT_LATE_LIMIT, lookaheadOf, nextPlace, positionAt, tempoMapOf, transportPasses, whenOver} from './transport-reader';
import {timeValueSeconds} from '../transport';

/** Options of `NoteMaker`: the next note's velocity, and how long a note sounds. */
export interface NoteMakerOptions extends GraphModuleOptions {
  /** Velocity of the next note, 0 to 127. Default 100. */
  readonly velocity?: number;
  /** How long a note sounds: milliseconds, or a time value such as `8n`. Default 250. */
  readonly duration?: number | string;
}

const text = (atom: Atom) => atom.type === 'symbol' ? atom.value : String(atom.value);

/** A note it plays: how long, as its duration says it, until when, where the Session is when it begins, unless that stands still, whether its message came as far ahead as a clock calls and no further, and what takes its release back while that is not given. */
interface Sounding { readonly on: NoteEvent; readonly lasts: string; readonly end: number; readonly place: number | undefined; readonly soon: boolean; readonly cancel: () => void }

/** How many seconds of the music pass in one of the clock, while it plays. */
const rateOf = (time: MusicalTimeSource, now: number) => { for (const {rate} of transportPasses(time, now)) return rate; return undefined; };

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
  /** The notes whose end was not given yet, by their occurrence; those that had just begun when it was, a moment ahead; and those a pause took back, with the quarter of the music they lie on, and, for one after the pause, how far, in seconds of the music. */
  readonly #sounding = new Map<string, Sounding>();
  #ending: Sounding[] = [];
  #paused: (Sounding & {readonly quarter: number; readonly ahead: number})[] = [];
  /** The position it paused at, and how fast the Session played by then. */
  #stands = 0;
  #rate = 1;
  /** The clock time from which the Session plays since the last command to it, a moment ahead for a start. */
  #from = Number.NEGATIVE_INFINITY;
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
    if (musical && !this.#release) {
      this.#from = musical.timeAt(musical.position()) ?? now;
      this.#rate = rateOf(musical, now) ?? 1;
      this.#release = musical.subscribe((change, at) => this.#moved(musical, change, at));
    }
    // Asked for notes while the Session stands, it is played by something that runs free of it, and what that sent before is over.
    if (musical?.playing() === false) this.#paused = this.#paused.filter(({ahead}) => !ahead);
    this.#sound({sourceId: this.id, pitch: {midi: Math.round(pitch)}, axis: 'audio-context-seconds', velocity: Math.min(1, this.#velocity / 127), gate: 'on', time: start}, this.#duration, musical?.playing() ? positionAt(musical, now, start) : undefined, start - now < Math.max(TRANSPORT_LATE_LIMIT, lookaheadOf(this.clock)));
  }

  /** The options it was made with; a velocity or duration set later is not saved. */
  exportOptions(): ModuleOptionsJson { return this.#authored; }
  // Held notes are cancelled at the clock's time when it was ever read.
  protected override onDispose(): void { this.#release?.(); this.notes.dispose(this.#timed ? this.clock.now() : undefined); }

  #sound(note: Omit<NoteEvent, 'occurrenceId' | 'epoch' | 'follows'>, lasts: string, place: number | undefined, soon: boolean): void {
    const on: NoteEvent = {...note, occurrenceId: `${this.id}-${++this.#count}`, epoch: this.context?.session?.scheduling.epoch ?? 0, follows: true}, musical = this.musicalTime;
    // The place the note plays at, which a message comes a little ahead of, has its own tempo.
    const end = note.time + Math.max(0.001, timeValueSeconds(lasts, musical && tempoMapOf(musical).tempoAt(place ?? musical.position())));
    // Its end is set first: a note whose end the clock refuses is not begun.
    const sounding: Sounding = {on, lasts, end, place, soon, cancel: whenOver(this.clock, on.time, end, when => {
      const now = this.clock.now();
      if (this.#ending.length && this.#ending[0]!.end <= now) this.#ending = this.#ending.filter(({end}) => end > now);
      if (end > now && on.time > now - CATCH_UP) this.#ending.push(sounding);
      this.#end(on, 'off', when);
    })};
    this.#sounding.set(on.occurrenceId, sounding);
    this.notes.emit(on);
  }

  /** The end of a note comes once, and never before it begins: an instrument may act on both at their times. */
  #end(on: NoteEvent, gate: 'off' | 'cancel', time: number): void {
    this.#sounding.delete(on.occurrenceId);
    if (this.notes.holds(on.occurrenceId)) this.notes.emit({...on, velocity: 0, gate, time: Math.max(time, on.time)});
  }

  /**
   * A note sounds as its message asked for it, through another tempo, rate or loop. Where the Session stops or is put
   * somewhere else, one that has not begun does not begin; what a pause took back a moment before it was to begin does
   * when it plays on, for the message is not sent again, but not one that was asked for long before. Where another tempo
   * or loop, set while it stands, has the message of what lies ahead sent again, that is let go of, as `GivenOut.stop`
   * does.
   */
  #moved(time: MusicalTimeSource, change?: TransportChange, at = this.clock.now()): void {
    const now = this.clock.now(), rate = this.#rate;
    this.#rate = rateOf(time, now) ?? rate;
    if (change === undefined || change === 'rate') return;
    if (change === 'tempo' || change === 'loop') {
      const moved = change === 'tempo' || Math.abs(time.position() - this.#stands) > SAME_PLACE;
      this.#paused = this.#paused.filter(({ahead, place}) => !ahead || !moved && place! > this.#stands - SAME_PLACE);
      return;
    }
    const map = tempoMapOf(time), here = time.position(), until = Math.max(at, this.#from), starts = this.#from = time.timeAt(here) ?? now;
    if (change === 'play') {
      // Started where it played already, the Session has let an instrument drop what was still to begin.
      for (const {on, lasts, place, soon, cancel} of [...this.#sounding.values(), ...this.#ending.splice(0)]) {
        if (on.time > now) { cancel(); this.#end(on, 'cancel', now); this.#sound(on, lasts, place, soon); }
      }
      for (const {on, lasts, quarter, ahead} of this.#paused.splice(0)) {
        const place = map.secondsAtQuarter(quarter);
        // As far from the place it plays on from as it lies: where playback comes to it next, through a jump too, or before that place.
        const next = ahead ? nextPlace(transportPasses(time, now), from => place > from - SAME_PLACE ? {position: place} : undefined)?.time : undefined;
        const passed = ahead && place > here - SAME_PLACE ? undefined : time.timeAt(place);
        // Where another tempo has put it further ahead than a moment, or a stream playback further back, its message comes again.
        const away = (start = Infinity) => Math.abs((start - starts) * (ahead ? this.#rate : 1) - ahead), start = away(next) < away(passed) ? next! : passed!;
        if (away(start) < TRANSPORT_LATE_LIMIT) this.#sound({...on, time: start}, lasts, place, true);
      }
      return;
    }
    if (change !== 'pause') this.#paused = [];
    this.#stands = here;
    for (const note of [...this.#sounding.values(), ...this.#ending.splice(0)]) {
      const {on, place, soon, cancel} = note, ahead = on.time > until + SAME_MOMENT ? (on.time - until) * rate : 0, again = change === 'pause' && place !== undefined
        && (ahead ? soon : place < here + SAME_PLACE && on.time > (place > here - SAME_PLACE ? now - TRANSPORT_LATE_LIMIT : now));
      if (!again && on.time <= now) continue;
      cancel();
      this.#end(on, 'cancel', now);
      if (again) this.#paused.push({...note, quarter: map.quarterAt(place), ahead});
    }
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
