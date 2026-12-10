// The staff's engraving (DEC-157). Every mark the kit's staff draws — the lines,
// clefs, key signature, brace and barlines, the noteheads, accidentals, stems,
// flags, dots and ledger lines — is drawn by VexFlow with the Bravura font: the
// library Score engraves its scores with, so a staff of the kit and a staff of a
// score are one engraving and cannot drift apart. The kit keeps the layout that
// is its own: which column a chord stands in, which voice stems which way, the
// reel that follows, the fading and the parts.
//
// Coordinates are VexFlow's: a staff space is ten units. The upper staff's top
// line is at y 0; on a grand staff the lower staff's top line is GRAND_GAP below.

import {
  Accidental,
  Dot,
  Flow,
  Glyph,
  ModifierContext,
  Stave,
  StaveConnector,
  StaveNote,
  Stem,
  SVGContext,
  TickContext,
} from 'vexflow/bravura';

import type {StaffAccidental, StaffSystem} from './pitch-geometry';

const SVG = 'http://www.w3.org/2000/svg';

/** Units in one staff space. */
export const SPACE = 10;
/** From the upper staff's top line to the lower staff's, on a grand staff: four spaces of staff and five between. */
export const GRAND_GAP = 90;
/** Where the staves begin, leaving the brace its room on the left. */
export const STAVE_X = 22;
/** How far a written column's heads stand from the next column's. */
export const COLUMN_WIDTH = 40;

/** The ink every engraved mark takes unless the caller colours it. */
const INK = 'currentColor';
const LETTERS = 'CDEFGAB';
/**
 * The lowest and highest steps this engraves: C0 and B9, the octaves VexFlow
 * names. A step outside them is drawn at the nearest; a malformed octave of a
 * million asks for half a million ledger lines otherwise.
 */
const LOWEST = 0;
const HIGHEST = 69;

/** A written value as VexFlow names it. */
const DURATIONS: Readonly<Record<string, string>> = {
  whole: 'w', half: 'h', quarter: 'q', eighth: '8', sixteenth: '16', 'thirty-second': '32', 'sixty-fourth': '64',
};
/** How many flags a value's one Bravura flag glyph stands for. */
const FLAGS: Readonly<Record<string, number>> = {eighth: 1, sixteenth: 2, 'thirty-second': 3, 'sixty-fourth': 4};
const ACCIDENTAL_CODES: Readonly<Record<StaffAccidental, string>> = {
  sharp: '#', flat: 'b', natural: 'n', 'double-sharp': '##', 'double-flat': 'bb',
};
const ACCIDENTAL_GLYPHS: Readonly<Record<StaffAccidental, string>> = {
  sharp: 'accidentalSharp', flat: 'accidentalFlat', natural: 'accidentalNatural',
  'double-sharp': 'accidentalDoubleSharp', 'double-flat': 'accidentalDoubleFlat',
};

export type StaffSlot = 'upper' | 'lower';

/** The staves of a system, from the top down, with the clef each reads. */
export function systemSlots(system: StaffSystem): readonly {slot: StaffSlot; clef: 'treble' | 'bass'}[] {
  if (system === 'treble') return [{slot: 'upper', clef: 'treble'}];
  if (system === 'bass') return [{slot: 'lower', clef: 'bass'}];
  return [{slot: 'upper', clef: 'treble'}, {slot: 'lower', clef: 'bass'}];
}

/** The y of one slot's top line. */
export function slotTop(system: StaffSystem, slot: StaffSlot): number {
  return system === 'grand' && slot === 'lower' ? GRAND_GAP : 0;
}

/** A step VexFlow can name, as its key: `c/4`. */
function keyOf(diatonic: number): string {
  const step = Math.min(HIGHEST, Math.max(LOWEST, Math.round(Number.isFinite(diatonic) ? diatonic : 28)));
  return `${LETTERS[((step % 7) + 7) % 7]!.toLowerCase()}/${Math.floor(step / 7)}`;
}

/** The diatonic step a staff line stands on, top line first. */
function lineSteps(clef: 'treble' | 'bass'): number[] {
  return clef === 'treble' ? [38, 36, 34, 32, 30] : [26, 24, 22, 20, 18];
}

/** The y of a diatonic step on a staff whose top line is `top`. */
function stepY(clef: 'treble' | 'bass', top: number, diatonic: number): number {
  return top + (lineSteps(clef)[0]! - diatonic) * (SPACE / 2);
}

