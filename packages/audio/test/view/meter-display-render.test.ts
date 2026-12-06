// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {LiveScrollBuffer} from '../../src/view/headless/live';
import type {
  AudioMeterDisplaySnapshot,
  AudioMeterLoudnessSnapshot,
  AudioMeterSpectrogramSnapshot,
  AudioMeterPpmSnapshot,
  AudioMeterRtaSnapshot,
  AudioMeterStereometerSnapshot,
  AudioMeterVuSnapshot,
} from '../../src/view/headless/meter-display';
import {
  createAudioMeterPainter,
  defaultAudioMeterPalette,
  meterHueColor,
  meterRampColor,
  paintAudioMeterDisplay,
  parseCssColor,
  type AudioMeterPalette,
} from '../../src/view/render/meter-display';

interface Call {
  name: string;
  args: unknown[];
}

interface FakeContext extends CanvasRenderingContext2D {
  calls: Call[];
}

/** A 2D context that records every call and property write. */
function fakeContext(canvas?: unknown, extra: Record<string, unknown> = {}): FakeContext {
  const calls: Call[] = [];
  const state: Record<string, unknown> = {canvas, ...extra};
  return new Proxy(state, {
    get(target, key) {
      if (key === 'calls') return calls;
      if (key === 'then') return undefined;
      if (key in target) return target[key as string];
      return (...args: unknown[]) => {
        calls.push({name: String(key), args});
        return undefined;
      };
    },
    set(target, key, value) {
      target[key as string] = value;
      calls.push({name: `set:${String(key)}`, args: [value]});
      return true;
    },
  }) as unknown as FakeContext;
}

function styles(context: FakeContext): string[] {
  return context.calls
    .filter((call) => call.name === 'set:fillStyle' || call.name === 'set:strokeStyle')
    .map((call) => String(call.args[0]));
}

function names(context: FakeContext): string[] {
  return context.calls.map((call) => call.name);
}

const mono = defaultAudioMeterPalette('mono');
const color = defaultAudioMeterPalette('color');
const ink = 'rgb(17,17,17)';

function vu(overrides: Partial<AudioMeterVuSnapshot> = {}): AudioMeterVuSnapshot {
  return {
    type: 'vu', time: 0, silent: false, vu: -3, deflection: 0.5, hold: 0.6,
    referenceDbfs: -18, peakDbfs: -8, peakLit: false, clipLit: false, ...overrides,
  };
}

function loudness(overrides: Partial<AudioMeterLoudnessSnapshot> = {}): AudioMeterLoudnessSnapshot {
  return {
    type: 'loudness', time: 0, silent: false, mode: 'momentary', value: -19.9, unit: 'LUFS',
    peakDbfs: -6, peakHoldDbfs: -3, stereo: true, ...overrides,
  };
}

function history(rows: number, columns: number, fill: (row: number, column: number) => number): LiveScrollBuffer {
  const buffer = new LiveScrollBuffer({rows, windowSeconds: 1, columnsPerSecond: columns});
  for (let column = 0; column < columns; column += 1) {
    buffer.push(column / columns, Float32Array.from({length: rows}, (_, row) => fill(row, column)));
  }
  return buffer;
}

const OCTAVES = [31.5, 63, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000];

function rta(overrides: Partial<AudioMeterRtaSnapshot> = {}): AudioMeterRtaSnapshot {
  return {
    type: 'rta', time: 0, silent: false, resolution: 'octave', centers: OCTAVES,
    levels: Float32Array.from(OCTAVES, (_, band) => -40 - band * 3),
    holds: Float32Array.from(OCTAVES, (_, band) => -34 - band * 3),
    ceilingDb: -20, floorDb: -80, ...overrides,
  };
}

function ppm(overrides: Partial<AudioMeterPpmSnapshot> = {}): AudioMeterPpmSnapshot {
  return {
    type: 'ppm', time: 0, silent: false, referenceDbfs: -18, stereo: true,
    channels: [{label: 'L', dbfs: -18, deflection: 0.54}, {label: 'R', dbfs: -24, deflection: 0.31}], ...overrides,
  };
}

