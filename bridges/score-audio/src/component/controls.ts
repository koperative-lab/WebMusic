// The UI Kit control of a module that shows one (DEC-078, DEC-097), bound to
// the control the module offers through Kernel's `moduleControlOf`. A rebuild
// of the graph creates a new module instance; `refresh` moves the binding to
// it without remounting the control, so a value being dragged is never
// replaced.
//
// A control fills its host (DEC-080): the host is a box of the size the
// author gave it, or of the control's natural size from `controlSize`.

import {Button, Choice, Curve, Drawing, Matrix, MessageBox, NumberValue, Plot, SpanValue, Toggle, ValueList} from '@webmusic/kernel/message';
import {
  ModulationDepth, ModulationEdit, ModulationMatrix, NodesModule, PAD_RESPONSES, ParameterControl, ParameterEnvelope, ParameterPad, ParameterWavetable, PresetModule, bang, floatAtom, floatMessage, intAtom, intMessage,
  message, parseMessage,
  type Message, type ModuleControl, type PadResponse,
} from '@webmusic/kernel/module';
import {
  mountButton, mountCanvas, mountCurve, mountDial, mountMatrix, mountMenu, mountMessage, mountModulationMatrix, mountMultislider, mountNodes, mountPlot, mountNumber, mountPad, mountPresetGrid, mountRangeSlider, mountSlider,
  mountTabs, mountToggle, mountWavetable,
  type ButtonHandle, type ControlHandle, type PadAxisState,
} from '@webmusic/ui/controls';
import {mountEnvelope} from '@webmusic/ui/envelope';
import type {ControlSkin} from '@webmusic/ui';

type Snapshot = Record<string, unknown>;

export interface ModuleControlView {
  /** Bind to the module's current control (or none, while it is unresolved). */
  refresh(next: ModuleControl | undefined): void;
  /**
   * Draw the control with `skin`, or with its own drawing again when there
   * is none (DEC-101). The control is mounted anew in its host and keeps its
   * binding; a kind no skin draws ignores it.
   */
  setSkin(skin: ControlSkin | undefined): void;
  destroy(): void;
}

