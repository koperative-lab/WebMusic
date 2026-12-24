import type {Pulse} from './tempo-onsets';

const BIN = .005;
// Two attacks that are each some 20 ms off their places still support one spacing.
const SPREAD = .028 / BIN;
const REACH = Math.ceil(3 * SPREAD);
const WINDOW = Float64Array.from({length: 2 * REACH + 1}, (_, i) => Math.exp(-.5 * ((i - REACH) / SPREAD) ** 2));
const AREA = WINDOW.reduce((sum, x) => sum + x, 0);

/** How often the attacks of a passage come back after a given time, whatever the tempo is. */
export interface Tempogram {
  /** Recurrence at one lag in seconds: 1 for an exact repeat, 0 for chance. Undefined where the passage is too short to tell. */
  at(seconds: number): number | undefined;
  /** Mean recurrence of a beat period at the beat and over whole bars, in groups of two and four or of three. */
  support(period: number): number;
}

/**
 * Compare every pair of attacks up to `longest` seconds apart. A beat of real
 * music rarely has an attack on each of its places, but the pattern of a bar
 * returns: a period that fits both the beat and one, two and more bars is
 * supported by all of them, and a chance spacing by one lag at most. The cost
 * grows with the attacks and their neighbours, not with the samples.
 */
export function tempogram(pulses: readonly Pulse[], longest = 32): Tempogram | undefined {
  if (pulses.length < 4) return;
  const span = pulses[pulses.length - 1].time - pulses[0].time;
  // The longest lags are seen too rarely to compare.
  const size = Math.ceil(Math.min(longest, .75 * span) / BIN);
  if (size < 4 * REACH) return;
  const levels = pulses.map(p => Math.min(1.5, p.strength));
  const pairs = new Float64Array(size + REACH + 2);
  for (let i = 0; i < pulses.length; i++) {
    for (let j = i + 1; j < pulses.length; j++) {
      const lag = (pulses[j].time - pulses[i].time) / BIN;
      if (lag >= size + REACH) break;
      const bin = Math.floor(lag), rest = lag - bin, weight = levels[i] * levels[j];
      pairs[bin] += weight * (1 - rest);
      pairs[bin + 1] += weight * rest;
    }
  }
  // Attacks spread evenly over the passage would meet this often at any lag.
  let sum = 0, squares = 0;
  for (const level of levels) { sum += level; squares += level * level; }
  const chance = (sum / span) ** 2 * BIN, exact = squares / span / AREA - chance;
  if (exact <= 0) return;
  const curve = new Float64Array(size);
  for (let lag = 0; lag < size; lag++) {
    let near = 0;
    for (let k = -REACH; k <= REACH; k++) near += pairs[Math.abs(lag + k)] * WINDOW[k + REACH];
    curve[lag] = (near / AREA / (span - lag * BIN) - chance) / exact;
  }
  const at = (seconds: number) => {
    const x = seconds / BIN, i = Math.floor(x);
    return i + 1 < size ? curve[i] + (x - i) * (curve[i + 1] - curve[i]) : undefined;
  };
  const mean = (period: number, multiples: readonly number[]) => {
    let total = 0, count = 0;
    for (const n of multiples) {
      const value = at(n * period);
      if (value !== undefined) { total += value; count++; }
    }
    return count ? total / count : 0;
  };
  // Bars of three need a little more evidence: a third of a four-beat bar also returns every bar.
  return {at, support: period => Math.max(mean(period, [1, 2, 4, 8]), .9 * mean(period, [1, 3, 6, 12]))};
}
