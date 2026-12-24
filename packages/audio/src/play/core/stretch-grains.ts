/** A read of a sound, and the frames of it that the read and its filter may use. */
export interface Grain {
  at: number;
  low: number;
  /** Before this frame the read turns round, or goes on from `loop`. */
  high: number;
  /** Where a circular range starts, or −1. */
  loop: number;
}

/** Where a read stands that turns round at its last frame, and again at `start`. */
export function reflect(position: number, start: number, last: number): number {
  if (position <= last) return position;
  const span = last - start;
  return span > 0 ? last - Math.abs(span - (position - start) % (2 * span)) : last;
}

/**
 * Where a grain stands in its range. A seek has no earlier match for its first
 * grain, and a short tail can end before the overlap does. Turn round at the
 * boundary rather than cutting it to silence.
 */
export function fold({low, high, loop}: Grain, at: number): number {
  if (at >= low && at < high - 1) return at;
  if (loop < 0) return at < low ? low : reflect(at, low, high - 1);
  if (at < low && low !== loop) return low;
  const past = (at - loop) % (high - loop);
  return past < 0 ? past + high : past + loop;
}

/**
 * Whether a loop goes on from its last frame to its first as smoothly as the
 * sound around them. Compare the bend at the seam with those nearby.
 */
export function joins(channels: readonly Float32Array[], start: number, end: number): boolean {
  const near = Math.min(64, end - start - 2);
  for (const data of channels) {
    const bend = (a: number, b: number, c: number) => Math.abs(data[a] - 2 * data[b] + data[c]);
    let own = 0;
    for (let i = 1; i <= near; i++) {
      own = Math.max(own, bend(start + i - 1, start + i, start + i + 1), bend(end - i, end - i - 1, end - i - 2));
    }
    if (Math.max(bend(end - 2, end - 1, start), bend(end - 1, start, start + 1)) > 2 * own + 1e-6) return false;
  }
  return true;
}

/**
 * Finds the place where a sound goes on like what is heard now. All channels
 * share it. The search never allocates and compares two channels at most.
 */
export class GrainMatch {
  /** The frames of the overlap that are compared. */
  readonly points: Uint32Array;
  /** What each channel would go on to play at those frames. */
  readonly reference: Float32Array;
  private readonly offsets: Uint32Array;
  private readonly span: number;
  private readonly pair: number[];
  private readonly reach: number;

  constructor(private readonly samples: readonly Float32Array[], sampleRate: number, private readonly hop: number, step: number) {
    // Stagger the comparison points within their strides. Uniform
    // decimation can miss an entire tone when its period divides the stride.
    const span = this.span = Math.ceil(hop * step);
    const stride = Math.max(1, Math.floor(span / 48));
    this.offsets = Uint32Array.from({length: Math.ceil(span / stride)}, (_, i) => Math.min(span - 1, i * stride + i % stride));
    this.points = this.offsets.slice();
    this.reference = new Float32Array(samples.length * this.points.length);
    this.pair = samples.map((_, c) => c).slice(0, 2);
    // The lowest note of a piano repeats every 36.4 ms. Only a search over a
    // whole cycle finds its phase again, however long the overlap is.
    this.reach = Math.ceil(sampleRate * .0185);
  }

  /** Compare what an overlap will mix: this many source frames. */
  spread(frames: number) {
    for (let i = 0; i < this.points.length; i++) this.points[i] = this.offsets[i] * frames / this.span;
  }

  /**
   * Rank the channels once per overlap by the local AC energy of their
   * references, and return the first. A silent front pair or a DC offset must
   * not steer the shared lag.
   */
  rank(): number {
    const {pair, samples, points: {length}, reference} = this;
    if (samples.length <= 2) return pair[0];
    let first = 0, second = 0, high = 0, low = 0;
    for (let c = 0; c < samples.length; c++) {
      let sum = 0, squares = 0;
      for (let i = 0; i < length; i++) {
        const x = reference[c * length + i];
        sum += x;
        squares += x * x;
      }
      const energy = length * squares - sum * sum;
      if (energy > high) {
        second = first;
        low = high;
        first = c;
        high = energy;
      } else if (energy > low) {
        second = c;
        low = energy;
      }
    }
    pair[0] = first;
    pair[1] = low ? second : first;
    return first;
  }

  private score(grain: Grain, candidate: number, energy: number): number {
    let dot = 0, own = 0;
    const {pair, points, reference, samples} = this, {length} = points;
    const within = candidate >= grain.low && candidate + points[length - 1] < grain.high;
    for (const c of pair) {
      const data = samples[c], first = c * length;
      for (let i = 0; i < length; i++) {
        const at = candidate + points[i];
        const x = data[within ? at : fold(grain, at)];
        dot += reference[first + i] * x;
        own += x * x;
      }
    }
    return 2 * dot / (energy + own);
  }

  /**
   * Search between `lower` and `upper` near `target`. The sound now heard is
   * `fraction` of a frame beyond the reference, and would simply go on at
   * `onward`, if that is within reach.
   */
  find(grain: Grain, target: number, lower: number, upper: number, onward: number, step: number, fraction: number): number {
    const {reach, reference, points: {length}} = this, span = Math.max(1, Math.round(this.hop * step));
    let energy = 0;
    for (const c of this.pair) {
      for (let i = 0; i < length; i++) energy += reference[c * length + i] ** 2;
    }
    const centre = Math.round(Math.max(lower, Math.min(upper, target)));
    if (!energy) return centre;
    // Where a boundary cuts the search short, look further on its other side.
    let hi = Math.min(upper, Math.max(centre, lower + reach) + reach);
    const lo = Math.max(lower, Math.min(centre, hi - reach) - reach);
    hi = Math.max(lo, hi);
    // Among equally good cycles take the one nearest the transport.
    const near = .006 / span;
    let best = centre, score = this.score(grain, centre, energy);
    const goesOn = onward >= lower && onward <= upper && Math.abs(onward - target) <= reach;
    if (goesOn && 1 - near * Math.abs(onward - centre) >= score) {
      best = onward;
      score = 1 - near * Math.abs(onward - centre);
    }
    const stride = Math.max(1, Math.floor(span / 96));
    for (let p = Math.ceil(lo); p <= hi; p += stride) {
      const candidate = this.score(grain, p, energy) - near * Math.abs(p - centre);
      if (candidate > score) {
        best = p;
        score = candidate;
      }
    }
    // Beside its own continuation nothing fits better than that.
    if (goesOn && Math.abs(best - onward) < 1) return onward;
    // Within that cycle only the waveform counts.
    const left = Math.max(lo, best - stride), right = Math.min(hi, best + stride);
    score = this.score(grain, best, energy);
    for (let p = Math.ceil(left); p <= right; p++) {
      const candidate = this.score(grain, p, energy);
      if (candidate > score) {
        best = p;
        score = candidate;
      }
    }
    // Interpolate the correlation peak. Rounding each successive match
    // to a whole source frame would accumulate as a small pitch shift.
    if (best > lo && best < hi) {
      const l = this.score(grain, best - 1, energy), r = this.score(grain, best + 1, energy);
      const curvature = 2 * score - l - r;
      if (curvature > 0) best += Math.max(-.5, Math.min(.5, .5 * (r - l) / curvature));
    }
    return best + fraction;
  }
}
