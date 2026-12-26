// Guitar tablature for `<score-view type="tab">` (DEC-129): every note on the
// string and fret `arrangeForGuitar` chose, the bars laid left to right with
// the rhythm of the attacks below the strings, scrolling to follow playback
// the way the staff does. Playback stays borrowed; nothing here makes sound.

import {stylePlayhead} from '@webmusic/ui/stage';
import type {Score} from '../../../core';
import {arrangeForGuitar, type GuitarArrangement, type GuitarPosition} from '../../core/guitar-arrangement';
import {metricGroupAt} from '../../core/staff-beaming';
import {isPerformedTimeline, writePerformedRhythm} from '../../core/performed-rhythm';
import {staffMeasureGrid, type StaffNotationMeasure} from '../../core/staff-notation';
import {secondsToQuarters} from '../../core/note-sequence';
import type {ScoreNoteSequence, ScoreSequenceNote, TabRenderOptions} from '../../core/types';
import {BaseVisualizer, makeClipped, makeScrollable, readLeftToRight, ScrollType, setExplicitSize, SVG_NS, SCROLL_BOX_ATTRIBUTE} from './base';

export type TabSVGVisualizerConfig = TabRenderOptions;

/** How the rhythm of one column is written below the strings. */
export interface TabRhythm {
  /** Beams or flags: 0 for a quarter or longer, 1 for an eighth, 2 for a sixteenth. */
  readonly beams: number;
  /** A whole note has no stem; a half note a short one. */
  readonly stem: 'none' | 'short' | 'full';
  readonly dotted: boolean;
  /** Three in the time of two. */
  readonly triplet: boolean;
}

/** One moment of the tablature: the notes struck together and where they are drawn. */
export interface TabColumn {
  readonly quarter: number;
  /** Its written place, which differs from `quarter` where a performed score plays beside the beat. */
  readonly written: number;
  /** Logical x, before the view's scale. */
  readonly x: number;
  readonly positions: readonly GuitarPosition[];
  readonly rhythm: TabRhythm;
}

/** One bar of the tablature. */
export interface TabBar {
  readonly number: number;
  readonly start: number;
  readonly stop: number;
  /** Logical x of its opening and closing barline. */
  readonly x: number;
  readonly end: number;
  /** The meter in force, which groups the beams. */
  readonly meter: {readonly numerator: number; readonly denominator: number};
  /** Whether the bar draws its meter: the first bar, and one that changes it. */
  readonly meterShown: boolean;
  readonly columns: readonly TabColumn[];
}

/** The tablature's layout in logical units, before the view's scale. */
export interface TabLayout {
  readonly strings: number;
  readonly width: number;
  readonly height: number;
  /** Logical y of the top string: deeper when the score has bends, vibrato, P.M. or let ring to draw above it. */
  readonly top: number;
  readonly bars: readonly TabBar[];
}

const STANDARD_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** Logical units: string spacing, the room above and below, the held header. */
const GAP = 12;
const TOP = 30;
/** Room for the rows of symbols above the strings: bends and vibrato, then P.M. and let ring. */
const SYMBOL_ROOM = 26;
const BOTTOM = 46;
const HEADER = 34;
/** Logical width of a quarter note, and the least room between two columns. */
const QUARTER = 46;
const MIN_GAP = 15;
const WIDE_GAP = 20;
const BAR_PAD = 12;
const METER = 20;
const FONT = 10.5;
const STEM_TOP = 6;
const STEM = 24;
const BEAM = 2.6;
const BEAM_STEP = 4.6;
const BASES = [4, 2, 1, 0.5, 0.25, 0.125, 0.0625];

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

function written(base: number, dotted: boolean, triplet: boolean): TabRhythm {
  return {beams: base >= 1 ? 0 : Math.round(Math.log2(1 / base)), stem: base >= 4 ? 'none' : base >= 2 ? 'short' : 'full', dotted, triplet};
}

/** The written value of a gap between attacks, in quarters: plain, dotted or a triplet, else the longest plain value that fits. */
export function tabRhythm(quarters: number): TabRhythm {
  for (const base of BASES) {
    if (near(quarters, base)) return written(base, false, false);
    if (near(quarters, base * 1.5)) return written(base, true, false);
    if (near(quarters, base * 2 / 3)) return written(base, false, true);
  }
  return written(BASES.find((base) => base <= quarters + 1e-6) ?? BASES[BASES.length - 1]!, false, false);
}

/** What stands on the string for a position: its fret, in angle brackets for a natural harmonic. */
export function fretLabel(position: GuitarPosition): string {
  return position.technique?.harmonic === 'natural' ? `<${position.fret}>` : String(position.fret);
}

/** Widths of the letters over the strings, in logical units, and the room between two at one place. */
const LETTER_WIDTH: Record<string, number> = {H: 6, P: 6, 'sl.': 10, 'A.H.': 17};
const LETTER_GAP = 1.5;

