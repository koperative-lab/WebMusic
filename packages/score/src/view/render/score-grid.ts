import {NoteId, PartId, Pitch, Rational, ScoreEditError, VoiceId, makeId,
  type Note, type Score, type ScoreDraftResult, type ScoreEditOperation, type ScoreEditResult} from '../../core';
import type {ScoreViewEditing} from '../headless/score-editing';
import {staffMeasureGrid} from '../core/staff-notation';
import {mountButton, mountMenu, mountNumber, mountText, mountToggle, type ControlGlyph, type ControlHandle} from '@webmusic/ui/controls';
import {mountKeyboard, type KeyboardHandle} from '@webmusic/ui/keyboard';
import {focusedIn, letTabLeave} from '@webmusic/ui/stage';
import {mountTimeline, type TimelineHandle, type TimelineTick} from '@webmusic/ui/timeline';

/** Editing features a grid can offer. Selection is always available while editing. */
export type ScoreGridFeature = 'move' | 'resize' | 'draw' | 'delete' | 'velocity' | 'snap' | 'zoom' | 'history';
export const SCORE_GRID_FEATURES: readonly ScoreGridFeature[] = Object.freeze(['move', 'resize', 'draw', 'delete', 'velocity', 'snap', 'zoom', 'history']);
/** Pointer tool: `select` picks, drags and resizes; `draw` adds notes and, with `delete`, removes clicked notes. */
export type ScoreGridTool = 'select' | 'draw';
/** Grid resolution as a note value (`1/16` is a sixteenth note; `t` marks triplets). */
export type ScoreGridSnap = 'off' | '1/4' | '1/8' | '1/8t' | '1/16' | '1/16t' | '1/32';
export const SCORE_GRID_SNAPS: readonly ScoreGridSnap[] = Object.freeze(['off', '1/4', '1/8', '1/8t', '1/16', '1/16t', '1/32']);

/** Grid state a user can change from the toolbar. Every value is also an option. */
export interface ScoreGridSettings {
  readonly tool: ScoreGridTool;
  readonly snap: ScoreGridSnap;
  readonly velocityLane: boolean;
  /** Horizontal zoom, pixels per written quarter. */
  readonly pixelsPerQuarter: number;
  /** Vertical zoom, pixels per semitone row. */
  readonly noteHeight: number;
}

export interface ScoreGridOptions extends Partial<ScoreGridSettings> {
  /** Available editing features; defaults to all of them. */
  features?: readonly ScoreGridFeature[];
  minPitch?: number;
  maxPitch?: number;
  noteColor?: string;
  activeNoteColor?: string;
  noteRGB?: string;
  activeNoteRGB?: string;
  onPreview?(result: Extract<ScoreDraftResult, {status: 'preview'}>): void;
  onCommit?(result: Extract<ScoreEditResult, {status: 'committed'}>): void;
  onError?(error: unknown): void;
  /** A toolbar, wheel or keyboard change; programmatic `configure` calls do not report. */
  onSettingsChange?(settings: ScoreGridSettings, changed: keyof ScoreGridSettings): void;
}

/** What the grid draws: a fixed score, or a borrowed View editing controller. */
export type ScoreGridContent = {readonly score: Score} | {readonly editing: ScoreViewEditing};

/**
 * Playback overlay. `seconds` is the nominal score position; null hides the playhead.
 * Without `activeNoteIds`, notes sounding at that position are derived from the score.
 */
export interface ScoreGridPlayback {
  readonly seconds: number | null;
  readonly activeNoteIds?: ReadonlySet<string>;
}

export interface ScoreGridHandle {
  readonly element: HTMLElement;
  readonly surface: SVGSVGElement;
  readonly settings: ScoreGridSettings;
  readonly features: readonly ScoreGridFeature[];
  /** Apply settings or features. Invalid values throw before anything changes. */
  configure(options: Partial<ScoreGridSettings> & {features?: readonly ScoreGridFeature[]}): void;
  updatePlayback(playback?: ScoreGridPlayback): void;
  cancel(): void;
  dispose(): void;
}

interface Gesture {
  pointerId: number;
  revision: number;
  context: string;
  x: number;
  y: number;
  kind: 'move' | 'resize' | 'insert' | 'marquee' | 'velocity';
  notes: readonly Note[];
  insert?: Extract<ScoreEditOperation, {type: 'insert-notes'}>;
  base?: readonly NoteId[];
  valid: boolean;
  changed: boolean;
}

const SVG = 'http://www.w3.org/2000/svg';
const KEY_WIDTH = 48;
const RULER_HEIGHT = 22;
const LANE_HEIGHT = 72;
/** Unsnapped positions still need an exact rational; 1/96 quarter is below any drawn grid line. */
const FINE = new Rational(1, 96);
const SNAP_QUARTERS: Record<Exclude<ScoreGridSnap, 'off'>, Rational> = {
  '1/4': Rational.ONE, '1/8': new Rational(1, 2), '1/8t': new Rational(1, 3),
  '1/16': new Rational(1, 4), '1/16t': new Rational(1, 6), '1/32': new Rational(1, 8),
};
const ZOOM_STEP = 1.25;
/**
 * Zoom per wheel delta pixel. Chromium reports a trackpad pinch as Ctrl+wheel
 * with deltaY = −100 × ln(scale), so this rate follows the fingers; one
 * event's delta is clamped so a mouse wheel notch zooms about 1.5×.
 */
const WHEEL_ZOOM_RATE = .01;
const WHEEL_ZOOM_CLAMP = 40;
/** Trailing delay before continuous zoom changes are reported. */
const SETTINGS_REPORT_MS = 150;
const SCALE_RANGE = [8, 512] as const;
const ROW_RANGE = [6, 48] as const;
const BLACK = new Set([1, 3, 6, 8, 10]);

function snapLabel(value: ScoreGridSnap): string {
  return value === 'off' ? 'Off' : value.endsWith('t') ? `${value.slice(0, -1)}T` : value;
}

/** 24px line icons, drawn square to match the kit's square controls. */

/**
 * Scoped grid stylesheet. Values resolve through the kit's public tokens to the
 * shared neutral palette, square radius and 2rem control height. `:where()`
 * keeps every rule at zero specificity so application CSS wins.
 */
const GRID_STYLE = `
:where([data-score-grid]) {
  --sg-ink: var(--wm-foreground, light-dark(#111, #eee));
  --sg-muted: var(--wm-foreground-muted, light-dark(#777, #aaa));
  --sg-line: var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333)));
  --sg-surface: var(--wm-score-view-background, var(--wm-surface, light-dark(#fff, #111)));
  --sg-raised: var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c));
  --sg-on-ink: var(--wm-accent-foreground, light-dark(#fff, #111));
  --sg-control: var(--wm-control-size, 2rem);
  --sg-radius: var(--wm-control-radius, 0);
  --sg-mono: var(--wm-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  position: relative; display: flex; flex-direction: column; min-width: 0; overflow: hidden;
  color: var(--sg-ink); background: var(--sg-surface);
  border: var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))); border-radius: var(--wm-component-radius, var(--sg-radius));
}
:where([data-score-grid] [part~="toolbar"]) {
  display: flex; flex-wrap: nowrap; align-items: stretch; min-width: 0; height: var(--sg-control);
  overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; border-bottom: var(--wm-line-width, 1px) solid var(--sg-line);
}
/* Time runs from left to right on every page, and a scroll is counted from the left. */
:where([data-score-grid] [part~="viewport"]) {
  direction: ltr; overflow: auto; max-height: var(--wm-score-grid-max-height, 32rem); min-width: 0; flex: 1 1 auto; scrollbar-width: none;
}
/* In a host of fixed height the grid is as tall as the host, so its toolbar stays in place and the viewport scrolls under the sticky ruler. */
:where([height] > [data-score-grid]) { box-sizing: border-box; height: 100%; }
:where([height] > [data-score-grid] [part~="viewport"]) { max-height: none; min-height: 0; }
:where([height] > [data-score-grid] [part~="toolbar"]) { flex: none; }
:where([data-score-grid] [part~="toolbar"], [data-score-grid] [part~="viewport"], [data-score-grid] [part~="card"])::-webkit-scrollbar { display: none; }
/* Some browsers let the keyboard reach whatever scrolls. */
:where([data-score-grid] [part~="toolbar"]:focus-visible) { outline: var(--wm-focus-ring, 2px solid var(--wm-focus, var(--sg-ink))); outline-offset: -2px; }
:where([data-score-grid] [data-grid-group]) { display: flex; align-items: stretch; flex: none; }
:where([data-score-grid] [data-grid-divider]) { flex: none; width: 1px; background: var(--sg-line); }
:where([data-score-grid] [data-grid-spacer]) { flex: 1 1 auto; min-width: 0; }
:where([data-score-grid] [data-grid-tool]) {
  display: flex; flex: none; min-width: var(--sg-control); height: var(--sg-control);
  --wm-control-background: transparent; --wm-control-border: transparent; --wm-foreground: var(--sg-muted);
}
/* A tool that is on is inverted by its object, from the ink its glyph takes back (Visual design: Toolbars). */
:where([data-score-grid] [data-grid-tool] > [data-on="true"]) { --wm-foreground: var(--sg-ink); }
/* The ruler's timeline sits in the grid's own ruler row: no frame of its own, the grid's ink for its playhead (DEC-138). */
:where([data-score-grid] [part~="score-grid-ruler-track"]) {
  flex: none; height: 100%;
  --wm-timeline-ruler-height: 100%; --wm-timeline-border: transparent; --wm-timeline-ruler-background: transparent;
  --wm-playhead: var(--sg-ink); --wm-timeline-muted: var(--sg-muted);
}
:where([data-score-grid] [part~="score-grid-ruler-track"] > .wui-timeline) { height: 100%; }
/* The snap menu reads its value, so it keeps the ink. */
:where([data-score-grid] [data-grid-tool="snap"]) { --wm-foreground: var(--sg-ink); }
:where([data-score-grid] [part~="viewport"], [data-score-grid] [part~="surface"]) { outline: none; }
/* The roll runs on under its ruler and keys and past the viewport: its focus is drawn round the whole grid. */
:where([data-score-grid]:has([part~="viewport"]:focus-visible, [part~="surface"]:focus-visible))::after {
  content: ""; position: absolute; inset: 0; z-index: 5; pointer-events: none;
  outline: var(--wm-focus-ring, 2px solid var(--wm-focus, var(--sg-ink))); outline-offset: -2px;
}
:where([data-score-grid] [part~="overlay"]) {
  position: absolute; inset: 0; z-index: 10; display: flex; align-items: flex-start; justify-content: center;
  padding: calc(var(--sg-control) + 12px) 12px 12px; box-sizing: border-box;
  background: var(--wm-score-grid-scrim, var(--wm-scrim, color-mix(in srgb, #000 45%, transparent)));
}
:where([data-score-grid] [part~="card"]) {
  box-sizing: border-box; width: min(100%, 20rem); max-height: 100%; overflow: auto; scrollbar-width: none;
  background: var(--sg-surface); color: var(--sg-ink); border: var(--wm-line-width, 1px) solid var(--sg-line); border-radius: var(--sg-radius);
  box-shadow: 0 12px 32px rgb(0 0 0 / .22); outline: none;
}
:where([data-score-grid] [data-grid-card-header]) {
  display: flex; align-items: center; justify-content: space-between; height: var(--sg-control); padding-left: 12px; border-bottom: var(--wm-line-width, 1px) solid var(--sg-line);
}
:where([data-score-grid] [data-grid-card-header] h2) { margin: 0; font: 600 10px/1 var(--sg-mono); letter-spacing: .1em; text-transform: uppercase; color: var(--sg-muted); }
:where([data-score-grid] [data-grid-form]) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 12px; margin: 0; }
:where([data-score-grid] [data-grid-form] [part~="score-grid-field"]) {
  display: grid; gap: 4px; min-width: 0; font: 600 9px/1 var(--sg-mono); letter-spacing: .1em; text-transform: uppercase; color: var(--sg-muted);
}
:where([data-score-grid] [data-grid-form] [part~="score-grid-field"][data-span]) { grid-column: 1 / -1; }
:where([data-score-grid] [data-grid-form] [part~="score-grid-field"][hidden]) { display: none; }
:where([data-score-grid] [data-grid-form] [part~="score-grid-input"]) { display: flex; min-width: 0; text-transform: none; letter-spacing: 0; }
:where([data-score-grid] [data-grid-form] [part~="score-grid-input"] > *) { flex: 1 1 auto; min-width: 0; }
:where([data-score-grid] [data-grid-actions]) { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
/* A card's actions are the kit's buttons: the secondary outlined in ink, the primary inverted. */
:where([data-score-grid] [data-grid-action]) { display: flex; --wm-control-background: transparent; --wm-control-border: var(--sg-ink); }
:where([data-score-grid] [data-grid-action] > *) { flex: 1 1 auto; }
:where([data-score-grid] [data-grid-action="primary"]) { --wm-control-background: var(--sg-ink); --wm-surface-muted: var(--sg-ink); --wm-foreground: var(--sg-on-ink); }
:where([data-score-grid] [data-grid-action][hidden]) { display: none; }
:where([data-score-grid] [data-grid-card-header] [data-grid-tool]) { --wm-foreground: var(--sg-ink); }
`;

