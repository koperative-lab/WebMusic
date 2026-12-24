import type {Declarations} from './styles';
import {neutralColor, neutralPalette} from './internal/palette';

/**
 * What the pitch surfaces and the harmony read-outs share, declared ONCE: the
 * colours of their text, rules and marks, the palettes of the chord degrees and
 * of a progression, the type sizes and the motion.
 *
 * It is data, the way {@link ./styles} already made the transport's skin data.
 * {@link harmonyTokens} is the layer a pitch surface declares on its root,
 * {@link harmonyValues} are the chains a declaration reads, and both a
 * stylesheet and an inline `cssText` string are generated from records:
 * {@link harmonyRule} for the first, {@link harmonyInline} for the second.
 *
 * ## Why `light-dark()` and not a literal-variable layer
 *
 * The kit paints light-DOM hosts inline. An inline declaration cannot carry a
 * `@media (prefers-color-scheme: dark)` block, so the obvious design — a
 * literal layer flipped by a media query — reaches only the hosts that install
 * a stylesheet.
 *
 * `light-dark()` moves the choice into the VALUE, and a value survives both
 * paths verbatim. Which side it takes is decided by the used `color-scheme`,
 * and this module deliberately does NOT declare one: it INHERITS the host
 * page's. A page that has never heard of dark mode keeps the light values it
 * has always had; a page that opted in with `color-scheme: light dark` — or
 * that forces `dark` — takes the read-out with it, in step, instead of against
 * it. {@link harmonyScheme} is the opt-out for a host that wants one surface
 * pinned, painted inline or selected by `data-scheme` in the sheet.
 *
 * Honest limitation: a browser without `light-dark()` support drops the whole
 * declaration, so such a viewer gets the property UNSET — inherited from the
 * page — rather than a wrong colour. Every chain below therefore puts the
 * host's own tokens ahead of the literal, so a themed page never depends on it.
 *
 * ## Why the old names are still in every chain
 *
 * `--webscore-analyze-*` is read by pages this repository does not own. Each
 * colour resolves through the public `--wm-harmony-*` token, then
 * `--wm-analysis-*`, then the old `--webscore-analyze-*` name, and only then
 * reaches a literal. A page written against any of those layers keeps working
 * with no edit, and `test/token-chain.test.ts` holds each chain to its
 * documented predecessor.
 *
 * The module is data only: nothing here reads a browser global.
 */

// ---------------------------------------------------------------------------
// The reads.
//
// A read-out may stand on a node that declares none of the private `--wui-*`
// names, and its colours must hold there too. So every read goes on through the
// public token to the same literal, and never ends at a bare `var()`.
// ---------------------------------------------------------------------------

// Compatibility names stand ahead of shared semantics, and the literals are the
// ones these read-outs always ended in.
const INK = 'var(--wui-harmony-ink, var(--wm-harmony-foreground, var(--wm-analysis-foreground, var(--webscore-analyze-color, var(--wm-foreground, inherit)))))';
const INK_MUTED = 'var(--wui-harmony-ink-muted, var(--wm-harmony-muted, var(--wm-analysis-muted, var(--webscore-analyze-muted, var(--wm-foreground-muted, var(--wm-foreground, light-dark(#777, #aaa)))))))';
const SURFACE = 'var(--wui-harmony-surface, var(--wm-harmony-background, var(--wm-analysis-background, var(--webscore-analyze-bg, var(--wm-surface, transparent)))))';
// Accent text has its own fallback: a transparent surface must not erase it.
const ON_ACCENT = 'var(--wui-harmony-on-accent, var(--cp-accent-foreground, var(--wm-harmony-on-accent, var(--wm-accent-foreground, light-dark(#fff, #111)))))';
const LINE = 'var(--wui-harmony-line, var(--wm-harmony-rule, var(--wm-analysis-rule, var(--webscore-analyze-rule, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333)))))))';
const ACCENT = 'var(--wui-harmony-accent, var(--wm-harmony-accent, var(--wm-analysis-accent, var(--webscore-analyze-accent, var(--wm-accent, light-dark(#111, #eee))))))';
const TRACK = 'var(--wui-harmony-track, var(--wm-harmony-track, var(--wm-analysis-track, var(--webscore-analyze-track, var(--wm-surface-muted, light-dark(#eee, #222))))))';

