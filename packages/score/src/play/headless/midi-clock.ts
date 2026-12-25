import {
  MessageInputPort, MessageOutputPort, assertModuleId, floatAtom, intAtom, message,
  type ModuleHandle, type ModulePort,
} from '@webmusic/kernel/module';
import {MIDI_CLOCK_PPQ, midiBytes, sendSysex, type MidiOutputLike} from '../core/midi-bytes';
import type {MidiInputLike} from './inputs';

// ============================================================================
// MIDI clock and raw MIDI output (DEC-077): follow or drive another device's
// tempo with 24 pulses per quarter note, Start, Stop, Continue and Song
// Position; send control changes, bends, program changes and system
// exclusive from messages.
// ============================================================================

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Pulses further apart than this, in milliseconds, or this many times further than the ones before, are no tempo: the sender stood still between them. */
const LONGEST_PULSE = 250, TIMES_FURTHER = 4;

export interface MidiClockSourceOptions {
  id?: string;
  /** Clock pulses averaged for the tempo estimate. Default 24 (one beat). */
  smoothing?: number;
}

/**
 * A Web MIDI input's clock as messages on its `clock` port: `start`, `stop`,
 * `continue`, `position sixteenths`, `beat n` on every quarter note and
 * `tempo bpm` as the pulses settle: anew after a start, a continue or a pause.
 */
export class MidiClockSource implements ModuleHandle {
  readonly id: string;
  readonly clock: MessageOutputPort;
  readonly #input: MidiInputLike;
  readonly #previous: MidiInputLike['onmidimessage'];
  readonly #handler: NonNullable<MidiInputLike['onmidimessage']>;
  readonly #ports: readonly ModulePort[];
  readonly #pulses: number[] = [];
  readonly #smoothing: number;
  #count = 0;
  #bpm = 0;
  #running = false;
  #disposed = false;

  constructor(input: MidiInputLike, options: MidiClockSourceOptions = {}) {
    this.id = options.id ?? 'midi-clock';
    assertModuleId(this.id);
    this.#smoothing = Math.max(2, Math.trunc(options.smoothing ?? MIDI_CLOCK_PPQ));
    this.#input = input;
    this.clock = new MessageOutputPort({id: 'clock'});
    this.#ports = Object.freeze([this.clock]);
    this.#previous = input.onmidimessage;
    this.#handler = event => this.#receive(event.data ?? [], (event as {timeStamp?: number}).timeStamp);
    input.onmidimessage = this.#handler;
  }

