// The synth panel's own interface, composed from UI Kit objects (DEC-110,
// DEC-121): the skeleton of its sections, a dial for each parameter, a dial
// for each macro with the values it gives its targets, and the LFO — a toggle
// to run it, tabs for its shape, dials for its rate and depth and a trace of
// one cycle with its phase. Each keeps the call of the presenter it replaces,
// so the Element maps the same bindings into it. The layout is this package's;
// the objects are the kit's.
import {mountDial, mountTabs, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {mountTrace, type SignalHandle} from '@webmusic/ui/signal';

const MONO = 'var(--wm-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)';

/**
 * The look of what this file draws. Each part reads the token it read before
 * it was built from objects — `--wm-panel-*`, `--wm-parameter-*`,
 * `--wm-macro-*`, `--wm-lfo-*` — and the legacy `--synth-*` alias first where
 * it had one, and hands it to the objects through their tokens. The inks are
 * read once on the panel's root, so an object's own token can take them
 * without reading itself. Every rule is inside `:where()`, so a page's rule
 * wins. The sheet follows the kit's: the rule that lets a dial's caption wrap
 * wins over the kit's own by coming later.
 */
export const synthUiStyle = [
  ':where([part~="score-synth-panel-root"],[part~="score-synth-panel-subpanel"]){box-sizing:border-box;display:flex;flex-direction:column;' +
    'min-width:0;max-width:100%;font:var(--wm-panel-font,.8rem var(--wm-font-family,system-ui,sans-serif))}',
  // The panel's own gap is the Element's (no gap between hairline-divided sections); a group of sections inside one keeps a little.
  ':where([part~="score-synth-panel-subpanel"]){gap:var(--wm-panel-gap,.7rem)}',
  ':where([part~="score-synth-panel-root"]){' +
    '--wsp-muted:var(--synth-label,var(--wm-parameter-label,var(--wm-foreground-muted,light-dark(#777,#aaa))));' +
    '--wsp-heading:var(--wm-parameter-heading,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    '--wsp-line:var(--synth-box-border,var(--wm-parameter-item-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))));' +
    '--wsp-on:var(--synth-thumb,var(--wm-foreground,light-dark(#111,#eee)))}',
  ':where([part~="score-synth-panel-root"] *,[part~="score-synth-panel-subpanel"] *){box-sizing:border-box}',
  ':where([part~="score-synth-panel-section"],[part~="score-synth-panel-slot"]){display:block;min-width:0;max-width:100%;overflow-wrap:anywhere}',
  ':where([part~="score-synth-panel-description"]){position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
  // A dial for each parameter, in groups divided by a hairline.
  ':where([part~="score-synth-panel-dials"]){display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--wm-parameter-gap,.6rem);min-width:0;max-width:100%;' +
    'padding:var(--wm-parameter-surface-padding,0);border:var(--wm-parameter-surface-border,0);border-radius:var(--wm-parameter-surface-radius,0);' +
    'background:var(--wm-parameter-surface-background,transparent);color:var(--wm-parameter-foreground,var(--wm-foreground,light-dark(#111,#eee)))}',
  ':where([part~="score-synth-panel-dial-group"]){display:flex;flex-direction:column;gap:var(--wm-parameter-group-gap,.4rem);min-width:0;max-width:100%}',
  ':where([part~="score-synth-panel-dial-group"] + [part~="score-synth-panel-dial-group"]){padding-inline-start:var(--wm-parameter-gap,.6rem);border-inline-start:var(--wm-line-width, 1px) solid var(--wsp-line)}',
  ':where([part~="score-synth-panel-dial-group-label"]){min-width:0;overflow-wrap:anywhere;color:var(--wsp-heading);font:500 .625rem/1.2 ' + MONO + ';letter-spacing:.08em;text-transform:uppercase}',
  ':where([part~="score-synth-panel-dial-items"]){display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--wm-parameter-item-gap,.5rem);min-width:0;max-width:100%}',
  // Every dial is one width, so a value changing length never moves the dials beside it.
  ':where([part~="score-synth-panel-dial"],[part~="score-synth-panel-macro-dial"],[part~="score-synth-panel-lfo-rate"],[part~="score-synth-panel-lfo-depth"]){' +
    'display:flex;justify-content:center;flex:none;width:var(--wm-parameter-item-width,5rem);min-width:0;' +
    '--wm-knob-size:var(--wm-parameter-size,calc(1.5 * var(--wm-control-size, 2rem)));' +
    '--wm-knob-track:var(--synth-track,var(--wm-parameter-track,var(--wm-surface-muted,light-dark(#dcdcdc,#333))));' +
    '--wm-knob-arc:var(--synth-fill,var(--wm-parameter-fill,var(--wm-accent,light-dark(#999,#888))));' +
    '--wm-knob-pointer:var(--synth-thumb,var(--wm-parameter-pointer,var(--wm-foreground,light-dark(#111,#eee))));' +
    '--wm-knob-modulation:var(--wm-parameter-modulation,var(--wm-accent,light-dark(#999,#888)));' +
    '--wm-foreground-muted:var(--wsp-muted)}',
  // A dial keeps to its width; a long name takes another line under it rather than reaching the next dial.
  ':where([part~="score-synth-panel-dial"] > *,[part~="score-synth-panel-macro-dial"] > *,[part~="score-synth-panel-lfo-rate"] > *,[part~="score-synth-panel-lfo-depth"] > *){max-width:100%;min-width:0}',
  ':where([part~="score-synth-panel-dial"] [part~="dial-caption"],[part~="score-synth-panel-macro-dial"] [part~="dial-caption"]){white-space:normal;overflow-wrap:anywhere}',
  ':where([part~="score-synth-panel-empty"],[part~="score-synth-panel-macro-empty"]){color:var(--wsp-muted);font-size:.72rem}',
  ':where([part~="score-synth-panel-macro-empty"]){position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
  // A dial for each macro, beside the values it gives its targets.
  ':where([part~="score-synth-panel-macros"]){display:flex;flex-direction:column;min-width:0;max-width:100%;' +
    'padding:var(--wm-macro-rack-surface-padding,0);border:var(--wm-macro-rack-surface-border,0);border-radius:var(--wm-macro-rack-surface-radius,0);' +
    'background:var(--wm-macro-rack-surface-background,transparent)}',
  ':where([part~="score-synth-panel-macro"]){display:flex;flex-wrap:wrap;align-items:center;gap:.8rem;min-width:0;max-width:100%}',
  ':where([part~="score-synth-panel-macro"] + [part~="score-synth-panel-macro"]){margin-top:var(--wm-macro-rack-gap,.55rem);padding-top:var(--wm-macro-rack-gap,.55rem);border-top:var(--wm-line-width, 1px) solid var(--wsp-line)}',
  ':where([part~="score-synth-panel-macro-targets"]){flex:1 1 12rem;display:flex;flex-direction:column;gap:.2rem;min-width:0;max-width:100%}',
  ':where([part~="score-synth-panel-macro-target"]){display:flex;flex-wrap:wrap;justify-content:space-between;gap:.2rem .6rem;min-width:0}',
  ':where([part~="score-synth-panel-macro-target-label"]){min-width:0;overflow-wrap:anywhere;color:var(--wm-macro-label,var(--wm-foreground-muted,light-dark(#777,#aaa)));font-size:.72rem}',
  ':where([part~="score-synth-panel-macro-target-value"]){min-width:0;color:var(--wm-macro-foreground,var(--wm-foreground,light-dark(#111,#eee)));font:500 .6875rem/1.3 ' + MONO + ';font-variant-numeric:tabular-nums}',
  // The LFO: a row of its toggle, its shapes and its two dials over a trace of one cycle.
  ':where([part~="score-synth-panel-lfo"]){display:flex;flex-direction:column;gap:.6rem;min-width:0;max-width:100%;color:var(--synth-head,var(--wm-lfo-foreground,var(--wm-foreground,light-dark(#111,#eee))))}',
  ':where([part~="score-synth-panel-lfo-row"]){display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;min-width:0}',
  ':where([part~="score-synth-panel-lfo-run"],[part~="score-synth-panel-lfo-shapes"]){display:flex}',
  ':where([part~="score-synth-panel-lfo-run"] > [data-on="true"],[part~="score-synth-panel-lfo-shapes"] [aria-checked="true"]){--wm-foreground:var(--wsp-on)}',
  ':where([part~="score-synth-panel-lfo-wave"]){display:flex;height:var(--wm-lfo-height,4rem);min-width:0;' +
    '--wm-trace-background:var(--synth-graph-bg,var(--wm-lfo-wave-background,var(--wm-surface,light-dark(#fff,#111))));' +
    '--wm-trace-ink:var(--synth-graph,var(--wm-lfo-wave,var(--wm-foreground,light-dark(#111,#eee))));' +
    '--wm-trace-cursor:var(--synth-accent,var(--wm-lfo-head,var(--wm-foreground,light-dark(#111,#eee))))}',
  ':where([part~="score-synth-panel-lfo-wave"] > *){flex:1 1 auto;min-width:0}',
].join('\n');

