import type {Pulse} from './tempo-onsets';

// Sparse autocorrelation. Store pairs only up to the last lag we score.
// Both the centre and the radius of the parabolic window are in bins.
export function lagSupport(pulses: Pulse[], weights: number[], bin: number, limit: number, accent = false) {
  const lags = new Float64Array(Math.ceil(limit / bin) + 1);
  for (let i = 0; i < pulses.length; i++) {
    for (let j = i + 1; j < pulses.length; j++) {
      const gap = pulses[j].time - pulses[i].time;
      if (gap > limit) break;
      const pair = weights[i] * weights[j];
      lags[Math.round(gap / bin)] += accent ? pair ** 1.5 : pair;
    }
  }
  return (centre: number, radius: number) => {
    let sum = 0;
    for (let k = Math.max(0, Math.ceil(centre - radius)); k <= Math.min(lags.length - 1, centre + radius); k++) {
      sum += lags[k] * (1 - ((centre - k) / radius) ** 2);
    }
    return sum;
  };
}

function rms(levels: number[]) {
  return Math.sqrt(levels.reduce((sum, x) => sum + x * x, 0) / levels.length);
}

// A loud entrance should not drown the answering voice. Use a geometric
// mean of the local and overall levels so quiet tails still cost evidence.
function salience(levels: number[]) {
  const overall = rms(levels);
  return levels.map((x, i) => {
    const local = rms(levels.slice(Math.max(0, i - 4), i + 5));
    return local ? Math.min(1.4, x / Math.sqrt(overall * local)) ** 1.35 : 0;
  });
}

const ascending = (a: number, b: number) => a - b;

// Describe the attacks before choosing which interval is a beat. The
// low-band and noise cues distinguish a separate voice from a backbeat.
// Measure strong-note spacings independently of the number of weak peaks.
export function attackProfile(pulses: Pulse[], levels: number[]) {
  const n = pulses.length;
  const broadband = pulses.filter(p => p.broadband).length;
  const bass = pulses.map(p => p.bass).sort(ascending);
  const upper = bass[Math.floor(.9 * (n - 1))];
  const threshold = .5 * [...levels].sort(ascending)[Math.floor(.8 * (n - 1))];
  const strong = pulses.filter((_, i) => levels[i] >= threshold);
  const intervals = strong.slice(1).map((p, i) => p.time - strong[i].time).sort(ascending);
  const spacing = intervals[Math.floor(.8 * (intervals.length - 1))];
  const attack = intervals[Math.floor(.12 * intervals.length)];
  const gaps = pulses.slice(1).map((p, i) => p.time - pulses[i].time);
  const crowded = gaps.filter(gap => gap < .127).length / n;
  return {upper, bass, broadband, spacing, attack, intervals, threshold, gaps, crowded};
}

export type AttackProfile = ReturnType<typeof attackProfile>;

