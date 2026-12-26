// The bytes of a Standard MIDI File: its chunks and events, and back.

/** One event at its absolute tick: a channel message, or a meta event (`status` 0xff). */
export interface SmfEvent {
  tick: number;
  /** The status byte: 0x80 to 0xef with its channel, or 0xff for a meta event. */
  status: number;
  /** The type of a meta event. */
  meta?: number;
  /** The one or two data bytes of a channel message, or the bytes of a meta event. */
  data: ArrayLike<number>;
}

export interface SmfFile {
  format: number;
  ppq: number;
  tracks: SmfEvent[][];
  /** How many tracks end before their time: inside an event, or where the file was cut off. */
  incomplete: number;
}

export const META = {lyric: 0x05, instrumentName: 0x04, trackName: 0x03, endOfTrack: 0x2f, tempo: 0x51, meter: 0x58, key: 0x59} as const;

function chunkName(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + 4));
}

/**
 * Read the events of every track. A chunk of another kind is passed over, as
 * the format asks; system exclusive messages are too. A status byte is kept
 * across meta events, which some writers leave out after one. Of a track that
 * ends inside an event, as in a file that was cut off, what comes before is read.
 */
export function readSmf(bytes: Uint8Array): SmfFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14 || chunkName(bytes, 0) !== 'MThd') throw new Error('it does not begin with a MIDI header');
  const format = view.getUint16(8), announced = view.getUint16(10), ppq = view.getUint16(12);
  const tracks: SmfEvent[][] = [];
  let incomplete = 0;
  let at = 8 + view.getUint32(4);
  while (tracks.length < announced && at + 8 <= bytes.length) {
    const start = at + 8;
    at = start + view.getUint32(at + 4);
    if (chunkName(bytes, start - 8) !== 'MTrk') continue;
    const events: SmfEvent[] = [];
    const whole = readTrack(bytes.subarray(start, Math.min(at, bytes.length)), events);
    if (!whole || at > bytes.length && events[events.length - 1]?.meta !== META.endOfTrack) incomplete += 1;
    tracks.push(events);
  }
  if (!tracks.length) throw new Error('no track follows its header');
  if (incomplete === tracks.length && tracks.every((events) => !events.length)) throw new Error('its tracks end inside their first event');
  return {format, ppq, tracks, incomplete};
}

/** The bytes of a track are used up inside an event. */
class TrackEnd extends Error {}

/** Read a track into `events`; false where it ends inside an event. */
function readTrack(bytes: Uint8Array, events: SmfEvent[]): boolean {
  try { readEvents(bytes, events); } catch (error) {
    if (!(error instanceof TrackEnd)) throw error;
    return false;
  }
  return true;
}

function readEvents(bytes: Uint8Array, events: SmfEvent[]): void {
  let at = 0, tick = 0, running = 0;
  const byte = (): number => {
    if (at >= bytes.length) throw new TrackEnd();
    return bytes[at++];
  };
  const length = (): number => {
    let value = 0;
    for (let count = 0; count < 4; count += 1) {
      const next = byte();
      value = value * 128 + (next & 0x7f);
      if (next < 0x80) return value;
    }
    throw new Error('a length has more than four bytes');
  };
  while (at < bytes.length) {
    tick += length();
    let status = byte();
    if (status < 0x80) { at -= 1; status = running; }
    if (status === 0xff || status === 0xf0 || status === 0xf7) {
      const meta = status === 0xff ? byte() : undefined;
      const size = length();
      if (at + size > bytes.length) throw new TrackEnd();
      const data = bytes.subarray(at, at += size);
      if (meta !== undefined) events.push({tick, status, meta, data});
      if (meta === META.endOfTrack) break;
    } else if (status >= 0x80 && status < 0xf0) {
      running = status;
      const pair = status < 0xc0 || status >= 0xe0;
      events.push({tick, status, data: pair ? [byte() & 0x7f, byte() & 0x7f] : [byte() & 0x7f]});
    } else throw new Error(status ? `0x${status.toString(16)} is no event of a file` : 'its first event has no status');
  }
}

/** Write a format 1 file. The events of a track may come in any order; at one tick they keep the order given. */
export function writeSmf(ppq: number, tracks: ReadonlyArray<ReadonlyArray<SmfEvent>>): Uint8Array {
  const chunks = tracks.map((events) => trackBytes([...events].sort((left, right) => left.tick - right.tick)));
  const out = new Uint8Array(14 + chunks.reduce((sum, chunk) => sum + 8 + chunk.length, 0));
  const view = new DataView(out.buffer);
  const name = (at: number, text: string) => { for (let index = 0; index < 4; index += 1) out[at + index] = text.charCodeAt(index); };
  name(0, 'MThd');
  view.setUint32(4, 6);
  view.setUint16(8, 1);
  view.setUint16(10, tracks.length);
  view.setUint16(12, ppq);
  let at = 14;
  for (const chunk of chunks) {
    name(at, 'MTrk');
    view.setUint32(at + 4, chunk.length);
    out.set(chunk, at + 8);
    at += 8 + chunk.length;
  }
  return out;
}

function trackBytes(events: ReadonlyArray<SmfEvent>): number[] {
  const out: number[] = [];
  const length = (value: number): void => {
    if (value > 0x0fffffff) throw new RangeError('A MIDI file cannot hold a gap or an event of that length');
    for (let shift = 21; shift > 0; shift -= 7) if (value >= 2 ** shift) out.push((value >> shift) & 0x7f | 0x80);
    out.push(value & 0x7f);
  };
  let tick = 0;
  for (const event of events) {
    length(event.tick - tick);
    tick = event.tick;
    out.push(event.status);
    if (event.meta !== undefined) { out.push(event.meta); length(event.data.length); }
    for (let index = 0; index < event.data.length; index += 1) out.push(event.data[index]);
  }
  out.push(0, 0xff, META.endOfTrack, 0);
  return out;
}
