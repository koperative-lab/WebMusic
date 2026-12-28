import {bendAt} from './internal/bend';
import {installStyle, shareStyle, zeroSpecificity} from './internal/style';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {addClassNames, finite, setParts} from './internal/dom';
import {endsEarlier, followDrag, followLift, type Following, selectNothing} from './internal/drag';
import {controlHeight, focusRing} from './internal/control';
import {followPresses, holdTogether, type Gesture} from './internal/press';
import {neutralColor} from './internal/palette';
import {onPixelRatioChange} from './internal/canvas-ink';
import {focusedIn, letTabLeave} from './internal/tab';
import {ICON_PATHS, iconMarkup, strokeIcon, visuallyHiddenDeclarations} from './internal/icons';
import {createFader, faderStyle} from './fader';
import {attachSkin} from './internal/skin';
import type {ControlSkin, SkinView} from './skin';
import {createKnob, knobStyle} from './knob';

export {mountTooltips, tooltipContent, tooltipStyle, type TooltipContent, type TooltipHandle, type TooltipOptions} from './tooltip';

// ============================================================================
// Single-value controls (DEC-075): button, toggle, number, slider, dial,
// message, menu, tabs, multislider and matrix. Each draws one caller-owned
// value through a structural binding and issues commands; none imports a
// domain or Kernel type. All follow Visual design: square, monochrome, one
// control height, pressed states inverted, a visible focus ring, no prose.
// ============================================================================

/** Options every control accepts. */
export interface ControlOptions {
  /** Accessible name. Each control has a default. */
  label?: string;
  /** Compatibility classes added to the root beside its canonical `wui-*` class. */
  className?: string;
  /** CSS part tokens added to the root beside its canonical part name. */
  part?: string;
  /**
   * Install the controls stylesheet into the host. Defaults to true. With
   * `'shared'` (DEC-094) the stylesheet is installed once in the document's
   * head or the shadow root the host is in and serves every control mounted
   * there, which is what a page of many controls wants; it stays after the
   * controls are destroyed. A host outside any document gets its own copy,
   * and one moved to another root afterwards must be mounted again.
   */
  stylesheet?: boolean | 'shared';
  /**
   * Fill the host instead of keeping the control's natural size: the control
   * takes the host's whole width and height and has no size of its own, so
   * the host must have one, as a resizable box does.
   */
  fill?: boolean;
  /**
   * Draw the control with this skin in place of its own drawing (DEC-101).
   * Taken by the controls whose style contract names a skin kind: the slider
   * and the dial paint a level, the toggle whether it is on, the button and
   * the message a press, and the message its text with it. The control keeps
   * its role, name, value, gestures and focus ring. The other controls ignore
   * it.
   */
  skin?: ControlSkin;
  /** Receives binding, command and subscription failures. */
  onError?: (error: unknown) => void;
}

/**
 * What `mountToggle`, `mountNumber`, `mountSlider`, `mountDial`, `mountText`,
 * `mountMenu`, `mountTabs`, `mountList`, `mountMultislider`, `mountPlot`,
 * `mountCanvas`, `mountDocumentField`, `mountMatrix`, `mountPresetGrid`, `mountNodes`, `mountCurve`,
 * `mountPad`, `mountWavetable`, `mountRangeSlider`, `mountModulationMatrix`
 * and `mountMappingOverlay` return: `element`, `update()` and `destroy()`.
 */
export interface ControlHandle {
  readonly element: HTMLElement;
  /** Repaint from the binding's snapshot. */
  update(): void;
  destroy(): void;
}

interface Subscribable { subscribe?(notify: () => void): () => void }

const INK = `var(--wm-foreground, ${neutralColor('foreground')})`;
const ON_INK = 'var(--wm-accent-foreground, light-dark(#fff, #111))';
const LINE = `var(--wm-control-border, var(--wm-border, ${neutralColor('border')}))`;
const SURFACE = 'var(--wm-surface, light-dark(#fff, #111))';
const RAISED = 'var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c))';
const MUTED = 'var(--wm-foreground-muted, light-dark(#777, #aaa))';
const MONO = 'var(--wm-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)';
const SIZE = controlHeight('control');
const FOCUS = focusRing();
// The roles DEC-101 adds, each ending in what the controls drew before it.
const HAIR = 'var(--wm-line-width, 1px)';
const FACE = `var(--wm-control-background, ${SURFACE})`;
const RAISE = 'var(--wm-shadow-raised, none)';
const SINK = 'var(--wm-shadow-sunken, none)';
const TEXT = `var(--wm-font-weight, 500) var(--wm-font-size, .75rem)/1 ${MONO}`;
const CAPTION_SIZE = 'var(--wm-caption-size, .6875rem)';
const EASE = 'var(--wm-motion-duration, 0s) var(--wm-motion-easing, ease)';
const hidden = Object.entries(visuallyHiddenDeclarations).map(([property, value]) => `${property}: ${value};`).join(' ');