  ports(): readonly ModulePort[] { return this.#ports; }
  /** The tempo the pulses show, in quarter notes per minute; 0 before enough pulses. */
  get bpm(): number { return this.#bpm; }
  get running(): boolean { return this.#running; }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#input.onmidimessage === this.#handler) this.#input.onmidimessage = this.#previous;
    this.clock.dispose();
  }

  #receive(data: Uint8Array | number[], timeStamp?: number): void {
    if (this.#disposed || !data.length) return;
    switch (data[0]) {
      case 0xf8: {
        const time = timeStamp ?? now(), count = this.#pulses.length, last = this.#pulses[count - 1]!;
        // Some devices hand over two or three pulses at once: a few of them have no distance to go by.
        const apart = count > this.#smoothing / 2 ? (last - this.#pulses[0]!) / (count - 1) : 0;
        const longest = apart > 0 ? Math.min(LONGEST_PULSE, TIMES_FURTHER * apart) : LONGEST_PULSE;
        // What came before a gap says nothing of the tempo after it.
        if (time - last > longest) this.#pulses.length = 0;
        this.#pulses.push(time);
        if (this.#pulses.length > this.#smoothing + 1) this.#pulses.shift();
        if (this.#pulses.length > this.#smoothing / 2) {
          const span = (this.#pulses[this.#pulses.length - 1]! - this.#pulses[0]!) / (this.#pulses.length - 1);
          const bpm = span > 0 ? 60000 / (span * MIDI_CLOCK_PPQ) : 0;
          if (bpm && Math.abs(bpm - this.#bpm) >= 0.05) { this.#bpm = bpm; this.clock.send(message('tempo', [floatAtom(Math.round(bpm * 100) / 100)])); }
        }
        if (this.#running && this.#count++ % MIDI_CLOCK_PPQ === 0) this.clock.send(message('beat', [intAtom(Math.floor((this.#count - 1) / MIDI_CLOCK_PPQ) + 1)]));
        return;
      }
      // A device may send no clock while it stands still: what came before a start says nothing of the tempo now.
      case 0xfa: this.#running = true; this.#count = 0; this.#pulses.length = 0; this.clock.send(message('start', [])); return;
      case 0xfb: this.#running = true; this.#pulses.length = 0; this.clock.send(message('continue', [])); return;
      case 0xfc: this.#running = false; this.clock.send(message('stop', [])); return;
      case 0xf2:
        if (data.length >= 3) {
          const sixteenths = (data[2]! & 0x7f) << 7 | (data[1]! & 0x7f);
          this.#count = sixteenths * (MIDI_CLOCK_PPQ / 4);
          this.clock.send(message('position', [intAtom(sixteenths)]));
        }
    }
  }
}

/** What a clock sink follows: a tempo, whether it plays, and its position in seconds. A Session's musical time is one. */
export interface MidiClockTransport {
  tempo(): {bpm: number};
  playing(): boolean;
  /** The position now. One that goes back while it plays has jumped to the start of its loop. */
  position(): number;
  /** The tempo map through which quarter notes are counted, from the downbeat of bar 1; without it, one tempo from position 0. */
  map?(): {quarterAt(position: number): number};
  subscribe(listener: () => void): () => void;
}

export interface MidiClockSinkOptions {
  /** Polling period in milliseconds. Default 5. */
  interval?: number;
}

/**
 * Drive a Web MIDI output's clock from a transport: Start or Continue when it
 * plays, Stop when it pauses, and 24 pulses per quarter note while it plays,
 * the first of them where it starts. Wherever it jumps, at the end of its loop
 * as well, the device is told: Stop, Song Position and Continue. Pulses go out
 * on a main-thread timer, so they jitter by about one polling period.
 */
export class MidiClockSink {
  readonly #output: MidiOutputLike;
  readonly #transport: MidiClockTransport;
  readonly #release: () => void;
  readonly #timer: ReturnType<typeof setInterval>;
  #playing = false;
  /** The position read last. */
  #position = 0;
  /** The next pulse to send, counted from the downbeat of bar 1, which is pulse 0. */
  #next = 0;
  #disposed = false;

  constructor(output: MidiOutputLike, transport: MidiClockTransport, options: MidiClockSinkOptions = {}) {
    this.#output = output;
    this.#transport = transport;
    this.#release = transport.subscribe(() => this.#sync());
    this.#timer = setInterval(() => this.#pulse(), options.interval ?? 5);
    this.#sync();
  }

  /** The last pulse up to a position; negative before the downbeat of bar 1. */
  #pulseAt(position: number): number {
    const transport = this.#transport, quarter = transport.map?.().quarterAt(position) ?? position * transport.tempo().bpm / 60;
    return Math.floor(quarter * MIDI_CLOCK_PPQ + 1e-6);
  }

  /** Something changed the transport: tell the device whether it plays, and where. */
  #sync(): void {
    if (this.#disposed) return;
    const playing = this.#transport.playing(), position = this.#transport.position(), pulse = this.#pulseAt(position);
    if (playing && !this.#playing) { this.#locate(pulse); this.#send([pulse > 0 ? 0xfb : 0xfa]); }
    else if (!playing && this.#playing) this.#send([0xfc]);
    // The pulse sent last is the one it is at, or a beat from it at most: then it waits, or catches up.
    else if (playing && Math.abs(pulse + 1 - this.#next) > MIDI_CLOCK_PPQ) this.#jump(pulse);
    this.#playing = playing;
    this.#position = position;
  }

  #pulse(): void {
    if (this.#disposed || !this.#playing) return;
    const position = this.#transport.position();
    // Where a start is still to come, the transport holds its position; the first pulse is the start.
    if (position === this.#position) return;
    const pulse = this.#pulseAt(position);
    // A loop began again, or the page slept for more than a beat, which is not made up for in a burst.
    if (position < this.#position || pulse - this.#next > MIDI_CLOCK_PPQ) this.#jump(pulse);
    this.#position = position;
    for (; this.#next <= pulse; this.#next++) this.#send([0xf8]);
  }

  /** Song Position counts sixteenths: the pulses from that one on bring the device to its place. */
  #locate(pulse: number): void {
    const sixteenths = Math.max(0, Math.floor(pulse / (MIDI_CLOCK_PPQ / 4)));
    this.#send([0xf2, sixteenths & 0x7f, (sixteenths >> 7) & 0x7f]);
    this.#next = sixteenths * (MIDI_CLOCK_PPQ / 4);
  }

  #jump(pulse: number): void { this.#send([0xfc]); this.#locate(pulse); this.#send([0xfb]); }

  #send(bytes: number[]): void { try { this.#output.send(bytes); } catch { /* A closed port stops sending. */ } }

  dispose(): void {
    if (this.#disposed) return;
    if (this.#playing) this.#send([0xfc]);
    this.#disposed = true;
    clearInterval(this.#timer);
    this.#release();
  }
}

/** A Web MIDI output as a message sink: each message on its `midi` port goes out as the bytes it names. */
export class MidiMessageSink implements ModuleHandle {
  readonly id: string;
  readonly midi: MessageInputPort;
  readonly #ports: readonly ModulePort[];

  constructor(output: MidiOutputLike, options: {id?: string; onError?: (error: unknown) => void} = {}) {
    this.id = options.id ?? 'midi-out';
    assertModuleId(this.id);
    this.midi = new MessageInputPort(value => {
      const bytes = midiBytes(value);
      if (!bytes) return;
      try { if (bytes[0] === 0xf0) sendSysex(output, bytes); else output.send(bytes); } catch (error) { options.onError?.(error); }
    }, {id: 'midi'});
    this.#ports = Object.freeze([this.midi]);
  }

  ports(): readonly ModulePort[] { return this.#ports; }
  dispose(): void { this.midi.dispose(); }
}
