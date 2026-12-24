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
import {clamp01, fontPx, formatDb, frameText, insetOf, paintLadder, paintLamp, shadeOf, type AnalyzePaintFrame, type FrameText} from './draw';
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

/** The marks in the order they are labelled: the ends and 0 first, and those of a compact dial before the rest. */
const VU_LABELS: readonly number[] = [-20, 3, 0, -7, -3, -10, -5, -2, -1, -4, 1, 2];
/** The label size at which the marks of a dial keep a hair between them. */
const DIAL_GAP = 0.3;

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
  const extent = Math.min(width, height);
  const label = fontPx(9, extent);
  // At the least frame height the needle still needs room below the
  // arc. Shorten the ticks and move the labels in by the same amount.
  if (height < 44) {
    const radius = Math.max(8, Math.min((height - 16) / (1 - VU_COS), (width / 2 - label) / VU_COS - 10));
    return {radius, pivotX: width / 2, pivotY: radius + 14, inner: false, label};
  }
  const pad = insetOf(extent);
  const small = fontPx(8, extent);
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
  // The least radius at which the six percentages stand clear of each other.
  const inner = radius >= small * 12;
  if (!inner) ({radius, below} = fit(false));
  const dialHeight = radius * (1 - VU_COS) + outer + below;
  const top = (height - dialHeight) / 2;
  return {radius, pivotX: width / 2, pivotY: top + outer + radius, inner, label};
}

/** Paint a needle VU dial with peak and clip lamps, centred in its frame. */
export function paintVuMeter(frame: AudioMeterFrame, snapshot: AudioMeterVuSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const {radius, pivotX, pivotY, inner, label} = vuDialLayout(width, height);
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent);
  const small = fontPx(8, extent);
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
  // The lamps' place, in the top-right corner: what lies under them stays unlabelled.
  const lampSize = 8;
  const lamps = [
    {name: 'PK', x: width - pad - 24, lit: snapshot.peakLit, on: palette.theme === 'color' ? palette.warning : palette.foreground},
    {name: 'CL', x: width - pad - lampSize, lit: snapshot.clipLit, on: palette.theme === 'color' ? palette.danger : palette.foreground},
  ];
  for (const lamp of lamps) text.keep(lamp.x, pad, lampSize, lampSize);

  // Main arc: quiet span in grid, over-zero span emphasised.
  context.lineWidth = 1;
  context.strokeStyle = css(palette.line);
  arc(0, zero, radius);
  context.lineWidth = 2.5;
  context.strokeStyle = css(palette.theme === 'color' ? palette.danger : palette.foreground);
  arc(zero, 1, radius);

  // Marks and labels. A compact dial keeps every tick but labels only the
  // marks that do not collide at its scale.
  const strip = height < 44;
  const colorOf = (mark: number, role: RGB): string => css(mark > 0 && palette.theme === 'color' ? palette.danger : role);
  for (const mark of VU_SCALE_MARKS) {
    const deflection = vuMarkDeflection(mark);
    const [x0, y0] = pointAt(deflection, radius);
    const major = mark % 10 === 0 || mark === -7 || mark === -3;
    const [x1, y1] = pointAt(deflection, radius + (major ? 7 : 4) * (strip ? .55 : 1));
    context.lineWidth = 1;
    context.strokeStyle = colorOf(mark, palette.foreground);
    context.beginPath();
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
    context.stroke();
  }
  for (const mark of radius >= 150 ? VU_LABELS : VU_LABELS.slice(0, strip ? 5 : 7)) {
    const [lx, ly] = pointAt(vuMarkDeflection(mark), radius + (strip ? 9 : 15));
    text.write(String(Math.abs(mark)), lx, ly, {px: label, align: 'center', baseline: 'middle', color: colorOf(mark, palette.muted), gap: DIAL_GAP});
  }

  // Percentage scale inside the arc, and the scale's name under it; a dial too
  // small for them keeps the VU scale alone.
  if (inner) {
    context.strokeStyle = css(palette.line);
    context.lineWidth = 1;
    arc(0, zero, radius - 14);
    for (const percent of [0, 20, 40, 60, 80, 100]) {
      const deflection = (percent / 100) * zero;
      const [x0, y0] = pointAt(deflection, radius - 14);
      const [x1, y1] = pointAt(deflection, radius - 18);
      context.beginPath();
      context.moveTo(x0, y0);
      context.lineTo(x1, y1);
      context.stroke();
      const [lx, ly] = pointAt(deflection, radius - 25);
      text.write(String(percent), lx, ly, {px: small, align: 'center', baseline: 'middle', gap: DIAL_GAP});
    }
    text.write('VU', pivotX, pivotY - (radius - 25) * VU_COS, {px: fontPx(10, extent), align: 'center', baseline: 'middle'});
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

  // Lamps: square, outlined when off and filled when lit, both named where both names are clear of the dial.
  const setting = {px: small, align: 'center', gap: DIAL_GAP} as const;
  const nameY = pad + lampSize + 3;
  const named = lamps.every((lamp) => text.fits(lamp.name, lamp.x + lampSize / 2, nameY, setting));
  for (const lamp of lamps) {
    paintLamp(context, palette, lamp.x, pad, lampSize, lamp.lit, lamp.on);
    if (named) text.write(lamp.name, lamp.x + lampSize / 2, nameY, setting);
  }
}