/** The stylesheet of the controls entry's objects, at zero specificity; a mount installs it unless its `stylesheet` option is false. */
export const controlsStyle = /* @__PURE__ */ zeroSpecificity(String.raw`${faderStyle}${knobStyle}
:where(.wui-control) { box-sizing: border-box; display: inline-flex; align-items: stretch; vertical-align: top; color: ${INK}; font: ${TEXT}; }
:where(.wui-control *, .wui-control *::before, .wui-control *::after) { box-sizing: border-box; }
:where(.wui-control [hidden]) { display: none !important; }
:where(.wui-control__hidden) { ${hidden} }
:where(.wui-control__cell) {
  display: inline-flex; align-items: center; justify-content: center; min-width: ${SIZE}; height: ${SIZE}; margin: 0; padding: 0 .5rem;
  border: ${HAIR} solid ${LINE}; border-radius: var(--wm-control-radius, 0); background: ${FACE}; box-shadow: ${RAISE}; color: ${INK}; font: inherit; cursor: pointer;
  transition: background-color ${EASE}, color ${EASE}, border-color ${EASE}, box-shadow ${EASE};
}
:where(.wui-control__cell:hover:not(:disabled)) { background: ${RAISED}; }
:where(.wui-control__cell[aria-pressed="true"], .wui-control__cell[aria-checked="true"], .wui-control__cell[aria-selected="true"], .wui-control__cell[data-flash="true"]) {
  background: ${INK}; color: ${ON_INK}; border-color: ${INK}; box-shadow: ${SINK};
}
:where(.wui-control__cell:disabled, .wui-control[data-disabled="true"]) { opacity: .3; cursor: default; }
:where(.wui-control :focus-visible) { outline: ${FOCUS}; outline-offset: -2px; }
/* An inverted cell is outlined in the colour written on it, with its ink on both sides of the line. */
:where(.wui-control__cell[aria-pressed="true"]:focus-visible, .wui-control__target[aria-pressed="true"]:focus-visible, .wui-control__cell[aria-checked="true"]:focus-visible, .wui-control__cell[aria-selected="true"]:focus-visible, .wui-control__cell[data-flash="true"]:focus-visible) {
  outline: ${focusRing('currentColor')}; outline-offset: -4px;
}
:where(.wui-control__cell > svg, .wui-control__cell > span > svg) { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: square; stroke-linejoin: miter; }
:where(.wui-control--button .wui-control__cell, .wui-control--toggle .wui-control__cell) { width: ${SIZE}; padding: 0; }
:where(.wui-control--button .wui-control__cell[data-text="true"], .wui-control--toggle .wui-control__cell[data-text="true"]) { gap: .25rem; width: auto; padding: 0 .375rem; }
:where(.wui-control__text) { font-variant-numeric: tabular-nums; letter-spacing: .04em; white-space: nowrap; }
:where(.wui-control__field) {
  width: 100%; min-width: 4.5rem; height: ${SIZE}; margin: 0; padding: 0 .5rem; border: ${HAIR} solid ${LINE}; border-radius: var(--wm-control-radius, 0);
  background: ${FACE}; color: ${INK}; font: inherit; font-variant-numeric: tabular-nums; cursor: ns-resize;
}
:where(.wui-control__field:focus) { cursor: text; }
:where(.wui-control--number) { position: relative; width: 100%; }
/* A number box is dragged: a small triangle at its start says so (DEC-179), muted until it is taken. */
:where(.wui-control--number)::before {
  content: ''; position: absolute; left: .5rem; top: 50%; border-style: solid; border-width: 4px 0 4px 5px;
  border-color: transparent transparent transparent ${MUTED}; transform: translateY(-50%); pointer-events: none; transition: border-color ${EASE};
}
:where(.wui-control--number:hover, .wui-control--number:focus-within)::before { border-left-color: ${INK}; }
/* A finger drags it up and down; across, it scrolls the toolbar or the page the box stands in. */
:where(.wui-control--number .wui-control__field) { padding-left: 1.25rem; touch-action: pan-x; }
:where(.wui-control--text) { width: 100%; }
:where(.wui-control--text .wui-control__field) { cursor: text; font-variant-numeric: normal; }
:where(.wui-control--slider) { align-items: center; justify-content: center; width: 100%; min-width: 6rem; }
/* A slider on its side is as long as the object is wide. */
:where(.wui-control--slider:not([data-orientation="vertical"]) > .wui-fader:not([data-skin-size="true"])) { flex: 1 1 auto; }
/* An upright slider is as wide as its fader (DEC-117). */
:where(.wui-control--slider[data-orientation="vertical"]) { justify-content: center; width: auto; min-width: 0; }
:where(.wui-control--dial) { flex-direction: column; align-items: center; gap: .25rem; }
:where(.wui-control__readout) { color: ${MUTED}; font-size: ${CAPTION_SIZE}; font-variant-numeric: tabular-nums; white-space: nowrap; }
:where(.wui-control__caption) { flex: none; max-width: 100%; overflow: hidden; color: ${MUTED}; font-size: ${CAPTION_SIZE}; line-height: 1.25; letter-spacing: var(--wm-caption-spacing, .08em); text-transform: var(--wm-caption-transform, uppercase); text-align: center; text-overflow: ellipsis; white-space: nowrap; }
:where(.wui-control--message .wui-control__cell) { justify-content: flex-start; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
:where(.wui-control--menu) { width: 100%; }
:where(.wui-control--menu .wui-control__cell) { flex: 1 1 auto; justify-content: space-between; gap: .5rem; min-width: 0; }
:where(.wui-control--menu .wui-control__value) { overflow: hidden; line-height: 1.4; white-space: nowrap; text-overflow: ellipsis; }
/* The chevron is muted, as an idle icon is, and takes the ink while the menu is pointed at or open. */
:where(.wui-control--menu > .wui-control__cell > span:not(.wui-control__value)) { display: inline-flex; color: ${MUTED}; transition: color ${EASE}; }
:where(.wui-control--menu > .wui-control__cell:hover > span:not(.wui-control__value), .wui-control--menu > .wui-control__cell[aria-expanded="true"] > span:not(.wui-control__value)) { color: inherit; }
:where(.wui-control--tabs) { flex-wrap: nowrap; }
:where(.wui-control--tabs .wui-control__cell + .wui-control__cell) { border-inline-start-width: 0; }
/* A drag on it sets how far a modulation carries the value (DEC-104): the reach is drawn heavier, and the pointer says a drag. */
:where(.wui-control[data-modulation-edit="true"]) { cursor: ns-resize; }
:where(.wui-control[data-modulation-edit="true"] .wui-knob) { cursor: ns-resize; }
:where(.wui-control[data-modulation-edit="true"] .wui-knob__modulation) { stroke-width: calc(var(--wm-knob-modulation-thickness, 2) * 2); }
:where(.wui-control--slider[data-modulation-edit="true"]) { cursor: ew-resize; }
:where(.wui-control--dial[data-fill="true"] .wui-knob) { flex: 1 1 0; width: 100%; height: auto; min-height: 0; }
:where(.wui-control--multislider) {
  gap: 2px; width: 100%; min-width: 6rem; height: calc(${SIZE} * 3); padding: 3px; border: ${HAIR} solid ${LINE}; background: ${FACE}; touch-action: none; cursor: crosshair;
  /* The first value is at the left on every page: a pointer is read from there. */
  direction: ltr;
}
/* Each value is drawn as the drawn controls draw one (DEC-179): a shade up to it, and an ink line at it. */
:where(.wui-control__bar) { position: relative; flex: 1 1 0; min-width: 0; background: none; }
:where(.wui-control__bar-fill) {
  position: absolute; left: 0; right: 0; bottom: 0; border-top: 2px solid ${INK}; background: color-mix(in srgb, ${INK} 8%, transparent); pointer-events: none;
}
:where(.wui-control__plot) { display: block; width: 100%; height: 100%; min-height: var(--wm-control-height, var(--wm-control-size, 2rem)); background: ${SURFACE}; color: ${INK}; }
:where(.wui-control__plot polyline) { fill: none; stroke: currentColor; stroke-width: 1.5; }
:where(.wui-control--document) { display: flex; flex-direction: column; gap: 0; min-width: 8rem; border: ${HAIR} solid ${LINE}; background: ${FACE}; }
:where(.wui-control__document) { flex: 1 1 auto; display: block; box-sizing: border-box; width: 100%; min-height: ${SIZE}; margin: 0; padding: .5rem; border: 0; border-radius: 0; background: transparent; color: ${INK}; font: inherit; line-height: 1.4; resize: none; white-space: pre; overflow: auto; scrollbar-width: none; }
:where(.wui-control__document)::-webkit-scrollbar { display: none; }
:where(.wui-control__document)::placeholder { color: ${MUTED}; opacity: 1; }
:where(.wui-control__document:focus-visible) { outline: ${FOCUS}; outline-offset: -2px; }
:where(.wui-control__document-bar) { flex: none; display: flex; border-top: ${HAIR} solid ${LINE}; }
:where(.wui-control__document-bar[hidden]) { display: none; }
:where(.wui-control__document-bar .wui-control__cell) { flex: 1 1 0; min-width: 0; padding: 0 .5rem; border-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
:where(.wui-control__document-bar .wui-control__cell + .wui-control__cell) { border-left-width: ${HAIR}; }
:where(.wui-control__document-bar .wui-control__cell[hidden]) { display: none; }
/* Safari paints a canvas over the outline of what holds it: it lies under its control. */
:where(.wui-control--canvas) { position: relative; isolation: isolate; }
:where(.wui-control--canvas:focus-visible) { outline: ${FOCUS}; outline-offset: -2px; }
/* The keyboard's point is whole at an edge too. */
:where(.wui-control--canvas > .wui-control__dot) {
  left: clamp(4.5px, var(--wui-point-x, 50%), 100% - 4.5px); top: clamp(4.5px, var(--wui-point-y, 50%), 100% - 4.5px); pointer-events: none;
}
:where(.wui-control__canvas) { position: relative; z-index: -1; display: block; width: 100%; height: 100%; min-height: var(--wm-control-height, var(--wm-control-size, 2rem)); }
:where(.wui-control__plot rect) { fill: currentColor; }
:where(.wui-control--matrix) { display: inline-grid; gap: 0; }
:where(.wui-control--matrix .wui-control__cell) { position: relative; width: ${SIZE}; padding: 0; margin: calc(${HAIR} * -1) 0 0 calc(${HAIR} * -1); container-type: size; }
/* A cell that is on holds an ink square (DEC-179); the grid stays open round it. */
:where(.wui-control--matrix .wui-control__cell[aria-pressed="true"]) { background: ${FACE}; color: ${INK}; border-color: ${LINE}; box-shadow: ${RAISE}; }
:where(.wui-control--matrix .wui-control__cell[aria-pressed="true"]:hover:not(:disabled)) { background: ${RAISED}; }
:where(.wui-control--matrix .wui-control__cell)::after {
  content: ''; position: absolute; left: 50%; top: 50%; width: 44cqmin; height: 44cqmin; transform: translate(-50%, -50%) scale(.4);
  background: currentColor; opacity: 0; pointer-events: none; transition: opacity ${EASE}, transform ${EASE};
}
:where(.wui-control--matrix .wui-control__cell[aria-pressed="true"])::after { opacity: 1; transform: translate(-50%, -50%); }
:where(.wui-control__scrim) { display: block; position: absolute; inset: 0; z-index: 20; background: var(--wm-control-scrim, var(--wm-scrim, rgb(0 0 0 / 45%))); }
:where(.wui-control__card) {
  position: absolute; display: block; z-index: 21; top: 0; left: 50%; transform: translateX(-50%); width: min(20rem, 100%); max-height: 100%; overflow: auto;
  border: ${HAIR} solid ${LINE}; background: ${SURFACE}; box-shadow: var(--wm-shadow-floating, 0 8px 24px rgb(0 0 0 / 18%)); color: ${INK}; font: ${TEXT}; scrollbar-width: none;
}
:where(.wui-control__card)::-webkit-scrollbar { display: none; }
:where(.wui-control__card-head) { display: flex; align-items: center; justify-content: space-between; height: ${SIZE}; padding-left: .5rem; border-bottom: ${HAIR} solid ${LINE}; color: ${MUTED}; letter-spacing: var(--wm-caption-spacing, .08em); text-transform: var(--wm-caption-transform, uppercase); font-size: ${CAPTION_SIZE}; }
:where(.wui-control__card-head button) { width: ${SIZE}; height: ${SIZE}; border: 0; background: transparent; color: ${MUTED}; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
:where(.wui-control__card-head button svg) { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; }
:where(.wui-control__choices) { display: grid; grid-template-columns: 1fr; }
:where(.wui-control__choices .wui-control__cell) { justify-content: flex-start; gap: .5rem; border-width: 0 0 ${HAIR}; }
:where(.wui-control--menu .wui-control__value[data-glyph]) { display: inline-flex; overflow: visible; }
:where(.wui-control--preset) { display: inline-grid; grid-template-columns: repeat(8, auto); }
:where(.wui-control--preset .wui-control__cell) { position: relative; width: ${SIZE}; padding: 0; margin: calc(${HAIR} * -1) 0 0 calc(${HAIR} * -1); color: ${MUTED}; font-size: .625rem; }
/* A stored slot's number takes the ink, with a short line under it (DEC-179); the current one is inverted. */
:where(.wui-control--preset .wui-control__cell[data-stored="true"]) { color: ${INK}; }
:where(.wui-control--preset .wui-control__cell[data-stored="true"])::after {
  content: ''; position: absolute; left: 50%; bottom: 22%; width: 8px; height: 2px; margin-left: -4px; background: currentColor; pointer-events: none;
}
:where(.wui-control--preset .wui-control__cell[aria-pressed="true"]) { color: ${ON_INK}; box-shadow: none; }
:where(.wui-control--nodes) { width: 100%; }
/* Drawn controls (DEC-177) share one plot language: a hairline frame, a dotted grid that recedes, data in ink,
   square handles that fill when they are taken, and a value tag by the handle that is hovered, focused or dragged. */
:where(.wui-control__pad) {
  position: relative; width: 100%; min-width: 8rem; aspect-ratio: 1; border: ${HAIR} solid ${LINE}; background: ${FACE};
  touch-action: none; cursor: crosshair; container-type: size; overflow: hidden;
}
:where(.wui-control__pad > svg) { position: absolute; inset: 0; display: block; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
:where(.wui-control__nodes) { position: absolute; inset: 0; pointer-events: none; }
:where(.wui-control__pad .wui-control__plot-grid line) { stroke: ${LINE}; stroke-opacity: .7; stroke-width: 1; stroke-dasharray: 1 4; vector-effect: non-scaling-stroke; }
/* A node's reach is a ring, round whatever the pad's proportions, filled as far as the cursor draws on it. */
:where(.wui-control__node) {
  position: absolute; width: calc(var(--wui-node-reach, .2) * 200cqmin); aspect-ratio: 1; transform: translate(-50%, -50%);
  border: ${HAIR} dashed ${LINE}; border-radius: 50%; background: color-mix(in srgb, ${INK} calc(var(--wui-node-weight, 0) * 10%), transparent);
  pointer-events: none;
}
:where(.wui-control__node[data-near="true"]) { border-style: solid; border-color: ${MUTED}; }
:where(.wui-control__node)::after {
  content: ''; position: absolute; left: 50%; top: 50%; width: 5px; height: 5px; margin: -2.5px 0 0 -2.5px; background: ${MUTED};
}
:where(.wui-control__node[data-near="true"])::after { background: ${INK}; }
:where(.wui-control__link) { stroke: ${INK}; stroke-width: 1; vector-effect: non-scaling-stroke; }
:where(.wui-control__cursor line) { stroke: ${LINE}; stroke-width: 1; stroke-dasharray: 2 4; vector-effect: non-scaling-stroke; }
:where(.wui-control--curve, .wui-control--pad, .wui-control--wavetable) { width: 100%; }
/* No text is marked in a plot: Chrome gives no focus to a handle that is pressed inside what a double-click marked. */
:where(.wui-control__plot) { position: relative; width: 100%; min-width: 8rem; height: calc(${SIZE} * 3); border: ${HAIR} solid ${LINE}; background: ${FACE}; touch-action: none; -webkit-user-select: none; user-select: none; }
:where(.wui-control__plot[data-drag="any"]) { cursor: crosshair; }
:where(.wui-control__plot[data-drag="up"]) { cursor: ns-resize; }
:where(.wui-control__plot[aria-disabled="true"]) { opacity: .3; cursor: default; }
:where(.wui-control__plot:focus-visible, .wui-control__pad:focus-visible) { outline: ${FOCUS}; outline-offset: -2px; }
/* What is drawn keeps clear of the frame, so a handle at an edge is whole. */
:where(.wui-control__plot-area) { position: absolute; inset: 7px; }
:where(.wui-control__plot[data-flush="true"]) { overflow-x: clip; border-inline: 0; }
:where(.wui-control__plot[data-flush="true"] > .wui-control__plot-area) { inset-inline: 0; }
:where(.wui-control__plot-area > svg) { position: absolute; inset: 0; display: block; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
/* The grid is dotted and recedes; the data is the one solid line. */
/* The grid stays behind what it holds (DEC-177): sparse dots, lighter than the frame. */
:where(.wui-control__plot-grid line, .wui-control__plot-axis) { stroke: ${LINE}; stroke-opacity: .7; stroke-width: 1; stroke-dasharray: 1 4; vector-effect: non-scaling-stroke; }
:where(.wui-control__plot-line) { fill: none; stroke: ${INK}; stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
:where(.wui-control__plot-fill) { fill: ${INK}; fill-opacity: .05; stroke: none; }
:where(.wui-control__plot-ghost) { fill: none; stroke: ${MUTED}; stroke-width: 1; vector-effect: non-scaling-stroke; }
:where(.wui-control__plot-live) { fill: none; stroke: ${MUTED}; stroke-width: 1; stroke-dasharray: 3 2; vector-effect: non-scaling-stroke; }
:where(.wui-control__plot-reach) { fill: ${INK}; fill-opacity: .06; stroke: ${MUTED}; stroke-width: 1; stroke-dasharray: 2 2; vector-effect: non-scaling-stroke; }
:where(.wui-control__plot-cursor) { stroke: ${INK}; stroke-width: 1; vector-effect: non-scaling-stroke; }
:where(.wui-control__plot-cross line) { stroke: ${LINE}; stroke-width: 1; stroke-dasharray: 2 4; vector-effect: non-scaling-stroke; }
:where(.wui-control__plot-guides line) { stroke: ${MUTED}; stroke-width: 1; stroke-dasharray: 2 3; vector-effect: non-scaling-stroke; }
/* A handle is a square: open while it rests, filled while it is hovered, focused or dragged. */
:where(.wui-control__dot) {
  position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; padding: 0; border: 1.5px solid ${INK}; border-radius: var(--wm-mark-radius, 0);
  background: ${FACE}; cursor: grab; touch-action: none; transition: background-color ${EASE}, transform ${EASE};
}
:where(.wui-control__dot:hover, .wui-control__dot:focus-visible, .wui-control__dot[data-active="true"]) { background: ${INK}; }
:where(.wui-control__dot[data-active="true"]) { cursor: grabbing; }
:where(.wui-control__dot:focus-visible) { outline: ${FOCUS}; outline-offset: 2px; }
/* A bend is the secondary handle: a small open diamond on its segment. */
:where(.wui-control__dot[data-dot="bend"]) { width: 7px; height: 7px; margin: -3.5px 0 0 -3.5px; border: ${HAIR} solid ${MUTED}; transform: rotate(45deg); cursor: ns-resize; }
:where(.wui-control__dot[data-dot="bend"]:hover, .wui-control__dot[data-dot="bend"]:focus-visible, .wui-control__dot[data-dot="bend"][data-active="true"]) { border-color: ${INK}; background: ${INK}; }
/* A pad's point and the nodes' cursor are the value itself: a larger square, always filled. */
:where(.wui-control__dot[data-dot="puck"]) { width: 11px; height: 11px; margin: -5.5px 0 0 -5.5px; background: ${INK}; pointer-events: none; }
:where(.wui-control__dot[data-dot="live"]) { border: ${HAIR} dashed ${MUTED}; background: transparent; pointer-events: none; }
/* Where something plays a curve now: a small filled square that rides the line. */
:where(.wui-control__head) { position: absolute; width: 5px; height: 5px; margin: -2.5px 0 0 -2.5px; background: ${INK}; pointer-events: none; }
/* The value of what is taken, by its handle: ink with on-ink figures, as a tooltip is. */
:where(.wui-control__tag) {
  position: absolute; z-index: 2; padding: 2px 5px; background: ${INK}; color: ${ON_INK}; font: 500 .625rem/1.2 ${MONO};
  font-variant-numeric: tabular-nums; letter-spacing: .02em; white-space: nowrap; pointer-events: none; transform: translate(-50%, calc(-100% - 9px));
}
:where(.wui-control__tag[data-place="below"]) { transform: translate(-50%, 9px); }
:where(.wui-control__tag[data-align="start"]) { transform: translate(-9px, calc(-100% - 9px)); }
:where(.wui-control__tag[data-align="start"][data-place="below"]) { transform: translate(-9px, 9px); }
:where(.wui-control__tag[data-align="end"]) { transform: translate(calc(-100% + 9px), calc(-100% - 9px)); }
:where(.wui-control__tag[data-align="end"][data-place="below"]) { transform: translate(calc(-100% + 9px), 9px); }
/* At the sides of a flush plot, which are cut, a value stays inside. */
:where(.wui-control__plot[data-flush="true"] .wui-control__tag[data-align="start"]) { transform: translate(0, calc(-100% - 9px)); }
:where(.wui-control__plot[data-flush="true"] .wui-control__tag[data-align="start"][data-place="below"]) { transform: translate(0, 9px); }
:where(.wui-control__plot[data-flush="true"] .wui-control__tag[data-align="end"]) { transform: translate(-100%, calc(-100% - 9px)); }
:where(.wui-control__plot[data-flush="true"] .wui-control__tag[data-align="end"][data-place="below"]) { transform: translate(-100%, 9px); }
:where(.wui-control--curve[data-fill="true"] .wui-control__plot, .wui-control--pad[data-fill="true"] .wui-control__plot, .wui-control--wavetable[data-fill="true"] .wui-control__plot) { min-width: 0; height: 100%; }
:where(.wui-control--range) { width: 100%; min-width: 6rem; }
:where(.wui-control__span) {
  position: relative; flex: 1 1 auto; width: auto; min-width: 0; height: ${SIZE}; margin: 0 calc(var(--wm-fader-handle, 12px) / 2);
  border: ${HAIR} solid var(--wm-fader-track-border, transparent); border-radius: var(--wm-fader-radius, var(--wm-control-radius, 0));
  background: none; touch-action: none; cursor: ew-resize;
}
/* A range draws as a slider does (DEC-179): a groove, the chosen span as an ink line along it, and a square at each end.
   The track is inset by half a handle, so a handle at either end is whole. */
:where(.wui-control__span)::before {
  content: ''; position: absolute; left: 0; right: 0; top: 50%; height: var(--wm-fader-track-thickness, 2px); transform: translateY(-50%);
  border-radius: inherit; background: var(--wm-fader-track, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333)))); pointer-events: none;
}
:where(.wui-control__span[aria-disabled="true"]) { opacity: .3; cursor: default; }
:where(.wui-control__span-fill) {
  position: absolute; top: 50%; height: var(--wm-fader-track-thickness, 2px); transform: translateY(-50%);
  background: var(--wm-fader-fill, var(--wm-accent, light-dark(#111, #eee))); pointer-events: none;
}
:where(.wui-control__span-end) {
  position: absolute; top: 50%; width: var(--wm-fader-handle, 12px); height: var(--wm-fader-thumb-thickness, var(--wm-fader-handle, 12px)); transform: translate(-50%, -50%);
  border-radius: var(--wm-fader-thumb-radius, var(--wm-mark-radius, 0)); background: var(--wm-fader-thumb, ${INK}); cursor: ew-resize; touch-action: none;
}
/* A handle is ink through and through, so its outline stands round it, as a slider's does. */
:where(.wui-control__span-end:focus-visible) { outline: ${FOCUS}; outline-offset: 2px; z-index: 1; }
:where(.wui-control--range[data-fill="true"] .wui-control__span) { height: 100%; min-height: 0; }
:where(.wui-control--modmatrix) { display: inline-grid; gap: 0; align-items: stretch; }
/* The names of the columns come first, and leave the corner over the names of the rows empty. */
:where(.wui-control--modmatrix > :first-child) { grid-column-start: 2; }
:where(.wui-control__depth-name) {
  display: block; min-width: 0; overflow: hidden; color: ${MUTED}; font-size: .625rem; line-height: 1.2; letter-spacing: var(--wm-caption-spacing, .08em);
  text-transform: var(--wm-caption-transform, uppercase); white-space: nowrap; text-overflow: ellipsis;
}
:where(.wui-control__depth-name[data-axis="column"]) { padding: 0 .125rem .375rem; text-align: center; }
:where(.wui-control__depth-name[data-axis="row"]) { align-self: center; padding: 0 .625rem 0 0; text-align: end; }
:where(.wui-control__depth-name[aria-disabled="true"]) { opacity: .3; }
/* A cell: a hairline at its middle, where no depth is, and a bar from there. */
:where(.wui-control__depth) {
  position: relative; width: calc(${SIZE} * 1.5); height: ${SIZE}; margin: calc(${HAIR} * -1) 0 0 calc(${HAIR} * -1); border: ${HAIR} solid ${LINE};
  background: linear-gradient(${LINE}, ${LINE}) center / ${HAIR} 100% no-repeat ${FACE}; overflow: hidden; touch-action: none; cursor: ew-resize;
}
:where(.wui-control__depth:hover:not([aria-disabled="true"]), .wui-control__depth[data-active="true"]) { background-color: ${RAISED}; }
:where(.wui-control__depth:focus-visible) { z-index: 1; }
:where(.wui-control__depth[aria-disabled="true"]) { opacity: .3; cursor: default; }
:where(.wui-control__depth-fill) { position: absolute; top: calc(50% - 3px); height: 6px; left: 50%; background: ${INK}; pointer-events: none; transition: width ${EASE}; }
:where(.wui-control__depth-fill[data-side="below"]) { left: auto; right: 50%; }
/* A cell at zero shows a short tick across its middle line: nothing goes there yet. */
:where(.wui-control__depth[data-zero="true"])::after {
  content: ''; position: absolute; left: calc(50% - 3px); top: 50%; width: 7px; height: ${HAIR}; background: ${LINE}; pointer-events: none;
}
:where(.wui-control--mapping) { position: absolute; inset: 0; z-index: 15; display: block; pointer-events: none; }
:where(.wui-control__target) {
  position: absolute; display: flex; align-items: flex-start; justify-content: flex-end; margin: 0; padding: .25rem;
  border: ${HAIR} dashed ${INK}; border-radius: var(--wm-control-radius, 0); color: ${INK};
  /* The surface shows between the dashes: the frame lies on the edge of what it covers, whose own line would close them. */
  background: linear-gradient(90deg, ${SURFACE} ${HAIR}, transparent ${HAIR} calc(100% - ${HAIR}), ${SURFACE} calc(100% - ${HAIR})) border-box,
    linear-gradient(${SURFACE} ${HAIR}, transparent ${HAIR} calc(100% - ${HAIR}), ${SURFACE} calc(100% - ${HAIR})) border-box;
  font: inherit; font-size: .625rem; line-height: 1; cursor: pointer; pointer-events: auto;
}
:where(.wui-control__target[data-mapped="true"]) { border-style: solid; }
:where(.wui-control__target[aria-pressed="true"]) { background: ${INK}; color: ${ON_INK}; }
/* The source's name lies over whatever the target covers: a small ink tag, as a value's is, with a hair of the surface
   round it where that is ink too. A target that learns is ink already. */
:where(.wui-control__source) { padding: 2px 4px; outline: ${HAIR} solid ${SURFACE}; background: ${INK}; color: ${ON_INK}; }
:where(.wui-control__source:empty) { display: none; }
:where(.wui-control__target[aria-pressed="true"] > .wui-control__source) { outline: 0; background: none; color: inherit; }
/* A target is framed in ink: the outline of the focus lies between the frame and the name, or it would only look like a thicker frame. */
:where(.wui-control__target:focus-visible) { outline-offset: -4px; }
/* Fill: the control takes its host's whole size; the host decides what that is. */
:where(.wui-control[data-fill="true"]) {
  display: flex; width: 100%; height: 100%; min-width: 0; min-height: 0;
  --wm-fader-length: 100%; --wm-fader-thickness: 100%; --wm-fader-width: 100%; --wm-fader-height: 100%;
}
:where(.wui-control[data-fill="true"] > .wui-control__cell) { position: relative; flex: 1 1 0; width: auto; min-width: 0; height: auto; overflow: hidden; }
:where(.wui-control--button[data-fill="true"] > * > svg, .wui-control--toggle[data-fill="true"] > * > svg) { position: absolute; inset: 15%; width: 70%; height: 70%; }
:where(.wui-control[data-fill="true"] .wui-control__field) { min-width: 0; height: auto; }
:where(.wui-control--slider[data-fill="true"]) { align-items: stretch; }
:where(.wui-control--dial[data-fill="true"]) { align-items: stretch; gap: 0; }
:where(.wui-control--dial[data-fill="true"] .wui-control__readout) { flex: none; padding: .125rem 0; overflow: hidden; text-align: center; text-overflow: ellipsis; }
:where(.wui-control--tabs[data-fill="true"] .wui-control__cell) { padding: 0 .25rem; white-space: nowrap; }
:where(.wui-control--multislider[data-fill="true"]) { height: 100%; }
:where(.wui-control--matrix[data-fill="true"], .wui-control--preset[data-fill="true"]) { display: grid; grid-auto-rows: minmax(0, 1fr); padding: ${HAIR} 0 0 ${HAIR}; }
:where(.wui-control--preset[data-fill="true"]) { grid-template-columns: repeat(var(--wui-preset-columns, 8), minmax(0, 1fr)); }
:where(.wui-control--matrix[data-fill="true"] .wui-control__cell, .wui-control--preset[data-fill="true"] .wui-control__cell) { width: auto; min-width: 0; height: auto; }
:where(.wui-control--modmatrix[data-fill="true"]) { display: grid; padding: ${HAIR} 0 0 ${HAIR}; }
:where(.wui-control--modmatrix[data-fill="true"] .wui-control__depth) { width: auto; min-width: 0; height: auto; min-height: 0; }
:where(.wui-control--nodes[data-fill="true"] .wui-control__pad) { min-width: 0; height: 100%; aspect-ratio: auto; }
:where(.wui-control__cell[data-skinned="true"]) { padding: 0; border: 0; background: none; box-shadow: none; overflow: visible; }
:where(.wui-control__cell[data-skin-size="true"]) { width: var(--wui-skin-width); height: var(--wui-skin-height); }
:where(.wui-control[data-fill="true"] > .wui-control__cell[data-skinned="true"]) { width: auto; height: auto; }
:where(.wui-control__cell[data-skinned="true"] > svg) { position: static; inset: auto; width: 100%; height: 100%; fill: initial; stroke: initial; stroke-width: initial; stroke-linecap: initial; stroke-linejoin: initial; }
/* A list (DEC-114): rows one control height tall, the current one inverted. It is a declared scrolling
   surface (DEC-099): past --wm-list-height, or past its host's height with fill, it scrolls with no bar. */
:where(.wui-control--list) { flex-direction: column; width: 100%; max-height: var(--wm-list-height, none); overflow-x: hidden; overflow-y: auto; scrollbar-width: none; }
:where(.wui-control--list)::-webkit-scrollbar { display: none; }
/* Some browsers let the keyboard reach whatever scrolls. While the list has it, its rows lie under the outline:
   a filled list's are positioned and a loading one is translucent, and both are painted over what holds them. */
:where(.wui-control--list:focus-visible) { isolation: isolate; outline: ${FOCUS}; outline-offset: -2px; }
:where(.wui-control--list:focus-visible > *) { z-index: -1; }
:where(.wui-control--list .wui-control__cell) { flex: none; justify-content: flex-start; width: 100%; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: left; }
:where(.wui-control--list .wui-control__cell + .wui-control__cell) { border-top-width: 0; }
:where(.wui-control--list[data-fill="true"]) { max-height: none; }
:where(.wui-control--list[data-fill="true"] > .wui-control__cell) { flex: none; width: 100%; height: ${SIZE}; }
/* A list row's number, label, detail and mark (DEC-118): the label takes the room and is cut short, the
   number and the detail are muted mono, and on the current row they take its ink. */
:where(.wui-control--list .wui-control__cell) { gap: .6rem; }
:where(.wui-control__label) { flex: 1 1 auto; min-width: 0; overflow: hidden; line-height: 1.4; text-overflow: ellipsis; white-space: nowrap; }
:where(.wui-control__number, .wui-control__detail) { flex: none; color: ${MUTED}; font-variant-numeric: tabular-nums; }
:where(.wui-control__cell[aria-selected="true"]) :where(.wui-control__number, .wui-control__detail) { color: inherit; }
:where(.wui-control__mark) { flex: none; display: grid; grid-template-columns: repeat(2, 1fr); grid-template-rows: repeat(2, 1fr); gap: 20%; width: .75rem; height: .75rem; }
:where(.wui-control__mark > span) { background: currentColor; animation: wui-list-loading var(--wm-status-loading-duration, 1.2s) ease-in-out infinite; }
:where(.wui-control__mark > span:nth-child(2)) { animation-delay: calc(var(--wm-status-loading-duration, 1.2s) * -.75); }
:where(.wui-control__mark > span:nth-child(3)) { animation-delay: calc(var(--wm-status-loading-duration, 1.2s) * -.25); }
:where(.wui-control__mark > span:nth-child(4)) { animation-delay: calc(var(--wm-status-loading-duration, 1.2s) * -.5); }
:where(.wui-control__mark[data-mark="error"]) { display: flex; }
:where(.wui-control__mark > svg) { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: square; }
:where(.wui-control__cell[data-mark="loading"]) { opacity: .7; }
:where(.wui-control__cell[data-mark="error"], .wui-control__cell[data-mark="error"] .wui-control__mark) { color: var(--wm-list-error, var(--wm-danger, light-dark(#b42318, #f97066))); }
/* On the current row the text keeps the inverted ink, so it stays legible; the cross alone is the danger colour. */
:where(.wui-control__cell[data-mark="error"][aria-selected="true"]) { color: ${ON_INK}; }
@keyframes wui-list-loading { 0%, 60%, 100% { opacity: .22; } 30% { opacity: .9; } }
:where([data-motion="none"], [data-motion="stepped"]) :where(.wui-control__mark > span) { animation: none; opacity: .65; }
@media (prefers-reduced-motion: reduce) { :where(.wui-control__mark > span) { animation: none; opacity: .65; } }
/* Forced colours take away every ground an author gives, and the ground is what says a cell is on or how far a bar runs.
   What is chosen takes the system's selection pair, and what is drawn with a ground the colour of the text. */
@media (forced-colors: active) {
  :where(.wui-control__cell[aria-pressed="true"], .wui-control__cell[aria-checked="true"], .wui-control__cell[aria-selected="true"], .wui-control__cell[data-flash="true"], .wui-control__target[aria-pressed="true"]) {
    forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight;
  }
  :where(.wui-control__target:not([aria-pressed="true"])) {
    background: linear-gradient(90deg, Canvas ${HAIR}, transparent ${HAIR} calc(100% - ${HAIR}), Canvas calc(100% - ${HAIR})) border-box,
      linear-gradient(Canvas ${HAIR}, transparent ${HAIR} calc(100% - ${HAIR}), Canvas calc(100% - ${HAIR})) border-box;
  }
  :where(.wui-control--matrix .wui-control__cell[aria-pressed="true"]) { background: Canvas; color: CanvasText; border-color: CanvasText; }
  :where(.wui-control--matrix .wui-control__cell[aria-pressed="true"])::after { background: Highlight; }
  :where(.wui-control--preset .wui-control__cell[data-stored="true"]:not([aria-pressed="true"]))::after { background: CanvasText; }
  :where(.wui-control--number)::before { forced-color-adjust: none; border-left-color: CanvasText; }
  :where(.wui-control__plot-line, .wui-control__plot-cursor, .wui-control__link) { stroke: CanvasText; }
  :where(.wui-control__plot-fill) { fill: CanvasText; }
  :where(.wui-control__dot:hover, .wui-control__dot:focus-visible, .wui-control__dot[data-active="true"], .wui-control__dot[data-dot="puck"], .wui-control__head) { background: CanvasText; }
  :where(.wui-control__node)::after { background: CanvasText; }
  :where(.wui-control__tag) { forced-color-adjust: none; background: CanvasText; color: Canvas; }
  :where(.wui-control__span)::before { background: GrayText; }
  :where(.wui-control__span-fill) { background: Highlight; }
  :where(.wui-control__span-end, .wui-control__depth-fill) { background: CanvasText; }
  :where(.wui-control__depth[data-zero="true"])::after { background: GrayText; }
  :where(.wui-control__cell:not([aria-selected="true"]) .wui-control__mark > span) { background: CanvasText; }
}
`);

const ICONS = {
  bang: '<path d="M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z"/>',
  cross: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
};

/**
 * The glyphs a button or a toggle can draw (DEC-116): the kit's bang and
 * cross, and the transport and action marks of its icon set.
 */
export type ControlGlyph = 'bang' | 'cross' | 'play' | 'pause' | 'stop' | 'record' | 'previous' | 'next' | 'download' | 'reset' | 'clear' | 'freeze' | 'hold' | 'keyboard' | 'microphone' | 'tap'
  // The editors' tools (DEC-132).
  | 'select' | 'razor' | 'points' | 'cut' | 'copy' | 'paste' | 'delete' | 'trim' | 'silence' | 'fade-in' | 'fade-out' | 'marker' | 'process' | 'snap' | 'lines' | 'undo' | 'redo' | 'zoom-out' | 'zoom-in' | 'fit' | 'values' | 'grid' | 'grid-edit' | 'downbeat' | 'earlier' | 'later' | 'widen' | 'narrow' | 'double' | 'half' | 'grid-clear' | 'draw' | 'velocity' | 'rows-shorter' | 'rows-taller'
  // Notation editing (DEC-135).
  | 'dot' | 'rest' | 'flat' | 'natural' | 'sharp' | 'tie' | 'page' | 'flow' | 'larger' | 'smaller'
  | 'note-whole' | 'note-half' | 'note-quarter' | 'note-eighth' | 'note-16th' | 'note-32nd' | 'note-64th';

const glyphPaths = (glyph: ControlGlyph | undefined): string | undefined =>
  glyph === undefined ? undefined
    : glyph === 'bang' || glyph === 'cross' ? ICONS[glyph]
      : (ICON_PATHS as Record<string, string>)[glyph];

/**
 * The glyph a button or a toggle draws, as an SVG of its own for a caller's
 * control (DEC-125): 16 px, stroked in `currentColor`, hidden from assistive
 * technology, as the objects draw it.
 */
export function createControlGlyph(document: Document, glyph: ControlGlyph): SVGSVGElement {
  return strokeIcon(document, glyphPaths(glyph) ?? ICONS.bang);
}

/** An icon inside `element`, as the `icon` part (DEC-101). */
const setIcon = (element: Element, paths: string, kind: string): void => {
  element.innerHTML = iconMarkup(paths);
  element.firstElementChild?.setAttribute('part', `icon ${kind}-icon`);
};

const hosts = new WeakMap<object, ControlHandle>();

/** The shared mount: style, root, subscription, host claim and teardown. */
function mountControl<B extends Subscribable>(
  name: string,
  host: HTMLElement | ShadowRoot,
  binding: B,
  options: ControlOptions,
  build: (root: HTMLElement, report: (error: unknown) => void) => {paint(): void; destroy?(): void},
): ControlHandle {
  const document = host.ownerDocument;
  const report = createErrorSink(options.onError);
  const root = document.createElement('div');
  root.className = `wui-control wui-control--${name}`;
  addClassNames(root, options.className);
  setParts(root, `${name} ${name}-root`, options.part);
  if (options.fill) root.dataset.fill = 'true';
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  // Assigned once the host is claimed; closures above read it through the holder.
  const mounted: {built?: {paint(): void; destroy?(): void}} = {};
  const update = () => {
    if (destroyed || !mounted.built) return;
    try { mounted.built.paint(); } catch (error) { report(error); }
  };
  const handle: ControlHandle = {
    element: root,
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      claim.release();
      try { unsubscribe?.(); } catch (error) { report(error); }
      try { mounted.built?.destroy?.(); } catch (error) { report(error); }
      style?.remove();
      root.remove();
    },
  };
  const claim = claimHost(hosts, host, handle);
  claim.destroyPrevious();
  const style = options.stylesheet === 'shared' && shareStyle(host, 'controls', controlsStyle) ? undefined
    : installStyle(document, 'controls', controlsStyle, options.stylesheet !== false);
  if (!claim.isCurrent()) return handle;
  mounted.built = build(root, report);
  letTabLeave(root);
  if (style) host.append(style);
  host.append(root);
  update();
  try { unsubscribe = binding.subscribe?.(update); } catch (error) { report(error); }
  return handle;
}

