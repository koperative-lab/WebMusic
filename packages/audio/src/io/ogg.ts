// ============================================================================
// What the decoders need to know of an Ogg file before they get it: the codec
// it holds and which of its pages are whole.
// ============================================================================

/**
 * The codec in an Ogg container, read off the packet that opens the stream.
 * An `.ogg` or `.oga` file may hold any of them.
 */
export function oggCodec(bytes: Uint8Array, at = 0): 'opus' | 'vorbis' | 'flac' | 'speex' | undefined {
  // Every stream in the file opens before any goes on, so this is among the first bytes.
  const head = Array.from(bytes.subarray(at, at + 512), (byte) => String.fromCharCode(byte)).join('');
  const found = ([['opus', 'OpusHead'], ['vorbis', '\x01vorbis'], ['flac', '\x7fFLAC'], ['speex', 'Speex   ']] as const)
    .map(([codec, magic]) => ({codec, index: head.indexOf(magic)})).filter(({index}) => index >= 0);
  return found.sort((a, b) => a.index - b.index)[0]?.codec;
}

/** Damage in every page reads the file once. A page whose length is damaged reads a few that follow it, too. */
const FAILED_READS = 8;

/**
 * The file without the pages that are cut or whose checksum fails, as the Ogg
 * specification asks. The optional decoders check neither, and Safari not
 * always: from the bytes that are missing at the end of a broken download they
 * make seconds of noise, and from damaged ones a sound many times beyond full
 * scale.
 *
 * Anything that begins like a page is checked, and each may claim 64 KB: a
 * file made of such beginnings would take minutes. Once the checks that failed
 * have read `FAILED_READS` times its length, the rest counts as damaged.
 */
export function wholeOggPages(bytes: Uint8Array): Uint8Array {
  const pages: Uint8Array[] = [];
  let kept = 0, budget = FAILED_READS * bytes.length;
  for (let at = 0; at + 27 <= bytes.length;) {
    const end = pageEnd(bytes, at);
    if (end > 0 && checksum(bytes, at, end) === (bytes[at + 22] | bytes[at + 23] << 8 | bytes[at + 24] << 16 | bytes[at + 25] << 24)) {
      pages.push(bytes.subarray(at, end));
      kept += end - at;
      at = end;
      continue;
    }
    if (end > 0 && (budget -= end - at) < 0) break;
    at++;
  }
  if (kept === bytes.length) return bytes;
  const out = new Uint8Array(kept);
  let at = 0;
  for (const page of pages) {
    out.set(page, at);
    at += page.length;
  }
  return out;
}

/**
 * The recordings in a file of whole pages, one after another: a recorded radio
 * stream has one for each song. All streams of a recording begin before any
 * goes on, so a stream that begins later begins the next recording.
 */
export function oggRecordings(bytes: Uint8Array): Uint8Array[] {
  const starts: number[] = [];
  let begun = false;
  for (let at = 0, end = pageEnd(bytes, 0); end > 0; at = end, end = pageEnd(bytes, at)) {
    const begins = (bytes[at + 5] & 2) !== 0;
    if (begins && !begun) starts.push(at);
    begun = begins;
  }
  return starts.length < 2 ? [bytes] : starts.map((from, i) => bytes.subarray(from, starts[i + 1]));
}

/** What an Opus file says of itself, or `undefined` when it does not open with a header. The gain is a factor. */
export function opusHeader(bytes: Uint8Array): {family: number; skip: number; frames: number; gain: number} | undefined {
  // The first page is the header alone: 27 bytes and one segment length stand before "OpusHead".
  if (oggCodec(bytes.subarray(0, 36)) !== 'opus' || bytes.length < 47) return undefined;
  const skip = bytes[38] | bytes[39] << 8, decibels = (bytes[44] | bytes[45] << 8) << 16 >> 16;
  return {family: bytes[46], skip, frames: lastGranule(bytes) - skip, gain: 10 ** (decibels / 256 / 20)};
}

/** The position at which the last whole page ends, in frames. */
function lastGranule(bytes: Uint8Array): number {
  let last = 0;
  for (let at = 0, end = pageEnd(bytes, 0); end > 0; at = end, end = pageEnd(bytes, at)) last = at;
  const granule = new DataView(bytes.buffer, bytes.byteOffset + last + 6, 8);
  return granule.getUint32(0, true) + granule.getUint32(4, true) * 2 ** 32;
}

/** Where the page that begins at `at` ends, or 0 when none does or it is cut. The one version there is comes after "OggS". */
function pageEnd(bytes: Uint8Array, at: number): number {
  if (bytes[at] !== 0x4f || bytes[at + 1] !== 0x67 || bytes[at + 2] !== 0x67 || bytes[at + 3] !== 0x53 || bytes[at + 4] !== 0) return 0;
  const segments = bytes[at + 26];
  let end = at + 27 + segments;
  if (end > bytes.length) return 0;
  for (let i = 0; i < segments; i++) end += bytes[at + 27 + i];
  return end <= bytes.length ? end : 0;
}

/** The checksum of each byte. Marked as pure, so that a page that decodes nothing does not carry this file. */
const CRC = /* @__PURE__ */ Int32Array.from({length: 256}, (_, byte) => {
  let value = byte << 24;
  for (let bit = 0; bit < 8; bit++) value = value << 1 ^ (value < 0 ? 0x04c11db7 : 0);
  return value;
});

/** The checksum of a page, taken with its own four bytes as zeros. */
function checksum(bytes: Uint8Array, from: number, to: number): number {
  let value = 0;
  for (let at = from; at < to; at++) {
    const own = at >= from + 22 && at < from + 26;
    value = value << 8 ^ CRC[value >>> 24 ^ (own ? 0 : bytes[at])];
  }
  return value;
}
