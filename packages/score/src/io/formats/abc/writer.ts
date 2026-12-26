import {
  Pitch,
  Rational,
  tieChains,
  type Clef,
  type KeySignature,
  type Measure,
  type Note,
  type Part,
  type PartDirection,
  type Score,
  type SlurMark,
  type Step,
  type TimeSignature,
} from '../../../core';
import type {ScoreSerializeResult} from '../../diagnostics';
import {AbcDiagnostics} from './diagnostics';
import {abcKeyName, signatureAlters} from './fields';
import {encodeAbcText} from './text';

/** Tuplet ratio: `actual` notes in the time of `normal`. */
type Ratio = readonly [actual: number, normal: number];

/** A chord, note or rest of a layer, with the notes that sound from it. */
interface Column {
  readonly start: Rational;
  readonly end: Rational;
  readonly notes: ColumnNote[];
  readonly rest?: 'shown' | 'hidden';
  readonly ratio?: Ratio;
  /** What is written before and behind it, besides its notes. */
  readonly sources: Note[];
  slurStarts: number;
  slurEnds: number;
}

/** A grace note, and whether it is held into the note behind it. */
interface GraceNote { readonly note: Note; readonly holds: boolean }

interface ColumnNote {
  readonly pitch: Pitch;
  /** Whether the note before it is held into this one, and this one into the next. */
  readonly held: boolean;
  readonly holds: boolean;
}

/** Notes that never overlap: one ABC voice. */
interface Layer {
  readonly id: string;
  readonly part: Part;
  readonly staff: number;
  /** The first layer of its staff has the staff's marks. */
  readonly leads: boolean;
  /** The first layer of its voice has the rests that are written. */
  readonly first: boolean;
  readonly gaps: 'z' | 'x';
  readonly columns: Column[];
  readonly graces: Map<string, GraceNote[]>;
  readonly clefs: readonly {at: Rational; clef: Clef}[];
  readonly marks: Mark[];
  /** Whether the layer stands for a part without notes. */
  readonly silent?: boolean;
  lyrics: boolean;
}

/** Something written before the note at a place: a tempo, a dynamic, words. */
interface Mark { readonly at: Rational; readonly text: string; readonly field?: boolean }

interface Bar {
  readonly start: Rational;
  readonly end: Rational;
  readonly measure?: Measure;
  readonly meter: TimeSignature;
}

/** Part of a column or of the silence between two, inside a bar and as long as one note value. */
interface Piece {
  readonly start: Rational;
  readonly end: Rational;
  readonly column?: Column;
  readonly ratio?: Ratio;
}

