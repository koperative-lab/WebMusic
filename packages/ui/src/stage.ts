import {installStyle, zeroSpecificity} from './internal/style';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {finitePositive, addClassNames, setParts, partTokens} from './internal/dom';
import {endsEarlier, followLift} from './internal/drag';
import {mountStatus, type StatusHandle, type StatusState} from './status';
import {componentSurfaceCss} from './internal/surface';
import {focusRing} from './internal/control';
import {hiddenScrollbarCss} from './internal/icons';
import {letTabLeave} from './internal/tab';
import {onPixelRatioChange} from './internal/canvas-ink';
export {colorWatch, onColorChange, onPixelRatioChange} from './internal/canvas-ink';
export {focusedIn, letTabLeave} from './internal/tab';
export {
  DISPLAY_FRAME_LEAST,
  DISPLAY_ROLES,
  DISPLAY_SIZES,
  defaultDisplayPalette,
  displayFrameStyle,
  displayFrameStyleContract,
  mountDisplayFrame,
  parseDisplayColor,
  type DisplayBox,
  type DisplayFrameContractOptions,
  type DisplayFrameHandle,
  type DisplayFrameOptions,
  type DisplayPalette,
  type DisplayRGB,
  type DisplayRole,
  type DisplaySize,
  type DisplayTheme,
} from './internal/display-frame';
export {
  PLOT_CAP,
  PLOT_HEAD,
  drawPlayhead,
  drawPlotColumn,
  drawPlotGrid,
  drawPlotHead,
  drawPlotRungs,
  monotoneBetween,
  stylePlayhead,
  type PlotColumnPaint,
  type PlotLine,
  type PlotRungs,
} from './internal/plot-marks';
const stagePart = partTokens('stage');
const canvasStagePart = partTokens('canvas-stage');

/** The binding `mountStage` takes: `render()` and `subscribe()`. */
export interface StageBinding {
  render(surface: HTMLElement): void | (() => void);
  subscribe?(notify: () => void): () => void;
}

/** Options of `mountStage`: `label`, `fill`, `surfaceMinWidth`, `background`, `overflow`, `classNames`, `parts`, `onError()` and `stylesheet`. */
export interface StageOptions {
  label?: string;
  /** Fill a host with a definite height; the default stage remains content-sized. */
  fill?: boolean;
  /** Minimum readable width of the inner surface, as a CSS length. Defaults to 0. */
  surfaceMinWidth?: string;
  /** CSS background color of the viewport; omitted values preserve the stage theme. */
  background?: string;
  /**
   * How the stage crops content that exceeds it. Defaults to `hidden`, the same
   * value `--wm-stage-overflow` resolves to.
   *
   * This exists because scrolling is a mounting decision, not a theme: an
   * element that needs a scrollable stage was writing the kit's own custom
   * property onto itself to get one, which coupled it to a token name it does
   * not own.
   */
  overflow?: 'hidden' | 'auto' | 'visible' | 'clip' | 'scroll';
  classNames?: StageClassNames;
  parts?: StageParts;
  onError?: (error: unknown) => void;
  /** Install the exported stylesheet into the host. Defaults to true. */
  stylesheet?: boolean;
}

/** Class names of your own for each node a stage draws, by part, added beside its own. */
export interface StageClassNames {
  root?: string;
  surface?: string;
}

/** Part names of your own for each node a stage draws, by part, added to its `part` attribute beside the names its style contract declares. */
export interface StageParts {
  root?: string;
  surface?: string;
}

/** What `mountStage` returns: `element`, `surface`, `update()` and `destroy()`. */
export interface StageHandle {
  element: HTMLElement;
  surface: HTMLElement;
  update(): void;
  destroy(): void;
}

/** Options of `mountScrollRegion`: `label`, `hideScrollbar` and `stylesheet`. */
export interface ScrollRegionOptions {
  /** Accessible region name. Existing authored role/name attributes are preserved. */
  label?: string;
  /** Hide native scrollbar chrome without changing scrolling or keyboard focus. Defaults to false. */
  hideScrollbar?: boolean;
  /** Install the region's own rules, for its outline and its hidden scrollbar. Defaults to true; with false your stylesheet draws both. */
  stylesheet?: boolean;
}

/** What `mountScrollRegion` returns: `element` and `destroy()`. */
export interface ScrollRegionHandle {
  readonly element: HTMLElement;
  /** Restore only presenter-owned attributes/styles that the application has not changed. */
  destroy(): void;
}

/** Numeric state exposed by a domain-neutral slider drawn on an arbitrary surface. */
export interface SurfaceSliderState {
  minimum: number;
  maximum: number;
  value: number;
  disabled?: boolean;
}

