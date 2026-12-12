import {addClassNames, clamp01, setParts} from './internal/dom';
import {mountSurfaceSlider, type SurfaceSliderHandle} from './stage';
import {controlHeight} from './internal/control';
import {neutralColor} from './internal/palette';
import {attachSkin} from './internal/skin';
import {zeroSpecificity} from './internal/style';
import type {ControlSkin} from './skin';

/**
 * The kit's shared rotary control: a slim ring with the value along it and a
 * square handle across it, running on a `0…1` scale.
 *
 * The knob to {@link createFader}'s fader, and built the same way: plain
 * nodes whose static declarations are in {@link knobStyle}, at zero
 * specificity, so a rule can restyle every part (DEC-101); only the geometry
 * that follows the value is written inline. A host that mounts a knob with no
 * presenter stylesheet round it installs `knobStyle` itself. Pointer, keyboard
 * and ARIA come from {@link mountSurfaceSlider}.
 *
 * The pointer reads the dial one of two ways ({@link KnobOptions.gesture}):
 * by the angle from its centre, or by how far a drag has travelled. Angle
 * suits a dial large enough to aim at; a small dial is turned by dragging.
 *
 * `mountParameterRack` draws its own knobs and keeps doing so. Theirs is a
 * different mechanism — an invisible native `<input type="range">` under an
 * SVG, with the geometry in the rack's stylesheet — and it works there because
 * a rack always installs that sheet. Folding the two together would mean
 * giving one of them the other's interaction model, which is a change to how a
 * shipped control behaves, not a de-duplication.
 */

export interface KnobClassNames {
  root?: string;
  track?: string;
  arc?: string;
  pointer?: string;
  modulation?: string;
  modulated?: string;
}

export type KnobParts = KnobClassNames;

export interface KnobOptions {
  /** Accessible name of the control. */
  label: string;
  /** Starting level, clamped to `0…1`. Defaults to `1`. */
  value?: number;
  /** Start disabled. Later changes go through {@link KnobHandle.paint}. */
  disabled?: boolean;
  /** Arrow-key step, as a fraction of the range, or read at each key press. Defaults to `0.05`. */
  keyboardStep?: number | (() => number);
  /**
   * How the pointer turns the dial. `'angle'` (the default) sets the value
   * under the pointer, measured round the centre. `'drag'` changes the value
   * by the distance dragged from where the press began: up or right raises
   * it, down or left lowers it, and a press without a drag changes nothing.
   */
  gesture?: 'angle' | 'drag';
  /** With `gesture: 'drag'`, the pixels a drag travels for the whole range. Defaults to `160`. */
  dragDistance?: number;
  /** Compatibility classes added alongside the canonical `wui-knob*` names. */
  classNames?: KnobClassNames;
  /** Additional CSS part tokens added alongside the canonical part names. */
  parts?: KnobParts;
  /** Spoken value for a `0…1` level. Defaults to a percentage. */
  formatValue?: (value: number) => string;
  /**
   * Draw the dial with this skin in place of the arc and pointer (DEC-101).
   * The knob keeps its role, name, value, gestures and focus ring; the skin
   * paints the level. The handle's `track`, `arc` and `pointer` are then not
   * in the document.
   */
  skin?: ControlSkin;
  /** Receives the clamped `0…1` level on every move of the control. */
  onInput?: (value: number) => void;
  /** Receives pointer, keyboard and cleanup failures. */
  onError?: (error: unknown) => void;
}

export interface KnobHandle {
  /** The control itself: the focusable, labelled dial. */
  element: HTMLDivElement;
  /** The unfilled arc behind the value. */
  track: SVGPathElement;
  /** The filled arc. */
  arc: SVGPathElement;
  /** The bar across the ring at the current value: its handle. */
  pointer: SVGLineElement;
  /** The arc over the values the knob's modulation can carry it to (DEC-104); not drawn while nothing modulates it. */
  modulation: SVGPathElement;
  /** The mark where its modulation has the value now; not drawn while that is not known. */
  modulated: SVGLineElement;
  /** The level the control currently shows. */
  readonly value: number;
  /** Repaint from the owner's state, without emitting `onInput`. */
  paint: (value: number, disabled?: boolean) => void;
  /**
   * Show what modulates the value (DEC-104), on the knob's own `0…1`: the
   * reach `from`…`to`, and `at`, where it is now. Without `at` only the
   * reach is drawn; with nothing, neither. It moves nothing the user set:
   * the arc and the pointer stay at the value.
   */
  modulate: (modulation?: {from: number; to: number; at?: number}) => void;
  /** Release the slider's listeners and ARIA. */
  destroy: () => void;
}

/**
 * A slim ring in the line colour with the value along it in ink (DEC-179),
 * as the drawn controls draw a line over their grid.
 */
const TRACK = 'var(--wm-knob-track, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333))))';
const ARC = 'var(--wm-knob-arc, var(--wm-accent, light-dark(#111, #eee)))';
const POINTER = 'var(--wm-knob-pointer, var(--wm-foreground, light-dark(#111, #eee)))';
const SIZE = `var(--wm-knob-size, ${controlHeight('knob')})`;
const STROKE = 'var(--wm-knob-thickness, 3)';

