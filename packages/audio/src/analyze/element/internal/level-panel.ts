// The level analyser's panel, composed from UI Kit objects (DEC-110, DEC-119):
// readouts of RMS, held peak and crest, a history of the recent RMS with a
// tick at each sample peak and a dashed line at the threshold, a toggle to
// freeze, a button to reset the hold and a slider for the threshold.
import {mountHistory, type SignalHandle} from '@webmusic/ui/signal';
import {createAnalysisPanel} from './analysis-panel';

/** A sampled window from a caller-owned signal graph, expressed in dBFS. */
export interface LevelAnalyzerSample {
  rmsDbfs: number;
  peakDbfs: number;
}

export interface LevelAnalyzerState {
  sample?: LevelAnalyzerSample;
  heldPeakDbfs?: number;
  history: readonly LevelAnalyzerSample[];
  thresholdDbfs: number;
  frozen: boolean;
  status: string;
  /** Waiting for a source or playback: the shared signal in place of the status line. */
  waiting?: boolean;
  /** Source work under way; it comes before waiting. */
  loading?: boolean;
}

export interface LevelAnalyzerActions {
  onThresholdChange(value: number): void;
  onFreezeChange(frozen: boolean): void;
  onResetHold(): void;
}

export interface LevelAnalyzerHandle {
  element: HTMLElement;
  update(state: LevelAnalyzerState): void;
  destroy(): void;
}

/** The frame's parts, named after this analyser. */
const FRAME = {
  root: 'audio-level-analyzer-root', readouts: 'audio-level-analyzer-readouts', readout: 'audio-level-analyzer-readout', term: 'audio-level-analyzer-term', value: 'audio-level-analyzer-value', unit: 'audio-level-analyzer-unit',
  controls: 'audio-level-analyzer-controls', status: 'audio-level-analyzer-status', statusMessage: 'audio-level-analyzer-status-message', statusFeedback: 'audio-level-analyzer-status-feedback',
} as const;

const MIN_DB = -60;
const MAX_DB = 0;
const COLUMNS = 64;

/**
 * The panel's own look: the line and the inks it reads, the height of the
 * history and the paints of its columns, ticks and threshold, each through
 * the `--wm-level-analyzer-*` token it read before it was built from objects.
 */
