// ============================================================================
// renderSpectrogramVisualizer — Canvas 2D spectrogram via per-column ImageData.
//
// Consumes a column-major STFT `SpectrogramData` (declared in ./types, fed by
// @webmusic/audio/analyze without a code dependency). Each frame becomes one image
// column whose pixels are coloured by a colormap over a dB-scaled magnitude,
// restricted to [minFreq, maxFreq]. The scrolling surface, regions and playhead
// overlay are the shared time raster's (DEC-169).
// ============================================================================

import {colormapByName, type Colormap} from '../core/colormaps';
import type {
  SpectrogramData,
  SpectrogramRenderOptions,
  ViewportAudioVisualizer,
} from '../core/types';
import {mountTimeRaster} from './time-raster';

const DEFAULTS = {
  height: 256,
  minDb: -100,
  maxDb: 0,
  playheadColor: '#000000',
} as const;

/** Quantization of the colormap lookup table. */
const COLOR_STEPS = 256;

/**
 * Pack the colormap into a lookup table once per renderer. The colormap
 * allocates a fresh RGB triple per call, and the painter calls it once per
 * device pixel — a full-clip paint at 16384x512 backing meant millions of
 * short-lived arrays. 256 steps is below the 8-bit output precision, so the
 * table is lossless for what the canvas can display.
 */
function packColormap(colormap: Colormap): Uint32Array {
  const table = new Uint32Array(COLOR_STEPS);
  const bytes = new Uint8ClampedArray(table.buffer);
  for (let i = 0; i < COLOR_STEPS; i += 1) {
    const [r, g, b] = colormap(i / (COLOR_STEPS - 1));
    const o = i * 4;
    // Written through a byte view so the packing matches ImageData's RGBA
    // order on both endiannesses.
    bytes[o] = r;
    bytes[o + 1] = g;
    bytes[o + 2] = b;
    bytes[o + 3] = 255;
  }
  return table;
}

/** Resolve a colormap option (name or custom function) to a {@link Colormap}. */
function resolveColormap(option: SpectrogramRenderOptions['colorMap']): Colormap {
  if (typeof option === 'function') return option;
  return colormapByName(option);
}

/** Linear value of `arr[i]` whether `arr` is a typed array or number[]. */
function at(arr: Float32Array | number[], i: number): number {
  return arr[i] ?? 0;
}

/** Number of frames in the spectrogram. */
function frameCount(spec: SpectrogramData): number {
  if (spec.binsPerFrame <= 0) return 0;
  return Math.floor(spec.magnitudes.length / spec.binsPerFrame);
}

/**
 * Render a spectrogram into `container` from a column-major
 * {@link SpectrogramData}, returning a {@link ViewportAudioVisualizer} handle.
 */
export function renderSpectrogramVisualizer(
  container: HTMLElement,
  spectrogram: SpectrogramData,
  options: SpectrogramRenderOptions = {},
): ViewportAudioVisualizer {
  const minDb = options.minDb ?? DEFAULTS.minDb;
  const maxDb = options.maxDb ?? DEFAULTS.maxDb;
  const colorTable = packColormap(resolveColormap(options.colorMap));
  const frames = frameCount(spectrogram);
  const bins = spectrogram.binsPerFrame;
  const nyquist = bins > 0 ? at(spectrogram.frequencies, bins - 1) : 0;
  const minFreq = options.minFreq ?? 0;
  const maxFreq = options.maxFreq ?? nyquist;
  const lastTime = frames > 0 ? at(spectrogram.times, frames - 1) : 0;

  /** Map a magnitude to a normalized [0,1] intensity via dB scaling. */
  const intensity = (magnitude: number): number => {
    const db = 20 * Math.log10(Math.max(magnitude, 1e-9));
    const t = (db - minDb) / (maxDb - minDb || 1);
    return t < 0 ? 0 : t > 1 ? 1 : t;
  };

  return mountTimeRaster(container, {
    ...options,
    height: options.height ?? DEFAULTS.height,
    playheadColor: options.playheadColor ?? DEFAULTS.playheadColor,
    playheadHalo: 'var(--wm-surface, light-dark(#fff, #111))',
    durationSeconds: options.durationSeconds ?? Math.max(lastTime, 0),
  }, (stripe, ctx) => {
    if (frames === 0 || bins === 0) return undefined;
    const colH = stripe.height;
    const stripeWidth = stripe.width;
    const image = ctx.createImageData(stripeWidth, colH);
    const pixels = new Uint32Array(image.data.buffer);
    const freqSpan = maxFreq - minFreq || 1;
    const lastY = colH - 1 || 1;
    const lastStep = COLOR_STEPS - 1;

    // The frequency-to-bin map depends only on y, not on every image pixel.
    const binForRow = new Int32Array(colH);
    for (let y = 0; y < colH; y += 1) {
      const freq = maxFreq - (y / lastY) * freqSpan;
      binForRow[y] = nearestIndex(spectrogram.frequencies, bins, freq);
    }

    for (let px = 0; px < stripeWidth; px += 1) {
      const seconds = stripe.secondsAt(px);
      if (stripe.playheadMode === 'center' && seconds >= stripe.duration) continue;
      // Frames may be non-uniformly spaced: take the nearest.
      const base = nearestIndex(spectrogram.times, frames, seconds) * bins;
      let o = px;
      for (let y = 0; y < colH; y += 1) {
        const t = intensity(spectrogram.magnitudes[base + binForRow[y]] ?? 0);
        let step = (t * lastStep) | 0;
        if (step < 0) step = 0;
        else if (step > lastStep) step = lastStep;
        pixels[o] = colorTable[step];
        o += stripeWidth;
      }
    }
    return (context) => context.putImageData(image, 0, 0);
  });
}

/** Nearest coordinate on a caller-supplied sorted axis; ties choose the later sample. */
function nearestIndex(axis: Float32Array | number[], count: number, target: number): number {
  if (count <= 1) return 0;
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (axis[middle] < target) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return 0;
  if (low >= count) return count - 1;
  return target - axis[low - 1] < axis[low] - target ? low - 1 : low;
}
