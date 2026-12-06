// The parameters of a module and of each insert on its chain, as groups a
// panel shows (DEC-108, DEC-152), and one parameter as a panel's control
// shows it. Domain-neutral and code-only: `<audio-panel>` and
// `<score-synth-panel>`'s effects section read both, so the two panels group,
// caption and range their dials alike; a custom UI can list and watch the same
// groups with no Element.
//
// Ownership: everything is borrowed. Nothing here builds, prepares or disposes
// a module, a chain or a handle; a watch owns only its subscriptions.

import type {ParamHandle, ParamSurface} from './parameter';
import type {ModuleHandle} from './registry';

/** One group: what it is captioned, and the handles under it. */
export interface ParameterGroup {
  /** Stable while the group exists: the module's ID, or the insert instance's. */
  readonly key: string;
  readonly label: string;
  readonly handles: readonly ParamHandle[];
}

/** The handles a surface lists that a control can set: a trigger is left out. */
function settable(surface: ParamSurface | undefined): ParamHandle[] {
  return (surface?.handles ?? []).filter((handle) => handle.descriptor.type !== 'trigger');
}

/**
 * The groups of a module: its own parameters first, captioned with its label
 * (`fallbackLabel` without one), then each instance on its `InsertChain`, in
 * chain order, captioned with its recipe's label (`Insert 1`, … without one).
 * A group with no parameter is left out. Borrowed: nothing is built or
 * prepared.
 */
export function parameterGroupsOf(module: (ModuleHandle & {readonly label?: string}) | undefined, fallbackLabel = 'Track'): ParameterGroup[] {
  if (!module) return [];
  const groups: ParameterGroup[] = [];
  const own = settable(module.params);
  if (own.length) groups.push({key: module.id, label: module.label ?? fallbackLabel, handles: own});
  const chain = module.inserts;
  if (chain && !chain.disposed) {
    chain.instances.forEach((instance, index) => {
      const handles = settable(instance.params);
      if (handles.length) groups.push({key: instance.id, label: instance.recipe.label ?? `Insert ${index + 1}`, handles});
    });
  }
  return groups;
}

/**
 * Watch what changes the groups of a module: the module itself, its chain and
 * every handle in them. `changed` is told `true` when the groups may differ —
 * read them again — and `false` when only a value moved. Returns the release,
 * which throws the first failure of a release after attempting every one.
 */
export function watchParameterGroups(module: ModuleHandle | undefined, changed: (regroup: boolean) => void): () => void {
  if (!module) return () => {};
  const releases: (() => void)[] = [];
  const chain = module.inserts;
  if (chain && !chain.disposed) releases.push(chain.subscribe(() => changed(true)));
  if (module.subscribe) releases.push(module.subscribe(() => changed(true)));
  for (const group of parameterGroupsOf(module)) for (const handle of group.handles) releases.push(handle.subscribe(() => changed(false)));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    let failure: unknown;
    for (const release of releases.splice(0)) { try { release(); } catch (error) { failure ??= error; } }
    if (failure !== undefined) throw failure;
  };
}

/** One parameter as a panel's control shows it (DEC-152). */
export interface PanelParameter {
  /** The descriptor's ID: unique within its group. */
  readonly id: string;
  readonly label: string;
  readonly value: number;
  /** The range the control sweeps: the descriptor's display range, else its range, widened to hold the value. */
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  /** The unit to print with the value; `native` prints none. */
  readonly unit?: string;
  /** Named choices: the control steps through them and shows the name. */
  readonly options?: readonly string[];
  /** The parameter's handle is disposed: the control shows it and sets nothing. */
  readonly disabled: boolean;
  /** The values its modulation can carry it to, drawn round the control. */
  readonly modulationRange?: Readonly<{min: number; max: number}>;
}

/** Read one parameter as a panel's control shows it, from its handle now. */
export function panelParameterOf(handle: ParamHandle): PanelParameter {
  const {descriptor} = handle;
  const state = handle.snapshot;
  const sweep = descriptor.displayRange ?? descriptor.range;
  return {
    id: descriptor.id,
    label: descriptor.label ?? descriptor.id,
    value: state.baseValue,
    min: Math.min(sweep.min, state.baseValue),
    max: Math.max(sweep.max, state.baseValue),
    ...(descriptor.step !== undefined ? {step: descriptor.step} : {}),
    ...(descriptor.unit && descriptor.unit !== 'native' ? {unit: descriptor.unit} : {}),
    ...(descriptor.choices ? {options: descriptor.choices} : {}),
    disabled: state.disposed,
    ...(state.modulationRange ? {modulationRange: state.modulationRange} : {}),
  };
}

/** What `formatPanelValue` reads of a parameter: its choices, its unit, its step and the range a control sweeps. */
export interface PanelValueFormat {
  readonly options?: readonly string[];
  readonly unit?: string;
  readonly step?: number;
  readonly min: number;
  readonly max: number;
}

const finite = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

/**
 * One fixed number of decimals per parameter — what its step can reach,
 * at most two by default, no more than its range needs: none from 100, one
 * from 10, and below 10 a fine step keeps its third place, so a 3 ms attack
 * reads 0.003 s, not 0.00 s.
 */
function decimals(parameter: PanelValueFormat): number {
  const step = parameter.step;
  let fromStep = 2;
  if (step !== undefined && Number.isFinite(step) && step > 0) {
    const text = String(step);
    const exponent = /e-(\d+)$/.exec(text);
    const point = text.indexOf('.');
    fromStep = exponent ? Math.min(6, Number(exponent[1])) : point < 0 ? 0 : Math.min(6, text.length - point - 1);
  }
  const magnitude = Math.max(Math.abs(finite(parameter.min)), Math.abs(finite(parameter.max)));
  return Math.min(fromStep, magnitude >= 100 ? 0 : magnitude >= 10 ? 1 : 3);
}

/**
 * Units that name what a number means rather than a symbol a reader needs:
 * a multiplier or a position reads as the number alone. Physical units
 * (Hz, dB, s, ms, %) are shown.
 */
const UNSHOWN_UNITS = new Set(['linear-gain', 'gain', 'ratio', 'pan', 'native', 'normalized', 'multiplier', 'x', '×']);

/**
 * A value as a panel's control speaks and shows it (DEC-152): a choice's name,
 * or the number to a fixed number of places — never a negative zero — with the
 * unit a reader needs (`1000 Hz`, `-24.0 dB`, `0.003 s`, `0.30`).
 */
export function formatPanelValue(parameter: PanelValueFormat, value: number): string {
  const options = parameter.options;
  if (options?.length) return String(options[Math.round(Math.min(options.length - 1, Math.max(0, value)))] ?? '');
  const places = decimals(parameter);
  const text = Number(value.toFixed(places)) === 0 ? (0).toFixed(places) : value.toFixed(places);
  const unit = parameter.unit?.trim();
  return unit && !UNSHOWN_UNITS.has(unit.toLowerCase()) ? `${text} ${unit}` : text;
}