/**
 * DAW-style piano-roll grid. It draws a fixed score or a borrowed editing
 * controller; it creates no document, player or clock. Editing controls and
 * gestures exist only while the controller is available and editable.
 */
export function mountScoreGrid(host: HTMLElement, content: ScoreGridContent, options: ScoreGridOptions = {}): ScoreGridHandle {
  const owner = host.ownerDocument;
  const editing = 'editing' in content ? content.editing : undefined;
  const staticScore = 'score' in content ? content.score : undefined;
  if (!editing && !staticScore) throw new TypeError('A score grid needs a score or an editing controller');
  if (editing && !editing.state.available) throw new ScoreEditError('disposed', 'The editing view is unavailable');
  let settings = validSettings({tool: 'select', snap: '1/16', velocityLane: false, pixelsPerQuarter: 64, noteHeight: 16}, options);
  let features = new Set(validFeatures(options.features ?? SCORE_GRID_FEATURES));
  // A tool that is not offered falls back to selection.
  if (settings.tool === 'draw' && !features.has('draw')) settings = {...settings, tool: 'select'};

  // Visual layer: one scoped stylesheet built from the kit's neutral tokens. The
  // grid inherits the shared square, monochrome control geometry.
  const line = 'var(--sg-line)';
  const background = 'var(--sg-surface)';
  // Instructions and status are read by assistive technology, not drawn in the window.
  const offscreen = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0';
  const element = owner.createElement('section');
  element.setAttribute('part', 'grid score-grid-grid');
  element.dataset.scoreGrid = '';
  const style = owner.createElement('style');
  style.textContent = GRID_STYLE;
  const toolbar = owner.createElement('div');
  toolbar.setAttribute('part', 'toolbar score-grid-toolbar');
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', 'Grid editing tools');
  const instructions = owner.createElement('p');
  instructions.id = makeId('score-grid-help');
  instructions.setAttribute('part', 'editing-instructions score-grid-editing-instructions');
  instructions.style.cssText = offscreen;
  const viewport = owner.createElement('div');
  viewport.setAttribute('part', 'viewport score-grid-viewport');
  // One scrolled canvas: the note surface underneath, then sticky ruler, keys and
  // velocity lane above it. The browser keeps sticky layers in place while scrolling.
  const canvas = owner.createElement('div');
  canvas.setAttribute('part', 'canvas score-grid-canvas');
  canvas.style.cssText = 'position:relative';
  const svg = owner.createElementNS(SVG, 'svg') as SVGSVGElement;
  svg.setAttribute('part', 'surface score-grid-surface');
  svg.setAttribute('aria-label', 'Piano roll grid, written pitch and quarter notes');
  svg.style.cssText = 'position:absolute;left:0;top:0;display:block;touch-action:none;outline-offset:-2px;-webkit-user-select:none;user-select:none';
  const layer = (part: string, css: string): HTMLDivElement => {
    const node = owner.createElement('div');
    node.setAttribute('part', `${part} score-grid-${part}`);
    node.style.cssText = `pointer-events:none;${css}`;
    return node;
  };
  const corner = (css: string): HTMLDivElement => {
    const node = owner.createElement('div');
    node.setAttribute('part', 'score-grid-corner');
    node.style.cssText = `position:sticky;left:0;z-index:1;flex:none;box-sizing:border-box;width:${KEY_WIDTH}px;background:${background};border-right:var(--wm-line-width, 1px) solid ${line};${css}`;
    return node;
  };
  const overlaySvg = (): SVGSVGElement => {
    const node = owner.createElementNS(SVG, 'svg') as SVGSVGElement;
    node.style.cssText = 'display:block;flex:none;overflow:hidden';
    node.setAttribute('aria-hidden', 'true');
    return node;
  };
  const ruler = layer('ruler', `position:sticky;top:0;z-index:4;display:flex;height:${RULER_HEIGHT}px;background:${background};border-bottom:var(--wm-line-width, 1px) solid ${line};box-sizing:border-box;color:var(--sg-muted)`);
  ruler.dataset.ruler = '';
  // The ruler of bars is the UI Kit's timeline, drawn alone over the rows (DEC-138).
  const rulerHost = owner.createElement('div');
  rulerHost.setAttribute('part', 'score-grid-ruler-track');
  ruler.append(corner(''), rulerHost);
  // The key column is the UI Kit's keyboard, one row per pitch beside the note rows (DEC-137).
  const keys = layer('keys', `position:sticky;left:0;z-index:3;display:block;box-sizing:border-box;width:${KEY_WIDTH}px;border-right:var(--wm-line-width, 1px) solid ${line};background:${background}`);
  keys.setAttribute('aria-hidden', 'true');
  const lane = layer('velocity-lane', `position:sticky;bottom:0;z-index:4;display:flex;height:${LANE_HEIGHT}px;background:${background};border-top:var(--wm-line-width, 1px) solid ${line};box-sizing:border-box`);
  lane.dataset.velocityLane = '';
  const laneLabel = corner('display:flex;align-items:flex-start;padding:5px 6px;font:600 9px/1 var(--sg-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--sg-muted)');
  laneLabel.textContent = 'Vel';
  const laneSvg = overlaySvg();
  lane.append(laneLabel, laneSvg);
  canvas.append(svg, ruler, keys, lane);
  viewport.append(canvas);
  const feedback = owner.createElement('div');
  feedback.setAttribute('part', 'editing-status score-grid-editing-status');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-live', 'polite');
  feedback.style.cssText = offscreen;

  // ---- Toolbar: one row of the UI Kit's objects (DEC-110, DEC-134), each in a place named for its action ----
  // The objects mount once the grid is in its document, so they share one stylesheet there.
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  /** Tell every object to read its state again. */
  const notify = (): void => { for (const listener of [...listeners]) listener(); };
  const mounts: Array<() => ControlHandle> = [];
  const objects: ControlHandle[] = [];
  const disabled = new Set<string>();
  const pressed = new Set<string>();
  const common = {stylesheet: 'shared' as const, onError: (error: unknown) => report(error)};
  /** Octave names on each C of the key column, kept while the range stays. */
  let octaveNames: {low: number; high: number; names: ReadonlyMap<number, string>} | undefined;
  const namesOfCs = (): ReadonlyMap<number, string> => {
    if (octaveNames?.low !== min || octaveNames.high !== max) {
      const names = new Map<number, string>();
      for (let midi = min; midi <= max; midi++) if (midi % 12 === 0) names.set(midi, Pitch.fromMidi(midi).toString());
      octaveNames = {low: min, high: max, names};
    }
    return octaveNames.names;
  };
  let rulerTicks: TimelineTick[] = [];
  /** The playhead on the ruler, in quarters; -1 hides it. */
  let rulerPlayhead = -1;
  let timeline: TimelineHandle | undefined;
  mounts.push(() => (timeline = mountTimeline(rulerHost, {
    snapshot: () => {
      const span = Math.max(1e-6, (width - KEY_WIDTH) / settings.pixelsPerQuarter);
      return {duration: span, viewport: {start: 0, end: span}, ticks: rulerTicks, regions: [], playhead: rulerPlayhead};
    },
  }, {lane: false, surface: 'none', label: 'Bars', onError: (error) => report(error)})));
  let keyboard: KeyboardHandle | undefined;
  mounts.push(() => (keyboard = mountKeyboard(keys, {
    snapshot: () => ({low: min, high: max, marks: [], labels: 'none', keyLabels: namesOfCs()}),
  }, {direction: 'right', layout: 'rows', fitToWidth: true, surface: 'none', label: 'Piano keys',
    whiteKeyHeight: KEY_WIDTH - 1, blackKeyHeight: Math.round(KEY_WIDTH * .62), onError: (error) => report(error)})));
  const group = (label: string): HTMLElement => {
    const node = owner.createElement('span');
    node.setAttribute('role', 'group'); node.setAttribute('aria-label', label);
    node.setAttribute('part', 'score-grid-group');
    node.dataset.gridGroup = '';
    toolbar.append(node); return node;
  };
  const divider = (): HTMLElement => {
    const node = owner.createElement('span');
    node.setAttribute('aria-hidden', 'true');
    node.setAttribute('part', 'score-grid-divider');
    node.dataset.gridDivider = '';
    toolbar.append(node); return node;
  };
  /** The place of one object; `part` names it as the grid's tool parts do. */
  const place = (parent: HTMLElement, name: string, part: string): HTMLElement => {
    const node = owner.createElement('span');
    node.setAttribute('part', `${part} score-grid-${part}`);
    node.dataset.gridTool = name;
    parent.append(node); return node;
  };
  const toolButton = (parent: HTMLElement, name: string, label: string, part: string, glyph: ControlGlyph, action: () => void): HTMLElement => {
    const host = place(parent, name, part);
    mounts.push(() => mountButton(host, {snapshot: () => ({disabled: disabled.has(name)}), press: () => { if (!disposed) action(); }, subscribe}, {...common, label, glyph}));
    return host;
  };
  const toolToggle = (parent: HTMLElement, name: string, label: string, part: string, glyph: ControlGlyph, setOn: (on: boolean) => void): HTMLElement => {
    const host = place(parent, name, part);
    mounts.push(() => mountToggle(host, {snapshot: () => ({on: pressed.has(name), disabled: disabled.has(name)}), setOn: (on) => { if (!disposed) setOn(on); }, subscribe},
      {...common, label, glyph: {off: glyph, on: glyph}}));
    return host;
  };
  const tools = group('Tool');
  toolToggle(tools, 'select', 'Select tool', 'tool-button', 'select', () => change({tool: 'select'}, 'tool'));
  toolToggle(tools, 'draw', 'Draw tool (B)', 'tool-button', 'draw', () => change({tool: 'draw'}, 'tool'));
  const toolsDivider = divider();
  // The snap is a menu whose card of values opens over the grid.
  const snapGroup = group('Snap');
  const snapPlace = place(snapGroup, 'snap', 'snap');
  mounts.push(() => mountMenu(snapPlace, {
    snapshot: () => ({items: SCORE_GRID_SNAPS.map(snapLabel), index: SCORE_GRID_SNAPS.indexOf(settings.snap)}),
    select: (index) => { if (!disposed) change({snap: SCORE_GRID_SNAPS[index]!}, 'snap'); },
    subscribe,
  }, {...common, label: 'Snap grid', cardHost: element}));
  const laneGroup = group('Lanes');
  toolToggle(laneGroup, 'velocity-lane', 'Show velocity lane', 'lane-toggle', 'velocity', (on) => change({velocityLane: on}, 'velocityLane'));
  const zoomDivider = divider();
  const zoomGroup = group('Zoom');
  toolButton(zoomGroup, 'zoom-out', 'Zoom out horizontally', 'zoom-button', 'zoom-out', () => zoom('pixelsPerQuarter', 1 / ZOOM_STEP));
  toolButton(zoomGroup, 'zoom-in', 'Zoom in horizontally', 'zoom-button', 'zoom-in', () => zoom('pixelsPerQuarter', ZOOM_STEP));
  toolButton(zoomGroup, 'rows-shorter', 'Shorter rows', 'zoom-button', 'rows-shorter', () => zoom('noteHeight', 1 / ZOOM_STEP));
  toolButton(zoomGroup, 'rows-taller', 'Taller rows', 'zoom-button', 'rows-taller', () => zoom('noteHeight', ZOOM_STEP));
  const editDivider = divider();
  const editGroup = group('Edit');
  toolButton(editGroup, 'delete', 'Delete selected notes', 'delete-button', 'delete', () => run('Delete notes', [{type: 'delete-notes', noteIds: selectedIds()}]));
  const historyGroup = group('History');
  toolButton(historyGroup, 'undo', 'Undo', 'history-button', 'undo', () => travelHistory('undo'));
  toolButton(historyGroup, 'redo', 'Redo', 'history-button', 'redo', () => travelHistory('redo'));
  const spacer = owner.createElement('span'); spacer.dataset.gridSpacer = ''; spacer.setAttribute('part', 'score-grid-spacer'); toolbar.append(spacer);
  const valuesGroup = group('Note values');
  const valuesToggle = toolToggle(valuesGroup, 'values', 'Note values and keyboard alternatives', 'values-toggle', 'values', () => togglePanel('values', valuesToggle));

  // ---- Adjustment card: opens inside the grid window over a dimmed scrim ----
  const overlay = owner.createElement('div');
  overlay.setAttribute('part', 'overlay score-grid-overlay');
  overlay.hidden = true;
  const card = owner.createElement('div');
  card.setAttribute('part', 'card score-grid-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  const cardHeader = owner.createElement('div');
  cardHeader.dataset.gridCardHeader = '';
  cardHeader.setAttribute('part', 'score-grid-card-header');
  const cardTitle = owner.createElement('h2');
  cardTitle.id = makeId('score-grid-card');
  cardTitle.setAttribute('part', 'score-grid-card-title');
  card.setAttribute('aria-labelledby', cardTitle.id);
  cardHeader.append(cardTitle);
  toolButton(cardHeader, 'close', 'Close', 'card-close', 'clear', () => closePanel());

  // ---- Numeric note values: the non-pointer path for every pointer edit, all objects of the kit ----
  const details = owner.createElement('div');
  details.id = makeId('score-grid-values');
  details.setAttribute('part', 'note-properties score-grid-note-properties');
  details.setAttribute('role', 'group');
  details.setAttribute('aria-label', 'Note values');
  let panel: 'values' | undefined;
  let panelReturn: HTMLElement | undefined;
  /** What the form holds: the text and numbers typed, the part and the note chosen. */
  const formValues = {onset: '0', duration: '1', pitch: 60, velocity: 80};
  let partChoice = '';
  let partItems: {id: string; name: string}[] = [];
  let existingItems: {value: string; label: string}[] = [{value: '', label: 'No selection'}];
  let existingValue = '';
  const form = owner.createElement('form');
  form.dataset.gridForm = '';
  form.setAttribute('part', 'score-grid-note-form');
  /** A captioned place in the form for one object. */
  const field = (caption: string, name: string, span = false): HTMLElement => {
    const wrapper = owner.createElement('div');
    wrapper.setAttribute('part', 'score-grid-field');
    if (span) wrapper.dataset.span = '';
    const label = owner.createElement('span');
    label.textContent = caption;
    label.setAttribute('part', 'score-grid-caption');
    label.setAttribute('aria-hidden', 'true');
    const host = owner.createElement('span');
    host.setAttribute('part', 'score-grid-input');
    host.dataset.gridField = name;
    wrapper.append(label, host);
    form.append(wrapper);
    return host;
  };
  const existingHost = field('Note', 'note', true);
  const existingLabel = existingHost.parentElement!;
  mounts.push(() => mountMenu(existingHost, {
    snapshot: () => ({items: existingItems.map((item) => item.label), index: Math.max(0, existingItems.findIndex((item) => item.value === existingValue)),
      disabled: disabled.has('form')}),
    select: (index) => {
      if (!editable() || !editing) return;
      const value = existingItems[index]?.value ?? '';
      try {
        if (value === '') editing.select([]);
        else if (value.startsWith('note:')) editing.select([NoteId(value.slice(5))]);
        message = ''; draw();
      } catch (error) { report(error); }
    },
    subscribe,
  }, {...common, label: 'Select existing note', cardHost: element}));
  const fields: HTMLElement[] = [];
  const textField = (label: string, caption: string, key: 'onset' | 'duration') => {
    const host = field(caption, key);
    fields.push(host.parentElement!);
    mounts.push(() => mountText(host, {snapshot: () => ({value: formValues[key], disabled: disabled.has('form')}), setValue: (value) => { formValues[key] = value; notify(); }, subscribe},
      {...common, label}));
  };
  const numberField = (label: string, caption: string, key: 'pitch' | 'velocity', min: number, max: number) => {
    const host = field(caption, key);
    fields.push(host.parentElement!);
    mounts.push(() => mountNumber(host, {snapshot: () => ({value: formValues[key], min, max, step: 1, disabled: disabled.has('form')}),
      setValue: (value) => { formValues[key] = value; notify(); }, subscribe}, {...common, label}));
  };
  textField('Onset (quarters)', 'Onset', 'onset');
  textField('Duration (quarters)', 'Length', 'duration');
  numberField('Written MIDI pitch', 'Pitch', 'pitch', 0, 127);
  numberField('Velocity', 'Velocity', 'velocity', 1, 127);
  const partHost = field('Part', 'part', true);
  const partLabel = partHost.parentElement!;
  mounts.push(() => mountMenu(partHost, {
    snapshot: () => ({items: partItems.map((item) => item.name), index: Math.max(0, partItems.findIndex((item) => item.id === partChoice)), disabled: disabled.has('form')}),
    select: (index) => { partChoice = partItems[index]?.id ?? partChoice; notify(); },
    subscribe,
  }, {...common, label: 'Insert into part', cardHost: element}));
  const actions = owner.createElement('div'); actions.dataset.gridActions = ''; actions.setAttribute('part', 'score-grid-actions'); form.append(actions);
  const formButton = (name: string, label: string, caption: string, primary: boolean, action: () => void): HTMLElement => {
    const host = owner.createElement('span'); host.setAttribute('part', 'score-grid-action'); host.dataset.gridAction = primary ? 'primary' : '';
    actions.append(host);
    mounts.push(() => mountButton(host, {snapshot: () => ({disabled: disabled.has(name)}), press: () => { if (!disposed) action(); }, subscribe}, {...common, label, text: caption}));
    return host;
  };
  const insert = formButton('insert', 'Insert note', 'Insert', false, () => numeric(true));
  const apply = formButton('apply', 'Apply to selected note', 'Apply', true, () => numeric(false));
  form.addEventListener('submit', (event) => { event.preventDefault(); numeric(false); });
  // Enter in a text or number field applies the values, once the field has sent what was typed.
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) numeric(false);
  });
  details.append(form);
  card.append(cardHeader, details);
  overlay.append(card);
  element.append(style, toolbar, viewport, overlay, instructions, feedback);

  function togglePanel(kind: 'values', trigger: HTMLElement): void {
    if (panel === kind) { closePanel(); return; }
    panel = kind; panelReturn = trigger;
    paintControls();
    existingHost.querySelector<HTMLElement>('button')?.focus();
  }
  function closePanel(restoreFocus = true): void {
    if (!panel) return;
    const trigger = panelReturn;
    panel = undefined; panelReturn = undefined;
    paintControls();
    if (restoreFocus && trigger && !trigger.hidden) trigger.querySelector<HTMLElement>('button')?.focus();
  }
  // The scrim closes the card; Escape closes it; Tab stays inside it.
  overlay.addEventListener('pointerdown', (event) => { if (event.target === overlay) closePanel(); });
  overlay.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePanel(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...card.querySelectorAll<HTMLElement>('button, select, input')].filter((node) => !(node as HTMLButtonElement).disabled && node.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0]; const last = focusable[focusable.length - 1];
    if (event.shiftKey && focusedIn(card) === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && focusedIn(card) === last) { event.preventDefault(); first.focus(); }
  });

  let disposed = false;
  let gesture: Gesture | undefined;
  let reportTimer: ReturnType<typeof setTimeout> | undefined;
  const pendingReports = new Set<keyof ScoreGridSettings>();
  const pendingZoom: Record<'pixelsPerQuarter' | 'noteHeight', {factor: number; anchor: {clientX: number; clientY: number}} | undefined> =
    {pixelsPerQuarter: undefined, noteHeight: undefined};
  let playback: ScoreGridPlayback | undefined;
  let message = '';
  let min = 48;
  let max = 84;
  let width = 1;
  let height = 1;
  let partsKey = '';
  let existingContent: Score | undefined;
  let existingSummary = '';
  let numericBinding = '';
  let staticRevision = 0;
  // The last full drawing covers [from, to] horizontally. Playback-only updates
  // and scrolling inside that range repaint nothing but the playback overlay.
  let drawn: {key: unknown; revision: number; from: number; to: number; viewportWidth: number; viewportHeight: number} | undefined;
  const drawnNotes = new Map<string, {rectangle: SVGElement; top: number; active: boolean}>();
  let playhead: SVGElement | undefined;
  const idleFill = options.noteColor ?? (options.noteRGB ? `rgb(${options.noteRGB})` : 'var(--wm-score-view-note,var(--sg-ink))');
  const activeFill = options.activeNoteColor ?? (options.activeNoteRGB ? `rgb(${options.activeNoteRGB})` : 'var(--wm-score-view-active-note,var(--wm-accent,#e25477))');
  // Selection rings and handles contrast with any note fill by reusing the surface background.
  const contrast = 'var(--sg-surface)';

  function committed(): Score { return editing ? editing.state.document.content : staticScore!; }
  function visible(): Score { return editing ? editing.state.interaction.draft?.content ?? editing.state.document.content : staticScore!; }
  function selectedIds(): readonly NoteId[] { return editing?.state.interaction.selectedNoteIds ?? []; }
  function has(feature: ScoreGridFeature): boolean { return features.has(feature); }
  function editable(): boolean { return !disposed && editing !== undefined && editing.state.available && editing.state.editable; }
  function laneVisible(): boolean { return settings.velocityLane && has('velocity'); }
  function grid(): Rational | undefined { return settings.snap === 'off' ? undefined : SNAP_QUARTERS[settings.snap]; }
  /** A drawn or nudged note's length: one grid step, or a sixteenth when snapping is off. */
  function step(): Rational { return grid() ?? new Rational(1, 4); }
  function commandContext(selection = selectedIds()): string {
    if (!editing) return '';
    const document = editing.state.document;
    return JSON.stringify([document.documentId, document.documentRevision, selection]);
  }
  function report(error: unknown): void {
    message = error instanceof Error ? error.message : String(error);
    draw(); options.onError?.(error);
  }
  function completed(result: ScoreEditResult): void {
    if (result.status === 'failed') report(result.error);
    else {
      message = result.status === 'committed' ? result.change.label : 'No change';
      draw();
      if (result.status === 'committed') options.onCommit?.(result);
    }
  }
  function currentContext(expectedContext: string): boolean {
    if (!editable()) return false;
    if (expectedContext !== commandContext()) {
      report(new ScoreEditError('revision-conflict', 'The selection or document changed; review the current values before applying.'));
      return false;
    }
    return true;
  }
  function cancelForCommand(expectedContext = commandContext()): boolean {
    if (!editable()) return false;
    cancel();
    return currentContext(expectedContext);
  }
  function run(label: string, operations: readonly ScoreEditOperation[], expectedContext = commandContext()): void {
    if (!editing || !cancelForCommand(expectedContext)) return;
    completed(editing.execute(label, operations));
  }
  function travelHistory(direction: 'undo' | 'redo'): void {
    if (editing && has('history') && cancelForCommand()) completed(editing[direction]());
  }
  function change(next: Partial<ScoreGridSettings>, key: keyof ScoreGridSettings, beforeDraw?: () => void, continuous = false): void {
    if (disposed) return;
    const updated = validSettings(settings, next);
    if (updated[key] === settings[key]) return;
    if (gesture) cancel();
    settings = updated;
    if (beforeDraw) { geometry(); beforeDraw(); }
    draw();
    if (!continuous) { options.onSettingsChange?.(settings, key); return; }
    // Zoom changes continuously during a pinch: report once it settles.
    pendingReports.add(key);
    if (reportTimer !== undefined) clearTimeout(reportTimer);
    reportTimer = setTimeout(flushReports, SETTINGS_REPORT_MS);
  }
  function flushReports(): void {
    if (reportTimer !== undefined) clearTimeout(reportTimer);
    reportTimer = undefined;
    const keys = [...pendingReports];
    pendingReports.clear();
    if (!disposed) for (const key of keys) options.onSettingsChange?.(settings, key);
  }
  function zoom(key: 'pixelsPerQuarter' | 'noteHeight', factor: number, anchor?: {clientX: number; clientY: number}, continuous = false): void {
    if (!has('zoom')) return;
    const [low, high] = key === 'pixelsPerQuarter' ? SCALE_RANGE : ROW_RANGE;
    const before = settings[key];
    const after = Math.round(Math.min(high, Math.max(low, before * factor)) * 1000) / 1000;
    if (after === before) return;
    // Keep the musical point under the pointer (or the viewport's leading edge) in place.
    const rect = viewport.getBoundingClientRect();
    const offset = key === 'pixelsPerQuarter'
      ? (anchor ? anchor.clientX - rect.left : 0) - KEY_WIDTH
      : (anchor ? anchor.clientY - rect.top : 0) - RULER_HEIGHT;
    const scroll = key === 'pixelsPerQuarter' ? viewport.scrollLeft : viewport.scrollTop;
    const units = (scroll + Math.max(0, offset)) / before;
    // Resize, scroll, then paint once, so the frame shows the new zoom at its anchored position.
    change({[key]: after}, key, () => {
      const target = Math.max(0, units * after - Math.max(0, offset));
      if (key === 'pixelsPerQuarter') viewport.scrollLeft = target; else viewport.scrollTop = target;
    }, continuous);
  }
  /** Apply wheel and pinch zoom at most once per frame, anchored at the latest pointer. */
  function queueZoom(key: 'pixelsPerQuarter' | 'noteHeight', factor: number, anchor: {clientX: number; clientY: number}): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const pending = pendingZoom[key];
    if (pending) { pending.factor *= factor; pending.anchor = anchor; return; }
    pendingZoom[key] = {factor, anchor};
    const view = owner.defaultView;
    const apply = () => {
      const zoomNow = pendingZoom[key];
      pendingZoom[key] = undefined;
      if (zoomNow && !disposed) zoom(key, zoomNow.factor, zoomNow.anchor, true);
    };
    if (view) view.requestAnimationFrame(apply); else apply();
  }
  function parseQuarter(text: string): Rational {
    const value = text.trim();
    const match = /^(-?\d+)(?:\/(\d+))?$/.exec(value);
    if (match) return new Rational(Number(match[1]), Number(match[2] ?? 1));
    if (/^-?\d+\.\d+$/.test(value)) {
      const places = value.length - value.indexOf('.') - 1;
      return new Rational(Number(value.replace('.', '')), 10 ** places);
    }
    throw new RangeError('Enter quarter values as integers, decimals, or fractions such as 1/3');
  }
  function integer(value: number, label: string, low: number, high: number): number {
    if (!Number.isSafeInteger(value) || value < low || value > high) throw new RangeError(`${label} must be an integer from ${low} to ${high}`);
    return value;
  }
  function newNote(at: Rational, length: Rational, midi: number, value: number): Extract<ScoreEditOperation, {type: 'insert-notes'}> {
    const content = committed();
    const selectedPart = content.getPart(PartId(partChoice)) ?? content.parts[0];
    if (!selectedPart) throw new Error('Add a part to the document before inserting notes');
    if (!Number.isSafeInteger(midi) || midi < 0 || midi > 127) throw new RangeError('Written MIDI pitch must be 0–127');
    return {type: 'insert-notes', notes: [{id: NoteId(makeId('note')), partId: selectedPart.id,
      pitch: Pitch.fromMidi(midi).toJSON(), onsetQuarters: at.toJSON(), durationQuarters: length.toJSON(),
      voice: selectedPart.notes[0]?.voice ?? VoiceId('1'), velocity: value}]};
  }
  function selectInserted(operation: Extract<ScoreEditOperation, {type: 'insert-notes'}>): void {
    if (!disposed && editing?.state.available && editing.state.document.content.getNote(operation.notes[0].id)) editing.select([operation.notes[0].id]);
  }
  function numeric(inserting: boolean): void {
    if (!editable() || !editing) return;
    try {
      const context = commandContext();
      if (numericBinding !== context) {
        report(new ScoreEditError('revision-conflict', 'The selection or document changed; review the current values before applying.'));
        return;
      }
      const at = parseQuarter(formValues.onset); const length = parseQuarter(formValues.duration);
      const midi = integer(formValues.pitch, 'Written MIDI pitch', 0, 127); const value = integer(formValues.velocity, 'Velocity', 1, 127);
      if (inserting) {
        if (!has('draw')) return;
        const operation = newNote(at, length, midi, value);
        run('Insert note', [operation], context);
        selectInserted(operation);
        return;
      }
      if (selectedIds().length !== 1) return;
      const note = committed().getNote(selectedIds()[0]);
      if (!note || note.rest || note.unpitched) return;
      // Fields equal to the committed baseline, or owned by a disabled feature, submit nothing.
      const operations: ScoreEditOperation[] = [];
      if (has('move') && !at.eq(note.onsetQuarters)) operations.push({type: 'move-notes', noteIds: [note.id], deltaQuarters: at.sub(note.onsetQuarters).toJSON()});
      if (has('resize') && !length.eq(note.duration.quarters)) operations.push({type: 'resize-notes', noteIds: [note.id], durationQuarters: length.toJSON()});
      if (has('move') && midi !== note.pitch.midi) operations.push({type: 'transpose-notes', noteIds: [note.id], semitones: midi - note.pitch.midi});
      if (has('velocity') && value !== note.velocity) operations.push({type: 'set-velocity', noteIds: [note.id], velocity: value});
      if (operations.length) run('Change note values', operations, context);
      else if (cancelForCommand(context)) { message = 'No change'; draw(); }
    } catch (error) { report(error); }
  }

  // ---- Geometry ----
  function noteLaneTop(midi: number): number { return RULER_HEIGHT + (max - midi) * settings.noteHeight; }
  function quarterX(quarters: number): number { return KEY_WIDTH + quarters * settings.pixelsPerQuarter; }
  function pitchedNotes(score: Score): Note[] { return score.parts.flatMap((item) => item.notes.filter((note) => !note.rest && !note.unpitched)); }
  function geometry(): void {
    const notes = pitchedNotes(committed());
    // A one-sided explicit bound limits the computed side instead of being crossed by it.
    min = options.minPitch ?? Math.min(options.maxPitch ?? 127, Math.max(0, notes.reduce((value, note) => Math.min(value, note.pitch.midi - 2), 48)));
    max = options.maxPitch ?? Math.max(options.minPitch ?? 0, Math.min(127, notes.reduce((value, note) => Math.max(value, note.pitch.midi + 2), 84)));
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max > 127 || min > max) throw new RangeError('Invalid grid pitch range');
    width = Math.ceil(quarterX(Math.max(16, Math.ceil(visible().durationQuarters.toFloat() + 4))));
    height = RULER_HEIGHT + (max - min + 1) * settings.noteHeight + (laneVisible() ? LANE_HEIGHT : 0);
    svg.setAttribute('width', String(width)); svg.setAttribute('height', String(height));
    svg.style.width = `${width}px`; svg.style.height = `${height}px`; svg.style.maxWidth = 'none';
    const rows = (max - min + 1) * settings.noteHeight;
    canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
    ruler.style.width = `${width}px`;
    rulerHost.style.width = `${width - KEY_WIDTH}px`;
    for (const [node, h] of [[laneSvg, LANE_HEIGHT]] as const) {
      node.setAttribute('width', String(width - KEY_WIDTH)); node.setAttribute('height', String(h));
      // Overlays draw in canvas x coordinates; the view box skips the key column.
      node.setAttribute('viewBox', `${KEY_WIDTH} 0 ${width - KEY_WIDTH} ${h}`);
    }
    keys.style.height = `${rows}px`;
    lane.style.width = `${width}px`;
    lane.style.display = laneVisible() ? 'flex' : 'none';
  }
  function frame(): {left: number; right: number; top: number; bottom: number; laneTop: number} {
    const left = viewport.scrollLeft;
    const top = viewport.scrollTop;
    const right = Math.min(width, left + (viewport.clientWidth || 900));
    const bottom = Math.min(height, top + (viewport.clientHeight || height));
    return {left, right, top, bottom, laneTop: bottom - LANE_HEIGHT};
  }
  function shape(tag: string, attributes: Record<string, string | number>, text?: string, parent: Element = svg): SVGElement {
    const node = owner.createElementNS(SVG, tag) as SVGElement;
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = text;
    parent.append(node); return node;
  }
  function box(note: Note): {x: number; width: number; top: number} {
    return {x: quarterX(note.onsetQuarters.toFloat()), width: Math.max(4, note.duration.quarters.toFloat() * settings.pixelsPerQuarter), top: noteLaneTop(note.pitch.midi)};
  }
  function band(top: number, active: boolean): {y: number; height: number} {
    const lane = settings.noteHeight;
    // Sounding notes fill their lane: a size cue in addition to the active colour.
    return active ? {y: top + .5, height: Math.max(2, lane - 1)} : {y: top + 2, height: Math.max(2, lane - 4)};
  }
  function velocityY(value: number, laneTop: number): number { return laneTop + LANE_HEIGHT - 6 - (value / 127) * (LANE_HEIGHT - 14); }

  // ---- Drawing ----
  function draw(): void {
    if (disposed) return;
    geometry();
    svg.replaceChildren(); drawnNotes.clear(); playhead = undefined;
    const {left, right} = frame();
    // Read the viewport box before appending shapes: a read after them forces a layout of the whole grid.
    const viewportWidth = viewport.clientWidth, viewportHeight = viewport.clientHeight;
    // Overscan one viewport each side so ordinary scrolling needs no redraw.
    const span = Math.max(1, right - left);
    const from = Math.max(0, left - span);
    const to = Math.min(width, right + span);
    const lane = settings.noteHeight;
    const gridBottom = RULER_HEIGHT + (max - min + 1) * lane;
    const score = visible();
    for (let midi = min; midi <= max; midi++) {
      shape('rect', {x: Math.max(KEY_WIDTH, from), y: noteLaneTop(midi), width: Math.max(0, to - Math.max(KEY_WIDTH, from)), height: lane,
        fill: BLACK.has(midi % 12) ? 'color-mix(in srgb, currentColor 7%, transparent)' : 'transparent',
        stroke: 'color-mix(in srgb, currentColor 8%, transparent)', 'stroke-width': midi % 12 === 0 ? 1 : .5, 'pointer-events': 'none'});
    }
    // The kit's sparse dots: a subdivision fainter than a beat, a beat than a bar.
    const dots = (at: number, opacity: string, data: Record<string, number> = {}) => shape('line', {x1: quarterX(at), x2: quarterX(at), y1: RULER_HEIGHT, y2: gridBottom,
      stroke: 'currentColor', 'stroke-opacity': opacity, 'stroke-dasharray': '1 4', 'pointer-events': 'none', ...data});
    const bars = barLines(score, (to - KEY_WIDTH) / settings.pixelsPerQuarter + 1).filter((bar) => quarterX(bar.quarter + bar.length) >= from && quarterX(bar.quarter) <= to);
    const subdivision = grid();
    for (const bar of bars) {
      const barEnd = bar.quarter + bar.length;
      // Subdivisions follow the snap grid; lines closer than 6px are omitted, not merged.
      const sub = subdivision && subdivision.toFloat() * settings.pixelsPerQuarter >= 6 ? subdivision.toFloat() : undefined;
      if (sub) {
        for (let at = bar.quarter + sub; at < barEnd - 1e-9; at += sub) {
          if (isBeat(at - bar.quarter, bar.beat)) continue;
          dots(at, '.3');
        }
      }
      for (let at = bar.quarter + bar.beat; at < barEnd - 1e-9; at += bar.beat) {
        dots(at, '.5');
      }
      dots(bar.quarter, '.9', {'data-bar': bar.number});
    }
    const selected = new Set<string>(selectedIds());
    const draft = editing?.state.interaction.draft;
    const base = committed();
    const drawnRange: Note[] = [];
    for (const note of pitchedNotes(score)) {
      if (note.pitch.midi < min || note.pitch.midi > max) continue;
      const {x, width: noteWidth, top: noteTop} = box(note);
      if (x + noteWidth < from || x > to) continue;
      drawnRange.push(note);
      const isSelected = selected.has(note.id);
      const drafted = Boolean(draft && base.getNote(note.id) !== note);
      // Selection, draft and playing states each have a non-colour cue: double ring, dashes, lane height.
      const rectangle = shape('rect', {x, ...band(noteTop, false), width: noteWidth - 1, fill: idleFill,
        'fill-opacity': drafted ? .55 : .35 + .65 * (note.velocity / 127),
        stroke: isSelected && !drafted ? contrast : 'currentColor', 'stroke-width': isSelected || drafted ? 1.5 : .5,
        'stroke-dasharray': drafted ? '4 2' : 'none', 'data-note-id': note.id,
        'data-selected': String(isSelected), 'data-draft': String(drafted), 'data-active': 'false',
        'aria-label': `${note.pitch.toString()}, quarter ${note.onsetQuarters}, duration ${note.duration.quarters}, velocity ${note.velocity}${isSelected ? ', selected' : ''}`, role: 'img'});
      const title = owner.createElementNS(SVG, 'title'); title.textContent = rectangle.getAttribute('aria-label'); rectangle.append(title);
      drawnNotes.set(note.id, {rectangle, top: noteTop, active: false});
      if (isSelected) {
        shape('rect', {x: x - 2, y: noteTop + .75, width: noteWidth + 3, height: Math.max(2, lane - 1.5), fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.5, 'data-selection-outline': '', 'pointer-events': 'none'});
        if (editable() && has('resize')) {
          shape('line', {x1: x + noteWidth - 5, x2: x + noteWidth - 5, y1: noteTop + Math.min(5, lane / 3), y2: noteTop + lane - Math.min(5, lane / 3),
            stroke: contrast, 'stroke-width': 2, 'data-resize-handle': '', 'pointer-events': 'none'});
        }
      }
    }
    paintMarquee();
    drawRuler(bars);
    drawKeys();
    drawLane(drawnRange, selected, from, to);
    drawn = {key: editing ? editing.state : staticScore, revision: staticRevision, from, to, viewportWidth, viewportHeight};
    paintControls();
    paintPlayback();
  }
  /** Bar numbers, and bar.beat ticks once beats have room, for the ruler's timeline in quarters from the first row. */
  function drawRuler(bars: readonly BarLine[]): void {
    const ticks: TimelineTick[] = [];
    for (const bar of bars) {
      const labelBeats = bar.beat * settings.pixelsPerQuarter >= 40;
      for (let beat = 0, at = bar.quarter; at < bar.quarter + bar.length - 1e-9; beat++, at += bar.beat) {
        if (beat > 0 && !labelBeats) break;
        ticks.push({id: `${bar.number}.${beat + 1}`, position: at, label: beat ? `${bar.number}.${beat + 1}` : String(bar.number), level: beat ? 'minor' : 'major'});
      }
    }
    rulerTicks = ticks;
    timeline?.update();
  }
  /** The key column follows the pitch range: one row per pitch, octave names on C. */
  function drawKeys(): void {
    keyboard?.update();
  }
  /** One stem per drawn note, in canvas x and lane-local y coordinates. */
  function drawLane(notes: readonly Note[], selected: ReadonlySet<string>, from: number, to: number): void {
    laneSvg.replaceChildren();
    if (!laneVisible()) return;
    for (const value of [32, 64, 96, 127]) {
      shape('line', {x1: Math.max(KEY_WIDTH, from), x2: to, y1: velocityY(value, 0), y2: velocityY(value, 0), stroke: 'currentColor', 'stroke-opacity': '.08'}, undefined, laneSvg);
    }
    for (const note of notes) {
      const x = quarterX(note.onsetQuarters.toFloat());
      const y = velocityY(note.velocity, 0);
      const isSelected = selected.has(note.id);
      // Selected stems are solid ink with a larger square head; idle stems are muted.
      shape('line', {x1: x + 1, x2: x + 1, y1: LANE_HEIGHT - 6, y2: y, stroke: isSelected ? 'var(--sg-ink)' : 'var(--sg-muted)', 'stroke-width': isSelected ? 2 : 1}, undefined, laneSvg);
      const head = isSelected ? 7 : 5;
      shape('rect', {x: x + 1 - head / 2, y: y - head / 2, width: head, height: head, fill: isSelected ? 'var(--sg-ink)' : contrast, stroke: isSelected ? 'var(--sg-ink)' : 'var(--sg-muted)', 'stroke-width': 1,
        'data-velocity-note-id': note.id}, undefined, laneSvg);
    }
  }
  function paintMarquee(): void {
    if (!gesture || gesture.kind !== 'marquee' || !gesture.changed) return;
    const bounds = gesture as Gesture & {currentX?: number; currentY?: number};
    const x = Math.min(bounds.x, bounds.currentX ?? bounds.x); const y = Math.min(bounds.y, bounds.currentY ?? bounds.y);
    shape('rect', {x, y, width: Math.abs((bounds.currentX ?? bounds.x) - bounds.x), height: Math.abs((bounds.currentY ?? bounds.y) - bounds.y),
      fill: 'color-mix(in srgb, currentColor 8%, transparent)', stroke: 'currentColor', 'stroke-dasharray': '3 2', 'data-marquee': '', 'pointer-events': 'none'});
  }
  /** `hidden` alone loses to an author `display`, so hiding also writes an inline `none`. */
  function show(node: HTMLElement, shown: boolean): void {
    node.hidden = !shown;
    node.style.display = shown ? '' : 'none';
  }
  function paintControls(): void {
    const enabled = editable();
    const state = editing?.state;
    // A read-only grid is a labelled graphic, not a tab stop with hidden instructions.
    svg.setAttribute('role', enabled ? 'application' : 'img');
    if (enabled) { svg.setAttribute('tabindex', '0'); svg.setAttribute('aria-describedby', instructions.id); }
    else { svg.removeAttribute('tabindex'); svg.removeAttribute('aria-describedby'); }
    svg.style.cursor = !enabled ? 'default' : settings.tool === 'draw' ? 'crosshair' : 'default';
    element.dataset.editState = !editing ? 'static' : !state!.available ? 'unavailable' : state!.interaction.draft ? 'draft' : enabled ? 'ready' : 'readonly';
    element.dataset.tool = settings.tool;
    const shown = Boolean(editing && state!.available && state!.editable);
    show(toolbar, shown); instructions.hidden = !shown;
    // A card for a feature that is no longer offered, or a closed editor, closes.
    if (!shown) { panel = undefined; panelReturn = undefined; }
    show(overlay, panel !== undefined);
    show(details, panel === 'values');
    cardTitle.textContent = 'Note values';
    if (!shown || !editing || !state) {
      // A grid that cannot be edited lets no object take input.
      disabled.clear();
      for (const name of ['form', 'insert', 'apply', 'delete', 'undo', 'redo']) disabled.add(name);
      notify();
      return;
    }
    instructions.textContent = helpText();
    show(tools, has('draw'));
    show(toolsDivider, has('draw'));
    pressed.clear();
    pressed.add(settings.tool);
    if (settings.velocityLane) pressed.add('velocity-lane');
    if (panel === 'values') pressed.add('values');
    show(snapGroup, has('snap'));
    show(laneGroup, has('velocity'));
    show(zoomDivider, has('zoom'));
    show(zoomGroup, has('zoom'));
    show(editDivider, has('delete') || has('history'));
    show(editGroup, has('delete'));
    show(historyGroup, has('history'));
    const content = state.document.content;
    const key = content.parts.map((value) => `${value.id}:${value.name}`).join('|');
    if (key !== partsKey) {
      partsKey = key;
      partItems = content.parts.map((value) => ({id: String(value.id), name: value.name}));
      if (!content.getPart(PartId(partChoice))) partChoice = partItems[0]?.id ?? '';
    }
    const committedNote = content.getNote(selectedIds()[0]);
    const listedSelection = selectedIds().length === 1 && committedNote && !committedNote.rest && !committedNote.unpitched;
    const summaryText = selectedIds().length > 1 ? `${selectedIds().length} notes selected` :
      selectedIds().length && !listedSelection ? 'Selection outside piano roll' : '';
    if (existingContent !== content || existingSummary !== summaryText) {
      existingContent = content; existingSummary = summaryText;
      existingItems = [{value: '', label: 'No selection'}];
      if (summaryText) existingItems.push({value: 'selection', label: summaryText});
      for (const [partIndex, item] of content.parts.entries()) {
        const notes = item.notes.filter((note) => !note.rest && !note.unpitched).sort((a, b) =>
          a.onsetQuarters.cmp(b.onsetQuarters) || a.pitch.midi - b.pitch.midi || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        for (const [noteIndex, note] of notes.entries()) {
          existingItems.push({value: `note:${note.id}`, label: `${item.name} (part ${partIndex + 1}) · ${note.pitch.toString()} · quarter ${note.onsetQuarters} · voice ${note.voice} · note ${noteIndex + 1}`});
        }
      }
    }
    existingValue = listedSelection ? `note:${committedNote.id}` : summaryText ? 'selection' : '';
    const nextNumericBinding = commandContext();
    const bindingChanged = numericBinding !== nextNumericBinding;
    numericBinding = nextNumericBinding;
    // Pending values belong to this committed target/revision, never to a shared
    // preview or a later selection. Same-binding redraws preserve form input.
    if (listedSelection && bindingChanged) {
      formValues.onset = committedNote.onsetQuarters.toString(); formValues.duration = committedNote.duration.quarters.toString();
      formValues.pitch = committedNote.pitch.midi; formValues.velocity = committedNote.velocity;
    }
    const [onsetLabel, durationLabel, pitchLabel, velocityLabel] = fields;
    onsetLabel.hidden = !has('move') && !has('draw'); pitchLabel.hidden = !has('move') && !has('draw');
    durationLabel.hidden = !has('resize') && !has('draw'); velocityLabel.hidden = !has('velocity') && !has('draw');
    partLabel.hidden = !has('draw'); insert.hidden = !has('draw');
    apply.hidden = !has('move') && !has('resize') && !has('velocity');
    existingLabel.hidden = false;
    disabled.clear();
    if (!enabled || !selectedIds().length) disabled.add('delete');
    if (!enabled || !state.history.canUndo) disabled.add('undo');
    if (!enabled || !state.history.canRedo) disabled.add('redo');
    if (!enabled) { disabled.add('form'); disabled.add('insert'); }
    if (!enabled || !listedSelection) disabled.add('apply');
    notify();
  }
  function helpText(): string {
    const parts = ['Click a note to select; Shift-click adds to the selection; drag empty space to select an area.'];
    if (has('move')) parts.push('Drag a note to move it in time and pitch.');
    if (has('resize')) parts.push('Drag its right edge to resize.');
    if (has('draw')) parts.push(`With the Draw tool (B), click or drag empty space to add a note${has('delete') ? ' and click a note to remove it' : ''}; in Select, double-click or Alt-drag to add.`);
    if (has('velocity')) parts.push('In the velocity lane, drag a note’s stem up or down.');
    if (has('move')) parts.push('Arrow keys nudge.');
    if (has('resize')) parts.push('Shift+Left/Right resizes.');
    if (has('delete')) parts.push('Delete removes.');
    if (has('history')) parts.push('Ctrl/Cmd+Z undoes.');
    if (has('zoom')) parts.push('Ctrl/Cmd+wheel zooms time; Alt+wheel zooms rows.');
    parts.push('Escape cancels. Note values offers every edit without a pointer.');
    return parts.join(' ');
  }
  /**
   * Scroll the rows to the notes of the page when none of them is seen: the grid spans at least C3 to C6, and in a
   * low view a bass would open, and play, on empty rows. Rows that show a note stay where the reader has them.
   */
  function bringNotes(): void {
    const top = viewport.scrollTop, seen = viewport.clientHeight - RULER_HEIGHT - (laneVisible() ? LANE_HEIGHT : 0);
    if (seen <= settings.noteHeight || gesture) return;
    const left = viewport.scrollLeft, right = left + viewport.clientWidth;
    const boxes = pitchedNotes(committed()).map(box);
    const page = boxes.filter((note) => note.x + note.width > left + KEY_WIDTH && note.x < right).map((note) => note.top).sort((a, b) => a - b);
    // Nothing yet, as before a late entry: go to where the music begins.
    if (!page.length && boxes.length) page.push(boxes.reduce((first, note) => note.x < first.x ? note : first).top);
    if (!page.length || page.some((row) => row >= top + RULER_HEIGHT && row + settings.noteHeight <= top + RULER_HEIGHT + seen)) return;
    viewport.scrollTop = Math.max(0, page[page.length >> 1]! + settings.noteHeight / 2 - RULER_HEIGHT - seen / 2);
  }
  /** Where the playing position last was, and whether it was within what is seen. */
  let followed: {seconds: number; inSight: boolean; left: number} | undefined;
  /**
   * Turn the page with the player: when the playing position goes out of what is seen, the view is put where it is,
   * a little in from the left. Only while the reader was with it — a position that was in sight a moment ago, on a page nobody has moved since — or
   * when it jumps, as a seek does: someone who scrolled away to read another bar is left there. Never under a drag.
   */
  function follow(seconds: number | null): void {
    if (seconds === null) { followed = undefined; return; }
    const shown = viewport.clientWidth;
    if (!shown || shown <= KEY_WIDTH * 2 || gesture) return;
    const x = quarterX(committed().timeMap.secondsToQuarters(seconds).toFloat());
    const inSight = () => x >= viewport.scrollLeft + KEY_WIDTH && x <= viewport.scrollLeft + shown - 8;
    const jumped = followed !== undefined && Math.abs(seconds - followed.seconds) > 1;
    // The reader was with it if it was in sight and the page has not been moved since.
    const reading = followed === undefined || (followed.inSight && viewport.scrollLeft === followed.left);
    if (!inSight() && (reading || jumped)) {
      viewport.scrollLeft = Math.max(0, x - KEY_WIDTH - (shown - KEY_WIDTH) * 0.1);
      bringNotes();
    }
    followed = {seconds, inSight: inSight(), left: viewport.scrollLeft};
  }
  /** Playhead, sounding notes and status over the current drawing; writes only what changed. */
  function paintPlayback(): void {
    const seconds = playback?.seconds ?? null;
    let active: ReadonlySet<string>;
    if (!playback || seconds === null) active = new Set();
    else if (playback.activeNoteIds) active = playback.activeNoteIds;
    else {
      const at = committed().timeMap.secondsToQuarters(seconds);
      active = new Set(pitchedNotes(committed()).filter((note) => note.onsetQuarters.lte(at) && at.lt(note.offsetQuarters)).map((note) => note.id));
    }
    for (const [id, item] of drawnNotes) {
      const on = active.has(id);
      if (on === item.active) continue;
      item.active = on;
      const {y, height: bandHeight} = band(item.top, on);
      item.rectangle.setAttribute('y', String(y)); item.rectangle.setAttribute('height', String(bandHeight));
      item.rectangle.setAttribute('fill', on ? activeFill : idleFill); item.rectangle.setAttribute('data-active', String(on));
    }
    const rulerAt = seconds === null ? -1 : committed().timeMap.secondsToQuarters(seconds).toFloat();
    if (rulerAt !== rulerPlayhead) { rulerPlayhead = rulerAt; timeline?.update(); }
    if (seconds === null) { playhead?.remove(); playhead = undefined; }
    else {
      const x = String(quarterX(rulerAt));
      if (!playhead) {
        playhead = shape('line', {y1: RULER_HEIGHT, y2: RULER_HEIGHT + (max - min + 1) * settings.noteHeight, stroke: 'currentColor', 'stroke-width': 1, 'data-playhead': '', 'pointer-events': 'none'});
      }
      playhead.setAttribute('x1', x); playhead.setAttribute('x2', x);
    }
    const playbackState = !playback ? 'unbound' : seconds === null ? 'pending' : 'ready';
    if (element.dataset.playbackState !== playbackState) element.dataset.playbackState = playbackState;
    if (!editing) { if (feedback.textContent) feedback.textContent = ''; feedback.hidden = true; return; }
    feedback.hidden = false;
    const state = editing.state;
    const text = message || state.error?.message || `${state.interaction.draft ? 'Draft · ' : ''}${selectedIds().length} selected${!state.available ? ' · Document unavailable' : !editable() ? ' · Read only' : ''}${playback && seconds === null ? ' · Playback pending or unavailable' : ''}`;
    // Rewriting identical text on every playback frame would re-announce or churn the live region.
    if (feedback.textContent !== text) feedback.textContent = text;
  }

  // ---- Pointer and keyboard ----
  function point(event: MouseEvent): {x: number; y: number} {
    const rect = svg.getBoundingClientRect();
    return {x: (event.clientX - rect.left) * (rect.width ? width / rect.width : 1), y: (event.clientY - rect.top) * (rect.height ? height / rect.height : 1)};
  }
  function region(position: {x: number; y: number}): 'grid' | 'lane' | 'ruler' | 'keys' {
    const {left, top, laneTop} = frame();
    if (laneVisible() && position.y >= laneTop) return 'lane';
    if (position.y < top + RULER_HEIGHT || position.y >= RULER_HEIGHT + (max - min + 1) * settings.noteHeight) return 'ruler';
    if (position.x < left + KEY_WIDTH) return 'keys';
    return 'grid';
  }
  function quarterAt(x: number): number { return Math.max(0, (x - KEY_WIDTH) / settings.pixelsPerQuarter); }
  function snapDelta(quarters: number): Rational {
    const unit = grid() ?? FINE;
    return unit.mul(new Rational(Math.round(quarters / unit.toFloat())));
  }
  /** Insertion uses the grid cell under the pointer, so the new note covers the point that created it. */
  function cell(x: number): Rational {
    const unit = grid() ?? FINE;
    return unit.mul(new Rational(Math.floor(quarterAt(x) / unit.toFloat() + 1e-9)));
  }
  function lanePitch(y: number): number { return Math.max(min, Math.min(max, max - Math.floor((y - RULER_HEIGHT) / settings.noteHeight))); }
  /**
   * Hit-test the displayed geometry, not event.target: selection and cancellation redraw the
   * grid, detaching the pressed node, so later click/dblclick events target the SVG itself.
   */
  function hit(position: {x: number; y: number}): Note | undefined {
    let found: NoteId | undefined;
    for (const note of pitchedNotes(visible())) {
      if (note.pitch.midi < min || note.pitch.midi > max) continue;
      const {x, width: noteWidth, top} = box(note);
      if (position.x >= x && position.x < x + noteWidth && position.y >= top && position.y < top + settings.noteHeight) found = note.id;
    }
    return found ? committed().getNote(found) : undefined;
  }
  /** The velocity stem nearest the pointer among notes whose span covers it. */
  function velocityHit(position: {x: number; y: number}): Note | undefined {
    const {laneTop} = frame();
    let best: Note | undefined; let distance = Infinity;
    for (const note of pitchedNotes(committed())) {
      if (note.pitch.midi < min || note.pitch.midi > max) continue;
      const {x, width: noteWidth} = box(note);
      if (position.x < x - 4 || position.x > Math.max(x + 6, x + noteWidth)) continue;
      const gap = Math.abs(velocityY(note.velocity, laneTop) - position.y) + Math.abs(position.x - x) / 4;
      if (gap < distance) { distance = gap; best = note; }
    }
    return best;
  }
  function preview(operations: readonly ScoreEditOperation[]): void {
    const pending = gesture;
    if (!pending || !editing) return;
    if (!currentContext(pending.context)) { cancel(); return; }
    const result = editing.preview(operations);
    if (gesture !== pending || disposed) return;
    pending.valid = result.status === 'preview'; pending.changed = true;
    if (result.status === 'preview') { message = ''; options.onPreview?.(result); }
    else { editing.cancel(); report(result.error); }
  }
  function cancel(): void {
    const previous = gesture; gesture = undefined;
    if (previous && svg.hasPointerCapture?.(previous.pointerId)) svg.releasePointerCapture(previous.pointerId);
    if (previous?.kind === 'marquee') draw();
    editing?.cancel();
  }
  function begin(event: PointerEvent, value: Omit<Gesture, 'pointerId' | 'revision'>): void {
    gesture = {pointerId: event.pointerId, revision: editing!.state.document.documentRevision, ...value};
    svg.setPointerCapture?.(event.pointerId);
  }
  function startInsert(event: PointerEvent, position: {x: number; y: number}, context: string): void {
    if (!editing || !cancelForCommand(context)) return;
    try {
      const insertContext = commandContext(event.shiftKey ? selectedIds() : []);
      if (!event.shiftKey) editing.select([]);
      if (!currentContext(insertContext)) return;
      const operation = newNote(cell(position.x), step(), lanePitch(position.y), 100);
      begin(event, {context: insertContext, ...position, kind: 'insert', notes: [], insert: operation, valid: true, changed: false});
      preview([operation]);
    } catch (error) { cancel(); report(error); }
  }
  function down(event: PointerEvent): void {
    // A gesture is the finger's that began it: another that lands meanwhile changes nothing.
    if (!editable() || !editing || event.button !== 0 || (gesture && event.isPrimary === false)) return;
    const position = point(event);
    const area = region(position);
    if (area === 'ruler' || area === 'keys') return;
    event.preventDefault(); svg.focus();
    const context = commandContext();
    if (area === 'lane') {
      const note = velocityHit(position);
      if (!note || !cancelForCommand(context)) return;
      const selected = selectedIds();
      const gestureContext = commandContext(selected.includes(note.id) ? selected : [note.id]);
      if (!selected.includes(note.id)) editing.select([note.id]);
      if (!currentContext(gestureContext)) return;
      begin(event, {context: gestureContext, ...position, kind: 'velocity',
        notes: selectedIds().map((id) => committed().getNote(id)!).filter(Boolean), valid: true, changed: false});
      return;
    }
    const note = hit(position);
    if (!note) {
      if (has('draw') && (settings.tool === 'draw' || event.altKey)) { startInsert(event, position, context); return; }
      if (!cancelForCommand(context)) return;
      const base = event.shiftKey ? selectedIds() : [];
      if (!event.shiftKey) editing.select([]);
      begin(event, {context: commandContext(), ...position, kind: 'marquee', notes: [], base, valid: true, changed: false});
      return;
    }
    if (!cancelForCommand(context)) return;
    const selected = selectedIds();
    if (settings.tool === 'draw' && has('delete') && !event.shiftKey) {
      run('Delete notes', [{type: 'delete-notes', noteIds: [note.id]}]);
      return;
    }
    if (event.shiftKey) {
      editing.select(selected.includes(note.id) ? selected.filter((id) => id !== note.id) : [...selected, note.id]);
      return;
    }
    const gestureContext = commandContext(selected.includes(note.id) ? selected : [note.id]);
    if (!selected.includes(note.id)) editing.select([note.id]);
    if (!currentContext(gestureContext)) return;
    const edge = quarterX(note.offsetQuarters.toFloat());
    const onEdge = edge - position.x <= Math.min(8, note.duration.quarters.toFloat() * settings.pixelsPerQuarter / 3);
    const kind = onEdge && has('resize') ? 'resize' : has('move') ? 'move' : undefined;
    if (!kind) return;
    begin(event, {context: gestureContext, ...position, kind,
      notes: selectedIds().map((id) => committed().getNote(id)!).filter(Boolean), valid: true, changed: false});
  }
  function move(event: PointerEvent): void {
    const pending = gesture;
    if (!pending || event.pointerId !== pending.pointerId || !editable() || !editing) return;
    // No pressed primary button means its pointerup was lost; never keep previewing that gesture.
    if ((event.buttons & 1) === 0) { cancel(); return; }
    if (!currentContext(pending.context)) { cancel(); return; }
    const position = point(event);
    if (pending.kind === 'marquee') {
      Object.assign(pending, {currentX: position.x, currentY: position.y});
      if (!pending.changed && Math.abs(position.x - pending.x) < 3 && Math.abs(position.y - pending.y) < 3) return;
      pending.changed = true;
      const [x1, x2] = [Math.min(pending.x, position.x), Math.max(pending.x, position.x)];
      const [y1, y2] = [Math.min(pending.y, position.y), Math.max(pending.y, position.y)];
      const inside = pitchedNotes(committed()).filter((note) => {
        if (note.pitch.midi < min || note.pitch.midi > max) return false;
        const {x, width: noteWidth, top} = box(note);
        return x < x2 && x + noteWidth > x1 && top < y2 && top + settings.noteHeight > y1;
      }).map((note) => note.id);
      const next = [...new Set([...(pending.base ?? []), ...inside])];
      const current = selectedIds();
      if (next.length !== current.length || next.some((id, index) => id !== current[index])) editing.select(next);
      pending.context = commandContext();
      draw();
      return;
    }
    if (pending.kind === 'velocity') {
      const delta = Math.round((pending.y - position.y) / (LANE_HEIGHT - 14) * 127);
      if (!pending.changed && delta === 0) return;
      preview(pending.notes.map((note) => ({type: 'set-velocity', noteIds: [note.id], velocity: Math.max(1, Math.min(127, note.velocity + delta))})));
      return;
    }
    const delta = snapDelta((position.x - pending.x) / settings.pixelsPerQuarter);
    if (pending.kind === 'insert' && pending.insert) {
      const start = Rational.from(pending.insert.notes[0].onsetQuarters);
      const end = snapDelta(quarterAt(position.x));
      const length = end.sub(start).gt(step()) ? end.sub(start) : step();
      preview([{...pending.insert, notes: pending.insert.notes.map((note) => ({...note, durationQuarters: length.toJSON()}))}]);
      return;
    }
    if (pending.kind === 'resize') {
      if (!pending.changed && delta.isZero()) return;
      const shortest = grid() ?? FINE;
      preview(pending.notes.map((note) => {
        const next = note.duration.quarters.add(delta);
        return {type: 'resize-notes', noteIds: [note.id], durationQuarters: (next.gt(shortest) ? next : shortest).toJSON()};
      }));
      return;
    }
    const semitones = Math.round((pending.y - position.y) / settings.noteHeight);
    if (!pending.changed && delta.isZero() && semitones === 0) return;
    // Clamp at the score start and the MIDI range instead of failing the whole drag.
    const earliest = pending.notes.reduce((value, note) => note.onsetQuarters.lt(value) ? note.onsetQuarters : value, pending.notes[0]?.onsetQuarters ?? Rational.ZERO);
    const shift = earliest.add(delta).lt(Rational.ZERO) ? earliest.neg() : delta;
    const low = Math.min(...pending.notes.map((note) => note.pitch.midi)); const high = Math.max(...pending.notes.map((note) => note.pitch.midi));
    const transpose = Math.max(-low, Math.min(127 - high, semitones));
    preview([{type: 'move-notes', noteIds: pending.notes.map((note) => note.id), deltaQuarters: shift.toJSON()},
      {type: 'transpose-notes', noteIds: pending.notes.map((note) => note.id), semitones: transpose}]);
  }
  function up(event: PointerEvent): void {
    const pending = gesture;
    if (!pending || event.pointerId !== pending.pointerId || !editing) return;
    gesture = undefined;
    if (svg.hasPointerCapture?.(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    if (pending.kind === 'marquee') { draw(); return; }
    if (!pending.valid || !currentContext(pending.context)) { editing.cancel(); return; }
    if (pending.changed) {
      const operations = editing.state.interaction.draft?.operations;
      const label = pending.kind === 'resize' ? 'Resize notes' : pending.kind === 'insert' ? 'Insert note' : pending.kind === 'velocity' ? 'Change velocity' : 'Move notes';
      if (operations) run(label, operations, pending.context);
      if (pending.insert) selectInserted(pending.insert);
    }
  }
  function doubleClick(event: MouseEvent): void {
    if (!editable() || !has('draw') || settings.tool === 'draw') return;
    const position = point(event);
    if (region(position) !== 'grid' || hit(position)) return;
    try {
      const operation = newNote(cell(position.x), step(), lanePitch(position.y), 100);
      run('Insert note', [operation]);
      selectInserted(operation);
    } catch (error) { report(error); }
  }
  function key(event: KeyboardEvent): void {
    if (!editable() || !editing) return;
    const command = event.ctrlKey || event.metaKey;
    const ids = selectedIds();
    // Leave an Escape that cancels nothing to enclosing handlers such as a dialog.
    if (event.key === 'Escape') { if (gesture || editing.state.interaction.draft) { event.preventDefault(); cancel(); } return; }
    if (command && event.key.toLowerCase() === 'a') {
      event.preventDefault(); editing.select(pitchedNotes(committed()).map((note) => note.id)); return;
    }
    if (command && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
      if (!has('history')) return;
      event.preventDefault(); travelHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo'); return;
    }
    if (!command && !event.altKey && event.key.toLowerCase() === 'b' && has('draw')) {
      event.preventDefault(); change({tool: settings.tool === 'draw' ? 'select' : 'draw'}, 'tool'); return;
    }
    if (!ids.length) return;
    if ((event.key === 'Delete' || event.key === 'Backspace') && has('delete')) { event.preventDefault(); run('Delete notes', [{type: 'delete-notes', noteIds: ids}]); return; }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const direction = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1;
    const amount = step().mul(new Rational(direction));
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (!has('move')) return;
      event.preventDefault(); run('Transpose notes', [{type: 'transpose-notes', noteIds: ids, semitones: direction}]);
    } else if (event.shiftKey) {
      if (!has('resize')) return;
      event.preventDefault();
      run('Resize notes', ids.map((id) => ({type: 'resize-notes', noteIds: [id], durationQuarters: committed().getNote(id)!.duration.quarters.add(amount).toJSON()})));
    } else {
      if (!has('move')) return;
      event.preventDefault(); run('Move notes', [{type: 'move-notes', noteIds: ids, deltaQuarters: amount.toJSON()}]);
    }
  }
  function wheel(event: WheelEvent): void {
    if (!editable() || !has('zoom') || !(event.ctrlKey || event.metaKey || event.altKey) || event.deltaY === 0) return;
    event.preventDefault();
    // Proportional to the deltas, so a pinch follows the fingers and a burst sums within a frame.
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
    const factor = Math.exp(-Math.max(-WHEEL_ZOOM_CLAMP, Math.min(WHEEL_ZOOM_CLAMP, delta)) * WHEEL_ZOOM_RATE);
    queueZoom(event.altKey && !(event.ctrlKey || event.metaKey) ? 'noteHeight' : 'pixelsPerQuarter', factor, event);
  }
  // Safari reports a trackpad pinch as gesture events carrying the cumulative scale.
  let gestureScale = 1;
  function gestureStart(event: Event): void {
    if (!editable() || !has('zoom')) return;
    event.preventDefault();
    gestureScale = 1;
  }
  function gestureChange(event: Event): void {
    if (!editable() || !has('zoom')) return;
    event.preventDefault();
    const detail = event as Event & {scale?: number; clientX?: number; clientY?: number};
    const scale = typeof detail.scale === 'number' && detail.scale > 0 ? detail.scale : 1;
    const rect = viewport.getBoundingClientRect();
    queueZoom('pixelsPerQuarter', scale / gestureScale, {clientX: detail.clientX ?? rect.left + KEY_WIDTH, clientY: detail.clientY ?? rect.top});
    gestureScale = scale;
  }
  // Sticky layers follow scrolling natively; notes redraw only past the overscan.
  const onScroll = () => {
    const {left, right} = frame();
    if (!drawn || left < drawn.from || right > drawn.to) draw();
  };
  const onCancel = () => { if (gesture) cancel(); };
  const onPointerCancel = (event: PointerEvent) => { if (gesture && event.pointerId === gesture.pointerId) cancel(); };
  /** Open on the first notes in sight: music far below the highest row, such as a drum part, would otherwise look like an empty grid. */
  let opened = false;
  const open = (): void => {
    const shown = viewport.clientHeight - RULER_HEIGHT - (laneVisible() ? LANE_HEIGHT : 0);
    if (opened || shown <= 0) return;
    opened = true;
    const rows = shown / settings.noteHeight;
    const notes = pitchedNotes(committed());
    if (!notes.length || max - min + 1 <= rows) return;
    const first = notes.reduce((at, note) => Math.min(at, note.onsetQuarters.toFloat()), Infinity);
    const until = Math.max(first + 1, (viewport.clientWidth - KEY_WIDTH) / settings.pixelsPerQuarter);
    const pitches = notes.filter((note) => note.onsetQuarters.toFloat() < until).map((note) => note.pitch.midi);
    const highest = pitches.reduce((value, midi) => Math.max(value, midi), 0), lowest = pitches.reduce((value, midi) => Math.min(value, midi), 127);
    // More than fits begins at its highest note, with a row above it.
    const above = Math.max(1, (rows - (highest - lowest + 1)) / 2);
    viewport.scrollTop = Math.max(0, (max - highest - above) * settings.noteHeight);
  };
  draw();
  host.append(element);
  open();
  try {
    for (const mount of mounts.splice(0)) objects.push(mount());
  } catch (error) {
    for (const handle of objects.splice(0)) { try { handle.destroy(); } catch { /* The failure is reported below. */ } }
    disposed = true; element.remove(); throw error;
  }
  let unsubscribe = (): void => {};
  if (editing) {
    try {
      unsubscribe = editing.subscribe((state) => {
        if (gesture && (gesture.revision !== state.document.documentRevision || !state.available || !state.editable)) {
          const previous = gesture; gesture = undefined;
          if (svg.hasPointerCapture?.(previous.pointerId)) svg.releasePointerCapture(previous.pointerId);
        }
        draw();
      });
    } catch (error) { disposed = true; element.remove(); throw error; }
  }
  svg.addEventListener('pointerdown', down); svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', onPointerCancel); svg.addEventListener('lostpointercapture', onPointerCancel);
  letTabLeave(svg);
  svg.addEventListener('blur', onCancel); svg.addEventListener('keydown', key); svg.addEventListener('dblclick', doubleClick);
  svg.addEventListener('wheel', wheel, {passive: false});
  svg.addEventListener('gesturestart', gestureStart);
  svg.addEventListener('gesturechange', gestureChange);
  owner.defaultView?.addEventListener('blur', onCancel);
  viewport.addEventListener('scroll', onScroll, {passive: true});
  let viewportWidth = viewport.clientWidth;
  let viewportHeight = viewport.clientHeight;
  const ViewResizeObserver = owner.defaultView?.ResizeObserver;
  const resizeObserver = ViewResizeObserver ? new ViewResizeObserver(() => {
    if (disposed) return;
    const nextWidth = viewport.clientWidth;
    const nextHeight = viewport.clientHeight;
    if (nextWidth === viewportWidth && nextHeight === viewportHeight) return;
    viewportWidth = nextWidth; viewportHeight = nextHeight;
    // A resized scroll surface invalidates an in-flight pointer coordinate frame.
    // Only cancel this surface's gesture; a borrowed session may hold another view's draft.
    if (gesture) cancel();
    draw();
    open();
  }) : undefined;
  resizeObserver?.observe(viewport);
  return {element, surface: svg,
    get settings() { return settings; },
    get features() { return SCORE_GRID_FEATURES.filter((feature) => features.has(feature)); },
    configure(next) {
      const updated = validSettings(settings, next);
      const nextFeatures = next.features ? new Set(validFeatures(next.features)) : features;
      const same = (Object.keys(updated) as (keyof ScoreGridSettings)[]).every((key) => updated[key] === settings[key]) &&
        nextFeatures.size === features.size && [...nextFeatures].every((feature) => features.has(feature));
      if (same || disposed) return;
      if (gesture) cancel();
      settings = updated; features = nextFeatures;
      // A tool that is no longer offered falls back to selection.
      if (settings.tool === 'draw' && !features.has('draw')) settings = {...settings, tool: 'select'};
      staticRevision += 1;
      draw();
    },
    updatePlayback(value) {
      playback = value;
      if (disposed) return;
      follow(value?.seconds ?? null);
      // Playback-only frames reuse the drawing; content, interaction or viewport changes redraw it.
      const {left, right} = frame();
      if (drawn && drawn.key === (editing ? editing.state : staticScore) && drawn.revision === staticRevision &&
        left >= drawn.from && right <= drawn.to &&
        drawn.viewportWidth === viewport.clientWidth && drawn.viewportHeight === viewport.clientHeight) paintPlayback();
      else draw();
    }, cancel,
    dispose() {
      if (disposed) return;
      disposed = true;
      try { if (gesture) cancel(); }
      finally {
        unsubscribe(); resizeObserver?.disconnect();
        svg.removeEventListener('pointerdown', down); svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up);
        svg.removeEventListener('pointercancel', onPointerCancel); svg.removeEventListener('lostpointercapture', onPointerCancel);
        svg.removeEventListener('blur', onCancel); svg.removeEventListener('keydown', key); svg.removeEventListener('dblclick', doubleClick);
        svg.removeEventListener('wheel', wheel);
        svg.removeEventListener('gesturestart', gestureStart);
        svg.removeEventListener('gesturechange', gestureChange);
        if (reportTimer !== undefined) clearTimeout(reportTimer);
        reportTimer = undefined;
        pendingZoom.pixelsPerQuarter = pendingZoom.noteHeight = undefined;
        owner.defaultView?.removeEventListener('blur', onCancel);
        viewport.removeEventListener('scroll', onScroll);
        for (const handle of objects.splice(0)) { try { handle.destroy(); } catch (error) { options.onError?.(error); } }
        listeners.clear();
        element.remove();
      }
    },
  };
}

