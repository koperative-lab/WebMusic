import {
  harmonyDensity,
  harmonyMotion,
  harmonyScheme,
  harmonyTokens,
  toneFill,
  type HarmonyDensity,
  type HarmonyScheme,
} from './harmony-style';
import {addClassNames, markEmptyState, setParts, partTokens} from './internal/dom';
import {resolveMotion, type MotionMode} from './internal/frame';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {MAX_STAFF_COLUMNS, type StaffAccidental, type StaffSystem} from './internal/pitch-geometry';
import {
  ageOf,
  coordinate,
  createBeat,
  DEFAULT_AGE_SPAN,
  describe,
  dressing,
  markWeight,
  PITCH_MOTION,
  pitchDensity,
  pitchParts,
  pitchScroll,
  pitchStyle,
  setAttr,
  setData,
  setHidden,
  setLabel,
  setStyleValue,
  setText,
  STAFF_SPACE,
  svg,
  WHEN_OPACITY,
  whole,
  type PitchHost,
  type PitchMark,
} from './internal/pitch-surface';
import {
  COLUMN_WIDTH,
  engraveChords,
  engraveSystem,
  HEAD_WIDTH,
  measureSystem,
  slotTop,
  SPACE,
  STAVE_X,
  systemSlots,
  tagHead,
  type ChordSpec,
  type EngravedChords,
  type StaffSlot,
} from './internal/staff-engraving';
import {installStyle, paint} from './internal/style';
import {embeddedSurfaceDeclarations} from './internal/surface';

const staffPart = partTokens('staff');

/**
 * Three surfaces that read the same sounding pitches three ways — a keyboard, a
 * staff and a fretboard — and never disagree about any of them.
 *
 * ## They are live, not snapshots
 *
 * Each mark may carry `since`, so a surface can show a pitch arriving and
 * leaving rather than blinking between two stills: the keyboard presses and
 * releases, the noteheads fade in, the fretboard's dots grow. That is the whole
 * reason `update()` DIFFS instead of rebuilding. Replacing the children every
 * frame restarts every transition, which pins the surface on the first frame of
 * its own attack forever — under a snapshot model that was an efficiency note,
 * and here it is the difference between a live surface and a dead one.
 *
 * The phases are derived, not declared. A caller says "60, 64 and 67 are
 * sounding"; the difference against the previous set is what makes 60 an
 * `attack`, and its absence next time is what makes it a `release`. No caller
 * is asked to track that, because no caller should have to.
 *
 * ## Which entry loads VexFlow
 *
 * Only the staff is here, with the library it is engraved with, some 550 KB. The
 * keyboard and the fretboard are `./keyboard` and `./fretboard`, entries of
 * their own that this one exports again, so a page that draws no notation can
 * leave the library out. Nothing they import may lead here.
 *
 * ## What these surfaces are NOT told
 *
 * They know no music theory. A mark is "diatonic step 28, role 'third',
 * labelled 'E4'" — never "the third of Cmaj7". Spelling is the caller's answer
 * because it has to be: F#4 and Gb4 are one key on the keyboard and two lines
 * on the staff, and only the caller knows which it meant.
 *
 * The staff is engraved, not sketched (DEC-157). Its lines, clefs, key
 * signature, brace and barlines, its noteheads, accidentals, stems, flags,
 * dots and ledger lines are drawn by VexFlow with the Bravura font — the
 * engraving Score gives a score — so a staff in the kit and a staff in a score
 * are one drawing. Every mark is an outline: there is still no text node and
 * no notation character in the output. What the kit keeps is the layout that
 * is its own: columns, voices, the reel, the fading and the parts.
 *
 * ## Reduced motion changes the driver, never the layout
 *
 * `motion: 'stepped'` and `'none'` produce a pixel-identical surface with the
 * transitions spent down to `0s`. Turning the movement off is allowed; turning
 * the layout into a different layout is not, because "the next chord is
 * approaching" is a property of where things are, not of how they got there.
 *
 * None of the three runs a frame loop. Every move here is one attribute write
 * plus a CSS transition, so a page holding six of these wakes up exactly as
 * often as its data changes.
 */

