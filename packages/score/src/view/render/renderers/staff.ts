import {stylePlayhead} from '@webmusic/ui/stage';
import {
  Accidental, Articulation, Beam, ClefNote, Dot, GraceNote, Modifier, ModifierContext, Stave,
  StaveConnector, StaveNote, Stem, SVGContext, TickContext, Tuplet,
} from 'vexflow/bravura';
import {
  Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId,
  type Clef, type Note, type Score,
} from '../../../core';
import {secondsToQuarters} from '../../core/note-sequence';
import {projectStaffNotation, type StaffNotationEvent, type StaffNotationVoice} from '../../core/staff-notation';
import {groupStaffBeams} from '../../core/staff-beaming';
import type {ScoreNoteSequence, ScoreSequenceNote, StaffRenderOptions} from '../../core/types';
import {BaseVisualizer, makeClipped, makeScrollable, readLeftToRight, ScrollType, setExplicitSize, SCROLL_BOX_ATTRIBUTE} from './base';
import {getStaffOverlap, type StaffInkBounds} from './staff-spacing';
import {StaffInkIndex} from './staff-ink';
import {drawStaffDirections} from './staff-directions';
import {drawStaffBarline} from './staff-barlines';
import {layoutStaffCurve, pairStaffCurves, staffBeamInk, type StaffCurveAnchor, type StaffCurveEvent, type StaffCurveObstacle} from './staff-curves';

export type StaffSVGVisualizerConfig = StaffRenderOptions;

type Projection = ReturnType<typeof projectStaffNotation>;

/**
 * Page-layout mode used by the sheet renderer: engrave a measure range as one
 * system. The system starts with its clef and key, has no sticky header or
 * horizontal scroller, and can be justified to an exact width.
 * @internal
 */
export interface StaffSystemLayout {
  /** First projection measure index, inclusive. */
  readonly start: number;
  /** Last projection measure index, exclusive. */
  readonly end: number;
  /** Justify to this logical width (staff units before scaling); omit for the natural width. */
  readonly width?: number;
  /** Lay out measures without drawing; read `measureWidths()` afterwards. */
  readonly measureOnly?: boolean;
  /** A projection of the same score shared by every system. */
  readonly projection?: Projection;
}

/** Room left of a system for its brace and first barline, in staff units. */
export const STAFF_SYSTEM_INDENT = 16;

/** A point on an engraved system, in its container's CSS pixels. */
export interface StaffSystemPosition {
  /** The nearest event column's written quarter. */
  readonly quarter: number;
  /** Projection layer (one staff of one part). */
  readonly layer: number;
  readonly partIndex: number;
  readonly staff: number;
  /** Half staff spaces below the top line (0 = top line, 8 = bottom line). */
  readonly step: number;
  readonly clef: Clef;
}
interface DrawnEvent {event: StaffNotationEvent; note: StaveNote; voice: string; layer: number; measure: number; /** A rest for the whole bar. */ fillsBar?: boolean; /** A grace note's place before its note, 1 for the nearest. */ before?: number}
interface Paint {element: SVGElement; ids: readonly string[]}
interface Anchor {quarter: number; x: number}
interface DrawnClef {note: ClefNote; layer: number; onset: Rational; clef: Clef}
interface MeasureLayout {x: number; end: number; start: number; stop: number; staves: Stave[]; events: DrawnEvent[]; beams: Beam[]; tuplets: Tuplet[]; clefs: DrawnClef[]}

const INK = 'var(--webscore-staff-current, var(--webscore-staff-note))';
const KEY_NAMES = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
function keyName(fifths: number): string { return KEY_NAMES[Math.max(0, Math.min(14, fifths + 7))] ?? 'C'; }
function clefName(clef: Clef): string {
  if (clef.sign === 'F') return clef.line === 3 ? 'baritone-f' : clef.line === 5 ? 'subbass' : 'bass';
  if (clef.sign === 'C') return clef.line === 4 ? 'tenor' : clef.line === 1 ? 'soprano' : clef.line === 2 ? 'mezzo-soprano' : clef.line === 5 ? 'baritone-c' : 'alto';
  return clef.sign === 'percussion' ? 'percussion' : clef.sign === 'G' && clef.line === 1 ? 'french' : 'treble';
}
function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function noteKey(note: Note): string { return `${note.pitch.step.toLowerCase()}${note.pitch.alter > 0 ? '#'.repeat(note.pitch.alter) : 'b'.repeat(-note.pitch.alter)}/${note.pitch.octave}`; }
function durationCode(duration: Duration): string {
  if (duration.base.eq(new Rational(8, 1))) return '1/2';
  const value = 4 / duration.base.toFloat();
  // Imported written values are exact. A length that no value writes takes the
  // nearest readable head; its exact onset/duration still owns the timeline.
  // VexFlow has no 256th: it would draw a quarter note, and a beam of NaN.
  return String(Math.max(1, Math.min(128, 2 ** Math.round(Math.log2(value || 8)))));
}
/** Quarters of the head that is drawn, which decides whether a beam can join it. */
function headQuarters(code: string): number { return code === '1/2' ? 8 : 4 / Number(code); }

/** VexFlow's distance from a column's x to its notehead. */
const HEAD_INSET = 12;

/**
 * The side of the staff each voice's stems point to when several share a bar:
 * the highest up, the lowest down, whatever order the source lists them in.
 * Voices as high as each other keep the source's order.
 */
function voiceSides(voices: readonly StaffNotationVoice[]): Map<string, number> | undefined {
  const shown = voices.filter((voice) => !voice.events.every(isHidden));
  if (shown.length < 2) return undefined;
  const height = (voice: StaffNotationVoice): number | undefined => {
    const steps = voice.events.flatMap((event) => event.rest ? [] : event.notes.map((note) => note.pitch.octave * 7 + 'CDEFGAB'.indexOf(note.pitch.step)));
    return steps.length ? steps.reduce((sum, step) => sum + step, 0) / steps.length : undefined;
  };
  // A voice of rests says nothing about its height: it keeps its place in the source.
  const sides = new Map(voices.map((voice) => [voice.id, shown.indexOf(voice) % 2 === 1 ? Stem.DOWN : Stem.UP]));
  const ranked = shown.map((voice) => ({voice, height: height(voice)})).filter((entry) => entry.height !== undefined)
    .sort((a, b) => b.height! - a.height!).map(({voice}) => voice);
  if (ranked.length < 2) return sides;
  // A middle voice turns to the side where fewer of its notes meet another's.
  const together = (voice: StaffNotationVoice, other: StaffNotationVoice): number => voice.events.filter((event) => !event.rest &&
    other.events.some((candidate) => !candidate.rest && candidate.onsetQuarters.eq(event.onsetQuarters))).length;
  ranked.forEach((voice, index) => sides.set(voice.id, index === 0 ? Stem.UP : index === ranked.length - 1 ? Stem.DOWN
    : ranked.length > 3 ? index < ranked.length / 2 ? Stem.UP : Stem.DOWN
      : together(voice, ranked[0]) < together(voice, ranked[ranked.length - 1]) ? Stem.UP : Stem.DOWN));
  return sides;
}

function isGrace(draw: DrawnEvent): boolean { return !draw.event.rest && !!draw.event.notes[0]?.grace; }

/** Notes kept only for their time; a silence with no note of the source is drawn. */
function isHidden(event: StaffNotationEvent): boolean { return event.notes.length > 0 && event.notes.every((note) => note.printObject === false); }

/** Move the rests of one voice off the notes, stems and beams another plays meanwhile. */
function clearRests(draws: readonly DrawnEvent[], sides: ReadonlyMap<string, number>): void {
  const span = (draw: DrawnEvent) => [draw.event.onsetQuarters.toFloat(), draw.event.onsetQuarters.add(draw.event.duration.quarters).toFloat()] as const;
  for (const rest of draws) {
    if (!rest.event.rest || rest.event.notes[0]?.restDisplay) continue;
    const [start, end] = span(rest);
    const up = sides.get(rest.voice) === Stem.UP;
    let edge: number | undefined;
    for (const other of draws) {
      if (other.event.rest || other.voice === rest.voice || isHidden(other.event)) continue;
      const [from, to] = span(other);
      if (!(from < end && to > start) && from !== start) continue;
      const lines = other.note.getKeyProps().map((key) => key.line);
      // A stem is three and a half spaces long, and half a space keeps the rest off it.
      const stem = other.note.hasStem() ? 4 : 0;
      const reach = up ? Math.max(...lines) + (other.note.getStemDirection() === Stem.UP ? stem : 0) : Math.min(...lines) - (other.note.getStemDirection() === Stem.DOWN ? stem : 0);
      edge = edge === undefined ? reach : up ? Math.max(edge, reach) : Math.min(edge, reach);
    }
    if (edge === undefined) continue;
    const {line_above: above, line_below: below} = rest.note.getGlyphProps();
    const line = rest.note.getKeyLine(0);
    const moved = up ? Math.max(line, Math.ceil(edge + below)) : Math.min(line, Math.floor(edge - above));
    if (moved !== line) rest.note.setKeyLine(0, moved);
  }
}

