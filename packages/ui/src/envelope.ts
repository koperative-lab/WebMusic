import {installStyle, shareStyle, zeroSpecificity} from './internal/style';
import {claimHost, createUpdateLoop} from "./internal/lifecycle";
import {addClassNames, clamp01, finite, setParts, partTokens} from './internal/dom';
import {componentSurfaceCss} from './internal/surface';
import {focusRing, surfaceHeight} from './internal/control';
import {neutralColor} from './internal/palette';
import {bendAt} from './internal/bend';
import {
  createDragFrame,
  keepSvgCirclesRound,
  type RoundSvgCirclesHandle,
} from './internal/svg';
const envelopePart = partTokens('envelope');
// ============================================================================
// Domain-neutral ADSR envelope presenter.
//
// It owns accessible markup, pointer/keyboard interaction and listener
// cleanup. The structural binding owns state, commands and every domain
// resource behind those commands.
// ============================================================================

/** An envelope's four stages: `attack`, `decay` and `release` in seconds, `sustain` as a level from 0 to 1, and how the timed stages bend. */
export interface EnvelopeState {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  /**
   * How each timed stage bends (DEC-178). A binding that plays bent stages
   * gives it, and the envelope then draws a diamond in the middle of each to
   * bend it; without it the stages are straight and have no diamonds.
   */
  curve?: EnvelopeCurve;
}

/** How the attack, decay and release bend, each from −1 to 1: 0 is straight, above 0 the stage starts slowly and ends quickly, below 0 it starts quickly and ends slowly. */
export interface EnvelopeCurve {
  attack: number;
  decay: number;
  release: number;
}

/** How long an envelope's timed stages may be, in seconds: `attackMax`, `decayMax` and `releaseMax`. */
export interface EnvelopeRanges {
  attackMax: number;
  decayMax: number;
  releaseMax: number;
}

/** What an `EnvelopeBinding`'s `snapshot()` gives to draw: the `envelope`, its `ranges` and whether it is `disabled`. */
export interface EnvelopeSnapshot {
  envelope: EnvelopeState;
  ranges: EnvelopeRanges;
  disabled?: boolean;
}

/** Structural presenter port; it owns no DOM or audio resource. */
export interface EnvelopeBinding {
  snapshot(): EnvelopeSnapshot;
  setEnvelope(envelope: EnvelopeState): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
  /**
   * Where a time stage's value sits along its segment, `0…1`, and the value
   * at a place on it (DEC-104). A binding gives both when its times are not
   * drawn evenly from nothing to the stage's longest, as a logarithmic
   * parameter's are; without them a value sits at its share of the longest.
   */
  place?(stage: EnvelopeTimeStage, value: number): number;
  valueAt?(stage: EnvelopeTimeStage, place: number): number;
  /** A stage's value in words, for assistive technology. Without it, or where it returns nothing, a time is seconds to two places and sustain a percentage. */
  format?(stage: 'attack' | 'decay' | 'sustain' | 'release', value: number): string | undefined;
}

/** The stages of an envelope that are a time. */
export type EnvelopeTimeStage = 'attack' | 'decay' | 'release';

/** Class names of your own for each node an envelope draws, by part, added beside its own. */
export interface EnvelopeClassNames {
  root?: string;
  svg?: string;
  grid?: string;
  divider?: string;
  area?: string;
  curve?: string;
  handle?: string;
  bend?: string;
  inputs?: string;
  input?: string;
}

/** Part names of your own for each node an envelope draws, by part, added to its `part` attribute beside the names its style contract declares. */
export interface EnvelopeParts {
  root?: string;
  svg?: string;
  grid?: string;
  divider?: string;
  area?: string;
  curve?: string;
  handle?: string;
  bend?: string;
  inputs?: string;
  input?: string;
}

/** Options of `mountEnvelope`: `label`, `classNames`, `parts`, `onError()`, `stylesheet` and `fill`. */
export interface EnvelopeOptions {
  label?: string;
  classNames?: EnvelopeClassNames;
  parts?: EnvelopeParts;
  onError?: (error: unknown) => void;
  /**
   * Install the exported stylesheet into the host. Defaults to true. With
   * `'shared'` (DEC-094) it is installed once in the document's head or the
   * shadow root the host is in and serves every envelope mounted there.
   */
  stylesheet?: boolean | 'shared';
  /**
   * Fill the host instead of keeping the editor's own height (DEC-104): the
   * curve takes the whole box, so the host must have a height, as a
   * resizable box does.
   */
  fill?: boolean;
}

/** What `mountEnvelope` returns: `element`, `update()` and `destroy()`. */
export interface EnvelopeHandle {
  element: HTMLElement;
  update(): void;
  destroy(): void;
}

type EnvelopeHost = HTMLElement | ShadowRoot;
/**
 * The four handles: attack, decay with sustain, the held level alone — at the
 * end of the held line, where release begins — and release.
 */
type EnvelopeHandleName = "a" | "ds" | "s" | "r";
const HANDLE_NAMES = ["a", "ds", "s", "r"] as const;
/** What a press takes hold of: a handle. A press on the held line takes the held level's. */
type EnvelopeGrip = EnvelopeHandleName;
type EnvelopeStage = 'attack' | 'decay' | 'sustain' | 'release';
const TIME_STAGES = ["attack", "decay", "release"] as const;
/** Samples drawn along a bent stage: enough for a smooth line at any size the plot is drawn. */
const BEND_STEPS = 24;