function spectrogram(overrides: Partial<AudioMeterSpectrogramSnapshot> = {}): AudioMeterSpectrogramSnapshot {
  return {
    type: 'spectrogram', time: 0, silent: false, scale: 'log', minHz: 20, maxHz: 20_000,
    history: history(8, 6, (row, column) => (row === column ? 1 : 0)), ...overrides,
  };
}

function stereometer(overrides: Partial<AudioMeterStereometerSnapshot> = {}): AudioMeterStereometerSnapshot {
  const left = Float32Array.from({length: 64}, (_, index) => Math.sin(index / 4));
  return {
    type: 'stereometer', time: 0, silent: false, left, right: Float32Array.from(left, (value) => value * 0.5),
    stereo: true, correlation: 0.6, gain: 1.8, hue: 0.4, ...overrides,
  };
}

const everyType: AudioMeterDisplaySnapshot[] = [
  vu(),
  loudness(),
  {type: 'waveform', time: 0, silent: false, gain: 1, history: history(3, 10, (row, column) => (row === 0 ? -0.4 : row === 1 ? 0.6 : column / 10))},
  ppm(),
  rta(),
  spectrogram(),
  stereometer(),
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('palette helpers', () => {
  it('parses the computed colour syntaxes a browser returns and rejects unresolved tokens', () => {
    expect(parseCssColor('rgb(17, 17, 17)')).toEqual({rgb: [17, 17, 17], alpha: 1});
    expect(parseCssColor('rgba(0, 0, 0, 0)')).toEqual({rgb: [0, 0, 0], alpha: 0});
    expect(parseCssColor('rgb(10 20 30 / 0.5)')).toEqual({rgb: [10, 20, 30], alpha: 0.5});
    expect(parseCssColor('#fff')).toEqual({rgb: [255, 255, 255], alpha: 1});
    expect(parseCssColor('#11223380')).toEqual({rgb: [17, 34, 51], alpha: 128 / 255});
    expect(parseCssColor('var(--wm-foreground)')).toBeUndefined();
    expect(parseCssColor('')).toBeUndefined();
    expect(parseCssColor('transparent')).toBeUndefined();
  });

  it('ramps intensity between surface and ink in mono and through magma in color', () => {
    expect(meterRampColor(mono, 0)).toEqual(mono.background);
    expect(meterRampColor(mono, 1)).toEqual(mono.ink);
    expect(meterRampColor(mono, 0.5)).toEqual([136, 136, 136]);
    expect(meterRampColor(color, 0)).toEqual(color.background);
    expect(meterRampColor(color, 1)).toEqual([252, 253, 191]);
    expect(meterHueColor(mono, 0.3)).toBe(ink);
    expect(meterHueColor(color, 0)).toBe('hsl(0 80% 52%)');
    expect(meterHueColor(color, 1)).toBe('hsl(270 80% 52%)');
    expect(defaultAudioMeterPalette('bogus' as never).theme).toBe('mono');
  });
});

describe('meter painters', () => {
  it('paints every type in both themes without throwing and stays grey in mono', () => {
    for (const snapshot of everyType) {
      for (const palette of [mono, color]) {
        const context = fakeContext();
        expect(() => paintAudioMeterDisplay({context, width: 320, height: 120}, snapshot, palette)).not.toThrow();
        expect(names(context).length).toBeGreaterThan(0);
        if (palette === mono) expect(styles(context).some((style) => style.startsWith('hsl('))).toBe(false);
      }
      const empty = fakeContext();
      paintAudioMeterDisplay({context: empty, width: 0, height: 0}, snapshot, mono);
      expect(names(empty)).toEqual([]);
    }
  });

  it('encodes frequency as hue only in the color theme', () => {
    for (const snapshot of [everyType[2]!, rta(), stereometer()]) {
      const context = fakeContext();
      paintAudioMeterDisplay({context, width: 320, height: 120}, snapshot, color);
      expect(styles(context).some((style) => style.startsWith('hsl('))).toBe(true);
    }
  });

  it('lights VU lamps with the theme colour and marks the over-zone', () => {
    const off = fakeContext();
    paintAudioMeterDisplay({context: off, width: 320, height: 120}, vu(), mono);
    expect(names(off)).toContain('strokeRect');
    expect(names(off).filter((name) => name === 'fillRect')).toHaveLength(0);

    const lit = fakeContext();
    paintAudioMeterDisplay({context: lit, width: 320, height: 120}, vu({peakLit: true, clipLit: true, vu: 1}), color);
    const fills = lit.calls.filter((call) => call.name === 'fillRect');
    expect(fills).toHaveLength(2);
    expect(styles(lit)).toContain('rgb(222,160,40)');
    expect(styles(lit)).toContain('rgb(224,68,91)');
    const needle = lit.calls.findIndex((call) => call.name === 'moveTo' && call.args[0] === 160);
    expect(needle).toBeGreaterThan(0);
  });

  it('writes the loudness readout and its mode, and marks a missing value', () => {
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 320, height: 120}, loudness(), mono);
    const texts = context.calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
    expect(texts).toContain('-19.9 LUFS');
    expect(texts).toContain('M · 400 ms');
    const silent = fakeContext();
    paintAudioMeterDisplay({context: silent, width: 320, height: 120}, loudness({value: -Infinity, unit: 'dB', mode: 'rms-fast', stereo: false, peakDbfs: -Infinity, peakHoldDbfs: -Infinity}), color);
    const silentTexts = silent.calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
    expect(silentTexts).toContain('— dB');
    expect(silentTexts).toContain('RMS · 300 ms · mono');
    expect(silent.calls.filter((call) => call.name === 'fillRect')).toHaveLength(0);
  });

  it('draws a bar and a held mark per band, the dB scale at the left and the centres under it (DEC-157)', () => {
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 400, height: 144}, rta(), mono);
    const fills = context.calls.filter((call) => call.name === 'fillRect');
    // Ten bars and ten held marks.
    expect(fills).toHaveLength(20);
    const texts = context.calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
    expect(texts).toEqual(expect.arrayContaining(['0', '-12', '-24', '31.5', '16k']));
    // A band under the floor draws nothing.
    const quiet = fakeContext();
    paintAudioMeterDisplay({context: quiet, width: 400, height: 144}, rta({levels: new Float32Array(10).fill(-Infinity), holds: new Float32Array(10).fill(-Infinity)}), mono);
    expect(quiet.calls.filter((call) => call.name === 'fillRect')).toHaveLength(0);
  });

  it('draws the PPM dial with marks 1 to 7 and a needle per channel, L over R', () => {
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 400, height: 144}, ppm(), color);
    const texts = context.calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
    expect(texts).toEqual(expect.arrayContaining(['1', '4', '7', 'PPM', 'L', 'R']));
    const strokes = context.calls.filter((call) => call.name === 'set:strokeStyle').map((call) => String(call.args[0]));
    // R is drawn first in green, L last in red, so L reads on top.
    expect(strokes.lastIndexOf('hsl(140 60% 40%)')).toBeLessThan(strokes.lastIndexOf('rgb(224,68,91)'));
    const mono1 = fakeContext();
    paintAudioMeterDisplay({context: mono1, width: 400, height: 144}, ppm({stereo: false, channels: [{label: 'M', dbfs: -18, deflection: 0.54}]}), mono);
    expect(mono1.calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]))).not.toContain('L');
  });

  it('paints spectrogram cells individually without an image path and as one image with it', () => {
    const cells = fakeContext();
    paintAudioMeterDisplay({context: cells, width: 60, height: 40}, spectrogram(), mono);
    expect(cells.calls.filter((call) => call.name === 'fillRect')).toHaveLength(6);
    expect(names(cells)).not.toContain('drawImage');

    // The history ring holds 6 columns of 8 rows, so the image is 6 x 8 cells.
    const image = {data: new Uint8ClampedArray(6 * 8 * 4), width: 6, height: 8};
    const offscreen = fakeContext(undefined, {createImageData: vi.fn(() => image), putImageData: vi.fn()});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(offscreen as unknown as CanvasRenderingContext2D);
    const canvas = document.createElement('canvas');
    const painter = createAudioMeterPainter();
    const context = fakeContext(canvas);
    painter.paint({context, width: 60, height: 40}, spectrogram(), color);
    expect(names(context)).toContain('drawImage');
    expect(context.calls.filter((call) => call.name === 'fillRect')).toHaveLength(0);
    expect((offscreen as unknown as {putImageData: ReturnType<typeof vi.fn>}).putImageData).toHaveBeenCalledOnce();
    expect((offscreen as unknown as {createImageData: ReturnType<typeof vi.fn>}).createImageData).toHaveBeenCalledWith(6, 8);
    // Newest column at the right edge, lowest row at the bottom: the diagonal
    // cell of the last column sits at row 5, every other cell is background.
    const cell = (column: number, row: number): number[] => {
      const pixel = ((8 - 1 - row) * 6 + column) * 4;
      return [image.data[pixel]!, image.data[pixel + 1]!, image.data[pixel + 2]!];
    };
    expect(cell(5, 5)).not.toEqual(color.background);
    expect(cell(0, 5)).toEqual(color.background);
    expect(cell(0, 0)).not.toEqual(color.background);
    expect(cell(5, 0)).toEqual(color.background);
    // A second frame reuses the same image rather than allocating another.
    painter.paint({context, width: 60, height: 40}, spectrogram(), color);
    expect((offscreen as unknown as {createImageData: ReturnType<typeof vi.fn>}).createImageData).toHaveBeenCalledOnce();
  });

  it('draws goniometer points inside the diamond and a signed correlation bar', () => {
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 200, height: 100}, stereometer(), mono);
    const dots = context.calls.filter((call) => call.name === 'fillRect' && call.args[2] === 2 && call.args[3] === 2);
    expect(dots.length).toBeGreaterThan(10);
    for (const dot of dots) {
      expect(dot.args[0] as number).toBeGreaterThanOrEqual(0);
      expect(dot.args[0] as number).toBeLessThanOrEqual(200 - 34);
    }
    const anti = fakeContext();
    paintAudioMeterDisplay({context: anti, width: 200, height: 100}, stereometer({correlation: -0.8, silent: true}), color);
    expect(styles(anti)).toContain('rgb(224,68,91)');
    expect(anti.calls.filter((call) => call.name === 'fillRect' && call.args[2] === 2)).toHaveLength(0);
  });
});