/** One letter over the strings: where it belongs, the string it is for and what it says. */
interface TabLetter {readonly x: number; readonly string: number; readonly value: string; readonly symbol: string}

/** Letters in one row, none over another: the same letter at one place is written once, and others there stand side by side, the highest string's first. */
function spreadLetters(letters: readonly TabLetter[]): TabLetter[] {
  const groups: {letters: TabLetter[]; middle: number; width: number}[] = [];
  for (const letter of [...letters].sort((a, b) => (near(a.x, b.x) ? b.string - a.string : a.x - b.x))) {
    const last = groups[groups.length - 1];
    if (last?.letters.some((other) => near(other.x, letter.x) && other.value === letter.value)) continue;
    let group = {letters: [letter], middle: letter.x, width: LETTER_WIDTH[letter.value]!};
    // A group too near the one before joins it, about the middle of both, which may bring it to the next.
    for (let before = groups[groups.length - 1]; before && group.middle - before.middle < (group.width + before.width) / 2; before = groups[groups.length - 1]) {
      groups.pop();
      const joined = [...before.letters, ...group.letters];
      group = {letters: joined, middle: joined.reduce((sum, each) => sum + each.x, 0) / joined.length, width: before.width + LETTER_GAP + group.width};
    }
    groups.push(group);
  }
  return groups.flatMap(({letters: row, middle, width}) => {
    let left = middle - width / 2;
    return row.map((letter) => {
      const wide = LETTER_WIDTH[letter.value]!;
      const x = left + wide / 2;
      left += wide + LETTER_GAP;
      return {...letter, x};
    });
  });
}

/** Where the notes of the parts that only have times are written, by the arrangement's keys. */
function writtenPlaces(score: Score, measures: readonly StaffNotationMeasure[], arrangement: GuitarArrangement): Map<string, number> {
  const places = new Map<string, number>();
  const keys = new Map(score.parts.filter((part) => isPerformedTimeline(score.measures.length > 0, part.notes))
    .flatMap((part) => part.notes.map((note) => [note, `${part.id}/${note.id}`] as const).filter(([, key]) => arrangement.positions.has(key))));
  if (!keys.size) return places;
  for (const event of writePerformedRhythm([...keys.keys()], measures)) {
    if (!event.continuedFromPrevious) for (const note of event.notes) places.set(keys.get(note)!, event.onsetQuarters.toFloat());
  }
  return places;
}

const labelWidth = (label: string): number => label.length * FONT * 0.6;
/** Room a column's widest label needs beside its neighbour's, and a bend's arrow after it. */
function columnRoom(group: readonly GuitarPosition[]): {width: number; bend: boolean} {
  return {width: Math.max(...group.map((position) => labelWidth(fretLabel(position)))), bend: group.some((position) => position.technique?.bend)};
}

/** Bars and columns of a score's guitar arrangement, spaced by time with room for every fret number. */
export function layoutGuitarTab(score: Score, arrangement: GuitarArrangement): TabLayout {
  const strings = arrangement.tuning.length;
  // The bars of the staff: a score without measures of its own, such as a MIDI file, still has metres.
  const grid = staffMeasureGrid(score);
  const places = writtenPlaces(score, grid, arrangement);
  const placed = [...arrangement.positions].map(([key, position]) => ({position, at: places.get(key) ?? position.startQuarters}))
    .sort((a, b) => a.at - b.at || a.position.startQuarters - b.position.startQuarters || a.position.string - b.position.string);
  const measures = grid.map((measure) => ({number: measure.number, start: measure.startQuarters.toFloat(),
    stop: measure.endQuarters.toFloat(), meter: measure.timeSignature}));
  const bars: TabBar[] = [];
  let x = HEADER + 4;
  let at = 0;
  let meter = {numerator: 4, denominator: 4};
  measures.forEach((measure, index) => {
    const shown = index === 0 || measure.meter.numerator !== meter.numerator || measure.meter.denominator !== meter.denominator;
    meter = {numerator: measure.meter.numerator, denominator: measure.meter.denominator};
    const lastMeasure = index === measures.length - 1;
    const groups: {at: number; positions: GuitarPosition[]}[] = [];
    while (at < placed.length && (placed[at]!.at < measure.stop - 1e-9 || lastMeasure)) {
      const {position, at: written} = placed[at]!;
      const group = groups[groups.length - 1];
      // A string plays one note at a time, however near two strokes on it are.
      if (group && near(group.at, written) && (near(group.positions[0]!.startQuarters, position.startQuarters) ||
        !group.positions.some((other) => other.string === position.string))) group.positions.push(position);
      else groups.push({at: written, positions: [position]});
      at += 1;
    }
    const left = x + BAR_PAD + (shown ? METER : 0);
    const columns: TabColumn[] = [];
    let previous = -Infinity;
    let before = {width: 0, bend: false};
    groups.forEach((group, column) => {
      const quarter = group.at;
      const next = groups.find((other, index) => index > column && other.at > quarter)?.at ?? Math.max(measure.stop, quarter);
      const room = columnRoom(group.positions);
      const wide = room.width > FONT || before.width > FONT;
      const gap = Math.max(wide ? WIDE_GAP : MIN_GAP, (room.width + before.width) / 2 + 7) + (before.bend ? 10 : 0);
      const spaced = Math.max(left + (quarter - measure.start) * QUARTER, previous + gap);
      columns.push({quarter: Math.min(...group.positions.map((position) => position.startQuarters)), written: quarter, x: spaced, positions: group.positions, rhythm: tabRhythm(next - quarter)});
      previous = spaced;
      before = room;
    });
    const end = Math.max(left + (measure.stop - measure.start) * QUARTER - BAR_PAD / 2, previous + MIN_GAP);
    bars.push({number: measure.number, start: measure.start, stop: measure.stop, x, end, meter, meterShown: shown, columns});
    x = end;
  });
  const raised = placed.some(({position: {technique}}) => technique?.bend || technique?.vibrato || technique?.palmMute || technique?.letRing);
  const top = TOP + (raised ? SYMBOL_ROOM : 0);
  return {strings, width: x + 8, height: top + GAP * (strings - 1) + BOTTOM, top, bars};
}

