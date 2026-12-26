/**
 * What the keyboard, the staff and the fretboard are made of: the mark a
 * caller gives them, the tokens and boxes they are painted from, the one
 * stylesheet of the three, and the plumbing of a surface that is diffed and
 * never rebuilt.
 *
 * Each surface is a module of its own over this one, because the staff is
 * engraved with VexFlow (DEC-157), some 550 KB that a page which only plays
 * keys must not load. So this module, the keyboard and the fretboard import
 * neither the staff nor its engraving.
 */

import {
  harmonyValues,
  harmonyDensity,
  harmonyMotion,
  harmonyRule,
  harmonyScheme,
  harmonyTokens,
  type HarmonyDensity,
  type ToneRole,
} from '../harmony-style';
import type {Declarations} from '../styles';
import {focusRing} from './control';
import {clamp} from './dom';
import {hiddenScrollbarCss, visuallyHiddenDeclarations} from './icons';
import {neutralColor} from './palette';
import {paint, zeroSpecificity} from './style';
import {componentSurfaceDeclarations} from './surface';
import {letTabLeave} from './tab';

/**
 * One mark any pitch surface can draw. Spelling and role are the caller's
 * answers; everything else is arithmetic this module does itself.
 */
export interface PitchMark {
  midi: number;
  /** The caller's spelling, e.g. 'F#4'. The kit never names a pitch. */
  label?: string;
  /**
   * The role abbreviation printed beside the colour, e.g. 'R' or '#11'.
   * Defaults to {@link toneMark} of the role — pass one wherever the caller
   * knows the real figure, because the role alone cannot tell a 9 from a 13.
   */
  mark?: string;
  role?: ToneRole;
  /** 0…1 emphasis: velocity, weight or confidence. Defaults to 1. */
  weight?: number;
  active?: boolean;
  id?: string;
  /**
   * When this mark started sounding, in the caller's own units — the same ruler
   * the surface's `now` is on. Given both, the surface can show how long a
   * pitch has been held; given neither, it is simply on or off, which is a
   * complete and supported way to use every one of these.
   */
  since?: number;
}

export type PitchHost = HTMLElement | ShadowRoot;

const SVG_NS = 'http://www.w3.org/2000/svg';

// ---------------------------------------------------------------------------
// The skin.
//
// Every value below is a CHAIN ending in a literal, never a bare `var()`: a
// surface is allowed to be mounted on a node that carries no tokens at all, and
// a bare custom property there is invalid at computed-value time — which paints
// a notehead invisible, the one failure a colour system may not have.
//
// The numeric geometry is deliberately NOT tokenised. It lives in
// `internal/pitch-geometry` as constants, because reading a number back out of
// a `--wui-*` property means `getComputedStyle`, custom properties do not
// inherit under jsdom, and `parseFloat('')` is `NaN`. Themes move colour here;
// the shapes stay put.
// ---------------------------------------------------------------------------

const INK = harmonyValues.ink;
export const INK_MUTED = harmonyValues.inkMuted;
const FONT = 'var(--wui-harmony-font, inherit)';
export const FONT_MONO = 'var(--wui-harmony-font-mono, ui-monospace, monospace)';
const SIZE_MICRO = 'var(--wui-harmony-size-micro, .6875rem)';
const SIZE_LABEL = 'var(--wui-harmony-size-label, .75rem)';

const EASE = 'var(--wui-harmony-motion-ease, ease-out)';
const MOTION_TONE = 'var(--wui-harmony-motion-tone, 90ms)';
const MOTION_RELEASE = 'var(--wui-harmony-motion-release, 140ms)';
const MOTION_COLUMN = 'var(--wui-harmony-motion-column, 200ms)';