describe('waveform gain', () => {
  it('scales stored columns by the snapshot gain and clamps them to the lane', () => {
    const base = {type: 'waveform' as const, time: 0, silent: false, history: history(3, 1, (row) => (row === 0 ? -0.25 : row === 1 ? 0.25 : 0))};
    const unity = fakeContext();
    paintAudioMeterDisplay({context: unity, width: 100, height: 102}, {...base, gain: 1}, mono);
    const plain = unity.calls.find((call) => call.name === 'fillRect')!;
    expect(plain.args[3]).toBeCloseTo(25, 5);
    const doubled = fakeContext();
    paintAudioMeterDisplay({context: doubled, width: 100, height: 102}, {...base, gain: 2}, mono);
    expect(doubled.calls.find((call) => call.name === 'fillRect')!.args[3]).toBeCloseTo(50, 5);
    const clamped = fakeContext();
    paintAudioMeterDisplay({context: clamped, width: 100, height: 102}, {...base, gain: 10}, mono);
    expect(clamped.calls.find((call) => call.name === 'fillRect')!.args[3]).toBeCloseTo(100, 5);
  });
});

describe('compact VU dial', () => {
  it('keeps every tick but labels only the non-colliding marks below 110px', () => {
    const labelsAt = (height: number): string[] => {
      const context = fakeContext();
      paintAudioMeterDisplay({context, width: 320, height}, vu(), mono);
      return context.calls
        .filter((call) => call.name === 'fillText')
        .map((call) => String(call.args[0]))
        .filter((text) => /^\d+$/.test(text));
    };
    const full = labelsAt(144);
    const compact = labelsAt(72);
    // Twelve dial marks plus six percentage marks, then seven plus six.
    expect(full).toHaveLength(18);
    expect(compact).toHaveLength(13);
    expect(compact).toContain('20');
    expect(compact).toContain('3');
    expect(compact.filter((text) => text === '4')).toHaveLength(0);
    const ticks = (height: number): number => {
      const context = fakeContext();
      paintAudioMeterDisplay({context, width: 320, height}, vu(), mono);
      return context.calls.filter((call) => call.name === 'moveTo').length;
    };
    expect(ticks(72)).toBe(ticks(144));
  });
});

