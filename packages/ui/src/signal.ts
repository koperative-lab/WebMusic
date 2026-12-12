// ============================================================================
// @webmusic/ui/signal — read-outs of an audio signal, one object each (DEC-114):
// a level meter, a waveform trace, a spectroscope and a history of values;
// and the steps of a cycle, the one now lit (DEC-131).
//
// Each draws what its binding hands it and nothing else: the caller owns the
// signal, the analysis behind it and the scale its numbers are on (0…1, or
// −1…1 for a trace). An object pulls `read()` once per animation frame while
// it animates, or when the caller calls `redraw()`; it owns no audio and no
// clock. A component's interface — freeze, timebase, peak hold, a readout of
// numbers — is composed beside these from the values objects.
// ============================================================================

import {canvasPaint, isClearPaint} from './internal/canvas-ink';
import {surfaceHeight} from './internal/control';
import {addClassNames, clamp01, finite, setParts} from './internal/dom';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {neutralColor} from './internal/palette';
import {installStyle, zeroSpecificity} from './internal/style';

/** The options every signal object takes. */
export interface SignalOptions {
  /** Accessible name. */
  label?: string;
  /** Extra class and part token on the root. */
  className?: string;
  part?: string;
  /** Pull `read()` once per animation frame. Defaults to true; false draws once and on `redraw()`. */
  animate?: boolean;
  /** Take the host's whole width and height instead of the object's own height. The host must have a size. */
  fill?: boolean;
  /** A hairline frame round the object (`'default'`), or none where a host's frame holds it (DEC-181). Defaults to `'default'`. */
  surface?: 'default' | 'none';
  /** Install `signalStyle` beside the object. Defaults to true. */
  stylesheet?: boolean;
  /** Receives read, drawing and cleanup failures. */
  onError?: (error: unknown) => void;
}

/** What `mountLevel`, `mountTrace`, `mountSpectroscope`, `mountHistory` and `mountSteps` return: `element`, `redraw()` and `destroy()`. */
export interface SignalHandle {
  element: HTMLElement;
  /** Read the binding and draw now. */
  redraw(): void;
  destroy(): void;
}

type SignalHost = HTMLElement | ShadowRoot;

const INK = `var(--wm-foreground, ${neutralColor('foreground')})`;
const MUTED = 'var(--wm-foreground-muted, light-dark(#777, #aaa))';
const PLOT = 'var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c))';
const SURFACE = 'var(--wm-surface, light-dark(#fff, #111))';
const LINE = `var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))`;

/**
 * What a canvas is painted with (DEC-103): a canvas resolves no variable, so
 * each token is given to a property the canvas does not otherwise use and
 * read back resolved. A change of one starts a 1ms transition, which redraws.
 */
const canvasTokens = (kind: string, ink: string, extra = ''): string => `
:where(.wui-${kind}) { display: block; width: 100%; min-width: 0; }
:where(.wui-${kind}[data-surface="default"]) { border: var(--wm-line-width, 1px) solid var(--wm-${kind}-border, ${LINE}); }
:where(.wui-${kind}[data-fill="true"]) { height: 100%; }
:where(.wui-${kind}__plot) { display: block; width: 100%; height: ${surfaceHeight(kind, 'sm')}; border: 0;
  background: var(--wm-${kind}-background, ${SURFACE});
  color: var(--wm-${kind}-ink, ${ink});
  caret-color: var(--wm-${kind}-grid, ${LINE});
  stroke-width: var(--wm-${kind}-width, 1.5px);
  column-rule-color: var(--wm-${kind}-fill, color-mix(in srgb, var(--wm-${kind}-ink, ${ink}) 8%, transparent));${extra}
  transition: color 1ms, caret-color 1ms, stroke-width 1ms, column-rule-color 1ms, text-decoration-color 1ms,
    border-left-color 1ms, border-right-color 1ms, border-top-color 1ms; }
:where(.wui-${kind}[data-fill="true"] .wui-${kind}__plot) { height: 100%; }`;

/** How thick a rung of a level's ladder is, and how far from the next. */
const RUNG = 'var(--wm-level-rung, 2px)';
const LADDER = (token: string, paint: string): string =>
  `repeating-linear-gradient(var(--wui-level-axis, to top), var(${token}, ${paint}) 0 ${RUNG}, transparent ${RUNG} calc(${RUNG} + var(--wm-level-rung-gap, 2px)))`;

/** The cursor of an object whose binding can set it (DEC-119): a slider over the drawing. */
const cursorTokens = (kind: string): string => `
:where(.wui-${kind}__plot) { border-right-color: var(--wm-${kind}-cursor, ${INK}); }
:where(.wui-${kind}[role="slider"]) { cursor: crosshair; touch-action: none; }
:where(.wui-${kind}[role="slider"]:focus-visible) { outline: var(--wm-focus-ring, 2px solid ${INK}); outline-offset: -2px; }`;

