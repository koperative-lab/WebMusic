// The bytes of MIDI messages. Stateless, so they are the API's (DEC-173);
// the MIDI clock and message sinks in Headless send with them.

import {atomsOf, isNumberAtom, type Message} from '@webmusic/kernel/module';

/** MIDI clock pulses per quarter note. */
export const MIDI_CLOCK_PPQ = 24;

/** The structural Web MIDI output a sound or sink sends to. */
export interface MidiOutputLike {
  send(data: number[] | Uint8Array, timestamp?: number): void;
}

/** Check and send one system exclusive message: it must start with F0, end with F7 and hold 7-bit data between. */
export function sendSysex(output: MidiOutputLike, bytes: readonly number[]): void {
  if (bytes[0] !== 0xf0 || bytes[bytes.length - 1] !== 0xf7 || bytes.slice(1, -1).some(byte => !Number.isInteger(byte) || byte < 0 || byte > 0x7f)) {
    throw new RangeError('A system exclusive message starts with 240 (F0), ends with 247 (F7) and holds bytes 0–127 between.');
  }
  output.send(bytes as number[]);
}

/** The MIDI bytes a message names: `cc c v [ch]`, `bend v [ch]`, `program p [ch]`, `pressure v [ch]`, `sysex …` or a raw byte list. */
export function midiBytes(value: Message): number[] | undefined {
  const numbers = atomsOf(value).filter(isNumberAtom).map(atom => Math.trunc(atom.value));
  const channel = (index: number) => Math.max(0, Math.min(15, numbers[index] ?? 0));
  const seven = (n: number | undefined) => Math.max(0, Math.min(127, n ?? 0));
  switch (value.selector) {
    case 'cc': return [0xb0 | channel(2), seven(numbers[0]), seven(numbers[1])];
    case 'bend': { const bend = Math.max(0, Math.min(16383, (numbers[0] ?? 0) + 8192)); return [0xe0 | channel(1), bend & 0x7f, bend >> 7]; }
    case 'program': return [0xc0 | channel(1), seven(numbers[0])];
    case 'pressure': return [0xd0 | channel(1), seven(numbers[0])];
    case 'sysex': return numbers;
    case 'list': case 'int': return numbers.every(byte => byte >= 0 && byte <= 255) && numbers.length ? numbers : undefined;
    default: return undefined;
  }
}
