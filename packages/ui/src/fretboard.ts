import {
  harmonyDensity,
  harmonyMotion,
  harmonyScheme,
  harmonyTokens,
  toneFill,
  toneInk,
  toneMark,
  type HarmonyDensity,
  type HarmonyScheme,
  type ToneRole,
} from './harmony-style';
import {addClassNames, markEmptyState, setParts, partTokens} from './internal/dom';
import {resolveMotion, type MotionMode} from './internal/frame';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {
  DEFAULT_FRET_COUNT,
  FRET_UNIT,
  fretDotX,
  fretWireX,
  MAX_FIRST_FRET,
  MAX_FRET_COUNT,
  resolveFretWindow,
  STRING_GAP,
} from './internal/pitch-geometry';
import {
  ageOf,
  coordinate,
  createBeat,
  DEFAULT_AGE_SPAN,
  DEFAULT_RELEASE_MS,
  describe,
  dressing,
  FONT_MONO,
  FRET_INLAY,
  FRET_NECK,
  FRET_NUT,
  FRET_STRING,
  FRET_WIRE,
  FRETBOARD_HEIGHT,
  FRETBOARD_UNIT,
  INK_MUTED,
  markWeight,
  PITCH_MOTION,
  pitchDensity,
  pitchParts,
  pitchScroll,
  pitchStyle,
  positivePixels,
  setAttr,
  setData,
  setHidden,
  setLabel,
  setStyleValue,
  setText,
  svg,
  whole,
  type PitchHost,
} from './internal/pitch-surface';
import {installStyle, paint} from './internal/style';
import {embeddedSurfaceDeclarations} from './internal/surface';

const fretboardPart = partTokens('fretboard');

/**
 * The fretboard: a read-out of the positions a hand takes, whose window slides
 * to follow it. An entry of its own for the reason `./keyboard` is one, and
 * `./pitch` gives it again.
 */
export {pitchStyle} from './internal/pitch-surface';
export type {FrameClock, FrameTick, MotionMode} from './internal/frame';

/**
 * Every place inside a window of the neck that sounds one pitch: the arithmetic
 * a caller needs before it can hand the board a mark. WHICH of them the hand
 * takes is the caller's.
 */
export {fretPositionsFor, type FretPosition} from './internal/pitch-geometry';

/**
 * A note on a fretboard: where it is (`stringIndex`, `fret`) and what (`midi`,
 * `role`, `label`, `mark`, `finger`), whether it is `active`, `since` when,
 * its `weight` and `id`.
 */
export interface FretMark {
  /** 0 is the string drawn at the edge of the board. */
  stringIndex: number;
  /** 0 is the open string. */
  fret: number;
  /**
   * Which pitch this position sounds, if the caller knows.
   *
   * A neck needs only the string and the fret to draw a dot, so this is never
   * read for geometry. It is stamped as `data-midi`, which is the only way a
   * fretboard can be checked against a keyboard and a staff without something
   * re-deriving a guitar's tuning — and "the docks never disagree about a
   * sounding pitch" is the claim this whole module exists to keep.
   */
  midi?: number;
  role?: ToneRole;
  /** The caller's spelling, or a role abbreviation. */
  label?: string;
  mark?: string;
  finger?: string;
  active?: boolean;
  since?: number;
  weight?: number;
  id?: string;
}

/** A barre across a fretboard: its `fret` and the strings it covers, `fromString` to `toString`. */
export interface FretboardBarre {
  fret: number;
  fromString: number;
  toString: number;
}

/**
 * What a `FretboardBinding`'s `snapshot()` gives to draw: `strings`,
 * `firstFret`, `fretCount`, `marks`, `muted`, `stringLabels`, `inlays`,
 * `orientation`, `emptyLabel`, `barre` and `now`.
 */
export interface FretboardState {
  strings?: number;
  /**
   * The lowest fret in view, or `'auto'` to frame the marks.
   *
   * `'auto'` is arithmetic, not judgement: WHICH position a hand should take is
   * the caller's answer, and this only frames the one already chosen. It keeps
   * a window that still holds every mark, so a shape alternating between the
   * two ends of a window does not drag the neck back and forth.
   */
  firstFret?: number | 'auto';
  fretCount?: number;
  marks: readonly FretMark[];
  /** Strings marked as not sounding. A mark on the same string wins. */
  muted?: readonly number[];
  stringLabels?: readonly string[];
  inlays?: readonly number[];
  orientation?: 'horizontal' | 'vertical';
  emptyLabel?: string;
  /** Geometry, not theory: the caller says which strings a bar covers. */
  barre?: readonly FretboardBarre[];
  now?: number;
}

