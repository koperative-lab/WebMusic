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
