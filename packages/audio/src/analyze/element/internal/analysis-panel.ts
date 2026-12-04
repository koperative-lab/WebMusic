// The frame the four live analysers share, composed from UI Kit objects
// (DEC-110, DEC-119): readouts of numbers, the place of the drawing, a row of
// controls — toggles and buttons in groups, and sliders with their name and
// value — and the status. Each analyser's own file builds its panel in this
// frame; the frame is this package's interface, the objects are the kit's.
import {mountButton, mountSlider, mountToggle, type ControlGlyph, type ControlHandle} from '@webmusic/ui/controls';
import {mountStatus, statusStyle, type StatusHandle, type StatusState} from '@webmusic/ui/status';

/**
 * The parts of the frame, named by each analyser after itself, such as
 * `audio-level-analyzer-root`: every part an analyser declares is written out
 * in its own file.
 */
export interface AnalysisFrameParts {
  root: string;
  readouts: string;
  readout: string;
  term: string;
  value: string;
  unit: string;
  controls: string;
  status: string;
  statusMessage: string;
  statusFeedback: string;
}

/** The four parts of a slider in the row of controls: its cell, name, place and value. */
export interface AnalysisFaderParts {
  cell: string;
  label: string;
  slider: string;
  value: string;
}

const MONO = 'var(--wm-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)';

/**
 * The frame's look. The line and the muted ink are read once on the panel's
 * root, as `--waa-line` and `--waa-muted`, by each analyser's own rule. The
 * controls are a toolbar's: no face and no frame until hovered or on, each
 * cell drawing the hairline before and above it so the lines hold however the
 * row wraps (DEC-099). Every rule is inside `:where()`, so a page's rule wins.
 */
export const analysisPanelStyle = [
  ':where(.waa-panel){box-sizing:border-box;display:grid;gap:.75rem;width:100%;min-width:0}',
  ':where(.waa-panel *){box-sizing:border-box}',
  ':where(.waa-panel [hidden]){display:none !important}',
  ':where(.waa-panel__readouts){display:grid;grid-template-columns:repeat(auto-fit,minmax(6rem,1fr));gap:.6rem;margin:0}',
  ':where(.waa-panel__readout){min-width:0}',
  ':where(.waa-panel__term){font:400 .625rem/1.2 ' + MONO + ';text-transform:uppercase;letter-spacing:.06em;color:var(--waa-muted)}',
  ':where(.waa-panel__value){margin:.15rem 0 0;font:600 1.35rem/1.15 ' + MONO + ';font-variant-numeric:tabular-nums;white-space:nowrap}',
  ':where(.waa-panel__readouts[data-size="small"] .waa-panel__value){font:400 .75rem/1.4 ' + MONO + '}',
  ':where(.waa-panel__unit){font:400 .6875rem/1.2 ' + MONO + ';color:var(--waa-muted)}',
  ':where(.waa-panel__plot){display:flex;min-width:0}',
  ':where(.waa-panel__plot > *){flex:1 1 auto;min-width:0}',
  ':where(.waa-panel__scale){display:flex;justify-content:space-between;margin-top:-.5rem;font:.625rem/1.2 ' + MONO + ';color:var(--waa-muted)}',
  ':where(.waa-panel__controls){display:flex;flex-wrap:wrap;align-items:stretch;min-width:0;max-width:100%;overflow:clip;' +
    'border-block:var(--wm-line-width, 1px) solid var(--waa-line);' +
    '--wm-control-height:var(--wm-analysis-control-height,var(--wm-control-size,2rem))}',
  ':where(.waa-panel__controls > *){box-sizing:content-box;margin:-1px 0 0 -1px;border:solid var(--waa-line);border-width:1px 0 0 1px}',
  ':where(.waa-panel__group){display:flex;flex:none;align-items:stretch}',
  ':where(.waa-panel__group > *){display:flex;' +
    '--wm-control-background:transparent;--wm-control-border:transparent;--wm-foreground:var(--waa-muted)}',
  // A pressed toggle is inverted in the ink of the panel, not the muted ink of an idle one.
  ':where(.waa-panel__group > * > [data-on="true"]){--wm-foreground:var(--waa-ink)}',
  ':where(.waa-panel__fader){display:grid;grid-template-columns:max-content minmax(2rem,1fr) max-content;align-items:center;gap:.5rem;' +
    'flex:1 1 10.5rem;min-width:min-content;height:var(--wm-analysis-control-height,var(--wm-control-size,2rem));padding:0 0 0 .5rem}',
  ':where(.waa-panel__fader-label){white-space:nowrap;color:var(--waa-muted);font:400 .625rem/1 ' + MONO + ';text-transform:uppercase;letter-spacing:.06em}',
  ':where(.waa-panel__fader-slider){display:flex;align-self:stretch;min-width:0;--wm-fader-handle:.4rem}',
  ':where(.waa-panel__fader-value){min-width:calc(8ch + .5rem);padding-right:.5rem;text-align:right;white-space:nowrap;font:400 .6875rem/1 ' + MONO + ';font-variant-numeric:tabular-nums}',
  ':where(.waa-panel__tabs){display:flex;flex:none;align-items:stretch;--wm-control-border:transparent}',
  ':where(.waa-panel__status){font:400 .6875rem/1.4 ' + MONO + ';color:var(--waa-muted)}',
  ':where(.waa-panel__status[data-quiet]){position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
  ':where(.waa-panel__status .wui-status){min-height:3rem;height:auto}',
].join('\n');