// Closely spaced peaks can be independent notes or small fluctuations
// around much stronger attacks. Count both before filtering quiet peaks.
// The short windows measure attack overlap, never the duration of a beat.
function texture(pulses: Pulse[], levels: number[], profile: AttackProfile) {
  const n = pulses.length;
  const {broadband, bass, upper, threshold, intervals, gaps, spacing, attack, crowded} = profile;
  if (intervals.length < 5 || broadband > .38 * n || bass.filter(b => b > .55).length > .12 * n ||
      bass.filter(b => b > .1).length > .6 * n) return;
  if (pulses[0].broadband && bass.filter(b => !b).length > .55 * n) return;
  let rapid = 0, ripples = 0;
  for (let i = 0; i < gaps.length; i++) {
    if (gaps[i] >= .112) continue;
    if (levels[i] >= threshold && levels[i + 1] >= threshold) rapid++;
    else ripples++;
  }
  const relative = levels.map((x, i) => x / Math.max(...levels.slice(Math.max(0, i - 3), i + 4), Number.MIN_VALUE));
  const presence = relative.sort(ascending)[Math.floor(n / 2)];
  // Occasional noisy attacks in an otherwise pitched passage can mark
  // the entrance of a second line. Do not require a chain of rapid notes.
  const mixed = broadband > 0 && broadband < .2 * n && n >= 16 && bass[Math.floor(n / 2)] > 0;
  const even = presence > .42 && upper < .14 &&
    (mixed || (crowded > .52 && rapid > .15 * n) || (pulses[0].broadband && crowded > .22 && n >= 28));
  const clustered = !even && upper > .04 && ripples >= .28 * n && crowded > .48 &&
    (rapid >= .05 * n || crowded > .61);
  if (!clustered) {
    const tonal = upper < .044 &&
      ((rapid >= .08 * n && attack < .115) || (upper < .019 && spacing < .32 && attack < .18));
    if (n < 18 && rapid < 3 && crowded <= .58) return;
    if (!even && !(tonal && (presence > .35 || upper < .02 || ripples < .35 * n))) return;
    if (!broadband && !bass[Math.floor((n - 1) / 2)]) return;
  }
  // Count less of the extra mass from a wide lag window when the notes
  // themselves are dense and distinct. A diffuse cluster needs that mass.
  const power = clustered ? (upper > .13 ? .15 : .15 + .2 * Math.max(0, Math.min(1, (n - 64) / 64))) : .6;
  return {clustered, spacing, rapid, attack, power};
}

// Once fast triplets approach the onset resolution their short gaps
// can merge. A long, short, short, long sequence still spans two equal
// beats. Require repetition without reusing any interval.
function splitTriplets(pulses: Pulse[], gaps: number[], period: number) {
  let count = 0, total = 0;
  for (let i = 0; i + 3 < gaps.length; i++) {
    if (Math.abs(gaps[i] / period - 1) > .23 || Math.abs(gaps[i + 3] / period - 1) > .23 ||
        Math.abs(2 * gaps[i + 1] / period - 1) > .23 || Math.abs(2 * gaps[i + 2] / period - 1) > .23) continue;
    const left = pulses[i + 2].time - pulses[i].time;
    const right = pulses[i + 4].time - pulses[i + 2].time;
    if (Math.abs(left / right - 1) > .15) continue;
    total += left + right;
    count++;
    i += 3;
  }
  return count >= 2 ? total / (2 * count) : period;
}

// A weak ripple next to a much stronger attack contributes less than
// the same rise in a quiet phrase. Cap the influence of a loud pickup
// with a robust reference level across the entire observation.
export function accentPeriod(pulses: Pulse[], levels: number[]) {
  const peak = levels.slice().sort(ascending)[Math.floor(.9 * (levels.length - 1))];
  if (!(peak > 0)) return;
  const weights = levels.map((level, i) => {
    const local = Math.max(...levels.slice(Math.max(0, i - 3), i + 4));
    return local ? Math.min(1, 1.4 * level / Math.sqrt(peak * local)) ** 1.8 : 0;
  });
  const strong = pulses.filter((_, i) => weights[i] > .32);
  if (strong.length < 5) return;
  const span = strong[strong.length - 1].time - strong[0].time;
  const gaps = strong.slice(1).map((p, i) => p.time - strong[i].time).sort(ascending);
  const longest = Math.min(span / 3, 5 * gaps[Math.floor(.85 * gaps.length)]);
  const bins = 256, bin = longest / bins;
  if (!(bin > 0)) return;
  const support = lagSupport(pulses, weights, bin, Math.min(4.1 * longest, pulses[pulses.length - 1].time - pulses[0].time));

  // Compare whole beats, pairs and triplets. Penalise grids that need
  // still finer divisions. Measure the lag tolerance in fractions of
  // each period, with a floor for quantisation. Correct for wider
  // windows collecting more unrelated attacks at longer lags.
  function fit(k: number) {
    const radius = Math.max(1.5, .066 * k);
    const at = (x: number) => support(x * k, radius);
    const regular = at(1) + .67 * at(2) + .45 * at(3) + .33 * at(4);
    const pairs = at(.5) + .5 * at(1.5) + .25 * at(2.5);
    const thirds = at(1 / 3) + at(2 / 3) + .5 * (at(4 / 3) + at(5 / 3));
    const fine = at(.25) + .5 * at(.75) + .5 * at(1.25) + at(1 / 6);
    const floor = .5 * (at(.8) + at(1.2));
    return (regular + .42 * pairs + .35 * thirds - .6 * fine - .4 * floor) / radius ** .3;
  }
  let best = 0, index = 0;
  for (let k = 3; k <= bins; k++) {
    const score = fit(k);
    if (score > best) {
      best = score;
      index = k;
    }
  }
  if (!index) return;
  const rival = Math.max(0, ...[.5, 1 / 3, 2 / 3, 1.5, 2, 3].map(ratio => fit(ratio * index)));
  const period = index * bin;
  return {period, margin: 1 - rival / best, span, strong, mass: weights.reduce((a, b) => a + b, 0)};
}

