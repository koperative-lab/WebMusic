import {describe, expect, it} from 'vitest';
import {AnalyserMeter, aggregateSpectrumBars, createAnalyserMeter} from '../src/meter';
import {pcmAnalyser} from '../../../test/analyser';

/** Fake analyser serving one fixed window, recording graph wiring. */
function fakeContext(options: {time?: number[]} = {}) {
  const disconnects: string[] = [];
  const connections: Array<[string, string]> = [];
  const gain = (label: string) => ({
    label,
    connect(target: {label: string}) {
      connections.push([label, target.label]);
      return target;
    },
    disconnect() {
      disconnects.push(label);
    },
  });
  const analyser = {
    label: 'analyser',
    fftSize: 64,
    smoothingTimeConstant: 0,
    minDecibels: -100,
    maxDecibels: -30,
    connect(target: {label: string}) {
      connections.push(['analyser', target.label]);
      return target;
    },
    disconnect() {
      disconnects.push('analyser');
    },
    getFloatTimeDomainData(target: Float32Array) {
      for (let index = 0; index < target.length; index += 1) target[index] = options.time?.[index] ?? 0;
    },
  };
  let gains = 0;
  const context = {
    createGain: () => gain(gains++ === 0 ? 'input' : 'output'),
    createAnalyser: () => analyser,
  } as unknown as BaseAudioContext;
  return {context, analyser, connections, disconnects};
}