/** The binding `mountFretboard` takes: `snapshot()` and `subscribe()`. */
export interface FretboardBinding {
  snapshot(): FretboardState;
  subscribe?(notify: () => void): () => void;
}

/** Class names of your own for each node a fretboard draws, by part, added beside its own. */
export interface FretboardClassNames {
  root?: string;
  svg?: string;
}

/** Part names of your own for each node a fretboard draws, by part, added to its `part` attribute beside the names its style contract declares. */
export interface FretboardParts {
  root?: string;
  svg?: string;
}

/**
 * Options of `mountFretboard`: `fretWidth`, `stringSpacing`, `stringWidth`,
 * `surface`, `label`, `motion`, `release`, `ageSpan`, `classNames`, `parts`,
 * `onError()`, `density`, `scheme` and `stylesheet`.
 */
export interface FretboardOptions {
  /** Exact adjacent-fret spacing in CSS px; absent/invalid retains responsive spacing. */
  fretWidth?: number;
  /** Exact adjacent-string spacing in CSS px; absent/invalid retains density geometry. */
  stringSpacing?: number;
  /** String stroke width in CSS px, independent of the viewport scale. */
  stringWidth?: number;
  /** Outer surface, or no frame/background when a containing presenter owns it. Defaults to 'default'. */
  surface?: 'default' | 'none';
  label?: string;
  motion?: MotionMode;
  /** Release tail in ms. Defaults to 140, and to 0 in a reduced motion mode. */
  release?: number;
  /** How many of the caller's own units `--wui-harmony-age` spans. Defaults to 4. */
  ageSpan?: number;
  classNames?: FretboardClassNames;
  parts?: FretboardParts;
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

/** What `mountFretboard` returns: `element`, `svg`, `dot()`, `update()` and `destroy()`. */
export interface FretboardHandle {
  element: HTMLElement;
  svg: SVGSVGElement;
  /** The group drawn for one stopped position, or nothing when it is not drawn. */
  dot(stringIndex: number, fret: number): SVGGElement | undefined;
  update(): void;
  destroy(): void;
}

const DEFAULT_STRINGS = 6;
const MAX_STRINGS = 12;
/** Room before the nut for the open and muted markers, in neck units. */
const FRET_LEAD = FRET_UNIT;
const NECK_PAD = 10;

/**
 * Where the string names sit, in neck units: one whole fret out, which is one
 * lane beyond the open and muted markers at `-FRET_LEAD * 0.55`, so the two
 * never collide on a string that is both named and muted — and still inside the
 * frame, whose near edge is `-FRET_LEAD - NECK_PAD / 2`.
 */
const FRET_LABEL_GUTTER = -FRET_LEAD;

/** Dot geometry stays fixed as the responsive neck expands its fret spacing. */
const DOT_RADIUS = 4.4;
const DOT_TEXT_SIZE = 6.2;
/** Stroke on an OPEN string's ring — see the dot loop on why it is a ring. */
const DOT_RING_WIDTH = 1.2;

const mountedFretboards = new WeakMap<PitchHost, FretboardHandle>();

/** Mount a passive fretboard read-out whose window slides to follow the hand. */
export function mountFretboard(
  host: PitchHost,
  binding: FretboardBinding,
  options: FretboardOptions = {},
): FretboardHandle {
  const document = host.ownerDocument;
  const view = document.defaultView;
  const style = installStyle(document, 'pitch', pitchStyle, options.stylesheet);
  const dress = dressing(options.stylesheet);
  const motion = resolveMotion(host, options.motion, view);
  const stepped = motion !== 'continuous';
  const releaseMs = stepped ? 0 : Math.max(0, options.release ?? DEFAULT_RELEASE_MS);
  const ageSpan = options.ageSpan ?? DEFAULT_AGE_SPAN;
  const fretWidth = positivePixels(options.fretWidth);
  const stringSpacing = positivePixels(options.stringSpacing);
  const stringWidth = positivePixels(options.stringWidth);
  const explicitGeometry = fretWidth !== undefined || stringSpacing !== undefined;
  const geometryUnit = options.density === 'compact' ? 2 : 2.2;
  const stringGap = stringSpacing === undefined ? STRING_GAP : stringSpacing / geometryUnit;
  // Requested string spacing moves centres, never shrinks circular marks or
  // their rings. Edge clearance therefore has an independent lower bound.
  const acrossPadding = Math.max(stringGap * 1.1, DOT_RADIUS + DOT_RING_WIDTH / 2,
    stringWidth === undefined ? 0 : stringWidth / (2 * geometryUnit));

  const root = document.createElement('div');
  root.className = 'wui-pitch-fretboard';
  root.setAttribute('role', 'img');
  // See `mountKeyboard`: a `role="img"` whose first snapshot throws must still
  // have a name.
  setLabel(root, options.label ?? 'Fretboard');
  root.dataset.motion = motion;
  addClassNames(root, options.classNames?.root);
  setParts(root, fretboardPart('root'), options.parts?.root);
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
    pitchParts.fretboardRoot,
  );
  if (options.surface === 'none') paint(root, embeddedSurfaceDeclarations);
  if (stepped) paint(root, harmonyMotion.reduced, PITCH_MOTION.reduced);

