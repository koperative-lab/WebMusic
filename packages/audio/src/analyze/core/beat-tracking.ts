import {createFFT, hannWindow} from '@webmusic/kernel/processor-worklet';
import {BeatGrid, MAX_GENERATED_BEATS} from '../../core/time/BeatGrid';
import type {TempoResult} from './types';
import {accentPattern, bassPulsePattern, crossRhythmPattern, denseBassPattern, dividesInThirds, pairedOpening, ternaryPeriod, type PulsePattern} from './pulse-pattern';
import {accentPeriod, attackProfile, interleavedPeriod, lagSupport, type AttackProfile} from './pulse-lags';
import {normalizePulseLevels, tempoOnsets, type Pulse} from './tempo-onsets';

// A pitched bass attack is useful evidence, but a broadband snare may
// carry the other half of the beat. Use the same balance on both paths.
export function emphasis(p: Pulse) {
  return p.strength * (.85 + .3 * p.bass);
}

function weight(p: Pulse) {
  return Math.min(1, emphasis(p));
}

// Allow half a millisecond for sample rounding at the search boundaries.
export const PERIOD_TOLERANCE = .0005;

// A pitched voice and a broadband one can trade beats, in either order.
// Require comparable attacks so a soft hi-hat can still be a subdivision.
export function isBackbeat(previous: Pulse, pulse: Pulse) {
  const a = emphasis(previous), b = emphasis(pulse);
  if (previous.bass >= .55 && pulse.broadband && b >= .4 * a) return true;
  return Boolean(previous.broadband) !== Boolean(pulse.broadband) && Math.min(a, b) > .4 * Math.max(a, b);
}

// A short lag can describe every eighth note. Compare the two possible
// pickup phases before treating those attacks as beats.
// Test unclipped levels: the autocorrelation caps loud attacks at unity.
export function alternatingAccents(pulses: Pulse[], period: number, level: (p: Pulse) => number, start = 0) {
  if (pulses.length - start < 4) return false;
  let direction = 1, balance = 0, backbeats = 0;
  for (let i = start + 1; i < pulses.length; i++) {
    const a = pulses[i - 1], b = pulses[i];
    const span = (b.time - a.time) / period;
    // An omitted offbeat leaves the next accent on the same phase.
    if (Math.round(span) % 2) direction *= -1;
    if (Math.abs(span - 1) > .15) continue;
    if (isBackbeat(a, b)) backbeats++;
    const left = level(a), right = level(b);
    if (Math.min(left, right) < .6 * Math.max(left, right)) {
      balance += direction * Math.sign(left - right);
    }
  }
  if (backbeats * 4 >= pulses.length - start || Math.abs(balance) < .75 * (pulses.length - start - 1)) return false;
  // In four-beat metre the apparent strong phase can itself alternate
  // between a downbeat and a secondary accent. In that case the original
  // attacks already describe beats, not a succession of identical pairs.
  const strong = start + (balance > 0 ? 1 : 0);
  let secondary = 0, compared = 0;
  for (let i = strong + 2; i < pulses.length; i += 2) {
    if (Math.abs((pulses[i].time - pulses[i - 2].time) / period - 2) > .15) continue;
    const a = level(pulses[i - 2]), b = level(pulses[i]);
    if (Math.min(a, b) < .72 * Math.max(a, b)) secondary++;
    compared++;
  }
  return !compared || secondary < .75 * compared;
}

// A passage can alternate between even subdivisions, triplets and single
// notes. The shortest lag may win even though the same slower pulse runs
// through all three. Look for recurring pairs with a missing midpoint.
// Require both count and accent support: many quiet peaks between genuine
// fast beats must not turn a fast line into a slow one.
function interruptedSubdivision(pulses: Pulse[], period: number, live = false) {
  // If the proposed interval already spans several attacks it is more
  // likely to be the beat. A short live window needs stronger evidence
  // than a whole passage before we can group those attacks again.
  const intervals = pulses.length - 1;
  if (live && period * intervals > 1.3 * (pulses[intervals].time - pulses[0].time)) return false;
  let singles = 0, missing = 0, irregular = 0;
  let pairs = 0, open = 0, weight = 0, openWeight = 0;
  for (let i = 1; i < pulses.length; i++) {
    const last = pulses[i];
    const gap = (last.time - pulses[i - 1].time) / period;
    if (Math.abs(gap - 1) < .16) singles++;
    else if (gap > 1.6) missing += Math.min(2, Math.round(gap) - 1);
    else if (gap > .45) irregular++;
    for (let j = i - 1; j >= 0; j--) {
      const first = pulses[j];
      const span = (last.time - first.time) / period;
      if (span > 2.16) break;
      if (Math.abs(span - 2) >= .16) continue;
      const strength = emphasis(first) * emphasis(last);
      pairs++;
      weight += strength;
      let middle = false;
      for (let k = j + 1; k < i; k++) {
        if (Math.abs((pulses[k].time - first.time) / period - 1) < .16) { middle = true; break; }
      }
      if (!middle) { open++; openWeight += strength; }
    }
  }
  // Only a gap close to the candidate period directly supports it.
  // A skipped attack counts as weaker evidence in a short window.
  if (live ? singles + .2 * missing < .4 * intervals : singles < .1 * intervals) return false;
  if (pairs < 2 || pairs < singles / 2 || (missing < 2 && irregular < 2)
      || open < .1 * pairs || openWeight < .05 * weight) return false;
  // With a recurring bass part, weak pairs may come from the upper
  // voices alone. Compare their mean weight with the complete pairs.
  if (openWeight / open < .5 * weight / pairs) {
    const bass = pulses.filter(p => p.bass >= .55).length;
    if (bass * 8 >= pulses.length) return false;
  }
  return true;
}

// Every multiple of a metronomic pulse is also an autocorrelation peak.
// If spacing and level both stay uniform, there is no evidence to skip
// attacks just because a multiple lies nearer the middle of the search.
function evenlyPlayedBeats(pulses: Pulse[], spacing: number, tolerance = .04) {
  let minimum = Infinity, maximum = 0;
  // Alternating pitched and noisy attacks can disagree by more than
  // one analysis hop. Require the same alternation throughout the run.
  const backbeat = pulses.length >= 5 && pulses.every((p, i) => !i || isBackbeat(pulses[i - 1], p));
  const accents = [0, 0, 0, 0];
  for (let i = 0; i < pulses.length; i++) {
    const strength = pulses[i].rawStrength ?? pulses[i].strength;
    minimum = Math.min(minimum, strength);
    maximum = Math.max(maximum, strength);
    if (i < pulses.length - pulses.length % 4) accents[i % 4] += strength;
    if (i && Math.abs((pulses[i].time - pulses[i - 1].time) / spacing - 1) > (backbeat ? .25 : tolerance)) return false;
  }
  if (backbeat || minimum >= .65 * maximum) return true;
  // A strong downbeat and a lighter secondary accent in each group of
  // four can also make the two-beat lag win. Require a clear second level
  // above both weak beats. Avoid collapsing an already articulated bar
  // while a live tracker is still observing the second one.
  if (pulses.length < 4) return false;
  const first = accents.indexOf(Math.max(...accents));
  const secondary = accents[(first + 2) % 4];
  const weaker = Math.max(accents[(first + 1) % 4], accents[(first + 3) % 4]);
  return secondary < .8 * accents[first] && secondary > 1.3 * weaker;
}