const LOUDNESS_MARKS = [0, -6, -12, -18, -24, -36, -50];
const LOUDNESS_MODES = {momentary: ['M', '400 ms'], 'short-term': ['S', '3 s'], 'rms-fast': ['RMS', '300 ms'], 'rms-slow': ['RMS', '1 s']} as const;
/** The widest reading of a loudness, so the type size holds while the value changes. */
const LOUDNESS_SAMPLE = '-24.2 LUFS';
/** Upright bars shorter than this say less than bars across the same frame. */
const LEAST_UPRIGHT = 40;
/** Bars shorter than this beside a reading say less than bars across the frame under it. */
const LEAST_BESIDE = 72;

/**
 * Paint a windowed loudness value beside its sample peak, on a 0 to -50 scale,
 * laid out for the frame (DEC-163): a wide frame reads the value large at the
 * left and draws the two bars across the rest, the scale under them; one too
 * narrow for that reads the value above the bars; a tall one stands the bars
 * upright in the middle with the value above them. A frame without room for
 * all of it keeps the value, then the bars, then what names them.
 */
export function paintLoudnessMeter(
  frame: AudioMeterFrame,
  snapshot: AudioMeterLoudnessSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent);
  const small = fontPx(8, extent);
  const inner = width - 2 * pad;
  const [name, span] = LOUDNESS_MODES[snapshot.mode];
  // What the window is, in the wording that fits; the reading without its unit rather than cut.
  const captions = [...(snapshot.stereo ? [] : [`${name} · ${span} · mono`]), `${name} · ${span}`, name];
  const readings = [`${formatDb(snapshot.value)} ${snapshot.unit}`, formatDb(snapshot.value)];
  const ink = css(palette.foreground);
  const first = (wordings: readonly string[], x: number, y: number, setting: Parameters<FrameText['write']>[3]): boolean =>
    wordings.some((wording) => text.write(wording, x, y, setting));
  let valueColor = ink;
  if (palette.theme === 'color' && Number.isFinite(snapshot.value)) {
    const heat = clamp01(1 + snapshot.value / 50);
    valueColor = `hsl(${Math.round(120 * (1 - heat))} 75% 48%)`;
  }
  const placeOf = (decibels: number): number => Number.isFinite(decibels) ? 1 - clamp01(-decibels / 50) : 0;
  const across = (left: number, top: number, wide: number, thick: number, gap: number, {named, scaled}: {named: boolean; scaled: boolean}): void => {
    const bar = (y: number, caption: string, decibels: number, color: string, hold?: number): void => {
      paintLadder(context, palette, {x: left, y, width: wide, height: thick}, 'across', placeOf(decibels), color, hold);
      if (named) text.write(caption, left - 6, y + thick / 2, {px: small, align: 'right', baseline: 'middle'});
    };
    bar(top, 'PK', snapshot.peakDbfs, css(palette.muted), placeOf(snapshot.peakHoldDbfs));
    bar(top + thick + gap, name, snapshot.value, valueColor);
    if (!scaled) return;
    // The scale under the bars: a tick at each mark, its depth below 0 dB under it.
    const scaleTop = top + thick * 2 + gap;
    const xOf = (decibels: number): number => left + (1 - clamp01(-decibels / 50)) * wide;
    context.strokeStyle = css(palette.line);
    context.lineWidth = 1;
    context.beginPath();
    for (const mark of LOUDNESS_MARKS) {
      const x = Math.round(xOf(mark)) + 0.5;
      context.moveTo(x, scaleTop);
      context.lineTo(x, scaleTop + 3);
    }
    context.stroke();
    scaleLabels(text, [-50, 0, -36, -24, -18, -12, -6], xOf, (mark) => String(-mark), scaleTop + 4, small);
  };

  const readoutWidth = Math.max(96, Math.min(220, Math.round(width * 0.28)));
  const left = pad + readoutWidth + Math.round(small * 3.2);
  const beside = width - pad - small - left;
  if (width >= height * 1.4 && beside >= LEAST_BESIDE) {
    // Wide: the reading at the left, the bars across the rest.
    // As large as the height allows while ten characters (`-24.2 LUFS`) fit the reading's column.
    const valueSize = Math.max(11, Math.min(34, Math.round(height * 0.22), Math.floor((readoutWidth - 8) / 6.2)));
    const lead = Math.max(3, Math.min(6, Math.round(height * 0.08)));
    const captioned = small + lead + valueSize <= height - 2;
    const readoutTop = (height - (captioned ? small + lead : 0) - valueSize) / 2;
    if (captioned) first(captions, pad, readoutTop, {px: small});
    first(readings, pad, readoutTop + (captioned ? small + lead : 0), {px: valueSize, color: ink});
    const thick = Math.max(6, Math.min(22, Math.round(height * 0.15)));
    const gap = Math.max(3, Math.round(thick * 0.35));
    const scaled = thick * 2 + gap + 4 + small <= height - 2;
    across(left, (height - thick * 2 - gap - (scaled ? 4 + small : 0)) / 2, beside, thick, gap, {named: true, scaled});
    return;
  }

  const uprightSize = text.fit(LOUDNESS_SAMPLE, inner, Math.max(12, Math.min(28, Math.round(width * 0.12))));
  const top = pad + small + 4 + uprightSize + 8;
  const bottom = height - pad;
  if (width >= height * 1.4 || bottom - top < LEAST_UPRIGHT) {
    // Narrow and low: the reading on one line with what it is, the bars across under it. Bars as thick as their names are named, and those that stay so get the scale.
    const valueSize = text.fit(LOUDNESS_SAMPLE, inner, Math.max(11, Math.min(28, Math.round(height * 0.34))));
    const lead = Math.max(2, Math.round(height * 0.07));
    const room = height - 2 * pad - valueSize - lead;
    const thickIn = (space: number): number => Math.min(14, Math.floor((space - 1) / 2.25));
    const scaled = thickIn(room - 4 - small) >= small;
    const thick = thickIn(scaled ? room - 4 - small : room);
    const gap = Math.max(2, Math.round(thick * 0.25));
    const barred = thick >= 3;
    const y = (height - valueSize - (barred ? lead + thick * 2 + gap + (scaled ? 4 + small : 0) : 0)) / 2;
    const setting = {px: valueSize, color: ink};
    // Over its bars the reading starts at the left; a caption that fits beside it stands at the right.
    const caption = captions.find((wording) => text.width(readings[0]!, valueSize) + valueSize * 0.6 + text.width(wording, small) <= inner);
    if (caption) {
      text.write(readings[0]!, pad, y, setting);
      text.write(caption, width - pad, y + valueSize * 0.86, {px: small, align: 'right', baseline: 'bottom'});
    } else first(readings, width / 2, y, {...setting, align: 'center'});
    if (!barred) return;
    const named = thick >= small;
    const indent = named ? Math.ceil(Math.max(text.width('PK', small), text.width(name, small))) + 6 : 0;
    across(pad + indent, y + valueSize + lead, inner - indent, thick, gap, {named, scaled});
    return;
  }

  // Tall: the reading above, the bars upright in the middle, the scale at their left.
  first(readings, width / 2, pad + small + 4, {px: uprightSize, align: 'center', color: ink});
  first(captions, width / 2, pad, {px: small, align: 'center'});
  const tall = bottom - top;
  const labelWidth = Math.round(small * 2.4);
  const barWidth = Math.max(6, Math.min(26, Math.round(width * 0.14)));
  const gap = 4;
  const barLeft = (width - labelWidth - 6 - barWidth * 2 - gap) / 2 + labelWidth + 6;
  const yOf = (decibels: number): number => top + clamp01(-decibels / 50) * tall;
  context.strokeStyle = css(palette.line);
  context.lineWidth = 1;
  context.beginPath();
  for (const mark of LOUDNESS_MARKS) {
    const y = Math.round(yOf(mark)) + 0.5;
    context.moveTo(barLeft - 4, y);
    context.lineTo(barLeft - 1, y);
  }
  context.stroke();
  for (const mark of [0, -50, -6, -12, -18, -24, -36]) {
    text.write(String(-mark), barLeft - 6, Math.round(yOf(mark)) + 0.5, {px: small, align: 'right', baseline: 'middle'});
  }
  const upright = (x: number, decibels: number, color: string, hold?: number): void =>
    paintLadder(context, palette, {x, y: top, width: barWidth, height: tall}, 'up', placeOf(decibels), color, hold);
  upright(barLeft, snapshot.peakDbfs, css(palette.muted), placeOf(snapshot.peakHoldDbfs));
  upright(barLeft + barWidth + gap, snapshot.value, valueColor);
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
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const label = fontPx(10, extent);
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
  // A major tick at every mark, a minor tick halfway between.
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
  }
  // Their numbers: the ends, the reference and the start of the emphasised span first, where not all stand clear.
  for (const mark of [1, 7, 4, 6, 2, 5, 3]) {
    const [lx, ly] = pointAt(ppmMarkDeflection(mark), radius + (height < 44 ? 9 : 15));
    text.write(String(mark), lx, ly, {
      px: label, align: 'center', baseline: 'middle', color: css(mark >= 6 && palette.theme === 'color' ? palette.danger : palette.muted), gap: DIAL_GAP,
    });
  }
  if (inner) text.write('PPM', pivotX, pivotY - (radius - 25) * Math.SQRT1_2, {px: label, align: 'center', baseline: 'middle'});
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
    // Which needle is which, in the top-left corner where the dial leaves it free.
    const pad = insetOf(extent);
    const small = fontPx(8, extent);
    const keys = snapshot.channels.map((channel, index) => ({name: channel.label, x: pad + index * 22}));
    if (keys.every((key) => text.fits(`■ ${key.name}`, key.x, pad, {px: small}))) {
      for (const {name, x} of keys) {
        context.fillStyle = colors[name];
        context.fillRect(x, pad + 2, 6, 6);
        text.write(name, x + 9, pad, {px: small});
      }
    }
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
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent);
  const small = fontPx(8, extent);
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
  let previous = -Infinity;
  for (let depth = 0; depth <= range; depth += 12) {
    const y = Math.round(yOf(snapshot.ceilingDb - depth)) + 0.5;
    if (y - previous < small * 1.3) continue;
    if (text.write(depth === 0 ? '0' : `-${depth}`, left - 4, y, {px: small, align: 'right', baseline: 'middle'})) previous = y;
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
  const centerOf = (center: number): number => left + (snapshot.centers.indexOf(center) + 0.5) * slot;
  // The two ends, and each octave between them where they stand an em apart, else every second or third.
  const ends = labelled.length > 1 ? [labelled[0]!, labelled[labelled.length - 1]!] : labelled;
  const octave = ends.length > 1 ? (centerOf(ends[1]!) - centerOf(ends[0]!)) / (labelled.length - 1) : Infinity;
  const step = Math.max(1, Math.ceil((text.width('500', small) + small) / octave));
  const between = labelled.filter((center, index) => index % step === 0 && !ends.includes(center));
  scaleLabels(text, [...ends, ...between], centerOf, formatBand, bottom + 4, small, 0.6);
}