  const surface = svg(document, 'svg', {'aria-hidden': 'true', focusable: 'false'});
  surface.setAttribute('class', 'wui-pitch-fretboard__svg');
  surface.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  addClassNames(surface, options.classNames?.svg);
  setParts(surface, fretboardPart('svg'), options.parts?.svg);
  dress(surface, pitchParts.fretboardSvg);

  const reel = svg(document, 'g');
  reel.setAttribute('class', 'wui-pitch-fretboard__reel'); reel.setAttribute('part', 'fretboard-reel');
  dress(reel, pitchParts.fretboardReel);
  // An open string is a fact about a STRING, not about a place on the neck, so
  // its marker lives outside the sliding reel beside the mute markers. Riding
  // the reel, it ended up behind a nut that a third-position window should not
  // have been drawing in the first place, and off the board entirely as soon as
  // the frame had no slack to leak into.
  const open = svg(document, 'g');
  open.setAttribute('class', 'wui-pitch-fretboard__open'); open.setAttribute('part', 'fretboard-open');
  const gutter = svg(document, 'g');
  gutter.setAttribute('class', 'wui-pitch-fretboard__gutter'); gutter.setAttribute('part', 'fretboard-gutter');
  surface.append(reel, open, gutter);
  root.append(surface);
  const scroll = pitchScroll(root, surface);

  const empty = document.createElement('p');
  empty.className = 'wui-pitch-fretboard__empty'; empty.setAttribute('part', 'fretboard-empty');
  empty.hidden = true;
  markEmptyState(empty);
  dress(empty, pitchParts.fretboardEmpty);
  root.append(empty);

  const neck = svg(document, 'g');
  neck.setAttribute('class', 'wui-pitch-fretboard__neck'); neck.setAttribute('part', 'fretboard-neck');
  const bars = svg(document, 'g');
  bars.setAttribute('class', 'wui-pitch-fretboard__bars'); bars.setAttribute('part', 'fretboard-bars');
  const dots = svg(document, 'g');
  dots.setAttribute('class', 'wui-pitch-fretboard__dots'); dots.setAttribute('part', 'fretboard-dots');
  reel.append(neck, bars, dots);

  const placed = new Map<string, SVGGElement>();
  const releasing = new Map<string, number>();
  let held = new Set<string>();
  let neckSignature = '';
  let barsSignature = '';
  let gutterSignature = '';
  let window_ = 0;
  let neckScale = 1;
  let viewportUnits = 0;
  let frameAcrossSpan = 0;
  let verticalFrame = false;
  let resizeObserver: ResizeObserver | undefined;
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;

  const report = createErrorSink(options.onError);
  const beat = createBeat(view);
  const now = (): number => view?.performance?.now?.() ?? Date.now();

  /** Neck space to view space. The ONLY thing orientation changes. */
  const map = (along: number, across: number, vertical: boolean): [number, number] =>
    vertical ? [across, along * (explicitGeometry ? neckScale : 1)] : [along * neckScale, across];
  const fixedMap = (along: number, across: number, vertical: boolean): [number, number] =>
    vertical ? [across, along] : [along, across];