/** Layers of one part beyond this are more than can be read. */
const MAX_LAYERS = 64;
const BARS_PER_LINE = 4;
const DYNAMICS = new Set(['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'sfp', 'fp', 'rfz', 'fz']);
const ARTICULATIONS = {staccato: '.', accent: '!>!', tenuto: '!tenuto!', marcato: '!^!', staccatissimo: '!wedge!'} as const;
const ORNAMENTS = {trill: 'T', mordent: 'M', turn: '!turn!', fermata: 'H'} as const;
const CHORD_SYMBOL = /^[A-G][#b♯♭]?(?:maj|min|mi|ma|m|M|dim|aug|sus|add|alt|no|omit|[°ø∆+\-#b♯♭()\d,])*(?:\/[A-G][#b♯♭]?)?$/;

const key = (at: Rational) => at.toString();
const max = (a: Rational, b: Rational) => (a.lt(b) ? b : a);
const min = (a: Rational, b: Rational) => (b.lt(a) ? b : a);
const oddPart = (value: number) => { let odd = value; while (odd % 2 === 0) odd /= 2; return odd; };

/** Compatibility wrapper for callers that only need the ABC source string. */
export function serializeABC(score: Score): string {
  return serializeABCDetailed(score).data;
}

/**
 * Write a score as one ABC 2.1 tune: every part, with a `V:` for each line of
 * notes that do not overlap. Notes keep their places and lengths, tied where a
 * bar or a note value ends. Times no note value has, as in music played live,
 * go to the nearest 64th note or triplet of 32nds, ends of notes to the nearest
 * 32nd or triplet of 16ths; a diagnostic says so.
 */
export function serializeABCDetailed(score: Score): ScoreSerializeResult<string> {
  return new AbcWriter(score).write();
}

class AbcWriter {
  private readonly diagnostics = new AbcDiagnostics();
  private readonly times: AbcTimes;
  private readonly bars: readonly Bar[];
  private readonly unit: Rational;
  private readonly ids = new Set<string>();

  constructor(private readonly score: Score) {
    this.times = new AbcTimes(score);
    this.bars = scoreBars(score, this.times);
    this.unit = commonUnit(score, this.times);
  }

  write(): ScoreSerializeResult<string> {
    const {score} = this;
    const parts = score.parts.map((part) => this.partLayers(part));
    const layers = parts.flat();
    if (this.times.shift > 0) {
      this.diagnostics.add('abc-times-quantised', `Times that no note value has were moved to the nearest 64th note or triplet of 32nds, by up to ${this.times.shift.toFixed(3)} quarter notes`);
    }
    this.placeTempi(layers);
    const {title, composer, lyricist, copyright, source} = score.metadata;
    const first = this.bars[0];
    const signature = new PartKeys(score.parts[0]).at(first);
    const lines = ['X:1', `T:${fieldText(title ?? '') || 'Untitled'}`];
    if (composer) lines.push(`C:${fieldText(composer)}`);
    if (lyricist) lines.push(`C:Words: ${encodeAbcText(lyricist)}`);
    if (copyright) lines.push(`C:Copyright: ${encodeAbcText(copyright)}`);
    if (source) lines.push(`S:${fieldText(source)}`);
    const meter = first?.meter ?? score.timeMap.timeSignatureAt(Rational.ZERO);
    lines.push(`M:${meter.numerator}/${meter.denominator}`, `L:1/${4 * this.unit.den}`, `Q:${tempoText(score.timeMap.tempoAt(Rational.ZERO))}`);
    const named = score.parts.length > 1 || layers.length > 1 || score.parts.some((part) => part.id !== 'abc' || part.name !== 'ABC' || part.transpose || part.midiProgram !== undefined || part.midiChannel !== undefined);
    if (named) {
      // Voices in one brace are read back as one part, those in parentheses as one staff.
      if (parts.some((part) => part.length > 1)) lines.push(`%%score ${parts.map(scoreGroup).join(' ')}`);
      for (const part of parts) part.forEach((layer, index) => lines.push(...voiceLines(layer, index === 0)));
    } else if (layers[0]?.clefs[0]?.at.isZero()) lines.push(`K:${abcKeyName(signature)} ${clefText(layers[0].clefs[0].clef)}`.trimEnd());
    if (!lines[lines.length - 1]!.startsWith('K:')) lines.push(`K:${abcKeyName(signature)}`);
    const writers = layers.map((layer, index) => new LayerWriter(layer, this.bars, this.unit, signature, index === 0 ? this.rehearsals() : undefined));
    for (let from = 0; from < this.bars.length; from += BARS_PER_LINE) {
      const to = Math.min(this.bars.length, from + BARS_PER_LINE);
      writers.forEach((writer, index) => {
        // A part without notes has its name in the header, and no music.
        if (layers.length > 1 && layers[index]!.silent) return;
        const {music, lyrics} = writer.line(from, to);
        lines.push(`${named ? `[V:${layers[index]!.id}] ` : ''}${music}`);
        if (layers[index]!.lyrics) lines.push(`w:${lyrics.replace(/^:/, ' :')}`);
      });
    }
    return {data: lines.join('\n'), diagnostics: this.diagnostics.toArray()};
  }

  // --- Layers ---

  private layerId(part: Part, index: number): string {
    const base = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,23}$/.test(part.id) ? part.id : `P${this.score.parts.indexOf(part) + 1}`;
    let id = index === 0 ? base : `${base}v${index + 1}`;
    while (this.ids.has(id)) id += 'v';
    this.ids.add(id);
    return id;
  }

  /** Divide a part into lines of notes that do not overlap, staff by staff and voice by voice. */
  private partLayers(part: Part): Layer[] {
    const {times, diagnostics} = this;
    const layers: Layer[] = [];
    const byVoice = new Map<string, Layer[]>();
    const clefs = clefsOf(part);
    const rests = part.notes.some((note) => note.rest);
    const layersOf = (note: Note) => {
      const name = `${note.staff ?? 1}|${note.voice}`;
      let found = byVoice.get(name);
      if (!found) byVoice.set(name, found = []);
      return found;
    };
    const addLayer = (voice: Layer[], staff: number, silent = false): Layer | undefined => {
      if (layers.length >= MAX_LAYERS) return undefined;
      const layer: Layer = {
        id: this.layerId(part, layers.length), part, staff, leads: !layers.some((other) => other.staff === staff), first: voice.length === 0,
        gaps: rests || voice.length > 0 ? 'x' : 'z', columns: [], graces: new Map(), clefs: clefs.filter((change) => change.staff === staff), marks: [], silent, lyrics: false,
      };
      layers.push(layer);
      voice.push(layer);
      return layer;
    };
    // The voices come in the order they begin, the staves from the top.
    for (const note of [...part.notes].sort((a, b) => (a.staff ?? 1) - (b.staff ?? 1))) {
      const voice = layersOf(note);
      if (voice.length === 0) addLayer(voice, note.staff ?? 1);
    }
    if (layers.length === 0) addLayer([], 1, true);
    /** The notes that grace notes are tied to. */
    const mains = new Map<Note, Note>();
    for (const chain of tieChains(part)) {
      const notes = chain.filter((note) => !note.grace);
      for (const note of chain) if (note.grace && notes.length) mains.set(note, notes[0]!);
      if (notes.length === 0) continue;
      const spans = notes.map((note) => ({note, start: times.at(note.onsetQuarters), end: times.end(note)})).filter(({start, end}) => start.lt(end));
      if (spans.length === 0) {
        diagnostics.add('abc-zero-duration-notes-skipped', 'Notes without a length were not written; ABC has no sign for them');
        continue;
      }
      const voice = layersOf(notes[0]!);
      let layer = voice.find((each) => fits(each, spans));
      layer ??= addLayer(voice, notes[0]!.staff ?? 1);
      if (!layer) {
        diagnostics.add('abc-overlapping-notes-skipped', `More than ${MAX_LAYERS} lines of overlapping notes in one part; the notes beyond them were not written`, {location: {partId: part.id}});
        continue;
      }
      const {pitch} = notes[0]!;
      spans.forEach(({note, start, end}, index) => {
        const column = columnAt(layer, start, end, ratioOf(note, start, end));
        column.notes.push({pitch, held: index > 0, holds: index + 1 < spans.length});
        column.sources.push(note);
        if (note.lyric && index === 0) layer.lyrics = true;
      });
    }
    for (const note of part.notes) {
      if (note.grace) { if (note.pitch) this.placeGrace(layersOf(note), note, mains.get(note)); }
      else if (note.rest) {
        const layer = layersOf(note)[0];
        const [start, end] = [times.at(note.onsetQuarters), times.end(note)];
        if (layer && start.lt(end) && isFree(layer.columns, start, end)) {
          insert(layer.columns, {start, end, notes: [], rest: note.printObject === false ? 'hidden' : 'shown', ratio: ratioOf(note, start, end), sources: [note], slurStarts: 0, slurEnds: 0});
        }
      }
      if (note.guitar) this.notWritten('guitar technique');
      if (note.cue) this.notWritten('cue notes, which sound');
    }
    if (drumMap(part).lost) this.notWritten('drums that share a place on the staff');
    for (const layer of layers) pairSlurs(layer.columns);
    this.placeDirections(part, layers);
    return layers;
  }

  private notWritten(detail: string): void {
    this.diagnostics.add('abc-notation-not-written', 'Notation that ABC has no sign for was not written', {detail, severity: 'info'});
  }

  /** Grace notes stand before the note at their place, in whichever line of their voice has one there. */
  private placeGrace(voice: readonly Layer[], note: Note, main?: Note): void {
    const at = this.times.at(note.onsetQuarters);
    const held = main && voice.find((each) => each.columns[columnIndex(each.columns, at)]?.sources.includes(main));
    const layer = held ?? voice.find((each) => startsAt(each.columns, at)) ?? voice.find((each) => boundary(each.columns, at) || columnIndex(each.columns, at) === each.columns.length);
    if (!layer) {
      this.diagnostics.add('abc-grace-notes-skipped', 'Grace notes during a held note of their voice were not written');
      return;
    }
    const notes = layer.graces.get(key(at));
    const grace = {note, holds: held !== undefined};
    if (notes) notes.push(grace);
    else layer.graces.set(key(at), [grace]);
  }

  private placeDirections(part: Part, layers: readonly Layer[]): void {
    // A wedge ends with the sign it began with.
    const wedges = new Map<Layer, string>();
    for (const direction of part.directions ?? []) {
      const layer = layers.find((each) => each.leads && each.staff === (direction.staff ?? 1)) ?? layers[0];
      if (!layer) return;
      let text = this.directionText(direction);
      if (direction.kind === 'wedge') {
        if (direction.type === 'stop') text = wedges.has(layer) ? `!${wedges.get(layer)})!` : undefined;
        if (direction.type !== 'continue') wedges.delete(layer);
        if (direction.type === 'crescendo' || direction.type === 'diminuendo') wedges.set(layer, direction.type);
      }
      if (text) layer.marks.push({at: this.times.at(direction.onsetQuarters), text});
    }
  }

  private directionText(direction: PartDirection): string | undefined {
    switch (direction.kind) {
      case 'words': {
        const text = encodeAbcText(direction.text).replace(/"/g, '&quot;');
        if (!text) return undefined;
        return direction.placement !== 'below' && CHORD_SYMBOL.test(direction.text) ? `"${text}"` : `"${direction.placement === 'below' ? '_' : '^'}${text}"`;
      }
      case 'dynamics': return direction.values.map((value) => (DYNAMICS.has(value) ? `!${value}!` : `"_${encodeAbcText(value).replace(/"/g, '&quot;')}"`)).join('');
      case 'wedge': return direction.type === 'crescendo' || direction.type === 'diminuendo' ? `!${direction.type}(!` : undefined;
      case 'rehearsal': {
        // A mark at a barline is the bar's; inside a bar it is only words.
        const at = this.times.at(direction.onsetQuarters);
        return barAt(this.bars, at)?.start.eq(at) ? undefined : `"^${encodeAbcText(direction.text).replace(/"/g, '&quot;')}"`;
      }
      case 'pedal': this.notWritten('pedal'); return undefined;
      // The tempo it shows is written where the score changes to it.
      case 'metronome': return undefined;
    }
  }

  private rehearsals(): Map<string, string> {
    const marks = new Map<string, string>();
    for (const part of this.score.parts) for (const direction of part.directions ?? []) {
      if (direction.kind !== 'rehearsal') continue;
      const at = key(this.times.at(direction.onsetQuarters));
      if (!marks.has(at)) marks.set(at, direction.text);
    }
    return marks;
  }

  // --- Tempo ---

  /** Put every change of tempo before a note that begins there, in whatever voice has one. */
  private placeTempi(layers: readonly Layer[]): void {
    const sounding = layers.filter((layer) => !layer.silent);
    let moved = 0;
    for (const tempo of this.score.timeMap.tempi) {
      if (!tempo.atQuarters.gt(Rational.ZERO)) continue;
      const at = this.times.at(tempo.atQuarters);
      if (at.isZero()) continue;
      const bar = barAt(this.bars, at);
      if (!bar) continue;
      const text = `[Q:${tempoText(tempo)}]`;
      const layer = sounding.find((each) => bar.start.eq(at) || boundary(each.columns, at));
      if (layer) { layer.marks.push({at, text, field: true}); continue; }
      // Nothing begins there: the last note before it, so that no note is cut for it.
      moved += 1;
      const starts = sounding.map((each) => ({each, start: lastStart(each.columns, at, bar.start)}));
      if (starts.length === 0) continue;
      const nearest = starts.reduce((best, other) => (other.start.gt(best.start) ? other : best));
      nearest.each.marks.push({at: nearest.start, text, field: true});
    }
    if (moved) this.diagnostics.add('abc-tempo-changes-moved', `${moved} changes of tempo during a held note were written before it`);
    for (const layer of layers) layer.marks.sort((a, b) => a.at.cmp(b.at));
  }
}

// --- Times ---

/**
 * The times of a score as ABC writes them. Note values lead to times with small
 * denominators. In music played live there are others: a beat that has one is
 * put on a grid, the same in every part, so that what sounded together still
 * does.
 */
class AbcTimes {
  /** How far a time was moved at most, in quarters. */
  shift = 0;
  private readonly onsets = new Set<string>();
  /** Barlines, and the ends of notes in tuplets: they are as they are written. */
  private readonly fixed = new Set<string>();
  /** How the notes that begin or end at a time divide the beat. */
  private readonly tuplets = new Map<string, number>();
  private readonly grids = new Map<number, {readonly steps: 12 | 16; readonly played: boolean}>();
  private readonly moved = new Map<string, Rational>();

  constructor(score: Score) {
    const beats = new Map<number, Rational[]>();
    const fix = (at: Rational) => { if (oddPart(at.den) <= 99 && at.den <= 4096) this.fixed.add(key(at)); };
    for (const measure of score.measures) { fix(measure.onsetQuarters); fix(measure.offsetQuarters); }
    for (const part of score.parts) for (const note of part.notes) {
      const at = note.onsetQuarters;
      const odd = oddPart(note.duration.tuplet[0]);
      if (odd > 1) {
        for (const each of [at, note.offsetQuarters]) {
          if (oddPart(each.den) > 1) fix(each);
          this.tuplets.set(key(each), odd);
        }
      }
      if (this.onsets.has(key(at))) continue;
      this.onsets.add(key(at));
      const beat = Math.floor(at.toFloat());
      const known = beats.get(beat);
      if (known) known.push(at);
      else beats.set(beat, [at]);
    }
    for (const [beat, times] of beats) {
      // A beat is divided by two or by three, as its notes lie nearer to.
      const error = (steps: number) => times.reduce((sum, at) => sum + Math.abs(at.toFloat() * steps - Math.round(at.toFloat() * steps)) / steps, 0);
      this.grids.set(beat, {steps: error(12) < error(16) ? 12 : 16, played: times.some((at) => !this.written(at))});
    }
  }

  /** Where a note, a tempo or a mark begins. */
  at(at: Rational): Rational { return this.move(at, 1); }

  /** Where a note ends: at the next one, or on a coarser grid, but not where it begins. */
  end(note: Note): Rational {
    const end = note.offsetQuarters;
    const start = this.at(note.onsetQuarters);
    const moved = this.move(end, this.onsets.has(key(end)) ? 1 : 2);
    if (moved.gt(start) || note.duration.quarters.isZero()) return moved;
    const least = start.add(new Rational(1, this.grids.get(Math.floor(note.onsetQuarters.toFloat()))!.steps));
    this.shift = Math.max(this.shift, least.toFloat() - end.toFloat());
    return least;
  }

  /** The note value or tuplet that leads to a time, if there is one. */
  private written(at: Rational): Rational | undefined {
    const odd = oddPart(at.den);
    if (this.fixed.has(key(at)) || (odd <= 9 && at.den <= (odd === 1 ? 32 : odd === 3 ? 24 : 4 * odd))) return at;
    // Files count time in whole ticks, so the notes of a tuplet lie a little beside their places.
    const steps = 8 * (this.tuplets.get(key(at)) ?? 1);
    const near = new Rational(Math.round(at.toFloat() * steps), steps);
    return steps > 8 && Math.abs(near.toFloat() - at.toFloat()) < 1 / 512 ? near : undefined;
  }

  private move(at: Rational, coarser: 1 | 2): Rational {
    const known = `${key(at)}|${coarser}`;
    let moved = this.moved.get(known);
    if (!moved) {
      const {steps, played} = this.grids.get(Math.floor(at.toFloat())) ?? {steps: 16, played: false};
      moved = played && !this.fixed.has(key(at)) ? undefined : this.written(at);
      moved ??= new Rational(Math.round(at.toFloat() * steps / coarser), steps / coarser);
      this.moved.set(known, moved);
      this.shift = Math.max(this.shift, Math.abs(moved.toFloat() - at.toFloat()));
    }
    return moved;
  }
}

/** Tuplet ratio a length is written with; none for a plain note value. */
function ratioOf(note: Note, start: Rational, end: Rational): Ratio | undefined {
  const [actual, normal] = note.duration.tuplet;
  const length = end.sub(start);
  if (actual !== normal && actual < 100 && normal < 100 && oddPart(length.mul(new Rational(actual, normal)).den) === 1) {
    // Programs know tuplets of up to nine notes: ten in the time of twelve are five in that of six.
    const {num, den} = new Rational(actual, normal);
    return actual > 9 ? [num, den] : [actual, normal];
  }
  return plainRatio(length);
}

function plainRatio(length: Rational): Ratio | undefined {
  const odd = oddPart(length.den);
  return odd === 1 ? undefined : [odd, 2 ** Math.floor(Math.log2(odd))];
}

/** The most frequent of a quarter, an eighth and a sixteenth as unit, so that most notes need no number. */
function commonUnit(score: Score, times: AbcTimes): Rational {
  const counts = new Map<number, number>([[1, 0.5], [2, 0], [4, 0]]);
  for (const part of score.parts) for (const note of part.notes) {
    if (note.grace || note.rest) continue;
    const start = times.at(note.onsetQuarters);
    const end = times.end(note);
    const [actual, normal] = ratioOf(note, start, end) ?? [1, 1];
    const {num, den} = end.sub(start).mul(new Rational(actual, normal));
    const unit = num === 1 || num === 3 ? den : 1;
    if (counts.has(unit)) counts.set(unit, counts.get(unit)! + 1);
  }
  return new Rational(1, [...counts].reduce((best, each) => (each[1] > best[1] ? each : best))[0]);
}

// --- Bars ---

/** The bars of the score, with those its metre makes where it has none, up to the last note. */
function scoreBars(score: Score, times: AbcTimes): Bar[] {
  const bars: Bar[] = [];
  let end = Rational.ZERO;
  for (const part of score.parts) for (const note of part.notes) end = max(end, times.end(note));
  let start = Rational.ZERO;
  const fill = (to: Rational, whole: boolean) => {
    while (start.lt(to)) {
      const meter = score.timeMap.timeSignatureAt(start);
      const next = start.add(new Rational(4 * meter.numerator, meter.denominator));
      bars.push({start, end: whole ? next : min(next, to), meter});
      start = bars[bars.length - 1]!.end;
    }
  };
  for (const measure of score.measures) {
    const [from, to] = [times.at(measure.onsetQuarters), times.at(measure.offsetQuarters)];
    if (from.gt(start)) fill(from, false);
    if (!to.gt(start)) continue;
    bars.push({start, end: to, measure, meter: score.timeMap.timeSignatureAt(measure.onsetQuarters)});
    start = to;
  }
  fill(end, true);
  return bars;
}

function barAt(bars: readonly Bar[], at: Rational): Bar | undefined {
  let low = 0;
  let high = bars.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (bars[middle]!.end.gt(at)) high = middle;
    else low = middle + 1;
  }
  return bars[low];
}

// --- Columns ---

/** First column that ends after `at`; the columns of a layer are in order. */
function columnIndex(columns: readonly Column[], at: Rational): number {
  let low = 0;
  let high = columns.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (columns[middle]!.end.gt(at)) high = middle;
    else low = middle + 1;
  }
  return low;
}

function isFree(columns: readonly Column[], start: Rational, end: Rational): boolean {
  const next = columns[columnIndex(columns, start)];
  return !next || next.start.gte(end);
}

const startsAt = (columns: readonly Column[], at: Rational) => columns[columnIndex(columns, at)]?.start.eq(at) ?? false;

/** Whether a column or the silence behind one begins at `at`. */
function boundary(columns: readonly Column[], at: Rational): boolean {
  const index = columnIndex(columns, at);
  return (columns[index]?.start.eq(at) ?? false) || (columns[index - 1]?.end.eq(at) ?? false);
}

/** Where the column or silence that lasts at `at` began, but not before `from`. */
function lastStart(columns: readonly Column[], at: Rational, from: Rational): Rational {
  const index = columnIndex(columns, at);
  const column = columns[index];
  return max(from, column && column.start.lte(at) ? column.start : columns[index - 1]?.end ?? from);
}

function insert(columns: Column[], column: Column): void {
  const index = columnIndex(columns, column.start);
  if (index === columns.length) columns.push(column);
  else columns.splice(index, 0, column);
}

interface Span { readonly note: Note; readonly start: Rational; readonly end: Rational }

/** Whether a layer is silent during all of these, or has a chord of the same length each could join. */
function fits(layer: Layer, spans: readonly Span[]): boolean {
  return spans.every(({note, start, end}) => {
    const next = layer.columns[columnIndex(layer.columns, start)];
    if (!next || next.start.gte(end)) return true;
    return next.start.eq(start) && next.end.eq(end) && !next.notes.some(({pitch}) => pitch.midi === note.pitch!.midi || (pitch.step === note.pitch!.step && pitch.octave === note.pitch!.octave));
  });
}

function columnAt(layer: Layer, start: Rational, end: Rational, ratio: Ratio | undefined): Column {
  const found = layer.columns[columnIndex(layer.columns, start)];
  if (found?.start.eq(start)) return found;
  const column: Column = {start, end, notes: [], ratio, sources: [], slurStarts: 0, slurEnds: 0};
  insert(layer.columns, column);
  return column;
}

/** Slurs whose two ends are in the same line of notes; ABC closes the innermost one first. */
function pairSlurs(columns: readonly Column[]): void {
  const open = new Map<number, Column>();
  for (const column of columns) {
    const marks = column.sources.flatMap((note) => slurMarks(note));
    for (const {type, number = 1} of marks) if (type === 'stop' && open.has(number)) {
      open.get(number)!.slurStarts += 1;
      column.slurEnds += 1;
      open.delete(number);
    }
    for (const {type, number = 1} of marks) if (type === 'start') open.set(number, column);
  }
}

function slurMarks({slur}: Note): readonly SlurMark[] {
  if (slur === undefined) return [];
  if (typeof slur === 'string') return [{type: slur}];
  return Array.isArray(slur) ? slur as readonly SlurMark[] : [slur as SlurMark];
}

// --- Header ---

/** The text of a field. A colon or a bar line behind `C:` would make a note of the letter. */
const fieldText = (value: string) => encodeAbcText(value).replace(/^[:|]/, '\\$&');

function tempoText({bpm, unit = 1}: {bpm: number; unit?: number}): string {
  const beat = Rational.from(unit).div(new Rational(4));
  return `${beat.num}/${beat.den}=${Number(bpm.toFixed(4))}`;
}

const CLEF_NAMES: Readonly<Record<string, string>> = {
  G2: 'treble', F4: 'bass', C3: 'alto', C4: 'tenor', C1: 'soprano', C2: 'mezzosoprano', F3: 'baritone', G: 'treble', F: 'bass', C: 'alto',
};

/** `clef=bass`, or nothing for a sign ABC does not know. */
function clefText({sign, line, octaveChange = 0}: Clef): string {
  if (sign === 'percussion') return 'clef=perc';
  if (sign === 'TAB') return '';
  const name = CLEF_NAMES[`${sign}${line ?? ''}`] ?? `${CLEF_NAMES[sign]}${line}`;
  const octaves = Math.abs(octaveChange) === 1 ? '8' : Math.abs(octaveChange) === 2 ? '15' : '';
  return `clef=${name}${octaves ? `${octaveChange > 0 ? '+' : '-'}${octaves}` : ''}`;
}

/** Octaves that `clefText` tells a reader to move the notes by. */
const clefOctaves = (clef: Clef | undefined) => (clef && clef.sign !== 'percussion' && clef.sign !== 'TAB' && Math.abs(clef.octaveChange ?? 0) <= 2 ? clef.octaveChange ?? 0 : 0);

function clefsOf(part: Part): {at: Rational; staff: number; clef: Clef}[] {
  return (part.clefChanges ?? []).map(({onsetQuarters, staff, clef}) => ({at: onsetQuarters, staff, clef}));
}

/** `{(P1 P1v2) P1v3}` for the layers of a part, staff by staff; a part of one layer stands alone. */
function scoreGroup(layers: readonly Layer[]): string {
  if (layers.length === 1) return layers[0]!.id;
  const staves = new Map<number, string[]>();
  for (const {staff, id} of layers) staves.set(staff, [...(staves.get(staff) ?? []), id]);
  return `{${[...staves].sort(([a], [b]) => a - b).map(([, ids]) => (ids.length > 1 ? `(${ids.join(' ')})` : ids[0]!)).join(' ')}}`;
}

/**
 * The drum that sounds at each place of the staff. ABC has one for a place, and
 * takes it for the notes of a voice on the drum channel.
 */
function drumMap(part: Part): {drums: Map<string, number>; only: boolean; lost: boolean} {
  const drums = new Map<string, number>();
  const only = part.notes.some((note) => note.unpitched) && part.notes.every((note) => note.unpitched || note.rest);
  let lost = false;
  for (const {unpitched, percussion, pitch} of part.notes) if (unpitched && pitch) {
    const place = pitchText(pitch.step, pitch.octave);
    const sound = percussion ?? pitch.midi;
    if ((drums.get(place) ?? sound) !== sound || (!only && sound !== pitch.midi)) lost = true;
    else drums.set(place, sound);
  }
  return {drums, only, lost};
}

function voiceLines({id, part, clefs}: Layer, first: boolean): string[] {
  const quoted = (value: string) => `"${encodeAbcText(value).replace(/"/g, '&quot;')}"`;
  const transpose = (part.transpose?.chromatic ?? 0) + 12 * (part.transpose?.octaveChange ?? 0);
  const clef = clefs[0]?.at.isZero() ? clefText(clefs[0].clef) : '';
  const lines = [[
    `V:${id}`, clef, transpose ? `transpose=${transpose}` : '',
    first && part.name ? `name=${quoted(part.name)}` : '', first && part.abbreviation ? `snm=${quoted(part.abbreviation)}` : '',
  ].filter(Boolean).join(' ')];
  const {drums, only} = drumMap(part);
  const channel = only ? 9 : part.midiChannel;
  if (channel !== undefined) lines.push(`%%MIDI channel ${channel + 1}`);
  if (only) for (const [place, sound] of drums) lines.push(`%%MIDI drummap ${place} ${sound}`);
  if (part.midiProgram !== undefined) lines.push(`%%MIDI program ${part.midiProgram}`);
  return lines;
}

// --- Music ---

/** The keys a part is written in, asked bar by bar: its own, or those of the measures. */
class PartKeys {
  private next = 0;

  constructor(private readonly part: Part | undefined) {}

  /** The key named at a bar, and for the first bar also the one of a score that names none. */
  at(bar: Bar | undefined): KeySignature | undefined {
    if (!bar) return undefined;
    const own = this.part?.keyChanges;
    let signature = own ? undefined : bar.measure?.keySignature;
    while (own && this.next < own.length && own[this.next]!.onsetQuarters.lte(bar.start)) signature = own[this.next++]!.keySignature;
    return signature ?? (bar.start.isZero() ? {fifths: 0} : undefined);
  }
}

/** Writes the lines of one voice, in order: clef, key and accidentals go on from one to the next. */
class LayerWriter {
  private readonly keys: PartKeys;
  private column = 0;
  private clef = 0;
  private mark = 0;
  private octaves = 0;
  private keyName: string;
  private alters: Record<Step, number>;
  private meter: TimeSignature | undefined;
  /** Accidentals of the bar by letter, and by letter and octave: readers differ in which of them hold. */
  private readonly accidentals = new Map<string, number>();
  private readonly lyrics: string[] = [];

  constructor(
    private readonly layer: Layer,
    private readonly bars: readonly Bar[],
    private readonly unit: Rational,
    /** The key of the header. */
    signature: KeySignature | undefined,
    /** The marks of the bars by place, for the first voice only. */
    private readonly rehearsals?: ReadonlyMap<string, string>,
  ) {
    this.keys = new PartKeys(layer.part);
    this.keyName = abcKeyName(signature);
    this.alters = signatureAlters(signature?.fifths ?? 0);
    this.meter = bars[0]?.meter;
    if (layer.clefs[0]?.at.isZero()) {
      this.octaves = clefOctaves(layer.clefs[0].clef);
      this.clef = 1;
    }
  }

  line(from: number, to: number): {music: string; lyrics: string} {
    this.lyrics.length = 0;
    const music = this.bars.slice(from, to).map((bar, index) => this.bar(bar, this.bars[from + index - 1], this.bars[from + index + 1])).join(' ');
    return {music, lyrics: this.lyrics.join(' ')};
  }

  private bar(bar: Bar, before: Bar | undefined, after: Bar | undefined): string {
    const {measure} = bar;
    this.accidentals.clear();
    let text = '';
    if (measure?.repeat?.start) text += '|: ';
    else if (measure?.barlineStart === 'heavy-light') text += '[| ';
    // A double bar line or a repeat sign inside an ending closes it, so that it is opened again.
    if (measure?.volta?.length && !(sameEnding(before, bar) && !measure.repeat?.start && !/^(?::+\||\|\||\|\])$/.test(endBarline(before!, bar)))) text += `[${measure.volta.join(',')} `;
    if (this.meter && (this.meter.numerator !== bar.meter.numerator || this.meter.denominator !== bar.meter.denominator)) {
      text += `[M:${bar.meter.numerator}/${bar.meter.denominator}]`;
      this.meter = bar.meter;
    }
    const signature = this.keys.at(bar);
    if (signature) text += this.changeKey(signature);
    const rehearsal = this.rehearsals && (measure?.rehearsal ?? this.rehearsals.get(key(bar.start)));
    if (rehearsal) text += `[P:${fieldText(rehearsal).replace(/\]/g, ')')}]`;
    return `${text}${this.pieces(bar, after === undefined)} ${endBarline(bar, after)}`;
  }

  private changeKey(signature: KeySignature): string {
    const name = abcKeyName(signature);
    if (name === this.keyName) return '';
    this.keyName = name;
    this.alters = signatureAlters(signature.fifths);
    return `[K:${name}]`;
  }

  /** The notes and rests of a bar. */
  private pieces(bar: Bar, last: boolean): string {
    const pieces = this.divide(bar);
    const beat = beatOf(bar.meter);
    let text = '';
    let tuplet: {ratio: Ratio; start: Rational; count: number; at: number; shortest: Rational} | undefined;
    const close = () => {
      if (!tuplet) return;
      text = `${text.slice(0, tuplet.at)}${tupletText(tuplet.ratio, tuplet.count)}${text.slice(tuplet.at)}`;
      tuplet = undefined;
    };
    let beamed = false;
    pieces.forEach((piece, index) => {
      const {ratio} = piece;
      if (tuplet && (!ratio || ratio[0] !== tuplet.ratio[0] || ratio[1] !== tuplet.ratio[1] || tuplet.count === 99)) close();
      const inBeat = !piece.start.sub(bar.start).div(beat).eq(new Rational(Math.floor(piece.start.sub(bar.start).div(beat).toFloat())));
      const short = piece.end.sub(piece.start).lt(Rational.ONE) && Boolean(piece.column?.notes.length);
      if (index > 0 && !(beamed && short && (inBeat || (tuplet && tuplet.count > 0)))) text += ' ';
      const {before, note} = this.piece(piece);
      text += before;
      if (ratio && !tuplet) tuplet = {ratio, start: piece.start, count: 0, at: text.length, shortest: piece.end.sub(piece.start)};
      text += note;
      if (tuplet) {
        tuplet.count += 1;
        tuplet.shortest = min(tuplet.shortest, piece.end.sub(piece.start));
        // A tuplet is full where its notes have lasted as long as plain ones could, and as many of the shortest would.
        const lasted = piece.end.sub(tuplet.start);
        if (oddPart(lasted.den) === 1 && lasted.gte(tuplet.shortest.mul(new Rational(tuplet.ratio[0])))) close();
      }
      beamed = short;
    });
    close();
    // Marks and grace notes behind the last note have no other to stand before.
    if (last) text += `${this.gracesAt(bar.end)}${this.marksBefore(undefined).words}`;
    return text;
  }

  /** Divide a bar where a note begins or ends, and where no single note value is as long. */
  private divide(bar: Bar): Piece[] {
    const {columns} = this.layer;
    const pieces: Piece[] = [];
    let at = bar.start;
    const add = (to: Rational, column?: Column): void => {
      const length = to.sub(at);
      // A rest in a tuplet belongs to it: it is divided like the note before or behind it.
      const near = [column?.ratio, pieces[pieces.length - 1]?.ratio, column ? undefined : columns[this.column]?.ratio];
      const ratio = oddPart(length.den) === 1 && !column?.ratio ? undefined
        : near.find((each) => each && oddPart(length.mul(new Rational(each[0], each[1])).den) === 1) ?? plainRatio(length);
      const scale = ratio ? new Rational(ratio[0], ratio[1]) : Rational.ONE;
      if (noteValues(length.mul(scale)).length > 1) {
        // What no single note value holds is cut where the beats are.
        const from = at.sub(bar.start).toFloat();
        const next = bar.start.add(new Rational(Math.floor(from) + 1));
        const last = bar.start.add(new Rational(Math.ceil(to.sub(bar.start).toFloat()) - 1));
        const cut = from % 1 !== 0 && next.lt(to) ? next : from % 1 === 0 && last.gt(at) && last.lt(to) && !Number.isInteger(to.sub(bar.start).toFloat()) ? last : undefined;
        if (cut) { add(cut, column); add(to, column); return; }
      }
      let start = at;
      for (const value of noteValues(length.mul(scale))) {
        const end = start.add(value.div(scale));
        pieces.push({start, end, column, ratio});
        start = end;
      }
      at = to;
    };
    while (this.column < columns.length && columns[this.column]!.start.lt(bar.end)) {
      const column = columns[this.column]!;
      const start = max(column.start, bar.start);
      if (start.gt(at)) add(start);
      add(min(column.end, bar.end), column);
      // A column that lasts longer goes on in the next bar.
      if (column.end.gt(bar.end)) break;
      this.column += 1;
    }
    if (at.lt(bar.end)) add(bar.end);
    return pieces;
  }

  private piece({start, end, column, ratio}: Piece): {before: string; note: string} {
    const begins = column?.start.eq(start) ?? false;
    // Fields first, then grace notes, then words: the order in which programs look for them.
    const marks = this.marksBefore(end);
    const before = `${this.clefAt(start)}${marks.fields}${this.gracesAt(start)}${marks.words}`;
    const length = this.length(end.sub(start).mul(ratio ? new Rational(ratio[0], ratio[1]) : Rational.ONE));
    if (!column || column.rest) {
      const signs = begins && column ? this.signs(column) : '';
      return {before, note: `${signs}${column ? (column.rest === 'hidden' ? 'x' : 'z') : this.layer.gaps}${length}`};
    }
    const ends = column.end.eq(end);
    const notes = [...column.notes].sort((a, b) => a.pitch.midi - b.pitch.midi);
    const texts = notes.map(({pitch, held}) => this.pitch(pitch, !begins || held));
    const holds = notes.map((note) => !ends || note.holds);
    const all = holds.every(Boolean);
    const body = notes.length === 1 ? `${texts[0]}${length}` : `[${texts.map((text, index) => `${text}${!all && holds[index] ? '-' : ''}`).join('')}]${length}`;
    this.lyrics.push(begins ? this.syllable(column) : '*');
    return {
      before,
      note: `${begins ? `${'('.repeat(column.slurStarts)}${this.signs(column)}` : ''}${body}${all ? '-' : ''}${ends ? ')'.repeat(column.slurEnds) : ''}`,
    };
  }

  private signs(column: Column): string {
    const signs = new Set<string>();
    for (const note of column.sources) {
      for (const ornament of note.ornaments ?? []) signs.add(ORNAMENTS[ornament]);
      for (const articulation of note.articulations ?? []) signs.add(ARTICULATIONS[articulation]);
    }
    return [...signs].join('');
  }

  private syllable(column: Column): string {
    const lyric = column.sources.find((note) => note.lyric)?.lyric;
    if (!lyric) return '*';
    const goesOn = /\S\s*-$/.test(lyric);
    const text = encodeAbcText(goesOn ? lyric.slice(0, -1) : lyric).replace(/~/g, '&#126;').replace(/[-_*|]/g, '\\$&').replace(/ /g, '~');
    return `${text || '*'}${goesOn ? '-' : ''}`;
  }

  /** A length in units: `3`, `/`, `3/2`. */
  private length(quarters: Rational): string {
    const {num, den} = quarters.div(this.unit);
    if (den === 1) return num === 1 ? '' : String(num);
    return `${num === 1 ? '' : num}/${den === 2 ? '' : den}`;
  }

  /** A pitch with the accidental it needs, whichever way a reader takes those before it in the bar. */
  private pitch(pitch: Pitch, held = false): string {
    const {step, alter} = pitch;
    const octave = pitch.octave - this.octaves;
    let text = '';
    if (!held) {
      const place = `${step}${octave}`;
      const inKey = this.alters[step];
      if ((this.accidentals.get(step) ?? inKey) !== alter || (this.accidentals.get(place) ?? inKey) !== alter) {
        text = alter === 0 ? '=' : (alter > 0 ? '^' : '_').repeat(Math.abs(alter));
        this.accidentals.set(step, alter);
        this.accidentals.set(place, alter);
      }
    }
    return `${text}${pitchText(step, octave)}`;
  }

  private gracesAt(at: Rational): string {
    const notes = this.layer.graces.get(key(at));
    if (!notes) return '';
    this.layer.graces.delete(key(at));
    const chords: GraceNote[][] = [];
    for (const grace of notes) {
      if (grace.note.chord && chords.length) chords[chords.length - 1]!.push(grace);
      else chords.push([grace]);
    }
    const slash = notes.some(({note}) => typeof note.grace === 'object' && note.grace.slash);
    return `{${slash ? '/' : ''}${chords.map((chord) => {
      const texts = chord.map(({note, holds}) => `${this.pitch(note.pitch!)}${holds ? '-' : ''}`);
      return texts.length > 1 ? `[${texts.join('')}]` : texts[0];
    }).join('')}}`;
  }

  /** The marks before a note that ends at `end`; all that are left without one. */
  private marksBefore(end: Rational | undefined): {fields: string; words: string} {
    const {marks} = this.layer;
    let fields = '';
    let words = '';
    for (; this.mark < marks.length && (!end || marks[this.mark]!.at.lt(end)); this.mark += 1) {
      const {text, field} = marks[this.mark]!;
      if (field) fields += text;
      else words += text;
    }
    return {fields, words};
  }

  private clefAt(at: Rational): string {
    const {clefs} = this.layer;
    let changed: Clef | undefined;
    for (; this.clef < clefs.length && clefs[this.clef]!.at.lte(at); this.clef += 1) changed = clefs[this.clef]!.clef;
    if (!changed) return '';
    this.octaves = clefOctaves(changed);
    const text = clefText(changed);
    return text ? `[K:${text}]` : '';
  }
}

