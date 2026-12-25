import type {Rational} from '../../core';

/** A positive frequency multiplier. Fraction formats preserve the integers until division. */
export type PitchRatio = number | string | readonly [number, number] | Rational;

function positive(value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) throw new RangeError('A frequency or ratio must be finite and positive.');
  return value;
}

function fraction(num: number, den: number): number {
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || num < 1 || den < 1) {
    throw new RangeError('A pitch fraction needs two positive safe integers.');
  }
  return num / den;
}

/** The frequency multiplier of a ratio written as a number, a fraction such as `"3/2"`, a pair or `{num, den}`. Throws unless it is positive. */
export function pitchRatio(value: PitchRatio): number {
  if (typeof value === 'number') return positive(value);
  if (typeof value === 'string') {
    const parts = /^(\d+)(?:\s*\/\s*(\d+))?$/.exec(value.trim());
    if (parts) return fraction(Number(parts[1]), Number(parts[2] ?? 1));
  } else if (Array.isArray(value)) {
    if (value.length === 2) return fraction(value[0], value[1]);
  } else if (value && typeof value === 'object' && 'num' in value) {
    return fraction(value.num, value.den);
  }
  throw new TypeError('Expected a frequency multiplier or a positive fraction.');
}

/** Signed distance from baseHz. */
export function hzToCents(hz: number, baseHz = 440): number {
  return 1200 * (Math.log2(positive(hz)) - Math.log2(positive(baseHz)));
}

/** Apply a signed distance to baseHz without limiting to the MIDI range. */
export function centsToHz(cents: number, baseHz = 440): number {
  return positive(positive(baseHz) * 2 ** (cents / 1200));
}

/** The scale `createTuning` builds: a base frequency, its steps and its period. */
export interface TuningOptions {
  /** Frequency of degree zero. */
  readonly baseHz: number;
  /** Equal divisions, or strictly ascending ratios including unison and excluding the next period. */
  readonly steps: number | readonly PitchRatio[];
  /** Ratio of the next period's root. Defaults to the octave. */
  readonly period?: PitchRatio;
}

/** A scale that turns whole degrees into frequencies. `createTuning` returns it. */
export interface PitchTuning {
  readonly baseHz: number;
  readonly period: number;
  readonly divisions: number;
  /** Whole degrees, including those below the root. */
  hzAt(degree: number, bendCents?: number): number;
}

/** Compile a repeating scale. A non-octave period is valid for both kinds of scale. */
export function createTuning({baseHz, steps, period = 2}: TuningOptions): PitchTuning {
  positive(baseHz);
  const repeat = pitchRatio(period);
  if (repeat <= 1) throw new RangeError('A tuning period must exceed unison.');
  const divisions = typeof steps === 'number' ? steps : steps.length;
  if (!Number.isSafeInteger(divisions) || divisions < 1) throw new RangeError('A scale needs a positive whole number of steps.');
  const ratios = typeof steps === 'number' ? undefined : Array.from(steps, pitchRatio);
  if (ratios && (ratios[0] !== 1 || ratios.some((r, i) => r >= repeat || (i > 0 && r <= ratios[i - 1])))) {
    throw new RangeError('Scale ratios must start at unison and rise strictly below the next period.');
  }
  return Object.freeze({
    baseHz, period: repeat, divisions,
    hzAt(degree: number, bendCents = 0): number {
      if (!Number.isSafeInteger(degree)) throw new RangeError('A scale degree must be a safe integer.');
      const oct = Math.floor(degree / divisions);
      const ratio = ratios ? repeat ** oct * ratios[degree - oct * divisions] : repeat ** (degree / divisions);
      return centsToHz(bendCents, baseHz * ratio);
    },
  });
}

/** How a glide moves between two pitches, in cents: `linear` at one speed, `smooth` easing in and out. */
export type GlideCurve = 'linear' | 'smooth';

export function checkGlide(seconds: number, duration: number, curve: GlideCurve): void {
  if (!Number.isFinite(seconds) || !(duration >= 0) || !Number.isFinite(seconds + duration)) {
    throw new RangeError('Glide time must be finite and duration non-negative.');
  }
  if (curve !== 'smooth' && curve !== 'linear') throw new RangeError('Expected a smooth or linear pitch glide.');
}

/** Fraction along a pitch glide. A zero-duration transition takes effect at its start. */
export function glideFraction(elapsed: number, duration: number, curve: GlideCurve): number {
  if (elapsed < 0) return 0;
  if (elapsed >= duration) return 1;
  const u = elapsed / duration;
  return curve === 'smooth' ? u * u * (3 - 2 * u) : u;
}