  const line = (
    className: string,
    from: [number, number],
    to: [number, number],
    stroke: string,
    width: number,
  ): SVGLineElement => {
    const node = svg(document, 'line', {
      x1: coordinate(from[0]),
      y1: coordinate(from[1]),
      x2: coordinate(to[0]),
      y2: coordinate(to[1]),
      part: className.replace('wui-pitch-fretboard__', 'fretboard-'),
      stroke,
      'stroke-width': width,
      'stroke-linecap': 'round',
    });
    node.setAttribute('class', className);
    return node;
  };

  const drawNeck = (
    strings: number,
    firstWire: number,
    lastFret: number,
    inlays: readonly number[],
    vertical: boolean,
  ): void => {
    const signature = `${strings}:${firstWire}:${lastFret}:${vertical}:${neckScale}:${inlays.join(',')}`;
    if (signature === neckSignature) return;
    neckSignature = signature;
    const across = (strings - 1) * stringGap;
    const alongStart = fretWireX(firstWire);
    const alongEnd = fretWireX(lastFret);
    const children: SVGElement[] = [];

    const [rx, ry] = fixedMap(alongStart * neckScale - FRET_LEAD, -stringGap * 0.4, vertical);
    const [rw, rh] = fixedMap((alongEnd - alongStart) * neckScale + FRET_LEAD, across + stringGap * 0.8, vertical);
    const surfaceRect = svg(document, 'rect', {
      x: coordinate(rx),
      y: coordinate(ry),
      width: coordinate(rw),
      height: coordinate(rh),
      fill: FRET_NECK,
    });
    surfaceRect.setAttribute('class', 'wui-pitch-fretboard__wood'); surfaceRect.setAttribute('part', 'fretboard-wood');
    children.push(surfaceRect);

    // Only the window is built. Building the whole neck from the nut and then
    // sliding it left leaves the nut and the frets behind it alive outside the
    // frame, where a letterboxed viewport paints them: a third-position box
    // that shows a nut is not a guitar.
    for (let fret = firstWire; fret <= lastFret; fret += 1) {
      const along = fretWireX(fret);
      const wire = line(
        fret === 0 ? 'wui-pitch-fretboard__nut' : 'wui-pitch-fretboard__wire',
        map(along, 0, vertical),
        map(along, across, vertical),
        fret === 0 ? FRET_NUT : FRET_WIRE,
        fret === 0 ? 1.6 : 0.5,
      );
      wire.setAttribute('data-fret', String(fret));
      children.push(wire);
    }
    for (let index = 0; index < strings; index += 1) {
      const at = index * stringGap;
      const string = line(
        'wui-pitch-fretboard__string',
        fixedMap(alongStart * neckScale - FRET_LEAD, at, vertical),
        map(alongEnd, at, vertical),
        FRET_STRING,
        stringWidth ?? 0.5,
      );
      if (stringWidth !== undefined) string.setAttribute('vector-effect', 'non-scaling-stroke');
      string.setAttribute('data-string', String(index));
      children.push(string);
    }
    for (const fret of inlays) {
      if (!Number.isFinite(fret) || fret <= firstWire || fret > lastFret) continue;
      const [cx, cy] = map(fretDotX(fret), across / 2, vertical);
      const inlay = svg(document, 'circle', {
        cx: coordinate(cx),
        cy: coordinate(cy),
        r: 1.8,
        fill: FRET_INLAY,
      });
      inlay.setAttribute('class', 'wui-pitch-fretboard__inlay'); inlay.setAttribute('part', 'fretboard-inlay');
      inlay.setAttribute('data-fret', String(Math.round(fret)));
      children.push(inlay);
    }
    neck.replaceChildren(...children);
  };

  const buildDot = (): SVGGElement => {
    const node = svg(document, 'g');
    node.setAttribute('class', 'wui-pitch-fretboard__dot'); node.setAttribute('part', 'fretboard-dot');
    dress(node, pitchParts.fretboardDot);
    const disc = svg(document, 'circle', {r: DOT_RADIUS});
    disc.setAttribute('class', 'wui-pitch-fretboard__disc'); disc.setAttribute('part', 'fretboard-disc');
    dress(disc, pitchParts.fretboardDisc);
    const text = svg(document, 'text', {
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'font-size': DOT_TEXT_SIZE,
    });
    text.setAttribute('class', 'wui-pitch-fretboard__mark'); text.setAttribute('part', 'fretboard-mark');
    node.append(disc, text);
    return node;
  };

