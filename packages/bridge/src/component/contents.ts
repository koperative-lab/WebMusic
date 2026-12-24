// What one level of a component shows and how large each thing is by itself
// (DEC-089, DEC-103, DEC-175): the control a module shows, its natural size,
// and what a level's presentation or canvas places. It takes a project that is
// parsed, of whatever release: `layout.ts` asks it for one that has been read,
// and the reader itself, which cannot ask `layout.ts`, for the room a box had.

import {Button, Choice, Curve, Drawing, Matrix, MessageBox, NumberValue, Plot, SpanValue, TextField, Toggle, ValueList} from '@webmusic/kernel/message';
import {
  ModulationDepth, ModulationEdit, ModulationMatrix, NestedComponent, NodesModule, ParameterControl, ParameterEnvelope, ParameterPad, ParameterWavetable, PolyComponent, PresetModule,
  type ModuleProject, type ProjectModuleLayout, type ProjectModuleRecord,
} from '@webmusic/kernel/module';
import {componentManifestOf} from './manifest';

/** The kinds of control a module may show; each is a UI Kit `/controls` presenter, but `envelope`, which is the kit's `/envelope`. */
export const CONTROL_KINDS: readonly string[] = Object.freeze(['button', 'toggle', 'number', 'slider', 'dial', 'message', 'menu', 'tab', 'list', 'multislider', 'matrix', 'preset', 'nodes', 'envelope',
  'curve', 'pad', 'wavetable', 'modmatrix', 'range', 'plot', 'canvas', 'document']);

type Config = Readonly<Record<string, unknown>>;
/** The controls that can show a parameter: a number's three, and a switch, a menu, tabs and a button for the parameters that are not plain numbers. */
const PARAMETER_CONTROLS: readonly string[] = ['number', 'slider', 'dial', 'toggle', 'menu', 'tab', 'list', 'button'];
const KIND_OF_TYPE: Readonly<Record<string, string | ((config: Config) => string)>> = Object.freeze({
  [Button.type]: 'button',
  [Toggle.type]: 'toggle',
  [NumberValue.type]: (config: Config) => config.control === 'slider' || config.control === 'dial' ? config.control : 'number',
  [Choice.type]: (config: Config) => config.control === 'tab' || config.control === 'list' ? config.control : 'menu',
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
  // A text a person enters or opens, and a file they may save (DEC-186).
  [TextField.type]: 'document',
});

/** Which control shows a module record, from its type and options; undefined for a module that shows none. */
export function controlKindOf(record: {readonly plugin: {readonly id: string}; readonly config: Config}): string | undefined {
  // An identifier is a file's own word: one that every object answers to names no type.
  const kind = Object.prototype.hasOwnProperty.call(KIND_OF_TYPE, record.plugin.id) ? KIND_OF_TYPE[record.plugin.id] : undefined;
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
    // A list (DEC-114) is as wide as its longest item and shows up to eight rows; more scroll inside it.
    case 'list':
      // A parameter borrows its enum choices at runtime. Reserve the four
      // rows the parameter control uses when there is no authored list.
      if (!items.length && config.control === 'list' && typeof config.parameter === 'string') return {width: 128, height: 4 * CELL};
      return {width: within(wide(Math.max(0, ...items.map((item) => item.length))), 96, 320), height: within(items.length, 1, 8) * CELL};
    case 'multislider': return {width: 128, height: 96};
    case 'plot': return {width: 192, height: 96};
    case 'document': return {width: 256, height: 128};
    // A drawing is the size its author gave it.
    case 'canvas': return {width: Math.max(16, Math.min(4096, finite(config.width, 192))), height: Math.max(16, Math.min(4096, finite(config.height, 96)))};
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

/** `value` when it is a finite number, else `fallback`. */
const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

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

/** One thing a level of a component shows, where its presentation puts it. */
export interface ComponentContent {
  readonly record: ProjectModuleRecord;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  /** A module that shows a control, an official component, or a nested component set to show what it holds. */
  readonly kind: 'control' | 'component' | 'nested';
}

const isShell = (record: ProjectModuleRecord | undefined) => record?.plugin.id === NestedComponent.type || record?.plugin.id === PolyComponent.type;

/** What a module shows in a presentation, if anything. */
function contentKind(record: ProjectModuleRecord): ComponentContent['kind'] | undefined {
  if (componentManifestOf(record.plugin.id)) return 'component';
  if (controlKindOf(record)) return 'control';
  return isShell(record) && record.config.embed === true ? 'nested' : undefined;
}

/** The nested component a context of `project` belongs to: the nearest that owns it or one of its parents; undefined for the component's own level. */
export function levelOf(project: ModuleProject): (contextId: string) => string | undefined {
  const shells = new Set(project.modules.filter(isShell).map(record => record.id)), contexts = new Map(project.contexts.map(context => [context.id, context]));
  return contextId => {
    for (let context = contexts.get(contextId); context; context = context.parentId ? contexts.get(context.parentId) : undefined) {
      if (context.ownerModuleId && shells.has(context.ownerModuleId)) return context.ownerModuleId;
    }
    return undefined;
  };
}

/**
 * What each level of `project` shows, as `componentContents` gives it for
 * one: by the nested component that holds it, the component's own under
 * `undefined`.
 */
export function contentsByLevel(project: ModuleProject): ReadonlyMap<string | undefined, readonly ComponentContent[]> {
  type Levels = Map<string | undefined, ComponentContent[]>;
  const level = levelOf(project), byId = new Map(project.modules.map(record => [record.id, record]));
  const sitting: Levels = new Map(), placed: Levels = new Map();
  const show = (levels: Levels, record: ProjectModuleRecord, {x = 0, y = 0, width, height}: Partial<ProjectModuleLayout> = {}) => {
    // Copies of a poly's voices repeat the first voice; none of them is shown.
    const kind = record.id.includes('~v') ? undefined : contentKind(record), shell = level(record.contextId);
    if (!kind) return;
    const contents = levels.get(shell) ?? [];
    levels.set(shell, contents);
    contents.push({record, x, y, kind, ...(width !== undefined ? {width} : {}), ...(height !== undefined ? {height} : {})});
  };
  const canvas = new Map(project.layout.modules.map(item => [item.moduleId, item]));
  for (const record of project.modules) show(sitting, record, canvas.get(record.id));
  for (const item of project.layout.presentation ?? []) show(placed, byId.get(item.moduleId)!, item);
  // A level of which something is placed in the presentation shows that alone.
  return new Map([...sitting, ...placed]);
}
