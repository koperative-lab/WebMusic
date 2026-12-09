// The equalizer's scales: band frequencies on a logarithmic axis and gains in
// dB, as a graph draws them. Stateless, so they are the API's (DEC-165);
// `EqController` in Headless computes with them.

/** One peaking equalizer band. */
export interface EqBand {
  /** Centre frequency in Hz. */
  frequency: number;
  /** Gain in dB. Defaults to 0. */
  gain?: number;
  /** Quality factor. Defaults to 1. */
  q?: number;
}

export interface EqResponsePoint {
  /** Normalized logarithmic frequency position. */
  x: number;
  /** Summed response in decibels. */
  gain: number;
}

export const EQ_MIN_FREQUENCY = 30;
export const EQ_MAX_FREQUENCY = 18_000;
export const EQ_MAX_GAIN = 18;
export const EQ_RESPONSE_SAMPLES = 64;

export const DEFAULT_EQ_BANDS: readonly EqBand[] = [
  {frequency: 120, gain: 0, q: 0.8},
  {frequency: 1_000, gain: 0, q: 0.9},
  {frequency: 6_000, gain: 0, q: 0.9},
];

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: unknown, minimum: number, maximum: number, fallback: number): number {
  return Math.max(minimum, Math.min(maximum, finite(value, fallback)));
}

/** Convert a frequency to a normalized logarithmic X coordinate. */
export function eqFrequencyToX(frequency: number): number {
  const value = clamp(
    frequency,
    EQ_MIN_FREQUENCY,
    EQ_MAX_FREQUENCY,
    EQ_MIN_FREQUENCY,
  );
  return (
    Math.log2(value / EQ_MIN_FREQUENCY) /
    Math.log2(EQ_MAX_FREQUENCY / EQ_MIN_FREQUENCY)
  );
}

/** Convert a normalized logarithmic X coordinate to frequency. */
export function eqXToFrequency(x: number): number {
  const position = clamp(x, 0, 1, 0);
  return (
    EQ_MIN_FREQUENCY *
    Math.pow(EQ_MAX_FREQUENCY / EQ_MIN_FREQUENCY, position)
  );
}

/** Convert a normalized top-to-bottom Y coordinate to gain in dB. */
export function eqYToGain(y: number): number {
  return -(clamp(y, 0, 1, 0.5) - 0.5) * 2 * EQ_MAX_GAIN;
}

/** Convert gain in dB to a normalized top-to-bottom Y coordinate. */
export function eqGainToY(gain: number): number {
  return 0.5 - clamp(gain, -EQ_MAX_GAIN, EQ_MAX_GAIN, 0) / (2 * EQ_MAX_GAIN);
}