// A repeated bass entry under evenly spaced upper notes can mark the
// beat even when those notes are louder. Require the same subdivision
// and a distinct register in every group. A lone bass hit is not metre.
function bassLayer(pulses: Pulse[], shortest: number, longest: number) {
  if (pulses.length < 8) return;
  let first = -1, previous = -1, divisions = 0, intervals = 0;
  for (let i = 0; i < pulses.length; i++) {
    if (pulses[i].bass < .1) {
      if (pulses[i].broadband) return;
      continue;
    }
    if (pulses[i].bass < .55) return;
    if (previous < 0) first = i;
    else {
      divisions ||= i - previous;
      if (divisions < 2 || divisions > 4 || i - previous !== divisions) return;
      const gap = pulses[i].time - pulses[previous].time;
      if (gap < shortest - PERIOD_TOLERANCE || gap > longest + PERIOD_TOLERANCE) return;
      for (let j = 1; j < divisions; j++) {
        const phase = (pulses[previous + j].time - pulses[previous].time) / gap;
        if (Math.abs(phase * divisions - j) > .15) return;
      }
      intervals++;
    }
    previous = i;
  }
  if (intervals < 3 || first >= divisions || pulses.length - previous > divisions) return;
  return pulses.filter(p => p.bass >= .55);
}

interface ObservedPattern extends PulsePattern {
  // With a separate voice, score the beat on that voice alone.
  anchor?: 'bass' | 'crossing';
}

// Look at the two registers before comparing accent levels. A broadband
// backbeat can be as quiet as an offbeat but still belongs on the grid.
export function observedPattern(pulses: Pulse[], shortest: number, longest: number, previous = 0): ObservedPattern | undefined {
  const bass = bassLayer(pulses, shortest, longest);
  if (bass) return {period: (bass[bass.length - 1].time - bass[0].time) / (bass.length - 1), line: bass, anchor: 'bass'};
  const crossing = crossRhythmPattern(pulses);
  // The midpoint of a crossing can itself be the established beat.
  // A few triplet figures do not justify dropping every other beat.
  if (crossing && (!previous || Math.abs(crossing.period / previous - 2) >= .28) &&
      crossing.period >= shortest - PERIOD_TOLERANCE && crossing.period <= longest + PERIOD_TOLERANCE) {
    return {...crossing, anchor: 'crossing'};
  }
  const lower = denseBassPattern(pulses, shortest, longest) ?? bassPulsePattern(pulses, previous);
  if (lower && lower.period >= shortest - PERIOD_TOLERANCE && lower.period <= longest + PERIOD_TOLERANCE) {
    return {...lower, anchor: 'bass'};
  }
  const backbeat = pulses.some((p, i) => i > 0 && isBackbeat(pulses[i - 1], p));
  const pattern = accentPattern(pulses, backbeat);
  // Similar attack strengths across two registers do not yet rule out
  // a bass line. Let the next bass entry close the group first.
  if (pattern?.line === pulses && pulses.some(p => p.bass >= .55) &&
      pulses.some(p => p.bass < .1 && !p.broadband)) return;
  if (pattern && pattern.period >= shortest - PERIOD_TOLERANCE && pattern.period <= longest + PERIOD_TOLERANCE) return pattern;
}

interface PulseHistory {
  period: number;
  live?: boolean;
  line?: Pulse[];
  opening?: boolean;
  initial?: boolean;
  settled?: boolean;
}

interface PulseEstimate {
  period: number;
  clarity: number;
  anchors?: Pulse[];
  layered?: boolean;
  compareThirds?: boolean;
}

// Compare nearby attacks at the same local level. A loud entrance
// should not erase a quieter line later in the phrase.
export function localPulseLevels(pulses: Pulse[]): Pulse[] {
  return pulses.map((p, i) => {
    const local = pulses.slice(Math.max(0, i - 4), i + 5);
    const rms = Math.sqrt(local.reduce((s, x) => s + x.strength ** 2, 0) / local.length);
    return {...p, strength: rms ? Math.min(3, p.strength / rms) : 0};
  });
}

// A repeated pair or group of three can score well at the slower rate.
// Five low attacks in six beat slots support the intervening beats even
// with one omission. An inferred grid position cannot vote for itself.
export function hasBassRun(beats: TrackedBeat[], line: Pulse[], period: number, from: number) {
  const recent: boolean[] = [];
  let count = 0;
  for (const beat of beats) {
    if (beat.time < from - .15 * period) continue;
    const hit = beat.accent > 0 && line.some(p => p.bass >= .08 && !p.broadband && p.strength >= .8 &&
      Math.abs(p.time - beat.time) < .06 * period);
    if (hit) count++;
    recent.push(hit);
    if (recent.length > 6 && recent.shift()) count--;
    if (count >= 5) return true;
  }
  return false;
}

// A short pitched recording can begin on a subdivision, or suggest the
// duration of a whole group. Test the competing grids against the same
// attacks. Keep lag clarity out of this comparison: the candidates share
// their lag peak. Prefer a continuous path over a good fit to a fragment.
function checkBeatLevel(pulses: Pulse[], candidate: PulseEstimate, profile: AttackProfile, clustered = false) {
  const n = pulses.length;
  const {broadband, upper, spacing, intervals, crowded} = profile;
  if (n < 24 || candidate.anchors || upper > .5 || broadband > .25 * n) return candidate;
  const {period, clarity} = candidate;
  const span = pulses[n - 1].time - pulses[0].time;
  const relative = period / spacing;
  const fit = (p: number) => trackSection(pulses, {period: p, clarity: 1}, 0, Infinity);

  // A path at half the strong-note spacing must explain the intervening
  // beats. If many are inferred, try pairs with comparable coverage.
  if (relative > .38 && relative < .61 && n * period < 1.13 * span) {
    const primary = fit(period);
    if (primary && primary.path.filter(p => p.accent).length >= .8 * primary.path.length) return candidate;
    const pairs = fit(2 * period);
    if (pairs && pairs.duration > .65 * span && pairs.confidence > Math.max(.42, .9 * (primary?.confidence ?? 0))) {
      return {period: 2 * period, clarity};
    }
  }

  // A bar-level reading can explain the accents while leaving a steadier
  // line of intermediate attacks unused. Keep diffuse clusters out of
  // this test: neighbouring fluctuations are not independent notes.
  const short = intervals[Math.floor(.12 * (intervals.length - 1))];
  // If most attacks overlap, only challenge a weak reading in the
  // treble. A clear common period already explains the interleaved notes.
  const uncertainTreble = crowded > .75 && upper < .04 && clarity < .5;
  const treble = relative > 1.65 && upper < .2;
  if ((!treble && upper < .08) || period <= 4 * short || clustered ||
      (crowded >= .46 && broadband <= .01 * n && !uncertainTreble)) return candidate;
  const primary = fit(period);
  const halves = fit(period / 2), thirds = fit(period / 3);
  const merit = (section: typeof halves) => section ? section.confidence * Math.sqrt(section.duration) : 0;
  const divisions = merit(halves) >= merit(thirds) ? 2 : 3;
  const finer = divisions === 2 ? halves : thirds;
  if (!finer) return candidate;
  const bass = primary && primary.path.length >= 8 && finer.duration >= .95 * primary.duration &&
    finer.confidence > Math.max(.49, 1.25 * primary.confidence) &&
    finer.path.filter(p => p.accent > 0).length >= 1.5 * primary.path.length &&
    hasBassRun(finer.path, localPulseLevels(pulses), period / divisions, primary.path[0].time);
  const sustained = treble && relative / divisions > .61 && finer.duration > .7 * span &&
    finer.confidence > Math.max(.49, 1.1 * (primary?.confidence ?? 0));
  if (bass || sustained) {
    return {period: period / divisions, clarity: Math.max(clarity, finer.confidence)};
  }
  return candidate;
}