const KEY_WHITE = 'var(--wui-pitch-key-white, var(--wm-note-key, var(--wm-surface, light-dark(#fff, #282828))))';
const KEY_BLACK = 'var(--wui-pitch-key-black, var(--wm-note-key-alt, var(--wm-surface-inverse, light-dark(#222, #111))))';
const KEY_BORDER = `var(--wui-pitch-key-border, var(--wm-note-border, var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))))`;
const KEY_LABEL = 'var(--wui-pitch-key-label, var(--wm-note-label, var(--wm-foreground-muted, var(--wm-foreground, light-dark(#666, #aaa)))))';
/** A black key's face is dark where the page is light, and may be light where it is dark: its name has an ink of its own. */
const KEY_BLACK_LABEL = 'var(--wm-note-label-alt, var(--wui-pitch-key-label, var(--wm-note-label, var(--wm-foreground-on-inverse, light-dark(#fff, #eee)))))';
/** The outline of a focused key lies on its face: in the ink of its mark, else in the ink of the page, and light on a black key. */
const KEY_FOCUS = `var(--wui-pitch-key-ink, var(--wm-foreground, ${neutralColor('foreground')}))`;
const KEY_BLACK_FOCUS = 'var(--wui-pitch-key-ink, light-dark(#fff, #eee))';
const KEY_RADIUS = 'var(--wui-pitch-key-radius, var(--wm-note-radius, var(--wm-control-radius, 0)))';
export const KEY_BLACK_HEIGHT = 'var(--wui-pitch-key-black-height, 62%)';
export const KEY_MIN_WIDTH = 'var(--wui-pitch-key-min-width, var(--wui-pitch-key-width-default, 2.5rem))';
export const FRETBOARD_UNIT = 'var(--wui-pitch-fretboard-unit, var(--wui-pitch-unit-default, 2.2px))';
export const KEYBOARD_HEIGHT = 'var(--wui-harmony-keyboard-height, var(--wm-keyboard-height, 92px))';

// `--wui-harmony-line` is a row hairline at 1.38:1 on the surface, which is
// right for a rule between two rows and invisible as a staff line.
const STAFF_LINE = 'var(--wui-pitch-staff-line, var(--wm-pitch-staff-line, var(--wm-foreground, light-dark(#666, #888))))';
export const STAFF_SPACE = 'var(--wui-harmony-staff-space, var(--wm-staff-space, 9px))';

export const FRET_NECK = `var(--wui-pitch-fret-neck, var(--wm-pitch-fret-neck, var(--wm-surface, ${neutralColor('surfaceMuted')})))`;
// The frets and inlays recede in the line colour, as a drawn control's grid does; the strings and the hand are the ink (DEC-180).
export const FRET_WIRE = `var(--wui-pitch-fret-wire, var(--wm-pitch-fret-wire, var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))))`;
export const FRET_NUT = 'var(--wui-pitch-fret-nut, var(--wm-pitch-fret-nut, var(--wm-foreground, light-dark(#444, #ccc))))';
export const FRET_STRING = 'var(--wui-pitch-fret-string, var(--wm-pitch-fret-string, var(--wm-foreground-muted, var(--wm-foreground, light-dark(#888, #aaa)))))';
export const FRET_INLAY = `var(--wui-pitch-fret-inlay, var(--wm-pitch-fret-inlay, var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))))`;
export const FRETBOARD_HEIGHT =
  'var(--wui-harmony-fretboard-height, var(--wm-fretboard-height, 104px))';

/**
 * The two motion durations this module spends that `harmonyMotion` does not
 * carry yet. Painted onto the root only in a reduced mode, so a shell that
 * declares its own budget keeps it.
 */
export const PITCH_MOTION: Readonly<Record<'full' | 'reduced', Declarations>> = {
  full: {
    '--wui-harmony-motion-release': 'var(--wm-harmony-motion-release, 140ms)',
    '--wui-harmony-motion-column': 'var(--wm-harmony-motion-column, 200ms)',
  },
  reduced: {'--wui-harmony-motion-release': '0s', '--wui-harmony-motion-column': '0s'},
};

/** How long a release takes when the caller does not say. */
export const DEFAULT_RELEASE_MS = 140;

/**
 * What a mark's published age is spent on, by default: it dims as it is held.
 *
 * `since` was computed, written and read by nobody. A hook nothing spends is
 * not a feature, it is a promise, so the surfaces spend it themselves and a
 * theme that disagrees overrides one declaration. It is `fill-opacity` on the
 * two SVG surfaces because `opacity` on those nodes already carries the staff's
 * `data-when` and the fretboard's `data-phase` — one property cannot answer to
 * two facts.
 *
 * So this is how solid a mark paints: its caller's own emphasis, dimmed by how
 * long ago it sounded.
 *
 * `--wui-pitch-weight` is `PitchMark.weight` — a velocity, a confidence, a
 * caller's "this one matters less" — and it defaults to 1, so a caller that
 * says nothing gets exactly the age fade this used to be. All three surfaces
 * spend it through this one expression: the keyboard as `opacity`, the staff's
 * notehead and the fretboard's disc as `fill-opacity`. A field the type declares
 * and nothing reads is a promise the surface does not keep.
 */
