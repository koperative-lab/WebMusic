// ============================================================================
// Painters for the ten `<audio-meter>` display types (DEC-155, DEC-156).
//
// Each painter draws one headless snapshot into a presenter-owned canvas
// frame using a resolved palette. The palette is data (RGB triples and a font
// family) rather than CSS tokens, because a canvas cannot read `var(--x)`:
// the Element resolves its tokens once and hands the colours down, which
// also keeps every painter a pure function of its inputs.
//
// Two themes share the same geometry. `mono` encodes intensity as a ramp
// between the surface and ink colours, so it follows any light or dark page
// palette without a second skin. `color` adds hue for frequency position and
// a perceptual colormap for intensity, the way hardware-style meters do.
// Square cells, square dots, square indicator lamps: nothing here is rounded.
// ============================================================================

import {magma, type RGB} from '../core/colormaps';
import {
  fractionOf,
  projectSpectrum,
  type AudioMeterDisplaySnapshot,
  type AudioMeterHistorySnapshot,
  type AudioMeterLoudnessSnapshot,
  type AudioMeterPeakSnapshot,
  type AudioMeterTunerSnapshot,
  type AudioMeterOscilloscopeSnapshot,
  type AudioMeterSpectrogramSnapshot,
  type AudioMeterSpectrumSnapshot,
  type AudioMeterStereometerSnapshot,
  type AudioMeterVuSnapshot,
  type AudioMeterWaveformSnapshot,
} from '../headless/meter-display';
import type {AudioCanvasFrame} from './overview';

export type AudioMeterTheme = 'mono' | 'color';

/** Resolved colours a painter draws with. Each channel is an integer in 0..255. */
export interface AudioMeterPalette {
  theme: AudioMeterTheme;
  /** Surface behind the drawing; the low end of the intensity ramp. */
  background: RGB;
  /** Primary data ink; the high end of the intensity ramp. */
  ink: RGB;
  /** Labels and secondary readouts. */
  muted: RGB;
  /** Scale lines, frames and off indicators. */
  grid: RGB;
  /** Over-reference zone, clip lamp and anti-phase correlation in `color`. */
  danger: RGB;
  /** Peak lamp in `color`. */
  warning: RGB;
  fontFamily: string;
}

/**
 * Parse a computed CSS colour (`rgb()`, `rgba()`, modern space-separated
 * syntax or a hex literal) into channels and alpha. Anything else, including
 * an unresolved `var()`, is `undefined` so the caller keeps its default.
 */
