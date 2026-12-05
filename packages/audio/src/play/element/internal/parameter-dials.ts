// The parameters of <audio-panel>, composed from UI Kit objects (DEC-110,
// DEC-124): a dial for each parameter, under the name of its group — the
// target, then each insert — in groups divided by a hairline. The layout and
// the way a value is written are this package's; the dials are the kit's.
// Audio keeps its own copy of what Score's synth panel does (DEC-121), since
// neither package depends on the other.
import {mountDial, type ControlHandle} from '@webmusic/ui/controls';

const MONO = 'var(--wm-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)';

/**
 * The panel's look. Each part reads the `--wm-parameter-*` token the panel
 * read while it was the kit's parameter rack, and hands it to the dials
 * through their tokens. The inks are read once on the root, so a dial's own
 * token can take them without reading itself. Every rule is inside
 * `:where()`, so a page's rule wins; the sheet comes after the kit's, so the
 * rule that lets a dial's caption wrap wins over the kit's own.
 */
export const audioParameterDialsStyle = [
  ':where([part~="audio-panel-root"]){box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--wm-parameter-gap,.6rem);min-width:0;max-width:100%;' +
    'padding:var(--wm-parameter-surface-padding,var(--wm-component-padding,var(--wm-parameter-padding,.6rem)));' +
    // The component's one frame falls back to the line colour, as the rack's did.
    'border:var(--wm-parameter-surface-border,var(--wm-component-border,var(--wm-line-width, 1px) solid var(--wm-parameter-border,var(--wm-border,light-dark(#d8d8d8, #333)))));' +
    'border-radius:var(--wm-parameter-surface-radius,var(--wm-component-radius,var(--wm-parameter-radius,var(--wm-control-radius,0))));' +
    'background:var(--wm-parameter-surface-background,var(--wm-component-background,var(--wm-parameter-background,var(--wm-surface,light-dark(#fff, #111)))));' +
    'color:var(--wm-parameter-foreground,var(--wm-foreground,light-dark(#111, #eee)));' +
    // Read here, before the dials hand the shared roles over to their own parts.
    '--wap-muted:var(--wm-parameter-label,var(--wm-foreground-muted,light-dark(#777, #aaa)));' +
    '--wap-heading:var(--wm-parameter-heading,var(--wm-foreground-muted,light-dark(#777, #aaa)));' +
    '--wap-line:var(--wm-parameter-border,var(--wm-border,light-dark(#d8d8d8, #333)))}',
  ':where([part~="audio-panel-root"] *){box-sizing:border-box}',
  ':where([part~="audio-panel-group"]){display:flex;flex-direction:column;gap:var(--wm-parameter-group-gap,.4rem);min-width:0;max-width:100%}',
  ':where([part~="audio-panel-group"] + [part~="audio-panel-group"]){padding-inline-start:var(--wm-parameter-gap,.6rem);border-inline-start:var(--wm-line-width, 1px) solid var(--wap-line)}',
  `:where([part~="audio-panel-group-label"]){min-width:0;overflow-wrap:anywhere;color:var(--wap-heading);font:500 .625rem/1.2 ${MONO};letter-spacing:.08em;text-transform:uppercase}`,
  ':where([part~="audio-panel-items"]){display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--wm-parameter-item-gap,.5rem);min-width:0;max-width:100%}',
  // Every dial is one width, so a value changing length never moves the dials beside it.
  ':where([part~="audio-panel-dial"]){display:flex;justify-content:center;flex:none;width:var(--wm-parameter-item-width,5rem);min-width:0;' +
    '--wm-knob-size:var(--wm-parameter-size,calc(1.5 * var(--wm-control-size, 2rem)));' +
    '--wm-knob-track:var(--wm-parameter-track,var(--wm-surface-muted,light-dark(#dcdcdc, #333)));' +
    '--wm-knob-arc:var(--wm-parameter-fill,var(--wm-accent,light-dark(#999, #888)));' +
    '--wm-knob-pointer:var(--wm-parameter-pointer,var(--wm-foreground,light-dark(#111, #eee)));' +
    '--wm-knob-modulation:var(--wm-parameter-modulation,var(--wm-accent,light-dark(#999, #888)));' +
    '--wm-foreground-muted:var(--wap-muted)}',
  // A dial keeps to its width; a long name takes another line under it rather than reaching the next dial.
  ':where([part~="audio-panel-dial"] > *){max-width:100%;min-width:0}',
  ':where([part~="audio-panel-dial"] [part~="dial-caption"]){white-space:normal;overflow-wrap:anywhere}',
  ':where([part~="audio-panel-empty"]){color:var(--wap-muted);font-size:.72rem}',
].join('\n');

/** One parameter as the panel shows it, in the units of its display range. */
export interface AudioParameterItem {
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
}

