// What a component shows and where (DEC-089, DEC-098, DEC-103, DEC-175):
// what one level of it shows, whatever release saved it, the frame drawn
// round it and the stage its author sized; `contents.ts` says how large each
// thing is by itself. Plain data and arithmetic with no page, so an editor, a
// build script or a server lays a component out as `mountComponent` draws it.

import {parseModuleProject, type ModuleProject} from '@webmusic/kernel/module';
import {contentsByLevel, type ComponentContent} from './contents';
import {readComponentProject} from './saved-form';

export {CONTROL_KINDS, controlCaption, controlKindOf, controlSize, type ComponentContent} from './contents';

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

/**
 * What one level of a component shows (DEC-089): its controls, its
 * official components and the nested components set to show what they hold,
 * each where the presentation puts it — or, when nothing of that level is
 * placed, where it sits on the canvas. `shell` names a nested component; by
 * default the level is the component itself, everything not inside a nested
 * one. Studio's boxes and `mountComponent` show the same things.
 */
export function componentContents(input: unknown, shell?: string): readonly ComponentContent[] {
  return contentsByLevel(readComponentProject(input)).get(shell) ?? [];
}