/** VexFlow draws one of two rests that begin together, which is right only when they are equally long. */
function keepUnequalRests(events: readonly DrawnEvent[]): void {
  for (const rest of events) {
    if (!rest.event.rest || rest.note.render_options.draw !== false) continue;
    const others = events.filter((other) => other !== rest && other.event.rest && other.layer === rest.layer && !isHidden(other.event) &&
      other.note.render_options.draw !== false && other.event.onsetQuarters.eq(rest.event.onsetQuarters));
    if (others.some((other) => other.event.duration.quarters.eq(rest.event.duration.quarters))) continue;
    rest.note.render_options.draw = true;
    const line = rest.note.getKeyLine(0);
    if (others.some((other) => Math.abs(other.note.getKeyLine(0) - line) < 3)) rest.note.setKeyLine(0, Math.min(...others.map((other) => other.note.getKeyLine(0))) - 3);
  }
}

function staffContext(element: HTMLDivElement): SVGContext {
  const context = new SVGContext(element);
  const createElementNS = element.ownerDocument.createElementNS.bind(element.ownerDocument);
  // Resolve the DOM factory once for this context. Repeated document method
  // lookups can rebuild named-property indexes after every inserted glyph.
  context.create = ((tag: string) => createElementNS('http://www.w3.org/2000/svg', tag)) as SVGContext['create'];
  return context;
}

/** Synchronous, notation-aware scrolling staff; playback remains borrowed. */
export class StaffSVGVisualizer extends BaseVisualizer {
  private readonly container: HTMLDivElement;
  private readonly staffConfig: StaffSVGVisualizerConfig;
  private readonly source: Score;
  private projection!: Projection;
  private context!: SVGContext;
  private headerContext!: SVGContext;
  private viewport!: HTMLDivElement;
  private header!: HTMLDivElement;
  private playhead!: HTMLDivElement;
  private inputCursor!: HTMLDivElement;
  private inputPosition?: {quarters: number; partId: PartId; staff: number};
  private selectedIds = new Set<string>();
  private rows: SVGGElement[] = [];
  private rowInk: StaffInkBounds[][] = [];
  private rowY: number[] = [];
  private paints: Paint[] = [];
  private active = new Set<SVGElement>();
  private anchors: Anchor[] = [];
  private measures: MeasureLayout[] = [];
  private hiddenTupletNumbers = new Map<Tuplet, number>();
  private headerWidth = 150;
  private currentHeader = '';
  private scale = 1;
  private logicalWidth = 0;
  private position?: number;
  private followRequested = false;
  private geometryPending = false;
  private cleanups: Array<() => void> = [];
  private readonly system?: StaffSystemLayout;
  /** Extra width per unit of column weight, spent justifying a system. */
  private stretch = 0;
  private stretchWeight = 0;

  constructor(sequence: ScoreNoteSequence, container: HTMLDivElement, config: StaffSVGVisualizerConfig = {}, score?: Score, system?: StaffSystemLayout) {
    super(sequence, config);
    this.container = container;
    this.staffConfig = config;
    this.source = score ?? scoreFromSequence(sequence);
    this.system = system;
    try { this.render(); } catch (error) { this.dispose(); throw error; }
  }

  /** Natural or justified width of each engraved measure, in staff units, in range order. */
  public measureWidths(): number[] { return this.measures.map((measure) => measure.end - measure.x); }
  /** Logical (unscaled) system width and the scale applied to it. */
  public get systemMetrics(): {width: number; height: number; scale: number} {
    return {width: this.logicalWidth, height: this.height / this.scale, scale: this.scale};
  }

  /** Map a point in the container (CSS pixels) to the nearest column, staff and staff position. */
  public positionAt(x: number, y: number): StaffSystemPosition | undefined {
    if (this.disposed || !this.rows.length || !this.anchors.length) return undefined;
    const lx = x / this.scale + (this.system ? 0 : this.viewport.scrollLeft / this.scale);
    const ly = y / this.scale;
    let layer = 0;
    for (let index = 1; index < this.rowY.length; index += 1) {
      if (Math.abs(ly - (this.rowY[index] + 60)) < Math.abs(ly - (this.rowY[layer] + 60))) layer = index;
    }
    const first = this.measures[0]?.start ?? 0;
    const last = this.measures[this.measures.length - 1]?.stop ?? Infinity;
    let quarter = first;
    let distance = Infinity;
    for (const anchor of this.anchors) {
      if (anchor.quarter < first || anchor.quarter >= last) continue;
      const gap = Math.abs(anchor.x - lx);
      if (gap < distance) { distance = gap; quarter = anchor.quarter; }
    }
    const info = this.projection.layers[layer];
    return {quarter, layer, partIndex: info.partIndex, staff: info.staff,
      step: Math.round((ly - this.rowY[layer] - 40) / 5), clef: this.clefAt(layer, quarter)};
  }

  /** The clef in force on a layer at a written quarter. */
  public clefAt(layer: number, quarter: number): Clef {
    const info = this.projection.layers[layer];
    const index = Math.max(0, this.projection.measures.findIndex((measure) => measure.startQuarters.toFloat() <= quarter && quarter < measure.endQuarters.toFloat()));
    let clef = info.measures[index]?.clef ?? info.measures[0].clef;
    for (const change of info.measures[index]?.clefChanges ?? []) if (change.onsetQuarters.toFloat() <= quarter) clef = change.clef;
    return clef;
  }

  /** Container CSS-pixel x of a written quarter and the top/bottom of a layer's staff lines. */
  public geometryAt(quarter: number, layer: number): {x: number; top: number; bottom: number} {
    return {x: this.xAtQuarter(quarter) * this.scale, top: ((this.rowY[layer] ?? 0) + 40) * this.scale, bottom: ((this.rowY[layer] ?? 0) + 80) * this.scale};
  }

  protected clear(): void { this.clearActiveNotes(); }
  public redraw(note?: ScoreSequenceNote, follow = false): number | null {
    if (this.disposed) return null;
    if (!note) { this.clearActiveNotes(); return null; }
    return this.redrawAtTime(note.startTime, follow);
  }
  public redrawAtTime(seconds: number, follow = true): number | null {
    if (this.disposed) return null;
    if (!Number.isFinite(seconds)) throw new RangeError('Score view time must be finite.');
    const ids = new Set<string>();
    const range = this.getActiveTimeCandidateRange(seconds);
    for (let i = range.start; i < range.end; i += 1) {
      const note = this.noteSequence.notes[i];
      if (note.startTime <= seconds && seconds < note.endTime) ids.add(note.noteId ?? `sequence-${i}`);
    }
    const next = new Set<SVGElement>();
    for (const paint of this.paints) if (paint.ids.some((id) => ids.has(id))) next.add(paint.element);
    for (const element of this.active) if (!next.has(element)) this.setActive(element, false);
    for (const element of next) if (!this.active.has(element)) this.setActive(element, true);
    this.active = next;
    this.position = seconds;
    this.followRequested = follow && seconds >= 0 && seconds <= this.noteSequence.totalTime;
    const quarter = secondsToQuarters(this.noteSequence.tempos, Math.max(0, seconds));
    const x = this.xAtQuarter(quarter) * this.scale;
    if (this.followRequested) this.follow(x, quarter);
    this.paintViewport();
    return x;
  }
  public clearActiveNotes(): void {
    if (this.disposed) return;
    for (const element of this.active) this.setActive(element, false);
    this.active.clear();
    this.position = undefined;
    this.followRequested = false;
    if (this.playhead) this.playhead.hidden = true;
  }
  /** A local authored-position marker; it never changes playback time. */
  public setEditingCursor(position?: {quarters: number; partId: PartId; staff: number}, follow = false): void {
    if (this.disposed) return;
    this.inputPosition = position;
    if (position && follow) this.follow(this.xAtQuarter(position.quarters) * this.scale, position.quarters);
    this.paintInputCursor();
  }
  /** Selection is independent of the sounding-note highlight. */
  public setSelectedNotes(noteIds: readonly NoteId[]): void {
    if (this.disposed) return;
    this.selectedIds = new Set(noteIds);
    for (const element of this.container.querySelectorAll<SVGElement>('[data-note-id]')) {
      const selected = this.selectedIds.has(element.dataset.noteId!);
      element.toggleAttribute('data-selected', selected);
      element.style.filter = selected ? 'drop-shadow(0 0 2px var(--wm-accent, #4869d8))' : '';
      element.style.stroke = selected ? 'currentColor' : '';
      element.style.strokeWidth = selected ? '1px' : '';
    }
  }
  public override dispose(): void {
    if (this.disposed) return;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.paints = [];
    this.active.clear();
    this.container.replaceChildren();
    this.container.removeAttribute(SCROLL_BOX_ATTRIBUTE);
    super.dispose();
  }
  private setActive(element: SVGElement, active: boolean): void {
    element.toggleAttribute('data-active', active);
    element.style.setProperty('--webscore-staff-current', active ? 'var(--webscore-staff-active)' : 'var(--webscore-staff-note)');
  }
  private register(element: SVGElement | undefined, ids: readonly string[]): void {
    if (!element) return;
    element.style.setProperty('--webscore-staff-current', 'var(--webscore-staff-note)');
    this.paints.push({element, ids});
  }

