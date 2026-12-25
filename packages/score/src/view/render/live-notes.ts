// ============================================================================
// paintLiveNotes — the notes of a live window on a canvas, as they scroll
// (DEC-170).
//
// `piano-roll`: a row per pitch, the newest moment at the right edge, so what
// was played slides left. `waterfall`: a column per pitch laid out like the
// keys of a keyboard (as <score-view type="waterfall"> lays them, so a
// <score-pitch fit-to-width> of the same range lines up below), the newest
// moment at the bottom edge, so a note grows up from its key while held and
// rises once released. Held notes take the sounding colour; a line marks each C.
// ============================================================================

import {drawPlotGrid, type PlotLine} from '@webmusic/ui/stage';
import type {LiveNoteSnapshot} from '../headless/live-notes';

/** The two drawings of a live note window. */
export type LiveNotesType = 'piano-roll' | 'waterfall';

/** The pitches `paintLiveNotes` shows and the colours it paints them in. */
export interface LiveNotesRenderOptions {
  /** Lowest MIDI pitch shown. Without it the range fits what has been played, at least C3. */
  minPitch?: number;
  /** Highest MIDI pitch shown. Without it the range fits what has been played, at least C6. */
  maxPitch?: number;
  /** Released notes. Any CSS colour, including `var()` and `light-dark()`. */
  noteColor?: string;
  /** Held notes. */
  activeNoteColor?: string;
  /** The line at each C. */
  guideColor?: string;
}

/** What one frame paints into: a 2D context with its size in CSS pixels. */
export interface LiveNotesFrame {
  readonly context: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
}

/** The pitches a live drawing spans, inclusive. */
export interface LiveNotesRange {
  readonly minPitch: number;
  readonly maxPitch: number;
}

const DEFAULTS = {
  minPitch: 48,
  maxPitch: 84,
  noteColor: 'var(--wm-score-view-note, var(--wm-foreground, light-dark(#333, #ddd)))',
  activeNoteColor: 'var(--wm-score-view-active-note, var(--wm-accent, rgb(240, 84, 119)))',
  guideColor: 'var(--wm-score-live-guide, var(--wm-border, light-dark(#d8d8d8, #333)))',
} as const;

const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);
const isBlack = (midi: number): boolean => BLACK_PITCH_CLASSES.has(((midi % 12) + 12) % 12);
/** A black column's breadth against a white one's, as the waterfall and the keyboard draw it. */
const BLACK_WIDTH_RATIO = 0.62;

/**
 * The range a live drawing shows: both ends when given; otherwise C3–C6,
 * widened by whole octaves to hold every note played since the view began.
 */
export function liveNotesRange(snapshot: Pick<LiveNoteSnapshot, 'lowest' | 'highest'>, options: Pick<LiveNotesRenderOptions, 'minPitch' | 'maxPitch'> = {}): LiveNotesRange {
  const given = (value: number | undefined): number | undefined =>
    value !== undefined && Number.isFinite(value) ? Math.min(127, Math.max(0, Math.round(value))) : undefined;
  let low = given(options.minPitch);
  let high = given(options.maxPitch);
  if (low === undefined) {
    low = DEFAULTS.minPitch;
    if (snapshot.lowest !== undefined) low = Math.min(low, Math.floor(snapshot.lowest / 12) * 12);
    if (high !== undefined) low = Math.min(low, high);
  }
  if (high === undefined) {
    high = DEFAULTS.maxPitch;
    if (snapshot.highest !== undefined) high = Math.max(high, Math.min(127, Math.ceil(snapshot.highest / 12) * 12));
    high = Math.max(high, low);
  }
  return low <= high ? {minPitch: low, maxPitch: high} : {minPitch: high, maxPitch: low};
}