// A clock can settle on individual triplet notes or on pairs of them.
// Check both the spacing of the notes and the lag peaks of the full
// phrase. A run of even subdivisions alone could equally support pairs.
function tripletCorrection(pulses: Pulse[], current: number) {
  // A steady, evenly played line followed by the same notes at half
  // speed also fills both thirds of a slower grid. Keep that transition
  // with the live follower instead of regrouping its earlier attacks.
  const first = pulses.slice(0, 9);
  if (evenlyPlayedBeats(first, (first[8].time - first[0].time) / 8)) return;

  // A stray attack before a new pulse can ruin the opening intervals.
  // Allow for push and pull over the last eight beats before treating
  // an evenly played return as subdivisions of a slower pulse.
  const last = pulses.slice(-9);
  if (evenlyPlayedBeats(last, (last[8].time - last[0].time) / 8, .12)) return;
  const line = pulses.map(p => ({...p}));
  normalizePulseLevels(line);
  const local = attackProfile(line, line.map(emphasis));
  const triple = regularTriplets(line, local)?.period ?? ternaryPeriod(line, local.gaps.sort((a, b) => a - b));
  if (!triple || ![1.5, 3].some(f => Math.abs(triple / (f * current) - 1) < .1)) return;
  const peak = lagCandidate(line, 0, Infinity, {period: 0, opening: true});
  if (peak && peak.clarity > .72 && Math.abs(peak.period / triple - 1) < .06) {
    return {...peak, spacing: local.spacing, attack: local.attack, clustered: false, rapid: 0};
  }
}

// A short run of evenly spaced strong attacks can mark every second
// or third beat. Before the first lock, ask whether the quieter notes
// support a more complete path. Compare both on the same unfiltered
// history, with a full clarity score for the original interpretation.
export function finerOpening(pulses: Pulse[], period: number) {
  if (pulses.length < 16 || pulses.length > 64 || pulses.some(p => p.broadband)) return;
  const line = pulses.map(p => ({...p}));
  normalizePulseLevels(line);
  const profile = attackProfile(line, line.map(emphasis));
  if (profile.upper >= .2 || profile.crowded >= .46) return;
  const other = dominantPeriod(line, 0, Infinity, {period: 0, opening: true});
  if (!other || other.anchors || other.clarity < .65) return;
  // The same beat may span two opening notes and then three shorter
  // ones. Both groups must support that lag before trying the 3:2 path.
  const last = line.length - 1;
  const regroup = Math.abs(1.5 * other.period / period - 1) < .09 && other.clarity >= .82 &&
    pairedOpening(line, other.period) && Math.abs((line[last].time - line[last - 3].time) / other.period - 1) < .12;
  if (!regroup && (![2, 3].some(n => Math.abs(n * other.period / period - 1) < .1) ||
      Math.abs(profile.spacing / other.period - 1) > .16)) return;
  // There must still be subdivisions on the faster path. A lone
  // run of even notes does not resolve the ambiguity by itself.
  const faster = trackSection(line, other, 0, Infinity);
  if (!faster || 2 * faster.path.length > pulses.length || faster.confidence < .28 ||
      faster.path.filter(b => b.accent).length < 6 ||
      pulses[pulses.length - 1].time - faster.path[faster.path.length - 1].time > .75 * other.period) return;
  const prior = trackSection(line, {period, clarity: 1}, 0, Infinity);
  if (!prior || faster.confidence > 1.25 * prior.confidence) return {period: other.period, section: faster};
}

// Read unfiltered onsets independently of the live beat path. Never
// override a recurring pattern that the performance articulates directly.
export function openingPeriod(pulses: Pulse[], current: number) {
  const n = pulses.length;
  if (n < 12 || observedPattern(pulses, 0, Infinity)) return;
  const levels = pulses.map(emphasis);
  const profile = attackProfile(pulses, levels);
  if (current && n >= 16 && profile.broadband < .1 * n && profile.crowded < .5) {
    const correction = tripletCorrection(pulses, current);
    if (correction) return correction;
  }
  const reading = interleavedPeriod(pulses, levels, profile);
  if (reading) return reading;

  const {bass, broadband} = profile;
  // The upper line may have no usable bass accents. Refit a possible
  // half- or third-speed clock with locally normalized levels. Before
  // lock, require the independently estimated grid and the strong notes
  // to agree. Sparse arrivals alone cannot start the faster clock.
  const dense = profile.crowded > .68;
  if (n >= 14 && profile.upper < .04 && (!broadband || dense) && broadband < .2 * n) {
    const line = pulses.map(p => ({...p}));
    normalizePulseLevels(line);
    const local = attackProfile(line, line.map(emphasis));
    const {spacing, attack} = local;
    if (current) {
      // The current clock supplies no independent lag evidence here.
      const finer = checkBeatLevel(line, {period: current, clarity: 0}, local);
      if (finer.period < .75 * current) return {...finer, spacing, attack, fromGrid: true, clustered: false, rapid: 0};
    } else if (dense) {
      const first = dominantPeriod(line, 0, Infinity, {period: 0, opening: true});
      if (first && first.clarity > .45 && Math.abs(first.period / spacing - 1) < .28) {
        return {...first, spacing, attack, clustered: false, rapid: 0};
      }
    }
    return;
  }

  // A pitched bass entry between brighter notes can be much weaker than
  // the initial chord. Recheck the pulse with local gain matching when
  // neither register dominates. Use only audio already received and
  // require more evidence to move to a faster pair of subdivisions.
  if (!current || n < 16 || broadband || bass.filter(b => b > .55).length > .1 * n ||
      bass.filter(b => b > .12).length < .1 * n || bass.filter(b => b > .1).length > .6 * n) return;
  const peak = Math.max(...pulses.map(p => p.strength));
  const line = pulses.filter(p => p.strength > .015 * peak).map(p => ({...p}));
  if (line.length < 12 || line.length < .6 * n) return;
  normalizePulseLevels(line);
  if (observedPattern(line, 0, Infinity)) return;
  const estimate = dominantPeriod(line, 0, Infinity, {period: 0, opening: true});
  if (!estimate || estimate.clarity < .44 || estimate.period < .625 * current) return;
  const gaps = line.slice(1).map((p, i) => p.time - line[i].time).sort((a, b) => a - b);
  const spacing = gaps[Math.floor(.8 * gaps.length)];
  if (estimate.period <= 5 * spacing) {
    return {...estimate, spacing, clustered: false, attack: gaps[Math.floor(.12 * gaps.length)], rapid: 0};
  }
}

// A regular line of triplets also yields peaks at one and two notes.
// Check that both inner positions repeat in the lag histogram and that
// adjacent strong attacks actually fill those positions. With missing
// notes require a second estimate from complete three-note intervals.
function regularTriplets(pulses: Pulse[], profile: AttackProfile) {
  const {broadband, intervals} = profile;
  if (broadband > .05 * pulses.length || intervals.length < 9) return;
  const candidate = lagCandidate(pulses, 0, Infinity, undefined, true);
  if (!candidate || candidate.clarity < .6) return;
  const fraction = (steps: number) =>
    intervals.filter(x => Math.abs(3 * x / candidate.period - steps) < .2).length / intervals.length;
  const regular = fraction(1);
  if (regular >= .6) return candidate;
  if (!broadband && intervals.length >= .7 * pulses.length && regular >= .45 && regular + fraction(2) >= .7) {
    const triple = ternaryPeriod(pulses, profile.gaps.slice().sort((a, b) => a - b));
    if (triple && Math.abs(triple / candidate.period - 1) < .08) return candidate;
  }
}

