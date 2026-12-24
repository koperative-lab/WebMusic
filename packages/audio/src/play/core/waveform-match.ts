// Compare the continuation of the last grain with a candidate. Sum across
// channels before normalizing so even opposite-polarity stereo keeps one lag.
// A symmetric energy denominator also penalizes mismatched levels.
export function similarity(channels: readonly Float32Array[], a: number, b: number, hop: number, stride: number) {
  let dot = 0, energy = 0;
  for (const data of channels) {
    for (let i = 0; i < hop; i += stride) {
      const x = data[a + i], y = data[b + i];
      dot += x * y;
      energy += x * x + y * y;
    }
  }
  return energy > 0 ? 2 * dot / energy : 0;
}

// WSOLA: find a matching wave shape near the desired source position.
// Search coarsely, then refine at single-sample resolution. A small cost
// for moving away from the clock prevents wandering on periodic material.
export function align(channels: readonly Float32Array[], reference: number, target: number, hop: number) {
  // Search a full 40 ms span so a low bass note can match one full cycle.
  const radius = hop;
  const lo = Math.max(0, target - radius);
  const hi = Math.min(channels[0].length - hop * 2, target + radius);
  const step = Math.max(1, Math.floor(radius / 240));
  const stride = Math.max(1, Math.floor(hop / 160));
  let best = target;
  let score = similarity(channels, reference, target, hop, stride);
  if (score === 1) return target;
  for (let p = lo; p <= hi; p += step) {
    const distance = (p - target) / radius;
    const value = similarity(channels, reference, p, hop, stride) - .005 * distance * distance;
    if (value > score) {
      best = p;
      score = value;
    }
  }
  const start = Math.max(lo, best - step + 1);
  const end = Math.min(hi, best + step - 1);
  score = similarity(channels, reference, target, hop, 1);
  best = target;
  for (let p = start; p <= end; p++) {
    const distance = (p - target) / radius;
    const value = similarity(channels, reference, p, hop, 1) - .005 * distance * distance;
    if (value > score) {
      best = p;
      score = value;
    }
  }
  return best;
}

// Match the waveform immediately before the attack against a clean earlier
// interval. If periodic, continue that sound underneath the hit. Only the
// difference travels with the attack, leaving e.g. a held bass note intact.
export function predictionLag(input: readonly Float32Array[], start: number, width: number, cleanFrom: number) {
  const reference = start - width;
  if (reference - 3 * width < cleanFrom) return 0;
  const match = align(input, reference, reference - 2 * width, width);
  return similarity(input, reference, match, width, 1) >= .9 ? reference - match : 0;
}

/**
 * Carry the channels on for `count` frames past their last one, as if the
 * sound had not been cut there: repeat the end from an earlier stretch that is
 * like the last 20 ms, at one lag for all channels. A mirrored sound instead
 * turns its phase round wherever the cut misses a crest, and a spectrum hears
 * that as a second sound.
 */
export function continuation(channels: readonly Float32Array[], count: number, sampleRate: number): Float32Array[] {
  const length = channels[0].length;
  const hop = Math.min(Math.round(sampleRate * .02), length >> 2);
  const reference = length - hop;
  // 50 ms hold a full cycle of 20 Hz.
  const shortest = Math.max(1, Math.round(sampleRate * .0005));
  const longest = Math.min(Math.round(sampleRate * .05), reference);
  const step = Math.max(1, Math.floor(hop / 480)), stride = Math.max(1, Math.floor(hop / 160));
  let lag = 0;
  const search = (from: number, to: number, by: number, every: number) => {
    let best = Infinity;
    for (let l = from; l <= to; l += by) {
      // Every repeat meets the one before it with this mismatch, so weigh it
      // against the time until the next. Noise matches nowhere: it then goes on
      // with a long piece of itself, where a short one would buzz.
      const cost = (1 - similarity(channels, reference, reference - l, hop, every)) / l;
      if (cost < best) { best = cost; lag = l; }
    }
  };
  search(shortest, longest, step, stride);
  if (lag && step > 1) search(Math.max(shortest, lag - step), Math.min(longest, lag + step), 1, 1);

  return channels.map(samples => {
    const output = new Float32Array(count);
    // Follow the level that the very end has against the earlier stretch, so
    // that a sound which has faded out stays silent. Every channel fades alone.
    const near = Math.min(Math.max(1, Math.round(sampleRate * .004)), length - lag);
    let energy = 0, earlier = 0;
    for (let i = length - near; i < length; i++) {
      energy += samples[i] ** 2;
      earlier += samples[i - lag] ** 2;
    }
    if (!energy) return output;
    if (!lag) {
      // Too short to compare. Reflect it as often as it takes.
      const period = 2 * (length - 1);
      for (let i = 0; i < count; i++) {
        const folded = period ? (length + i) % period : 0;
        output[i] = samples[Math.min(folded, period - folded)];
      }
      return output;
    }
    const level = earlier > energy ? Math.sqrt(energy / earlier) : 1;
    // A tone lower than the search meets its earlier self with a step. Bridge
    // it within 1 ms. The next repeats copy this and join by themselves.
    const gap = samples[length - 1] - level * samples[length - 1 - lag];
    const join = Math.min(lag, Math.round(sampleRate * .001));
    for (let i = 0; i < count; i++) {
      output[i] = level * (i < lag ? samples[length + i - lag] : output[i - lag]);
      if (i < join) output[i] += gap * .5 * (1 + Math.cos(Math.PI * (i + 1) / (join + 1)));
    }
    return output;
  });
}