export const AGE_FADE = 'calc(var(--wui-pitch-weight, 1) * (1 - var(--wui-harmony-age, 0) * .35))';
/** A held key of a played keyboard (DEC-114): a bar along its front edge, seen on a white and a black key alike. */
const KEY_HELD = 'var(--wm-pitch-key-held, var(--wm-accent, light-dark(#999, #777)))';
export const HELD_SHADOW = `inset 0 -.35rem 0 ${KEY_HELD}`;

/** `0`…`1`, and nothing at all at full weight, so the default writes no property. */
export function markWeight(weight: number | undefined): string | undefined {
  if (!Number.isFinite(weight as number)) return undefined;
  const value = clamp(weight as number, 0, 1);
  return value >= 1 ? undefined : String(Math.round(value * 100) / 100);
}

/**
 * The boxes, as data — so the stylesheet and the inline path are generated from
 * one record and cannot drift. A host that opts out of the sheet gets the same
 * declarations written onto the nodes.
 */
export const pitchDensity: Record<HarmonyDensity, Declarations> = {
  comfortable: {},
  compact: {'--wui-pitch-key-width-default': '2.25rem', '--wui-pitch-unit-default': '2px'},
};

const pitchViewport: Declarations = {
  ...componentSurfaceDeclarations('pitch', {padding: '0', background: 'var(--wm-surface, transparent)'}),
  display: 'block', 'min-width': '0', 'max-width': '100%',
  // Pitch and time run from left to right on every page, and a scroll is counted from the left.
  direction: 'ltr',
  position: 'relative', 'overflow-x': 'auto', 'overscroll-behavior-x': 'contain',
  // Visual design → Scrolling surfaces: scrollable, without a visible bar.
  'scrollbar-width': 'none',
};

export const pitchParts = {
  // What is positioned is painted over the outline of what holds it, so the keys and the ruler lie under the root, in a stacking context of its own.
  keyboardRoot: {
    ...pitchViewport,
    isolation: 'isolate',
    color: INK,
    'font-family': FONT,
  },
  keyboardBoard: {
    position: 'relative',
    'z-index': '-1',
    width: '100%',
    'min-width': 'var(--wui-pitch-keyboard-width, 0px)',
    height: KEYBOARD_HEIGHT,
    '-webkit-user-select': 'none',
    'user-select': 'none',
  },
  keyboardKey: {
    position: 'absolute',
    top: '0',
    'box-sizing': 'border-box',
    display: 'flex',
    'flex-direction': 'column',
    'align-items': 'center',
    'justify-content': 'flex-end',
    gap: '1px',
    'padding-bottom': '.2rem',
    border: `var(--wm-line-width, 1px) solid ${KEY_BORDER}`,
    'border-radius': KEY_RADIUS,
    'background-image': 'var(--wui-pitch-key-wash, none)',
    transition: `background-color ${MOTION_TONE} ${EASE}, opacity ${MOTION_RELEASE} ${EASE}`,
  },
  keyboardWhite: {height: '100%', 'background-color': `var(--wui-pitch-key-face, ${KEY_WHITE})`},
  // The centring offset is the layout: `pianoKeyLayout` returns the BOUNDARY a
  // black key straddles, so without this every black key lands half a key right.
  keyboardBlack: {
    height: KEY_BLACK_HEIGHT,
    'z-index': '2',
    transform: 'translateX(-50%)',
    'background-color': `var(--wui-pitch-key-face, ${KEY_BLACK})`,
  },
  keyboardMark: {
    'max-width': '100%', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
    'font-family': FONT_MONO,
    'font-size': SIZE_MICRO,
    'font-weight': '700',
    'line-height': '1',
    color: `var(--wui-pitch-key-ink, ${KEY_LABEL})`,
    'pointer-events': 'none',
  },
  keyboardLabel: {
    'max-width': '100%', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
    'font-family': FONT_MONO,
    'font-size': SIZE_MICRO,
    'line-height': '1',
    color: `var(--wui-pitch-key-ink, ${KEY_LABEL})`,
    'pointer-events': 'none',
  },
  keyboardBlackName: {color: `var(--wui-pitch-key-ink, ${KEY_BLACK_LABEL})`},
  keyboardRuler: {
    width: '100%', 'min-width': 'var(--wui-pitch-keyboard-width, 0px)',
    position: 'relative',
    'z-index': '-1',
    height: '1.1em',
    'margin-top': '.15rem',
    'font-family': FONT_MONO,
    'font-size': SIZE_MICRO,
    color: INK_MUTED,
  },
  // `line-height: 1` for the same reason the key's own two labels have it: the
  // ruler is `1.1em` tall and a normal line box is taller than that, so without
  // it every octave name hangs a third of its own height below the card.
  keyboardOctave: {
    position: 'absolute',
    top: '0',
    'line-height': '1',
    transform: 'translateX(-50%)',
  },

  staffRoot: {...pitchViewport, color: INK, 'font-family': FONT},
  staffSvg: {display: 'block', width: '100%', overflow: 'hidden'},
  // The engraving's lines, clefs, signature and brace take the staff-line colour (DEC-157).
  staffSystem: {color: STAFF_LINE},
  staffReel: {transition: `transform ${MOTION_COLUMN} ${EASE}`},
  // One column of one staff as VexFlow engraved it; its distance from now dims it, stems and ledgers with the heads.
  staffChords: {transition: `opacity ${MOTION_TONE} ${EASE}`},
  staffNote: {transition: `opacity ${MOTION_TONE} ${EASE}`},
  // The head and the disc below carry the SAME `fill` transition the keyboard
  // spends on its `background-color`. Without them the tone colour snapped on
  // two of the three surfaces, and "all the docks change colour at once" —
  // which is the pop this family exists for — happened on one.
  staffHead: {transition: `fill ${MOTION_TONE} ${EASE}`, 'fill-opacity': AGE_FADE},
  staffAccidental: {transition: `fill ${MOTION_TONE} ${EASE}`},
  // No visible prose on the surface (Visual design → Type): the empty sentence
  // is a polite status for assistive technology, and the empty staff is the
  // visible state.
  staffEmpty: {...visuallyHiddenDeclarations, 'font-size': SIZE_LABEL, color: INK_MUTED},

  fretboardRoot: {...pitchViewport, color: INK, 'font-family': FONT},
  // Width is available space; the minimum geometry and fixed cross-axis size
  // keep text and circular marks readable instead of shrinking the whole SVG.
  fretboardSvg: {display: 'block', width: '100%', overflow: 'hidden'},
  fretboardReel: {transition: `transform ${MOTION_COLUMN} ${EASE}`},
  fretboardDot: {transition: `opacity ${MOTION_TONE} ${EASE}`},
  fretboardDisc: {transition: `fill ${MOTION_TONE} ${EASE}`, 'fill-opacity': AGE_FADE},
  fretboardEmpty: {...visuallyHiddenDeclarations, 'font-size': SIZE_LABEL, color: INK_MUTED},
} satisfies Readonly<Record<string, Declarations>>;