/** A painter for every display type. */
export interface AudioMeterPainter {
  paint(frame: AudioMeterFrame, snapshot: AudioMeterDisplaySnapshot, palette: AudioMeterPalette): void;
}

/** The labels of a scale that runs across: its two ends, and between them each that stands clear of its neighbours by `gap` em. `marks` starts with the ends. */
function scaleLabels(
  text: FrameText,
  marks: readonly number[],
  positionOf: (mark: number) => number,
  label: (mark: number) => string,
  y: number,
  px: number,
  gap = 1,
): void {
  marks.forEach((mark, index) => text.write(label(mark), positionOf(mark), y, {px, align: index === 0 ? 'left' : index === 1 ? 'right' : 'center', gap}));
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
 * tall one stands them upright in the middle with the scale at their left. A
 * frame without room for all of it gives up the scale's figures first.
 */
export function paintPeakMeter(frame: AudioMeterFrame, snapshot: AudioMeterPeakSnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent);
  const small = fontPx(8, extent);
  const readout = fontPx(9, extent);
  const inner = width - 2 * pad;
  const channels = snapshot.channels.length > 0 ? snapshot.channels : [{label: 'M' as const, peakDbfs: -Infinity, holdDbfs: -Infinity, clip: false}];
  const count = channels.length;
  const lamp = 8;
  const dangerOn = palette.theme === 'color' ? palette.danger : palette.foreground;
  const top = pad + lamp + 4 + readout + 6;
  const bottom = height - pad - small - 4;
  if (width >= height * 1.4 || bottom - top < LEAST_UPRIGHT) {
    const captionWidth = Math.round(small * 1.8);
    const readoutWidth = Math.round(readout * 3.4);
    // Where the bars would get no more than the figure beside them, they take its place.
    const valued = inner - captionWidth - readoutWidth - lamp - 10 >= 28;
    const left = pad + captionWidth;
    const right = width - pad - lamp - 5 - (valued ? readoutWidth + 5 : 0);
    const span = Math.max(1, right - left);
    const scaled = count * 6 + (count - 1) * 3 + 4 + small <= height - 2;
    const barHeight = Math.max(6, Math.min(24, Math.round((height - 2 * pad - (scaled ? small + 6 : 0)) / (count * 1.35))));
    const gap = Math.max(3, Math.round(barHeight * 0.3));
    const groupTop = (height - count * barHeight - (count - 1) * gap - (scaled ? 4 + small : 0)) / 2;
    channels.forEach((channel, index) => {
      const y = groupTop + index * (barHeight + gap);
      paintLadder(context, palette, {x: left, y, width: span, height: barHeight}, 'across', peakPlace(channel.peakDbfs), peakRung(palette), peakPlace(channel.holdDbfs));
      paintLamp(context, palette, right + 5, y + (barHeight - lamp) / 2, lamp, channel.clip, dangerOn);
      if (valued) {
        text.write(formatDb(channel.holdDbfs), width - pad, y + barHeight / 2, {
          px: readout, align: 'right', baseline: 'middle', color: css(channel.clip && palette.theme === 'color' ? palette.danger : palette.foreground),
        });
      }
      text.write(channel.label, left - 5, y + barHeight / 2, {px: small, align: 'right', baseline: 'middle'});
    });
    if (!scaled) return;
    const scaleTop = groupTop + count * barHeight + (count - 1) * gap;
    const xOf = (decibels: number): number => left + (1 - clamp01(-decibels / 60)) * span;
    context.strokeStyle = css(palette.line);
    context.lineWidth = 1;
    context.beginPath();
    for (const mark of PEAK_MARKS) {
      const x = Math.round(xOf(mark)) + 0.5;
      context.moveTo(x, scaleTop);
      context.lineTo(x, scaleTop + 3);
    }
    context.stroke();
    scaleLabels(text, [-60, 0, -48, -36, -24, -18, -12, -6, -3], xOf, (mark) => String(-mark), scaleTop + 4, small);
    return;
  }

  // Tall: lamps and held values on top, the bars upright in the middle, captions under them.
  const tall = bottom - top;
  const barWidth = Math.max(6, Math.min(28, Math.round(width * 0.13)));
  const gap = Math.max(4, Math.round(barWidth * 0.4));
  const columnWidth = Math.max(barWidth, text.width('-60.0', readout));
  const columnsWidth = count * columnWidth + (count - 1) * gap;
  const scaleWidth = Math.round(small * 2.4) + 6;
  const scaled = scaleWidth + columnsWidth <= inner;
  const groupLeft = (width - columnsWidth - (scaled ? scaleWidth : 0)) / 2 + (scaled ? scaleWidth : 0);
  if (scaled) {
    const yOf = (decibels: number): number => top + clamp01(-decibels / 60) * tall;
    context.strokeStyle = css(palette.line);
    context.lineWidth = 1;
    context.beginPath();
    for (const mark of PEAK_MARKS) {
      const y = Math.round(yOf(mark)) + 0.5;
      context.moveTo(groupLeft - 4, y);
      context.lineTo(groupLeft, y);
    }
    context.stroke();
    for (const mark of [0, -60, -6, -12, -18, -24, -36, -48]) {
      text.write(String(-mark), groupLeft - 6, yOf(mark), {px: small, align: 'right', baseline: 'middle'});
    }
  }
  channels.forEach((channel, index) => {
    const center = groupLeft + index * (columnWidth + gap) + columnWidth / 2;
    paintLadder(context, palette, {x: center - barWidth / 2, y: top, width: barWidth, height: tall}, 'up', peakPlace(channel.peakDbfs), peakRung(palette), peakPlace(channel.holdDbfs));
    paintLamp(context, palette, center - lamp / 2, pad, lamp, channel.clip, dangerOn);
    text.write(formatDb(channel.holdDbfs), center, pad + lamp + 4, {px: readout, align: 'center', color: css(palette.foreground), gap: 0.3});
    text.write(channel.label, center, bottom + 4, {px: small, align: 'center'});
  });
}

