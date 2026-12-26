// The Score recorder's interface, composed from UI Kit objects (DEC-110,
// DEC-116): a toggle that records and stops, the time recorded, a toggle that
// plays the take, the input level, a button for each export format, and the
// status. The strip is this package's own interface; the objects are the kit's.
import {mountButton, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {mountLevel, type SignalHandle} from '@webmusic/ui/signal';
import {mountStatus, statusStyle, type StatusHandle, type StatusState} from '@webmusic/ui/status';

/** What the strip shows: the binding's state, read again on each notification. */
export interface ScoreRecorderStripState {
  recording: boolean;
  /** Something is under way: the exports wait for it, the toggles keep the focus and send each press on. */
  busy?: boolean;
  playing?: boolean;
  /** Input level, `0…1`; without it no meter is shown. */
  level?: number;
  recordedCount?: number;
  takeCount?: number;
  /** Announced to assistive technology; shown only as an error. */
  status?: string;
  /** The time recorded so far, such as `0:03`, shown while recording. */
  elapsed?: string;
  statusKind?: 'loading' | 'waiting' | 'error';
  canPlay?: boolean;
  canExport?: boolean;
  disabled?: boolean;
}

/** The strip's port: what it reads and the commands it sends. It owns no recorder or captured media. */
export interface ScoreRecorderStripBinding {
  snapshot(): ScoreRecorderStripState;
  toggleRecording(): Promise<void> | void;
  togglePlayback?(): Promise<void> | void;
  export?(format: string): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

/** What `<score-recorder>` holds of the interface it mounts: its root, a repaint and its teardown. */
export interface ScoreRecorderStripHandle {
  element: HTMLElement;
  update(): void;
  destroy(): void;
}

export interface ScoreRecorderStripOptions {
  exportFormats?: readonly {id: string; label: string; readout?: string}[];
  label?: string;
  recordLabel?: string;
  stopRecordingLabel?: string;
  playLabel?: string;
  stopPlaybackLabel?: string;
  onError?: (error: unknown) => void;
}

const RECORDING = 'var(--rec-rec,var(--wm-recorder-accent,var(--wm-recording,light-dark(#c62828,#ef5350))))';
const LINE = 'var(--rec-btn-border,var(--wm-recorder-button-border,var(--wsr-line)))';

/**
 * The strip's look: the surface `<score-recorder>` documents, the box of each
 * of its parts, and the tokens that paint the objects in them. Each reads the
 * legacy `--rec-*` alias, then the element's own token, then the
 * `--wm-recorder-*` token it read before it was built from objects (DEC-116),
 * then the shared role. The objects are recoloured only through their tokens.
 * Every rule is inside `:where()`, so any rule a page writes wins.
 */
export const scoreRecorderStripStyle = [
  ':where(.wsr-strip){position:relative;box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:stretch;width:100%;min-width:0;max-width:100%;' +
    'background:var(--wm-score-recorder-surface-background,var(--wm-recorder-surface-background,var(--wm-component-background,var(--rec-bg,var(--wm-recorder-background,var(--wm-surface,light-dark(#fff,#111)))))));' +
    'border:var(--wm-score-recorder-surface-border,var(--wm-recorder-surface-border,var(--wm-component-border,var(--wm-line-width, 1px) solid var(--rec-border,var(--wm-recorder-border,var(--wm-border,light-dark(#d8d8d8,#333)))))));' +
    'padding:var(--wm-recorder-surface-padding,var(--wm-component-padding,var(--wm-recorder-padding,0)));' +
    'border-radius:var(--wm-recorder-surface-radius,var(--wm-component-radius,var(--rec-radius,var(--wm-recorder-radius,var(--wm-control-radius,0)))));' +
    'color:var(--rec-text,var(--wm-recorder-text,var(--wm-foreground,light-dark(#111,#eee))));' +
    // The line between groups, read before the buttons take the control border over.
    '--wsr-line:var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)));' +
    '--wsr-muted:var(--rec-label,var(--wm-recorder-muted,var(--wm-foreground-muted,light-dark(#777,#aaa))));' +
    '--wsr-ink:var(--wm-foreground,light-dark(#111,#eee))}',
  ':where(.wsr-strip *){box-sizing:border-box}',
  ':where(.wsr-strip [hidden]){display:none !important}',
  // The buttons are a toolbar's: no face and no frame until they are hovered or on.
  ':where(.wsr-strip__record,.wsr-strip__play,.wsr-strip__export){display:flex;flex:none;' +
    'height:var(--wm-recorder-height,var(--wm-control-size,2rem));' +
    '--wm-control-background:transparent;--wm-control-border:transparent;--wm-foreground:var(--wsr-muted)}',
  ':where(.wsr-strip__record,.wsr-strip__play){width:var(--wm-recorder-height,var(--wm-control-size,2rem))}',
  ':where(.wsr-strip__export){--wm-control-height:var(--wm-recorder-height,var(--wm-control-size,2rem))}',
  // Recording is a listed colour meaning with its own token, not an accent.
  ':where(.wsr-strip__record > [data-on="true"]){--wm-control-background:' + RECORDING + ';--wm-surface-muted:' + RECORDING + ';' +
    '--wm-foreground:var(--rec-rec-color,var(--wm-recorder-accent-text,var(--wm-accent-foreground,light-dark(#fff,#111))))}',
  ':where(.wsr-strip__play > [data-on="true"]){--wm-control-background:var(--wsr-ink);--wm-surface-muted:var(--wsr-ink);--wm-foreground:var(--wm-accent-foreground,light-dark(#fff,#111))}',
  ':where(.wsr-strip__time){display:flex;flex:none;align-items:center;padding:0 .375rem;' +
    'font:500 .6875rem/1 var(--wm-font-mono,ui-monospace,monospace);font-variant-numeric:tabular-nums;letter-spacing:.04em;white-space:nowrap}',
  ':where(.wsr-strip__meter){display:flex;flex:0 1 var(--wm-recorder-meter-width,90px);min-width:2rem;' +
    'height:var(--wm-recorder-height,var(--wm-control-size,2rem));border-inline-start:var(--wm-line-width, 1px) solid ' + LINE + ';' +
    '--wm-level-track:var(--wm-recorder-track,var(--wm-surface-muted,light-dark(#f3f3f3,#1c1c1c)));' +
    '--wm-level-fill:var(--wsr-muted);--wm-level-gap:0}',
  ':where(.wsr-strip[data-recording="true"] .wsr-strip__meter){--wm-level-fill:' + RECORDING + '}',
  ':where(.wsr-strip__exports){display:flex;flex:none;flex-wrap:nowrap;border-inline-start:var(--wm-line-width, 1px) solid ' + LINE + '}',
  ':where(.wsr-strip__exports:empty){display:none}',
  ':where(.wsr-strip__status:not([data-kind="error"])){position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',
  ':where(.wsr-strip__status[data-kind="error"]){display:flex;align-items:center;flex:1 1 auto;min-width:0;padding:0 .5rem;overflow:hidden;white-space:nowrap;' +
    'font:var(--wm-recorder-status-font,.6875rem/1 var(--wm-font-mono,ui-monospace,monospace))}',
].join('\n');

const installed = new WeakMap<Node, HTMLStyleElement>();

/**
 * One copy of the strip's stylesheet where the strip is: in the document's
 * head, in the shadow root, or in the strip itself while it is in no document.
 * Called after the objects are mounted, so it follows their stylesheets.
 */
function installStripStyle(element: HTMLElement): HTMLStyleElement | undefined {
  const scope = element.getRootNode();
  const document = element.ownerDocument;
  const target: Node = scope === document || scope.nodeType === 11 ? scope : element;
  if (target !== element && installed.get(target)?.isConnected) return undefined;
  const style = document.createElement('style');
  style.dataset.wsrStrip = '';
  // The status line's own look comes with it, so the status object installs none inside the line.
  style.textContent = `${scoreRecorderStripStyle}\n${statusStyle}`;
  if (target === document) (document.head ?? document.documentElement).append(style);
  else target.appendChild(style);
  if (target !== element) installed.set(target, style);
  return target === element ? style : undefined;
}

/** The short text after an export's download glyph: a label of up to four characters, else a short id. */
function exportReadout(format: {id: string; label: string; readout?: string}): string {
  if (format.readout !== undefined) return format.readout;
  const label = format.label.trim();
  if (label.length > 0 && label.length <= 4) return label;
  return /^[a-z0-9]{1,4}$/i.test(format.id.trim()) ? format.id.trim().toUpperCase() : label;
}

/** What the status says when the binding says nothing: what the recorder is doing, counted. */
function defaultStatus(state: {recording: boolean; playing?: boolean; recordedCount?: number; takeCount?: number}): string {
  if (state.recording) return `recording… ${state.recordedCount ?? 0}`;
  if (state.playing) return 'playing take…';
  if (state.takeCount !== undefined) return `captured ${state.takeCount}`;
  return 'Ready';
}

/**
 * Mount the strip at the end of `host`. The binding stays the one owner of the
 * recorder, its take and its playback; the strip and its objects only read it
 * and send it commands.
 */
export function mountScoreRecorderStrip(
  host: HTMLElement | ShadowRoot,
  binding: ScoreRecorderStripBinding,
  options: ScoreRecorderStripOptions = {},
): ScoreRecorderStripHandle {
  const document = host.ownerDocument;
  const report = (error: unknown): void => {
    try { options.onError?.(error); } catch { /* The error boundary is not a second error source. */ }
  };
  const read = (): ScoreRecorderStripState => {
    try { return binding.snapshot(); } catch (error) { report(error); return {recording: false, disabled: true}; }
  };
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  const formats = (options.exportFormats ?? []).map((format) => ({id: String(format.id), label: String(format.label), ...(format.readout !== undefined ? {readout: String(format.readout)} : {})}));
  const hasPlayback = typeof binding.togglePlayback === 'function';
  const hasExport = typeof binding.export === 'function' && formats.length > 0;

  const element = document.createElement('div');
  element.className = 'wsr-strip';
  element.setAttribute('part', 'score-recorder-strip');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', options.label ?? 'Recorder');
  const slot = (parent: HTMLElement, className: string, part: string): HTMLSpanElement => {
    const node = document.createElement('span');
    node.className = className;
    node.setAttribute('part', part);
    parent.append(node);
    return node;
  };
  const recordHost = slot(element, 'wsr-strip__record', 'score-recorder-record');
  const time = slot(element, 'wsr-strip__time', 'score-recorder-time');
  // The record toggle's name says it is recording; the time is for the eye.
  time.setAttribute('aria-hidden', 'true');
  time.hidden = true;
  const playHost = hasPlayback ? slot(element, 'wsr-strip__play', 'score-recorder-play') : undefined;
  const meterHost = slot(element, 'wsr-strip__meter', 'score-recorder-meter');
  meterHost.hidden = true;
  const exports = hasExport ? slot(element, 'wsr-strip__exports', 'score-recorder-exports') : undefined;
  exports?.setAttribute('role', 'group');
  exports?.setAttribute('aria-label', 'Export take');
  const status = document.createElement('div');
  status.className = 'wsr-strip__status';
  status.setAttribute('part', 'score-recorder-status');
  status.setAttribute('aria-atomic', 'true');
  status.setAttribute('aria-label', 'Recorder status');
  const statusText = document.createElement('span');
  statusText.setAttribute('part', 'score-recorder-status-text');
  status.append(statusText);
  element.append(status);
  host.append(element);

  let state: ScoreRecorderStripState = read();
  const blocked = (): boolean => state.disabled === true || state.busy === true;
  const canPlay = (): boolean => state.canPlay ?? state.takeCount !== undefined;
  const canExport = (): boolean => state.canExport ?? state.takeCount !== undefined;
  let update = (): void => {};
  /** Send a command, then repaint once it settles; a rejection reaches the object's onError. */
  const send = (work: () => Promise<void> | void): Promise<void> | void => {
    const result = work();
    if (result && typeof (result as PromiseLike<void>).then === 'function') return Promise.resolve(result).finally(() => update());
    update();
    return result;
  };

  // A button that is disabled loses the keyboard's focus, so a toggle stays as it is while its own press is carried out:
  // the next press reaches the recorder, which stops what it began or knows that it is still beginning.
  const controls: ControlHandle[] = [];
  let level: SignalHandle | undefined;
  let feedback: StatusHandle | undefined;
  let unsubscribe: (() => void) | undefined;
  let ownStyle: HTMLStyleElement | undefined;
  try {
    const common = {stylesheet: 'shared' as const, fill: true, onError: report};
    controls.push(mountToggle(recordHost, {
      snapshot: () => ({on: state.recording === true, disabled: state.disabled === true}),
      setOn: () => send(() => binding.toggleRecording()),
      subscribe,
    }, {...common, glyph: {off: 'record', on: 'stop'}, labels: {off: options.recordLabel ?? 'Record', on: options.stopRecordingLabel ?? 'Stop recording'}}));
    if (playHost) {
      const playLabel = options.playLabel ?? 'Play take';
      controls.push(mountToggle(playHost, {
        snapshot: () => ({on: state.playing === true, disabled: state.disabled === true || (state.playing !== true && !canPlay())}),
        setOn: () => send(() => binding.togglePlayback!()),
        subscribe,
      }, {...common, glyph: {off: 'play', on: 'stop'}, labels: {off: playLabel, on: options.stopPlaybackLabel ?? playLabel}}));
    }
    for (const format of hasExport ? formats : []) {
      const holder = slot(exports!, 'wsr-strip__export', 'score-recorder-export');
      controls.push(mountButton(holder, {
        snapshot: () => ({disabled: blocked() || !canExport()}),
        press: () => (blocked() || !canExport() ? undefined : send(() => binding.export!(format.id))),
        subscribe,
      // At its own size, so the glyph and the text sit side by side and the button is as wide as both.
      }, {...common, fill: false, label: `Download ${format.label}`, glyph: 'download', text: exportReadout(format)}));
    }
    level = mountLevel(meterHost, {read: () => ({channels: [{level: state.level ?? 0}]})},
      {orientation: 'horizontal', fill: true, animate: false, surface: 'none', label: 'Input level', onError: report});
    let feedbackState: StatusState = {kind: 'ready'};
    feedback = mountStatus(status, {snapshot: () => feedbackState}, {
      stylesheet: false, classNames: {root: 'wui-status--embedded'}, parts: {root: 'status', message: 'status-message', indicator: 'status-indicator'}, onError: report,
    });
    ownStyle = installStripStyle(element);

    const paintStatus = (): void => {
      const kind = state.statusKind ?? (state.busy ? 'loading' : 'ready');
      feedbackState = {kind, message: kind === 'ready' ? '' : state.status};
      feedback!.update();
      status.dataset.kind = kind;
      statusText.hidden = kind !== 'ready';
      statusText.textContent = kind === 'ready' ? (state.status ?? defaultStatus(state)) : '';
      // Only the ready line is a live region: the status object announces the others.
      if (kind === 'ready') { status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); }
      else { status.removeAttribute('role'); status.removeAttribute('aria-live'); }
    };
    update = (): void => {
      state = read();
      element.dataset.recording = String(state.recording === true);
      element.setAttribute('aria-busy', String(state.busy === true));
      element.setAttribute('aria-disabled', String(state.disabled === true));
      const elapsed = state.recording && state.elapsed ? state.elapsed : '';
      time.hidden = !elapsed;
      if (time.textContent !== elapsed) time.textContent = elapsed;
      meterHost.hidden = state.level === undefined;
      if (!meterHost.hidden) level!.redraw();
      paintStatus();
      for (const listener of [...listeners]) listener();
    };
    const next = binding.subscribe?.(() => update());
    if (next !== undefined && typeof next !== 'function') throw new TypeError('Recorder subscribe() must return a function');
    unsubscribe = next;
    update();
  } catch (error) {
    // A failed mount leaves nothing behind.
    for (const handle of [...controls, level, feedback]) {
      try { handle?.destroy(); } catch (cleanupError) { report(cleanupError); }
    }
    ownStyle?.remove();
    element.remove();
    throw error;
  }

  let destroyed = false;
  return {
    element,
    update: () => { if (!destroyed) update(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { unsubscribe?.(); } catch (error) { report(error); }
      listeners.clear();
      for (const handle of [...controls, level, feedback]) {
        try { handle?.destroy(); } catch (error) { report(error); }
      }
      ownStyle?.remove();
      element.remove();
    },
  };
}
