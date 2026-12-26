import {
  Duration,
  MeasureId,
  PartId,
  Pitch,
  Rational,
  ScoreBuilder,
  VoiceId,
  type Articulation,
  type BarlineStyle,
  type Clef,
  type Ornament,
  type PartDirection,
  type Score,
  type SlurMark,
  type Step,
  type TupletMark,
} from '../../../core';
import {transposedKey} from '../../../core/query/transposition';
import type {ScoreParseResult} from '../../diagnostics';
import {AbcDiagnostics} from './diagnostics';
import {
  PLAIN_KEY,
  abcSteps,
  accidentalAlter,
  defaultUnitQuarters,
  middleOctaves,
  parseAbcBraces,
  parseAbcKey,
  parseAbcMeter,
  parseAbcTempo,
  parseAbcUnit,
  parseAbcVoice,
  type AbcKey,
  type AbcMeter,
  type AbcStaffProperties,
  type AbcTempo,
} from './fields';
import {
  ABCParseLimitError,
  assertABCInputByteLength,
  resolveABCParseLimits,
  utf8ByteLengthAtMost,
  type ABCParseLimits,
  type ABCParseOptions,
} from './limits';
import {decodeAbcText, withoutAbcComment} from './text';

type Unplaced<T> = T extends unknown ? Omit<T, 'onsetQuarters' | 'staff'> : never;
type Direction = Unplaced<PartDirection>;

interface Tuplet { readonly id: string; readonly actual: number; readonly normal: number; left: number }

/** A note or rest as it is written; its place counts from the start of its bar. */
interface ReadNote {
  readonly rest?: 'shown' | 'hidden';
  readonly step: Step;
  readonly alter: number;
  readonly octave: number;
  /** Sounding minus written pitch, in semitones. */
  readonly transpose: number;
  readonly layer: number;
  readonly bar: number;
  at: Rational;
  /** Length before a tuplet's ratio, in quarters. */
  written: Rational;
  readonly tuplet?: Tuplet;
  tupletMarks?: TupletMark[];
  chord?: boolean;
  grace?: {readonly slash: boolean};
  tieFrom?: ReadNote;
  tied?: boolean;
  linked?: boolean;
  slurs?: SlurMark[];
  articulations?: Articulation[];
  ornaments?: Ornament[];
  lyric?: string;
  /** Place in the score, once the bars are laid out. */
  onset?: Rational;
}

/** A note, a chord or a rest: what lengths, ties and tuplets count. */
interface ReadEvent {
  readonly notes: ReadNote[];
  readonly start: Rational;
  /** Tied notes by letter and octave. */
  readonly ties: Map<string, ReadNote>;
  allTied: boolean;
}

interface ReadBar {
  readonly notes: ReadNote[];
  length: Rational;
  key?: AbcKey;
  meter?: AbcMeter;
  rehearsal?: string;
  repeatStart?: boolean;
  /** How often the passage that ends here is played; absent without a repeat sign. */
  repeatTimes?: number;
  startStyle?: BarlineStyle;
  endStyle?: BarlineStyle;
  /** The endings that begin with this bar. */
  volta?: readonly number[];
  readonly tempos: {at: Rational; tempo: AbcTempo}[];
  readonly directions: {at: Rational; direction: Direction}[];
  readonly clefs: {at: Rational; clef: Clef}[];
}

interface Decorations { articulations: Articulation[]; ornaments: Ornament[] }

interface Voice {
  readonly id: string;
  /** Whether a `V:` names it; music without one is the voice `1`. */
  declared: boolean;
  name?: string;
  abbreviation?: string;
  program?: number;
  channel?: number;
  readonly drums: Map<number, number>;
  staff: AbcStaffProperties;
  midiTranspose: number;
  key: AbcKey;
  meter: AbcMeter;
  unit: Rational;
  readonly bars: ReadBar[];
  bar: ReadBar;
  /** What a field in the middle of a bar changes from the next bar on. */
  next: Pick<ReadBar, 'key' | 'meter' | 'rehearsal'>;
  /** Whether notes of this bar stand behind such a field. */
  moved?: boolean;
  layer: number;
  cursor: Rational;
  length: Rational;
  readonly accidentals: Map<string, number>;
  /** The last event of each overlay layer; ties go on from it. */
  readonly layers: Map<number, ReadEvent>;
  last?: ReadEvent;
  /** Grace notes tied to the note behind them, by letter and octave. */
  readonly graceTies: Map<string, ReadNote>;
  /** The other half of a broken rhythm, for the next event. */
  broken?: Rational;
  tuplet?: Tuplet;
  grace?: {readonly slash: boolean};
  /** Slurs opened and waiting for their first note, and those open since. */
  slurStarts: number;
  readonly slurs: {number: number; note: ReadNote; mark: SlurMark}[];
  decorations: Decorations;
  directions: Direction[];
  wedge: boolean;
  written: boolean;
  barred: boolean;
  /** Notes since the last lyrics, and those the last lyrics were laid under. */
  lyricNotes: ReadNote[];
  lyricLine?: ReadNote[];
}

