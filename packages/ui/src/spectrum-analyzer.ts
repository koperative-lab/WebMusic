import {mountStatus, statusStyle, type StatusState} from './status';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {installStyle, zeroSpecificity} from './internal/style';
import {
  analysisControlStyle, analysisLine, analysisMono, analysisMuted, setAnalysisStatusRegion,
} from './internal/analysis-controls';
import {ICON_PATHS, setIconButton} from './internal/icons';
import {neutralColor} from './internal/palette';
import {canvasPaint, isClearPaint} from './internal/canvas-ink';
import {partTokens} from './internal/dom';
const spectrumAnalyzerPart = partTokens('spectrum-analyzer');

/** A frequency-domain snapshot. Values are the analyser's bins in dB. */
export interface SpectrumAnalyzerFrame {
  bins: ArrayLike<number>;
  sampleRate: number;
  fftSize: number;
  minDb: number;
  maxDb: number;
}

export interface SpectrumAnalyzerState {
  frame?: SpectrumAnalyzerFrame;
  /** The number of source changes; a new source invalidates held peaks. */
  sourceRevision: number;
  frozen: boolean;
  peakHold: boolean;
  minFrequency: number;
  maxFrequency: number;
  status: 'loading' | 'waiting' | 'live' | 'paused' | 'unavailable' | 'frozen';
}

export interface SpectrumAnalyzerBinding {
  snapshot(): SpectrumAnalyzerState;
  setFrozen(value: boolean): void;
  setPeakHold(value: boolean): void;
  /** Called only for a user-selected frequency, not on every audio frame. */
  probe?(frequency: number, db: number | undefined): void;
  subscribe?(notify: () => void): () => void;
}

export interface SpectrumAnalyzerOptions {
  label?: string;
  onError?: (error: unknown) => void;
  stylesheet?: boolean;
}

export interface SpectrumAnalyzerHandle {
  element: HTMLElement;
  readonly selectedFrequency: number;
  update(): void;
  resetPeaks(): void;
  destroy(): void;
}

type SpectrumHost = HTMLElement | ShadowRoot;
const mounted = new WeakMap<SpectrumHost, SpectrumAnalyzerHandle>();

