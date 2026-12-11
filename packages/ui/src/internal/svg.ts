import {createErrorSink} from './lifecycle';

/**
 * Lifecycle for SVG geometry that has to follow its rendered viewport.
 *
 * The chart presenters deliberately stretch a square viewBox across a wide
 * surface. Lines and areas should stretch with that surface, but a control
 * point should remain round in screen space. This helper counter-scales only
 * presenter-owned circles while leaving the chart coordinate system intact.
 *
 * Reading the screen matrix forces layout, so it is read when the SVG resizes
 * (or once, on first use, where no `ResizeObserver` exists) and cached; an
 * `update()` after a circle moves only writes attributes. A drag that moves a
 * point every frame therefore never interleaves a layout read with its writes.
 */
export interface RoundSvgCirclesHandle {
  /** Re-apply the cached compensation after circle positions change. Writes only. */
  update(): void;
  /** Re-read the SVG's screen matrix, then apply it. Forces layout. */
  measure(): void;
  /** Stop observing the SVG. Safe to call more than once. */
  destroy(): void;
}

export interface RoundSvgCirclesOptions {
  onError?: (error: unknown) => void;
  /**
   * Each circle's radius on screen, in CSS pixels. Without it a circle keeps
   * the radius it was given in the viewBox, which grows and shrinks with the
   * SVG's height: a point drawn for a tall chart is too small to take hold of
   * in a short one.
   */
  radius?: number;
}

/**
 * Keep circles round, and squares square, inside an SVG whose viewBox is
 * scaled non-uniformly.
 *
 * `circles` is a getter because some presenters rebuild their points as their
 * binding changes. A circle is placed by its `cx` and `cy`; a square handle
 * (DEC-177) is a `rect` placed by its `data-cx` and `data-cy`, and is sized
 * here to `radius` either side of them; a `rect` marked `data-diamond` is
 * turned a quarter on its corner (DEC-178). An element's own `data-radius`
 * takes the place of `radius` for it. Each keeps its native tag, classes,
 * parts and pointer hit target; only presenter-owned geometry and a transform
 * attribute are applied.
 */
export function keepSvgCirclesRound(
  svg: SVGSVGElement,
  circles: () => Iterable<SVGCircleElement | SVGRectElement>,
  options: RoundSvgCirclesOptions = {},
): RoundSvgCirclesHandle {
  const report = createErrorSink(options.onError);
  let destroyed = false;
  let resizeObserver: ResizeObserver | undefined;
  /** Horizontal compensation from the last good matrix, if one was read. */
  let compensation: number | undefined;
  /** Screen pixels to one vertical unit of the viewBox, from the same matrix. */
  let unit: number | undefined;
  const radius = typeof options.radius === 'number' && Number.isFinite(options.radius) && options.radius > 0 ? options.radius : undefined;

  const read = (): void => {
    const matrix = svg.getScreenCTM?.();
    if (!matrix) return;
    const scaleX = Math.hypot(matrix.a, matrix.b);
    const scaleY = Math.hypot(matrix.c, matrix.d);
    if (
      !Number.isFinite(scaleX) ||
      !Number.isFinite(scaleY) ||
      scaleX <= 0 ||
      scaleY <= 0
    ) return;
    compensation = scaleY / scaleX;
    unit = scaleY;
  };

  const apply = (): void => {
    if (compensation === undefined) return;
    for (const circle of circles()) {
      const square = circle.tagName.toLowerCase() === 'rect';
      const cx = Number(circle.getAttribute(square ? 'data-cx' : 'cx'));
      const cy = Number(circle.getAttribute(square ? 'data-cy' : 'cy'));
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      const own = Number(circle.getAttribute('data-radius'));
      const size = Number.isFinite(own) && own > 0 ? own : radius;
      if (size !== undefined && unit !== undefined) {
        const r = Math.round(size / unit * 1000) / 1000;
        if (square) {
          circle.setAttribute('x', String(Math.round((cx - r) * 1000) / 1000));
          circle.setAttribute('y', String(Math.round((cy - r) * 1000) / 1000));
          circle.setAttribute('width', String(r * 2));
          circle.setAttribute('height', String(r * 2));
        } else circle.setAttribute('r', String(r));
      }
      const inverseCx = cx === 0 ? 0 : -cx;
      const inverseCy = cy === 0 ? 0 : -cy;
      // Turned inside the compensation, so a diamond stays a diamond on screen.
      const turn = square && circle.hasAttribute('data-diamond') ? ` rotate(45 ${cx} ${cy})` : '';
      circle.setAttribute(
        'transform',
        `translate(${cx} ${cy}) scale(${compensation} 1) translate(${inverseCx} ${inverseCy})${turn}`,
      );
    }
  };

  const measure = (): void => {
    if (destroyed) return;
    try {
      read();
      apply();
    } catch (error) {
      report(error);
    }
  };

  const update = (): void => {
    if (destroyed) return;
    try {
      // Without an observer nothing else will ever take the reading.
      if (compensation === undefined && !resizeObserver) read();
      apply();
    } catch (error) {
      report(error);
    }
  };

  const ResizeObserverClass = svg.ownerDocument.defaultView?.ResizeObserver;
  if (ResizeObserverClass) {
    try {
      resizeObserver = new ResizeObserverClass(measure);
      resizeObserver.observe(svg);
    } catch (error) {
      resizeObserver = undefined;
      report(error);
    }
  }

  return {
    update,
    measure,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      try {
        resizeObserver?.disconnect();
      } catch (error) {
        report(error);
      }
      resizeObserver = undefined;
    },
  };
}

/**
 * At most one drag application per animation frame.
 *
 * Pointer events arrive faster than the display refreshes, and each applied
 * position repaints a curve and may run a command. `schedule` keeps only the
 * latest position and applies it on the next frame; `flush` applies a pending
 * position immediately (a release commits exactly where the pointer stopped);
 * `cancel` drops it. A view without `requestAnimationFrame` applies at once.
 */
export interface DragFrame<T> {
  schedule(value: T): void;
  /** Apply the pending value now. Returns whether there was one. */
  flush(): boolean;
  /** Drop the pending value and its frame. Safe to call more than once. */
  cancel(): void;
}

type FrameView = Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'>;

export function createDragFrame<T>(
  view: Partial<FrameView> | null | undefined,
  apply: (value: T) => void,
  onError?: (error: unknown) => void,
): DragFrame<T> {
  const report = createErrorSink(onError);
  let pending: {value: T} | undefined;
  let frame: number | undefined;

  const stopFrame = (): void => {
    if (frame === undefined) return;
    const id = frame;
    frame = undefined;
    try {
      view?.cancelAnimationFrame?.(id);
    } catch (error) {
      report(error);
    }
  };

  const flush = (): boolean => {
    stopFrame();
    if (!pending) return false;
    const {value} = pending;
    pending = undefined;
    try {
      apply(value);
    } catch (error) {
      report(error);
    }
    return true;
  };

  return {
    schedule(value: T): void {
      pending = {value};
      if (frame !== undefined) return;
      if (!view?.requestAnimationFrame) {
        flush();
        return;
      }
      try {
        let ran = false;
        const id = view.requestAnimationFrame(() => {
          ran = true;
          if (frame !== id && frame !== undefined) return;
          frame = undefined;
          flush();
        });
        // A synchronous scheduler has already run the callback.
        if (!ran) frame = id;
      } catch (error) {
        report(error);
        flush();
      }
    },
    flush,
    cancel(): void {
      stopFrame();
      pending = undefined;
    },
  };
}