export * from './keyboard';
export * from './fretboard';

/**
 * Where a diatonic step sits and what it stands on: the arithmetic a caller
 * needs before it can hand the staff a mark. WHICH spelling a pitch has is the
 * caller's.
 */
export {staffPlacement} from './internal/pitch-geometry';
export type {StaffAccidental, StaffSystem, StaffPlacement} from './internal/pitch-geometry';

/**
 * A note's written value (DEC-139), as the caller reads it from its score: a
 * whole or half note draws a hollow head, a half note and shorter a stem, an
 * eighth and shorter flags.
 */
export type StaffValue = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth' | 'thirty-second' | 'sixty-fourth';

/**
 * A note on a staff: a pitch mark with its `diatonic` step and `accidental`,
 * the `column` it stands in, its written `value` and `dots`, and its `voice`
 * and `staff` (DEC-157).
 */
export interface StaffMark extends PitchMark {
  /**
   * The diatonic step: C0 = 0, D0 = 1 … B0 = 6, C1 = 7, middle C (C4) = 28.
   *
   * Required, and the caller's answer, because which line a note sits on
   * follows its SPELLING: F#4 and Gb4 are one key and two lines.
  */
  diatonic: number;
  /** The glyph to draw; omit when the key signature supplies it. MIDI identifies the pitch. */
  accidental?: StaffAccidental;
  /** Marks sharing a column stack into one chord. Defaults to 0. */
  column?: number;
  /**
   * The written value (DEC-139). Omit it and the head is drawn as before:
   * filled, without a stem. A column's marks of one voice on one staff share
   * one stem, from the value of the first of them that has one.
   */
  value?: StaffValue;
  /** Dots after the head, 0…3 (DEC-139). */
  dots?: number;
  /**
   * The voice it belongs to (DEC-139). Defaults to 0. With two voices on one
   * staff in a column, the lower number stems up and the other down.
   */
  voice?: number;
  /** The staff whose stem it shares on a grand staff (DEC-139). Defaults to the upper staff from middle C up. */
  staff?: 'upper' | 'lower';
}

/**
 * What a `StaffBinding`'s `snapshot()` gives to draw: `marks`, `system`,
 * `clefs`, `keySignature`, `columns`, `activeColumn`, `emptyLabel`, `follow`
 * and `now`.
 */
export interface StaffState {
  marks: readonly StaffMark[];
  system?: StaffSystem;
  /**
   * Which staves show their clef (DEC-157). Each staff is engraved with its
   * own — a G clef on the upper, an F clef on the lower — unless this says
   * otherwise: `false` engraves none, and an object engraves the slots it
   * names with a value. The strings are no longer drawn; a caller that passed
   * clef characters keeps its clefs, now Bravura's.
   */
  clefs?: false | {upper?: string | boolean; lower?: string | boolean};
  keySignature?: readonly {diatonic: number; accidental: StaffAccidental}[];
  columns?: number;
  activeColumn?: number;
  emptyLabel?: string;
  /**
   * `'anchor'` pins the active column at a fixed x and lets the columns flow
   * past it; `'none'` (the default) leaves every column where it was drawn.
   * The two produce the identical noteheads with the identical attributes —
   * only the reel's transform differs.
   */
  follow?: 'anchor' | 'none';
  now?: number;
}

/** The binding `mountStaff` takes: `snapshot()` and `subscribe()`. */
export interface StaffBinding {
  snapshot(): StaffState;
  subscribe?(notify: () => void): () => void;
}

/** Class names of your own for each node a staff draws, by part, added beside its own. */
export interface StaffClassNames {
  root?: string;
  svg?: string;
}

/** Part names of your own for each node a staff draws, by part, added to its `part` attribute beside the names its style contract declares. */
export interface StaffParts {
  root?: string;
  svg?: string;
}

