/**
 * About how many bytes a value takes on its way to another thread; some number
 * above `most` once it is more than that. A part is looked into once, as it is
 * copied once, so a value that leads back to itself ends.
 *
 * A Worker is given the source of this function: it refers to nothing outside
 * itself, and has no function within, which a bundler may mark with a helper.
 */
export function weigh(value: unknown, most = Infinity): number {
  // A list or a dictionary is made anew on the other side: it takes as long as so many bytes of a text.
  const EACH = 128;
  // One buffer, which is copied in no time, always finds room, however long the recording in it is.
  const BUFFER = 5e7;
  const parts = new Set<object>([[value]]);
  let bytes = -EACH;
  for (const part of parts) {
    if (ArrayBuffer.isView(part) || part instanceof ArrayBuffer) { bytes += Math.min(part.byteLength, BUFFER); continue; }
    bytes += EACH;
    let items: Iterable<unknown>;
    if (part instanceof Map) items = [...part].flat();
    else if (Array.isArray(part) || part instanceof Set) items = part;
    else { items = Object.values(part); for (const key of Object.keys(part)) bytes += key.length; }
    for (const item of items) {
      if (bytes > most) return bytes;
      bytes += typeof item === 'string' ? item.length : 8;
      if (item && typeof item === 'object') parts.add(item);
    }
  }
  return bytes;
}