const installed = new WeakMap<Node, HTMLStyleElement>();

/**
 * One copy of the stylesheet where the panel is: in the document's head, in
 * the shadow root, or in the element itself while it is in no document.
 * Called after objects mount, it moves the copy after their stylesheet, so
 * its rules come later. Returns the copy the element holds itself, which goes with it.
 */
function installSynthUiStyle(element: HTMLElement): HTMLStyleElement | undefined {
  const scope = element.getRootNode?.() ?? element;
  const document = element.ownerDocument;
  const target: Node = scope === document || scope.nodeType === 11 ? scope : element;
  const container = target === document ? (document.head ?? document.documentElement) : target;
  const existing = target !== element ? installed.get(target) : undefined;
  if (existing?.isConnected) {
    if (container.lastChild !== existing) container.appendChild(existing);
    return undefined;
  }
  const style = document.createElement('style');
  style.dataset.wspSynth = '';
  style.textContent = synthUiStyle;
  if (target === document) (document.head ?? document.documentElement).append(style);
  else target.appendChild(style);
  if (target !== element) installed.set(target, style);
  return target === element ? style : undefined;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const finite = (value: unknown, fallback = 0): number => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const report = (onError: ((error: unknown) => void) | undefined) => (error: unknown): void => {
  try { onError?.(error); } catch { /* The error boundary is not a second error source. */ }
};
const node = <K extends keyof HTMLElementTagNameMap>(document: Document, tag: K, part: string, className?: string): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  element.setAttribute('part', part);
  if (className) element.className = className;
  return element;
};
const addClasses = (element: Element, names: string | undefined): void => {
  for (const name of names?.trim().split(/\s+/) ?? []) if (name) element.classList.add(name);
};
const addParts = (element: Element, ...parts: (string | undefined)[]): void => {
  const current = new Set((element.getAttribute('part') ?? '').split(/\s+/).filter(Boolean));
  for (const part of parts) for (const name of part?.trim().split(/\s+/) ?? []) if (name) current.add(name);
  element.setAttribute('part', [...current].join(' '));
};

