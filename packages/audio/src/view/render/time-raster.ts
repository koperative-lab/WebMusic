// ============================================================================
// mountTimeRaster — the surface every rasterized time-axis view shares
// (DEC-169): a native horizontal scroller with its scrollbar hidden, one
// canvas holding a buffered stripe of the visible window, a region layer and a
// playhead overlay moved with translateX, so a playhead tick never repaints
// the image. What a stripe holds is the painter's: the spectrogram's colour
// cells and the pitch view's contour both draw into it.
// ============================================================================

import {stylePlayhead} from '@webmusic/ui/stage';
import type {Region} from '../../core';
import {
  clampCanvasBackingSize,
  MAX_CANVAS_DIMENSION,
  secondsToPixel,
  pixelToSeconds,
  visibleTimeRange,
} from '../core/windowing';
import type {AudioViewport, TimelineRenderOptions, ViewportAudioVisualizer} from '../core/types';

/** What a surface needs beyond the shared timeline options. */
export interface TimeRasterOptions extends TimelineRenderOptions {
  /** Height of the surface in CSS pixels. */
  height: number;
  /** Seconds the surface spans. */
  durationSeconds: number;
  /** A colour round the playhead, for a drawing of many shades it would be lost on. */
  playheadHalo?: string;
}

/** One buffered stripe of the surface, in backing (device) pixels. */
export interface TimeRasterStripe {
  readonly width: number;
  readonly height: number;
  /** Backing pixels per CSS pixel along each axis. */
  readonly scaleX: number;
  readonly scaleY: number;
  /** The stripe's first column on the clip-wide backing grid. */
  readonly firstPixel: number;
  readonly pixelsPerSecond: number;
  readonly duration: number;
  readonly playheadMode: 'position' | 'center';
  /** The clip time at a stripe column. */
  secondsAt(pixel: number): number;
  /** The stripe column of a clip time. */
  pixelAt(seconds: number): number;
  /** A CSS colour, custom properties included, as a canvas can paint it. */
  paint(value: string): string;
}

/**
 * Prepare one stripe and return what draws it once the surface has taken the
 * stripe's geometry; `undefined` leaves the stripe clear.
 */
export type TimeRasterPainter = (
  stripe: TimeRasterStripe,
  context: CanvasRenderingContext2D,
) => ((context: CanvasRenderingContext2D) => void) | undefined;

/**
 * Mount a rasterized time-axis surface into `container`. The painter is
 * called for each stripe the window needs; everything else — scrolling,
 * zoom, follow, regions, hit testing and viewport reports — is shared.
 */