  private render(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.rows = []; this.rowInk = []; this.rowY = []; this.paints = []; this.active.clear();
    this.anchors = []; this.measures = []; this.currentHeader = '';
    this.hiddenTupletNumbers.clear();
    const document = this.container.ownerDocument;
    this.projection = this.system?.projection ?? projectStaffNotation(this.source, this.staffConfig);
    this.scale = this.config.noteHeight / 10;
    this.stretch = 0;
    if (this.system?.measureOnly) {
      this.context = new SVGContext(document.createElement('div'));
      this.prepareMeasures();
      return;
    }
    this.container.replaceChildren();
    this.container.style.position = 'relative';
    this.container.style.minWidth = '0';
    readLeftToRight(this.container);
    this.container.style.setProperty('--webscore-staff-note', this.config.noteColor ?? `rgb(${this.config.noteRGB})`);
    this.container.style.setProperty('--webscore-staff-active', this.config.activeNoteColor ?? `rgb(${this.config.activeNoteRGB})`);
    makeClipped(this.container);
    this.viewport = document.createElement('div');
    this.viewport.setAttribute('part', 'score-staff-viewport');
    this.viewport.dataset.webscoreStaffTimeline = '';
    this.viewport.setAttribute('role', 'region');
    this.viewport.setAttribute('aria-label', 'Staff timeline');
    this.viewport.style.cssText = 'width:100%;min-width:0;position:relative;';
    this.container.append(this.viewport);
    if (!this.system) makeScrollable(this.viewport, 'x');
    makeClipped(this.viewport, this.system ? 'both' : 'y');
    this.container.toggleAttribute(SCROLL_BOX_ATTRIBUTE, !this.system);
    this.context = staffContext(this.viewport);
    this.context.setFillStyle(INK).setStrokeStyle(INK);
    this.context.svg.dataset.webscoreStaffDrawing = '';
    this.context.svg.setAttribute('aria-hidden', 'true');
    this.header = document.createElement('div');
    this.header.setAttribute('part', 'score-staff-header');
    this.header.dataset.webscoreStaffHeader = '';
    this.header.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;overflow:hidden;';
    this.container.append(this.header);
    this.headerContext = staffContext(this.header);
    this.headerContext.setFillStyle(INK).setStrokeStyle(INK);
    this.headerContext.svg.setAttribute('aria-hidden', 'true');
    this.prepareMeasures();
    if (this.system?.width !== undefined && this.stretchWeight > 0) {
      const natural = this.logicalWidth;
      if (this.system.width > natural) {
        // Spread the spare width over the columns by duration weight. Column
        // offsets grow linearly with the stretch, so one more pass is exact.
        this.stretch = (this.system.width - natural) / this.stretchWeight;
        this.anchors = []; this.measures = []; this.hiddenTupletNumbers.clear();
        this.prepareMeasures();
      }
    }
    this.drawRows();
    this.packRows();
    this.drawCrossStaffCurves();
    this.drawConnections();
    if (this.system) this.drawSystemStart();
    else {
      this.drawHeader(0);
      const divider = document.createElement('div');
      divider.setAttribute('part', 'score-staff-divider');
      divider.dataset.webscoreStaffDivider = '';
      divider.style.cssText = `position:absolute;top:0;bottom:0;left:${this.headerWidth * this.scale}px;width:1px;opacity:.35;pointer-events:none;background:var(--webscore-staff-note);`;
      this.container.append(divider);
    }
    this.playhead = document.createElement('div');
    this.playhead.setAttribute('part', 'score-staff-playhead');
    this.playhead.dataset.webscoreStaffPlayhead = '';
    this.playhead.style.cssText = 'position:absolute;top:0;bottom:0;';
    stylePlayhead(this.playhead, 'var(--webscore-staff-active)');
    this.playhead.hidden = true;
    this.container.append(this.playhead);
    this.inputCursor = document.createElement('div');
    this.inputCursor.dataset.staffInputCursor = ''; this.inputCursor.setAttribute('part', 'score-staff-input-cursor');
    this.inputCursor.setAttribute('aria-hidden', 'true');
    this.inputCursor.style.cssText = 'position:absolute;width:3px;pointer-events:none;forced-color-adjust:none;background:var(--webscore-staff-cursor, var(--wm-accent,#4869d8));';
    this.inputCursor.hidden = true;
    this.container.append(this.inputCursor);
    this.setSelectedNotes([...this.selectedIds].map(NoteId));
    const scroll = (): void => { this.followRequested = false; this.paintViewport(); };
    this.viewport.addEventListener('scroll', scroll, {passive: true});
    this.cleanups.push(() => this.viewport.removeEventListener('scroll', scroll));
    const resize = (): void => {
      if (this.disposed) return;
      if (this.geometryPending && this.container.getBoundingClientRect().width > 0) {
        this.geometryPending = false;
        const position = this.position; const follow = this.followRequested; const scroll = this.viewport.scrollLeft;
        this.render();
        if (position !== undefined) this.redrawAtTime(position, follow);
        if (!follow) { this.viewport.scrollLeft = scroll; this.paintViewport(); }
        return;
      }
      if (this.followRequested && this.position !== undefined) this.redrawAtTime(this.position, true);
      else this.paintViewport();
    };
    const view = document.defaultView;
    if (view?.ResizeObserver) {
      const observer = new view.ResizeObserver(resize);
      observer.observe(this.container);
      this.cleanups.push(() => observer.disconnect());
    }
    this.paintViewport();
  }

