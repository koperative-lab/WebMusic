// ============================================================================
// Painters for the eight `<audio-meter>` display types (DEC-163 to DEC-165,
// DEC-167).
//
// Each painter draws one headless snapshot into a presenter-owned canvas
// frame using a resolved palette. The palette is data (RGB triples and a font
// family) rather than CSS tokens, because a canvas cannot read `var(--x)`:
// the Element resolves its tokens once and hands the colours down, which
// also keeps every painter a pure function of its inputs.
//
// Two themes share the same geometry. `mono` draws in the page's ink and
// neutral roles, so it follows any light or dark page palette without a
// second skin. `color` adds level zones and hue for frequency position, the
// way hardware-style meters do.
// Square cells, square dots, square indicator lamps: nothing here is rounded.
// A level is a ladder of rungs, a scale sparse dots, a value on a track a line
// with a square on it, as the UI Kit's objects draw them (DEC-182). The VU and
// the PPM keep the needle of the instruments they are.
// ============================================================================

import {PPM_MARKS, ppmMarkDeflection} from '../core/meter-math';
import {
  type AudioMeterDisplaySnapshot,
  type AudioMeterHistorySnapshot,
  type AudioMeterLoudnessSnapshot,
  type AudioMeterPeakSnapshot,
  type AudioMeterPpmSnapshot,
  type AudioMeterRtaSnapshot,
  type AudioMeterTunerSnapshot,
  type AudioMeterStereometerSnapshot,
  type AudioMeterVuSnapshot,
} from '../headless/meter-display';
import {drawPlayhead, drawPlotColumn, drawPlotGrid, drawPlotHead, type PlotLine} from '@webmusic/ui/stage';
import {clamp01, font, fontPx, formatDb, insetOf, paintLadder, paintLamp, shadeOf, type AnalyzePaintFrame} from './draw';
import {SAFE_ZONE, css, meterHueColor, zoneColor, type AudioMeterPalette, type RGB} from './palette';

export {defaultAudioMeterPalette, meterHueColor, parseCssColor} from './palette';
export type {AudioMeterPalette, AudioMeterTheme} from './palette';

/** The canvas a meter painter draws into, sized in CSS pixels. */
export type AudioMeterFrame = AnalyzePaintFrame;

