import {focusRing} from './internal/control';
import {addClassNames, clamp01, setParts} from './internal/dom';
import {mountSurfaceSlider, type SurfaceSliderHandle} from './stage';
import {attachSkin} from './internal/skin';
import {zeroSpecificity} from './internal/style';
import type {ControlSkin} from './skin';

/**
 * The kit's shared level control: a groove with the value along it and a
 * square handle, running on a `0…1` scale in either orientation.
 *
 * It is a primitive, not a presenter — no binding, no subscription, no domain
 * state. The caller places {@link FaderHandle.element}, repaints it from its
 * own state through {@link FaderHandle.paint}, and receives every move through
 * `onInput`.
 *
 * The control is drawn from plain elements rather than a native range input: a
 * native slider's handle can only be styled through `::-webkit-slider-thumb`
 * and friends, and here every part is a node a rule can reach. Pointer,
 * keyboard and ARIA behaviour come from the kit's own {@link mountSurfaceSlider}.
 */

export interface FaderClassNames {
  root?: string;
  fill?: string;
  thumb?: string;
}

export type FaderParts = FaderClassNames;

export interface FaderOptions {
  /** Accessible name of the slider. */
  label: string;
  /** Starting level, clamped to `0…1`. Defaults to `1`. */
  value?: number;
  /** Track direction. Defaults to `vertical`. */
  orientation?: 'vertical' | 'horizontal';
  /** Start disabled. Later changes go through {@link FaderHandle.paint}. */
  disabled?: boolean;
  /** What an arrow or a page key moves by, as a fraction of the range, or read at each key press. Defaults to `0.05`. */
  keyboardStep?: number | ((event: KeyboardEvent) => number);
  /** Compatibility classes added alongside the canonical `wui-fader*` names. */
  classNames?: FaderClassNames;
  /** Additional CSS part tokens added alongside the canonical part names. */
  parts?: FaderParts;
  /** Spoken value for a `0…1` level. Defaults to a percentage. */
  formatValue?: (value: number) => string;
  /**
   * Draw the fader with this skin in place of its track, fill and handle
   * (DEC-101). The fader keeps its role, name, value, gestures and focus
   * ring; the skin paints the level. The handle's `fill` and `thumb` are
   * then not in the document.
   */
  skin?: ControlSkin;
  /**
   * When a pointer drag commits. `'move'` (the default) sends every move to
   * `onInput`; `'release'` (DEC-115) shows the drag on the fader and sends one
   * level when the pointer is let go, as a seek bar must, and keeps the level
   * it shows while a drag is held even if the owner repaints it. The keyboard
   * commits each step either way.
   */
  commitOn?: 'move' | 'release';
  /** Receives the clamped `0…1` level on every move of the control, or once on release. */
  onInput?: (value: number) => void;
  /** Receives pointer, keyboard and cleanup failures. */
  onError?: (error: unknown) => void;
}

export interface FaderHandle {
  /** The slider itself: the focusable, labelled track. */
  element: HTMLDivElement;
  /** The painted fill. */
  fill: HTMLSpanElement;
  /** The handle riding the fill's edge. */
  thumb: HTMLSpanElement;
  /** The strip over the values the fader's modulation can carry it to (DEC-104); hidden while nothing modulates it. */
  modulation: HTMLSpanElement;
  /** The mark where its modulation has the value now; hidden while that is not known. */
  modulated: HTMLSpanElement;
  /** The level the control currently shows. */
  readonly value: number;
  /**
   * Repaint from the owner's state, without emitting `onInput`. With
   * `origin`, a level from 0 to 1, the fill runs from there to the value —
   * to either side of it — and not from the start of the track; `null`
   * takes the origin away, and leaving it out keeps what it was.
   */
  paint: (value: number, disabled?: boolean, origin?: number | null) => void;
  /**
   * Show what modulates the value (DEC-104), on the fader's own `0…1`: the
   * reach `from`…`to`, and `at`, where it is now. Without `at` only the
   * reach is drawn; with nothing, neither. The fill and the handle stay at
   * the value the user set.
   */
  modulate: (modulation?: {from: number; to: number; at?: number}) => void;
  /** Release the slider's listeners and ARIA. */
  destroy: () => void;
}