  private prepareMeasures(): void {
    const system = this.system;
    let x = system ? STAFF_SYSTEM_INDENT : 20;
    const context = this.context;
    // Every later key/meter needs the same fixed-header space while panning.
    this.headerWidth = system ? 0 : Math.max(80, ...this.projection.layers.flatMap((layer) => layer.measures.map(({clef, measure}) =>
      new Stave(20, 0, 400).addClef(clefName(clef)).addKeySignature(keyName(measure.keySignature.fifths))
        .addTimeSignature(`${measure.timeSignature.numerator}/${measure.timeSignature.denominator}`).getNoteStartX(),
    )));
    this.stretchWeight = 0;
    const range = system ? this.projection.measures.slice(system.start, system.end) : this.projection.measures;
    for (const measure of range) {
      const index = measure.index;
      // A system restates its clef and key; the meter only where it changes.
      const opensSystem = system !== undefined && index === system.start;
      const staves = this.projection.layers.map((layer) => {
        const current = layer.measures[index];
        const previous = opensSystem ? undefined : layer.measures[index - 1];
        const previousMeter = layer.measures[index - 1]?.measure.timeSignature;
        const stave = new Stave(x, 0, 300, {left_bar: false, right_bar: false}).setContext(context);
        stave.setStyle({fillStyle: INK, strokeStyle: INK});
        const previousClef = previous?.clefChanges[previous.clefChanges.length - 1]?.clef ?? previous?.clef;
        if (!previous || !same(current.clef, previousClef)) stave.addClef(clefName(current.clef), undefined, current.clef.octaveChange === 1 ? '8va' : current.clef.octaveChange === -1 ? '8vb' : undefined);
        if (!previous || !same(current.measure.keySignature, previous.measure.keySignature)) stave.addKeySignature(keyName(current.measure.keySignature.fifths));
        if (!previousMeter || !same(measure.timeSignature, previousMeter)) stave.addTimeSignature(`${measure.timeSignature.numerator}/${measure.timeSignature.denominator}`);
        return stave;
      });
      const startX = Math.max(index === 0 && !system ? this.headerWidth : x + (system ? 8 : 12), ...staves.map((stave) => stave.getNoteStartX()));
      for (const stave of staves) stave.setNoteStartX(startX);
      const events: DrawnEvent[] = [];
      const beams: Beam[] = [];
      const tuplets: Tuplet[] = [];
      const clefs: DrawnClef[] = [];
      this.projection.layers.forEach((layer, layerIndex) => {
        const layerMeasure = layer.measures[index];
        for (const change of layerMeasure.clefChanges) {
          const clef = change.clef;
          const note = new ClefNote(clefName(clef), 'small', clef.octaveChange === 1 ? '8va' : clef.octaveChange === -1 ? '8vb' : undefined)
            .setStave(staves[layerIndex]).setContext(context);
          note.setStyle({fillStyle: INK, strokeStyle: INK});
          clefs.push({note, layer: layerIndex, onset: change.onsetQuarters, clef});
        }
        const layerDraws: DrawnEvent[] = [];
        const sides = voiceSides(layerMeasure.voices);
        const accidentalState = new Map<string, number>();
        const {fifths} = layerMeasure.measure.keySignature;
        const keyAlter = new Map<string, number>();
        const order = fifths >= 0 ? ['F', 'C', 'G', 'D', 'A', 'E', 'B'] : ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
        for (let i = 0; i < Math.abs(fifths); i += 1) keyAlter.set(order[i % 7], fifths > 0 ? 1 : -1);
        for (const voice of layerMeasure.voices) {
          const drawn = voice.events.map((event) => {
            // VexFlow sorts its head geometry internally while retaining key
            // indexes. Keep the authored chord anchor and its notation marks.
            const notes = [...event.notes];
            const source = notes[0];
            const clef = event.clef;
            const direction = source?.stem === 'up' ? Stem.UP : source?.stem === 'down' ? Stem.DOWN : undefined;
            const NoteClass = source?.grace ? GraceNote : StaveNote;
            // A rest that fills its bar is a whole rest in every meter.
            const fillsBar = event.rest && voice.events.length === 1 && event.onsetQuarters.eq(measure.startQuarters) &&
              event.onsetQuarters.add(event.duration.quarters).eq(measure.endQuarters) &&
              measure.endQuarters.sub(measure.startQuarters).gte(new Rational(4 * measure.timeSignature.numerator, measure.timeSignature.denominator));
            const dots = fillsBar ? 0 : event.duration.dots;
            const note = new NoteClass({
              keys: event.rest ? [source?.restDisplay ? `${source.restDisplay.step.toLowerCase()}/${source.restDisplay.octave}` : 'r/4']
                : event.heads ? event.heads.map((head) => `${head.step.toLowerCase()}/${head.octave}${head.shape ? '/x' : ''}`) : notes.map(noteKey),
              duration: `${source?.grace ? source.beams?.some((beam) => beam.number === 2) ? '16' : '8' : fillsBar ? '1' : durationCode(event.duration)}${event.rest ? 'r' : ''}`,
              dots,
              ...(source?.grace ? {slash: typeof source.grace === 'object' && source.grace.slash === true && source.stem !== 'none'} : {}),
              clef: clefName(clef), octave_shift: clef.octaveChange ?? 0,
              ...(direction ? {stem_direction: direction} : event.heads || source?.grace && !sides ? {stem_direction: Stem.UP} : sides ? {stem_direction: sides.get(voice.id)!} : {auto_stem: true}),
            }).setStave(staves[layerIndex]).setContext(context);
            note.setStyle({fillStyle: INK, strokeStyle: INK});
            if (source?.stem === 'none') {
              note.getStem()?.setVisibility(false);
              note.setFlagStyle({fillStyle: 'transparent', strokeStyle: 'transparent'});
            }
            for (let dot = 0; dot < dots; dot += 1) Dot.buildAndAttach([note], {all: true});
            if (!event.continuedFromPrevious) {
              const codes = {staccato: 'a.', accent: 'a>', tenuto: 'a-', marcato: 'a^', staccatissimo: 'av'};
              for (const type of new Set(notes.flatMap((source) => source.articulations ?? []))) {
                note.addModifier(new Articulation(codes[type]).setPosition(note.getStemDirection() === Stem.UP ? Modifier.Position.BELOW : Modifier.Position.ABOVE));
              }
            }
            const result: DrawnEvent = {event: {...event, notes}, note, voice: voice.id, layer: layerIndex, measure: index, ...(fillsBar ? {fillsBar} : {})};
            events.push(result);
            layerDraws.push(result);
            return result;
          });
          const groups = groupStaffBeams(drawn.map(({event}) => ({
            onset: event.onsetQuarters.toFloat(), duration: event.duration.quarters.toFloat(), base: headQuarters(durationCode(event.duration)),
            rest: event.rest, voice: voice.id, tupletId: event.tupletId ?? event.notes[0]?.tupletId, beams: event.continuedFromPrevious ? undefined : event.notes[0]?.beams,
          })), {start: measure.startQuarters.toFloat(), ...measure.timeSignature});
          for (const group of groups) {
            const notes = group.indices.map((i) => drawn[i].note);
            const direction = group.indices.map((i) => drawn[i].event.notes[0]?.stem).find((stem) => stem === 'up' || stem === 'down');
            const authored = direction !== undefined;
            if (authored) for (const note of notes) note.setStemDirection(direction === 'up' ? Stem.UP : Stem.DOWN);
            // Voices that share a staff keep their sides when they are beamed.
            const beam = new Beam(notes, !authored && !sides && !drawn[group.indices[0]].event.heads);
            beam.breakSecondaryAt(group.secondaryBreaks.map((index) => group.indices.indexOf(index)));
            for (const hook of group.hooks) beam.setPartialBeamSideAt(group.indices.indexOf(hook.index), hook.direction === 'forward' ? 'R' : 'L');
            beams.push(beam);
          }
          // Grace notes stand before their note, each in a place of its own.
          for (let index = 0; index < drawn.length;) {
            let end = index;
            while (end < drawn.length && isGrace(drawn[end]) && drawn[end].event.onsetQuarters.eq(drawn[index].event.onsetQuarters)) end += 1;
            for (let grace = index; grace < end; grace += 1) drawn[grace].before = end - grace;
            if (end - index > 1) {
              const beam = new Beam(drawn.slice(index, end).map((draw) => draw.note));
              beam.render_options.beam_width = 3;
              beam.render_options.partial_beam_length = 4;
              beams.push(beam);
            }
            index = Math.max(end, index + 1);
          }
          const tupletGroups = new Map<string, DrawnEvent[]>();
          let automatic = 0;
          let automaticWritten = 0;
          let automaticBase = Infinity;
          let complete = false;
          let previousEnd = -Infinity;
          let previousRatio = '';
          for (const draw of drawn) {
            const [actual, normal] = draw.event.duration.tuplet;
            if (actual === normal) { previousRatio = ''; continue; }
            const ratio = `${actual}:${normal}`;
            if (ratio !== previousRatio || complete || Math.abs(draw.event.onsetQuarters.toFloat() - previousEnd) > 1e-8) {
              automatic += 1; automaticWritten = 0; automaticBase = Infinity;
            }
            const id = draw.event.tupletId ?? draw.event.notes[0]?.tupletId ?? `inferred-${automatic}`;
            const group = tupletGroups.get(id) ?? [];
            group.push(draw); tupletGroups.set(id, group);
            previousRatio = ratio;
            automaticWritten += draw.event.duration.quarters.toFloat() * actual / normal;
            automaticBase = Math.min(automaticBase, draw.event.duration.base.toFloat());
            complete = Math.abs(automaticWritten / automaticBase - actual) < 1e-8;
            previousEnd = draw.event.onsetQuarters.add(draw.event.duration.quarters).toFloat();
          }
          for (const group of tupletGroups.values()) {
            const [actual, normal] = group[0].event.duration.tuplet;
            const mark = group.flatMap((draw) => draw.event.notes[0]?.tupletMarks ?? []).find((mark) => mark.type === 'start');
            if (mark?.showNumber === 'none' && mark.bracket !== true) continue;
            const location = mark?.placement === 'below' ? -1 : mark?.placement === 'above' ? 1 : (group.find((draw) => !draw.event.rest) ?? group[0]).note.getStemDirection() === Stem.DOWN ? -1 : 1;
            const tuplet = new Tuplet(group.map((draw) => draw.note), {
              num_notes: actual, notes_occupied: normal,
              ratioed: mark?.showNumber === 'both',
              bracketed: mark?.bracket ?? !group.every((draw) => !!draw.note.getBeam()),
              location,
            });
            tuplets.push(tuplet);
            if (mark?.showNumber === 'none') this.hiddenTupletNumbers.set(tuplet, location);
          }
        }
        if (sides) clearRests(layerDraws, sides);
        // Accidentals are shared by a staff in chronological order, rather
        // than letting the last event in voice 1 affect the start of voice 2.
        const chronological = [...layerDraws]
          .sort((a, b) => a.event.onsetQuarters.toFloat() - b.event.onsetQuarters.toFloat());
        for (let first = 0; first < chronological.length;) {
          let last = first + 1;
          while (last < chronological.length && chronological[last].event.onsetQuarters.eq(chronological[first].event.onsetQuarters)) last += 1;
          const changes = new Map<string, number>();
          for (const draw of chronological.slice(first, last)) if (!draw.event.rest && !draw.event.heads) draw.event.notes.forEach((sourceNote, noteIndex) => {
            const pitch = sourceNote.pitch;
            const position = `${pitch.step}/${pitch.octave}`;
            const previous = accidentalState.get(position) ?? keyAlter.get(pitch.step) ?? 0;
            if (previous !== pitch.alter && !draw.event.continuedFromPrevious && sourceNote.tie !== 'stop' && sourceNote.tie !== 'continue') {
              draw.note.addModifier(new Accidental(pitch.alter === 0 ? 'n' : pitch.alter === 2 ? '##' : pitch.alter === -2 ? 'bb' : pitch.alter > 0 ? '#' : 'b'), noteIndex);
            }
            changes.set(position, changes.has(position) && changes.get(position) !== pitch.alter ? NaN : pitch.alter);
          });
          for (const [position, alter] of changes) accidentalState.set(position, alter);
          first = last;
        }
      });
      const columns = new Map<string, {quarter: number; before: number; tick: TickContext; modifiers: Map<number, ModifierContext>; clefs: DrawnClef[]}>();
      for (const draw of events) {
        const before = draw.before ?? 0;
        const key = `${draw.event.onsetQuarters}${before ? `-${before}` : ''}`;
        let column = columns.get(key);
        if (!column) { column = {quarter: draw.event.onsetQuarters.toFloat(), before, tick: new TickContext(), modifiers: new Map(), clefs: []}; columns.set(key, column); }
        // What is not shown must not push a note aside, nor stand in for another voice's rest.
        let modifiers = isHidden(draw.event) ? new ModifierContext() : column.modifiers.get(draw.layer);
        if (!modifiers) { modifiers = new ModifierContext(); column.modifiers.set(draw.layer, modifiers); }
        draw.note.addToModifierContext(modifiers);
        column.tick.addTickable(draw.note);
      }
      for (const clef of clefs) {
        const key = clef.onset.toString();
        let column = columns.get(key);
        if (!column) { column = {quarter: clef.onset.toFloat(), before: 0, tick: new TickContext(), modifiers: new Map(), clefs: []}; columns.set(key, column); }
        column.clefs.push(clef);
      }
      const ordered = [...columns.values()].sort((a, b) => a.quarter - b.quarter || b.before - a.before);
      // A page system packs columns tighter than the scrolling staff; justification adds the rest.
      const gap = system ? {start: 6, left: 3, right: 1, tail: 8, min: 40} : {start: 12, left: 8, right: 1, tail: 8, min: 100};
      let offset = gap.start;
      let previousQuarter = measure.startQuarters.toFloat();
      let afterGrace = false;
      const quarterWidth = this.staffConfig.pixelsPerSecond && this.staffConfig.pixelsPerSecond > 0
        ? this.staffConfig.pixelsPerSecond * 60 / (this.noteSequence.tempos[0]?.qpm ?? 120) / this.scale : system ? 22 : 54;
      for (const column of ordered) {
        for (const modifiers of column.modifiers.values()) modifiers.preFormat();
        column.tick.preFormat();
        const metrics = column.tick.getMetrics();
        const weight = afterGrace ? 0 : column.quarter - previousQuarter + .25;
        this.stretchWeight += weight;
        offset += Math.max((column.quarter - previousQuarter) * quarterWidth, metrics.totalLeftPx + gap.left) + this.stretch * weight;
        if (column.clefs.length) {
          for (const clef of column.clefs) clef.note.setTickContext(new TickContext().setX(offset)).preFormat();
          offset += Math.max(...column.clefs.map((clef) => clef.note.getWidth())) + 12;
        }
        column.tick.setX(offset);
        afterGrace = column.before > 0;
        if (!afterGrace) this.anchors.push({quarter: column.quarter, x: startX + offset + HEAD_INSET});
        offset += metrics.notePx + metrics.totalRightPx + gap.right + this.config.noteSpacing / this.scale;
        previousQuarter = column.quarter;
      }
      keepUnequalRests(events);
      const tail = measure.endQuarters.toFloat() - previousQuarter;
      this.stretchWeight += tail;
      const lastHead = ordered[ordered.length - 1]?.tick.getMetrics();
      // The last column ends `HEAD_INSET` further on than its offset; what follows it is measured from its onset, like every other column.
      const width = Math.max(gap.min, startX - x + offset + Math.max(HEAD_INSET + gap.tail, tail * quarterWidth - (lastHead ? lastHead.notePx + lastHead.totalRightPx : 0)) + this.stretch * tail);
      // A new width makes a stave forget where its notes begin.
      for (const stave of staves) stave.setWidth(width).setNoteStartX(startX);
      // It stands in the middle of its bar, whatever the other staves play.
      for (const draw of events) if (draw.fillsBar) draw.note.setXShift((startX + x + width) / 2 - draw.note.getAbsoluteX() - draw.note.getGlyphWidth() / 2);
      for (const beam of beams) beam.postFormat();
      this.measures.push({x, end: x + width, start: measure.startQuarters.toFloat(), stop: measure.endQuarters.toFloat(), staves, events, beams, tuplets, clefs});
      if (!this.anchors.some((anchor) => anchor.quarter === measure.startQuarters.toFloat())) this.anchors.push({quarter: measure.startQuarters.toFloat(), x: startX + HEAD_INSET});
      x += width;
    }
    this.logicalWidth = system ? x + 2 : x + 20;
    this.anchors.push({quarter: system ? range[range.length - 1]?.endQuarters.toFloat() ?? 0 : this.source.durationQuarters.toFloat(), x});
    this.anchors.sort((a, b) => a.quarter - b.quarter);
  }

