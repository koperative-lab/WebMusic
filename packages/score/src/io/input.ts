import {decodeScoreText} from './text';

export type ScoreFormat = 'midi' | 'mxl' | 'musicxml' | 'abc';

/** What a score can be loaded from; a `File` is a `Blob` with a name. */
export type ScoreInput = ArrayBuffer | Uint8Array | string | Blob;

/**
 * Detect the encoding of a score input. Binary buffers are sniffed by magic
 * bytes (`MThd` for SMF, `PK` for the zip-based .mxl); text is classified as
 * MusicXML when it opens with `<`, otherwise ABC.
 */
export function detectFormat(input: ArrayBuffer | Uint8Array | string): ScoreFormat {
  if (typeof input === 'string') {
    return startsWithMusicXmlText(input) ? 'musicxml' : 'abc';
  }

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64) return 'midi';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'mxl';

  // Only the start is needed; the whole of an untrusted file is not decoded for it.
  return startsWithMusicXmlText(decodeScoreText(bytes.subarray(0, 8 * 1024))) ? 'musicxml' : 'abc';
}

export function isBlob(input: unknown): input is Blob {
  return typeof Blob === 'function' && input instanceof Blob;
}

/**
 * The format of bytes with a name. MIDI and ZIP files say what they are, so a
 * wrong ending does not hide them; of a text the ending is the better witness.
 */
export function namedFormat(bytes: ArrayBuffer, name: string | undefined): ScoreFormat | undefined {
  const sniffed = detectFormat(bytes);
  return sniffed === 'midi' || sniffed === 'mxl' ? sniffed : name === undefined ? undefined : formatFromExtension(name);
}

/** The format of bytes read from a Blob; the name of a File may hold `#` or `?`, which end the path of a URL. */
export function blobFormat(bytes: ArrayBuffer, blob: Blob): ScoreFormat | undefined {
  const name = (blob as File).name as string | undefined;
  return namedFormat(bytes, name?.slice(name.lastIndexOf('.')));
}

/** Infer the score format from a URL/path file extension, if recognizable. */
export function formatFromExtension(url: string): ScoreFormat | undefined {
  const path = url.split(/[?#]/, 1)[0] ?? url;
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  switch (ext) {
    case 'mid':
    case 'midi':
      return 'midi';
    case 'mxl':
      return 'mxl';
    case 'xml':
    case 'musicxml':
      return 'musicxml';
    case 'abc':
      return 'abc';
    default:
      return undefined;
  }
}

function startsWithMusicXmlText(text: string): boolean {
  const scanLimit = Math.min(text.length, 8 * 1024);
  for (let index = text.charCodeAt(0) === 0xfeff ? 1 : 0; index < scanLimit; index += 1) {
    const character = text[index];
    if (character === ' ' || character === '\t' || character === '\n' || character === '\r') continue;
    return character === '<';
  }
  return false;
}