describe('AnalyserMeter', () => {
  it('builds a transparent tap and releases only what it owns', () => {
    const {context, connections, disconnects} = fakeContext();
    const meter = createAnalyserMeter({context, fftSize: 64, smoothingTimeConstant: 0.5});

    expect(connections).toEqual([
      ['input', 'analyser'],
      ['analyser', 'output'],
    ]);
    expect(meter.ownsGraph).toBe(true);
    expect(meter.analyser?.fftSize).toBe(64);
    expect(meter.analyser?.smoothingTimeConstant).toBe(0.5);

    meter.dispose();
    expect(disconnects).toEqual(['input', 'analyser', 'output']);
    meter.dispose(); // idempotent
    expect(disconnects).toHaveLength(3);
  });

  it('never disconnects a borrowed analyser', () => {
    const {analyser, disconnects} = fakeContext();
    const meter = new AnalyserMeter({analyser: analyser as unknown as AnalyserNode});

    expect(meter.ownsGraph).toBe(false);
    expect(meter.input).toBeUndefined();
    meter.dispose();
    expect(disconnects).toEqual([]);
  });

  it('rejects owning and borrowing at once', () => {
    const {context, analyser} = fakeContext();
    expect(
      () => new AnalyserMeter({context, analyser: analyser as unknown as AnalyserNode}),
    ).toThrow(TypeError);
  });

  it('scales the level and decays the peak hold on every read', () => {
    // Half-scale square wave: |sample| = 0.5 throughout, so rms = 0.5.
    const {context} = fakeContext({time: Array.from({length: 8}, (_, i) => (i % 2 ? 0.5 : -0.5))});
    const meter = createAnalyserMeter({context, fftSize: 8, levelScale: 1, peakDecay: 0.1});

    const first = meter.readLevel();
    expect(first.rms).toBeCloseTo(0.5, 9);
    expect(first.level).toBeCloseTo(0.5, 9);
    expect(first.peak).toBeCloseTo(0.5, 9);
    expect(first.peakHold).toBeCloseTo(0.5, 9);

    // Silence: the hold decays by peakDecay per read rather than snapping down.
    const {context: quietContext} = fakeContext();
    const quiet = createAnalyserMeter({context: quietContext, fftSize: 8, peakDecay: 0.1});
    quiet.readLevel();
    expect(quiet.readLevel().peakHold).toBe(0);
  });

  it('clamps the scaled level and peak to 1', () => {
    const {context} = fakeContext({time: [0.99, -0.99, 0.99, -0.99]});
    const meter = createAnalyserMeter({context, fftSize: 4, levelScale: 1.8});
    const frame = meter.readLevel();
    expect(frame.level).toBe(1);
    expect(frame.peak).toBe(1);
    expect(frame.rms).toBeGreaterThan(0.9); // unscaled, so not clamped
  });

  it('throws a clear error once disposed or when there is nothing to read', () => {
    const empty = new AnalyserMeter();
    expect(() => empty.readLevel()).toThrow('has no analyser');

    const {context} = fakeContext();
    const meter = createAnalyserMeter({context});
    meter.dispose();
    expect(() => meter.readSpectrum()).toThrow('has been disposed');
  });

  it('honours the family bar floor when reading a spectrum', () => {
    const {context} = fakeContext();

    // Audio's floor is the default of 1; score asks for four.
    expect(createAnalyserMeter({context}).readSpectrum(2)).toHaveLength(2);
    expect(createAnalyserMeter({context, minimumBars: 4}).readSpectrum(2)).toHaveLength(4);
  });

  it('uses the default bar floor for non-finite minimumBars', () => {
    for (const minimumBars of [Number.NaN, Infinity, -Infinity]) {
      const {context} = fakeContext();
      const meter = createAnalyserMeter({context, minimumBars});
      expect(meter.readSpectrum(2)).toHaveLength(2);
      meter.dispose();
    }
  });

  it('retains a measured level and decays it on subsequent quiet frames', () => {
    const time = [0.5, 0.5, 0.5, 0.5];
    const {context} = fakeContext({time});
    const meter = createAnalyserMeter({context, fftSize: 4, levelScale: 1, peakDecay: 0.1});
    expect(meter.readLevel().peakHold).toBe(0.5);
    time.fill(0);
    expect(meter.readLevel().peakHold).toBeCloseTo(0.4);
    expect(meter.readLevel().peakHold).toBeCloseTo(0.3);
    for (let frame = 0; frame < 5; frame += 1) meter.readLevel();
    expect(meter.readLevel().peakHold).toBe(0);
    meter.dispose();
  });

  it('does not configure, connect or disconnect a borrowed analyser', () => {
    // A constant is the lowest bin of a spectrum and nothing above it.
    const {analyser, connections, disconnects} = fakeContext({time: new Array(64).fill(1)});
    analyser.smoothingTimeConstant = 0.25;
    const meter = createAnalyserMeter({
      analyser: analyser as unknown as AnalyserNode,
      fftSize: 128,
      smoothingTimeConstant: 0.75,
    });
    const [low, high] = meter.readSpectrum(2);
    expect(low).toBeGreaterThan(0);
    expect(high).toBe(0);
    expect(analyser.fftSize).toBe(64);
    expect(analyser.smoothingTimeConstant).toBe(0.25);
    expect(connections).toEqual([]);
    meter.dispose();
    expect(disconnects).toEqual([]);
  });

  it('rolls back every created node when graph wiring fails', () => {
    const {context, analyser, disconnects} = fakeContext();
    const failure = new Error('graph connection failed');
    analyser.connect = () => { throw failure; };
    expect(() => createAnalyserMeter({context})).toThrow(failure);
    expect(disconnects).toEqual(['input', 'analyser', 'output']);
  });

  it('finishes disposal and preserves the first failure, including nullish throws', () => {
    for (const failure of [new Error('disconnect failed'), null, undefined]) {
      const {context, analyser, disconnects} = fakeContext();
      const createGain = context.createGain.bind(context);
      let gainIndex = 0;
      context.createGain = () => {
        const node = createGain();
        const disconnect = node.disconnect.bind(node);
        const index = gainIndex++;
        node.disconnect = () => {
          disconnect();
          if (index === 0) throw failure;
        };
        return node;
      };
      analyser.disconnect = () => {
        disconnects.push('analyser');
        throw new Error('later disconnect failed');
      };
      const meter = createAnalyserMeter({context});
      const errors: unknown[] = [];
      try { meter.dispose(); } catch (error) { errors.push(error); }
      expect(errors).toEqual([failure]);
      expect(disconnects).toEqual(['input', 'analyser', 'output']);
      expect(meter.analyser).toBeUndefined();
      expect(meter.input).toBeUndefined();
      expect(meter.output).toBeUndefined();
      expect(meter.ownsGraph).toBe(false);
      expect(() => meter.readLevel()).toThrow('has been disposed');
      expect(() => meter.dispose()).not.toThrow();
      expect(disconnects).toHaveLength(3);
    }
  });
});

