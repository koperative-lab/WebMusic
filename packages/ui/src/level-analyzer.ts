import {mountStatus, statusStyle, type StatusState} from './status';
import {installStyle, zeroSpecificity} from './internal/style';
import {claimHost} from './internal/lifecycle';
import {
  analysisControlStyle, analysisLine, analysisMono, analysisMuted, createAnalysisFader, setAnalysisStatusRegion,
} from './internal/analysis-controls';
import {ICON_PATHS, setIconButton} from './internal/icons';
import {neutralColor} from './internal/palette';
import {partTokens} from './internal/dom';
const levelAnalyzerPart = partTokens('level-analyzer');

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
  /** Waiting for a source or playback; replaces visible status prose with the shared indicator. */
  waiting?: boolean;
  /** Active source work; takes precedence over passive waiting. */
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

const MIN_DB = -60;
const MAX_DB = 0;
const COLUMNS = 64;
const mounted = new WeakMap<HTMLElement, LevelAnalyzerHandle>();

const levelAnalyzerStyle = /* @__PURE__ */ zeroSpecificity(`${statusStyle}
${analysisControlStyle}
:where(.wui-level-analyzer) { box-sizing: border-box; display: grid; gap: .75rem; width: 100%; min-width: 0;
  color: var(--wm-level-analyzer-foreground, var(--wm-foreground, ${neutralColor('foreground')}));
  background: var(--wm-level-analyzer-background, var(--wm-surface, light-dark(#fff, #111)));
  border: var(--wm-line-width, 1px) solid var(--wm-level-analyzer-border, var(--wm-border, ${neutralColor('border')}));
  padding: var(--wm-level-analyzer-padding, .85rem); }
:where(.wui-level-analyzer, .wui-level-analyzer *) { box-sizing: border-box; }
:where(.wui-level-analyzer__controls) { border-color: var(--wm-level-analyzer-border, ${analysisLine}); }
:where(.wui-level-analyzer__controls > *) { border-color: var(--wm-level-analyzer-border, ${analysisLine}); }
:where(.wui-level-analyzer__status) { font: 400 .6875rem/1.4 ${analysisMono}; color: var(--wm-muted, ${analysisMuted}); }
:where(.wui-level-analyzer__values) { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .6rem; margin: 0; }
:where(.wui-level-analyzer__readout) { min-width: 0; }
:where(.wui-level-analyzer__readout dt) { font: 400 .625rem/1.2 ${analysisMono}; text-transform: uppercase; letter-spacing: .06em;
  color: var(--wm-muted, ${analysisMuted}); }
:where(.wui-level-analyzer__readout dd) { margin: .15rem 0 0; font: 600 1.35rem/1.15 ${analysisMono};
  font-variant-numeric: tabular-nums; white-space: nowrap; }
:where(.wui-level-analyzer__readout small) { font: 400 .6875rem/1.2 ${analysisMono}; color: var(--wm-muted, ${analysisMuted}); }
:where(.wui-level-analyzer__plot) { position: relative; height: var(--wm-level-analyzer-height, 94px); overflow: hidden; display: flex; align-items: end;
  gap: 1px; border: 0; background: var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)); }
:where(.wui-level-analyzer__column) { position: relative; flex: 1 1 0; min-width: 0; height: 100%; }
:where(.wui-level-analyzer__rms, .wui-level-analyzer__peak) { position: absolute; bottom: 0; left: 0; right: 0; }
:where(.wui-level-analyzer__rms) { background: var(--wm-level-analyzer-rms, var(--wm-foreground-muted, light-dark(#999, #666))); }
:where(.wui-level-analyzer__peak) { height: 2px; background: var(--wm-level-analyzer-peak, var(--wm-foreground, ${neutralColor('foreground')})); }
:where(.wui-level-analyzer__threshold) { position: absolute; left: 0; right: 0; pointer-events: none;
  border-top: var(--wm-line-width, 1px) dashed var(--wm-level-analyzer-threshold, var(--wm-foreground-muted, ${neutralColor('muted')})); }
:where(.wui-level-analyzer__plot[data-over='true']) { outline: 2px solid var(--wm-danger, var(--wm-foreground, ${neutralColor('foreground')})); outline-offset: -2px; }
:where(.wui-level-analyzer__scale) { display: flex; justify-content: space-between; margin-top: -.5rem;
  font: .625rem/1.2 ${analysisMono}; color: var(--wm-muted, ${analysisMuted}); }
@media (max-width: 400px) { :where(.wui-level-analyzer__readout dd) { font-size: 1.05rem; } }
@media (forced-colors: active) { :where(.wui-level-analyzer__rms) { background: Highlight; }
  :where(.wui-level-analyzer__peak, .wui-level-analyzer__threshold) { background: CanvasText; } }
`);

