// Every Audio Analyze display in a frame of any size (DEC-163): what it writes is whole and clear of the rest, and what matters most stays.
import {describe, expect, it} from 'vitest';
import {LiveScrollBuffer} from '../../src/core/live-scroll';
import {LEVEL_DISPLAYS, type LevelDisplayState} from '../../src/analyze/element/internal/display/level';
import {OSCILLOSCOPE_DISPLAYS, type OscilloscopeDisplayState} from '../../src/analyze/element/internal/display/oscilloscope';
import {SPECTRUM_DISPLAYS, type SpectrumDisplayState} from '../../src/analyze/element/internal/display/spectrum';
import {TRANSIENT_DISPLAYS, type TransientDisplayState} from '../../src/analyze/element/internal/display/transient';
import type {AudioMeterDisplaySnapshot, AudioMeterLoudnessSnapshot} from '../../src/analyze/headless/meter-display';
import {defaultAudioMeterPalette, paintAudioMeterDisplay} from '../../src/analyze/render/meter-display';
import {cutBy, paintedFrame, type PaintedFrame} from './canvas-recorder';

const mono = defaultAudioMeterPalette('mono');
const NONE = -Infinity;

/** The canvases of hosts from 70 px wide and 22 px high up, wide, square and tall. */
const FRAMES = [48, 60, 80, 99, 120, 139, 169, 181, 200, 219, 300, 644, 900].flatMap((width) =>
  [20, 27, 33, 44, 52, 65, 72, 88, 110, 144, 219, 320, 480].map((height) => [width, height] as const));

const faults = (paint: (context: CanvasRenderingContext2D, width: number, height: number) => void): string[] =>
  FRAMES.flatMap(([width, height]) => cutBy(paintedFrame((context) => paint(context, width, height)), width, height).map((fault) => `${width}x${height} ${fault}`));

function rows(count: number, value: (row: number, column: number) => number): LiveScrollBuffer {
  const buffer = new LiveScrollBuffer({rows: count, windowSeconds: 1, columnsPerSecond: 40});
  for (let column = 0; column < 40; column += 1) buffer.push(column / 40, Float32Array.from({length: count}, (_, row) => value(row, column)));
  return buffer;
}

const at = {time: 0, silent: false};
const loudness: AudioMeterLoudnessSnapshot = {
  ...at, type: 'loudness', mode: 'momentary', value: -19.9, unit: 'LUFS', peakDbfs: -6, peakHoldDbfs: -3, stereo: true,
};
const OCTAVES = [31.5, 63, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000];
const rta = (centers: number[]): AudioMeterDisplaySnapshot => ({
  ...at, type: 'rta', resolution: 'octave', centers, levels: Float32Array.from(centers, () => -40), holds: Float32Array.from(centers, () => -30), ceilingDb: -20, floorDb: -80,
});
const history: AudioMeterDisplaySnapshot = {
  ...at, type: 'history', stereo: true, momentary: -18.4, shortTerm: -19.2, integrated: -20.3, range: 6.4, history: rows(2, (row, column) => -20 - row * 2 - column % 5),
};
const stereometer: AudioMeterDisplaySnapshot = {
  ...at, type: 'stereometer', stereo: true, left: new Float32Array(64).fill(0.3), right: new Float32Array(64).fill(-0.2),
  correlation: -0.42, balance: -0.33, width: 0.4, gain: 1, hue: 0.3, history: rows(2, (_, column) => Math.sin(column)),
};

/** Each display with a usual reading, and with the longest and the empty ones. */
const METERS: [string, AudioMeterDisplaySnapshot][] = [
  ['vu', {...at, type: 'vu', vu: -3, deflection: 0.5, hold: 0.6, referenceDbfs: -18, peakDbfs: -8, peakLit: true, clipLit: false}],
  ['ppm', {...at, type: 'ppm', referenceDbfs: -18, stereo: true, channels: [{label: 'L', dbfs: -18, deflection: 0.54}, {label: 'R', dbfs: -24, deflection: 0.31}]}],
  ['loudness', loudness],
  ['loudness of a mono source in RMS', {...loudness, mode: 'rms-fast', unit: 'dB', value: -100.2, stereo: false}],
  ['loudness of silence', {...loudness, value: NONE, peakDbfs: NONE, peakHoldDbfs: NONE}],
  ['peak', {...at, type: 'peak', stereo: true, channels: [{label: 'L', peakDbfs: -6.2, holdDbfs: -3.1, clip: false}, {label: 'R', peakDbfs: -112.5, holdDbfs: -109.4, clip: true}]}],
  ['peak of one channel', {...at, type: 'peak', stereo: false, channels: [{label: 'M', peakDbfs: NONE, holdDbfs: NONE, clip: false}]}],
  ['history', history],
  ['history of a wide range', {...history, momentary: -118.4, shortTerm: -119.2, integrated: -102.3, range: 116.4}],
  ['rta', rta(OCTAVES)],
  ['rta of two bands', rta([500, 1_000])],
  ['stereometer', stereometer],
  ['tuner', {...at, type: 'tuner', hz: 1442.5, note: 'F♯6', midi: 90, cents: -49.6, clarity: 0.97, live: true}],
];