describe('label scaling', () => {
  it('scales label fonts with the frame height within a legible band', () => {
    const fontsAt = (height: number): number[] => {
      const context = fakeContext();
      paintAudioMeterDisplay({context, width: 320, height}, loudness(), mono);
      return context.calls
        .filter((call) => call.name === 'set:font')
        .map((call) => Number.parseInt(String(call.args[0]), 10));
    };
    // The labels (8px at the medium tier) scale with the height; the reading is sized to fit its column (DEC-155).
    const small = fontsAt(72);
    const medium = fontsAt(144);
    const large = fontsAt(216);
    expect(medium).toContain(8);
    expect(Math.min(...small)).toBeLessThan(Math.min(...medium));
    expect(Math.min(...large)).toBeGreaterThan(Math.min(...medium));
    expect(Math.min(...small)).toBeGreaterThanOrEqual(7);
    expect(Math.min(...fontsAt(1_000))).toBe(Math.min(...large));
  });
});

describe('painter palette contract', () => {
  it('uses the supplied ink for mono data rather than a built-in colour', () => {
    const custom: AudioMeterPalette = {...mono, ink: [1, 2, 3], background: [250, 250, 250]};
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 320, height: 120}, everyType[3]!, custom);
    expect(styles(context)).toContain('rgb(1,2,3)');
    expect(styles(context)).not.toContain(ink);
  });
});