/** The chords, times and glides `compileRatioSequence` compiles. */
export interface RatioSequenceOptions {
  readonly baseHz: number;
  /** Rows in time order, each holding the same voices in the same order. */
  readonly chords: readonly (readonly PitchRatio[])[];
  /** Start in seconds of each glide to the next row. */
  readonly transitions: readonly number[];
  /** One duration for all glides, or one duration per transition, at most until the next begins. Defaults to zero. */
  readonly glideSeconds?: number | readonly number[];
  /** Both curves move in cents. Smooth eases in and out, and is the default. */
  readonly curve?: GlideCurve;
}

/** Chords of frequency ratios over one base frequency, with the glides between them. `compileRatioSequence` returns it. */
export interface RatioSequence {
  readonly baseHz: number;
  readonly voices: number;
  /** Number of chords. */
  readonly length: number;
  /** A zero-based chord index plus eased progress toward the next row. */
  stepAt(seconds: number): number;
  ratioAtStep(step: number, voice: number): number;
  hzAtStep(step: number, voice: number, bendCents?: number): number;
  hzAt(seconds: number, voice: number, bendCents?: number): number;
}

/** Seconds by which a glide may outlast its room: what rounding does to times such as `i * beat`, and far below one sample. */
const ROUNDING_SECONDS = 1e-6;

/**
 * A random-access score for polyphonic glissandi. Compile once outside the audio
 * callback. Reads allocate nothing and keep no cursor, so loops, scrubbing and
 * look-ahead drawing can use exactly the same pitch function.
 */
export function compileRatioSequence({
  baseHz, chords, transitions, glideSeconds = 0, curve = 'smooth',
}: RatioSequenceOptions): RatioSequence {
  positive(baseHz);
  const length = chords.length, voices = chords[0]?.length;
  if (!voices || transitions.length !== length - 1 ||
      (typeof glideSeconds !== 'number' && glideSeconds.length !== transitions.length)) {
    throw new RangeError('A ratio sequence needs voices and one transition between each pair of chords.');
  }
  const ratios = Array.from(chords, row => {
    if (row.length !== voices) throw new RangeError('Each chord must give every voice a ratio.');
    return Float64Array.from(row, value => {
      const ratio = pitchRatio(value);
      positive(baseHz * ratio);
      return ratio;
    });
  });
  const starts = Array.from(transitions);
  const durations = typeof glideSeconds === 'number' ? starts.map(() => glideSeconds) : Array.from(glideSeconds);
  checkGlide(0, typeof glideSeconds === 'number' ? glideSeconds : 0, curve);
  for (let i = 0; i < starts.length; i++) {
    checkGlide(starts[i], durations[i], curve);
    const room = i ? starts[i] - starts[i - 1] : Infinity;
    if (starts[i] < 0 || room <= 0 || (i && durations[i - 1] - room > ROUNDING_SECONDS)) {
      throw new RangeError('Transitions must start at increasing non-negative seconds without overlap.');
    }
    if (i) durations[i - 1] = Math.min(durations[i - 1], room);
  }
  function stepAt(seconds: number): number {
    if (!Number.isFinite(seconds)) throw new RangeError('Expected a finite position in seconds.');
    let lo = 0, hi = starts.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (starts[mid] <= seconds) lo = mid + 1;
      else hi = mid;
    }
    const i = lo - 1;
    return i < 0 ? 0 : i + glideFraction(seconds - starts[i], durations[i], curve);
  }
  function ratioAtStep(step: number, voice: number): number {
    if (!Number.isInteger(voice) || voice < 0 || voice >= voices || !(step >= 0 && step <= length - 1)) {
      throw new RangeError('Voice or step outside the ratio sequence.');
    }
    const i = Math.floor(step), start = ratios[i][voice];
    if (i === step) return start;
    return 2 ** ((1 - (step - i)) * Math.log2(start) + (step - i) * Math.log2(ratios[i + 1][voice]));
  }
  const hzAtStep = (step: number, voice: number, bendCents = 0) => centsToHz(bendCents, baseHz * ratioAtStep(step, voice));
  const hzAt = (seconds: number, voice: number, bendCents = 0) => hzAtStep(stepAt(seconds), voice, bendCents);
  return Object.freeze({baseHz, voices, length, stepAt, ratioAtStep, hzAtStep, hzAt});
}