  private drawRows(): void {
    const ctx = this.context;
    const drawn = this.projection.layers.map((layer, layerIndex) => {
      const row = ctx.openGroup('staff-layer');
      row.dataset.webscoreStaffLayer = String(layer.staff);
      row.dataset.webscorePart = String(layer.partIndex);
      this.rows.push(row);
      const ink: Array<StaffCurveObstacle | {element: SVGElement; kind: StaffCurveObstacle['kind']}> = [];
      for (const [measureIndex, measure] of this.measures.entries()) {
        measure.staves[layerIndex].draw();
        const source = this.projection.measures[measureIndex + (this.system?.start ?? 0)].source;
        if (source?.barlineStart) drawStaffBarline(ctx, source.barlineStart, measure.x, 40, 80);
        drawStaffBarline(ctx, source?.barlineEnd ?? 'regular', measure.end, 40, 80);
        for (const clef of measure.clefs.filter((clef) => clef.layer === layerIndex)) {
          const group = ctx.openGroup('staff-clef-change');
          group.dataset.webscoreClef = `${clef.clef.sign}${clef.clef.line ?? ''}`;
          group.dataset.webscoreClefOnset = clef.onset.toString();
          clef.note.draw(); ctx.closeGroup();
        }
        const draws = measure.events.filter((draw) => draw.layer === layerIndex);
        for (const draw of draws) {
          draw.note.draw();
          const group = draw.note.getSVGElement();
          if (isHidden(draw.event)) group?.setAttribute('visibility', 'hidden');
          if (group) {
            group.dataset.webscoreOnset = draw.event.onsetQuarters.toString(); group.dataset.webscoreVoice = draw.voice;
            if (draw.event.rest && draw.event.notes[0]) group.dataset.noteId = String(draw.event.notes[0].id);
          }
          const ids = draw.event.notes.filter((note) => !note.rest).map((note) => String(note.id));
          this.register(group, ids);
          draw.note.noteHeads.forEach((head, i) => {
            const note = draw.event.notes[i];
            if (!note || note.rest) return;
            const element = head.getSVGElement();
            if (element) { element.dataset.webscoreNote = String(note.pitch.midi); element.dataset.noteId = String(note.id); }
            this.register(element, [String(note.id)]);
          });
          if (!isHidden(draw.event)) {
            if (group) ink.push({element: group, kind: 'note'});
            for (const head of draw.note.noteHeads) {
              const box = head.getBoundingBox();
              ink.push({left: box.getX(), right: box.getX() + box.getW(), top: box.getY(), bottom: box.getY() + box.getH(), kind: 'note'});
            }
            if (!draw.event.rest && draw.event.notes[0]?.stem !== 'none' && draw.note.hasStem()) {
              const extents = draw.note.getStemExtents(); const x = draw.note.getStemX();
              ink.push({left: x - .7, right: x + .7, top: Math.min(extents.topY, extents.baseY), bottom: Math.max(extents.topY, extents.baseY), kind: 'stem'});
            }
          }
        }
        for (const beam of measure.beams) {
          if (!draws.some((draw) => beam.getNotes().includes(draw.note) && draw.event.notes.some((note) => note.printObject !== false))) continue;
          const element = ctx.openGroup('staff-beam');
          element.dataset.webscoreBeam = '';
          beam.setContext(ctx).setStyle({fillStyle: INK, strokeStyle: INK}); beam.draw();
          ctx.closeGroup();
          ink.push({element, kind: 'beam'});
          this.register(element, draws.filter((draw) => beam.getNotes().includes(draw.note)).flatMap((draw) => draw.event.notes.map((note) => String(note.id))));
        }
        for (const tuplet of measure.tuplets) {
          if (!draws.some((draw) => tuplet.getNotes().includes(draw.note) && draw.event.notes.some((note) => note.printObject !== false))) continue;
          const element = ctx.openGroup('staff-tuplet');
          element.dataset.webscoreTuplet = String(tuplet.getNoteCount());
          tuplet.setContext(ctx).setStyle({fillStyle: INK, strokeStyle: INK});
          const hiddenLocation = this.hiddenTupletNumbers.get(tuplet);
          if (hiddenLocation !== undefined) {
            const notes = tuplet.getNotes(); const y = tuplet.getYPosition();
            const x = notes[0].getTieLeftX() - 5; const right = notes[notes.length - 1].getTieRightX() + 5;
            ctx.fillRect(x, y, right - x, 1);
            ctx.fillRect(x, y, 1, hiddenLocation * 10); ctx.fillRect(right, y, 1, hiddenLocation * 10);
          } else tuplet.draw();
          ctx.closeGroup();
          ink.push({element, kind: 'tuplet'});
        }
      }
      ctx.closeGroup();
      return ink;
    });
    // The browser lays out what was drawn at the first question about its
    // size. Every question comes after every note, so it lays out once, not
    // once for each note of a long score.
    const inks = drawn.map((ink) => new StaffInkIndex<StaffCurveObstacle>(ink.flatMap((mark) => 'element' in mark ? this.pathInk(mark.element, mark.kind) : [mark])));
    this.projection.layers.forEach((layer, layerIndex) => {
      const ink = inks[layerIndex];
      const marks = ctx.openGroup('staff-marks');
      this.drawCurves(this.measures.flatMap((measure) => measure.events.filter((draw) => this.projection.layers[draw.layer].partIndex === layer.partIndex)), ink, layerIndex);
      const directions = this.system ? layer.directions.filter((direction) => {
        const at = direction.onsetQuarters.toFloat();
        return at >= (this.measures[0]?.start ?? 0) && at < (this.measures[this.measures.length - 1]?.stop ?? 0);
      }) : layer.directions;
      if (this.staffConfig.showAnnotations !== false) ink.add(drawStaffDirections(ctx, directions, {
        xAtQuarter: (quarter) => this.xAtQuarter(quarter),
        endQuarters: this.system ? this.measures[this.measures.length - 1]?.stop ?? 0 : this.projection.measures[this.projection.measures.length - 1].endQuarters.toFloat(),
        left: this.system ? 0 : this.headerWidth + 4, right: this.logicalWidth, ink: INK, obstacles: ink.all,
      }));
      ctx.closeGroup();
      this.rows[layerIndex].append(...marks.childNodes);
      marks.remove();
      this.rowInk[layerIndex] = ink.all;
    });
  }