/**
 * One SVG context per document, drawing into whichever group the kit hands
 * it. VexFlow's context makes its own `<svg>`; the kit keeps its own and only
 * borrows the context's drawing.
 */
const contexts = new WeakMap<Document, SVGContext>();

function contextFor(document: Document): SVGContext {
  let context = contexts.get(document);
  if (!context) {
    context = new SVGContext(document.createElement('div'));
    // VexFlow creates nodes in the global document; the kit draws in its host's.
    context.create = ((tag: string) => document.createElementNS(SVG, tag)) as SVGContext['create'];
    contexts.set(document, context);
  }
  return context;
}

/** Draw `paint` into `target`, then hand the context back its own root. */
function drawInto<T>(context: SVGContext, target: SVGGElement, paint: () => T): T {
  const own = {groups: context.groups, parent: context.parent};
  context.groups = [target];
  context.parent = target;
  try {
    return paint();
  } finally {
    context.groups = own.groups;
    context.parent = own.parent;
  }
}

function tag(node: Element, className: string, part: string): void {
  node.setAttribute('class', className);
  node.setAttribute('part', part);
}

export interface SystemSpec {
  system: StaffSystem;
  /** The slots whose clef is engraved. */
  clefs: ReadonlySet<StaffSlot>;
  keySignature: readonly {diatonic: number; accidental: StaffAccidental}[];
  /** How long the lines run from STAVE_X. */
  width: number;
}

export interface SystemMetrics {
  /** Where the first column may begin: after the clefs and the key signature. */
  noteStart: number;
}

/** How the clefs and the key signature of a system measure, without drawing them. */
export function measureSystem(document: Document, spec: Omit<SystemSpec, 'width'>): SystemMetrics {
  contextFor(document);
  const staves = systemSlots(spec.system).map(({slot, clef}) => {
    const stave = new Stave(STAVE_X, slotTop(spec.system, slot) - 4 * SPACE, 100, {left_bar: false});
    if (spec.clefs.has(slot)) stave.addClef(clef);
    return stave;
  });
  const start = Math.max(...staves.map((stave) => stave.getNoteStartX()));
  return {noteStart: start + signatureWidth(spec.keySignature)};
}

/** The key signature's run, each glyph advancing by its own width and a little air. */
function signatureWidth(signature: SystemSpec['keySignature']): number {
  let width = 0;
  for (const entry of signature) {
    const code = ACCIDENTAL_GLYPHS[entry.accidental];
    if (code) width += Glyph.getWidth(code, Flow.NOTATION_FONT_SCALE) + 2;
  }
  return width ? width + 6 : 0;
}

/**
 * Engrave the system into `target`, replacing what it held: VexFlow's staves
 * with their clefs, the key signature in Bravura glyphs at the caller's steps,
 * the right-hand barlines and, on a grand staff, the brace and the line that
 * joins the staves. Every node is given the kit's class and part.
 */