describe('each display fits and centres itself in its frame (DEC-155)', () => {
  const texts = (context: FakeContext) => context.calls.filter((call) => call.name === 'fillText')
    .map((call) => ({text: String(call.args[0]), x: call.args[1] as number, y: call.args[2] as number}));

  it('draws the VU dial as large as the frame allows, centred both ways, every label inside', () => {
    for (const [width, height] of [[320, 120], [644, 144], [300, 216], [160, 80], [900, 144]] as const) {
      const context = fakeContext();
      paintAudioMeterDisplay({context, width, height}, vu(), mono);
      const scale = texts(context).filter((label) => label.text !== 'PK' && label.text !== 'CL');
      for (const label of scale) {
        expect(label.x, `${width}x${height} ${label.text}`).toBeGreaterThan(0);
        expect(label.x).toBeLessThan(width);
        expect(label.y, `${width}x${height} ${label.text}`).toBeGreaterThan(0);
        expect(label.y).toBeLessThan(height);
      }
      const top = Math.min(...scale.map((label) => label.y));
      const bottom = Math.max(...scale.map((label) => label.y));
      // The labels' band sits in the middle of the frame: its two margins differ by a label's height at most.
      expect(Math.abs(top - (height - bottom)), `${width}x${height}`).toBeLessThanOrEqual(14);
      // And it fills the frame: the band holds half the height, or the labels span most of the width.
      const xs = scale.map((label) => label.x);
      expect(bottom - top > height * 0.45 || Math.max(...xs) - Math.min(...xs) > width * 0.7, `${width}x${height}`).toBe(true);
      // Across, the dial's arcs are centred on the frame.
      for (const arc of context.calls.filter((call) => call.name === 'arc')) expect(arc.args[0]).toBe(width / 2);
    }
  });

  it('reads loudness at the left of a wide frame with the bars across the rest, and stands them upright in a tall one', () => {
    const wide = fakeContext();
    paintAudioMeterDisplay({context: wide, width: 644, height: 144}, loudness(), mono);
    const tracks = wide.calls.filter((call) => call.name === 'strokeRect');
    expect(tracks).toHaveLength(2);
    for (const track of tracks) {
      expect(track.args[0] as number).toBeGreaterThan(644 * 0.25);
      expect((track.args[0] as number) + (track.args[2] as number)).toBeGreaterThan(644 * 0.9);
    }
    const reading = texts(wide).find((label) => label.text === '-19.9 LUFS')!;
    expect(reading.x).toBeLessThan(20);
    expect(texts(wide).map((label) => label.text)).toEqual(expect.arrayContaining(['50', '0', 'PK', 'M']));

    const tall = fakeContext();
    paintAudioMeterDisplay({context: tall, width: 160, height: 300}, loudness(), mono);
    const bars = tall.calls.filter((call) => call.name === 'fillRect' && (call.args[3] as number) > 4);
    const left = Math.min(...bars.map((bar) => bar.args[0] as number));
    const right = Math.max(...bars.map((bar) => (bar.args[0] as number) + (bar.args[2] as number)));
    // The scale labels sit at the bars' left, so the bars lean right of the middle by the labels' width.
    expect((left + right) / 2).toBeGreaterThan(160 * 0.45);
    expect((left + right) / 2).toBeLessThan(160 * 0.65);
    expect(texts(tall).find((label) => label.text === '-19.9 LUFS')!.x).toBe(80);
  });

  it('fills a wide frame with the stereo field beside the diamond, and centres the diamond and its bar in a squarer one', () => {
    const wide = fakeContext();
    paintAudioMeterDisplay({context: wide, width: 600, height: 144}, stereometer({balance: -0.3, width: 0.4}), mono);
    const words = texts(wide).map((label) => label.text);
    expect(words).toEqual(expect.arrayContaining(['CORRELATION', 'BALANCE', 'WIDTH', 'L 30%', '40%']));
    // Three tracks run to the frame's right inset, starting past the diamond.
    const tracks = wide.calls.filter((call) => call.name === 'strokeRect');
    expect(tracks.length).toBeGreaterThanOrEqual(3);
    for (const track of tracks.slice(0, 3)) {
      expect(track.args[0] as number).toBeGreaterThan(144);
      expect((track.args[0] as number) + (track.args[2] as number)).toBeGreaterThan(600 - 16);
    }
    const square = fakeContext();
    paintAudioMeterDisplay({context: square, width: 240, height: 160}, stereometer(), mono);
    const bar = square.calls.find((call) => call.name === 'strokeRect')!;
    const corners = square.calls.filter((call) => call.name === 'lineTo' || call.name === 'moveTo').map((call) => call.args[0] as number);
    const left = Math.min(...corners);
    const right = (bar.args[0] as number) + (bar.args[2] as number) + 18;
    expect(Math.abs(left - (240 - right))).toBeLessThan(30);
    const tall = fakeContext();
    paintAudioMeterDisplay({context: tall, width: 160, height: 300}, stereometer(), mono);
    expect(texts(tall).map((label) => label.text)).toEqual(expect.arrayContaining(['CORR', 'BAL']));
  });

  it('keeps the band centres in a strip under the bars', () => {
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 400, height: 144}, rta(), mono);
    const labels = texts(context).filter((label) => ['31.5', '1k', '16k'].includes(label.text));
    expect(labels.length).toBeGreaterThanOrEqual(2);
    const barBottom = Math.max(...context.calls.filter((call) => call.name === 'fillRect').map((call) => (call.args[1] as number) + (call.args[3] as number)));
    for (const label of labels) expect(label.y).toBeGreaterThanOrEqual(barBottom);
  });
});