const levels = Array.from({length: 64}, (_, index) => ({rmsDbfs: -25.6 - index % 7, peakDbfs: -18.3}));
const level: LevelDisplayState = {sample: levels[0]!, heldPeakDbfs: -8.5, history: levels, thresholdDbfs: -12};
const tone = Float32Array.from({length: 1024}, (_, index) => 0.4 * Math.sin(index / 5));
const oscilloscope: OscilloscopeDisplayState = {
  trace: {samples: tone, timebaseMs: 10, triggered: true, silent: false}, window: tone, sampleRate: 48_000, timebaseMs: 10, triggerLevel: 0, triggerEdge: 'rising',
};
const spectrum: SpectrumDisplayState = {
  frame: {bins: Float32Array.from({length: 1024}, (_, bin) => (bin === 100 ? -32 : -80)), sampleRate: 48_000, fftSize: 2048, minDb: -100, maxDb: -30}, minFrequency: 20, maxFrequency: 20_000,
};
const hits = Array.from({length: 64}, (_, index) => ({strength: 0.3, hit: index % 20 === 0}));
const transient: TransientDisplayState = {sample: hits[1]!, history: hits, threshold: 0.5, hitCount: 1234, lastIntervalMs: 1250};

/** Each tool's displays with a usual reading, and with one wider than usual or none. */
const TOOLS: [string, (context: CanvasRenderingContext2D, width: number, height: number) => void][] = [
  ...Object.entries(LEVEL_DISPLAYS).flatMap(([type, display]) => [
    [`audio-level ${type}`, (context, width, height) => display.paint({context, width, height}, level, mono)],
    [`audio-level ${type} near silence`, (context, width, height) => display.paint({context, width, height}, {...level, sample: {rmsDbfs: -120.3, peakDbfs: -100.1}, heldPeakDbfs: -100.1}, mono)],
  ] as typeof TOOLS),
  ...Object.entries(SPECTRUM_DISPLAYS).flatMap(([type, display]) => [
    [`audio-spectrum ${type}`, (context, width, height) => display.paint({context, width, height}, spectrum, mono)],
    [`audio-spectrum ${type} of nothing`, (context, width, height) => display.paint({context, width, height}, {minFrequency: 20, maxFrequency: 20_000}, mono)],
  ] as typeof TOOLS),
  ...Object.entries(TRANSIENT_DISPLAYS).flatMap(([type, display]) => [
    [`audio-transient ${type}`, (context, width, height) => display.paint({context, width, height}, transient, mono)],
    [`audio-transient ${type} after a long time`, (context, width, height) => display.paint({context, width, height}, {...transient, hitCount: 1234567, lastIntervalMs: 123456}, mono)],
  ] as typeof TOOLS),
  ...Object.entries(OSCILLOSCOPE_DISPLAYS).map(([type, display]): typeof TOOLS[number] => [
    `audio-oscilloscope ${type}`, (context, width, height) => display.paint({context, width, height}, oscilloscope, mono),
  ]),
];

describe('a frame of any size', () => {
  it.each(METERS)('holds a %s, its words whole and clear of each other', (_name, snapshot) => {
    expect(faults((context, width, height) => paintAudioMeterDisplay({context, width, height}, snapshot, mono))).toEqual([]);
  });

  it.each(TOOLS)('holds an %s, its words whole and clear of each other', (_name, paint) => {
    expect(faults(paint)).toEqual([]);
  });
});

const meter = (snapshot: AudioMeterDisplaySnapshot, width: number, height: number): PaintedFrame =>
  paintedFrame((context) => paintAudioMeterDisplay({context, width, height}, snapshot, mono));
const texts = (frame: PaintedFrame): string[] => frame.words.map((word) => word.text);

/** The bars that run across a frame, each a row of rungs, as [from, to]. */
function barsAcross({fills}: PaintedFrame): [number, number][] {
  const found = new Map<string, [number, number]>();
  for (const {x, y, width, height} of fills) {
    if (width > 2 || height < 3) continue;
    const bar = found.get(`${y}/${height}`) ?? [x, x + width];
    found.set(`${y}/${height}`, [Math.min(bar[0], x), Math.max(bar[1], x + width)]);
  }
  return [...found.values()].filter(([from, to]) => to - from > 20);
}