export function engraveSystem(document: Document, target: SVGGElement, spec: SystemSpec): void {
  const context = contextFor(document);
  target.replaceChildren();
  drawInto(context, target, () => {
    const slots = systemSlots(spec.system);
    const staves = slots.map(({slot, clef}) => {
      const stave = new Stave(STAVE_X, slotTop(spec.system, slot) - 4 * SPACE, spec.width, {left_bar: false});
      stave.setStyle({fillStyle: INK, strokeStyle: INK});
      if (spec.clefs.has(slot)) stave.addClef(clef);
      stave.setContext(context);
      return {slot, clef, stave};
    });
    for (const {slot, clef, stave} of staves) {
      const from = target.childNodes.length;
      stave.draw();
      for (const node of [...target.childNodes].slice(from) as Element[]) {
        const kind = node.getAttribute('class') ?? '';
        if (kind === 'vf-stave') {
          tag(node, 'wui-pitch-staff__lines', 'staff-lines');
          const steps = lineSteps(clef);
          [...node.children].forEach((line, index) => {
            tag(line, 'wui-pitch-staff__line', 'staff-line');
            line.setAttribute('data-diatonic', String(steps[index] ?? ''));
          });
        } else if (kind === 'vf-clef') {
          tag(node, 'wui-pitch-staff__clef', 'staff-clef');
          node.setAttribute('data-clef', slot);
        } else if (kind === 'vf-stavebarline') {
          if (!node.childNodes.length) { node.remove(); continue; }
          tag(node, 'wui-pitch-staff__barline', 'staff-barline');
        }
        node.removeAttribute('id');
      }
    }
    // The key signature: Bravura's accidentals, each at the step the caller gave it, on the staff that step is on.
    if (spec.keySignature.length) {
      const group = document.createElementNS(SVG, 'g');
      tag(group, 'wui-pitch-staff__signature', 'staff-signature');
      target.append(group);
      let x = Math.max(...staves.map(({stave}) => stave.getNoteStartX())) + 2;
      drawInto(context, group, () => {
        for (const entry of spec.keySignature) {
          const code = ACCIDENTAL_GLYPHS[entry.accidental];
          if (!code || !Number.isFinite(entry.diatonic)) continue;
          const on = staves.length > 1 ? staves[entry.diatonic >= 28 ? 0 : 1]! : staves[0]!;
          const from = group.childNodes.length;
          Glyph.renderGlyph(context, x, stepY(on.clef, slotTop(spec.system, on.slot), entry.diatonic), Flow.NOTATION_FONT_SCALE, code);
          for (const glyph of [...group.childNodes].slice(from) as Element[]) {
            glyph.setAttribute('class', 'wui-pitch-staff__signature-glyph');
            glyph.setAttribute('data-diatonic', String(entry.diatonic));
          }
          x += Glyph.getWidth(code, Flow.NOTATION_FONT_SCALE) + 2;
        }
      });
    }
    if (staves.length > 1) {
      const from = target.childNodes.length;
      new StaveConnector(staves[0]!.stave, staves[staves.length - 1]!.stave).setType('brace').setContext(context).setStyle({fillStyle: INK, strokeStyle: INK}).draw();
      for (const node of [...target.childNodes].slice(from) as Element[]) tag(node, 'wui-pitch-staff__brace', 'staff-brace');
      const line = target.childNodes.length;
      new StaveConnector(staves[0]!.stave, staves[staves.length - 1]!.stave).setType('singleLeft').setContext(context).setStyle({fillStyle: INK, strokeStyle: INK}).draw();
      for (const node of [...target.childNodes].slice(line) as Element[]) tag(node, 'wui-pitch-staff__barline', 'staff-barline');
    }
  });
}

/** One chord of one voice on one staff, its keys from the lowest up. */
export interface ChordSpec {
  keys: readonly {diatonic: number; accidental?: StaffAccidental}[];
  /** The written value; absent draws a filled head without a stem. */
  value?: string;
  dots: number;
  stem: 'up' | 'down' | 'auto';
}

/** What one column of one staff drew, and how far it reaches. */
export interface EngravedChords {
  group: SVGGElement;
  /** Per chord, the group of each key, in the chord's key order. */
  heads: SVGGElement[][];
  /** Room taken left of the heads (accidentals, a displaced second) and right of them (dots, a second, a flag). */
  left: number;
  right: number;
  /** The highest and lowest ink, in system y. */
  top: number;
  bottom: number;
}

/** A head's width, which a column centres on. */
export const HEAD_WIDTH = Glyph.getWidth('noteheadBlack', Flow.NOTATION_FONT_SCALE);

/**
 * Engrave the chords one column holds on one staff into a new group, their
 * heads beginning at x 0: the kit moves the group to its column. Two voices
 * share one tick, so VexFlow sets their seconds, unisons and accidentals
 * against each other as it does in a score.
 */