/**
 * The groove: a hairline-weight line along the middle of the fader, in the
 * line colour (DEC-179). The fader's box is the whole control height, so it
 * is as easy to take as before; only what it draws is slim.
 */
const TRACK = 'var(--wm-fader-track, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333))))';
/**
 * No outline by default. A caller that wants one asks for it — the mixer's
 * strips do, through `--wm-mixer-track-border`.
 */
const TRACK_BORDER = 'var(--wm-fader-track-border, transparent)';
const FILL = 'var(--wm-fader-fill, var(--wm-accent, light-dark(#111, #eee)))';
const THUMB = 'var(--wm-fader-thumb, var(--wm-foreground, light-dark(#111, #eee)))';
const HANDLE = 'var(--wm-fader-handle, 12px)';
const RADIUS = 'var(--wm-fader-radius, var(--wm-control-radius, 0))';
/**
 * How thick the track and its fill are drawn across the fader, and how far
 * the handle reaches across it. A strip that draws a filled track — the
 * transport's seek bar, a mixer's faders — sets both to `100%`.
 */
const GROOVE = 'var(--wm-fader-track-thickness, 2px)';
const CAP = `var(--wm-fader-thumb-thickness, ${HANDLE})`;

/**
 * The fader's box, its paint, and its focus and disabled affordances, at
 * zero specificity so a rule can restyle every part (DEC-101). How far the
 * fill and the thumb reach follows the value and is written inline. A
 * horizontal fader sits in a control row, so its default thickness is the
 * row's own height.
 *
 * It draws in the plot language of the drawn controls (DEC-179): a slim
 * groove in the line colour, the value as an ink line along it, and the
 * handle a filled ink square, since a press anywhere on the fader sets it.
 */
