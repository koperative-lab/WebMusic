// What <audio-oscilloscope> draws (DEC-158): `trace`, the trigger-aligned
// window on a graticule with the trigger level dashed across it, and
// `readout`, the window's frequency, peak-to-peak and RMS amplitude.

import type {CanvasStageFrame} from '@webmusic/ui/stage';
import {fontPx, formatHz, insetOf, paintReadouts} from '../../../render/draw';
import {css, hueColor, mix, type AnalyzePalette} from '../../../render/palette';
import type {AnalyzeDisplay, AnalyzeDisplaySpec} from './display-element';

export type OscilloscopeTriggerEdge = 'off' | 'rising' | 'falling';

/** A sampled, trigger-aligned time-domain window. The caller owns its signal. */
export interface OscilloscopeTrace {
  samples: ArrayLike<number>;
  timebaseMs: number;
  triggered: boolean;
  silent: boolean;
}

export interface OscilloscopeDisplayState {
  trace?: OscilloscopeTrace;
  /** The whole window the analyser gave, which the readout measures. */
  window?: ArrayLike<number>;
  sampleRate: number;
  timebaseMs: number;
  triggerLevel: number;
  triggerEdge: OscilloscopeTriggerEdge;
}

/** The types `<audio-oscilloscope>` draws, the first the default. */
export const OSCILLOSCOPE_TYPES = ['trace', 'readout'] as const;
export type OscilloscopeDisplayType = typeof OSCILLOSCOPE_TYPES[number];

/** What the readout reads from the analyser's window. */
export interface OscilloscopeReading {
  /** From the spacing of the rising crossings of the window's mean, when there are two or more. */
  frequencyHz?: number;
  peakToPeak: number;
  rms: number;
}

export function readOscilloscope(state: OscilloscopeDisplayState): OscilloscopeReading | undefined {
  const window = state.window;
  if (!window || window.length < 2) return undefined;
  let low = Infinity;
  let high = -Infinity;
  let sum = 0;
  let squares = 0;
  for (let index = 0; index < window.length; index += 1) {
    const sample = window[index]!;
    if (sample < low) low = sample;
    if (sample > high) high = sample;
    sum += sample;
    squares += sample * sample;
  }
  const mean = sum / window.length;
  const rms = Math.sqrt(squares / window.length);
  let first: number | undefined;
  let last = 0;
  let crossings = 0;
  if (rms > 1e-4 && state.sampleRate > 0) {
    for (let index = 1; index < window.length; index += 1) {
      const previous = window[index - 1]! - mean;
      const current = window[index]! - mean;
      if (previous < 0 && current >= 0) {
        const at = index - 1 + previous / (previous - current);
        first ??= at;
        last = at;
        crossings += 1;
      }
    }
  }
  return {
    ...(crossings >= 2 && first !== undefined && last > first ? {frequencyHz: (crossings - 1) * state.sampleRate / (last - first)} : {}),
    peakToPeak: high - low,
    rms,
  };
}

function describe(state: OscilloscopeDisplayState): string {
  const reading = readOscilloscope(state);
  if (!reading || !state.trace || state.trace.silent) return 'no signal';
  const frequency = formatHz(reading.frequencyHz);
  return `${reading.frequencyHz === undefined ? 'no period' : `${frequency.value} ${frequency.unit}`}, ` +
    `peak-to-peak ${reading.peakToPeak.toFixed(2)}, RMS ${reading.rms.toFixed(2)}` +
    `${state.triggerEdge !== 'off' && !state.trace.triggered ? ', not triggered' : ''}`;
}

const timeLabel = (ms: number): string => (ms >= 10 ? `${Math.round(ms)} ms` : `${ms.toFixed(1)} ms`);