  /** Arm the sweep for the EARLIEST outstanding release. See the keyboard's. */
  const armSweep = (): void => {
    if (releaseMs <= 0 || releasing.size === 0) return;
    let earliest = Number.POSITIVE_INFINITY;
    for (const at of releasing.values()) earliest = Math.min(earliest, at);
    beat.sweep(sweep, earliest + releaseMs - now());
  };

  const sweep = (): void => {
    if (destroyed) return;
    const cutoff = now() - releaseMs;
    for (const [key, at] of [...releasing]) {
      if (at > cutoff) continue;
      releasing.delete(key);
      const node = placed.get(key);
      if (node) {
        placed.delete(key);
        node.remove();
      }
    }
    armSweep();
  };

  const promote = (): void => {
    if (destroyed) return;
    for (const node of placed.values()) {
      if (node.getAttribute('data-phase') === 'attack') setData(node, 'phase', 'sustain');
    }
  };

  const update = (): void => {
    if (destroyed) return;
    try {
      const state = binding.snapshot();
      const vertical = state.orientation === 'vertical';
      const strings = Math.max(1, Math.min(MAX_STRINGS, whole(state.strings, DEFAULT_STRINGS)));
      const fretCount = Math.max(
        1,
        Math.min(MAX_FRET_COUNT, whole(state.fretCount, DEFAULT_FRET_COUNT)),
      );
      const marks = (state.marks ?? []).filter(
        (mark) =>
          mark &&
          Number.isFinite(mark.stringIndex) &&
          Number.isFinite(mark.fret) &&
          mark.stringIndex >= 0 &&
          mark.stringIndex < strings,
      );
      const sounding = marks.filter((mark) => mark.active !== false);

      window_ =
        state.firstFret === 'auto'
          ? resolveFretWindow({
              frets: sounding.map((mark) => Math.round(mark.fret)),
              fretCount,
              previous: window_,
            })
          : Math.max(0, Math.min(MAX_FIRST_FRET, whole(state.firstFret, 0)));

      // The window's own wires: one below its lowest fret, so that fret has a
      // space to sit in, and its highest fret closes it. At the nut there is no
      // wire below, and the lead before it holds the open and mute markers.
      const firstWire = Math.max(0, window_ - 1);
      const lastFret = window_ + fretCount;
      frameAcrossSpan = (strings - 1) * stringGap + acrossPadding * 2;
      verticalFrame = vertical;
      const fretSpan = fretWireX(lastFret) - fretWireX(firstWire);
      const labelWidth = Math.max(0, ...(state.stringLabels ?? []).slice(0, strings).map((name) => name.length * 3));
      const gutterExtra = vertical ? 0 : Math.max(0, labelWidth + 1 - NECK_PAD / 2);
      neckScale = fretWidth !== undefined ? fretWidth / (FRET_UNIT * geometryUnit)
        : vertical ? 1 : Math.max(1, (viewportUnits - FRET_LEAD - NECK_PAD - gutterExtra) / fretSpan);
      drawNeck(strings, firstWire, lastFret, state.inlays ?? [], vertical);

      // A mark the window cannot hold is not drawn small, it is drawn OFF the
      // neck: at `firstFret: 5, fretCount: 5` a mark at fret 99 emits
      // `cx="1576"` inside a 122-unit viewBox. The clip hides it, but it is
      // still a node in the DOM and it still counted itself into the accessible
      // sentence — a chord read-out naming a note nobody can see. An OPEN string
      // is exempt: it is drawn in the lead before the nut, which no window moves.
      const drawn = sounding.filter((mark) => {
        const fret = Math.round(mark.fret);
        return fret <= 0 || (fret >= window_ && fret <= lastFret);
      });

      const across = (strings - 1) * stringGap;
      const at = now();
      const next = new Set<string>();
      let structural = false;
      let attacked = false;
      const necked: SVGElement[] = [];
      const opened: SVGElement[] = [];
      const stow = (node: SVGGElement, fret: number): void => {
        (fret <= 0 ? opened : necked).push(node);
      };

      // A bar is geometry the caller hands over whole, so it is rebuilt on its
      // own signature rather than diffed: there is no phase to preserve on it.
      const barreSignature = JSON.stringify([
        vertical,
        strings,
        neckScale,
        (state.barre ?? []).map((bar) => [bar?.fret, bar?.fromString, bar?.toString]),
      ]);
      if (barreSignature !== barsSignature) {
        barsSignature = barreSignature;
        const items: SVGElement[] = [];
        for (const bar of state.barre ?? []) {
          if (!bar || !Number.isFinite(bar.fret)) continue;
          const from = Math.max(0, Math.min(strings - 1, whole(bar.fromString, 0)));
          const to = Math.max(0, Math.min(strings - 1, whole(bar.toString, 0)));
          const lo = Math.min(from, to);
          const hi = Math.max(from, to);
          const [x1, y1] = map(fretDotX(bar.fret), lo * stringGap, vertical);
          const [x2, y2] = map(fretDotX(bar.fret), hi * stringGap, vertical);
          const node = line('wui-pitch-fretboard__barre', [x1, y1], [x2, y2], toneFill('other'), 6);
          node.setAttribute('data-fret', String(whole(bar.fret, 0)));
          node.setAttribute('data-from-string', String(lo));
          node.setAttribute('data-to-string', String(hi));
          items.push(node);
        }
        bars.replaceChildren(...items);
      }

      for (const mark of drawn) {
        const stringIndex = Math.round(mark.stringIndex);
        const fret = Math.round(mark.fret);
        const key = `${stringIndex}:${fret}`;
        if (next.has(key)) continue;
        next.add(key);
        releasing.delete(key);
        let node = placed.get(key);
        if (!node) {
          node = buildDot();
          placed.set(key, node);
          structural = true;
          setData(node, 'phase', 'attack');
          attacked = true;
        } else if (!held.has(key)) {
          setData(node, 'phase', 'attack');
          attacked = true;
        }
        const [cx, cy] = (fret <= 0 ? fixedMap : map)(fretDotX(fret), stringIndex * stringGap, vertical);
        const disc = node.firstElementChild as SVGCircleElement | null;
        const text = node.lastElementChild as SVGTextElement | null;
        // Guarded, like every other write in this module: six unconditional
        // attribute writes per dot per repaint is the whole idle cost of a
        // board that did not change.
        // An OPEN string is a RING and a stopped one a filled disc. That is the
        // distinction every chord chart in print makes, and drawing both as
        // filled discs loses the one fact a player reads first: which strings
        // the left hand is not on. The ring carries the role colour on its
        // stroke, so the greyscale channel survives either way.
        const open = fret <= 0;
        if (disc) {
          setAttr(disc, 'cx', coordinate(cx));
          setAttr(disc, 'cy', coordinate(cy));
          setAttr(disc, 'fill', open ? 'none' : toneFill(mark.role));
          setAttr(disc, 'stroke', open ? toneFill(mark.role) : undefined);
          setAttr(disc, 'stroke-width', open ? String(DOT_RING_WIDTH) : undefined);
        }
        if (text) {
          setAttr(text, 'x', coordinate(cx));
          setAttr(text, 'y', coordinate(cy));
          // Inside a filled disc the mark reads against the fill; inside a ring
          // there is no fill to read against, so it takes the role's own colour.
          setAttr(text, 'fill', open ? toneFill(mark.role) : toneInk(mark.role));
          const printed = mark.mark ?? (mark.role ? toneMark(mark.role) : '');
          setText(text, mark.finger ?? printed);
        }
        setData(node, 'string', String(stringIndex));
        setData(node, 'fret', String(fret));
        setData(
          node,
          'midi',
          Number.isFinite(mark.midi) ? String(Math.round(mark.midi as number)) : undefined,
        );
        setData(node, 'role', mark.role ?? 'other');
        setData(node, 'active', 'true');
        setStyleValue(node, '--wui-harmony-age', ageOf(state.now, mark.since, ageSpan));
        setStyleValue(node, '--wui-pitch-weight', markWeight(mark.weight));
        stow(node, fret);
      }

      for (const [key, node] of [...placed]) {
        if (next.has(key)) continue;
        if (releaseMs > 0) {
          if (!releasing.has(key)) {
            releasing.set(key, at);
            setData(node, 'active', 'false');
            setData(node, 'phase', 'release');
          }
          stow(node, Number(key.slice(key.indexOf(':') + 1)));
          continue;
        }
        placed.delete(key);
        node.remove();
        structural = true;
      }
      if (structural || necked.length !== dots.childElementCount) {
        dots.replaceChildren(...necked);
      }
      if (structural || opened.length !== open.childElementCount) {
        open.replaceChildren(...opened);
      }
      held = next;

      // A muted string is a fact about a string, so it lives in the fixed
      // gutter rather than in the sliding neck: a window at the fifth fret must
      // not take the mute markers with it.
      const stringsWithMarks = new Set(drawn.map((mark) => Math.round(mark.stringIndex)));
      const muted = (state.muted ?? [])
        .map((index) => whole(index, -1))
        .filter(
          (index) =>
            Number.isFinite(index) &&
            index >= 0 &&
            index < strings &&
            !stringsWithMarks.has(index),
        );
      // The tuning is part of the gutter's signature: change `stringLabels` and
      // the names beside the strings have to be redrawn with the crosses.
      const stringLabels = state.stringLabels ?? [];
      const nextGutter =
        `${strings}:${vertical}:${window_}:${muted.join(',')}` +
        `:${stringLabels.slice(0, strings).join(',')}`;
      if (nextGutter !== gutterSignature) {
        gutterSignature = nextGutter;
        const items: SVGElement[] = [];
        for (const index of muted) {
          const [x, y] = fixedMap(-FRET_LEAD * 0.55, index * stringGap, vertical);
          // A drawn cross the size of an open string's ring, so X and O read as a pair before the nut.
          const arm = DOT_RADIUS * 0.62;
          const glyph = svg(document, 'path', {
            d: `M${coordinate(x - arm)} ${coordinate(y - arm)}L${coordinate(x + arm)} ${coordinate(y + arm)}`
              + `M${coordinate(x + arm)} ${coordinate(y - arm)}L${coordinate(x - arm)} ${coordinate(y + arm)}`,
            fill: 'none',
            // The root's colour is the ink token; an SVG attribute takes currentColor, not var().
            stroke: 'currentColor',
            'stroke-width': DOT_RING_WIDTH,
            'stroke-linecap': 'square',
          });
          glyph.setAttribute('class', 'wui-pitch-fretboard__muted'); glyph.setAttribute('part', 'fretboard-muted');
          glyph.setAttribute('data-string', String(index));
          items.push(glyph);
        }
        // The tuning, printed at the edge of the board. A caller that hands over
        // `stringLabels` gets them DRAWN and not merely spoken: the names went
        // into the accessible sentence and nowhere else, so a sighted reader had
        // no way to tell a drop-D diagram from a standard one. They ride in the
        // fixed gutter, never in the sliding reel, so they stay put as the
        // window moves up the neck.
        for (let index = 0; index < strings; index += 1) {
          const name = stringLabels[index];
          if (typeof name !== 'string' || name === '') continue;
          const [lx, ly] = fixedMap(FRET_LABEL_GUTTER, index * stringGap, vertical);
          const glyph = svg(document, 'text', {
            x: coordinate(lx),
            y: coordinate(ly),
            'font-family': FONT_MONO,
            'text-anchor': vertical ? 'middle' : 'end',
            'dominant-baseline': 'central',
            'font-size': 5,
            fill: INK_MUTED,
          });
          glyph.setAttribute('class', 'wui-pitch-fretboard__label'); glyph.setAttribute('part', 'fretboard-label');
          glyph.setAttribute('data-string', String(index));
          glyph.textContent = name;
          items.push(glyph);
        }
        const [nx, ny] = fixedMap(-FRET_LEAD * 0.55, -stringGap * 0.75, vertical);
        const number = svg(document, 'text', {
          x: coordinate(nx),
          y: coordinate(ny),
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          'font-size': 5,
          fill: INK_MUTED,
        });
        number.setAttribute('class', 'wui-pitch-fretboard__fret-number'); number.setAttribute('part', 'fretboard-fret-number');
        // `5fr`, the way a chord book writes it, and not a bare `5` that reads
        // as a fingering or a string number beside two of each.
        number.textContent = window_ > 0 ? `${window_}fr` : '';
        items.push(number);
        gutter.replaceChildren(...items);
      }

      // The frame follows what the neck actually SPANS after the slide, so the
      // board fills its box at every window. A frame sized for the widest case
      // left a fret and a half of bare ground beside a nut-position board and
      // none beside any other, which reads as the neck growing when the window
      // leaves the nut.
      const alongMin = -FRET_LEAD - NECK_PAD / 2 - gutterExtra;
      const baseAlongSpan = FRET_LEAD + fretSpan + NECK_PAD + gutterExtra;
      const alongSpan = FRET_LEAD + fretSpan * neckScale + NECK_PAD + gutterExtra;
      // Wide enough for the gutter's own text: the fret number sits three
      // quarters of a string gap clear of the first string, and at `0.9` its
      // glyph box crossed the edge of the frame by a whole unit.
      const acrossMin = -acrossPadding;
      const acrossSpan = across + acrossPadding * 2;
      const [vx, vy] = fixedMap(alongMin, acrossMin, vertical);
      const [vw, vh] = fixedMap(alongSpan, acrossSpan, vertical);
      setAttr(
        surface,
        'viewBox',
        `${coordinate(vx)} ${coordinate(vy)} ${coordinate(vw)} ${coordinate(vh)}`,
      );
      // A minimum CSS length per geometry unit preserves glyphs in narrow
      // containers. Extra horizontal room expands fret spacing, never circles.
      const acrossSize = `max(${FRETBOARD_HEIGHT}, calc(${FRETBOARD_UNIT} * ${coordinate(acrossSpan)}))`;
      if (explicitGeometry) {
        const pixelWidth = vw * geometryUnit;
        const pixelHeight = vh * geometryUnit;
        const fixedWidth = vertical || fretWidth !== undefined;
        setStyleValue(surface, 'width', fixedWidth ? `${coordinate(pixelWidth)}px` : '100%');
        setStyleValue(surface, 'min-width', fixedWidth ? `${coordinate(pixelWidth)}px` : `${coordinate(baseAlongSpan * geometryUnit)}px`);
        setStyleValue(surface, 'height', `${coordinate(pixelHeight)}px`);
        setAttr(surface, 'width', coordinate(pixelWidth));
        setAttr(surface, 'height', coordinate(pixelHeight));
      } else {
        setStyleValue(surface, 'width', vertical ? acrossSize : '100%');
        setStyleValue(surface, 'min-width', vertical ? acrossSize
          : `max(calc(${FRETBOARD_HEIGHT} * ${coordinate(baseAlongSpan / acrossSpan)}), calc(${FRETBOARD_UNIT} * ${coordinate(baseAlongSpan)}))`);
        setStyleValue(surface, 'height', vertical
          ? `calc(${acrossSize} * ${coordinate(alongSpan / acrossSpan)})` : acrossSize);
      }
      scroll.schedule();

      const slide = -fretWireX(firstWire);
      const [tx, ty] = map(slide, 0, vertical);
      setAttr(reel, 'transform', `translate(${coordinate(tx)} ${coordinate(ty)})`);

      const message = state.emptyLabel ?? '';
      const showEmpty = drawn.length === 0 && message !== '';
      setText(empty, showEmpty ? message : '');
      setHidden(empty, !showEmpty);

      if (attacked) beat.settle(promote);
      armSweep();
      setLabel(
        root,
        options.label ??
          describe(
            'Fretboard',
            drawn
              .map((mark) => mark.label ?? state.stringLabels?.[Math.round(mark.stringIndex)])
              .filter((label): label is string => Boolean(label)),
          ),
      );
    } catch (error) {
      report(error);
    }
  };

  const handle: FretboardHandle = {
    element: root,
    svg: surface,
    dot(stringIndex: number, fret: number): SVGGElement | undefined {
      return placed.get(`${Math.round(stringIndex)}:${Math.round(fret)}`);
    },
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      beat.cancel();
      scroll.destroy();
      resizeObserver?.disconnect();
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

  const claim = claimHost(mountedFretboards, host, handle);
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
  const Observer = view?.ResizeObserver;
  if (Observer) {
    resizeObserver = new Observer((entries) => {
      if (destroyed || verticalFrame || fretWidth !== undefined) return;
      const bounds = entries[entries.length - 1]?.contentRect;
      if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
      const units = bounds.width / bounds.height * frameAcrossSpan;
      if (!Number.isFinite(units) || Math.abs(units - viewportUnits) < 0.01) return;
      viewportUnits = units;
      update();
    });
    resizeObserver.observe(surface);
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