/**
 * Options of `mountStaff`: `surface`, `fit`, `label`, `anchor`, `motion`,
 * `ageSpan`, `classNames`, `parts`, `onError()`, `density`, `scheme` and
 * `stylesheet`.
 */
export interface StaffOptions {
  /** Outer surface, or no frame/background when a containing presenter owns it. Defaults to 'default'. */
  surface?: 'default' | 'none';
  /**
   * `'width'` (the default) runs the lines across the available width.
   * `'content'` draws the staff only as wide as its clef, signature and
   * columns need — with room kept for five accidentals and above and below
   * the lines for a stem, so it does not move as notes come and go — centred
   * in its frame (DEC-139).
   */
  fit?: 'width' | 'content';
  label?: string;
  /** Where the pinned column sits, 0…1. Defaults to .35. Only for `follow: 'anchor'`. */
  anchor?: number;
  motion?: MotionMode;
  /**
   * How many of the caller's own units `--wui-harmony-age` spans. Defaults to 4.
   *
   * The same option, the same default and the same meaning on all three
   * surfaces: one pitch, one instant and two docks answering differently about
   * how long it has been held is the disagreement this family exists to avoid.
   */
  ageSpan?: number;
  classNames?: StaffClassNames;
  parts?: StaffParts;
  onError?: (error: unknown) => void;
  /**
   * The compact tier: same information, less room. A workbench packing six
   * surfaces into one column asks for it; a single surface on a page does not.
   */
  density?: HarmonyDensity;
  /** Pin the colour scheme instead of following the page. Defaults to inheriting it. */
  scheme?: HarmonyScheme;
  /** Install the exported stylesheet into the host. Defaults to true. */
  stylesheet?: boolean;
}

/** What `mountStaff` returns: `element`, `svg`, `note()`, `update()` and `destroy()`. */
export interface StaffHandle {
  element: HTMLElement;
  svg: SVGSVGElement;
  /**
   * The group drawn for one notehead, or nothing when it is not drawn. Where
   * two spellings share a step — C4 beside C#4 — this answers with the first,
   * which is the one the reader's eye lands on.
   */
  note(column: number, diatonic: number): SVGGElement | undefined;
  update(): void;
  destroy(): void;
}

const mountedStaves = new WeakMap<PitchHost, StaffHandle>();

/**
 * With `fit: 'content'`, room kept before the first column for its accidentals
 * — four of Bravura's sharps side by side — so the staff holds its width as
 * chords come and go (DEC-139, DEC-157). A wider chord widens it.
 */
const FIT_LEFT = 42;
/** With `fit: 'content'`, room kept after a column's heads for a second, two dots or a flag. */
const FIT_RIGHT = 36;
/** Air between the clef or signature and the first column, and after the last. */
const LEAD = 10;
const TAIL = 12;
/** With `fit: 'content'`, room kept above and below the staves: a stem from an outer line. */
const FIT_ROOM = 35;
/** Air round everything drawn. */
const MARGIN = 8;
const staffValues = new Set<string>(['whole', 'half', 'quarter', 'eighth', 'sixteenth', 'thirty-second', 'sixty-fourth']);
const staffValue = (value: unknown): StaffValue | undefined => (typeof value === 'string' && staffValues.has(value) ? value as StaffValue : undefined);
const staffAccidentals = new Set<string>(['sharp', 'flat', 'natural', 'double-sharp', 'double-flat']);
const staffAccidental = (value: unknown): StaffAccidental | undefined =>
  (typeof value === 'string' && staffAccidentals.has(value) ? value as StaffAccidental : undefined);

/** The slots whose clef is engraved: every staff's unless the caller says otherwise. */
function clefSlots(clefs: StaffState['clefs'], system: StaffSystem): Set<StaffSlot> {
  const slots = systemSlots(system).map((entry) => entry.slot);
  if (clefs === false) return new Set();
  if (clefs === undefined || clefs === null || typeof clefs !== 'object') return new Set(slots);
  return new Set(slots.filter((slot) => {
    const value = (clefs as Record<string, unknown>)[slot];
    return value !== undefined && value !== false && value !== '';
  }));
}