/** Run a command, then repaint once it settles, failed or not; a rejection still reaches the object that sent it. */
function settle(work: () => Promise<void> | void, repaint: () => void): Promise<void> | void {
  let result: Promise<void> | void;
  try { result = work(); } catch (error) { repaint(); throw error; }
  if (result && typeof (result as PromiseLike<void>).then === 'function') {
    return Promise.resolve(result).then(() => { repaint(); }, (error) => { repaint(); throw error; });
  }
  repaint();
  return result;
}

// --- sections -----------------------------------------------------------------------

export interface SynthSection {
  id: string;
  label?: string;
  classNames?: {section?: string; slot?: string};
  parts?: {section?: string; slot?: string};
}

export interface SynthSectionsOptions {
  label?: string;
  /** `subpanel` for a group of sections inside a section. Default the panel's root. */
  kind?: 'root' | 'subpanel';
  classNames?: {root?: string};
  parts?: {root?: string};
  /** The Element's own rules, installed after the panel's. */
  styleText?: string;
}

export interface SynthSectionsHandle {
  element: HTMLElement;
  /** Stable slot lookup; unknown identifiers return `undefined`. */
  slot(id: string): HTMLElement | undefined;
  readonly slots: ReadonlyMap<string, HTMLElement>;
  /** A description of a section for assistive technology only, never shown; empty removes it. */
  describe(id: string, text: string | undefined): void;
  destroy(): void;
}