const ACCIDENTAL = /[_=^]/;
const NOTE = /([A-Ga-g])([',]*)(\d*)(\/*)(\d*)/y;
const REST = /([zxZX])(\d*)(\/*)(\d*)/y;
const LENGTH = /(\d*)(\/*)(\d*)/y;
const TUPLET = /\((\d{1,2})(?::(\d{0,2}))?(?::(\d{0,2}))?/y;
const FIELD = /^\s*([A-Za-z]):(?![|:])/;
const INLINE_FIELD = /\[([A-Za-z]):([^\]]*)\]?/y;
const ENDINGS = /[ \t]{0,8}(\d{1,2}(?:[,-]\d{1,2}){0,15})/y;

const ARTICULATIONS: ReadonlyMap<string, Articulation> = new Map(Object.entries<Articulation>({
  staccato: 'staccato', accent: 'accent', '>': 'accent', emphasis: 'accent', tenuto: 'tenuto', marcato: 'marcato', '^': 'marcato', wedge: 'staccatissimo',
}));
const ORNAMENTS: ReadonlyMap<string, Ornament> = new Map(Object.entries<Ornament>({
  trill: 'trill', 'trill(': 'trill', mordent: 'mordent', lowermordent: 'mordent', turn: 'turn', fermata: 'fermata', invertedfermata: 'fermata',
}));
const DYNAMICS = new Set(['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'sfp', 'fp', 'rfz', 'fz']);
const WEDGES: ReadonlyMap<string, 'crescendo' | 'diminuendo' | 'stop'> = new Map(Object.entries({
  'crescendo(': 'crescendo', '<(': 'crescendo', 'crescendo)': 'stop', '<)': 'stop',
  'diminuendo(': 'diminuendo', '>(': 'diminuendo', 'diminuendo)': 'stop', '>)': 'stop',
} as const));
/** Marks of the road through a piece. They are shown; the Score model has no jumps to play. */
const JUMPS: ReadonlyMap<string, string> = new Map(Object.entries({
  segno: 'Segno', coda: 'Coda', fine: 'Fine', FINE: 'Fine', 'D.C.': 'D.C.', dacapo: 'D.C.', 'D.S.': 'D.S.', dacoda: 'To Coda',
  'D.C.alcoda': 'D.C. al Coda', 'D.C.alfine': 'D.C. al Fine', 'D.S.alcoda': 'D.S. al Coda', 'D.S.alfine': 'D.S. al Fine',
}));
/** The letters and signs that stand for a decoration unless `U:` says otherwise. */
const SYMBOLS: Readonly<Record<string, string>> = {
  '.': 'staccato', '~': 'roll', H: 'fermata', L: 'accent', M: 'lowermordent', O: 'coda', P: 'uppermordent', S: 'segno', T: 'trill', u: 'upbow', v: 'downbow',
};
const DEFAULT_NORMAL: Readonly<Record<number, number>> = {2: 3, 3: 2, 4: 3, 6: 2, 8: 3};
/** Bars a voice may be barred otherwise than the others before it is taken to be a mistake. */
const RESYNC_BARS = 8;
/** Channel 10 of General MIDI, counted from 0. */
const DRUM_CHANNEL = 9;
/** More than any score has; what a field says is told to every voice. */
const MAX_VOICES = 256;

const newBar = (): ReadBar => ({notes: [], length: Rational.ZERO, tempos: [], directions: [], clefs: []});
const later = (a: Rational, b: Rational) => (a.lt(b) ? b : a);
const lengthOf = (note: ReadNote) => (note.tuplet ? note.written.mul(new Rational(note.tuplet.normal, note.tuplet.actual)) : note.written);

/**
 * Parse a tune of ABC notation into a `Score`. A source with several tunes
 * gives the first; {@link parseABCDetailed} says what was not kept.
 */
export function parseABC(abc: string, options: ABCParseOptions = {}): Score {
  return parseABCDetailed(abc, options).score;
}

/**
 * Parse the first tune of an ABC 2.1 source: its voices as parts, its written
 * bars as measures. What the Score model has no place for is named in the
 * diagnostics.
 */
export function parseABCDetailed(abc: string, options: ABCParseOptions = {}): ScoreParseResult {
  if (typeof abc !== 'string') throw new TypeError('ABC input must be a string');
  const limits = resolveABCParseLimits(options);
  assertABCInputByteLength(utf8ByteLengthAtMost(abc, limits.maxInputBytes), limits);
  return new AbcReader(limits).read(abc);
}

class AbcReader {
  private readonly diagnostics = new AbcDiagnostics();
  private readonly voices = new Map<string, Voice>();
  private readonly symbols = new Map(Object.entries(SYMBOLS));
  /** The drums `%%MIDI drummap` gives to places on the staff, as steps above C0: for all voices that say nothing else. */
  private readonly drums = new Map<number, number>();
  private readonly channelPrograms = new Map<number, number>();
  private readonly metadata: {title?: string; composer?: string; lyricist?: string; copyright?: string; source?: string} = {};
  private voice?: Voice;
  private inHeader = true;
  /** Whether the body has named a voice: until then its fields are for all. */
  private voiceNamed = false;
  private key: AbcKey = PLAIN_KEY;
  private meter: AbcMeter = {signature: {numerator: 4, denominator: 4}, grouped: false};
  private unit?: Rational;
  private staff: AbcStaffProperties = {};
  /** What `%%MIDI transpose` says before a voice is named: a voice may say another. */
  private midiTranspose = 0;
  private tempo?: string;
  private braces: string[][][] = [];
  private accidentalScope: 'pitch' | 'octave' | 'not' = 'pitch';
  private tokens = 0;
  private tuplets = 0;
  private free = false;
  /** Blocks of directives without an end, so that it is looked for once. */
  private readonly openBlocks = new Set<string>();

  constructor(private readonly limits: ABCParseLimits) {}

  read(source: string): ScoreParseResult {
    const lines = source.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
    const first = lines.findIndex((line) => /^\s*X:/.test(line));
    for (let index = 0; index < first; index += 1) index = this.fileHeaderLine(lines, index);
    this.tune(lines, Math.max(0, first));
    try {
      return {score: this.build(), diagnostics: this.diagnostics.toArray()};
    } catch (error) {
      if (error instanceof RangeError && /^Rational overflow/.test(error.message)) throw tooFine();
      throw error;
    }
  }

  // --- Lines ---

  /** Before the first `X:` a file may set what holds for all its tunes. */
  private fileHeaderLine(lines: readonly string[], index: number): number {
    const line = lines[index]!;
    const text = line.trimStart();
    if (text.startsWith('%%')) return this.directiveLines(lines, index);
    if (text.startsWith('%')) this.comment();
    else {
      const field = /^([LMUI]):(.*)$/.exec(withoutAbcComment(text));
      if (field) this.field(field[1]!, field[2]!.trim());
    }
    return index;
  }

  private tune(lines: readonly string[], start: number): void {
    let index = start;
    let numbered = false;
    let history = false;
    /** The line that ends the header, looked for once. */
    let key: number | undefined;
    this.openBlocks.clear();
    for (; index < lines.length; index += 1) {
      const line = lines[index]!;
      const text = line.trimStart();
      if (text === '') {
        // An empty line ends a tune. Some files have one in the header, or between lines of music.
        if (this.inHeader) continue;
        while (index + 1 < lines.length && lines[index + 1]!.trim() === '') index += 1;
        if (!continuesTune(lines[index + 1] ?? '')) break;
        this.diagnostics.add('abc-empty-lines-inside-tune', 'Empty lines end a tune in ABC; music follows these, and it was read as the same tune', {severity: 'info'});
        continue;
      }
      if (text.startsWith('%%')) { index = this.directiveLines(lines, index); continue; }
      if (text[0] === '%') { this.comment(); continue; }
      const code = withoutAbcComment(line);
      if (code.length < line.length) this.comment();
      const field = FIELD.exec(code);
      history = field ? field[1] === 'H' : history;
      if (!field) {
        if (code.trimStart().startsWith('+:')) continue;
        // Before `+:` a history went on over the lines behind its `H:`; music cannot begin before `K:`.
        if (history && this.inHeader) {
          key ??= lines.findIndex((next, at) => at > index && /^\s*[KX]:/.test(next));
          if (/^\s*K:/.test(lines[key] ?? '')) continue;
        }
        if (this.inHeader) this.endHeader();
        try {
          this.music(code);
        } catch (error) {
          if (error instanceof RangeError && /^Rational overflow/.test(error.message)) throw tooFine();
          throw error;
        }
        continue;
      }
      if (field[1] === 'X') {
        if (numbered) break;
        numbered = true;
        continue;
      }
      const value = [code.slice(field[0].length).trim()];
      while (/^\s*\+:/.test(lines[index + 1] ?? '')) value.push(withoutAbcComment(lines[index += 1]!).trimStart().slice(2).trim());
      this.field(field[1]!, value.join(' '));
    }
    let others = 0;
    for (; index < lines.length; index += 1) if (/^\s*X:/.test(lines[index]!)) others += 1;
    if (others > 0) {
      this.diagnostics.add('abc-additional-tunes-ignored', `The source holds ${others + 1} tunes; only the first was read`);
    }
  }

  /** A `%%` line; returns the last line of the block it begins. */
  private directiveLines(lines: readonly string[], index: number): number {
    const text = withoutAbcComment(lines[index]!.trimStart().slice(2)).trim();
    const block = /^begin([a-z]{2,12})\b/.exec(text);
    if (!block) { if (text) this.directive(text); return index; }
    this.directiveIgnored(text);
    if (this.openBlocks.has(block[1]!)) return index;
    const end = new RegExp(`^\\s*%%end${block[1]}\\b`);
    for (let last = index + 1; last < lines.length; last += 1) {
      if (end.test(lines[last]!)) return last;
      // A block that is not closed must not swallow the tune behind it.
      if (/^\s*X:/.test(lines[last]!)) break;
    }
    this.openBlocks.add(block[1]!);
    return index;
  }

  private comment(): void {
    this.diagnostics.add('abc-comments-ignored', 'Comments are not kept', {severity: 'info'});
  }

  private directiveIgnored(text: string): void {
    this.diagnostics.add('abc-directives-ignored', 'Directives for printing and playing programs were not used', {detail: /^(?:MIDI +)?\S+/.exec(text)?.[0]});
  }

  /** `%%name value`, also written `I:name value`. */
  private directive(text: string): void {
    const [name, ...words] = text.split(/\s+/);
    const numbers = words.slice(1).filter((word) => /^-?\d{1,3}$/.test(word)).map(Number);
    if ((name === 'score' || name === 'staves') && this.braces.length === 0) {
      this.braces = parseAbcBraces(text.slice(name.length));
      return;
    }
    if (name === 'propagate-accidentals' && /^(not|octave|pitch)$/.test(words[0] ?? '')) {
      this.accidentalScope = words[0] as 'not' | 'octave' | 'pitch';
      return;
    }
    if (name === 'MIDI' && numbers.length > 0) {
      const voice = this.inHeader && this.voices.size === 0 ? undefined : this.currentVoice();
      const value = numbers[numbers.length - 1]!;
      if (words[0] === 'program' && value >= 0 && value <= 127) {
        if (numbers.length > 1) {
          if (!this.channelPrograms.has(numbers[0]!)) this.channelPrograms.set(numbers[0]!, value);
          return;
        }
        if (!voice) { this.channelPrograms.set(0, value); return; }
        if (voice.program === undefined || !voice.written) { voice.program = value; return; }
        if (voice.program === value) return;
      } else if (words[0] === 'channel' && voice && value >= 1 && value <= 16) {
        voice.channel ??= value - 1;
        return;
      } else if (words[0] === 'drummap' && value >= 0 && value <= 127) {
        const place = /^([A-Ga-g])([,']{0,8})$/.exec(words[1] ?? '');
        if (place) {
          const steps = abcSteps(place[1]!, place[2]!);
          voice?.drums.set(steps, value);
          if (!this.drums.has(steps)) this.drums.set(steps, value);
          return;
        }
      } else if (words[0] === 'transpose' && Math.abs(value) <= 60) {
        if (voice) voice.midiTranspose = value;
        else this.midiTranspose = value;
        return;
      }
    }
    this.directiveIgnored(text);
  }

  // --- Fields ---

  private field(name: string, value: string): void {
    switch (name) {
      case 'K': return this.keyField(value);
      case 'M': return this.meterField(value);
      case 'L': {
        const unit = parseAbcUnit(value);
        if (!unit) return this.invalidField(name, value);
        this.unit = this.inHeader ? unit : this.unit;
        for (const voice of this.fieldVoices()) voice.unit = unit;
        return;
      }
      case 'Q':
        if (this.inHeader) this.tempo = value;
        else this.tempoField(this.currentVoice(), value);
        return;
      case 'V': return this.voiceField(value);
      case 'P':
        if (this.inHeader) {
          this.diagnostics.add('abc-part-order-ignored', 'The order of parts is not played; the parts stand as they are written', {detail: value});
          return;
        }
        for (const voice of this.fieldVoices()) this.atBar(voice, {rehearsal: decodeAbcText(value)});
        return;
      case 'T':
        if (!this.inHeader) this.currentVoice().directions.push({kind: 'words', text: decodeAbcText(value), placement: 'above', fontWeight: 'bold'});
        else if (this.metadata.title === undefined) this.metadata.title = decodeAbcText(value);
        else this.textIgnored(name);
        return;
      case 'C': return this.composerField(value);
      case 'S':
        if (this.metadata.source === undefined) this.metadata.source = decodeAbcText(value);
        else this.textIgnored(name);
        return;
      case 'w': return this.lyrics(value);
      case 'U': {
        const symbol = /^([.~H-Wh-w])\s*=?\s*[!+"]?([^!+"]*)/.exec(value);
        if (!symbol) return this.invalidField(name, value);
        this.symbols.set(symbol[1]!, symbol[2]!.trim());
        return;
      }
      case 'I': return this.directive(value);
      case 'm':
        this.diagnostics.add('abc-macros-ignored', 'Macros are not carried out; the notes stand as they are written');
        return;
      default: this.textIgnored(name);
    }
  }

  private textIgnored(name: string): void {
    this.diagnostics.add('abc-text-fields-ignored', 'Text fields the Score model has no place for were not kept', {detail: `${name}:`, severity: 'info'});
  }

  private invalidField(name: string, value: string): void {
    this.diagnostics.add('abc-invalid-fields-ignored', 'Fields that cannot be read were passed over', {detail: `${name}:${value}`});
  }

  private composerField(value: string): void {
    const match = /^(words and music|music and words|words|text|lyrics|music|copyright)\s*(?:by\b)?\s*:?\s*(?=\S)/i.exec(value);
    const kind = match && /[:]|by/i.test(match[0]) ? match[1]!.toLowerCase() : '';
    const text = decodeAbcText(kind ? value.slice(match![0].length) : value);
    if (!text) return;
    if (kind === 'copyright') this.metadata.copyright ??= text;
    else if (kind === 'words' || kind === 'text' || kind === 'lyrics') this.metadata.lyricist = joined(this.metadata.lyricist, text);
    else {
      this.metadata.composer = joined(this.metadata.composer, text);
      if (kind.includes('words')) this.metadata.lyricist = joined(this.metadata.lyricist, text);
    }
  }

  private keyField(value: string): void {
    const {key, staff, unknown} = parseAbcKey(value);
    if (unknown) this.invalidField('K', value);
    if (key?.onNotes) {
      this.diagnostics.add('abc-key-accidentals-on-notes', 'The key signature has accidentals of its own; the Score model holds the nearest plain signature, and the notes sound as written', {detail: value, severity: 'info'});
    }
    if (this.inHeader) {
      if (key) this.key = key;
      this.staff = {...this.staff, ...staff};
      this.endHeader();
      return;
    }
    for (const voice of this.fieldVoices()) {
      if (key) { voice.key = key; this.atBar(voice, {key}); }
      this.changeStaff(voice, staff);
    }
  }

  private meterField(value: string): void {
    const meter = parseAbcMeter(value);
    if (!meter) return this.invalidField('M', value);
    if (meter === 'none') this.free = true;
    else if (meter.grouped) {
      this.diagnostics.add('abc-meter-grouping-ignored', 'The groups of a compound metre were added up', {detail: value, severity: 'info'});
    }
    if (this.inHeader) { this.meter = meter; return; }
    for (const voice of this.fieldVoices()) { voice.meter = meter; this.atBar(voice, {meter}); }
  }

  private tempoField(voice: Voice, value: string): void {
    const tempo = parseAbcTempo(value, voice.unit);
    if (tempo) voice.bar.tempos.push({at: voice.cursor, tempo});
    else this.invalidField('Q', value);
  }

  private voiceField(value: string): void {
    const {id, staff, unknown} = parseAbcVoice(value);
    if (id === '' || id === '*') return this.invalidField('V', value);
    if (unknown) this.invalidField('V', value);
    let voice = this.voices.get(id);
    if (!voice) voice = this.addVoice(id, true);
    voice.declared = true;
    this.changeStaff(voice, staff);
    this.voice = voice;
    this.voiceNamed = !this.inHeader;
  }

  /** The voices a field outside a voice line speaks for: all of them until the body names one or has music. */
  private fieldVoices(): Voice[] {
    if (this.inHeader) return [];
    const voice = this.currentVoice();
    return this.voiceNamed || voice.written ? [voice] : [...this.voices.values()];
  }

  /** Key, metre and mark of a bar; the Score model has them at barlines only. */
  private atBar(voice: Voice, change: Voice['next']): void {
    if (voice.cursor.isZero() && voice.layer === 0) { Object.assign(voice.bar, change); return; }
    Object.assign(voice.next, change);
  }

  private changeStaff(voice: Voice, change: AbcStaffProperties): void {
    const {name, abbreviation, ...staff} = change;
    if (name !== undefined) voice.name ??= name;
    if (abbreviation !== undefined) voice.abbreviation ??= abbreviation;
    voice.staff = {...voice.staff, ...staff};
    if (staff.clef && !this.inHeader) voice.bar.clefs.push({at: voice.cursor, clef: staff.clef});
  }

  /** `K:` ends the header: what it says holds for every voice that says nothing else. */
  private endHeader(): void {
    this.inHeader = false;
    // A line of the header after a V: speaks of that voice; the music begins with the first one.
    this.voice = undefined;
    this.unit ??= defaultUnitQuarters(this.meter);
    for (const voice of this.voices.values()) this.beginVoice(voice);
  }

  private addVoice(id: string, declared: boolean): Voice {
    this.countToken();
    if (this.voices.size >= MAX_VOICES) throw new ABCParseLimitError(`ABC resource limit exceeded: more than ${MAX_VOICES} voices`);
    const voice: Voice = {
      id, declared, staff: {}, midiTranspose: this.midiTranspose, key: this.key, meter: this.meter, unit: this.unit ?? new Rational(1, 2),
      bars: [], bar: newBar(), next: {}, layer: 0, cursor: Rational.ZERO, length: Rational.ZERO, accidentals: new Map(), layers: new Map(), graceTies: new Map(), drums: new Map(),
      slurStarts: 0, slurs: [], decorations: {articulations: [], ornaments: []}, directions: [], wedge: false,
      written: false, barred: false, lyricNotes: [],
    };
    this.voices.set(id, voice);
    if (!this.inHeader) this.beginVoice(voice);
    return voice;
  }

  private beginVoice(voice: Voice): void {
    voice.key = this.key;
    voice.meter = this.meter;
    voice.unit = this.unit!;
    voice.staff = {...this.staff, ...voice.staff};
    voice.bar.key = this.key;
    voice.bar.meter = this.meter;
    if (voice.staff.clef) voice.bar.clefs.push({at: Rational.ZERO, clef: voice.staff.clef});
  }

  /** The voice that is written now: the first declared one, or one without a name. */
  private currentVoice(): Voice {
    return this.voice ??= this.voices.values().next().value ?? this.addVoice('1', false);
  }

  private countToken(): void {
    this.tokens += 1;
    if (this.tokens > this.limits.maxTokens) {
      throw new ABCParseLimitError(`ABC resource limit exceeded: token count is greater than maxTokens (${this.limits.maxTokens.toLocaleString()})`);
    }
  }

  // --- Music ---

  private skipped(what: string): void {
    this.diagnostics.add('abc-syntax-skipped', 'Characters that are no ABC music were passed over', {detail: what});
  }

  private music(line: string): void {
    let at = 0;
    while (at < line.length) {
      const voice = this.currentVoice();
      const char = line[at]!;
      if (ACCIDENTAL.test(char) || /[A-Ga-g]/.test(char)) at = this.note(voice, line, at);
      else if (/[\s`\\$]/.test(char)) at += 1;
      else if (char === '|' || char === ':' || (char === '.' && line[at + 1] === '|')) at = this.barline(voice, line, at);
      else if (char === '[') at = this.bracket(voice, line, at);
      else if (/[zxZX]/.test(char)) at = this.rest(voice, line, at);
      else if (char === 'y') { at += 1; while (/[\d/]/.test(line[at] ?? '')) at += 1; }
      else if (char === '-') { if (voice.grace) this.tieGrace(voice); else this.tie(voice.last); at += 1; }
      else if (char === '>' || char === '<') at = this.brokenRhythm(voice, line, at);
      else if (char === '(') at = this.open(voice, line, at);
      else if (char === ')') { this.closeSlur(voice); at += 1; }
      else if (char === '{') {
        const slash = line[at + 1] === '/';
        voice.grace = {slash};
        at += slash ? 2 : 1;
      } else if (char === '}') { voice.grace = undefined; at += 1; }
      else if (char === '"') at = this.quoted(voice, line, at);
      else if (char === '!' || char === '+') at = this.decoration(voice, line, at);
      else if (char === '&') { this.overlay(voice); at += 1; }
      else if (/[.~H-Wh-w]/.test(char)) { this.symbol(voice, char); at += 1; }
      else {
        // `*`, `;`, `?`, `@` and `#` are reserved: programs should pass over them.
        if (!/[*;?@#]/.test(char)) this.skipped(char);
        at += 1;
      }
    }
    // Grace notes are written on one line, so a brace left open cannot swallow the next.
    if (this.voice) this.voice.grace = undefined;
  }

  /** A length as multiplier, slashes and divisor: `3/2`, `/`, `//`, `3/`. */
  private factor(multiplier: string, slashes: string, divisor: string): Rational {
    const numerator = multiplier === '' ? 1 : Number(multiplier);
    const explicit = divisor === '' ? 1 : Number(divisor);
    const halvings = slashes.length - (divisor === '' ? 0 : 1);
    const denominator = slashes === '' ? 1 : (explicit || 1) * 2 ** halvings;
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
      throw new Error('Invalid ABC duration: its numbers exceed the safe integer range');
    }
    return new Rational(numerator, denominator);
  }

  private within(quarters: Rational): Rational {
    if (quarters.toFloat() > this.limits.maxDurationQuarters) {
      throw new ABCParseLimitError(
        `ABC resource limit exceeded: note duration is ${quarters.toFloat()} quarter notes (maxDurationQuarters is ${this.limits.maxDurationQuarters})`,
      );
    }
    return quarters;
  }

  /** One note at `at`, or a row of accidentals without one. */
  private pitch(voice: Voice, line: string, at: number): {end: number; note?: ReadNote; length: Rational} {
    let end = at;
    // Accidentals without a letter are taken as one row: looked at from each of its signs, a long one takes minutes.
    while (ACCIDENTAL.test(line[end] ?? '')) end += 1;
    const accidentals = line.slice(at, end);
    if (accidentals && /[\d/]/.test(line[end] ?? '')) {
      const fraction = /^\d{0,2}\/?\d{0,2}(?=[A-Ga-g])/.exec(line.slice(end, end + 6));
      if (fraction) {
        this.diagnostics.add('abc-microtones-rounded', 'Accidentals smaller or larger than a semitone were read as whole semitones');
        end += fraction[0].length;
      }
    }
    NOTE.lastIndex = end;
    const match = NOTE.exec(line);
    if (!match) {
      this.skipped(accidentals.slice(0, 4));
      return {end, length: Rational.ZERO};
    }
    this.countToken();
    const [, letter, marks, multiplier, slashes, divisor] = match;
    const step = letter!.toUpperCase() as Step;
    let octave = letter === step ? 4 : 5;
    for (const mark of marks!) octave += mark === ',' ? -1 : 1;
    const {clef, middle, transpose = 0} = voice.staff;
    const displaced = middleOctaves(clef, middle);
    const sounding = octave + (voice.staff.octave ?? 0) + (clef?.octaveChange ?? 0) - displaced;
    const scope = this.accidentalScope === 'octave' ? `${step}${octave}` : step;
    let alter: number;
    if (accidentals) {
      alter = accidentalAlter(accidentals);
      if (this.accidentalScope !== 'not') voice.accidentals.set(scope, alter);
    } else {
      // A tie brings its note's accidental along, over a barline too, but for that note only.
      const tied = voice.grace ? undefined : voice.layers.get(voice.layer)?.ties.get(`${step}${sounding}`);
      alter = tied?.alter ?? voice.accidentals.get(scope) ?? voice.key.alters[step];
    }
    const note: ReadNote = {
      step, alter,
      octave: sounding,
      transpose: transpose + voice.midiTranspose + 12 * displaced,
      layer: voice.layer, bar: voice.bars.length, at: voice.cursor, written: Rational.ZERO, tuplet: voice.grace ? undefined : voice.tuplet,
    };
    const midi = (note.octave + 1) * 12 + Pitch.STEP_TO_SEMITONE[step] + alter;
    const length = this.factor(multiplier!, slashes!, divisor!);
    if (midi < 0 || midi > 127 || midi + note.transpose < 0 || midi + note.transpose > 127) {
      this.diagnostics.add('abc-notes-out-of-range', 'Notes outside the MIDI range were read as rests', {location: this.location(voice)});
      return {end: NOTE.lastIndex, note: {...note, rest: 'shown'}, length};
    }
    return {end: NOTE.lastIndex, note, length};
  }

  private note(voice: Voice, line: string, at: number): number {
    const {end, note, length} = this.pitch(voice, line, at);
    if (note) this.addEvent(voice, [note], [length]);
    return end;
  }

  private rest(voice: Voice, line: string, at: number): number {
    REST.lastIndex = at;
    const [, letter, multiplier, slashes, divisor] = REST.exec(line)!;
    const end = REST.lastIndex;
    const factor = this.factor(multiplier!, slashes!, divisor!);
    const rest = letter!.toLowerCase() === 'x' ? 'hidden' as const : 'shown' as const;
    const add = (length: Rational) => {
      this.countToken();
      this.addEvent(voice, [{rest, step: 'B', alter: 0, octave: 4, transpose: 0, layer: voice.layer, bar: voice.bars.length, at: voice.cursor, written: Rational.ZERO, tuplet: voice.tuplet}], [length]);
    };
    if (letter === 'z' || letter === 'x') { add(factor); return end; }
    // `Z4` is four bars of rest, each as long as the metre says.
    const bars = slashes ? 1 : factor.num;
    if (bars > this.limits.maxMeasures) throw this.tooManyMeasures(bars);
    const {numerator, denominator} = voice.meter === 'none' ? {numerator: 4, denominator: 4} : voice.meter.signature;
    const length = new Rational(4 * numerator, denominator).div(voice.unit);
    for (let index = 0; index < bars; index += 1) {
      if (index > 0) this.endBar(voice);
      add(length);
    }
    return end;
  }

  /** Put a note, chord or rest at the cursor and move on by the length of its first note. */
  private addEvent(voice: Voice, notes: ReadNote[], lengths: Rational[]): void {
    if (voice.grace) {
      if (notes[0]!.rest) { this.skipped('z'); return; }
      notes.forEach((note, index) => { note.grace = voice.grace; note.chord = index > 0 || undefined; voice.bar.notes.push(note); });
      return;
    }
    if (lengths[0]!.isZero()) { this.skipped('0'); return; }
    if (!voice.moved && Object.keys(voice.next).length) {
      voice.moved = true;
      this.diagnostics.add('abc-mid-bar-change-moved', 'A key, a metre or a mark inside a bar was moved to the next barline, where the Score model has them');
    }
    const {broken, tuplet} = voice;
    voice.broken = undefined;
    const previous = voice.layers.get(voice.layer);
    const event: ReadEvent = {notes, start: voice.cursor, ties: new Map(), allTied: false};
    notes.forEach((note, index) => {
      const length = lengths[index]!.isZero() ? lengths[0]! : lengths[index]!;
      note.written = this.within(voice.unit.mul(broken ? length.mul(broken) : length));
      if (index > 0) note.chord = true;
      let tied = previous?.ties.get(tieKey(note));
      if (!tied || tied.linked) tied = voice.graceTies.get(tieKey(note));
      if (tied && !note.rest && tied.alter === note.alter && !tied.linked) { note.tieFrom = tied; tied.linked = true; }
      voice.bar.notes.push(note);
    });
    voice.graceTies.clear();
    const [first] = notes;
    if (!first!.rest || voice.decorations.ornaments.includes('fermata')) {
      if (voice.decorations.articulations.length) first!.articulations = [...new Set(voice.decorations.articulations)];
      if (voice.decorations.ornaments.length) first!.ornaments = [...new Set(voice.decorations.ornaments)];
    }
    voice.decorations = {articulations: [], ornaments: []};
    for (const direction of voice.directions) voice.bar.directions.push({at: voice.cursor, direction});
    voice.directions = [];
    for (; voice.slurStarts > 0; voice.slurStarts -= 1) this.startSlur(voice, first!);
    if (tuplet) {
      if (voice.last?.notes[0]?.tuplet !== tuplet) (first!.tupletMarks ??= []).push({type: 'start'});
      tuplet.left -= 1;
      if (tuplet.left === 0) { (first!.tupletMarks ??= []).push({type: 'stop'}); voice.tuplet = undefined; }
    }
    if (!first!.rest && voice.layer === 0) voice.lyricNotes.push(first!);
    voice.last = event;
    voice.layers.set(voice.layer, event);
    voice.written = true;
    this.advance(voice, event);
  }

  private advance(voice: Voice, event: ReadEvent): void {
    voice.cursor = event.start.add(lengthOf(event.notes[0]!));
    voice.length = later(voice.length, voice.cursor);
  }

  private tie(event: ReadEvent | undefined): void {
    if (!event || event.allTied) return;
    event.allTied = true;
    for (const note of event.notes) if (!note.rest) { note.tied = true; event.ties.set(tieKey(note), note); }
  }

  /** A tie behind a grace note or chord leads to the note that follows the grace notes. */
  private tieGrace(voice: Voice): void {
    const {notes} = voice.bar;
    let index = notes.length - 1;
    while (notes[index]?.grace && notes[index]!.chord) index -= 1;
    for (const note of notes.slice(Math.max(0, index))) if (note.grace === voice.grace) this.holdGrace(voice, note);
  }

  private holdGrace(voice: Voice, note: ReadNote): void {
    note.tied = true;
    voice.graceTies.set(tieKey(note), note);
  }

  private brokenRhythm(voice: Voice, line: string, at: number): number {
    let end = at;
    while (line[end] === line[at]) end += 1;
    const count = Math.min(end - at, 4);
    const event = voice.last;
    // The length of the bar so far is that of the overlay's longest layer, so only a lengthened one can change it.
    if (!event || voice.broken || !event.start.add(lengthOf(event.notes[0]!)).eq(voice.cursor)) { this.skipped(line.slice(at, at + count)); return end; }
    const short = new Rational(1, 2 ** count);
    const long = new Rational(2 ** (count + 1) - 1, 2 ** count);
    const [mine, others] = line[at] === '>' ? [long, short] : [short, long];
    const longest = voice.length.eq(voice.cursor);
    for (const note of event.notes) note.written = this.within(note.written.mul(mine));
    voice.broken = others;
    const graces = voice.cursor;
    voice.cursor = event.start.add(lengthOf(event.notes[0]!));
    // Grace notes may stand before the sign, as in `A{g}<B`: they go with the note behind it.
    for (let index = voice.bar.notes.length - 1; index >= 0 && voice.bar.notes[index]!.grace && voice.bar.notes[index]!.at.eq(graces); index -= 1) {
      voice.bar.notes[index]!.at = voice.cursor;
    }
    voice.length = longest && line[at] === '<' ? this.barLength(voice) : later(voice.length, voice.cursor);
    return end;
  }

  /** The bar's length when its last event has become shorter: that of its other layers, or up to here. */
  private barLength(voice: Voice): Rational {
    let length = voice.cursor;
    if (voice.layer > 0) for (const [layer, event] of voice.layers) {
      if (layer !== voice.layer && event.notes[0]!.bar === voice.bars.length) length = later(length, event.start.add(lengthOf(event.notes[0]!)));
    }
    return length;
  }

  /** `(` begins a slur, or with a number a tuplet. */
  private open(voice: Voice, line: string, at: number): number {
    TUPLET.lastIndex = at;
    const match = TUPLET.exec(line);
    if (!match) { voice.slurStarts += 1; return at + 1; }
    const actual = Number(match[1]);
    const compound = voice.meter !== 'none' && [6, 9, 12].includes(voice.meter.signature.numerator);
    const normal = Number(match[2]) || (DEFAULT_NORMAL[actual] ?? (compound ? 3 : 2));
    const count = Number(match[3]) || actual;
    if (actual < 1) this.skipped(match[0]);
    else {
      if (voice.tuplet) this.endTuplet(voice);
      this.tuplets += 1;
      voice.tuplet = {id: `tuplet-${this.tuplets}`, actual, normal, left: count};
    }
    return TUPLET.lastIndex;
  }

  /** A tuplet that ends before its count is full stops at its last note. */
  private endTuplet(voice: Voice): void {
    const last = voice.last?.notes[0];
    if (last?.tuplet && last.tuplet === voice.tuplet) (last.tupletMarks ??= []).push({type: 'stop'});
    voice.tuplet = undefined;
  }

  private startSlur(voice: Voice, note: ReadNote): void {
    let number = 1;
    while (voice.slurs.some((slur) => slur.number === number)) number += 1;
    if (number > 6) { this.unmatched('slur'); return; }
    const mark: SlurMark = {type: 'start', number};
    (note.slurs ??= []).push(mark);
    voice.slurs.push({number, note, mark});
  }

  private closeSlur(voice: Voice): void {
    if (voice.slurStarts > 0) { voice.slurStarts -= 1; return; }
    const note = voice.last?.notes[0];
    // In `(ab(c)de)` the second slur begins at `c`, and it is the first that ends there.
    const slur = [...voice.slurs].reverse().find((each) => each.note !== note) ?? voice.slurs[voice.slurs.length - 1];
    if (!slur || !note) { this.unmatched('slur'); return; }
    voice.slurs.splice(voice.slurs.indexOf(slur), 1);
    if (slur.note === note) { note.slurs = note.slurs?.filter((mark) => mark !== slur.mark); return; }
    (note.slurs ??= []).push({type: 'stop', number: slur.number});
  }

  private unmatched(what: string): void {
    this.diagnostics.add('abc-unmatched-marks-ignored', 'Ties and slurs without their other end were dropped', {detail: what, severity: 'info'});
  }

  private overlay(voice: Voice): void {
    voice.layer += 1;
    voice.cursor = Rational.ZERO;
    voice.accidentals.clear();
    voice.graceTies.clear();
    voice.broken = undefined;
    voice.last = undefined;
    if (voice.tuplet) this.endTuplet(voice);
  }

  /** `[`: an inline field, a barline, an ending or a chord. */
  private bracket(voice: Voice, line: string, at: number): number {
    const next = line[at + 1] ?? '';
    if (next === '|' || next === ']') return this.barline(voice, line, at);
    if (/\d/.test(next)) return this.ending(voice, line, at + 1);
    INLINE_FIELD.lastIndex = at;
    const field = /[|:]/.test(line[at + 3] ?? '') ? null : INLINE_FIELD.exec(line);
    if (field) {
      if (field[1] !== 'X' && field[1] !== 'w') this.field(field[1]!, field[2]!.trim());
      return INLINE_FIELD.lastIndex;
    }
    return this.chord(voice, line, at + 1);
  }

  private chord(voice: Voice, line: string, start: number): number {
    const notes: ReadNote[] = [];
    const lengths: Rational[] = [];
    const tied = new Set<ReadNote>();
    let slurEnds = 0;
    let at = start;
    let closed = false;
    while (at < line.length && !closed) {
      const char = line[at]!;
      if (char === ']') { closed = true; at += 1; }
      else if (char === '|') break;
      else if (ACCIDENTAL.test(char) || /[A-Ga-g]/.test(char)) {
        const {end, note, length} = this.pitch(voice, line, at);
        if (note && !note.rest) { notes.push(note); lengths.push(length); }
        at = end;
      } else if (/\s/.test(char)) at += 1;
      else if (char === '-') { if (notes.length) tied.add(notes[notes.length - 1]!); at += 1; }
      else if (char === '"') at = this.quoted(voice, line, at);
      else if (char === '!' || char === '+') at = this.decoration(voice, line, at);
      else if (char === '(') { voice.slurStarts += 1; at += 1; }
      else if (char === ')') { slurEnds += 1; at += 1; }
      else if (/[.~H-Wh-w]/.test(char)) { this.symbol(voice, char); at += 1; }
      else { this.skipped(char); at += 1; }
    }
    if (!closed) this.skipped('[');
    LENGTH.lastIndex = at;
    const outer = LENGTH.exec(line)!;
    const factor = this.factor(outer[1]!, outer[2]!, outer[3]!);
    if (notes.length) {
      this.addEvent(voice, notes, lengths.map((length) => length.mul(factor)));
      for (const note of tied) {
        if (voice.grace) { this.holdGrace(voice, note); continue; }
        note.tied = true;
        voice.last?.ties.set(tieKey(note), note);
      }
      for (; slurEnds > 0; slurEnds -= 1) this.closeSlur(voice);
    }
    return LENGTH.lastIndex;
  }

  /** `"Am7"` is a chord symbol; `"^text"`, `"_text"` and the like say where a text stands. Both are words of the score. */
  private quoted(voice: Voice, line: string, at: number): number {
    let end = at + 1;
    while (end < line.length && line[end] !== '"') end += line[end] === '\\' ? 2 : 1;
    if (end >= line.length) { this.skipped('"'); return line.length; }
    const text = line.slice(at + 1, end);
    const annotation = /^(?:[\^_<>]|@[-+\d.]{1,12},[-+\d.]{1,12}\s?)/.exec(text)?.[0] ?? '';
    const words = decodeAbcText(text.slice(annotation.length)).trim();
    if (words) voice.directions.push({kind: 'words', text: words, placement: annotation === '_' ? 'below' : 'above'});
    return end + 1;
  }

  private decoration(voice: Voice, line: string, at: number): number {
    // An old `!` alone breaks the line of the print; a decoration has its name and end close by.
    const end = line.indexOf(line[at]!, at + 1);
    const name = end > at + 1 && end - at < 40 ? line.slice(at + 1, end) : '';
    if (name === '' || /[|\s]/.test(name)) { if (line[at] === '+') this.skipped('+'); return at + 1; }
    this.decorate(voice, name);
    return end + 1;
  }

  private symbol(voice: Voice, char: string): void {
    const name = this.symbols.get(char);
    if (name === undefined) this.skipped(char);
    else if (name !== '' && name !== 'nil' && name !== 'none') this.decorate(voice, name);
  }

  private decorate(voice: Voice, name: string): void {
    const articulation = ARTICULATIONS.get(name);
    const ornament = ORNAMENTS.get(name);
    const wedge = WEDGES.get(name);
    const jump = JUMPS.get(name);
    if (articulation) voice.decorations.articulations.push(articulation);
    else if (ornament) voice.decorations.ornaments.push(ornament);
    else if (DYNAMICS.has(name)) voice.directions.push({kind: 'dynamics', values: [name], placement: 'below'});
    else if (wedge) {
      if (wedge === 'stop' && !voice.wedge) return;
      voice.wedge = wedge !== 'stop';
      voice.directions.push({kind: 'wedge', type: wedge, placement: 'below'});
    } else if (jump) {
      voice.directions.push({kind: 'words', text: jump, placement: 'above'});
      this.diagnostics.add('abc-jumps-not-played', 'Segno, coda, da capo and dal segno are kept as words; the score is played straight on', {detail: jump});
    } else if (name !== 'trill)') this.diagnostics.add('abc-decorations-ignored', 'Decorations the Score model has no place for were not kept', {detail: name});
  }

  // --- Bars ---

  private barline(voice: Voice, line: string, start: number): number {
    let at = start;
    const dotted = line[at] === '.';
    if (dotted) at += 1;
    let sign = '';
    for (; at < line.length; at += 1) {
      const char = line[at]!;
      if (char === '|' || char === ':') sign += char;
      else if (char === '[' && line[at + 1] === '|' && !sign.includes('|')) sign += char;
      else if (char === '[' && line[at + 1] === ']' && sign === '') sign += char;
      else if (char === ']' && (sign.endsWith('|') || sign === '[')) sign += char;
      else break;
    }
    if (sign === '' || sign === ':') { this.skipped(sign || line[start]!); return Math.max(at, start + 1); }
    const before = /^:*/.exec(sign)![0].length;
    const after = before === sign.length ? 0 : /:*$/.exec(sign)![0].length;
    // `::` ends one repeat and begins another; `::|` and `|::` play a passage three times.
    const both = before === sign.length;
    const colons = both ? Math.ceil(before / 2) : before;
    const bars = sign.replace(/:/g, '');
    this.endBar(voice, {
      written: true,
      ...(colons ? {repeatTimes: colons + 1} : {}),
      endStyle: colons ? 'light-heavy' : dotted ? 'dotted' : bars === '||' ? 'light-light' : bars === '|]' || bars === '||]' ? 'light-heavy' : bars === '[|]' || bars === '[]' ? 'none' : undefined,
    });
    if (both || after) Object.assign(voice.bar, {repeatStart: true, startStyle: 'heavy-light'});
    else if (bars.startsWith('[|') && bars !== '[|]') voice.bar.startStyle = 'heavy-light';
    return this.ending(voice, line, at);
  }

  /** Numbers behind a barline or a bracket begin an ending: `1`, `1,3`, `1-3`. */
  private ending(voice: Voice, line: string, at: number): number {
    ENDINGS.lastIndex = line[at] === '[' && /\d/.test(line[at + 1] ?? '') ? at + 1 : at;
    const match = ENDINGS.exec(line);
    if (!match) return at;
    const numbers = new Set<number>();
    for (const range of match[1]!.split(',')) {
      const [from, to] = range.split('-').map(Number);
      for (let number = from!; number <= (to ?? from!) && numbers.size < 64; number += 1) if (number > 0) numbers.add(number);
    }
    // An ending in the middle of a bar divides it.
    if (!voice.cursor.isZero()) this.endBar(voice, {endStyle: 'none'});
    if (numbers.size) voice.bar.volta = [...numbers];
    return ENDINGS.lastIndex;
  }

  private endBar(voice: Voice, end: {written?: boolean; repeatTimes?: number; endStyle?: BarlineStyle} = {}): void {
    const {bar} = voice;
    // What stands between the last note and the barline belongs to that note.
    for (const direction of voice.directions) bar.directions.push({at: voice.last && voice.last.notes[0]!.bar === voice.bars.length ? voice.last.start : voice.cursor, direction});
    voice.directions = [];
    if (!voice.length.isZero()) {
      bar.length = voice.length;
      this.countToken();
      voice.bars.push(bar);
      if (voice.bars.length > this.limits.maxMeasures) throw this.tooManyMeasures(voice.bars.length);
      voice.bar = {...newBar(), ...voice.next};
      voice.next = {};
      voice.moved = false;
      voice.decorations = {articulations: [], ornaments: []};
      if (end.written) voice.barred = true;
    }
    // Without notes since the last one, this barline adds to it.
    const ended = voice.bars[voice.bars.length - 1];
    if (ended) {
      if (end.repeatTimes) ended.repeatTimes = Math.max(end.repeatTimes, ended.repeatTimes ?? 0);
      if (end.endStyle && !(ended.repeatTimes && !end.repeatTimes)) ended.endStyle = end.endStyle;
    }
    voice.layer = 0;
    voice.cursor = Rational.ZERO;
    voice.length = Rational.ZERO;
    voice.accidentals.clear();
    voice.last = voice.layers.get(0);
  }

  private tooManyMeasures(count: number): ABCParseLimitError {
    return new ABCParseLimitError(
      `ABC resource limit exceeded: score would create ${Number.isFinite(count) ? count.toLocaleString() : 'too many'} measures (maxMeasures is ${this.limits.maxMeasures.toLocaleString()})`,
    );
  }

  private location(voice: Voice): {partId: string; measureNumber: number} {
    return {partId: voice.declared ? voice.id : 'abc', measureNumber: voice.bars.length + 1};
  }

  // --- Lyrics ---

  /** Lay the syllables of a `w:` line under the notes since the last one. */
  private lyrics(value: string): void {
    const voice = this.currentVoice();
    if (voice.lyricNotes.length === 0 && voice.lyricLine) {
      this.diagnostics.add('abc-verses-ignored', 'A note of the Score model has one syllable; only the first verse was kept', {severity: 'warning'});
      return;
    }
    const notes = voice.lyricLine = voice.lyricNotes;
    voice.lyricNotes = [];
    let index = 0;
    let bar = notes[0]?.bar ?? 0;
    let syllable = '';
    const place = () => {
      const text = decodeAbcText(syllable).trim();
      if (syllable && text && index < notes.length) notes[index]!.lyric = text;
      if (syllable) index += 1;
      syllable = '';
    };
    for (let at = 0; at < value.length; at += 1) {
      const char = value[at]!;
      if (char === '\\' && at + 1 < value.length) { syllable += char + value[at + 1]!; at += 1; }
      else if (/\s/.test(char)) place();
      else if (char === '-') {
        // A syllable that goes on keeps its hyphen; a hyphen alone is a note without one.
        if (syllable) { syllable += '-'; place(); } else index += 1;
      } else if (char === '_' || char === '*') { place(); index += 1; }
      else if (char === '~') syllable += ' ';
      else if (char === '|') {
        place();
        bar += 1;
        while (index < notes.length && notes[index]!.bar < bar) index += 1;
      } else syllable += char;
    }
    place();
  }

  // --- Score ---

  private build() {
    if (this.inHeader) this.endHeader();
    const builder = new ScoreBuilder();
    builder.setMetadata(this.metadata);
    // A voice that is declared and has no music is a part without notes.
    const voices = [...this.voices.values()].filter((voice) => voice.declared || voice.written);
    for (const voice of voices) this.finish(voice);
    const tempo = this.tempo === undefined ? undefined : parseAbcTempo(this.tempo, this.unit!);
    if (tempo) voices.find((voice) => voice.written)?.bars[0]!.tempos.unshift({at: Rational.ZERO, tempo});
    else if (this.tempo !== undefined) this.invalidField('Q', this.tempo);
    const written = voices.filter((voice) => voice.written);
    const grid = this.layOut(written);
    this.keys(grid, written);
    this.repeats(grid);
    this.addMeasures(builder, grid);
    this.addParts(builder, voices);
    return builder.build();
  }

  private finish(voice: Voice): void {
    if (!voice.length.isZero()) this.endBar(voice);
    // Text behind the last barline belongs to the last note.
    const last = voice.bars[voice.bars.length - 1];
    for (const {direction} of voice.bar.directions) last?.directions.push({at: voice.last?.start ?? Rational.ZERO, direction});
    for (const direction of voice.directions) last?.directions.push({at: voice.last?.start ?? Rational.ZERO, direction});
    if (voice.tuplet) this.endTuplet(voice);
    for (const {note, mark} of voice.slurs) { note.slurs = note.slurs?.filter((each) => each !== mark); this.unmatched('slur'); }
  }

  /** Bars of the score with the place of each, and the notes of every voice in them. */
  private layOut(voices: readonly Voice[]): GridBar[] {
    const grid: GridBar[] = [];
    // Music without a barline is divided by its metre; beside voices with bars it keeps its own time.
    const barred = voices.filter((voice) => voice.barred || voice.meter === 'none');
    const place = (bar: ReadBar, onset: Rational) => {
      this.placed.set(bar, onset);
      for (const note of bar.notes) note.onset = onset.add(note.at);
    };
    for (const voice of voices) if (!barred.includes(voice)) {
      let onset = Rational.ZERO;
      for (const bar of voice.bars) { place(bar, onset); onset = onset.add(bar.length); }
    }
    if (barred.length === 0) return voices.length ? this.metricGrid(voices) : [];
    let active: VoiceBars[] = barred.map((voice) => ({voice, next: 0, end: Rational.ZERO, count: 0}));
    let start = Rational.ZERO;
    while (active.length) {
      const common = this.commonBars(active);
      const starts = new Map<string, GridBar>();
      const ends = new Map<string, GridBar>();
      let end = start;
      const add = (length: Rational) => {
        const cell: GridBar = {onset: end, length};
        if (grid.push(cell) > this.limits.maxMeasures) throw this.tooManyMeasures(grid.length);
        starts.set(end.toString(), cell);
        end = end.add(length);
        ends.set(end.toString(), cell);
      };
      if (common) {
        const leader = active.reduce((best, each) => (each.count > best.count ? each : best));
        for (let index = 0; index < leader.count; index += 1) add(leader.voice.bars[leader.next + index]!.length);
      } else {
        // No barline of all voices within reach: a mistake in one of them. The longest bar counts, and all go on together.
        add(active.reduce((most, {voice, next}) => later(most, voice.bars[next]!.length), Rational.ZERO));
        const short = active.find(({voice, next}) => voice.bars[next]!.length.lt(end.sub(start)))!.voice;
        this.diagnostics.add('abc-voice-bars-differ', 'Bars of voices that sound together have different lengths; each voice goes on at the next barline', {
          location: {partId: short.declared ? short.id : 'abc', measureNumber: grid.length},
        });
      }
      for (const each of active) {
        let at = start;
        for (const bar of each.voice.bars.slice(each.next, each.next + (common ? each.count : 1))) {
          place(bar, at);
          const cell = starts.get(at.toString());
          at = at.add(bar.length);
          this.merge(cell, bar, common ? ends.get(at.toString()) : cell);
          each.next += 1;
        }
      }
      start = end;
      active = active.filter(({voice, next}) => next < voice.bars.length);
    }
    // A voice without barlines may go on longer than those with them.
    const rest = voices.reduce((most, voice) => later(most, this.endOf(voice)), Rational.ZERO).sub(start);
    if (rest.gt(Rational.ZERO)) grid.push({onset: start, length: rest});
    return grid;
  }

  private readonly placed = new Map<ReadBar, Rational>();
  /** The keys of voices that are written in others than the bars show. */
  private readonly ownKeys = new Map<Voice, readonly PlacedKey[]>();

  private endOf(voice: Voice): Rational {
    const last = voice.bars[voice.bars.length - 1];
    return last ? this.placed.get(last)!.add(last.length) : Rational.ZERO;
  }

  /** Count the bars of each voice up to the next barline they share; false when none is within reach. */
  private commonBars(active: readonly VoiceBars[]): boolean {
    for (const each of active) { each.count = 1; each.end = each.voice.bars[each.next]!.length; }
    let longest = active.reduce((most, each) => later(most, each.end), Rational.ZERO);
    let settled = false;
    while (!settled) {
      settled = true;
      for (const each of active) while (each.end.lt(longest)) {
        const bar = each.voice.bars[each.next + each.count];
        if (!bar || each.count >= RESYNC_BARS) return false;
        each.count += 1;
        each.end = each.end.add(bar.length);
        if (each.end.gt(longest)) { longest = each.end; settled = false; }
      }
    }
    return true;
  }

  /** What any voice says of a bar holds for the score. */
  private merge(cell: GridBar | undefined, bar: ReadBar, last: GridBar | undefined): void {
    if (cell) {
      cell.meter ??= bar.meter;
      cell.rehearsal ??= bar.rehearsal;
      cell.volta ??= bar.volta;
      cell.repeatStart ||= bar.repeatStart;
      cell.startStyle ??= bar.startStyle;
    }
    if (last) {
      if (bar.repeatTimes) last.repeatTimes = Math.max(bar.repeatTimes, last.repeatTimes ?? 0);
      last.endStyle ??= bar.endStyle;
    }
  }

  private metricGrid(voices: readonly Voice[]): GridBar[] {
    const {meter} = voices[0]!.bars[0]!;
    const {numerator, denominator} = (meter ?? this.meter) === 'none' ? {numerator: 4, denominator: 4} : (meter as Exclude<AbcMeter, 'none'>).signature;
    const length = new Rational(4 * numerator, denominator);
    const total = voices.reduce((most, voice) => later(most, this.endOf(voice)), Rational.ZERO);
    const count = Math.max(1, Math.ceil(total.div(length).toFloat()));
    if (!Number.isSafeInteger(count) || count > this.limits.maxMeasures) throw this.tooManyMeasures(count);
    return Array.from({length: count}, (_, index) => ({
      onset: length.mul(new Rational(index)), length, ...(index === 0 ? {meter, rehearsal: voices[0]!.bars[0]!.rehearsal} : {}),
    }));
  }

  /**
   * The bars have the key that sounds: that of the first voice that does not
   * transpose, or else worked out from the first. A voice in others keeps its own.
   */
  private keys(grid: readonly GridBar[], voices: readonly Voice[]): void {
    const lists = new Map(voices.map((voice) => [voice, keysOf(voice, this.placed)]));
    const first = voices.find((voice) => (transposeOf(voice) ?? 0) % 12 === 0) ?? voices[0]!;
    const main = (lists.get(first) ?? []).map(({onset, key}) =>
      ({onset, key: {...key, signature: transposedKey(key.signature, transposeOf(first) ?? 0)}}));
    let index = 0;
    for (const {onset, key} of main) {
      while (index < grid.length && grid[index]!.onset.lt(onset)) index += 1;
      if (grid[index]) grid[index]!.key = key;
    }
    for (const [voice, keys] of lists) if (!sameKeys(keys, main)) this.ownKeys.set(voice, keys);
  }

  /** Give every repeat its start, and every bar of an ending its numbers. */
  private repeats(grid: readonly GridBar[]): void {
    let start = 0;
    let open = false;
    let ending: {numbers: readonly number[]; from: number} | undefined;
    let firstEnding = 0;
    const closeEnding = (to: number, explicit: boolean) => {
      if (!ending) return;
      const length = to - ending.from;
      if (ending.numbers.includes(1)) firstEnding = length;
      // A last ending that nothing closes is as long as the first one.
      const last = explicit || !firstEnding ? to : Math.min(to, ending.from + firstEnding);
      for (let index = ending.from; index < last; index += 1) grid[index]!.voltas = ending.numbers;
      if (!ending.numbers.includes(1)) start = Math.max(start, last);
      ending = undefined;
    };
    grid.forEach((bar, index) => {
      if (bar.repeatStart) { closeEnding(index, false); start = index; open = true; }
      // Another first ending is that of the next repeat, whose bars began behind the last ending of this one.
      if (bar.volta) { closeEnding(index, !bar.volta.includes(1)); ending = {numbers: bar.volta, from: index}; }
      if (bar.repeatTimes) {
        // Without `|:` a repeat goes back to the end of the one before, or to the start of the tune.
        // Behind an ending of a later time it belongs to the repeat that is being played.
        if (!open && (!ending || ending.numbers.includes(1))) grid[start]!.repeatStart = true;
        open = false;
        closeEnding(index + 1, true);
        start = Math.max(start, index + 1);
      } else if (ending && (bar.endStyle === 'light-light' || bar.endStyle === 'light-heavy')) closeEnding(index + 1, true);
    });
    closeEnding(grid.length, false);
  }

  private addMeasures(builder: ScoreBuilder, grid: readonly GridBar[]): void {
    let key: AbcKey | undefined;
    let meter: AbcMeter | undefined;
    grid.forEach((bar, index) => {
      const signature = bar.meter && bar.meter !== 'none' && !(meter && meter !== 'none' && sameMeter(meter.signature, bar.meter.signature)) ? bar.meter.signature : undefined;
      const keyChanges = bar.key && !(key && key.signature.fifths === bar.key.signature.fifths && key.signature.mode === bar.key.signature.mode);
      builder.addMeasure({
        id: MeasureId(`m${index + 1}`), number: index + 1, onsetQuarters: bar.onset, durationQuarters: bar.length,
        timeSignature: signature,
        keySignature: keyChanges ? bar.key!.signature : undefined,
        rehearsal: bar.rehearsal,
        repeat: bar.repeatStart || bar.repeatTimes ? {
          ...(bar.repeatStart ? {start: true} : {}), ...(bar.repeatTimes ? {end: true} : {}), ...(bar.repeatTimes && bar.repeatTimes > 2 ? {times: bar.repeatTimes} : {}),
        } : undefined,
        volta: bar.voltas,
        barlineStart: bar.startStyle,
        barlineEnd: bar.endStyle,
      });
      if (bar.meter) meter = bar.meter;
      if (bar.key) key = bar.key;
    });
    if (grid.length === 0 && this.meter !== 'none') {
      builder.addMeter({atQuarters: Rational.ZERO, measureNumber: 1, timeSignature: this.meter.signature});
    }
    if (this.free) {
      this.diagnostics.add('abc-free-meter', 'The Score model has no free metre: bars are as long as they are written, and the metre in force stays', {severity: 'info'});
    }
  }

  private addParts(builder: ScoreBuilder, voices: readonly Voice[]): void {
    const written = new Map(voices.map((voice) => [voice.id, voice]));
    const done = new Set<string>();
    if (voices.length === 0) builder.addPart({id: PartId('abc'), name: this.voices.values().next().value?.name ?? 'ABC'});
    const braces = this.braces.map((brace) => brace.map((staff) => staff.filter((id) => written.has(id))).filter((staff) => staff.length));
    const braceOf = new Map(braces.flatMap((brace) => brace.flatMap((staff) => staff.map((id) => [id, brace] as const))));
    const numbers = new Map(voices.map((voice, index) => [voice.id, index + 1]));
    for (const voice of voices) {
      if (done.has(voice.id)) continue;
      // Voices in one brace are one instrument; without a brace each is its own.
      const staves = braceOf.get(voice.id) ?? [[voice.id]];
      const members = staves.flatMap((staff, index) => staff.map((id) => ({voice: written.get(id)!, staff: index + 1})))
        .filter((member, index, all) => all.findIndex((other) => other.voice === member.voice) === index && !done.has(member.voice.id));
      const first = members[0]!.voice;
      const id = PartId(first.declared ? first.id : written.has('abc') ? '1' : 'abc');
      const of = <K extends 'name' | 'abbreviation' | 'program' | 'channel'>(key: K): Voice[K] => members.find((member) => member.voice[key] !== undefined)?.voice[key];
      const transpose = members.map(({voice: each}) => transposeOf(each)).find((each) => each !== undefined) ?? 0;
      const keys = this.ownKeys.get(first);
      if (members.some(({voice: each}) => each.written && first.written && !sameKeys(this.ownKeys.get(each), keys))) {
        this.diagnostics.add('abc-voice-keys-differ', 'Voices of one part have different key signatures; the part shows that of the first, and all sound as written');
      }
      builder.addPart({
        id, name: of('name') ?? (first.declared ? first.id : 'ABC'), abbreviation: of('abbreviation'),
        midiProgram: of('program') ?? this.channelPrograms.get(numbers.get(first.id)!) ?? this.channelPrograms.get(0),
        midiChannel: of('channel'),
        keyChanges: keys?.map(({onset, key}) => ({onsetQuarters: onset, keySignature: key.signature})),
        staves: staves.length > 1 ? staves.length : undefined,
        transpose: transpose ? {chromatic: transpose % 12 || 0, ...(Math.trunc(transpose / 12) ? {octaveChange: Math.trunc(transpose / 12)} : {})} : undefined,
      });
      const clefs = new Set<string>();
      members.forEach((member, index) => {
        done.add(member.voice.id);
        this.addVoiceNotes(builder, id, member.voice, `${id}-v${index + 1}`, staves.length > 1 ? member.staff : undefined, transpose, clefs);
      });
    }
  }

  private addVoiceNotes(builder: ScoreBuilder, part: PartId, voice: Voice, label: string, staff: number | undefined, transpose: number, clefs: Set<string>): void {
    for (const bar of voice.bars) {
      const onset = this.placed.get(bar)!;
      for (const {at, clef} of bar.clefs) {
        // The voices of a staff each name its clef.
        const place = `${staff ?? 1}@${onset.add(at)}`;
        if (clefs.has(place)) continue;
        clefs.add(place);
        builder.addClefChange(part, {onsetQuarters: onset.add(at), staff: staff ?? 1, clef});
      }
      for (const {at, tempo} of bar.tempos) this.addTempo(builder, part, onset.add(at), tempo, staff);
      for (const {at, direction} of bar.directions) {
        builder.addDirection(part, {...direction, onsetQuarters: onset.add(at), ...(staff ? {staff} : {})} as PartDirection);
      }
      for (const note of bar.notes) {
        // Bars of different lengths, or notes of a chord, may have come between the two ends.
        if (!note.tieFrom || note.tieFrom.onset!.add(lengthOf(note.tieFrom)).eq(note.onset!)) continue;
        note.tieFrom.linked = false;
        note.tieFrom = undefined;
      }
    }
    for (const bar of voice.bars) for (const note of bar.notes) {
      const steps = abcSteps(note.step, '') + 7 * (note.octave - 4);
      const drum = voice.channel === DRUM_CHANNEL && !note.rest ? voice.drums.get(steps) ?? this.drums.get(steps) : undefined;
      if (note.tied && !note.linked) this.unmatched('tie');
      builder.addNote(part, {
        id: builder.newNoteId(),
        onsetQuarters: note.onset!,
        duration: note.grace ? new Duration({base: Rational.ZERO}) : writtenDuration(note),
        voice: VoiceId(note.layer ? `${label}-${note.layer + 1}` : label),
        ...(staff ? {staff} : {}),
        ...(note.rest ? {rest: true, ...(note.rest === 'hidden' ? {printObject: false} : {})} : {pitch: this.notePitch(note, transpose)}),
        ...(drum === undefined ? {} : {unpitched: true, percussion: drum}),
        ...(note.grace ? {grace: note.grace.slash ? {slash: true} : true} : {}),
        ...(note.chord ? {chord: true} : {}),
        ...(note.tieFrom || note.linked ? {tie: !note.linked ? 'stop' as const : note.tieFrom ? 'continue' as const : 'start' as const} : {}),
        ...(note.tuplet ? {tupletId: `${label}:${note.tuplet.id}`} : {}),
        ...(note.tupletMarks ? {tupletMarks: note.tupletMarks} : {}),
        ...(note.slurs?.length ? {slur: note.slurs} : {}),
        ...(note.articulations ? {articulations: note.articulations} : {}),
        ...(note.ornaments ? {ornaments: note.ornaments} : {}),
        ...(note.lyric ? {lyric: note.lyric} : {}),
      });
    }
  }

  /** The written pitch, or where a voice changes its transposition the one that sounds right under the part's. */
  private notePitch(note: ReadNote, transpose: number): Pitch {
    const pitch = new Pitch(note.step, note.alter as Pitch['alter'], note.octave);
    if (note.transpose === transpose) return pitch;
    this.diagnostics.add('abc-transposition-changes', 'A part has one transposition in the Score model; notes under another one are written as they sound beside it');
    return pitch.transpose(note.transpose - transpose);
  }

  private addTempo(builder: ScoreBuilder, part: PartId, onsetQuarters: Rational, tempo: AbcTempo, staff: number | undefined): void {
    const place = {onsetQuarters, placement: 'above' as const, ...(staff ? {staff} : {})};
    if (tempo.text) builder.addDirection(part, {...place, kind: 'words', text: tempo.text, fontWeight: 'bold'});
    if (!tempo.beatQuarters || !tempo.perMinute) return;
    const unit = tempo.beatQuarters.toFloat();
    builder.addTempo({atQuarters: onsetQuarters, bpm: tempo.perMinute, ...(unit === 1 ? {} : {unit})});
    const beatUnit = new Duration(dotted(tempo.beatQuarters));
    if (isPowerOfTwo(beatUnit.base)) builder.addDirection(part, {...place, kind: 'metronome', beatUnit, perMinute: tempo.perMinute});
  }
}

interface GridBar {
  readonly onset: Rational;
  readonly length: Rational;
  key?: AbcKey;
  meter?: AbcMeter;
  rehearsal?: string;
  repeatStart?: boolean;
  repeatTimes?: number;
  startStyle?: BarlineStyle;
  endStyle?: BarlineStyle;
  volta?: readonly number[];
  /** The endings this bar belongs to. */
  voltas?: readonly number[];
}

interface PlacedKey { readonly onset: Rational; readonly key: AbcKey }

/** The keys of a voice where they change. */
function keysOf(voice: Voice, placed: ReadonlyMap<ReadBar, Rational>): PlacedKey[] {
  const keys: PlacedKey[] = [];
  for (const bar of voice.bars) {
    const last = keys[keys.length - 1]?.key.signature;
    if (bar.key && !(last && last.fifths === bar.key.signature.fifths && last.mode === bar.key.signature.mode)) keys.push({onset: placed.get(bar)!, key: bar.key});
  }
  return keys;
}

function sameKeys(a: readonly PlacedKey[] | undefined, b: readonly PlacedKey[] | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.length === b.length &&
    a.every(({onset, key}, index) => onset.eq(b[index]!.onset) && key.signature.fifths === b[index]!.key.signature.fifths));
}

/** Sounding minus written pitch of a voice's first note; none for a voice of rests. */
function transposeOf(voice: Voice): number | undefined {
  for (const bar of voice.bars) for (const note of bar.notes) if (!note.rest) return note.transpose;
  return undefined;
}

/** A voice while the bars are laid out: the next bar to place, and how many of them end where the others do. */
interface VoiceBars { readonly voice: Voice; next: number; end: Rational; count: number }

const tieKey = (note: ReadNote) => `${note.step}${note.octave}`;

const joined = (before: string | undefined, text: string) => (before === undefined ? text : `${before}, ${text}`);

const tooFine = () => new ABCParseLimitError('ABC resource limit exceeded: note lengths divide a quarter note too finely to count');

function sameMeter(a: {numerator: number; denominator: number}, b: {numerator: number; denominator: number}): boolean {
  return a.numerator === b.numerator && a.denominator === b.denominator;
}

const isPowerOfTwo = (value: Rational) => [value.num, value.den].every((each) => 2 ** Math.round(Math.log2(each)) === each);

/** A length as a note value with up to three dots, or as it is when no such value has it. */
function dotted(quarters: Rational): {base: Rational; dots: number} {
  for (let dots = 0; dots <= 3; dots += 1) {
    const base = quarters.mul(new Rational(2 ** dots, 2 ** (dots + 1) - 1));
    if (isPowerOfTwo(base)) return {base, dots};
  }
  return {base: quarters, dots: 0};
}

function writtenDuration(note: ReadNote): Duration {
  return new Duration({...dotted(note.written), ...(note.tuplet ? {tuplet: [note.tuplet.actual, note.tuplet.normal]} : {})});
}

/** Whether a line behind an empty one still belongs to the tune: a field of it, or music with a barline. */
function continuesTune(line: string): boolean {
  const field = FIELD.exec(line);
  return field ? /[KLMPQVw]/.test(field[1]!) : !line.trimStart().startsWith('%') && line.includes('|');
}
