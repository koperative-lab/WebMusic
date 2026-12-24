/** How many parts of a value are looked into. */
const PARTS = 1000;

/** About how many bytes a value takes on its way to another thread. What is in it is looked at in turn and up to a number, for it may lead back to itself. */
export function weigh(value: unknown): number {
  const parts: object[] = [[value]];
  let bytes = 0;
  for (let at = 0; at < parts.length; at++) {
    const part = parts[at]!, {byteLength} = part as {byteLength?: unknown};
    if (typeof byteLength === 'number') { bytes += byteLength; continue; }
    for (const item of Array.isArray(part) ? part as unknown[] : Object.values(part)) {
      bytes += typeof item === 'string' ? item.length : 8;
      if (item && typeof item === 'object' && parts.length < PARTS) parts.push(item);
    }
  }
  return bytes;
}