/** Pointer geometry supplied to a surface slider's domain hit-test. */
export interface SurfaceSliderPoint {
  clientX: number;
  clientY: number;
  /** CSS-pixel position relative to the configured pointer surface. */
  x: number;
  /** CSS-pixel position relative to the configured pointer surface. */
  y: number;
  pointerId?: number;
  rect: DOMRectReadOnly;
  surface: HTMLElement;
  /** Stable press origin and CSS-pixel travel for the active pointer gesture. */
  gesture?: Readonly<{
    startClientX: number;
    startClientY: number;
    startValue: number;
    deltaX: number;
    deltaY: number;
    moved: boolean;
  }>;
}

/** The binding `mountSurfaceSlider` takes: `snapshot()`, `gesture()`, `valueAt()`, `commit()`, `preview()` and `subscribe()`. */
export interface SurfaceSliderBinding {
  snapshot(): SurfaceSliderState;
  /** Start precedes pointer commands; end follows the final commit; cancel drops pending work. */
  gesture?(phase: 'start' | 'end' | 'cancel'): void;
  /** Convert presenter-owned pointer geometry into a domain value. */
  valueAt(point: SurfaceSliderPoint): number;
  /** Commit one pointer or keyboard value back to the domain owner. */
  commit(value: number): void;
  /**
   * Paint an in-flight drag without committing it. Supplied together with
   * `commitOn: 'release'`, this is what lets a seek bar follow the pointer and
   * issue exactly one seek when the pointer is released.
   */
  preview?(value: number): void;
  subscribe?(notify: () => void): () => void;
}

/**
 * Options of `mountSurfaceSlider`: `label`, `orientation`, `pointerTarget`,
 * `pointerMode`, `cursor`, `dragCursor`, `keyboardStep`, `keyboardPage`,
 * `commitOn`, `formatValue()` and `onError()`.
 */
export interface SurfaceSliderOptions {
  label?: string;
  orientation?: 'horizontal' | 'vertical';
  /**
   * Pointer listeners and capture live here while role, focus and ARIA live on
   * the mounted element. Defaults to the mounted element.
   */
  pointerTarget?: HTMLElement;
  /**
   * `absolute` retains press/move seeking. `drag` waits for 4 CSS pixels of
   * travel before continuous updates; a stationary release still acts as a
   * click. `click` commits only a stationary release. `none` retains keyboard
   * and ARIA while installing no pointer interaction. Default `absolute`.
   */
  pointerMode?: 'absolute' | 'drag' | 'click' | 'none';
  /** Optional idle pointer cursor; restored conditionally when the presenter releases the surface. */
  cursor?: string;
  /** Optional cursor while a pointer gesture is active, such as `grabbing`. */
  dragCursor?: string;
  /**
   * Arrow-key step. The callback receives the keyboard event as well as the
   * state, so a modifier can select a coarser step — `Shift` for a long seek,
   * for instance.
   */
  keyboardStep?: number | ((state: Readonly<SurfaceSliderState>, event: KeyboardEvent) => number);
  /**
   * What Page Up and Page Down move by. Defaults to a tenth of the range, as
   * in a native range, and never less than an arrow key moves.
   */
  keyboardPage?: number | ((state: Readonly<SurfaceSliderState>, event: KeyboardEvent) => number);
  /**
   * When a pointer drag reaches the domain. `move` (the default) commits every
   * position; `release` previews the drag and commits once, on pointerup.
   */
  commitOn?: 'move' | 'release';
  formatValue?: (value: number, state: Readonly<SurfaceSliderState>) => string | undefined;
  onError?: (error: unknown) => void;
}

/** What `mountSurfaceSlider` returns: `element`, `surface`, `update()`, `cancelGesture()` and `destroy()`. */
export interface SurfaceSliderHandle {
  element: HTMLElement;
  surface: HTMLElement;
  update(): void;
  /** Cancel the active pointer gesture without committing pending preview. */
  cancelGesture(): void;
  destroy(): void;
}

/**
 * What a canvas stage hands its `draw()` each frame: the 2D `context` and
 * `canvas`, their CSS `width` and `height`, the `pixelRatio` and the `time`.
 */
export interface CanvasStageFrame {
  context: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  /** Canvas width in CSS pixels. */
  width: number;
  /** Canvas height in CSS pixels. */
  height: number;
  pixelRatio: number;
  /** Frame time in milliseconds, using the owning window's clock when available. */
  time: number;
}

/** The binding `mountCanvasStage` takes: `draw()`, `status()` and `subscribe()`. */
export interface CanvasStageBinding {
  draw(frame: CanvasStageFrame): void;
  status?(): StatusState;
  subscribe?(notify: () => void): () => void;
}

/** Options of `mountCanvasStage`: `label`, `animate`, `fallbackWidth`, `fallbackHeight`, `classNames`, `parts`, `onError()` and `stylesheet`. */
export interface CanvasStageOptions {
  label?: string;
  /** Continuously redraw with requestAnimationFrame. Defaults to false. */
  animate?: boolean;
  fallbackWidth?: number;
  fallbackHeight?: number;
  classNames?: CanvasStageClassNames;
  parts?: CanvasStageParts;
  onError?: (error: unknown) => void;
  /** Install the exported stylesheet into the host. Defaults to true. */
  stylesheet?: boolean;
}

