import {Rational, type Clef, type KeySignature, type Mode, type Step, type TimeSignature} from '../../../core';
import {decodeAbcText} from './text';

/** Sharps (positive) or flats of the seven letters. */
export type AbcKeyAlters = Readonly<Record<Step, number>>;

/** A key as notes need it (`alters`) and as the Score model holds it (`signature`). */
export interface AbcKey {
  readonly alters: AbcKeyAlters;
  readonly signature: KeySignature;
  /** Accidentals the signature of the model cannot hold: they are on the notes. */
  readonly onNotes: boolean;
}

/** `none` is free metre: bars are as long as they are written. */
export type AbcMeter = {readonly signature: TimeSignature; readonly grouped: boolean} | 'none';

/** What `V:` and `K:` say of a staff besides the key. Absent members leave what was there. */
export interface AbcStaffProperties {
  clef?: Clef;
  /** Octaves the written notes are moved by. */
  octave?: number;
  /** Letter and octave of the note on the middle line, as steps above C0. */
  middle?: number;
  /** Sounding minus written pitch, in semitones. */
  transpose?: number;
  name?: string;
  abbreviation?: string;
}

const FIFTHS_STEPS: readonly Step[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
/** Fifths a mode's signature lies from that of the major key on the same tonic. */
const MODES: Readonly<Record<string, readonly [number, Mode]>> = {
  '': [0, 'major'], maj: [0, 'major'], ion: [0, 'major'], m: [-3, 'minor'], min: [-3, 'minor'], aeo: [-3, 'aeolian'],
  mix: [-1, 'mixolydian'], dor: [-2, 'dorian'], phr: [-4, 'phrygian'], lyd: [1, 'lydian'], loc: [-5, 'locrian'],
};
const CLEFS: ReadonlyMap<string, Clef> = new Map(Object.entries<Clef>({
  treble: {sign: 'G', line: 2}, bass: {sign: 'F', line: 4}, alto: {sign: 'C', line: 3}, tenor: {sign: 'C', line: 4},
  soprano: {sign: 'C', line: 1}, mezzosoprano: {sign: 'C', line: 2}, baritone: {sign: 'F', line: 3},
  perc: {sign: 'percussion'}, percussion: {sign: 'percussion'}, G: {sign: 'G', line: 2}, F: {sign: 'F', line: 4}, C: {sign: 'C', line: 3},
}));

export const PLAIN_KEY: AbcKey = keyFromFifths(0);

/** The accidentals of a signature of `fifths` sharps or flats. */
export function signatureAlters(fifths: number): Record<Step, number> {
  const alters = {} as Record<Step, number>;
  FIFTHS_STEPS.forEach((step, index) => {
    alters[step] = fifths > 0 ? Math.floor((fifths - 1 - index) / 7) + 1 : -(Math.floor((-fifths - 1 - (6 - index)) / 7) + 1);
    if (alters[step] === 0) alters[step] = 0;
  });
  return alters;
}

function keyFromFifths(fifths: number, mode?: Mode): AbcKey {
  // The model counts to seven: a key beyond it is written with the notes' own accidentals.
  const held = fifths > 7 ? fifths - 12 : fifths < -7 ? fifths + 12 : fifths;
  return {alters: signatureAlters(fifths), signature: {fifths: held, ...(mode ? {mode} : {})}, onNotes: held !== fifths};
}

/** The name `K:` gives a signature, such as `F#m` for three sharps in minor. */
export function abcKeyName(signature: KeySignature | undefined): string {
  if (!signature) return 'C';
  const found = Object.entries(MODES).find(([name, [, mode]]) => mode === signature.mode && name !== 'ion' && name !== 'min' && name !== 'maj');
  const [suffix, [offset]] = found ?? ['', [0, 'major']];
  const tonic = signature.fifths - offset;
  const accidentals = Math.floor((tonic + 1) / 7);
  const letter = FIFTHS_STEPS[(((tonic + 1) % 7) + 7) % 7]!;
  return `${letter}${accidentals > 0 ? '#'.repeat(accidentals) : 'b'.repeat(-accidentals)}${suffix && suffix !== 'm' ? suffix[0]!.toUpperCase() + suffix.slice(1) : suffix}`;
}

/** One word of a field: `name=value`, `name="a value"`, `"text"` or a bare word. */
interface FieldWord { readonly name?: string; readonly value: string; readonly quoted: boolean }

function* fieldWords(value: string): Generator<FieldWord> {
  // Each alternative takes at least one character, and the last takes any, so a long field is read once.
  for (const match of value.matchAll(/([A-Za-z-]+)\s*=\s*"((?:[^"\\]|\\.)*)"?|([A-Za-z-]+)=([^\s"]*)|"((?:[^"\\]|\\.)*)"?|([^\s"]+)/g)) {
    if (match[1] !== undefined) yield {name: match[1].toLowerCase(), value: decodeAbcText(match[2]!), quoted: true};
    else if (match[3] !== undefined) yield {name: match[3].toLowerCase(), value: match[4]!, quoted: false};
    else if (match[5] !== undefined) yield {value: decodeAbcText(match[5]), quoted: true};
    else yield {value: match[6]!, quoted: false};
  }
}