describe('a narrow loudness meter', () => {
  // The canvases of hosts 120, 160, 190, 202 and 240 px wide, at the height the element takes by itself and in a strip.
  it.each([[99, 33], [139, 52], [169, 65], [181, 71], [219, 88], [99, 30], [139, 30], [169, 30], [181, 30], [219, 30]])(
    'keeps its reading and two bars worth reading at %i x %i', (width, height) => {
      const frame = meter(loudness, width, height);
      const reading = frame.words.find((word) => word.text === '-19.9 LUFS')!;
      expect(reading.px).toBeGreaterThanOrEqual(11);
      const bars = barsAcross(frame);
      expect(bars).toHaveLength(2);
      for (const [from, to] of bars) {
        expect(to - from).toBeGreaterThanOrEqual(72);
        expect(from).toBeGreaterThanOrEqual(0);
        expect(to).toBeLessThanOrEqual(width);
      }
    });

  it('names its bars before it numbers their scale, and says which window it reads as far as there is room', () => {
    expect(texts(meter(loudness, 99, 33))).toEqual(['-19.9 LUFS', 'M']);
    expect(texts(meter(loudness, 139, 52))).toEqual(['-19.9 LUFS', 'M', 'PK', 'M']);
    expect(texts(meter(loudness, 169, 65))).toEqual(expect.arrayContaining(['-19.9 LUFS', 'M', 'PK', '50', '0']));
    expect(texts(meter(loudness, 169, 30))).toEqual(['-19.9 LUFS', 'M · 400 ms']);
  });
});

describe('the readings beside or over a loudness history', () => {
  it('stand on as many lines as the width of a tall frame needs, and the plot is under them', () => {
    const lines = (width: number): string[] => texts(meter(history, width, 320)).filter((text) => /[A-Z] /.test(text));
    expect(lines(69)).toEqual(['LRA 6.4 LU', 'M -18.4', 'S -19.2']);
    expect(lines(139)).toEqual(['LRA 6.4 LU · M -18.4', 'S -19.2']);
    expect(lines(219)).toEqual(['LRA 6.4 LU · M -18.4 · S -19.2']);
  });

  it('are what is left of a frame with no room for the plot', () => {
    const frame = meter(history, 99, 33);
    expect(texts(frame)).toEqual(['-20.3 LUFS', 'LRA 6.4 LU']);
    expect(frame.fills).toEqual([]);
  });
});

describe('the bands under an RTA', () => {
  it('are labelled octave by octave, or every second one, between the two ends', () => {
    const labels = (width: number, height: number): string[] => meter(rta(OCTAVES), width, height).words
      .filter((word) => /^(31\.5|\d+k?)$/.test(word.text) && word.text !== '0').sort((a, b) => a.left - b.left).map((word) => word.text);
    expect(labels(420, 140)).toEqual(['31.5', '63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']);
    expect(labels(219, 71)).toEqual(['31.5', '125', '500', '2k', '16k']);
  });
});

describe('a readout', () => {
  const words = (paint: typeof TOOLS[number][1], width: number, height: number): string[] => texts(paintedFrame((context) => paint(context, width, height)));
  const scope = TOOLS.find(([name]) => name === 'audio-oscilloscope readout')![1];
  const levelReadout = TOOLS.find(([name]) => name === 'audio-level readout')![1];

  it('shortens the names that are wider than their cells, and says every reading in 120 px', () => {
    expect(words(scope, 219, 59).filter((text) => /^[A-Z]/.test(text))).toEqual(['FREQUENCY', 'PEAK TO PEAK', 'RMS']);
    expect(words(scope, 169, 42).filter((text) => /^[A-Z]/.test(text))).toEqual(['FREQUENCY', 'P-P', 'RMS']);
    expect(words(scope, 99, 27).filter((text) => /^[A-Z]/.test(text))).toEqual(['FREQ', 'P-P', 'RMS']);
  });

  it('shortens a name before it touches the lines beside its cell, and writes it whole at every greater width', () => {
    const wide = Array.from({length: 200}, (_, step) => 119 + step);
    const from = (paint: typeof scope, name: string) => wide.map((width) => words(paint, width, 50).includes(name)).join().replace(/^(false,)*(true,?)+$/, 'once');
    for (const [paint, name] of [[levelReadout, 'PEAK HOLD'], [scope, 'PEAK TO PEAK']] as const) expect(from(paint, name)).toBe('once');
    expect(words(levelReadout, 181, 46)).toContain('HOLD');
    expect(words(levelReadout, 209, 56)).toContain('PEAK HOLD');
  });

  it('keeps the first readings in a frame too small to read them all', () => {
    expect(words(levelReadout, 99, 27)).toEqual(['RMS', '-25.6', ' dB', 'HOLD', '-8.5', ' dB']);
    expect(words(levelReadout, 60, 27)).toEqual(['RMS', '-25.6', ' dB']);
    expect(words(levelReadout, 60, 20)).toEqual(['-25.6']);
  });

  it('writes the term before its value in a frame too low for two lines', () => {
    const [term, value, unit] = paintedFrame((context) => levelReadout(context, 300, 20)).words;
    expect([term!.text, value!.text, unit!.text]).toEqual(['RMS', '-25.6', ' dB']);
    expect(term!.right).toBeLessThan(value!.left);
    expect(value!.bottom).toBeCloseTo(term!.bottom, 0);
  });
});