// Compare the whole, half and third subdivisions of the same candidate.
// A common pulse across two voices has strong halves AND thirds. Its
// octave below also needs frequent quarters and sixths. Check those at
// several phases, and subtract the nearby floor between these harmonics.
export function interleavedPeriod(pulses: Pulse[], levels: number[], profile: AttackProfile) {
  const features = texture(pulses, levels, profile);
  if (!features) return;
  const gaps = profile.gaps.slice().sort(ascending);
  const span = pulses[pulses.length - 1].time - pulses[0].time;
  const longest = Math.min(span / 2, 6 * gaps[Math.floor(.92 * gaps.length)]);
  const bins = 320, bin = longest / bins;
  if (!(bin > 0)) return;
  const support = lagSupport(pulses, salience(levels), bin, Math.min(span, longest * 4.1));
  const spacing = Math.min(features.spacing, 2 * gaps[Math.floor(.36 * gaps.length)]);
  const width = (k: number) => Math.max(1.7, Math.min(.052 * k, .052 / bin));
  let best = 0, peak = 0;
  for (let k = Math.max(2, Math.floor(gaps[0] / bin)); k <= bins; k++) {
    const radius = width(k);
    const at = (x: number) => support(x * k, radius);
    const regular = at(1) + .65 * at(2) + .45 * at(3) + .3 * at(4);
    const halves = at(.5) + .5 * (at(1.5) + at(2.5));
    const thirds = at(1 / 3) + at(2 / 3) + .5 * (at(5 / 3) + at(4 / 3));
    const quarters = at(.25) + .5 * (at(.75) + at(1.25));
    const nearby = .5 * (at(.8) + at(1.2));
    const evidence = regular + .3 * halves + .36 * thirds - .2 * nearby - .5 * quarters - .7 * at(1 / 6);
    // Only distinct attacks supply a tie-breaker. Derive it from this
    // passage, so an octave change in the input can move the whole search.
    const penalty = features.clustered ? 0 : .22 * Math.log2(k * bin / spacing) ** 2;
    const score = evidence / (radius ** features.power) / (1 + penalty);
    if (score > best) {
      peak = k;
      best = score;
    }
  }
  if (!peak) return;
  if (!features.clustered && profile.upper < .04 && profile.crowded > .68 && pulses.length >= 14) {
    peak = splitTriplets(pulses, profile.gaps, peak * bin) / bin;
  }
  const radius = width(peak);
  let aligned = 0, nearby = 0;
  for (let i = 1; i <= 4; i++) {
    aligned += support(i * peak, radius) / i;
    nearby += (support(i * peak - 2.5 * radius, radius) + support(i * peak + 2.5 * radius, radius)) / (2 * i);
  }
  if (aligned > 0) return {...features, period: peak * bin, clarity: aligned / Math.hypot(aligned, nearby)};
}