/**
 * How loud a column is, by its distance from the sounding one.
 *
 * A record rather than four rules, because it has to reach BOTH paths: the
 * sheet turns it into attribute selectors, and a host that opted out of the
 * sheet has it written onto the node. `data-when` is information — it is what
 * "the next chord is coming" looks like — so unlike a transition it may not go
 * missing when the stylesheet does.
 */
export const WHEN_OPACITY: Readonly<Record<string, string>> = {
  past: '.35',
  now: '1',
  next: '.55',
  far: '.3',
};

/** The three root classes, in the order their sections appear below. */
const PITCH_ROOTS = ['.wui-pitch-keyboard', '.wui-pitch-staff', '.wui-pitch-fretboard'] as const;

/** The three roots as one selector list, optionally each with a suffix. */
const pitchRoots = (suffix = ''): string =>
  PITCH_ROOTS.map((selector) => `${selector}${suffix}`).join(', ');

const LINE_WIDTH = 'var(--wm-line-width, 1px)';
const KEY = '.wui-pitch-keyboard__key';
const WHITE_KEY = `.wui-pitch-keyboard:not([data-layout="rows"]) ${KEY}--white`;
/** White keys of a keyboard whose pitch runs up the page. */
const WHITE_KEY_UPRIGHT = `.wui-pitch-keyboard[data-upright="true"]:not([data-layout="rows"]) ${KEY}--white`;
/** A keyboard across the page with a frame of its own. */
const FRAMED = '.wui-pitch-keyboard[data-framed="true"]';

const indent = (rule: string): string =>
  rule
    .split('\n')
    .map((row) => `  ${row}`)
    .join('\n');