export interface AudioParameterDialsBinding {
  snapshot(): {parameters: readonly AudioParameterItem[]; disabled?: boolean};
  setValue(id: string, value: number): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

export interface AudioParameterDialsOptions {
  emptyLabel?: string;
  onError?: (error: unknown) => void;
}

export interface AudioParameterDialsHandle {
  element: HTMLElement;
  update(): void;
  destroy(): void;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const finite = (value: unknown, fallback = 0): number => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

/**
 * One fixed number of decimals per parameter — what its step can reach,
 * capped by its range's magnitude — so the readout keeps one length while the
 * value moves (1.00 and 0.15, not 1 and 0.15; 440 Hz, not 440.00 Hz; 0.003 s, not 0.00 s).
 */
const decimals = (parameter: AudioParameterItem): number => {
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

/** Units that name what a number means rather than a symbol a reader needs; physical units (Hz, dB, s, ms, %) are shown. */
const UNSHOWN_UNITS = new Set(['linear-gain', 'gain', 'ratio', 'pan', 'native', 'normalized', 'multiplier', 'x', '×']);

/** A value as the rack showed it: the choice's name, or the number with the unit a reader needs. */
export function formatAudioParameter(parameter: AudioParameterItem, value: number): string {
  if (parameter.options?.length) return String(parameter.options[Math.round(clamp(value, 0, parameter.options.length - 1))] ?? '');
  const places = decimals(parameter);
  // Never show a negative zero.
  const text = Number(value.toFixed(places)) === 0 ? (0).toFixed(places) : value.toFixed(places);
  const unit = parameter.unit?.trim();
  return unit && !UNSHOWN_UNITS.has(unit.toLowerCase()) ? `${text} ${unit}` : text;
}

/** Run a command, then repaint once it settles, failed or not; a rejection still reaches the dial that sent it. */
function settle(work: () => Promise<void> | void, repaint: () => void): Promise<void> | void {
  let result: Promise<void> | void;
  try { result = work(); } catch (error) { repaint(); throw error; }
  if (result && typeof (result as PromiseLike<void>).then === 'function') {
    return Promise.resolve(result).then(() => { repaint(); }, (error) => { repaint(); throw error; });
  }
  repaint();
  return result;
}

interface DialEntry { parameter: AudioParameterItem; handle: ControlHandle }

/**
 * Mount the dials at the end of `host`, a group for each group name. The
 * dials are kept while the parameters keep their ids, names and groups, so a
 * drag or the focus on one survives the repaint its own value causes.
 */
export function mountAudioParameterDials(
  host: HTMLElement | ShadowRoot,
  binding: AudioParameterDialsBinding,
  options: AudioParameterDialsOptions = {},
): AudioParameterDialsHandle {
  const document = host.ownerDocument;
  const fail = (error: unknown): void => {
    try { options.onError?.(error); } catch { /* The error boundary is not a second error source. */ }
  };
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, part: string): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    element.setAttribute('part', part);
    return element;
  };
  // Attached before any dial mounts, so the dials share one controls stylesheet in this root.
  const root = host.appendChild(node('div', 'audio-panel-root'));
  const style = document.createElement('style');
  style.dataset.audioPanel = '';
  style.textContent = audioParameterDialsStyle;
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  let state: ReturnType<AudioParameterDialsBinding['snapshot']> = {parameters: []};
  let entries = new Map<string, DialEntry>();
  let shape: string | undefined;
  let destroyed = false;

  const read = (): typeof state => {
    try { return binding.snapshot() ?? {parameters: []}; } catch (error) { fail(error); return {...state, disabled: true}; }
  };
  const normalized = (parameter: AudioParameterItem): {value: number; min: number; max: number; step: number} => {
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
      const empty = root.appendChild(node('div', 'audio-panel-empty'));
      empty.textContent = options.emptyLabel ?? 'No parameters';
      return;
    }
    const groups = new Map<string, HTMLElement>();
    for (const parameter of state.parameters) {
      const name = parameter.group ?? '';
      let items = groups.get(name);
      if (!items) {
        const group = root.appendChild(node('div', 'audio-panel-group'));
        if (name) {
          group.setAttribute('role', 'group');
          group.setAttribute('aria-label', name);
          const label = group.appendChild(node('div', 'audio-panel-group-label'));
          label.textContent = name;
          label.setAttribute('aria-hidden', 'true');
        }
        items = group.appendChild(node('div', 'audio-panel-items'));
        groups.set(name, items);
      }
      const id = String(parameter.id);
      const place = items.appendChild(node('span', 'audio-panel-dial'));
      place.dataset.parameter = id;
      const current = (): AudioParameterItem => entries.get(id)?.parameter ?? parameter;
      const handle = mountDial(place, {
        snapshot: () => {
          const item = current();
          return {...normalized(item), float: true, disabled: state.disabled === true || item.disabled === true};
        },
        setValue: (value) => {
          const range = normalized(current());
          // A choice or a stepped parameter lands on its step.
          const stepped = range.min + Math.round((value - range.min) / range.step) * range.step;
          return settle(() => binding.setValue(id, clamp(Number(stepped.toFixed(6)), range.min, range.max)), () => update());
        },
        subscribe,
      }, {
        stylesheet: 'shared', label: parameter.label, caption: parameter.label, onError: fail,
        valueText: (value) => formatAudioParameter(current(), value), keyStep: normalized(parameter).step,
      });
      entries.set(id, {parameter, handle});
    }
  };

  const update = (): void => {
    if (destroyed) return;
    state = read();
    const next = JSON.stringify(state.parameters.map((item) => [item.id, item.label, item.group ?? '', item.options?.length ?? 0]));
    if (next !== shape) {
      shape = next;
      build();
      // After the dials' stylesheet, which the first dial installs, so this sheet's rules come later.
      host.appendChild(style);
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
      style.remove();
    },
  };
}