/** The chains a declaration of these surfaces reads. Every one but the ink ends in a colour, so an SVG paint takes it too. */
export const harmonyValues = {
  ink: INK,
  inkMuted: INK_MUTED,
  surface: SURFACE,
  onAccent: ON_ACCENT,
  line: LINE,
  accent: ACCENT,
  track: TRACK,
} as const;

// ---------------------------------------------------------------------------
// Tone roles — the visual signature, and the one answer to "what colour is the
// root note". Seven mounts read these functions; none of them gets its own
// opinion.
// ---------------------------------------------------------------------------

/** What a sounding pitch is DOING in the chord a caller named. */
export type ToneRole =
  | 'root'
  | 'third'
  | 'fifth'
  | 'seventh'
  | 'extension'
  | 'bass'
  | 'other'
  | 'ghost';

/** A light/dark pair of the same hue: one value, two schemes. */
type Twin = readonly [light: string, dark: string];

/**
 * The palette, written ONCE. Both the `--wui-degree-*` declaration in
 * {@link harmonyTokens} and the value {@link toneFill} returns are generated
 * from this table. That matters because a mount is allowed to paint onto a
 * node that carries no tokens: a bare `var(--wui-degree-root)` would be
 * invalid at computed-value time there and the notehead would come out
 * INVISIBLE, which is the one failure a colour system may not have.
 *
 * The hues are new — nothing in the kit had a degree colour before — so the
 * public `--wm-degree-*` token sits directly behind the literal with no
 * compatibility layer to honour.
 */
const DEGREE: Readonly<Record<ToneRole, Twin>> = {
  root: ['#c2410c', '#fb923c'],
  third: ['#0369a1', '#38bdf8'],
  fifth: ['#15803d', '#4ade80'],
  seventh: ['#6d28d9', '#a78bfa'],
  extension: ['#a16207', '#facc15'],
  bass: ['#9f1239', '#fb7185'],
  other: neutralPalette.muted,
  // A wash, not a fill: "in the key but not sounding". Its contrast is
  // deliberately far below the 3:1 graphic floor — it is a hint behind the
  // data, and the mark beside it is what carries the fact.
  ghost: ['rgba(17, 17, 17, .1)', 'rgba(238, 238, 238, .14)'],
};

// Every fill above is dark in the light scheme and light in the dark one, so a
// single ink flips with all seven.
const DEGREE_INK: Twin = ['#ffffff', '#111'];

/** What a `--wui-*` token DECLARES: the public token, then the twin. */
const declares = (name: string, [light, dark]: Twin): string =>
  `var(--wm-${name}, light-dark(${light}, ${dark}))`;

/** What a part READS: the same chain with the `--wui-*` name in front. */
const reads = (name: string, twin: Twin): string => `var(--wui-${name}, ${declares(name, twin)})`;

const TONE_FILLS: Readonly<Record<ToneRole, string>> = {
  root: reads('degree-root', DEGREE.root),
  third: reads('degree-third', DEGREE.third),
  fifth: reads('degree-fifth', DEGREE.fifth),
  seventh: reads('degree-seventh', DEGREE.seventh),
  extension: reads('degree-extension', DEGREE.extension),
  bass: reads('degree-bass', DEGREE.bass),
  other: reads('degree-other', DEGREE.other),
  ghost: reads('degree-ghost', DEGREE.ghost),
};

const TONE_INK = reads('degree-ink', DEGREE_INK);