const HISTORY_MARKS = [0, -10, -20, -30, -40, -50];

/**
 * Paint loudness over time (DEC-164): the short-term curve in ink over the
 * momentary one, newest at the right on a 0 to -50 LUFS scale, the integrated
 * loudness as a muted line across, and the readings — integrated large, then the
 * range, momentary and short-term — at the left of a wide frame or above the
 * plot in a tall one, on as many lines as they need. A frame too small for
 * the plot keeps the readings.
 */
export function paintLoudnessHistory(frame: AudioMeterFrame, snapshot: AudioMeterHistorySnapshot, palette: AudioMeterPalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent);
  const small = fontPx(8, extent);
  const inner = width - 2 * pad;
  const figures = Math.round(small * 2.4);
  const integrated = `${formatDb(snapshot.integrated)} LUFS`;
  const lines = [
    `LRA ${snapshot.range.toFixed(1)} LU`,
    `M ${formatDb(snapshot.momentary)}`,
    `S ${formatDb(snapshot.shortTerm)}`,
  ];
  // The readings from (x, y) down: the integrated loudness large, without its unit rather than cut, and the lines under it.
  const read = (x: number, y: number, valueSize: number, lead: number, under: readonly string[], align: 'left' | 'center'): void => {
    const setting = {px: valueSize, align, color: css(palette.foreground)};
    if (!text.write(integrated, x, y, setting)) text.write(formatDb(snapshot.integrated), x, y, setting);
    under.forEach((line, index) => text.write(line, x, y + valueSize + lead + index * (small + 3), {px: small, align}));
  };
  let plot: {left: number; top: number; right: number; bottom: number};
  let scaled = true;
  if (width >= height * 1.4) {
    // A narrow frame gives the readings the width they need and the plot the rest.
    const column = width >= 200 ? Math.max(96, Math.min(200, Math.round(width * 0.26))) : Math.ceil(text.width(LOUDNESS_SAMPLE, 11)) + 8;
    const valueSize = text.fit(LOUDNESS_SAMPLE, inner, Math.max(11, Math.min(30, Math.round(height * 0.2), Math.floor((column - 8) / 6.2))));
    const room = width - 2 * pad - column;
    const plotted = room >= 40;
    scaled = room - figures >= 60;
    const full = small + 4 + valueSize + 6 + lines.length * (small + 3) <= height - 2 * pad;
    const lead = full ? 6 : 3;
    const under = full ? lines : lines.slice(0, Math.max(0, Math.floor((height - 2 * pad - valueSize - lead + 3) / (small + 3))));
    const block = full ? small + 4 + valueSize + lead + lines.length * (small + 3) : valueSize + (under.length ? lead + under.length * (small + 3) - 3 : 0);
    let y = (height - block) / 2;
    const [x, align] = plotted ? [pad, 'left'] as const : [width / 2, 'center'] as const;
    if (full && text.write('INTEGRATED', x, y, {px: small, align})) y += small + 4;
    read(x, y, valueSize, lead, under, align);
    if (!plotted) return;
    plot = {left: pad + column + (scaled ? figures : 0), top: pad, right: width - pad, bottom: height - pad};
  } else {
    const valueSize = text.fit(LOUDNESS_SAMPLE, inner, Math.max(11, Math.min(26, Math.round(width * 0.1))));
    // On one line where they fit, and on more in a narrower frame while the plot keeps half of the height.
    const most = Math.max(1, Math.floor((height / 2 - pad - valueSize - 4) / (small + 3)));
    const rows: string[] = [];
    for (const line of lines) {
      const joined = `${rows[rows.length - 1]} · ${line}`;
      if (rows.length > 0 && text.width(joined, small) <= inner) rows[rows.length - 1] = joined;
      else if (rows.length < most) rows.push(line);
    }
    const block = valueSize + 4 + rows.length * (small + 3);
    const plotTop = pad + block + 5;
    const plotted = height - pad - plotTop >= 24;
    read(width / 2, plotted ? pad : (height - block + 3) / 2, valueSize, 4, rows, 'center');
    if (!plotted) return;
    plot = {left: pad + figures, top: plotTop, right: width - pad, bottom: height - pad};
  }
  const plotWidth = Math.max(1, plot.right - plot.left);
  const plotHeight = Math.max(1, plot.bottom - plot.top);
  const yOf = (lufs: number): number => plot.top + clamp01(-lufs / 50) * plotHeight;
  // The scale: dots at each mark, its depth at the plot's left.
  drawPlotGrid(context, HISTORY_MARKS.map((mark): PlotLine => [plot.left, yOf(mark), plot.right, yOf(mark)]), css(palette.line));
  let previous = -Infinity;
  for (const mark of scaled ? HISTORY_MARKS : []) {
    const y = Math.round(yOf(mark)) + 0.5;
    if (y - previous < small * 1.3) continue;
    if (text.write(String(Math.abs(mark)), plot.left - 4, y, {px: small, align: 'right', baseline: 'middle'})) previous = y;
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
    // Named at the left: the newest value's square is at the right, and the two meet on a steady passage.
    text.write('I', plot.left + 2, y - 1, {px: small, baseline: 'bottom', color: css(palette.theme === 'color' ? palette.warning : palette.muted)});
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
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent);
  const small = fontPx(8, extent);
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

  // Beside a scale in a strip; a strip too narrow for a scale is the note's alone.
  const scaled = scaleWidth >= 28;
  text.write(heard ? snapshot.note : '—', strip && scaled ? noteWidth / 2 : width / 2, strip ? (height - noteSize) / 2 : top, {
    px: noteSize, align: 'center', color: css(heard ? palette.foreground : palette.muted),
  });
  if (!scaled) return;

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
    drawPlayhead(context, xOf(snapshot.cents), Math.max(0, scaleTop - 5), scaleTop + tick, css(color));
  }
  scaleLabels(text, [-50, 50, 0, -25, 25], xOf, (cents) => (cents > 0 ? `+${cents}` : String(cents)), scaleTop + tick + 3, small);
  if (heard && (!strip || detailsWidth)) {
    const cents = Math.round(snapshot.cents);
    const x = strip ? width - detailsWidth / 2 : width / 2;
    const y = strip ? (height - small) / 2 : scaleTop + tick + 3 + small + 4;
    const setting = {px: small, align: 'center', color: css(inTune ? palette.foreground : palette.muted)} as const;
    const hz = `${snapshot.hz!.toFixed(1)} Hz`;
    if (!text.write(`${hz} · ${cents > 0 ? '+' : ''}${cents}¢`, x, y, setting)) text.write(hz, x, y, setting);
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
  text: FrameText,
  small: number,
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
  if (half >= 16) {
    const setting = {px: small, align: 'center', baseline: 'middle'} as const;
    text.write('L', centerX - half * 0.5 - 8, centerY - half * 0.5 - 8, setting);
    text.write('R', centerX + half * 0.5 + 8, centerY - half * 0.5 - 8, setting);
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
  text: FrameText,
  layout: {left: number; top: number; width: number; bar: number; small: number},
  caption: string,
  valueText: string,
  value: number,
  from: number,
  color: string,
): void {
  const {left, top, width, bar, small} = layout;
  text.write(valueText, left + width, top, {px: small, align: 'right', color: css(palette.foreground)});
  text.write(caption, left, top, {px: small});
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
 * correlation and balance bars under the diamond. The diamond comes first: a
 * frame without room for the bars has none.
 */
export function paintStereometer(
  frame: AudioMeterFrame,
  snapshot: AudioMeterStereometerSnapshot,
  palette: AudioMeterPalette,
): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  const text = frameText(frame, palette);
  const extent = Math.min(width, height);
  const pad = insetOf(extent) + 2;
  const small = fontPx(8, extent);
  const correlation = clamp11(snapshot.correlation);
  const correlationColor = css(palette.theme === 'color' && correlation < 0 ? palette.danger : palette.foreground);
  const correlationText = `${correlation >= 0 ? '+' : ''}${correlation.toFixed(2)}`;
  const balance = clamp11(snapshot.balance ?? 0);
  const fieldWidth = clamp01(snapshot.width ?? 0);
  const aspect = width / height;

  if (aspect >= 1.9 && width >= 240) {
    // Wide: the diamond at the left, the field across the rest.
    const side = Math.max(8, height - pad * 2);
    paintGoniometer(context, snapshot, palette, pad + side / 2, height / 2, side / 2, text, small);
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
      rows.forEach(([caption, valueText, value, from, color], index) => {
        const layout = {left: left + index * (column + gap), top: (height - row) / 2, width: column, bar, small};
        paintFieldBar(context, palette, text, layout, caption, valueText, value, from, color);
      });
      return;
    }
    const plotRoom = height - 2 * pad - rowsHeight - rowGap * 2;
    const history = snapshot.history;
    const withHistory = history !== undefined && plotRoom >= 24;
    let y = withHistory ? pad : (height - rowsHeight) / 2;
    for (const [caption, valueText, value, from, color] of rows) {
      paintFieldBar(context, palette, text, {left, top: y, width: panelWidth, bar, small}, caption, valueText, value, from, color);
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
      text.write('+1', left + 3, plotTop + 2, {px: small});
      text.write('-1', left + 3, plotBottom - 2, {px: small, baseline: 'bottom'});
    }
    return;
  }

  if (aspect < 1.2) {
    // Tall: the diamond on top, the correlation and balance bars under it.
    const bar = Math.max(4, Math.min(10, Math.round(width * 0.04)));
    const row = small + 3 + bar;
    const rowGap = 6;
    const barsHeight = (count: number): number => count && 10 + count * row + (count - 1) * rowGap;
    const bars = [2, 1].find((count) => height - 2 * pad - barsHeight(count) >= 24) ?? 0;
    const side = Math.max(8, Math.min(width - 2 * pad, height - 2 * pad - barsHeight(bars)));
    const top = (height - side - barsHeight(bars)) / 2;
    paintGoniometer(context, snapshot, palette, width / 2, top + side / 2, side / 2, text, small);
    const barWidth = Math.min(width - 2 * pad, Math.max(40, side * 1.2));
    const layout = {left: (width - barWidth) / 2, top: top + side + 10, width: barWidth, bar, small};
    if (bars > 0) paintFieldBar(context, palette, text, layout, 'CORR', correlationText, correlation, -1, correlationColor);
    if (bars > 1) paintFieldBar(context, palette, text, {...layout, top: layout.top + row + rowGap}, 'BAL', balanceText(balance), balance, -1, css(palette.foreground));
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
  paintGoniometer(context, snapshot, palette, centerX, centerY, half, text, small);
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
  // A bar too short for the figures at both of its ends has none.
  if (side - 8 < small) return;
  for (const [mark, label] of [[1, '+1'], [-1, '-1'], [0, '0']] as const) {
    const y = barMiddle - mark * (barBottom - barTop) / 2;
    text.write(label, barX + barWidth + 3, Math.max(barTop + 4, Math.min(barBottom - 4, y)), {px: small, baseline: 'middle'});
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
