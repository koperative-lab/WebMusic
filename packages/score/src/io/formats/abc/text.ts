/** The accents of ABC's text escapes, as combining marks: `\'e` is é. */
const ACCENTS: Readonly<Record<string, string>> = {
  '`': '\u0300', "'": '\u0301', '^': '\u0302', '~': '\u0303', '"': '\u0308', ',': '\u0327', '=': '\u0304',
  '.': '\u0307', ';': '\u0328', c: '\u0327', v: '\u030c', u: '\u0306', H: '\u030b', o: '\u030a', a: '\u030a',
};
/** The accents of HTML entities: `&eacute;` is é. */
const ENTITY_ACCENTS: ReadonlyMap<string, string> = new Map(Object.entries({
  grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327', ring: '\u030a',
  caron: '\u030c', breve: '\u0306', macr: '\u0304',
}));
const LIGATURES: Readonly<Record<string, string>> = {
  ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', dh: 'ð', DH: 'Ð', th: 'þ', TH: 'Þ', '/o': 'ø', '/O': 'Ø',
};
const ENTITIES: ReadonlyMap<string, string> = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', szlig: 'ß', aelig: 'æ', AElig: 'Æ',
  oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø',
}));

const TEXT_ESCAPE = new RegExp([
  String.raw`\\u([0-9a-fA-F]{4})`, String.raw`\\U([0-9a-fA-F]{8})`,
  String.raw`\\(ss|ae|AE|oe|OE|aa|AA|dh|DH|th|TH|\/[oO])`,
  String.raw`\\([\`'^~",=.;cvuHo])([A-Za-z])`,
  String.raw`\\(.)`,
  String.raw`&(#\d{1,7}|#x[0-9a-fA-F]{1,6}|[A-Za-z]{2,8});`,
  String.raw`\$([0-9$])`,
].join('|'), 'g');

/** The characters a text string of ABC stands for: accents, code points, HTML entities, and no font changes. */
export function decodeAbcText(value: string): string {
  if (!/[\\&$]/.test(value)) return value;
  return value.replace(TEXT_ESCAPE, (all: string, short?: string, long?: string, ligature?: string, accent?: string, letter?: string,
    escaped?: string, entity?: string, font?: string) => {
    if (short ?? long) return codePoint(parseInt((short ?? long)!, 16), all);
    if (ligature) return LIGATURES[ligature]!;
    if (accent) return `${letter}${ACCENTS[accent]}`.normalize('NFC');
    if (escaped) return escaped;
    if (entity) {
      if (entity[0] === '#') return codePoint(entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)), all);
      const mark = ENTITY_ACCENTS.get(entity.slice(1));
      return ENTITIES.get(entity) ?? (mark ? `${entity[0]}${mark}`.normalize('NFC') : all);
    }
    return font === '$' ? '$' : '';
  });
}

function codePoint(value: number, source: string): string {
  return value > 0 && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff) ? String.fromCodePoint(value) : source;
}

/** One line of text as {@link decodeAbcText} reads it back. */
export function encodeAbcText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().replace(/[\\%&]/g, '\\$&').replace(/\$/g, '$$$$');
}

/** The source without its comment: `%` begins one unless it is written `\%`. */
export function withoutAbcComment(line: string): string {
  for (let at = line.indexOf('%'); at >= 0; at = line.indexOf('%', at + 1)) {
    let slashes = 0;
    while (line[at - 1 - slashes] === '\\') slashes += 1;
    if (slashes % 2 === 0) return line.slice(0, at);
  }
  return line;
}