/** Class names of your own for each node a canvas stage draws, by part, added beside its own. */
export interface CanvasStageClassNames {
  root?: string;
  canvas?: string;
  status?: string;
}

/** Part names of your own for each node a canvas stage draws, by part, added to its `part` attribute beside the names its style contract declares. */
export interface CanvasStageParts {
  root?: string;
  canvas?: string;
  status?: string;
}

/** What `mountCanvasStage` returns: `element`, `canvas`, `update()`, `redraw()` and `destroy()`. */
export interface CanvasStageHandle {
  element: HTMLElement;
  canvas: HTMLCanvasElement;
  update(): void;
  redraw(): void;
  destroy(): void;
}

type StageHost = HTMLElement | ShadowRoot;

const mountedStages = new WeakMap<StageHost, StageHandle>();
const mountedCanvasStages = new WeakMap<StageHost, CanvasStageHandle>();
const mountedSurfaceSliders = new WeakMap<HTMLElement, SurfaceSliderHandle>();
const mountedScrollRegions = new WeakMap<HTMLElement, ScrollRegionHandle>();

// What the region holds is the caller's: anything positioned in it is painted over a line inside the edge, and a box
// that crops there cuts off a line outside it. So the line lies on the edge, one pixel of it on either side.
const scrollRegionStyle = /* @__PURE__ */ zeroSpecificity(`.wui-scroll-region:focus-visible { outline: ${focusRing()}; outline-offset: -1px; }
.wui-scroll-region--hidden-scrollbar { scrollbar-width: none; }
.wui-scroll-region--hidden-scrollbar::-webkit-scrollbar { display: none; }`);

/** Add keyboard access to an existing native scroll viewport without slider semantics, and the page's outline while it has the focus. */
export function mountScrollRegion(element: HTMLElement, options: ScrollRegionOptions = {}): ScrollRegionHandle {
  mountedScrollRegions.get(element)?.destroy();
  const attributes = new Map<string, string>();
  const assignMissing = (name: string, value: string): void => {
    if (element.hasAttribute(name)) return;
    element.setAttribute(name, value);
    attributes.set(name, value);
  };
  assignMissing('tabindex', '0');
  if (options.label) {
    assignMissing('role', 'region');
    if (!element.hasAttribute('aria-labelledby')) assignMissing('aria-label', options.label);
  }
  // The class names are what the region's own rules go by, and another region of the page may have installed them.
  const classes = options.stylesheet === false ? [] : ['wui-scroll-region', ...(options.hideScrollbar ? ['wui-scroll-region--hidden-scrollbar'] : [])]
    .filter((name) => !element.classList.contains(name));
  const style = installStyle(element.ownerDocument, 'scroll-region', scrollRegionStyle, options.stylesheet);
  element.classList.add(...classes);
  if (style) element.append(style);
  const stopTab = letTabLeave(element, true);
  let destroyed = false;
  const handle: ScrollRegionHandle = {
    element,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      for (const [name, value] of attributes) if (element.getAttribute(name) === value) element.removeAttribute(name);
      element.classList.remove(...classes);
      style?.remove();
      stopTab();
      if (mountedScrollRegions.get(element) === handle) mountedScrollRegions.delete(element);
    },
  };
  mountedScrollRegions.set(element, handle);
  return handle;
}