export function dominantPeriod(
  pulses: Pulse[], minBpm: number, maxBpm: number, prior?: PulseHistory,
): PulseEstimate | undefined {
  if (pulses.length < 3) return;
  // Whole performances have longer-term evidence. On a short recording
  // with no explicit limits, compare different beat levels directly.
  let profile: AttackProfile | undefined;
  if (!prior?.live && !minBpm && maxBpm === Infinity && pulses.length >= 12 && pulses.length < 512 &&
      !observedPattern(pulses, 0, Infinity)) {
    const levels = pulses.map(emphasis);
    profile = attackProfile(pulses, levels);
    const opening = interleavedPeriod(pulses, levels, profile);
    const triplets = !opening?.clustered && regularTriplets(pulses, profile);
    if (triplets) return triplets;
    if (opening) return checkBeatLevel(pulses, opening, profile, opening.clustered);
  }
  let candidate: PulseEstimate | undefined = lagCandidate(pulses, minBpm, maxBpm, prior);
  // A short excerpt can consist entirely of subdivisions. Compare an
  // independent reading only when enough attacks rise above the local
  // background. Never replace a directly articulated pattern this way.
  if (candidate?.compareThirds && pulses.filter(p => p.strength >= .5).length * 2 >= pulses.length) {
    const layered = lagCandidate(pulses, minBpm, maxBpm, undefined, true);
    if (layered) candidate = layered;
    else if (!prior && !minBpm && maxBpm === Infinity) candidate = checkTripletSpan(pulses, candidate);
  }
  return candidate && profile ? checkBeatLevel(pulses, candidate, profile) : candidate;
}

// A run of triplets can favour every second note. Only regroup when
// that reading stops early and three consecutive groups between played
// beats support a path that continues through the slower ending.
function checkTripletSpan(pulses: Pulse[], candidate: PulseEstimate) {
  const span = pulses[pulses.length - 1].time - pulses[0].time;
  const pairs = trackSection(pulses, candidate, 0, Infinity);
  if (!pairs || pairs.duration >= 2 * span / 3) return candidate;
  const alternative = {...candidate, period: 1.5 * candidate.period};
  const thirds = trackSection(pulses, alternative, 0, Infinity);
  if (!thirds || thirds.duration < .8 * span || thirds.duration < 1.25 * pairs.duration) return candidate;
  let run = 0;
  for (let i = 1; i < thirds.path.length; i++) {
    const left = thirds.path[i - 1], right = thirds.path[i];
    run = left.accent && right.accent && dividesInThirds(pulses, left.time, right.time) ? run + 1 : 0;
    if (run >= 3) return alternative;
  }
  return candidate;
}

// The timing deviations of a played three-note figure can cancel
// across each group. Compare absolute jitter with one and two notes
// over the same performance. An even roll offers no such evidence.
function groupedJitter(line: Pulse[]) {
  if (line.length < 7) return;
  const spacing = (line[line.length - 1].time - line[0].time) / (line.length - 1);
  const deviation = (step: number) => {
    let error = 0;
    for (let i = step; i < line.length; i++) {
      const d = Math.abs(line[i].time - line[i - step].time - step * spacing);
      if (d > .15 * spacing) return Infinity;
      error += d;
    }
    return error / (line.length - step);
  };
  const one = deviation(1), two = deviation(2), three = deviation(3);
  if (one > .025 * spacing && one < Infinity && two < Infinity && three < .7 * Math.min(one, two)) {
    return 3 * spacing;
  }
}

function lagCandidate(pulses: Pulse[], minBpm: number, maxBpm: number, prior?: PulseHistory, compare = false) {
  // A tempo needs two intervals. Include groups of up to four attacks,
  // keeping an isolated rest from setting the size of the histogram.
  const gaps = pulses.slice(1).map((p, i) => p.time - pulses[i].time).sort((a, b) => a - b);
  const span = pulses[pulses.length - 1].time - pulses[0].time;
  // In longer performances many quiet peaks can lie between the notes.
  // Use the wider tail only when it still represents several intervals.
  const longRun = pulses.length >= 128 || compare;
  const upper = gaps[Math.floor((longRun ? .95 : .9) * (gaps.length - 1))];
  const longest = Math.min(60 / minBpm, span, 5 * upper);
  const bin = Math.max(.005, longest / 1024);
  const shortest = Math.max(60 / maxBpm, bin, Math.floor(gaps[0] / bin) * bin);
  if (shortest > longest + PERIOD_TOLERANCE) return;
  const broadband = pulses.filter(p => p.broadband).length;
  const tonal = broadband < .1 * pulses.length;
  const mixed = !tonal && broadband < .9 * pulses.length;
  // In a pitched line the same beat can carry pairs and triplets. Look
  // for a common period over a long passage or an established history.
  // On a cold start require the grouping to recur in the attacks first.
  const ternary = prior?.live && (tonal ? ternaryPeriod(pulses, gaps) : !mixed ? groupedJitter(pulses) : undefined);
  const layered = tonal && (prior?.live
    ? Boolean((prior.initial && ternary) || prior.settled || pulses.length >= 16)
    : longRun);
  const gap = gaps[Math.floor(.75 * (gaps.length - 1))];
  // Short pitched lines can alternate pairs and triplets. Compare the
  // wider strong-note spacing with pairs of ordinary attacks on a log
  // scale. Cap the former at a triplet to avoid counting a missed accent
  // as a slower beat. Both cues follow the input, including at startup.
  function localPulse() {
    const {spacing} = attackProfile(pulses, pulses.map(emphasis));
    // A regular three-beat bar can look like repeated triplets. For
    // percussion, require evidence of a binary division instead.
    if (!tonal) return [2, 4].some(n => Math.abs(spacing / (n * gap) - 1) < .15) ? spacing : 0;
    return spacing ? Math.sqrt(Math.min(spacing, 3 * gap) * 2 * gap) : 0;
  }
  // Compare the complete attack line with the filtered one. Allow an
  // established pulse to carry across missing notes. On a first lock
  // give repeated ternary groups an independent vote.
  let reference = prior?.period || ((prior?.initial || !tonal) ? ternary : undefined);
  if (!reference && (prior?.live || prior?.opening) && !mixed && (!layered || prior.live)) {
    const line = prior.line ?? pulses;
    reference = accentPeriod(line, line.map(emphasis))?.period;
    if (!reference && line !== pulses) reference = accentPeriod(pulses, pulses.map(emphasis))?.period;
  } else if (!reference && !minBpm && maxBpm === Infinity && !mixed && !layered) {
    reference = localPulse();
  }
  const tolerance = Math.max(.015, Math.min(.043, .14 * gaps[Math.floor(.85 * gaps.length)]));
  // Reject weak fluctuations by giving the louder notes more influence.
  // Offline levels use the local mean, live levels use the window RMS.
  const ceiling = layered && !prior?.live ? 1.5 : 1;
  const weights = pulses.map(p => Math.min(ceiling, emphasis(p)));
  const scoreLag = lagSupport(pulses, weights, bin, longest * 4.1, layered);
  // Allow relative timing drift between isolated percussive attacks.
  const jitter = tonal || mixed || prior?.live ? 0 : .08 * gap;
  function support(seconds: number) {
    // Cap the window so longer lags don't win just by counting more bins.
    const radius = layered ? tolerance : Math.min(.045, .033 + .004 * seconds);
    return scoreLag(seconds / bin, Math.max(radius, jitter) / bin);
  }

  let best = 0, period = 0;
  const steps = Math.ceil((longest - shortest) / bin);
  for (let i = 0; i <= steps; i++) {
    const p = Math.min(longest, shortest + i * bin);
    const fundamental = support(p), half = support(p / 2), third = support(p / 3);
    const regular = fundamental + .65 * support(2 * p) + .45 * support(3 * p) + .3 * support(4 * p);
    // A shared pulse can explain both halves and thirds. A candidate
    // twice as long would also need frequent fourths or sixths. Without
    // that structure a strong interleaved line favours the faster beat.
    const evidence = layered
      ? regular + .15 * half + .5 * third + .35 * support(2 * p / 3)
        - .7 * support(p / 4) - .35 * support(p / 6)
      : regular - (mixed && p / 2 >= shortest - PERIOD_TOLERANCE ? .45 : .28) * half
        - (mixed && p / 3 >= shortest - PERIOD_TOLERANCE ? .2 : .12) * third;
    // A prior from an established clock or the section before a rest
    // breaks close ties without overriding a clear tempo change.
    const continuity = prior?.period ? 1 + .25 * Math.max(0, 1 - Math.abs(p / prior.period - 1) / .15) : 1;
    // A whole tonal passage supplies its own evidence. On shorter runs
    // use a soft tie-breaker. Bound its influence on a live layered line
    // so that a supported tempo change can still replace the old clock.
    const subdivision = fundamental ? Math.min(1, Math.max(half, third) / fundamental) : 0;
    const bias = prior?.live ? 1.7 : .2;
    const penalty = !reference || mixed || (layered && !prior?.live)
      ? 0 : (1.3 + bias * subdivision) * Math.log2(reference / p) ** 2;
    const score = evidence * continuity / (1 + (layered ? Math.min(1.5, penalty) : penalty));
    if (score > best) {
      best = score;
      period = p;
    }
  }
  if (!period) return;
  // A peak just beyond the search range still contributes to the edge
  // histogram bin. Re-evaluate its actual spacing before locking a path.
  const spacing = (pulses[pulses.length - 1].time - pulses[0].time) / (pulses.length - 1);
  const beyondEdge = spacing < shortest - PERIOD_TOLERANCE && spacing > .8 * shortest && pulses.every((p, i) =>
    !i || Math.abs((p.time - pulses[i - 1].time) / spacing - 1) < .15);
  // After a rest an even triplet line accented in pairs supports a second
  // metre as well. Leave that tie to the outgoing pulse in the lag search.
  const triplets = prior?.period && !prior.live && Math.abs(3 * spacing / prior.period - 1) < .06 &&
    pulses.every((p, i) => !i || Math.abs((p.time - pulses[i - 1].time) / spacing - 1) < .08);
  const pattern = triplets ? undefined : observedPattern(pulses, shortest, longest, prior?.period);
  if (pattern) {
    period = pattern.period;
  } else if (spacing >= shortest - PERIOD_TOLERANCE &&
      spacing <= longest + PERIOD_TOLERANCE && !prior?.period && evenlyPlayedBeats(pulses, spacing)) {
    period = spacing;
  } else if (beyondEdge && (period < 2.5 * spacing || evenlyPlayedBeats(pulses, spacing))) {
    // Evenly played notes have no evidence for a longer grouping.
    // A longer winning lag can already describe groups of three or four
    // well-accented attacks. Do not force those into pairs.
    if (2 * spacing > longest + PERIOD_TOLERANCE) return;
    period = 2 * spacing;
  } else if (2 * period <= longest && (alternatingAccents(pulses, period, p => p.strength)
      || ((!mixed || prior?.live) && !prior?.period && interruptedSubdivision(pulses, period, prior?.live || layered)))) {
    period *= 2;
  }
  if (pattern?.anchor) {
    // Upper notes can coincide with the comparison lags below. Measure
    // how consistently the selected voice marks whole beat intervals.
    const anchors = pattern.line;
    let drift = 0;
    for (let i = 1; i < anchors.length; i++) {
      const beats = (anchors[i].time - anchors[i - 1].time) / period;
      drift += Math.min(1, 5 * Math.abs(beats - Math.round(beats)));
    }
    return {period, clarity: 1 - drift / (anchors.length - 1), anchors, layered: false, compareThirds: false};
  }
  // Compare the winning lag to its neighbourhood. A dense, unstructured
  // series can yield a regular path simply because there are many choices.
  let aligned = 0, nearby = 0;
  const delta = Math.min(Math.max(.08, 2 * jitter), period / 4);
  for (let n = 1; n <= 4; n++) {
    aligned += support(n * period) / n;
    nearby += (support(n * period - delta) + support(n * period + delta)) / (2 * n);
  }
  if (compare) {
    // Both inner positions must recur. If the shorter lags dominate by
    // themselves the proposed pulse is probably just a multiple of them.
    const beat = support(period), early = support(period / 3), late = support(2 * period / 3);
    if (Math.min(early, late) <= .3 * beat || early + late >= 2.5 * beat) return;
  }
  const compareThirds = tonal && !longRun && !prior?.live && !pattern && pulses.length >= 12;
  if (aligned > 0) return {period, clarity: Math.max(0, 1 - nearby / aligned), layered: layered && !pattern, compareThirds};
}