/**
 * The role abbreviation printed ALONGSIDE the colour. Colour never carries a
 * fact on its own here: the mark is what keeps a grayscale print, a colour-blind
 * reader and a screenshot legible, so no density setting may drop it.
 *
 * ASCII only, deliberately. `packages/ui/src` may not contain a notation glyph
 * — the kit lays notes out and its caller says what they are called — so an
 * unnamed tone reads '.', never a musical symbol.
 *
 * Two known limits, both waiting for a caller that can act on them: 'other' and
 * 'ghost' share '.', and 'extension' prints '9' for every 9/11/13 and altered
 * tone. The role alone cannot say which — the caller knows the real figure, so
 * an override belongs on the mount that finally prints one.
 */
const TONE_MARKS: Readonly<Record<ToneRole, string>> = {
  root: 'R',
  third: '3',
  fifth: '5',
  seventh: '7',
  extension: '9',
  bass: 'B',
  other: '.',
  ghost: '.',
};

/** The fill a tone in this role is painted with. Unknown roles read as 'other'. */
export function toneFill(role: ToneRole | undefined): string {
  return TONE_FILLS[role ?? 'other'] ?? TONE_FILLS.other;
}

/**
 * The ink to print ON that fill. One token serves every role because the fills
 * are dark in the light scheme and light in the dark one, so the contrast ink
 * flips with them. A ghost tone is a wash rather than a fill, so it takes the
 * surrounding muted ink instead.
 */
export function toneInk(role: ToneRole | undefined): string {
  return role === 'ghost' ? INK_MUTED : TONE_INK;
}

/** The role abbreviation — 'R', '3', '5', '7', '9', 'B' or '.'. ASCII only. */
export function toneMark(role: ToneRole | undefined): string {
  return TONE_MARKS[role ?? 'other'] ?? TONE_MARKS.other;
}

/** How loud a read-out shouts. Domain-neutral: a strip, a row or a dot uses it. */
export type Severity = 'info' | 'warning' | 'error';

const DANGER = 'var(--wui-harmony-danger, var(--wm-harmony-danger, var(--wm-analysis-error, var(--wm-error, var(--wm-danger, light-dark(#c0392b, #f87171))))))';
// Amber at #d98c00 is 2.73:1 on white — under the 3:1 floor for a graphic, and
// this colour IS the graphic: the bead is the only thing that tells a warning
// from an error. Darkened to 4.44:1.
const WARNING = 'var(--wui-harmony-warning, var(--wm-harmony-warning, light-dark(#a86a00, #fbbf24)))';
// 3.54:1 on white — enough for the bead it paints, not enough for text.
const INFO = 'var(--wui-harmony-info, var(--wm-harmony-info, var(--wm-foreground-muted, light-dark(#888, #aaa))))';

/** The fill for one severity, in both schemes. */
export function severityFill(severity: Severity | undefined): string {
  if (severity === 'error') return DANGER;
  return severity === 'warning' ? WARNING : INFO;
}

/**
 * The twelve-slot progression table, indexed by pitch class rather than by a
 * hash of the chord's name: a hash gives the same chord two colours in two
 * read-outs, and a lookup gives it one.
 */
const PROGRESSION: readonly Twin[] = [
  ['#b91c1c', '#f87171'],
  ['#c2410c', '#fb923c'],
  ['#a16207', '#facc15'],
  ['#4d7c0f', '#a3e635'],
  ['#15803d', '#4ade80'],
  ['#0f766e', '#2dd4bf'],
  ['#0369a1', '#38bdf8'],
  ['#1d4ed8', '#60a5fa'],
  ['#4338ca', '#818cf8'],
  ['#6d28d9', '#a78bfa'],
  ['#a21caf', '#e879f9'],
  ['#9f1239', '#fb7185'],
];

/** The progression fill for one pitch class, wrapped to 0…11. */
export function progressionTone(pitchClass: number): string {
  const slot = Number.isFinite(pitchClass) ? ((Math.trunc(pitchClass) % 12) + 12) % 12 : 0;
  return reads(`progression-tone-${slot}`, PROGRESSION[slot] ?? PROGRESSION[0]!);
}