/** Run a command, reporting a thrown or rejected failure. */
function command(report: (error: unknown) => void, run: () => unknown): void {
  try {
    const result = run();
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') void Promise.resolve(result).catch(report);
  } catch (error) { report(error); }
}

/** Whether an input method takes this key, as Enter to choose a word. WebKit tells the last one by its key code only. */
const composing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

const cell = (document: Document, kind: string, label: string): HTMLButtonElement => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wui-control__cell';
  setParts(button, `cell ${kind}-cell`);
  button.setAttribute('aria-label', label);
  button.title = label;
  return button;
};

// --- button ---------------------------------------------------------------------

/** What a `ButtonBinding`'s `snapshot()` gives to draw: `active` and `disabled`. */
export interface ButtonState { active?: boolean; disabled?: boolean }
/** The gesture a press came from: its time on the page's clock (DEC-143). */
export interface ControlGesture { readonly timeStamp: number }
/** The binding `mountButton` takes: `snapshot()`, `press()` and `release()`, and `subscribe()` to hear it change. */
export interface ButtonBinding extends Subscribable {
  snapshot(): ButtonState;
  press(gesture?: ControlGesture): unknown;
  /**
   * With it the button is held (DEC-122), as a pad is: `press()` when a
   * pointer goes down on it or Space or Enter is pressed on it, `release()`
   * once nothing holds it any more: the pointer lifts or is lost, the key is
   * let go or the button loses focus. Disabled or destroyed, it is let go. A
   * screen reader's press holds it for a moment. It shows pressed while it is
   * held, or while the binding says it is `active`, and does not flash.
   */
  release?(): unknown;
}
/** Options of `mountButton` and `mountMessage`: those of `ControlOptions`, and `flashMs`, `glyph` and `text`. */
export interface ButtonOptions extends ControlOptions {
  /** How long a press or {@link ButtonHandle.flash} shows inverted, in ms. Defaults to 120. */
  flashMs?: number;
  /** What it draws (DEC-116). Defaults to `'bang'`, a circle. */
  glyph?: ControlGlyph;
  /**
   * A few characters after the glyph, such as `WAV` (DEC-116): the part
   * `button-text`, for the eye only, since `label` stays the accessible name.
   * The button widens to hold it. With text and no `glyph` it draws no
   * glyph (DEC-122), as the toggle does.
   */
  text?: string;
}
/** What `mountButton` and `mountMessage` return: a `ControlHandle` with `flash()`. */
export interface ButtonHandle extends ControlHandle {
  /** Show the inverted state briefly, as when the button receives a bang. */
  flash(): void;
}

/** A square bang button: pressing it issues `press()` and flashes. */
export function mountButton(host: HTMLElement | ShadowRoot, binding: ButtonBinding, options: ButtonOptions = {}): ButtonHandle {
  let button!: HTMLButtonElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let skinned: SkinView | undefined;
  // A skin shows a press as the control does: for as long as it flashes, or while the binding says it is active.
  const draw = () => {
    if (!skinned) return;
    const pressed = button.dataset.flash === 'true' || button.getAttribute('aria-pressed') === 'true';
    skinned.paint({value: pressed ? 1 : 0, on: pressed, disabled: button.disabled});
  };
  const flash = () => {
    if (!button) return;
    button.dataset.flash = 'true';
    draw();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; delete button.dataset.flash; draw(); }, options.flashMs ?? 120);
  };
  const handle = mountControl('button', host, binding, options, (root, report) => {
    button = cell(root.ownerDocument, 'button', options.label ?? 'Bang');
    skinned = options.skin ? attachSkin(button, options.skin) : undefined;
    if (!skinned) {
      const text = typeof options.text === 'string' ? options.text.trim() : '';
      // Text alone draws no glyph (DEC-122).
      if (options.glyph !== undefined || !text) setIcon(button, glyphPaths(options.glyph) ?? ICONS.bang, 'button');
      if (text) {
        const readout = root.ownerDocument.createElement('span');
        readout.className = 'wui-control__text';
        setParts(readout, 'text button-text');
        readout.setAttribute('aria-hidden', 'true');
        readout.textContent = text;
        button.append(readout);
        button.dataset.text = 'true';
      }
    }
    const holding = typeof binding.release === 'function';
    let active: boolean | undefined, held = false;
    const show = (): void => {
      // Only a button with a state says one: with `aria-pressed` a screen reader calls Undo a toggle.
      if (!holding && active === undefined) button.removeAttribute('aria-pressed');
      else button.setAttribute('aria-pressed', String(active === true || held));
      draw();
    };
    /** What holds it. */
    let hands: Following[] = [];
    // A press carries the time of the gesture that made it (DEC-143).
    const click = (event: MouseEvent): void => { flash(); command(report, () => binding.press({timeStamp: event.timeStamp})); };
    // A held button (DEC-122) sounds while it is held; a bang button presses on a click and flashes.
    if (holding) {
      const hold = holdTogether(
        ({timeStamp}) => { held = true; show(); command(report, () => binding.press({timeStamp})); },
        () => { held = false; show(); command(report, () => binding.release!()); });
      // A finger that holds it may move: the page does not scroll with it.
      button.style.touchAction = 'none';
      hands = [
        followDrag(button, press => {
          if (button.disabled) return undefined;
          press.preventDefault();
          return {end: hold(press)};
        }),
        followPresses(button, event => button.disabled ? undefined : hold(event)),
      ];
    } else button.addEventListener('click', click);
    root.append(button);
    return {
      paint: () => {
        const state = binding.snapshot();
        button.disabled = state.disabled === true;
        active = state.active;
        // A disabled button loses its key and may hear nothing of its pointer.
        if (button.disabled) for (const hand of hands) hand.letGo();
        show();
      },
      destroy: () => {
        if (timer) clearTimeout(timer);
        button.removeEventListener('click', click);
        for (const hand of hands) hand.stop();
        skinned?.destroy();
      },
    };
  });
  return Object.assign(handle, {flash});
}

// --- toggle ---------------------------------------------------------------------

/** What a `ToggleBinding`'s `snapshot()` gives to draw: `on` and `disabled`. */
export interface ToggleState { on: boolean; disabled?: boolean }
/** The binding `mountToggle` takes: `snapshot()` and `setOn()`, and `subscribe()` to hear it change. */
export interface ToggleBinding extends Subscribable { snapshot(): ToggleState; setOn(on: boolean): unknown }
/** A toggle's options: those of any control, what it draws and how it is named in each state (DEC-115). */
export interface ToggleOptions extends ControlOptions {
  /**
   * What it draws. `'cross'` (the default) draws a cross while it is on and
   * nothing while it is off; `'play'` draws a play glyph while off and a pause
   * glyph while on, for a toggle that starts and stops something. A pair
   * `{off, on}` draws one glyph in each state (DEC-116), such as
   * `{off: 'record', on: 'stop'}`; a state left out draws nothing.
   */
  glyph?: 'cross' | 'play' | {off?: ControlGlyph; on?: ControlGlyph};
  /**
   * Its accessible name in each state, such as `{off: 'Play', on: 'Pause'}`.
   * With it the name says what a press does and the toggle sets no
   * `aria-pressed`; without it the name is `label` and `aria-pressed` says
   * whether it is on.
   */
  labels?: {off: string; on: string};
  /**
   * A few characters it shows, such as `M` for a mute (DEC-117): the part
   * `toggle-text`, after the glyph, for the eye only. With text and no
   * `glyph` it draws no glyph.
   */
  text?: string;
}

/** A square on/off switch drawn with a cross when on. */
export function mountToggle(host: HTMLElement | ShadowRoot, binding: ToggleBinding, options: ToggleOptions = {}): ControlHandle {
  return mountControl('toggle', host, binding, options, (root, report) => {
    const button = cell(root.ownerDocument, 'toggle', options.label ?? options.labels?.off ?? 'Toggle');
    const skinned = options.skin ? attachSkin(button, options.skin) : undefined;
    const pair = options.glyph === 'play' ? {off: 'play' as const, on: 'pause' as const}
      : typeof options.glyph === 'object' && options.glyph ? options.glyph : undefined;
    const text = typeof options.text === 'string' ? options.text.trim() : '';
    const readout = text ? root.ownerDocument.createElement('span') : undefined;
    if (readout) {
      readout.className = 'wui-control__text';
      setParts(readout, 'text toggle-text');
      readout.setAttribute('aria-hidden', 'true');
      readout.textContent = text;
      button.dataset.text = 'true';
    }
    // Text in place of a glyph, unless a glyph is asked for as well.
    const crossed = !readout || options.glyph === 'cross';
    button.addEventListener('click', () => command(report, () => binding.setOn(!binding.snapshot().on)));
    // Enter that is held presses a button again and again: a switch goes over once.
    button.addEventListener('keydown', event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); });
    root.append(button);
    let shown: boolean | undefined;
    return {
      paint: () => {
        const state = binding.snapshot();
        button.disabled = state.disabled === true;
        if (options.labels) {
          const name = state.on ? options.labels.on : options.labels.off;
          button.setAttribute('aria-label', name);
          button.title = name;
        } else button.setAttribute('aria-pressed', String(state.on));
        root.dataset.on = String(state.on);
        if (skinned) { skinned.paint({value: state.on ? 1 : 0, on: state.on, disabled: button.disabled}); return; }
        if (shown === state.on) return;
        shown = state.on;
        const paths = pair ? glyphPaths(state.on ? pair.on : pair.off) : state.on && crossed ? ICONS.cross : undefined;
        if (paths) setIcon(button, paths, 'toggle');
        else button.replaceChildren();
        if (readout) button.append(readout);
      },
      destroy: () => skinned?.destroy(),
    };
  });
}

// --- number -----------------------------------------------------------------------

/** What a `NumberBinding`'s `snapshot()` gives to draw: `value`, `min`, `max`, `step`, `float` and `disabled`. */
export interface NumberState { value: number; min?: number; max?: number; step?: number; float?: boolean; disabled?: boolean }
/** The binding `mountNumber` takes: `snapshot()` and `setValue()`, and `subscribe()` to hear it change. */
export interface NumberBinding extends Subscribable { snapshot(): NumberState; setValue(value: number): unknown }

/** Format a number box value: ints plain, floats with up to three decimals. */
export function formatControlNumber(value: number, float: boolean | undefined): string {
  if (!Number.isFinite(value)) return '0';
  if (!float) return String(Math.round(value));
  const fixed = value.toFixed(3).replace(/0+$/, '');
  return fixed.endsWith('.') ? `${fixed}0` : fixed;
}

/** A number box: drag vertically or use the arrow keys to change it, or type a value and press Enter. */
export function mountNumber(host: HTMLElement | ShadowRoot, binding: NumberBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('number', host, binding, options, (root, report) => {
    const field = root.ownerDocument.createElement('input');
    field.type = 'text';
    field.inputMode = 'decimal';
    field.className = 'wui-control__field';
    setParts(field, 'field number-field');
    field.spellcheck = false;
    field.autocomplete = 'off';
    field.setAttribute('role', 'spinbutton');
    field.setAttribute('aria-label', options.label ?? 'Number');
    root.append(field);
    let editing = false;
    /** The text last written into the field: what it holds until something is typed. */
    let shown = '';
    const state = () => binding.snapshot();
    const clampValue = (value: number) => {
      const {min = -Infinity, max = Infinity, float} = state();
      return withinEnds({min, max, float}, value);
    };
    const step = () => { const current = state(); return current.step ?? (current.float ? 0.01 : 1); };
    const set = (value: number) => command(report, () => binding.setValue(clampValue(value)));
    const commitText = () => {
      const typed = field.value.trim();
      const parsed = Number(typed);
      // Only what was typed is a value. The text the field was given says nothing new, and is shorter than the
      // value it shows: sent back, it would round the value to the digits shown.
      if (typed && Number.isFinite(parsed) && field.value !== shown) set(parsed);
      editing = false;
      paint();
    };
    const drag = followDrag(field, press => {
      if (field.disabled || editing) return undefined;
      press.preventDefault();
      const from = state().value;
      let moved = false;
      return {
        move: event => {
          const pixels = press.clientY - event.clientY;
          if (!moved && Math.abs(pixels) < 3) return;
          moved = true;
          set(from + pixels * step() * (event.shiftKey ? 0.1 : 1));
        },
        // A click without dragging starts typing.
        end: event => { if (!moved && event?.type === 'pointerup') { editing = true; field.focus(); field.select(); } },
      };
    });
    field.addEventListener('input', () => { editing = true; });
    field.addEventListener('keydown', event => {
      if (composing(event)) return;
      const delta = {ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10}[event.key];
      if (delta !== undefined) { event.preventDefault(); editing = false; set(state().value + delta * step() * (event.shiftKey ? 0.1 : 1)); return; }
      if (event.key === 'Enter') { event.preventDefault(); commitText(); return; }
      if (event.key === 'Escape') { editing = false; paint(); }
    });
    field.addEventListener('blur', () => { if (editing) commitText(); });
    const paint = () => {
      const current = state();
      field.disabled = current.disabled === true;
      if (field.disabled) drag.letGo();
      const text = formatControlNumber(current.value, current.float);
      if (!editing) field.value = shown = text;
      field.setAttribute('aria-valuenow', String(current.value));
      field.setAttribute('aria-valuetext', text);
      if (Number.isFinite(current.min)) field.setAttribute('aria-valuemin', String(current.min)); else field.removeAttribute('aria-valuemin');
      if (Number.isFinite(current.max)) field.setAttribute('aria-valuemax', String(current.max)); else field.removeAttribute('aria-valuemax');
    };
    return {paint, destroy: drag.stop};
  });
}

// --- slider and dial ---------------------------------------------------------------

/** What a `RangeBinding`'s `snapshot()` gives to draw: `value`, `min`, `max`, `step`, `float`, `disabled`, `scale`, `origin` and `modulation`. */
export interface RangeState {
  value: number; min: number; max: number; step?: number; float?: boolean; disabled?: boolean;
  /** `logarithmic` turns equal distances into equal ratios, for a range above zero; anything else is linear. */
  scale?: 'linear' | 'logarithmic';
  /**
   * Where a slider's fill starts (DEC-109), in the value's own unit: the
   * fill runs from there to the value, to either side. Zero in a range from
   * below zero to above it makes a bipolar slider. Without it the fill
   * starts at `min`. A dial ignores it.
   */
  origin?: number;
  /**
   * How far the value's modulation can carry it (DEC-104), in the value's
   * own unit: the control draws that reach beside the value it is set to.
   * Absent when nothing modulates it.
   */
  modulation?: {
    min: number; max: number;
    /**
     * With `editing`, how far the modulation being set carries the value, in
     * the value's unit; below zero turns it over.
     */
    depth?: number;
    /**
     * True while a drag on the control sets that depth and not the value
     * (DEC-104): the drag moves the end of the reach, `value + depth`, and
     * the binding's `setDepth` is given the new depth. The keyboard still
     * sets the value.
     */
    editing?: boolean;
  };
}
/** The binding `mountSlider` and `mountDial` take: `snapshot()`, `setValue()`, `setDepth()` and `live()`, and `subscribe()` to hear it change. */
export interface RangeBinding extends Subscribable {
  snapshot(): RangeState;
  setValue(value: number): unknown;
  /** Set the depth of the modulation the state says is being set. A control whose binding has none never sets a depth. */
  setDepth?(depth: number): unknown;
  /**
   * Where its modulation has the value now (DEC-104), in the value's own
   * unit; undefined when that is not known. Read on every frame while the
   * state says the value is modulated, and never otherwise.
   */
  live?(): number | undefined;
}
/** Options of `mountSlider`: those of `ControlOptions`, and `commit`, `valueText()`, `orientation` and `keyStep`. */
export interface SliderOptions extends ControlOptions {
  /**
   * When a drag sets the value (DEC-115). `'continuous'` (the default) sends
   * every move to `setValue`; `'release'` shows the drag on the slider and
   * sends one value when the pointer is let go — what a seek bar needs, since
   * each value starts work — and keeps showing the drag while the binding
   * repaints. The keyboard sets each step either way.
   */
  commit?: 'continuous' | 'release';
  /** What assistive technology reads for a value, such as `0:12 of 1:30`. Defaults to the number. */
  valueText?: (value: number) => string;
  /**
   * Track direction. `'auto'` follows the control's own shape: upright when it
   * is taller than it is wide, level otherwise, and again whenever its size
   * changes. Meant for use with `fill`.
   */
  orientation?: 'horizontal' | 'vertical' | 'auto';
  /**
   * How far an arrow key moves the value, in the slider's own units, such as
   * one decibel (DEC-119). Defaults to a twentieth of the range. On a
   * logarithmic slider it is taken as a share of the range all the same.
   */
  keyStep?: number;
}

const byRatio = (state: RangeState) => state.scale === 'logarithmic' && state.min > 0 && state.max > state.min;
const fraction = (state: RangeState) => {
  if (state.max === state.min) return 0;
  if (!byRatio(state)) return (finite(state.value) - state.min) / (state.max - state.min);
  return Math.log(Math.min(state.max, Math.max(state.min, finite(state.value))) / state.min) / Math.log(state.max / state.min);
};
/**
 * Keep a range control's modulation drawn (DEC-104): the reach whenever the state is painted, and, while there is
 * one and the binding can say where the value is, that place on every frame. `show` draws it on the control's own
 * `0…1`, or clears it for nothing. The frames stop when the modulation does, and with `destroy`.
 */
function followModulation(root: HTMLElement, binding: RangeBinding, show: (modulation?: {from: number; to: number; at?: number}) => void, report: (error: unknown) => void,
  travel: (dx: number, dy: number, box: {width: number; height: number}) => number) {
  const view = root.ownerDocument.defaultView;
  let frame = 0, stopped = false;
  const setting = (state: RangeState): boolean => state.modulation?.editing === true && typeof binding.setDepth === 'function' && state.disabled !== true;
  const draw = (): boolean => {
    const state = binding.snapshot(), reach = state.modulation;
    if (state.disabled) letGo();
    // While a drag sets a depth the control says so, whether or not there is a reach to draw yet.
    if (setting(state)) root.dataset.modulationEdit = 'true'; else delete root.dataset.modulationEdit;
    if (!reach || !(reach.max > reach.min)) { show(undefined); return false; }
    const at = typeof binding.live === 'function' ? binding.live() : undefined;
    show({from: fraction({...state, value: reach.min}), to: fraction({...state, value: reach.max}),
      ...(at !== undefined && Number.isFinite(at) ? {at: Math.min(1, Math.max(0, fraction({...state, value: at})))} : {})});
    return typeof binding.live === 'function';
  };
  const tick = (): void => {
    frame = 0;
    if (stopped) return;
    let again = false;
    try { again = draw(); } catch (error) { report(error); }
    if (again && typeof view?.requestAnimationFrame === 'function') frame = view.requestAnimationFrame(tick);
  };
  // A drag that sets a depth (DEC-104): the press is taken before the knob or the fader sees it, the end of the reach
  // starts where it is, and moves as far as the value would have for the same drag.
  let drag: {pointerId: number; pointerType: string; x: number; y: number; level: number; box: {width: number; height: number}; unhear: () => void} | undefined;
  const levelOf = (state: RangeState, value: number): number => Math.min(1, Math.max(0, fraction({...state, value: Math.min(state.max, Math.max(state.min, value))})));
  const valueAt = (state: RangeState, level: number): number => byRatio(state) ? state.min * Math.pow(state.max / state.min, level) : state.min + level * (state.max - state.min);
  const down = (event: PointerEvent): void => {
    if (stopped || event.button > 0 || (drag && !endsEarlier(event, drag))) return;
    letGo();
    let state: RangeState;
    try { state = binding.snapshot(); } catch (error) { report(error); return; }
    if (!setting(state)) return;
    event.stopPropagation();
    event.preventDefault();
    const box = root.getBoundingClientRect();
    drag = {pointerId: event.pointerId, pointerType: event.pointerType, x: event.clientX, y: event.clientY, level: levelOf(state, finite(state.value) + finite(state.modulation?.depth)), box: {width: box.width, height: box.height},
      unhear: followLift(root, event.pointerId, () => { drag = undefined; })};
    try { root.setPointerCapture?.(event.pointerId); } catch { /* A synthetic press needs no capture. */ }
  };
  const move = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    try {
      const state = binding.snapshot();
      if (!setting(state)) return;
      const level = Math.min(1, Math.max(0, drag.level + travel(event.clientX - drag.x, event.clientY - drag.y, drag.box)));
      const depth = valueAt(state, level) - finite(state.value);
      const pending = binding.setDepth!(depth);
      if (pending && typeof (pending as PromiseLike<unknown>).then === 'function') void Promise.resolve(pending).catch(report);
    } catch (error) { report(error); }
  };
  const letGo = (): void => {
    if (!drag) return;
    const {pointerId, unhear} = drag;
    drag = undefined;
    unhear();
    try { root.releasePointerCapture?.(pointerId); } catch { /* It may be gone already. */ }
  };
  root.addEventListener('pointerdown', down as EventListener, true);
  root.addEventListener('pointermove', move as EventListener, true);
  return {
    /** Draw it as the state has it now, and follow it from here if it moves. */
    paint: (): void => { if (frame) { try { draw(); } catch (error) { report(error); } } else tick(); },
    destroy: (): void => {
      stopped = true;
      if (frame) view?.cancelAnimationFrame?.(frame);
      frame = 0;
      letGo();
      root.removeEventListener('pointerdown', down as EventListener, true);
      root.removeEventListener('pointermove', move as EventListener, true);
    },
  };
}

/** The pixels a drag on a dial travels for its whole range, whether it sets the value or a depth. */
const DIAL_DRAG_DISTANCE = 160;

/** `value` within its two ends, and whole unless it is a float: then the whole numbers within them. */
const withinEnds = ({min, max, float}: {min: number; max: number; float?: boolean}, value: number): number => {
  const low = Math.min(min, max), high = Math.max(min, max);
  return float ? Math.min(high, Math.max(low, value)) : Math.min(Math.floor(high), Math.max(Math.ceil(low), Math.round(value)));
};

/**
 * `value` on the nearest of its steps, which are counted from `min`. The far end is one of them too, however long the
 * last step to it is: it can be reached, as in a number box, and nothing past it is ever given.
 */