/**
 * The stylesheet for all three surfaces. Exported so a host that renders into
 * its own light DOM can install it once instead of taking it per mount; a host
 * that passes `stylesheet: false` gets the identical declarations painted onto
 * the nodes, generated from the same records.
 *
 * The state rules are the half a `cssText` string cannot carry: an attribute
 * selector and a media query. Everything a node needs in order to look right on
 * its own is in the records above, and every state rule below that carries
 * INFORMATION rather than motion — `data-when`, `data-ghost` — is also written
 * onto the node when a host opts out of this sheet.
 */
export const pitchStyle = /* @__PURE__ */ zeroSpecificity([
  // The token layer is declared on each ROOT rather than assumed from an
  // ancestor. These surfaces mount into a workbench dock that carries it, and
  // equally into a bare `<div>` that does not — and a surface whose colours
  // depend on who its parent happens to be is not a surface a caller can drop
  // anywhere. `density` and `scheme` are the two the caller can move.
  harmonyRule(pitchRoots(), harmonyTokens),
  harmonyRule(pitchRoots('[data-density="compact"]'), harmonyDensity.compact, pitchDensity.compact),
  harmonyRule(pitchRoots('[data-scheme="system"]'), harmonyScheme.system),
  harmonyRule(pitchRoots('[data-scheme="light"]'), harmonyScheme.light),
  harmonyRule(pitchRoots('[data-scheme="dark"]'), harmonyScheme.dark),

  // A surface wider than its place scrolls with the arrow keys, so the keyboard reaches it.
  harmonyRule(pitchRoots(':focus-visible'), {outline: focusRing(), 'outline-offset': '-2px'}),

  harmonyRule('.wui-pitch-keyboard', pitchParts.keyboardRoot),
  harmonyRule('.wui-pitch-keyboard__board', pitchParts.keyboardBoard),
  harmonyRule('.wui-pitch-keyboard__key', pitchParts.keyboardKey),
  harmonyRule('.wui-pitch-keyboard__key--white', pitchParts.keyboardWhite),
  harmonyRule('.wui-pitch-keyboard__key--black', pitchParts.keyboardBlack),
  // Two white keys share one hairline, and a keyboard with a frame of its own lets the frame draw its
  // edges (DEC-180). A piano roll's key column keeps whole rows.
  harmonyRule(`${WHITE_KEY}:not(:last-child)`, {'border-inline-end-width': '0'}),
  harmonyRule(`${WHITE_KEY_UPRIGHT}`, {'border-inline-end-width': LINE_WIDTH}),
  harmonyRule(`${WHITE_KEY_UPRIGHT}:not(:first-child)`, {'border-bottom-width': '0'}),
  harmonyRule(`${FRAMED} ${KEY}`, {'border-top-width': '0'}),
  harmonyRule(`${FRAMED} ${KEY}--white:first-child`, {'border-inline-start-width': '0'}),
  harmonyRule(`${FRAMED} ${KEY}--white:last-child`, {'border-inline-end-width': '0'}),
  harmonyRule(`${FRAMED} .wui-pitch-keyboard__board:has(+ [hidden]) ${KEY}--white`, {'border-bottom-width': '0'}),
  harmonyRule('.wui-pitch-keyboard__mark', pitchParts.keyboardMark),
  harmonyRule('.wui-pitch-keyboard__label', pitchParts.keyboardLabel),
  harmonyRule('.wui-pitch-keyboard__key--black > .wui-pitch-keyboard__mark, .wui-pitch-keyboard__key--black > .wui-pitch-keyboard__label', pitchParts.keyboardBlackName),
  harmonyRule('.wui-pitch-keyboard__ruler', pitchParts.keyboardRuler),
  harmonyRule('.wui-pitch-keyboard__ruler[hidden]', {display: 'none'}),
  harmonyRule('.wui-pitch-keyboard__octave', pitchParts.keyboardOctave),
  harmonyRule('.wui-pitch-keyboard__key[data-phase="release"]', {opacity: '.72'}),
  harmonyRule('.wui-pitch-keyboard__key[data-ghost="true"]', {'border-style': 'dashed'}),
  harmonyRule('.wui-pitch-keyboard__key[data-active="true"]', {opacity: AGE_FADE}),
  // A raised key lies over the line between two white ones: it fades into its own black, never through itself (DEC-180).
  harmonyRule(`${KEY}--black[data-phase="release"]`, {opacity: '1'}),
  harmonyRule(`${KEY}--black[data-active="true"]`, {
    opacity: '1', 'background-color': `color-mix(in srgb, var(--wui-pitch-key-face, ${KEY_BLACK}) calc(${AGE_FADE} * 100%), ${KEY_BLACK})`,
  }),
  // A played keyboard (DEC-114): keys take the pointer, a held key shows its bar,
  // and focus marks the key Space or Enter would play, inside its edge.
  harmonyRule('.wui-pitch-keyboard[data-playable="true"] .wui-pitch-keyboard__board', {'touch-action': 'none'}),
  harmonyRule('.wui-pitch-keyboard[data-playable="true"] .wui-pitch-keyboard__key', {cursor: 'pointer'}),
  harmonyRule('.wui-pitch-keyboard[data-playable="true"]:focus-visible', {outline: 'none'}),
  harmonyRule('.wui-pitch-keyboard__key[data-held="true"]', {'box-shadow': HELD_SHADOW}),
  harmonyRule('.wui-pitch-keyboard:focus-visible .wui-pitch-keyboard__key[data-focus="true"]', {
    outline: focusRing(KEY_FOCUS), 'outline-offset': '-2px',
  }),
  harmonyRule('.wui-pitch-keyboard:focus-visible .wui-pitch-keyboard__key[data-active="true"][data-focus="true"]', {'outline-offset': '-4px'}),
  harmonyRule('.wui-pitch-keyboard:focus-visible .wui-pitch-keyboard__key--black[data-focus="true"]', {outline: focusRing(KEY_BLACK_FOCUS), 'outline-offset': '-4px'}),

  harmonyRule('.wui-pitch-staff', pitchParts.staffRoot),
  harmonyRule('.wui-pitch-staff__svg', pitchParts.staffSvg),
  harmonyRule('.wui-pitch-staff__system', pitchParts.staffSystem),
  harmonyRule('.wui-pitch-staff__reel', pitchParts.staffReel),
  harmonyRule('.wui-pitch-staff__chords', pitchParts.staffChords),
  harmonyRule('.wui-pitch-staff__note', pitchParts.staffNote),
  harmonyRule('.wui-pitch-staff__head', pitchParts.staffHead),
  harmonyRule('.wui-pitch-staff__accidental', pitchParts.staffAccidental),
  harmonyRule('.wui-pitch-staff__empty', pitchParts.staffEmpty),
  harmonyRule('.wui-pitch-staff__chords[data-when="next"]', {opacity: WHEN_OPACITY.next!}),
  harmonyRule('.wui-pitch-staff__chords[data-when="far"]', {opacity: WHEN_OPACITY.far!}),
  harmonyRule('.wui-pitch-staff__chords[data-when="past"]', {opacity: WHEN_OPACITY.past!}),
  harmonyRule('.wui-pitch-staff__note[data-phase="attack"]', {opacity: '0'}),

  harmonyRule('.wui-pitch-fretboard', pitchParts.fretboardRoot),
  harmonyRule('.wui-pitch-fretboard__svg', pitchParts.fretboardSvg),
  harmonyRule('.wui-pitch-fretboard__reel', pitchParts.fretboardReel),
  harmonyRule('.wui-pitch-fretboard__dot', pitchParts.fretboardDot),
  harmonyRule('.wui-pitch-fretboard__disc', pitchParts.fretboardDisc),
  harmonyRule('.wui-pitch-fretboard__empty', pitchParts.fretboardEmpty),
  harmonyRule('.wui-pitch-fretboard__dot[data-phase="attack"]', {opacity: '0'}),
  // A dot that has finished releasing is REMOVED, so a release that stops at a
  // visible opacity ends in a cut. It fades the whole way, and the grip that
  // just left the neck is gone by the time the node is.
  harmonyRule('.wui-pitch-fretboard__dot[data-phase="release"]', {opacity: '0'}),
  // The viewport records carry `scrollbar-width`; WebKit needs its pseudo-element.
  hiddenScrollbarCss(PITCH_ROOTS.join(', ')).trimEnd(),

  // Forced colours take away every ground an author gives: the black keys and what sounds are drawn with colours of the system.
  [
    '@media (forced-colors: active) {',
    indent(harmonyRule(`${KEY}--black`, {'forced-color-adjust': 'none', 'background-color': 'CanvasText', 'border-color': 'CanvasText'})),
    indent(harmonyRule(`${KEY}--black > .wui-pitch-keyboard__mark, ${KEY}--black > .wui-pitch-keyboard__label`, {color: 'Canvas'})),
    indent(harmonyRule(`${KEY}[data-active="true"], ${KEY}[data-held="true"]`, {
      'forced-color-adjust': 'none', opacity: '1', 'background-color': 'Highlight', 'background-image': 'none', 'border-color': 'CanvasText',
    })),
    indent(harmonyRule(['mark', 'label'].flatMap((part) => ['active', 'held'].map((state) => `${KEY}[data-${state}="true"] > .wui-pitch-keyboard__${part}`)).join(', '), {color: 'HighlightText'})),
    indent(harmonyRule(`.wui-pitch-keyboard:focus-visible ${KEY}--black[data-focus="true"]`, {'outline-color': 'Canvas'})),
    indent(harmonyRule(['active', 'held'].map((state) => `.wui-pitch-keyboard:focus-visible ${KEY}[data-${state}="true"][data-focus="true"]`).join(', '), {'outline-color': 'HighlightText'})),
    '}',
  ].join('\n'),

  // The escape a `cssText` string cannot carry, and the reason it is here as
  // well as in `resolveMotion`: a page whose shell never declared `data-motion`
  // and whose JavaScript never ran still owes a reduced-motion viewer a still
  // surface. `motion: 'continuous'` does not out-rank the viewer's own setting.
  [
    '@media (prefers-reduced-motion: reduce) {',
    ...PITCH_ROOTS.flatMap((selector) => [
      indent(harmonyRule(selector, harmonyMotion.reduced, PITCH_MOTION.reduced)),
      indent(
        harmonyRule(`${selector}, ${selector} *, ${selector} *::before, ${selector} *::after`, {
          transition: 'none',
          animation: 'none',
        }),
      ),
    ]),
    '}',
  ].join('\n'),
].join('\n\n'));