export const faderStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
:where(.wui-fader) {
  position: relative;
  box-sizing: border-box;
  flex: 0 0 auto;
  width: var(--wm-fader-width, 2rem);
  height: var(--wm-fader-height, 96px);
  border: var(--wm-line-width, 1px) solid ${TRACK_BORDER};
  border-radius: ${RADIUS};
  background: none;
  overflow: hidden;
  cursor: pointer;
  touch-action: none;
}
:where(.wui-fader)::before {
  content: ''; position: absolute; top: 0; bottom: 0; left: 50%; width: ${GROOVE}; transform: translateX(-50%);
  border-radius: inherit; background: ${TRACK}; pointer-events: none;
}
:where(.wui-fader--horizontal) {
  width: var(--wm-fader-length, 4.5rem);
  height: var(--wm-fader-thickness, var(--wm-control-size, 2rem));
}
:where(.wui-fader--horizontal)::before { top: 50%; bottom: auto; left: 0; right: 0; width: auto; height: ${GROOVE}; transform: translateY(-50%); }
:where(.wui-fader__fill) { position: absolute; left: 50%; bottom: 0; width: ${GROOVE}; transform: translateX(-50%); background: ${FILL}; pointer-events: none; }
:where(.wui-fader--horizontal > .wui-fader__fill) { left: 0; top: 50%; bottom: auto; width: auto; height: ${GROOVE}; transform: translateY(-50%); }
:where(.wui-fader__thumb) {
  position: absolute; left: 50%; width: ${CAP}; height: ${HANDLE}; transform: translateX(-50%);
  border-radius: var(--wm-fader-thumb-radius, var(--wm-mark-radius, 0)); background: ${THUMB}; pointer-events: none;
}
:where(.wui-fader--horizontal > .wui-fader__thumb) { left: auto; top: 50%; width: ${HANDLE}; height: ${CAP}; transform: translateY(-50%); }
/* What modulates the value (DEC-104): a strip beside the groove over its reach, and a mark across the track where it is now. */
:where(.wui-fader__modulation) {
  position: absolute; left: max(0px, calc(50% - ${GROOVE} / 2 - 2px - var(--wm-fader-modulation-thickness, 3px))); width: var(--wm-fader-modulation-thickness, 3px);
  background: var(--wm-fader-modulation, var(--wm-foreground, light-dark(#111, #eee))); pointer-events: none;
}
:where(.wui-fader--horizontal > .wui-fader__modulation) { left: auto; top: min(calc(50% + ${GROOVE} / 2 + 2px), calc(100% - var(--wm-fader-modulation-thickness, 3px))); width: auto; height: var(--wm-fader-modulation-thickness, 3px); }
:where(.wui-fader__modulated) {
  position: absolute; left: 50%; width: ${CAP}; height: var(--wm-fader-modulated-width, 2px); margin-bottom: calc(var(--wm-fader-modulated-width, 2px) / -2); transform: translateX(-50%);
  background: var(--wm-fader-modulated, var(--wm-foreground, light-dark(#111, #eee))); pointer-events: none;
}
:where(.wui-fader--horizontal > .wui-fader__modulated) { left: auto; top: 50%; width: var(--wm-fader-modulated-width, 2px); height: ${CAP}; margin-bottom: 0; margin-left: calc(var(--wm-fader-modulated-width, 2px) / -2); transform: translateY(-50%); }

:where(.wui-fader:focus-visible) {
  outline: ${focusRing()};
  outline-offset: 2px;
}

:where(.wui-fader[aria-disabled='true']) {
  opacity: 0.45;
  cursor: default;
}

:where(.wui-fader[data-skinned='true']) { border: 0; background: none; border-radius: 0; box-shadow: none; }
:where(.wui-fader[data-skinned='true'])::before { content: none; }
:where(.wui-fader[data-skin-size='true']) { width: var(--wm-fader-width, var(--wui-skin-width)); height: var(--wm-fader-height, var(--wui-skin-height)); }
:where(.wui-fader--horizontal[data-skin-size='true']) { width: var(--wm-fader-length, var(--wui-skin-width)); height: var(--wm-fader-thickness, var(--wui-skin-height)); }
/* Forced colours take away every ground an author gives, and the whole fader is drawn with them. */
@media (forced-colors: active) {
  :where(.wui-fader)::before { background: GrayText; }
  :where(.wui-fader__fill) { background: Highlight; }
  :where(.wui-fader__thumb, .wui-fader__modulation, .wui-fader__modulated) { background: CanvasText; }
}
`);

/**
 * Build one fader. The caller owns the returned nodes and must call
 * {@link FaderHandle.destroy} to release the slider behaviour.
 */
export function createFader(document: Document, options: FaderOptions): FaderHandle {
  const horizontal = options.orientation === 'horizontal';
  let level = clamp01(options.value ?? 1);
  let disabled = options.disabled === true;
  let origin: number | undefined;

  const element = document.createElement('div');
  element.className = `wui-fader${horizontal ? ' wui-fader--horizontal' : ''}`;
  addClassNames(element, options.classNames?.root);
  setParts(element, 'fader fader-root', options.parts?.root);

  const fill = document.createElement('span');
  fill.className = 'wui-fader__fill';
  addClassNames(fill, options.classNames?.fill);
  setParts(fill, 'fader-fill', options.parts?.fill);

  const thumb = document.createElement('span');
  thumb.className = 'wui-fader__thumb';
  addClassNames(thumb, options.classNames?.thumb);
  setParts(thumb, 'fader-thumb', options.parts?.thumb);
  const modulation = document.createElement('span');
  modulation.className = 'wui-fader__modulation';
  setParts(modulation, 'fader-modulation');
  modulation.hidden = true;

  const modulated = document.createElement('span');
  modulated.className = 'wui-fader__modulated';
  setParts(modulated, 'fader-modulated');
  modulated.hidden = true;
  // A skin draws the fader instead; the default drawing is made and left out of the document.
  const format = options.formatValue ?? ((value: number) => `${Math.round(value * 100)}%`);
  const skinned = options.skin ? attachSkin(element, options.skin) : undefined;
  if (!skinned) element.append(fill, thumb, modulation, modulated);

  let moved: {from: number; to: number; at?: number} | undefined;
  const paintPixels = (): void => {
    const percent = `${(level * 100).toFixed(1)}%`;
    if (skinned) {
      skinned.paint({value: level, on: level > 0, disabled, text: format(level),
        ...(moved ? {modulation: {from: moved.from, to: moved.to}, ...(moved.at !== undefined ? {modulated: moved.at} : {})} : {})});
      return;
    }
    // Kept in step for callers that would rather paint from CSS than geometry.
    element.style.setProperty('--wui-fader-fill', percent);
    // From the start of the track, or from an origin to whichever side the value is on.
    const from = origin === undefined ? 0 : Math.min(origin, level), size = `${((origin === undefined ? level : Math.abs(level - origin)) * 100).toFixed(1)}%`;
    if (horizontal) {
      fill.style.left = origin === undefined ? '' : `${(from * 100).toFixed(1)}%`;
      fill.style.width = size;
      // `calc` keeps the whole handle inside the track at both ends.
      thumb.style.left = `calc(${percent} - ${HANDLE} * ${level.toFixed(3)})`;
    } else {
      fill.style.bottom = origin === undefined ? '' : `${(from * 100).toFixed(1)}%`;
      fill.style.height = size;
      thumb.style.bottom = `calc(${percent} - ${HANDLE} * ${level.toFixed(3)})`;
    }
  };

  const modulate = (next?: {from: number; to: number; at?: number}): void => {
    const from = next ? clamp01(Math.min(next.from, next.to)) : 0, to = next ? clamp01(Math.max(next.from, next.to)) : 0;
    const at = next?.at !== undefined && Number.isFinite(next.at) ? clamp01(next.at) : undefined;
    const reach = next && to > from ? {from, to, ...(at !== undefined ? {at} : {})} : undefined;
    // Asked on every frame while a value is modulated: nothing is written for what has not changed.
    if (reach?.from === moved?.from && reach?.to === moved?.to && reach?.at === moved?.at) return;
    const reached = reach?.from !== moved?.from || reach?.to !== moved?.to;
    moved = reach;
    if (skinned) { paintPixels(); return; }
    const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
    if (reached) {
      modulation.hidden = !reach;
      if (reach && horizontal) { modulation.style.left = percent(reach.from); modulation.style.width = percent(reach.to - reach.from); }
      else if (reach) { modulation.style.bottom = percent(reach.from); modulation.style.height = percent(reach.to - reach.from); }
    }
    modulated.hidden = reach?.at === undefined;
    if (reach?.at === undefined) return;
    if (horizontal) modulated.style.left = percent(reach.at); else modulated.style.bottom = percent(reach.at);
  };

  let slider: SurfaceSliderHandle | undefined;
  // A drag that commits on release holds the level it shows until it is let go.
  let holding = false;
  const paint = (value: number, nextDisabled?: boolean, nextOrigin?: number | null): void => {
    if (!holding) level = clamp01(value);
    if (nextDisabled !== undefined) disabled = nextDisabled;
    if (nextOrigin !== undefined) origin = nextOrigin === null || !Number.isFinite(nextOrigin) ? undefined : clamp01(nextOrigin);
    paintPixels();
    // Re-reads the snapshot below, which repaints role/value/disabled ARIA.
    slider?.update();
  };

  paintPixels();
  slider = mountSurfaceSlider(
    element,
    {
      snapshot: () => ({minimum: 0, maximum: 1, value: level, disabled}),
      valueAt: (point) =>
        horizontal
          ? point.x / (point.rect.width || 1)
          : 1 - point.y / (point.rect.height || 1),
      commit: (value) => {
        const next = clamp01(value);
        holding = false;
        // Paint from the control's own move first: the owner may reject it, and
        // its next paint() puts the handle back.
        paint(next);
        options.onInput?.(next);
      },
      ...(options.commitOn === 'release' ? {
        preview: (value: number) => {
          holding = true;
          level = clamp01(value);
          paintPixels();
          slider?.update();
        },
        // A drag let go without a commit, or cancelled, gives the level back to the owner.
        gesture: (phase: 'start' | 'end' | 'cancel') => { if (phase !== 'start') holding = false; },
      } : {}),
    },
    {
      label: options.label,
      commitOn: options.commitOn === 'release' ? 'release' : 'move',
      orientation: horizontal ? 'horizontal' : 'vertical',
      keyboardStep: typeof options.keyboardStep === 'function'
        ? ((_state, event) => { const step = (options.keyboardStep as (event: KeyboardEvent) => number)(event); return Number.isFinite(step) && step > 0 ? step : 0.05; })
        : options.keyboardStep ?? 0.05,
      formatValue: format,
      onError: options.onError,
    },
  );

  return {
    element,
    fill,
    thumb,
    modulation,
    modulated,
    get value() {
      return level;
    },
    paint,
    modulate,
    destroy() {
      slider?.destroy();
      slider = undefined;
      skinned?.destroy();
    },
  };
}