  private pathInk(element: SVGElement, kind: StaffCurveObstacle['kind']): StaffCurveObstacle[] {
    const boxes: StaffCurveObstacle[] = [];
    for (const path of element.querySelectorAll<SVGGraphicsElement>('path,rect,text')) {
      if (kind === 'beam' && path.tagName.toLowerCase() === 'path') {
        // VexFlow draws beam faces with absolute M/L polygon commands. Keep
        // their sloping ink rather than treating empty bbox corners as solid.
        const d = path.getAttribute('d') ?? '';
        if (!/[ACQSTHV]/i.test(d)) {
          const points = [...d.matchAll(/[ML]\s*([-+\d.e]+)[,\s]+([-+\d.e]+)/gi)]
            .map((match) => ({x: Number(match[1]), y: Number(match[2])}));
          if (points.length >= 4) { boxes.push(...staffBeamInk(points)); continue; }
        }
      }
      try {
        const box = path.getBBox();
        // What is neither a head nor a mark on it is the note's stem, flag or ledger line.
        const own = kind === 'note' && !path.closest('.vf-notehead,.vf-modifiers') ? 'stem' : kind;
        if (box.width || box.height) boxes.push({left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height, kind: own});
      } catch { /* Nonvisual DOM: note/stem metrics still provide obstacles. */ }
    }
    return boxes;
  }

  private drawCurves(draws: readonly DrawnEvent[], ink: StaffInkIndex<StaffCurveObstacle>, layerIndex?: number): void {
    const events: StaffCurveEvent[] = [];
    const anchors = new Map<string, {draw: DrawnEvent; note: Note; index: number}>();
    for (const draw of draws) draw.event.notes.forEach((note, index) => {
      if (note.rest || note.printObject === false) return;
      const id = `${draw.layer}:${draw.measure}:${draw.voice}:${draw.event.onsetQuarters}:${note.id}`;
      anchors.set(id, {draw, note, index});
      events.push({id, sourceId: String(note.id), voice: draw.voice, staff: draw.layer + 1,
        onset: draw.event.onsetQuarters.toFloat(), end: draw.event.onsetQuarters.add(draw.event.duration.quarters).toFloat(),
        pitch: `${note.pitch.step}:${note.pitch.alter}:${note.pitch.octave}`, tie: note.tie, tiePlacement: note.tiePlacement,
        slurs: typeof note.slur === 'string' ? [{type: note.slur}] : Array.isArray(note.slur) ? note.slur : note.slur ? [note.slur] : [],
        continuedFromPrevious: draw.event.continuedFromPrevious, continuesToNext: draw.event.continuesToNext,
      });
    });
    const anchor = (id: string, kind: 'tie' | 'slur'): StaffCurveAnchor => {
      const {draw, index} = anchors.get(id)!;
      const shift = layerIndex === undefined ? this.rowY[draw.layer] : 0;
      const heads = (kind === 'tie' ? [draw.note.noteHeads[index]] : draw.note.noteHeads).map((head) => head.getBoundingBox());
      const box = {left: Math.min(...heads.map((head) => head.getX())), right: Math.max(...heads.map((head) => head.getX() + head.getW())),
        top: shift + Math.min(...heads.map((head) => head.getY())), bottom: shift + Math.max(...heads.map((head) => head.getY() + head.getH()))};
      const voices = this.projection.layers[draw.layer].measures[draw.measure].voices;
      const ys = draw.note.noteHeads.map((head) => head.getY());
      return {head: box,
        stem: draw.note.hasStem() && draw.event.notes[0]?.stem !== 'none' ? {x: draw.note.getStemX(), tipY: shift + draw.note.getStemExtents().topY} : undefined,
        stemDirection: draw.note.getStemDirection() === Stem.UP ? 'up' : 'down',
        voiceSide: voices.length > 1 ? draw.note.getStemDirection() === Stem.UP ? 'above' : 'below' : undefined,
        chordPosition: ys.length > 1 ? ys[index] === Math.min(...ys) ? 'top' : ys[index] === Math.max(...ys) ? 'bottom' : 'inner' : undefined,
      };
    };
    for (const connection of pairStaffCurves(events)) {
      const first = anchors.get(connection.startId)!; const last = anchors.get(connection.endId)!;
      if (layerIndex === undefined ? first.draw.layer === last.draw.layer : first.draw.layer !== layerIndex || last.draw.layer !== layerIndex) continue;
      const interior = draws.filter((draw) => (draw.voice === first.draw.voice || draw.voice === last.draw.voice) &&
        !draw.event.rest && draw.event.notes.some((note) => note.printObject !== false) && draw.event.notes[0]?.stem !== 'none' && draw.note.hasStem() &&
        draw.event.onsetQuarters.gte(first.draw.event.onsetQuarters) && draw.event.onsetQuarters.lte(last.draw.event.onsetQuarters));
      const request = {kind: connection.kind, start: anchor(connection.startId, connection.kind), end: anchor(connection.endId, connection.kind),
        space: 10, placement: connection.placement,
        staffLines: layerIndex === undefined ? this.rowY.flatMap((y) => [40, 50, 60, 70, 80].map((line) => line + y)) : [40, 50, 60, 70, 80],
        stemDirections: interior.map((draw): 'up' | 'down' => draw.note.getStemDirection() === Stem.UP ? 'up' : 'down'),
      };
      // A curve reaches a stem's width past the heads it joins.
      const beside = ink.near(request.start.head.left - 30, request.end.head.right + 30)
        // A tie stays at its heads, across the stems, beams and brackets there.
        .filter((box) => connection.kind === 'slur' || box.kind !== 'stem' && box.kind !== 'beam' && box.kind !== 'tuplet');
      let curve = layoutStaffCurve({...request, obstacles: layerIndex === undefined ? [] : beside});
      if (!curve) continue;
      if (layerIndex === undefined) {
        // A cross-staff slur passes through the inter-staff corridor; it need
        // not clear every unrelated note on the far side of either staff.
        const path = curve.obstacles;
        const nearby = beside.filter((box) => path.some((strip) => box.left < strip.right + 2 && box.right + 2 > strip.left &&
          box.top < strip.bottom + 2 && box.bottom + 2 > strip.top));
        if (nearby.length) curve = layoutStaffCurve({...request, obstacles: nearby}) ?? curve;
      }
      const group = this.context.openGroup('staff-curve');
      group.dataset.webscoreCurve = connection.kind;
      if (layerIndex === undefined) group.dataset.webscoreCrossStaff = '';
      group.dataset.webscoreCurveStart = String(first.note.id); group.dataset.webscoreCurveEnd = String(last.note.id);
      group.dataset.webscoreCurveSide = curve.side;
      const path = this.context.create('path'); path.setAttribute('d', curve.path); path.setAttribute('fill', INK); path.setAttribute('stroke', 'none');
      this.context.add(path); this.context.closeGroup();
      ink.add(curve.obstacles);
      if (connection.kind === 'tie') this.register(group, [String(first.note.id), String(last.note.id)]);
    }
  }