// ---------------------------------------------------------------------------
// Small shared plumbing.
// ---------------------------------------------------------------------------

/**
 * Write a `data-*` value only when it actually changes.
 *
 * Not an optimisation. `data-phase` is the attribute the CSS transitions hang
 * off, and re-writing it with its own value is a mutation the browser and any
 * observer both see. The contract these surfaces owe is "the number of phase
 * writes is the number of phase CHANGES", and this is where it is kept.
 */
export function setAttr(node: Element, name: string, value: string | undefined): void {
  const current = node.getAttribute(name);
  if (value === undefined) {
    if (current !== null) node.removeAttribute(name);
    return;
  }
  if (current !== value) node.setAttribute(name, value);
}

export function setData(node: Element, name: string, value: string | undefined): void {
  setAttr(node, `data-${name}`, value);
}

/**
 * The same guard for one inline declaration — a custom property, which has no
 * `dataset` shortcut, or a plain one where a host opted out of the sheet and
 * an attribute selector therefore reaches nothing.
 */
export function setStyleValue(node: ElementCSSInlineStyle, name: string, value: string | undefined): void {
  const current = node.style.getPropertyValue(name);
  if (value === undefined) {
    if (current) node.style.removeProperty(name);
    return;
  }
  if (current !== value) node.style.setProperty(name, value);
}