describe('the meter types DEC-156 adds, painted in wide and tall frames', () => {
  const texts = (context: FakeContext) => context.calls.filter((call) => call.name === 'fillText')
    .map((call) => ({text: String(call.args[0]), x: call.args[1] as number, y: call.args[2] as number}));
  const peak: AudioMeterDisplaySnapshot = {
    type: 'peak', time: 0, silent: false, stereo: true,
    channels: [
      {label: 'L', peakDbfs: -6.2, holdDbfs: -3.1, clip: false},
      {label: 'R', peakDbfs: -12.5, holdDbfs: -9, clip: true},
    ],
  };
  const loudnessHistory: AudioMeterDisplaySnapshot = {
    type: 'history', time: 0, silent: false, stereo: true, momentary: -18.4, shortTerm: -19.2, integrated: -20.3, range: 6.4,
    history: history(2, 20, (row, column) => -20 - row * 2 - (column % 5)),
  };
  const tuner = (overrides: Partial<Extract<AudioMeterDisplaySnapshot, {type: 'tuner'}>> = {}): AudioMeterDisplaySnapshot => ({
    type: 'tuner', time: 0, silent: false, hz: 442.5, note: 'A4', midi: 69, cents: 9.8, clarity: 0.97, live: true, ...overrides,
  });

  it('keeps every label inside the frame, wide and tall', () => {
    for (const snapshot of [peak, loudnessHistory, tuner()]) {
      for (const [width, height] of [[644, 144], [300, 110], [160, 320], [900, 216]] as const) {
        const context = fakeContext();
        paintAudioMeterDisplay({context, width, height}, snapshot, mono);
        const labels = texts(context);
        expect(labels.length, `${snapshot.type} ${width}x${height}`).toBeGreaterThan(2);
        for (const label of labels) {
          expect(label.x, `${snapshot.type} ${width}x${height} ${label.text}`).toBeGreaterThanOrEqual(0);
          expect(label.x).toBeLessThanOrEqual(width);
          expect(label.y, `${snapshot.type} ${width}x${height} ${label.text}`).toBeGreaterThanOrEqual(0);
          expect(label.y).toBeLessThanOrEqual(height);
        }
      }
    }
  });

  it('runs the peak bars across a wide frame with their held values and lamps, and stands them upright in a tall one', () => {
    const wide = fakeContext();
    paintAudioMeterDisplay({context: wide, width: 644, height: 144}, peak, color);
    expect(texts(wide).map((label) => label.text)).toEqual(expect.arrayContaining(['L', 'R', '-3.1', '-9.0', '60', '0']));
    const tracks = wide.calls.filter((call) => call.name === 'strokeRect' && (call.args[2] as number) > 100);
    expect(tracks).toHaveLength(2);
    // The R channel clipped: its lamp is lit in the danger colour.
    expect(styles(wide)).toContain('rgb(224,68,91)');
    const tall = fakeContext();
    paintAudioMeterDisplay({context: tall, width: 160, height: 320}, peak, mono);
    const upright = tall.calls.filter((call) => call.name === 'strokeRect' && (call.args[3] as number) > 100);
    expect(upright).toHaveLength(2);
  });

  it('draws the loudness history with its integrated line and readings', () => {
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 644, height: 144}, loudnessHistory, mono);
    expect(texts(context).map((label) => label.text)).toEqual(expect.arrayContaining(['INTEGRATED', '-20.3 LUFS', 'LRA 6.4 LU', 'M -18.4', 'S -19.2', 'I']));
    expect(context.calls.filter((call) => call.name === 'lineTo').length).toBeGreaterThan(30);
  });

  it('names the note, places the needle by its cents and colours it by how far off it is', () => {
    const context = fakeContext();
    paintAudioMeterDisplay({context, width: 644, height: 144}, tuner(), color);
    const words = texts(context).map((label) => label.text);
    expect(words).toEqual(expect.arrayContaining(['A4', '-50', '0', '+50', '442.5 Hz · +10¢']));
    expect(styles(context)).toContain('rgb(222,160,40)');
    const silent = fakeContext();
    paintAudioMeterDisplay({context: silent, width: 644, height: 144}, tuner({hz: undefined, note: '', midi: Number.NaN, cents: 0, live: false}), mono);
    expect(texts(silent).map((label) => label.text)).toContain('—');
  });
});

