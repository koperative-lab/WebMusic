import {installStyle, zeroSpecificity} from './internal/style';
import {createErrorSink, claimHost, createUpdateLoop} from "./internal/lifecycle";
import {markEmptyState, addClassNames, clamp, finite, setParts, partTokens} from './internal/dom';
import {componentSurfaceCss} from './internal/surface';
import {surfaceHeight} from './internal/control';
import {neutralColor} from './internal/palette';
import {createDragFrame, keepSvgCirclesRound, type RoundSvgCirclesHandle} from './internal/svg';
const eqPart = partTokens('eq');
// Domain-neutral graphic equalizer presenter. It owns only DOM and interaction;
// the binding owns filters, response calculation and audio-resource lifetime.

/** One band of an EQ: its `frequency` in hertz, `gain` in decibels and `q`, and whether it is `disabled`. */
export interface EqBandState {
  frequency: number;
  gain?: number;
  q?: number;
  disabled?: boolean;
}

/** One point of an EQ's drawn response: `x` from 0 to 1 across the frequency axis and the `gain` there in decibels. */
export interface EqResponsePoint {
  /** Normalized logarithmic frequency position. */
  x: number;
  /** Response gain in dB. */
  gain: number;
}

/** What an `EqBinding`'s `snapshot()` gives to draw: `bands`, `response`, `ready` and `disabled`. */
export interface EqState {
  bands: EqBandState[];
  response?: EqResponsePoint[];
  ready?: boolean;
  disabled?: boolean;
}