export const spectrumAnalyzerStyle = /* @__PURE__ */ zeroSpecificity(String.raw`${statusStyle}
${analysisControlStyle}
:where(.wui-spectrum-analyzer, .wui-spectrum-analyzer *) { box-sizing: border-box; }
:where(.wui-spectrum-analyzer) {
  display: grid;
  gap: .4rem;
  width: 100%;
  min-width: 0;
  color: var(--wm-spectrum-foreground, var(--wm-foreground, ${neutralColor('foreground')}));
  font: 400 .78rem/1.4 var(--wm-font-family, system-ui, sans-serif);
}
:where(.wui-spectrum-analyzer__toolbar) { border-color: var(--wm-spectrum-border, ${analysisLine}); }
:where(.wui-spectrum-analyzer__toolbar > *) { border-color: var(--wm-spectrum-border, ${analysisLine}); }
:where(.wui-spectrum-analyzer__button[aria-pressed="true"]) {
  background: var(--wm-spectrum-selected-background, var(--wm-foreground, ${neutralColor('foreground')}));
}
:where(.wui-spectrum-analyzer__plot:focus-visible) {
  outline: var(--wm-focus-ring, 2px solid var(--wm-foreground, ${neutralColor('foreground')}));
  outline-offset: -2px;
}
:where(.wui-spectrum-analyzer__readout) {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .65rem;
  min-width: 0; margin: 0;
  color: var(--wm-spectrum-muted, ${analysisMuted});
  font-variant-numeric: tabular-nums;
}
:where(.wui-spectrum-analyzer__readout > div) { display: flex; gap: .4rem; align-items: baseline; min-width: 0; }
:where(.wui-spectrum-analyzer__readout dt) { font: 400 .625rem/1.4 ${analysisMono}; text-transform: uppercase; letter-spacing: .06em; }
:where(.wui-spectrum-analyzer__readout dd) {
  margin: 0; min-width: 0; color: var(--wm-spectrum-foreground, var(--wm-foreground, ${neutralColor('foreground')}));
  font: 400 .75rem/1.4 ${analysisMono};
}
:where(.wui-spectrum-analyzer__plot) {
  display: block;
  width: 100%;
  height: var(--wm-spectrum-height, 11rem);
  min-height: 7rem;
  border: 0;
  background: var(--wm-spectrum-plot-background, var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)));
  touch-action: none;
  cursor: crosshair;
  /* What the plot is painted with (DEC-103): a canvas resolves no variable, so each token is given to a property
     the canvas does not otherwise use, and read back resolved. A change of one starts a transition, which repaints. */
  color: var(--wm-spectrum-trace, var(--wm-spectrum-foreground, var(--wm-foreground, ${neutralColor('foreground')})));
  caret-color: var(--wm-spectrum-grid, color-mix(in srgb, var(--wm-spectrum-muted, ${analysisMuted}) 25%, transparent));
  text-decoration-color: var(--wm-spectrum-axis, var(--wm-spectrum-muted, ${analysisMuted}));
  text-emphasis-color: var(--wm-spectrum-peak, var(--wm-spectrum-muted, ${analysisMuted}));
  column-rule-color: var(--wm-spectrum-cursor, var(--wm-spectrum-trace, var(--wm-spectrum-foreground, var(--wm-foreground, ${neutralColor('foreground')}))));
  stroke-width: var(--wm-spectrum-trace-width, 1.5px);
  transition: color 1ms, caret-color 1ms, text-decoration-color 1ms, text-emphasis-color 1ms, column-rule-color 1ms, stroke-width 1ms;
}
:where(.wui-spectrum-analyzer__status) { color: var(--wm-spectrum-muted, ${analysisMuted}); }
@media (max-width: 440px) { :where(.wui-spectrum-analyzer__readout > div) { flex-direction: column; gap: .1rem; } }
@media (forced-colors: active) {
  :where(.wui-spectrum-analyzer__plot) { border: 1px solid CanvasText; background: Canvas; }
  :where(.wui-spectrum-analyzer__button[aria-pressed="true"]) { background: Highlight; color: HighlightText; }
}
`);

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function frequencyLabel(frequency: number): string {
  if (frequency >= 1_000) return `${(frequency / 1_000).toFixed(frequency < 10_000 ? 1 : 0)} kHz`;
  return `${Math.round(frequency)} Hz`;
}

function range(state: SpectrumAnalyzerState): {min: number; max: number} {
  const nyquist = state.frame ? state.frame.sampleRate / 2 : 20_000;
  const min = clamp(Number.isFinite(state.minFrequency) ? state.minFrequency : 20, 1, Math.max(1, nyquist));
  const max = clamp(Number.isFinite(state.maxFrequency) ? state.maxFrequency : nyquist, min + 1, Math.max(min + 1, nyquist));
  return {min, max};
}

function frequencyAt(x: number, width: number, min: number, max: number): number {
  return min * Math.pow(max / min, clamp(x / Math.max(1, width), 0, 1));
}

function xAt(frequency: number, width: number, min: number, max: number): number {
  return width * Math.log(frequency / min) / Math.log(max / min);
}

function probeDb(frame: SpectrumAnalyzerFrame | undefined, frequency: number): number | undefined {
  if (!frame || frame.fftSize <= 0 || frame.sampleRate <= 0 || frame.bins.length === 0) return undefined;
  const index = clamp(Math.round(frequency * frame.fftSize / frame.sampleRate), 0, frame.bins.length - 1);
  const db = frame.bins[index];
  return Number.isFinite(db) ? db : undefined;
}