/** The panel's sections, each with the slot that holds what it shows. */
export function mountSynthSections(host: HTMLElement | ShadowRoot, sections: readonly (SynthSection | string)[], options: SynthSectionsOptions = {}): SynthSectionsHandle {
  const document = host.ownerDocument;
  const root = node(document, 'div', options.kind === 'subpanel' ? 'score-synth-panel-subpanel' : 'score-synth-panel-root');
  addClasses(root, options.classNames?.root);
  addParts(root, options.parts?.root);
  if (options.label) {
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', options.label);
  }
  const slots = new Map<string, HTMLElement>();
  for (const entry of sections) {
    const descriptor = typeof entry === 'string' ? {id: entry} : entry;
    const id = String(descriptor.id ?? '').trim();
    if (!id || slots.has(id)) continue;
    const section = node(document, 'section', 'score-synth-panel-section');
    section.dataset.section = id;
    addClasses(section, descriptor.classNames?.section);
    addParts(section, descriptor.parts?.section);
    if (descriptor.label) section.setAttribute('aria-label', descriptor.label);
    const slot = node(document, 'div', 'score-synth-panel-slot');
    slot.dataset.slot = id;
    addClasses(slot, descriptor.classNames?.slot);
    addParts(slot, descriptor.parts?.slot);
    section.append(slot);
    root.append(section);
    slots.set(id, slot);
  }
  host.append(root);
  const own = installSynthUiStyle(root);
  let rules: HTMLStyleElement | undefined;
  if (options.styleText) {
    // The Element's rules follow the panel's, where the later rule wins at the same (zero) specificity.
    rules = document.createElement('style');
    rules.dataset.wspRules = '';
    rules.textContent = options.styleText;
    host.append(rules);
  }
  const descriptions = new Map<string, HTMLElement>();
  let destroyed = false;
  return {
    element: root,
    slots,
    slot: (id) => slots.get(id),
    describe(id, text) {
      const slot = slots.get(id);
      if (!slot || destroyed) return;
      let note = descriptions.get(id);
      if (!text) { note?.remove(); descriptions.delete(id); return; }
      if (!note) {
        note = node(document, 'span', 'score-synth-panel-description');
        note.dataset.description = id;
        descriptions.set(id, note);
      }
      note.textContent = text;
      if (note.parentElement !== slot) slot.append(note);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      root.remove();
      rules?.remove();
      own?.remove();
    },
  };
}

// --- parameter dials ------------------------------------------------------------------

export interface ParameterRackItem {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  /** Named choices: the dial steps through them and shows the name. */
  options?: readonly string[];
  group?: string;
  disabled?: boolean;
  /** The values something else can carry the parameter to, drawn round the dial. */
  modulationRange?: Readonly<{min: number; max: number}>;
}

export interface ParameterRackState {
  parameters: readonly ParameterRackItem[];
  disabled?: boolean;
}