/** Paint one frame of a live note window. The context is cleared first. */
export function paintLiveNotes(
  frame: LiveNotesFrame,
  snapshot: LiveNoteSnapshot,
  type: LiveNotesType,
  options: LiveNotesRenderOptions = {},
): void {
  const {context, width, height} = frame;
  context.clearRect(0, 0, width, height);
  if (!(width > 0) || !(height > 0)) return;
  const range = liveNotesRange(snapshot, options);
  const ink = canvasColor(context, options.noteColor ?? DEFAULTS.noteColor);
  const sounding = canvasColor(context, options.activeNoteColor ?? DEFAULTS.activeNoteColor);
  const guide = canvasColor(context, options.guideColor ?? DEFAULTS.guideColor);
  const {now, windowSeconds} = snapshot;
  if (type === 'waterfall') {
    const columns = keyColumns(range, width);
    const yOf = (time: number): number => height - ((now - time) / windowSeconds) * height;
    const guides: PlotLine[] = [];
    for (let midi = range.minPitch; midi <= range.maxPitch; midi += 1) {
      if (midi % 12 !== 0) continue;
      const x = Math.round(columns.get(midi)!.x);
      guides.push([x, 0, x, height]);
    }
    drawPlotGrid(context, guides, guide);
    // Black columns overlap their white neighbours, so they are painted last.
    for (const black of [false, true]) {
      for (const note of snapshot.notes) {
        const column = columns.get(note.midi);
        if (!column || isBlack(note.midi) !== black) continue;
        const top = Math.max(0, yOf(note.start));
        const bottom = Math.min(height, yOf(note.end ?? now));
        context.fillStyle = note.end === undefined ? sounding : ink;
        context.fillRect(column.x + 0.5, top, Math.max(1, column.width - 1), Math.max(2, bottom - top));
      }
    }
    return;
  }
  const rows = range.maxPitch - range.minPitch + 1;
  const rowHeight = height / rows;
  const yOf = (midi: number): number => (range.maxPitch - midi) * rowHeight;
  const xOf = (time: number): number => width - ((now - time) / windowSeconds) * width;
  const guides: PlotLine[] = [];
  for (let midi = Math.ceil(range.minPitch / 12) * 12; midi <= range.maxPitch; midi += 12) {
    // Under the C's row: the boundary between it and the B below.
    const y = Math.min(height - 1, Math.round(yOf(midi) + rowHeight));
    guides.push([0, y, width, y]);
  }
  drawPlotGrid(context, guides, guide);
  const gap = rowHeight > 4 ? 1 : 0;
  for (const note of snapshot.notes) {
    if (note.midi < range.minPitch || note.midi > range.maxPitch) continue;
    const left = Math.max(0, xOf(note.start));
    const right = Math.min(width, xOf(note.end ?? now));
    context.fillStyle = note.end === undefined ? sounding : ink;
    context.fillRect(left, yOf(note.midi) + gap / 2, Math.max(2, right - left), Math.max(1, rowHeight - gap));
  }
}

/** Each pitch's column, laid out as a keyboard's keys: equal white keys, black keys centred on their boundary. */
function keyColumns(range: LiveNotesRange, width: number): Map<number, {x: number; width: number}> {
  let whites = 0;
  for (let midi = range.minPitch; midi <= range.maxPitch; midi += 1) if (!isBlack(midi)) whites += 1;
  const units = Math.max(1, whites + (isBlack(range.minPitch) ? 0.5 : 0) + (isBlack(range.maxPitch) ? 0.5 : 0));
  const white = width / units;
  const black = white * BLACK_WIDTH_RATIO;
  const columns = new Map<number, {x: number; width: number}>();
  let x = isBlack(range.minPitch) ? white / 2 : 0;
  for (let midi = range.minPitch; midi <= range.maxPitch; midi += 1) {
    if (isBlack(midi)) columns.set(midi, {x: x - black / 2, width: black});
    else {
      columns.set(midi, {x, width: white});
      x += white;
    }
  }
  return columns;
}

const colors = new WeakMap<object, Map<string, {color: string; at: number}>>();

/**
 * Any CSS colour as a canvas can paint it: custom properties, `light-dark()`
 * and `currentColor` are resolved in the canvas element's own scope, so a
 * token a theme sets on a host reaches the drawing. Each colour is read at
 * most a few times a second.
 */
function canvasColor(context: {readonly canvas?: unknown}, value: string): string {
  if (!/\b(?:var|light-dark)\(|currentcolor/i.test(value)) return value;
  const canvas = context.canvas as HTMLElement | undefined;
  const view = canvas?.ownerDocument?.defaultView;
  if (!canvas?.style || typeof view?.getComputedStyle !== 'function') return value;
  let held = colors.get(canvas);
  if (!held) colors.set(canvas, held = new Map());
  const now = Date.now();
  const cached = held.get(value);
  if (cached && now - cached.at < 400) return cached.color;
  const previous = canvas.style.getPropertyValue('color');
  const priority = canvas.style.getPropertyPriority('color');
  canvas.style.setProperty('color', value);
  const resolved = view.getComputedStyle(canvas).color;
  if (previous) canvas.style.setProperty('color', previous, priority);
  else canvas.style.removeProperty('color');
  const found = resolved && !/\b(?:var|light-dark)\(/.test(resolved) ? resolved : value;
  held.set(value, {color: found, at: now});
  return found;
}