/** The stylesheet of the signal entry's objects, at zero specificity; a mount installs it unless its `stylesheet` option is false. */
export const signalStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
:where(.wui-level, .wui-level *, .wui-trace, .wui-spectroscope, .wui-history) { box-sizing: border-box; }
:where(.wui-level) { display: inline-flex; gap: var(--wm-level-gap, 2px); }
:where(.wui-level[data-orientation="vertical"]) { flex-direction: row; height: ${surfaceHeight('level', 'sm')}; }
:where(.wui-level[data-orientation="horizontal"]) { flex-direction: column; width: 100%; }
:where(.wui-level[data-fill="true"]) { display: flex; width: 100%; height: 100%; }
:where(.wui-level[data-surface="default"]) { padding: 3px; border: var(--wm-line-width, 1px) solid var(--wm-level-border, ${LINE}); background: var(--wm-level-background, ${SURFACE}); }
:where(.wui-level[data-orientation="horizontal"]) { --wui-level-axis: to right; }
/* A channel is a ladder of thin rungs, faint until the level reaches them (DEC-181). */
:where(.wui-level__channel) { position: relative; overflow: hidden; background: ${LADDER('--wm-level-track', PLOT)}; }
:where(.wui-level[data-orientation="vertical"] .wui-level__channel) { width: var(--wm-level-thickness, .5rem); height: 100%; }
:where(.wui-level[data-orientation="horizontal"] .wui-level__channel) { width: 100%; height: var(--wm-level-thickness, .5rem); }
:where(.wui-level[data-fill="true"] .wui-level__channel) { flex: 1 1 0; width: auto; height: auto; }
:where(.wui-level[data-fill="true"][data-orientation="vertical"] .wui-level__channel) { height: 100%; }
:where(.wui-level[data-fill="true"][data-orientation="horizontal"] .wui-level__channel) { width: 100%; }
:where(.wui-level__fill, .wui-level__peak) { position: absolute; left: 0; bottom: 0; pointer-events: none; }
:where(.wui-level__fill) { background: ${LADDER('--wm-level-fill', INK)}; }
:where(.wui-level__peak) { background: var(--wm-level-peak, ${INK}); }
:where(.wui-level[data-orientation="vertical"] .wui-level__fill) { width: 100%; height: 0; }
:where(.wui-level[data-orientation="vertical"] .wui-level__peak) { width: 100%; height: ${RUNG}; bottom: 0; }
:where(.wui-level[data-orientation="horizontal"] .wui-level__fill) { top: 0; width: 0; height: 100%; }
:where(.wui-level[data-orientation="horizontal"] .wui-level__peak) { top: 0; width: ${RUNG}; height: 100%; }
:where(.wui-level__peak[hidden]) { display: none; }
${canvasTokens('trace', INK, `
  text-decoration-color: var(--wm-trace-level, ${MUTED});`)}
${cursorTokens('trace')}
${canvasTokens('spectroscope', INK, `
  border-left-color: var(--wm-spectroscope-held, ${MUTED});`)}
${cursorTokens('spectroscope')}
${canvasTokens('history', INK, `
  text-decoration-color: var(--wm-history-threshold, ${MUTED});
  border-left-color: var(--wm-history-mark, ${INK});
  border-top-color: var(--wm-history-peak, ${MUTED});`)}
:where(.wui-steps, .wui-steps *) { box-sizing: border-box; }
:where(.wui-steps) { display: flex; gap: 2px; width: 100%; height: var(--wm-steps-height, var(--wm-control-size, 2rem)); min-width: 0; }
:where(.wui-steps[data-fill="true"]) { height: 100%; }
:where(.wui-steps[data-surface="default"]) { padding: 3px; border: var(--wm-line-width, 1px) solid var(--wm-steps-border, ${LINE}); background: var(--wm-steps-background, ${SURFACE}); }
/* A step is a faint block with a line over it, in ink for an accent; the step now is ink (DEC-180). */
:where(.wui-steps__step) { flex: 1 1 0; min-width: var(--wm-steps-min-width, .5rem);
  border-top: 2px solid var(--wm-steps-line, ${LINE}); background: var(--wm-steps-step, ${PLOT}); }