/** A letter with its octave marks: `c'`, `C,`. */
const pitchText = (step: Step, octave: number) => (octave > 4 ? `${step.toLowerCase()}${"'".repeat(octave - 5)}` : `${step}${','.repeat(4 - octave)}`);

/** The note values, tied to each other, that last as long: without, with one or with two dots. */
function noteValues(length: Rational): Rational[] {
  const values: Rational[] = [];
  let rest = length;
  while (rest.gt(Rational.ZERO)) {
    const power = Math.floor(Math.log2(rest.toFloat()));
    const plain = new Rational(2 ** Math.max(0, power), 2 ** Math.max(0, -power));
    const value = [7, 3].map((dots) => plain.mul(new Rational(dots, dots === 7 ? 4 : 2))).find((dotted) => dotted.eq(rest)) ?? plain;
    values.push(value);
    rest = rest.sub(value);
  }
  return values;
}

function tupletText([actual, normal]: Ratio, count: number): string {
  const usual = ({2: 3, 3: 2, 4: 3, 6: 2, 8: 3} as Readonly<Record<number, number>>)[actual] === normal;
  if (usual && count === actual) return `(${actual}`;
  return `(${actual}:${normal}:${count}`;
}

/** Notes shorter than a quarter are joined within this much time. */
function beatOf({numerator, denominator}: TimeSignature): Rational {
  return denominator >= 8 && numerator % 3 === 0 ? new Rational(12, denominator) : Rational.ONE;
}

function sameEnding(a: Bar | undefined, b: Bar): boolean {
  return a?.measure?.volta?.join() === b.measure?.volta?.join();
}

/** The barline behind a bar. An ending that is over needs a sign that closes it. */
function endBarline({measure}: Bar, after: Bar | undefined): string {
  // `:|` plays a passage twice at least: one that is played once ends with a double bar line.
  const once = measure?.repeat?.end && (measure.repeat.times ?? 2) < 2 && !measure.volta;
  if (measure?.repeat?.end && !once) return `${':'.repeat(Math.max(1, Math.min(99, (measure.repeat.times ?? 2) - 1)))}|`;
  const style = measure?.barlineEnd;
  if (style === 'light-heavy' || once) return '|]';
  if (style === 'light-light' || (measure?.volta?.length && after && !after.measure?.volta?.length)) return '||';
  return style === 'dotted' ? '.|' : style === 'none' ? '[|]' : style === 'heavy-light' ? '[|' : '|';
}