const onStep = (state: {min: number; max: number; step?: number; float?: boolean}, value: number): number => {
  const step = state.step ?? (state.float ? 0 : 1);
  if (!(step > 0)) return withinEnds(state, value);
  const stepped = state.min + Math.round((value - state.min) / step) * step;
  // To twelve digits, so that three steps of 0.1 are 0.3.
  return withinEnds(state, Math.abs(state.max - value) < Math.abs(stepped - value) ? state.max : Number(stepped.toPrecision(12)));
};

const fromFraction = (state: RangeState, level: number) =>
  onStep(state, byRatio(state) ? state.min * Math.pow(state.max / state.min, level) : state.min + level * (state.max - state.min));

/**
 * How far a key moves a slider or a dial, as a share of its way: what `keyStep` asks for, else a twentieth of the
 * range, and a tenth at least for a page key. It is a whole number of the value's own steps and never less than one:
 * the value would snap back to where it was, and a control of a few places could not be moved from the keyboard.
 */
const keyTravel = (state: RangeState, event: KeyboardEvent, keyStep: number | undefined): number => {
  const way = event.key === 'ArrowLeft' || event.key === 'ArrowDown' || event.key === 'PageDown' ? -1 : 1;
  const at = fraction(state);
  const share = (amount: number) => Math.abs(fraction({...state, value: finite(state.value) + way * amount}) - at);
  const paged = event.key === 'PageUp' || event.key === 'PageDown' ? 0.1 : 0;
  const asked = Math.max(paged, keyStep !== undefined && keyStep > 0 ? share(keyStep) : 0.05);
  const one = share(state.step ?? (state.float ? 0 : 1));
  if (!(one > 0)) return asked;
  return byRatio(state) ? Math.max(asked, one) : Math.max(1, Math.round(asked / one)) * one;
};

/** A fader over a value range, horizontal by default. */
export function mountSlider(host: HTMLElement | ShadowRoot, binding: RangeBinding, options: SliderOptions = {}): ControlHandle {
  return mountControl('slider', host, binding, options, (root, report) => {
    const make = (orientation: 'horizontal' | 'vertical') => {
      const made = createFader(root.ownerDocument, {
        label: options.label ?? 'Slider',
        orientation,
        ...(options.skin ? {skin: options.skin} : {}),
        ...(options.commit === 'release' ? {commitOn: 'release' as const} : {}),
        keyboardStep: event => keyTravel(binding.snapshot(), event, options.keyStep),
        formatValue: level => options.valueText
          ? options.valueText(fromFraction(binding.snapshot(), level))
          : formatControlNumber(fromFraction(binding.snapshot(), level), binding.snapshot().float),
        onInput: level => command(report, () => binding.setValue(fromFraction(binding.snapshot(), level))),
        onError: report,
      });
      if (orientation === 'vertical') root.dataset.orientation = 'vertical'; else delete root.dataset.orientation;
      root.replaceChildren(made.element);
      return made;
    };
    let upright = options.orientation === 'vertical';
    let fader = make(upright ? 'vertical' : 'horizontal');
    // Along the fader: rightward on its side, upward when it stands.
    const modulation = followModulation(root, binding, reach => fader.modulate(reach), report,
      (dx, dy, box) => upright ? -dy / Math.max(1, box.height) : dx / Math.max(1, box.width));
    const paint = () => {
      const state = binding.snapshot();
      const origin = typeof state.origin === 'number' && Number.isFinite(state.origin) ? fraction({...state, value: state.origin}) : null;
      fader.paint(fraction(state), state.disabled === true, origin);
      root.dataset.bipolar = String(origin !== null);
      modulation.paint();
    };
    // An automatic slider turns to follow its shape; the fader is rebuilt, the value is the binding's.
    const view = root.ownerDocument.defaultView;
    const observer = options.orientation === 'auto' && view && typeof view.ResizeObserver === 'function'
      ? new view.ResizeObserver(() => {
        const next = root.clientHeight > root.clientWidth;
        if (next === upright || !root.clientWidth || !root.clientHeight) return;
        upright = next;
        const focused = root.contains(focusedIn(root));
        fader.destroy();
        fader = make(upright ? 'vertical' : 'horizontal');
        paint();
        if (focused) fader.element.focus();
      }) : undefined;
    observer?.observe(root);
    return {
      paint,
      destroy: () => { modulation.destroy(); observer?.disconnect(); fader.destroy(); },
    };
  });
}

/** A dial's options: those of any control, and the name it may show under itself. */
export interface DialOptions extends ControlOptions {
  /**
   * A name shown under the dial (DEC-103): the part `dial-caption`. Nothing
   * is shown without it. The accessible name stays `label`; the caption is
   * for the eye, so that a row of dials can be told apart.
   */
  caption?: string;
  /**
   * Show the value under the knob (DEC-115). `false` draws the knob alone,
   * for a dial in a strip whose value is read elsewhere; it still speaks
   * its value.
   */
  readout?: boolean;
  /**
   * What the dial says and shows for a value, such as `'440 Hz'` or the name
   * of a choice (DEC-121). Defaults to the number.
   */
  valueText?: (value: number) => string;
  /**
   * How far an arrow key turns the value, in the dial's own units (DEC-121).
   * Defaults to a twentieth of the range.
   */
  keyStep?: number;
}

/**
 * A rotary knob with its value under it. A drag turns it: up or right raises
 * the value, down or left lowers it.
 */
export function mountDial(host: HTMLElement | ShadowRoot, binding: RangeBinding, options: DialOptions = {}): ControlHandle {
  return mountControl('dial', host, binding, options, (root, report) => {
    const knob = createKnob(root.ownerDocument, {
      label: options.label ?? 'Dial',
      gesture: 'drag',
      dragDistance: DIAL_DRAG_DISTANCE,
      ...(options.skin ? {skin: options.skin} : {}),
      keyboardStep: event => keyTravel(binding.snapshot(), event, options.keyStep),
      formatValue: level => {
        const value = fromFraction(binding.snapshot(), level);
        return options.valueText ? options.valueText(value) : formatControlNumber(value, binding.snapshot().float);
      },
      onInput: level => command(report, () => binding.setValue(fromFraction(binding.snapshot(), level))),
      onError: report,
    });
    const readout = root.ownerDocument.createElement('span');
    readout.className = 'wui-control__readout';
    setParts(readout, 'readout dial-readout');
    readout.setAttribute('aria-hidden', 'true');
    // A skin draws the whole dial, its value included where it has a layer for it.
    if (options.skin || options.readout === false) root.append(knob.element); else root.append(knob.element, readout);
    const caption = typeof options.caption === 'string' ? options.caption.trim() : '';
    if (caption) {
      const name = root.ownerDocument.createElement('span');
      name.className = 'wui-control__caption';
      setParts(name, 'caption dial-caption');
      // The knob carries the accessible name; this is the same name for the eye.
      name.setAttribute('aria-hidden', 'true');
      name.textContent = caption;
      root.append(name);
    }
    // As the knob reads a drag: up and right raise it, over the same distance for the whole range.
    const modulation = followModulation(root, binding, reach => knob.modulate(reach), report, (dx, dy) => (dx - dy) / DIAL_DRAG_DISTANCE);
    return {
      paint: () => {
        const state = binding.snapshot();
        knob.paint(fraction(state), state.disabled === true);
        const text = options.valueText ? options.valueText(state.value) : formatControlNumber(state.value, state.float);
        if (readout.textContent !== text) readout.textContent = text;
        modulation.paint();
      },
      destroy: () => { modulation.destroy(); knob.destroy(); },
    };
  });
}

// --- message box --------------------------------------------------------------------

/** What a `MessageBoxBinding`'s `snapshot()` gives to draw: `text` and `disabled`. */
export interface MessageBoxState { text: string; disabled?: boolean }
/** The binding `mountMessage` takes: `snapshot()` and `press()`, and `subscribe()` to hear it change. */
export interface MessageBoxBinding extends Subscribable { snapshot(): MessageBoxState; press(gesture?: ControlGesture): unknown }

// --- text --------------------------------------------------------------------------

/** What a text field shows: its value, a hint while it is empty, and whether it takes input. */
export interface TextState { value: string; placeholder?: string; disabled?: boolean }
/** The binding `mountText` takes: `snapshot()` and `setValue()`, and `subscribe()` to hear it change. */
export interface TextBinding extends Subscribable { snapshot(): TextState; setValue(value: string): unknown }

/**
 * A field of one line of text (DEC-133): a name, a title, a value a number
 * box cannot hold such as `3/2`. Typing is the field's own until Enter or
 * leaving it sends the text to `setValue`; Escape gives back the bound value.
 * What the text means, and whether it is allowed, is the binding's.
 */
export function mountText(host: HTMLElement | ShadowRoot, binding: TextBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('text', host, binding, options, (root, report) => {
    const field = root.ownerDocument.createElement('input');
    field.type = 'text';
    field.className = 'wui-control__field';
    setParts(field, 'field text-field');
    field.spellcheck = false;
    field.autocomplete = 'off';
    field.setAttribute('aria-label', options.label ?? 'Text');
    root.append(field);
    let editing = false;
    const commit = () => {
      if (!editing) return;
      editing = false;
      const value = field.value;
      command(report, () => binding.setValue(value));
      paint();
    };
    field.addEventListener('input', () => { editing = true; });
    field.addEventListener('keydown', event => {
      if (composing(event)) return;
      if (event.key === 'Enter') { event.preventDefault(); commit(); return; }
      if (event.key === 'Escape' && editing) { event.preventDefault(); editing = false; paint(); }
    });
    field.addEventListener('blur', commit);
    const paint = () => {
      const current = binding.snapshot();
      field.disabled = current.disabled === true;
      if (!editing) field.value = current.value;
      field.placeholder = current.placeholder ?? '';
    };
    return {paint};
  });
}

/** A clickable message box showing its text; pressing it issues `press()` and flashes. */
export function mountMessage(host: HTMLElement | ShadowRoot, binding: MessageBoxBinding, options: ButtonOptions = {}): ButtonHandle {
  let button!: HTMLButtonElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let skinned: SkinView | undefined;
  const draw = () => {
    if (!skinned) return;
    const pressed = button.dataset.flash === 'true';
    skinned.paint({value: pressed ? 1 : 0, on: pressed, disabled: button.disabled, text: binding.snapshot().text});
  };
  const flash = () => {
    if (!button) return;
    button.dataset.flash = 'true';
    draw();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; delete button.dataset.flash; draw(); }, options.flashMs ?? 120);
  };
  const handle = mountControl('message', host, binding, options, (root, report) => {
    button = cell(root.ownerDocument, 'message', options.label ?? 'Message');
    skinned = options.skin ? attachSkin(button, options.skin) : undefined;
    button.addEventListener('click', event => { flash(); command(report, () => binding.press({timeStamp: event.timeStamp})); });
    root.append(button);
    return {
      paint: () => {
        const state = binding.snapshot();
        button.disabled = state.disabled === true;
        // A skin draws the text where it has a layer for it; the name and the title say it either way.
        if (!skinned) button.textContent = state.text;
        button.setAttribute('aria-label', `${options.label ?? 'Message'} ${state.text}`.trim());
        button.title = state.text;
        draw();
      },
      destroy: () => { if (timer) clearTimeout(timer); skinned?.destroy(); },
    };
  });
  return Object.assign(handle, {flash});
}

// --- menu and tabs ------------------------------------------------------------------

/** What a `ChoiceBinding`'s `snapshot()` gives to draw: `items`, `index` and `disabled`. */
export interface ChoiceState { items: readonly string[]; index: number; disabled?: boolean }
/** The binding `mountMenu` and `mountTabs` take: `snapshot()` and `select()`, and `subscribe()` to hear it change. */
export interface ChoiceBinding extends Subscribable { snapshot(): ChoiceState; select(index: number): unknown }
/** Options of `mountMenu`: those of `ControlOptions`, and `cardHost` and `glyphs`. */
export interface MenuOptions extends ControlOptions {
  /**
   * The component window the choices open over, as an adjustment card behind
   * a scrim. Without it the menu steps through its items in place: a click
   * moves to the next one, and the arrow keys move either way.
   */
  cardHost?: HTMLElement;
  /**
   * A glyph for each item, in the order of `items` (DEC-135). The menu then
   * shows the current item's glyph in place of its text, as an icon control
   * of a toolbar, and the card each choice's glyph before its text; the item
   * text stays the name.
   */
  glyphs?: readonly ControlGlyph[];
}

/** A menu: the current item, opening its choices as an adjustment card. */
export function mountMenu(host: HTMLElement | ShadowRoot, binding: ChoiceBinding, options: MenuOptions = {}): ControlHandle {
  return mountControl('menu', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    const label = options.label ?? 'Menu';
    const trigger = cell(document, 'menu', label);
    const value = document.createElement('span');
    value.className = 'wui-control__value';
    setParts(value, 'value menu-value');
    const chevron = document.createElement('span');
    chevron.setAttribute('aria-hidden', 'true');
    chevron.innerHTML = iconMarkup(ICONS.chevron);
    setParts(chevron, 'icon menu-icon');
    trigger.append(value, chevron);
    root.append(trigger);
    let card: {close(): void} | undefined;
    const choose = (index: number) => command(report, () => binding.select(index));
    const step = (delta: number) => {
      const state = binding.snapshot();
      if (!state.items.length) return;
      choose((state.index + delta + state.items.length) % state.items.length);
    };
    const open = () => {
      const cardHost = options.cardHost;
      if (!cardHost) { step(1); return; }
      card?.close();
      const state = binding.snapshot();
      if (getComputedStyle(cardHost).position === 'static') cardHost.style.position = 'relative';
      const scrim = document.createElement('div');
      scrim.className = 'wui-control wui-control__scrim';
      setParts(scrim, 'scrim menu-scrim');
      const dialog = document.createElement('div');
      dialog.className = 'wui-control wui-control__card';
      setParts(dialog, 'card menu-card');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', label);
      const head = document.createElement('div');
      head.className = 'wui-control__card-head';
      setParts(head, 'card-head menu-card-head');
      const caption = document.createElement('span');
      caption.textContent = label;
      setParts(caption, 'caption menu-caption');
      const close = document.createElement('button');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close');
      close.title = 'Close';
      setIcon(close, ICONS.cross, 'menu');
      setParts(close, 'close menu-close');
      head.append(caption, close);
      const list = document.createElement('div');
      list.className = 'wui-control__choices';
      setParts(list, 'choices menu-choices');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', label);
      const options_ = state.items.map((item, index) => {
        const choice = cell(document, 'menu', item);
        setParts(choice, 'choice menu-choice');
        const glyph = options.glyphs?.[index];
        if (glyph) choice.replaceChildren(menuGlyph(document, glyph), document.createTextNode(item));
        else choice.textContent = item;
        choice.setAttribute('role', 'option');
        choice.setAttribute('aria-selected', String(index === state.index));
        choice.addEventListener('click', () => { finish(); choose(index); });
        return choice;
      });
      list.append(...options_);
      dialog.append(head, list);
      const finish = () => {
        scrim.remove(); dialog.remove(); dialog.removeEventListener('keydown', keys); card = undefined;
        trigger.setAttribute('aria-expanded', 'false');
        trigger.focus();
      };
      const keys = (event: KeyboardEvent) => {
        if (event.key === 'Escape') { event.preventDefault(); finish(); return; }
        const focusables = [close, ...options_];
        const at = focusables.indexOf(focusedIn(dialog) as HTMLButtonElement);
        if (event.key === 'Tab') {
          event.preventDefault();
          focusables[(at + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length]!.focus();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const current = options_.indexOf(focusedIn(dialog) as HTMLButtonElement);
          options_[(current + (event.key === 'ArrowDown' ? 1 : -1) + options_.length) % options_.length]?.focus();
        }
      };
      close.addEventListener('click', finish);
      scrim.addEventListener('pointerdown', finish);
      dialog.addEventListener('keydown', keys);
      cardHost.append(scrim, dialog);
      trigger.setAttribute('aria-expanded', 'true');
      (options_[state.index] ?? close).focus();
      card = {close: finish};
    };
    trigger.setAttribute('aria-haspopup', options.cardHost ? 'dialog' : 'false');
    trigger.addEventListener('click', open);
    trigger.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); step(1); }
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
    });
    return {
      paint: () => {
        const state = binding.snapshot();
        trigger.disabled = state.disabled === true;
        const item = state.items[state.index] ?? '';
        const glyph = options.glyphs?.[state.index];
        if (glyph) {
          if (value.dataset.glyph !== glyph) { value.replaceChildren(menuGlyph(document, glyph)); value.dataset.glyph = glyph; }
        } else { value.textContent = item; delete value.dataset.glyph; }
        trigger.setAttribute('aria-label', `${label}: ${item}`);
        trigger.title = item;
      },
      destroy: () => card?.close(),
    };
  });
}

/** An item's glyph in a menu, as the `glyph` part (DEC-135). */
function menuGlyph(document: Document, glyph: ControlGlyph): SVGSVGElement {
  const svg = createControlGlyph(document, glyph);
  svg.setAttribute('part', 'glyph menu-glyph');
  return svg;
}

/** Tabs: one square cell per item, edge to edge, the current one inverted. */
export function mountTabs(host: HTMLElement | ShadowRoot, binding: ChoiceBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('tabs', host, binding, options, (root, report) => {
    root.setAttribute('role', 'radiogroup');
    root.setAttribute('aria-label', options.label ?? 'Tabs');
    let cells: HTMLButtonElement[] = [];
    let shown = '';
    const choose = (index: number) => command(report, () => binding.select(index));
    const paint = () => {
      const state = binding.snapshot();
      const key = JSON.stringify(state.items);
      if (key !== shown) {
        shown = key;
        cells = state.items.map((item, index) => {
          const button = cell(root.ownerDocument, 'tabs', item);
          button.textContent = item;
          button.setAttribute('role', 'radio');
          button.addEventListener('click', () => choose(index));
          button.addEventListener('keydown', event => {
            const delta = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[event.key];
            if (delta === undefined) return;
            event.preventDefault();
            const next = (index + delta + cells.length) % cells.length;
            choose(next);
            cells[next]?.focus();
          });
          return button;
        });
        root.replaceChildren(...cells);
      }
      const stop = cells[state.index] ? state.index : 0;
      cells.forEach((button, index) => {
        button.setAttribute('aria-checked', String(index === state.index));
        button.tabIndex = index === stop ? 0 : -1;
        button.disabled = state.disabled === true;
      });
    };
    return {paint};
  });
}

// --- list --------------------------------------------------------------------------

/**
 * A row of a list that says more than its text (DEC-118): a detail at its
 * end, and a mark while it is loading or after it failed.
 */
export interface ListItem {
  label: string;
  /** Short text at the row's end, in mono: a duration, a size, a count. */
  detail?: string;
  /**
   * `loading` draws the loading squares in place of the detail and dims the
   * row; `error` draws a cross there in the danger colour. A marked row can
   * still be chosen.
   */
  mark?: 'loading' | 'error';
}
/** What a `ListBinding`'s `snapshot()` gives to draw: `items`, `index` and `disabled`. */
export interface ListState { items: readonly (string | ListItem)[]; index: number; disabled?: boolean }
/** The binding `mountList` takes: `snapshot()` and `select()`, and `subscribe()` to hear it change. */
export interface ListBinding extends Subscribable { snapshot(): ListState; select(index: number): unknown }
/** Options of `mountList`: those of `ControlOptions`, and `numbered`, `followFocus` and `markLabels`. */
export interface ListOptions extends ControlOptions {
  /** Number the rows from 1 before their text. Default false. */
  numbered?: boolean;
  /**
   * Default true: the arrow keys, Home and End choose the row they move to,
   * as the menu and the tabs do. False: they only move the focus, and a click,
   * Enter or Space chooses — for a list whose choice starts work, such as
   * playing an entry.
   */
  followFocus?: boolean;
  /** What a marked row adds to its name for assistive technology. Default `loading` and `failed to load`. */
  markLabels?: {loading?: string; error?: string};
}

interface ListRow { row: HTMLButtonElement; label: string; detail?: HTMLSpanElement; mark?: HTMLSpanElement; shown: string }

/**
 * A choice shown as a column of rows, one of them current (DEC-114): the third
 * view of a choice beside the menu and the tabs. Click a row, or move with the
 * arrow keys, Home and End; the current row is kept in view. A row may be
 * numbered and carry a detail and a mark (DEC-118); the rows are rebuilt only
 * when their labels change, so a detail or a mark that changes keeps the focus
 * where it is.
 */