/** Columns that share a beam: within one beat of the meter in force, each an eighth or shorter. */
export function beamGroups(bar: TabBar): TabColumn[][] {
  const {denominator} = bar.meter;
  const beatAt = denominator >= 8 ? metricGroupAt({start: 0, ...bar.meter}) : (offset: number) => Math.floor((offset + 1e-6) * denominator / 4);
  const groups: TabColumn[][] = [];
  let beatIndex = -1;
  for (const column of bar.columns) {
    const index = beatAt(column.written - bar.start);
    const group = groups[groups.length - 1];
    if (column.rhythm.beams > 0 && group && group[0]!.rhythm.beams > 0 && index === beatIndex) group.push(column);
    else groups.push([column]);
    beatIndex = index;
  }
  return groups;
}

function element<K extends keyof SVGElementTagNameMap>(document: Document, name: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

/** Scrolling guitar tablature drawn from the score's arrangement; playback remains borrowed. */
export class TabSVGVisualizer extends BaseVisualizer {
  private readonly container: HTMLDivElement;
  private readonly tabConfig: TabSVGVisualizerConfig;
  private readonly arrangement: GuitarArrangement;
  private readonly layout: TabLayout;
  private readonly scale: number;
  private viewport!: HTMLDivElement;
  private svg!: SVGSVGElement;
  private playhead!: HTMLDivElement;
  private paints = new Map<string, SVGElement[]>();
  private active = new Set<SVGElement>();
  /** The inverted square behind each fret number that has sounded, made the first time it does. */
  private chips = new WeakMap<SVGElement, SVGRectElement>();
  private anchors: {quarter: number; x: number}[] = [];
  private position?: number;
  private followRequested = false;
  private cleanups: Array<() => void> = [];

  constructor(sequence: ScoreNoteSequence, container: HTMLDivElement, config: TabSVGVisualizerConfig = {}, score: Score) {
    super(sequence, config);
    this.container = container;
    this.tabConfig = config;
    this.scale = this.config.noteHeight / 6;
    this.arrangement = arrangeForGuitar(score, {
      ...(config.tuning ? {tuning: config.tuning} : {}),
      ...(config.frets !== undefined ? {frets: config.frets} : {}),
    });
    this.layout = layoutGuitarTab(score, this.arrangement);
    try { this.render(); } catch (error) { this.dispose(); throw error; }
  }

  /** The arrangement the tablature draws: each note's string and fret. */
  public get guitarArrangement(): GuitarArrangement { return this.arrangement; }
  /** The window that scrolls the tablature. */
  public get scrollViewport(): HTMLElement { return this.viewport; }

  protected clear(): void { this.clearActiveNotes(); }
  public redraw(note?: ScoreSequenceNote, follow = false): number | null {
    if (this.disposed) return null;
    if (!note) { this.clearActiveNotes(); return null; }
    return this.redrawAtTime(note.startTime, follow);
  }
  public redrawAtTime(seconds: number, follow = true): number | null {
    if (this.disposed) return null;
    if (!Number.isFinite(seconds)) throw new RangeError('Score view time must be finite.');
    const quarter = secondsToQuarters(this.noteSequence.tempos, Math.max(0, seconds));
    const sounding: string[] = [];
    const range = this.getActiveTimeCandidateRange(seconds);
    for (let i = range.start; i < range.end; i += 1) {
      const note = this.noteSequence.notes[i]!;
      if (note.startTime <= seconds && seconds < note.endTime) sounding.push(`${note.partId}/${note.noteId}`);
    }
    // One fret to a string, by the rule the fretboard lights by.
    const next = new Set(this.arrangement.soundingAt(quarter, sounding).flatMap(({partId, noteId}) => this.paints.get(`${partId}/${noteId}`) ?? []));
    for (const paint of this.active) if (!next.has(paint)) this.setActive(paint, false);
    for (const paint of next) if (!this.active.has(paint)) this.setActive(paint, true);
    this.active = next;
    this.position = seconds;
    this.followRequested = follow && seconds >= 0 && seconds <= this.noteSequence.totalTime;
    const x = this.xAtQuarter(quarter) * this.scale;
    if (this.followRequested) this.follow(x, quarter);
    this.paintViewport();
    return x;
  }
  public clearActiveNotes(): void {
    if (this.disposed) return;
    for (const paint of this.active) this.setActive(paint, false);
    this.active.clear();
    this.position = undefined;
    this.followRequested = false;
    if (this.playhead) this.playhead.hidden = true;
  }
  public override dispose(): void {
    if (this.disposed) return;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.paints.clear();
    this.active.clear();
    this.container.replaceChildren();
    this.container.removeAttribute(SCROLL_BOX_ATTRIBUTE);
    super.dispose();
  }

  /** A sounding fret is inverted, not only recoloured: a square of the active colour with the number cut out of it. */
  private setActive(paint: SVGElement, active: boolean): void {
    paint.toggleAttribute('data-active', active);
    paint.style.fill = active ? 'var(--webscore-tab-halo)' : 'var(--webscore-tab-note)';
    paint.style.fontWeight = active ? '600' : '';
    // The halo that parts an idle number from its string would cover the square.
    paint.style.stroke = active ? 'none' : '';
    let chip = this.chips.get(paint);
    if (active && !chip) {
      const width = (paint.textContent?.length ?? 1) * FONT * 0.6 + 4.5;
      const height = FONT + 3;
      chip = element(this.container.ownerDocument, 'rect', {x: Number(paint.getAttribute('x')) - width / 2, y: Number(paint.getAttribute('y')) - height / 2,
        width, height, 'data-webscore-tab-chip': ''});
      chip.style.fill = 'var(--webscore-tab-active)';
      chip.style.stroke = 'none';
      paint.before(chip);
      this.chips.set(paint, chip);
    }
    if (chip) chip.style.display = active ? '' : 'none';
  }

  private render(): void {
    const document = this.container.ownerDocument;
    const {strings, width, height, bars, top} = this.layout;
    const scale = this.scale;
    this.container.replaceChildren();
    this.container.style.position = 'relative';
    this.container.style.minWidth = '0';
    readLeftToRight(this.container);
    this.container.style.setProperty('--webscore-tab-note', this.config.noteColor ?? `rgb(${this.config.noteRGB})`);
    this.container.style.setProperty('--webscore-tab-active', this.config.activeNoteColor ?? `rgb(${this.config.activeNoteRGB})`);
    this.container.style.setProperty('--webscore-tab-halo', 'var(--wm-score-view-background, var(--wm-stage-background, var(--wm-stage-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111))))))');
    makeClipped(this.container);
    this.viewport = document.createElement('div');
    this.viewport.setAttribute('part', 'score-tab-viewport');
    this.viewport.dataset.webscoreTabTimeline = '';
    this.viewport.setAttribute('role', 'region');
    this.viewport.setAttribute('aria-label', 'Guitar tablature timeline');
    this.viewport.style.cssText = 'width:100%;min-width:0;position:relative;';
    this.container.append(this.viewport);
    makeScrollable(this.viewport, 'x');
    makeClipped(this.viewport, 'y');
    this.container.setAttribute(SCROLL_BOX_ATTRIBUTE, '');
    this.svg = element(document, 'svg', {viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true'});
    this.svg.dataset.webscoreTabDrawing = '';
    setExplicitSize(this.svg, width * scale, height * scale, {fractionalWidth: true, fractionalHeight: true});
    this.viewport.append(this.svg);
    const y = (string: number) => top + (strings - 1 - string) * GAP;
    const bottom = y(0);
    const lines = element(document, 'g', {'data-webscore-tab-strings': ''});
    lines.style.stroke = 'var(--webscore-tab-note)';
    lines.style.strokeOpacity = '0.42';
    lines.style.strokeWidth = '0.9';
    for (let string = 0; string < strings; string += 1) {
      lines.append(element(document, 'path', {d: `M${HEADER} ${y(string)}H${width - 8}`}));
    }
    this.svg.append(lines);
    const marks = element(document, 'g', {'data-webscore-tab-bars': ''});
    marks.style.stroke = 'var(--webscore-tab-note)';
    marks.style.fill = 'var(--webscore-tab-note)';
    this.svg.append(marks);
    const numbers = element(document, 'g', {'data-webscore-tab-frets': ''});
    numbers.style.font = `500 ${FONT}px/1 ui-sans-serif, system-ui, sans-serif`;
    numbers.style.fontVariantNumeric = 'tabular-nums';
    numbers.style.stroke = 'var(--webscore-tab-halo)';
    numbers.style.strokeWidth = '4';
    numbers.style.strokeLinejoin = 'round';
    numbers.style.setProperty('paint-order', 'stroke');
    this.svg.append(numbers);
    const symbols = element(document, 'g', {'data-webscore-tab-symbols': ''});
    symbols.style.stroke = 'var(--webscore-tab-note)';
    symbols.style.fill = 'var(--webscore-tab-note)';
    symbols.style.strokeWidth = '0.9';
    this.svg.append(symbols);
    const rhythm = element(document, 'g', {'data-webscore-tab-rhythm': ''});
    rhythm.style.stroke = 'var(--webscore-tab-note)';
    rhythm.style.fill = 'var(--webscore-tab-note)';
    rhythm.style.strokeWidth = '1';
    this.svg.append(rhythm);
    this.anchors = [];
    bars.forEach((bar, index) => {
      const final = index === bars.length - 1;
      marks.append(element(document, 'path', {d: `M${bar.end} ${y(strings - 1)}V${bottom}`, 'stroke-width': final ? 1 : 0.9, 'data-bar': bar.number}));
      if (final) marks.append(element(document, 'rect', {x: bar.end + 2.4, y: y(strings - 1), width: 2.6, height: bottom - y(strings - 1), stroke: 'none'}));
      // The bar's number sits just above the top string by the barline; the rows above are the symbols'.
      const number = element(document, 'text', {x: bar.x + 2, y: y(strings - 1) - 4, 'fill-opacity': 0.55, stroke: 'none'});
      number.style.font = '500 6.5px/1 ui-sans-serif, system-ui, sans-serif';
      number.textContent = String(bar.number);
      marks.append(number);
      if (bar.meterShown) {
        const middle = (y(strings - 1) + bottom) / 2;
        for (const [value, at] of [[bar.meter.numerator, middle - GAP * 1.05], [bar.meter.denominator, middle + GAP * 1.05]] as const) {
          const digit = element(document, 'text', {x: bar.x + BAR_PAD / 2 + METER / 2 - 2, y: at, 'text-anchor': 'middle', 'dominant-baseline': 'central', stroke: 'none'});
          digit.style.font = `700 ${GAP * 1.9}px/1 ui-serif, Georgia, serif`;
          digit.textContent = String(value);
          marks.append(digit);
        }
      }
      this.anchors.push({quarter: bar.start, x: bar.columns[0]?.quarter === bar.start ? bar.columns[0].x : bar.x + BAR_PAD});
      for (const column of bar.columns) {
        this.anchors.push({quarter: column.quarter, x: column.x});
        for (const position of column.positions) {
          const text = element(document, 'text', {x: column.x, y: y(position.string), 'text-anchor': 'middle', 'dominant-baseline': 'central',
            'data-string': strings - position.string, 'data-fret': position.fret, 'data-note-id': position.noteId, 'data-part-id': position.partId});
          text.textContent = fretLabel(position);
          this.setActive(text, false);
          numbers.append(text);
          const key = `${position.partId}/${position.noteId}`;
          this.paints.set(key, [...this.paints.get(key) ?? [], text]);
        }
      }
      if (final) this.anchors.push({quarter: bar.stop, x: bar.end});
      this.drawRhythm(rhythm, bar, bottom);
    });
    this.anchors.sort((a, b) => a.quarter - b.quarter || a.x - b.x);
    this.drawTechniques(symbols, y);
    this.drawHeader(strings, height, y);
    this.playhead = document.createElement('div');
    this.playhead.setAttribute('part', 'score-tab-playhead');
    this.playhead.dataset.webscoreTabPlayhead = '';
    this.playhead.style.cssText = `position:absolute;top:${(top - 14) * scale}px;height:${(bottom - top + 28) * scale}px;`;
    stylePlayhead(this.playhead, 'var(--webscore-tab-active)');
    this.playhead.hidden = true;
    this.container.append(this.playhead);
    const scroll = (): void => { this.followRequested = false; this.paintViewport(); };
    this.viewport.addEventListener('scroll', scroll, {passive: true});
    this.cleanups.push(() => this.viewport.removeEventListener('scroll', scroll));
    const view = document.defaultView;
    if (view?.ResizeObserver) {
      const observer = new view.ResizeObserver(() => {
        if (this.disposed) return;
        if (this.followRequested && this.position !== undefined) this.redrawAtTime(this.position, true);
        else this.paintViewport();
      });
      observer.observe(this.container);
      this.cleanups.push(() => observer.disconnect());
    }
    this.paintViewport();
  }

  /**
   * The guitar's symbols (DEC-130): an arc with H or P between the frets of a
   * hammer-on or pull-off and a line for a slide, the letters in the row over
   * the strings; a bend's arrow with its amount, vibrato as a wavy line, A.H.
   * over an artificial harmonic; and P.M. or let ring with a dashed line over
   * the columns they hold for.
   */
  private drawTechniques(group: SVGGElement, y: (string: number) => number): void {
    const document = this.container.ownerDocument;
    const {bars, top} = this.layout;
    // Rows over the strings, each clear of the one below: letters over the highest string's arcs, bends and vibrato, then lines.
    const rows = {letters: top - 17, bends: top - 26, lines: top - 38};
    const columns = bars.flatMap((bar) => bar.columns);
    const path = (d: string, attributes: Record<string, string | number> = {}) => group.append(element(document, 'path', {d, fill: 'none', ...attributes}));
    const head = (x: number, at: number, up: boolean) => group.append(element(document, 'path',
      {d: `M${x - 2.2} ${at + (up ? 3.6 : -3.6)}L${x} ${at}L${x + 2.2} ${at + (up ? 3.6 : -3.6)}Z`, stroke: 'none'}));
    const text = (x: number, at: number, value: string, anchor = 'middle', symbol = value) => {
      const node = element(document, 'text', {x, y: at, 'text-anchor': anchor, 'dominant-baseline': 'central', stroke: 'none', 'data-symbol': symbol});
      node.style.font = '600 7.5px/1 ui-sans-serif, system-ui, sans-serif';
      node.textContent = value;
      group.append(node);
      return node;
    };
    const amount = (semitones: number) => ({0.5: '¼', 1: '½', 1.5: '¾', 2: 'full', 3: '1½', 4: '2'} as Record<number, string>)[semitones] ?? String(semitones / 2);
    const letters: TabLetter[] = [];
    // Artificial harmonics too close for their letters, three or more in a row: the letters once and a dashed line to the last.
    const ruled = new Set<TabColumn>(), rules: {from: number; to: number}[] = [];
    const stands = (column: TabColumn | undefined): column is TabColumn => !!column && column.positions.some((position) => position.technique?.harmonic === 'artificial') && !column.positions.some((position) => position.from);
    for (let first = 0, end = 0; first < columns.length; first = Math.max(end, first) + 1) {
      if (!stands(columns[first])) continue;
      for (end = first; stands(columns[end + 1]) && columns[end + 1]!.x - columns[end]!.x < LETTER_WIDTH['A.H.']! + LETTER_GAP;) end += 1;
      if (end - first < 2) continue;
      for (let index = first + 1; index <= end; index += 1) ruled.add(columns[index]!);
      rules.push({from: columns[first]!.x, to: columns[end]!.x});
    }
    const last = new Map<number, {x: number; half: number; fret: number; column: number}>();
    columns.forEach((column, index) => {
      for (const position of column.positions) {
        const technique = position.technique;
        const at = y(position.string);
        const half = labelWidth(fretLabel(position)) / 2;
        const before = last.get(position.string);
        if (position.from) {
          // Joined to the note it leaves when that note is near; else the letter stands alone.
          const joined = before && index - before.column <= 4 ? before : undefined;
          const mid = joined ? (joined.x + column.x) / 2 : column.x;
          if (joined && position.from === 'slide') {
            const rise = position.fret > joined.fret ? -3 : 3;
            path(`M${joined.x + joined.half + 1.5} ${at - rise}L${column.x - half - 1.5} ${at + rise}`, {'data-symbol': 'slide'});
          } else if (joined) {
            path(`M${joined.x + 1} ${at - 6.5}Q${mid} ${at - 12.5} ${column.x - 1} ${at - 6.5}`, {'data-symbol': 'legato'});
          }
          letters.push({x: mid, string: position.string, value: position.from === 'hammer-on' ? 'H' : position.from === 'pull-off' ? 'P' : 'sl.', symbol: position.from});
        }
        last.set(position.string, {x: column.x, half, fret: position.fret, column: index});
        if (technique?.harmonic === 'artificial' && !ruled.has(column)) letters.push({x: column.x, string: position.string, value: 'A.H.', symbol: 'artificial-harmonic'});
        if (technique?.bend) {
          const {semitones, preBend, release} = technique.bend;
          const tip = top - 21;
          const x = preBend ? column.x : column.x + half + 7;
          if (preBend) path(`M${x} ${at - 6}V${tip}`, {'data-symbol': 'pre-bend'});
          else path(`M${column.x + half + 1} ${at - 1}Q${x} ${at - 1} ${x} ${tip}`, {'data-symbol': 'bend'});
          head(x, tip, true);
          text(x, tip - 5, amount(semitones), 'middle', 'bend-amount');
          if (release) {
            path(`M${x} ${tip}Q${x + 8} ${tip} ${x + 8} ${at - 6}`, {'data-symbol': 'release'});
            head(x + 8, at - 6, false);
          }
        }
        if (technique?.vibrato) {
          const next = columns[index + 1];
          const end = Math.max(column.x + 8, Math.min(next ? next.x - 4 : column.x + 24, column.x + 48));
          let d = `M${column.x - 3} ${rows.bends}`;
          for (let x = column.x - 3; x + 4 <= end; x += 4) d += 'q1 -2.2 2 0q1 2.2 2 0';
          path(d, {'data-symbol': 'vibrato'});
        }
      }
    });
    const written = spreadLetters(letters);
    for (const {x, value, symbol} of written) text(x, rows.letters, value, 'middle', symbol);
    for (const {from, to} of rules) {
      const start = written.reduce((best, letter) => letter.symbol === 'artificial-harmonic' && Math.abs(letter.x - from) < Math.abs(best - from) ? letter.x : best, Infinity) + LETTER_WIDTH['A.H.']! / 2 + 2;
      // It leaves room for the letters on its way, and ends short of one that follows.
      let d = '', at = start;
      for (const {x, value} of [...written.filter((letter) => letter.x > start && letter.x < to + 6 + LETTER_WIDTH[letter.value]! / 2 + 2).sort((a, b) => a.x - b.x), {x: Infinity, value: ''}]) {
        const half = (LETTER_WIDTH[value] ?? 0) / 2 + 2, end = Math.min(to + 6, x - half);
        if (end - at >= 2.5) d += `M${at} ${rows.letters}H${end}`;
        at = Math.max(at, x + half);
      }
      if (d) path(`${d}v3`, {'stroke-dasharray': '2.5 2', 'data-symbol': 'artificial-harmonic-line'});
    }
    // P.M. and let ring hold over runs of columns: the words, a dashed line to the run's end and a tick.
    for (const [kind, words] of [['palmMute', 'P.M.'], ['letRing', 'let ring']] as const) {
      let run: TabColumn[] = [];
      const flush = () => {
        if (run.length) {
          const start = run[0]!.x - 4;
          const end = run[run.length - 1]!.x + 6;
          const label = text(start, rows.lines, words, 'start', kind);
          label.style.fontStyle = 'italic';
          const after = start + words.length * 4 + 3;
          if (end > after) path(`M${after} ${rows.lines}H${end}v3`, {'stroke-dasharray': '2.5 2', 'data-symbol': `${kind}-line`});
        }
        run = [];
      };
      for (const column of columns) {
        if (column.positions.some((position) => position.technique?.[kind])) run.push(column);
        else flush();
      }
      flush();
    }
  }

  /** Stems below the strings, beamed within a beat; dots and triplet numbers. */
  private drawRhythm(group: SVGGElement, bar: TabBar, bottom: number): void {
    const document = this.container.ownerDocument;
    const top = bottom + STEM_TOP;
    const end = top + STEM;
    const line = (d: string) => group.append(element(document, 'path', {d}));
    const beam = (from: number, to: number, level: number) => group.append(element(document, 'rect',
      {x: from, y: end - BEAM - level * BEAM_STEP, width: Math.max(0.5, to - from), height: BEAM, stroke: 'none'}));
    const label = (x: number, text: string) => {
      const node = element(document, 'text', {x, y: end + 8, 'text-anchor': 'middle', 'dominant-baseline': 'central', stroke: 'none'});
      node.style.font = 'italic 600 8px/1 ui-serif, Georgia, serif';
      node.textContent = text;
      group.append(node);
    };
    for (const columns of beamGroups(bar)) {
      for (const column of columns) {
        const {stem, dotted} = column.rhythm;
        if (stem !== 'none') line(`M${column.x} ${top}V${stem === 'short' ? top + STEM / 2 : end}`);
        if (dotted) group.append(element(document, 'circle', {cx: column.x + 3.6, cy: (stem === 'short' ? top + STEM / 2 : end) - 1.5, r: 1.2, stroke: 'none'}));
      }
      if (columns.length === 1) {
        const [column] = columns;
        for (let level = 0; level < column!.rhythm.beams; level += 1) {
          line(`M${column!.x} ${end - level * BEAM_STEP}l5.5 -5.5`);
        }
        continue;
      }
      beam(columns[0]!.x, columns[columns.length - 1]!.x, 0);
      for (let level = 1; level < 4; level += 1) {
        columns.forEach((column, index) => {
          if (column.rhythm.beams <= level) return;
          const next = columns[index + 1];
          const previous = columns[index - 1];
          if (next && next.rhythm.beams > level) beam(column.x, next.x, level);
          else if (!(previous && previous.rhythm.beams > level)) {
            if (previous) beam(Math.max(previous.x, column.x - 6), column.x, level);
            else beam(column.x, next ? Math.min(next.x, column.x + 6) : column.x + 6, level);
          }
        });
      }
      if (columns.every((column) => column.rhythm.triplet)) label((columns[0]!.x + columns[columns.length - 1]!.x) / 2, '3');
    }
    // Triplets without a beam (quarters in threes): one number for each run.
    let run: TabColumn[] = [];
    const flush = () => {
      if (run.length) label((run[0]!.x + run[run.length - 1]!.x) / 2, '3');
      run = [];
    };
    for (const column of bar.columns) {
      if (column.rhythm.triplet && column.rhythm.beams === 0) run.push(column);
      else flush();
      if (run.length === 3) flush();
    }
    flush();
  }

  /** The strings' names and the TAB sign, held at the left while the bars scroll. */
  private drawHeader(strings: number, height: number, y: (string: number) => number): void {
    const document = this.container.ownerDocument;
    const header = document.createElement('div');
    header.setAttribute('part', 'score-tab-header');
    header.dataset.webscoreTabHeader = '';
    header.style.cssText = `position:absolute;left:0;top:0;width:${HEADER * this.scale}px;height:${height * this.scale}px;pointer-events:none;overflow:hidden;background:var(--webscore-tab-halo);`;
    const svg = element(document, 'svg', {viewBox: `0 0 ${HEADER} ${height}`, 'aria-hidden': 'true'});
    setExplicitSize(svg, HEADER * this.scale, height * this.scale, {fractionalWidth: true, fractionalHeight: true});
    const lines = element(document, 'g', {});
    lines.style.stroke = 'var(--webscore-tab-note)';
    lines.style.strokeOpacity = '0.42';
    lines.style.strokeWidth = '0.9';
    for (let string = 0; string < strings; string += 1) lines.append(element(document, 'path', {d: `M${HEADER - 14} ${y(string)}H${HEADER}`}));
    lines.append(element(document, 'path', {d: `M${HEADER - 0.5} ${y(strings - 1)}V${y(0)}`, 'stroke-opacity': 1}));
    svg.append(lines);
    const names = element(document, 'g', {});
    names.style.fill = 'var(--webscore-tab-note)';
    names.style.font = '500 7.5px/1 ui-sans-serif, system-ui, sans-serif';
    names.style.fillOpacity = '0.7';
    this.arrangement.tuning.forEach((midi, string) => {
      const name = element(document, 'text', {x: 6, y: y(string), 'text-anchor': 'middle', 'dominant-baseline': 'central'});
      name.textContent = STANDARD_NAMES[((midi % 12) + 12) % 12]!;
      names.append(name);
    });
    svg.append(names);
    const sign = element(document, 'g', {});
    sign.style.fill = 'var(--webscore-tab-note)';
    sign.style.font = `700 ${GAP * 1.05}px/1 ui-serif, Georgia, serif`;
    const middle = (y(strings - 1) + y(0)) / 2;
    ['T', 'A', 'B'].forEach((letter, index) => {
      const glyph = element(document, 'text', {x: HEADER - 11, y: middle + (index - 1) * GAP * 1.15, 'text-anchor': 'middle', 'dominant-baseline': 'central'});
      glyph.textContent = letter;
      sign.append(glyph);
    });
    svg.append(sign);
    header.append(svg);
    this.container.append(header);
  }

  private xAtQuarter(quarter: number): number {
    const anchors = this.anchors;
    if (!anchors.length) return HEADER;
    let low = 0; let high = anchors.length;
    while (low < high) { const middle = (low + high) >>> 1; if (anchors[middle]!.quarter <= quarter) low = middle + 1; else high = middle; }
    const before = anchors[Math.max(0, low - 1)]!; const after = anchors[low];
    if (!after || after.quarter === before.quarter) return before.x;
    return before.x + (after.x - before.x) * Math.max(0, (quarter - before.quarter) / (after.quarter - before.quarter));
  }

  private follow(x: number, quarter: number): void {
    if (quarter <= 0) { this.viewport.scrollLeft = 0; return; }
    const width = this.viewport.clientWidth || this.container.getBoundingClientRect().width;
    if (!(width > 0)) return;
    const inset = HEADER * this.scale;
    const margin = MIN_GAP * 2 * this.scale;
    const mode = this.tabConfig.scrollType ?? ScrollType.PAGE;
    if (mode === ScrollType.NOTE) { this.viewport.scrollLeft = Math.max(0, x - inset - (width - inset) / 2); return; }
    if (x >= this.viewport.scrollLeft + inset && x <= this.viewport.scrollLeft + width - margin) return;
    const bar = this.layout.bars.find((each) => each.start <= quarter && quarter < each.stop);
    const target = mode === ScrollType.BAR && bar ? bar.x * this.scale - inset : x - inset - margin;
    this.viewport.scrollLeft = Math.max(0, x - target < width - margin ? target : x - inset - margin);
  }

  private paintViewport(): void {
    if (this.disposed) return;
    const scroll = this.viewport.scrollLeft;
    const width = this.viewport.clientWidth || this.container.getBoundingClientRect().width;
    this.svg.style.clipPath = `inset(0 0 0 ${scroll + HEADER * this.scale}px)`;
    if (!this.playhead || this.position === undefined) return;
    const x = this.xAtQuarter(secondsToQuarters(this.noteSequence.tempos, Math.max(0, this.position))) * this.scale - scroll;
    this.playhead.hidden = this.position < 0 || this.position > this.noteSequence.totalTime || x < HEADER * this.scale || (width > 0 && x > width);
    this.playhead.style.left = `${x}px`;
    this.playhead.dataset.time = String(this.position);
  }
}
