// ============================================================================
// renderPitchVisualizer — a recording's pitch contour on a note axis (DEC-169).
//
// Each pitched frame is placed at its time and its MIDI pitch; consecutive
// frames close in time and pitch join into one line, so a held note reads as a
// level stroke and a glide as a slope. A line marks each C. The scrolling
// surface, regions and playhead are the shared time raster's.
// ============================================================================

import type {PitchContourData, PitchRenderOptions, ViewportAudioVisualizer} from '../core/types';
import {clampRange, fitPitchRange, frequencyToPitch} from '../core/pitch';
import {mountTimeRaster} from './time-raster';

const DEFAULTS = {
  height: 160,
  minPitch: 48,
  maxPitch: 72,
  playheadColor: '#000000',
  pitchColor: 'currentColor',
  guideColor: 'var(--wm-border, light-dark(#d8d8d8, #333))',
} as const;

/** Frames further apart than this many steps start a new line. */
const GAP_STEPS = 2.5;
/** A jump larger than this many semitones starts a new line. */
const JUMP_SEMITONES = 1.5;

/**
 * Render a pitch contour into `container`, returning a
 * {@link ViewportAudioVisualizer} with the same scrolling, zoom, regions and
 * playhead as the waveform and spectrogram.
 */
export function renderPitchVisualizer(
  container: HTMLElement,
  data: PitchContourData,
  options: PitchRenderOptions = {},
): ViewportAudioVisualizer {
  const count = Math.min(data.times.length, data.frequencies.length);
  const times = Float64Array.from({length: count}, (_, frame) => Number(data.times[frame]));
  const pitches = Float32Array.from({length: count}, (_, frame) => {
    const hz = Number(data.frequencies[frame]);
    return hz > 0 && Number.isFinite(hz) ? frequencyToPitch(hz) : Number.NaN;
  });
  const fitted = fitPitchRange(data);
  const range = clampRange(
    options.minPitch ?? fitted?.minPitch ?? DEFAULTS.minPitch,
    options.maxPitch ?? fitted?.maxPitch ?? DEFAULTS.maxPitch,
  );
  const span = range.maxPitch - range.minPitch;
  const step = frameStep(times);
  const lastTime = count > 0 ? times[count - 1]! + step / 2 : 0;

  return mountTimeRaster(container, {
    ...options,
    height: options.height ?? DEFAULTS.height,
    playheadColor: options.playheadColor ?? DEFAULTS.playheadColor,
    durationSeconds: options.durationSeconds ?? Math.max(0, lastTime),
  }, (stripe) => {
    const ink = stripe.paint(options.pitchColor ?? DEFAULTS.pitchColor);
    const guide = stripe.paint(options.guideColor ?? DEFAULTS.guideColor);
    const {width, height} = stripe;
    const yOf = (pitch: number): number => (range.maxPitch - pitch) / span * height;
    // Only the frames this stripe shows, with one step of margin each side.
    const first = Math.max(0, lowerBound(times, stripe.secondsAt(0) - step * GAP_STEPS));
    const last = Math.min(count, lowerBound(times, stripe.secondsAt(width) + step * GAP_STEPS) + 1);
    const half = Math.max(stripe.scaleX, (step * stripe.pixelsPerSecond * stripe.scaleX) / 2);
    return (context) => {
      context.clearRect(0, 0, width, height);
      const line = Math.max(1, Math.round(stripe.scaleY));
      // The kit's dots, one CSS pixel in five, held to the clip so a pan never makes them crawl.
      context.strokeStyle = guide;
      context.lineWidth = line;
      context.setLineDash([stripe.scaleX, stripe.scaleX * 4]);
      context.lineDashOffset = stripe.firstPixel % (stripe.scaleX * 5);
      context.beginPath();
      for (let pitch = Math.ceil(range.minPitch / 12) * 12; pitch <= range.maxPitch; pitch += 12) {
        const y = Math.min(height - line, Math.round(yOf(pitch))) + line / 2;
        context.moveTo(0, y);
        context.lineTo(width, y);
      }
      context.stroke();
      context.setLineDash([]);
      if (last <= first) return;
      context.strokeStyle = ink;
      context.lineWidth = 2 * stripe.scaleY;
      context.lineJoin = 'round';
      context.lineCap = 'butt';
      context.beginPath();
      let open = false;
      let previousTime = Number.NaN;
      let previousPitch = Number.NaN;
      let lastX = 0;
      let lastY = 0;
      for (let frame = first; frame < last; frame += 1) {
        const pitch = pitches[frame]!;
        const time = times[frame]!;
        if (Number.isNaN(pitch)) {
          if (open) { context.lineTo(lastX + half, lastY); open = false; }
          continue;
        }
        const x = stripe.pixelAt(time);
        const y = yOf(pitch);
        const joins = open && time - previousTime <= step * GAP_STEPS && Math.abs(pitch - previousPitch) <= JUMP_SEMITONES;
        if (open && !joins) context.lineTo(lastX + half, lastY);
        if (joins) context.lineTo(x, y);
        else { context.moveTo(x - half, y); context.lineTo(x, y); }
        open = true;
        previousTime = time;
        previousPitch = pitch;
        lastX = x;
        lastY = y;
      }
      if (open) context.lineTo(lastX + half, lastY);
      context.stroke();
    };
  });
}

/** The typical seconds between frames: the median spacing. */
function frameStep(times: Float64Array): number {
  if (times.length < 2) return 0.02;
  const gaps: number[] = [];
  for (let frame = 1; frame < times.length && gaps.length < 512; frame += 1) {
    const gap = times[frame]! - times[frame - 1]!;
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) return 0.02;
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1]!;
}

/** The first index whose time is at least `seconds`. */
function lowerBound(times: Float64Array, seconds: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (times[middle]! < seconds) low = middle + 1;
    else high = middle;
  }
  return low;
}