describe('the data of an AnalyserMeter', () => {
  const SIZE = 64, HOP = 48;
  /** Two sines over a little noise, 40 hops of them. */
  const signal = () => {
    let seed = 7;
    return Float32Array.from({length: 40 * HOP}, (_, i) => {
      seed = seed * 16_807 % 2_147_483_647;
      return 0.4 * Math.sin(2 * Math.PI * 5 * i / SIZE) + 0.1 * Math.sin(2 * Math.PI * 20.3 * i / SIZE) + 0.01 * (seed / 2_147_483_647 - 0.5);
    });
  };

  it('is the browser\'s own for every signal it can hold', () => {
    for (const smoothingTimeConstant of [0, 0.8]) {
      const {node, advance} = pcmAnalyser(signal(), {fftSize: SIZE, smoothingTimeConstant});
      const meter = new AnalyserMeter({analyser: node});
      const samples = new Float32Array(SIZE), decibels = new Float32Array(SIZE / 2), bytes = new Uint8Array(SIZE / 2);
      for (let read = 0; read < 40; read += 1) {
        advance(HOP);
        node.getFloatTimeDomainData(samples);
        node.getFloatFrequencyData(decibels);
        node.getByteFrequencyData(bytes);
        expect(meter.readTimeDomain()).toEqual(samples);
        meter.readFrequencyDecibels().forEach((level, bin) => expect(level).toBeCloseTo(decibels[bin]!, 1));
        // Only a level on the very edge between two steps may be rounded to the other one.
        meter.readFrequencyBytes().forEach((level, bin) => expect(Math.abs(level - bytes[bin]!)).toBeLessThanOrEqual(1));
        expect(meter.readSpectrum(4)).toEqual(aggregateSpectrumBars(meter.readFrequencyBytes(), {bars: 4}));
      }
    }
  });

  it.each([NaN, Infinity, -Infinity, 1e30])('counts a sample of %s as silence and loses no reading after it', (broken) => {
    const damaged = signal(), silenced = signal();
    damaged[9 * HOP] = broken;
    silenced[9 * HOP] = 0;
    const read = (pcm: Float32Array) => {
      const {node, advance} = pcmAnalyser(pcm, {fftSize: SIZE, smoothingTimeConstant: 0.8});
      const meter = new AnalyserMeter({analyser: node, levelScale: 1});
      return Array.from({length: 40}, () => {
        advance(HOP);
        return [meter.readLevel(), meter.readTimeDomain().slice(), meter.readSpectrum(8), meter.readFrequencyDecibels().slice(), meter.readFrequencyBytes().slice()];
      });
    };
    const readings = read(damaged);
    expect(readings).toEqual(read(silenced));
    expect(readings.every(([level]) => (level as {peak: number}).peak < 0.6)).toBe(true);
    expect(readings.at(-1)![3]).toSatisfy((decibels: Float32Array) => decibels.every(Number.isFinite) && Math.max(...decibels) < 0);
  });

  it('is smoothed once at one time, whoever asks, and starts again with a window of another length', () => {
    const {node, advance} = pcmAnalyser(signal(), {fftSize: SIZE, smoothingTimeConstant: 0.8});
    const first = new AnalyserMeter({analyser: node}), second = new AnalyserMeter({analyser: node});
    advance(SIZE);
    const reading = first.readFrequencyDecibels().slice();
    expect(first.readFrequencyDecibels()).toEqual(reading);
    expect(second.readFrequencyDecibels()).toEqual(reading);
    // Each meter hands out arrays of its own.
    expect(second.readFrequencyDecibels()).not.toBe(first.readFrequencyDecibels());
    advance(HOP);
    expect(second.readFrequencyDecibels()).not.toEqual(reading);

    node.fftSize = 2 * SIZE;
    const longer = new Float32Array(SIZE);
    node.getFloatFrequencyData(longer);
    const again = first.readFrequencyDecibels();
    expect(again).toHaveLength(SIZE);
    again.forEach((level, bin) => expect(level).toBeCloseTo(longer[bin]!, 1));
  });

  it('measures a signal quieter than a byte can tell', () => {
    const {node, advance} = pcmAnalyser(new Float32Array(SIZE).fill(-0.001), {fftSize: SIZE});
    advance(SIZE);
    expect(new AnalyserMeter({analyser: node, levelScale: 1}).readLevel().rms).toBeCloseTo(0.001, 6);
  });
});