/** Mount a passive staff read-out whose columns can flow past a fixed line. */
export function mountStaff(
  host: PitchHost,
  binding: StaffBinding,
  options: StaffOptions = {},
): StaffHandle {
  const document = host.ownerDocument;
  const view = document.defaultView;
  const style = installStyle(document, 'pitch', pitchStyle, options.stylesheet);
  const dress = dressing(options.stylesheet);
  const inline = options.stylesheet === false;
  const motion = resolveMotion(host, options.motion, view);
  const stepped = motion !== 'continuous';
  const anchor = Math.max(0, Math.min(1, options.anchor ?? 0.35));
  const ageSpan = options.ageSpan ?? DEFAULT_AGE_SPAN;
  const fitContent = options.fit === 'content';

  const root = document.createElement('div');
  root.className = 'wui-pitch-staff';
  if (fitContent) root.dataset.fit = 'content';
  root.setAttribute('role', 'img');
  // See `mountKeyboard`: a `role="img"` whose first snapshot throws must still
  // have a name.
  setLabel(root, options.label ?? 'Staff');
  root.dataset.motion = motion;
  addClassNames(root, options.classNames?.root);
  setParts(root, staffPart('root'), options.parts?.root);
  // The two the caller can move, stamped so the sheet's own rules can see them
  // and repeated inline for a host that installed no sheet.
  if (options.density) root.dataset.density = options.density;
  if (options.scheme) root.dataset.scheme = options.scheme;
  dress(
    root,
    harmonyScheme[options.scheme ?? 'inherit'],
    harmonyTokens,
    harmonyDensity[options.density ?? 'comfortable'],
    pitchDensity[options.density ?? 'comfortable'],
    pitchParts.staffRoot,
  );
  if (options.surface === 'none') paint(root, embeddedSurfaceDeclarations);
  if (stepped) paint(root, harmonyMotion.reduced, PITCH_MOTION.reduced);

  const surface = svg(document, 'svg', {'aria-hidden': 'true', focusable: 'false'});
  surface.setAttribute('class', 'wui-pitch-staff__svg');
  surface.setAttribute('preserveAspectRatio', 'xMinYMid meet');
  addClassNames(surface, options.classNames?.svg);
  setParts(surface, staffPart('svg'), options.parts?.svg);
  dress(surface, pitchParts.staffSvg);

  // The engraving inherits its ink: the lines, clefs and brace the staff-line colour, the notes the page's.
  const system = svg(document, 'g', {fill: 'currentColor', stroke: 'currentColor'});
  system.setAttribute('class', 'wui-pitch-staff__system'); system.setAttribute('part', 'staff-system');
  dress(system, pitchParts.staffSystem);
  const reel = svg(document, 'g', {fill: 'currentColor', stroke: 'currentColor'});
  reel.setAttribute('class', 'wui-pitch-staff__reel'); reel.setAttribute('part', 'staff-reel');
  dress(reel, pitchParts.staffReel);
  surface.append(system, reel);
  root.append(surface);
  const scroll = pitchScroll(root, surface);

  const empty = document.createElement('p');
  empty.className = 'wui-pitch-staff__empty'; empty.setAttribute('part', 'staff-empty');
  empty.hidden = true;
  markEmptyState(empty);
  dress(empty, pitchParts.staffEmpty);
  root.append(empty);

  /**
   * One engraved key: the group the phase and the `data-*` live on, and the
   * glyphs whose PAINT changes without their shape changing. A column of one
   * staff is engraved again only when what it holds changes; a role, an age
   * or the column's distance from now is a guarded attribute write on the
   * nodes that are already there, so they can fade.
   */
  interface NoteNode {
    root: SVGGElement;
    head?: Element;
    glyphs: Element[];
  }
  /** One column of one staff: its chords as VexFlow engraved them. */
  interface Cell {
    signature: string;
    engraved: EngravedChords;
    notes: NoteNode[][];
  }

  const cells = new Map<string, Cell>();
  let index = new Map<string, NoteNode>();
  let systemSignature = '';
  let measured: {key: string; noteStart: number} | undefined;
  let held = new Set<string>();
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let viewportUnits = 0;
  let frameHeight = 0;

  const report = createErrorSink(options.onError);
  const beat = createBeat(view);

  const promote = (): void => {
    if (destroyed) return;
    for (const note of index.values()) {
      if (note.root.getAttribute('data-phase') === 'attack') setData(note.root, 'phase', 'sustain');
    }
  };

  const update = (): void => {
    if (destroyed) return;
    try {
      const state = binding.snapshot();
      const name: StaffSystem = state.system === 'treble' || state.system === 'bass' ? state.system : 'grand';
      const marks = (state.marks ?? []).filter((mark) => {
        if (typeof mark?.diatonic === 'number' && Number.isFinite(mark.diatonic)) return true;
        report(new Error('Staff mark has no diatonic step; the caller spells a pitch, the kit places it.'));
        return false;
      });
      const byColumn = new Map<number, StaffMark[]>();
      let widest = 0;
      for (const mark of marks) {
        const column = Math.max(0, whole(mark.column, 0));
        widest = Math.max(widest, column);
        const bucket = byColumn.get(column) ?? [];
        bucket.push(mark);
        byColumn.set(column, bucket);
      }
      // `columns` is a FLOOR — the room the caller wants reserved — and never a
      // cap. Read as an override it silently truncates: six marks in columns
      // 0…5 under `columns: 3` drew three noteheads and dropped the rest, and on
      // a conveyor the column that gets dropped is the one the now-line is on.
      // `MAX_STAFF_COLUMNS` is the only real ceiling.
      const columns = Math.min(MAX_STAFF_COLUMNS, Math.max(1, whole(state.columns, 0), widest + 1));
      const active = Math.max(0, Math.min(columns - 1, whole(state.activeColumn, 0)));
      const clefs = clefSlots(state.clefs, name);
      const signature = (state.keySignature ?? []).flatMap((entry) => {
        const accidental = staffAccidental(entry?.accidental);
        return accidental && Number.isFinite(entry.diatonic) ? [{diatonic: Math.round(entry.diatonic), accidental}] : [];
      });
      const systemKey = JSON.stringify([name, [...clefs], signature]);
      if (measured?.key !== systemKey) measured = {key: systemKey, noteStart: measureSystem(document, {system: name, clefs, keySignature: signature}).noteStart};

      const slotOf = (mark: StaffMark): StaffSlot =>
        name === 'treble' ? 'upper' : name === 'bass' ? 'lower'
          : mark.staff === 'upper' || mark.staff === 'lower' ? mark.staff : Math.round(mark.diatonic) >= 28 ? 'upper' : 'lower';
      const pitchKey = (mark: StaffMark): string =>
        Number.isFinite(mark.midi) ? `midi:${Math.round(mark.midi)}` : `accidental:${mark.accidental ?? 'implicit'}`;

      // Each column of each staff: its chords, one per voice, the keys from the lowest up.
      interface Planned {
        key: string;
        column: number;
        slot: StaffSlot;
        signature: string;
        chords: ChordSpec[];
        marks: StaffMark[][];
      }
      const planned: Planned[] = [];
      for (let column = 0; column < columns; column += 1) {
        const bucket = byColumn.get(column);
        if (!bucket?.length) continue;
        // Stems (DEC-139): a column's marks of one voice on one staff share one when their written value
        // has one. Without values every mark is a filled head, all in one chord.
        const stemmed = bucket.some((mark) => staffValue(mark.value) !== undefined);
        for (const {slot} of systemSlots(name)) {
          const voices = new Map<number, StaffMark[]>();
          for (const mark of bucket) {
            if (slotOf(mark) !== slot) continue;
            const voice = stemmed ? Math.max(0, whole(mark.voice, 0)) : 0;
            const members = voices.get(voice) ?? [];
            members.push(mark);
            voices.set(voice, members);
          }
          if (!voices.size) continue;
          // Two voices stem apart, the lower number up; a third joins the second, as two stems are all a staff writes.
          let groups = [...voices.entries()].sort((a, b) => a[0] - b[0]).map(([, members]) => members);
          if (groups.length > 2) groups = [groups[0]!, groups.slice(1).flat()];
          const chordMarks = groups.map((members) => {
            // A repeated unison of one voice is one head; different spellings on one step stay apart.
            const seen = new Set<string>();
            return members.slice().sort((a, b) => a.diatonic - b.diatonic || (a.midi ?? 0) - (b.midi ?? 0)).filter((mark) => {
              const spelling = `${Math.round(mark.diatonic)}:${pitchKey(mark)}`;
              if (seen.has(spelling)) return false;
              seen.add(spelling);
              return true;
            });
          });
          const chords = chordMarks.map((members, voice): ChordSpec => {
            const value = members.map((mark) => staffValue(mark.value)).find((entry) => entry !== undefined);
            const dots = Math.max(0, ...members.map((mark) => Math.min(3, whole(mark.dots, 0))));
            return {
              keys: members.map((mark) => ({diatonic: mark.diatonic, ...(staffAccidental(mark.accidental) ? {accidental: staffAccidental(mark.accidental)!} : {})})),
              ...(value ? {value} : {}),
              dots: value ? dots : 0,
              stem: chordMarks.length > 1 ? (voice === 0 ? 'up' : 'down') : 'auto',
            };
          });
          planned.push({key: `${column}:${slot}`, column, slot, chords, marks: chordMarks,
            signature: JSON.stringify([name, chords.map((chord) => [chord.keys.map((key) => [Math.round(key.diatonic), key.accidental ?? '']), chord.value ?? '', chord.dots, chord.stem])])});
        }
      }

      // Engrave what changed; keep what did not.
      let structural = false;
      const keep = new Set<string>();
      for (const plan of planned) {
        keep.add(plan.key);
        const previous = cells.get(plan.key);
        if (previous && previous.signature === plan.signature) continue;
        const engraved = engraveChords(document, name, plan.slot, plan.chords);
        const notes = engraved.heads.map((heads, chord) => heads.map((head, key) => {
          const parts = tagHead(head, Boolean(plan.chords[chord]!.keys[key]?.accidental));
          if (parts.head) dress(parts.head as SVGElement, pitchParts.staffHead);
          if (parts.accidental) dress(parts.accidental as SVGElement, pitchParts.staffAccidental);
          dress(head, pitchParts.staffNote);
          return {root: head, ...(parts.head ? {head: parts.head} : {}),
            glyphs: [...(parts.head ? [parts.head] : []), ...(parts.accidental ? [parts.accidental] : []), ...parts.dots]};
        }));
        dress(engraved.group, pitchParts.staffChords);
        previous?.engraved.group.remove();
        cells.set(plan.key, {signature: plan.signature, engraved, notes});
        structural = true;
      }
      for (const [key, cell] of cells) {
        if (keep.has(key)) continue;
        cells.delete(key);
        cell.engraved.group.remove();
        structural = true;
      }

      // The layout: the first column after the clef and signature, with room for its accidentals.
      const firstCells = planned.filter((plan) => plan.column === 0).map((plan) => cells.get(plan.key)!.engraved);
      const leftRoom = Math.max(fitContent ? FIT_LEFT : 0, ...firstCells.map((cell) => cell.left));
      const rightRoom = Math.max(fitContent ? FIT_RIGHT : 0, ...planned.map((plan) => cells.get(plan.key)!.engraved.right));
      const firstHead = measured.noteStart + LEAD + leftRoom;
      const headX = (column: number) => firstHead + column * COLUMN_WIDTH;
      const contentEnd = headX(columns - 1) + rightRoom + TAIL;
      const left = name === 'grand' ? 0 : STAVE_X - MARGIN;
      // Lines run across the frame's width; the drawing's own width is the floor. The barline takes the last four units.
      const viewWidth = fitContent ? contentEnd + 4 - left : Math.max(contentEnd + 4 - left, viewportUnits);
      const lineEnd = left + viewWidth - 4;
      const systemDrawn = JSON.stringify([systemKey, coordinate(lineEnd)]);
      if (systemDrawn !== systemSignature) {
        systemSignature = systemDrawn;
        engraveSystem(document, system, {system: name, clefs, keySignature: signature, width: lineEnd - STAVE_X});
      }

      // Paint every key, and place every column.
      const nextIndex = new Map<string, NoteNode>();
      const next = new Set<string>();
      const order: SVGGElement[] = [];
      let attacked = false;
      let top = Math.min(...systemSlots(name).map(({slot}) => slotTop(name, slot))) - (fitContent ? FIT_ROOM : 0);
      let bottom = Math.max(...systemSlots(name).map(({slot}) => slotTop(name, slot) + 4 * SPACE)) + (fitContent ? FIT_ROOM : 0);
      for (const plan of planned) {
        const cell = cells.get(plan.key)!;
        const group = cell.engraved.group;
        order.push(group);
        setAttr(group, 'transform', `translate(${coordinate(headX(plan.column))} 0)`);
        const distance = plan.column - active;
        const when = distance < 0 ? 'past' : distance === 0 ? 'now' : distance === 1 ? 'next' : 'far';
        setData(group, 'column', String(plan.column));
        setData(group, 'slot', plan.slot);
        setData(group, 'when', when);
        if (inline) setStyleValue(group, 'opacity', WHEN_OPACITY[when]);
        top = Math.min(top, cell.engraved.top);
        bottom = Math.max(bottom, cell.engraved.bottom);
        plan.marks.forEach((members, chord) => members.forEach((mark, key) => {
          const note = cell.notes[chord]?.[key];
          if (!note) return;
          // The FIRST head on a step keeps the plain key, so `handle.note()` answers for it.
          const step = Math.round(mark.diatonic);
          const base = `${plan.column}:${step}`;
          const id = nextIndex.has(base) ? `${base}:${plan.slot}:${chord}:${pitchKey(mark)}` : base;
          nextIndex.set(id, note);
          next.add(id);
          if (!held.has(id)) {
            setData(note.root, 'phase', 'attack');
            attacked = true;
          } else if (note.root.getAttribute('data-phase') !== 'attack') {
            setData(note.root, 'phase', 'sustain');
          }
          // Ink unless the caller gives a role: the engraving is the score's, and a role is the caller's emphasis.
          const fill = mark.role ? toneFill(mark.role) : 'currentColor';
          for (const glyph of note.glyphs) setAttr(glyph, 'fill', fill);
          setData(note.root, 'column', String(plan.column));
          setData(note.root, 'diatonic', String(step));
          setData(note.root, 'midi', Number.isFinite(mark.midi) ? String(Math.round(mark.midi)) : undefined);
          setData(note.root, 'role', mark.role ?? 'other');
          setData(note.root, 'active', mark.active === false ? 'false' : 'true');
          setData(note.root, 'value', staffValue(mark.value));
          if (note.head) setData(note.head, 'value', staffValue(mark.value));
          setData(note.root, 'when', when);
          setStyleValue(note.root, '--wui-harmony-age', ageOf(state.now, mark.since, ageSpan));
          // See AGE_FADE: the notehead's `fill-opacity` reads both.
          setStyleValue(note.root, '--wui-pitch-weight', markWeight(mark.weight));
        }));
      }
      index = nextIndex;
      held = next;
      if (structural || reel.childElementCount !== order.length) reel.replaceChildren(...order);

      top -= MARGIN;
      bottom += MARGIN;
      frameHeight = bottom - top;
      setAttr(surface, 'viewBox', `${coordinate(left)} ${coordinate(top)} ${coordinate(viewWidth)} ${coordinate(bottom - top)}`);
      // Staff spaces to pixels, in a `calc` rather than a number read back out
      // of the token: a custom property does not inherit in every environment
      // this runs in, and `parseFloat('')` is NaN.
      const contentWidth = `calc(${STAFF_SPACE} * ${coordinate((contentEnd + 4 - left) / SPACE)})`;
      setStyleValue(surface, 'min-width', contentWidth);
      if (fitContent) {
        // Fitted to its content (DEC-139), the staff is only as wide as it needs, centred in its frame.
        setStyleValue(surface, 'width', contentWidth);
        setStyleValue(surface, 'margin-inline', 'auto');
      }
      scroll.schedule();
      const height = `calc(${STAFF_SPACE} * ${coordinate((bottom - top) / SPACE)})`;
      if (surface.style.height !== height) surface.style.height = height;

      const activeX = headX(active) + HEAD_WIDTH / 2;
      const shift = state.follow === 'anchor' ? left + anchor * viewWidth - activeX : 0;
      setAttr(reel, 'transform', `translate(${coordinate(shift)} 0)`);

      const message = state.emptyLabel ?? '';
      const showEmpty = marks.length === 0 && message !== '';
      setText(empty, showEmpty ? message : '');
      setHidden(empty, !showEmpty);

      if (attacked) beat.settle(promote);
      setLabel(
        root,
        options.label ??
          describe(
            'Staff',
            marks.map((mark) => mark.label).filter((label): label is string => Boolean(label)),
          ),
      );
    } catch (error) {
      report(error);
    }
  };

  const handle: StaffHandle = {
    element: root,
    svg: surface,
    note(column: number, diatonic: number): SVGGElement | undefined {
      return index.get(`${Math.round(column)}:${Math.round(diatonic)}`)?.root;
    },
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      beat.cancel();
      resizeObserver?.disconnect();
      resizeObserver = undefined;
      scroll.destroy();
      try {
        unsubscribe?.();
      } catch (error) {
        report(error);
      }
      claim.release();
      root.remove();
      style?.remove();
    },
  };

  const claim = claimHost(mountedStaves, host, handle);
  claim.destroyPrevious();
  if (!claim.isCurrent()) return handle;

  host.append(...(style ? [style] : []), root);
  if (!claim.isCurrent()) {
    root.remove();
    style?.remove();
    return handle;
  }

  update();
  // `update()` runs the caller's `snapshot()`, and that may mount a replacement
  // into this very host — which destroys THIS handle before it owns anything to
  // unsubscribe. Subscribing afterwards would hand a teardown to a handle whose
  // `destroy()` has already run and now short-circuits, and nothing could ever
  // release it again.
  if (destroyed || !claim.isCurrent()) return handle;
  scroll.start();
  const ResizeObserverClass = view?.ResizeObserver;
  if (ResizeObserverClass) {
    try {
      resizeObserver = new ResizeObserverClass((entries) => {
        if (destroyed) return;
        const bounds = entries[entries.length - 1]?.contentRect;
        if (!bounds || bounds.width <= 0 || bounds.height <= 0 || frameHeight <= 0) return;
        const units = bounds.width / bounds.height * frameHeight;
        if (!Number.isFinite(units) || Math.abs(units - viewportUnits) < 0.01) return;
        viewportUnits = units;
        update();
      });
      resizeObserver.observe(surface);
    } catch (error) {
      resizeObserver?.disconnect();
      resizeObserver = undefined;
      report(error);
    }
  }
  if (binding.subscribe) {
    try {
      const stop = binding.subscribe(update);
      if (destroyed) stop();
      else unsubscribe = stop;
    } catch (error) {
      report(error);
    }
  }
  return handle;
}
