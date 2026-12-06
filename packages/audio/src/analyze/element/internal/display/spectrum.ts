// What <audio-spectrum> draws (DEC-158): `curve`, the spectrum on a
// logarithmic frequency axis with the held peaks dashed over it, and
// `readout`, the strongest frequency, its level and the spectral centroid.

import type {CanvasStageFrame} from '@webmusic/ui/stage';
import {fontPx, formatDb, formatHz, insetOf, paintReadouts} from '../../../render/draw';
import {css, hueColor, mix, type AnalyzePalette} from '../../../render/palette';
import type {AnalyzeDisplay, AnalyzeDisplaySpec} from './display-element';

/** A frequency-domain snapshot. Values are the analyser's bins in dB. */
export interface SpectrumAnalyzerFrame {
  bins: ArrayLike<number>;
  sampleRate: number;
  fftSize: number;
  minDb: number;
  maxDb: number;
}

export interface SpectrumDisplayState {
  frame?: SpectrumAnalyzerFrame;
  /** The held maximum of each bin, in dB, while peak hold is on. */
  held?: ArrayLike<number>;
  minFrequency: number;
  maxFrequency: number;
}

/** The types `<audio-spectrum>` draws, the first the default. */
export const SPECTRUM_TYPES = ['curve', 'readout'] as const;
export type SpectrumDisplayType = typeof SPECTRUM_TYPES[number];

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** The frequencies drawn: the state's, inside what the frame's sample rate can carry. */
export function spectrumRange(state: SpectrumDisplayState): {min: number; max: number} {
  const nyquist = state.frame ? state.frame.sampleRate / 2 : 20_000;
  const min = clamp(Number.isFinite(state.minFrequency) ? state.minFrequency : 20, 1, Math.max(1, nyquist));
  const max = clamp(Number.isFinite(state.maxFrequency) ? state.maxFrequency : nyquist, min + 1, Math.max(min + 1, nyquist));
  return {min, max};
}

/** What the readout reads: the strongest bin in range, refined between its neighbours, and the power-weighted centroid. */
export interface SpectrumReading {
  peakHz: number;
  peakDb: number;
  centroidHz: number;
}

export function readSpectrum(state: SpectrumDisplayState): SpectrumReading | undefined {
  const frame = state.frame;
  if (!frame || frame.bins.length < 3 || frame.fftSize <= 0 || frame.sampleRate <= 0) return undefined;
  const {min, max} = spectrumRange(state);
  const hzPerBin = frame.sampleRate / frame.fftSize;
  const first = clamp(Math.ceil(min / hzPerBin), 1, frame.bins.length - 2);
  const last = clamp(Math.floor(max / hzPerBin), first, frame.bins.length - 2);
  let best = -1;
  let bestDb = -Infinity;
  let power = 0;
  let weighted = 0;
  for (let index = first; index <= last; index += 1) {
    const db = frame.bins[index]!;
    if (!Number.isFinite(db)) continue;
    if (db > bestDb) { bestDb = db; best = index; }
    const linear = 10 ** (db / 10);
    power += linear;
    weighted += linear * index * hzPerBin;
  }
  // Nothing over the floor: silence has no peak.
  if (best < 0 || bestDb <= frame.minDb + 1 || power <= 0) return undefined;
  const a = frame.bins[best - 1]!;
  const b = frame.bins[best]!;
  const c = frame.bins[best + 1]!;
  const curve = a - 2 * b + c;
  const shift = Number.isFinite(curve) && curve < 0 ? clamp(0.5 * (a - c) / curve, -0.5, 0.5) : 0;
  return {
    peakHz: (best + shift) * hzPerBin,
    peakDb: Number.isFinite(curve) && curve < 0 ? b - 0.25 * (a - c) * shift : b,
    centroidHz: weighted / power,
  };
}

function describe(state: SpectrumDisplayState): string {
  const reading = readSpectrum(state);
  if (!reading) return 'no signal';
  const peak = formatHz(reading.peakHz);
  const centroid = formatHz(reading.centroidHz);
  return `peak ${peak.value} ${peak.unit} at ${formatDb(reading.peakDb)} dB, centroid ${centroid.value} ${centroid.unit}`;
}