/** Parse a `tools`-style token list. Unknown tokens throw; an empty list disables every feature. */
export function parseScoreGridFeatures(value: string): ScoreGridFeature[] {
  return validFeatures(value.split(/[\s,]+/).filter(Boolean) as ScoreGridFeature[]);
}

function validFeatures(values: readonly ScoreGridFeature[]): ScoreGridFeature[] {
  for (const value of values) if (!SCORE_GRID_FEATURES.includes(value)) throw new RangeError(`Unknown score grid feature: ${String(value)}`);
  return SCORE_GRID_FEATURES.filter((feature) => values.includes(feature));
}

function validSettings(current: ScoreGridSettings, next: Partial<ScoreGridSettings>): ScoreGridSettings {
  const result = {...current};
  if (next.tool !== undefined) {
    if (next.tool !== 'select' && next.tool !== 'draw') throw new RangeError(`Unknown score grid tool: ${String(next.tool)}`);
    result.tool = next.tool;
  }
  if (next.snap !== undefined) {
    if (!SCORE_GRID_SNAPS.includes(next.snap)) throw new RangeError(`Unknown score grid snap: ${String(next.snap)}`);
    result.snap = next.snap;
  }
  if (next.velocityLane !== undefined) result.velocityLane = Boolean(next.velocityLane);
  if (next.pixelsPerQuarter !== undefined) result.pixelsPerQuarter = bounded(next.pixelsPerQuarter, 'pixelsPerQuarter', SCALE_RANGE);
  if (next.noteHeight !== undefined) result.noteHeight = bounded(next.noteHeight, 'noteHeight', ROW_RANGE);
  return Object.freeze(result);
}

