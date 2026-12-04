// The transient analyser's panel, composed from UI Kit objects (DEC-110,
// DEC-116): readouts of strength, hits and the last interval, a history of
// recent attack strength with the hits marked and a dashed line at the
// threshold, a toggle to freeze, a button to clear and a slider for the
// sensitivity.
import {mountHistory, type SignalHandle} from '@webmusic/ui/signal';
import {createAnalysisPanel} from './analysis-panel';

export interface TransientAnalyzerSample {
  strength: number;
  hit: boolean;
}

export interface TransientAnalyzerState {
  sample?: TransientAnalyzerSample;
  history: readonly TransientAnalyzerSample[];
  sensitivity: number;
  threshold: number;
  frozen: boolean;
  hitCount: number;
  lastIntervalMs?: number;
  status: string;
  /** Waiting for a source or playback: the shared signal in place of the status line. */
  waiting?: boolean;
  /** Source work under way; it comes before waiting. */
  loading?: boolean;
}

export interface TransientAnalyzerActions {
  onSensitivityChange(value: number): void;
  onFreezeChange(frozen: boolean): void;
  onClear(): void;
}

export interface TransientAnalyzerHandle {
  element: HTMLElement;
  update(state: TransientAnalyzerState): void;
  destroy(): void;
}

/** The frame's parts, named after this analyser. */
const FRAME = {
  root: 'audio-transient-analyzer-root', readouts: 'audio-transient-analyzer-readouts', readout: 'audio-transient-analyzer-readout', term: 'audio-transient-analyzer-term', value: 'audio-transient-analyzer-value', unit: 'audio-transient-analyzer-unit',
  controls: 'audio-transient-analyzer-controls', status: 'audio-transient-analyzer-status', statusMessage: 'audio-transient-analyzer-status-message', statusFeedback: 'audio-transient-analyzer-status-feedback',
} as const;

const COLUMNS = 64;

/**
 * The panel's own look: the line and the inks it reads, the height of the
 * history and the paints of its columns, hits and threshold, each through
 * the `--wm-transient-analyzer-*` token it read before it was built from objects.
 */
export const transientPanelStyle = [
  ':where([part~="audio-transient-analyzer-root"]){' +
    'background:var(--wm-audio-transient-analyzer-surface-background,var(--wm-analysis-surface-background,var(--wm-component-background,var(--wm-analysis-background,var(--wm-surface,light-dark(#fff,#111))))));' +
    'color:var(--wm-audio-transient-analyzer-surface-foreground,var(--wm-analysis-foreground,var(--wm-component-foreground,var(--wm-foreground,light-dark(#444,#ccc)))));' +
    'border:var(--wm-audio-transient-analyzer-surface-border,var(--wm-analysis-surface-border,var(--wm-component-border,var(--wm-analysis-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))))));' +
    'border-radius:var(--wm-audio-transient-analyzer-surface-radius,var(--wm-analysis-surface-radius,var(--wm-component-radius,var(--wm-analysis-radius,var(--wm-control-radius,0)))));' +
    'padding:var(--wm-audio-transient-analyzer-surface-padding,var(--wm-analysis-surface-padding,var(--wm-component-padding,var(--wm-analysis-padding,.6rem))));' +
    '--waa-line:var(--wm-transient-analyzer-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    '--waa-muted:var(--wm-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    '--waa-ink:var(--wm-foreground,light-dark(#111,#eee))}',
  ':where([part~="audio-transient-analyzer-plot"]){height:var(--wm-transient-analyzer-height,96px);' +
    '--wm-history-ink:var(--wm-transient-analyzer-strength,var(--wm-foreground-muted,light-dark(#999,#666)));' +
    '--wm-history-mark:var(--wm-transient-analyzer-hit,var(--wm-foreground,light-dark(#111,#eee)));' +
    '--wm-history-threshold:var(--wm-transient-analyzer-threshold,var(--wm-foreground-muted,light-dark(#777,#aaa)))}',
].join('\n');

const percent = (value: number): string => `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;

/** Mount the panel at the end of `host`. Sampling and detection stay with the caller. */
export function mountTransientPanel(host: HTMLElement, actions: TransientAnalyzerActions, onError?: (error: unknown) => void): TransientAnalyzerHandle {
  const report = (error: unknown): void => { try { onError?.(error); } catch { /* The error boundary is not a second error source. */ } };
  const panel = createAnalysisPanel(host, FRAME, 'Transient analyzer', report);
  let state: TransientAnalyzerState = {history: [], sensitivity: .55, threshold: .45, frozen: false, hitCount: 0, status: ''};
  let history: SignalHandle | undefined;
  try {
    const [strength, hits, interval] = panel.readouts([
      {part: 'audio-transient-analyzer-strength', term: 'Strength'},
      {part: 'audio-transient-analyzer-hits', term: 'Hits'},
      {part: 'audio-transient-analyzer-interval', term: 'Last interval', unit: 'ms'},
    ]);
    const plot = panel.place('audio-transient-analyzer-plot', panel.root, 'div', 'plot');
    history = mountHistory(plot, {
      read: () => {
        const recent = state.history.slice(-COLUMNS);
        const pad = COLUMNS - recent.length;
        return {
          values: Array.from({length: COLUMNS}, (_, index) => (index < pad ? 0 : Math.max(0, Math.min(1, recent[index - pad]!.strength)))),
          marks: Array.from({length: COLUMNS}, (_, index) => index >= pad && recent[index - pad]!.hit === true),
          threshold: Math.max(0, Math.min(1, state.threshold)),
        };
      },
    }, {animate: false, fill: true, label: 'Recent attack strength', onError: report});
    panel.own(history);
    const group = panel.group('audio-transient-analyzer-actions');
    panel.toggle(group, 'audio-transient-analyzer-freeze', 'Freeze', 'freeze', () => ({on: state.frozen}), (on) => actions.onFreezeChange(on));
    panel.button(group, 'audio-transient-analyzer-clear', 'Clear', 'clear', () => ({}), () => actions.onClear());
    panel.fader({cell: 'audio-transient-analyzer-sensitivity', label: 'audio-transient-analyzer-sensitivity-label', slider: 'audio-transient-analyzer-sensitivity-slider', value: 'audio-transient-analyzer-sensitivity-value'}, 'Sensitivity', {
      read: () => ({value: Math.round(state.sensitivity * 100), min: 0, max: 100, step: 1}),
      set: (value) => actions.onSensitivityChange(Math.round(value) / 100),
      format: (value) => `${Math.round(value)}%`,
    });
    panel.status('');
    panel.finish('audio-transient-analyzer', transientPanelStyle);

    let destroyed = false;
    return {
      element: panel.root,
      update(next) {
        if (destroyed) return;
        state = next;
        const pending = next.loading ? 'loading' : next.waiting ? 'waiting' : undefined;
        panel.status(next.status, pending);
        const set = (node: HTMLElement, text: string): void => { if (node.textContent !== text) node.textContent = text; };
        set(strength!, next.sample ? percent(next.sample.strength) : '--');
        set(hits!, String(next.hitCount));
        set(interval!, next.lastIntervalMs === undefined ? '--' : String(Math.round(next.lastIntervalMs)));
        history!.element.setAttribute('aria-label', next.sample
          ? `Recent attack strength ${percent(next.sample.strength)}; threshold ${percent(next.threshold)}; ${next.hitCount} hits`
          : 'Recent attack strength; no live input');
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