function paintTrace(frame: CanvasStageFrame, state: OscilloscopeDisplayState, palette: AnalyzePalette): void {
  const {context, width, height} = frame;
  if (!(width > 0) || !(height > 0)) return;
  context.clearRect(0, 0, width, height);
  const pad = insetOf(height);
  const small = fontPx(8, height);
  const left = pad;
  const right = width - pad;
  const top = pad;
  const bottom = height - pad;
  const plotWidth = Math.max(1, right - left);
  const plotHeight = Math.max(1, bottom - top);
  const middle = top + plotHeight / 2;
  const yOf = (amplitude: number): number => middle - Math.max(-1, Math.min(1, amplitude)) * plotHeight / 2;
  // The graticule: as many divisions across as fit at the frame's proportion, four up.
  const across = Math.max(4, Math.min(10, Math.round(plotWidth / plotHeight * 4)));
  context.lineWidth = 1;
  context.strokeStyle = css(mix(palette.background, palette.grid, 0.6));
  for (let division = 1; division < across; division += 1) {
    const x = Math.round(left + division / across * plotWidth) + 0.5;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, bottom);
    context.stroke();
  }
  for (const amplitude of [0.5, -0.5]) {
    const y = Math.round(yOf(amplitude)) + 0.5;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
  }
  context.strokeStyle = css(palette.grid);
  context.beginPath();
  context.moveTo(left, Math.round(middle) + 0.5);
  context.lineTo(right, Math.round(middle) + 0.5);
  context.stroke();
  if (state.triggerEdge !== 'off') {
    const y = Math.round(yOf(state.triggerLevel)) + 0.5;
    context.strokeStyle = css(palette.marker);
    context.setLineDash([4, 3]);
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.setLineDash([]);
  }
  // The span of the window, inside its lower right corner.
  if (width >= 120 && height >= 40) {
    context.font = `${small}px ${palette.fontFamily}`;
    context.fillStyle = css(palette.muted);
    context.textAlign = 'right';
    context.textBaseline = 'alphabetic';
    context.fillText(timeLabel(state.trace?.timebaseMs ?? state.timebaseMs), right - small * 0.3, bottom - small * 0.4);
  }
  const samples = state.trace?.samples;
  if (!samples || samples.length < 2) return;
  context.beginPath();
  const last = samples.length - 1;
  // More samples than pixels: each column draws the span it covers.
  if (samples.length > plotWidth * 2) {
    const columns = Math.max(1, Math.round(plotWidth));
    for (let column = 0; column < columns; column += 1) {
      const from = Math.floor(column / columns * last);
      const to = Math.max(from + 1, Math.floor((column + 1) / columns * last));
      let low = Infinity;
      let high = -Infinity;
      for (let index = from; index <= Math.min(last, to); index += 1) {
        const sample = samples[index]!;
        if (sample < low) low = sample;
        if (sample > high) high = sample;
      }
      const x = left + column / columns * plotWidth;
      if (column === 0) context.moveTo(x, yOf(high));
      else context.lineTo(x, yOf(high));
      context.lineTo(x, yOf(low));
    }
  } else {
    for (let index = 0; index <= last; index += 1) {
      const x = left + index / last * plotWidth;
      const y = yOf(samples[index]!);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
  }
  context.strokeStyle = palette.theme === 'color' ? hueColor(palette, 0.45) : css(palette.ink);
  context.lineWidth = 1.5;
  context.lineJoin = 'round';
  context.stroke();
}

export const OSCILLOSCOPE_DISPLAYS: Record<OscilloscopeDisplayType, AnalyzeDisplay<OscilloscopeDisplayState>> = {
  trace: {label: 'Oscilloscope', aspect: 2.6, describe, paint: paintTrace},
  readout: {
    label: 'Oscilloscope readout',
    aspect: 3,
    describe,
    paint(frame, state, palette) {
      const reading = readOscilloscope(state);
      const frequency = formatHz(reading?.frequencyHz);
      const amount = (value: number | undefined): string => (value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(2));
      paintReadouts(frame, [
        {term: 'Frequency', value: frequency.value, unit: frequency.unit, sample: '00.00'},
        {term: 'Peak to peak', value: amount(reading?.peakToPeak), sample: '0.00'},
        {term: 'RMS', value: amount(reading?.rms), sample: '0.00'},
      ], palette);
    },
  },
};

/** `<audio-oscilloscope>`'s frame (DEC-158): its tokens read as before, the trace in the trace token, the trigger level in the axis token, the graticule in the grid token. */
export const OSCILLOSCOPE_SPEC: AnalyzeDisplaySpec<OscilloscopeDisplayState> = {
  tag: 'audio-oscilloscope',
  parts: {frame: 'audio-oscilloscope-frame', palette: 'audio-oscilloscope-palette', stage: 'audio-oscilloscope-stage'},
  legacyHeight: '--wm-oscilloscope-height',
  probe: 'color:var(--wm-oscilloscope-trace,var(--wm-oscilloscope-foreground,var(--wm-foreground,light-dark(#111,#eee))));' +
    'caret-color:var(--wm-oscilloscope-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)));' +
    'border-top-color:var(--wm-oscilloscope-grid,var(--wm-border,light-dark(#d8d8d8,#333)));' +
    'text-decoration-color:var(--wm-oscilloscope-axis,var(--wm-oscilloscope-muted,var(--wm-foreground-muted,light-dark(#777,#aaa))));',
  types: OSCILLOSCOPE_DISPLAYS,
};