describe('aggregateSpectrumBars', () => {
  it('tiles the input so no bin is counted twice or dropped', () => {
    // Two bars over four bins: [0, 255] and [255, 0] both average to 0.5.
    expect([...aggregateSpectrumBars([0, 255, 255, 0], {bars: 2})]).toEqual([0.5, 0.5]);
  });

  it('normalizes byte input by default and passes raw values through when asked', () => {
    expect(aggregateSpectrumBars([255, 255], {bars: 1})[0]).toBe(1);
    expect(aggregateSpectrumBars([0.25, 0.25], {bars: 1, normalizeBytes: false})[0]).toBeCloseTo(0.25, 9);
  });

  it('returns a zeroed band for an empty spectrum', () => {
    expect([...aggregateSpectrumBars([], {bars: 3})]).toEqual([0, 0, 0]);
  });

  it('treats non-finite bins as silence and clamps the result', () => {
    expect(aggregateSpectrumBars([Number.NaN, 255], {bars: 1})[0]).toBeCloseTo(0.5, 9);
    expect(aggregateSpectrumBars([2, 2], {bars: 1, normalizeBytes: false})[0]).toBe(1);
  });

  it('uses the documented default counts for non-finite bar options', () => {
    for (const invalid of [Number.NaN, Infinity, -Infinity]) {
      expect(aggregateSpectrumBars([255], {bars: invalid})).toEqual(new Float32Array(28).fill(1));
      expect([...aggregateSpectrumBars([255], {bars: 2, minimumBars: invalid})]).toEqual([1, 1]);
    }
  });

  it('keeps finite bar requests floored and respects the positive minimum', () => {
    expect(aggregateSpectrumBars([255], {bars: 2.9})).toHaveLength(2);
    expect(aggregateSpectrumBars([255], {bars: -3, minimumBars: 0})).toHaveLength(1);
    expect(aggregateSpectrumBars([255], {bars: 2, minimumBars: 4.9})).toHaveLength(4);
  });

  it('repeats bins when the requested display has more bars than FFT bins', () => {
    expect([...aggregateSpectrumBars([0, 255], {bars: 5})]).toEqual([0, 0, 0, 1, 1]);
  });
});

describe('AnalyserMeter.configure', () => {
  it('updates an owned analyser without replacing ports or external connections', () => {
    const fixture = fakeContext({time: [0.5, 0.5, 0.5, 0.5]});
    const meter = createAnalyserMeter({context: fixture.context, fftSize: 64, levelScale: 1});
    const input = meter.input, output = meter.output;
    const connections = [...fixture.connections];
    meter.configure({fftSize: 128, smoothingTimeConstant: 0.25, levelScale: 2, minimumBars: 4});
    expect(meter.input).toBe(input); expect(meter.output).toBe(output);
    expect(fixture.connections).toEqual(connections);
    expect(fixture.disconnects).toEqual([]);
    expect(fixture.analyser.fftSize).toBe(128);
    expect(fixture.analyser.smoothingTimeConstant).toBe(0.25);
    expect(meter.readSpectrum(1)).toHaveLength(4);
    meter.dispose();
  });

  it('validates all analyser settings before committing display tuning', () => {
    const fixture = fakeContext({time: new Array(64).fill(0.5)});
    const meter = createAnalyserMeter({context: fixture.context, fftSize: 64, levelScale: 1});
    expect(() => meter.configure({fftSize: 1000, levelScale: 0})).toThrow(/fftSize/);
    expect(() => meter.configure({fftSize: 128, smoothingTimeConstant: Number.NaN})).toThrow(/smoothing/);
    expect(fixture.analyser.fftSize).toBe(64);
    expect(fixture.analyser.smoothingTimeConstant).toBe(0.8);
    expect(meter.readLevel().level).toBe(0.5);
    expect(fixture.disconnects).toEqual([]);
    meter.dispose();
  });

  it('rolls back analyser settings when a host setter rejects the candidate', () => {
    const fixture = fakeContext();
    const meter = createAnalyserMeter({context: fixture.context, fftSize: 64});
    let smoothing = fixture.analyser.smoothingTimeConstant;
    Object.defineProperty(fixture.analyser, 'smoothingTimeConstant', {
      get: () => smoothing,
      set: (value: number) => {
        if (value === 0.25) throw new Error('host setter rejected');
        smoothing = value;
      },
    });
    expect(() => meter.configure({fftSize: 128, smoothingTimeConstant: 0.25})).toThrow('host setter rejected');
    expect(fixture.analyser.fftSize).toBe(64);
    expect(smoothing).toBe(0.8);
    expect(fixture.disconnects).toEqual([]);
    meter.dispose();
  });

  it('never configures a borrowed analyser and preserves the shared hold semantics', () => {
    const fixture = fakeContext({time: new Array(64).fill(0.5)});
    fixture.analyser.smoothingTimeConstant = 0.25;
    const meter = createAnalyserMeter({analyser: fixture.analyser as unknown as AnalyserNode, levelScale: 1});
    meter.configure({fftSize: 1000, smoothingTimeConstant: 2, levelScale: 0.5, peakDecay: 0.1});
    expect(fixture.analyser.fftSize).toBe(64);
    expect(fixture.analyser.smoothingTimeConstant).toBe(0.25);
    expect(meter.readLevel()).toEqual({rms: 0.5, peak: 0.25, level: 0.25, peakHold: 0.25});
    meter.dispose();
    expect(fixture.disconnects).toEqual([]);
    expect(() => meter.configure({levelScale: 1})).toThrow('disposed');
  });
});