/** The stylesheet of the stage entry's objects, at zero specificity; a mount installs it unless its `stylesheet` option is false. */
export const stageStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
.wui-stage {
${componentSurfaceCss('stage')}
  position: relative;
  display: block;
  width: 100%;
  min-width: 0;
  color: var(--wm-stage-foreground, var(--wm-foreground, light-dark(#444, #ccc)));
}
.wui-stage__surface {
  box-sizing: border-box;
  position: relative;
  width: 100%;
  min-width: var(--wm-stage-surface-min-width, 0);
  background: var(--wm-stage-background, transparent);
  border: var(--wm-stage-border, 0);
  border-radius: var(--wm-stage-radius, var(--wm-control-radius, 0));
  overflow: var(--wm-stage-overflow, hidden);
}
/* Retained renderers expose the root as their scroll viewport. The drawing
   can be wider than it (for example a readable sheet on a narrow host). Its
   scrollbar stays hidden; wheel, trackpad and keyboard scrolling remain. Some
   browsers let the keyboard reach whatever scrolls: while the root has it, the
   drawing lies under the root's outline. Only then, because Safari's engine
   gives a wheel over a scroller in a lowered drawing to the root. */
.wui-stage:not(.wui-stage--canvas) {
  isolation: isolate;
  overflow: var(--wm-stage-overflow, hidden);
  background: var(--wm-stage-background, var(--wm-stage-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111)))));
}
${hiddenScrollbarCss('.wui-stage:not(.wui-stage--canvas)')}
.wui-stage:not(.wui-stage--canvas) > .wui-stage__surface { overflow: visible; }
.wui-stage:not(.wui-stage--canvas):focus-visible { outline: ${focusRing()}; outline-offset: -2px; }
.wui-stage:not(.wui-stage--canvas):focus-visible > .wui-stage__surface { z-index: -1; }
.wui-stage--fill { height: 100%; }
.wui-stage--fill > .wui-stage__surface { height: 100%; }
.wui-stage--canvas { height: 100%; }
.wui-stage--canvas > .wui-stage__surface { height: 100%; }
.wui-stage__canvas { display: block; width: 100%; height: 100%; }
.wui-stage__status { position: absolute; inset: 0; display: flex; }
.wui-stage__status[hidden] { display: none; }
.wui-stage__status > .wui-status-host { width: 100%; display: flex; }
`);

/**
 * Bounded re-render passes for one `update()`. A binding whose render dirties
 * its own input would otherwise re-enter forever; the ceiling lets the surface
 * still settle on the newest state while turning a runaway binding into one
 * reported error instead of a hang.
 */
const MAX_UPDATE_PASSES = 32;

/** Mount a generic retained stage whose caller renders into a supplied surface. */
export function mountStage(
  host: StageHost,
  binding: StageBinding,
  options: StageOptions = {},
): StageHandle {
  const document = host.ownerDocument;
  const style = installStyle(document, 'stage', stageStyle, options.stylesheet);
  const root = document.createElement('div');
  root.className = 'wui-stage';
  if (options.fill === true) root.classList.add('wui-stage--fill');
  if (options.overflow) root.style.setProperty('--wm-stage-overflow', options.overflow);
  if (options.surfaceMinWidth) root.style.setProperty('--wm-stage-surface-min-width', options.surfaceMinWidth);
  if (options.background) root.style.setProperty('--wm-stage-background', options.background);
  addClassNames(root, options.classNames?.root);
  setParts(root, stagePart('root'), options.parts?.root);
  if (options.label) {
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', options.label);
  }
  const surface = document.createElement('div');
  surface.className = 'wui-stage__surface';
  addClassNames(surface, options.classNames?.surface);
  setParts(surface, stagePart('surface'), options.parts?.surface);
  root.append(surface);

  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  let renderCleanup: (() => void) | undefined;

  const report = createErrorSink(options.onError);

  const releaseRender = (): void => {
    const cleanup = renderCleanup;
    renderCleanup = undefined;
    if (!cleanup) return;
    try {
      cleanup();
    } catch (error) {
      report(error);
    }
  };

  let updating = false;
  let pendingUpdate = false;

  const renderOnce = (): void => {
    if (destroyed || !claim.isCurrent()) return;
    releaseRender();
    if (destroyed || !claim.isCurrent()) return;
    surface.replaceChildren();
    try {
      const cleanup = binding.render(surface);
      if (typeof cleanup === 'function') {
        // Rendering can mount a same-host replacement. Its teardown already
        // ran, so release the outgoing render's late cleanup immediately.
        if (destroyed || !claim.isCurrent()) cleanup();
        else renderCleanup = cleanup;
      }
    } catch (error) {
      report(error);
    }
  };

  const update = (): void => {
    if (destroyed) return;
    // Re-entry records the request rather than recursing, so a render that
    // dirties its own input costs one more pass instead of the call stack.
    if (updating) {
      pendingUpdate = true;
      return;
    }

    updating = true;
    let passes = 0;
    try {
      do {
        pendingUpdate = false;
        renderOnce();
        passes += 1;
      } while (pendingUpdate && !destroyed && passes < MAX_UPDATE_PASSES);

      // Still dirty at the ceiling: keep the last pass that did draw, and say
      // so once rather than on every pass.
      if (pendingUpdate && !destroyed) {
        report(
          new Error(
            `StageBinding update did not stabilize after ${MAX_UPDATE_PASSES} passes`,
          ),
        );
      }
    } finally {
      pendingUpdate = false;
      updating = false;
    }
  };

  const handle: StageHandle = {
    element: root,
    surface,
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      releaseRender();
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
  // Claim the host before destroying whoever had it: a previous stage's
  // cleanup may mount a replacement, and that replacement must win. The other
  // stage kind shares this host, so it is torn down here too.
  const claim = claimHost(mountedStages, host, handle);
  mountedCanvasStages.get(host)?.destroy();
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
  if (binding.subscribe) {
    try {
      const cleanup = binding.subscribe(update);
      // A synchronous notification can replace this stage before subscribe
      // returns its disposer, just as rendering can return a late cleanup.
      if (destroyed || !claim.isCurrent()) cleanup();
      else unsubscribe = cleanup;
    } catch (error) {
      report(error);
    }
  }
  return handle;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeSurfaceSliderState(state: SurfaceSliderState): SurfaceSliderState {
  const minimum = finiteNumber(state.minimum, 0);
  const maximum = Math.max(minimum, finiteNumber(state.maximum, minimum));
  const value = Math.max(minimum, Math.min(maximum, finiteNumber(state.value, minimum)));
  return {minimum, maximum, value, disabled: state.disabled === true};
}

/**
 * Add slider semantics and reusable pointer/keyboard lifecycle to an existing
 * render surface. The presenter creates no domain pixels: `valueAt` remains the
 * caller's hit-test and `commit` remains its only write port.
 */
export function mountSurfaceSlider(
  element: HTMLElement,
  binding: SurfaceSliderBinding,
  options: SurfaceSliderOptions = {},
): SurfaceSliderHandle {
  const surface = options.pointerTarget ?? element;
  const orientation = options.orientation === 'vertical' ? 'vertical' : 'horizontal';
  const pointerMode = options.pointerMode ?? 'absolute';
  const pointerEnabled = pointerMode !== 'none';
  const view = element.ownerDocument.defaultView;
  const commitOnRelease = options.commitOn === 'release';
  const dragThreshold = 4;
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  let state: SurfaceSliderState = {minimum: 0, maximum: 0, value: 0, disabled: true};
  let updateRevision = 0;

  interface Gesture {
    key: number | 'fallback';
    pointerId: number;
    pointerType: string;
    startClientX: number;
    startClientY: number;
    startValue: number;
    moved: boolean;
    lastCommittedX?: number;
    lastCommittedY?: number;
    /** Stops hearing how its pointer leaves. */
    unhear?: () => void;
  }
  let activeGesture: Gesture | undefined;
  let originalCursor = '';
  let assignedCursor: string | undefined;
  let cursorOverridden = false;
  const setGestureCursor = (active: boolean): void => {
    if (!pointerEnabled || cursorOverridden) return;
    if (assignedCursor !== undefined && surface.style.cursor !== assignedCursor) {
      cursorOverridden = true;
      return;
    }
    const requested = active ? options.dragCursor ?? options.cursor : options.cursor;
    if (requested !== undefined) {
      surface.style.cursor = requested;
      assignedCursor = surface.style.cursor;
    } else if (assignedCursor !== undefined) {
      surface.style.cursor = originalCursor;
      assignedCursor = undefined;
    }
  };
  const releaseCursor = (): void => {
    if (assignedCursor !== undefined && surface.style.cursor === assignedCursor) {
      surface.style.cursor = originalCursor;
    }
    assignedCursor = undefined;
  };
  const report = createErrorSink(options.onError);
  const originals = new Map<string, string | null>();
  const assigned = new Map<string, string>();
  const assign = (name: string, value: string): void => {
    if (!originals.has(name)) originals.set(name, element.getAttribute(name));
    element.setAttribute(name, value);
    assigned.set(name, value);
  };
  const releaseAssigned = (name: string): void => {
    const last = assigned.get(name);
    if (last === undefined || element.getAttribute(name) !== last) return;
    const original = originals.get(name);
    if (original === null || original === undefined) element.removeAttribute(name);
    else element.setAttribute(name, original);
    assigned.delete(name);
  };
  const ariaNumber = (value: number): string => String(Number(value.toFixed(6)));
  const applyState = (): void => {
    if (destroyed) return;
    assign('aria-valuemin', ariaNumber(state.minimum));
    assign('aria-valuemax', ariaNumber(state.maximum));
    assign('aria-valuenow', ariaNumber(state.value));
    assign('aria-disabled', String(state.disabled === true));
    if (ownsTabIndex) assign('tabindex', state.disabled === true ? '-1' : '0');
    if (!options.formatValue) return;
    try {
      const text = options.formatValue(state.value, state);
      if (destroyed) return;
      if (text === undefined) releaseAssigned('aria-valuetext');
      else assign('aria-valuetext', text);
    } catch (error) {
      report(error);
    }
  };
  const notifyGesture = (phase: 'start' | 'end' | 'cancel'): void => {
    try {
      // A callback returning a Promise still has its rejection reported, even
      // though gesture ownership itself is synchronous.
      const result = binding.gesture?.(phase);
      void Promise.resolve(result).catch(report);
    } catch (error) {
      report(error);
    }
  };
  const releasePointer = (gesture: Gesture): void => {
    gesture.unhear?.();
    if (typeof gesture.key !== 'number') return;
    try {
      surface.releasePointerCapture?.(gesture.key);
    } catch (error) {
      report(error);
    }
  };
  const isCurrent = (gesture: Gesture): boolean => !destroyed && activeGesture === gesture;

  const update = (): void => {
    if (destroyed) return;
    const revision = ++updateRevision;
    try {
      const next = normalizeSurfaceSliderState(binding.snapshot());
      if (destroyed || revision !== updateRevision) return;
      state = next;
      applyState();
      if (state.disabled) cancelGesture();
    } catch (error) {
      if (destroyed || revision !== updateRevision) return;
      state = {minimum: 0, maximum: 0, value: 0, disabled: true};
      applyState();
      cancelGesture();
      report(error);
    }
  };
  const cancelGesture = (): void => {
    const gesture = activeGesture;
    if (!gesture) return;
    activeGesture = undefined;
    setGestureCursor(false);
    releasePointer(gesture);
    notifyGesture('cancel');
    // No stale preview owns the value after cancellation. A callback may
    // destroy/rebind the presenter, so update checks ownership again.
    if (!destroyed) update();
  };
  const commit = (value: number, gesture?: Gesture): boolean => {
    if (destroyed || state.disabled || (gesture && !isCurrent(gesture))) return false;
    const next = Math.max(state.minimum, Math.min(state.maximum, finiteNumber(value, state.value)));
    const revision = updateRevision;
    try {
      const result = binding.commit(next);
      void Promise.resolve(result).catch(report);
      if (destroyed || (gesture && !isCurrent(gesture))) return false;
      // A synchronous update publishes the owner's accepted value (which can
      // differ after loop wrapping). Only use optimistic state without one.
      if (revision === updateRevision) {
        state = {...state, value: next};
        applyState();
      }
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };
  const pointFor = (event: PointerEvent, gesture: Gesture): SurfaceSliderPoint => {
    const rect = surface.getBoundingClientRect();
    const pointerId = Number.isFinite(event.pointerId) ? event.pointerId : undefined;
    const deltaX = event.clientX - gesture.startClientX;
    const deltaY = event.clientY - gesture.startClientY;
    if (Math.hypot(deltaX, deltaY) >= dragThreshold) gesture.moved = true;
    return {
      clientX: event.clientX, clientY: event.clientY,
      x: event.clientX - rect.left, y: event.clientY - rect.top,
      ...(pointerId === undefined ? {} : {pointerId}),
      rect, surface,
      gesture: Object.freeze({
        startClientX: gesture.startClientX, startClientY: gesture.startClientY,
        startValue: gesture.startValue, deltaX, deltaY, moved: gesture.moved,
      }),
    };
  };
  const commitPointer = (event: PointerEvent, gesture: Gesture, final = false): void => {
    if (!isCurrent(gesture) || state.disabled) return;
    try {
      const point = pointFor(event, gesture);
      if (pointerMode === 'click' && (!final || gesture.moved)) return;
      if (pointerMode === 'drag' && !final && !gesture.moved) return;
      // The legacy continuous path does not double-commit an unchanged release.
      if (final && !commitOnRelease &&
          gesture.lastCommittedX === event.clientX && gesture.lastCommittedY === event.clientY) return;
      const value = binding.valueAt(point);
      if (!isCurrent(gesture) || state.disabled) return;
      if (commitOnRelease && !final) {
        const result = binding.preview?.(value);
        void Promise.resolve(result).catch(report);
      } else if (commit(value, gesture)) {
        gesture.lastCommittedX = event.clientX;
        gesture.lastCommittedY = event.clientY;
      }
    } catch (error) {
      report(error);
    }
  };
  const pointerKey = (event: PointerEvent): number | 'fallback' =>
    Number.isFinite(event.pointerId) ? event.pointerId : 'fallback';
  const matchingGesture = (event: PointerEvent): Gesture | undefined =>
    activeGesture?.key === pointerKey(event) ? activeGesture : undefined;

  const onPointerDown = (event: PointerEvent): void => {
    if (destroyed || event.isPrimary === false || (event.button !== undefined && event.button !== 0)) return;
    if (activeGesture) {
      if (!endsEarlier(event, activeGesture)) return;
      cancelGesture();
    }
    update();
    if (destroyed || state.disabled || activeGesture) return;
    const gesture: Gesture = {
      key: pointerKey(event), pointerId: event.pointerId, pointerType: event.pointerType, startClientX: event.clientX, startClientY: event.clientY,
      startValue: state.value, moved: false,
    };
    activeGesture = gesture;
    gesture.unhear = followLift(surface, event.pointerId, (left, lifted) => { if (lifted) onPointerUp(left); else onPointerCancel(left); });
    setGestureCursor(true);
    notifyGesture('start');
    if (!isCurrent(gesture)) return;
    if (typeof gesture.key === 'number') {
      try { surface.setPointerCapture?.(gesture.key); } catch (error) { report(error); }
    }
    if (!isCurrent(gesture)) return;
    // The ring is for the keyboard: a browser that can be told does not draw it for a press.
    try { element.focus({preventScroll: true, focusVisible: false} as FocusOptions); } catch { element.focus(); }
    if (!isCurrent(gesture)) return;
    if (pointerMode === 'absolute') commitPointer(event, gesture);
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent): void => {
    const gesture = matchingGesture(event);
    if (!gesture || destroyed) return;
    commitPointer(event, gesture);
    event.preventDefault();
  };
  const onPointerUp = (event: PointerEvent): void => {
    const gesture = matchingGesture(event);
    if (!gesture || destroyed) return;
    commitPointer(event, gesture, true);
    if (!isCurrent(gesture)) return;
    activeGesture = undefined;
    setGestureCursor(false);
    releasePointer(gesture);
    if (!destroyed) notifyGesture('end');
  };
  const onPointerCancel = (event: PointerEvent): void => {
    if (matchingGesture(event)) cancelGesture();
  };
  const onBlur = (): void => cancelGesture();
  const keyboardStep = (event: KeyboardEvent): number => {
    const configured = typeof options.keyboardStep === 'function'
      ? options.keyboardStep(state, event) : options.keyboardStep;
    const span = state.maximum - state.minimum;
    return Math.max(0, finiteNumber(configured, span > 0 ? span / 100 : 1));
  };
  const keyboardPage = (event: KeyboardEvent): number => {
    const configured = typeof options.keyboardPage === 'function'
      ? options.keyboardPage(state, event) : options.keyboardPage;
    return Math.max(0, finiteNumber(configured, Math.max(keyboardStep(event), (state.maximum - state.minimum) / 10)));
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (state.disabled || destroyed) return;
    if (!['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) return;
    cancelGesture();
    if (destroyed || state.disabled) return;
    try {
      let next: number;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = state.value - keyboardStep(event);
      else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = state.value + keyboardStep(event);
      else if (event.key === 'PageUp') next = state.value + keyboardPage(event);
      else if (event.key === 'PageDown') next = state.value - keyboardPage(event);
      else next = event.key === 'Home' ? state.minimum : state.maximum;
      event.preventDefault();
      commit(next);
    } catch (error) {
      report(error);
    }
  };

  let originalTouchAction = '';
  let ownsTabIndex = false;
  const stopTab = letTabLeave(element);
  const handle: SurfaceSliderHandle = {
    element, surface, update, cancelGesture,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      const gesture = activeGesture;
      activeGesture = undefined;
      surface.removeEventListener('pointerdown', onPointerDown);
      surface.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('keydown', onKeyDown);
      stopTab();
      element.removeEventListener('blur', onBlur);
      view?.removeEventListener('blur', onBlur);
      if (pointerEnabled && surface.style.touchAction === 'none') surface.style.touchAction = originalTouchAction;
      for (const name of [...assigned.keys()]) releaseAssigned(name);
      releaseCursor();
      claim.release();
      // Restore the borrowed host before callbacks can mount a replacement.
      if (gesture) { releasePointer(gesture); notifyGesture('cancel'); }
      try { unsubscribe?.(); } catch (error) { report(error); }
    },
  };
  const claim = claimHost(mountedSurfaceSliders, element, handle);
  claim.destroyPrevious();
  if (!claim.isCurrent()) return handle;
  if (!element.hasAttribute('role')) assign('role', 'slider');
  if (!element.hasAttribute('tabindex')) { assign('tabindex', '0'); ownsTabIndex = true; }
  if (!element.hasAttribute('aria-label') && !element.hasAttribute('aria-labelledby')) {
    assign('aria-label', options.label ?? 'Value');
  }
  assign('aria-orientation', orientation);
  if (pointerEnabled) {
    originalTouchAction = surface.style.touchAction;
    originalCursor = surface.style.cursor;
    surface.style.touchAction = 'none';
    setGestureCursor(false);
    surface.addEventListener('pointerdown', onPointerDown);
    surface.addEventListener('pointermove', onPointerMove);
    element.addEventListener('blur', onBlur);
    view?.addEventListener('blur', onBlur);
  }
  element.addEventListener('keydown', onKeyDown);
  update();
  if (destroyed || !claim.isCurrent()) return handle;
  if (binding.subscribe) {
    try {
      const stop = binding.subscribe(update);
      if (destroyed || !claim.isCurrent()) stop();
      else unsubscribe = stop;
    } catch (error) { report(error); }
  }
  return handle;
}


/**
 * Mount a domain-neutral canvas stage. The presenter owns canvas sizing,
 * device-pixel-ratio transforms, animation scheduling and teardown; callers
 * only draw a frame and optionally publish a passive status overlay.
 */
export function mountCanvasStage(
  host: StageHost,
  binding: CanvasStageBinding,
  options: CanvasStageOptions = {},
): CanvasStageHandle {

  const document = host.ownerDocument;
  const style = installStyle(document, 'stage', stageStyle, options.stylesheet);
  const root = document.createElement('div');
  root.className = 'wui-stage wui-stage--canvas';
  addClassNames(root, options.classNames?.root);
  setParts(root, canvasStagePart('root'), options.parts?.root);
  if (options.label) {
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', options.label);
  }

  const surface = document.createElement('div');
  surface.className = 'wui-stage__surface wui-stage__canvas-surface'; surface.setAttribute('part', 'stage-surface');

  const canvas = document.createElement('canvas');
  canvas.className = 'wui-stage__canvas';
  addClassNames(canvas, options.classNames?.canvas);
  setParts(canvas, `${canvasStagePart('canvas')} surface`, options.parts?.canvas);
  canvas.setAttribute('aria-hidden', 'true');
  surface.append(canvas);
  root.append(surface);

  let currentStatus: StatusState = {kind: 'ready'};
  let statusHandle: StatusHandle | undefined;
  let statusLayer: HTMLDivElement | undefined;
  if (binding.status) {
    statusLayer = document.createElement('div');
    statusLayer.className = 'wui-stage__status';
    addClassNames(statusLayer, options.classNames?.status);
    setParts(statusLayer, canvasStagePart('status'), options.parts?.status);
    const statusHost = document.createElement('div');
    statusHost.className = 'wui-status-host';
    statusHost.setAttribute('part', 'canvas-stage-status-host');
    statusLayer.append(statusHost);
    surface.append(statusLayer);
    statusHandle = mountStatus(
      statusHost,
      {snapshot: () => currentStatus},
      {
        classNames: {root: 'wui-status--embedded'},
        onError: options.onError,
        stylesheet: options.stylesheet,
      },
    );
  }


  const view = document.defaultView;
  const fallbackWidth = finitePositive(options.fallbackWidth, 300);
  const fallbackHeight = finitePositive(options.fallbackHeight, 150);
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  let frameId: number | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let releaseRatio = (): void => {};

  const report = createErrorSink(options.onError);

  const readStatus = (): void => {
    if (!binding.status) return;
    try {
      currentStatus = binding.status();
    } catch (error) {
      currentStatus = {kind: 'error', message: error instanceof Error ? error.message : String(error)};
      report(error);
    }
    const hidden = currentStatus.kind === 'ready';
    if (statusLayer!.hidden !== hidden) statusLayer!.hidden = hidden;
    statusHandle?.update();
  };

  /** Read the frame geometry. Only reads: callers measure before any write. */
  const measureFrame = (): {width: number; height: number; pixelRatio: number} => {
    const width = finitePositive(canvas.clientWidth || surface.clientWidth || root.clientWidth, fallbackWidth);
    const height = finitePositive(canvas.clientHeight || surface.clientHeight || root.clientHeight, fallbackHeight);
    const pixelRatio = finitePositive(view?.devicePixelRatio, 1);
    return {width, height, pixelRatio};
  };

  const sizeBacking = ({width, height, pixelRatio}: {width: number; height: number; pixelRatio: number}): void => {
    const pixelWidth = Math.max(1, Math.round(width * pixelRatio));
    const pixelHeight = Math.max(1, Math.round(height * pixelRatio));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  };

  const redrawAt = (time: number): void => {
    if (destroyed) return;
    // Layout is read once, before the status overlay and backing store are
    // written; reading it after those writes forced a layout every frame.
    const frame = measureFrame();
    readStatus();
    const context = canvas.getContext('2d');
    if (!context) return;
    sizeBacking(frame);
    const {width, height, pixelRatio} = frame;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    try {
      binding.draw({context, canvas, width, height, pixelRatio, time});
    } catch (error) {
      report(error);
    }
  };

  const now = (): number => view?.performance?.now?.() ?? Date.now();
  const redraw = (): void => redrawAt(now());

  const animate = (): void => {
    if (destroyed || options.animate !== true || !view?.requestAnimationFrame) return;
    frameId = view.requestAnimationFrame((time) => {
      frameId = undefined;
      redrawAt(time);
      animate();
    });
  };

  const update = (): void => {
    redraw();
    if (options.animate === true && frameId === undefined) animate();
  };

  const handle: CanvasStageHandle = {
    element: root,
    canvas,
    update,
    redraw,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      if (frameId !== undefined) view?.cancelAnimationFrame?.(frameId);
      frameId = undefined;
      try {
        unsubscribe?.();
      } catch (error) {
        report(error);
      }
      try {
        resizeObserver?.disconnect();
      } catch (error) {
        report(error);
      }
      resizeObserver = undefined;
      releaseRatio();
      statusHandle?.destroy();
      statusHandle = undefined;
      claim.release();
      root.remove();
      style?.remove();
    },
  };

  const claim = claimHost(mountedCanvasStages, host, handle);
  mountedStages.get(host)?.destroy();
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
  const ResizeObserverClass = view?.ResizeObserver;
  if (ResizeObserverClass) {
    try {
      resizeObserver = new ResizeObserverClass(update);
      resizeObserver.observe(root);
    } catch (error) {
      report(error);
    }
  }
  releaseRatio = onPixelRatioChange(root, update);
  update();
  if (binding.subscribe) {
    try {
      unsubscribe = binding.subscribe(update);
    } catch (error) {
      report(error);
    }
  }
  return handle;
}