export function mountList(host: HTMLElement | ShadowRoot, binding: ListBinding, options: ListOptions = {}): ControlHandle {
  return mountControl('list', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    root.setAttribute('role', 'listbox');
    root.setAttribute('aria-label', options.label ?? 'List');
    const follow = options.followFocus !== false;
    const markLabel = {loading: options.markLabels?.loading ?? 'loading', error: options.markLabels?.error ?? 'failed to load'};
    let rows: ListRow[] = [];
    let shown = '';
    let current = -2;
    /** The current row is still to be brought into view: a list without a size, as in a host that is hidden, has none. */
    let unseen = false;
    let sized: ResizeObserver | undefined;
    /** The row the keyboard is on, when it is not the current one. */
    let focus = -1;
    const choose = (index: number) => command(report, () => binding.select(index));
    const span = (className: string, part: string): HTMLSpanElement => {
      const node = document.createElement('span');
      node.className = className;
      setParts(node, part);
      return node;
    };
    const roving = (state: ListState) => {
      const stop = rows[focus] ? focus : rows[state.index] ? state.index : 0;
      rows.forEach(({row}, index) => { row.tabIndex = index === stop ? 0 : -1; });
    };
    const reveal = () => {
      const row = rows[current]?.row;
      // A list that opens, as in a card whose height grows, has room for a part of the row at first.
      if (root.clientHeight < (row?.offsetHeight || 1)) {
        const Observer = document.defaultView?.ResizeObserver;
        if (Observer && !sized) { sized = new Observer(() => { if (unseen) reveal(); }); sized.observe(root); }
        if (root.clientHeight <= 0) return;
      } else {
        // Once: a list that a hand has scrolled since stays where it is.
        unseen = false;
        sized?.disconnect();
        sized = undefined;
      }
      if (!row) return;
      // From the first row: a row's own place counts from whatever is positioned round the list.
      const top = row.offsetTop - rows[0]!.row.offsetTop, bottom = top + row.offsetHeight;
      if (top < root.scrollTop) root.scrollTop = top;
      else if (bottom > root.scrollTop + root.clientHeight) root.scrollTop = bottom - root.clientHeight;
    };
    const paint = () => {
      const state = binding.snapshot();
      const items = state.items.map((item): ListItem => (typeof item === 'string' ? {label: item} : {...item, label: String(item?.label ?? '')}));
      const key = JSON.stringify(items.map(item => item.label));
      if (key !== shown) {
        shown = key;
        current = -2;
        focus = -1;
        rows = items.map((item, index) => {
          const row = cell(document, 'list', item.label);
          row.setAttribute('role', 'option');
          if (options.numbered) {
            const number = span('wui-control__number', 'list-number');
            number.textContent = String(index + 1);
            number.setAttribute('aria-hidden', 'true');
            row.append(number);
          }
          const text = span('wui-control__label', 'list-label');
          text.textContent = item.label;
          row.append(text);
          row.addEventListener('click', () => choose(index));
          row.addEventListener('focus', () => { focus = index; });
          row.addEventListener('keydown', event => {
            const last = rows.length - 1;
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
              : {ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1}[event.key];
            if (next === undefined) return;
            event.preventDefault();
            const target = Math.max(0, Math.min(last, next));
            focus = target;
            if (follow) choose(target);
            else roving(binding.snapshot());
            rows[target]?.row.focus();
          });
          return {row, label: item.label, shown: ''};
        });
        root.replaceChildren(...rows.map(entry => entry.row));
      }
      root.toggleAttribute('aria-disabled', state.disabled === true);
      if (follow) focus = -1;
      rows.forEach((entry, index) => {
        const item = items[index] ?? {label: entry.label};
        const {row} = entry;
        const selected = index === state.index;
        row.setAttribute('aria-selected', String(selected));
        row.disabled = state.disabled === true;
        // The detail and the mark are patched onto the row, never rebuilt.
        const mark = item.mark === 'loading' || item.mark === 'error' ? item.mark : undefined;
        const detail = item.detail === undefined || item.detail === null ? '' : String(item.detail);
        const look = `${mark ?? ''}\u0000${detail}`;
        if (look === entry.shown) return;
        entry.shown = look;
        if (mark) row.dataset.mark = mark;
        else delete row.dataset.mark;
        row.toggleAttribute('aria-busy', mark === 'loading');
        if (detail || mark) {
          entry.detail ??= row.appendChild(span('wui-control__detail', 'list-detail'));
          entry.detail.textContent = mark ? '' : detail;
          entry.detail.hidden = !!mark;
        } else if (entry.detail) entry.detail.hidden = true;
        if (mark) {
          if (!entry.mark) {
            entry.mark = row.appendChild(span('wui-control__mark', 'list-mark'));
            entry.mark.setAttribute('aria-hidden', 'true');
          }
          entry.mark.dataset.mark = mark;
          entry.mark.innerHTML = mark === 'loading' ? '<span part="list-mark-square"></span>'.repeat(4) : iconMarkup(ICONS.cross);
          entry.mark.hidden = false;
        } else if (entry.mark) entry.mark.hidden = true;
        const name = [entry.label, mark ? '' : detail, mark ? markLabel[mark] : ''].filter(Boolean).join(', ');
        row.setAttribute('aria-label', name);
      });
      roving(state);
      // Keep a newly current row in view, inside the list only: never scroll the page.
      if (state.index !== current) {
        current = state.index;
        unseen = true;
      }
      if (unseen) reveal();
    };
    // Leaving the list hands its tab stop back to the current row.
    const leave = (event: Event) => {
      const next = (event as FocusEvent).relatedTarget as Node | null;
      if (next && root.contains(next)) return;
      focus = -1;
      try { roving(binding.snapshot()); } catch (error) { report(error); }
    };
    root.addEventListener('focusout', leave);
    return {paint, destroy: () => { root.removeEventListener('focusout', leave); sized?.disconnect(); }};
  });
}

// --- multislider --------------------------------------------------------------------

/** What a `MultisliderBinding`'s `snapshot()` gives to draw: `values`, `min`, `max`, `float` and `disabled`. */
export interface MultisliderState { values: readonly number[]; min: number; max: number; float?: boolean; disabled?: boolean }
/** The binding `mountMultislider` takes: `snapshot()` and `setValues()`, and `subscribe()` to hear it change. */
export interface MultisliderBinding extends Subscribable { snapshot(): MultisliderState; setValues(values: readonly number[]): unknown }

/** A row of bars, one per value: draw across them with the pointer, or step through them with the keyboard. */
export function mountMultislider(host: HTMLElement | ShadowRoot, binding: MultisliderBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('multislider', host, binding, options, (root, report) => {
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', options.label ?? 'Multislider');
    let bars: {bar: HTMLElement; fill: HTMLElement}[] = [];
    let focus = 0;
    const setAt = (index: number, value: number) => {
      const state = binding.snapshot();
      if (index < 0 || index >= state.values.length) return;
      const values = [...state.values];
      values[index] = withinEnds(state, value);
      command(report, () => binding.setValues(values));
    };
    const fromPointer = (event: PointerEvent) => {
      const state = binding.snapshot();
      const rect = root.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const index = Math.floor(((event.clientX - rect.left) / rect.width) * state.values.length);
      const level = 1 - (event.clientY - rect.top) / rect.height;
      setAt(Math.max(0, Math.min(state.values.length - 1, index)), state.min + Math.max(0, Math.min(1, level)) * (state.max - state.min));
    };
    const drag = followDrag(root, press => {
      if (binding.snapshot().disabled) return undefined;
      fromPointer(press);
      return {move: fromPointer};
    });
    const paint = () => {
      const state = binding.snapshot();
      if (state.disabled) drag.letGo();
      if (bars.length !== state.values.length) {
        bars = state.values.map((_, index) => {
          const bar = root.ownerDocument.createElement('div');
          bar.className = 'wui-control__bar';
          setParts(bar, 'bar multislider-bar');
          bar.setAttribute('role', 'slider');
          bar.setAttribute('aria-label', `${options.label ?? 'Multislider'} ${index + 1}`);
          bar.addEventListener('focus', () => { focus = index; });
          bar.addEventListener('keydown', event => {
            const current = binding.snapshot();
            const span = current.max - current.min;
            const unit = current.float ? span / 100 : 1;
            const delta = {ArrowUp: unit, ArrowDown: -unit, PageUp: unit * 10, PageDown: -unit * 10}[event.key];
            if (delta !== undefined && !current.disabled) { event.preventDefault(); setAt(index, (current.values[index] ?? 0) + delta); return; }
            const move = {ArrowRight: 1, ArrowLeft: -1}[event.key];
            if (move !== undefined) { event.preventDefault(); bars[Math.max(0, Math.min(bars.length - 1, index + move))]?.bar.focus(); }
          });
          const fill = root.ownerDocument.createElement('span');
          fill.className = 'wui-control__bar-fill';
          setParts(fill, 'bar-fill multislider-bar-fill');
          bar.append(fill);
          return {bar, fill};
        });
        root.replaceChildren(...bars.map(item => item.bar));
        focus = Math.max(0, Math.min(focus, bars.length - 1));
      }
      root.dataset.disabled = String(state.disabled === true);
      bars.forEach(({bar, fill}, index) => {
        const value = state.values[index] ?? state.min;
        const level = state.max === state.min ? 0 : (value - state.min) / (state.max - state.min);
        fill.style.height = `${Math.max(0, Math.min(1, level)) * 100}%`;
        bar.tabIndex = index === focus ? 0 : -1;
        bar.setAttribute('aria-valuenow', String(value));
        bar.setAttribute('aria-valuemin', String(state.min));
        bar.setAttribute('aria-valuemax', String(state.max));
        bar.setAttribute('aria-valuetext', formatControlNumber(value, state.float));
        bar.setAttribute('aria-disabled', String(state.disabled === true));
      });
    };
    return {paint, destroy: drag.stop};
  });
}

// --- plot ---------------------------------------------------------------------------

/** What a `PlotBinding`'s `snapshot()` gives to draw: `values`, `mode`, `min`, `max` and `disabled`. */
export interface PlotState { values: readonly number[]; mode: 'line' | 'bars' | 'map'; min: number; max: number; disabled?: boolean }
/** The binding `mountPlot` takes `snapshot()`, and `subscribe()` to hear it change. */
export interface PlotBinding extends Subscribable { snapshot(): PlotState }

/**
 * A list of numbers drawn (DEC-144): a line through them, a bar for each, or
 * a strip of cells, darker for more. It takes no input; a screen reader hears
 * how many values it shows and their range.
 */
export function mountPlot(host: HTMLElement | ShadowRoot, binding: PlotBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('plot', host, binding, options, root => {
    const document = root.ownerDocument;
    root.setAttribute('role', 'img');
    const svg = document.createElementNS(PLOT_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('wui-control__plot');
    setParts(svg as unknown as HTMLElement, 'plot-area');
    root.append(svg);
    const paint = () => {
      const state = binding.snapshot();
      const values = state.values;
      const span = state.max - state.min || 1;
      const level = (value: number) => Math.max(0, Math.min(1, (value - state.min) / span));
      root.setAttribute('aria-label', `${options.label ?? 'Plot'}: ${values.length} values from ${round(state.min)} to ${round(state.max)}`);
      root.dataset.mode = state.mode;
      root.dataset.disabled = String(state.disabled === true);
      const shapes: Element[] = [];
      if (state.mode === 'line' && values.length) {
        const line = document.createElementNS(PLOT_NS, 'polyline');
        line.setAttribute('points', values.map((value, index) => `${values.length === 1 ? 50 : index / (values.length - 1) * 100},${100 - level(value) * 100}`).join(' '));
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        setParts(line as unknown as HTMLElement, 'plot-mark');
        shapes.push(line);
      } else {
        const width = 100 / Math.max(1, values.length);
        values.forEach((value, index) => {
          const cell = document.createElementNS(PLOT_NS, 'rect');
          const height = state.mode === 'bars' ? level(value) * 100 : 100;
          cell.setAttribute('x', String(index * width));
          cell.setAttribute('y', String(100 - height));
          cell.setAttribute('width', String(Math.max(0.1, width - (state.mode === 'bars' ? width * 0.15 : 0))));
          cell.setAttribute('height', String(height));
          if (state.mode === 'map') cell.setAttribute('fill-opacity', String(round(level(value))));
          setParts(cell as unknown as HTMLElement, 'plot-mark');
          shapes.push(cell);
        });
      }
      svg.replaceChildren(...shapes);
    };
    return {paint};
  });
}

// --- document field -----------------------------------------------------------------

/** What a `DocumentFieldBinding`'s `snapshot()` gives to draw: `text`, `hint`, the files it opens (`accept`, none when empty), the file it offers and `disabled`. */
export interface DocumentFieldState {
  text: string;
  hint?: string;
  accept?: string;
  offer?: {readonly name: string; readonly text?: string; readonly bytes?: readonly number[]};
  disabled?: boolean;
}
/** The binding `mountDocumentField` takes: `snapshot()`, `setText()` when a person entered a text, and `subscribe()` to hear it change. */
export interface DocumentFieldBinding extends Subscribable { snapshot(): DocumentFieldState; setText(text: string): void }
/** Options of `mountDocumentField`: the words on its two buttons, and what saves a file where a link cannot. */
export interface DocumentFieldOptions extends ControlOptions {
  readonly openLabel?: string;
  readonly saveLabel?: string;
  /** Save the offered file. Defaults to a download by the page. */
  readonly save?: (file: {readonly name: string; readonly data: Blob}) => void;
}

/**
 * A text of several lines a person types, pastes or opens from a file, and a
 * file they may save (DEC-186). The text is told when the field is left or a
 * file was read, not at each key. Until then what they type is theirs: a text
 * the binding is given meanwhile is not shown, and a file that is still being
 * read gives way to what they type or open after it. The save button is there
 * while a file is offered, and nothing is saved unless it is pressed.
 */
export function mountDocumentField(host: HTMLElement | ShadowRoot, binding: DocumentFieldBinding, options: DocumentFieldOptions = {}): ControlHandle {
  return mountControl('document', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    const area = document.createElement('textarea');
    area.className = 'wui-control__document';
    area.spellcheck = false;
    area.setAttribute('aria-label', options.label ?? 'Text');
    setParts(area, 'document-text');
    const bar = document.createElement('div');
    bar.className = 'wui-control__document-bar';
    setParts(bar, 'document-bar');
    const button = (part: string) => {
      const made = document.createElement('button');
      made.type = 'button';
      made.className = 'wui-control__cell';
      setParts(made, `cell document-cell ${part}`);
      bar.append(made);
      return made;
    };
    const open = button('document-open'), save = button('document-save');
    open.textContent = options.openLabel ?? 'Open file';
    const file = document.createElement('input');
    file.type = 'file';
    root.append(area, bar);
    /** The text the binding holds, as far as the area follows it. */
    let told = '';
    let typing = false;
    /** Counts what a person typed or opened: a file is taken only if nothing followed it. */
    let entered = 0;
    const tell = (text: string) => { if (text === told) return; told = text; command(report, () => binding.setText(text)); };
    const type = () => { typing = true; entered++; };
    area.addEventListener('compositionstart', type);
    area.addEventListener('input', type);
    const leave = () => {
      typing = false;
      // An area ends its lines with \n, whatever ended them in the text it was given.
      if (area.value !== told.replace(/\r\n?/g, '\n')) tell(area.value);
      paint();
    };
    // A text typed back to what it was is left without a change, and an extension that writes one makes a change without leaving.
    area.addEventListener('change', leave);
    area.addEventListener('blur', leave);
    open.addEventListener('click', () => { file.value = ''; file.click(); });
    file.addEventListener('change', () => {
      const chosen = file.files?.[0];
      if (!chosen) return;
      const turn = ++entered;
      command(report, async () => { const text = await chosen.text(); if (turn !== entered) return; area.value = text; tell(text); });
    });
    save.addEventListener('click', () => command(report, () => {
      const offer = binding.snapshot().offer;
      if (!offer) return;
      const data = new Blob([offer.bytes ? Uint8Array.from(offer.bytes) : offer.text ?? ''], {type: offer.bytes ? 'application/octet-stream' : 'text/plain'});
      if (options.save) { options.save({name: offer.name, data}); return; }
      const link = document.createElement('a'), address = URL.createObjectURL(data);
      link.href = address;
      link.download = offer.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(address), 10_000);
    }));
    const paint = () => {
      const state = binding.snapshot();
      root.dataset.disabled = String(state.disabled === true);
      // Writing over what is being typed would lose it, and with it what undo can bring back.
      if (!typing && state.text !== told) { told = state.text; area.value = state.text; }
      area.placeholder = state.hint ?? '';
      area.disabled = open.disabled = save.disabled = state.disabled === true;
      file.accept = state.accept ?? '';
      open.hidden = state.accept === '';
      save.hidden = !state.offer;
      save.textContent = state.offer ? `${options.saveLabel ?? 'Save'} ${state.offer.name}` : '';
      bar.hidden = open.hidden && save.hidden;
    };
    return {paint, destroy: () => { entered++; }};
  });
}
const PLOT_NS = 'http://www.w3.org/2000/svg';
const round = (value: number) => Math.round(value * 100) / 100;

// --- canvas -------------------------------------------------------------------------

/** What a canvas is lent to (DEC-146): it draws there off the page, and is asked for a frame each time the page draws one. */
export interface CanvasSurface {
  /** Take the canvas, in its size in CSS pixels and the device's pixel ratio; returns what gives it back. */
  attach(canvas: HTMLCanvasElement, size: {readonly width: number; readonly height: number; readonly ratio: number}): () => void;
  /** Called once each time the page draws a frame. */
  frame(): void;
  /** The canvas was resized, or is on a screen of another pixel ratio now. */
  resize(size: {readonly width: number; readonly height: number; readonly ratio: number}): void;
  /** Optional: what a pointer or the keyboard did on the canvas, while the state says it takes one. */
  pointer?(event: CanvasPointer, gesture: {readonly timeStamp: number}): void;
}
/**
 * What a pointer did on a canvas: `x` and `y` in CSS pixels from its top left,
 * also where a held press has left it. The keyboard is one too, whose `id` is −1.
 */
export interface CanvasPointer {
  readonly type: 'down' | 'move' | 'up' | 'cancel';
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly pressed: boolean;
  readonly pressure: number;
  readonly kind: 'mouse' | 'touch' | 'pen' | 'keyboard';
  readonly shift: boolean;
}
/** What a `CanvasBinding`'s `snapshot()` gives to draw: `label`, `error`, `disabled`, and `pointer` where the drawing takes presses. */
export interface CanvasState { label?: string; error?: string; disabled?: boolean; pointer?: boolean }
/** The binding `mountCanvas` takes: `snapshot()` and `surface()`, and `subscribe()` to hear it change. */
export interface CanvasBinding extends Subscribable {
  snapshot(): CanvasState;
  /** What the canvas is lent to now; a new one is given a new canvas. */
  surface(): CanvasSurface | undefined;
}

/**
 * A canvas lent to a drawing (DEC-146): it fills the control, is handed to
 * the binding's surface, and asks for a frame each time the page draws one.
 * A surface is given its own canvas element, which it may take off the page
 * once; a new surface is given a new one. A screen reader hears its label, and
 * with it what went wrong.
 *
 * Where its state says `pointer` it is a button, and what is done on it is
 * handed to the surface: by a mouse, by fingers, whose touch does not scroll
 * the page there, by a pen, and by the keyboard, whose arrow keys move a point
 * over it (Shift: farther) and whose Space or Enter presses there for as long
 * as it is held. Otherwise it takes no input.
 */
export function mountCanvas(host: HTMLElement | ShadowRoot, binding: CanvasBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('canvas', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    const view = document.defaultView;
    let canvas: HTMLCanvasElement | undefined, lent: {surface: CanvasSurface; release: () => void} | undefined;
    let frame = 0;
    const measure = () => ({width: Math.max(1, Math.round(root.clientWidth || 192)), height: Math.max(1, Math.round(root.clientHeight || 96)), ratio: view?.devicePixelRatio || 1});
    const lend = () => {
      const surface = binding.surface();
      if (surface === lent?.surface) return;
      lent?.release();
      lent = undefined;
      canvas?.remove();
      canvas = undefined;
      if (!surface) return;
      // A canvas goes off the page once: each surface has one of its own.
      canvas = document.createElement('canvas');
      canvas.className = 'wui-control__canvas';
      setParts(canvas, 'canvas-area');
      canvas.setAttribute('aria-hidden', 'true');
      root.append(canvas);
      try { lent = {surface, release: surface.attach(canvas, measure())}; } catch (error) { report(error); }
    };
    const tick = () => {
      frame = view?.requestAnimationFrame?.(tick) ?? 0;
      try { lent?.surface.frame(); } catch (error) { report(error); }
    };
    frame = view?.requestAnimationFrame?.(tick) ?? 0;
    const Observer = view?.ResizeObserver;
    const resize = () => { try { lent?.surface.resize(measure()); } catch (error) { report(error); } };
    const observer = Observer ? new Observer(resize) : undefined;
    observer?.observe(root);
    const releaseRatio = onPixelRatioChange(root, resize);
    const pressed = new Map<number, CanvasPointer>();
    const takes = (): boolean => { const state = binding.snapshot(); return state.pointer === true && state.disabled !== true && typeof lent?.surface.pointer === 'function'; };
    const say = (what: Omit<CanvasPointer, 'pressed'>, gesture: {readonly timeStamp: number}): void => {
      const holds = what.type === 'down' || (what.type === 'move' && pressed.has(what.id));
      const said: CanvasPointer = {...what, pressed: holds, pressure: holds ? what.pressure || 0.5 : 0};
      if (holds) pressed.set(said.id, said); else pressed.delete(said.id);
      try { lent?.surface.pointer?.(said, gesture); } catch (error) { report(error); }
    };
    const now = () => ({timeStamp: view?.performance?.now?.() ?? 0});
    /** What hears each finger leave. */
    const lifts = new Map<number, () => void>();
    const tell = (type: CanvasPointer['type'], event: PointerEvent): void => {
      const box = (canvas ?? root).getBoundingClientRect(), size = measure();
      say({type, id: event.pointerId, x: box.width > 0 ? (event.clientX - box.left) / box.width * size.width : 0, y: box.height > 0 ? (event.clientY - box.top) / box.height * size.height : 0,
        pressure: event.pressure, kind: event.pointerType === 'touch' || event.pointerType === 'pen' ? event.pointerType : 'mouse', shift: event.shiftKey === true}, event);
    };
    root.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !takes()) return;
      for (const last of [...pressed.values()]) {
        if (!endsEarlier(event, {pointerId: last.id, pointerType: last.kind})) continue;
        lifts.get(last.id)?.();
        lifts.delete(last.id);
        say({...last, type: 'cancel'}, event);
      }
      try { root.setPointerCapture?.(event.pointerId); } catch { /* A synthetic press needs no capture. */ }
      lifts.get(event.pointerId)?.();
      lifts.set(event.pointerId, followLift(root, event.pointerId, (left, lifted) => {
        lifts.delete(left.pointerId);
        const last = pressed.get(left.pointerId);
        if (!last) return;
        // A press that is taken away ends where it last was.
        if (lifted) tell('up', left); else say({...last, type: 'cancel'}, left);
      }));
      tell('down', event);
    });
    root.addEventListener('pointermove', event => { if (takes() && (pressed.has(event.pointerId) || event.pointerType !== 'touch')) tell('move', event); });
    selectNothing(root, () => pressed.size > 0);
    // The keyboard's point, in parts of the drawing: a mark shows it while the keyboard is on the control.
    const mark = document.createElement('div');
    mark.className = 'wui-control__dot';
    setParts(mark, 'dot canvas-point');
    mark.hidden = true;
    root.append(mark);
    let x = 0.5, y = 0.5;
    const point = (type: CanvasPointer['type'], gesture: Gesture): void => {
      const {width, height} = measure();
      mark.style.setProperty('--wui-point-x', `${at(x)}%`); mark.style.setProperty('--wui-point-y', `${at(y)}%`);
      // Pointer Events keeps the id −1 for what no pointing device does.
      say({type, id: -1, x: Math.min(width - 1, x * width), y: Math.min(height - 1, y * height), pressure: 0, kind: 'keyboard', shift: gesture.shiftKey === true}, gesture);
      mark.dataset.active = String(pressed.has(-1));
    };
    root.addEventListener('keydown', event => {
      // With Command, Control or Alt a key is the browser's or the system's.
      if (!takes() || event.altKey || event.ctrlKey || event.metaKey) return;
      const step = event.shiftKey ? 0.1 : 0.01;
      const move = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[event.key];
      if (!move) return;
      event.preventDefault();
      mark.hidden = false;
      x = round(unit(x + move[0]!)); y = round(unit(y + move[1]!));
      point('move', event);
    });
    const hold = holdTogether(gesture => point('down', gesture), gesture => { if (pressed.has(-1)) point(gesture ? 'up' : 'cancel', gesture ?? now()); });
    const presses = followPresses(root, event => {
      if (!takes()) return undefined;
      if (event.type === 'keydown') mark.hidden = false;
      return hold(event);
    });
    root.addEventListener('focus', () => { mark.hidden = root.matches?.(':focus-visible') !== true; });
    root.addEventListener('blur', () => { mark.hidden = true; });
    /** Let go of whatever holds the drawing. */
    const letGo = (): void => {
      presses.letGo();
      for (const stop of lifts.values()) stop();
      lifts.clear();
      for (const last of [...pressed.values()]) say({...last, type: 'cancel'}, now());
    };
    const paint = () => {
      const state = binding.snapshot();
      if (binding.surface() !== lent?.surface || state.pointer !== true || state.disabled === true) letGo();
      lend();
      root.dataset.disabled = String(state.disabled === true);
      root.style.touchAction = takes() ? 'none' : '';
      if (takes()) root.tabIndex = 0; else { root.removeAttribute('tabindex'); mark.hidden = true; }
      root.setAttribute('role', state.pointer === true ? 'button' : 'img');
      if (state.pointer === true) root.setAttribute('aria-disabled', String(state.disabled === true)); else root.removeAttribute('aria-disabled');
      root.setAttribute('aria-label', state.error ? `${options.label ?? 'Canvas'}: ${state.error}` : state.label ?? options.label ?? 'Canvas');
      if (state.error) root.dataset.error = 'true'; else delete root.dataset.error;
    };
    return {paint, destroy: () => {
      if (frame) view?.cancelAnimationFrame?.(frame);
      observer?.disconnect();
      releaseRatio();
      letGo();
      presses.stop();
      lent?.release();
      lent = undefined;
      canvas?.remove();
    }};
  });
}

