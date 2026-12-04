// The oscilloscope's panel, composed from UI Kit objects (DEC-110, DEC-119):
// readouts of the time and the amplitude under the cursor, a trace with a
// graticule, the trigger level dashed across it and a cursor that a press, a
// drag or the keys move, then a toggle to freeze, sliders for the timebase and
// the trigger level, and tabs for the trigger edge.
import {mountTabs} from '@webmusic/ui/controls';
import {mountTrace, type SignalHandle} from '@webmusic/ui/signal';
import {createAnalysisPanel} from './analysis-panel';

export type OscilloscopeTriggerEdge = 'off' | 'rising' | 'falling';

/** A sampled, trigger-aligned time-domain window. The caller owns its signal. */
export interface OscilloscopeTrace {
  samples: ArrayLike<number>;
  timebaseMs: number;
  triggered: boolean;
  silent: boolean;
}

export interface OscilloscopeState {
  trace?: OscilloscopeTrace;
  availableTimeMs: number;
  timebaseMs: number;
  triggerLevel: number;
  triggerEdge: OscilloscopeTriggerEdge;
  frozen: boolean;
  status: 'loading' | 'waiting' | 'live' | 'paused' | 'unavailable' | 'frozen';
}

export interface OscilloscopeBinding {
  snapshot(): OscilloscopeState;
  setFrozen(value: boolean): void;
  setTimebaseMs(value: number): void;
  setTriggerLevel(value: number): void;
  setTriggerEdge(value: OscilloscopeTriggerEdge): void;
  /** Called for a time the user inspects, not on every audio frame. */
  probe?(timeMs: number, amplitude: number | undefined): void;
  subscribe?(notify: () => void): () => void;
}

export interface OscilloscopeHandle {
  element: HTMLElement;
  readonly selectedTimeMs: number;
  update(): void;
  destroy(): void;
}

/** The frame's parts, named after this analyser. */
const FRAME = {
  root: 'audio-oscilloscope-root', readouts: 'audio-oscilloscope-readouts', readout: 'audio-oscilloscope-readout', term: 'audio-oscilloscope-term', value: 'audio-oscilloscope-value', unit: 'audio-oscilloscope-unit',
  controls: 'audio-oscilloscope-controls', status: 'audio-oscilloscope-status', statusMessage: 'audio-oscilloscope-status-message', statusFeedback: 'audio-oscilloscope-status-feedback',
} as const;

/** Trigger edges in the order the tabs show them. */
const EDGES: readonly [OscilloscopeTriggerEdge, string][] = [['rising', 'Rising'], ['falling', 'Falling'], ['off', 'Off']];

/**
 * The panel's own look: the line and the inks it reads, the height of the
 * trace and its paints, each through the `--wm-oscilloscope-*` token it read
 * before it was built from objects.
 */
