import {installStyle, zeroSpecificity} from './internal/style';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {addClassNames, clamp, finite, setParts, partTokens} from './internal/dom';
import {followDrag, type Following} from './internal/drag';
import {componentSurfaceCss, controlBorderFallback, embeddedSurfaceDeclarations} from './internal/surface';
import {focusRing, surfaceHeight} from './internal/control';
const timelinePart = partTokens('timeline');
/** A span of a timeline: its `start` and `end` in the timeline's own unit. */
export interface TimelineRange {
  start: number;
  end: number;
}

/** A tick of a timeline's ruler: its `id`, `position`, `label` and `level` (a bar line is higher than a beat). */
export interface TimelineTick {
  id: string;
  position: number;
  label?: string;
  level?: 'major' | 'minor';
}

/** A region on a timeline's lane: its `id`, `start` and `end`, `label` and `color`, and whether it is `selected` or `disabled`. */
export interface TimelineRegion {
  id: string;
  start: number;
  /** Omit `end` to render a point marker instead of a ranged region. */
  end?: number;
  label?: string;
  color?: string;
  selected?: boolean;
  disabled?: boolean;
}

/**
 * What a `TimelineBinding`'s `snapshot()` gives to draw: `duration`,
 * `viewport`, `playhead`, `ticks`, `selection`, `loop`, `regions`, `snap` and
 * `disabled`.
 */
export interface TimelineState {
  duration: number;
  viewport?: TimelineRange;
  playhead?: number;
  /** Domain-provided non-uniform ticks. Falls back to an even numeric ruler. */
  ticks?: readonly TimelineTick[];
  selection?: TimelineRange;
  loop?: TimelineRange;
  regions: readonly TimelineRegion[];
  /** Positions an edit snaps to; the ticks' by default (DEC-145). */
  snap?: readonly number[];
  disabled?: boolean;
}

/** How a timeline selects a region: `additive` keeps what is selected already. */
export interface TimelineSelectOptions {
  additive: boolean;
}