export function engraveChords(
  document: Document,
  system: StaffSystem,
  slot: StaffSlot,
  chords: readonly ChordSpec[],
): EngravedChords {
  const context = contextFor(document);
  const group = document.createElementNS(SVG, 'g') as SVGGElement;
  tag(group, 'wui-pitch-staff__chords', 'staff-chords');
  const clef = systemSlots(system).find((entry) => entry.slot === slot)?.clef ?? (slot === 'upper' ? 'treble' : 'bass');
  const stave = new Stave(0, slotTop(system, slot) - 4 * SPACE, 100, {left_bar: false});
  stave.setNoteStartX(0);
  const notes = chords.map((chord) => {
    const note = new StaveNote({
      keys: chord.keys.map((key) => keyOf(key.diatonic)),
      duration: DURATIONS[chord.value ?? ''] ?? 'q',
      clef,
      ...(chord.stem === 'auto' ? {auto_stem: true} : {stem_direction: chord.stem === 'up' ? Stem.UP : Stem.DOWN}),
    });
    // A mark without a written value is a filled head alone.
    if (!DURATIONS[chord.value ?? '']) note.setStem(new Stem({hide: true}));
    note.setLedgerLineStyle({fillStyle: INK, strokeStyle: INK});
    note.setStave(stave).setContext(context);
    chord.keys.forEach((key, index) => {
      const code = key.accidental ? ACCIDENTAL_CODES[key.accidental] : undefined;
      if (code) note.addModifier(new Accidental(code), index);
    });
    for (let dot = 0; dot < chord.dots; dot += 1) Dot.buildAndAttach([note], {all: true});
    return note;
  });
  const modifiers = new ModifierContext();
  const tick = new TickContext();
  for (const note of notes) {
    note.addToModifierContext(modifiers);
    tick.addTickable(note);
  }
  modifiers.preFormat();
  tick.preFormat();
  tick.setX(0);
  // The heads begin at x 0, however VexFlow pads the tick.
  const begin = Math.min(...notes.map((note) => note.getNoteHeadBeginX()));
  tick.setX(-begin);
  const state = modifiers.getState();
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  const heads = drawInto(context, group, () => notes.map((note, index) => {
    const from = group.childNodes.length;
    note.draw();
    const drawn = [...group.childNodes].slice(from) as Element[];
    const chordHeads: SVGGElement[] = [];
    for (const node of drawn) {
      node.removeAttribute('id');
      tag(node, 'wui-pitch-staff__chord', 'staff-chord');
      node.setAttribute('data-voice', String(index));
      let seenHead = false;
      let stem: Element | undefined;
      for (const child of [...node.children]) {
        child.removeAttribute('id');
        child.removeAttribute('pointer-events');
        const kind = child.getAttribute('class') ?? '';
        if (kind === 'vf-stem') {
          stem = child;
          tag(child, 'wui-pitch-staff__stem', 'staff-stem');
          child.setAttribute('data-direction', note.getStemDirection() === Stem.DOWN ? 'down' : 'up');
          child.setAttribute('data-voice', String(index));
          child.setAttribute('data-flags', String(FLAGS[chords[index]!.value ?? ''] ?? 0));
          for (const line of child.children) tag(line, 'wui-pitch-staff__stem-line', 'staff-stem-line');
        } else if (kind === 'vf-notehead') {
          seenHead = true;
          chordHeads.push(child as SVGGElement);
        } else if (child.tagName.toLowerCase() === 'path') {
          // Before the heads, ledger lines; after them, the flag, which joins its stem.
          if (seenHead) {
            tag(child, 'wui-pitch-staff__flag', 'staff-flag');
            stem?.append(child);
          } else {
            tag(child, 'wui-pitch-staff__ledger', 'staff-ledger');
          }
        }
      }
    }
    const ys = note.getYs();
    top = Math.min(top, ...ys.map((y) => y - SPACE / 2));
    bottom = Math.max(bottom, ...ys.map((y) => y + SPACE / 2));
    if (DURATIONS[chords[index]!.value ?? ''] && chords[index]!.value !== 'whole') {
      const extents = note.getStemExtents();
      top = Math.min(top, extents.topY, extents.baseY);
      bottom = Math.max(bottom, extents.topY, extents.baseY);
    }
    return chordHeads;
  }));
  return {group, heads, left: state.left_shift, right: state.right_shift + HEAD_WIDTH, top, bottom};
}

/**
 * The parts of one key's group: its head, then its accidental, then its dots,
 * in the order VexFlow draws a key's modifiers.
 */
export function tagHead(head: SVGGElement, accidental: boolean): {head?: Element; accidental?: Element; dots: Element[]} {
  head.removeAttribute('id');
  head.removeAttribute('pointer-events');
  tag(head, 'wui-pitch-staff__note', 'staff-note');
  const [glyph, ...rest] = [...head.children];
  if (glyph) tag(glyph, 'wui-pitch-staff__head', 'staff-head');
  const sign = accidental ? rest.shift() : undefined;
  if (sign) tag(sign, 'wui-pitch-staff__accidental', 'staff-accidental');
  for (const dot of rest) tag(dot, 'wui-pitch-staff__dot', 'staff-dot');
  return {...(glyph ? {head: glyph} : {}), ...(sign ? {accidental: sign} : {}), dots: rest};
}