export interface TrackedBeat {
  time: number;
  accent: number;
}

// Interpolate up to three missing beats, with some headroom for local drift.
const MAX_STEPS = 4;
const SEARCH_SPAN = MAX_STEPS * 1.2;

// Ask for four comparable intervals on both sides of an abrupt change.
// A single missed hit or syncopation stays in the dynamic program below.
export function steadyPeriod(pulses: Pulse[], start: number, minBpm = 0, maxBpm = Infinity) {
  if (start < 0 || start + 4 >= pulses.length) return 0;
  const period = (pulses[start + 4].time - pulses[start].time) / 4;
  if (period < 60 / maxBpm - PERIOD_TOLERANCE || period > 60 / minBpm + PERIOD_TOLERANCE) return 0;
  for (let i = start; i < start + 4; i++) {
    if (Math.abs((pulses[i + 1].time - pulses[i].time) / period - 1) > .08) return 0;
  }
  return period;
}

// A long rest cannot be linked by the tracker's four-step search. A
// sustained change in pulse can also leave the entire track on a shared
// subharmonic. In either case reacquire the tempo on each side independently.
function sectionEnds(pulses: Pulse[], period: number, minBpm: number, maxBpm: number) {
  const ends: number[] = [];
  // Two equally played lines may genuinely change speed. Require
  // contrast elsewhere before interpreting them as subdivisions.
  const peak = pulses.reduce((best, p) => Math.max(best, p.strength), 0);
  const accented = pulses.some(p => p.strength < .65 * peak);
  let local = period;
  for (let i = 1; i < pulses.length; i++) {
    const gap = pulses[i].time - pulses[i - 1].time;
    const before = steadyPeriod(pulses, i - 4, minBpm, maxBpm);
    const after = steadyPeriod(pulses, i, minBpm, maxBpm);
    // A long interval that itself belongs to a steady run is a slow beat.
    const long = gap > SEARCH_SPAN * period || Math.round(gap / local) > MAX_STEPS;
    const rest = long && !before && !steadyPeriod(pulses, i - 1, minBpm, maxBpm);
    const change = before && after && Math.max(before, after) > 1.3 * Math.min(before, after);
    // A hat entering halfway between the existing beats creates four
    // equal gaps too. Two quiet midpoints do not start a faster section.
    const fast = after < before ? i : i - 4;
    const offbeats = change && Math.abs(Math.max(before, after) / Math.min(before, after) - 2) < .16 &&
      [fast + 1, fast + 3].every(k => emphasis(pulses[k]) < .6 * Math.min(emphasis(pulses[k - 1]), emphasis(pulses[k + 1])));
    if (rest || (change && !offbeats)) {
      // Rapid subdivisions can also make the next attack look like a
      // rest. Keep a short recording together if that gap still divides
      // the pulse, or two steady lines divide it into pairs and triplets.
      const subdivision = (interval: number) => {
        if (!interval) return 0;
        const n = Math.round(period / interval);
        return n <= MAX_STEPS && Math.abs(n * interval / period - 1) < .08 ? n : 0;
      };
      const first = subdivision(before), second = subdivision(after);
      const shared = !minBpm && maxBpm === Infinity && pulses.length >= 24 && pulses.length < 512 &&
        ((rest && subdivision(gap) >= 2) || (Math.min(first, second) === 2 && Math.max(first, second) === 3 && accented));
      if (!shared) ends.push(i);
    }
    local = before || period;
  }
  ends.push(pulses.length);
  return ends;
}

