// What the outlets of an analysis component send while the signal they
// measure is damaged: a broken sample costs the readings its window is in and
// nothing after them, also where the browser's own spectrum never recovers.
import {afterEach, expect, it, vi} from 'vitest';
import type {Message} from '@webmusic/kernel/module';
import {MEASURE_INTERVAL_MS, startMeasuring} from '../src/component/measures';
import {pcmAnalyser} from '../../../test/analyser';

const RATE = 48_000;

afterEach(() => { vi.useRealTimers(); });

/** A string plucked softly four times a second: its attacks are heard in the spectrum, and too faint for the level alone. */
function plucks(seconds: number): Float32Array {
  let seed = 7;
  const noise = () => (seed = seed * 48_271 % 2_147_483_647) / 2_147_483_647 * 2 - 1;
  return Float32Array.from({length: seconds * RATE}, (_, i) => {
    const since = (i / RATE + 0.22) % 0.25;
    return 0.1 * Math.exp(-12 * since) * Math.sin(2 * Math.PI * 440 * since) + 0.05 * Math.exp(-60 * since) * noise();
  });
}

/** What `level`, `bands` and `onset` send over two seconds of it, `sample` standing in the window that is read at 0.6 s. */
function measure(sample: number): Message[] {
  vi.useFakeTimers();
  const signal = plucks(2);
  signal[Math.round(0.59 * RATE)] = sample;
  const {node, advance} = pcmAnalyser(signal, {fftSize: 1024, sampleRate: RATE, smoothingTimeConstant: 0.8});
  const sent: Message[] = [];
  const stop = startMeasuring(node, new Map((['level', 'bands', 'onset'] as const).map(kind => [kind, value => sent.push(value)])));
  for (let ms = 0; ms < 2000; ms += MEASURE_INTERVAL_MS) { advance(RATE * MEASURE_INTERVAL_MS / 1000); vi.advanceTimersByTime(MEASURE_INTERVAL_MS); }
  stop();
  return sent;
}

it.each([NaN, Infinity, 1e30])('the outlets send on after a sample of %s', (broken) => {
  const sent = measure(broken);
  expect(sent).toEqual(measure(0));
  const after = (kind: string) => sent.filter(({selector, time}) => selector === kind && time! > 0.7).length;
  expect([after('level') > 15, after('bands') > 15, after('onset')]).toEqual([true, true, 5]);
});
