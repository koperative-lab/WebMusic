// @vitest-environment jsdom
// Measurements leave their analyzers (DEC-144, APPS-A11): an analysis
// component's outlets send what it measures, timed on the audio clock, at
// most twenty a second, and nothing after it stops.
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Message} from '@webmusic/kernel/module';
import {componentPorts, findComponentManifest} from '../src/component';
import {MEASURE_INTERVAL_MS, chordMessage, startMeasuring} from '../src/component/measures';

afterEach(() => { vi.useRealTimers(); });

/** An analyser that hears a steady 440 Hz sine at half scale. */
function sine(hz = 440, fftSize = 2048) {
  const context = {currentTime: 1, sampleRate: 48000};
  const analyser = {
    context, fftSize, frequencyBinCount: fftSize / 2,
    getFloatTimeDomainData(data: Float32Array) { for (let i = 0; i < data.length; i++) data[i] = 0.5 * Math.sin(2 * Math.PI * hz * i / 48000); },
    getByteFrequencyData(data: Uint8Array) { data.fill(0); data[9] = 200; },
  };
  return {analyser: analyser as unknown as AnalyserNode, context};
}

describe('an analyzer\'s outlets (DEC-144, APPS-A11)', () => {
  it('are listed on the analysis components, each a message outlet with its words', () => {
    const ports = (name: string) => componentPorts({plugin: {id: findComponentManifest(name)!.plugin}, config: {}})!.filter(port => port.family === 'message').map(port => port.id);
    expect([ports('meter'), ports('level'), ports('spectrum'), ports('transients'), ports('chords')]).toEqual([['level'], ['level'], ['pitch', 'bands'], ['onset'], ['chord']]);
  });

  it('send timed levels, pitches and bands at a bounded rate, only when they move, and stop', () => {
    vi.useFakeTimers();
    const {analyser, context} = sine();
    const heard: Message[] = [];
    const outlets = new Map(['level', 'pitch', 'bands'].map(kind => [kind as 'level', (value: Message) => heard.push(value)] as const));
    const stop = startMeasuring(analyser, outlets);
    for (let ms = 0; ms < 1000; ms += MEASURE_INTERVAL_MS) { context.currentTime += MEASURE_INTERVAL_MS / 1000; vi.advanceTimersByTime(MEASURE_INTERVAL_MS); }
    // A steady sound: each measure is sent once, as it does not move; every message carries its time.
    expect(heard.map(value => value.selector).sort()).toEqual(['bands', 'level', 'pitch']);
    expect(heard.every(value => typeof value.time === 'number')).toBe(true);
    const level = heard.find(value => value.selector === 'level')!;
    expect(Math.round(Number(level.atoms[0]!.value))).toBe(-9);
    const pitch = heard.find(value => value.selector === 'pitch')!;
    expect(Math.round(Number(pitch.atoms[0]!.value))).toBe(69);
    stop();
    const count = heard.length;
    vi.advanceTimersByTime(500);
    expect(heard).toHaveLength(count);
    // The rate is the contract: no more than twenty a second for any one outlet.
    expect(1000 / MEASURE_INTERVAL_MS).toBeLessThanOrEqual(20);
  });

  it('send no pitch outside the piano\'s range: a period that low is not a note', () => {
    vi.useFakeTimers();
    const {analyser, context} = sine(16, 16384);
    const heard: Message[] = [];
    const stop = startMeasuring(analyser, new Map([['pitch', (value: Message) => heard.push(value)]]));
    for (let ms = 0; ms < 500; ms += MEASURE_INTERVAL_MS) { context.currentTime += MEASURE_INTERVAL_MS / 1000; vi.advanceTimersByTime(MEASURE_INTERVAL_MS); }
    stop();
    expect(heard).toEqual([]);
  });

  it('write a chord as a message, and an analyser that cannot be read starts nothing', () => {
    expect(chordMessage('Cmaj', [60, 64, 67], 2)).toMatchObject({selector: 'chord', atoms: [{value: 'Cmaj'}, {value: 60}, {value: 64}, {value: 67}], time: 2});
    expect(chordMessage(undefined, [])).toMatchObject({selector: 'chord', atoms: [{value: 'none'}]});
    expect(startMeasuring({} as AnalyserNode, new Map([['level', () => {}]]))).toBeTypeOf('function');
  });

  it('reads named frequency ranges from PCM and rejects a malformed range before starting the timer', () => {
    vi.useFakeTimers();
    const {analyser} = sine();
    const received: Message[] = [];
    const outlets = new Map([['bands' as const, (value: Message) => received.push(value)]]);
    const stop = startMeasuring(analyser, outlets, undefined, {bandRanges: [[300, 500], [1400, 1800]], bandSmoothing: .5});
    vi.advanceTimersByTime(200);
    stop();
    expect(received).toHaveLength(1);
    const values = received[0]!.atoms.map(atom => Number(atom.value));
    expect(values).toHaveLength(2);
    expect(values[0]).toBeCloseTo(1 - 6.02 / 80, 2);
    expect(values[1]).toBeLessThan(.1);
    const failed = vi.fn();
    startMeasuring(analyser, outlets, failed, {bandRanges: [[300, 100]]})();
    expect(failed).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