/**
 * Dynamic programming over observed attacks. The global pulse guards
 * against octave changes while the last local interval allows drift.
 * Backtracking restores only missed beats between supported anchors.
 */
function track(pulses: Pulse[], period: number) {
  const count = pulses.length;
  const scores = new Float64Array(count), local = new Float64Array(count);
  const previous = new Int32Array(count).fill(-1), spans = new Uint8Array(count);
  let best = 0;
  for (let i = 0; i < count; i++) {
    const pulse = pulses[i];
    const reward = .2 + .8 * weight(pulse);
    // Let a strong entrance break a tie between equally regular phases
    // of a subdivided pulse, without anchoring the path to the first hit.
    scores[i] = reward + (i === 0 ? .5 * weight(pulse) ** 2 : 0);
    local[i] = period;
    for (let j = i - 1; j >= 0; j--) {
      const gap = pulse.time - pulses[j].time;
      if (gap > SEARCH_SPAN * period) break;
      const steps = Math.round(gap / local[j]);
      if (steps < 1 || steps > MAX_STEPS) continue;
      const interval = gap / steps;
      const drift = interval / period - 1, jump = interval / local[j] - 1;
      if (Math.abs(drift) > .26 || Math.abs(jump) > .23) continue;
      const score = scores[j] + reward - 8 * drift ** 2 - 12 * jump ** 2 - .35 * (steps - 1);
      if (score > scores[i]) {
        scores[i] = score;
        previous[i] = j;
        spans[i] = steps;
        local[i] = .5 * (local[j] + interval);
      }
    }
    if (scores[i] > scores[best]) best = i;
  }

  const beats: TrackedBeat[] = [];
  let captured = 0;
  for (let i = best; i >= 0; i = previous[i]) {
    const p = pulses[i];
    captured += weight(p) ** 2;
    // A low-only rise can peak well after the beat. Use the neighbouring
    // attacks only if they independently span two regular intervals.
    let time = p.time;
    const next = beats[beats.length - 1];
    if (p.bass > .98 && spans[i] === 1 && next?.accent) {
      const before = pulses[previous[i]].time;
      const middle = (before + next.time) / 2;
      if (Math.abs((next.time - before) / period - 2) < .06 && time - middle > Math.min(.1 * period, .025)) time = middle;
    }
    beats.push({time, accent: p.strength * (1 + .8 * p.bass)});
    for (let s = 1; s < spans[i]; s++) {
      const gap = p.time - pulses[previous[i]].time;
      beats.push({time: p.time - gap * s / spans[i], accent: 0});
    }
  }
  // Count strong attacks outside the winning path against its confidence.
  // Quieter subdivisions contribute less than an equally strong missed beat.
  const total = pulses.reduce((sum, p) => sum + weight(p) ** 2, 0);
  return {path: beats.reverse(), coverage: Math.sqrt(captured / total)};
}

// Compare recurring accent phases. A pickup may put the first bar start
// anywhere in the cycle. A single loud transient cannot establish a metre.
export function barPhase(beats: TrackedBeat[], beatsPerBar?: number) {
  let best = .16;
  let stride = 0, offset = 0;
  for (const metre of beatsPerBar ? [beatsPerBar] : [3, 4, 2]) {
    // A four-beat bar can also have a weaker accent on beat three.
    // Accept a two-beat cycle only if the longer grouping lacks support.
    if (metre === 2 && stride) continue;
    if (beats.length < 2 * metre) continue;
    const totals = new Float64Array(metre), counts = new Uint32Array(metre);
    for (let i = 0; i < beats.length; i++) {
      if (!beats[i].accent) continue;
      totals[i % metre] += beats[i].accent;
      counts[i % metre]++;
    }
    const means = totals.map((value, i) => value / Math.max(1, counts[i]));
    const phase = means.indexOf(Math.max(...means));
    if (counts[phase] < 2) continue;
    let runnerUp = 0;
    for (let i = 0; i < metre; i++) if (i !== phase) runnerUp = Math.max(runnerUp, means[i]);
    if (!runnerUp) continue;
    let repeats = 0;
    for (let i = phase; i < beats.length; i += metre) {
      if (beats[i].accent > 1.1 * runnerUp) repeats++;
    }
    if (repeats < 2 || repeats * 3 < 2 * counts[phase]) continue;
    const contrast = 1 - runnerUp / means[phase];
    const score = contrast * repeats / counts[phase];
    if (score > best) {
      best = score;
      stride = metre;
      offset = phase;
    }
  }
  return stride ? {stride, offset} : undefined;
}

function outgoingPeriod(path: TrackedBeat[]) {
  const end = path.length - 1, size = Math.min(4, end);
  return (path[end].time - path[end - size].time) / size;
}

// Preserve elapsed musical time between independently tracked sections.
// Keep the outgoing tempo through a rest. Average the two edges when
// they agree to reduce sensitivity to a displaced attack at either end.
function bridgeRest(beats: number[], before: TrackedBeat[], after: TrackedBeat[]) {
  const start = before[before.length - 1].time;
  const gap = after[0].time - start;
  const outgoing = outgoingPeriod(before), right = Math.min(4, after.length - 1);
  const incoming = (after[right].time - after[0].time) / right;
  // A single slower beat at a tempo change is not a rest.
  if (gap < 1.5 * Math.max(outgoing, incoming)) return;
  const period = Math.abs(incoming / outgoing - 1) < .08 ? (outgoing + incoming) / 2 : outgoing;
  const count = Math.round(gap / period);
  if (!Number.isSafeInteger(count) || beats.length + count > MAX_GENERATED_BEATS) {
    throw new RangeError(`BeatGrid cannot exceed ${MAX_GENERATED_BEATS} generated beats`);
  }
  for (let i = 1; i < count; i++) beats.push(start + gap * (i / count));
}

function playbackMarkers(paths: TrackedBeat[][], channels: readonly Float32Array[], rate: number, beatsPerBar?: number) {
  const beats: number[] = [];
  let stride = 0, offset = 0, aligned = true;
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    if (i) bridgeRest(beats, paths[i - 1], path);
    // Estimate metre from observed evidence only. A bar may cross silence
    // only if every section agrees on its phase on the completed timeline.
    if (aligned) {
      const phase = barPhase(path, beatsPerBar) ?? barPhase(bassChanges(path, channels, rate), beatsPerBar);
      if (!phase) aligned = false;
      else if (!i) ({stride, offset} = phase);
      else aligned = phase.stride === stride && (beats.length + phase.offset) % stride === offset;
    }
    for (const beat of path) beats.push(beat.time);
  }
  const downbeats = aligned ? beats.filter((_, i) => i % stride === offset) : undefined;
  return {beats, downbeats};
}

// When the attacks alone do not distinguish bar starts, look for a
// recurring change of bass note across a beat. A longer transform gives
// enough resolution to separate neighbouring notes in the low register.
function bassChanges(beats: TrackedBeat[], channels: readonly Float32Array[], rate: number): TrackedBeat[] {
  const size = 2 ** Math.max(6, Math.min(14, Math.round(Math.log2(rate * .09))));
  const fft = createFFT(size), window = hannWindow(size);
  const real = new Float32Array(size), imag = new Float32Array(size);
  const bins = Math.min(size / 2, Math.ceil(280 * size / rate));
  const before = new Float64Array(bins), after = new Float64Array(bins);
  function profile(start: number, output: Float64Array) {
    output.fill(0);
    for (const data of channels) {
      for (let j = 0; j < size; j++) real[j] = data[start + j] * window[j];
      imag.fill(0);
      fft.forward(real, imag);
      for (let k = 1; k < bins; k++) output[k] += Math.sqrt(real[k] ** 2 + imag[k] ** 2);
    }
  }

  return beats.map(({time, accent}) => {
    const frame = Math.round(time * rate), start = frame - Math.round(.15 * rate);
    if (!accent || start < 0 || frame + size > channels[0].length) return {time, accent: 0};
    profile(start, before);
    profile(frame, after);
    let left = 0, right = 0, dot = 0;
    for (let k = 1; k < bins; k++) {
      left += before[k] ** 2;
      right += after[k] ** 2;
      dot += before[k] * after[k];
    }
    // Cosine distance ignores level changes. Exclude silence and give
    // stable notes a small floor so numerical noise cannot imply a bar.
    const change = left && right ? Math.max(.05, 1 - dot / Math.sqrt(left * right)) : 0;
    return {time, accent: change};
  });
}