// ---------------------------------------------------------------------------
// Density — a pitch surface's two type sizes and three geometries, and nothing
// else.
//
// Not a fluid scale. A staff and a fretboard have to be pixel-stable or the
// fret markers blur, so geometry gets its own tokens rather than riding a
// font-size multiplier.
// ---------------------------------------------------------------------------

const COMFORTABLE: Declarations = {
  '--wui-harmony-size-label': 'var(--wm-harmony-size-label, .75rem)',
  '--wui-harmony-size-micro': 'var(--wm-harmony-size-micro, .6875rem)',
  '--wui-harmony-keyboard-height':
    'var(--wm-harmony-keyboard-height, var(--wm-keyboard-height, 92px))',
  '--wui-harmony-staff-space': 'var(--wm-harmony-staff-space, var(--wm-staff-space, 9px))',
  '--wui-harmony-fretboard-height':
    'var(--wm-harmony-fretboard-height, var(--wm-fretboard-height, 104px))',
};

const COMPACT: Declarations = {
  '--wui-harmony-size-label': 'var(--wm-harmony-size-label, .6875rem)',
  '--wui-harmony-size-micro': 'var(--wm-harmony-size-micro, .625rem)',
  '--wui-harmony-keyboard-height':
    'var(--wm-harmony-keyboard-height, var(--wm-keyboard-height, 68px))',
  '--wui-harmony-staff-space': 'var(--wm-harmony-staff-space, var(--wm-staff-space, 7px))',
  '--wui-harmony-fretboard-height':
    'var(--wm-harmony-fretboard-height, var(--wm-fretboard-height, 80px))',
};

/**
 * The two densities, as data. A host that installs the sheet switches with
 * `data-density`; a host painting inline paints the record it wants. Note that
 * a `--wm-harmony-*` override wins in BOTH — an explicit host size is a
 * decision, and density is only a default.
 */
export const harmonyDensity = {
  comfortable: COMFORTABLE,
  compact: COMPACT,
} satisfies Readonly<Record<string, Declarations>>;

/** The name of a density this skin knows. */
export type HarmonyDensity = keyof typeof harmonyDensity;

/**
 * The motion budget, as data — because the reduced-motion escape has to reach
 * the inline path too, and no `cssText` string can carry a media query. A mount
 * that reads the user's preference paints the `reduced` record instead; a host
 * that installs the sheet gets the same override from the media block.
 *
 * The durations are the whole budget: a tone highlight has to keep up with a
 * player, so it is barely a transition at all.
 */
export const harmonyMotion = {
  full: {
    '--wui-harmony-motion-tone': 'var(--wm-harmony-motion-tone, 90ms)',
    '--wui-harmony-motion-chip': 'var(--wm-harmony-motion-chip, 120ms)',
  },
  reduced: {
    '--wui-harmony-motion-tone': '0s',
    '--wui-harmony-motion-chip': '0s',
  },
} satisfies Readonly<Record<string, Declarations>>;

/**
 * Light, dark, follow the viewer — or, by default, do not answer at all.
 *
 * `inherit` declares nothing, which is what makes every `light-dark()` below
 * follow the HOST page rather than argue with it: a page that never opted into
 * dark mode keeps the light values it always had, and a page that did takes
 * this card along. Painting `system` is a decision to follow the OS even on a
 * light-only page, which is right for a shell that paints its own ground and
 * wrong for a card that sits on the host's.
 */
export const harmonyScheme = {
  inherit: {},
  system: {'color-scheme': 'light dark'},
  light: {'color-scheme': 'light'},
  dark: {'color-scheme': 'dark'},
} satisfies Readonly<Record<string, Declarations>>;

/** The name of a colour scheme this skin knows. */
export type HarmonyScheme = keyof typeof harmonyScheme;

