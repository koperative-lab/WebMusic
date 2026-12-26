// ============================================================================
// Container-format sniffing from leading magic bytes and frames. Split from load.ts so
// that decode.ts can consume detection without importing the loader (which
// itself imports decode.ts) — keeping the module graph cycle-free.
// ============================================================================

import {type AudioFormat} from '../core';
import {oggCodec} from './ogg';

/** Infer a format from a URL or path file extension, if recognizable. */
export function formatFromExtension(url: string): AudioFormat | undefined {
  const path = url.split(/[?#]/, 1)[0] ?? url;
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  switch (ext) {
    case 'wav':
    case 'wave':
      return 'wav';
    case 'aif':
    case 'aiff':
    case 'aifc':
      return 'aiff';
    case 'mp3':
      return 'mp3';
    case 'flac':
      return 'flac';
    case 'ogg':
    case 'oga':
      return 'ogg';
    case 'opus':
      return 'opus';
    case 'm4a':
    case 'mp4':
    case 'm4b':
      return 'm4a';
    case 'aac':
      return 'aac';
    case 'weba':
    case 'webm':
      return 'webm';
    default:
      return undefined;
  }
}

/**
 * Sniff a format from a buffer's leading magic bytes, behind any ID3v2 tag.
 * Returns `undefined` when nothing recognizable matches (caller may fall back
 * to the extension or an explicit hint). A tag with nothing known behind it
 * counts as MP3, the format such tags are made for.
 */
export function detectAudioFormat(buffer: ArrayBuffer): AudioFormat | undefined {
  const bytes = new Uint8Array(buffer), start = audioStart(bytes);
  return formatAt(bytes, start) ?? (start > 0 ? 'mp3' : undefined);
}

/**
 * The format to decode `bytes` as. What the bytes themselves show comes first:
 * a name, a MIME type or a caller's `hint` may be wrong, and a decoder given
 * the wrong format fails or, as an MP3 decoder does, makes noise of it.
 */
export function formatToDecode(bytes: Uint8Array, hint?: AudioFormat): AudioFormat | undefined {
  const start = audioStart(bytes);
  return formatAt(bytes, start) ?? hint ?? (start > 0 ? 'mp3' : undefined);
}

/**
 * Where the audio begins: behind the ID3v2 tags, and behind the zeros some
 * writers leave after them. Taggers put them before FLAC and AAC as well as MP3.
 */
export function audioStart(bytes: Uint8Array): number {
  let at = 0;
  while (has(bytes, at, 'ID3')) {
    // The size leaves out this header and the footer, and uses seven bits of each byte.
    const size = (bytes[at + 6] & 0x7f) << 21 | (bytes[at + 7] & 0x7f) << 14 | (bytes[at + 8] & 0x7f) << 7 | bytes[at + 9] & 0x7f;
    const end = at + 10 + size + (bytes[at + 5] & 0x10 ? 10 : 0);
    // A length beyond the file is false, and would hide all of it: look for the frames themselves.
    if (end > bytes.length) {
      const frame = firstFrame(bytes, at + 10, bytes.length, (from, next) => mpegFrameLength(from, next) || adtsFrameLength(from, next));
      return frame < 0 ? Math.min(at + 10, bytes.length) : frame;
    }
    at = end;
  }
  // The zeros before "ftyp" are no padding: an M4A file begins with the four bytes of a length.
  if (at > 0) while (at < bytes.length && bytes[at] === 0 && !has(bytes, at + 4, 'ftyp')) at++;
  return at;
}

/** Where the audio ends: before the ID3v1 and APE tags that some taggers put behind files of every kind. */
export function audioEnd(bytes: Uint8Array): number {
  let end = bytes.length;
  if (end >= 128 && has(bytes, end - 128, 'TAG')) end -= 128;
  if (end >= 32 && has(bytes, end - 32, 'APETAGEX')) {
    // The size counts this footer, and not the header that a flag tells of.
    const field = (at: number): number => (bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 | bytes[at + 3] << 24) >>> 0;
    const size = field(end - 20) + (field(end - 12) & 0x80000000 ? 32 : 0);
    if (size >= 32 && size <= end) end -= size;
  }
  return end;
}

function formatAt(bytes: Uint8Array, at: number): AudioFormat | undefined {
  if (bytes.length - at < 4) return undefined;
  // RIFF....WAVE; RF64 and BW64 are its forms for large files.
  if (has(bytes, at, 'RIFF') || has(bytes, at, 'RF64') || has(bytes, at, 'BW64')) {
    return bytes.length - at < 12 || has(bytes, at + 8, 'WAVE') ? 'wav' : undefined;
  }
  if (has(bytes, at, 'FORM') && has(bytes, at + 8, 'AIF')) return 'aiff';
  if (has(bytes, at, 'fLaC')) return 'flac';
  if (has(bytes, at, 'OggS')) return oggCodec(bytes, at) === 'opus' ? 'opus' : 'ogg';
  // "....ftyp" — ISO-BMFF (m4a / aac in mp4)
  if (has(bytes, at + 4, 'ftyp')) return 'm4a';
  // 0x1A45DFA3 — EBML (WebM / Matroska)
  if (bytes[at] === 0x1a && bytes[at + 1] === 0x45 && bytes[at + 2] === 0xdf && bytes[at + 3] === 0xa3) return 'webm';
  // MP3 and ADTS AAC have no magic, only frames. A recording of a stream may begin in the middle of one.
  const limit = Math.min(bytes.length, at + 0x10000);
  const mpeg = firstFrame(bytes, at, limit, mpegFrameLength), adts = firstFrame(bytes, at, limit, adtsFrameLength);
  if (mpeg < 0 && adts < 0) return undefined;
  return adts < 0 || mpeg >= 0 && mpeg < adts ? 'mp3' : 'aac';
}

/**
 * The offset of the first frame in `[from, limit)`, or -1. Two bytes are no
 * proof of a frame: what follows must be frames as well. At `from`, where a
 * file should begin with one, as many as there are before its end or the tag
 * there will do; further in, where chance has thousands of tries, it takes
 * three in a row.
 */
export function firstFrame(bytes: Uint8Array, from: number, limit: number, lengthAt: (bytes: Uint8Array, at: number) => number): number {
  for (let at = from; at < limit; at++) {
    if (bytes[at] !== 0xff) continue;
    let next = at, count = 0;
    for (; count < 3 && next + 4 <= bytes.length; count++) {
      const length = lengthAt(bytes, next);
      if (length <= 0) break;
      next += length;
    }
    if (count === 3 || at === from && count > 0 && (next + 4 > bytes.length || has(bytes, next, 'TAG') || has(bytes, next, 'APETAGEX'))) return at;
  }
  return -1;
}

/** Kilobits per second by the index in a frame header: MPEG-1 layers I to III, then MPEG-2 layer I and layers II and III. */
const MPEG_RATES = [
  [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];

/** The length of the MPEG audio frame (MP3, MP2, MP1) whose header is at `at`, or 0 when none is there. */
export function mpegFrameLength(bytes: Uint8Array, at: number): number {
  if (bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) return 0;
  const version = bytes[at + 1] >> 3 & 3, layer = 4 - (bytes[at + 1] >> 1 & 3); // version 3 is MPEG-1, 2 MPEG-2, 0 MPEG-2.5
  const rate = bytes[at + 2] >> 4, frequency = bytes[at + 2] >> 2 & 3, padding = bytes[at + 2] >> 1 & 1;
  // Rate 0 is the "free" format, whose length no header tells; hardly a file uses it.
  if (version === 1 || layer === 4 || rate === 0 || rate === 15 || frequency === 3) return 0;
  const bits = MPEG_RATES[version === 3 ? layer - 1 : layer === 1 ? 3 : 4][rate - 1] * 1000;
  const hertz = mpegSampleRate(bytes, at);
  if (layer === 1) return (Math.floor(12 * bits / hertz) + padding) * 4;
  return Math.floor((layer === 3 && version !== 3 ? 72 : 144) * bits / hertz) + padding;
}

/** The sample rate of the MPEG audio frame at `at`. */
function mpegSampleRate(bytes: Uint8Array, at: number): number {
  const version = bytes[at + 1] >> 3 & 3;
  return [44100, 48000, 32000][bytes[at + 2] >> 2 & 3] >> (version === 3 ? 0 : version === 2 ? 1 : 2);
}

/** The sample rate an MP3, FLAC, Ogg Vorbis or Opus file gives in its first bytes, or `undefined` for any other. */
export function fileSampleRate(bytes: Uint8Array): number | undefined {
  const start = audioStart(bytes), format = formatAt(bytes, start);
  const find = (text: string): number => {
    for (let at = start; at < start + 512; at++) if (has(bytes, at, text)) return at;
    return bytes.length;
  };
  let rate: number | undefined;
  if (format === 'mp3') rate = mpegSampleRate(bytes, firstFrame(bytes, start, bytes.length, mpegFrameLength));
  else if (format === 'opus') rate = 48000;
  else if (format === 'flac' || format === 'ogg' && oggCodec(bytes, start) === 'flac') {
    const at = find('fLaC') + 18;
    rate = bytes[at] << 12 | bytes[at + 1] << 4 | bytes[at + 2] >> 4;
  } else if (format === 'ogg') {
    const at = find('\x01vorbis') + 12;
    rate = bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16;
  }
  return rate || undefined;
}

/** The length of the ADTS frame (raw AAC) whose header is at `at`, or 0 when none is there. */
function adtsFrameLength(bytes: Uint8Array, at: number): number {
  if (bytes[at] !== 0xff || (bytes[at + 1] & 0xf6) !== 0xf0 || (bytes[at + 2] >> 2 & 15) > 12) return 0;
  if (at + 7 > bytes.length) return bytes.length - at;
  const length = (bytes[at + 3] & 3) << 11 | bytes[at + 4] << 3 | bytes[at + 5] >> 5;
  return length >= 7 ? length : 0;
}

function has(bytes: Uint8Array, at: number, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}