// --- matrix -------------------------------------------------------------------------

/** What a `MatrixBinding`'s `snapshot()` gives to draw: `columns`, `rows`, `cells` and `disabled`. */
export interface MatrixState { columns: number; rows: number; cells: readonly number[]; disabled?: boolean }
/** The binding `mountMatrix` takes: `snapshot()` and `setCell()`, and `subscribe()` to hear it change. */
export interface MatrixBinding extends Subscribable { snapshot(): MatrixState; setCell(column: number, row: number, on: boolean): unknown }

/** A routing grid of square cells; a pressed cell is on. Arrow keys move between cells. */
export function mountMatrix(host: HTMLElement | ShadowRoot, binding: MatrixBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('matrix', host, binding, options, (root, report) => {
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', options.label ?? 'Matrix');
    let buttons: HTMLButtonElement[] = [];
    let shape = '';
    let focus = 0;
    const paint = () => {
      const state = binding.snapshot();
      const columns = Math.max(1, Math.trunc(state.columns)), rows = Math.max(1, Math.trunc(state.rows));
      if (shape !== `${columns}x${rows}`) {
        shape = `${columns}x${rows}`;
        root.style.gridTemplateColumns = options.fill ? `repeat(${columns}, minmax(0, 1fr))` : `repeat(${columns}, auto)`;
        buttons = Array.from({length: columns * rows}, (_, index) => {
          const column = index % columns, row = Math.floor(index / columns);
          const button = cell(root.ownerDocument, 'matrix', `Column ${column + 1}, row ${row + 1}`);
          button.addEventListener('click', () => command(report, () => binding.setCell(column, row, binding.snapshot().cells[index] !== 1)));
          button.addEventListener('focus', () => { focus = index; });
          button.addEventListener('keydown', event => {
            const move = {ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1]}[event.key];
            if (!move) return;
            event.preventDefault();
            const nextColumn = Math.max(0, Math.min(columns - 1, column + move[0]!)), nextRow = Math.max(0, Math.min(rows - 1, row + move[1]!));
            buttons[nextRow * columns + nextColumn]?.focus();
          });
          return button;
        });
        root.replaceChildren(...buttons);
        focus = Math.min(focus, buttons.length - 1);
      }
      buttons.forEach((button, index) => {
        button.setAttribute('aria-pressed', String(state.cells[index] === 1));
        button.disabled = state.disabled === true;
        button.tabIndex = index === focus ? 0 : -1;
      });
    };
    return {paint};
  });
}

// --- preset grid -----------------------------------------------------------------

/** What a `PresetGridBinding`'s `snapshot()` gives to draw: `count`, `stored`, `current` and `disabled`. */
export interface PresetGridState { count: number; stored: readonly number[]; current: number; disabled?: boolean }
/** The binding `mountPresetGrid` takes: `snapshot()`, `recall()`, `store()` and `clear()`, and `subscribe()` to hear it change. */
export interface PresetGridBinding extends Subscribable {
  snapshot(): PresetGridState;
  /** Recall a stored slot (1-based). */
  recall(slot: number): unknown;
  /** Store the current values in a slot. */
  store(slot: number): unknown;
  /** Optional: empty a slot. */
  clear?(slot: number): unknown;
}

/**
 * A grid of preset slots. Click recalls a stored slot; Shift-click (or
 * Shift+Enter) stores into any slot; Alt-click (or Delete) clears one. A
 * stored slot's number is in ink with a short line under it; the current one
 * is inverted.
 */
export function mountPresetGrid(host: HTMLElement | ShadowRoot, binding: PresetGridBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('preset', host, binding, options, (root, report) => {
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', options.label ?? 'Presets');
    let cells: HTMLButtonElement[] = [];
    let focus = 0;
    const act = (slot: number, event: {shiftKey: boolean; altKey: boolean}) => {
      if (event.altKey) { if (binding.clear) command(report, () => binding.clear!(slot)); return; }
      if (event.shiftKey || !binding.snapshot().stored.includes(slot)) command(report, () => binding.store(slot));
      else command(report, () => binding.recall(slot));
    };
    const paint = () => {
      const state = binding.snapshot();
      const count = Math.max(1, Math.min(64, Math.trunc(state.count)));
      if (cells.length !== count) {
        cells = Array.from({length: count}, (_, index) => {
          const slot = index + 1;
          const button = cell(root.ownerDocument, 'preset', `Preset ${slot}`);
          button.textContent = String(slot);
          button.addEventListener('click', event => act(slot, event));
          button.addEventListener('focus', () => { focus = index; });
          button.addEventListener('keydown', event => {
            if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); act(slot, {shiftKey: false, altKey: true}); return; }
            if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); act(slot, {shiftKey: true, altKey: false}); return; }
            const move = {ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8}[event.key];
            if (move !== undefined) { event.preventDefault(); cells[Math.max(0, Math.min(cells.length - 1, index + move))]?.focus(); }
          });
          return button;
        });
        // Fewer than eight slots share the width between them when the grid fills its host.
        root.style.setProperty('--wui-preset-columns', String(Math.min(8, count)));
        root.replaceChildren(...cells);
      }
      cells.forEach((button, index) => {
        const slot = index + 1;
        const stored = state.stored.includes(slot);
        button.dataset.stored = String(stored);
        button.setAttribute('aria-pressed', String(state.current === slot));
        button.setAttribute('aria-label', `Preset ${slot}${stored ? ', stored' : ', empty'}`);
        button.disabled = state.disabled === true;
        button.tabIndex = index === focus ? 0 : -1;
      });
    };
    return {paint};
  });
}

// --- nodes (interpolation pad) ---------------------------------------------------

/** What a `NodesBinding`'s `snapshot()` gives to draw: `nodes`, `cursor`, `weights` and `disabled`. */
export interface NodesState {
  /** Node centres and reach on the unit square. */
  nodes: readonly {x: number; y: number; radius: number}[];
  cursor: {x: number; y: number};
  /** Each node's current weight, for the readout. */
  weights?: readonly number[];
  disabled?: boolean;
}
/** The binding `mountNodes` takes: `snapshot()`, `setCursor()` and `moveNode()`, and `subscribe()` to hear it change. */
export interface NodesBinding extends Subscribable {
  snapshot(): NodesState;
  setCursor(x: number, y: number): unknown;
  /** Optional: move a node. Without it nodes stay put. */
  moveNode?(index: number, x: number, y: number): unknown;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * An interpolation pad: a ring for each node's reach, filled as far as the
 * cursor draws on it, a line from the cursor to each node as dark as its
 * share, and a square cursor (DEC-177). Drag the cursor (or use the arrow
 * keys) to blend; with `moveNode`, Shift-drag a node to move it. Weights are
 * read back from the binding.
 */
export function mountNodes(host: HTMLElement | ShadowRoot, binding: NodesBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('nodes', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    const pad = document.createElement('div');
    pad.className = 'wui-control__pad';
    setParts(pad, 'pad nodes-pad');
    pad.tabIndex = 0;
    pad.setAttribute('role', 'slider');
    pad.dataset.valueTag = '';
    pad.setAttribute('aria-label', options.label ?? 'Interpolation');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    // The grid in quarters, dotted; a line from the cursor to each node it draws on, as dark as it draws (DEC-177).
    const grid = document.createElementNS(SVG_NS, 'g');
    grid.setAttribute('class', 'wui-control__plot-grid');
    grid.setAttribute('part', 'grid nodes-grid');
    for (const place of ['25', '50', '75']) {
      for (const [x1, y1, x2, y2] of [[place, '0', place, '100'], ['0', place, '100', place]]) {
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', x1!); line.setAttribute('y1', y1!); line.setAttribute('x2', x2!); line.setAttribute('y2', y2!);
        grid.append(line);
      }
    }
    const linkLayer = document.createElementNS(SVG_NS, 'g');
    const cursorLayer = document.createElementNS(SVG_NS, 'g');
    const horizontal = document.createElementNS(SVG_NS, 'line'), vertical = document.createElementNS(SVG_NS, 'line');
    cursorLayer.append(horizontal, vertical);
    cursorLayer.setAttribute('class', 'wui-control__cursor');
    cursorLayer.setAttribute('part', 'cursor nodes-cursor');
    svg.append(grid, cursorLayer, linkLayer);
    const ringLayer = document.createElement('div');
    ringLayer.className = 'wui-control__nodes';
    setParts(ringLayer, 'nodes nodes-nodes');
    const handle = document.createElement('div');
    handle.className = 'wui-control__dot';
    handle.dataset.dot = 'puck';
    setParts(handle, 'dot nodes-point');
    pad.append(ringLayer, svg, handle);
    root.append(pad);
    const tag = valueTag(pad, 'nodes');
    let rings: HTMLElement[] = [];
    let links: SVGLineElement[] = [];
    let dragged = false;
    let focused = false;
    const point = (event: PointerEvent) => {
      const rect = pad.getBoundingClientRect();
      return {x: Math.min(1, Math.max(0, (event.clientX - rect.left) / (rect.width || 1))), y: Math.min(1, Math.max(0, (event.clientY - rect.top) / (rect.height || 1)))};
    };
    const drag = followDrag(pad, press => {
      const {nodes, disabled} = binding.snapshot();
      if (disabled) return undefined;
      const at = point(press);
      const hit = press.shiftKey && binding.moveNode ? nodes.findIndex(node => Math.hypot(node.x - at.x, node.y - at.y) < 0.06) : -1;
      dragged = true;
      if (hit < 0) command(report, () => binding.setCursor(at.x, at.y));
      return {
        move: event => {
          const {x, y} = point(event);
          command(report, () => hit < 0 ? binding.setCursor(x, y) : binding.moveNode!(hit, x, y));
        },
        end: () => { dragged = false; paint(); },
      };
    });
    pad.addEventListener('focus', () => { focused = pad.matches?.(':focus-visible') === true; paint(); });
    pad.addEventListener('blur', () => { focused = false; paint(); });
    pad.addEventListener('keydown', event => {
      const step = event.shiftKey ? 0.1 : 0.02;
      const move = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[event.key];
      const {cursor, disabled} = binding.snapshot();
      if (!move || disabled) return;
      event.preventDefault();
      command(report, () => binding.setCursor(Math.min(1, Math.max(0, cursor.x + move[0]!)), Math.min(1, Math.max(0, cursor.y + move[1]!))));
    });
    const paint = () => {
      const state = binding.snapshot();
      if (state.disabled) drag.letGo();
      if (rings.length !== state.nodes.length) {
        rings = state.nodes.map(() => {
          const ring = document.createElement('div');
          ring.className = 'wui-control__node';
          setParts(ring, 'node nodes-node');
          return ring;
        });
        links = state.nodes.map(() => {
          const link = document.createElementNS(SVG_NS, 'line');
          link.setAttribute('class', 'wui-control__link');
          link.setAttribute('part', 'link nodes-link');
          return link;
        });
        ringLayer.replaceChildren(...rings);
        linkLayer.replaceChildren(...links);
      }
      const x = state.cursor.x * 100, y = state.cursor.y * 100;
      state.nodes.forEach((node, index) => {
        const weight = Math.min(1, Math.max(0, state.weights?.[index] ?? 0));
        const ring = rings[index]!;
        ring.style.left = `${node.x * 100}%`;
        ring.style.top = `${node.y * 100}%`;
        ring.style.setProperty('--wui-node-reach', String(Math.max(0, node.radius)));
        ring.style.setProperty('--wui-node-weight', String(Math.round(weight * 1000) / 1000));
        ring.dataset.near = String(weight > 0.01);
        const link = links[index]!;
        link.setAttribute('x1', String(x)); link.setAttribute('y1', String(y));
        link.setAttribute('x2', String(node.x * 100)); link.setAttribute('y2', String(node.y * 100));
        link.style.strokeOpacity = String(Math.round(weight * 1000) / 1000);
      });
      horizontal.setAttribute('x1', '0'); horizontal.setAttribute('x2', '100'); horizontal.setAttribute('y1', String(y)); horizontal.setAttribute('y2', String(y));
      vertical.setAttribute('y1', '0'); vertical.setAttribute('y2', '100'); vertical.setAttribute('x1', String(x)); vertical.setAttribute('x2', String(x));
      handle.style.left = `${x}%`; handle.style.top = `${y}%`;
      const shares = (state.weights ?? []).map((weight, index) => ({index, weight})).filter(({weight}) => weight >= 0.01);
      if ((dragged || focused) && shares.length) tag.show(state.cursor.x, 1 - state.cursor.y, shares.map(({index, weight}) => `${index + 1}·${Math.round(weight * 100)}`).join('  '));
      else tag.hide();
      const weights = (state.weights ?? []).map((weight, index) => `node ${index + 1} ${Math.round(weight * 100)}%`).join(', ');
      pad.setAttribute('aria-valuetext', `x ${Math.round(state.cursor.x * 100)}%, y ${Math.round(state.cursor.y * 100)}%${weights ? `; ${weights}` : ''}`);
      pad.setAttribute('aria-disabled', String(state.disabled === true));
    };
    return {paint, destroy: drag.stop};
  });
}

// --- drawn controls: a curve, a pad and a wavetable (DEC-105) ---------------------------------

/** A plot a drawn control paints in: the frame, the area inside it that keeps clear of the frame, and an SVG over that area. */
function plot(root: HTMLElement, kind: string, label: string): {frame: HTMLElement; area: HTMLElement; svg: SVGSVGElement} {
  const document = root.ownerDocument;
  const frame = document.createElement('div');
  frame.className = 'wui-control__plot';
  setParts(frame, `plot ${kind}-plot`);
  frame.tabIndex = 0;
  frame.setAttribute('aria-label', label);
  const area = document.createElement('div');
  area.className = 'wui-control__plot-area';
  setParts(area, `area ${kind}-area`);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  area.append(svg);
  frame.append(area);
  root.append(frame);
  return {frame, area, svg};
}

const shape = (svg: SVGSVGElement, tag: 'path' | 'line' | 'rect' | 'g', className: string, parts: string): SVGElement => {
  const node = svg.ownerDocument.createElementNS(SVG_NS, tag);
  node.setAttribute('class', className);
  node.setAttribute('part', parts);
  svg.append(node);
  return node;
};

/** Two decimals, the figures a value tag shows. */
const figure = (value: number): string => (Math.round(value * 100) / 100).toFixed(2);

/**
 * The value tag of a drawn control (DEC-177): the value of what is hovered,
 * focused or dragged, by its handle — above it, or below it near the top,
 * and kept inside the plot at either side. `x` and `y` are places on the
 * unit square, `y` up.
 */
function valueTag(area: HTMLElement, kind: string): {show(x: number, y: number, text: string): void; hide(): void} {
  const tag = area.ownerDocument.createElement('div');
  tag.className = 'wui-control__tag';
  setParts(tag, `tag ${kind}-tag`);
  tag.setAttribute('aria-hidden', 'true');
  tag.hidden = true;
  area.append(tag);
  return {
    show(x, y, text) {
      tag.textContent = text;
      tag.style.left = `${at(unit(x))}%`;
      tag.style.top = `${at(1 - unit(y))}%`;
      // A flush plot is cut at its sides, and a narrow one has little room for half a tag.
      const side = area.parentElement?.dataset.flush ? 0.3 : 0.2;
      tag.dataset.align = x < side ? 'start' : x > 1 - side ? 'end' : 'center';
      tag.dataset.place = y > 0.72 ? 'below' : 'above';
      tag.hidden = false;
    },
    hide() { tag.hidden = true; },
  };
}

/** Dotted guides from a handle to the left and the bottom of the plot, shown while it is taken (DEC-177). */
function plotGuides(svg: SVGSVGElement, kind: string): {show(x: number, y: number): void; hide(): void} {
  const group = shape(svg, 'g', 'wui-control__plot-guides', `guide ${kind}-guide`);
  const across = svg.ownerDocument.createElementNS(SVG_NS, 'line'), down = svg.ownerDocument.createElementNS(SVG_NS, 'line');
  group.append(across, down);
  group.setAttribute('visibility', 'hidden');
  return {
    show(x, y) {
      const left = at(unit(x)), top = at(1 - unit(y));
      across.setAttribute('x1', '0'); across.setAttribute('x2', left); across.setAttribute('y1', top); across.setAttribute('y2', top);
      down.setAttribute('x1', left); down.setAttribute('x2', left); down.setAttribute('y1', top); down.setAttribute('y2', '100');
      group.setAttribute('visibility', 'visible');
    },
    hide() { group.setAttribute('visibility', 'hidden'); },
  };
}

/** A point's place in an area, 0 to 1 along and 0 to 1 up, from a pointer event. */
const placeIn = (area: HTMLElement, event: {clientX: number; clientY: number}): {x: number; y: number} => {
  const rect = area.getBoundingClientRect();
  // To a ten-thousandth: finer than a pixel of any plot, and a number that is saved as it reads.
  const fine = (value: number) => Math.round(unit(value) * 10000) / 10000;
  return {x: fine((event.clientX - rect.left) / (rect.width || 1)), y: fine(1 - (event.clientY - rect.top) / (rect.height || 1))};
};
const unit = (value: number): number => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
const at = (value: number): string => String(Math.round(value * 10000) / 100);

/** Ask `draw` once a frame while it answers true; `start()` begins again after a change. */
function eachFrame(root: HTMLElement, draw: () => boolean, report: (error: unknown) => void): {start(): void; stop(): void} {
  const view = root.ownerDocument.defaultView;
  let frame = 0, stopped = false;
  const tick = (): void => {
    frame = 0;
    if (stopped) return;
    let again = false;
    try { again = draw(); } catch (error) { report(error); }
    if (again && typeof view?.requestAnimationFrame === 'function') frame = view.requestAnimationFrame(tick);
  };
  return {
    start: () => { if (!frame && !stopped) tick(); },
    stop: () => { stopped = true; if (frame) view?.cancelAnimationFrame?.(frame); frame = 0; },
  };
}

// --- curve ----------------------------------------------------------------------------

/** One point of a drawn curve: its place on the unit square, and how the segment that leaves it is bent, −1 to 1. */
export interface CurvePointState { x: number; y: number; bend?: number }
/** What a `CurveBinding`'s `snapshot()` gives to draw: `points`, `most` and `disabled`. */
export interface CurveState {
  /** The points in order of `x`, the first at 0 and the last at 1. */
  points: readonly CurvePointState[];
  /** The most points the curve may hold; no point is added past it. Defaults to 64. */
  most?: number;
  disabled?: boolean;
}
/** The binding `mountCurve` takes: `snapshot()`, `setPoints()` and `phase()`, and `subscribe()` to hear it change. */
export interface CurveBinding extends Subscribable {
  snapshot(): CurveState;
  /** Replace the curve: every edit is one call with all of its points. */
  setPoints(points: CurvePointState[]): unknown;
  /** Optional: where something that plays the curve as a cycle is now, 0 to 1; read once a frame while it answers. */
  phase?(): number | undefined;
}
/** Options of `mountCurve`: those of `ControlOptions`, and `columns`, `rows` and `flush`. */
export interface CurveOptions extends ControlOptions {
  /** How many divisions the grid has along and up; a point dragged with Shift held lands on a line. Defaults to 4 and 2. */
  columns?: number;
  rows?: number;
  /** Run the curve to both sides of its box, in line with a timeline over it. The handle at either end is cut in half. Defaults to false. */
  flush?: boolean;
}

/** How far along a bent segment the level has come at `part` of its length: the curve a bend of −1 to 1 gives. */
export function curveBend(part: number, bend: number): number {
  return bendAt(part, bend);
}

/**
 * A curve that is drawn: points joined in order, each segment straight or
 * bent. Drag a point to move it — Shift lands it on the grid — and the dot
 * in the middle of a segment to bend it; double-click the surface to add a
 * point, and a point to take it out. The ends stay at the ends.
 */