export function parseCssColor(value: string | null | undefined): {rgb: RGB; alpha: number} | undefined {
  if (!value) return undefined;
  const text = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text);
  if (hex) {
    const digits = hex[1]!;
    const expand = digits.length === 3 || digits.length === 4;
    const channel = (index: number): number => {
      const slice = expand ? digits[index]! + digits[index]! : digits.slice(index * 2, index * 2 + 2);
      return Number.parseInt(slice, 16);
    };
    const hasAlpha = digits.length === 4 || digits.length === 8;
    return {rgb: [channel(0), channel(1), channel(2)], alpha: hasAlpha ? channel(3) / 255 : 1};
  }
  const functional = /^rgba?\(\s*([^)]+)\)$/i.exec(text);
  if (!functional) return undefined;
  const parts = functional[1]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return undefined;
  const numbers = parts.map((part) => (part.endsWith('%') ? Number.parseFloat(part) * 2.55 : Number.parseFloat(part)));
  if (numbers.slice(0, 3).some((number) => !Number.isFinite(number))) return undefined;
  const alphaText = parts[3];
  const alpha = alphaText === undefined
    ? 1
    : alphaText.endsWith('%') ? Number.parseFloat(alphaText) / 100 : Number.parseFloat(alphaText);
  return {
    rgb: [clampChannel(numbers[0]!), clampChannel(numbers[1]!), clampChannel(numbers[2]!)],
    alpha: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1,
  };
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/** Light neutral defaults matching the UI kit's surface and ink. */
export function defaultAudioMeterPalette(theme: AudioMeterTheme = 'mono'): AudioMeterPalette {
  return {
    theme: theme === 'color' ? 'color' : 'mono',
    background: [255, 255, 255],
    ink: [17, 17, 17],
    muted: [119, 119, 119],
    grid: [216, 216, 216],
    danger: [224, 68, 91],
    warning: [222, 160, 40],
    fontFamily: 'ui-monospace, monospace',
  };
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function css(color: RGB, alpha = 1): string {
  return alpha >= 1
    ? `rgb(${color[0]},${color[1]},${color[2]})`
    : `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}

function mix(from: RGB, to: RGB, t: number): RGB {
  const u = clamp01(t);
  return [
    Math.round(from[0] + (to[0] - from[0]) * u),
    Math.round(from[1] + (to[1] - from[1]) * u),
    Math.round(from[2] + (to[2] - from[2]) * u),
  ];
}

/** Intensity 0..1 to a colour: a surface-to-ink ramp in `mono`, magma faded into the surface in `color`. */
export function meterRampColor(palette: AudioMeterPalette, t: number): RGB {
  const u = clamp01(t);
  if (palette.theme !== 'color') return mix(palette.background, palette.ink, u);
  const fade = clamp01(u / 0.12);
  return mix(palette.background, magma(u), fade * fade * (3 - 2 * fade));
}

/** Frequency position 0..1 (low to high) to a hue in `color`; ink in `mono`. */
export function meterHueColor(palette: AudioMeterPalette, position: number): string {
  if (palette.theme !== 'color') return css(palette.ink);
  return `hsl(${Math.round(clamp01(position) * 270)} 80% 52%)`;
}

/**
 * Label size for a frame: `size` is the pixel size at the kit's medium surface
 * tier (144 px); smaller and larger frames scale it within 0.85..1.25 so a
 * compact meter stays legible and a large one does not shout.
 */
function fontPx(size: number, height = 144): number {
  const factor = Math.max(0.85, Math.min(1.25, (Number.isFinite(height) && height > 0 ? height : 144) / 144));
  return Math.round(size * factor);
}

function font(palette: AudioMeterPalette, size: number, height = 144): string {
  return `${fontPx(size, height)}px ${palette.fontFamily}`;
}

/** The inset every display keeps from its frame, in proportion to its height. */
function insetOf(height: number): number {
  return Math.max(4, Math.min(12, Math.round(height * 0.07)));
}

/** Marks on a VU scale, in VU, and the deflection each sits at. */
export const VU_SCALE_MARKS: readonly number[] = [-20, -10, -7, -5, -4, -3, -2, -1, 0, 1, 2, 3];

/** The marks that keep a label on a compact dial, where every label would collide. */
const VU_COMPACT_LABELS: ReadonlySet<number> = new Set([-20, -10, -7, -5, -3, 0, 3]);

function vuMarkDeflection(vu: number): number {
  return Math.pow(10, (vu - 3) / 20);
}

function formatHz(hz: number): string {
  return hz >= 1_000 ? `${(hz / 1_000).toFixed(hz >= 10_000 ? 0 : 1)}k` : `${Math.round(hz)}`;
}

/** The cosine of the dial's half-sweep: the scale runs 45° either side of upright. */
const VU_COS = Math.SQRT1_2;

/**
 * The dial a frame holds: its radius, its pivot and whether it keeps the
 * inner percentage scale. The dial — outer labels to the lowest inner label —
 * is as large as the frame's height and width allow and sits in the middle of
 * the frame both ways (DEC-155); the pivot lies below it, as on a VU face.
 */
export function vuDialLayout(width: number, height: number): {radius: number; pivotX: number; pivotY: number; inner: boolean; label: number} {
  const pad = insetOf(height);
  const label = fontPx(9, height);
  const small = fontPx(8, height);
  // Above the arc: the long tick (7), the gap to the label (8) and half a label.
  const outer = 15 + label / 2 + 1;
  const fit = (inner: boolean): {radius: number; below: number} => {
    // Below the arc's ends: the lowest inner label, or the outer labels' foot.
    const below = inner ? 25 * VU_COS + small / 2 + 1 : -15 * VU_COS + label / 2 + 1;
    const byHeight = (height - 2 * pad - outer - below) / (1 - VU_COS);
    const byWidth = (width / 2 - pad - label) / VU_COS - 15;
    return {radius: Math.max(12, Math.min(byHeight, byWidth)), below};
  };
  let {radius, below} = fit(true);
  const inner = radius >= 64;
  if (!inner) ({radius, below} = fit(false));
  const dialHeight = radius * (1 - VU_COS) + outer + below;
  const top = (height - dialHeight) / 2;
  return {radius, pivotX: width / 2, pivotY: top + outer + radius, inner, label};
}

/** Paint a needle VU dial with peak and clip lamps, centred in its frame. */
export function paintVuMeter(frame: AudioCanvasFrame, snapshot: AudioMeterVuSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const {radius, pivotX, pivotY, inner} = vuDialLayout(width, height);
  const angleOf = (deflection: number): number => (-0.25 + clamp01(deflection) * 0.5) * Math.PI;
  const pointAt = (deflection: number, distance: number): [number, number] => {
    const angle = angleOf(deflection);
    return [pivotX + distance * Math.sin(angle), pivotY - distance * Math.cos(angle)];
  };
  const arc = (from: number, to: number, distance: number): void => {
    context.beginPath();
    context.arc(pivotX, pivotY, distance, angleOf(from) - Math.PI / 2, angleOf(to) - Math.PI / 2);
    context.stroke();
  };
  const zero = vuMarkDeflection(0);

  // Main arc: quiet span in grid, over-zero span emphasised.
  context.lineWidth = 1;
  context.strokeStyle = css(palette.grid);
  arc(0, zero, radius);
  context.lineWidth = 2.5;
  context.strokeStyle = css(palette.theme === 'color' ? palette.danger : palette.ink);
  arc(zero, 1, radius);

  // Marks and labels. A compact dial keeps every tick but labels only the
  // marks that do not collide at its scale.
  context.font = font(palette, 9, height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const compact = radius < 150;
  for (const mark of VU_SCALE_MARKS) {
    const deflection = vuMarkDeflection(mark);
    const over = mark > 0;
    const [x0, y0] = pointAt(deflection, radius);
    const [x1, y1] = pointAt(deflection, radius + (mark % 10 === 0 || mark === -7 || mark === -3 ? 7 : 4));
    context.lineWidth = 1;
    context.strokeStyle = css(over && palette.theme === 'color' ? palette.danger : palette.ink);
    context.beginPath();
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
    context.stroke();
    if (compact && !VU_COMPACT_LABELS.has(mark)) continue;
    const [lx, ly] = pointAt(deflection, radius + 15);
    context.fillStyle = css(over && palette.theme === 'color' ? palette.danger : palette.muted);
    context.fillText(String(Math.abs(mark)), lx, ly);
  }

  // Percentage scale inside the arc, and the scale's name under it; a dial too
  // small for them keeps the VU scale alone.
  if (inner) {
    context.strokeStyle = css(palette.grid);
    context.lineWidth = 1;
    arc(0, zero, radius - 14);
    context.fillStyle = css(palette.muted);
    context.font = font(palette, 8, height);
    for (const percent of [0, 20, 40, 60, 80, 100]) {
      const deflection = (percent / 100) * zero;
      const [x0, y0] = pointAt(deflection, radius - 14);
      const [x1, y1] = pointAt(deflection, radius - 18);
      context.beginPath();
      context.moveTo(x0, y0);
      context.lineTo(x1, y1);
      context.stroke();
      const [lx, ly] = pointAt(deflection, radius - 25);
      context.fillText(String(percent), lx, ly);
    }
    context.font = font(palette, 10, height);
    context.fillText('VU', pivotX, pivotY - (radius - 25) * VU_COS);
  }

  // Held maximum.
  if (snapshot.hold > 0) {
    const [hx0, hy0] = pointAt(snapshot.hold, radius - 6);
    const [hx1, hy1] = pointAt(snapshot.hold, radius + 1);
    context.strokeStyle = css(palette.ink);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(hx0, hy0);
    context.lineTo(hx1, hy1);
    context.stroke();
  }

  // Needle, from the pivot below the dial to just past the arc.
  const [nx, ny] = pointAt(snapshot.deflection, radius + 3);
  context.strokeStyle = css(palette.theme === 'color' && snapshot.vu > 0 ? palette.danger : palette.ink);
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(pivotX, pivotY);
  context.lineTo(nx, ny);
  context.stroke();

  // Lamps: square, outlined when off and filled when lit, in the top-right corner.
  const pad = insetOf(height);
  const lamp = (x: number, lit: boolean, on: RGB, label: string): void => {
    const size = 8;
    const y = pad;
    context.lineWidth = 1;
    context.strokeStyle = css(palette.grid);
    context.fillStyle = css(on);
    if (lit) context.fillRect(x, y, size, size);
    else context.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
    context.fillStyle = css(palette.muted);
    context.font = font(palette, 8, height);
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.fillText(label, x + size / 2, y + size + 3);
  };
  lamp(width - pad - 24, snapshot.peakLit, palette.theme === 'color' ? palette.warning : palette.ink, 'PK');
  lamp(width - pad - 8, snapshot.clipLit, palette.theme === 'color' ? palette.danger : palette.ink, 'CL');
}

const LOUDNESS_MARKS = [0, -6, -12, -18, -24, -36, -50];
const LOUDNESS_MODES = {momentary: 'M · 400 ms', 'short-term': 'S · 3 s', 'rms-fast': 'RMS · 300 ms', 'rms-slow': 'RMS · 1 s'} as const;

/**
 * Paint a windowed loudness value beside its sample peak, on a 0 to -50 scale,
 * laid out for the frame (DEC-155): a wide frame reads the value large at the
 * left and draws the two bars across the rest, the scale under them; a tall one
 * stands the bars upright in the middle with the value above them.
 */
export function paintLoudnessMeter(
  frame: AudioCanvasFrame,
  snapshot: AudioMeterLoudnessSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const caption = `${LOUDNESS_MODES[snapshot.mode]}${snapshot.stereo ? '' : ' · mono'}`;
  const readout = Number.isFinite(snapshot.value) ? `${snapshot.value.toFixed(1)} ${snapshot.unit}` : `— ${snapshot.unit}`;
  let valueColor = css(palette.ink);
  if (palette.theme === 'color' && Number.isFinite(snapshot.value)) {
    const heat = clamp01(1 + snapshot.value / 50);
    valueColor = `hsl(${Math.round(120 * (1 - heat))} 75% 48%)`;
  }
  const small = fontPx(8, height);
  if (width >= height * 1.4 && width >= 180) {
    // Wide: the reading at the left, the bars across the rest.
    const readoutWidth = Math.max(96, Math.min(220, Math.round(width * 0.28)));
    // As large as the height allows while ten characters (`-24.2 LUFS`) fit the reading's column.
    const valueSize = Math.max(11, Math.min(34, Math.round(height * 0.22), Math.floor((readoutWidth - 8) / 6.2)));
    const readoutHeight = small + 6 + valueSize;
    const readoutTop = (height - readoutHeight) / 2;
    context.textAlign = 'left';
    context.textBaseline = 'top';
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.fillText(caption, pad, readoutTop);
    context.font = `${valueSize}px ${palette.fontFamily}`;
    context.fillStyle = css(palette.ink);
    context.fillText(readout, pad, readoutTop + small + 6);

    const captionWidth = Math.round(small * 3.2);
    const left = pad + readoutWidth + captionWidth;
    const right = width - pad - small;
    const span = Math.max(1, right - left);
    const barHeight = Math.max(6, Math.min(22, Math.round(height * 0.15)));
    const gap = Math.max(3, Math.round(barHeight * 0.35));
    const groupHeight = barHeight * 2 + gap + 4 + small;
    const top = (height - groupHeight) / 2;
    const xOf = (decibels: number): number => left + (1 - clamp01(-decibels / 50)) * span;
    const bar = (y: number, decibels: number, color: string, label: string): void => {
      context.strokeStyle = css(palette.grid);
      context.lineWidth = 1;
      context.strokeRect(Math.round(left) + 0.5, Math.round(y) + 0.5, Math.round(span) - 1, barHeight - 1);
      if (Number.isFinite(decibels)) {
        context.fillStyle = color;
        context.fillRect(left, y, Math.max(1, xOf(decibels) - left), barHeight);
      }
      context.font = font(palette, 8, height);
      context.fillStyle = css(palette.muted);
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      context.fillText(label, left - 6, y + barHeight / 2);
    };
    bar(top, snapshot.peakDbfs, css(palette.muted), 'PK');
    if (Number.isFinite(snapshot.peakHoldDbfs)) {
      context.fillStyle = css(palette.ink);
      context.fillRect(Math.round(xOf(snapshot.peakHoldDbfs)) - 1, top, 2, barHeight);
    }
    bar(top + barHeight + gap, snapshot.value, valueColor, snapshot.mode.startsWith('rms') ? 'RMS' : snapshot.mode === 'momentary' ? 'M' : 'S');
    // The scale under the bars: a tick at each mark, its depth below 0 dB under it.
    const scaleTop = top + barHeight * 2 + gap;
    context.strokeStyle = css(palette.grid);
    context.beginPath();
    for (const mark of LOUDNESS_MARKS) {
      const x = Math.round(xOf(mark)) + 0.5;
      context.moveTo(x, scaleTop);
      context.lineTo(x, scaleTop + 3);
    }
    context.stroke();
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.textBaseline = 'top';
    // A label too close to the one before it is left out; the two ends always keep theirs.
    let previous = -Infinity;
    const ends = new Set([-50, 0]);
    for (const mark of [...LOUDNESS_MARKS].reverse()) {
      const x = xOf(mark);
      const room = mark === 0 ? 0 : (xOf(0) - x);
      if (!ends.has(mark) && (x - previous < small * 2.6 || room < small * 2.6)) continue;
      context.textAlign = mark === -50 ? 'left' : mark === 0 ? 'right' : 'center';
      context.fillText(String(Math.abs(mark)), x, scaleTop + 4);
      previous = x;
    }
    return;
  }

  // Tall: the reading above, the bars upright in the middle, the scale at their left.
  const valueSize = Math.max(12, Math.min(28, Math.round(width * 0.12)));
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.fillText(caption, width / 2, pad);
  context.font = `${valueSize}px ${palette.fontFamily}`;
  context.fillStyle = css(palette.ink);
  context.fillText(readout, width / 2, pad + small + 4);
  const top = pad + small + 4 + valueSize + 8;
  const bottom = height - pad;
  const span = Math.max(1, bottom - top);
  const labelWidth = Math.round(small * 2.4);
  const barWidth = Math.max(6, Math.min(26, Math.round(width * 0.14)));
  const gap = 4;
  const groupWidth = labelWidth + 6 + barWidth * 2 + gap;
  const left = (width - groupWidth) / 2 + labelWidth + 6;
  const yOf = (decibels: number): number => top + clamp01(-decibels / 50) * span;
  context.font = font(palette, 8, height);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (const mark of LOUDNESS_MARKS) {
    const y = Math.round(yOf(mark)) + 0.5;
    context.strokeStyle = css(palette.grid);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(left - 4, y);
    context.lineTo(left + barWidth * 2 + gap, y);
    context.stroke();
    context.fillStyle = css(palette.muted);
    context.fillText(String(Math.abs(mark)), left - 6, y);
  }
  const bar = (x: number, decibels: number, color: string): void => {
    if (!Number.isFinite(decibels)) return;
    const y = yOf(decibels);
    context.fillStyle = color;
    context.fillRect(x, y, barWidth, Math.max(1, bottom - y));
  };
  bar(left, snapshot.peakDbfs, css(palette.muted));
  if (Number.isFinite(snapshot.peakHoldDbfs)) {
    context.fillStyle = css(palette.ink);
    context.fillRect(left, Math.round(yOf(snapshot.peakHoldDbfs)), barWidth, 2);
  }
  bar(left + barWidth + gap, snapshot.value, valueColor);
}

/** Paint a scrolling min/max waveform history, newest column at the right. */
export function paintWaveformHistory(
  frame: AudioCanvasFrame,
  snapshot: AudioMeterWaveformSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const middle = height / 2;
  context.strokeStyle = css(palette.grid);
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(0, Math.round(middle) + 0.5);
  context.lineTo(width, Math.round(middle) + 0.5);
  context.stroke();
  const {history} = snapshot;
  if (history.length === 0) return;
  const columnWidth = width / history.capacity;
  const originX = width - history.length * columnWidth;
  const amplitude = height / 2 - 1;
  const gain = Number.isFinite(snapshot.gain) && snapshot.gain > 0 ? snapshot.gain : 1;
  let currentColor = '';
  history.forEach((column, index) => {
    const min = clamp11((column.values[0] ?? 0) * gain);
    const max = clamp11((column.values[1] ?? 0) * gain);
    const color = meterHueColor(palette, column.values[2] ?? 0);
    if (color !== currentColor) {
      context.fillStyle = color;
      currentColor = color;
    }
    const top = middle - max * amplitude;
    const bottom = middle - min * amplitude;
    context.fillRect(originX + index * columnWidth, top, Math.max(1, columnWidth), Math.max(1, bottom - top));
  });
}

/** Paint a trigger-aligned time-domain trace. */
export function paintOscilloscopeTrace(
  frame: AudioCanvasFrame,
  snapshot: AudioMeterOscilloscopeSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const middle = height / 2;
  context.strokeStyle = css(palette.grid);
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(0, Math.round(middle) + 0.5);
  context.lineTo(width, Math.round(middle) + 0.5);
  for (let division = 1; division < 4; division += 1) {
    const x = Math.round((width * division) / 4) + 0.5;
    context.moveTo(x, 0);
    context.lineTo(x, height);
  }
  context.stroke();
  const {samples} = snapshot;
  if (samples.length === 0) return;
  const amplitude = height / 2 - 1;
  context.strokeStyle = css(palette.ink);
  context.lineWidth = 1.5;
  context.beginPath();
  const step = Math.max(1, samples.length / Math.max(1, width * 2));
  for (let index = 0; index < samples.length; index += step) {
    const sampleIndex = Math.min(samples.length - 1, Math.floor(index));
    const x = (sampleIndex / Math.max(1, samples.length - 1)) * width;
    const y = middle - clamp11(samples[sampleIndex] ?? 0) * amplitude;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.stroke();
  if (snapshot.triggered) {
    context.fillStyle = css(palette.ink);
    context.fillRect(0, Math.round(middle) - 2, 4, 4);
  }
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textAlign = 'right';
  context.textBaseline = 'bottom';
  context.fillText(`${snapshot.timebaseMs.toFixed(1)} ms`, width - 3, height - 2);
}

function clamp11(value: number): number {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

const FREQUENCY_GRID = [50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000];

function paintFrequencyAxis(
  frame: AudioCanvasFrame,
  palette: AudioMeterPalette,
  scale: AudioMeterSpectrumSnapshot['scale'],
  minHz: number,
  maxHz: number,
  labels: boolean,
): void {
  const {context, width, height} = frame;
  context.strokeStyle = css(palette.grid);
  context.lineWidth = 1;
  context.beginPath();
  for (const hz of FREQUENCY_GRID) {
    if (hz <= minHz || hz >= maxHz) continue;
    const x = Math.round(fractionOf(hz, scale, minHz, maxHz) * width) + 0.5;
    context.moveTo(x, 0);
    context.lineTo(x, height);
  }
  context.stroke();
  if (!labels) return;
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textAlign = 'left';
  context.textBaseline = 'bottom';
  for (const hz of [100, 1_000, 10_000]) {
    if (hz <= minHz || hz >= maxHz) continue;
    const x = fractionOf(hz, scale, minHz, maxHz) * width;
    context.fillText(formatHz(hz), x + 2, height - 2);
  }
}

/** Paint the current spectrum as a filled curve or as bars, with the loudest peak named. */
export function paintSpectrumFrame(
  frame: AudioCanvasFrame,
  snapshot: AudioMeterSpectrumSnapshot,
  palette: AudioMeterPalette,
  scratch?: {columns?: Float32Array},
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const {scale, minHz, maxHz} = snapshot;
  // The frequency labels keep a strip of their own under the plot, so the fill never covers them (DEC-155).
  const labels = height >= 40;
  const axis = labels ? fontPx(8, height) + 4 : 0;
  const plotBottom = height - axis;
  paintFrequencyAxis({context, width, height: plotBottom}, palette, scale, minHz, maxHz, false);
  if (labels) {
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.textAlign = 'left';
    context.textBaseline = 'bottom';
    for (const hz of [100, 1_000, 10_000]) {
      if (hz <= minHz || hz >= maxHz) continue;
      context.fillText(formatHz(hz), fractionOf(hz, scale, minHz, maxHz) * width + 2, height - 1);
    }
    context.strokeStyle = css(palette.grid);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(0, Math.round(plotBottom) + 0.5);
    context.lineTo(width, Math.round(plotBottom) + 0.5);
    context.stroke();
  }
  const top = 14;
  const plotHeight = Math.max(1, plotBottom - top);
  if (snapshot.bars > 0) {
    const columns = projectSpectrum(snapshot.bins, snapshot.sampleRate, snapshot.bars, scale, minHz, maxHz);
    const barWidth = width / snapshot.bars;
    for (let bar = 0; bar < snapshot.bars; bar += 1) {
      const value = columns[bar] ?? 0;
      if (value <= 0) continue;
      context.fillStyle = meterHueColor(palette, (bar + 0.5) / snapshot.bars);
      const barHeight = value * plotHeight;
      context.fillRect(bar * barWidth + 0.5, plotBottom - barHeight, Math.max(1, barWidth - 1), barHeight);
    }
  } else {
    const columnCount = Math.max(1, Math.round(width));
    const columns = projectSpectrum(
      snapshot.bins, snapshot.sampleRate, columnCount, scale, minHz, maxHz,
      scratch?.columns && scratch.columns.length === columnCount ? scratch.columns : undefined,
    );
    if (scratch) scratch.columns = columns;
    if (palette.theme === 'color') {
      for (let column = 0; column < columnCount; column += 1) {
        const value = columns[column] ?? 0;
        if (value <= 0) continue;
        context.fillStyle = meterHueColor(palette, (column + 0.5) / columnCount);
        const barHeight = value * plotHeight;
        context.fillRect((column * width) / columnCount, plotBottom - barHeight, width / columnCount + 0.5, barHeight);
      }
    } else {
      context.fillStyle = css(palette.ink, 0.85);
      context.beginPath();
      context.moveTo(0, plotBottom);
      for (let column = 0; column < columnCount; column += 1) {
        context.lineTo(((column + 0.5) * width) / columnCount, plotBottom - (columns[column] ?? 0) * plotHeight);
      }
      context.lineTo(width, plotBottom);
      context.closePath();
      context.fill();
    }
    context.strokeStyle = css(palette.ink);
    context.lineWidth = 1;
    context.beginPath();
    for (let column = 0; column < columnCount; column += 1) {
      const x = ((column + 0.5) * width) / columnCount;
      const y = plotBottom - (columns[column] ?? 0) * plotHeight;
      if (column === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }
  const {peak} = snapshot;
  if (peak && peak.value > 0.02) {
    const x = Math.round(fractionOf(peak.hz, scale, minHz, maxHz) * width) + 0.5;
    context.strokeStyle = css(palette.theme === 'color' ? palette.danger : palette.ink);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, plotBottom);
    context.stroke();
    context.font = font(palette, 9, height);
    context.fillStyle = css(palette.muted);
    context.textAlign = 'left';
    context.textBaseline = 'top';
    const cents = `${peak.cents >= 0 ? '+' : ''}${peak.cents}`;
    context.fillText(`${peak.decibels.toFixed(1)} dB · ${peak.hz.toFixed(1)} Hz · ${peak.note} ${cents}¢`, 3, 2);
  }
}

/** A painter that retains the spectrogram's offscreen image between frames. */
export interface AudioMeterPainter {
  paint(frame: AudioCanvasFrame, snapshot: AudioMeterDisplaySnapshot, palette: AudioMeterPalette): void;
}

interface SpectrogramImageCache {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  image: ImageData;
  width: number;
  height: number;
}

/**
 * Paint a scrolling spectrogram history, newest column at the right and the
 * lowest frequency at the bottom. With a cache the cells are written as one
 * image and scaled up without smoothing, so a 60 Hz repaint stays one draw
 * call; without one, each cell is a rectangle.
 */
export function paintSpectrogramHistory(
  frame: AudioCanvasFrame,
  snapshot: AudioMeterSpectrogramSnapshot,
  palette: AudioMeterPalette,
  cache?: {image?: SpectrogramImageCache},
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const {history} = snapshot;
  const columns = history.capacity;
  const rows = history.rows;
  const imageCache = cache ? ensureSpectrogramImage(cache, context, columns, rows) : undefined;
  if (imageCache) {
    const {data} = imageCache.image;
    const background = palette.background;
    for (let index = 0; index < data.length; index += 4) {
      data[index] = background[0];
      data[index + 1] = background[1];
      data[index + 2] = background[2];
      data[index + 3] = 255;
    }
    const offset = columns - history.length;
    history.forEach((column, index) => {
      const x = offset + index;
      for (let row = 0; row < rows; row += 1) {
        const value = column.values[row] ?? 0;
        if (value <= 0.002) continue;
        const [red, green, blue] = meterRampColor(palette, value);
        const pixel = ((rows - 1 - row) * columns + x) * 4;
        data[pixel] = red;
        data[pixel + 1] = green;
        data[pixel + 2] = blue;
      }
    });
    imageCache.context.putImageData(imageCache.image, 0, 0);
    context.imageSmoothingEnabled = false;
    context.drawImage(imageCache.canvas, 0, 0, columns, rows, 0, 0, width, height);
  } else {
    const columnWidth = width / columns;
    const rowHeight = height / rows;
    const originX = width - history.length * columnWidth;
    history.forEach((column, index) => {
      const x = originX + index * columnWidth;
      for (let row = 0; row < rows; row += 1) {
        const value = column.values[row] ?? 0;
        if (value <= 0.002) continue;
        context.fillStyle = css(meterRampColor(palette, value));
        context.fillRect(x, height - (row + 1) * rowHeight, Math.max(1, columnWidth), rowHeight + 0.5);
      }
    });
  }
  // The labels are outlined in the surface colour so they read over any cell.
  context.font = font(palette, 8, height);
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.lineWidth = 3;
  context.lineJoin = 'round';
  context.strokeStyle = css(palette.background, 0.85);
  context.fillStyle = css(palette.ink);
  const inset = insetOf(height);
  for (const hz of [100, 1_000, 10_000]) {
    if (hz <= snapshot.minHz || hz >= snapshot.maxHz) continue;
    const y = Math.max(inset, Math.min(height - inset, height - fractionOf(hz, snapshot.scale, snapshot.minHz, snapshot.maxHz) * height));
    context.strokeText(formatHz(hz), inset, y);
    context.fillText(formatHz(hz), inset, y);
  }
  context.lineWidth = 1;
}

function ensureSpectrogramImage(
  cache: {image?: SpectrogramImageCache},
  target: CanvasRenderingContext2D,
  columns: number,
  rows: number,
): SpectrogramImageCache | undefined {
  const existing = cache.image;
  if (existing && existing.width === columns && existing.height === rows) return existing;
  const document = target.canvas?.ownerDocument;
  if (!document || typeof target.drawImage !== 'function') return undefined;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = columns;
    canvas.height = rows;
    const context = canvas.getContext('2d');
    if (!context || typeof context.createImageData !== 'function' || typeof context.putImageData !== 'function') {
      return undefined;
    }
    const image = context.createImageData(columns, rows);
    cache.image = {canvas, context, image, width: columns, height: rows};
    return cache.image;
  } catch {
    return undefined;
  }
}

/** A label too close to the one before it is left out; the two ends always keep theirs. */
function scaleLabels(
  context: CanvasRenderingContext2D,
  marks: readonly number[],
  positionOf: (mark: number) => number,
  text: (mark: number) => string,
  y: number,
  spacing: number,
): void {
  const ordered = [...marks].sort((a, b) => positionOf(a) - positionOf(b));
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  let previous = -Infinity;
  for (const mark of ordered) {
    const x = positionOf(mark);
    const end = mark === first || mark === last;
    if (!end && (x - previous < spacing || positionOf(last!) - x < spacing)) continue;
    context.textAlign = mark === first ? 'left' : mark === last ? 'right' : 'center';
    context.fillText(text(mark), x, y);
    previous = x;
  }
}

/** A square lamp: outlined when off, filled when lit. */
function paintLamp(context: CanvasRenderingContext2D, palette: AudioMeterPalette, x: number, y: number, size: number, lit: boolean, on: RGB): void {
  context.lineWidth = 1;
  if (lit) {
    context.fillStyle = css(on);
    context.fillRect(x, y, size, size);
  } else {
    context.strokeStyle = css(palette.grid);
    context.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
  }
}

const PEAK_MARKS = [0, -3, -6, -12, -18, -24, -36, -48, -60];

/** A sample-peak level in the colour of its zone in `color` (green, then amber from -18, red from -6); ink in `mono`. */
function peakZoneColor(palette: AudioMeterPalette, decibels: number): string {
  if (palette.theme !== 'color') return css(palette.ink);
  if (decibels >= -6) return css(palette.danger);
  if (decibels >= -18) return css(palette.warning);
  return 'hsl(140 60% 40%)';
}

function formatDb(decibels: number): string {
  return Number.isFinite(decibels) ? decibels.toFixed(1) : '—';
}

/**
 * Paint per-channel sample peaks on a 0 to -60 dBFS scale (DEC-156): each a
 * bar with its held peak, the held value and a clip lamp. A wide frame runs the
 * bars across it, captioned `L` and `R` (or `M`), with the scale under them; a
 * tall one stands them upright in the middle with the scale at their left.
 */
export function paintPeakMeter(frame: AudioCanvasFrame, snapshot: AudioMeterPeakSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const channels = snapshot.channels.length > 0 ? snapshot.channels : [{label: 'M' as const, peakDbfs: -Infinity, holdDbfs: -Infinity, clip: false}];
  const count = channels.length;
  const lamp = 8;
  const dangerOn = palette.theme === 'color' ? palette.danger : palette.ink;
  if (width >= height * 1.4 && width >= 160) {
    const captionWidth = Math.round(small * 1.8);
    const readoutWidth = Math.round(fontPx(9, height) * 3.4);
    const left = pad + captionWidth;
    const right = width - pad - readoutWidth - lamp - 10;
    const span = Math.max(1, right - left);
    const barHeight = Math.max(6, Math.min(24, Math.round((height - 2 * pad - small - 6) / (count * 1.35))));
    const gap = Math.max(3, Math.round(barHeight * 0.3));
    const groupHeight = count * barHeight + (count - 1) * gap + 4 + small;
    const top = (height - groupHeight) / 2;
    const xOf = (decibels: number): number => left + (1 - clamp01(-decibels / 60)) * span;
    channels.forEach((channel, index) => {
      const y = top + index * (barHeight + gap);
      context.strokeStyle = css(palette.grid);
      context.lineWidth = 1;
      context.strokeRect(Math.round(left) + 0.5, Math.round(y) + 0.5, Math.round(span) - 1, barHeight - 1);
      if (Number.isFinite(channel.peakDbfs)) {
        context.fillStyle = peakZoneColor(palette, channel.peakDbfs);
        context.fillRect(left, y, Math.max(1, xOf(channel.peakDbfs) - left), barHeight);
      }
      if (Number.isFinite(channel.holdDbfs)) {
        context.fillStyle = css(palette.ink);
        context.fillRect(Math.round(xOf(channel.holdDbfs)) - 1, y, 2, barHeight);
      }
      context.font = font(palette, 8, height);
      context.fillStyle = css(palette.muted);
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      context.fillText(channel.label, left - 5, y + barHeight / 2);
      paintLamp(context, palette, right + 5, y + (barHeight - lamp) / 2, lamp, channel.clip, dangerOn);
      context.font = font(palette, 9, height);
      context.fillStyle = css(channel.clip && palette.theme === 'color' ? palette.danger : palette.ink);
      context.textAlign = 'right';
      context.fillText(formatDb(channel.holdDbfs), width - pad, y + barHeight / 2);
    });
    const scaleTop = top + count * barHeight + (count - 1) * gap;
    context.strokeStyle = css(palette.grid);
    context.beginPath();
    for (const mark of PEAK_MARKS) {
      const x = Math.round(xOf(mark)) + 0.5;
      context.moveTo(x, scaleTop);
      context.lineTo(x, scaleTop + 3);
    }
    context.stroke();
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.textBaseline = 'top';
    scaleLabels(context, PEAK_MARKS, xOf, (mark) => String(Math.abs(mark)), scaleTop + 4, small * 2.6);
    return;
  }

  // Tall: lamps and held values on top, the bars upright in the middle, captions under them.
  const readout = fontPx(9, height);
  const top = pad + lamp + 4 + readout + 6;
  const bottom = height - pad - small - 4;
  const span = Math.max(1, bottom - top);
  const labelWidth = Math.round(small * 2.4);
  const barWidth = Math.max(6, Math.min(28, Math.round(width * 0.13)));
  const gap = Math.max(4, Math.round(barWidth * 0.4));
  const columnWidth = Math.max(barWidth, readout * 2.8);
  const groupWidth = labelWidth + 6 + count * columnWidth + (count - 1) * gap;
  const groupLeft = (width - groupWidth) / 2 + labelWidth + 6;
  const yOf = (decibels: number): number => top + clamp01(-decibels / 60) * span;
  context.font = font(palette, 8, height);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  let previous = -Infinity;
  for (const mark of PEAK_MARKS) {
    const y = yOf(mark);
    context.strokeStyle = css(palette.grid);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(groupLeft - 4, Math.round(y) + 0.5);
    context.lineTo(groupLeft, Math.round(y) + 0.5);
    context.stroke();
    if (y - previous < small * 1.4 && mark !== -60) continue;
    context.fillStyle = css(palette.muted);
    context.fillText(String(Math.abs(mark)), groupLeft - 6, y);
    previous = y;
  }
  channels.forEach((channel, index) => {
    const center = groupLeft + index * (columnWidth + gap) + columnWidth / 2;
    const x = center - barWidth / 2;
    context.strokeStyle = css(palette.grid);
    context.lineWidth = 1;
    context.strokeRect(Math.round(x) + 0.5, Math.round(top) + 0.5, barWidth - 1, Math.round(span) - 1);
    if (Number.isFinite(channel.peakDbfs)) {
      const y = yOf(channel.peakDbfs);
      context.fillStyle = peakZoneColor(palette, channel.peakDbfs);
      context.fillRect(x, y, barWidth, Math.max(1, bottom - y));
    }
    if (Number.isFinite(channel.holdDbfs)) {
      context.fillStyle = css(palette.ink);
      context.fillRect(x, Math.round(yOf(channel.holdDbfs)) - 1, barWidth, 2);
    }
    paintLamp(context, palette, center - lamp / 2, pad, lamp, channel.clip, dangerOn);
    context.font = font(palette, 9, height);
    context.fillStyle = css(palette.ink);
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.fillText(formatDb(channel.holdDbfs), center, pad + lamp + 4);
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.fillText(channel.label, center, bottom + 4);
  });
}

const HISTORY_MARKS = [0, -10, -20, -30, -40, -50];

/**
 * Paint loudness over time (DEC-156): the short-term curve in ink over the
 * momentary one, newest at the right on a 0 to -50 LUFS scale, the integrated
 * loudness as a muted line across, and the readings — integrated large, then the
 * range, momentary and short-term — at the left of a wide frame or above the
 * plot in a tall one.
 */
export function paintLoudnessHistory(frame: AudioCanvasFrame, snapshot: AudioMeterHistorySnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const wide = width >= height * 1.4 && width >= 200;
  const integrated = Number.isFinite(snapshot.integrated) ? `${snapshot.integrated.toFixed(1)} LUFS` : '— LUFS';
  const lines = [
    `LRA ${snapshot.range.toFixed(1)} LU`,
    `M ${formatDb(snapshot.momentary)}`,
    `S ${formatDb(snapshot.shortTerm)}`,
  ];
  let plot: {left: number; top: number; right: number; bottom: number};
  if (wide) {
    const column = Math.max(96, Math.min(200, Math.round(width * 0.26)));
    const valueSize = Math.max(11, Math.min(30, Math.round(height * 0.2), Math.floor((column - 8) / 6.2)));
    const blockHeight = small + 4 + valueSize + 6 + lines.length * (small + 3);
    let y = (height - blockHeight) / 2;
    context.textAlign = 'left';
    context.textBaseline = 'top';
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.fillText('INTEGRATED', pad, y);
    y += small + 4;
    context.font = `${valueSize}px ${palette.fontFamily}`;
    context.fillStyle = css(palette.ink);
    context.fillText(integrated, pad, y);
    y += valueSize + 6;
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    for (const line of lines) {
      context.fillText(line, pad, y);
      y += small + 3;
    }
    plot = {left: pad + column + small * 2.4, top: pad, right: width - pad, bottom: height - pad};
  } else {
    const valueSize = Math.max(11, Math.min(26, Math.round(width * 0.1)));
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.font = `${valueSize}px ${palette.fontFamily}`;
    context.fillStyle = css(palette.ink);
    context.fillText(integrated, width / 2, pad);
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.fillText(lines.join(' · '), width / 2, pad + valueSize + 4);
    plot = {left: pad + small * 2.4, top: pad + valueSize + small + 12, right: width - pad, bottom: height - pad};
  }
  const plotWidth = Math.max(1, plot.right - plot.left);
  const plotHeight = Math.max(1, plot.bottom - plot.top);
  const yOf = (lufs: number): number => plot.top + clamp01(-lufs / 50) * plotHeight;
  // The scale: a hairline at each mark, its depth at the plot's left.
  context.font = font(palette, 8, height);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  let previous = -Infinity;
  for (const mark of HISTORY_MARKS) {
    const y = Math.round(yOf(mark)) + 0.5;
    context.strokeStyle = css(palette.grid);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(plot.left, y);
    context.lineTo(plot.right, y);
    context.stroke();
    if (y - previous < small * 1.3 && mark !== -50) continue;
    context.fillStyle = css(palette.muted);
    context.fillText(String(Math.abs(mark)), plot.left - 4, y);
    previous = y;
  }
  const {history} = snapshot;
  const columnWidth = plotWidth / Math.max(1, history.capacity);
  const originX = plot.right - history.length * columnWidth;
  const curve = (row: number, color: string, lineWidth: number): void => {
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.beginPath();
    let drawing = false;
    history.forEach((column, index) => {
      const value = column.values[row] ?? Number.NEGATIVE_INFINITY;
      if (!Number.isFinite(value) || value < -60) { drawing = false; return; }
      const x = originX + (index + 0.5) * columnWidth;
      const y = yOf(Math.min(0, value));
      if (drawing) context.lineTo(x, y);
      else context.moveTo(x, y);
      drawing = true;
    });
    context.stroke();
  };
  curve(0, css(palette.muted), 1);
  curve(1, css(palette.ink), 1.5);
  if (Number.isFinite(snapshot.integrated)) {
    // Muted in mono, so it reads apart from the short-term curve in ink.
    const y = Math.round(yOf(snapshot.integrated)) + 0.5;
    context.strokeStyle = css(palette.theme === 'color' ? palette.warning : palette.muted);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(plot.left, y);
    context.lineTo(plot.right, y);
    context.stroke();
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.theme === 'color' ? palette.warning : palette.muted);
    context.textAlign = 'right';
    context.textBaseline = 'bottom';
    context.fillText('I', plot.right - 2, y - 1);
  }
}

/**
 * Paint a tuner (DEC-156): the note in the middle, large, its frequency under
 * the scale, and a needle on a -50 to +50 cents scale whose middle ±5 cents is
 * the in-tune zone. A held reading draws its needle muted; with nothing heard
 * the note is a dash and there is no needle.
 */
export function paintTuner(frame: AudioCanvasFrame, snapshot: AudioMeterTunerSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const noteSize = Math.max(14, Math.min(64, Math.round(Math.min(height * 0.34, width * 0.2))));
  const tick = Math.max(6, Math.round(height * 0.08));
  const stack = noteSize + 8 + tick + 3 + small + 4 + small;
  const top = Math.max(pad, (height - stack) / 2);
  const scaleWidth = Math.max(60, Math.min(width - 2 * pad, Math.max(180, width * 0.62)));
  const left = (width - scaleWidth) / 2;
  const xOf = (cents: number): number => left + ((Math.max(-50, Math.min(50, cents)) + 50) / 100) * scaleWidth;
  const heard = snapshot.hz !== undefined && snapshot.note !== '';
  const inTune = heard && Math.abs(snapshot.cents) <= 5;

  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.font = `${noteSize}px ${palette.fontFamily}`;
  context.fillStyle = css(heard ? palette.ink : palette.muted);
  context.fillText(heard ? snapshot.note : '—', width / 2, top);

  // The scale: the in-tune zone, a tick every 10 cents (long at 0 and the ends), the needle.
  const scaleTop = top + noteSize + 8;
  context.fillStyle = css(palette.grid);
  context.fillRect(xOf(-5), scaleTop, xOf(5) - xOf(-5), tick);
  context.strokeStyle = css(palette.muted);
  context.lineWidth = 1;
  context.beginPath();
  for (let cents = -50; cents <= 50; cents += 10) {
    const x = Math.round(xOf(cents)) + 0.5;
    const long = cents === 0 || Math.abs(cents) === 50;
    context.moveTo(x, scaleTop + (long ? 0 : tick * 0.4));
    context.lineTo(x, scaleTop + tick);
  }
  context.moveTo(left, Math.round(scaleTop + tick) + 0.5);
  context.lineTo(left + scaleWidth, Math.round(scaleTop + tick) + 0.5);
  context.stroke();
  if (heard) {
    const off = Math.abs(snapshot.cents);
    const color = !snapshot.live ? palette.muted
      : palette.theme !== 'color' ? palette.ink
      : off <= 5 ? [40, 150, 80] as RGB : off <= 15 ? palette.warning : palette.danger;
    context.fillStyle = css(color);
    context.fillRect(Math.round(xOf(snapshot.cents)) - 1, scaleTop - 3, 3, tick + 6);
  }
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textBaseline = 'top';
  scaleLabels(context, [-50, -25, 0, 25, 50], xOf, (cents) => (cents > 0 ? `+${cents}` : String(cents)), scaleTop + tick + 3, small * 3);
  if (heard) {
    context.textAlign = 'center';
    context.fillStyle = css(inTune ? palette.ink : palette.muted);
    const cents = Math.round(snapshot.cents);
    context.fillText(`${snapshot.hz!.toFixed(1)} Hz · ${cents > 0 ? '+' : ''}${cents}¢`, width / 2, scaleTop + tick + 3 + small + 4);
  }
}

/** Points of the goniometer: one square per sample, rotated so mono rises along the vertical axis. */
function paintGoniometer(
  context: CanvasRenderingContext2D,
  snapshot: AudioMeterStereometerSnapshot,
  palette: AudioMeterPalette,
  centerX: number,
  centerY: number,
  half: number,
  height: number,
): void {
  context.strokeStyle = css(palette.grid);
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(centerX, centerY - half);
  context.lineTo(centerX + half, centerY);
  context.lineTo(centerX, centerY + half);
  context.lineTo(centerX - half, centerY);
  context.closePath();
  context.moveTo(centerX, centerY - half);
  context.lineTo(centerX, centerY + half);
  context.moveTo(centerX - half, centerY);
  context.lineTo(centerX + half, centerY);
  context.stroke();
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText('L', centerX - half * 0.5 - 8, centerY - half * 0.5 - 8);
  context.fillText('R', centerX + half * 0.5 + 8, centerY - half * 0.5 - 8);
  const {left, right, gain} = snapshot;
  const count = Math.min(left.length, right.length);
  if (count > 0 && !snapshot.silent) {
    const stride = Math.max(1, Math.floor(count / 1_024));
    context.fillStyle = meterHueColor(palette, snapshot.hue);
    context.globalAlpha = 0.55;
    for (let index = 0; index < count; index += stride) {
      const l = (left[index] ?? 0) * gain;
      const r = (right[index] ?? 0) * gain;
      const x = clamp11((l - r) * Math.SQRT1_2);
      const y = clamp11((l + r) * Math.SQRT1_2);
      context.fillRect(centerX + x * half - 1, centerY - y * half - 1, 2, 2);
    }
    context.globalAlpha = 1;
  }
}

/**
 * A horizontal readout of a signed value: its caption and value above a track
 * from `-1` to `+1` (or `0` to `1` when `from` is 0) filled from its origin.
 */
function paintFieldBar(
  context: CanvasRenderingContext2D,
  palette: AudioMeterPalette,
  layout: {left: number; top: number; width: number; bar: number; small: number; height: number},
  caption: string,
  valueText: string,
  value: number,
  from: number,
  color: string,
): void {
  const {left, top, width, bar, small, height} = layout;
  context.font = font(palette, 8, height);
  context.textBaseline = 'top';
  context.textAlign = 'left';
  context.fillStyle = css(palette.muted);
  context.fillText(caption, left, top);
  context.textAlign = 'right';
  context.fillStyle = css(palette.ink);
  context.fillText(valueText, left + width, top);
  const y = top + small + 3;
  context.strokeStyle = css(palette.grid);
  context.lineWidth = 1;
  context.strokeRect(Math.round(left) + 0.5, Math.round(y) + 0.5, Math.round(width) - 1, bar - 1);
  const xOf = (v: number): number => left + ((clamp(v, from, 1) - from) / (1 - from)) * width;
  const origin = xOf(0);
  const end = xOf(value);
  context.fillStyle = color;
  context.fillRect(Math.min(origin, end), y, Math.max(1, Math.abs(end - origin)), bar);
  if (from < 0) {
    context.fillStyle = css(palette.muted);
    context.fillRect(Math.round(xOf(0)), y - 2, 1, bar + 4);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

function balanceText(balance: number): string {
  const percent = Math.round(Math.abs(balance) * 100);
  return percent < 2 ? 'C' : `${balance < 0 ? 'L' : 'R'} ${percent}%`;
}

/**
 * Paint a goniometer with the stereo field beside it (DEC-155, DEC-156). A
 * frame at least 1.9 times as wide as it is tall puts the diamond at the left
 * and fills the rest with correlation, balance and width bars and, room
 * permitting, the correlation's history; a frame near square keeps the
 * diamond and an upright correlation bar centred together; a tall one puts the
 * correlation and balance bars under the diamond.
 */
export function paintStereometer(
  frame: AudioCanvasFrame,
  snapshot: AudioMeterStereometerSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height) + 2;
  const small = fontPx(8, height);
  const correlation = clamp11(snapshot.correlation);
  const correlationColor = css(palette.theme === 'color' && correlation < 0 ? palette.danger : palette.ink);
  const correlationText = `${correlation >= 0 ? '+' : ''}${correlation.toFixed(2)}`;
  const balance = clamp11(snapshot.balance ?? 0);
  const fieldWidth = clamp01(snapshot.width ?? 0);
  const aspect = width / height;

  if (aspect >= 1.9 && width >= 240) {
    // Wide: the diamond at the left, the field across the rest.
    const side = Math.max(8, height - pad * 2);
    paintGoniometer(context, snapshot, palette, pad + side / 2, height / 2, side / 2, height);
    const left = pad + side + Math.max(16, small * 2);
    const panelWidth = Math.max(40, width - pad - left);
    const bar = Math.max(4, Math.min(10, Math.round(height * 0.06)));
    const row = small + 3 + bar;
    const rowGap = Math.max(4, Math.round(height * 0.05));
    const short = panelWidth < 200;
    const rows: [string, string, number, number, string][] = [
      [short ? 'CORR' : 'CORRELATION', correlationText, correlation, -1, correlationColor],
      [short ? 'BAL' : 'BALANCE', balanceText(balance), balance, -1, css(palette.ink)],
      ['WIDTH', `${Math.round(fieldWidth * 100)}%`, fieldWidth, 0, css(palette.ink)],
    ];
    const rowsHeight = rows.length * row + (rows.length - 1) * rowGap;
    const plotRoom = height - 2 * pad - rowsHeight - rowGap * 2;
    const history = snapshot.history;
    const withHistory = history !== undefined && plotRoom >= 24;
    let y = withHistory ? pad : (height - rowsHeight) / 2;
    for (const [caption, text, value, from, color] of rows) {
      paintFieldBar(context, palette, {left, top: y, width: panelWidth, bar, small, height}, caption, text, value, from, color);
      y += row + rowGap;
    }
    if (withHistory) {
      // The correlation over the last seconds: +1 at the top, -1 at the bottom, newest at the right.
      const plotTop = y + rowGap;
      const plotBottom = height - pad;
      const middle = (plotTop + plotBottom) / 2;
      const halfHeight = (plotBottom - plotTop) / 2;
      context.strokeStyle = css(palette.grid);
      context.lineWidth = 1;
      context.strokeRect(Math.round(left) + 0.5, Math.round(plotTop) + 0.5, Math.round(panelWidth) - 1, Math.round(plotBottom - plotTop) - 1);
      context.beginPath();
      context.moveTo(left, Math.round(middle) + 0.5);
      context.lineTo(left + panelWidth, Math.round(middle) + 0.5);
      context.stroke();
      const columnWidth = panelWidth / Math.max(1, history.capacity);
      const originX = left + panelWidth - history.length * columnWidth;
      context.strokeStyle = correlationColor;
      context.lineWidth = 1.5;
      context.beginPath();
      history.forEach((column, index) => {
        const x = originX + (index + 0.5) * columnWidth;
        const yValue = middle - clamp11(column.values[0] ?? 0) * (halfHeight - 1);
        if (index === 0) context.moveTo(x, yValue);
        else context.lineTo(x, yValue);
      });
      context.stroke();
      context.font = font(palette, 8, height);
      context.fillStyle = css(palette.muted);
      context.textAlign = 'left';
      context.textBaseline = 'top';
      context.fillText('+1', left + 3, plotTop + 2);
      context.textBaseline = 'bottom';
      context.fillText('-1', left + 3, plotBottom - 2);
    }
    return;
  }

  if (aspect < 1.2) {
    // Tall: the diamond on top, the correlation and balance bars under it.
    const bar = Math.max(4, Math.min(10, Math.round(width * 0.04)));
    const row = small + 3 + bar;
    const rowGap = 6;
    const barsHeight = row * 2 + rowGap;
    const side = Math.max(8, Math.min(width - 2 * pad, height - 2 * pad - barsHeight - 10));
    const groupHeight = side + 10 + barsHeight;
    const top = (height - groupHeight) / 2;
    paintGoniometer(context, snapshot, palette, width / 2, top + side / 2, side / 2, height);
    const barWidth = Math.max(40, Math.min(width - 2 * pad, side * 1.2));
    const left = (width - barWidth) / 2;
    paintFieldBar(context, palette, {left, top: top + side + 10, width: barWidth, bar, small, height}, 'CORR', correlationText, correlation, -1, correlationColor);
    paintFieldBar(context, palette, {left, top: top + side + 10 + row + rowGap, width: barWidth, bar, small, height}, 'BAL', balanceText(balance), balance, -1, css(palette.ink));
    return;
  }

  // Near square: the diamond and an upright correlation bar, centred together.
  const barSpace = 34;
  const between = 16;
  const side = Math.max(8, Math.min(width - barSpace - between - pad * 2, height - pad * 2));
  const half = side / 2;
  const groupLeft = Math.max(pad, (width - side - between - barSpace) / 2);
  const centerX = groupLeft + half;
  const centerY = height / 2;
  paintGoniometer(context, snapshot, palette, centerX, centerY, half, height);
  const barX = groupLeft + side + between + 6;
  const barWidth = 8;
  const barTop = centerY - half;
  const barBottom = centerY + half;
  const barMiddle = (barTop + barBottom) / 2;
  context.strokeStyle = css(palette.grid);
  context.lineWidth = 1;
  context.strokeRect(barX + 0.5, barTop + 0.5, barWidth - 1, barBottom - barTop - 1);
  const valueY = barMiddle - correlation * (barBottom - barTop) / 2;
  context.fillStyle = correlationColor;
  context.fillRect(barX, Math.min(barMiddle, valueY), barWidth, Math.max(1, Math.abs(valueY - barMiddle)));
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  for (const [mark, label] of [[1, '+1'], [0, '0'], [-1, '-1']] as const) {
    const y = barMiddle - mark * (barBottom - barTop) / 2;
    context.fillText(label, barX + barWidth + 3, Math.max(barTop + 4, Math.min(barBottom - 4, y)));
  }
}

/**
 * Create a painter for every display type. It owns only the spectrogram's
 * offscreen image and the spectrum's projection scratch, both reused across
 * frames; nothing audio-related is held.
 */
export function createAudioMeterPainter(): AudioMeterPainter {
  const spectrogram: {image?: SpectrogramImageCache} = {};
  const spectrum: {columns?: Float32Array} = {};
  return {
    paint(frame, snapshot, palette): void {
      switch (snapshot.type) {
        case 'vu': return paintVuMeter(frame, snapshot, palette);
        case 'loudness': return paintLoudnessMeter(frame, snapshot, palette);
        case 'waveform': return paintWaveformHistory(frame, snapshot, palette);
        case 'oscilloscope': return paintOscilloscopeTrace(frame, snapshot, palette);
        case 'spectrum': return paintSpectrumFrame(frame, snapshot, palette, spectrum);
        case 'spectrogram': return paintSpectrogramHistory(frame, snapshot, palette, spectrogram);
        case 'stereometer': return paintStereometer(frame, snapshot, palette);
        case 'peak': return paintPeakMeter(frame, snapshot, palette);
        case 'history': return paintLoudnessHistory(frame, snapshot, palette);
        case 'tuner': return paintTuner(frame, snapshot, palette);
        default: return undefined;
      }
    },
  };
}

/** Paint one snapshot without retaining anything between frames. */
export function paintAudioMeterDisplay(
  frame: AudioCanvasFrame,
  snapshot: AudioMeterDisplaySnapshot,
  palette: AudioMeterPalette,
): void {
  createAudioMeterPainter().paint(frame, snapshot, palette);
}