const number = (value: unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const bound = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const numberMessage = (value: number, float: boolean): Message => float ? floatMessage(value) : intMessage(Math.round(value));
/**
 * What a control of a parameter adds to a number's state (DEC-100): its step, a scale that turns evenly by ratio,
 * and how far its modulation can carry it (DEC-104).
 */
const parameterState = (state: Snapshot) => {
  const reach = state.modulation as {min?: unknown; max?: unknown; depth?: unknown; editing?: unknown} | undefined;
  // While the control is setting a modulation's depth it says so, with the depth, whether or not there is a reach yet.
  const editing = reach?.editing === true && typeof reach.depth === 'number';
  return {
    ...(typeof state.step === 'number' && state.step > 0 ? {step: state.step} : {}),
    ...(state.scale === 'logarithmic' ? {scale: 'logarithmic' as const} : {}),
    // Where a slider's fill starts (DEC-109): a number's own origin.
    ...(typeof state.origin === 'number' ? {origin: state.origin} : {}),
    ...(reach && typeof reach.min === 'number' && typeof reach.max === 'number' && (reach.max > reach.min || editing)
      ? {modulation: {min: reach.min, max: reach.max, ...(editing ? {depth: reach.depth as number, editing: true} : {})}} : {}),
  };
};

/** The kinds of control a module may show; each is a UI Kit `/controls` presenter, but `envelope`, which is the kit's `/envelope`. */
export const CONTROL_KINDS: readonly string[] = Object.freeze(['button', 'toggle', 'number', 'slider', 'dial', 'message', 'menu', 'tab', 'multislider', 'matrix', 'preset', 'nodes', 'envelope',
  'curve', 'pad', 'wavetable', 'modmatrix', 'range', 'plot', 'canvas']);

/** How many places along a pad its filter response is drawn at. */
const RESPONSE_STEPS = 64;
/** The gain the top and the bottom of a pad stand for when it draws a response, in decibels. */
const RESPONSE_TOP = 24, RESPONSE_BOTTOM = -36;

/**
 * The line a pad draws for a filter response (DEC-105): the gain of a
 * second-order filter of that kind over the pad's first direction, with its
 * corner where `x` stands and its resonance from where `y` stands — a
 * quality of 0.5 at the bottom of `y`'s range and 12.5 at the top. It is a
 * picture of such a filter for the eye, from +24 dB at the top of the pad to
 * −36 dB at the bottom, not a measurement of the module behind the pad.
 */
export function padResponseTrace(response: PadResponse, x: Pick<PadAxisState, 'value' | 'min' | 'max' | 'scale'>, y: Pick<PadAxisState, 'value' | 'min' | 'max'>): {x: number; y: number}[] {
  const ratio = x.scale === 'logarithmic' && x.min > 0 && x.max > x.min;
  const at = (place: number) => ratio ? x.min * Math.pow(x.max / x.min, place) : x.min + place * (x.max - x.min);
  const corner = Math.max(1e-9, Math.min(Math.max(x.min, x.max), Math.max(Math.min(x.min, x.max), x.value)));
  const up = y.max > y.min ? Math.min(1, Math.max(0, (y.value - y.min) / (y.max - y.min))) : 0;
  const quality = 0.5 + 12 * up * up;
  return Array.from({length: RESPONSE_STEPS + 1}, (_, index) => {
    const place = index / RESPONSE_STEPS, w = Math.max(1e-9, at(place)) / corner;
    const under = Math.hypot(1 - w * w, w / quality);
    const gain = (response === 'lowpass' ? 1 : response === 'highpass' ? w * w : response === 'bandpass' ? w / quality : Math.abs(1 - w * w)) / under;
    const decibels = 20 * Math.log10(Math.max(1e-6, gain));
    return {x: place, y: Math.min(1, Math.max(0, (decibels - RESPONSE_BOTTOM) / (RESPONSE_TOP - RESPONSE_BOTTOM)))};
  });
}

type Config = Readonly<Record<string, unknown>>;
/** The controls that can show a parameter: a number's three, and a switch, a menu, tabs and a button for the parameters that are not plain numbers. */
const PARAMETER_CONTROLS: readonly string[] = ['number', 'slider', 'dial', 'toggle', 'menu', 'tab', 'button'];
const KIND_OF_TYPE: Readonly<Record<string, string | ((config: Config) => string)>> = Object.freeze({
  [Button.type]: 'button',
  [Toggle.type]: 'toggle',
  [NumberValue.type]: (config: Config) => config.control === 'slider' || config.control === 'dial' ? config.control : 'number',
  [Choice.type]: (config: Config) => config.control === 'tab' ? 'tab' : 'menu',
  [MessageBox.type]: 'message',
  [ValueList.type]: 'multislider',
  [Matrix.type]: 'matrix',
  [PresetModule.type]: 'preset',
  [NodesModule.type]: 'nodes',
  // A control of a parameter (DEC-100) is drawn by the control its options name; a dial unless they say otherwise.
  [ParameterControl.type]: (config: Config) => typeof config.control === 'string' && PARAMETER_CONTROLS.includes(config.control) ? config.control : 'dial',
  // The four parameters of an envelope, as one curve that is dragged (DEC-104).
  [ParameterEnvelope.type]: 'envelope',
  // How far a modulation carries a parameter (DEC-104): a number, on a dial unless its options say a slider or a number.
  [ModulationDepth.type]: (config: Config) => config.control === 'slider' || config.control === 'number' ? config.control : 'dial',
  // The switch that chooses a modulation source, so that a drag on a dial it modulates sets its depth (DEC-104).
  [ModulationEdit.type]: 'toggle',
  // What is drawn (DEC-105): a curve of points, two parameters as a point on a pad, and a table position as its wave.
  [Curve.type]: 'curve',
  [ParameterPad.type]: 'pad',
  [ParameterWavetable.type]: 'wavetable',
  // The depths of several sources on several parameters as one grid (DEC-106).
  [ModulationMatrix.type]: 'modmatrix',
  // Two ends of a part of a range, as a slider with two handles (DEC-109).
  [SpanValue.type]: 'range',
  // A list of numbers drawn (DEC-144), and a picture drawn by code on a canvas it is lent (DEC-146).
  [Plot.type]: 'plot',
  [Drawing.type]: 'canvas',
});

/** Which control shows a module record, from its type and options; undefined for a module that shows none. */
export function controlKindOf(record: {readonly plugin: {readonly id: string}; readonly config: Config}): string | undefined {
  const kind = KIND_OF_TYPE[record.plugin.id];
  return typeof kind === 'function' ? kind(record.config) : kind;
}

/** One cell of a control's natural size, in CSS pixels. */
const CELL = 32;

/**
 * The natural size of a control of `kind`, in CSS pixels: the size of its
 * box until the author resizes it. The module's options decide how many
 * cells a matrix, a preset grid or tabs have, and how wide a message is. A
 * control drawn with a skin (DEC-101) has the skin's design size.
 */
export function controlSize(kind: string, config: Config = {}, skin?: {readonly width: number; readonly height: number}): {width: number; height: number} {
  // A dial with a name under it (DEC-103) is taller by the line the name takes, with or without a skin.
  const named = kind === 'dial' && controlCaption(config) !== undefined ? CAPTION_LINE : 0;
  if (skin && Number.isFinite(skin.width) && Number.isFinite(skin.height) && skin.width > 0 && skin.height > 0) return {width: skin.width, height: skin.height + named};
  const count = (value: unknown, fallback: number, most: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 ? Math.min(most, value) : fallback;
  const items = Array.isArray(config.items) ? config.items.map(String) : [];
  // The controls draw text in a small monospace face: about 7.5 px a character.
  const wide = (characters: number) => Math.ceil(characters * 7.5) + 18;
  const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));
  switch (kind) {
    case 'number': return {width: 96, height: CELL};
    case 'slider': case 'menu': case 'range': return {width: 128, height: CELL};
    case 'dial': return {width: 48, height: 64 + named};
    case 'message': return {width: within(wide(typeof config.text === 'string' ? config.text.length : 0), 48, 320), height: CELL};
    case 'tab': return {width: within(items.reduce((sum, item) => sum + wide(item.length), 0), 64, 480), height: CELL};
    case 'multislider': return {width: 128, height: 96};
    case 'plot': return {width: 192, height: 96};
    // A drawing is the size its author gave it.
    case 'canvas': return {width: Math.max(16, Math.min(4096, number(config.width, 192))), height: Math.max(16, Math.min(4096, number(config.height, 96)))};
    case 'matrix': return {width: count(config.columns, 4, 32) * CELL, height: count(config.rows, 4, 32) * CELL};
    case 'preset': { const slots = count(config.count, 16, 64); return {width: Math.min(8, slots) * CELL, height: Math.ceil(slots / 8) * CELL}; }
    case 'nodes': return {width: 160, height: 160};
    case 'envelope': return {width: 192, height: 128};
    case 'curve': return {width: 192, height: 96};
    case 'pad': return {width: 160, height: 96};
    case 'wavetable': return {width: 128, height: 64};
    // A cell for each source on each parameter, a line of names over them and a column of names before them.
    case 'modmatrix': {
      const many = (value: unknown, most: number) => Math.min(most, Math.max(1, Array.isArray(value) ? value.length : 1));
      return {width: MATRIX_NAMES + many(config.targets, 16) * 48, height: 16 + many(config.sources, 8) * CELL};
    }
    default: return {width: CELL, height: CELL};
  }
}

