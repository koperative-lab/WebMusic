import {addClassNames, clamp01, setParts} from './internal/dom';
import {mountSurfaceSlider, type SurfaceSliderHandle} from './stage';
import {attachSkin} from './internal/skin';
import {zeroSpecificity} from './internal/style';
import type {ControlSkin} from './skin';

/**
 * The kit's shared level control: a painted track with a fill and a block
 * handle, running on a `0…1` scale in either orientation.
 *
 * It is a primitive, not a presenter — no binding, no subscription, no domain
 * state. The caller places {@link FaderHandle.element}, repaints it from its
 * own state through {@link FaderHandle.paint}, and receives every move through
 * `onInput`.
 *
 * The control is drawn from plain elements rather than a native range input,
 * for one reason: a native slider's handle can only be styled through
 * `::-webkit-slider-thumb` and friends, which a light-DOM host that installs no
 * stylesheet cannot reach. Every box here is positioned with inline geometry
 * and coloured through `--wm-fader-*` custom properties, so the control looks
 * the same whether or not a stylesheet is present. Pointer, keyboard and ARIA
 * behaviour come from the kit's own {@link mountSurfaceSlider}.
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
  /** Arrow-key step, as a fraction of the range. Defaults to `0.05`. */
  keyboardStep?: number;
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
  /** Receives the clamped `0…1` level on every move of the control. */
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
  /** The level the control currently shows. */
  readonly value: number;
  /** Repaint from the owner's state, without emitting `onInput`. */
  paint: (value: number, disabled?: boolean) => void;
  /** Release the slider's listeners and ARIA. */
  destroy: () => void;
}

const TRACK = 'var(--wm-fader-track, var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)))';
/**
 * No outline by default: a fader is a filled track, the same as the transport's
 * seek bar it sits beside. A caller that wants one asks for it — the mixer's
 * strips do, through `--wm-mixer-track-border`.
 */
const TRACK_BORDER = 'var(--wm-fader-track-border, transparent)';
const FILL = 'var(--wm-fader-fill, var(--wm-accent, light-dark(#999, #777)))';
const THUMB = 'var(--wm-fader-thumb, var(--wm-foreground, light-dark(#111, #eee)))';
const HANDLE = 'var(--wm-fader-handle, 10px)';
const RADIUS = 'var(--wm-fader-radius, var(--wm-control-radius, 0))';

/**
 * The fader's box, its paint, and its focus and disabled affordances, at
 * zero specificity so a rule can restyle every part (DEC-101). How far the
 * fill and the thumb reach follows the value and is written inline. A host
 * that mounts a fader with no presenter stylesheet round it installs this
 * one itself. A horizontal fader sits in a control row, so its default
 * thickness is the row's own height.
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
  background: ${TRACK};
  overflow: hidden;
  cursor: pointer;
  touch-action: none;
}
:where(.wui-fader--horizontal) {
  width: var(--wm-fader-length, 4.5rem);
  height: var(--wm-fader-thickness, var(--wm-control-size, 2rem));
}
:where(.wui-fader__fill) { position: absolute; left: 0; right: 0; bottom: 0; background: ${FILL}; pointer-events: none; }
:where(.wui-fader--horizontal > .wui-fader__fill) { right: auto; top: 0; }
:where(.wui-fader__thumb) {
  position: absolute; left: 0; right: 0; height: ${HANDLE};
  border-radius: var(--wm-fader-thumb-radius, var(--wm-mark-radius, 0)); background: ${THUMB}; pointer-events: none;
}
:where(.wui-fader--horizontal > .wui-fader__thumb) { right: auto; top: 0; bottom: 0; width: ${HANDLE}; height: auto; }

:where(.wui-fader:focus-visible) {
  outline: 2px solid var(--wm-focus, var(--wm-foreground, light-dark(#111, #eee)));
  outline-offset: 2px;
}

:where(.wui-fader[aria-disabled='true']) {
  opacity: 0.45;
  cursor: default;
}

:where(.wui-fader[data-skinned='true']) { border: 0; background: none; border-radius: 0; box-shadow: none; }
:where(.wui-fader[data-skin-size='true']) { width: var(--wm-fader-width, var(--wui-skin-width)); height: var(--wm-fader-height, var(--wui-skin-height)); }
:where(.wui-fader--horizontal[data-skin-size='true']) { width: var(--wm-fader-length, var(--wui-skin-width)); height: var(--wm-fader-thickness, var(--wui-skin-height)); }
`);

/**
 * Build one fader. The caller owns the returned nodes and must call
 * {@link FaderHandle.destroy} to release the slider behaviour.
 */
export function createFader(document: Document, options: FaderOptions): FaderHandle {
  const horizontal = options.orientation === 'horizontal';
  let level = clamp01(options.value ?? 1);
  let disabled = options.disabled === true;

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
  // A skin draws the fader instead; the default drawing is made and left out of the document.
  const format = options.formatValue ?? ((value: number) => `${Math.round(value * 100)}%`);
  const skinned = options.skin ? attachSkin(element, options.skin) : undefined;
  if (!skinned) element.append(fill, thumb);

  const paintPixels = (): void => {
    const percent = `${(level * 100).toFixed(1)}%`;
    if (skinned) { skinned.paint({value: level, on: level > 0, disabled, text: format(level)}); return; }
    // Kept in step for callers that would rather paint from CSS than geometry.
    element.style.setProperty('--wui-fader-fill', percent);
    if (horizontal) {
      fill.style.width = percent;
      // `calc` keeps the whole handle inside the track at both ends.
      thumb.style.left = `calc(${percent} - ${HANDLE} * ${level.toFixed(3)})`;
    } else {
      fill.style.height = percent;
      thumb.style.bottom = `calc(${percent} - ${HANDLE} * ${level.toFixed(3)})`;
    }
  };

  let slider: SurfaceSliderHandle | undefined;
  const paint = (value: number, nextDisabled?: boolean): void => {
    level = clamp01(value);
    if (nextDisabled !== undefined) disabled = nextDisabled;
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
        // Paint from the control's own move first: the owner may reject it, and
        // its next paint() puts the handle back.
        paint(next);
        options.onInput?.(next);
      },
    },
    {
      label: options.label,
      orientation: horizontal ? 'horizontal' : 'vertical',
      keyboardStep: options.keyboardStep ?? 0.05,
      formatValue: format,
      onError: options.onError,
    },
  );

  return {
    element,
    fill,
    thumb,
    get value() {
      return level;
    },
    paint,
    destroy() {
      slider?.destroy();
      slider = undefined;
      skinned?.destroy();
    },
  };
}