/** A clef by its name, line and octave sign: `treble-8`, `bass3`, `C1`. */
function clefWord(word: string): Clef | null | undefined {
  if (word === 'none') return null;
  const match = /^([A-Za-z]{1,12})([1-5])?(?:[+^](8|15)|[-_](8|15))?$/.exec(word);
  const base = match && (CLEFS.get(match[1]!) ?? CLEFS.get(match[1]!.toLowerCase()));
  if (!match || !base) return undefined;
  const octaves = match[3] ? (match[3] === '8' ? 1 : 2) : match[4] ? (match[4] === '8' ? -1 : -2) : 0;
  return {...base, ...(match[2] ? {line: Number(match[2])} : {}), ...(octaves ? {octaveChange: octaves} : {})};
}

/** The staff properties among the words, and the words that are none. */
function staffWords(words: Iterable<FieldWord>): {staff: AbcStaffProperties; rest: FieldWord[]} {
  const staff: AbcStaffProperties = {};
  const rest: FieldWord[] = [];
  const whole = (value: string, limit: number) => {
    const number = /^[+-]?\d{1,3}$/.test(value) ? Number(value) : NaN;
    return Math.abs(number) <= limit ? number : undefined;
  };
  for (const word of words) {
    const {name, value} = word;
    // Text in quotes has been decoded with them.
    const text = word.quoted ? value : decodeAbcText(value);
    if (name === undefined) {
      const clef = word.quoted ? undefined : clefWord(value);
      // One capital letter is a key, not a clef; `none` says both.
      if (clef === undefined || /^[A-G]$/.test(value) || value === 'none') rest.push(word);
      else if (clef) staff.clef = clef;
    } else if (name === 'clef') {
      const clef = clefWord(value);
      if (clef) staff.clef = clef;
      else if (clef === undefined) rest.push(word);
    } else if (name === 'octave') staff.octave = whole(value, 8) ?? staff.octave;
    else if (name === 'transpose' || name === 't') staff.transpose = whole(value, 60) ?? staff.transpose;
    else if (name === 'middle' || name === 'm') {
      const match = /^([A-Ga-g])([,']{0,8})$/.exec(value);
      if (match) staff.middle = abcSteps(match[1]!, match[2]!);
    } else if (name === 'name' || name === 'nm') staff.name = text;
    else if (name === 'subname' || name === 'sname' || name === 'snm') staff.abbreviation = text;
    else rest.push(word);
  }
  return {staff, rest};
}

const LETTERS = 'CDEFGAB';

/** A written note as steps above C0. */
export function abcSteps(letter: string, marks: string): number {
  const upper = letter.toUpperCase();
  let octave = letter === upper ? 4 : 5;
  for (const mark of marks) octave += mark === ',' ? -1 : 1;
  return octave * 7 + LETTERS.indexOf(upper);
}

/** Octaves a clef's middle line is displaced by a `middle=` note; 0 when the two are other letters. */
export function middleOctaves(clef: Clef | undefined, middle: number | undefined): number {
  if (middle === undefined) return 0;
  const sign = clef?.sign ?? 'G';
  if (sign === 'percussion' || sign === 'TAB') return 0;
  const reference = {G: 4 * 7 + 4, F: 3 * 7 + 3, C: 4 * 7}[sign];
  const natural = reference + 2 * (3 - (clef?.line ?? 2));
  const distance = middle - natural;
  return distance % 7 === 0 ? distance / 7 : 0;
}

/** `K:`: a key, staff properties, or both. `key` is absent when the field names none. */
export function parseAbcKey(value: string): {key?: AbcKey; staff: AbcStaffProperties; unknown: boolean} {
  const {staff, rest} = staffWords(fieldWords(value));
  if (rest.length === 0) return {staff, unknown: false, ...(value.trim() ? {} : {key: PLAIN_KEY})};
  const first = rest.shift()!;
  if (/^none$/i.test(first.value)) return {key: PLAIN_KEY, staff, unknown: rest.length > 0};
  // Highland pipes sound F and C sharp; `HP` leaves the signature out of the print only.
  if (/^hp$/i.test(first.value)) return {key: keyFromFifths(2, 'mixolydian'), staff, unknown: false};
  // A lower-case tonic is no standard, but `K:g` and `K:am` are found.
  const match = /^([A-G]|[a-g](?=[#b]?(?:m|min|maj|mix|dor|phr|lyd|loc|ion|aeo|$)))([#b♯♭]?)([A-Za-z]*)(.*)$/.exec(first.value);
  if (!match || first.name !== undefined || first.quoted) return {staff, unknown: true};
  const modeOf = (word: string) => MODES[word === 'M' ? '' : word.toLowerCase().slice(0, 3)];
  let mode = modeOf(match[3]!);
  let unknown = mode === undefined;
  const accidentals = [...(match[4] ? [match[4]] : [])];
  let explicit = false;
  for (const word of rest) {
    if (word.name === undefined && /^exp$/i.test(word.value)) explicit = true;
    else if (word.name === undefined && /^[_=^]/.test(word.value)) accidentals.push(word.value);
    else if (word.name === undefined && match[3] === '' && !explicit && !accidentals.length && modeOf(word.value) && /^[a-z]+$/i.test(word.value)) mode = modeOf(word.value);
    else unknown = true;
  }
  const [offset, name] = mode ?? MODES['']!;
  const sharp = match[2] === '#' || match[2] === '♯' ? 7 : match[2] ? -7 : 0;
  const fifths = FIFTHS_STEPS.indexOf(match[1]!.toUpperCase() as Step) - 1 + sharp + offset;
  const base = keyFromFifths(fifths, name);
  if (!explicit && accidentals.length === 0) return {key: base, staff, unknown};
  const alters: Record<Step, number> = explicit ? signatureAlters(0) : {...base.alters};
  for (const mark of accidentals.join('').matchAll(/(\^\^|\^|__|_|=)([A-Ga-g])/g)) {
    alters[mark[2]!.toUpperCase() as Step] = accidentalAlter(mark[1]!);
  }
  // The same accidentals may be those of a plain signature after all, as in `K:D exp ^f ^c`.
  for (let candidate = -7; candidate <= 7; candidate += 1) {
    const plain = signatureAlters(candidate);
    if (FIFTHS_STEPS.every((step) => plain[step] === alters[step])) {
      return {key: {alters, signature: candidate === fifths ? base.signature : {fifths: candidate}, onNotes: false}, staff, unknown};
    }
  }
  return {key: {alters, signature: base.signature, onNotes: true}, staff, unknown};
}

/** `^` is a sharp, `_` a flat; what lies beyond the double accidentals is one of them. */
export function accidentalAlter(accidental: string): number {
  let alter = 0;
  for (const mark of accidental) alter += mark === '^' ? 1 : mark === '_' ? -1 : 0;
  return Math.max(-2, Math.min(2, alter));
}

/** `V:`: the voice's id and what the field says of its staff. */
export function parseAbcVoice(value: string): {id: string; staff: AbcStaffProperties; unknown: boolean} {
  const match = /^\s*("[^"]*"|\S+)\s*/.exec(value);
  const id = match ? match[1]!.replace(/"/g, '') : '';
  const {staff, rest} = staffWords(fieldWords(value.slice(match?.[0].length ?? 0)));
  // Stem directions, brackets and spacing are print only.
  const print = new Set(['stem', 'stems', 'dyn', 'lyrics', 'gchord', 'gchords', 'merge', 'up', 'down', 'brk', 'brace', 'bracket', 'staffscale', 'stafflines', 'space', 'none']);
  return {id, staff, unknown: rest.some((word) => !print.has((word.name ?? word.value).toLowerCase()))};
}

/** `M:`; undefined for what is no metre. */
export function parseAbcMeter(value: string): AbcMeter | undefined {
  const text = value.trim().replace(/\s+/g, ' ');
  if (text === '' || /^none\b/i.test(text)) return 'none';
  if (text === 'C') return {signature: {numerator: 4, denominator: 4}, grouped: false};
  if (text === 'C|') return {signature: {numerator: 2, denominator: 2}, grouped: false};
  const match = /^\(?\s*(\d{1,4}(?:\s*\+\s*\d{1,4}){0,32})\s*\)?\s*\/\s*(\d{1,4})(?:\s|$)/.exec(text);
  if (!match) return undefined;
  const numerator = match[1]!.split('+').reduce((sum, part) => sum + Number(part), 0);
  const denominator = Number(match[2]);
  return numerator > 0 && denominator > 0 ? {signature: {numerator, denominator}, grouped: match[1]!.includes('+')} : undefined;
}

/** The unit length a metre implies: a sixteenth below 3/4, else an eighth. In quarters. */
export function defaultUnitQuarters(meter: AbcMeter): Rational {
  return meter !== 'none' && meter.signature.numerator / meter.signature.denominator < 0.75 ? new Rational(1, 4) : new Rational(1, 2);
}

/** `L:` in quarters; undefined for what is no length. */
export function parseAbcUnit(value: string): Rational | undefined {
  const match = /^\s*(\d{1,4})(?:\s*\/\s*(\d{1,4}))?\s*$/.exec(value);
  const numerator = Number(match?.[1]);
  const denominator = Number(match?.[2] ?? 1);
  return match && numerator > 0 && denominator > 0 ? new Rational(numerator * 4, denominator) : undefined;
}

export interface AbcTempo { readonly text?: string; readonly beatQuarters?: Rational; readonly perMinute?: number }

/** `Q:` as `1/4=120`, `"Allegro" 3/8=50`, `1/4 3/8=40`, a text alone, or the old `120`, `C=120` and `C3=40`. */
export function parseAbcTempo(value: string, unit: Rational): AbcTempo | undefined {
  const texts: string[] = [];
  const rest = value.replace(/\s+/g, ' ').replace(/"((?:[^"\\]|\\.)*)"?/g, (_, text: string) => { texts.push(decodeAbcText(text)); return ' '; }).trim();
  const text = texts.join(' ').trim() || undefined;
  if (!rest) return text ? {text} : undefined;
  const equals = rest.indexOf('=');
  const left = equals < 0 ? '' : rest.slice(0, equals).trim();
  if (equals < 0 && rest.includes('/')) return text ? {text} : undefined;
  const right = /^\s*(\d{1,5}(?:\.\d{1,12})?)/.exec(rest.slice(equals + 1));
  const perMinute = Number(right?.[1]);
  if (!right || !(perMinute > 0)) return text ? {text} : undefined;
  let beatQuarters = Rational.ZERO;
  const old = /^C\s*(\d{0,3})(?:\/(\d{1,3}))?$/.exec(left);
  if (left === '') beatQuarters = unit;
  else if (old) beatQuarters = unit.mul(new Rational(Number(old[1] || 1), Number(old[2] || 1) || 1));
  else {
    if (!/^\d{1,4}\s*\/\s*\d{1,4}(?:[\s+]+\d{1,4}\s*\/\s*\d{1,4}){0,7}$/.test(left)) return text ? {text} : undefined;
    for (const beat of left.matchAll(/(\d+)\s*\/\s*(\d+)/g)) {
      if (Number(beat[2]) === 0) return text ? {text} : undefined;
      beatQuarters = beatQuarters.add(new Rational(Number(beat[1]) * 4, Number(beat[2])));
    }
  }
  return beatQuarters.gt(Rational.ZERO) ? {text, beatQuarters, perMinute} : text ? {text} : undefined;
}

/** The voices `%%score` or `%%staves` puts in one brace, staff by staff: one instrument. */
export function parseAbcBraces(value: string): string[][][] {
  const braces: string[][][] = [];
  let brace: string[][] | undefined;
  let group: string[] | undefined;
  for (const [token] of value.matchAll(/[{}()[\]|*]|[^\s{}()[\]|*]+/g)) {
    if (token === '{') { if (!brace) braces.push(brace = []); }
    else if (token === '}') brace = group = undefined;
    else if (token === '(') brace?.push(group = []);
    else if (token === ')') group = undefined;
    else if (/^[[\]|*]$/.test(token)) continue;
    else if (group) group.push(token);
    else brace?.push([token]);
  }
  return braces;
}