const MIN_PATH_CONFIDENCE = .12;

export function trackSection(pulses: Pulse[], pulse: PulseEstimate, minBpm: number, maxBpm: number) {
  // Use the observed beat line even if another voice plays louder.
  const {path, coverage} = track(pulse.anchors ?? pulses, pulse.period);
  const observed = path.filter(p => p.accent > 0).length;
  if (observed < 3) return;
  const duration = path[path.length - 1].time - path[0].time;
  const intervals = path.length - 1, mean = duration / intervals;
  // Clipping an out-of-range path would leave the grid running at a
  // different speed from the clock. Local intervals may still fluctuate.
  if (mean < 60 / maxBpm - PERIOD_TOLERANCE || mean > 60 / minBpm + PERIOD_TOLERANCE) return;
  let error = 0;
  for (let i = 1; i < path.length; i++) error += Math.abs((path[i].time - path[i - 1].time) / mean - 1);
  const regularity = Math.max(0, 1 - 3 * error / intervals);
  const evidence = observed / path.length * Math.min(1, (observed - 2) / 6);
  const confidence = regularity * evidence * pulse.clarity * coverage;
  // Random peaks can always supply a plausible short path in dense noise.
  // Apply the same minimum evidence as the streaming bootstrap.
  if (confidence >= MIN_PATH_CONFIDENCE) return {path, duration, intervals, confidence};
}

// A missing subdivision does not cancel a recurring accent. A four-beat
// group can also mark the strong phase of an alternating pattern. Include
// inferred slots (zero accent) but not an unpaired final beat.
function alternatingPath(beats: TrackedBeat[], pairs: boolean) {
  if (!pairs && !barPhase(beats, 4)) return false;
  let even = 0, odd = 0;
  for (let i = 1; i < beats.length; i += 2) {
    even += beats[i - 1].accent;
    odd += beats[i].accent;
  }
  return Math.min(even, odd) < .6 * Math.max(even, odd);
}

// A triplet grid over accented pairs can show the same contrast.
// Require independent majorities in the raw and strong-note gaps
// before testing the shared 3:2 pulse.
function groupedInPairs(pulses: Pulse[], period: number) {
  const {gaps, intervals} = attackProfile(pulses, pulses.map(emphasis));
  const majority = (line: number[], n: number) =>
    line.filter(gap => Math.abs(3 * gap / period - n) < .2).length * 2 > line.length;
  return majority(gaps, 1) && majority(intervals, 2);
}

// An isolated run of subdivisions can win the lag search just because
// the excerpt starts or ends on it. Compare prefixes, centres and suffixes
// at several durations without carrying over a clock between estimates.
function stablePeriod(pulses: Pulse[], pulse: PulseEstimate) {
  if (pulses.length < 24 || pulses.length >= 512 || pulse.anchors ||
      observedPattern(pulses, 0, Infinity)) return pulse;
  const begin = pulses[0].time, end = pulses[pulses.length - 1].time;
  // Even a half-window needs room for four intervals, as in steadyPeriod.
  if (end - begin < 8 * pulse.period) return pulse;
  const periods: number[] = [];
  let agreements = 0;
  for (const fraction of [1 / 8, 1 / 4, 1 / 2]) {
    const trim = fraction * (end - begin);
    for (const left of [0, trim, trim / 2]) {
      const window = pulses.filter(p => p.time >= begin + left && p.time <= end - (trim - left));
      const local = dominantPeriod(window, 0, Infinity);
      if (!local) return pulse;
      periods.push(local.period);
      if (Math.abs(local.period / pulse.period - 1) < .1 && ++agreements >= 5) {
        // A weak peak can miss the confidence floor even on a long,
        // uninterrupted path. Only unanimity may rescue that path.
        if (agreements === 5 && (pulse.clarity >= 5 / 9 || trackSection(pulses, pulse, 0, Infinity))) return pulse;
        if (agreements === 9) return {...pulse, clarity: 1};
      }
    }
  }
  // Compare both fits over the full recording. The duration rewards
  // continuity and only a beat on an observed attack earns support.
  const fit = (p: number) => trackSection(pulses, {period: p, clarity: 1}, 0, Infinity);
  const support = (s: ReturnType<typeof fit>) => s
    ? s.confidence * s.duration * s.path.filter(beat => beat.accent > 0).length / s.path.length : 0;

  // A near-tie between the bar and its beats can leave no majority.
  // Test only the subdivisions actually heard in the shorter windows.
  // A faster path naturally gathers more hits, so compare the fraction
  // of beat positions landing on locally strong, observed attacks too.
  function resolveBar() {
    if (agreements > periods.length / 2) return pulse;
    const groups = [2, 3, 1.5, .5, 1 / 3, 2 / 3].map(n => ({
      ratio: n, matches: periods.filter(p => Math.abs(n * p / pulse.period - 1) < .1),
    })).filter(g => g.matches.length >= 4 && g.matches.length >= agreements);
    if (!groups.length) return pulse;
    const primary = fit(pulse.period);
    if (!primary) return pulse;
    const profile = localPulseLevels(pulses);
    const strength = (section: NonNullable<ReturnType<typeof fit>>) => {
      const beats = section.path;
      const gap = section.duration / section.intervals;
      const hits = beats.filter(b => b.accent > 0 && profile.some(p =>
        p.strength >= 1 && Math.abs(p.time - b.time) < .05 * gap));
      return hits.length / beats.length;
    };
    for (const {matches, ratio} of groups) {
      const period = matches.sort((a, b) => a - b)[Math.floor(matches.length / 2)];
      // A regrouping needs independent support from the strong notes.
      // A slower grid must follow their spacing. In a three-against-two
      // passage, two accents can also divide each new beat evenly.
      if (ratio < 2) {
        const {spacing} = attackProfile(pulses, pulses.map(emphasis));
        if (Math.abs(spacing / period - 1) >= .08 &&
            (ratio < 1 || Math.abs(2 * spacing / period - 1) >= .08)) continue;
      }
      const alternative = fit(period);
      const clarity = matches.length / periods.length;
      if (!alternative || alternative.confidence * clarity < MIN_PATH_CONFIDENCE ||
          support(alternative) <= support(primary) || sectionEnds(pulses, period, 0, Infinity).length > 1) continue;
      // A bar can put a strong accent on every slot. A finer grid must
      // explain the intervening notes with played beats across the phrase.
      if (strength(alternative) <= strength(primary)) {
        if (ratio < 2 || alternative.confidence < 1.2 * primary.confidence ||
            alternative.duration < .95 * primary.duration ||
            alternative.path.filter(b => b.accent).length < .8 * ratio * primary.path.length) continue;
        if (ratio === 3) {
          const pairs = fit(2 * period);
          if (pairs && pairs.duration >= .9 * alternative.duration &&
              alternative.confidence < 1.2 * pairs.confidence) continue;
        }
      }
      const beats = alternative.path;
      if (!barPhase(beats, 2) && !alternatingPath(beats, false)) return {period, clarity};
    }
    return pulse;
  }
  const period = periods.slice().sort((a, b) => a - b)[4];
  if (Math.abs(period / pulse.period - 1) < .2) return resolveBar();
  // Require a majority across all durations. Count the original reading
  // too. Recheck a possible bar-level reading when the vote splits.
  const supports = (p: number) => Math.abs(p / period - 1) < .1;
  const votes = periods.filter(supports).length;
  if (votes < 5 || votes <= 1 + agreements || ![0, 3, 6].every(i =>
    periods.slice(i, i + 3).some(supports))) return resolveBar();
  const primary = fit(pulse.period), alternative = fit(period);
  if (!alternative || support(alternative) <= support(primary)) return resolveBar();
  // Preserve a valid path if this period would split the passage at a
  // rest or fail the final confidence test with the actual vote margin.
  const clarity = votes / periods.length;
  if (alternative.confidence * clarity < MIN_PATH_CONFIDENCE ||
      sectionEnds(pulses, period, 0, Infinity).length > 1) return pulse;
  if (period < pulse.period) {
    const beats = alternative.path, pairs = !!barPhase(beats, 2);
    if (pairs && beats.every(p => p.accent)) return pulse;
    if (alternatingPath(beats, pairs)) {
      if (!groupedInPairs(pulses, period)) return pulse;
      const paired = 2 * period / 3, finer = fit(paired);
      if (!finer || support(finer) <= support(alternative) || finer.confidence * clarity < MIN_PATH_CONFIDENCE ||
          sectionEnds(pulses, paired, 0, Infinity).length > 1) return pulse;
      return {period: paired, clarity};
    }
  }
  return {period, clarity};
}

