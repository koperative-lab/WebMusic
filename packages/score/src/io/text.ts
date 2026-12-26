/** What an XML declaration or an ABC field near the start of a text says of its encoding. */
const XML_ENCODING = /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([^"']+)["']/;
const ABC_ENCODING = /^(?:%%|I:)\s*abc-charset\s+(\S+)/im;

/**
 * Turn the bytes of a score text into characters. A byte order mark decides;
 * then the zeros UTF-16 puts beside `<` or `X`; then what the text says of
 * itself. Without any of these it is UTF-8, as MusicXML and ABC prescribe, or
 * Windows-1252 (Latin-1) where the bytes are no UTF-8: older files are.
 */
export function decodeScoreText(bytes: Uint8Array): string {
  const wide = utf16(bytes);
  if (wide) return new TextDecoder(wide).decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes);
  const head = String.fromCharCode(...bytes.subarray(0, 2048));
  const declared = XML_ENCODING.exec(head)?.[1] ?? ABC_ENCODING.exec(head)?.[1];
  // A declaration that can be read byte by byte does not stand in UTF-16, whatever it says.
  if (declared && !/^(utf-?(8|16|32)|ucs)/i.test(declared)) {
    try {
      const decoder = new TextDecoder(declared);
      // Many programs write UTF-8 under a header of Latin-1 or ASCII. Accents of Latin-1 are no UTF-8, so the bytes tell.
      if (decoder.encoding !== 'windows-1252') return decoder.decode(bytes);
    } catch { /* No encoding of that name. */ }
  }
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch {
    // Early releases of Node 22 read it as Latin-1 unless it is a stream, and lose the curly quotes.
    return new TextDecoder('windows-1252').decode(bytes, {stream: true});
  }
}

function utf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | undefined {
  const [first, second] = bytes;
  if (bytes.length < 2) return undefined;
  if (first === 0xff && second === 0xfe || first > 0 && second === 0) return 'utf-16le';
  if (first === 0xfe && second === 0xff || first === 0 && second > 0) return 'utf-16be';
  return undefined;
}