function heightFor(db: number): number {
  return Math.max(0, Math.min(100, ((db - MIN_DB) / (MAX_DB - MIN_DB)) * 100));
}

function formatDb(db: number | undefined): string {
  if (db === undefined || !Number.isFinite(db)) return '--';
  return `${db.toFixed(1)}`;
}

/** Mount a sampled dynamics inspector. Signal acquisition remains with the caller. */
export function mountLevelAnalyzer(host: HTMLElement, actions: LevelAnalyzerActions): LevelAnalyzerHandle {
  const document = host.ownerDocument;
  const style = installStyle(document, 'level-analyzer', levelAnalyzerStyle);
  const root = document.createElement('section');
  root.className = 'wui-level-analyzer';
  root.setAttribute('part', `${levelAnalyzerPart('root')} surface`);
  root.setAttribute('aria-label', 'Level analyzer');

  const status = document.createElement('div');
  status.className = 'wui-level-analyzer__status'; status.setAttribute('part', 'level-analyzer-status');
  status.hidden = true;
  const statusMessage = document.createElement('span'); statusMessage.setAttribute('part', 'level-analyzer-status-message');
  statusMessage.setAttribute('role', 'status');
  statusMessage.hidden = true;
  const waitingHost = document.createElement('div'); waitingHost.setAttribute('part', 'level-analyzer-status-feedback');
  let feedback: StatusState = {kind: 'ready'};
  const waiting = mountStatus(waitingHost, {snapshot: () => feedback}, {
    stylesheet: false, classNames: {root: 'wui-status--embedded'},
  });
  status.append(statusMessage, waitingHost);

  const values = document.createElement('dl');
  values.className = 'wui-level-analyzer__values'; values.setAttribute('part', 'level-analyzer-values');
  function readout(label: string): HTMLElement {
    const container = document.createElement('div');
    container.className = 'wui-level-analyzer__readout'; container.setAttribute('part', 'level-analyzer-readout');
    const term = document.createElement('dt'); term.setAttribute('part', 'level-analyzer-term');
    term.textContent = label;
    const value = document.createElement('dd'); value.setAttribute('part', 'level-analyzer-value');
    value.textContent = '--';
    const unit = document.createElement('small'); unit.setAttribute('part', 'level-analyzer-unit');
    unit.textContent = ' dB';
    value.append(unit);
    container.append(term, value);
    values.append(container);
    return value;
  }
  const rms = readout('RMS');
  const peak = readout('Peak hold');
  const crest = readout('Crest');

  const plot = document.createElement('div');
  plot.className = 'wui-level-analyzer__plot'; plot.setAttribute('part', 'level-analyzer-plot');
  plot.setAttribute('role', 'img');
  plot.setAttribute('aria-label', 'Recent RMS and sample peak');
  const columns = Array.from({length: COLUMNS}, () => {
    const column = document.createElement('div');
    column.className = 'wui-level-analyzer__column'; column.setAttribute('part', 'level-analyzer-column');
    const fill = document.createElement('div');
    fill.className = 'wui-level-analyzer__rms'; fill.setAttribute('part', 'level-analyzer-rms');
    const mark = document.createElement('div');
    mark.className = 'wui-level-analyzer__peak'; mark.setAttribute('part', 'level-analyzer-peak');
    column.append(fill, mark);
    plot.append(column);
    return {fill, mark};
  });
  const line = document.createElement('div');
  line.className = 'wui-level-analyzer__threshold'; line.setAttribute('part', 'level-analyzer-threshold-line');
  plot.append(line);
  const scale = document.createElement('div');
  scale.className = 'wui-level-analyzer__scale'; scale.setAttribute('part', 'level-analyzer-scale');
  for (const text of ['-60 dBFS', '-30', '0']) {
    const label = document.createElement('span'); label.setAttribute('part', 'level-analyzer-scale-label');
    label.textContent = text;
    scale.append(label);
  }

  const controls = document.createElement('div');
  controls.className = 'wui-level-analyzer__controls wui-analysis-row'; controls.setAttribute('part', 'level-analyzer-controls');
  const buttons = document.createElement('div');
  buttons.className = 'wui-analysis-group'; buttons.setAttribute('part', 'level-analyzer-group');
  const freeze = document.createElement('button');
  freeze.type = 'button';
  freeze.className = 'wui-level-analyzer__button wui-analysis-button';
  freeze.setAttribute('part', `level-analyzer-button ${levelAnalyzerPart('freeze')}`);
  setIconButton(freeze, ICON_PATHS.freeze, 'Freeze');
  freeze.setAttribute('aria-pressed', 'false');
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'wui-level-analyzer__button wui-analysis-button';
  reset.setAttribute('part', `level-analyzer-button ${levelAnalyzerPart('reset')}`);
  setIconButton(reset, ICON_PATHS.reset, 'Reset hold');
  const threshold = createAnalysisFader(document, {
    label: 'Peak threshold', part: levelAnalyzerPart('threshold'), min: MIN_DB, max: MAX_DB, step: 1, value: -12,
    formatValue: (value) => `${value} dBFS`, onInput: (value) => actions.onThresholdChange(value),
  });
  buttons.append(freeze, reset);
  controls.append(buttons, threshold.element);
  root.append(values, plot, scale, controls, status);

  let destroyed = false;
  let frozen = false;
  const onFreeze = () => actions.onFreezeChange(!frozen);
  const onReset = () => actions.onResetHold();

  const handle: LevelAnalyzerHandle = {
    element: root,
    update(state) {
      if (destroyed) return;
      frozen = state.frozen;
      const pending = state.loading || state.waiting;
      setAnalysisStatusRegion(status, statusMessage, state.status, Boolean(pending));
      feedback = {kind: state.loading ? 'loading' : state.waiting ? 'waiting' : 'ready', message: pending ? state.status : ''};
      waiting.update();
      freeze.setAttribute('aria-pressed', String(frozen));
      threshold.paint(state.thresholdDbfs);
      line.style.bottom = `${heightFor(state.thresholdDbfs)}%`;
      plot.dataset.over = String((state.sample?.peakDbfs ?? -Infinity) >= state.thresholdDbfs);
      rms.firstChild!.textContent = formatDb(state.sample?.rmsDbfs);
      peak.firstChild!.textContent = formatDb(state.heldPeakDbfs);
      const crestDb = state.sample ? state.sample.peakDbfs - state.sample.rmsDbfs : undefined;
      crest.firstChild!.textContent = formatDb(crestDb);
      const start = Math.max(0, state.history.length - COLUMNS);
      for (let i = 0; i < COLUMNS; i += 1) {
        const sample = state.history[start + i];
        columns[i]!.fill.style.height = sample ? `${heightFor(sample.rmsDbfs)}%` : '0';
        columns[i]!.mark.style.bottom = sample ? `${heightFor(sample.peakDbfs)}%` : '0';
        columns[i]!.mark.style.visibility = sample ? 'visible' : 'hidden';
      }
      plot.setAttribute('aria-label', state.sample
        ? `Recent RMS and sample peak; RMS ${formatDb(state.sample.rmsDbfs)} dBFS, sample peak ${formatDb(state.sample.peakDbfs)} dBFS`
        : 'Recent RMS and sample peak; no signal');
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      freeze.removeEventListener('click', onFreeze);
      reset.removeEventListener('click', onReset);
      threshold.destroy();
      waiting.destroy();
      root.remove();
      style?.remove();
      ownership.release();
    },
  };
  const ownership = claimHost(mounted, host, handle);
  ownership.destroyPrevious();
  if (ownership.isCurrent()) {
    if (style) host.append(style, root);
    else host.append(root);
    freeze.addEventListener('click', onFreeze);
    reset.addEventListener('click', onReset);
  } else handle.destroy();
  return handle;
}