const installed = new WeakMap<Node, Map<string, HTMLStyleElement>>();

/**
 * One copy of a stylesheet where the panel is: in the document's head, in a
 * shadow root, or in the panel itself while it is in no document. Called
 * after the objects are mounted, so it follows their stylesheets.
 */
function installPanelStyle(element: HTMLElement, key: string, css: string): HTMLStyleElement | undefined {
  const scope = element.getRootNode();
  const document = element.ownerDocument;
  const target: Node = scope === document || scope.nodeType === 11 ? scope : element;
  const sheets = installed.get(target) ?? new Map<string, HTMLStyleElement>();
  if (target !== element && sheets.get(key)?.isConnected) return undefined;
  const style = document.createElement('style');
  style.dataset.waaPanel = key;
  style.textContent = css;
  if (target === document) (document.head ?? document.documentElement).append(style);
  else target.appendChild(style);
  if (target !== element) { sheets.set(key, style); installed.set(target, sheets); }
  return target === element ? style : undefined;
}

/** Transport state the controls already show: no status line. */
const ROUTINE = /^(?:live|paused|frozen|playback paused|live spectrum|spectrum frozen|waveform frozen)$/i;
/** Information for assistive technology, never drawn. */
const QUIET = /^(?:no signal|listening|no matching edge|waiting for (?:playback|input|a source|source)|loading(?: audio)?)$/i;

export interface AnalysisFader {
  /** The value it shows, the range it covers and whether it can be moved. */
  read(): {value: number; min: number; max: number; step: number; disabled?: boolean};
  set(value: number): void;
  /** The value as it is shown beside the slider and spoken by it. */
  format(value: number): string;
}

export interface AnalysisPanel {
  /** The panel's root. */
  root: HTMLElement;
  /** A box of the panel with its part, appended to `parent` (the root by default), with the frame's class for it where there is one. */
  place<K extends keyof HTMLElementTagNameMap = 'div'>(part: string, parent?: HTMLElement, tag?: K, frameClass?: string): HTMLElementTagNameMap[K];
  /** A row of readouts: for each, its term and the node, with its own part, its number is written into. */
  readouts(items: readonly {part: string; term: string; unit?: string}[], size?: 'large' | 'small'): HTMLElement[];
  /** The row of controls, made on first use. */
  controls(): HTMLElement;
  /** A group of toolbar objects in the row of controls. */
  group(part: string): HTMLElement;
  toggle(parent: HTMLElement, part: string, label: string, glyph: ControlGlyph, read: () => {on: boolean; disabled?: boolean}, set: (on: boolean) => void): ControlHandle;
  button(parent: HTMLElement, part: string, label: string, glyph: ControlGlyph, read: () => {disabled?: boolean}, press: () => void): ControlHandle;
  /** A slider in the row of controls, between its name and its value. */
  fader(parts: AnalysisFaderParts, label: string, fader: AnalysisFader): ControlHandle;
  /** Keep an object the panel destroys with itself. */
  own(handle: {destroy(): void}): void;
  /** The panel's one notification, for an object it does not make itself: each `repaint()` reaches it. */
  subscribe(notify: () => void): () => void;
  /** Write the status: shown when it is a failure, spoken only when it is information, and the shared signal while pending. */
  status(text: string, pending?: 'loading' | 'waiting'): void;
  /** The objects read their bindings again. */
  repaint(): void;
  /** Install the frame's stylesheet and the analyser's own, under `key`, once the objects are mounted. */
  finish(key: string, css: string): void;
  destroy(): void;
}

/**
 * Make an analyser's panel at the end of `host`. The panel is in its root
 * before its objects mount, so the controls share one stylesheet there.
 */