/** Structural, domain-neutral state and commands consumed by the presenter. */
export interface TimelineBinding {
  snapshot(): TimelineState;
  seek?(position: number): Promise<void> | void;
  selectRegion?(
    id: string,
    options: TimelineSelectOptions,
  ): Promise<void> | void;
  /**
   * Edits of a region (DEC-145), each told once, on release: a drag of its
   * body moves it, a drag of an edge trims it, a double click splits it there.
   * A position snaps to the nearest of `snap` (the ticks by default) unless
   * Alt is held. Alt with an arrow key moves a focused region by the keyboard
   * step.
   */
  moveRegion?(id: string, start: number): Promise<void> | void;
  trimRegion?(id: string, start: number, end: number): Promise<void> | void;
  splitRegion?(id: string, at: number): Promise<void> | void;
  /** With it, a double click on the lane where no region is adds one at that position, snapped as an edit is. */
  addRegion?(at: number): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

/** Class names of your own for each node a timeline draws, by part, added beside its own. */
export interface TimelineClassNames {
  root?: string;
  ruler?: string;
  tick?: string;
  tickLabel?: string;
  lane?: string;
  /** The lines behind the regions, one at each tick of the ruler. */
  grid?: string;
  region?: string;
  marker?: string;
  label?: string;
  selection?: string;
  loop?: string;
  playhead?: string;
  seek?: string;
}

/** Part names of your own for each node a timeline draws, by part, added to its `part` attribute beside the names its style contract declares. */
export interface TimelineParts {
  root?: string;
  ruler?: string;
  tick?: string;
  tickLabel?: string;
  lane?: string;
  /** The lines behind the regions, one at each tick of the ruler. */
  grid?: string;
  region?: string;
  marker?: string;
  label?: string;
  selection?: string;
  loop?: string;
  playhead?: string;
  seek?: string;
}

/**
 * Options of `mountTimeline`: `label`, `majorStep`, `keyboardStep`,
 * `formatPosition()`, `classNames`, `parts`, `onError()`, `stylesheet`, `lane`
 * and `surface`.
 */
export interface TimelineOptions {
  label?: string;
  /** Fixed major-tick interval. By default a readable interval is derived. */
  majorStep?: number;
  /** Keyboard seek interval. Defaults to one quarter of the major interval. */
  keyboardStep?: number;
  formatPosition?: (position: number) => string;
  classNames?: TimelineClassNames;
  parts?: TimelineParts;
  onError?: (error: unknown) => void;
  /** Install the exported stylesheet into the host. Defaults to true. */
  stylesheet?: boolean;
  /**
   * `false` draws the ruler alone (DEC-138): no lane, regions, selection,
   * loop or seek control, and the playhead runs down the ruler. A view that
   * draws its own content under a ruler of bars, as a piano roll does, takes
   * it. Defaults to true.
   */
  lane?: boolean;
  /** Outer surface, or no frame, padding or background when a containing view owns them (DEC-138). Defaults to 'default'. */
  surface?: 'default' | 'none';
}

/** What `mountTimeline` returns: `element`, `ruler`, `lane`, `seek`, `regionElement()`, `update()` and `destroy()`. */
export interface TimelineHandle {
  readonly element: HTMLElement;
  readonly ruler: HTMLElement;
  readonly lane: HTMLElement;
  readonly seek: HTMLInputElement;
  regionElement(id: string): HTMLButtonElement | undefined;
  update(): void;
  destroy(): void;
}

/** Where a timeline is mounted: an element or a shadow root. */
export type TimelineHost = HTMLElement | ShadowRoot;

/** The stylesheet of the timeline entry's objects, at zero specificity; a mount installs it unless its `stylesheet` option is false. */
export const timelineStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
:host { display: block; }

.wui-timeline {
${componentSurfaceCss('timeline', {padding: '0'})}
  position: relative;
  display: grid;
  grid-template-rows: var(--wm-timeline-ruler-height, 1.65rem) minmax(${surfaceHeight('timeline-lane', 'sm')}, auto);
  min-width: 0;
  color: var(--wm-timeline-foreground, var(--wm-foreground, light-dark(#222, #ddd)));
  font: .75rem/1.2 var(--wm-font-family, var(--wm-font, system-ui, sans-serif));
  -webkit-user-select: none; user-select: none;
}

.wui-timeline[data-lane="false"] {
  grid-template-rows: var(--wm-timeline-ruler-height, 1.65rem);
}

.wui-timeline__ruler {
  position: relative;
  min-width: 0;
  overflow: hidden;
  border-bottom: var(--wm-line-width, 1px) solid var(--wm-timeline-border, ${controlBorderFallback});
  border-radius: var(--wm-timeline-radius, var(--wm-control-radius, 0)) var(--wm-timeline-radius, var(--wm-control-radius, 0)) 0 0;
  background: var(--wm-timeline-ruler-background, transparent);
  color: var(--wm-timeline-muted, var(--wm-foreground-muted, var(--wm-foreground, light-dark(#666, #aaa))));
}

/* The ruler alone (DEC-138) has no lane to be divided from. */
.wui-timeline[data-lane="false"] .wui-timeline__ruler {
  border-bottom: 0;
  border-radius: var(--wm-timeline-radius, var(--wm-control-radius, 0));
}

.wui-timeline__tick {
  position: absolute;
  inset-block: 0;
  width: 0;
  border-inline-start: var(--wm-line-width, 1px) solid var(--wm-grid-major, var(--wm-border, light-dark(#c8c8c8, #444)));
}

.wui-timeline__tick[data-level="minor"] {
  border-inline-start-color: var(--wm-grid-minor, var(--wm-border, light-dark(#dedede, #333)));
}

/* A tick that names its place runs the ruler's height; one that does not is short, clear of the labels (DEC-180). */
.wui-timeline__tick[data-label-visible="false"] {
  inset-block: 68% 0;
}

/* The frame draws the first place. */
.wui-timeline__tick[data-edge="true"],
.wui-timeline__line[data-edge="true"] {
  border-inline-start-color: transparent;
  background: none;
}

.wui-timeline__tick-label {
  position: absolute;
  inset-block-start: .3rem;
  left: .3rem;
  font: .6875rem/1.2 var(--wm-font-mono, ui-monospace, monospace);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.wui-timeline__lane {
  position: relative;
  min-width: 0;
  overflow: hidden;
  border-radius: 0 0 var(--wm-timeline-radius, var(--wm-control-radius, 0)) var(--wm-timeline-radius, var(--wm-control-radius, 0));
  background: var(--wm-timeline-background, var(--wm-surface, light-dark(#fff, #111)));
  touch-action: manipulation;
}

/* The lane's grid stands at the ruler's ticks (DEC-180): sparse dots, as a drawn control's grid is. */
.wui-timeline__grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.wui-timeline__line {
  position: absolute;
  inset-block: 0;
  width: var(--wm-line-width, 1px);
  background: repeating-linear-gradient(var(--wm-grid-major, var(--wm-border, light-dark(#c8c8c8, #444))) 0 1px, transparent 1px 4px);
}

.wui-timeline__line[data-level="minor"] {
  background: repeating-linear-gradient(var(--wm-grid-minor, var(--wm-border, light-dark(#dedede, #333))) 0 1px, transparent 1px 6px);
}

.wui-timeline__lane:focus-visible,
.wui-timeline:has(.wui-timeline__seek:focus-visible) .wui-timeline__lane,
.wui-timeline__region:focus-visible {
  z-index: 4;
  outline: ${focusRing('currentColor')};
  outline-offset: -2px;
}

.wui-timeline__region[data-colored="true"]:focus-visible,
.wui-timeline__region[aria-pressed="true"]:focus-visible {
  outline-offset: -4px;
}

.wui-timeline__region {
  appearance: none;
  position: absolute;
  inset-block: .55rem;
  box-sizing: border-box;
  min-width: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  /* A span of time is a faint block with a line over it (DEC-180); the hair clipped off its end parts it from the next. */
  box-shadow: inset 0 2px 0 var(--wm-timeline-region-border, var(--wm-foreground, light-dark(#111, #eee)));
  clip-path: inset(0 1px 0 0);
  border-radius: var(--wm-timeline-region-radius, var(--wm-control-radius, 0));
  background: var(--wui-timeline-region-color, var(--wm-timeline-region, var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c))));
  color: var(--wm-timeline-region-foreground, var(--wm-foreground, light-dark(#111, #eee)));
  cursor: pointer;
}

/* A finger drags it along the lane, and still scrolls the page up and down. */
.wui-timeline__region[data-editable="true"] { touch-action: pan-y; }

/* A region the caller colours keeps its colour, with the ink that reads on it. */
.wui-timeline__region[data-colored="true"] {
  box-shadow: inset 0 2px 0 color-mix(in srgb, var(--wui-timeline-region-color) 70%, #000);
  color: var(--wm-timeline-region-selected-foreground, var(--wm-accent-foreground, light-dark(#fff, #111)));
}

.wui-timeline__marker {
  min-width: 2px;
}

/* Neither a mark a few pixels wide nor the outline of the focus gives up its end. */
.wui-timeline__marker,
.wui-timeline__region:focus-visible {
  clip-path: none;
}

/* The current region is inverted. */
.wui-timeline__region[aria-pressed="true"] {
  background: var(--wui-timeline-region-color, var(--wm-timeline-region-selected, var(--wm-accent, light-dark(#111, #eee))));
  color: var(--wm-timeline-region-selected-foreground, var(--wm-accent-foreground, light-dark(#fff, #111)));
  box-shadow: inset 0 2px 0 var(--wm-selection, var(--wm-foreground, light-dark(#111, #eee)));
}

.wui-timeline__region:disabled {
  cursor: default;
  opacity: .5;
}

.wui-timeline__region-label {
  display: block;
  overflow: hidden;
  padding: .3rem .45rem;
  text-align: start;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wui-timeline__selection {
  position: absolute;
  z-index: 2;
  inset-block: 0;
  border-inline: var(--wm-line-width, 1px) solid var(--wm-selection, var(--wm-foreground, light-dark(#111, #eee)));
  background: var(--wm-selection-fill, rgba(127, 127, 127, .18));
  pointer-events: none;
}

.wui-timeline__loop {
  position: absolute;
  z-index: 1;
  inset-block: 0;
  border-inline: 2px solid var(--wm-loop, #2f8f5b);
  background: color-mix(in srgb, var(--wm-loop, #2f8f5b) 12%, transparent);
  pointer-events: none;
}

.wui-timeline__playhead {
  position: absolute;
  z-index: 3;
  inset-block: 0;
  width: var(--wm-timeline-playhead-width, 1px);
  background: var(--wm-playhead, #c0392b);
  pointer-events: none;
  transform: translateX(-50%);
}

/* What plays is a small square on its line, as on a drawn curve. */
.wui-timeline__playhead::before {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  width: 5px;
  height: 5px;
  background: inherit;
  transform: translateX(-50%);
}

.wui-timeline__seek {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (forced-colors: active) {
  .wui-timeline__region {
    outline: 1px solid CanvasText;
    outline-offset: -1px;
  }

  .wui-timeline__region[aria-pressed="true"],
  .wui-timeline__region:focus-visible {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }

  /* A playhead is all ground, which forced colours take away unless it is a colour of the system. */
  .wui-timeline__playhead,
  .wui-timeline__playhead::before {
    background: Highlight;
  }
}
`);

const mountedTimelines = new WeakMap<TimelineHost, TimelineHandle>();

function niceStep(span: number): number {
  const rough = Math.max(Number.EPSILON, span / 8);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  const multiplier = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return multiplier * magnitude;
}

function defaultFormatPosition(position: number): string {
  const absolute = Math.abs(position);
  if (absolute >= 100) return position.toFixed(0);
  if (absolute >= 10) return position.toFixed(1).replace(/\.0$/, '');
  return position.toFixed(2).replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1');
}

function normalizeRange(
  range: TimelineRange | undefined,
  minimum: number,
  maximum: number,
): TimelineRange | undefined {
  if (!range) return undefined;
  const start = clamp(finite(range.start, minimum), minimum, maximum);
  const end = clamp(finite(range.end, start), minimum, maximum);
  return end > start ? {start, end} : undefined;
}

/**
 * Mount a domain-neutral ruler, region lane, selection and playhead.
 *
 * The presenter borrows `binding`. It owns only its DOM, listeners and
 * subscription, and never owns timeline models, players or renderers.
 */
export function mountTimeline(
  host: TimelineHost,
  binding: TimelineBinding,
  options: TimelineOptions = {},
): TimelineHandle {

  const document = host.ownerDocument;
  const view = document.defaultView;
  const style = installStyle(document, 'timeline', timelineStyle, options.stylesheet);

  const laneShown = options.lane !== false;
  const root = document.createElement('div');
  root.className = 'wui-timeline';
  if (!laneShown) root.dataset.lane = 'false';
  if (options.surface === 'none') for (const [property, value] of Object.entries(embeddedSurfaceDeclarations)) root.style.setProperty(property, value);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', options.label ?? 'Timeline');
  addClassNames(root, options.classNames?.root);
  setParts(root, timelinePart('root'), options.parts?.root);

  const ruler = document.createElement('div');
  ruler.className = 'wui-timeline__ruler';
  ruler.setAttribute('aria-hidden', 'true');
  addClassNames(ruler, options.classNames?.ruler);
  setParts(ruler, timelinePart('ruler'), options.parts?.ruler);

  const lane = document.createElement('div');
  lane.className = 'wui-timeline__lane';
  addClassNames(lane, options.classNames?.lane);
  setParts(lane, timelinePart('lane'), options.parts?.lane);

  // The grid the regions lie on, one line for each tick of the ruler.
  const gridLines = document.createElement('div');
  gridLines.className = 'wui-timeline__grid';
  gridLines.setAttribute('aria-hidden', 'true');
  addClassNames(gridLines, options.classNames?.grid);
  setParts(gridLines, timelinePart('grid'), options.parts?.grid);
  if (laneShown) lane.append(gridLines);

  const selection = document.createElement('div');
  selection.className = 'wui-timeline__selection';
  selection.setAttribute('aria-hidden', 'true');
  addClassNames(selection, options.classNames?.selection);
  setParts(selection, timelinePart('selection'), options.parts?.selection);

  const loop = document.createElement('div');
  loop.className = 'wui-timeline__loop';
  loop.setAttribute('aria-hidden', 'true');
  addClassNames(loop, options.classNames?.loop);
  setParts(loop, timelinePart('loop'), options.parts?.loop);

  const playhead = document.createElement('div');
  playhead.className = 'wui-timeline__playhead';
  playhead.setAttribute('aria-hidden', 'true');
  addClassNames(playhead, options.classNames?.playhead);
  setParts(playhead, timelinePart('playhead'), options.parts?.playhead);

  const seek = document.createElement('input');
  seek.type = 'range';
  seek.className = 'wui-timeline__seek';
  seek.setAttribute('aria-label', `${options.label ?? 'Timeline'} playhead`);
  addClassNames(seek, options.classNames?.seek);
  setParts(seek, timelinePart('seek'), options.parts?.seek);

  // The ruler alone carries the playhead; with a lane, the lane does, under the seek control.
  if (laneShown) root.append(ruler, seek, lane);
  else root.append(ruler);

  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  let animationFrame: number | undefined;
  let viewport: TimelineRange = {start: 0, end: 1};
  let duration = 1;
  let majorStep = 1;
  let rulerSignature = '';
  let resizeObserver: ResizeObserver | undefined;
  let rulerLabels: Array<{tick: HTMLElement; label: HTMLElement; position: number; fraction: number; major: boolean}> = [];
  let regionSignature = '';
  /** What the options ask a key to move by. A step that is not above zero is none. */
  const keyboardStep = Number.isFinite(options.keyboardStep) && options.keyboardStep! > 0 ? options.keyboardStep : undefined;
  /** A region or a marker in the lane, where the binding has it and, while it is dragged, where the drag has it. */
  interface PlacedRegion {
    readonly button: HTMLButtonElement;
    readonly label: HTMLElement;
    marker: boolean;
    start: number;
    end: number;
    moved?: {start: number; end: number};
    readonly drag: Following;
  }
  /** What is in the lane, by its id. It keeps its button while it is there, and with it the finger and the focus that are on it. */
  const placed = new Map<string, PlacedRegion>();

  const reportError = createErrorSink(options.onError);

  const positionPercent = (position: number): number =>
    ((clamp(position, viewport.start, viewport.end) - viewport.start) /
      (viewport.end - viewport.start)) * 100;

  let scheduleUpdate = (): void => {};

  const runCommand = (command: () => Promise<void> | void): void => {
    try {
      void Promise.resolve(command()).then(scheduleUpdate).catch((error) => {
        reportError(error);
        scheduleUpdate();
      });
    } catch (error) {
      reportError(error);
      scheduleUpdate();
    }
  };

  const layoutRulerLabels = (): void => {
    if (destroyed) return;
    const width = ruler.clientWidth;
    const inset = 4;
    const gap = 8;
    // Read all widths before changing placement. Visibility keeps hidden
    // labels measurable, so widening a container can restore the full ruler.
    const candidates = rulerLabels.map((entry) => {
      const measured = entry.label.getBoundingClientRect().width;
      const labelWidth = measured || (entry.label.textContent?.length ?? 0) * 7;
      const x = entry.fraction * width;
      const left = Math.max(inset, Math.min(x + inset, width - inset - labelWidth));
      return {...entry, x, left, right: left + labelWidth, labelWidth};
    }).sort((a, b) => a.fraction - b.fraction);
    const major = candidates.filter((entry) => entry.major);
    const minor = candidates.filter((entry) => !entry.major);
    // Preserve the major endpoints first, then pack other major labels before
    // minor ones. All tick lines and original label strings remain in the DOM.
    const endpointsFirst = <T>(items: T[]): T[] => items.length < 2
      ? items : [items[0]!, items[items.length - 1]!, ...items.slice(1, -1)];
    const selected = new Set<HTMLElement>();
    const occupied: Array<{left: number; right: number}> = [];
    for (const entry of [...endpointsFirst(major), ...endpointsFirst(minor)]) {
      if (!entry.label.textContent || width <= inset * 2 || entry.labelWidth > width - inset * 2) continue;
      if (occupied.some((other) => entry.left < other.right + gap && entry.right + gap > other.left)) continue;
      selected.add(entry.label);
      occupied.push(entry);
    }
    for (const entry of candidates) {
      const shown = selected.has(entry.label);
      entry.label.style.visibility = shown ? 'visible' : 'hidden';
      entry.label.style.left = `${entry.left - entry.x}px`;
      entry.tick.dataset.labelVisible = String(shown);
    }
  };

  const observeRuler = (): void => {
    resizeObserver?.observe(ruler);
    for (const entry of rulerLabels) resizeObserver?.observe(entry.label);
  };

  const renderRuler = (state: TimelineState): void => {
    const tickNodes: HTMLElement[] = [];
    const lineNodes: HTMLElement[] = [];
    const formatPosition = options.formatPosition ?? defaultFormatPosition;
    const tickState: TimelineTick[] = [];

    if (state.ticks !== undefined) {
      const ids = new Set<string>();
      for (const candidate of state.ticks) {
        if (!candidate.id || ids.has(candidate.id)) continue;
        const position = finite(candidate.position, Number.NaN);
        if (!Number.isFinite(position)) continue;
        if (position < viewport.start || position > viewport.end) continue;
        ids.add(candidate.id);
        tickState.push({...candidate, position});
      }
    } else {
      const first = Math.ceil(viewport.start / majorStep) * majorStep;
      const epsilon = majorStep / 1000;
      for (
        let position = first, count = 0;
        position <= viewport.end + epsilon && count < 200;
        position += majorStep, count += 1
      ) {
        tickState.push({
          id: `auto-${count}`,
          position,
          level: 'major',
        });
      }
    }

    resizeObserver?.disconnect();
    rulerLabels = [];
    for (const item of tickState) {
      const tick = document.createElement('span');
      tick.className = 'wui-timeline__tick';
      tick.dataset.tickId = item.id;
      tick.dataset.level = item.level ?? 'major';
      tick.style.left = `${positionPercent(item.position)}%`;
      const edge = positionPercent(item.position) === 0;
      if (edge) tick.dataset.edge = 'true';
      addClassNames(tick, options.classNames?.tick);
      setParts(tick, timelinePart('tick'), options.parts?.tick);

      if (laneShown) {
        const line = document.createElement('span');
        line.className = 'wui-timeline__line';
        setParts(line, timelinePart('line'));
        line.dataset.level = tick.dataset.level;
        line.style.left = tick.style.left;
        if (edge) line.dataset.edge = 'true';
        lineNodes.push(line);
      }

      const label = document.createElement('span');
      label.className = 'wui-timeline__tick-label';
      label.textContent = item.label ?? formatPosition(item.position);
      tick.title = label.textContent;
      addClassNames(label, options.classNames?.tickLabel);
      setParts(label, timelinePart('tick-label'), options.parts?.tickLabel);
      tick.append(label);
      tickNodes.push(tick);
      rulerLabels.push({tick, label, position: item.position, fraction: positionPercent(item.position) / 100, major: item.level !== 'minor'});
    }

    ruler.replaceChildren(...tickNodes);
    gridLines.replaceChildren(...lineNodes);
    layoutRulerLabels();
    observeRuler();
  };

  // --- editing regions (DEC-145) --------------------------------------------------------------
  /** A drag has just ended. The click that comes with it is no press of what the pointer is over: the region, or in Safari the lane. */
  let dragged = false;
  lane.addEventListener('click', event => { if (dragged) event.stopPropagation(); }, true);
  const positionAtClient = (clientX: number): number => {
    const bounds = lane.getBoundingClientRect();
    const width = bounds.width || lane.clientWidth;
    if (!(width > 0)) return viewport.start;
    return viewport.start + clamp((clientX - bounds.left) / width, 0, 1) * (viewport.end - viewport.start);
  };
  const snapped = (position: number, free: boolean): number => {
    if (free) return position;
    const state = binding.snapshot();
    const lines = state.snap ?? (state.ticks ?? []).map(tick => tick.position);
    let best = position, distance = Number.POSITIVE_INFINITY;
    for (const line of lines) { const gap = Math.abs(line - position); if (gap < distance) { distance = gap; best = line; } }
    return best;
  };
  const EDGE = 6;
  const place = (region: PlacedRegion): void => {
    const {start, end} = region.moved ?? region, left = positionPercent(start);
    region.button.style.left = `${left}%`;
    region.button.style.width = region.marker ? 'var(--wm-timeline-marker-width, 2px)' : `${positionPercent(end) - left}%`;
  };
  const createRegion = (id: string): PlacedRegion => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.regionId = id;
    const label = document.createElement('span');
    label.className = 'wui-timeline__region-label';
    addClassNames(label, options.classNames?.label);
    setParts(label, timelinePart('label'), options.parts?.label);
    button.append(label);

    const drag = followDrag(button, press => {
      if (button.disabled || region.marker) return undefined;
      const rect = button.getBoundingClientRect();
      const mode = binding.trimRegion && press.clientX - rect.left < EDGE ? 'start' : binding.trimRegion && rect.right - press.clientX < EDGE ? 'end' : binding.moveRegion ? 'move' : undefined;
      if (!mode) return undefined;
      const {start, end} = region, from = positionAtClient(press.clientX);
      return {
        move: event => {
          // A click may tremble by less than that.
          if (!region.moved && Math.abs(event.clientX - press.clientX) < 3) return;
          const delta = positionAtClient(event.clientX) - from, free = event.altKey;
          if (mode === 'move') { const moved = Math.max(0, snapped(start + delta, free)); region.moved = {start: moved, end: moved + end - start}; }
          else if (mode === 'start') region.moved = {start: clamp(snapped(start + delta, free), 0, end - 1e-3), end};
          else region.moved = {start, end: clamp(snapped(end + delta, free), start + 1e-3, duration)};
          place(region);
        },
        end: event => {
          const {moved} = region;
          region.moved = undefined;
          if (!moved) return;
          if (event?.type !== 'pointerup') { place(region); return; }
          // It stays where it was dropped until the next update, which draws it where the binding has it.
          regionSignature = '';
          dragged = true;
          setTimeout(() => { dragged = false; });
          if (mode === 'move') runCommand(() => binding.moveRegion?.(id, moved.start));
          else runCommand(() => binding.trimRegion?.(id, moved.start, moved.end));
        },
      };
    });
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (!binding.selectRegion || button.disabled) return;
      // Safari does not focus a button that is clicked: the keys that act on what is selected would go past it.
      button.focus({preventScroll: true});
      runCommand(() => binding.selectRegion!(id, {additive: event.metaKey || event.ctrlKey}));
    });
    button.addEventListener('dblclick', event => {
      if (region.marker || !binding.splitRegion) return;
      event.stopPropagation();
      const at = snapped(positionAtClient(event.clientX), event.altKey);
      runCommand(() => binding.splitRegion!(id, at));
    });
    button.addEventListener('keydown', event => {
      if (region.marker || !event.altKey || !binding.moveRegion || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
      event.preventDefault();
      const step = keyboardStep ?? (viewport.end - viewport.start) / 32;
      runCommand(() => binding.moveRegion!(id, Math.max(0, region.start + (event.key === 'ArrowLeft' ? -step : step))));
    });
    const region: PlacedRegion = {button, label, marker: false, start: 0, end: 0, drag};
    return region;
  };

  const renderRegions = (state: TimelineState): void => {
    const shown = new Set<PlacedRegion>();
    const ids = new Set<string>();

    for (const region of state.regions ?? []) {
      if (!region.id || ids.has(region.id)) continue;
      ids.add(region.id);

      const start = clamp(finite(region.start), 0, duration);
      const marker = region.end === undefined;
      const end = marker
        ? start
        : clamp(finite(region.end, start), 0, duration);
      const visibleStart = Math.max(start, viewport.start);
      const visibleEnd = Math.min(end, viewport.end);
      if (marker) {
        if (start < viewport.start || start > viewport.end) continue;
      } else if (visibleEnd <= visibleStart) {
        continue;
      }

      let item = placed.get(region.id);
      if (!item) placed.set(region.id, item = createRegion(region.id));
      shown.add(item);
      const {button, label} = item;
      item.marker = marker;
      item.start = start;
      item.end = end;
      place(item);
      button.className = `wui-timeline__region${marker ? ' wui-timeline__marker' : ''}`;
      button.dataset.kind = marker ? 'marker' : 'region';
      if (region.color) {
        button.style.setProperty('--wui-timeline-region-color', region.color);
        button.dataset.colored = 'true';
      } else {
        button.style.removeProperty('--wui-timeline-region-color');
        delete button.dataset.colored;
      }
      const editable = !marker && (binding.moveRegion !== undefined || binding.trimRegion !== undefined || binding.splitRegion !== undefined);
      button.disabled =
        state.disabled === true ||
        region.disabled === true ||
        (binding.selectRegion === undefined && !editable);
      if (button.disabled) item.drag.letGo();
      if (editable) button.dataset.editable = 'true'; else delete button.dataset.editable;
      button.setAttribute('aria-pressed', String(region.selected === true));
      button.setAttribute(
        'aria-label',
        region.label ?? `${marker ? 'Marker' : 'Region'} ${region.id}`,
      );
      addClassNames(button, options.classNames?.region);
      if (marker) addClassNames(button, options.classNames?.marker);
      setParts(
        button,
        marker ? `${timelinePart('region')} marker` : timelinePart('region'),
        [
          options.parts?.region,
          marker ? options.parts?.marker : undefined,
        ].filter(Boolean).join(' '),
      );

      label.textContent = region.label ?? region.id;
    }

    for (const [id, item] of placed) {
      if (shown.has(item)) continue;
      item.drag.stop();
      item.button.remove();
      placed.delete(id);
    }
    const focused = [...shown].find(({button}) => button.matches(':focus'));
    let last: Element = gridLines;
    for (const {button} of shown) {
      if (last.nextElementSibling !== button) last.after(button);
      last = button;
    }
    // One that changes places with another can lose the focus on the way.
    if (focused && !focused.button.matches(':focus')) focused.button.focus({preventScroll: true});
  };

  const update = (): void => {
    if (destroyed) return;

    try {
      const state = binding.snapshot();
      duration = Math.max(Number.EPSILON, finite(state.duration, 1));
      viewport = normalizeRange(state.viewport, 0, duration) ?? {
        start: 0,
        end: duration,
      };
      const derivedStep = niceStep(viewport.end - viewport.start);
      majorStep =
        typeof options.majorStep === 'number' &&
        Number.isFinite(options.majorStep) &&
        options.majorStep > 0
          ? options.majorStep
          : derivedStep;

      const nextRulerSignature = JSON.stringify({
        viewport,
        majorStep,
        ticks: state.ticks?.map((tick) => [
          tick.id,
          tick.position,
          tick.label,
          tick.level,
        ]),
      });
      if (nextRulerSignature !== rulerSignature) {
        renderRuler(state);
        rulerSignature = nextRulerSignature;
      }

      const nextRegionSignature = JSON.stringify({
        duration,
        viewport,
        disabled: state.disabled === true,
        selectable: binding.selectRegion !== undefined,
        regions: (state.regions ?? []).map((region) => [
          region.id,
          region.start,
          region.end,
          region.label,
          region.color,
          region.selected,
          region.disabled,
        ]),
      });
      if (nextRegionSignature !== regionSignature) {
        renderRegions(state);
        regionSignature = nextRegionSignature;
      }

      const normalizedLoop = normalizeRange(
        state.loop,
        viewport.start,
        viewport.end,
      );
      if (normalizedLoop) {
        loop.hidden = false;
        loop.style.left = `${positionPercent(normalizedLoop.start)}%`;
        loop.style.width = `${positionPercent(normalizedLoop.end) - positionPercent(normalizedLoop.start)}%`;
        lane.append(loop);
      } else {
        loop.hidden = true;
        loop.remove();
      }

      const normalizedSelection = normalizeRange(
        state.selection,
        viewport.start,
        viewport.end,
      );
      if (normalizedSelection) {
        selection.hidden = false;
        selection.style.left = `${positionPercent(normalizedSelection.start)}%`;
        selection.style.width = `${positionPercent(normalizedSelection.end) - positionPercent(normalizedSelection.start)}%`;
        lane.append(selection);
      } else {
        selection.hidden = true;
        selection.remove();
      }

      const rawPlayhead = finite(state.playhead, 0);
      const playheadVisible =
        rawPlayhead >= viewport.start && rawPlayhead <= viewport.end;
      playhead.hidden = !playheadVisible;
      if (playheadVisible) {
        playhead.style.left = `${positionPercent(rawPlayhead)}%`;
        (laneShown ? lane : ruler).append(playhead);
      } else {
        playhead.remove();
      }

      if (binding.seek) {
        const position = clamp(rawPlayhead, viewport.start, viewport.end);
        seek.hidden = false;
        seek.disabled = state.disabled === true;
        seek.min = String(viewport.start);
        seek.max = String(viewport.end);
        seek.step = String(keyboardStep ?? majorStep / 4);
        seek.value = String(position);
        seek.setAttribute(
          'aria-valuetext',
          (options.formatPosition ?? defaultFormatPosition)(position),
        );
      } else {
        seek.hidden = true;
        seek.disabled = true;
        seek.removeAttribute('aria-valuetext');
      }
    } catch (error) {
      reportError(error);
    }
  };

  scheduleUpdate = (): void => {
    if (destroyed || animationFrame !== undefined) return;
    const view = document.defaultView;
    if (!view?.requestAnimationFrame) {
      update();
      return;
    }
    animationFrame = view.requestAnimationFrame(() => {
      animationFrame = undefined;
      update();
    });
  };

  // A double click where no region is adds one there (a region's own double click splits it and stops here).
  lane.addEventListener('dblclick', (event) => {
    if (!binding.addRegion || event.target !== lane) return;
    const at = snapped(positionAtClient(event.clientX), event.altKey);
    runCommand(() => binding.addRegion!(at));
  });

  const seekAtPointer = (event: MouseEvent) => {
    if (!binding.seek || seek.disabled) return;
    const surface = event.currentTarget === ruler ? ruler : lane;
    // A label is offset from its line. Clicking either names the same instant.
    if (surface === ruler) {
      const entry = rulerLabels.find(({tick}) => tick.contains(event.target as Node));
      if (entry) return runCommand(() => binding.seek!(entry.position));
    }
    const bounds = surface.getBoundingClientRect();
    const width = bounds.width || surface.clientWidth;
    if (!(width > 0)) return;
    const fraction = clamp((event.clientX - bounds.left) / width, 0, 1);
    runCommand(() =>
      binding.seek!(viewport.start + fraction * (viewport.end - viewport.start)),
    );
  };
  lane.addEventListener('click', seekAtPointer);
  if (laneShown) ruler.addEventListener('click', seekAtPointer);

  seek.addEventListener('input', () => {
    if (!binding.seek || seek.disabled) return;
    runCommand(() => binding.seek!(finite(seek.valueAsNumber, viewport.start)));
  });

  const handle: TimelineHandle = {
    element: root,
    ruler,
    lane,
    seek,
    regionElement(id: string): HTMLButtonElement | undefined {
      return placed.get(id)?.button;
    },
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      for (const {drag} of placed.values()) drag.stop();
      resizeObserver?.disconnect();
      resizeObserver = undefined;
      view?.removeEventListener('resize', layoutRulerLabels);
      try {
        unsubscribe?.();
      } catch (error) {
        reportError(error);
      }
      if (animationFrame !== undefined) {
        document.defaultView?.cancelAnimationFrame?.(animationFrame);
        animationFrame = undefined;
      }
      claim.release();
      root.remove();
      style?.remove();
    },
  };

  // Claim the host before destroying the previous timeline: its cleanup may
  // mount a replacement, and that replacement must win.
  const claim = claimHost(mountedTimelines, host, handle);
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
  update();
  if (destroyed || !claim.isCurrent()) return handle;
  const ResizeObserverClass = view?.ResizeObserver;
  if (ResizeObserverClass) {
    try {
      resizeObserver = new ResizeObserverClass(layoutRulerLabels);
      observeRuler();
    } catch (error) {
      resizeObserver?.disconnect();
      resizeObserver = undefined;
      reportError(error);
    }
  }
  if (!resizeObserver) view?.addEventListener('resize', layoutRulerLabels);
  if (binding.subscribe) {
    try {
      const stop = binding.subscribe(scheduleUpdate);
      if (destroyed) stop();
      else unsubscribe = stop;
    } catch (error) {
      reportError(error);
    }
  }
  return handle;
}