const GRID_HZ = [20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000];
const label = (hz: number): string => (hz >= 1_000 ? `${hz / 1_000}k` : String(hz));

/** The level of `bins` over one column of the axis: the loudest bin under it, or between two bins the line joining them. */
function levelAt(bins: ArrayLike<number>, from: number, to: number): number {
  const count = bins.length;
  if (to - from < 1) {
    const at = clamp((from + to) / 2, 0, count - 1);
    const low = Math.floor(at);
    const high = Math.min(count - 1, low + 1);
    const a = bins[low]!;
    const b = bins[high]!;
    return Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * (at - low) : Number.isFinite(a) ? a : b;
  }
  let peak = -Infinity;
  for (let index = Math.max(0, Math.floor(from)); index <= Math.min(count - 1, Math.ceil(to)); index += 1) {
    const db = bins[index]!;
    if (Number.isFinite(db) && db > peak) peak = db;
  }
  return peak;
}

function paintCurve(frame: CanvasStageFrame, state: SpectrumDisplayState, palette: AnalyzePalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  context.clearRect(0, 0, width, height);
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const {min, max} = spectrumRange(state);
  const source = state.frame;
  const floor = source?.minDb ?? -100;
  const ceiling = source && source.maxDb > floor ? source.maxDb : floor + 70;
  context.font = `${small}px ${palette.fontFamily}`;
  const labelled = width >= 160 && height >= 48;
  const dbMarks: number[] = [];
  for (let db = Math.ceil(floor / 20) * 20; db <= ceiling; db += 20) dbMarks.push(db);
  let gutter = 0;
  if (labelled) {
    for (const db of dbMarks) {
      const measured = context.measureText(String(db)).width;
      gutter = Math.max(gutter, Number.isFinite(measured) && measured > 0 ? measured : String(db).length * small * 0.6);
    }
    gutter += small * 0.6;
  }
  const left = pad + gutter;
  const right = width - pad;
  const top = pad;
  const bottom = height - pad - (labelled ? small * 1.5 : 0);
  const plotWidth = Math.max(1, right - left);
  const plotHeight = Math.max(1, bottom - top);
  const ratio = Math.log(max / min);
  const xOf = (hz: number): number => left + Math.log(hz / min) / ratio * plotWidth;
  const yOf = (db: number): number => bottom - clamp((db - floor) / (ceiling - floor), 0, 1) * plotHeight;
  // The grid: decades and their halves across, every 20 dB along.
  context.lineWidth = 1;
  context.strokeStyle = css(mix(palette.background, palette.grid, 0.7));
  for (const hz of GRID_HZ) {
    if (hz <= min || hz >= max) continue;
    const x = Math.round(xOf(hz)) + 0.5;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, bottom);
    context.stroke();
  }
  for (const db of dbMarks) {
    const y = Math.round(yOf(db)) + 0.5;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
  }
  if (labelled) {
    context.fillStyle = css(palette.muted);
    context.textBaseline = 'middle';
    context.textAlign = 'right';
    let previous = Infinity;
    for (const db of dbMarks) {
      const y = yOf(db);
      if (previous - y < small * 1.1) continue;
      context.fillText(String(db), left - small * 0.5, y);
      previous = y;
    }
    context.textBaseline = 'alphabetic';
    let last = -Infinity;
    const y = height - pad;
    for (const hz of GRID_HZ) {
      if (hz < min || hz > max) continue;
      const x = xOf(hz);
      const text = label(hz);
      const half = context.measureText(text).width / 2 || text.length * small * 0.3;
      if (x - half - last < small || x + half > right + 1 || x - half < left - 1) continue;
      context.textAlign = 'center';
      context.fillText(text, x, y);
      last = x + half;
    }
  }
  if (!source) return;
  const toBin = source.fftSize / source.sampleRate;
  const columns = Math.max(1, Math.round(plotWidth));
  const trace = (bins: ArrayLike<number>): Array<[number, number]> => {
    const points: Array<[number, number]> = [];
    for (let column = 0; column <= columns; column += 1) {
      const from = min * Math.exp(ratio * column / columns) * toBin;
      const to = min * Math.exp(ratio * (column + 1) / columns) * toBin;
      const db = levelAt(bins, from, to);
      points.push([left + column / columns * plotWidth, yOf(Number.isFinite(db) ? db : floor)]);
    }
    return points;
  };
  const paint: string | CanvasGradient = palette.theme === 'color'
    ? (() => {
      const gradient = context.createLinearGradient(left, 0, right, 0);
      for (const stop of [0, 0.25, 0.5, 0.75, 1]) gradient.addColorStop(stop, hueColor(palette, stop));
      return gradient;
    })()
    : css(palette.ink);
  const points = trace(source.bins);
  // The body under the curve, faint, then the curve.
  context.beginPath();
  context.moveTo(left, bottom);
  for (const [x, y] of points) context.lineTo(x, y);
  context.lineTo(right, bottom);
  context.closePath();
  context.globalAlpha = palette.theme === 'color' ? 0.22 : 0.12;
  context.fillStyle = paint;
  context.fill();
  context.globalAlpha = 1;
  context.beginPath();
  points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
  context.strokeStyle = paint;
  context.lineWidth = 1.5;
  context.stroke();
  if (state.held && state.held.length === source.bins.length) {
    context.beginPath();
    trace(state.held).forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
    context.strokeStyle = css(palette.marker);
    context.lineWidth = 1;
    context.setLineDash([3, 3]);
    context.stroke();
    context.setLineDash([]);
  }
}