/** Mount an inspectable log-frequency spectrum. The caller owns audio and sampling. */
export function mountSpectrumAnalyzer(
  host: SpectrumHost,
  binding: SpectrumAnalyzerBinding,
  options: SpectrumAnalyzerOptions = {},
): SpectrumAnalyzerHandle {
  const document = host.ownerDocument;
  const view = document.defaultView;
  const report = createErrorSink(options.onError);
  const style = installStyle(document, 'spectrum-analyzer', spectrumAnalyzerStyle, options.stylesheet);
  const root = document.createElement('div');
  root.className = 'wui-spectrum-analyzer';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', options.label ?? 'Spectrum analyzer');
  root.setAttribute('part', `${spectrumAnalyzerPart('root')} surface`);

  const toolbar = document.createElement('div');
  toolbar.className = 'wui-spectrum-analyzer__toolbar wui-analysis-row';
  toolbar.setAttribute('part', spectrumAnalyzerPart('toolbar'));
  const freeze = document.createElement('button');
  freeze.className = 'wui-spectrum-analyzer__button wui-analysis-button';
  freeze.type = 'button';
  setIconButton(freeze, ICON_PATHS.freeze, 'Freeze');
  freeze.setAttribute('part', `spectrum-analyzer-button ${spectrumAnalyzerPart('freeze')}`);
  const peak = document.createElement('button');
  peak.className = 'wui-spectrum-analyzer__button wui-analysis-button';
  peak.type = 'button';
  setIconButton(peak, ICON_PATHS.hold, 'Peak hold');
  peak.setAttribute('part', `spectrum-analyzer-button ${spectrumAnalyzerPart('peak-hold')}`);
  const reset = document.createElement('button');
  reset.className = 'wui-spectrum-analyzer__button wui-analysis-button';
  reset.type = 'button';
  setIconButton(reset, ICON_PATHS.reset, 'Reset peaks');
  reset.setAttribute('part', `spectrum-analyzer-button ${spectrumAnalyzerPart('reset-peaks')}`);
  const readout = document.createElement('dl');
  readout.className = 'wui-spectrum-analyzer__readout';
  readout.setAttribute('part', spectrumAnalyzerPart('readout'));
  function readoutField(label: string): HTMLOutputElement {
    const field = document.createElement('div'); field.setAttribute('part', 'spectrum-analyzer-readout-item');
    const term = document.createElement('dt'); term.setAttribute('part', 'spectrum-analyzer-term');
    term.textContent = label;
    const detail = document.createElement('dd'); detail.setAttribute('part', 'spectrum-analyzer-value');
    const value = document.createElement('output'); value.setAttribute('part', 'spectrum-analyzer-output');
    value.setAttribute('aria-live', 'off');
    detail.append(value);
    field.append(term, detail);
    readout.append(field);
    return value;
  }
  const frequencyValue = readoutField('Frequency');
  const levelValue = readoutField('Level');
  const freezeGroup = document.createElement('div');
  freezeGroup.className = 'wui-analysis-group'; freezeGroup.setAttribute('part', 'spectrum-analyzer-group');
  freezeGroup.append(freeze);
  const peakGroup = document.createElement('div');
  peakGroup.className = 'wui-analysis-group'; peakGroup.setAttribute('part', 'spectrum-analyzer-group');
  peakGroup.append(peak, reset);
  toolbar.append(freezeGroup, peakGroup);

  const canvas = document.createElement('canvas');
  canvas.className = 'wui-spectrum-analyzer__plot';
  canvas.setAttribute('part', spectrumAnalyzerPart('plot'));
  canvas.setAttribute('role', 'slider');
  canvas.setAttribute('aria-label', 'Inspect frequency');
  canvas.tabIndex = 0;
  const status = document.createElement('div');
  status.className = 'wui-spectrum-analyzer__status';
  status.setAttribute('part', spectrumAnalyzerPart('status'));
  const statusMessage = document.createElement('span'); statusMessage.setAttribute('part', 'spectrum-analyzer-status-message');
  statusMessage.setAttribute('role', 'status');
  const waitingHost = document.createElement('div'); waitingHost.setAttribute('part', 'spectrum-analyzer-status-feedback');
  let feedback: StatusState = {kind: 'ready'};
  const waiting = mountStatus(waitingHost, {snapshot: () => feedback}, {
    stylesheet: false, classNames: {root: 'wui-status--embedded'},
  });
  status.append(statusMessage, waitingHost);
  root.append(readout, canvas, toolbar, status);

  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  let observer: ResizeObserver | undefined;
  let selectedFrequency = 1_000;
  let sourceRevision = Number.NaN;
  let held: Float32Array | undefined;
  let heldFrame: SpectrumAnalyzerFrame | undefined;
  let scheme: MediaQueryList | undefined;
  let pointerFrame = 0;
  let pendingFraction: number | undefined;
  // Layout and resolved ink, read only on mount, resize or a colour-scheme
  // change and always before this frame's DOM writes, never after them.
  let metrics: {width: number; height: number; ink: string; grid: string; axis: string; peak: string; cursor: string; traceWidth: number} | undefined;
  const isCurrent = (): boolean => !destroyed && claim.isCurrent();
  const measure = (): NonNullable<typeof metrics> => metrics ??= {
    width: Math.max(1, Math.round(canvas.clientWidth || root.clientWidth || 360)),
    height: Math.max(1, Math.round(canvas.clientHeight || 176)),
    // Leave the CSS background visible, including caller-provided plot colors. Each paint is a token's
    // value in effect (DEC-103); one that paints nothing leaves its lines or numbers out.
    ink: canvasPaint(canvas, 'color', '#444'),
    grid: canvasPaint(canvas, 'caret-color', 'rgba(102, 102, 102, 0.25)'),
    axis: canvasPaint(canvas, 'text-decoration-color', '#666'),
    peak: canvasPaint(canvas, 'text-emphasis-color', '#666'),
    cursor: canvasPaint(canvas, 'column-rule-color', '#444'),
    traceWidth: clamp(Number.parseFloat(canvasPaint(canvas, 'stroke-width', '1.5')) || 1.5, 0.5, 16),
  };

  const resetPeaks = (): void => {
    if (destroyed) return;
    held = undefined;
    heldFrame = undefined;
    update();
  };

  const draw = (
    state: SpectrumAnalyzerState, min: number, max: number, {width, height, ink, grid, axis, peak, cursor, traceWidth}: NonNullable<typeof metrics>,
  ): void => {
    const context = canvas.getContext('2d');
    if (!context) return;
    const ratio = Math.max(1, view?.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    // Without the numbers the trace has the whole plot, less the room its own line needs.
    const numbered = !isClearPaint(axis), lined = !isClearPaint(grid);
    const inset = Math.ceil(traceWidth / 2) + 1;
    const left = numbered ? 38 : inset;
    const right = numbered ? 10 : inset;
    const top = numbered ? 10 : inset;
    const bottom = numbered ? 24 : inset;
    const plotWidth = Math.max(1, width - left - right);
    const plotHeight = Math.max(1, height - top - bottom);
    const frame = state.frame;
    const axisFrame = frame ?? heldFrame;
    const minDb = axisFrame?.minDb ?? -100;
    const maxDb = axisFrame?.maxDb ?? -30;
    const dbRange = Math.max(1, maxDb - minDb);
    const yAt = (db: number) => top + (maxDb - clamp(db, minDb, maxDb)) / dbRange * plotHeight;

    context.strokeStyle = grid;
    context.fillStyle = axis;
    context.font = '10px ui-monospace, monospace';
    context.lineWidth = 1;
    for (const fraction of [0, .25, .5, .75, 1]) {
      const y = top + fraction * plotHeight;
      if (lined) {
        context.beginPath();
        context.moveTo(left, y + .5);
        context.lineTo(left + plotWidth, y + .5);
        context.stroke();
      }
      if (numbered) context.fillText(String(Math.round(maxDb - fraction * dbRange)), 4, y + 3);
    }
    for (const hz of [20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000]) {
      if (hz < min || hz > max) continue;
      const x = left + xAt(hz, plotWidth, min, max);
      if (lined) {
        context.beginPath();
        context.moveTo(x + .5, top);
        context.lineTo(x + .5, top + plotHeight);
        context.stroke();
      }
      if (numbered && [20, 100, 1_000, 10_000].includes(hz)) {
        context.fillText(hz >= 1_000 ? `${hz / 1_000}k` : String(hz), x + 2, height - 7);
      }
    }

    const paintBins = (bins: ArrayLike<number>, source: SpectrumAnalyzerFrame, color: string, lineWidth: number) => {
      const columns = new Float32Array(Math.ceil(plotWidth) + 1);
      columns.fill(-Infinity);
      const binHz = source.sampleRate / source.fftSize;
      const from = Math.max(1, Math.ceil(min / binHz));
      const to = Math.min(bins.length - 1, Math.floor(max / binHz));
      for (let index = from; index <= to; index += 1) {
        const db = bins[index];
        if (!Number.isFinite(db)) continue;
        const x = clamp(Math.round(xAt(index * binHz, plotWidth, min, max)), 0, columns.length - 1);
        columns[x] = Math.max(columns[x], db);
      }
      context.strokeStyle = color;
      context.lineWidth = lineWidth;
      context.beginPath();
      let started = false;
      for (let x = 0; x < columns.length; x += 1) {
        if (!Number.isFinite(columns[x])) continue;
        const y = yAt(columns[x]);
        if (!started) { context.moveTo(left + x, y); started = true; }
        else context.lineTo(left + x, y);
      }
      if (started) context.stroke();
    };
    if (state.peakHold && held && heldFrame && !isClearPaint(peak)) {
      context.setLineDash([4, 3]);
      paintBins(held, heldFrame, peak, 1);
      context.setLineDash([]);
    }
    if (frame) { context.lineJoin = 'round'; paintBins(frame.bins, frame, ink, traceWidth); }

    if (isClearPaint(cursor)) return;
    const cursorX = left + xAt(selectedFrequency, plotWidth, min, max);
    context.strokeStyle = cursor;
    context.lineWidth = 1;
    context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(cursorX, top);
    context.lineTo(cursorX, top + plotHeight);
    context.stroke();
    context.setLineDash([]);
  };

  const update = (): void => {
    if (!isCurrent()) return;
    try {
      const state = binding.snapshot();
      if (!isCurrent()) return;
      const size = measure();
      if (state.sourceRevision !== sourceRevision) {
        sourceRevision = state.sourceRevision;
        held = undefined;
        heldFrame = undefined;
      }
      const {min, max} = range(state);
      selectedFrequency = clamp(selectedFrequency, min, max);
      const frame = state.frame;
      if (!state.peakHold) {
        held = undefined;
        heldFrame = undefined;
      } else if (frame) {
        if (!held || held.length !== frame.bins.length || heldFrame?.fftSize !== frame.fftSize || heldFrame.sampleRate !== frame.sampleRate) {
          held = Float32Array.from(frame.bins);
        } else {
          for (let index = 0; index < held.length; index += 1) {
            const db = frame.bins[index];
            if (Number.isFinite(db)) held[index] = Math.max(held[index], db);
          }
        }
        heldFrame = frame;
      }
      freeze.setAttribute('aria-pressed', String(state.frozen));
      freeze.disabled = !state.frozen && !frame;
      peak.setAttribute('aria-pressed', String(state.peakHold));
      reset.disabled = !state.peakHold || !held;
      canvas.setAttribute('aria-valuemin', String(Math.round(min)));
      canvas.setAttribute('aria-valuemax', String(Math.round(max)));
      canvas.setAttribute('aria-valuenow', String(Math.round(selectedFrequency)));
      const db = probeDb(frame, selectedFrequency);
      const valueText = `${frequencyLabel(selectedFrequency)}${db === undefined ? '' : `, ${db.toFixed(1)} dB`}`;
      canvas.setAttribute('aria-valuetext', valueText);
      frequencyValue.textContent = frequencyLabel(selectedFrequency);
      levelValue.textContent = db === undefined ? '—' : `${db.toFixed(1)} dB`;
      const statusText = ({
        loading: 'Loading audio',
        waiting: 'Waiting for playback',
        live: '',
        paused: '',
        unavailable: 'Analyser unavailable',
        frozen: '',
      } as const)[state.status];
      const pending = state.status === 'waiting' || state.status === 'loading';
      setAnalysisStatusRegion(status, statusMessage, statusText, pending);
      feedback = {kind: state.status === 'loading' ? 'loading' : pending ? 'waiting' : 'ready', message: pending ? statusText : ''};
      waiting.update();
      root.dataset.state = state.status;
      draw(state, min, max, size);
    } catch (error) {
      report(error);
    }
  };

  const setProbe = (frequency: number): void => {
    if (!isCurrent()) return;
    try {
      const state = binding.snapshot();
      if (!isCurrent()) return;
      const {min, max} = range(state);
      const next = clamp(frequency, min, max);
      if (next === selectedFrequency) return;
      selectedFrequency = next;
      update();
      if (isCurrent()) binding.probe?.(next, probeDb(state.frame, next));
    } catch (error) { report(error); }
  };

  const pointerFraction = (event: PointerEvent): number => {
    const rect = canvas.getBoundingClientRect();
    const plotLeft = 38;
    const plotWidth = Math.max(1, rect.width - plotLeft - 10);
    return clamp((event.clientX - rect.left - plotLeft) / plotWidth, 0, 1);
  };
  const probeFraction = (fraction: number): void => {
    if (!isCurrent()) return;
    try {
      const state = binding.snapshot();
      if (!isCurrent()) return;
      const {min, max} = range(state);
      setProbe(frequencyAt(fraction, 1, min, max));
    } catch (error) { report(error); }
  };
  const cancelPointerFrame = (): void => {
    if (pointerFrame) view?.cancelAnimationFrame?.(pointerFrame);
    pointerFrame = 0;
    pendingFraction = undefined;
  };
  const flushPointer = (): void => {
    pointerFrame = 0;
    const fraction = pendingFraction;
    pendingFraction = undefined;
    if (fraction !== undefined) probeFraction(fraction);
  };
  const onPointerDown = (event: PointerEvent): void => {
    if (!isCurrent()) return;
    cancelPointerFrame();
    try { probeFraction(pointerFraction(event)); } catch (error) { report(error); }
  };
  // Hover can fire several times per frame; apply only the latest position, once per frame.
  const onPointerMove = (event: PointerEvent): void => {
    if (!isCurrent()) return;
    try { pendingFraction = pointerFraction(event); } catch (error) { report(error); return; }
    if (pointerFrame) return;
    if (view?.requestAnimationFrame) pointerFrame = view.requestAnimationFrame(flushPointer);
    else flushPointer();
  };
  const remeasure = (): void => {
    metrics = undefined;
    update();
  };
  // A paint token changed where the plot reads it: its property's transition says so.
  const onPaint = (event: Event): void => { if (event.target === canvas && isCurrent()) remeasure(); };
  const onKey = (event: KeyboardEvent): void => {
    if (!isCurrent()) return;
    try {
      const {min, max} = range(binding.snapshot());
      if (!isCurrent()) return;
      const step = event.shiftKey ? 2 : Math.pow(2, 1 / 12);
      let next: number | undefined;
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = selectedFrequency * step;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = selectedFrequency / step;
      else if (event.key === 'Home') next = min;
      else if (event.key === 'End') next = max;
      if (next === undefined) return;
      event.preventDefault();
      setProbe(next);
    } catch (error) { report(error); }
  };
  const onFreeze = (): void => {
    try { binding.setFrozen(!binding.snapshot().frozen); update(); } catch (error) { report(error); }
  };
  const onPeak = (): void => {
    try { binding.setPeakHold(!binding.snapshot().peakHold); update(); } catch (error) { report(error); }
  };
  freeze.addEventListener('click', onFreeze);
  peak.addEventListener('click', onPeak);
  reset.addEventListener('click', resetPeaks);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('transitionrun', onPaint);

  const handle: SpectrumAnalyzerHandle = {
    element: root,
    get selectedFrequency() { return selectedFrequency; },
    update,
    resetPeaks,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      try { unsubscribe?.(); } catch (error) { report(error); }
      observer?.disconnect();
      scheme?.removeEventListener?.('change', remeasure);
      cancelPointerFrame();
      freeze.removeEventListener('click', onFreeze);
      peak.removeEventListener('click', onPeak);
      reset.removeEventListener('click', resetPeaks);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('keydown', onKey);
      canvas.removeEventListener('transitionrun', onPaint);
      claim.release();
      waiting.destroy();
      root.remove();
      style?.remove();
    },
  };
  const claim = claimHost(mounted, host, handle);
  claim.destroyPrevious();
  if (!isCurrent()) return handle;
  host.append(...(style ? [style] : []), root);
  if (!isCurrent()) return handle;
  update();
  if (!isCurrent()) return handle;
  if (view?.ResizeObserver) {
    try {
      const nextObserver = new view.ResizeObserver(remeasure);
      if (!isCurrent()) nextObserver.disconnect();
      else {
        observer = nextObserver;
        nextObserver.observe(root);
      }
    }
    catch (error) { report(error); }
  }
  if (isCurrent() && view?.matchMedia) {
    try {
      scheme = view.matchMedia('(prefers-color-scheme: dark)');
      scheme.addEventListener?.('change', remeasure);
    }
    catch (error) { report(error); }
  }
  if (isCurrent() && binding.subscribe) {
    try {
      const cleanup = binding.subscribe(update);
      if (isCurrent()) unsubscribe = cleanup;
      else cleanup();
    }
    catch (error) { report(error); }
  }
  return handle;
}