// ---------------------------------------------------------------------------
// The tokens a pitch surface declares on its root, each read by one of the
// three: the ink, the rule and the accent, the type, the motion, and the degree
// palette generated from the table above. Every light-side literal is the byte
// the old inline string ended at, so light mode does not move.
//
// The read-outs of `harmony.ts` declare none of them. Their constants go on to
// the same public names, so a page's `--wm-*` token reaches both.
// ---------------------------------------------------------------------------

const degreeTokens: Declarations = {
  ...Object.fromEntries(
    Object.entries(DEGREE).map(([role, twin]): [string, string] => [
      `--wui-degree-${role}`,
      declares(`degree-${role}`, twin),
    ]),
  ),
  '--wui-degree-ink': declares('degree-ink', DEGREE_INK),
};

export const harmonyTokens: Declarations = {
  // `inherit`, not a literal pair: the surface defers to the page it sits on,
  // the only ground on which an inherited `color-scheme` can be trusted.
  '--wui-harmony-ink':
    'var(--cp-foreground, var(--wm-harmony-foreground, var(--wm-analysis-foreground, var(--webscore-analyze-color, var(--wm-foreground, inherit)))))',
  '--wui-harmony-ink-muted':
    `var(--cp-muted, var(--wm-harmony-muted, var(--wm-analysis-muted, var(--webscore-analyze-muted, var(--wm-foreground-muted, var(--wm-foreground, ${neutralColor('muted')}))))))`,
  '--wui-harmony-line':
    `var(--cp-rule, var(--wm-harmony-rule, var(--wm-analysis-rule, var(--webscore-analyze-rule, var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))))))`,
  '--wui-harmony-accent':
    `var(--cp-accent, var(--wm-harmony-accent, var(--wm-analysis-accent, var(--webscore-analyze-accent, var(--wm-accent, ${neutralColor('foreground')})))))`,

  // Everything numeric or note-named goes mono with tabular figures so a column
  // of beats does not shimmer as it counts up. The text family ends at
  // `inherit`: a surface that overrode the host's typeface without being asked
  // would be the loudest thing on the page.
  '--wui-harmony-font': 'var(--wm-harmony-font, var(--wm-font-family, inherit))',
  '--wui-harmony-font-mono':
    'var(--wm-harmony-font-mono, var(--wm-font-mono, var(--wui-font-mono, ui-monospace, monospace)))',
  '--wui-harmony-motion-ease': 'var(--wm-harmony-motion-ease, ease-out)',

  ...COMFORTABLE,
  ...harmonyMotion.full,
  ...degreeTokens,
};

/**
 * What a playhead lays over a node of any read-out. Keys are CSS property
 * names, so one record feeds both a rule body and an inline `cssText` string.
 */
export const harmonyParts = {
  /**
   * The highlight a playhead lays over a sounding span. It is CONCATENATED onto
   * the node's idle string, which is why every string this module generates ends
   * with a semicolon: without one the idle string's last declaration and this
   * `background` were both dropped, and only the outline ever showed.
   */
  activeSpan: {background: TRACK, outline: `2px solid ${ACCENT}`, 'outline-offset': '-2px'},
} satisfies Readonly<Record<string, Declarations>>;

// ---------------------------------------------------------------------------
// The two generators. Same records, two destinations.
// ---------------------------------------------------------------------------

const body = (...groups: Declarations[]): string =>
  groups
    .flatMap((group) => Object.entries(group))
    .map(([property, value]) => `  ${property}: ${value};`)
    .join('\n');

/** One CSS rule built from any number of declaration records. */
export const harmonyRule = (selector: string, ...groups: Declarations[]): string =>
  `${selector} {\n${body(...groups)}\n}`;

/**
 * The same declarations as an inline `cssText` string. ALWAYS terminated: a
 * caller may concatenate onto the result, and an unterminated declaration list
 * silently eats both the last declaration and the first appended one.
 */
export const harmonyInline = (...groups: Declarations[]): string =>
  groups
    .flatMap((group) => Object.entries(group))
    .map(([property, value]) => `${property}:${value};`)
    .join('');