:where(.wui-steps__step[data-accent]) { border-top-color: var(--wm-steps-accent, ${INK}); }
:where(.wui-steps__step[data-current]) { border-top-color: var(--wm-steps-current, ${INK}); background: var(--wm-steps-current, ${INK}); }
@media (forced-colors: active) {
  :where(.wui-steps__step[data-current]) { background: CanvasText; }
  :where(.wui-level__fill, .wui-level__peak) { background: CanvasText; }
  :where(.wui-trace__plot, .wui-spectroscope__plot, .wui-history__plot) { border: 1px solid CanvasText; background: Canvas; }
}
`);

const mounted = new WeakMap<object, SignalHandle>();

/** The shared mount: stylesheet, root, host claim, the frame loop and teardown. */
function mountSignal(
  kind: string,
  host: SignalHost,
  options: SignalOptions,
  build: (root: HTMLElement, report: (error: unknown) => void) => {paint(): void; destroy?(): void},
): SignalHandle {
  const document = host.ownerDocument;
  const view = document.defaultView;
  const report = createErrorSink(options.onError);
  const root = document.createElement('div');
  root.className = `wui-${kind}`;
  addClassNames(root, options.className);
  setParts(root, `${kind}-root`, options.part);
  if (options.fill) root.dataset.fill = 'true';
  root.dataset.surface = options.surface === 'none' ? 'none' : 'default';
  let destroyed = false;
  let frame: number | undefined;
  const built: {value?: {paint(): void; destroy?(): void}} = {};
  const redraw = (): void => {
    if (destroyed || !built.value) return;
    try { built.value.paint(); } catch (error) { report(error); }
  };
  const tick = (): void => {
    frame = undefined;
    if (destroyed) return;
    redraw();
    if (!destroyed) frame = view?.requestAnimationFrame?.(tick);
  };
  const handle: SignalHandle = {
    element: root,
    redraw,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      if (frame !== undefined) view?.cancelAnimationFrame?.(frame);
      frame = undefined;
      claim.release();
      try { built.value?.destroy?.(); } catch (error) { report(error); }
      style?.remove();
      root.remove();
    },
  };
  // Claim the host before destroying the previous object: its cleanup may
  // mount a replacement, and that replacement must win.
  const claim = claimHost(mounted, host, handle);
  claim.destroyPrevious();
  const style = installStyle(document, 'signal', signalStyle, options.stylesheet !== false);
  if (!claim.isCurrent()) return handle;
  built.value = build(root, report);
  host.append(...(style ? [style] : []), root);
  redraw();
  if (options.animate !== false && !destroyed) frame = view?.requestAnimationFrame?.(tick);
  return handle;
}

// --- level --------------------------------------------------------------------------

/** One channel of a level meter, each on 0…1 on the caller's own scale. */
export interface LevelChannel {
  level: number;
  /** A held peak, drawn as a line across the channel while it stands clear of the level. */
  peak?: number;
}

/** What a level's binding reads each frame: its `channels`, each a level with its held peak. */
export interface LevelState {
  channels: readonly LevelChannel[];
}

/** The binding `mountLevel` takes: `read()`. */
export interface LevelBinding {
  /** Pulled once per animation frame, or on `redraw()`. */
  read(): LevelState;
}

/** Options of `mountLevel`: those of `SignalOptions`, and `orientation`. */
export interface LevelOptions extends SignalOptions {
  /** `'vertical'` (the default) stands the channels side by side and fills them upward. */
  orientation?: 'vertical' | 'horizontal';
}

/** How far over the level a held peak is before it is a line of its own. */
const PEAK_CLEAR = .02;

interface LevelNode {
  channel: HTMLElement;
  fill: HTMLElement;
  peak: HTMLElement;
  level: number;
  held: number | undefined;
}

/**
 * A level meter: one bar per channel, a ladder of thin rungs lit up to its
 * level, with a line at its held peak. A `meter` for assistive technology, valued at the loudest channel.
 */
export function mountLevel(host: SignalHost, binding: LevelBinding, options: LevelOptions = {}): SignalHandle {
  const vertical = options.orientation !== 'horizontal';
  return mountSignal('level', host, options, (root) => {
    const document = root.ownerDocument;
    root.dataset.orientation = vertical ? 'vertical' : 'horizontal';
    root.setAttribute('role', 'meter');
    root.setAttribute('aria-label', options.label ?? 'Level');
    root.setAttribute('aria-valuemin', '0');
    root.setAttribute('aria-valuemax', '100');
    let nodes: LevelNode[] = [];
    let shown = -1;
    const place = (element: HTMLElement, value: number): void => {
      const percent = `${(value * 100).toFixed(2)}%`;
      if (vertical) element.style.height = percent;
      else element.style.width = percent;
    };
    const paint = (): void => {
      const {channels} = binding.read();
      if (channels.length !== nodes.length) {
        nodes = channels.map(() => {
          const channel = document.createElement('div');
          channel.className = 'wui-level__channel';
          channel.setAttribute('part', 'level-channel');
          const fill = document.createElement('div');
          fill.className = 'wui-level__fill';
          fill.setAttribute('part', 'level-fill');
          const peak = document.createElement('div');
          peak.className = 'wui-level__peak';
          peak.setAttribute('part', 'level-peak');
          peak.hidden = true;
          channel.append(fill, peak);
          return {channel, fill, peak, level: -1, held: undefined};
        });
        root.replaceChildren(...nodes.map((node) => node.channel));
      }
      let loudest = 0;
      channels.forEach((channel, index) => {
        const node = nodes[index]!;
        const level = clamp01(channel.level);
        // A peak is drawn while it stands clear of the level: on the top rung it would only thicken it.
        const held = channel.peak === undefined || clamp01(channel.peak) - level < PEAK_CLEAR ? undefined : clamp01(channel.peak);
        loudest = Math.max(loudest, level);
        // One write per change: a silent channel writes nothing frame after frame.
        if (level !== node.level) { node.level = level; place(node.fill, level); }
        if (held !== node.held) {
          node.held = held;
          node.peak.hidden = held === undefined;
          if (held !== undefined) node.peak.style[vertical ? 'bottom' : 'left'] = `calc(${(held * 100).toFixed(2)}% - ${RUNG})`;
        }
      });
      const percent = Math.round(loudest * 100);
      if (percent !== shown) {
        shown = percent;
        root.setAttribute('aria-valuenow', String(percent));
        root.setAttribute('aria-valuetext', `${percent}%`);
      }
    };
    return {paint};
  });
}

// --- the canvas objects -------------------------------------------------------------

interface Paints {
  ink: string;
  grid: string;
  width: number;
  fill: string;
  threshold: string;
  /** The cursor of a trace or a spectroscope. */
  cursor: string;
  /** Marked columns of a history; the held line of a spectroscope. */
  mark: string;
  /** The peak ticks of a history. */
  peak: string;
}

/**
 * A canvas that keeps its device-pixel size in step with its box and its
 * paints with its tokens: both are read only on mount, on a resize and when a
 * token changes, never on an ordinary frame.
 */
function canvasPlot(root: HTMLElement, kind: string, label: string) {
  const document = root.ownerDocument;
  const view = document.defaultView;
  const canvas = document.createElement('canvas');
  canvas.className = `wui-${kind}__plot`;
  canvas.setAttribute('part', `${kind}-plot`);
  canvas.setAttribute('aria-hidden', 'true');
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', label);
  root.append(canvas);
  let size: {width: number; height: number} | undefined;
  let paints: Paints | undefined;
  const invalidate = (): void => { size = undefined; paints = undefined; };
  const observer = typeof view?.ResizeObserver === 'function' ? new view.ResizeObserver(invalidate) : undefined;
  observer?.observe(canvas);
  canvas.addEventListener('transitionend', invalidate);
  return {
    /** The 2D context scaled to CSS pixels, with the box and paints in effect; undefined where there is no canvas. */
    begin(): {context: CanvasRenderingContext2D; width: number; height: number; paints: Paints} | undefined {
      const context = canvas.getContext?.('2d');
      if (!context) return undefined;
      size ??= {width: Math.max(1, Math.round(canvas.clientWidth || 240)), height: Math.max(1, Math.round(canvas.clientHeight || 72))};
      paints ??= {
        ink: canvasPaint(canvas, 'color', '#111'),
        grid: canvasPaint(canvas, 'caret-color', '#d8d8d8'),
        width: Math.min(16, Math.max(.5, Number.parseFloat(canvasPaint(canvas, 'stroke-width', '1.5')) || 1.5)),
        fill: canvasPaint(canvas, 'column-rule-color', 'rgba(17, 17, 17, .08)'),
        threshold: canvasPaint(canvas, 'text-decoration-color', '#777'),
        cursor: canvasPaint(canvas, 'border-right-color', '#111'),
        mark: canvasPaint(canvas, 'border-left-color', '#111'),
        peak: canvasPaint(canvas, 'border-top-color', '#777'),
      };
      const ratio = Math.max(1, view?.devicePixelRatio || 1);
      const pixelWidth = Math.round(size.width * ratio);
      const pixelHeight = Math.round(size.height * ratio);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, size.width, size.height);
      return {context, ...size, paints};
    },
    destroy(): void {
      observer?.disconnect();
      canvas.removeEventListener('transitionend', invalidate);
    },
  };
}

/** A horizontal line across a plot, on the device-pixel grid. */
const rule = (context: CanvasRenderingContext2D, y: number, width: number): void => {
  context.beginPath();
  context.moveTo(0, Math.round(y) + .5);
  context.lineTo(width, Math.round(y) + .5);
  context.stroke();
};

/** Sparse dots, as a drawn control's grid is (DEC-181): `[x1, y1, x2, y2]` for each line, on the device-pixel grid. */
const dottedLines = (context: CanvasRenderingContext2D, lines: readonly (readonly [number, number, number, number])[], paint: string): void => {
  if (isClearPaint(paint)) return;
  context.lineWidth = 1;
  context.strokeStyle = paint;
  context.setLineDash([1, 4]);
  context.beginPath();
  for (const [x1, y1, x2, y2] of lines) { context.moveTo(x1, y1); context.lineTo(x2, y2); }
  context.stroke();
  context.setLineDash([]);
};
const crisp = (value: number): number => Math.round(value) + .5;
/** The quarters of a plot's height, as lines across it. */
const quarterRows = (width: number, height: number): [number, number, number, number][] =>
  [.25, .5, .75].map((part) => [0, crisp(height * part), width, crisp(height * part)]);

/** How thick the line at a column's value is. */
const CAP = 2;
/** The side of the square that stands where something is now, as on a drawn curve. */
const HEAD = 5;
const head = (context: CanvasRenderingContext2D, x: number, y: number, width: number, paint: string): void => {
  context.fillStyle = paint;
  context.fillRect(Math.max(0, Math.min(width - HEAD, x - HEAD / 2)), y - HEAD / 2, HEAD, HEAD);
};

/** The cursor: a dotted line down the plot at a fraction of its width, and a square where it meets the drawing. */
const cursorLine = (context: CanvasRenderingContext2D, fraction: number, width: number, height: number, paint: string, y: number | undefined): void => {
  if (isClearPaint(paint)) return;
  const x = Math.round(clamp01(fraction) * (width - 1)) + .5;
  if (y !== undefined) head(context, x, y, width, paint);
  context.lineWidth = 1;
  context.strokeStyle = paint;
  context.setLineDash([1, 3]);
  context.beginPath();
  context.moveTo(x, 0);
  context.lineTo(x, height);
  context.stroke();
  context.setLineDash([]);
};

/**
 * Make an object's root a slider over its drawing (DEC-119): a press or a drag
 * puts the cursor under the pointer, and the arrow keys, Page Up and Down,
 * Home and End move it. Positions are fractions of the width; the object
 * turns them into its own units. Returns what repaints its value, and its teardown.
 */
function cursorSlider(root: HTMLElement, label: string, set: (fraction: number) => void, report: (error: unknown) => void) {
  let fraction = 0;
  let pointer: number | undefined;
  root.setAttribute('role', 'slider');
  root.setAttribute('aria-label', label);
  root.setAttribute('aria-orientation', 'horizontal');
  root.setAttribute('aria-valuemin', '0');
  root.setAttribute('aria-valuemax', '100');
  root.tabIndex = 0;
  const send = (next: number): void => {
    try { set(clamp01(next)); } catch (error) { report(error); }
  };
  const at = (event: PointerEvent): number => {
    const box = root.getBoundingClientRect();
    return box.width > 0 ? (event.clientX - box.left) / box.width : 0;
  };
  const down = (event: PointerEvent): void => {
    if (event.button !== undefined && event.button !== 0) return;
    pointer = event.pointerId;
    try { root.setPointerCapture?.(event.pointerId); } catch { /* A synthetic pointer has nothing to capture. */ }
    try { root.focus({preventScroll: true}); } catch { root.focus(); }
    event.preventDefault();
    send(at(event));
  };
  const move = (event: PointerEvent): void => { if (pointer === event.pointerId) send(at(event)); };
  const up = (event: PointerEvent): void => {
    if (pointer !== event.pointerId) return;
    pointer = undefined;
    try { root.releasePointerCapture?.(event.pointerId); } catch { /* Released already. */ }
  };
  const key = (event: KeyboardEvent): void => {
    const step = {ArrowLeft: -.01, ArrowDown: -.01, ArrowRight: .01, ArrowUp: .01, PageDown: -.1, PageUp: .1}[event.key];
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : step === undefined ? undefined : fraction + step;
    if (next === undefined) return;
    event.preventDefault();
    send(next);
  };
  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('keydown', key);
  let shown = '';
  return {
    paint(next: number | undefined, text: string | undefined): void {
      fraction = clamp01(next ?? 0);
      const now = String(Math.round(fraction * 100));
      const spoken = text ?? `${now}%`;
      if (`${now}\u0000${spoken}` === shown) return;
      shown = `${now}\u0000${spoken}`;
      root.setAttribute('aria-valuenow', now);
      root.setAttribute('aria-valuetext', spoken);
    },
    destroy(): void {
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('keydown', key);
    },
  };
}

// --- trace --------------------------------------------------------------------------

/** What a trace's binding reads each frame: the `samples` to draw, the trigger `level`, and the `cursor` with its `cursorText`. */
export interface TraceFrame {
  /** Samples on −1…1, oldest first, drawn across the whole width. */
  samples: ArrayLike<number>;
  /** A value on −1…1 drawn as a dashed line across the trace, such as a trigger level (DEC-119). */
  level?: number;
  /** Where the cursor is, `0…1` across the trace, drawn as a dotted line with a square on the wave (DEC-119). */
  cursor?: number;
  /** What the cursor says to assistive technology, such as `'4.20 ms, +0.31'`. */
  cursorText?: string;
}

/** The binding `mountTrace` takes: `read()` and `setCursor()`. */
export interface TraceBinding {
  /** Pulled once per animation frame, or on `redraw()`; nothing draws a flat line. */
  read(): TraceFrame | undefined;
  /**
   * With it the trace is a slider (DEC-119): a press, a drag or the keys move
   * the cursor and send its position, `0…1` across the trace.
   */
  setCursor?(position: number): void;
}

/** Options of `mountTrace`: those of `SignalOptions`, and `divisions`. */
export interface TraceOptions extends SignalOptions {
  /** Divide the trace into this many columns and rows with dotted lines, as a scope's graticule. Default 4; `0` leaves the centre line alone. */
  divisions?: number;
}

/**
 * A waveform trace: samples on −1…1 across the width, round a centre line.
 * Where there are more samples than pixels each column is drawn from its
 * lowest to its highest sample, so a dense window keeps its envelope.
 */
export function mountTrace(host: SignalHost, binding: TraceBinding, options: TraceOptions = {}): SignalHandle {
  const divisions = Math.max(0, Math.floor(finite(options.divisions, 4)));
  return mountSignal('trace', host, options, (root, report) => {
    const label = options.label ?? 'Waveform';
    const plot = canvasPlot(root, 'trace', label);
    const slider = binding.setCursor ? cursorSlider(root, label, (position) => binding.setCursor!(position), report) : undefined;
    const paint = (): void => {
      const frame = binding.read();
      slider?.paint(frame?.cursor, frame?.cursorText);
      const begun = plot.begin();
      if (!begun) return;
      const {context, width, height, paints} = begun;
      const inset = Math.ceil(paints.width / 2) + 1;
      const middle = height / 2;
      const reach = Math.max(1, middle - inset);
      if (!isClearPaint(paints.grid)) {
        context.lineWidth = 1;
        context.strokeStyle = paints.grid;
        rule(context, middle, width);
      }
      const lines: [number, number, number, number][] = [];
      for (let index = 1; index < divisions; index += 1) {
        const y = crisp(middle - reach + 2 * reach * index / divisions), x = crisp(width * index / divisions);
        if (index * 2 !== divisions) lines.push([0, y, width, y]);
        lines.push([x, 0, x, height]);
      }
      if (lines.length) dottedLines(context, lines, paints.grid);
      if (frame?.level !== undefined && !isClearPaint(paints.threshold)) {
        context.lineWidth = 1;
        context.strokeStyle = paints.threshold;
        context.setLineDash([4, 3]);
        rule(context, middle - Math.max(-1, Math.min(1, finite(frame.level))) * reach, width);
        context.setLineDash([]);
      }
      const samples = frame?.samples;
      const count = samples?.length ?? 0;
      const yOf = (value: number | undefined): number => middle - Math.max(-1, Math.min(1, finite(value))) * reach;
      // Every sample as it comes while they are few to a pixel; past that, each column's highest and lowest.
      const dense = count > width * 8;
      const wave = (): void => {
        for (let index = 0; index < count; index += 1) {
          const x = index / (count - 1) * width;
          if (index === 0) context.moveTo(x, yOf(samples![index]));
          else context.lineTo(x, yOf(samples![index]));
        }
      };
      if (count >= 2 && !dense && !isClearPaint(paints.fill)) {
        // The shade between the wave and the centre, to either side of it.
        context.fillStyle = paints.fill;
        context.beginPath();
        wave();
        context.lineTo(width, middle);
        context.lineTo(0, middle);
        context.fill();
      }
      context.lineWidth = paints.width;
      context.strokeStyle = paints.ink;
      context.lineJoin = 'round';
      context.beginPath();
      if (!samples || count < 2) {
        context.moveTo(0, middle);
        context.lineTo(width, middle);
      } else if (dense) {
        for (let x = 0; x < width; x += 1) {
          const from = Math.floor(x / width * count);
          const to = Math.max(from + 1, Math.floor((x + 1) / width * count));
          let low = 1;
          let high = -1;
          for (let index = from; index < to; index += 1) {
            const value = Math.max(-1, Math.min(1, finite(samples[index])));
            if (value < low) low = value;
            if (value > high) high = value;
          }
          // One path through every column, its highest then its lowest sample,
          // so the columns join into the wave's envelope rather than standing apart.
          if (x === 0) context.moveTo(x + .5, middle - high * reach);
          else context.lineTo(x + .5, middle - high * reach);
          context.lineTo(x + .5, middle - low * reach + .01);
        }
      } else wave();
      context.stroke();
      if (frame?.cursor !== undefined) {
        const at = clamp01(frame.cursor) * Math.max(0, count - 1), index = Math.floor(at);
        const value = samples && count >= 2 ? finite(samples[index]) + (finite(samples[Math.min(count - 1, index + 1)]) - finite(samples[index])) * (at - index) : 0;
        cursorLine(context, frame.cursor, width, height, paints.cursor, yOf(value));
      }
    };
    return {paint, destroy: () => { slider?.destroy(); plot.destroy(); }};
  });
}

/**
 * A cubic through `b` and `c`, a fraction `t` between them, whose slope at
 * each comes from its neighbours and is flat at a peak or a dip: smooth, and
 * never above or below the values it joins.
 */
const monotone = (a: number, b: number, c: number, d: number, t: number): number => {
  const slope = (left: number, right: number): number => left * right <= 0 ? 0 : 2 * left * right / (left + right);
  const rise = c - b, from = slope(b - a, rise), to = slope(rise, d - c);
  return b + t * (from + t * (3 * rise - 2 * from - to + t * (from + to - 2 * rise)));
};

// --- spectroscope ---------------------------------------------------------------------

/** What a spectroscope's binding reads each frame: its `magnitudes` at a `sampleRate`, the `held` peaks, and the `cursor` with its `cursorText`. */
export interface SpectroscopeFrame {
  /** One magnitude per bin on 0…1, the bins evenly spaced from 0 Hz to half `sampleRate`. */
  magnitudes: ArrayLike<number>;
  sampleRate: number;
  /** Held magnitudes on the same bins, drawn as a hairline behind the spectrum: a peak hold (DEC-119). */
  held?: ArrayLike<number>;
  /** Where the cursor is, in hertz, drawn as a dotted line with a square on the spectrum (DEC-119). */
  cursor?: number;
  /** What the cursor says to assistive technology, such as `'1.0 kHz, −42 dB'`. */
  cursorText?: string;
}

/** The binding `mountSpectroscope` takes: `read()` and `setCursor()`. */
export interface SpectroscopeBinding {
  /** Pulled once per animation frame, or on `redraw()`; nothing draws an empty plot. */
  read(): SpectroscopeFrame | undefined;
  /**
   * With it the spectroscope is a slider (DEC-119): a press, a drag or the
   * keys move the cursor along the frequency axis and send its frequency in hertz.
   */
  setCursor?(frequency: number): void;
}

/** Options of `mountSpectroscope`: those of `SignalOptions`, and `minFrequency`, `maxFrequency` and `scale`. */
export interface SpectroscopeOptions extends SignalOptions {
  /** The lowest and highest frequency drawn, in hertz. Default 20 and 20 000. */
  minFrequency?: number;
  maxFrequency?: number;
  /** `'log'` (the default) gives each octave the same width; `'linear'` each hertz. */
  scale?: 'log' | 'linear';
}

/**
 * A spectroscope: a magnitude for each frequency, drawn as a line over the
 * area under it, on a logarithmic frequency axis by default, with a dotted
 * line at each power of ten hertz. Where several bins fall on one pixel the
 * highest is drawn, so a narrow peak keeps its height; where one bin spans
 * many, a smooth curve runs through them and never past them.
 */
export function mountSpectroscope(host: SignalHost, binding: SpectroscopeBinding, options: SpectroscopeOptions = {}): SignalHandle {
  const low = Math.max(1, finite(options.minFrequency, 20));
  const high = Math.max(low * 1.01, finite(options.maxFrequency, 20000));
  const logarithmic = options.scale !== 'linear';
  const xAt = (frequency: number, width: number): number => logarithmic
    ? Math.log(frequency / low) / Math.log(high / low) * width
    : (frequency - low) / (high - low) * width;
  const frequencyAt = (x: number, width: number): number => logarithmic
    ? low * (high / low) ** (x / width)
    : low + (high - low) * x / width;
  return mountSignal('spectroscope', host, options, (root, report) => {
    const label = options.label ?? 'Spectrum';
    const plot = canvasPlot(root, 'spectroscope', label);
    const slider = binding.setCursor ? cursorSlider(root, label, (position) => binding.setCursor!(frequencyAt(position, 1)), report) : undefined;
    const paint = (): void => {
      const frame = binding.read();
      slider?.paint(frame?.cursor === undefined ? undefined : xAt(Math.max(low, finite(frame.cursor)), 1), frame?.cursorText);
      const begun = plot.begin();
      if (!begun) return;
      const {context, width, height, paints} = begun;
      const inset = Math.ceil(paints.width / 2) + 1;
      const lines = quarterRows(width, height);
      for (let decade = 10 ** Math.ceil(Math.log10(low)); decade < high; decade *= 10) {
        const x = crisp(xAt(decade, width));
        lines.push([x, 0, x, height]);
      }
      dottedLines(context, lines, paints.grid);
      const nyquist = finite(frame?.sampleRate) / 2;
      const curve = (magnitudes: ArrayLike<number> | undefined): number[] => {
        const count = magnitudes?.length ?? 0;
        const bin = (index: number): number => clamp01(magnitudes![Math.max(0, Math.min(count - 1, index))]);
        const position = (x: number): number => frequencyAt(x, width) / nyquist * (count - 1);
        const valueAt = (x: number): number => {
          if (!magnitudes || count < 2 || nyquist <= 0) return 0;
          const at = position(x), index = Math.floor(at);
          if (index >= count - 1) return bin(count - 1);
          let value = monotone(bin(index - 1), bin(index), bin(index + 1), bin(index + 2), at - index);
          const last = Math.min(count - 1, Math.floor(position(x + .5)));
          for (let within = Math.max(0, Math.ceil(position(x - .5))); within <= last; within += 1) value = Math.max(value, bin(within));
          return value;
        };
        const points: number[] = [];
        for (let x = 0; x <= width; x += 1) points.push(height - inset - valueAt(x) * (height - 2 * inset));
        return points;
      };
      const points = curve(frame?.magnitudes);
      if (!isClearPaint(paints.fill)) {
        context.fillStyle = paints.fill;
        context.beginPath();
        context.moveTo(0, height);
        points.forEach((y, x) => context.lineTo(x, y));
        context.lineTo(width, height);
        // fill() closes the path itself.
        context.fill();
      }
      if (frame?.held && frame.held.length > 1 && !isClearPaint(paints.mark)) {
        const held = curve(frame.held);
        // A hairline, not dashes: over narrow peaks dashes fall apart.
        context.lineWidth = 1;
        context.strokeStyle = paints.mark;
        context.lineJoin = 'round';
        context.beginPath();
        held.forEach((y, x) => (x === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
        context.stroke();
      }
      context.lineWidth = paints.width;
      context.strokeStyle = paints.ink;
      context.lineJoin = 'round';
      context.beginPath();
      points.forEach((y, x) => (x === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
      context.stroke();
      if (frame?.cursor !== undefined) {
        const at = clamp01(xAt(Math.max(low, finite(frame.cursor)), 1));
        cursorLine(context, at, width, height, paints.cursor, points[Math.round(at * width)]);
      }
    };
    return {paint, destroy: () => { slider?.destroy(); plot.destroy(); }};
  });
}

// --- history ------------------------------------------------------------------------

/** What a history's binding reads each frame: the `values` over time, a `threshold`, and the `peaks` and `marks` to draw over them. */
export interface HistoryFrame {
  /** Recent values on 0…1, oldest first; each is one column, the newest at the right. */
  values: ArrayLike<number>;
  /** A value drawn as a dashed line across the columns, such as a gate or a detection threshold. */
  threshold?: number;
  /** A peak for each column on 0…1, drawn as a short line across it, such as a sample peak over an RMS level (DEC-119). */
  peaks?: ArrayLike<number>;
  /** The columns filled with the mark ink, such as the frames that were hits (DEC-119). */
  marks?: ArrayLike<boolean>;
}

/** The binding `mountHistory` takes: `read()`. */
export interface HistoryBinding {
  /** Pulled once per animation frame, or on `redraw()`; nothing draws an empty plot. */
  read(): HistoryFrame | undefined;
}

/**
 * A history: a column for each recent value, the newest at the right, and a
 * dashed line at a threshold where the frame has one. A column is a shade
 * with a line at its value, fainter the older it is and muted while it is
 * under the threshold; a marked one is filled. Values the caller keeps — a
 * level each block, an onset's strength each hit — are drawn as handed over.
 */
export function mountHistory(host: SignalHost, binding: HistoryBinding, options: SignalOptions = {}): SignalHandle {
  return mountSignal('history', host, options, (root) => {
    const plot = canvasPlot(root, 'history', options.label ?? 'History');
    const paint = (): void => {
      const frame = binding.read();
      const begun = plot.begin();
      if (!begun) return;
      const {context, width, height, paints} = begun;
      const values = frame?.values;
      const count = values?.length ?? 0;
      dottedLines(context, quarterRows(width, height), paints.grid);
      if (values && count > 0) {
        const column = width / count;
        const gap = column >= 6 ? 2 : column >= 4 ? 1 : 0;
        const marks = frame?.marks;
        const peaks = frame?.peaks;
        const passes = frame?.threshold === undefined ? 0 : clamp01(frame.threshold);
        for (let index = 0; index < count; index += 1) {
          const x = Math.floor(index * column);
          const next = Math.floor((index + 1) * column);
          const bar = Math.max(1, next - x - gap);
          const value = clamp01(values[index]);
          const top = Math.min(height - CAP, Math.round(height - value * height));
          const age = .3 + .7 * (index + 1) / count;
          if (value > 0) {
            if (marks?.[index] === true && !isClearPaint(paints.mark)) {
              context.fillStyle = paints.mark;
              context.fillRect(x, top, bar, height - top);
            } else {
              if (!isClearPaint(paints.fill)) {
                context.fillStyle = paints.fill;
                context.fillRect(x, top, bar, height - top);
              }
              context.globalAlpha = age;
              context.fillStyle = value < passes && !isClearPaint(paints.threshold) ? paints.threshold : paints.ink;
              context.fillRect(x, top, bar, CAP);
              context.globalAlpha = 1;
            }
          }
          const peak = peaks?.[index];
          if (peak !== undefined && Number.isFinite(peak) && peak > 0 && !isClearPaint(paints.peak)) {
            context.globalAlpha = age;
            context.fillStyle = paints.peak;
            context.fillRect(x, Math.min(height - 1, Math.round(height - clamp01(peak) * height)), bar, 1);
            context.globalAlpha = 1;
          }
          // The newest value is where the history is now.
          if (index === count - 1 && value > 0) head(context, x + bar / 2, top + CAP / 2, width, paints.ink);
        }
      }
      if (frame?.threshold !== undefined && !isClearPaint(paints.threshold)) {
        context.lineWidth = 1;
        context.strokeStyle = paints.threshold;
        context.setLineDash([4, 3]);
        rule(context, height - clamp01(frame.threshold) * height, width);
        context.setLineDash([]);
      }
    };
    return {paint, destroy: plot.destroy};
  });
}

// --- steps ----------------------------------------------------------------------------

/** Where a cycle of steps stands (DEC-131): how many, the one now, and those accented. */
export interface StepsState {
  /** How many steps, at least 1. */
  count: number;
  /** The step now, from 0; outside the steps, none is lit. */
  current: number;
  /** Steps with an ink line over them, such as the first beat of a bar. */
  accents?: readonly number[];
}

/** The binding `mountSteps` takes: `read()`. */
export interface StepsBinding {
  /** Pulled once per animation frame while it animates, or on `redraw()`. */
  read(): StepsState;
}

/** Options of `mountSteps`: those of `SignalOptions`. */
export type StepsOptions = SignalOptions;

/**
 * The steps of a cycle side by side, the current one inverted (DEC-131): the
 * beats of a bar, the steps of a sequence. A picture of where the cycle is,
 * named for assistive technology by its label, the step and the count.
 */
export function mountSteps(host: SignalHost, binding: StepsBinding, options: StepsOptions = {}): SignalHandle {
  return mountSignal('steps', host, options, (root) => {
    const document = root.ownerDocument;
    root.setAttribute('role', 'img');
    const label = options.label ?? 'Steps';
    root.setAttribute('aria-label', label);
    let cells: HTMLElement[] = [];
    let shown = '';
    return {
      paint(): void {
        const state = binding.read();
        const count = Math.max(1, Math.min(64, Math.trunc(finite(state.count, 1))));
        const current = Math.trunc(finite(state.current, -1));
        const accents = new Set((state.accents ?? []).map((index) => Math.trunc(index)));
        const key = `${count}:${current}:${[...accents].sort((a, b) => a - b).join(',')}`;
        if (key === shown) return;
        shown = key;
        if (cells.length !== count) {
          cells = Array.from({length: count}, () => {
            const cell = document.createElement('span');
            cell.className = 'wui-steps__step';
            setParts(cell, 'steps-step');
            return cell;
          });
          root.replaceChildren(...cells);
        }
        cells.forEach((cell, index) => {
          cell.toggleAttribute('data-current', index === current);
          cell.toggleAttribute('data-accent', accents.has(index));
        });
        root.setAttribute('aria-label', current >= 0 && current < count ? `${label}: ${current + 1} of ${count}` : label);
      },
    };
  });
}