function bounded(value: number, name: string, [low, high]: readonly [number, number]): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be finite and positive`);
  return Math.min(high, Math.max(low, value));
}

function isBeat(offset: number, beat: number): boolean {
  const ratio = offset / beat;
  return Math.abs(ratio - Math.round(ratio)) < 1e-6;
}

interface BarLine { number: number; quarter: number; length: number; beat: number }

const measureGrids = new WeakMap<Score, ReturnType<typeof staffMeasureGrid>>();
/** The bars the staff draws, a pickup and shortened bars included, and more of the last metre up to `until` quarters. */
function barLines(score: Score, until: number): BarLine[] {
  let measures = measureGrids.get(score);
  if (!measures) measureGrids.set(score, measures = staffMeasureGrid(score));
  const bars: BarLine[] = [];
  for (const measure of measures) {
    const quarter = measure.startQuarters.toFloat();
    if (quarter >= until) return bars;
    bars.push({number: measure.number, quarter, length: measure.endQuarters.toFloat() - quarter, beat: 4 / measure.timeSignature.denominator});
  }
  const last = measures[measures.length - 1];
  const beat = 4 / last.timeSignature.denominator;
  const length = last.timeSignature.numerator * beat;
  for (let at = last.endQuarters.toFloat(), number = last.number + 1; at < until && bars.length < 100_000; at += length, number++) bars.push({number, quarter: at, length, beat});
  return bars;
}