/**
 * The knob's box, its paint, and its focus and disabled affordances. The
 * arc's path and the pointer's ends follow the value and are attributes.
 */
export const knobStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
:where(.wui-knob) {
  position: relative;
  box-sizing: border-box;
  flex: 0 0 auto;
  width: ${SIZE};
  height: ${SIZE};
  cursor: pointer;
  touch-action: none;
}
:where(.wui-knob[data-gesture='drag']) { cursor: ns-resize; }
:where(.wui-knob > svg) { display: block; width: 100%; height: 100%; overflow: visible; }
:where(.wui-knob__track) { fill: none; stroke: ${TRACK}; stroke-width: ${STROKE}; stroke-linecap: butt; }
:where(.wui-knob__arc) { fill: none; stroke: ${ARC}; stroke-width: ${STROKE}; stroke-linecap: butt; }
:where(.wui-knob__pointer) { stroke: ${POINTER}; stroke-width: var(--wm-knob-pointer-width, 6); stroke-linecap: butt; }
/* What modulates the value (DEC-104): a thin arc over its reach, along the middle of the track, and a mark where it is now. */
:where(.wui-knob__modulation) { fill: none; stroke: var(--wm-knob-modulation, var(--wm-foreground, light-dark(#111, #eee))); stroke-width: var(--wm-knob-modulation-thickness, 2); stroke-linecap: butt; }
:where(.wui-knob__modulated) { stroke: var(--wm-knob-modulated, var(--wm-foreground, light-dark(#111, #eee))); stroke-width: var(--wm-knob-modulated-width, 2); stroke-linecap: butt; }

:where(.wui-knob:focus-visible) {
  outline: var(--wm-focus-ring, 2px solid var(--wm-foreground, ${neutralColor('foreground')}));
  outline-offset: -2px;
}

/* Matches the fader and transport it sits beside (styles.ts), which still use .45. */
:where(.wui-knob[aria-disabled='true']) {
  opacity: .45;
  cursor: default;
}

:where(.wui-knob[data-skin-size='true']) { width: var(--wm-knob-size, var(--wui-skin-width)); height: var(--wm-knob-size, var(--wui-skin-height)); }
`);

/** Degrees of dead zone at the bottom, split either side of six o'clock. */
const GAP = 90;
/** The usable sweep, from `-135°` to `+135°` measured from twelve o'clock. */
const SWEEP = 360 - GAP;

const SVG_NS = 'http://www.w3.org/2000/svg';
/**
 * The 36×36 user space the dial is drawn in: `C` is its centre and `RIM` its
 * edge. The ring's centreline is `R`; the pointer is a short bar across the
 * ring at the value, from `HEAD` inside it out to the rim, as wide as it is
 * long at the default width (DEC-179): the square handle a slider has on its
 * groove, here on a ring. Its outer end lands on `RIM`, so the dial fills its
 * box with nothing around it.
 */
const C = 18;
const RIM = 18;
const R = RIM - 3;
const HEAD = R - 3;

/**
 * A point on the dial at `radius` from the centre, in that same user space.
 * Defaults to the arc's centreline.
 */
function polar(fraction: number, radius: number = R): {x: number; y: number} {
  const radians = ((-SWEEP / 2 + fraction * SWEEP) * Math.PI) / 180;
  return {x: C + radius * Math.sin(radians), y: C - radius * Math.cos(radians)};
}

/** The arc path between two fractions of the sweep, the lower first. */
function spanPath(from: number, to: number): string {
  const start = polar(from), end = polar(Math.max(to, from + 0.0001));
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${R} ${R} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/** The arc path from `0` up to `fraction`, or the whole track at `1`. */
function arcPath(fraction: number): string {
  const from = polar(0);
  const to = polar(Math.max(fraction, 0.0001));
  const large = fraction * SWEEP > 180 ? 1 : 0;
  return `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
}

/**
 * Build one knob. The caller places {@link KnobHandle.element} and must call
 * {@link KnobHandle.destroy} to release the control's behaviour.
 */
export function createKnob(document: Document, options: KnobOptions): KnobHandle {
  let level = clamp01(options.value ?? 1);
  let disabled = options.disabled === true;

  const element = document.createElement('div');
  element.className = 'wui-knob';
  addClassNames(element, options.classNames?.root);
  setParts(element, 'knob knob-root', options.parts?.root);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('aria-hidden', 'true');

  const track = document.createElementNS(SVG_NS, 'path');
  track.setAttribute('d', arcPath(1));
  track.setAttribute('class', 'wui-knob__track');
  addClassNames(track, options.classNames?.track);
  setParts(track, 'knob-track', options.parts?.track);

  const arc = document.createElementNS(SVG_NS, 'path');
  arc.setAttribute('class', 'wui-knob__arc');
  addClassNames(arc, options.classNames?.arc);
  setParts(arc, 'knob-arc', options.parts?.arc);

  const pointer = document.createElementNS(SVG_NS, 'line');
  pointer.setAttribute('class', 'wui-knob__pointer');
  addClassNames(pointer, options.classNames?.pointer);
  setParts(pointer, 'knob-pointer', options.parts?.pointer);

  const modulation = document.createElementNS(SVG_NS, 'path');
  modulation.setAttribute('class', 'wui-knob__modulation');
  addClassNames(modulation, options.classNames?.modulation);
  setParts(modulation, 'knob-modulation', options.parts?.modulation);
  modulation.setAttribute('visibility', 'hidden');

  const modulated = document.createElementNS(SVG_NS, 'line');
  modulated.setAttribute('class', 'wui-knob__modulated');
  addClassNames(modulated, options.classNames?.modulated);
  setParts(modulated, 'knob-modulated', options.parts?.modulated);
  modulated.setAttribute('visibility', 'hidden');

  svg.append(track, arc, modulation, pointer, modulated);
  // A skin draws the dial instead; the default drawing is made and left out of the document.
  const format = options.formatValue ?? ((value: number) => `${Math.round(value * 100)}%`);
  const skinned = options.skin ? attachSkin(element, options.skin) : undefined;
  if (!skinned) element.append(svg);

  let moved: {from: number; to: number; at?: number} | undefined;
  const paintPixels = (): void => {
    if (skinned) {
      skinned.paint({value: level, on: level > 0, disabled, text: format(level),
        ...(moved ? {modulation: {from: moved.from, to: moved.to}, ...(moved.at !== undefined ? {modulated: moved.at} : {})} : {})});
      return;
    }
    arc.setAttribute('d', arcPath(level));
    // A bar across the ring at the value, from inside it out to the rim.
    const from = polar(level, HEAD), tip = polar(level, RIM);
    pointer.setAttribute('x1', from.x.toFixed(2));
    pointer.setAttribute('y1', from.y.toFixed(2));
    pointer.setAttribute('x2', tip.x.toFixed(2));
    pointer.setAttribute('y2', tip.y.toFixed(2));
    // Kept in step for callers that would rather paint from CSS than geometry.
    element.style.setProperty('--wui-knob-value', `${(level * 100).toFixed(1)}%`);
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
    if (reached) {
      if (reach) { modulation.setAttribute('d', spanPath(reach.from, reach.to)); modulation.removeAttribute('visibility'); }
      else modulation.setAttribute('visibility', 'hidden');
    }
    if (reach?.at === undefined) { modulated.setAttribute('visibility', 'hidden'); return; }
    // A short mark across the track, from inside it to the rim.
    const inner = polar(reach.at, R - 5), outer = polar(reach.at, RIM);
    modulated.setAttribute('x1', inner.x.toFixed(2));
    modulated.setAttribute('y1', inner.y.toFixed(2));
    modulated.setAttribute('x2', outer.x.toFixed(2));
    modulated.setAttribute('y2', outer.y.toFixed(2));
    modulated.removeAttribute('visibility');
  };

  let slider: SurfaceSliderHandle | undefined;
  const paint = (value: number, nextDisabled?: boolean): void => {
    level = clamp01(value);
    if (nextDisabled !== undefined) disabled = nextDisabled;
    paintPixels();
    slider?.update();
  };

  const dragged = options.gesture === 'drag';
  const distance = Math.max(1, options.dragDistance ?? 160);
  if (dragged) element.dataset.gesture = 'drag';
  paintPixels();
  slider = mountSurfaceSlider(
    element,
    {
      snapshot: () => ({minimum: 0, maximum: 1, value: level, disabled}),
      valueAt: (point) => {
        // A drag is relative: the value the press began at, moved by the
        // distance travelled. Up and right raise it.
        const travel = point.gesture;
        if (dragged && travel) return travel.startValue + (travel.deltaX - travel.deltaY) / distance;
        // Otherwise the dial is read by ANGLE, not by how far down the box the
        // pointer is: over a 36px control an absolute vertical mapping gives
        // the whole range in a couple of finger-widths.
        const cx = point.rect.width / 2;
        const cy = point.rect.height / 2;
        const degrees = (Math.atan2(point.x - cx, cy - point.y) * 180) / Math.PI;
        const fraction = (degrees + SWEEP / 2) / SWEEP;
        // Inside the bottom dead zone the angle wraps from +180° to -180°; hold
        // the end the dial was last nearest instead of flipping across it.
        if (fraction < 0 || fraction > 1) return level >= 0.5 ? 1 : 0;
        return fraction;
      },
      commit: (value) => {
        const next = clamp01(value);
        // A press that never became a drag leaves the value, and its owner, alone.
        if (dragged && next === level) return;
        paint(next);
        options.onInput?.(next);
      },
    },
    {
      label: options.label,
      orientation: 'vertical',
      ...(dragged ? {pointerMode: 'drag' as const} : {}),
      keyboardStep: typeof options.keyboardStep === 'function'
        ? (() => { const step = (options.keyboardStep as () => number)(); return Number.isFinite(step) && step > 0 ? step : 0.05; })
        : options.keyboardStep ?? 0.05,
      formatValue: format,
      onError: options.onError,
    },
  );

  return {
    element,
    track,
    arc,
    pointer,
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