export const oscilloscopePanelStyle = [
  ':where([part~="audio-oscilloscope-root"]){' +
    'background:var(--wm-audio-oscilloscope-surface-background,var(--wm-analysis-surface-background,var(--wm-component-background,var(--wm-analysis-background,var(--wm-surface,light-dark(#fff,#111))))));' +
    'color:var(--wm-audio-oscilloscope-surface-foreground,var(--wm-analysis-foreground,var(--wm-component-foreground,var(--wm-foreground,light-dark(#444,#ccc)))));' +
    'border:var(--wm-audio-oscilloscope-surface-border,var(--wm-analysis-surface-border,var(--wm-component-border,var(--wm-analysis-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))))));' +
    'border-radius:var(--wm-audio-oscilloscope-surface-radius,var(--wm-analysis-surface-radius,var(--wm-component-radius,var(--wm-analysis-radius,var(--wm-control-radius,0)))));' +
    'padding:var(--wm-audio-oscilloscope-surface-padding,var(--wm-analysis-surface-padding,var(--wm-component-padding,var(--wm-analysis-padding,.6rem))));' +
    '--waa-line:var(--wm-oscilloscope-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    '--waa-muted:var(--wm-oscilloscope-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    '--waa-ink:var(--wm-oscilloscope-selected-background,var(--wm-foreground,light-dark(#111,#eee)))}',
  ':where([part~="audio-oscilloscope-plot"]){height:var(--wm-oscilloscope-height,11rem);' +
    '--wm-trace-background:var(--wm-oscilloscope-plot-background,var(--wm-surface-muted,light-dark(#f3f3f3,#1c1c1c)));' +
    '--wm-trace-ink:var(--wm-oscilloscope-trace,var(--wm-oscilloscope-foreground,var(--wm-foreground,light-dark(#111,#eee))));' +
    '--wm-trace-width:var(--wm-oscilloscope-trace-width,1.5px);' +
    '--wm-trace-grid:var(--wm-oscilloscope-grid,color-mix(in srgb, var(--wm-oscilloscope-muted, var(--wm-foreground-muted, light-dark(#777, #aaa))) 25%, transparent));' +
    '--wm-trace-level:var(--wm-oscilloscope-axis,var(--wm-oscilloscope-muted,var(--wm-foreground-muted,light-dark(#777,#aaa))));' +
    '--wm-trace-cursor:var(--wm-oscilloscope-cursor,var(--wm-oscilloscope-trace,var(--wm-oscilloscope-foreground,var(--wm-foreground,light-dark(#111,#eee)))))}',
].join('\n');

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function amplitudeAt(trace: OscilloscopeTrace | undefined, timeMs: number): number | undefined {
  if (!trace || trace.samples.length === 0 || trace.timebaseMs <= 0) return undefined;
  const index = clamp(Math.round(timeMs / trace.timebaseMs * (trace.samples.length - 1)), 0, trace.samples.length - 1);
  const value = trace.samples[index];
  return Number.isFinite(value) ? value : undefined;
}

const signed = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;

/** Mount the panel at the end of `host`. Signal acquisition stays with the caller. */
export function mountOscilloscopePanel(
  host: HTMLElement | ShadowRoot,
  binding: OscilloscopeBinding,
  options: {label?: string; onError?: (error: unknown) => void} = {},
): OscilloscopeHandle {
  const report = (error: unknown): void => { try { options.onError?.(error); } catch { /* The error boundary is not a second error source. */ } };
  const panel = createAnalysisPanel(host, FRAME, options.label ?? 'Oscilloscope', report);
  let state: OscilloscopeState = {availableTimeMs: 100, timebaseMs: 10, triggerLevel: 0, triggerEdge: 'rising', frozen: false, status: 'waiting'};
  let selectedTimeMs = 0;
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  const available = (): number => (Number.isFinite(state.availableTimeMs) && state.availableTimeMs > 0 ? state.availableTimeMs : 100);
  const windowMs = (): number => state.trace?.timebaseMs ?? clamp(state.timebaseMs, Math.min(1, available()), available());
  const guard = (work: () => void): void => { if (destroyed) return; try { work(); } catch (error) { report(error); } };
  let update = (): void => {};
  let trace: SignalHandle | undefined;
  try {
    const [time, amplitudeValue] = panel.readouts([{part: 'audio-oscilloscope-time', term: 'Time'}, {part: 'audio-oscilloscope-amplitude', term: 'Amplitude'}], 'small');
    const plot = panel.place('audio-oscilloscope-plot', panel.root, 'div', 'plot');
    const setProbe = (timeMs: number): void => guard(() => {
      const next = clamp(timeMs, 0, windowMs());
      if (next === selectedTimeMs) return;
      selectedTimeMs = next;
      update();
      binding.probe?.(next, amplitudeAt(state.trace, next));
    });
    trace = mountTrace(plot, {
      read: () => {
        const span = Math.max(.001, windowMs());
        const amplitude = amplitudeAt(state.trace, selectedTimeMs);
        return {
          samples: state.trace?.samples ?? [],
          ...(state.triggerEdge !== 'off' ? {level: state.triggerLevel} : {}),
          cursor: selectedTimeMs / span,
          cursorText: `${selectedTimeMs.toFixed(2)} ms${amplitude === undefined ? '' : `, ${signed(amplitude)} amplitude`}`,
        };
      },
      setCursor: (position) => setProbe(position * windowMs()),
    }, {animate: false, fill: true, divisions: 4, label: 'Inspect waveform time', onError: report});
    panel.own(trace);
    const group = panel.group('audio-oscilloscope-actions');
    panel.toggle(group, 'audio-oscilloscope-freeze', 'Freeze', 'freeze', () => ({on: state.frozen, disabled: !state.frozen && !state.trace}),
      (on) => guard(() => { binding.setFrozen(on); update(); }));
    panel.fader({cell: 'audio-oscilloscope-timebase', label: 'audio-oscilloscope-timebase-label', slider: 'audio-oscilloscope-timebase-slider', value: 'audio-oscilloscope-timebase-value'}, 'Timebase', {
      read: () => ({value: windowMs(), min: Math.min(1, available()), max: available(), step: .5}),
      set: (value) => guard(() => { binding.setTimebaseMs(Math.round(value * 2) / 2); update(); }),
      format: (value) => `${value.toFixed(1)} ms`,
    });
    panel.fader({cell: 'audio-oscilloscope-trigger-level', label: 'audio-oscilloscope-trigger-level-label', slider: 'audio-oscilloscope-trigger-level-slider', value: 'audio-oscilloscope-trigger-level-value'}, 'Trigger', {
      read: () => ({value: state.triggerLevel, min: -1, max: 1, step: .05}),
      set: (value) => guard(() => { binding.setTriggerLevel(Math.round(value * 20) / 20); update(); }),
      format: (value) => value.toFixed(2),
    });
    const edges = panel.place('audio-oscilloscope-trigger-edge', panel.controls(), 'div', 'tabs');
    const tabs = mountTabs(edges, {
      snapshot: () => ({items: EDGES.map(([, label]) => label), index: EDGES.findIndex(([edge]) => edge === state.triggerEdge)}),
      select: (index) => guard(() => { binding.setTriggerEdge(EDGES[index]![0]); update(); }),
      subscribe: panel.subscribe,
    }, {stylesheet: 'shared', label: 'Trigger edge', onError: report});
    panel.own(tabs);
    panel.status('');
    panel.finish('audio-oscilloscope', oscilloscopePanelStyle);

    update = (): void => guard(() => {
      state = binding.snapshot();
      selectedTimeMs = clamp(selectedTimeMs, 0, windowMs());
      const amplitude = amplitudeAt(state.trace, selectedTimeMs);
      const set = (node: HTMLElement, text: string): void => { if (node.textContent !== text) node.textContent = text; };
      set(time!, `${selectedTimeMs.toFixed(2)} ms`);
      set(amplitudeValue!, amplitude === undefined ? '—' : signed(amplitude));
      const statusText = state.status === 'live'
        ? state.trace?.silent ? 'No signal' : state.triggerEdge !== 'off' && !state.trace?.triggered ? 'No matching edge' : ''
        : ({loading: 'Loading audio', waiting: 'Waiting for playback', paused: '', unavailable: 'Analyser unavailable', frozen: ''} as const)[state.status];
      const pending = state.status === 'loading' ? 'loading' : state.status === 'waiting' ? 'waiting' : undefined;
      panel.status(statusText, pending);
      panel.root.dataset.state = state.status;
      trace!.redraw();
      panel.repaint();
    });
    unsubscribe = binding.subscribe?.(() => update());
    update();
  } catch (error) {
    // A failed mount leaves nothing behind.
    try { unsubscribe?.(); } catch (cleanupError) { report(cleanupError); }
    panel.destroy();
    throw error;
  }
  return {
    element: panel.root,
    get selectedTimeMs() { return selectedTimeMs; },
    update: () => update(),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { unsubscribe?.(); } catch (error) { report(error); }
      panel.destroy();
    },
  };
}