interface NormalizedSnapshot {
  envelope: EnvelopeState;
  ranges: EnvelopeRanges;
  disabled: boolean;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const SEGMENT = 25;
const HEIGHT = 100;
/** Half a handle's side on screen, in CSS pixels, whatever the plot's size: a 9 px square (DEC-177). */
const HANDLE_RADIUS = 4.5;
/** Half a diamond's side on screen, in CSS pixels: a 7 px square turned on its corner (DEC-178). */
const BEND_RADIUS = 3.5;
/** How near a press must be to a handle, or to the held level, to take hold of it: CSS pixels. */
const GRAB_DISTANCE = 14;
const DEFAULT_RANGES: EnvelopeRanges = {
  attackMax: 2,
  decayMax: 2,
  releaseMax: 2,
};
const mountedEnvelopes = new WeakMap<EnvelopeHost, EnvelopeHandle>();
/** Hairline: grid, divider and the plot edge share the control line colour. */
const lineFallback = `var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))`;

/** The stylesheet of the envelope entry's objects, at zero specificity; a mount installs it unless its `stylesheet` option is false. */
export const envelopeStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
.wui-envelope,
.wui-envelope * { box-sizing: border-box; }
.wui-envelope {
${componentSurfaceCss('envelope')}
  position: relative;
  display: block;
  overflow: hidden;
  min-width: 0;
  max-width: 100%;
  color: var(--wm-envelope-foreground, var(--wm-foreground, ${neutralColor('foreground')}));
  user-select: none;
}
/* In a box its host sized (DEC-104) the curve takes the whole box. It shows no figures (DEC-177): a page
   that wants them reads the binding and draws its own. */
/* Its box is then the editor: it brings no frame of its own, and the plot keeps room inside itself for the
   handles at its edges, so a handle is whole whatever is round the box. */
.wui-envelope[data-fill='true'] { display: flex; flex-direction: column; width: 100%; height: 100%; padding: 0; border: 0; border-radius: 0; background: transparent; }
.wui-envelope[data-fill='true'] > .wui-envelope__svg { flex: 1 1 0; min-height: 0; height: auto; padding: ${HANDLE_RADIUS + 1}px; }
/* The plot shares the component surface; a hairline under it is the floor the
   envelope starts from and returns to. A theme inverts it through
   --wm-envelope-background/-foreground. */
:where(.wui-envelope__svg) {
  display: block;
  width: 100%;
  height: ${surfaceHeight('envelope', 'md')};
  overflow: visible;
  border: 0;
  border-bottom: var(--wm-line-width, 1px) solid var(--wm-envelope-border, ${lineFallback});
  border-radius: var(--wm-envelope-radius, var(--wm-control-radius, 0));
  background: var(--wm-envelope-background, var(--wm-surface, light-dark(#fff, #111)));
  touch-action: none;
}
:where(.wui-envelope__grid, .wui-envelope__divider) {
  stroke: var(--wm-envelope-grid, ${lineFallback});
  stroke-width: 1;
  stroke-opacity: .7;
  stroke-dasharray: 1 4;
  vector-effect: non-scaling-stroke;
}
/* The area under the curve is a breath of ink, not a grey block (DEC-177). */
:where(.wui-envelope__area) {
  fill: var(--wm-envelope-fill, color-mix(in srgb, currentColor 5%, transparent));
  stroke: none;
}
:where(.wui-envelope__curve) {
  fill: none;
  stroke: var(--wm-envelope-curve, currentColor);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
/* A handle is an open square in ink, filled while it is hovered, dragged or focused (DEC-177). */
:where(.wui-envelope__handle) {
  fill: var(--wm-envelope-handle-border, var(--wm-envelope-background, var(--wm-surface, light-dark(#fff, #111))));
  stroke: var(--wm-envelope-handle, currentColor);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
  cursor: grab;
}
:where(.wui-envelope__handle:hover, .wui-envelope__handle.is-dragging, .wui-envelope__handle.is-focused) { fill: var(--wm-envelope-handle, currentColor); }
:where(.wui-envelope__handle.is-dragging) { cursor: grabbing; }
/* A diamond bends its stage (DEC-178): smaller and muted, filled in ink while it is pointed at, dragged or focused. */
:where(.wui-envelope__bend) {
  fill: var(--wm-envelope-background, var(--wm-surface, light-dark(#fff, #111)));
  stroke: var(--wm-foreground-muted, ${neutralColor('muted')});
  stroke-width: 1.25;
  vector-effect: non-scaling-stroke;
  cursor: ns-resize;
}
:where(.wui-envelope__bend:hover, .wui-envelope__bend.is-dragging, .wui-envelope__bend.is-focused) {
  fill: var(--wm-envelope-handle, currentColor);
  stroke: var(--wm-envelope-handle, currentColor);
}
/* A stage too short or too flat for its diamond shows it while its key has the focus. */
:where(.wui-envelope__bend.is-focused) { visibility: visible; }
/* Its ranges are hidden, so the editor is outlined for the one that has the focus. In a box its host sized the
   line lies on the plot, in the colour of the curve. */
:where(.wui-envelope:focus-within) { outline: ${focusRing()}; outline-offset: -2px; }
:where(.wui-envelope[data-fill='true']:focus-within) { outline: ${focusRing('var(--wm-envelope-curve, currentColor)')}; outline-offset: -4px; }
/* The handle says which range it is: filled, and a wider ink edge, not a hue. */
:where(.wui-envelope__handle.is-focused) {
  stroke: var(--wm-foreground, ${neutralColor('foreground')});
  stroke-width: 2.5;
  vector-effect: non-scaling-stroke;
}
.wui-envelope__inputs {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.wui-envelope__input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
}
:where(.wui-envelope.is-disabled) { opacity: .3; }
:where(.wui-envelope.is-disabled :is(.wui-envelope__handle, .wui-envelope__bend)) { cursor: default; }
@media (forced-colors: active) {
  .wui-envelope { border-color: CanvasText; background: Canvas; color: CanvasText; }
  .wui-envelope__svg { border-color: CanvasText; background: Canvas; }
  .wui-envelope__grid, .wui-envelope__divider { stroke: GrayText; }
  .wui-envelope__area { fill: Canvas; }
  .wui-envelope__curve { stroke: CanvasText; }
  .wui-envelope__handle { fill: ButtonFace; stroke: ButtonText; }
  .wui-envelope__handle:hover, .wui-envelope__handle.is-dragging { fill: ButtonText; }
  .wui-envelope__handle.is-focused { stroke: Highlight; }
  .wui-envelope__bend { fill: ButtonFace; stroke: ButtonText; }
  .wui-envelope__bend:hover, .wui-envelope__bend.is-dragging, .wui-envelope__bend.is-focused { fill: ButtonText; }
}
`);

function bendOf(value: unknown): number {
  return Math.min(1, Math.max(-1, finite(value, 0)));
}

/** A stage from `from` to `to`, bent by `bend`, as the points after `from`. */
function stageLine(from: [number, number], to: [number, number], bend: number): [number, number][] {
  if (!bend) return [to];
  return Array.from({length: BEND_STEPS}, (_, index) => {
    const part = (index + 1) / BEND_STEPS;
    return [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * bendAt(part, bend)];
  });
}

/** The middle of a stage, where its diamond is, and whether the stage is long and tall enough to be bent there. */
function stageMiddle(from: [number, number], to: [number, number], bend: number): {at: [number, number]; open: boolean} {
  return {
    at: [(from[0] + to[0]) / 2, from[1] + (to[1] - from[1]) * bendAt(0.5, bend)],
    open: Math.abs(to[0] - from[0]) >= 3 && Math.abs(to[1] - from[1]) >= 3,
  };
}

/** A bend in words: which way it leans and how far. */
function bendText(bend: number): string {
  if (!bend) return "straight";
  return `${bend > 0 ? "slow start" : "fast start"}, ${Math.round(Math.abs(bend) * 100)}%`;
}

function positive(value: unknown, fallback: number): number {
  const number = finite(value, fallback);
  return number > 0 ? number : fallback;
}

function normalizeSnapshot(snapshot: EnvelopeSnapshot): NormalizedSnapshot {
  const sourceEnvelope = snapshot?.envelope;
  const sourceRanges = snapshot?.ranges;
  return {
    envelope: {
      attack: finite(sourceEnvelope?.attack, 0),
      decay: finite(sourceEnvelope?.decay, 0),
      sustain: finite(sourceEnvelope?.sustain, 0),
      release: finite(sourceEnvelope?.release, 0),
      ...(sourceEnvelope?.curve && typeof sourceEnvelope.curve === "object" ? {curve: {
        attack: bendOf(sourceEnvelope.curve.attack),
        decay: bendOf(sourceEnvelope.curve.decay),
        release: bendOf(sourceEnvelope.curve.release),
      }} : {}),
    },
    ranges: {
      attackMax: positive(sourceRanges?.attackMax, DEFAULT_RANGES.attackMax),
      decayMax: positive(sourceRanges?.decayMax, DEFAULT_RANGES.decayMax),
      releaseMax: positive(sourceRanges?.releaseMax, DEFAULT_RANGES.releaseMax),
    },
    disabled: snapshot?.disabled === true,
  };
}

type Placing = (stage: EnvelopeTimeStage, value: number) => number;

function envelopePoints(
  envelope: EnvelopeState,
  place: Placing,
): Record<EnvelopeHandleName, [number, number]> {
  const attackX = place('attack', envelope.attack) * SEGMENT;
  const decayX = attackX + place('decay', envelope.decay) * SEGMENT;
  const sustainY = (1 - clamp01(envelope.sustain)) * HEIGHT;
  const releaseX = decayX + SEGMENT + place('release', envelope.release) * SEGMENT;
  return {
    a: [attackX, 0],
    ds: [decayX, sustainY],
    s: [decayX + SEGMENT, sustainY],
    r: [releaseX, HEIGHT],
  };
}

function stageLabel(stage: EnvelopeStage): string {
  return stage[0]!.toUpperCase() + stage.slice(1);
}

function stageValueText(stage: EnvelopeStage, value: number): string {
  return stage === "sustain"
    ? `${Math.round(value * 100)}%`
    : `${value.toFixed(2)} seconds`;
}

function handleForStage(stage: EnvelopeStage): EnvelopeHandleName {
  if (stage === "attack") return "a";
  if (stage === "release") return "r";
  return stage === "sustain" ? "s" : "ds";
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  document: Document,
  tag: K,
): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, tag);
}

/** Mount an accessible ADSR editor into an element or open shadow root. */
export function mountEnvelope(
  host: EnvelopeHost,
  binding: EnvelopeBinding,
  options: EnvelopeOptions = {},
): EnvelopeHandle {
  const document = host.ownerDocument;
  const style = options.stylesheet === 'shared' && shareStyle(host, 'envelope', envelopeStyle) ? undefined
    : installStyle(document, 'envelope', envelopeStyle, options.stylesheet !== false);

  const root = document.createElement("div");
  root.className = "wui-envelope";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", options.label ?? "Envelope");
  addClassNames(root, options.classNames?.root);
  setParts(root, envelopePart('root'), options.parts?.root);
  if (options.fill) root.dataset.fill = 'true';

  const svg = createSvgElement(document, "svg");
  svg.classList.add("wui-envelope__svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  addClassNames(svg, options.classNames?.svg);
  setParts(svg, envelopePart('svg'), options.parts?.svg);

  // Levels in quarters, dotted (DEC-177).
  for (const y of [25, 50, 75]) {
    const line = createSvgElement(document, "line");
    line.classList.add("wui-envelope__grid");
    line.setAttribute("x1", "0");
    line.setAttribute("y1", String(y));
    line.setAttribute("x2", "100");
    line.setAttribute("y2", String(y));
    addClassNames(line, options.classNames?.grid);
    setParts(line, envelopePart('grid'), options.parts?.grid);
    svg.append(line);
  }
  // Where each stage ends: after the attack, the decay and the held level.
  const dividers = ["a", "ds", "s"].map(() => {
    const line = createSvgElement(document, "line");
    line.classList.add("wui-envelope__divider");
    line.setAttribute("y1", "0");
    line.setAttribute("y2", "100");
    addClassNames(line, options.classNames?.divider);
    setParts(line, envelopePart('divider'), options.parts?.divider);
    svg.append(line);
    return line;
  });

  const area = createSvgElement(document, "polygon");
  area.classList.add("wui-envelope__area");
  area.setAttribute("fill", "none");
  area.setAttribute("points", "");
  addClassNames(area, options.classNames?.area);
  setParts(area, envelopePart('area'), options.parts?.area);
  svg.append(area);

  const curve = createSvgElement(document, "polyline");
  curve.classList.add("wui-envelope__curve");
  curve.setAttribute("fill", "none");
  curve.setAttribute("points", "");
  addClassNames(curve, options.classNames?.curve);
  setParts(curve, envelopePart('curve'), options.parts?.curve);
  svg.append(curve);

  // A diamond in the middle of each timed stage bends it, where the binding plays bent stages (DEC-178).
  const bends = new Map<EnvelopeTimeStage, SVGRectElement>();
  for (const stage of TIME_STAGES) {
    const diamond = createSvgElement(document, "rect");
    diamond.classList.add("wui-envelope__bend");
    diamond.dataset.bend = stage;
    diamond.setAttribute("data-diamond", "");
    // A diamond is smaller than a handle: a bend is the finer adjustment.
    diamond.setAttribute("data-radius", String(BEND_RADIUS));
    diamond.setAttribute("width", "4");
    diamond.setAttribute("height", "4");
    diamond.setAttribute("aria-hidden", "true");
    diamond.setAttribute("visibility", "hidden");
    addClassNames(diamond, options.classNames?.bend);
    setParts(diamond, envelopePart('bend'), options.parts?.bend);
    bends.set(stage, diamond);
    svg.append(diamond);
  }

  // A handle is a square, open at rest and filled while it is taken (DEC-177).
  const handles = new Map<EnvelopeHandleName, SVGRectElement>();
  for (const name of HANDLE_NAMES) {
    const square = createSvgElement(document, "rect");
    square.classList.add("wui-envelope__handle");
    square.dataset.h = name;
    square.setAttribute("width", "6");
    square.setAttribute("height", "6");
    square.setAttribute("aria-hidden", "true");
    addClassNames(square, options.classNames?.handle);
    setParts(square, envelopePart('handle'), options.parts?.handle);
    handles.set(name, square);
    svg.append(square);
  }

  const inputs = document.createElement("div");
  inputs.className = "wui-envelope__inputs";
  addClassNames(inputs, options.classNames?.inputs);
  setParts(inputs, envelopePart('inputs'), options.parts?.inputs);
  const inputByStage = new Map<EnvelopeStage, HTMLInputElement>();
  for (const stage of ["attack", "decay", "sustain", "release"] as const) {
    const input = document.createElement("input");
    input.type = "range";
    input.className = "wui-envelope__input";
    input.dataset.stage = stage;
    input.setAttribute("aria-label", stageLabel(stage));
    addClassNames(input, options.classNames?.input);
    setParts(input, envelopePart('input'), options.parts?.input);
    inputByStage.set(stage, input);
    inputs.append(input);
  }
  // How each timed stage bends, from the keyboard: in the editor only while the binding plays bent stages.
  const bendInputs = new Map<EnvelopeTimeStage, HTMLInputElement>();
  for (const stage of TIME_STAGES) {
    const input = document.createElement("input");
    input.type = "range";
    input.className = "wui-envelope__input";
    input.dataset.bend = stage;
    input.min = "-1";
    input.max = "1";
    input.step = "0.05";
    input.setAttribute("aria-label", `${stageLabel(stage)} curve`);
    addClassNames(input, options.classNames?.input);
    setParts(input, envelopePart('input'), options.parts?.input);
    bendInputs.set(stage, input);
  }
  root.append(svg, inputs);

  let destroyed = false;
  let current: NormalizedSnapshot | undefined;
  let drag: EnvelopeGrip | null = null;
  let pointerId: number | null = null;
  let unsubscribe: (() => void) | undefined;
  let roundHandles: RoundSvgCirclesHandle | undefined;
  /** A diamond being dragged: its stage, where the press was in the plot, and the bend it had. */
  let bending: {stage: EnvelopeTimeStage; y: number; from: number} | null = null;
  let commandRevision = 0;
  const cleanups: Array<() => void> = [];
  const isCurrent = (): boolean =>
    !destroyed && mountedEnvelopes.get(host) === handle;
  const reportError = (error: unknown): void => options.onError?.(error);
  const reportAsyncError = (error: unknown): void => {
    if (!isCurrent()) return;
    try {
      reportError(error);
    } catch {
      // Reporting a rejected command must not create another rejection.
    }
  };
  const listen = (
    target: EventTarget,
    type: string,
    listener: EventListener,
  ): void => {
    target.addEventListener(type, listener);
    cleanups.push(() => target.removeEventListener(type, listener));
  };

  // A binding that places its times says where each sits and what is at a place; both or neither.
  const mapped = typeof binding.place === "function" && typeof binding.valueAt === "function";
  const longest = (ranges: EnvelopeRanges, stage: EnvelopeTimeStage): number =>
    stage === "attack" ? ranges.attackMax : stage === "decay" ? ranges.decayMax : ranges.releaseMax;
  const placeOf = (ranges: EnvelopeRanges, stage: EnvelopeTimeStage, value: number): number =>
    clamp01(mapped ? finite(binding.place!(stage, value), 0) : value / longest(ranges, stage));
  const valueOf = (ranges: EnvelopeRanges, stage: EnvelopeTimeStage, place: number): number =>
    mapped ? finite(binding.valueAt!(stage, clamp01(place)), 0) : clamp01(place) * longest(ranges, stage);
  const words = (stage: EnvelopeStage, value: number): string => {
    const own = binding.format?.(stage, value);
    return typeof own === "string" ? own : stageValueText(stage, value);
  };

  const paint = (snapshot: NormalizedSnapshot): void => {
    if (!isCurrent()) return;
    current = snapshot;
    const points = envelopePoints(snapshot.envelope, (stage, value) => placeOf(snapshot.ranges, stage, value));
    const bent = snapshot.envelope.curve;
    const start: [number, number] = [0, HEIGHT];
    // Each timed stage from where it starts to where it ends, bent as the binding says.
    const stages: Record<EnvelopeTimeStage, [[number, number], [number, number]]> = {
      attack: [start, points.a],
      decay: [points.a, points.ds],
      release: [points.s, points.r],
    };
    const path: [number, number][] = [
      start,
      ...stageLine(start, points.a, bent?.attack ?? 0),
      ...stageLine(points.a, points.ds, bent?.decay ?? 0),
      points.s,
      ...stageLine(points.s, points.r, bent?.release ?? 0),
    ];
    const line = path.map(([x, y]) => `${Math.round(x * 1000) / 1000},${Math.round(y * 1000) / 1000}`).join(" ");
    curve.setAttribute("points", line);
    area.setAttribute("points", `${line} ${points.r[0]},100`);
    for (const stage of TIME_STAGES) {
      const diamond = bends.get(stage)!, input = bendInputs.get(stage)!;
      const [from, to] = stages[stage];
      const middle = stageMiddle(from, to, bent?.[stage] ?? 0);
      diamond.setAttribute("data-cx", String(middle.at[0]));
      diamond.setAttribute("data-cy", String(middle.at[1]));
      // A stage too short or too flat to show a bend has no diamond until its key, which still bends it, has the focus.
      diamond.setAttribute("visibility", bent && middle.open ? "visible" : "hidden");
      // A binding of straight stages has no bend fields at all; one that bends them has all three.
      if (bent && !input.isConnected) inputs.append(input);
      else if (!bent && input.parentNode) input.remove();
      input.disabled = snapshot.disabled;
      input.value = String(bent?.[stage] ?? 0);
      input.setAttribute("aria-valuetext", bendText(bent?.[stage] ?? 0));
    }

    for (const name of HANDLE_NAMES) {
      handles.get(name)!.setAttribute("data-cx", String(points[name][0]));
      handles.get(name)!.setAttribute("data-cy", String(points[name][1]));
    }
    roundHandles?.update();
    (["a", "ds", "s"] as const).forEach((name, index) => {
      dividers[index]!.setAttribute("x1", String(points[name][0]));
      dividers[index]!.setAttribute("x2", String(points[name][0]));
    });
    root.classList.toggle("is-disabled", snapshot.disabled);
    for (const [stage, input] of inputByStage) {
      // A time the binding places is stepped along its segment, so a key moves it as far as a drag would.
      const placed = mapped && stage !== "sustain";
      const maximum = placed ? 1 : stage === "sustain" ? 1 : longest(snapshot.ranges, stage);
      const value = placed
        ? placeOf(snapshot.ranges, stage, snapshot.envelope[stage])
        : clamp01(snapshot.envelope[stage] / maximum) * maximum;
      input.min = "0";
      input.max = String(maximum);
      input.step = "0.01";
      input.value = String(value);
      input.defaultValue = String(value);
      input.disabled = snapshot.disabled;
      input.setAttribute("aria-valuetext", words(stage, snapshot.envelope[stage]));
    }
  };

  const performUpdate = (): void => {
    if (!isCurrent()) return;
    try {
      paint(normalizeSnapshot(binding.snapshot()));
      if (pointerId !== null && current?.disabled) endDrag();
    } catch (error) {
      if (isCurrent()) reportError(error);
    }
  };

  const updateLoop = createUpdateLoop({
    name: "Envelope",
    pass: () => performUpdate(),
    isCurrent,
    report: reportAsyncError,
  });
  const update = (): void => updateLoop.run();

  const commit = (next: EnvelopeState): void => {
    if (!isCurrent() || current?.disabled) return;
    const optimistic = normalizeSnapshot({
      envelope: next,
      ranges: current?.ranges ?? DEFAULT_RANGES,
    });
    paint(optimistic);
    const revision = ++commandRevision;
    const isLatest = (): boolean =>
      isCurrent() && revision === commandRevision;
    const repaintLatest = (): void => {
      if (!isLatest()) return;
      update();
    };
    const repaintLatestSafely = (): void => {
      try {
        repaintLatest();
      } catch (error) {
        reportAsyncError(error);
      }
    };
    try {
      const pending = binding.setEnvelope({ ...next, ...(next.curve ? { curve: { ...next.curve } } : {}) });
      void Promise.resolve(pending).then(
        repaintLatestSafely,
        (error: unknown) => {
          if (!isLatest()) return;
          repaintLatestSafely();
          if (isLatest()) reportAsyncError(error);
        },
      );
    } catch (error) {
      if (!isLatest()) return;
      repaintLatestSafely();
      if (isLatest()) reportAsyncError(error);
    }
  };

  // The plot is measured once per press, not per move: reading layout between
  // the previous move's writes would force a synchronous reflow every event.
  let dragBounds: { left: number; top: number; width: number; height: number } | undefined;
  /** Where the viewBox is drawn on screen: the SVG's box inside any room it keeps round the plot. */
  const plotBounds = (): { left: number; top: number; width: number; height: number } => {
    const box = svg.getBoundingClientRect();
    const style = svg.ownerDocument.defaultView?.getComputedStyle?.(svg);
    const edge = (value: string | undefined): number => { const size = Number.parseFloat(value ?? ""); return Number.isFinite(size) && size > 0 ? size : 0; };
    const left = edge(style?.paddingLeft), top = edge(style?.paddingTop);
    return {left: box.left + left, top: box.top + top, width: box.width - left - edge(style?.paddingRight), height: box.height - top - edge(style?.paddingBottom)};
  };
  const coords = (event: PointerEvent): { x: number; y: number } => {
    const bounds = dragBounds ?? plotBounds();
    return {
      x: ((event.clientX - bounds.left) / Math.max(1, bounds.width)) * 100,
      y: ((event.clientY - bounds.top) / Math.max(1, bounds.height)) * 100,
    };
  };
  /**
   * What a press that missed every handle takes hold of: the nearest handle
   * within reach, or the held level where the press is on it. A handle is a
   * few pixels across, and a plot in a small box is not much larger.
   */
  const gripNear = (event: PointerEvent, bounds: { left: number; top: number; width: number; height: number }): EnvelopeGrip | undefined => {
    if (!current) return undefined;
    const points = envelopePoints(current.envelope, (stage, value) => placeOf(current!.ranges, stage, value));
    const screen = ([x, y]: [number, number]): [number, number] => [bounds.left + x / 100 * bounds.width, bounds.top + y / HEIGHT * bounds.height];
    let nearest: EnvelopeHandleName | undefined, least = GRAB_DISTANCE;
    // The handle of decay and sustain first: where two are as near, it is the one that moves both ways.
    for (const name of ["ds", "s", "a", "r"] as const) {
      const [x, y] = screen(points[name]);
      const distance = Math.hypot(event.clientX - x, event.clientY - y);
      if (distance < least || (distance === least && !nearest)) { nearest = name; least = distance; }
    }
    if (nearest) return nearest;
    const [from, level] = screen(points.ds), [to] = screen([points.ds[0] + SEGMENT, points.ds[1]]);
    return event.clientX >= from && event.clientX <= to && Math.abs(event.clientY - level) <= GRAB_DISTANCE ? "s" : undefined;
  };

  /** The diamond a press that missed every handle is on, or near: a stage whose bend it takes. */
  const bendNear = (event: PointerEvent, bounds: { left: number; top: number; width: number; height: number }): EnvelopeTimeStage | undefined => {
    let nearest: EnvelopeTimeStage | undefined, least = GRAB_DISTANCE;
    for (const [stage, diamond] of bends) {
      if (diamond.getAttribute("visibility") !== "visible") continue;
      const x = bounds.left + Number(diamond.getAttribute("data-cx")) / 100 * bounds.width;
      const y = bounds.top + Number(diamond.getAttribute("data-cy")) / HEIGHT * bounds.height;
      const distance = Math.hypot(event.clientX - x, event.clientY - y);
      if (distance < least) { nearest = stage; least = distance; }
    }
    return nearest;
  };

  /** The handle a grip is shown on. */
  const handleOf = (grip: EnvelopeGrip): SVGRectElement | undefined => handles.get(grip);

  /** A new bend for a stage, written back as the whole envelope. */
  const bendStage = (stage: EnvelopeTimeStage, bend: number): void => {
    if (!current?.envelope.curve) return;
    commit({...current.envelope, curve: {...current.envelope.curve, [stage]: bendOf(Math.round(bend * 100) / 100)}});
  };

  const applyDrag = ({ x, y }: { x: number; y: number }): void => {
    if (!isCurrent() || !current || current.disabled) return;
    if (bending) {
      // Up bulges the stage up, as on a drawn curve: early for the rise, late for a fall.
      const rise = bending.stage === "attack" ? -1 : 1;
      const pixels = (bending.y - y) / HEIGHT * (dragBounds?.height ?? 100);
      bendStage(bending.stage, bending.from + rise * pixels / 60);
      return;
    }
    if (!drag) return;
    const next = { ...current.envelope };
    const ranges = current.ranges;
    if (drag === "s") {
      next.sustain = clamp01(1 - y / HEIGHT);
    } else if (drag === "a") {
      next.attack = valueOf(ranges, "attack", x / SEGMENT);
    } else if (drag === "ds") {
      const attackX = placeOf(ranges, "attack", next.attack) * SEGMENT;
      next.decay = valueOf(ranges, "decay", (x - attackX) / SEGMENT);
      next.sustain = clamp01(1 - y / HEIGHT);
    } else {
      const decayX = placeOf(ranges, "attack", next.attack) * SEGMENT + placeOf(ranges, "decay", next.decay) * SEGMENT + SEGMENT;
      next.release = valueOf(ranges, "release", (x - decayX) / SEGMENT);
    }
    commit(next);
  };
  const dragFrame = createDragFrame(
    document.defaultView,
    applyDrag,
    reportAsyncError,
  );

  /** `commit` applies the last pointer position (a release); otherwise it is dropped. */
  const endDrag = (event?: PointerEvent, commitPending = false): void => {
    if (event && pointerId !== null && event.pointerId !== pointerId) return;
    if (commitPending && pointerId !== null) dragFrame.flush();
    dragFrame.cancel();
    dragBounds = undefined;
    const captured = pointerId;
    pointerId = null;
    handleOf(drag ?? "a")?.classList.remove("is-dragging");
    if (bending) bends.get(bending.stage)?.classList.remove("is-dragging");
    drag = null;
    bending = null;
    if (captured !== null) {
      try {
        svg.releasePointerCapture?.(captured);
      } catch {
        // Synthetic events and detached SVG elements need no release.
      }
    }
  };

  listen(svg, "pointerdown", ((event: PointerEvent) => {
    if (!isCurrent() || current?.disabled || pointerId !== null) return;
    const bounds = plotBounds();
    const pressed = (event.target as SVGElement).getAttribute?.("data-h");
    const onBend = (event.target as SVGElement).getAttribute?.("data-bend");
    const candidate = pressed === "a" || pressed === "ds" || pressed === "s" || pressed === "r" ? pressed : onBend ? undefined : gripNear(event, bounds);
    const stage = candidate ? undefined : onBend === "attack" || onBend === "decay" || onBend === "release" ? onBend : bendNear(event, bounds);
    if (stage && current?.envelope.curve) {
      bending = {stage, y: (event.clientY - bounds.top) / Math.max(1, bounds.height) * HEIGHT, from: current.envelope.curve[stage]};
      pointerId = event.pointerId;
      dragBounds = bounds;
      bends.get(stage)?.classList.add("is-dragging");
      event.preventDefault();
      try {
        svg.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic pointer events can still exercise the drag contract.
      }
      return;
    }
    if (!candidate) return;
    drag = candidate;
    pointerId = event.pointerId;
    dragBounds = bounds;
    handleOf(candidate)?.classList.add("is-dragging");
    event.preventDefault();
    try {
      svg.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events can still exercise the drag contract.
    }
  }) as EventListener);
  listen(svg, "pointermove", ((event: PointerEvent) => {
    if (
      !isCurrent() ||
      current?.disabled ||
      (!drag && !bending) ||
      pointerId !== event.pointerId ||
      !current
    )
      return;
    dragFrame.schedule(coords(event));
  }) as EventListener);
  listen(svg, "pointerup", ((event: PointerEvent) =>
    endDrag(event, true)) as EventListener);
  listen(svg, "pointercancel", ((event: PointerEvent) =>
    endDrag(event)) as EventListener);
  listen(svg, "lostpointercapture", ((event: PointerEvent) =>
    endDrag(event)) as EventListener);

  // A double-click on a diamond straightens its stage.
  // Found by where it is: the press before it captured the pointer, so the double-click is the plot's.
  listen(svg, "dblclick", ((event: MouseEvent) => {
    if (!isCurrent() || current?.disabled) return;
    const own = (event.target as SVGElement).getAttribute?.("data-bend");
    let stage: EnvelopeTimeStage | undefined = own === "attack" || own === "decay" || own === "release" ? own : undefined;
    if (!stage) {
      // A diamond the double-click is nearer to than to any handle.
      const bounds = plotBounds();
      const near = bendNear(event as PointerEvent, bounds);
      const distance = (element: SVGRectElement | undefined): number => element
        ? Math.hypot(event.clientX - (bounds.left + Number(element.getAttribute("data-cx")) / 100 * bounds.width), event.clientY - (bounds.top + Number(element.getAttribute("data-cy")) / HEIGHT * bounds.height))
        : Infinity;
      if (near && [...handles.values()].every((square) => distance(square) > distance(bends.get(near)))) stage = near;
    }
    if (stage) bendStage(stage, 0);
  }) as EventListener);
  for (const [stage, input] of bendInputs) {
    listen(input, "focus", (() => bends.get(stage)?.classList.add("is-focused")) as EventListener);
    listen(input, "blur", (() => bends.get(stage)?.classList.remove("is-focused")) as EventListener);
    listen(input, "input", (() => {
      if (!isCurrent() || !current || input.disabled) return;
      bendStage(stage, finite(Number(input.value), 0));
    }) as EventListener);
  }
  for (const [stage, input] of inputByStage) {
    listen(input, "focus", (() =>
      handles
        .get(handleForStage(stage))
        ?.classList.add("is-focused")) as EventListener);
    listen(input, "blur", (() =>
      handles
        .get(handleForStage(stage))
        ?.classList.remove("is-focused")) as EventListener);
    listen(input, "input", (() => {
      if (!isCurrent() || !current || input.disabled) return;
      const next = { ...current.envelope };
      const maximum = Number(input.max);
      const typed = clamp01(finite(Number(input.value), 0) / maximum) * maximum;
      next[stage] = mapped && stage !== "sustain" ? valueOf(current.ranges, stage, typed) : typed;
      commit(next);
    }) as EventListener);
  }

  const rollback = (): void => {
    destroyed = true;
    updateLoop.cancel();
    endDrag();
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch {
        // Preserve the mount failure after best-effort rollback.
      }
    }
    try {
      unsubscribe?.();
    } catch {
      // Preserve the mount failure after best-effort rollback.
    }
    unsubscribe = undefined;
    roundHandles?.destroy();
    roundHandles = undefined;
    root.remove();
    style?.remove();
    claim.release();
  };

  const handle: EnvelopeHandle = {
    element: root,
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      updateLoop.cancel();
      commandRevision += 1;
      let cleanupError: unknown;
      try {
        endDrag();
      } catch (error) {
        cleanupError ??= error;
      }
      for (const cleanup of cleanups.splice(0)) {
        try {
          cleanup();
        } catch (error) {
          cleanupError ??= error;
        }
      }
      try {
        unsubscribe?.();
      } catch (error) {
        cleanupError ??= error;
      }
      unsubscribe = undefined;
      try {
        roundHandles?.destroy();
      } catch (error) {
        cleanupError ??= error;
      }
      roundHandles = undefined;
      try {
        root.remove();
      } catch (error) {
        cleanupError ??= error;
      }
      try {
        style?.remove();
      } catch (error) {
        cleanupError ??= error;
      }
      current = undefined;
      claim.release();
      if (cleanupError !== undefined) reportError(cleanupError);
    },
  };

  // Claim ownership first: cleanup/onError callbacks from the prior presenter
  // may themselves remount this host.
  const claim = claimHost(mountedEnvelopes, host, handle);
  try {
    claim.destroyPrevious();
    if (!isCurrent()) return handle;
    host.append(...(style ? [style] : []), root);
    if (!isCurrent()) return handle;
    const nextRoundHandles = keepSvgCirclesRound(
      svg,
      () => [...bends.values(), ...handles.values()],
      {onError: reportAsyncError, radius: HANDLE_RADIUS},
    );
    if (!isCurrent()) {
      nextRoundHandles.destroy();
      return handle;
    }
    roundHandles = nextRoundHandles;
    try {
      const nextUnsubscribe = binding.subscribe?.(update);
      if (nextUnsubscribe) {
        if (isCurrent()) unsubscribe = nextUnsubscribe;
        else nextUnsubscribe();
      }
    } catch (error) {
      if (isCurrent()) reportError(error);
    }
    if (isCurrent()) update();
  } catch (error) {
    rollback();
    throw error;
  }
  return handle;
}
