// The spectrum analyser's panel, composed from UI Kit objects (DEC-110,
// DEC-116): readouts of the frequency and the level under the cursor, a
// spectroscope on a logarithmic axis with the held peaks dashed and a cursor
// that a press, a drag or the keys move, then toggles to freeze and to hold
// peaks and a button to reset them.
import {mountSpectroscope, type SignalHandle} from '@webmusic/ui/signal';
import {createAnalysisPanel} from './analysis-panel';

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
  /** Called only for a frequency the user inspects, not on every audio frame. */
  probe?(frequency: number, db: number | undefined): void;
  subscribe?(notify: () => void): () => void;
}

export interface SpectrumAnalyzerHandle {
  element: HTMLElement;
  readonly selectedFrequency: number;
  update(): void;
  resetPeaks(): void;
  destroy(): void;
}

/**
 * The panel's own look: the line and the inks it reads, the height of the
 * spectroscope and its paints, each through the `--wm-spectrum-*` token it
 * read before it was built from objects.
 */
export const spectrumPanelStyle = [
  ':where([part~="audio-spectrum-analyzer-root"]){' +
    'background:var(--wm-audio-spectrum-analyzer-surface-background,var(--wm-analysis-surface-background,var(--wm-component-background,var(--wm-analysis-background,var(--wm-surface,light-dark(#fff,#111))))));' +
    'color:var(--wm-audio-spectrum-analyzer-surface-foreground,var(--wm-analysis-foreground,var(--wm-component-foreground,var(--wm-foreground,light-dark(#444,#ccc)))));' +
    'border:var(--wm-audio-spectrum-analyzer-surface-border,var(--wm-analysis-surface-border,var(--wm-component-border,var(--wm-analysis-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))))));' +
    'border-radius:var(--wm-audio-spectrum-analyzer-surface-radius,var(--wm-analysis-surface-radius,var(--wm-component-radius,var(--wm-analysis-radius,var(--wm-control-radius,0)))));' +
    'padding:var(--wm-audio-spectrum-analyzer-surface-padding,var(--wm-analysis-surface-padding,var(--wm-component-padding,var(--wm-analysis-padding,.6rem))));' +
    '--waa-line:var(--wm-spectrum-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    '--waa-muted:var(--wm-spectrum-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    '--waa-ink:var(--wm-spectrum-selected-background,var(--wm-foreground,light-dark(#111,#eee)))}',
  ':where([part~="audio-spectrum-analyzer-plot"]){height:var(--wm-spectrum-height,11rem);' +
    '--wm-spectroscope-background:var(--wm-spectrum-plot-background,var(--wm-surface-muted,light-dark(#f3f3f3,#1c1c1c)));' +
    '--wm-spectroscope-ink:var(--wm-spectrum-trace,var(--wm-spectrum-foreground,var(--wm-foreground,light-dark(#111,#eee))));' +
    '--wm-spectroscope-width:var(--wm-spectrum-trace-width,1.5px);' +
    '--wm-spectroscope-grid:var(--wm-spectrum-grid,color-mix(in srgb, var(--wm-spectrum-muted, var(--wm-foreground-muted, light-dark(#777, #aaa))) 25%, transparent));' +
    '--wm-spectroscope-held:var(--wm-spectrum-peak,var(--wm-spectrum-muted,var(--wm-foreground-muted,light-dark(#777,#aaa))));' +
    '--wm-spectroscope-cursor:var(--wm-spectrum-cursor,var(--wm-spectrum-trace,var(--wm-spectrum-foreground,var(--wm-foreground,light-dark(#111,#eee)))))}',
].join('\n');

/** The frame's parts, named after this analyser. */
const FRAME = {
  root: 'audio-spectrum-analyzer-root', readouts: 'audio-spectrum-analyzer-readouts', readout: 'audio-spectrum-analyzer-readout', term: 'audio-spectrum-analyzer-term', value: 'audio-spectrum-analyzer-value', unit: 'audio-spectrum-analyzer-unit',
  controls: 'audio-spectrum-analyzer-controls', status: 'audio-spectrum-analyzer-status', statusMessage: 'audio-spectrum-analyzer-status-message', statusFeedback: 'audio-spectrum-analyzer-status-feedback',
} as const;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function frequencyLabel(frequency: number): string {
  if (frequency >= 1_000) return `${(frequency / 1_000).toFixed(frequency < 10_000 ? 1 : 0)} kHz`;
  return `${Math.round(frequency)} Hz`;
}

/** The frequencies drawn: the state's, inside what the frame's sample rate can carry. */
function range(state: SpectrumAnalyzerState): {min: number; max: number} {
  const nyquist = state.frame ? state.frame.sampleRate / 2 : 20_000;
  const min = clamp(Number.isFinite(state.minFrequency) ? state.minFrequency : 20, 1, Math.max(1, nyquist));
  const max = clamp(Number.isFinite(state.maxFrequency) ? state.maxFrequency : nyquist, min + 1, Math.max(min + 1, nyquist));
  return {min, max};
}

function probeDb(frame: SpectrumAnalyzerFrame | undefined, frequency: number): number | undefined {
  if (!frame || frame.fftSize <= 0 || frame.sampleRate <= 0 || frame.bins.length === 0) return undefined;
  const index = clamp(Math.round(frequency * frame.fftSize / frame.sampleRate), 0, frame.bins.length - 1);
  const db = frame.bins[index];
  return Number.isFinite(db) ? db : undefined;
}

/** Bins in dB as magnitudes on 0…1 between the frame's floor and ceiling. */
function magnitudes(bins: ArrayLike<number>, frame: SpectrumAnalyzerFrame): Float32Array {
  const span = Math.max(1, frame.maxDb - frame.minDb);
  const out = new Float32Array(bins.length);
  for (let index = 0; index < bins.length; index += 1) {
    const db = bins[index]!;
    out[index] = Number.isFinite(db) ? clamp((db - frame.minDb) / span, 0, 1) : 0;
  }
  return out;
}

/** Mount the panel at the end of `host`. The caller owns audio and sampling. */
export function mountSpectrumPanel(
  host: HTMLElement | ShadowRoot,
  binding: SpectrumAnalyzerBinding,
  options: {label?: string; onError?: (error: unknown) => void} = {},
): SpectrumAnalyzerHandle {
  const report = (error: unknown): void => { try { options.onError?.(error); } catch { /* The error boundary is not a second error source. */ } };
  const panel = createAnalysisPanel(host, FRAME, options.label ?? 'Spectrum analyzer', report);
  let state: SpectrumAnalyzerState = {sourceRevision: 0, frozen: false, peakHold: false, minFrequency: 20, maxFrequency: 20_000, status: 'waiting'};
  let selectedFrequency = 1_000;
  let sourceRevision = Number.NaN;
  let held: Float32Array | undefined;
  let heldFrame: SpectrumAnalyzerFrame | undefined;
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  let scope: SignalHandle | undefined;
  let scopeRange = '';
  const guard = (work: () => void): void => { if (destroyed) return; try { work(); } catch (error) { report(error); } };
  let update = (): void => {};
  const resetPeaks = (): void => guard(() => {
    held = undefined;
    heldFrame = undefined;
    update();
  });
  try {
    const [frequencyValue, levelValue] = panel.readouts([{part: 'audio-spectrum-analyzer-frequency', term: 'Frequency'}, {part: 'audio-spectrum-analyzer-level', term: 'Level'}], 'small');
    const plot = panel.place('audio-spectrum-analyzer-plot', panel.root, 'div', 'plot');
    const setProbe = (frequency: number): void => guard(() => {
      const {min, max} = range(state);
      const next = clamp(frequency, min, max);
      if (next === selectedFrequency) return;
      selectedFrequency = next;
      update();
      binding.probe?.(next, probeDb(state.frame, next));
    });
    /** The spectroscope's axis is fixed when it mounts: a new range mounts it again. */
    const mountScope = (min: number, max: number): void => {
      scope?.destroy();
      scope = mountSpectroscope(plot, {
        read: () => {
          const frame = state.frame ?? heldFrame;
          const db = probeDb(state.frame, selectedFrequency);
          return {
            magnitudes: state.frame ? magnitudes(state.frame.bins, state.frame) : new Float32Array(0),
            sampleRate: frame?.sampleRate ?? 48_000,
            ...(state.peakHold && held && heldFrame ? {held: magnitudes(held, heldFrame)} : {}),
            cursor: selectedFrequency,
            cursorText: `${frequencyLabel(selectedFrequency)}${db === undefined ? '' : `, ${db.toFixed(1)} dB`}`,
          };
        },
        setCursor: setProbe,
      }, {animate: false, fill: true, minFrequency: min, maxFrequency: max, label: 'Inspect frequency', onError: report});
      scopeRange = `${min}:${max}`;
    };
    const {min, max} = range(state);
    mountScope(min, max);
    const freezeGroup = panel.group('audio-spectrum-analyzer-freeze-group');
    panel.toggle(freezeGroup, 'audio-spectrum-analyzer-freeze', 'Freeze', 'freeze', () => ({on: state.frozen, disabled: !state.frozen && !state.frame}),
      (on) => guard(() => { binding.setFrozen(on); update(); }));
    const peakGroup = panel.group('audio-spectrum-analyzer-peak-group');
    panel.toggle(peakGroup, 'audio-spectrum-analyzer-peak-hold', 'Peak hold', 'hold', () => ({on: state.peakHold}),
      (on) => guard(() => { binding.setPeakHold(on); update(); }));
    panel.button(peakGroup, 'audio-spectrum-analyzer-reset-peaks', 'Reset peaks', 'reset', () => ({disabled: !state.peakHold || !held}), resetPeaks);
    panel.status('');
    panel.finish('audio-spectrum-analyzer', spectrumPanelStyle);

    update = (): void => guard(() => {
      state = binding.snapshot();
      if (state.sourceRevision !== sourceRevision) {
        sourceRevision = state.sourceRevision;
        held = undefined;
        heldFrame = undefined;
      }
      const {min, max} = range(state);
      if (`${min}:${max}` !== scopeRange) mountScope(min, max);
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
            const db = frame.bins[index]!;
            if (Number.isFinite(db)) held[index] = Math.max(held[index]!, db);
          }
        }
        heldFrame = frame;
      }
      const db = probeDb(frame, selectedFrequency);
      const set = (node: HTMLElement, text: string): void => { if (node.textContent !== text) node.textContent = text; };
      set(frequencyValue!, frequencyLabel(selectedFrequency));
      set(levelValue!, db === undefined ? '—' : `${db.toFixed(1)} dB`);
      const statusText = ({loading: 'Loading audio', waiting: 'Waiting for playback', live: '', paused: '', unavailable: 'Analyser unavailable', frozen: ''} as const)[state.status];
      const pending = state.status === 'loading' ? 'loading' : state.status === 'waiting' ? 'waiting' : undefined;
      panel.status(statusText, pending);
      panel.root.dataset.state = state.status;
      scope!.redraw();
      panel.repaint();
    });
    unsubscribe = binding.subscribe?.(() => update());
    update();
  } catch (error) {
    // A failed mount leaves nothing behind.
    try { unsubscribe?.(); } catch (cleanupError) { report(cleanupError); }
    scope?.destroy();
    panel.destroy();
    throw error;
  }
  return {
    element: panel.root,
    get selectedFrequency() { return selectedFrequency; },
    update: () => update(),
    resetPeaks,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { unsubscribe?.(); } catch (error) { report(error); }
      scope?.destroy();
      panel.destroy();
    },
  };
}