function clamp11(value: number): number {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

/** Marks on a VU scale, in VU, and the deflection each sits at. */
export const VU_SCALE_MARKS: readonly number[] = [-20, -10, -7, -5, -4, -3, -2, -1, 0, 1, 2, 3];

/** The marks that keep a label on a compact dial, where every label would collide. */
const VU_COMPACT_LABELS: ReadonlySet<number> = new Set([-20, -10, -7, -5, -3, 0, 3]);
const VU_STRIP_LABELS: ReadonlySet<number> = new Set([-20, -7, -3, 0, 3]);

function vuMarkDeflection(vu: number): number {
  return Math.pow(10, (vu - 3) / 20);
}

/** The cosine of the dial's half-sweep: the scale runs 45° either side of upright. */
const VU_COS = Math.SQRT1_2;

/**
 * The dial a frame holds: its radius, its pivot and whether it keeps the
 * inner percentage scale. The dial — outer labels to the lowest inner label —
 * is as large as the frame's height and width allow and sits in the middle of
 * the frame both ways (DEC-163); the pivot lies below it, as on a VU face.
 */
export function vuDialLayout(width: number, height: number): {radius: number; pivotX: number; pivotY: number; inner: boolean; label: number} {
  // At the least frame height the needle still needs room below the
  // arc. Shorten the ticks and move the labels in by the same amount.
  if (height < 44) {
    const label = fontPx(9, height);
    const radius = Math.max(8, Math.min((height - 16) / (1 - VU_COS), (width / 2 - label) / VU_COS - 10));
    return {radius, pivotX: width / 2, pivotY: radius + 14, inner: false, label};
  }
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
export function paintVuMeter(frame: AudioMeterFrame, snapshot: AudioMeterVuSnapshot, palette: AudioMeterPalette): void {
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
  context.strokeStyle = css(palette.line);
  arc(0, zero, radius);
  context.lineWidth = 2.5;
  context.strokeStyle = css(palette.theme === 'color' ? palette.danger : palette.foreground);
  arc(zero, 1, radius);

  // Marks and labels. A compact dial keeps every tick but labels only the
  // marks that do not collide at its scale.
  context.font = font(palette, 9, height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const compact = radius < 150;
  const strip = height < 44;
  for (const mark of VU_SCALE_MARKS) {
    const deflection = vuMarkDeflection(mark);
    const over = mark > 0;
    const [x0, y0] = pointAt(deflection, radius);
    const major = mark % 10 === 0 || mark === -7 || mark === -3;
    const [x1, y1] = pointAt(deflection, radius + (major ? 7 : 4) * (strip ? .55 : 1));
    context.lineWidth = 1;
    context.strokeStyle = css(over && palette.theme === 'color' ? palette.danger : palette.foreground);
    context.beginPath();
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
    context.stroke();
    if (compact && !(strip ? VU_STRIP_LABELS : VU_COMPACT_LABELS).has(mark)) continue;
    const [lx, ly] = pointAt(deflection, radius + (strip ? 9 : 15));
    context.fillStyle = css(over && palette.theme === 'color' ? palette.danger : palette.muted);
    context.fillText(String(Math.abs(mark)), lx, ly);
  }

  // Percentage scale inside the arc, and the scale's name under it; a dial too
  // small for them keeps the VU scale alone.
  if (inner) {
    context.strokeStyle = css(palette.line);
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
    context.strokeStyle = css(palette.foreground);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(hx0, hy0);
    context.lineTo(hx1, hy1);
    context.stroke();
  }

  // Needle, from the pivot below the dial to just past the arc.
  const [nx, ny] = pointAt(snapshot.deflection, radius + 3);
  context.strokeStyle = css(palette.theme === 'color' && snapshot.vu > 0 ? palette.danger : palette.foreground);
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
    context.strokeStyle = css(palette.line);
    context.fillStyle = css(on);
    if (lit) context.fillRect(x, y, size, size);
    else context.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
    context.fillStyle = css(palette.muted);
    context.font = font(palette, 8, height);
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.fillText(label, x + size / 2, y + size + 3);
  };
  lamp(width - pad - 24, snapshot.peakLit, palette.theme === 'color' ? palette.warning : palette.foreground, 'PK');
  lamp(width - pad - 8, snapshot.clipLit, palette.theme === 'color' ? palette.danger : palette.foreground, 'CL');
}

const LOUDNESS_MARKS = [0, -6, -12, -18, -24, -36, -50];
const LOUDNESS_MODES = {momentary: 'M · 400 ms', 'short-term': 'S · 3 s', 'rms-fast': 'RMS · 300 ms', 'rms-slow': 'RMS · 1 s'} as const;

/**
 * Paint a windowed loudness value beside its sample peak, on a 0 to -50 scale,
 * laid out for the frame (DEC-163): a wide frame reads the value large at the
 * left and draws the two bars across the rest, the scale under them; a tall one
 * stands the bars upright in the middle with the value above them.
 */
export function paintLoudnessMeter(
  frame: AudioMeterFrame,
  snapshot: AudioMeterLoudnessSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const caption = `${LOUDNESS_MODES[snapshot.mode]}${snapshot.stereo ? '' : ' · mono'}`;
  const readout = Number.isFinite(snapshot.value) ? `${snapshot.value.toFixed(1)} ${snapshot.unit}` : `— ${snapshot.unit}`;
  let valueColor = css(palette.foreground);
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
    context.font = `${valueSize}px ${palette.mono}`;
    context.fillStyle = css(palette.foreground);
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
    const placeOf = (decibels: number): number => Number.isFinite(decibels) ? 1 - clamp01(-decibels / 50) : 0;
    const bar = (y: number, decibels: number, color: string, label: string, hold?: number): void => {
      paintLadder(context, palette, {x: left, y, width: span, height: barHeight}, 'across', placeOf(decibels), color, hold);
      context.font = font(palette, 8, height);
      context.fillStyle = css(palette.muted);
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      context.fillText(label, left - 6, y + barHeight / 2);
    };
    bar(top, snapshot.peakDbfs, css(palette.muted), 'PK', placeOf(snapshot.peakHoldDbfs));
    bar(top + barHeight + gap, snapshot.value, valueColor, snapshot.mode.startsWith('rms') ? 'RMS' : snapshot.mode === 'momentary' ? 'M' : 'S');
    // The scale under the bars: a tick at each mark, its depth below 0 dB under it.
    const scaleTop = top + barHeight * 2 + gap;
    context.strokeStyle = css(palette.line);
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
  context.font = `${valueSize}px ${palette.mono}`;
  context.fillStyle = css(palette.foreground);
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
    context.strokeStyle = css(palette.line);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(left - 4, y);
    context.lineTo(left - 1, y);
    context.stroke();
    context.fillStyle = css(palette.muted);
    context.fillText(String(Math.abs(mark)), left - 6, y);
  }
  const placeOf = (decibels: number): number => Number.isFinite(decibels) ? 1 - clamp01(-decibels / 50) : 0;
  const bar = (x: number, decibels: number, color: string, hold?: number): void =>
    paintLadder(context, palette, {x, y: top, width: barWidth, height: span}, 'up', placeOf(decibels), color, hold);
  bar(left, snapshot.peakDbfs, css(palette.muted), placeOf(snapshot.peakHoldDbfs));
  bar(left + barWidth + gap, snapshot.value, valueColor);
}

/**
 * Paint a quasi-peak programme meter (DEC-165): a dial fitted and centred as
 * the VU dial is, marked 1 to 7, 4 dB apart with mark 4 at `referenceDbfs`,
 * the span past mark 6 emphasised, and a needle per channel — L in ink and R
 * muted (red and green in `color`, as broadcast meters pair them).
 */
export function paintPpmMeter(frame: AudioMeterFrame, snapshot: AudioMeterPpmSnapshot, palette: AudioMeterPalette): void {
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
  const six = ppmMarkDeflection(6);
  context.lineWidth = 1;
  context.strokeStyle = css(palette.line);
  arc(0, six, radius);
  context.lineWidth = 2.5;
  context.strokeStyle = css(palette.theme === 'color' ? palette.danger : palette.foreground);
  arc(six, 1, radius);
  // A major tick and its number at every mark, a minor tick halfway between.
  context.font = font(palette, 10, height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineWidth = 1;
  for (const mark of PPM_MARKS) {
    for (const [at, length] of [[mark, 7], [mark + 0.5, 4]] as const) {
      if (at > 7) continue;
      const deflection = ppmMarkDeflection(at);
      const [x0, y0] = pointAt(deflection, radius);
      const [x1, y1] = pointAt(deflection, radius + length * (height < 44 ? .55 : 1));
      context.strokeStyle = css(palette.foreground);
      context.beginPath();
      context.moveTo(x0, y0);
      context.lineTo(x1, y1);
      context.stroke();
    }
    const [lx, ly] = pointAt(ppmMarkDeflection(mark), radius + (height < 44 ? 9 : 15));
    context.fillStyle = css(mark >= 6 && palette.theme === 'color' ? palette.danger : palette.muted);
    context.fillText(String(mark), lx, ly);
  }
  if (inner) {
    context.font = font(palette, 10, height);
    context.fillStyle = css(palette.muted);
    context.fillText('PPM', pivotX, pivotY - (radius - 25) * Math.SQRT1_2);
  }
  // Needles: R under L, so L reads on top where they meet.
  const colors: Record<'L' | 'R' | 'M', string> = palette.theme === 'color'
    ? {L: css(palette.danger), R: css(SAFE_ZONE), M: css(palette.foreground)}
    : {L: css(palette.foreground), R: css(palette.muted), M: css(palette.foreground)};
  for (const channel of [...snapshot.channels].reverse()) {
    const [nx, ny] = pointAt(channel.deflection, radius + 3);
    context.strokeStyle = colors[channel.label];
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(pivotX, pivotY);
    context.lineTo(nx, ny);
    context.stroke();
  }
  if (snapshot.channels.length > 1) {
    const pad = insetOf(height);
    context.font = font(palette, 8, height);
    context.textAlign = 'left';
    context.textBaseline = 'top';
    snapshot.channels.forEach((channel, index) => {
      context.fillStyle = colors[channel.label];
      context.fillRect(pad + index * 22, pad + 2, 6, 6);
      context.fillStyle = css(palette.muted);
      context.fillText(channel.label, pad + index * 22 + 9, pad);
    });
  }
}

/** A band centre as its label: `31.5`, `125`, `1k`, `12.5k`. */
function formatBand(hz: number): string {
  return hz >= 1_000 ? `${Number((hz / 1_000).toFixed(1))}k` : `${hz}`;
}

const RTA_LABELS = [31.5, 63, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000];

/**
 * Paint band levels (DEC-165): a bar per band of an octave or a third of one,
 * across the frame, each with its held level, on a 60 dB scale whose top is
 * the snapshot's ceiling, the band centres under it. In `color` each band
 * takes the hue of its place on the axis.
 */
export function paintRtaBands(frame: AudioMeterFrame, snapshot: AudioMeterRtaSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const left = pad + Math.round(small * 2.8);
  const right = width - pad;
  const top = pad;
  const bottom = height - pad - small - 4;
  const plotWidth = Math.max(1, right - left);
  const plotHeight = Math.max(1, bottom - top);
  const range = Math.max(1, snapshot.ceilingDb - snapshot.floorDb);
  const yOf = (decibels: number): number => top + (1 - clamp01((decibels - snapshot.floorDb) / range)) * plotHeight;
  // The scale: dots every 12 dB under the ceiling, the depth at the left.
  const rows: PlotLine[] = [];
  for (let depth = 0; depth < range; depth += 12) rows.push([left, yOf(snapshot.ceilingDb - depth), right, yOf(snapshot.ceilingDb - depth)]);
  drawPlotGrid(context, rows, css(palette.line));
  context.fillStyle = css(palette.line);
  context.fillRect(left, Math.round(bottom), plotWidth, 1);
  context.font = font(palette, 8, height);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  let previous = -Infinity;
  for (let depth = 0; depth <= range; depth += 12) {
    const y = Math.round(yOf(snapshot.ceilingDb - depth)) + 0.5;
    if (y - previous < small * 1.3) continue;
    context.fillStyle = css(palette.muted);
    context.fillText(depth === 0 ? '0' : `-${depth}`, left - 4, y);
    previous = y;
  }
  const count = snapshot.centers.length;
  if (count === 0) return;
  const slot = plotWidth / count;
  const gap = slot >= 6 ? 2 : 0;
  const barWidth = Math.max(1, slot - gap);
  for (let band = 0; band < count; band += 1) {
    const x = left + band * slot + gap / 2;
    const level = snapshot.levels[band] ?? -Infinity;
    const color = meterHueColor(palette, (band + 0.5) / count);
    if (Number.isFinite(level) && level > snapshot.floorDb) {
      const body = {x, width: barWidth, top: Math.round(yOf(level)), bottom: Math.round(bottom)};
      // The shade is the line's own colour, faint: a hue is drawn at the strength `shadeOf` gives a role.
      context.globalAlpha = palette.theme === 'color' ? 0.2 : 0.08;
      context.fillStyle = color;
      context.fillRect(body.x, body.top, body.width, Math.max(0, body.bottom - body.top));
      context.globalAlpha = 1;
      drawPlotColumn(context, body, {line: color});
    }
    const hold = snapshot.holds[band] ?? -Infinity;
    if (Number.isFinite(hold) && hold > snapshot.floorDb) {
      context.fillStyle = css(palette.muted);
      context.fillRect(x, Math.round(yOf(hold)), barWidth, 1);
    }
  }
  const labelled = RTA_LABELS.filter((center) => snapshot.centers.includes(center));
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textBaseline = 'top';
  scaleLabels(context, labelled, (center) => left + (snapshot.centers.indexOf(center) + 0.5) * slot, formatBand, bottom + 4, small * 3);
}

/** A painter for every display type. */
export interface AudioMeterPainter {
  paint(frame: AudioMeterFrame, snapshot: AudioMeterDisplaySnapshot, palette: AudioMeterPalette): void;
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

const PEAK_MARKS = [0, -3, -6, -12, -18, -24, -36, -48, -60];

/** Where a sample peak stands on the 60 dB scale, 0 to 1. */
const peakPlace = (decibels: number): number => Number.isFinite(decibels) ? 1 - clamp01(-decibels / 60) : 0;

/** Each rung in the colour of its own zone in `color` (green, then amber from -18, red from -6), as a hardware ladder is lit; ink in `mono`. */
const peakRung = (palette: AudioMeterPalette) => (at: number): string => css(zoneColor(palette, (at - 1) * 60));

/**
 * Paint per-channel sample peaks on a 0 to -60 dBFS scale (DEC-164): each a
 * bar with its held peak, the held value and a clip lamp. A wide frame runs the
 * bars across it, captioned `L` and `R` (or `M`), with the scale under them; a
 * tall one stands them upright in the middle with the scale at their left.
 */
export function paintPeakMeter(frame: AudioMeterFrame, snapshot: AudioMeterPeakSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const channels = snapshot.channels.length > 0 ? snapshot.channels : [{label: 'M' as const, peakDbfs: -Infinity, holdDbfs: -Infinity, clip: false}];
  const count = channels.length;
  const lamp = 8;
  const dangerOn = palette.theme === 'color' ? palette.danger : palette.foreground;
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
      paintLadder(context, palette, {x: left, y, width: span, height: barHeight}, 'across', peakPlace(channel.peakDbfs), peakRung(palette), peakPlace(channel.holdDbfs));
      context.font = font(palette, 8, height);
      context.fillStyle = css(palette.muted);
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      context.fillText(channel.label, left - 5, y + barHeight / 2);
      paintLamp(context, palette, right + 5, y + (barHeight - lamp) / 2, lamp, channel.clip, dangerOn);
      context.font = font(palette, 9, height);
      context.fillStyle = css(channel.clip && palette.theme === 'color' ? palette.danger : palette.foreground);
      context.textAlign = 'right';
      context.fillText(formatDb(channel.holdDbfs), width - pad, y + barHeight / 2);
    });
    const scaleTop = top + count * barHeight + (count - 1) * gap;
    context.strokeStyle = css(palette.line);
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
    context.strokeStyle = css(palette.line);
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
    paintLadder(context, palette, {x, y: top, width: barWidth, height: span}, 'up', peakPlace(channel.peakDbfs), peakRung(palette), peakPlace(channel.holdDbfs));
    paintLamp(context, palette, center - lamp / 2, pad, lamp, channel.clip, dangerOn);
    context.font = font(palette, 9, height);
    context.fillStyle = css(palette.foreground);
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
 * Paint loudness over time (DEC-164): the short-term curve in ink over the
 * momentary one, newest at the right on a 0 to -50 LUFS scale, the integrated
 * loudness as a muted line across, and the readings — integrated large, then the
 * range, momentary and short-term — at the left of a wide frame or above the
 * plot in a tall one.
 */
export function paintLoudnessHistory(frame: AudioMeterFrame, snapshot: AudioMeterHistorySnapshot, palette: AudioMeterPalette): void {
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
    const strip = blockHeight > height - 2 * pad;
    let y = (height - (strip ? valueSize + 3 + small : blockHeight)) / 2;
    context.textAlign = 'left';
    context.textBaseline = 'top';
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    if (!strip) {
      context.fillText('INTEGRATED', pad, y);
      y += small + 4;
    }
    context.font = `${valueSize}px ${palette.mono}`;
    context.fillStyle = css(palette.foreground);
    context.fillText(integrated, pad, y);
    y += valueSize + (strip ? 3 : 6);
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    for (const line of strip ? lines.slice(0, 1) : lines) {
      context.fillText(line, pad, y);
      y += small + 3;
    }
    plot = {left: pad + column + small * 2.4, top: pad, right: width - pad, bottom: height - pad};
  } else {
    const valueSize = Math.max(11, Math.min(26, Math.round(width * 0.1)));
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.font = `${valueSize}px ${palette.mono}`;
    context.fillStyle = css(palette.foreground);
    context.fillText(integrated, width / 2, pad);
    context.font = font(palette, 8, height);
    context.fillStyle = css(palette.muted);
    context.fillText(lines.join(' · '), width / 2, pad + valueSize + 4);
    plot = {left: pad + small * 2.4, top: pad + valueSize + small + 12, right: width - pad, bottom: height - pad};
  }
  const plotWidth = Math.max(1, plot.right - plot.left);
  const plotHeight = Math.max(1, plot.bottom - plot.top);
  const yOf = (lufs: number): number => plot.top + clamp01(-lufs / 50) * plotHeight;
  // The scale: dots at each mark, its depth at the plot's left.
  drawPlotGrid(context, HISTORY_MARKS.map((mark): PlotLine => [plot.left, yOf(mark), plot.right, yOf(mark)]), css(palette.line));
  context.font = font(palette, 8, height);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  let previous = -Infinity;
  for (const mark of HISTORY_MARKS) {
    const y = Math.round(yOf(mark)) + 0.5;
    if (y - previous < small * 1.3) continue;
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
  // Under the short-term curve a faint shade, and on its newest point a square.
  const shortTerm: [x: number, y: number, heard: boolean][] = [];
  history.forEach((column, index) => {
    const value = column.values[1] ?? Number.NEGATIVE_INFINITY;
    shortTerm.push([originX + (index + 0.5) * columnWidth, yOf(Math.min(0, value)), Number.isFinite(value) && value >= -60]);
  });
  // One path, so the columns' shared edges leave no seams in the shade.
  context.fillStyle = shadeOf(palette, palette.foreground);
  context.beginPath();
  for (const [x, y, heard] of shortTerm) if (heard) context.rect(x - columnWidth / 2, y, columnWidth, Math.max(0, plot.bottom - y));
  context.fill();
  curve(0, css(palette.muted), 1);
  curve(1, css(palette.foreground), 1.5);
  const newest = shortTerm[shortTerm.length - 1];
  if (newest?.[2]) drawPlotHead(context, Math.min(plot.right - 2.5, newest[0]), newest[1], css(palette.foreground));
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
    // Named at the left: the newest value's square is at the right, and the two meet on a steady passage.
    context.textAlign = 'left';
    context.textBaseline = 'bottom';
    if (y > small + 1) context.fillText('I', plot.left + 2, y - 1);
  }
}

/**
 * Paint a tuner (DEC-164): the note in the middle, large, its frequency under
 * the scale, and a needle on a -50 to +50 cents scale whose middle ±5 cents is
 * the in-tune zone. A held reading draws its needle muted; with nothing heard
 * the note is a dash and there is no needle.
 */
export function paintTuner(frame: AudioMeterFrame, snapshot: AudioMeterTunerSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const noteSize = Math.max(14, Math.min(64, Math.round(Math.min(height * 0.34, width * 0.2))));
  const tick = Math.max(6, Math.round(height * 0.08));
  const stack = noteSize + 8 + tick + 3 + small + 4 + small;
  const strip = stack > height - 2 * pad;
  const top = Math.max(pad, (height - stack) / 2);
  const noteWidth = strip ? noteSize * 3 : 0;
  const detailsWidth = strip && width >= 216 ? small * 13 : 0;
  const room = width - noteWidth - detailsWidth;
  const scaleWidth = Math.max(1, Math.min(room - 2 * (pad + small), Math.max(180, width * .62)));
  const left = noteWidth + (room - scaleWidth) / 2;
  const xOf = (cents: number): number => left + ((Math.max(-50, Math.min(50, cents)) + 50) / 100) * scaleWidth;
  const heard = snapshot.hz !== undefined && snapshot.note !== '';
  const inTune = heard && Math.abs(snapshot.cents) <= 5;

  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.font = `${noteSize}px ${palette.mono}`;
  context.fillStyle = css(heard ? palette.foreground : palette.muted);
  context.fillText(heard ? snapshot.note : '—', strip ? noteWidth / 2 : width / 2, strip ? (height - noteSize) / 2 : top);
  if (scaleWidth < 40) return;

  // The scale: the in-tune zone, a tick every 10 cents (long at 0 and the ends), the needle.
  const scaleTop = strip ? (height - tick - small - 3) / 2 : top + noteSize + 8;
  context.fillStyle = shadeOf(palette, palette.foreground);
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
      : palette.theme !== 'color' ? palette.foreground
      : off <= 5 ? [40, 150, 80] as RGB : off <= 15 ? palette.warning : palette.danger;
    drawPlayhead(context, xOf(snapshot.cents), scaleTop - 5, scaleTop + tick, css(color));
  }
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textBaseline = 'top';
  scaleLabels(context, [-50, -25, 0, 25, 50], xOf, (cents) => (cents > 0 ? `+${cents}` : String(cents)), scaleTop + tick + 3, small * 3);
  if (heard && (!strip || detailsWidth)) {
    context.textAlign = 'center';
    context.fillStyle = css(inTune ? palette.foreground : palette.muted);
    const cents = Math.round(snapshot.cents);
    context.fillText(`${snapshot.hz!.toFixed(1)} Hz · ${cents > 0 ? '+' : ''}${cents}¢`,
      strip ? width - detailsWidth / 2 : width / 2, strip ? (height - small) / 2 : scaleTop + tick + 3 + small + 4);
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
  context.strokeStyle = css(palette.line);
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(centerX, centerY - half);
  context.lineTo(centerX + half, centerY);
  context.lineTo(centerX, centerY + half);
  context.lineTo(centerX - half, centerY);
  context.closePath();
  context.stroke();
  drawPlotGrid(context, [[centerX, centerY - half, centerX, centerY + half], [centerX - half, centerY, centerX + half, centerY]], css(palette.line));
  context.font = font(palette, 8, height);
  context.fillStyle = css(palette.muted);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  if (half >= 16) {
    context.fillText('L', centerX - half * 0.5 - 8, centerY - half * 0.5 - 8);
    context.fillText('R', centerX + half * 0.5 + 8, centerY - half * 0.5 - 8);
  }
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
 * A horizontal readout of a signed value: its caption and value above a groove
 * from `-1` to `+1` (or `0` to `1` when `from` is 0) with a line from its origin
 * and a square at the value, as the kit's slider is drawn.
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
  context.fillStyle = css(palette.foreground);
  context.fillText(valueText, left + width, top);
  const y = top + small + 3;
  const xOf = (v: number): number => left + ((clamp(v, from, 1) - from) / (1 - from)) * width;
  const middle = Math.round(y + bar / 2);
  const origin = xOf(0);
  const end = xOf(value);
  const square = Math.max(4, Math.min(9, bar));
  context.fillStyle = css(palette.line);
  context.fillRect(left, middle - 1, width, 2);
  if (from < 0) context.fillRect(Math.round(origin), middle - 3, 1, 6);
  context.fillStyle = color;
  context.fillRect(Math.min(origin, end), middle - 1, Math.abs(end - origin), 2);
  drawPlotHead(context, Math.max(left + square / 2, Math.min(left + width - square / 2, end)), middle, color, square);
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

function balanceText(balance: number): string {
  const percent = Math.round(Math.abs(balance) * 100);
  return percent < 2 ? 'C' : `${balance < 0 ? 'L' : 'R'} ${percent}%`;
}

/**
 * Paint a goniometer with the stereo field beside it (DEC-163, DEC-164). A
 * frame at least 1.9 times as wide as it is tall puts the diamond at the left
 * and fills the rest with correlation, balance and width bars and, room
 * permitting, the correlation's history; a frame near square keeps the
 * diamond and an upright correlation bar centred together; a tall one puts the
 * correlation and balance bars under the diamond.
 */
export function paintStereometer(
  frame: AudioMeterFrame,
  snapshot: AudioMeterStereometerSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const pad = insetOf(height) + 2;
  const small = fontPx(8, height);
  const correlation = clamp11(snapshot.correlation);
  const correlationColor = css(palette.theme === 'color' && correlation < 0 ? palette.danger : palette.foreground);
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
    const strip = height < 3 * row + 2 * rowGap + 2 * pad;
    const short = strip || panelWidth < 200;
    const rows: [string, string, number, number, string][] = [
      [short ? 'CORR' : 'CORRELATION', correlationText, correlation, -1, correlationColor],
      [short ? 'BAL' : 'BALANCE', balanceText(balance), balance, -1, css(palette.foreground)],
      ['WIDTH', `${Math.round(fieldWidth * 100)}%`, fieldWidth, 0, css(palette.foreground)],
    ];
    const rowsHeight = rows.length * row + (rows.length - 1) * rowGap;
    if (strip) {
      const gap = 2 * small;
      const column = (panelWidth - 2 * gap) / 3;
      rows.forEach(([caption, text, value, from, color], index) => {
        const layout = {left: left + index * (column + gap), top: (height - row) / 2, width: column, bar, small, height};
        paintFieldBar(context, palette, layout, caption, text, value, from, color);
      });
      return;
    }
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
      drawPlotGrid(context, [[left, plotTop, left + panelWidth, plotTop], [left, plotBottom - 1, left + panelWidth, plotBottom - 1]], css(palette.line));
      context.fillStyle = css(palette.line);
      context.fillRect(left, Math.round(middle), panelWidth, 1);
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
      const newest = history.at(history.length - 1);
      if (newest) drawPlotHead(context, left + panelWidth - 2.5, middle - clamp11(newest.values[0] ?? 0) * (halfHeight - 1), correlationColor);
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
    paintFieldBar(context, palette, {left, top: top + side + 10 + row + rowGap, width: barWidth, bar, small, height}, 'BAL', balanceText(balance), balance, -1, css(palette.foreground));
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
  const groove = Math.round(barX + barWidth / 2);
  const valueY = barMiddle - correlation * (barBottom - barTop) / 2;
  context.fillStyle = css(palette.line);
  context.fillRect(groove - 1, barTop, 2, barBottom - barTop);
  context.fillRect(groove - 3, Math.round(barMiddle), 6, 1);
  context.fillStyle = correlationColor;
  context.fillRect(groove - 1, Math.min(barMiddle, valueY), 2, Math.abs(valueY - barMiddle));
  drawPlotHead(context, groove, Math.max(barTop + 4, Math.min(barBottom - 4, valueY)), correlationColor, 8);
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
 * Create a painter for every display type. It holds nothing between frames,
 * audio-related or otherwise.
 */
export function createAudioMeterPainter(): AudioMeterPainter {
  return {
    paint(frame, snapshot, palette): void {
      switch (snapshot.type) {
        case 'vu': return paintVuMeter(frame, snapshot, palette);
        case 'loudness': return paintLoudnessMeter(frame, snapshot, palette);
        case 'ppm': return paintPpmMeter(frame, snapshot, palette);
        case 'rta': return paintRtaBands(frame, snapshot, palette);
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
  frame: AudioMeterFrame,
  snapshot: AudioMeterDisplaySnapshot,
  palette: AudioMeterPalette,
): void {
  createAudioMeterPainter().paint(frame, snapshot, palette);
}