  private drawCrossStaffCurves(): void {
    if (!this.projection.layers.some((layer, index) => index > 0 && this.projection.layers[index - 1].partIndex === layer.partIndex)) return;
    const ink = new StaffInkIndex<StaffCurveObstacle>(this.rowInk.flatMap((boxes, index) => boxes.map((box) => ({...box,
      top: box.top + this.rowY[index], bottom: box.bottom + this.rowY[index],
    }))));
    for (const partIndex of new Set(this.projection.layers.map((layer) => layer.partIndex))) {
      const draws = this.measures.flatMap((measure) => measure.events.filter((draw) => this.projection.layers[draw.layer].partIndex === partIndex));
      this.drawCurves(draws, ink);
    }
  }

  private packRows(): void {
    let measured = false;
    const boxes = this.rows.map((row, index) => {
      const bounds: StaffInkBounds[] = [...this.rowInk[index]];
      // The SVG context is still at unit scale; all rows share the same local
      // coordinate system, and getBBox includes offscreen notes and curves.
      for (const element of row.querySelectorAll<SVGGraphicsElement>('path,rect,text')) {
        // Hidden spacing notes retain time and horizontal layout, but browser
        // getBBox() still reports their geometry; it must not expand row height.
        if (element.closest('[visibility="hidden"]')) continue;
        // Curves and sloping beams use narrow ink strips. Their whole bounding
        // rectangles contain empty space and can inflate every staff in a song.
        if (element.closest('[data-webscore-curve],[data-webscore-beam]')) continue;
        try {
          const rect = element.getBBox();
          const matrix = element.getCTM();
          if (!matrix || !(rect.width || rect.height)) continue;
          const p1 = this.context.svg.createSVGPoint(); p1.x = rect.x; p1.y = rect.y;
          const p2 = this.context.svg.createSVGPoint(); p2.x = rect.x + rect.width; p2.y = rect.y + rect.height;
          const a = p1.matrixTransform(matrix); const b = p2.matrixTransform(matrix);
          bounds.push({left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y)});
          measured = true;
        } catch { /* No SVG layout in a nonvisual DOM; use conservative metrics. */ }
      }
      bounds.push({left: 0, right: this.logicalWidth, top: 40, bottom: 80});
      // Headers can change while panning. Measure each distinct source header,
      // rather than reserving the tallest possible clef across its full width.
      if (!this.system) bounds.push(...this.headerInk(index));
      return {ink: bounds, top: Math.min(...bounds.map((box) => box.top)), bottom: Math.max(...bounds.map((box) => box.bottom))};
    });
    this.geometryPending = !measured && this.rows.length > 0 && typeof this.rows[0].getBBox === 'function';
    const padding = 6;
    let y = boxes.length ? padding - boxes[0].top : 0;
    for (let index = 0; index < this.rows.length; index += 1) {
      if (index > 0) {
        const upper = boxes[index - 1]; const lower = boxes[index];
        const distance = Math.max(100, upper.bottom - lower.top + 12);
        const samePart = this.projection.layers[index - 1].partIndex === this.projection.layers[index].partIndex;
        y += distance - (samePart ? getStaffOverlap(upper.ink, lower.ink, {rowDistance: distance, upperBottomLine: 80, lowerTopLine: 40, noteHeight: 10}) : 0);
      }
      this.rowY.push(y);
      this.rows[index].setAttribute('transform', `translate(0 ${y})`);
    }
    this.height = (y + (boxes[boxes.length - 1]?.bottom ?? 80) + padding) * this.scale;
    this.width = this.logicalWidth * this.scale;
    this.context.resize(this.width, this.height).setViewBox(0, 0, this.logicalWidth, this.height / this.scale);
    setExplicitSize(this.context.svg, this.width, this.height);
  }

  private headerInk(layerIndex: number): StaffInkBounds[] {
    const ctx = this.headerContext;
    const layer = this.projection.layers[layerIndex];
    const seen = new Set<string>();
    const bounds: StaffInkBounds[] = [];
    for (const current of layer.measures) for (const clef of [current.clef, ...current.clefChanges.map((change) => change.clef)]) {
      const {keySignature, timeSignature} = current.measure;
      const key = JSON.stringify([clef, keySignature, timeSignature]);
      if (seen.has(key)) continue;
      seen.add(key);
      const stave = new Stave(20, 0, this.headerWidth - 20, {left_bar: false, right_bar: false}).setContext(ctx);
      stave.addClef(clefName(clef), undefined, clef.octaveChange === 1 ? '8va' : clef.octaveChange === -1 ? '8vb' : undefined)
        .addKeySignature(keyName(keySignature.fifths)).addTimeSignature(`${timeSignature.numerator}/${timeSignature.denominator}`);
      const group = ctx.openGroup('staff-header-measurement');
      stave.draw(); ctx.closeGroup();
      bounds.push(...this.pathInk(group, undefined));
      group.remove();
    }
    // A hidden/detached browser surface is measured again on reveal. Nonvisual
    // DOM callers retain a conservative header envelope until then.
    return bounds.length ? bounds : [{left: 0, right: this.headerWidth, top: 10, bottom: 110}];
  }

  private drawConnections(): void {
    const ctx = this.context;
    ctx.openGroup('staff-system').dataset.webscoreSystemBars = '';
    for (let index = 1; index < this.projection.layers.length; index += 1) {
      if (this.projection.layers[index - 1].partIndex !== this.projection.layers[index].partIndex) continue;
      for (const [measureIndex, measure] of this.measures.entries()) {
        const source = this.projection.measures[measureIndex + (this.system?.start ?? 0)].source;
        if (source?.barlineStart) drawStaffBarline(ctx, source.barlineStart, measure.x, this.rowY[index - 1] + 80, this.rowY[index] + 40, true);
        drawStaffBarline(ctx, source?.barlineEnd ?? 'regular', measure.end, this.rowY[index - 1] + 80, this.rowY[index] + 40, true);
      }
    }
    ctx.closeGroup();
  }
  /** A system's opening barline, braces and measure number, drawn in the main context. */
  private drawSystemStart(): void {
    const ctx = this.context;
    const first = this.measures[0];
    if (!first) return;
    const staves = this.projection.layers.map((_layer, index) => new Stave(first.x, this.rowY[index], 100, {left_bar: false, right_bar: false}));
    ctx.openGroup('staff-system-start').dataset.webscoreSystemStart = '';
    if (staves.length > 1) new StaveConnector(staves[0], staves[staves.length - 1]).setType('singleLeft').setContext(ctx).draw();
    else ctx.fillRect(first.x, this.rowY[0] + 40, 1, 40);
    for (let start = 0; start < staves.length;) {
      let end = start + 1;
      while (end < staves.length && this.projection.layers[end].partIndex === this.projection.layers[start].partIndex) end += 1;
      if (end - start > 1) new StaveConnector(staves[start], staves[end - 1]).setType('brace').setContext(ctx).draw();
      start = end;
    }
    const number = this.projection.measures[this.system!.start]?.number;
    if (number !== undefined && this.system!.start > 0) {
      ctx.setFont('Arial', 9, 'normal');
      ctx.fillText(String(number), first.x, this.rowY[0] + 30);
    }
    ctx.closeGroup();
  }
  private drawHeader(index: number, quarter = this.projection.measures[index]?.startQuarters.toFloat() ?? 0): void {
    if (!this.projection.measures.length) return;
    const activeClefs = this.projection.layers.map((layer) => {
      let clef = layer.measures[index].clef;
      for (const change of layer.clefChanges) if (change.onsetQuarters.toFloat() <= quarter) clef = change.clef; else break;
      return clef;
    });
    const key = JSON.stringify([index, activeClefs]);
    if (key === this.currentHeader) return;
    this.currentHeader = key;
    const ctx = this.headerContext;
    ctx.clear(); ctx.setFillStyle(INK).setStrokeStyle(INK);
    const staves = this.projection.layers.map((layer, i) => {
      const {measure} = layer.measures[index];
      const stave = new Stave(20, this.rowY[i], this.headerWidth - 20, {left_bar: false, right_bar: false}).setContext(ctx);
      stave.setStyle({fillStyle: INK, strokeStyle: INK});
      const clef = activeClefs[i];
      stave.addClef(clefName(clef), undefined, clef.octaveChange === 1 ? '8va' : clef.octaveChange === -1 ? '8vb' : undefined).addKeySignature(keyName(measure.keySignature.fifths));
      stave.addTimeSignature(`${measure.timeSignature.numerator}/${measure.timeSignature.denominator}`);
      const group = ctx.openGroup('staff-header-clef');
      group.dataset.webscoreHeaderClef = `${clef.sign}${clef.line ?? ''}`;
      group.dataset.webscoreStaffLayerIndex = String(i);
      stave.draw(); ctx.closeGroup(); return stave;
    });
    if (staves.length > 1) {
      ctx.openGroup('staff-system-connector').dataset.webscoreSystemConnector = '';
      new StaveConnector(staves[0], staves[staves.length - 1]).setType('singleLeft').setContext(ctx).draw();
      ctx.closeGroup();
    }
    for (let start = 0; start < staves.length;) {
      let end = start + 1;
      while (end < staves.length && this.projection.layers[end].partIndex === this.projection.layers[start].partIndex) end += 1;
      if (end - start > 1) {
        ctx.openGroup('staff-system-brace').dataset.webscoreSystemBrace = '';
        new StaveConnector(staves[start], staves[end - 1]).setType('brace').setContext(ctx).draw();
        ctx.closeGroup();
      }
      start = end;
    }
    ctx.resize(this.headerWidth * this.scale, this.height).setViewBox(0, 0, this.headerWidth, this.height / this.scale);
    setExplicitSize(ctx.svg, this.headerWidth * this.scale, this.height);
  }
  private xAtQuarter(quarter: number): number {
    if (!this.anchors.length) return this.headerWidth;
    let low = 0; let high = this.anchors.length;
    while (low < high) { const middle = (low + high) >>> 1; if (this.anchors[middle].quarter <= quarter) low = middle + 1; else high = middle; }
    const before = this.anchors[Math.max(0, low - 1)]; const after = this.anchors[low];
    if (!after || after.quarter === before.quarter) return before.x;
    return before.x + (after.x - before.x) * Math.max(0, (quarter - before.quarter) / (after.quarter - before.quarter));
  }
  private follow(x: number, quarter: number): void {
    if (this.system) return; // The sheet scrolls whole systems itself.
    if (quarter <= 0) { this.viewport.scrollLeft = 0; return; }
    const width = this.viewport.clientWidth || this.container.getBoundingClientRect().width;
    if (!(width > 0)) return;
    const inset = this.headerWidth * this.scale;
    const outside = x < this.viewport.scrollLeft + inset || x > this.viewport.scrollLeft + width - this.config.noteHeight * 2;
    const mode = this.staffConfig.scrollType ?? ScrollType.PAGE;
    if (mode === ScrollType.NOTE) this.viewport.scrollLeft = Math.max(0, x - inset - (width - inset) / 2);
    else if (outside) {
      const measure = this.measures.find((measure) => measure.start <= quarter && quarter < measure.stop);
      const bar = mode === ScrollType.BAR && measure ? measure.x * this.scale : x - inset - this.config.noteHeight * 2;
      this.viewport.scrollLeft = Math.max(0, x - bar < width - this.config.noteHeight * 2 ? bar : x - inset - this.config.noteHeight * 2);
    }
  }
  /** Whether a written quarter falls inside this system's measures. */
  private inSystem(quarter: number): boolean {
    if (!this.system) return true;
    const first = this.measures[0]?.start ?? 0;
    const last = this.measures[this.measures.length - 1]?.stop ?? 0;
    return quarter >= first && quarter < last;
  }
  private paintViewport(): void {
    if (this.disposed || !this.context) return;
    if (this.system) {
      this.paintInputCursor();
      if (!this.playhead || this.position === undefined) return;
      const quarter = secondsToQuarters(this.noteSequence.tempos, Math.max(0, this.position));
      this.playhead.hidden = !this.inSystem(quarter) || this.position > this.noteSequence.totalTime;
      this.playhead.style.left = `${this.xAtQuarter(quarter) * this.scale}px`;
      this.playhead.dataset.time = String(this.position);
      return;
    }
    // Read the viewport's geometry once, before any write of this paint, so the
    // header, input cursor and playhead below never force a second layout.
    const scroll = this.viewport.scrollLeft;
    const width = this.viewport.clientWidth || this.container.getBoundingClientRect().width;
    this.context.svg.style.clipPath = `inset(0 0 0 ${scroll + this.headerWidth * this.scale}px)`;
    let measure = 0;
    for (let i = 1; i < this.measures.length; i += 1) if (this.measures[i].x * this.scale <= scroll) measure = i; else break;
    const leftEdge = (scroll + this.headerWidth * this.scale) / this.scale;
    let quarter = this.measures[measure]?.start ?? 0;
    for (const anchor of this.anchors) if (anchor.x <= leftEdge) quarter = anchor.quarter; else break;
    this.drawHeader(measure, quarter);
    this.paintInputCursor({scroll, width});
    if (!this.playhead || this.position === undefined) return;
    const x = this.xAtQuarter(secondsToQuarters(this.noteSequence.tempos, Math.max(0, this.position))) * this.scale - scroll;
    this.playhead.hidden = this.position < 0 || this.position > this.noteSequence.totalTime || x < this.headerWidth * this.scale || (width > 0 && x > width);
    this.playhead.style.left = `${x}px`;
    this.playhead.dataset.time = String(this.position);
  }
  /** `geometry` is the viewport's scroll and width when the caller already read them. */
  private paintInputCursor(geometry?: {scroll: number; width: number}): void {
    if (!this.inputCursor || this.disposed) return;
    const position = this.inputPosition;
    const layer = position ? this.projection.layers.findIndex((layer) =>
      this.source.parts[layer.partIndex]?.id === position.partId &&
      (this.staffConfig.splitStaves === false || layer.staff === position.staff)) : -1;
    if (!position || layer < 0 || !this.inSystem(position.quarters)) { this.inputCursor.hidden = true; return; }
    const scroll = this.system ? 0 : geometry?.scroll ?? this.viewport.scrollLeft;
    const x = this.xAtQuarter(position.quarters) * this.scale - scroll;
    const width = geometry?.width ?? (this.viewport.clientWidth || this.container.getBoundingClientRect().width);
    this.inputCursor.hidden = !this.system && (x < this.headerWidth * this.scale || (width > 0 && x > width));
    this.inputCursor.style.left = `${x}px`;
    this.inputCursor.style.top = `${(this.rowY[layer] + 30) * this.scale}px`;
    this.inputCursor.style.height = `${60 * this.scale}px`;
    this.inputCursor.dataset.quarters = String(position.quarters);
    this.inputCursor.dataset.staff = String(position.staff);
  }
}