export const SPECTRUM_DISPLAYS: Record<SpectrumDisplayType, AnalyzeDisplay<SpectrumDisplayState>> = {
  curve: {label: 'Spectrum', aspect: 2.6, describe, paint: paintCurve},
  readout: {
    label: 'Spectrum readout',
    aspect: 3,
    describe,
    paint(frame, state, palette) {
      const reading = readSpectrum(state);
      const {min, max} = spectrumRange(state);
      const peak = formatHz(reading?.peakHz);
      const centroid = formatHz(reading?.centroidHz);
      const hue = (hz: number): string => hueColor(palette, Math.log(hz / min) / Math.log(max / min));
      paintReadouts(frame, [
        {term: 'Peak', value: peak.value, unit: peak.unit, sample: '00.00',
          ...(reading && palette.theme === 'color' ? {color: hue(reading.peakHz)} : {})},
        {term: 'Level', value: formatDb(reading?.peakDb), unit: 'dB', sample: '-000.0'},
        {term: 'Centroid', value: centroid.value, unit: centroid.unit, sample: '00.00',
          ...(reading && palette.theme === 'color' ? {color: hue(reading.centroidHz)} : {})},
      ], palette);
    },
  },
};

/** `<audio-spectrum>`'s frame (DEC-158): its tokens read as before, the curve in the trace token, held peaks in the peak token, the grid in its own. */
export const SPECTRUM_SPEC: AnalyzeDisplaySpec<SpectrumDisplayState> = {
  tag: 'audio-spectrum',
  parts: {frame: 'audio-spectrum-frame', palette: 'audio-spectrum-palette', stage: 'audio-spectrum-stage'},
  legacyHeight: '--wm-spectrum-height',
  probe: 'color:var(--wm-spectrum-trace,var(--wm-spectrum-foreground,var(--wm-foreground,light-dark(#111,#eee))));' +
    'caret-color:var(--wm-spectrum-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    'border-top-color:var(--wm-spectrum-grid,var(--wm-border,light-dark(#d8d8d8,#333)));' +
    'text-decoration-color:var(--wm-spectrum-peak,var(--wm-spectrum-muted,var(--wm-foreground-muted,light-dark(#777,#aaa))));',
  types: SPECTRUM_DISPLAYS,
};