export interface ParameterRackBinding {
  snapshot(): ParameterRackState;
  setValue(id: string, value: number): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

export interface ParameterRackOptions {
  layout?: 'flat' | 'grouped';
  emptyLabel?: string;
  formatValue?: (parameter: ParameterRackItem, value: number) => string;
  onError?: (error: unknown) => void;
}

export interface ParameterRackHandle {
  element: HTMLElement;
  update(): void;
  destroy(): void;
}

/**
 * One fixed number of decimals per parameter — what its step can reach,
 * capped by its range's magnitude — so the readout keeps one length while the
 * value moves (1.00 and 0.15, not 1 and 0.15; 440 Hz, not 440.00 Hz; 0.003 s, not 0.00 s).
 */
const decimals = (parameter: ParameterRackItem): number => {
  const step = parameter.step;
  let fromStep = 2;
  if (step !== undefined && Number.isFinite(step) && step > 0) {
    const text = String(step);
    const exponent = /e-(\d+)$/.exec(text);
    const point = text.indexOf('.');
    fromStep = exponent ? Math.min(6, Number(exponent[1])) : point < 0 ? 0 : Math.min(6, text.length - point - 1);
  }
  const magnitude = Math.max(Math.abs(finite(parameter.min)), Math.abs(finite(parameter.max)));
  // A fine step under 10 keeps its third place: a 3 ms attack reads 0.003 s, not 0.00 s.
  return Math.min(fromStep, magnitude >= 100 ? 0 : magnitude >= 10 ? 1 : 3);
};

/**
 * Units that name what a number means rather than a symbol a reader needs:
 * a multiplier or a position reads as the number alone. Physical units
 * (Hz, dB, s, ms, %) are shown.
 */
const UNSHOWN_UNITS = new Set(['linear-gain', 'gain', 'ratio', 'pan', 'native', 'normalized', 'multiplier', 'x', '×']);

/** A value as the panel has always shown it: the choice's name, or the number with the unit a reader needs. */
export function formatParameter(parameter: ParameterRackItem, value: number): string {
  if (parameter.options?.length) return String(parameter.options[Math.round(clamp(value, 0, parameter.options.length - 1))] ?? '');
  const places = decimals(parameter);
  // Never show a negative zero.
  const text = Number(value.toFixed(places)) === 0 ? (0).toFixed(places) : value.toFixed(places);
  const unit = parameter.unit?.trim();
  return unit && !UNSHOWN_UNITS.has(unit.toLowerCase()) ? `${text} ${unit}` : text;
}

interface DialEntry { key: string; parameter: ParameterRackItem; handle: ControlHandle }

/**
 * A dial for each parameter, under its group's name where the layout is
 * grouped. The dials are kept while the parameters keep their ids, names and
 * groups, so a drag or the focus on one survives the repaint its value causes.
 */
export function mountParameterDials(host: HTMLElement, binding: ParameterRackBinding, options: ParameterRackOptions = {}): ParameterRackHandle {
  const document = host.ownerDocument;
  const fail = report(options.onError);
  const grouped = options.layout === 'grouped';
  const format = options.formatValue ?? formatParameter;
  const root = node(document, 'div', 'score-synth-panel-dials');
  root.dataset.layout = grouped ? 'grouped' : 'flat';
  host.append(root);
  let own: HTMLStyleElement | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  let state: ParameterRackState = {parameters: []};
  let entries = new Map<string, DialEntry>();
  let shape = '';
  let destroyed = false;
  const read = (): ParameterRackState => {
    try { return binding.snapshot() ?? {parameters: []}; } catch (error) { fail(error); return {...state, disabled: true}; }
  };
  const normalized = (parameter: ParameterRackItem): {value: number; min: number; max: number; step: number} => {
    const choices = parameter.options?.length ?? 0;
    let min = choices ? 0 : finite(parameter.min);
    let max = choices ? choices - 1 : finite(parameter.max, 1);
    if (max < min) [min, max] = [max, min];
    const step = choices ? 1 : finite(parameter.step, .01) > 0 ? finite(parameter.step, .01) : .01;
    return {value: clamp(finite(parameter.value, min), min, max), min, max, step};
  };
  const destroyEntries = (): void => {
    for (const entry of entries.values()) {
      try { entry.handle.destroy(); } catch (error) { fail(error); }
    }
    entries = new Map();
  };
  const build = (): void => {
    destroyEntries();
    root.replaceChildren();
    if (!state.parameters.length) {
      const empty = node(document, 'div', 'score-synth-panel-empty');
      empty.textContent = options.emptyLabel ?? 'No parameters';
      root.append(empty);
      return;
    }
    const groups = new Map<string, HTMLElement>();
    for (const parameter of state.parameters) {
      let items: HTMLElement = root;
      if (grouped) {
        const name = parameter.group ?? '';
        let group = groups.get(name);
        if (!group) {
          const box = node(document, 'div', 'score-synth-panel-dial-group');
          if (name) {
            box.setAttribute('role', 'group');
            box.setAttribute('aria-label', name);
            const label = node(document, 'div', 'score-synth-panel-dial-group-label');
            label.textContent = name;
            label.setAttribute('aria-hidden', 'true');
            box.append(label);
          }
          group = box.appendChild(node(document, 'div', 'score-synth-panel-dial-items'));
          root.append(box);
          groups.set(name, group);
        }
        items = group;
      }
      const id = String(parameter.id);
      const place = items.appendChild(node(document, 'span', 'score-synth-panel-dial'));
      place.dataset.parameter = id;
      const current = (): ParameterRackItem => entries.get(id)?.parameter ?? parameter;
      const handle = mountDial(place, {
        snapshot: () => {
          const item = current();
          const range = normalized(item);
          const modulation = item.modulationRange;
          return {
            ...range, float: true, disabled: state.disabled === true || item.disabled === true,
            ...(modulation ? {modulation: {min: clamp(finite(modulation.min), range.min, range.max), max: clamp(finite(modulation.max), range.min, range.max)}} : {}),
          };
        },
        setValue: (value) => {
          const item = current();
          const range = normalized(item);
          // A choice or a stepped parameter lands on its step.
          const stepped = range.min + Math.round((value - range.min) / range.step) * range.step;
          return settle(() => binding.setValue(id, clamp(Number(stepped.toFixed(6)), range.min, range.max)), () => update());
        },
        subscribe,
      }, {
        stylesheet: 'shared', label: parameter.label, caption: parameter.label, onError: fail,
        valueText: (value) => format(current(), value), keyStep: normalized(parameter).step,
      });
      entries.set(id, {key: id, parameter, handle});
    }
  };
  const update = (): void => {
    if (destroyed) return;
    state = read();
    const next = JSON.stringify(state.parameters.map((item) => [item.id, item.label, item.group ?? '', item.options?.length ?? 0]));
    if (next !== shape) {
      shape = next;
      build();
    } else {
      for (const parameter of state.parameters) {
        const entry = entries.get(String(parameter.id));
        if (entry) entry.parameter = parameter;
      }
    }
    for (const listener of [...listeners]) listener();
  };
  let unsubscribe: (() => void) | undefined;
  try {
    update();
    own = installSynthUiStyle(root);
    unsubscribe = binding.subscribe?.(update);
  } catch (error) { fail(error); }
  return {
    element: root,
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { unsubscribe?.(); } catch (error) { fail(error); }
      listeners.clear();
      destroyEntries();
      root.remove();
      own?.remove();
    },
  };
}

