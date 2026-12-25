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
export function joins(channels: number, sound: (channel: number, frame: number) => number, start: number, end: number): boolean {
  const near = Math.min(64, end - start - 2);
  for (let channel = 0; channel < channels; channel++) {
    const bend = (a: number, b: number, c: number) => Math.abs(sound(channel, a) - 2 * sound(channel, b) + sound(channel, c));
    let own = 0;
    for (let i = 1; i <= near; i++) {
      own = Math.max(own, bend(start + i - 1, start + i, start + i + 1), bend(end - i, end - i - 1, end - i - 2));
    }
    if (Math.max(bend(end - 2, end - 1, start), bend(end - 1, start, start + 1)) > 2 * own + 1e-6) return false;
  }
  return true;
}

/** How many places of a search are compared in full. */
const places = 6;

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
  private readonly stride: number;
  private readonly found = new Float64Array(places);
  private readonly ranks = new Float64Array(places);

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
    // At most 90 µs, whatever the transposition: the search runs over the
    // recording, and wider steps pass over the peak of a bright note.
    this.stride = Math.max(1, Math.floor(span / 192));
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

  private energy(every: number): number {
    let sum = 0;
    const {pair, points: {length}, reference} = this;
    for (const c of pair) {
      for (let i = 0; i < length; i += every) sum += reference[c * length + i] ** 2;
    }
    return sum;
  }

  private score(grain: Grain, candidate: number, energy: number, every = 1): number {
    let dot = 0, own = 0;
    const {pair, points, reference, samples} = this, {length} = points;
    const within = candidate >= grain.low && candidate + points[length - 1] < grain.high;
    for (const c of pair) {
      const data = samples[c], first = c * length;
      for (let i = 0; i < length; i += every) {
        const at = candidate + points[i];
        const x = data[within ? at : fold(grain, at)];
        dot += reference[first + i] * x;
        own += x * x;
      }
    }
    return 2 * dot / (energy + own);
  }

  /** Compare half of the points at every stride, and keep the best peaks. */
  private sift(grain: Grain, lo: number, hi: number, centre: number, near: number) {
    const {found, ranks, stride} = this, energy = this.energy(2);
    ranks.fill(-Infinity);
    let before = -Infinity, here = -Infinity;
    for (let p = lo; p <= hi + stride; p += stride) {
      const next = p <= hi ? this.score(grain, p, energy, 2) - near * Math.abs(p - centre) : -Infinity;
      if (here > before && here >= next) {
        let worst = 0;
        for (let k = 1; k < places; k++) if (ranks[k] < ranks[worst]) worst = k;
        if (here > ranks[worst]) {
          found[worst] = p - stride;
          ranks[worst] = here;
        }
      }
      before = here;
      here = next;
    }
  }

  /**
   * Search between `lower` and `upper` near `target`. The sound now heard is
   * `fraction` of a frame beyond the reference, and would simply go on at
   * `onward`, if that is within reach. With `more`, the reference has a sound
   * besides, which goes on by itself.
   */
  find(grain: Grain, target: number, lower: number, upper: number, onward: number, step: number, fraction: number, more: boolean): number {
    const {found, ranks, reach, stride} = this, energy = this.energy(1);
    const centre = Math.round(Math.max(lower, Math.min(upper, target)));
    if (!energy) return centre;
    // Where a boundary cuts the search short, look further on its other side.
    let hi = Math.min(upper, Math.max(centre, lower + reach) + reach);
    const lo = Math.ceil(Math.max(lower, Math.min(centre, hi - reach) - reach));
    hi = Math.floor(hi);
    // Among equally good cycles take the one nearest the transport. Nothing
    // fits better than what simply goes on, unless the grain leaves its loop or
    // turns round where that does not.
    const near = .006 / Math.max(1, Math.round(this.hop * step));
    const goesOn = onward >= lower && onward <= upper && Math.abs(onward - target) <= reach;
    let best = goesOn ? onward : centre, fit = goesOn && !more ? this.score(grain, Math.round(onward), energy) : 1;
    let rank = goesOn ? fit - near * Math.abs(onward - centre) : -Infinity;
    this.sift(grain, lo, hi, centre, near);
    for (let k = 0; k < places; k++) {
      if (ranks[k] === -Infinity) continue;
      // Within a cycle only the waveform counts.
      let place = found[k], top = this.score(grain, place, energy);
      for (let by = stride; by > 1;) {
        by = Math.ceil(by / 4);
        const middle = place;
        for (let p = Math.max(lo, middle - 3 * by); p <= Math.min(hi, middle + 3 * by); p += by) {
          const candidate = p === middle ? top : this.score(grain, p, energy);
          if (candidate > top) {
            place = p;
            top = candidate;
          }
        }
      }
      const candidate = top - near * Math.abs(place - centre);
      if (candidate > rank) {
        best = place;
        fit = top;
        rank = candidate;
      }
    }
    if (goesOn && Math.abs(best - onward) < 1) return onward;
    // Interpolate the correlation peak. Rounding each successive match
    // to a whole source frame would accumulate as a small pitch shift.
    if (best > lo && best < hi) {
      const l = this.score(grain, best - 1, energy), r = this.score(grain, best + 1, energy);
      const curvature = 2 * fit - l - r;
      if (curvature > 0) best += Math.max(-.5, Math.min(.5, .5 * (r - l) / curvature));
    }
    return best + fraction;
  }
}