/** Compatibility for direct sequence renderers; the public factory passes Score. */
function scoreFromSequence(sequence: ScoreNoteSequence): Score {
  const builder = new ScoreBuilder();
  const parts = new Map<number, ReturnType<typeof PartId>>();
  sequence.notes.forEach((note, index) => {
    const partIndex = note.part ?? note.instrument ?? 0;
    let part = parts.get(partIndex);
    if (!part) { part = PartId(`sequence-part-${partIndex}`); builder.addPart({id: part, name: sequence.partInfos.find((info) => info.part === partIndex)?.name ?? '', staves: Math.max(1, ...sequence.notes.filter((other) => (other.part ?? other.instrument ?? 0) === partIndex).map((other) => other.staff ?? 1))}); parts.set(partIndex, part); }
    const start = secondsToQuarters(sequence.tempos, note.startTime);
    const end = secondsToQuarters(sequence.tempos, note.endTime);
    builder.addNote(part, {id: NoteId(note.noteId ?? `sequence-${index}`), pitch: Pitch.fromMidi(note.pitch), onsetQuarters: Rational.from(start), duration: new Duration({base: Rational.from(end - start)}), voice: VoiceId(String(note.voice ?? 1)), staff: note.staff});
  });
  for (const tempo of sequence.tempos) builder.addTempo({atQuarters: Rational.from(secondsToQuarters(sequence.tempos, tempo.time)), bpm: tempo.qpm});
  sequence.timeSignatures.forEach((meter, index) => builder.addMeter({atQuarters: Rational.from(secondsToQuarters(sequence.tempos, meter.time)), timeSignature: {numerator: meter.numerator, denominator: meter.denominator}, measureNumber: index + 1}));
  return builder.build();
}