export function createAnalysisPanel(host: HTMLElement | ShadowRoot, frame: AnalysisFrameParts, label: string, report: (error: unknown) => void): AnalysisPanel {
  const document = host.ownerDocument;
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  const handles: Array<{destroy(): void}> = [];
  const styles: HTMLStyleElement[] = [];
  const common = {stylesheet: 'shared' as const, onError: report};
  const node = <K extends keyof HTMLElementTagNameMap>(part: string, tagName: K, frameClass?: string): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tagName);
    element.setAttribute('part', part);
    if (frameClass) element.className = `waa-panel__${frameClass}`;
    return element;
  };
  const root = node(frame.root, 'div');
  root.className = 'waa-panel';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', label);
  host.append(root);

  let row: HTMLElement | undefined;
  let statusRegion: HTMLElement | undefined;
  let statusMessage: HTMLElement | undefined;
  let feedback: StatusState = {kind: 'ready'};
  let feedbackHandle: StatusHandle | undefined;

  const panel: AnalysisPanel = {
    root,
    place(part, parent = root, tagName, frameClass) {
      const element = node(part, (tagName ?? 'div') as keyof HTMLElementTagNameMap, frameClass);
      parent.append(element);
      return element as never;
    },
    readouts(items, size = 'large') {
      const list = panel.place(frame.readouts, root, 'dl', 'readouts');
      list.dataset.size = size;
      return items.map((item) => {
        const entry = node(frame.readout, 'div', 'readout');
        const term = node(frame.term, 'dt', 'term');
        term.textContent = item.term;
        const value = node(frame.value, 'dd', 'value');
        const number = node(item.part, 'span');
        number.textContent = '--';
        value.append(number);
        if (item.unit) {
          const unit = node(frame.unit, 'small', 'unit');
          unit.textContent = ` ${item.unit}`;
          value.append(unit);
        }
        entry.append(term, value);
        list.append(entry);
        return number;
      });
    },
    controls() {
      row ??= panel.place(frame.controls, root, 'div', 'controls');
      return row;
    },
    group(part) {
      const group = panel.place(part, panel.controls(), 'div', 'group');
      group.setAttribute('role', 'group');
      return group;
    },
    toggle(parent, part, label, glyph, read, set) {
      const handle = mountToggle(panel.place(part, parent, 'span'), {snapshot: read, setOn: set, subscribe}, {...common, label, glyph: {off: glyph, on: glyph}});
      handles.push(handle);
      return handle;
    },
    button(parent, part, label, glyph, read, press) {
      const handle = mountButton(panel.place(part, parent, 'span'), {snapshot: read, press, subscribe}, {...common, label, glyph});
      handles.push(handle);
      return handle;
    },
    fader(parts, label, fader) {
      const cell = panel.place(parts.cell, panel.controls(), 'div', 'fader');
      const caption = panel.place(parts.label, cell, 'span', 'fader-label');
      caption.textContent = label;
      // The slider says its name; the caption is for the eye.
      caption.setAttribute('aria-hidden', 'true');
      const slot = panel.place(parts.slider, cell, 'span', 'fader-slider');
      const value = panel.place(parts.value, cell, 'span', 'fader-value');
      value.setAttribute('aria-hidden', 'true');
      const paintValue = (): void => {
        const text = fader.format(fader.read().value);
        if (value.textContent !== text) value.textContent = text;
      };
      const handle = mountSlider(slot, {
        snapshot: () => {
          const state = fader.read();
          return {value: state.value, min: state.min, max: state.max, step: state.step, float: true, disabled: state.disabled === true};
        },
        setValue: (next) => { fader.set(next); paintValue(); },
        subscribe: (notify) => subscribe(() => { paintValue(); notify(); }),
      }, {...common, fill: true, label, orientation: 'horizontal', valueText: fader.format, keyStep: fader.read().step});
      handles.push(handle);
      paintValue();
      return handle;
    },
    own(handle) { handles.push(handle); },
    subscribe,
    status(text, pending) {
      if (!statusRegion) {
        statusRegion = panel.place(frame.status, root, 'div', 'status');
        statusMessage = panel.place(frame.statusMessage, statusRegion, 'span');
        statusMessage.setAttribute('role', 'status');
        const holder = panel.place(frame.statusFeedback, statusRegion);
        feedbackHandle = mountStatus(holder, {snapshot: () => feedback}, {
          stylesheet: false, classNames: {root: 'wui-status--embedded'}, parts: {root: 'status', message: 'status-message', indicator: 'status-indicator'}, onError: report,
        });
      }
      const trimmed = pending ? '' : text.trim();
      const kind = !trimmed || ROUTINE.test(trimmed) ? 'none' : QUIET.test(trimmed) ? 'quiet' : 'error';
      const shown = kind === 'none' ? '' : text;
      if (statusMessage!.textContent !== shown) statusMessage!.textContent = shown;
      statusMessage!.hidden = kind === 'none';
      statusRegion.hidden = !pending && kind === 'none';
      statusRegion.toggleAttribute('data-quiet', !pending && kind === 'quiet');
      feedback = {kind: pending ?? 'ready', message: pending ? text : ''};
      feedbackHandle!.update();
    },
    repaint() {
      for (const listener of [...listeners]) listener();
    },
    finish(key, css) {
      for (const [name, sheet] of [['frame', `${analysisPanelStyle}\n${statusStyle}`], [key, css]] as const) {
        const own = installPanelStyle(root, name, sheet);
        if (own) styles.push(own);
      }
    },
    destroy() {
      listeners.clear();
      for (const handle of [...handles, feedbackHandle]) {
        try { handle?.destroy(); } catch (error) { report(error); }
      }
      handles.length = 0;
      for (const style of styles) style.remove();
      root.remove();
    },
  };
  return panel;
}