// A repeated pair can make a longer interval look like the beat. Only
// split it if independent accents mark the finer grid, the path still
// spans the phrase and the stronger notes don't alternate in pairs.
function checkPairedLag(pulses: Pulse[], pulse: PulseEstimate): PulseEstimate {
  if (pulse.anchors || pulses.length < 24 || pulses.length >= 512) return pulse;
  const accent = accentPeriod(pulses, pulses.map(emphasis));
  if (!accent || Math.abs(2 * accent.period / pulse.period - 1) >= .1 ||
      accent.strong.length * accent.period < accent.span) return pulse;
  const alternative = {period: accent.period, clarity: pulse.clarity};
  const primary = trackSection(pulses, pulse, 0, Infinity);
  const finer = trackSection(pulses, alternative, 0, Infinity);
  if (primary && finer && finer.duration >= .9 * primary.duration &&
      finer.confidence >= .9 * primary.confidence && !alternatingPath(finer.path, !!barPhase(finer.path, 2)) &&
      sectionEnds(pulses, accent.period, 0, Infinity).length === 1) return alternative;
  return pulse;
}

export function trackBeats(
  channels: readonly Float32Array[], rate: number, minBpm: number, maxBpm: number, beatsPerBar?: number,
): TempoResult | undefined {
  const pulses = tempoOnsets(channels, rate);
  if (pulses.length < 3) return;
  let pulse = dominantPeriod(pulses, minBpm, maxBpm);
  if (!pulse) return;
  // A transition from pairs to triplets above a continuous beat line
  // changes the note spacing, while the underlying pulse stays intact.
  let ends = pulse.anchors ? [pulses.length] : sectionEnds(pulses, pulse.period, minBpm, maxBpm);
  if (!minBpm && maxBpm === Infinity && (ends.length === 1 || pulse.layered)) {
    const stable = stablePeriod(pulses, pulse);
    // A too-fast grid can create false rests. stablePeriod checks that
    // its replacement explains the whole recording without any split.
    if (stable.period !== pulse.period) ends = [pulses.length];
    pulse = ends.length === 1 ? checkPairedLag(pulses, stable) : stable;
  }
  const sections = [];
  let duration = 0, intervals = 0, evidence = 0;
  for (let i = 0; i < ends.length; i++) {
    const part = ends.length === 1 ? pulses : pulses.slice(ends[i - 1] ?? 0, ends[i]);
    if (part.length < 3) continue;
    const previous = sections[sections.length - 1]?.path;
    const period = previous && outgoingPeriod(previous);
    const prior = previous && part[0].time - previous[previous.length - 1].time > 3 * period ? {period} : undefined;
    const candidate = ends.length === 1 ? pulse : dominantPeriod(part, minBpm, maxBpm, prior);
    if (!candidate) continue;
    let section = trackSection(part, candidate, minBpm, maxBpm);
    // Short sections can miss one of the subdivisions that revealed the
    // global beat. Compare both paths on the same local attacks.
    const ratio = candidate.period / pulse.period;
    const splitTriplet = !candidate.anchors && Math.abs(1.5 * ratio - 1) < .08 &&
      section && section.path.some(p => !p.accent);
    if ((pulse.layered || splitTriplet) && ends.length > 1 && (!section || Math.abs(ratio - 1) > .1)) {
      const shared = trackSection(part, pulse, minBpm, maxBpm);
      if (shared) {
        const hits = shared.path.filter(p => p.accent > 0).length;
        // A local path at three beats for every two can skip the start
        // of a triplet and fill gaps. Prefer the fully observed pulse
        // only if it covers as many attacks and more of the evidence.
        const stronger = !section || (pulse.layered && shared.confidence > section.confidence) ||
          (splitTriplet && shared.duration >= section.duration && hits === shared.path.length &&
            hits >= section.path.filter(p => p.accent > 0).length &&
            shared.confidence * shared.duration > section.confidence * section.duration);
        if (hits >= 6 && stronger) section = shared;
      }
    }
    if (!section) continue;
    // A section isolated by a rest can favour the bar over its beats.
    // Keep the whole recording's pulse only if the attacks also support
    // that faster grid locally, with fewer unexplained notes.
    if (ratio > 1.85 && Math.abs(ratio - Math.round(ratio)) < .12) {
      const finer = trackSection(part, pulse, minBpm, maxBpm);
      if (finer && finer.confidence > .3) {
        const hits = finer.path.filter(p => p.accent > 0).length;
        // Numerous quiet subdivisions can depress the fraction of hits
        // on either path. Compare well-established paths over the same
        // duration, preserving explicitly articulated beat lines.
        const resolved = !candidate.anchors && section.path.length >= 8 && finer.duration >= .95 * section.duration &&
          finer.confidence > 1.25 * section.confidence && hits >= 1.5 * section.path.length;
        if (hits > .7 * part.length || resolved) section = finer;
      }
    }
    // If the bass drops out just before the end, an upper part can
    // still span a final beat. Only add playback markers bracketed by
    // attacks. Inferred slots carry no accent or tempo evidence.
    if (candidate.anchors && section.path.length >= 6) {
      const end = section.path[section.path.length - 1].time;
      const tail = (part[part.length - 1].time - end) / candidate.period;
      if (tail > 1.2 && tail < 3 && part[part.length - 2].time > end) {
        for (let j = 1; j <= tail; j++) section.path.push({time: end + j * candidate.period, accent: 0});
      }
    }
    sections.push(section);
    duration += section.duration;
    intervals += section.intervals;
    evidence += section.confidence * section.duration;
  }
  if (!intervals) return;
  // Count only supported intervals towards tempo. Rests and disagreement
  // between sections lower confidence in a single tempo for the whole clip.
  const mean = duration / intervals;
  const deviation = sections.reduce((sum, s) => sum + Math.abs(s.duration - s.intervals * mean), 0);
  const span = pulses[pulses.length - 1].time - pulses[0].time;
  const confidence = Math.min(1, evidence / (span + 3 * deviation));
  const bpm = Math.max(minBpm, Math.min(maxBpm, 60 / mean));
  const paths = sections.map(s => s.path);
  const grid = new BeatGrid({bpm, ...playbackMarkers(paths, channels, rate, beatsPerBar)});
  return {bpm, confidence, grid};
}