export function mountTimeRaster(
  container: HTMLElement,
  options: TimeRasterOptions,
  painter: TimeRasterPainter,
): ViewportAudioVisualizer {
  let pixelsPerSecond = options.pixelsPerSecond ?? 100;
  const height = options.height;
  const playheadColor = options.playheadColor ?? '#000000';
  const virtualization = options.virtualization ?? true;
  const requestedBuffer =
    typeof virtualization === 'object' ? (virtualization.bufferScreens ?? 1) : 1;
  const bufferScreens = Number.isFinite(requestedBuffer) ? Math.max(0, requestedBuffer) : 1;
  const scrollable = options.scrollable ?? true;
  let playheadMode = options.playheadMode ?? 'position';

  const duration = Math.max(0, options.durationSeconds);

  let regions: Region[] = [...(options.regions ?? [])];
  let playheadSeconds = 0;
  let renderOffset = 0;
  let disposed = false;
  // Pan and zoom listeners let external controls follow the window this
  // renderer paints without reaching into its DOM.
  const viewportListeners = new Set<(viewport: AudioViewport) => void>();

  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.overflow = 'hidden';
  wrapper.style.width = '100%';
  wrapper.style.height = `${height}px`;

  // Native scrolling owns input/scrollbar state only. Keep raster layers out
  // of its independently composited coordinate system: otherwise following
  // moves their pixels before the main-thread cursor/stripe update is ready.
  const scroller = document.createElement('div');
  scroller.style.width = '100%';
  scroller.style.height = '100%';
  scroller.style.overflowX = scrollable && playheadMode === 'position' ? 'auto' : 'hidden';
  scroller.style.overflowY = 'hidden';
  // Wheel, trackpad and keyboard still pan; the scrollbar would only cover the
  // bottom rows of the image (Visual design: scrolling surfaces).
  hideScrollbar(scroller);

  const canvas = document.createElement('canvas');
  canvas.style.position = 'absolute';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.display = 'block';
  canvas.style.maxWidth = 'none';
  canvas.style.height = `${height}px`;
  canvas.style.pointerEvents = 'none';

  // The scroll extent is independent of the raster allocation: a long clip
  // still pans natively while only a buffered viewport owns canvas pixels.
  const spacer = document.createElement('div');
  spacer.style.height = '1px';

  // Region outlines paint here, above the image and below the playhead, so a
  // region edit never touches the rasterized spectrogram.
  const regionLayer = document.createElement('canvas');
  regionLayer.style.position = 'absolute';
  regionLayer.style.top = '0';
  regionLayer.style.left = '0';
  regionLayer.style.display = 'block';
  regionLayer.style.maxWidth = 'none';
  regionLayer.style.height = `${height}px`;
  regionLayer.style.pointerEvents = 'none';

  const overlay = document.createElement('div');
  overlay.style.position = 'absolute';
  overlay.style.top = '0';
  overlay.style.left = '0';
  overlay.style.height = `${height}px`;
  stylePlayhead(overlay, playheadColor, options.playheadHalo);
  overlay.style.willChange = 'transform';
  overlay.style.transform = 'translateX(0)';

  wrapper.appendChild(canvas);
  wrapper.appendChild(regionLayer);
  wrapper.appendChild(overlay);
  wrapper.appendChild(hiddenScrollbarStyle(container.ownerDocument));
  scroller.appendChild(spacer);
  wrapper.appendChild(scroller);
  container.appendChild(wrapper);

  const fullWidth = (): number => Math.max(1, Math.ceil(duration * pixelsPerSecond));
  // Read once per operation, before any DOM write: paint() writes the spacer
  // and canvas geometry, and a clientWidth read after those forces layout.
  let viewportWidth = 0;
  const measure = (): void => {
    viewportWidth = Math.max(0, wrapper.clientWidth);
  };
  const measuredViewportWidth = (): number => viewportWidth;
  const maxOffset = (): number => Math.max(0, fullWidth() - measuredViewportWidth());
  const clampOffset = (offset: number): number => Math.max(0, Math.min(maxOffset(), offset));
  const centerPadding = (): number => playheadMode === 'center' ? measuredViewportWidth() / 2 : 0;
  const clampSeconds = (seconds: number): number => Math.max(0, Math.min(duration, seconds));
  const alignOffset = (): void => {
    renderOffset = playheadMode === 'center'
      ? secondsToPixel(clampSeconds(playheadSeconds), pixelsPerSecond) - centerPadding()
      : clampOffset(renderOffset);
  };
  /** The window currently painted, in seconds. */
  const currentViewport = (): AudioViewport => {
    const start = pixelToSeconds(renderOffset, pixelsPerSecond);
    const end = pixelToSeconds(renderOffset + measuredViewportWidth(), pixelsPerSecond);
    return {startSeconds: Math.max(0, start), endSeconds: Math.min(end, duration)};
  };
  let viewportDispatchRevision = 0;
  const notifyViewport = (): void => {
    if (disposed || viewportListeners.size === 0) return;
    const next = currentViewport();
    const revision = ++viewportDispatchRevision;
    for (const listener of [...viewportListeners]) {
      // A listener may synchronously pan/zoom again. That nested dispatch
      // publishes the new authoritative window; the superseded outer round
      // must not deliver its older geometry to any remaining observer.
      if (disposed || revision !== viewportDispatchRevision) return;
      if (!viewportListeners.has(listener)) continue;
      try {
        const result = (listener as (viewport: AudioViewport) => unknown)(next);
        if (isPromiseLike(result)) {
          // The public callback returns void, but TypeScript permits callers to
          // provide async functions. Contain their borrowed settlement.
          void Promise.resolve(result).catch(() => {});
        }
      } catch {
        // One faulty observer must not stop the others, or the paint.
      }
      // A nested renderer operation may commit geometry before its own paint
      // fails and therefore never reach notifyViewport(). Recover publication
      // here instead of letting this outer round continue with stale geometry.
      if (
        !disposed &&
        revision === viewportDispatchRevision &&
        !sameViewport(next, currentViewport())
      ) {
        notifyViewport();
        return;
      }
    }
  };
  const syncScrollbar = (): void => {
    const offset = renderOffset + centerPadding();
    if (Math.abs(scroller.scrollLeft - offset) > (playheadMode === 'center' ? 0 : 0.5)) {
      scroller.scrollLeft = offset;
    }
  };

  // Canvas does not resolve CSS custom properties: a painter's colours are
  // resolved through one hidden node in the surface's inheritance scope,
  // created the first time a painter asks for one.
  let colorProbe: HTMLElement | undefined;
  const resolvePaint = (value: string): string => {
    if (!colorProbe) {
      colorProbe = container.ownerDocument.createElement('span');
      colorProbe.hidden = true;
      colorProbe.setAttribute('aria-hidden', 'true');
      wrapper.appendChild(colorProbe);
    }
    colorProbe.style.color = '';
    colorProbe.style.color = value;
    const computed = container.ownerDocument.defaultView?.getComputedStyle(colorProbe).color;
    return computed && !computed.includes('var(') ? computed : value;
  };

  interface RasterWindow {
    /** Clip-relative CSS pixel bounds, independent of the backing resolution. */
    start: number;
    end: number;
    scale: number;
    dpr: number;
    /** Stable clip-wide device-pixel grid; stripe replacement cannot change phase. */
    rasterScale: number;
    firstPixel: number;
    width: number;
  }
  let paintedWindow: RasterWindow | null = null;
  let paintedViewportWidth = -1;
  const pixelRatio = (): number => {
    const requested = options.devicePixelRatio ??
      (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    return Number.isFinite(requested) && requested > 0 ? requested : 1;
  };

  const rasterWindow = (): RasterWindow | null => {
    const contentWidth = fullWidth();
    const viewport = measuredViewportWidth();
    // Hidden/unlaid-out views must not turn virtualization into a full-clip
    // allocation. ResizeObserver (or an explicit redraw) paints after layout.
    if (virtualization !== false && !(viewport > 0)) return null;
    const range = virtualization === false
      ? {startSeconds: 0, endSeconds: pixelToSeconds(contentWidth, pixelsPerSecond)}
      : visibleTimeRange(renderOffset, viewport, pixelsPerSecond, duration, bufferScreens);
    const start = Math.max(0, secondsToPixel(range.startSeconds, pixelsPerSecond));
    const end = Math.min(contentWidth, secondsToPixel(range.endSeconds, pixelsPerSecond));
    const dpr = pixelRatio();
    const maxWidth = virtualization === false
      ? contentWidth
      : Math.min(contentWidth, viewport * (1 + 2 * bufferScreens));
    // Reserve rounding room at both ends. The scale depends on the maximum
    // stripe, not its edge-clipped width, so a replacement preserves existing
    // samples even at fractional DPR or under the browser canvas size limit.
    const rasterScale = Math.min(dpr, (MAX_CANVAS_DIMENSION - 2) / Math.max(1, maxWidth));
    const firstPixel = Math.floor(start * rasterScale);
    const lastPixel = Math.max(firstPixel + 1, Math.ceil(end * rasterScale));
    return {
      start: firstPixel / rasterScale,
      end: lastPixel / rasterScale,
      scale: pixelsPerSecond,
      dpr,
      rasterScale,
      firstPixel,
      width: lastPixel - firstPixel,
    };
  };

  /** Repaint one buffered stripe. Region outlines use the same bounded window. */
  const paint = (): void => {
    paintedViewportWidth = measuredViewportWidth();
    spacer.style.width = `${fullWidth() + centerPadding() * 2}px`;
    const next = rasterWindow();
    paintedWindow = null;
    if (!next) {
      // Release an old visible allocation when its host becomes hidden.
      canvas.width = canvas.height = 1;
      canvas.style.width = '0px';
      return;
    }
    const cssWidth = next.end - next.start;
    const backing = {
      ...clampCanvasBackingSize(cssWidth, height, next.dpr),
      width: next.width,
      scaleX: next.rasterScale,
    };
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const commitSurface = (): void => {
      canvas.style.left = `${next.start - renderOffset}px`;
      canvas.style.width = `${cssWidth}px`;
      if (canvas.width !== backing.width) canvas.width = backing.width;
      if (canvas.height !== backing.height) canvas.height = backing.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };
    const scale = pixelsPerSecond;
    const stripe: TimeRasterStripe = {
      width: backing.width,
      height: backing.height,
      scaleX: backing.scaleX,
      scaleY: backing.scaleY,
      firstPixel: next.firstPixel,
      pixelsPerSecond: scale,
      duration,
      playheadMode,
      secondsAt: (pixel) => pixelToSeconds((next.firstPixel + pixel) / next.rasterScale, scale),
      pixelAt: (seconds) => secondsToPixel(seconds, scale) * next.rasterScale - next.firstPixel,
      paint: resolvePaint,
    };
    // Keep the prior raster visible while the painter prepares the stripe. A
    // single complete draw replaces it; clearing/resizing before preparing
    // exposed blank pixels when the compositor presented mid-preparation.
    const draw = painter(stripe, ctx);
    commitSurface();
    if (draw) draw(ctx);
    else ctx.clearRect(0, 0, backing.width, backing.height);
    paintedWindow = next;
  };

  /** Region edits never touch the spectrogram's rasterized pixels. */
  const paintRegions = (): void => {
    if (!paintedWindow) {
      regionLayer.width = regionLayer.height = 1;
      regionLayer.style.width = '0px';
      return;
    }
    const {start, end, dpr, width, rasterScale} = paintedWindow;
    const cssWidth = end - start;
    regionLayer.style.left = `${start - renderOffset}px`;
    regionLayer.style.width = `${cssWidth}px`;
    const backing = {...clampCanvasBackingSize(cssWidth, height, dpr), width, scaleX: rasterScale};
    if (regionLayer.width !== backing.width) regionLayer.width = backing.width;
    if (regionLayer.height !== backing.height) regionLayer.height = backing.height;
    const ctx = regionLayer.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, backing.width, backing.height);
    ctx.setTransform(backing.scaleX, 0, 0, backing.scaleY, 0, 0);
    for (const region of regions) {
      const x0 = secondsToPixel(region.startSeconds, pixelsPerSecond) - start;
      const x1 = secondsToPixel(region.endSeconds ?? region.startSeconds, pixelsPerSecond) - start;
      if (x1 < 0 || x0 > cssWidth) continue;
      ctx.strokeStyle = region.color ?? 'rgba(0,0,0,0.7)';
      ctx.strokeRect(x0, 0.5, Math.max(1, x1 - x0), height - 1);
    }
  };

  /** Reuse the buffer while the actual visible viewport stays inside it. */
  const ensurePaintedViewport = (): void => {
    const visibleStart = Math.max(0, renderOffset);
    const visibleEnd = Math.min(fullWidth(), renderOffset + measuredViewportWidth());
    if (
      paintedWindow &&
      paintedWindow.scale === pixelsPerSecond && paintedWindow.dpr === pixelRatio() &&
      visibleStart >= paintedWindow.start && visibleEnd <= paintedWindow.end
    ) return;
    paint();
    paintRegions();
  };

  /** Commit every visual position from the same fractional render offset. */
  const moveLayers = (): void => {
    if (paintedWindow) {
      const x = paintedWindow.start - renderOffset;
      canvas.style.left = `${x}px`;
      regionLayer.style.left = `${x}px`;
    }
    const x = playheadMode === 'center'
      ? measuredViewportWidth() / 2
      : secondsToPixel(playheadSeconds, pixelsPerSecond) - renderOffset;
    overlay.style.transform = `translateX(${x}px)`;
  };

  /** Centre the native viewport on the playhead, clamped at both ends. */
  const followPlayhead = (): void => {
    renderOffset = clampOffset(
      secondsToPixel(playheadSeconds, pixelsPerSecond) - measuredViewportWidth() / 2,
    );
  };

  /** Repaint when scrolling brings unpainted columns into view. */
  const onScroll = (): void => {
    if (disposed) return;
    measure();
    if (playheadMode === 'center') {
      syncScrollbar();
      moveLayers();
      return;
    }
    if (Math.abs(scroller.scrollLeft - renderOffset) <= 0.5) return;
    renderOffset = clampOffset(scroller.scrollLeft);
    syncScrollbar();
    ensurePaintedViewport();
    moveLayers();
    notifyViewport();
  };
  scroller.addEventListener('scroll', onScroll);

  let resizeObserver: ResizeObserver | undefined;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      measure();
      const width = measuredViewportWidth();
      if (
        width === paintedViewportWidth &&
        (paintedWindow?.dpr === pixelRatio() || (virtualization !== false && width === 0))
      ) return;
      alignOffset();
      paint();
      paintRegions();
      syncScrollbar();
      moveLayers();
      notifyViewport();
    });
    resizeObserver.observe(wrapper);
  }

  measure();
  alignOffset();
  paint();
  paintRegions();
  syncScrollbar();
  moveLayers();

  const findRegionAt = (seconds: number): Region | undefined => {
    for (const region of regions) {
      if (region.endSeconds === undefined) continue;
      if (seconds >= region.startSeconds && seconds <= region.endSeconds) return region;
    }
    return undefined;
  };

  return {
    redraw(nextPlayhead?: number, scrollIntoView?: boolean): void {
      if (disposed) return;
      measure();
      if (nextPlayhead === undefined) {
        alignOffset();
        paint();
        paintRegions();
        syncScrollbar();
        moveLayers();
        notifyViewport();
        return;
      }
      if (!Number.isFinite(nextPlayhead)) return;
      playheadSeconds = playheadMode === 'center' ? clampSeconds(nextPlayhead) : nextPlayhead;
      if (playheadMode === 'center') alignOffset();
      else if (scrollIntoView) followPlayhead();
      if (scrollIntoView || playheadMode === 'center') {
        ensurePaintedViewport();
        syncScrollbar();
        moveLayers();
        notifyViewport();
      } else {
        moveLayers();
      }
    },
    setPlayheadMode(mode: 'position' | 'center'): void {
      if (disposed || mode === playheadMode || (mode !== 'position' && mode !== 'center')) return;
      measure();
      playheadMode = mode;
      scroller.style.overflowX = scrollable && mode === 'position' ? 'auto' : 'hidden';
      alignOffset();
      paint();
      paintRegions();
      syncScrollbar();
      moveLayers();
      notifyViewport();
    },
    /**
     * Re-scale in place. `startSeconds`, when given, is the caller's anchored
     * window start, applied before the one paint; without it the pixel offset
     * is kept.
     */
    setZoom(nextPxPerSec: number, startSeconds?: number): void {
      if (disposed) return;
      if (Number.isFinite(nextPxPerSec) && nextPxPerSec > 0) {
        measure();
        pixelsPerSecond = nextPxPerSec;
        if (startSeconds !== undefined && Number.isFinite(startSeconds)) {
          renderOffset = secondsToPixel(Math.max(0, startSeconds), pixelsPerSecond);
        }
        alignOffset();
        paint();
        paintRegions();
        syncScrollbar();
        moveLayers();
        notifyViewport();
      }
    },
    setOffset(startSeconds: number): void {
      if (disposed || playheadMode === 'center' || !Number.isFinite(startSeconds)) return;
      measure();
      renderOffset = clampOffset(secondsToPixel(Math.max(0, startSeconds), pixelsPerSecond));
      ensurePaintedViewport();
      moveLayers();
      syncScrollbar();
      notifyViewport();
    },
    viewport(): AudioViewport {
      return currentViewport();
    },
    onViewportChange(listener: (viewport: AudioViewport) => void): () => void {
      if (disposed) return () => {};
      viewportListeners.add(listener);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        viewportListeners.delete(listener);
      };
    },
    setRegions(next: readonly Region[]): void {
      if (disposed) return;
      regions = [...next];
      // Only the region layer changes — the spectrogram image is untouched,
      // so a region drag no longer re-rasterizes the whole clip.
      paintRegions();
    },
    hitTest(x: number): {seconds: number; region?: Region} {
      const rawSeconds = pixelToSeconds(x + renderOffset, pixelsPerSecond);
      const seconds = playheadMode === 'center' ? clampSeconds(rawSeconds) : rawSeconds;
      const region = findRegionAt(seconds);
      return region ? {seconds, region} : {seconds};
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      viewportDispatchRevision += 1;
      viewportListeners.clear();
      scroller.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect();
      wrapper.remove();
    },
  };
}

/** Marks the native scroller whose scrollbar the scoped rule below hides. */
const HIDDEN_SCROLLBAR_ATTRIBUTE = 'data-wm-hidden-scrollbar';

/** Hide the scroller's scrollbar while keeping wheel, trackpad and keyboard scrolling. */
function hideScrollbar(scroller: HTMLElement): void {
  scroller.setAttribute(HIDDEN_SCROLLBAR_ATTRIBUTE, '');
  scroller.style.setProperty('scrollbar-width', 'none');
}

/** The WebKit half of {@link hideScrollbar}, mounted inside the renderer's own box. */
function hiddenScrollbarStyle(document: Document): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent =
    `:where([${HIDDEN_SCROLLBAR_ATTRIBUTE}]) { scrollbar-width: none; }\n` +
    `:where([${HIDDEN_SCROLLBAR_ATTRIBUTE}])::-webkit-scrollbar { display: none; }`;
  return style;
}

function sameViewport(left: AudioViewport, right: AudioViewport): boolean {
  return left.startSeconds === right.startSeconds && left.endSeconds === right.endSeconds;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    ((typeof value === 'object' && value !== null) ||
      typeof value === 'function') &&
    typeof (value as {then?: unknown}).then === 'function'
  );
}