export function mountCurve(host: HTMLElement | ShadowRoot, binding: CurveBinding, options: CurveOptions = {}): ControlHandle {
  return mountControl('curve', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    const {frame, area, svg} = plot(root, 'curve', options.label ?? 'Curve');
    frame.setAttribute('role', 'group');
    if (options.flush) frame.dataset.flush = 'true';
    const columns = Math.max(1, Math.round(options.columns ?? 4)), rows = Math.max(1, Math.round(options.rows ?? 2));
    const grid = shape(svg, 'g', 'wui-control__plot-grid', 'grid curve-grid');
    for (let index = 1; index < columns; index++) { const line = document.createElementNS(SVG_NS, 'line'); line.setAttribute('x1', at(index / columns)); line.setAttribute('x2', at(index / columns)); line.setAttribute('y1', '0'); line.setAttribute('y2', '100'); grid.append(line); }
    for (let index = 1; index < rows; index++) { const line = document.createElementNS(SVG_NS, 'line'); line.setAttribute('y1', at(index / rows)); line.setAttribute('y2', at(index / rows)); line.setAttribute('x1', '0'); line.setAttribute('x2', '100'); grid.append(line); }
    const fill = shape(svg, 'path', 'wui-control__plot-fill', 'fill curve-fill');
    const line = shape(svg, 'path', 'wui-control__plot-line', 'line curve-line');
    const cursor = shape(svg, 'line', 'wui-control__plot-cursor', 'cursor curve-cursor');
    cursor.setAttribute('y1', '0'); cursor.setAttribute('y2', '100');
    const guides = plotGuides(svg, 'curve');
    // Where something plays the curve now: a square that rides the line (DEC-177).
    const head = document.createElement('div');
    head.className = 'wui-control__head';
    setParts(head, 'head curve-head');
    head.hidden = true;
    area.append(head);
    const tag = valueTag(area, 'curve');
    let points: HTMLElement[] = [], bends: HTMLElement[] = [];
    /** One for each point and each bend. */
    const drags: Following[] = [];
    const stopDrags = (): void => { for (const drag of drags.splice(0)) drag.stop(); };
    /** The handle that is dragged, hovered or focused, in that order: its value is shown by it. */
    type Hot = {kind: 'point' | 'bend'; index: number};
    let active: Hot | undefined, hover: Hot | undefined, focused: Hot | undefined;
    const read = (): CurvePointState[] => binding.snapshot().points.map(point => ({x: unit(point.x), y: unit(point.y), bend: Math.min(1, Math.max(-1, finite(point.bend)))}));
    const write = (next: CurvePointState[]) => command(report, () => binding.setPoints(next));
    const off = () => binding.snapshot().disabled === true;
    const snap = (value: number, divisions: number) => Math.round(value * divisions * 2) / (divisions * 2);
    const showHot = (): void => {
      const hot = active ?? hover ?? focused, now = read();
      const point = hot ? now[hot.index] : undefined;
      if (!hot || !point) { tag.hide(); guides.hide(); return; }
      if (hot.kind === 'point') {
        tag.show(point.x, point.y, `${figure(point.x)}  ${figure(point.y)}`);
        guides.show(point.x, point.y);
        return;
      }
      const next = now[hot.index + 1];
      if (!next) { tag.hide(); guides.hide(); return; }
      const bend = point.bend ?? 0;
      tag.show((point.x + next.x) / 2, point.y + (next.y - point.y) * curveBend(0.5, bend), `bend ${bend > 0 ? '+' : ''}${figure(bend)}`);
      guides.hide();
    };

    const dot = (kind: 'point' | 'bend', index: number): HTMLElement => {
      const node = document.createElement('div');
      node.className = 'wui-control__dot';
      node.dataset.dot = kind;
      setParts(node, `dot curve-${kind}`);
      node.tabIndex = 0;
      node.dataset.valueTag = '';
      node.setAttribute('role', 'slider');
      const same = (hot: Hot | undefined) => hot?.kind === kind && hot.index === index;
      node.addEventListener('pointerenter', () => { hover = {kind, index}; showHot(); });
      node.addEventListener('pointerleave', () => { if (same(hover)) hover = undefined; showHot(); });
      node.addEventListener('focus', () => { focused = node.matches?.(':focus-visible') ? {kind, index} : undefined; showHot(); });
      node.addEventListener('blur', () => { if (same(focused)) focused = undefined; showHot(); });
      drags.push(followDrag(node, press => {
        if (off()) return undefined;
        press.stopPropagation();
        const from = read()[index]?.bend ?? 0;
        active = {kind, index};
        node.dataset.active = 'true';
        showHot();
        return {
          move: event => {
            const now = read(), point = now[index];
            if (!point) return;
            if (kind === 'bend') {
              const next = now[index + 1];
              if (!next) return;
              // Up bulges the segment up: early for a rise, late for a fall.
              const rise = next.y >= point.y ? -1 : 1;
              now[index] = {...point, bend: Math.min(1, Math.max(-1, from + rise * (press.clientY - event.clientY) / 60))};
            } else {
              const where = placeIn(area, event);
              const low = index === 0 ? 0 : now[index - 1]!.x, high = index === now.length - 1 ? 1 : now[index + 1]!.x;
              const x = index === 0 ? 0 : index === now.length - 1 ? 1 : Math.min(high, Math.max(low, event.shiftKey ? snap(where.x, columns) : where.x));
              now[index] = {...point, x, y: event.shiftKey ? snap(where.y, rows) : where.y};
            }
            write(now);
          },
          end: () => {
            delete node.dataset.active;
            if (same(active)) active = undefined;
            showHot();
          },
        };
      }));
      node.addEventListener('dblclick', event => {
        event.stopPropagation();
        if (off()) return;
        const now = read();
        if (kind === 'bend') { if (now[index]) { now[index] = {...now[index]!, bend: 0}; write(now); } return; }
        if (index === 0 || index === now.length - 1) return;
        now.splice(index, 1);
        write(now);
      });
      node.addEventListener('keydown', event => {
        if (off()) return;
        const now = read(), point = now[index];
        if (!point) return;
        const step = event.shiftKey ? 0.1 : 0.01;
        if (kind === 'bend') {
          const move = {ArrowUp: 0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowLeft: -0.1}[event.key];
          if (move === undefined && event.key !== 'Home') return;
          event.preventDefault();
          now[index] = {...point, bend: move === undefined ? 0 : Math.min(1, Math.max(-1, Math.round(((point.bend ?? 0) + move) * 10) / 10))};
          write(now);
          return;
        }
        if (event.key === 'Delete' || event.key === 'Backspace') {
          if (index === 0 || index === now.length - 1) return;
          event.preventDefault();
          now.splice(index, 1);
          write(now);
          points[Math.min(index, now.length - 1)]?.focus();
          return;
        }
        if (event.key === 'Enter') {
          // A point halfway to the next, on the line as it is drawn.
          const next = now[index + 1];
          if (!next || now.length >= (binding.snapshot().most ?? 64)) return;
          event.preventDefault();
          now.splice(index + 1, 0, {x: (point.x + next.x) / 2, y: point.y + (next.y - point.y) * curveBend(0.5, point.bend ?? 0), bend: 0});
          write(now);
          return;
        }
        const move = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]}[event.key];
        if (!move) return;
        event.preventDefault();
        const low = index === 0 ? 0 : now[index - 1]!.x, high = index === now.length - 1 ? 1 : now[index + 1]!.x;
        const x = index === 0 ? 0 : index === now.length - 1 ? 1 : Math.min(high, Math.max(low, point.x + move[0]!));
        now[index] = {...point, x, y: unit(point.y + move[1]!)};
        write(now);
      });
      return node;
    };
    frame.addEventListener('dblclick', event => {
      if (off()) return;
      const now = read();
      if (now.length >= (binding.snapshot().most ?? 64)) return;
      const where = placeIn(area, event);
      const index = now.findIndex(point => point.x > where.x);
      now.splice(index < 0 ? now.length - 1 : index, 0, {x: where.x, y: where.y, bend: 0});
      write(now);
    });

    const follow = eachFrame(root, () => {
      const phase = binding.phase?.();
      if (phase === undefined || !Number.isFinite(phase)) { cursor.setAttribute('visibility', 'hidden'); head.hidden = true; return false; }
      const x = unit(phase);
      cursor.setAttribute('visibility', 'visible');
      cursor.setAttribute('x1', at(x)); cursor.setAttribute('x2', at(x));
      head.hidden = false;
      head.style.left = `${at(x)}%`; head.style.top = `${at(1 - curveLevel(read(), x))}%`;
      return true;
    }, report);

    const paint = () => {
      const state = binding.snapshot(), now = read();
      frame.setAttribute('aria-disabled', String(state.disabled === true));
      if (state.disabled) for (const drag of drags) drag.letGo();
      if (points.length !== now.length) {
        stopDrags();
        const taken = focusedIn(root) as HTMLElement, point = points.indexOf(taken), bend = bends.indexOf(taken);
        for (const node of [...points, ...bends]) node.remove();
        active = hover = focused = undefined;
        points = now.map((_, index) => dot('point', index));
        bends = now.slice(0, -1).map((_, index) => dot('bend', index));
        // The bends first: a point over a bend is the one that is taken; the tag over both.
        area.insertBefore(head, null);
        area.append(...bends, ...points);
        tag.hide();
        // The keys go on where they were.
        (point >= 0 ? points[Math.min(point, points.length - 1)] : bend >= 0 ? bends[Math.min(bend, bends.length - 1)] : undefined)?.focus({preventScroll: true});
      }
      let path = '';
      now.forEach((point, index) => {
        path += `${index ? 'L' : 'M'}${at(point.x)} ${at(1 - point.y)}`;
        const next = now[index + 1];
        if (!next) return;
        const bend = point.bend ?? 0;
        if (bend && next.x > point.x) for (let step = 1; step < 16; step++) path += `L${at(point.x + (next.x - point.x) * step / 16)} ${at(1 - (point.y + (next.y - point.y) * curveBend(step / 16, bend)))}`;
      });
      line.setAttribute('d', path);
      fill.setAttribute('d', path ? `${path}L100 100L0 100Z` : '');
      now.forEach((point, index) => {
        const node = points[index]!;
        node.style.left = `${at(point.x)}%`; node.style.top = `${at(1 - point.y)}%`;
        node.setAttribute('aria-label', `Point ${index + 1} of ${now.length}`);
        node.setAttribute('aria-valuemin', '0'); node.setAttribute('aria-valuemax', '100'); node.setAttribute('aria-valuenow', String(Math.round(point.y * 100)));
        node.setAttribute('aria-valuetext', `${Math.round(point.x * 100)}% along, level ${Math.round(point.y * 100)}%`);
        node.setAttribute('aria-disabled', String(state.disabled === true));
        const bendNode = bends[index], next = now[index + 1];
        if (!bendNode || !next) return;
        const bend = point.bend ?? 0;
        bendNode.style.left = `${at((point.x + next.x) / 2)}%`; bendNode.style.top = `${at(1 - (point.y + (next.y - point.y) * curveBend(0.5, bend)))}%`;
        // A segment with no length along has nothing to bend.
        bendNode.hidden = !(next.x > point.x) || next.y === point.y;
        bendNode.setAttribute('aria-label', `Bend of segment ${index + 1}`);
        bendNode.setAttribute('aria-valuemin', '-100'); bendNode.setAttribute('aria-valuemax', '100'); bendNode.setAttribute('aria-valuenow', String(Math.round(bend * 100)));
        bendNode.setAttribute('aria-disabled', String(state.disabled === true));
      });
      showHot();
      follow.start();
    };
    return {paint, destroy: () => { stopDrags(); follow.stop(); }};
  });
}

/** The level of a drawn curve at `x`, 0 to 1 along: on the segment `x` falls in, as it is bent. */
function curveLevel(points: readonly CurvePointState[], x: number): number {
  if (!points.length) return 0;
  if (x <= points[0]!.x) return points[0]!.y;
  for (let index = 0; index < points.length - 1; index++) {
    const point = points[index]!, next = points[index + 1]!;
    if (x <= next.x) return next.x > point.x ? point.y + (next.y - point.y) * curveBend((x - point.x) / (next.x - point.x), point.bend ?? 0) : next.y;
  }
  return points[points.length - 1]!.y;
}

// --- pad ------------------------------------------------------------------------------

/** One direction of a pad: a value in a range, which may turn by ratio, and how far something else can carry it. */
export interface PadAxisState {
  value: number;
  min: number;
  max: number;
  scale?: 'linear' | 'logarithmic';
  /** Said in the pad's value text, with `unit`. */
  label?: string;
  unit?: string;
  /** The lowest and highest value its modulation can carry it to (DEC-104); the pad draws the reach. */
  modulation?: {min: number; max: number};
}
/** What a `PadBinding`'s `snapshot()` gives to draw: `x`, `y`, `trace` and `disabled`. */
export interface PadState {
  x: PadAxisState;
  y: PadAxisState;
  /** A line drawn under the point, such as a filter's response: places on the unit square, `x` along and `y` up. */
  trace?: readonly {x: number; y: number}[];
  disabled?: boolean;
}
/** The binding `mountPad` takes: `snapshot()`, `setValue()` and `live()`, and `subscribe()` to hear it change. */
export interface PadBinding extends Subscribable {
  snapshot(): PadState;
  setValue(x: number, y: number): unknown;
  /** Optional: where the two are now under their modulation; read once a frame while there is a reach to follow. */
  live?(): {x?: number; y?: number} | undefined;
  /**
   * Optional: the pad is pressed, after the point moved there, or let go. A
   * pointer holds it, as do Space and Enter, and a screen reader's press for
   * a moment. Disabled or destroyed, it is let go.
   */
  setPressed?(on: boolean): unknown;
}

const axisRatio = (axis: PadAxisState): boolean => axis.scale === 'logarithmic' && axis.min > 0 && axis.max > axis.min;
const axisPlace = (axis: PadAxisState, value: number): number => {
  if (!(axis.max > axis.min)) return 0;
  const bounded = Math.min(axis.max, Math.max(axis.min, value));
  return unit(axisRatio(axis) ? Math.log(bounded / axis.min) / Math.log(axis.max / axis.min) : (bounded - axis.min) / (axis.max - axis.min));
};
const axisValue = (axis: PadAxisState, place: number): number => axisRatio(axis) ? axis.min * Math.pow(axis.max / axis.min, unit(place)) : axis.min + unit(place) * (axis.max - axis.min);
const axisText = (axis: PadAxisState, fallback: string): string => `${axis.label || fallback} ${Number(finite(axis.value).toPrecision(4))}${axis.unit ? ` ${axis.unit}` : ''}`;

/**
 * A pad: one point that sets two values, the first along and the second up.
 * Press or drag anywhere to put the point there; the arrow keys move it.
 * With a `trace` it draws that line under the point, and with a modulation
 * the reach of each direction and where the two are now.
 */
export function mountPad(host: HTMLElement | ShadowRoot, binding: PadBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('pad', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    const {frame, area, svg} = plot(root, 'pad', options.label ?? 'Pad');
    frame.setAttribute('role', 'slider');
    frame.dataset.valueTag = '';
    frame.dataset.drag = 'any';
    const reach = shape(svg, 'rect', 'wui-control__plot-reach', 'reach pad-reach');
    const trace = shape(svg, 'path', 'wui-control__plot-line', 'trace pad-trace');
    // The grid in quarters, dotted, under everything the pad draws (DEC-177).
    const grid = shape(svg, 'g', 'wui-control__plot-grid', 'grid pad-grid');
    for (const place of [0.25, 0.5, 0.75]) {
      for (const [x1, y1, x2, y2] of [[place, 0, place, 1], [0, place, 1, place]] as const) {
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', at(x1)); line.setAttribute('y1', at(y1)); line.setAttribute('x2', at(x2)); line.setAttribute('y2', at(y2));
        grid.append(line);
      }
    }
    svg.prepend(grid);
    const cursor = shape(svg, 'g', 'wui-control__plot-cross', 'cursor pad-cursor');
    const across = document.createElementNS(SVG_NS, 'line'), up = document.createElementNS(SVG_NS, 'line');
    cursor.append(across, up);
    const live = document.createElement('div');
    live.className = 'wui-control__dot'; live.dataset.dot = 'live';
    setParts(live, 'dot pad-live');
    const point = document.createElement('div');
    point.className = 'wui-control__dot'; point.dataset.dot = 'puck';
    setParts(point, 'dot pad-point');
    area.append(live, point);
    const tag = valueTag(area, 'pad');
    let dragged = false;
    let focused = false;
    const amount = (axis: PadAxisState): string => `${Number(finite(axis.value).toPrecision(3))}${axis.unit ? ` ${axis.unit}` : ''}`;
    const showTag = (): void => {
      const state = binding.snapshot();
      if (!dragged && !focused) { tag.hide(); return; }
      tag.show(axisPlace(state.x, state.x.value), axisPlace(state.y, state.y.value), `${amount(state.x)}  ${amount(state.y)}`);
    };
    frame.addEventListener('focus', () => { focused = frame.matches?.(':focus-visible') === true; showTag(); });
    frame.addEventListener('blur', () => { focused = false; showTag(); });
    const put = (event: PointerEvent) => {
      const state = binding.snapshot(), where = placeIn(area, event);
      command(report, () => binding.setValue(axisValue(state.x, where.x), axisValue(state.y, where.y)));
    };
    const hold = holdTogether(() => command(report, () => binding.setPressed?.(true)), () => command(report, () => binding.setPressed?.(false)));
    const drag = followDrag(frame, press => {
      if (binding.snapshot().disabled) return undefined;
      dragged = true;
      put(press);
      const lift = hold(press);
      return {move: put, end: () => { dragged = false; lift?.(); showTag(); }};
    });
    // Where nobody is told of a press, the keys are the page's. A slider takes neither, so this one names them.
    const presses = binding.setPressed ? followPresses(frame, event => binding.snapshot().disabled ? undefined : hold(event)) : undefined;
    if (presses) frame.setAttribute('aria-keyshortcuts', 'Space Enter');
    frame.addEventListener('keydown', event => {
      const state = binding.snapshot();
      if (state.disabled) return;
      const step = event.shiftKey ? 0.1 : 0.01;
      const move = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]}[event.key];
      if (!move) return;
      event.preventDefault();
      command(report, () => binding.setValue(axisValue(state.x, axisPlace(state.x, state.x.value) + move[0]!), axisValue(state.y, axisPlace(state.y, state.y.value) + move[1]!)));
    });
    const follow = eachFrame(root, () => {
      const state = binding.snapshot();
      const now = (state.x.modulation || state.y.modulation) && typeof binding.live === 'function' ? binding.live() : undefined;
      if (!now || (now.x === undefined && now.y === undefined)) { live.hidden = true; return Boolean(state.x.modulation || state.y.modulation) && typeof binding.live === 'function'; }
      live.hidden = false;
      live.style.left = `${at(axisPlace(state.x, now.x ?? state.x.value))}%`;
      live.style.top = `${at(1 - axisPlace(state.y, now.y ?? state.y.value))}%`;
      return true;
    }, report);
    const paint = () => {
      const state = binding.snapshot();
      if (state.disabled) { drag.letGo(); presses?.letGo(); }
      const x = axisPlace(state.x, state.x.value), y = axisPlace(state.y, state.y.value);
      point.style.left = `${at(x)}%`; point.style.top = `${at(1 - y)}%`;
      across.setAttribute('x1', '0'); across.setAttribute('x2', '100'); across.setAttribute('y1', at(1 - y)); across.setAttribute('y2', at(1 - y));
      up.setAttribute('y1', '0'); up.setAttribute('y2', '100'); up.setAttribute('x1', at(x)); up.setAttribute('x2', at(x));
      const points = state.trace ?? [];
      trace.setAttribute('d', points.map((item, index) => `${index ? 'L' : 'M'}${at(unit(item.x))} ${at(1 - unit(item.y))}`).join(''));
      // The reach of each direction that is modulated; one that is not is as thin as the point.
      const span = (axis: PadAxisState, value: number): [number, number] => axis.modulation && axis.modulation.max > axis.modulation.min
        ? [axisPlace(axis, axis.modulation.min), axisPlace(axis, axis.modulation.max)] : [value, value];
      const [left, right] = span(state.x, x), [low, high] = span(state.y, y);
      const shown = right > left || high > low;
      reach.setAttribute('visibility', shown ? 'visible' : 'hidden');
      reach.setAttribute('x', at(Math.max(0, left - (right > left ? 0 : 0.01)))); reach.setAttribute('width', at(right > left ? right - left : 0.02));
      reach.setAttribute('y', at(Math.max(0, 1 - high - (high > low ? 0 : 0.01)))); reach.setAttribute('height', at(high > low ? high - low : 0.02));
      frame.setAttribute('aria-valuetext', `${axisText(state.x, 'x')}, ${axisText(state.y, 'y')}`);
      frame.setAttribute('aria-valuenow', String(Math.round(x * 100)));
      frame.setAttribute('aria-valuemin', '0'); frame.setAttribute('aria-valuemax', '100');
      frame.setAttribute('aria-disabled', String(state.disabled === true));
      showTag();
      follow.start();
    };
    return {paint, destroy: () => { drag.stop(); presses?.stop(); follow.stop(); }};
  });
}

// --- wavetable -----------------------------------------------------------------------------

/** What a `WavetableBinding`'s `snapshot()` gives to draw: `frames`, `value`, `min`, `max`, `modulation` and `disabled`. */
export interface WavetableState {
  /** The frames of a table in order, each one cycle as samples from −1 to 1; one frame is a single wave. */
  frames: readonly (readonly number[])[];
  /** The position in the table: `min` at the first frame, `max` at the last. */
  value: number;
  min: number;
  max: number;
  /** The lowest and highest position its modulation can carry it to (DEC-104). */
  modulation?: {min: number; max: number};
  disabled?: boolean;
}
/** The binding `mountWavetable` takes: `snapshot()`, `setValue()` and `live()`, and `subscribe()` to hear it change. */
export interface WavetableBinding extends Subscribable {
  snapshot(): WavetableState;
  /** Optional: set the position. Without it the wave is shown and not moved. */
  setValue?(value: number): unknown;
  /** Optional: the position now under its modulation; read once a frame while there is a reach to follow. */
  live?(): number | undefined;
}

const waveMix = (frames: readonly (readonly number[])[], place: number): number[] => {
  if (!frames.length) return [];
  const where = unit(place) * (frames.length - 1), low = Math.min(frames.length - 1, Math.floor(where)), high = Math.min(frames.length - 1, low + 1), part = where - low;
  const from = frames[low]!, to = frames[high]!;
  return from.map((sample, index) => sample + ((to[index] ?? sample) - sample) * part);
};
/**
 * The frames of a table stand in a stack (DEC-177): the first in front at the
 * bottom left, each later one further back, up and to the right. A frame is
 * `WAVE_WIDTH` along and `WAVE_HEIGHT` high in the plot's hundred units.
 */
const WAVE_WIDTH = 74, WAVE_HEIGHT = 54, STACK_ALONG = 24, STACK_UP = 36, STACK_LAYERS = 9;
/** Where the zero line of a frame at `depth` (0 in front, 1 at the back) begins, and where its middle is. */
const stackAt = (depth: number): {left: number; middle: number} => ({left: unit(depth) * STACK_ALONG, middle: 100 - WAVE_HEIGHT / 2 - unit(depth) * STACK_UP});
/** One cycle as a path at its depth in the stack: the last sample is followed by the first, which closes the cycle. */
const wavePath = (samples: readonly number[], depth = 0): string => {
  if (samples.length < 2) return '';
  const {left, middle} = stackAt(depth);
  let path = '';
  for (let index = 0; index <= samples.length; index++) {
    const sample = Math.min(1, Math.max(-1, finite(samples[index % samples.length])));
    path += `${index ? 'L' : 'M'}${Math.round((left + index / samples.length * WAVE_WIDTH) * 100) / 100} ${Math.round((middle - sample * WAVE_HEIGHT / 2) * 100) / 100}`;
  }
  return path;
};

/**
 * A wave from a table: the table's frames as a stack, back to front, and
 * the cycle at the position between them in ink at its place in the stack,
 * with a square on the stack's depth line (DEC-177). With `setValue`, drag up
 * or down — or use the arrow keys — to move the position; with a modulation
 * it also draws the wave where the position is now.
 */