/** The room the names of a modulation matrix's rows take before them, in pixels. */
const MATRIX_NAMES = 56;

/** The room a dial's caption takes under it, in pixels. */
const CAPTION_LINE = 14;

/**
 * The name a dial shows under itself (DEC-103): its box's `config.caption`,
 * a trimmed text of at most 64 characters. Undefined for a box that names
 * none, which shows none.
 */
export function controlCaption(config: Config): string | undefined {
  const text = typeof config.caption === 'string' ? config.caption.trim() : '';
  return text && text.length <= 64 ? text : undefined;
}

/** Mount the control of `kind` into `host`; the control fills the host. `caption` is the name a dial shows under itself. */
export function mountModuleControl(host: HTMLElement, kind: string, options: {cardHost?: HTMLElement; label: string; caption?: string; skin?: ControlSkin; onError?: (error: unknown) => void}): ModuleControlView {
  let iface: ModuleControl | undefined;
  let release: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const snapshot = (): Snapshot => {
    const value = iface?.snapshot();
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Snapshot : {};
  };
  /** A user action into the module; with its gesture, it carries the gesture's time (DEC-143). */
  const send = (value: Message, gesture?: {readonly timeStamp: number}) => iface?.interact(value, gesture);
  const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  // A module may say it is disabled itself: a control of a parameter that is not there.
  const disabled = () => !iface || snapshot().disabled === true;
  // One stylesheet for every control in the component's root, not a copy beside each (DEC-094).
  const base = {label: options.label, fill: true, stylesheet: 'shared' as const, onError: options.onError ?? ((error: unknown) => console.error(error))};
  let flashes = 0;
  let skin = options.skin;

  // Mounted again when its skin changes: the bindings above stay, so the control shows the same value.
  const mount = (): ControlHandle => {
  const common = skin ? {...base, skin} : base;
  let handle: ControlHandle;
  switch (kind) {
    case 'button':
      handle = mountButton(host, {snapshot: () => ({disabled: disabled()}), press: gesture => send(bang(), gesture), subscribe}, common);
      break;
    case 'toggle':
      handle = mountToggle(host, {snapshot: () => ({on: snapshot().on === true, disabled: disabled()}), setOn: on => send(intMessage(on ? 1 : 0)), subscribe}, common);
      break;
    case 'number':
      handle = mountNumber(host, {snapshot: () => {
        const state = snapshot();
        return {value: number(state.value), min: bound(state.min), max: bound(state.max), float: state.float === true, disabled: disabled(),
          ...(typeof state.step === 'number' && state.step > 0 ? {step: state.step} : {})};
      }, setValue: value => send(numberMessage(value, snapshot().float === true)), subscribe}, common);
      break;
    case 'slider':
    case 'dial': {
      const binding = {snapshot: () => {
        const state = snapshot();
        return {value: number(state.value), min: number(state.min), max: number(state.max, 127), float: state.float === true, disabled: disabled(), ...parameterState(state)};
      }, setValue: (value: number) => send(numberMessage(value, snapshot().float === true)), subscribe,
      // A drag while a modulation source is chosen (DEC-104) writes that modulation's depth, not the value.
      setDepth: (depth: number) => send(message('depth', [floatAtom(depth)])),
      // Where the module's modulation has the value now (DEC-104): read on a frame, only while the state shows a reach.
      live: () => { const now = iface?.live?.() as {value?: unknown} | undefined; return typeof now?.value === 'number' ? now.value : undefined; }};
      // A slider stands upright in a box taller than it is wide.
      handle = kind === 'slider' ? mountSlider(host, binding, {...common, orientation: 'auto'}) : mountDial(host, binding, options.caption ? {...common, caption: options.caption} : common);
      break;
    }
    case 'message':
      handle = mountMessage(host, {snapshot: () => ({text: String(snapshot().text ?? ''), disabled: disabled()}), press: gesture => send(bang(), gesture), subscribe}, common);
      break;
    case 'menu':
    case 'tab': {
      const binding = {snapshot: () => {
        const state = snapshot();
        return {items: Array.isArray(state.items) ? state.items.map(String) : [], index: number(state.index), disabled: disabled()};
      }, select: (index: number) => send(intMessage(index)), subscribe};
      handle = kind === 'menu' ? mountMenu(host, binding, {...common, cardHost: options.cardHost}) : mountTabs(host, binding, common);
      break;
    }
    case 'plot':
      // A list of numbers drawn (DEC-144): what comes in moves it; a person does not.
      handle = mountPlot(host, {snapshot: () => {
        const state = snapshot();
        const mode = state.mode === 'bars' || state.mode === 'map' ? state.mode : 'line';
        return {values: Array.isArray(state.values) ? state.values.map(item => number(item)) : [], mode, min: number(state.min), max: number(state.max, 1), disabled: disabled()};
      }, subscribe}, common);
      break;
    case 'canvas':
      // A picture drawn by code (DEC-146): the canvas is lent to the module's surface, which draws it off the page.
      handle = mountCanvas(host, {snapshot: () => {
        const error = snapshot().error;
        return {label: options.label, ...(typeof error === 'string' ? {error} : {}), disabled: disabled()};
      }, surface: () => iface?.surface, subscribe}, common);
      break;
    case 'multislider':
      handle = mountMultislider(host, {snapshot: () => {
        const state = snapshot();
        return {values: Array.isArray(state.values) ? state.values.map(item => number(item)) : [], min: number(state.min), max: number(state.max, 1), float: state.float === true, disabled: disabled()};
      }, setValues: values => {
        const float = snapshot().float === true;
        send(message('list', values.map(value => float ? floatAtom(value) : intAtom(value))));
      }, subscribe}, common);
      break;
    case 'matrix':
      handle = mountMatrix(host, {snapshot: () => {
        const state = snapshot();
        return {columns: number(state.columns, 4), rows: number(state.rows, 4), cells: Array.isArray(state.cells) ? state.cells.map(item => number(item)) : [], disabled: disabled()};
      }, setCell: (column, row, on) => send(message('list', [intAtom(column), intAtom(row), intAtom(on ? 1 : 0)])), subscribe}, common);
      break;
    case 'preset':
      handle = mountPresetGrid(host, {snapshot: () => {
        const state = snapshot();
        return {count: number(state.count, 16), stored: Array.isArray(state.stored) ? state.stored.map(item => number(item)) : [], current: number(state.current), disabled: disabled()};
      }, recall: slot => send(intMessage(slot)), store: slot => send(parseMessage(`store ${slot}`)), clear: slot => send(parseMessage(`clear ${slot}`)), subscribe}, common);
      break;
    case 'nodes':
      handle = mountNodes(host, {snapshot: () => {
        const state = snapshot();
        const nodes = Array.isArray(state.nodes) ? state.nodes as {x: number; y: number; radius: number}[] : [];
        const cursor = (state.cursor ?? {x: 0.5, y: 0.5}) as {x: number; y: number};
        return {nodes, cursor, weights: Array.isArray(state.weights) ? state.weights.map(item => number(item)) : [], disabled: disabled()};
      }, setCursor: (x, y) => send(parseMessage(`cursor ${x.toFixed(4)} ${y.toFixed(4)}`)),
      moveNode: (index, x, y) => send(parseMessage(`node ${index} ${x.toFixed(4)} ${y.toFixed(4)}`)), subscribe}, common);
      break;
    case 'envelope': {
      // Each time is drawn where its parameter's own range and scale place it, as a dial of it would turn, and the
      // level from 0 to 1: sustain is shown as a part of its parameter's range, whatever unit that is in.
      type Stage = {min?: unknown; max?: unknown; unit?: unknown; scale?: unknown};
      const stage = (name: string): Stage => ((snapshot().stages ?? {}) as Record<string, Stage | undefined>)[name] ?? {};
      const span = (name: string) => { const {min, max, scale} = stage(name); const low = number(min), high = number(max, 1);
        return {low, high: high > low ? high : low + 1, log: scale === 'logarithmic' && low > 0 && high > low}; };
      const place = (name: string, value: number): number => {
        const {low, high, log} = span(name);
        const at = log ? Math.log(Math.max(low, value) / low) / Math.log(high / low) : (value - low) / (high - low);
        return Math.min(1, Math.max(0, at));
      };
      const valueAt = (name: string, at: number): number => {
        const {low, high, log} = span(name), part = Math.min(1, Math.max(0, at));
        return log ? low * (high / low) ** part : low + part * (high - low);
      };
      const words = (name: string, value: number): string | undefined => {
        if (name === 'sustain') return undefined;
        const unit = stage(name).unit;
        if (unit === 'milliseconds' || unit === 'ms') return `${Math.round(value)}ms`;
        if (unit !== 'seconds' && unit !== 's') return String(Number(value.toPrecision(3)));
        return value < 1 ? `${Math.round(value * 1000)}ms` : `${value.toFixed(2)}s`;
      };
      handle = mountEnvelope(host, {
        snapshot: () => {
          const state = snapshot();
          return {
            envelope: {attack: number(state.attack), decay: number(state.decay), sustain: place('sustain', number(state.sustain)), release: number(state.release)},
            ranges: {attackMax: span('attack').high, decayMax: span('decay').high, releaseMax: span('release').high},
            disabled: disabled(),
          };
        },
        setEnvelope: next => { send(message('list', [floatAtom(next.attack), floatAtom(next.decay), floatAtom(valueAt('sustain', next.sustain)), floatAtom(next.release)])); },
        place, valueAt, format: words, subscribe,
      }, {label: options.label, fill: true, stylesheet: 'shared', onError: base.onError});
      break;
    }
    case 'curve': {
      type Point = {x?: unknown; y?: unknown; bend?: unknown};
      handle = mountCurve(host, {
        snapshot: () => {
          const state = snapshot();
          const points = Array.isArray(state.points) ? (state.points as Point[]).map(point => ({x: number(point?.x), y: number(point?.y), bend: number(point?.bend)})) : [];
          return {points, most: number(state.most, 64), disabled: disabled()};
        },
        // Every edit is the whole curve, as the list a curve module takes: x y bend for each point.
        setPoints: points => send(message('list', points.flatMap(point => [floatAtom(point.x), floatAtom(point.y), floatAtom(point.bend ?? 0)]))),
        subscribe,
      }, {label: options.label, fill: true, stylesheet: 'shared', onError: base.onError});
      break;
    }
    case 'pad': {
      type Axis = {value?: unknown; min?: unknown; max?: unknown; scale?: unknown; label?: unknown; unit?: unknown};
      const axis = (name: 'x' | 'y'): PadAxisState => {
        const state = snapshot(), item = (state[name] ?? {}) as Axis;
        const reach = ((state.modulation ?? {}) as Record<string, {min?: unknown; max?: unknown} | undefined>)[name];
        return {value: number(item.value), min: number(item.min), max: number(item.max, 1), ...(item.scale === 'logarithmic' ? {scale: 'logarithmic' as const} : {}),
          label: typeof item.label === 'string' ? item.label : '', unit: typeof item.unit === 'string' ? item.unit : '',
          ...(reach && typeof reach.min === 'number' && typeof reach.max === 'number' && reach.max > reach.min ? {modulation: {min: reach.min, max: reach.max}} : {})};
      };
      handle = mountPad(host, {
        snapshot: () => {
          const x = axis('x'), y = axis('y'), response = snapshot().response;
          const drawn = (PAD_RESPONSES as readonly unknown[]).includes(response) ? padResponseTrace(response as PadResponse, x, y) : undefined;
          return {x, y, disabled: disabled(), ...(drawn ? {trace: drawn} : {})};
        },
        setValue: (x, y) => send(message('list', [floatAtom(x), floatAtom(y)])),
        subscribe,
        live: () => {
          const now = iface?.live?.() as {x?: unknown; y?: unknown} | undefined;
          if (!now || typeof now !== 'object') return undefined;
          return {...(typeof now.x === 'number' ? {x: now.x} : {}), ...(typeof now.y === 'number' ? {y: now.y} : {})};
        },
      }, {label: options.label, fill: true, stylesheet: 'shared', onError: base.onError});
      break;
    }
    case 'range':
      handle = mountRangeSlider(host, {snapshot: () => {
        const state = snapshot();
        return {low: number(state.low), high: number(state.high, 127), min: number(state.min), max: number(state.max, 127), float: state.float === true, disabled: disabled()};
      }, setSpan: (low, high) => { const float = snapshot().float === true; send(message('list', [float ? floatAtom(low) : intAtom(Math.round(low)), float ? floatAtom(high) : intAtom(Math.round(high))])); },
      subscribe}, {label: options.label, fill: true, stylesheet: 'shared', onError: base.onError});
      break;
    case 'modmatrix': {
      // A cell is drawn as its part of the most its column can be set to, and read out in its parameter's unit.
      type Axis = {label: string; disabled: boolean; span: number; unit: string};
      const axis = (value: unknown): Axis[] => (Array.isArray(value) ? value : []).map(item => {
        const entry = (item !== null && typeof item === 'object' ? item : {}) as Snapshot, span = number(entry.span, 1);
        return {label: typeof entry.label === 'string' ? entry.label : '', disabled: entry.disabled === true, span: span > 0 ? span : 1, unit: typeof entry.unit === 'string' ? entry.unit : ''};
      });
      handle = mountModulationMatrix(host, {
        snapshot: () => {
          const state = snapshot(), rows = axis(state.rows), columns = axis(state.columns);
          const given = Array.isArray(state.depths) ? state.depths as unknown[] : [];
          const depths = rows.map((_, row) => columns.map((_, column) => { const line = given[row]; return Array.isArray(line) ? number(line[column]) : 0; }));
          return {
            rows: rows.map(({label, disabled}) => ({label, disabled})), columns: columns.map(({label, disabled}) => ({label, disabled})),
            depths: depths.map(line => line.map((depth, column) => depth / columns[column]!.span)),
            texts: depths.map(line => line.map((depth, column) => `${Number(depth.toPrecision(3))}${columns[column]!.unit ? ` ${columns[column]!.unit}` : ''}`)),
            disabled: disabled(),
          };
        },
        setDepth: (column, row, part) => send(message('list', [intAtom(column), intAtom(row), floatAtom(part * (axis(snapshot().columns)[column]?.span ?? 1))])),
        subscribe,
      }, {label: options.label, fill: true, stylesheet: 'shared', onError: base.onError});
      break;
    }
    case 'wavetable': {
      // The frames are the same arrays until the table shown is another one, so the presenter draws them once.
      let table = -1, frames: number[][] = [];
      const shown = (state: Snapshot): number[][] => {
        const which = number(state.table, 0);
        if (which !== table || !frames.length) {
          table = which;
          frames = Array.isArray(state.frames) ? (state.frames as unknown[]).map(frame => Array.isArray(frame) ? frame.map(sample => number(sample)) : []).filter(frame => frame.length > 1) : [];
        }
        return frames;
      };
      handle = mountWavetable(host, {
        snapshot: () => {
          const state = snapshot(), reach = state.modulation as {min?: unknown; max?: unknown} | undefined;
          return {frames: shown(state), value: number(state.value), min: number(state.min), max: number(state.max, 1), disabled: disabled(),
            ...(reach && typeof reach.min === 'number' && typeof reach.max === 'number' && reach.max > reach.min ? {modulation: {min: reach.min, max: reach.max}} : {})};
        },
        setValue: value => send(floatMessage(value)),
        subscribe,
        live: () => { const now = iface?.live?.() as {value?: unknown} | undefined; return typeof now?.value === 'number' ? now.value : undefined; },
      }, {label: options.label, fill: true, stylesheet: 'shared', onError: base.onError});
      break;
    }
    default:
      throw new Error(`No control for ${kind}.`);
  }
  return handle;
  };
  let handle = mount();

  const changed = () => {
    // A button flashes whenever its module counts another bang.
    const count = number(snapshot().flashes, flashes);
    if (count > flashes && 'flash' in handle) (handle as ButtonHandle).flash();
    flashes = count;
    for (const listener of [...listeners]) listener();
  };

  return {
    refresh(next) {
      if (next === iface) return;
      release?.();
      iface = next;
      flashes = number(snapshot().flashes, 0);
      release = next?.subscribe(changed);
      for (const listener of [...listeners]) listener();
    },
    setSkin(next) {
      if (next === skin) return;
      skin = next;
      // The presenter's own subscription goes with it; the next one subscribes again.
      handle.destroy();
      handle = mount();
    },
    destroy() { release?.(); listeners.clear(); handle.destroy(); },
  };
}