export const levelPanelStyle = [
  ':where([part~="audio-level-analyzer-root"]){' +
    'background:var(--wm-audio-level-analyzer-surface-background,var(--wm-analysis-surface-background,var(--wm-component-background,var(--wm-analysis-background,var(--wm-surface,light-dark(#fff,#111))))));' +
    'color:var(--wm-audio-level-analyzer-surface-foreground,var(--wm-analysis-foreground,var(--wm-component-foreground,var(--wm-foreground,light-dark(#444,#ccc)))));' +
    'border:var(--wm-audio-level-analyzer-surface-border,var(--wm-analysis-surface-border,var(--wm-component-border,var(--wm-analysis-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))))));' +
    'border-radius:var(--wm-audio-level-analyzer-surface-radius,var(--wm-analysis-surface-radius,var(--wm-component-radius,var(--wm-analysis-radius,var(--wm-control-radius,0)))));' +
    'padding:var(--wm-audio-level-analyzer-surface-padding,var(--wm-analysis-surface-padding,var(--wm-component-padding,var(--wm-analysis-padding,.6rem))));' +
    '--waa-line:var(--wm-level-analyzer-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    '--waa-muted:var(--wm-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    '--waa-ink:var(--wm-foreground,light-dark(#111,#eee))}',
  ':where([part~="audio-level-analyzer-plot"]){height:var(--wm-level-analyzer-height,94px);' +
    '--wm-history-ink:var(--wm-level-analyzer-rms,var(--wm-foreground-muted,light-dark(#999,#666)));' +
    '--wm-history-peak:var(--wm-level-analyzer-peak,var(--wm-foreground,light-dark(#111,#eee)));' +
    '--wm-history-threshold:var(--wm-level-analyzer-threshold,var(--wm-foreground-muted,light-dark(#777,#aaa)))}',
  // A sample peak at or over the threshold is outlined in the danger colour.
  ':where([part~="audio-level-analyzer-plot"][data-over="true"]){outline:2px solid var(--wm-danger,var(--wm-foreground,light-dark(#111,#eee)));outline-offset:-2px}',
].join('\n');

const heightFor = (db: number): number => Math.max(0, Math.min(1, (db - MIN_DB) / (MAX_DB - MIN_DB)));
const formatDb = (db: number | undefined): string => (db === undefined || !Number.isFinite(db) ? '--' : db.toFixed(1));

/** Mount the panel at the end of `host`. Signal acquisition stays with the caller. */
export function mountLevelPanel(host: HTMLElement, actions: LevelAnalyzerActions, onError?: (error: unknown) => void): LevelAnalyzerHandle {
  const report = (error: unknown): void => { try { onError?.(error); } catch { /* The error boundary is not a second error source. */ } };
  const panel = createAnalysisPanel(host, FRAME, 'Level analyzer', report);
  let state: LevelAnalyzerState = {history: [], thresholdDbfs: -12, frozen: false, status: ''};
  let history: SignalHandle | undefined;
  try {
    const [rms, peak, crest] = panel.readouts([
      {part: 'audio-level-analyzer-rms', term: 'RMS', unit: 'dB'},
      {part: 'audio-level-analyzer-peak', term: 'Peak hold', unit: 'dB'},
      {part: 'audio-level-analyzer-crest', term: 'Crest', unit: 'dB'},
    ]);
    const plot = panel.place('audio-level-analyzer-plot', panel.root, 'div', 'plot');
    history = mountHistory(plot, {
      read: () => {
        const recent = state.history.slice(-COLUMNS);
        const pad = COLUMNS - recent.length;
        return {
          values: Array.from({length: COLUMNS}, (_, index) => (index < pad ? 0 : heightFor(recent[index - pad]!.rmsDbfs))),
          peaks: Array.from({length: COLUMNS}, (_, index) => (index < pad ? Number.NaN : heightFor(recent[index - pad]!.peakDbfs))),
          threshold: heightFor(state.thresholdDbfs),
        };
      },
    }, {animate: false, fill: true, label: 'Recent RMS and sample peak', onError: report});
    panel.own(history);
    const scale = panel.place('audio-level-analyzer-scale', panel.root, 'div', 'scale');
    for (const text of ['-60 dBFS', '-30', '0']) {
      const mark = panel.place('audio-level-analyzer-scale-label', scale, 'span');
      mark.textContent = text;
    }
    const group = panel.group('audio-level-analyzer-actions');
    panel.toggle(group, 'audio-level-analyzer-freeze', 'Freeze', 'freeze', () => ({on: state.frozen}), (on) => actions.onFreezeChange(on));
    panel.button(group, 'audio-level-analyzer-reset', 'Reset hold', 'reset', () => ({}), () => actions.onResetHold());
    panel.fader({cell: 'audio-level-analyzer-threshold', label: 'audio-level-analyzer-threshold-label', slider: 'audio-level-analyzer-threshold-slider', value: 'audio-level-analyzer-threshold-value'}, 'Peak threshold', {
      read: () => ({value: state.thresholdDbfs, min: MIN_DB, max: MAX_DB, step: 1}),
      set: (value) => actions.onThresholdChange(Math.round(value)),
      format: (value) => `${Math.round(value)} dBFS`,
    });
    panel.status('');
    panel.finish('audio-level-analyzer', levelPanelStyle);

    let destroyed = false;
    return {
      element: panel.root,
      update(next) {
        if (destroyed) return;
        state = next;
        const pending = next.loading ? 'loading' : next.waiting ? 'waiting' : undefined;
        panel.status(next.status, pending);
        const set = (node: HTMLElement, text: string): void => { if (node.textContent !== text) node.textContent = text; };
        set(rms!, formatDb(next.sample?.rmsDbfs));
        set(peak!, formatDb(next.heldPeakDbfs));
        set(crest!, formatDb(next.sample ? next.sample.peakDbfs - next.sample.rmsDbfs : undefined));
        plot.dataset.over = String((next.sample?.peakDbfs ?? -Infinity) >= next.thresholdDbfs);
        history!.element.setAttribute('aria-label', next.sample
          ? `Recent RMS and sample peak; RMS ${formatDb(next.sample.rmsDbfs)} dBFS, sample peak ${formatDb(next.sample.peakDbfs)} dBFS`
          : 'Recent RMS and sample peak; no signal');
        history!.redraw();
        panel.repaint();
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        panel.destroy();
      },
    };
  } catch (error) {
    // A failed mount leaves nothing behind.
    panel.destroy();
    throw error;
  }
}