// --- macro dials --------------------------------------------------------------------

export interface MacroTargetState { label: string; value: number; unit?: string }
export interface MacroState { label: string; value: number; targets: readonly MacroTargetState[]; disabled?: boolean }
export interface MacroBinding {
  snapshot(): MacroState;
  setValue(value: number): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}
export interface MacroHandle { element: HTMLElement; update(): void; destroy(): void }
export interface MacroRackHandle extends MacroHandle {
  readonly items: readonly MacroHandle[];
  item(index: number): MacroHandle | undefined;
}

const targetValue = (target: MacroTargetState): string => {
  const value = finite(target.value);
  const text = Math.abs(value) >= 100 ? value.toFixed(0) : Math.abs(value) >= 10 ? value.toFixed(1) : value.toFixed(2);
  return target.unit ? `${text} ${target.unit}` : text;
};

/** A dial for each macro, `0…1`, beside the value it gives each of its targets. */
export function mountMacroDials(host: HTMLElement, macros: readonly MacroBinding[], options: {onError?: (error: unknown) => void} = {}): MacroRackHandle {
  const document = host.ownerDocument;
  const fail = report(options.onError);
  const root = node(document, 'div', 'score-synth-panel-macros');
  host.append(root);
  const items: MacroHandle[] = macros.map((binding) => {
    const row = root.appendChild(node(document, 'div', 'score-synth-panel-macro'));
    const listeners = new Set<() => void>();
    let state: MacroState = {label: '', value: 0, targets: []};
    const read = (): MacroState => {
      try { return binding.snapshot(); } catch (error) { fail(error); return {...state, disabled: true}; }
    };
    state = read();
    const dial = mountDial(row.appendChild(node(document, 'span', 'score-synth-panel-macro-dial')), {
      snapshot: () => ({value: clamp(finite(state.value), 0, 1), min: 0, max: 1, float: true, disabled: state.disabled === true}),
      setValue: (value) => settle(() => binding.setValue(clamp(value, 0, 1)), () => update()),
      subscribe: (notify) => { listeners.add(notify); return () => { listeners.delete(notify); }; },
    }, {stylesheet: 'shared', label: state.label, caption: state.label, onError: fail, valueText: (value) => `${Math.round(value * 100)}%`, keyStep: .01});
    const targets = row.appendChild(node(document, 'div', 'score-synth-panel-macro-targets'));
    let shown = '';
    const paintTargets = (): void => {
      const key = JSON.stringify(state.targets.map((target) => [target.label, targetValue(target)]));
      if (key === shown) return;
      shown = key;
      if (!state.targets.length) {
        const empty = node(document, 'span', 'score-synth-panel-macro-empty');
        // An instruction, so for assistive technology only.
        empty.textContent = 'Assign .targets';
        targets.replaceChildren(empty);
        return;
      }
      targets.replaceChildren(...state.targets.map((target) => {
        const line = node(document, 'div', 'score-synth-panel-macro-target');
        const label = line.appendChild(node(document, 'span', 'score-synth-panel-macro-target-label'));
        label.textContent = target.label;
        const value = line.appendChild(node(document, 'span', 'score-synth-panel-macro-target-value'));
        value.textContent = targetValue(target);
        return line;
      }));
    };
    const update = (): void => {
      state = read();
      paintTargets();
      for (const listener of [...listeners]) listener();
    };
    paintTargets();
    let unsubscribe: (() => void) | undefined;
    try { unsubscribe = binding.subscribe?.(update); } catch (error) { fail(error); }
    let destroyed = false;
    return {
      element: row,
      update: () => { if (!destroyed) update(); },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        try { unsubscribe?.(); } catch (error) { fail(error); }
        listeners.clear();
        try { dial.destroy(); } catch (error) { fail(error); }
        row.remove();
      },
    };
  });
  const own = installSynthUiStyle(root);
  let destroyed = false;
  return {
    element: root,
    items,
    item: (index) => items[index],
    update() { if (!destroyed) for (const item of items) item.update(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const item of items) item.destroy();
      root.remove();
      own?.remove();
    },
  };
}