/** Structural presenter port. It owns no DOM or audio resource. */
export interface EqBinding {
  snapshot(): EqState;
  setBand(
    index: number,
    band: {frequency: number; gain: number},
  ): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

/** Class names of your own for each node an EQ draws, by part, added beside its own. */
export interface EqClassNames {
  root?: string;
  svg?: string;
  grid?: string;
  zero?: string;
  area?: string;
  curve?: string;
  points?: string;
  point?: string;
  readout?: string;
  value?: string;
  key?: string;
  frequency?: string;
  gain?: string;
  empty?: string;
  input?: string;
}

/** Part names of your own for each node an EQ draws, by part, added to its `part` attribute beside the names its style contract declares. */
export type EqParts = EqClassNames;

/** Options of `mountEq`: `label`, `emptyLabel`, `classNames`, `parts`, `formatFrequency()`, `onError()` and `stylesheet`. */
export interface EqOptions {
  label?: string;
  emptyLabel?: string;
  classNames?: EqClassNames;
  parts?: EqParts;
  formatFrequency?: (frequency: number) => string;
  onError?: (error: unknown) => void;
  /** Install the exported stylesheet into the host. Defaults to true. */
  stylesheet?: boolean;
}

/** What a mounted EQ gives back: its `element` and `svg`, `update()` and `destroy()`. */
export interface EqHandle {
  element: HTMLElement;
  svg: SVGSVGElement;
  update(): void;
  destroy(): void;
}

/** What `mountEq` returns: an `EqHandle` with `emptyElement()`. */
export interface MountedEqHandle extends EqHandle {
  /**
   * The presenter-owned empty-state node. Callers that replace its content go
   * through this accessor instead of depending on the internal markup.
   */
  emptyElement(): HTMLElement;
}

type EqHost = HTMLElement | ShadowRoot;

const mountedEq = new WeakMap<EqHost, EqHandle>();
const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_FREQUENCY = 30;
const MAX_FREQUENCY = 18_000;
const MAX_GAIN = 18;

/** Hairline: grid, divider and the plot edge share the control line colour. */
const lineFallback = `var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))`;

/** The stylesheet of the eq entry's objects, at zero specificity; a mount installs it unless its `stylesheet` option is false. */
export const eqStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
.wui-eq,
.wui-eq * { box-sizing: border-box; }
.wui-eq {
${componentSurfaceCss('eq')}
  position: relative;
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  color: var(--wm-eq-text, var(--wm-foreground-muted, ${neutralColor('muted')}));
  user-select: none;
}
/* The plot shares the component surface; a hairline under it separates the
   readout. A theme inverts it through --wm-eq-background and the ink tokens. */
:where(.wui-eq__svg) {
  display: block;
  width: 100%;
  height: ${surfaceHeight('eq', 'md')};
  overflow: visible;
  touch-action: none;
  border: 0;
  border-bottom: var(--wm-line-width, 1px) solid var(--wm-eq-border, ${lineFallback});
  border-radius: var(--wm-eq-radius, var(--wm-control-radius, 0));
  background: var(--wm-eq-background, var(--wm-surface, light-dark(#fff, #111)));
}
:where(.wui-eq__grid) { stroke: var(--wm-eq-grid, ${lineFallback}); stroke-width: 1; stroke-dasharray: 1 3; vector-effect: non-scaling-stroke; }
/* A decade or 12 dB is a grid line; the steps between are fainter (DEC-177). */
:where(.wui-eq__grid line[data-minor='true']) { stroke-opacity: .55; }
:where(.wui-eq__zero) { stroke: var(--wm-eq-zero, var(--wm-foreground-muted, ${neutralColor('muted')})); stroke-width: 1; stroke-opacity: .6; vector-effect: non-scaling-stroke; }
/* What the bands add above 0 dB and take below it, as a breath of ink. */
:where(.wui-eq__area) { fill: var(--wm-eq-fill, color-mix(in srgb, currentColor 8%, transparent)); stroke: none; }
:where(.wui-eq__curve) { fill: none; stroke: var(--wm-eq-curve, var(--wm-foreground, ${neutralColor('foreground')})); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
/* A band's handle is an open square in ink, filled while it is hovered, dragged or focused (DEC-177). */
:where(.wui-eq__point) { fill: var(--wm-eq-point-border, var(--wm-eq-background, var(--wm-surface, light-dark(#fff, #111)))); stroke: var(--wm-eq-point, var(--wm-foreground, ${neutralColor('foreground')})); stroke-width: 1.5; vector-effect: non-scaling-stroke; cursor: grab; }
:where(.wui-eq__point:hover, .wui-eq__point.is-dragging, .wui-eq__point.is-focused) { fill: var(--wm-eq-point, var(--wm-foreground, ${neutralColor('foreground')})); }
:where(.wui-eq__point.is-focused) { stroke: var(--wm-foreground, ${neutralColor('foreground')}); stroke-width: 2.5; vector-effect: non-scaling-stroke; }
:where(.wui-eq[aria-disabled='true'] .wui-eq__point) { cursor: default; opacity: .3; }
:where(.wui-eq__readout) { display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; min-width: 0; color: inherit; font: 500 .6875rem/1 var(--wm-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-variant-numeric: tabular-nums; }
/* Each band's cell: its number muted, its frequency and gain in ink; a hairline between cells. */
:where(.wui-eq__value) {
  display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: .375rem; row-gap: .25rem; min-width: 0; padding: .4rem .5rem;
  color: var(--wm-foreground, ${neutralColor('foreground')}); white-space: nowrap;
}
:where(.wui-eq__frequency, .wui-eq__gain) { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
:where(.wui-eq__gain) { grid-column: 2; }
:where(.wui-eq__value + .wui-eq__value) { border-left: var(--wm-line-width, 1px) solid var(--wm-eq-border, ${lineFallback}); }
:where(.wui-eq__value[data-focused='true']) { background: var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)); }
:where(.wui-eq__key) { grid-row: span 2; color: var(--wm-eq-text, var(--wm-foreground-muted, ${neutralColor('muted')})); }
.wui-eq__readout:empty { display: none; }
.wui-eq__empty { padding: .4rem .5rem; overflow-wrap: anywhere; color: inherit; font: .78rem/1.4 var(--wm-font-family, var(--wm-font, system-ui, sans-serif)); }
.wui-eq__inputs { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.wui-eq__empty[hidden] { display: none; }
.wui-eq__input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
:where(.wui-eq:focus-within) { outline: var(--wm-focus-ring, 2px solid var(--wm-foreground, ${neutralColor('foreground')})); outline-offset: -2px; }
@media (forced-colors: active) {
  .wui-eq { border-color: CanvasText; }
  .wui-eq__svg { border-color: CanvasText; background: Canvas; }
  .wui-eq__point { fill: Canvas; stroke: CanvasText; }
  .wui-eq__point:hover, .wui-eq__point.is-dragging { fill: CanvasText; }
  .wui-eq__point.is-focused { stroke: Highlight; }
}
`);

function normalizeBand(band: EqBandState | undefined): EqBandState {
  return {
    frequency: clamp(band?.frequency, MIN_FREQUENCY, MAX_FREQUENCY, MIN_FREQUENCY),
    gain: clamp(band?.gain, -MAX_GAIN, MAX_GAIN, 0),
    q: Math.max(Number.EPSILON, finite(band?.q, 1)),
    disabled: band?.disabled === true,
  };
}

function normalizeState(state: EqState | null | undefined): EqState {
  return {
    bands: (state?.bands ?? []).map(normalizeBand),
    response: (state?.response ?? []).map((point) => ({
      x: clamp(point.x, 0, 1, 0),
      gain: finite(point.gain),
    })),
    ready: state?.ready === true,
    disabled: state?.disabled === true,
  };
}

function frequencyToX(frequency: number): number {
  return (
    Math.log2(clamp(frequency, MIN_FREQUENCY, MAX_FREQUENCY, MIN_FREQUENCY) / MIN_FREQUENCY) /
    Math.log2(MAX_FREQUENCY / MIN_FREQUENCY)
  );
}

function xToFrequency(x: number): number {
  return MIN_FREQUENCY * Math.pow(MAX_FREQUENCY / MIN_FREQUENCY, clamp(x, 0, 1, 0));
}

function gainToY(gain: number): number {
  return 0.5 - clamp(gain, -MAX_GAIN, MAX_GAIN, 0) / (MAX_GAIN * 2);
}

function yToGain(y: number): number {
  return -(clamp(y, 0, 1, 0.5) - 0.5) * MAX_GAIN * 2;
}

function defaultFormatFrequency(frequency: number): string {
  return frequency >= 1_000
    ? `${(frequency / 1_000).toFixed(frequency >= 10_000 ? 0 : 1)}k`
    : String(Math.round(frequency));
}


/** Mount an accessible graphic-EQ editor over a structural binding. */
export function mountEq(host: EqHost, binding: EqBinding, options: EqOptions = {}): MountedEqHandle {
  const document = host.ownerDocument;
  const style = installStyle(document, 'eq', eqStyle, options.stylesheet);
  const root = document.createElement("div");
  root.className = "wui-eq";
  addClassNames(root, options.classNames?.root);
  setParts(root, eqPart('root'), options.parts?.root);
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", options.label ?? "Equalizer");

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.classList.add("wui-eq__svg");
  addClassNames(svg, options.classNames?.svg);
  setParts(svg, eqPart('svg'), options.parts?.svg);
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");

  const grid = document.createElementNS(SVG_NS, "g");
  grid.classList.add("wui-eq__grid");
  addClassNames(grid, options.classNames?.grid);
  setParts(grid, eqPart('grid'), options.parts?.grid);
  // A log grid, dotted (DEC-177): each decade a line, the steps between them fainter; and gain every 6 dB.
  const gridLine = (x1: number, y1: number, x2: number, y2: number, minor: boolean): void => {
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", String(Math.round(x1 * 10000) / 100));
    line.setAttribute("y1", String(Math.round(y1 * 10000) / 100));
    line.setAttribute("x2", String(Math.round(x2 * 10000) / 100));
    line.setAttribute("y2", String(Math.round(y2 * 10000) / 100));
    if (minor) line.setAttribute("data-minor", "true");
    grid.append(line);
  };
  for (const frequency of [50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000]) {
    const x = frequencyToX(frequency);
    gridLine(x, 0, x, 1, !/^1/.test(String(frequency)));
  }
  for (let gain = -12; gain <= 12; gain += 6) if (gain) gridLine(0, gainToY(gain), 1, gainToY(gain), Math.abs(gain) !== 12);
  const zero = document.createElementNS(SVG_NS, "line");
  zero.classList.add("wui-eq__zero");
  addClassNames(zero, options.classNames?.zero);
  setParts(zero, eqPart('zero'), options.parts?.zero);
  zero.setAttribute("x1", "0");
  zero.setAttribute("y1", "50");
  zero.setAttribute("x2", "100");
  zero.setAttribute("y2", "50");
  const area = document.createElementNS(SVG_NS, "polygon");
  area.classList.add("wui-eq__area");
  addClassNames(area, options.classNames?.area);
  setParts(area, eqPart('area'), options.parts?.area);
  area.setAttribute("fill", "none");
  const curve = document.createElementNS(SVG_NS, "polyline");
  curve.classList.add("wui-eq__curve");
  addClassNames(curve, options.classNames?.curve);
  setParts(curve, eqPart('curve'), options.parts?.curve);
  curve.setAttribute("fill", "none");
  const points = document.createElementNS(SVG_NS, "g");
  points.classList.add("wui-eq__points");
  addClassNames(points, options.classNames?.points);
  setParts(points, eqPart('points'), options.parts?.points);
  svg.append(grid, zero, area, curve, points);

  const readout = document.createElement("div");
  readout.className = "wui-eq__readout";
  addClassNames(readout, options.classNames?.readout);
  setParts(readout, eqPart('readout'), options.parts?.readout);
  const empty = document.createElement("div");
  empty.className = "wui-eq__empty";
  addClassNames(empty, options.classNames?.empty);
  setParts(empty, eqPart('empty'), options.parts?.empty);
  markEmptyState(empty);
  empty.textContent = options.emptyLabel ?? "Connect an equalizer graph";
  const inputs = document.createElement("div");
  inputs.className = "wui-eq__inputs"; inputs.setAttribute('part', 'eq-inputs');
  root.append(svg, readout, empty, inputs);

  let destroyed = false;
  let current = normalizeState(undefined);
  let lastGood = current;
  let pointerId: number | undefined;
  let dragIndex = -1;
  let focusedInput: HTMLInputElement | undefined;
  const commandRevisions = new Map<number, number>();
  const cleanups: Array<() => void> = [];
  let roundPoints: RoundSvgCirclesHandle | undefined;

  const isCurrent = (): boolean => !destroyed && mountedEq.get(host) === handle;
  const report = createErrorSink(options.onError);

  /** Each band's cell in the readout: its number muted, its frequency, and its gain under it. */
  let figures: {cell: HTMLElement; frequency: HTMLElement; gain: HTMLElement}[] = [];
  const rebuildBands = (state: EqState): void => {
    // A band's handle is a square, open at rest and filled while it is taken (DEC-177).
    const pointNodes = state.bands.map((band, index) => {
      const point = document.createElementNS(SVG_NS, "rect");
      point.classList.add("wui-eq__point");
      addClassNames(point, options.classNames?.point);
      setParts(point, eqPart('point'), options.parts?.point);
      point.setAttribute("data-i", String(index));
      point.setAttribute("width", "6");
      point.setAttribute("height", "6");
      return point;
    });
    points.replaceChildren(...pointNodes);
    figures = state.bands.map((_, index) => {
      const cell = document.createElement("span");
      cell.className = "wui-eq__value";
      addClassNames(cell, options.classNames?.value);
      setParts(cell, eqPart('value'), options.parts?.value);
      const key = document.createElement("span");
      key.className = "wui-eq__key";
      addClassNames(key, options.classNames?.key);
      setParts(key, eqPart('key'), options.parts?.key);
      key.textContent = String(index + 1);
      const frequency = document.createElement("span");
      frequency.className = "wui-eq__frequency";
      addClassNames(frequency, options.classNames?.frequency);
      setParts(frequency, eqPart('frequency'), options.parts?.frequency);
      const gain = document.createElement("span");
      gain.className = "wui-eq__gain";
      addClassNames(gain, options.classNames?.gain);
      setParts(gain, eqPart('gain'), options.parts?.gain);
      cell.append(key, frequency, gain);
      return {cell, frequency, gain};
    });
    readout.replaceChildren(...figures.map(({cell}) => cell));
    const controls: HTMLElement[] = [];
    state.bands.forEach((band, index) => {
      const frequency = document.createElement("input");
      frequency.type = "range";
      frequency.min = "0";
      frequency.max = "1";
      frequency.step = "0.001";
      frequency.className = "wui-eq__input";
      frequency.dataset.i = String(index);
      frequency.dataset.axis = "frequency";
      frequency.setAttribute("aria-label", `Band ${index + 1} frequency`);
      addClassNames(frequency, options.classNames?.input);
      setParts(frequency, eqPart('input'), options.parts?.input);
      const gain = frequency.cloneNode() as HTMLInputElement;
      gain.dataset.axis = "gain";
      gain.setAttribute("aria-label", `Band ${index + 1} gain`);
      frequency.addEventListener("input", () => {
        submit(index, Number(frequency.value), gainToY(current.bands[index]?.gain ?? 0));
      });
      gain.addEventListener("input", () => {
        submit(index, frequencyToX(current.bands[index]?.frequency ?? MIN_FREQUENCY), 1 - Number(gain.value));
      });
      controls.push(frequency, gain);
    });
    inputs.replaceChildren(...controls);
    focusedInput = undefined;
  };

  const paintFocusAndReadout = (state: EqState): void => {
    const focusedIndex = focusedInput && !focusedInput.disabled ? Number(focusedInput.dataset.i) : -1;
    for (let index = 0; index < points.children.length; index++) {
      points.children[index]?.classList.toggle("is-focused", index === focusedIndex);
    }
    const format = options.formatFrequency ?? defaultFormatFrequency;
    const gainText = (band: EqBandState): string => {
      const gain = band.gain ?? 0;
      return `${gain >= 0 ? "+" : ""}${gain.toFixed(1)} dB`;
    };
    // Every band at once, a cell each; the focused band's cell is raised.
    state.bands.forEach((band, index) => {
      const figure = figures[index];
      if (!figure) return;
      const frequency = format(band.frequency), gain = gainText(band);
      if (figure.frequency.textContent !== frequency) figure.frequency.textContent = frequency;
      if (figure.gain.textContent !== gain) figure.gain.textContent = gain;
      figure.cell.dataset.focused = String(index === focusedIndex);
    });
  };

  const paint = (state: EqState): void => {
    if (points.childElementCount !== state.bands.length) rebuildBands(state);
    root.setAttribute("aria-disabled", String(state.disabled === true));
    empty.hidden = state.ready === true;
    const response = state.response ?? [];
    const curvePoints = response
      .map((point) => `${point.x * 100},${gainToY(point.gain) * 100}`)
      .join(" ");
    curve.setAttribute("points", curvePoints);
    // The area between the response and 0 dB: what the bands add above it and take below it.
    area.setAttribute("points", curvePoints ? `0,50 ${curvePoints} 100,50` : "");
    state.bands.forEach((band, index) => {
      const point = points.children[index] as SVGRectElement | undefined;
      point?.setAttribute("data-cx", String(frequencyToX(band.frequency) * 100));
      point?.setAttribute("data-cy", String(gainToY(band.gain ?? 0) * 100));
      const frequencyInput = inputs.querySelector<HTMLInputElement>(`input[data-i="${index}"][data-axis="frequency"]`);
      const gainInput = inputs.querySelector<HTMLInputElement>(`input[data-i="${index}"][data-axis="gain"]`);
      if (frequencyInput) {
        frequencyInput.value = String(frequencyToX(band.frequency));
        frequencyInput.setAttribute("aria-valuetext", `${Math.round(band.frequency)} hertz`);
        frequencyInput.disabled = state.disabled === true || band.disabled === true;
      }
      if (gainInput) {
        gainInput.value = String(1 - gainToY(band.gain ?? 0));
        gainInput.setAttribute("aria-valuetext", `${(band.gain ?? 0).toFixed(1)} decibels`);
        gainInput.disabled = state.disabled === true || band.disabled === true;
      }
    });
    roundPoints?.update();
    paintFocusAndReadout(state);
  };

  const onFocus = (event: FocusEvent): void => {
    if (destroyed) return;
    const target = (event.type === "focusin" ? event.target : event.relatedTarget) as HTMLInputElement | null;
    focusedInput = target?.nodeType === 1 && inputs.contains(target) && target.matches("input[data-axis]") ? target : undefined;
    try {
      paintFocusAndReadout(current);
    } catch (error) {
      report(error);
    }
  };
  inputs.addEventListener("focusin", onFocus);
  inputs.addEventListener("focusout", onFocus);
  cleanups.push(
    () => inputs.removeEventListener("focusin", onFocus),
    () => inputs.removeEventListener("focusout", onFocus),
  );

  // The old loop reported "did not stabilize" whenever it had used all 32
  // passes, including the case where the last of them settled cleanly. The
  // shared loop reports only when it gave up with a pass still pending.
  const updateLoop = createUpdateLoop({
    name: "Equalizer",
    pass: () => {
      try {
        const next = normalizeState(binding.snapshot());
        paint(next);
        current = next;
        lastGood = next;
      } catch (error) {
        report(error);
        try {
          paint(lastGood);
          current = lastGood;
        } catch {
          // Keep the last committed DOM if its formatter is also failing.
        }
      }
    },
    isCurrent: () => !destroyed && isCurrent(),
    report,
  });
  const update = (): void => updateLoop.run();

  const submit = (index: number, x: number, y: number): void => {
    if (!isCurrent() || current.disabled || current.bands[index]?.disabled) return;
    const previous = current.bands[index];
    if (!previous) return;
    const revision = (commandRevisions.get(index) ?? 0) + 1;
    commandRevisions.set(index, revision);
    const band = normalizeBand({
      ...previous,
      frequency: Math.round(xToFrequency(x)),
      gain: yToGain(y),
    });
    const bands = current.bands.map((entry, entryIndex) => entryIndex === index ? band : entry);
    const optimistic = {...current, bands};
    try {
      paint(optimistic);
      current = optimistic;
    } catch (error) {
      report(error);
      update();
      return;
    }
    if (!isCurrent() || commandRevisions.get(index) !== revision) return;
    let pending: Promise<void> | void;
    try {
      pending = binding.setBand(index, {
        frequency: band.frequency,
        gain: band.gain ?? 0,
      });
    } catch (error) {
      if (isCurrent() && commandRevisions.get(index) === revision) {
        commandRevisions.delete(index);
        update();
        report(error);
      }
      return;
    }
    void Promise.resolve(pending).then(
      () => {
        if (!isCurrent() || commandRevisions.get(index) !== revision) return;
        commandRevisions.delete(index);
        update();
      },
      (error) => {
        if (!isCurrent() || commandRevisions.get(index) !== revision) return;
        commandRevisions.delete(index);
        update();
        if (isCurrent()) report(error);
      },
    );
  };

  // The plot is measured once per press, not per move: reading layout between
  // the previous move's writes would force a synchronous reflow every event.
  let dragRect: {left: number; top: number; width: number; height: number} | undefined;
  const coordinates = (event: PointerEvent): {x: number; y: number} => {
    const rect = dragRect ?? svg.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1, 0),
      y: clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1, 0.5),
    };
  };

  const onPointerDown = (event: PointerEvent): void => {
    const rawIndex = (event.target as Element | null)?.getAttribute?.("data-i");
    if (rawIndex == null || pointerId !== undefined) return;
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || current.disabled || current.bands[index]?.disabled) return;
    pointerId = event.pointerId;
    dragIndex = index;
    points.children[index]?.classList.add("is-dragging");
    dragRect = svg.getBoundingClientRect();
    try {
      svg.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer.
    }
  };
  // One repaint, command and response recalculation per frame, however many
  // pointer events the frame received; a release commits the last position.
  const dragFrame = createDragFrame<{x: number; y: number}>(
    document.defaultView,
    ({x, y}) => {
      if (dragIndex >= 0) submit(dragIndex, x, y);
    },
    report,
  );
  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId || dragIndex < 0) return;
    dragFrame.schedule(coordinates(event));
  };
  const releasePointer = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    if (event.type === "pointerup") dragFrame.flush();
    dragFrame.cancel();
    dragRect = undefined;
    pointerId = undefined;
    points.children[dragIndex]?.classList.remove("is-dragging");
    dragIndex = -1;
    try {
      svg.releasePointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer.
    }
  };
  svg.addEventListener("pointerdown", onPointerDown);
  svg.addEventListener("pointermove", onPointerMove);
  svg.addEventListener("pointerup", releasePointer);
  svg.addEventListener("pointercancel", releasePointer);
  svg.addEventListener("lostpointercapture", releasePointer);
  cleanups.push(
    () => svg.removeEventListener("pointerdown", onPointerDown),
    () => svg.removeEventListener("pointermove", onPointerMove),
    () => svg.removeEventListener("pointerup", releasePointer),
    () => svg.removeEventListener("pointercancel", releasePointer),
    () => svg.removeEventListener("lostpointercapture", releasePointer),
  );

  const handle: MountedEqHandle = {
    element: root,
    svg,
    emptyElement: () => empty,
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      dragFrame.cancel();
      commandRevisions.clear();
      let firstError: unknown;
      let failed = false;
      try {
        roundPoints?.destroy();
      } catch (error) {
        failed = true;
        firstError = error;
      }
      roundPoints = undefined;
      for (const cleanup of cleanups.splice(0).reverse()) {
        try {
          cleanup();
        } catch (error) {
          if (!failed) {
            failed = true;
            firstError = error;
          }
        }
      }
      claim.release();
      root.remove();
      style?.remove();
      if (failed) report(firstError);
    },
  };
  // Claim the host before destroying the previous mount: its cleanup may mount
  // a replacement, and that replacement must win.
  const claim = claimHost(mountedEq, host, handle);
  claim.destroyPrevious();
  if (!claim.isCurrent()) return handle;

  host.append(...(style ? [style] : []), root);
  if (!claim.isCurrent()) {
    // A re-entrant mount took the host while this one was appending; leave it
    // exactly as that mount left it.
    root.remove();
    style?.remove();
    return handle;
  }
  const nextRoundPoints = keepSvgCirclesRound(
    svg,
    () => points.querySelectorAll<SVGRectElement>('.wui-eq__point'),
    {onError: report, radius: 4.5},
  );
  if (!claim.isCurrent()) {
    nextRoundPoints.destroy();
    return handle;
  }
  roundPoints = nextRoundPoints;
  try {
    update();
    if (binding.subscribe) cleanups.push(binding.subscribe(update));
    return handle;
  } catch (error) {
    handle.destroy();
    throw error;
  }
}