export function setLabel(node: Element, label: string): void {
  if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
}

export function setText(node: {textContent: string | null}, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/**
 * Assigning `hidden` writes the attribute even when the value is unchanged, and
 * a keyboard has one label and one mark per key. Thirty-seven redundant
 * attribute writes per repaint is not free at twenty repaints a second.
 */
export function setHidden(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden;
}

export function svg<K extends keyof SVGElementTagNameMap>(
  document: Document,
  name: K,
  attributes: Readonly<Record<string, string | number>> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

/** A number safe to write into an attribute: never `NaN`, never `Infinity`. */
export function coordinate(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}

export function positivePixels(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * A count or an index, rounded, with a fallback for anything that is not a
 * number. Written out rather than left to `Math.max(0, Math.round(x))`, which
 * answers `NaN` for a `NaN` and puts the string 'NaN' straight into an
 * attribute — a value that matches every selector and parses as nothing.
 */
export function whole(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
}

/** How the caller's own units map onto `0…1` of "how long has this been held". */
export const DEFAULT_AGE_SPAN = 4;

export function ageOf(now: unknown, since: unknown, span: number): string | undefined {
  if (typeof now !== 'number' || !Number.isFinite(now)) return undefined;
  if (typeof since !== 'number' || !Number.isFinite(since)) return undefined;
  const width = Number.isFinite(span) && span > 0 ? span : DEFAULT_AGE_SPAN;
  return String(Math.max(0, Math.min(1, (now - since) / width)));
}

/** The label a surface announces when the caller supplies none. */
export function describe(subject: string, names: readonly string[]): string {
  return names.length > 0 ? `${subject}: ${names.join(', ')}` : subject;
}

/**
 * Paint the boxes onto the nodes, but only for a host that opted out of the
 * stylesheet. Both paths read the same records, so the sheet and the inline
 * string cannot describe two different surfaces.
 */
export function dressing(
  stylesheet: boolean | undefined,
): (node: ElementCSSInlineStyle, ...groups: Declarations[]) => void {
  if (stylesheet === false) return (node, ...groups) => paint(node, ...groups);
  return () => {};
}

/**
 * The one-shot promotion from `attack` to `sustain`, and the sweep that clears
 * a finished release.
 *
 * One handle each, per mount, for the whole surface — not one per key. A
 * keyboard is 37 keys and a chord is four of them; 37 timers to express four
 * facts is how a passive read-out ends up costing more than the player.
 */
interface Beat {
  settle(run: () => void): void;
  /**
   * Run the sweep in `delayMs`, or SOONER if something is already pending for
   * later. A sweep that simply refused while a timer was outstanding made a
   * release last up to twice its declared duration — a key lifted just after
   * another one waited for that key's sweep and then for a whole fresh tail.
   */
  sweep(run: () => void, delayMs: number): void;
  cancel(): void;
}

export function createBeat(view: (Window & typeof globalThis) | null): Beat {
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  const clock = (): number => view?.performance?.now?.() ?? Date.now();
  const cancelFrame = (): void => {
    if (frame === undefined) return;
    if (view?.cancelAnimationFrame) view.cancelAnimationFrame(frame);
    else clearTimeout(frame as unknown as ReturnType<typeof setTimeout>);
    frame = undefined;
  };
  return {
    settle(run): void {
      if (frame !== undefined) return;
      const fire = (): void => {
        frame = undefined;
        run();
      };
      frame = view?.requestAnimationFrame
        ? view.requestAnimationFrame(fire)
        : (setTimeout(fire, 0) as unknown as number);
    },
    sweep(run, delayMs): void {
      const wait = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
      const at = clock() + wait;
      if (timer !== undefined) {
        if (at >= due) return;
        clearTimeout(timer);
      }
      due = at;
      timer = setTimeout(() => {
        timer = undefined;
        run();
      }, wait);
    },
    cancel(): void {
      cancelFrame();
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * Scrollable readouts expose one keyboard stop only while content overflows.
 *
 * `schedule()` is the update path: an update writes per-key and per-surface
 * styles, so reading `scrollWidth` or a key's `offsetLeft` straight after would
 * force a synchronous layout on every snapshot. The reads run once, at the next
 * frame, after every write of that frame — and `onResize` (the arrival reveal)
 * runs there too, before the overflow check, so the frame reads geometry once.
 */
export function pitchScroll(root: HTMLElement, content: Element, onResize?: () => void, vertical = false) {
  const view = root.ownerDocument.defaultView;
  let observer: ResizeObserver | undefined;
  let destroyed = false;
  let frame: number | undefined;
  let stopTab: (() => void) | undefined;
  const refresh = (): void => {
    if (destroyed) return;
    const size = vertical ? root.clientHeight : root.clientWidth;
    const extent = vertical ? root.scrollHeight : root.scrollWidth;
    // A played keyboard always takes focus (DEC-114); a read-out only while it scrolls.
    if (root.dataset.playable === 'true' || (size > 0 && extent > size + 1)) setAttr(root, 'tabindex', '0');
    else root.removeAttribute('tabindex');
  };
  const resized = (): void => {onResize?.(); refresh();};
  const flush = (): void => {
    frame = undefined;
    if (!destroyed) resized();
  };
  return {
    refresh,
    schedule(): void {
      if (destroyed || frame !== undefined) return;
      if (view?.requestAnimationFrame) frame = view.requestAnimationFrame(flush);
      else flush();
    },
    start(): void {
      if (destroyed) return;
      stopTab = letTabLeave(root);
      const Observer = view?.ResizeObserver;
      if (Observer) {
        observer = new Observer(resized);
        observer.observe(root);
        observer.observe(content);
      } else view?.addEventListener('resize', resized);
      refresh();
    },
    destroy(): void {
      destroyed = true;
      if (frame !== undefined) view?.cancelAnimationFrame?.(frame);
      frame = undefined;
      observer?.disconnect();
      stopTab?.();
      view?.removeEventListener('resize', resized);
    },
  };
}