// --- LFO ----------------------------------------------------------------------------

export type LfoShape = 'sine' | 'triangle' | 'square' | 'saw';

export interface LfoState {
  shape: LfoShape;
  /** Cycles per second. */
  rate: number;
  /** `0…1`. */
  depth: number;
  /** Where in its cycle the LFO is, `0…1`. */
  phase: number;
  running: boolean;
  disabled?: boolean;
}

export interface LfoBinding {
  snapshot(): LfoState;
  setRunning(running: boolean): Promise<void> | void;
  setShape(shape: LfoShape): Promise<void> | void;
  setRate(rate: number): Promise<void> | void;
  setDepth(depth: number): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

export interface LfoOptions {
  label?: string;
  runLabel?: string;
  stopLabel?: string;
  formatRate?: (rate: number) => string;
  formatDepth?: (depth: number) => string;
  onError?: (error: unknown) => void;
}

export interface LfoHandle {
  element: HTMLElement;
  update(): void;
  destroy(): void;
}

const SHAPES: readonly LfoShape[] = ['sine', 'triangle', 'square', 'saw'];
const SHAPE_NAMES: Record<LfoShape, string> = {sine: 'Sine', triangle: 'Triangle', square: 'Square', saw: 'Saw'};
const CYCLE = 64;

function waveValue(shape: LfoShape, phase: number): number {
  if (shape === 'triangle') return 4 * Math.abs(phase - .5) - 1;
  if (shape === 'square') return phase < .5 ? 1 : -1;
  if (shape === 'saw') return 2 * phase - 1;
  return Math.sin(phase * Math.PI * 2);
}

/**
 * The LFO: a toggle to run it, tabs for its shape, dials for its rate (0.05 to
 * 12 Hz) and depth, and a trace of one cycle at its depth with its phase as
 * the cursor. The trace is redrawn on each notification, which while the LFO
 * runs is once a frame.
 */
export function mountLfoPanel(host: HTMLElement, binding: LfoBinding, options: LfoOptions = {}): LfoHandle {
  const document = host.ownerDocument;
  const fail = report(options.onError);
  const root = node(document, 'div', 'score-synth-panel-lfo');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', options.label ?? 'LFO');
  const row = root.appendChild(node(document, 'div', 'score-synth-panel-lfo-row'));
  const runHost = row.appendChild(node(document, 'span', 'score-synth-panel-lfo-run'));
  const shapesHost = row.appendChild(node(document, 'span', 'score-synth-panel-lfo-shapes'));
  const rateHost = row.appendChild(node(document, 'span', 'score-synth-panel-lfo-rate'));
  const depthHost = row.appendChild(node(document, 'span', 'score-synth-panel-lfo-depth'));
  const waveHost = root.appendChild(node(document, 'div', 'score-synth-panel-lfo-wave'));
  host.append(root);
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  let state: LfoState = {shape: 'sine', rate: 1, depth: .5, phase: 0, running: false};
  const read = (): LfoState => {
    try {
      const next = binding.snapshot();
      return {
        shape: SHAPES.includes(next?.shape) ? next.shape : 'sine',
        rate: clamp(finite(next?.rate, 1), .05, 12),
        depth: clamp(finite(next?.depth, .5), 0, 1),
        phase: clamp(finite(next?.phase), 0, 1),
        running: next?.running === true,
        disabled: next?.disabled === true,
      };
    } catch (error) { fail(error); return {...state, disabled: true}; }
  };
  const send = (work: () => Promise<void> | void): void => {
    try {
      const result = work();
      if (result && typeof (result as PromiseLike<void>).then === 'function') void Promise.resolve(result).then(() => update(), (error) => { fail(error); update(); });
      else update();
    } catch (error) { fail(error); update(); }
  };
  const formatRate = options.formatRate ?? ((rate: number) => `${rate.toFixed(2)}Hz`);
  const formatDepth = options.formatDepth ?? ((depth: number) => `${Math.round(depth * 100)}%`);
  const handles: Array<ControlHandle | SignalHandle> = [];
  let update = (): void => {};
  try {
    state = read();
    const common = {stylesheet: 'shared' as const, onError: fail};
    handles.push(mountToggle(runHost, {
      snapshot: () => ({on: state.running, disabled: state.disabled === true}),
      setOn: (on) => send(() => binding.setRunning(on)),
      subscribe,
    }, {...common, glyph: 'play', labels: {off: options.runLabel ?? 'Run', on: options.stopLabel ?? 'Stop'}}));
    handles.push(mountTabs(shapesHost, {
      snapshot: () => ({items: SHAPES.map((shape) => SHAPE_NAMES[shape]), index: SHAPES.indexOf(state.shape), disabled: state.disabled === true}),
      select: (index) => send(() => binding.setShape(SHAPES[index] ?? 'sine')),
      subscribe,
    }, {...common, label: 'Shape'}));
    handles.push(mountDial(rateHost, {
      snapshot: () => ({value: state.rate, min: .05, max: 12, float: true, disabled: state.disabled === true}),
      setValue: (value) => send(() => binding.setRate(Math.round(clamp(value, .05, 12) * 20) / 20)),
      subscribe,
    }, {...common, label: 'Rate', caption: 'Rate', valueText: formatRate, keyStep: .05}));
    handles.push(mountDial(depthHost, {
      snapshot: () => ({value: state.depth, min: 0, max: 1, float: true, disabled: state.disabled === true}),
      setValue: (value) => send(() => binding.setDepth(Math.round(clamp(value, 0, 1) * 100) / 100)),
      subscribe,
    }, {...common, label: 'Depth', caption: 'Depth', valueText: formatDepth, keyStep: .01}));
    const wave = mountTrace(waveHost, {
      read: () => ({
        samples: Array.from({length: CYCLE + 1}, (_, index) => waveValue(state.shape, index / CYCLE) * state.depth),
        cursor: state.phase,
      }),
    }, {animate: false, fill: true, label: 'LFO wave', onError: fail});
    handles.push(wave);
    update = (): void => {
      state = read();
      root.toggleAttribute('data-running', state.running);
      // Where in its cycle the LFO is, for a page that follows it; the trace draws it as its cursor.
      const phase = state.phase.toFixed(3);
      if (waveHost.dataset.phase !== phase) waveHost.dataset.phase = phase;
      for (const listener of [...listeners]) listener();
      wave.redraw();
    };
    const own = installSynthUiStyle(root);
    let unsubscribe: (() => void) | undefined;
    try { unsubscribe = binding.subscribe?.(() => update()); } catch (error) { fail(error); }
    update();
    let destroyed = false;
    return {
      element: root,
      update: () => { if (!destroyed) update(); },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        try { unsubscribe?.(); } catch (error) { fail(error); }
        listeners.clear();
        for (const handle of handles) {
          try { handle.destroy(); } catch (error) { fail(error); }
        }
        root.remove();
        own?.remove();
      },
    };
  } catch (error) {
    // A failed mount leaves nothing behind.
    for (const handle of handles) {
      try { handle.destroy(); } catch (cleanupError) { fail(cleanupError); }
    }
    root.remove();
    throw error;
  }
}
