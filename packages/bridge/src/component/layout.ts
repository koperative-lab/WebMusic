// What a component shows and where (DEC-089, DEC-098, DEC-103, DEC-175):
// the control a module shows and its natural size, what one level of a
// component shows, the frame drawn round it and the stage its author sized.
// Plain data and arithmetic with no page, so an editor, a build script or a
// server lays a component out as `mountComponent` draws it.

import {Button, Choice, Curve, Drawing, Matrix, MessageBox, NumberValue, Plot, SpanValue, TextField, Toggle, ValueList} from '@webmusic/kernel/message';
import {
  ModulationDepth, ModulationEdit, ModulationMatrix, NestedComponent, NodesModule, ParameterControl, ParameterEnvelope, ParameterPad, ParameterWavetable, PolyComponent, PresetModule,
  parseModuleProject,
  type ModuleProject, type ProjectModuleRecord,
} from '@webmusic/kernel/module';
import {componentManifestOf} from './manifest';
import {readComponentProject} from './saved-form';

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

/**
 * The frame `mountComponent` draws around a presentation (DEC-094, DEC-098),
 * in CSS pixels: the rule around the contents, the height past which its
 * stage scrolls, and the control height its contents are drawn with. The
 * frame holds nothing but the contents — no transport and no room round them
 * — so two boxes placed edge to edge stay edge to edge, and a box at the edge
 * of the presentation meets the rule. Boxes are placed in pixels, so the
 * frame sets `--wm-control-size` in pixels too: a strip is as high in a page
 * with another root font size as it was where its author placed a box under
 * it. A theme may set another size; a component that inherits its style
 * takes the page's. An editor that shows the component as it will be exported
 * reads them here, or asks {@link componentFrame}.
 */
export const COMPONENT_FRAME = Object.freeze({rule: 1, maxStageHeight: 640, controlSize: 32});
const {rule: RULE, maxStageHeight: MAX_STAGE} = COMPONENT_FRAME;

/** A rectangle in a presentation's coordinates. */
export interface ComponentFrameRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
/** Where `componentFrame` puts a component's frame and stage, and how high its contents are. */
export interface ComponentFrameLayout {
  /** The whole frame: the stage and the rule round it. */
  readonly frame: ComponentFrameRect;
  /** The stage as it is shown: at most `COMPONENT_FRAME.maxStageHeight` high. */
  readonly stage: ComponentFrameRect;
  /** How high the stage's contents are; more than `stage.height` when it scrolls. */
  readonly contentHeight: number;
}

/**
 * Where `mountComponent` draws its frame around boxes placed at these
 * rectangles (DEC-098), in the same coordinates: the stage is the boxes'
 * bounds, from the box furthest up and left to the one furthest down and
 * right, and the rule runs round it. Give each box the size it is drawn at —
 * the size its presentation gives it, or its rendered one. With no boxes the
 * stage is empty at the origin. In a host narrower than the frame, the frame
 * is as wide as the host instead.
 *
 * `declared` is the stage the presentation's author sized
 * ({@link componentStage}, DEC-103): the stage is then that size with its
 * corner at the presentation's origin, it does not scroll, and what a box
 * or a decoration has outside it is not shown.
 */
export function componentFrame(boxes: readonly ComponentFrameRect[], declared?: Readonly<{width: number; height: number}>): ComponentFrameLayout {
  // A stage its author sized (DEC-103) is that size at the presentation's origin, wherever the boxes are and however high.
  if (declared) {
    const stage = Object.freeze({x: 0, y: 0, width: declared.width, height: declared.height});
    return Object.freeze({contentHeight: declared.height, stage,
      frame: Object.freeze({x: -RULE, y: -RULE, width: declared.width + 2 * RULE, height: declared.height + 2 * RULE})});
  }
  const left = boxes.length ? Math.min(...boxes.map(box => box.x)) : 0, top = boxes.length ? Math.min(...boxes.map(box => box.y)) : 0;
  const width = Math.max(0, ...boxes.map(box => box.x + box.width - left)), contentHeight = Math.max(0, ...boxes.map(box => box.y + box.height - top));
  const height = Math.min(contentHeight, MAX_STAGE);
  return Object.freeze({contentHeight, stage: Object.freeze({x: left, y: top, width, height}),
    frame: Object.freeze({x: left - RULE, y: top - RULE, width: width + 2 * RULE, height: height + 2 * RULE})});
}

/**
 * The stage a presentation's author sized (DEC-103): the project's
 * `layout.stage`, a width and a height from 1 to 16384 pixels. Undefined
 * when it declares none, or one that is malformed; the stage is then as
 * large as what it holds.
 */
export function componentStage(project: {readonly layout: {readonly stage?: unknown}}): Readonly<{width: number; height: number}> | undefined {
  const stage = project.layout.stage as {width?: unknown; height?: unknown} | undefined;
  const side = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 16384;
  return stage && typeof stage === 'object' && side(stage.width) && side(stage.height) ? Object.freeze({width: stage.width, height: stage.height}) : undefined;
}

/** `project` with its stage sized, or as large as what it holds again for undefined. */
export function withComponentStage(project: ModuleProject, stage: Readonly<{width: number; height: number}> | undefined): ModuleProject {
  const {stage: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: stage ? {...layout, stage: {width: stage.width, height: stage.height}} : layout});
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

/**
 * What one level of a component shows (DEC-089): its controls, its
 * official components and the nested components set to show what they hold,
 * each where the presentation puts it — or, when nothing of that level is
 * placed, where it sits on the canvas. `shell` names a nested component; by
 * default the level is the component itself, everything not inside a nested
 * one. Studio's boxes and `mountComponent` show the same things.
 */
export function componentContents(input: unknown, shell?: string): readonly ComponentContent[] {
  const project = readComponentProject(input);
  const byId = new Map(project.modules.map(record => [record.id, record]));
  const contexts = new Map(project.contexts.map(context => [context.id, context]));
  // A context belongs to the nearest nested component that owns it or one of its parents.
  const owner = (contextId: string): string | undefined => {
    for (let context = contexts.get(contextId); context; context = context.parentId ? contexts.get(context.parentId) : undefined) {
      if (context.ownerModuleId && isShell(byId.get(context.ownerModuleId))) return context.ownerModuleId;
    }
    return undefined;
  };
  // Copies of a poly's voices repeat the first voice; show none of them.
  const members = project.modules.filter(record => owner(record.contextId) === shell && !record.id.includes('~v'));
  const shown = new Map(members.flatMap(record => { const kind = contentKind(record); return kind ? [[record.id, kind] as const] : []; }));
  const placed = (project.layout.presentation ?? []).filter(item => shown.has(item.moduleId));
  if (placed.length) {
    return placed.map(item => ({record: byId.get(item.moduleId)!, x: item.x, y: item.y, kind: shown.get(item.moduleId)!,
      ...(item.width !== undefined ? {width: item.width} : {}), ...(item.height !== undefined ? {height: item.height} : {})}));
  }
  const positions = new Map(project.layout.modules.map(item => [item.moduleId, item]));
  return members.filter(record => shown.has(record.id)).map(record => {
    const at = positions.get(record.id);
    return {record, x: at?.x ?? 0, y: at?.y ?? 0, kind: shown.get(record.id)!,
      ...(at?.width !== undefined ? {width: at.width} : {}), ...(at?.height !== undefined ? {height: at.height} : {})};
  });
}