export function mountWavetable(host: HTMLElement | ShadowRoot, binding: WavetableBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('wavetable', host, binding, options, (root, report) => {
    const {frame, area, svg} = plot(root, 'wavetable', options.label ?? 'Wavetable');
    const movable = typeof binding.setValue === 'function';
    frame.setAttribute('role', movable ? 'slider' : 'img');
    if (movable) frame.dataset.valueTag = '';
    if (movable) frame.dataset.drag = 'up'; else frame.tabIndex = -1;
    // The depth line the stack stands on, and the zero line of the wave that is shown.
    const depthLine = shape(svg, 'line', 'wui-control__plot-axis', 'depth wavetable-depth');
    const front = stackAt(0), back = stackAt(1);
    depthLine.setAttribute('x1', String(front.left)); depthLine.setAttribute('y1', String(front.middle));
    depthLine.setAttribute('x2', String(back.left)); depthLine.setAttribute('y2', String(back.middle));
    const ghosts = shape(svg, 'g', 'wui-control__plot-ghosts', 'frames wavetable-frames');
    const axis = shape(svg, 'line', 'wui-control__plot-axis', 'axis wavetable-axis');
    const now = shape(svg, 'path', 'wui-control__plot-live', 'live wavetable-live');
    const line = shape(svg, 'path', 'wui-control__plot-line', 'line wavetable-line');
    const marker = root.ownerDocument.createElement('div');
    marker.className = 'wui-control__head';
    setParts(marker, 'head wavetable-head');
    area.append(marker);
    const tag = valueTag(area, 'wavetable');
    let focused = false;
    frame.addEventListener('focus', () => { focused = frame.matches?.(':focus-visible') === true; paint(); });
    frame.addEventListener('blur', () => { focused = false; paint(); });
    const place = (state: WavetableState, value: number): number => state.max > state.min ? unit((value - state.min) / (state.max - state.min)) : 0;
    let dragged = false;
    let drag: Following | undefined;
    const move = (state: WavetableState, to: number) => command(report, () => binding.setValue!(state.min + unit(to) * (state.max - state.min)));
    if (movable) {
      drag = followDrag(frame, press => {
        const state = binding.snapshot();
        if (state.disabled) return undefined;
        const from = place(state, state.value);
        dragged = true;
        return {
          move: event => {
            // The whole table in the height of the plot, or 120 px where the plot is lower.
            const travel = Math.max(120, area.getBoundingClientRect().height || 0);
            move(binding.snapshot(), from + (press.clientY - event.clientY) / travel);
          },
          end: () => { dragged = false; paint(); },
        };
      });
      frame.addEventListener('keydown', event => {
        const state = binding.snapshot();
        if (state.disabled) return;
        const step = event.shiftKey ? 0.1 : 0.01;
        const to = {ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: 0.1, PageDown: -0.1}[event.key];
        if (to === undefined && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        move(state, event.key === 'Home' ? 0 : event.key === 'End' ? 1 : place(state, state.value) + to!);
      });
    }
    const follow = eachFrame(root, () => {
      const state = binding.snapshot();
      const reached = state.modulation && state.modulation.max > state.modulation.min && typeof binding.live === 'function';
      const value = reached ? binding.live!() : undefined;
      if (value === undefined || !Number.isFinite(value)) { now.setAttribute('visibility', 'hidden'); return Boolean(reached); }
      now.setAttribute('visibility', 'visible');
      now.setAttribute('d', wavePath(waveMix(state.frames, place(state, value)), place(state, value)));
      return true;
    }, report);
    let drawn: readonly (readonly number[])[] | undefined;
    const paint = () => {
      const state = binding.snapshot();
      if (state.disabled) drag?.letGo();
      if (state.frames !== drawn) {
        drawn = state.frames;
        // The table at nine evenly spaced places, however many frames it has: a stack that morphs as the
        // table does. The back first, so a nearer wave is drawn over a further one; nearer is darker.
        const layers = state.frames.length > 1 ? STACK_LAYERS : 0;
        ghosts.replaceChildren(...Array.from({length: layers}, (_, index) => (layers - 1 - index) / (layers - 1)).map(depth => {
          const path = root.ownerDocument.createElementNS(SVG_NS, 'path');
          path.setAttribute('class', 'wui-control__plot-ghost');
          path.setAttribute('d', wavePath(waveMix(state.frames, depth), depth));
          path.style.strokeOpacity = String(Math.round((0.38 - 0.26 * depth) * 100) / 100);
          return path;
        }));
      }
      const where = place(state, state.value);
      const depth = state.frames.length > 1 ? where : 0;
      line.setAttribute('d', wavePath(waveMix(state.frames, where), depth));
      const {left, middle} = stackAt(depth);
      axis.setAttribute('x1', String(left)); axis.setAttribute('x2', String(left + WAVE_WIDTH));
      axis.setAttribute('y1', String(middle)); axis.setAttribute('y2', String(middle));
      marker.style.left = `${left}%`; marker.style.top = `${middle}%`;
      if (dragged || focused) tag.show(left / 100, 1 - middle / 100, `${Math.round(where * 100)}%`); else tag.hide();
      frame.setAttribute('aria-disabled', String(state.disabled === true));
      if (movable) {
        frame.setAttribute('aria-valuemin', '0'); frame.setAttribute('aria-valuemax', '100');
        frame.setAttribute('aria-valuenow', String(Math.round(where * 100)));
        frame.setAttribute('aria-valuetext', `Position ${Math.round(where * 100)}%`);
      }
      follow.start();
    };
    return {paint, destroy: () => { drag?.stop(); follow.stop(); }};
  });
}

// --- range slider -------------------------------------------------------------------

/** What a `SpanBinding`'s `snapshot()` gives to draw: `low`, `high`, `min`, `max`, `step`, `float` and `disabled`. */
export interface SpanState {
  /** The lower and the upper end of what is chosen; `low` is never above `high`. */
  low: number; high: number;
  min: number; max: number;
  /** The step the ends move by; 1 for whole numbers, none for `float`. */
  step?: number;
  float?: boolean;
  disabled?: boolean;
}
/** The binding `mountRangeSlider` takes: `snapshot()` and `setSpan()`, and `subscribe()` to hear it change. */
export interface SpanBinding extends Subscribable {
  snapshot(): SpanState;
  /** Set both ends; the presenter never passes `low` above `high`. */
  setSpan(low: number, high: number): unknown;
}

/**
 * A slider with two handles (DEC-109): a part of a range, such as the keys
 * or the velocities something answers to. Press the track and the nearer
 * handle goes there; drag a handle, which stops at the other. With Shift, a
 * drag moves both and keeps their distance. On a focused handle the arrow
 * keys step it, Page Up and Page Down by ten steps, Home and End go as far
 * as it can.
 */
export function mountRangeSlider(host: HTMLElement | ShadowRoot, binding: SpanBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('range', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    const track = document.createElement('div');
    track.className = 'wui-control__span';
    setParts(track, 'track range-track');
    track.setAttribute('role', 'group');
    track.setAttribute('aria-label', options.label ?? 'Range');
    const fill = document.createElement('span');
    fill.className = 'wui-control__span-fill';
    setParts(fill, 'fill range-fill');
    const end = (which: 'low' | 'high'): HTMLElement => {
      const node = document.createElement('span');
      node.className = 'wui-control__span-end';
      node.dataset.end = which;
      setParts(node, 'thumb range-thumb');
      node.setAttribute('role', 'slider');
      node.setAttribute('aria-orientation', 'horizontal');
      node.setAttribute('aria-label', `${options.label ?? 'Range'} ${which === 'low' ? 'from' : 'to'}`);
      return node;
    };
    const ends = {low: end('low'), high: end('high')};
    track.append(fill, ends.low, ends.high);
    root.append(track);
    const read = (): SpanState => {
      const state = binding.snapshot();
      const min = Math.min(finite(state.min), finite(state.max)), max = Math.max(finite(state.min), finite(state.max));
      const low = Math.min(max, Math.max(min, finite(state.low))), high = Math.min(max, Math.max(low, finite(state.high)));
      return {...state, min, max, low, high};
    };
    const stepOf = (state: SpanState): number => state.step ?? (state.float ? 0 : 1);
    const set = (low: number, high: number): void => {
      const state = read();
      if (state.disabled || (low === state.low && high === state.high)) return;
      command(report, () => binding.setSpan(low, high));
    };
    const move = (which: 'low' | 'high', value: number): void => {
      const state = read(), to = onStep(state, value);
      // An end stops at the other, which stays where it is: they never cross.
      if (which === 'low') set(Math.min(to, state.high), state.high); else set(state.low, Math.max(to, state.low));
    };
    const valueAt = (state: SpanState, clientX: number): number => {
      const box = track.getBoundingClientRect();
      return state.min + (box.width ? Math.min(1, Math.max(0, (clientX - box.left) / box.width)) : 0) * (state.max - state.min);
    };
    const drag = followDrag(track, press => {
      const from = read();
      if (from.disabled) return undefined;
      press.preventDefault();
      const at = valueAt(from, press.clientX);
      const target = press.target instanceof Element ? (press.target as HTMLElement).dataset.end as 'low' | 'high' | undefined : undefined;
      // On a handle, that handle; on the track, the nearer one, the upper when they stand together and the press is above.
      const which = target ?? (Math.abs(at - from.low) < Math.abs(at - from.high) || (from.low === from.high && at < from.low) ? 'low' : 'high');
      ends[which].focus();
      if (!target && !press.shiftKey) move(which, at);
      return {
        move: event => {
          const state = read();
          if (!event.shiftKey) { move(which, valueAt(state, event.clientX)); return; }
          // Both, as far as the nearer limit lets them, their distance kept.
          const box = track.getBoundingClientRect();
          const wanted = box.width ? (event.clientX - press.clientX) / box.width * (state.max - state.min) : 0;
          const width = from.high - from.low, low = Math.min(state.max - width, onStep(state, from.low + wanted));
          set(low, Math.min(state.max, Number((low + width).toPrecision(12))));
        },
      };
    });
    for (const which of ['low', 'high'] as const) {
      ends[which].addEventListener('keydown', event => {
        const state = read();
        const unit = stepOf(state) || (state.max - state.min) / 100;
        const delta = {ArrowRight: unit, ArrowUp: unit, ArrowLeft: -unit, ArrowDown: -unit, PageUp: unit * 10, PageDown: -unit * 10}[event.key];
        const to = delta !== undefined ? state[which] + delta : event.key === 'Home' ? state.min : event.key === 'End' ? state.max : undefined;
        if (to === undefined) return;
        event.preventDefault();
        move(which, to);
      });
    }
    const paint = () => {
      const state = read();
      if (state.disabled) drag.letGo();
      const place = (value: number) => state.max === state.min ? 0 : (value - state.min) / (state.max - state.min) * 100;
      fill.style.left = `${place(state.low).toFixed(2)}%`;
      fill.style.width = `${(place(state.high) - place(state.low)).toFixed(2)}%`;
      track.setAttribute('aria-disabled', String(state.disabled === true));
      for (const which of ['low', 'high'] as const) {
        const node = ends[which];
        node.style.left = `${place(state[which]).toFixed(2)}%`;
        node.tabIndex = state.disabled ? -1 : 0;
        node.setAttribute('aria-valuemin', String(which === 'low' ? state.min : state.low));
        node.setAttribute('aria-valuemax', String(which === 'low' ? state.high : state.max));
        node.setAttribute('aria-valuenow', String(state[which]));
        node.setAttribute('aria-valuetext', formatControlNumber(state[which], state.float));
        node.setAttribute('aria-disabled', String(state.disabled === true));
      }
    };
    return {paint, destroy: drag.stop};
  });
}

// --- modulation matrix --------------------------------------------------------------

/** One row or one column of a modulation matrix. */
export interface ModulationMatrixAxis { label: string; disabled?: boolean }
/** What a `ModulationMatrixBinding`'s `snapshot()` gives to draw: `rows`, `columns`, `depths`, `texts` and `disabled`. */
export interface ModulationMatrixState {
  /** The sources of modulation, top to bottom. */
  rows: readonly ModulationMatrixAxis[];
  /** What they move, left to right. */
  columns: readonly ModulationMatrixAxis[];
  /**
   * Each depth by row and then column, from −1 to 1: its part of the most
   * its column can be set to, below zero for a source that is turned over.
   */
  depths: readonly (readonly number[])[];
  /** Each depth in words for assistive technology, such as `300 Hz`, by row and then column. A percent where there is none. */
  texts?: readonly (readonly string[])[];
  disabled?: boolean;
}
/** The binding `mountModulationMatrix` takes: `snapshot()` and `setDepth()`, and `subscribe()` to hear it change. */
export interface ModulationMatrixBinding extends Subscribable {
  snapshot(): ModulationMatrixState;
  /** Set one depth, from −1 to 1. */
  setDepth(column: number, row: number, depth: number): unknown;
}

/** The least the pointer travels for the whole of a depth, in CSS pixels: a small cell is still set finely. */
const DEPTH_TRAVEL = 96;

/**
 * A grid of depths: a row for each source of modulation, a column for each
 * thing it moves, and in each cell a bar from the middle — to the right for
 * a depth above zero, to the left below. Drag a cell sideways to set it,
 * with Shift for a tenth of the travel; double-click it for zero. With the
 * keyboard, up and down set the focused cell, Page Up and Page Down by more,
 * Delete zeroes it, left and right move along its row, and each row is one
 * tab stop.
 */
export function mountModulationMatrix(host: HTMLElement | ShadowRoot, binding: ModulationMatrixBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('modmatrix', host, binding, options, (root, report) => {
    const document = root.ownerDocument;
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', options.label ?? 'Modulation matrix');
    interface Cell { readonly cell: HTMLElement; readonly fill: HTMLElement; readonly drag: Following }
    let cells: Cell[][] = [];
    let names: {columns: HTMLElement[]; rows: HTMLElement[]} = {columns: [], rows: []};
    let shape = '';
    /** The column each row was last focused in: the row's one tab stop, unless its cell takes nothing now. */
    let focus: number[] = [];
    const stopDrags = (): void => { for (const {drag} of cells.flat()) drag.stop(); };
    const bounded = (value: number): number => Math.min(1, Math.max(-1, Number.isFinite(value) ? value : 0));
    const depthOf = (state: ModulationMatrixState, column: number, row: number): number => bounded(state.depths[row]?.[column] ?? 0);
    const off = (state: ModulationMatrixState, column: number, row: number): boolean =>
      state.disabled === true || state.rows[row]?.disabled === true || state.columns[column]?.disabled === true;
    const set = (column: number, row: number, depth: number): void => {
      if (off(binding.snapshot(), column, row)) return;
      // To a ten-thousandth, so that a drag and a key leave a number a readout shows whole.
      command(report, () => binding.setDepth(column, row, Math.round(bounded(depth) * 1e4) / 1e4));
    };
    const name = (axis: 'column' | 'row'): HTMLElement => {
      const node = document.createElement('span');
      node.className = 'wui-control__depth-name';
      node.dataset.axis = axis;
      setParts(node, `${axis} modmatrix-${axis}`);
      return node;
    };
    const cell = (column: number, row: number): Cell => {
      const node = document.createElement('div');
      node.className = 'wui-control__depth';
      setParts(node, 'cell modmatrix-cell');
      node.setAttribute('role', 'slider');
      node.setAttribute('aria-orientation', 'horizontal');
      node.setAttribute('aria-valuemin', '-100');
      node.setAttribute('aria-valuemax', '100');
      const fill = document.createElement('span');
      fill.className = 'wui-control__depth-fill';
      setParts(fill, 'fill modmatrix-fill');
      // No figures (DEC-177): the bar is the depth; a page that wants the number reads the binding.
      node.append(fill);
      node.addEventListener('focus', () => { focus[row] = column; for (const [index, other] of (cells[row] ?? []).entries()) other.cell.tabIndex = index === column ? 0 : -1; });
      const drag = followDrag(node, press => {
        const state = binding.snapshot();
        if (off(state, column, row)) return undefined;
        press.preventDefault();
        node.focus();
        const from = depthOf(state, column, row), travel = Math.max(DEPTH_TRAVEL, node.getBoundingClientRect().width / 2);
        node.dataset.active = 'true';
        return {
          move: event => set(column, row, from + (event.clientX - press.clientX) / travel * (event.shiftKey ? .1 : 1)),
          end: () => { delete node.dataset.active; },
        };
      });
      node.addEventListener('dblclick', () => set(column, row, 0));
      node.addEventListener('keydown', event => {
        const state = binding.snapshot();
        const step = {ArrowUp: .01, ArrowDown: -.01, PageUp: .1, PageDown: -.1}[event.key];
        if (step !== undefined) { event.preventDefault(); set(column, row, depthOf(state, column, row) + step); return; }
        if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); set(column, row, 0); return; }
        const move = {ArrowRight: 1, ArrowLeft: -1}[event.key];
        if (move === undefined) return;
        event.preventDefault();
        cells[row]?.[Math.max(0, Math.min(state.columns.length - 1, column + move))]?.cell.focus();
      });
      return {cell: node, fill, drag};
    };
    const paint = () => {
      const state = binding.snapshot();
      const columns = state.columns.length, rows = state.rows.length;
      if (shape !== `${columns}x${rows}`) {
        shape = `${columns}x${rows}`;
        stopDrags();
        root.style.gridTemplateColumns = options.fill ? `fit-content(40%) repeat(${columns}, minmax(0, 1fr))` : `auto repeat(${columns}, auto)`;
        root.style.gridTemplateRows = options.fill ? `auto repeat(${rows}, minmax(0, 1fr))` : '';
        names = {columns: state.columns.map(() => name('column')), rows: state.rows.map(() => name('row'))};
        cells = state.rows.map((_, row) => state.columns.map((_, column) => cell(column, row)));
        focus = state.rows.map((_, row) => Math.min(focus[row] ?? 0, Math.max(0, columns - 1)));
        root.replaceChildren(...names.columns, ...state.rows.flatMap((_, row) => [names.rows[row]!, ...cells[row]!.map(item => item.cell)]));
      }
      root.dataset.disabled = String(state.disabled === true);
      names.columns.forEach((node, column) => {
        const axis = state.columns[column]!;
        if (node.textContent !== axis.label) { node.textContent = axis.label; node.title = axis.label; }
        node.setAttribute('aria-disabled', String(axis.disabled === true));
      });
      names.rows.forEach((node, row) => {
        const axis = state.rows[row]!;
        if (node.textContent !== axis.label) { node.textContent = axis.label; node.title = axis.label; }
        node.setAttribute('aria-disabled', String(axis.disabled === true));
      });
      const stops = cells.map((line, row) => off(state, focus[row] ?? 0, row) ? line.findIndex((_, column) => !off(state, column, row)) : focus[row]);
      cells.forEach((line, row) => line.forEach(({cell: node, fill, drag}, column) => {
        if (off(state, column, row)) drag.letGo();
        const depth = depthOf(state, column, row);
        // From the middle: to the right above zero, to the left below.
        fill.dataset.side = depth < 0 ? 'below' : 'above';
        fill.style.width = `${Math.abs(depth) * 50}%`;
        const percent = Math.round(depth * 100);
        node.dataset.zero = String(depth === 0);
        const label = `${state.rows[row]!.label} to ${state.columns[column]!.label}`;
        node.setAttribute('aria-label', label);
        node.title = label;
        node.setAttribute('aria-valuenow', String(percent));
        node.setAttribute('aria-valuetext', state.texts?.[row]?.[column] ?? `${percent}%`);
        node.setAttribute('aria-disabled', String(off(state, column, row)));
        node.tabIndex = column === stops[row] ? 0 : -1;
      }));
    };
    return {paint, destroy: stopDrags};
  });
}

// --- mapping overlay ----------------------------------------------------------------

/** A control the mapping overlay covers: its `id`, its `label`, its `element` on the page and whether it is `mapped`. */
export interface MappingTarget {
  /** Stable identity of the mappable control. */
  id: string;
  label: string;
  /** The element the target outlines; its box is read relative to the host. */
  element: Element;
  /** The source mapped to it, as text (for example `CC 74`), if any. */
  mapped?: string;
}
/** What a `MappingOverlayBinding`'s `snapshot()` gives to draw: `active`, `targets` and `learning`. */
export interface MappingOverlayState { active: boolean; targets: readonly MappingTarget[]; learning?: string }
/** The binding `mountMappingOverlay` takes: `snapshot()`, `learn()` and `unmap()`, and `subscribe()` to hear it change. */
export interface MappingOverlayBinding extends Subscribable {
  snapshot(): MappingOverlayState;
  /** Wait for the next control to map to this target. */
  learn(id: string): unknown;
  /** Remove this target's mapping. */
  unmap(id: string): unknown;
}

/**
 * Mapping mode: while active, an outline over each mappable control; click
 * one (or press Enter on it) to learn its control, Delete to remove its
 * mapping. A mapped target shows its source; the learning one is inverted.
 * The overlay covers `host`, which must be positioned; it follows layout on
 * `update()`.
 */
export function mountMappingOverlay(host: HTMLElement, binding: MappingOverlayBinding, options: ControlOptions = {}): ControlHandle {
  return mountControl('mapping', host, binding, options, (root, report) => {
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', options.label ?? 'Mappings');
    const paint = () => {
      const state = binding.snapshot();
      root.hidden = !state.active;
      if (!state.active) { root.replaceChildren(); return; }
      const origin = host.getBoundingClientRect();
      const at = focusedIn(root), focused = root.contains(at) ? (at as HTMLElement).dataset.target : undefined;
      root.replaceChildren(...state.targets.map(target => {
        const rect = target.element.getBoundingClientRect();
        const outline = cell(root.ownerDocument, 'mapping', `${target.label}${target.mapped ? `, mapped to ${target.mapped}` : ', not mapped'}`);
        outline.className = 'wui-control__target';
        setParts(outline, 'target mapping-target');
        outline.dataset.target = target.id;
        outline.dataset.mapped = String(!!target.mapped);
        outline.setAttribute('aria-pressed', String(state.learning === target.id));
        outline.style.left = `${rect.left - origin.left + host.scrollLeft}px`;
        outline.style.top = `${rect.top - origin.top + host.scrollTop}px`;
        outline.style.width = `${Math.max(16, rect.width)}px`;
        outline.style.height = `${Math.max(16, rect.height)}px`;
        const source = root.ownerDocument.createElement('span');
        source.className = 'wui-control__source';
        setParts(source, 'source mapping-source');
        source.textContent = state.learning === target.id ? '…' : target.mapped ?? '';
        outline.append(source);
        outline.addEventListener('click', () => command(report, () => binding.learn(target.id)));
        outline.addEventListener('keydown', event => {
          if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); command(report, () => binding.unmap(target.id)); }
        });
        return outline;
      }));
      if (focused) root.querySelector<HTMLElement>(`[data-target="${CSS.escape(focused)}"]`)?.focus();
    };
    return {paint};
  });
}
