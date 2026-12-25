import {accentPeriod} from './pulse-lags';
import {
  alternatingAccents, dominantPeriod, emphasis, isBackbeat, observedPattern, openingPeriod,
  hasBassRun, localPulseLevels, PERIOD_TOLERANCE, steadyPeriod, trackSection, type TrackedBeat,
} from './beat-tracking';
import {
  denseBassPattern, dividesInThirds, pairedReturn, slowingTriplets, tripletChange, type PulsePattern,
} from './pulse-pattern';
import {beatAt, evenRun, median} from './even-line';
import type {PlayedPulse} from './metrical-level';
import type {Pulse} from './tempo-onsets';

const SOFT_RATIO = .32;

interface StreamPattern extends PulsePattern {
  regroup?: boolean;
  forecast?: number;
}

// Repeated pairs and triplets on the same path distinguish a shared
// pulse from either subdivision alone. Only played endpoints count.
function mixedDivisions(notes: Pulse[], path: TrackedBeat[]) {
  let halves = 0, thirds = 0, covered = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (!a.accent || !b.accent) continue;
    const inner = notes.filter(p => p.time > a.time && p.time < b.time);
    const half = inner.some(p => Math.abs((p.time - a.time) / (b.time - a.time) - .5) < .06);
    const third = dividesInThirds(inner, a.time, b.time);
    if (half) halves++;
    if (third) thirds++;
    if (half || third) covered++;
  }
  return halves >= 2 && thirds >= 2 && covered >= (path.length - 1) * .65;
}

// When the fast path derives from the existing clock, compare the
// energy of the two phases before treating every note as a beat.
function pairedPhase(recent: TrackedBeat[], path: TrackedBeat[], step: number) {
  const energy = [0, 0], matches = [0, 0];
  for (let i = Math.max(0, path.length - 16); i < path.length; i++) {
    const {time, accent} = path[i];
    if (!accent) continue;
    energy[i % 2] += accent ** 2;
    if (recent.some(b => b.accent && Math.abs(b.time - time) < .2 * step)) matches[i % 2]++;
  }
  const strong = energy[0] > energy[1] ? 0 : 1;
  return matches[strong] >= 6 && energy[strong] > 1.8 * energy[1 - strong];
}

// If the strongest attacks fall two or three beats apart, compare
// the paths on the same locally normalized attacks. A dense set of
// weak notes alone cannot support the faster grid.
function supportsCurrent(line: Pulse[], period: number, candidate: NonNullable<ReturnType<typeof trackSection>>,
  clarity: number, minBpm: number, maxBpm: number) {
  const current = trackSection(line, {period, clarity}, minBpm, maxBpm);
  return current && current.duration > .95 * candidate.duration &&
    current.confidence > Math.max(.55 * clarity, 1.25 * candidate.confidence) &&
    median(current.path.map(p => p.accent)) > 1.25 &&
    current.path.filter(p => p.accent > 0).length >= 1.5 * candidate.path.length;
}

// The first few notes of a played run can be too even to reveal its
// grouping. Once we have four pairs, compare the energy on both phases.
// Only regroup a single, uneven line: competing voices can put multiple
// attacks in one slot, and a steady fast pulse can carry its own metre.
function pairedAccents(pulses: Pulse[], period: number) {
  if (pulses.length < 8) return false;
  const start = pulses[0].time;
  let odd = 0, even = 0, peak = 0, total = 0, variation = 0, backbeats = 0;
  for (let i = 0; i < pulses.length; i++) {
    const p = pulses[i];
    const strength = emphasis(p);
    if (Math.round((p.time - start) / period) % 2) odd += strength ** 2;
    else even += strength ** 2;
    total += strength;
    peak = Math.max(peak, strength);
    if (!i) continue;
    const gap = (p.time - pulses[i - 1].time) / period;
    if (gap <= .5) return false;
    if (isBackbeat(pulses[i - 1], p)) backbeats++;
    variation += Math.min(.25, Math.abs(gap - 1));
  }
  return backbeats * 4 < pulses.length &&
    Math.min(even, odd) < .5 * Math.max(even, odd) && peak > 1.5 * total / pulses.length
    && variation > .025 * pulses.length;
}

/**
 * Follows one line from note to note: its articulation starts, holds and regroups the pulse. It hears a
 * change within a few notes, but knows little of the music around the line. MetricalLevel weighs that.
 */
export class PlayedBeats implements PlayedPulse {
  private readonly pulses: Pulse[] = [];
  private readonly attacks: Pulse[] = [];
  private readonly unfiltered: Pulse[] = [];
  readonly beats: TrackedBeat[] = [];
  private openingCount = 0;
  private reach = 3;
  private openingLag = 0;
  private votes = 0;
  private lastVote = 0;
  private accentLag = 0;
  private previousAccent = 0;
  period = 0;
  since = Infinity;
  private beforeRest = 0;
  private guide = 0;
  private guideUntil = 0;
  private groupUntil = 0;
  quality = 0;
  forecastStart = 0;
  forecastPeriod = 0;
  private lockedOnce = false;
  version = 0;

  constructor(
    private readonly minBpm: number,
    private readonly maxBpm: number,
    private readonly historySize: number,
    private readonly allows: (from: number, to: number) => boolean,
  ) {}

  private constrain(period: number) {
    return Math.max(60 / this.maxBpm, Math.min(60 / this.minBpm, period));
  }

  private losePulse() {
    this.previousAccent = this.accentLag = 0;
    this.forecastPeriod = 0;
    this.votes = this.openingLag = 0;
    this.period = this.quality = this.forecastStart = this.groupUntil = 0;
    this.unfiltered.length = this.attacks.length = this.beats.length = this.pulses.length = 0;
    this.version++;
  }

  // A rest ends the forecast. The last reliable period can still break
  // a tie on re-entry, but only when three fresh attacks articulate it.
  // Never put markers in the silence or rely on the old bar phase.
  private followAfterRest() {
    const period = this.beforeRest;
    const last = this.pulses[this.pulses.length - 1];
    const tolerance = Math.min(.05, .1 * period);
    const span = last.time - this.pulses[0].time;
    // Closely spaced fluctuations around one attack do not use up the
    // entire re-entry window. Bound it even when the new pulse is much faster.
    const entries = this.pulses.filter((p, i, all) => !i || p.time - all[i - 1].time > .12 * period);
    if (entries.length >= 9 || this.pulses.length >= 16) this.beforeRest = 0;
    if (span < 2 * period - tolerance && this.beforeRest) return true;

    // A stray attack in the break need not be the first returning beat.
    // Prefer three consecutive beats. Two pairs either side of a single
    // missing beat also suffice if the outside accents frame the bar.
    const ago = (steps: number) => this.pulses.find(p => Math.abs(last.time - p.time - steps * period) <= tolerance);
    const consecutive = ago(2);
    const first = consecutive ?? ago(4);
    if (!first) return false;
    const middle = consecutive
      ? this.pulses.find(p => Math.abs(p.time - first.time - period) <= tolerance)
      : ago(1);
    if (!middle) return false;
    const second = consecutive ? undefined : ago(3);
    if (!consecutive && (!second || Math.min(emphasis(first), emphasis(last)) <
        Math.max(emphasis(second), emphasis(middle)))) return false;
    const level = (emphasis(first) + emphasis(middle) + emphasis(last)) / 3;
    // One loud anticipation is not a competing layer. A second one in
    // the same position of the next beat is evidence for a faster pulse.
    for (const p of this.pulses) {
      if (p.time <= first.time || p === middle || p === second || p === last || emphasis(p) < .6 * level) continue;
      if (this.pulses.some(q => Math.abs(q.time - p.time - period) <= tolerance && emphasis(q) >= .6 * level)) return false;
    }
    this.beforeRest = 0;
    this.period = period;
    this.quality = .6;
    this.appendLine(second ? [first, second, middle, last] : [first, middle, last], period);
    return true;
  }

  private appendLine(line: Pulse[], period: number) {
    for (let i = 0; i < line.length; i++) {
      if (i && line[i].time - line[i - 1].time > 1.5 * period) {
        const start = line[i - 1].time, gap = line[i].time - start;
        const count = Math.min(4, Math.round(gap / period));
        for (let j = 1; j < count; j++) this.append({time: start + gap * j / count, accent: 0});
      }
      this.append(beatAt(line[i]));
    }
  }

  private append(beat: TrackedBeat) {
    this.forecastPeriod = 0;
    this.beats.push(beat);
    // Keep enough evidence for bar phase even with a short public history.
    if (this.beats.length > Math.max(this.historySize, 48)) this.beats.shift();
    this.version++;
  }

  // In a busy entrance, a complete run of regularly spaced strong attacks
  // outweighs the quieter figures between them. Compare before clipping,
  // and keep all attacks if the accents alone would leave a broken path.
  private openingAccents() {
    if (this.pulses.length < 8) return;
    const peak = Math.max(...this.pulses.map(emphasis));
    const threshold = this.pulses[0].broadband ? .45 : .5;
    const strong = this.pulses.filter(p => emphasis(p) > threshold * peak);
    if (strong.length < 4 || strong.length * 2 > this.pulses.length) return;
    const answers = this.pulses.filter((p, i) => i && isBackbeat(this.pulses[i - 1], p));
    if (answers.length * 2 >= this.pulses.length) return;
    const mean = (strong[strong.length - 1].time - strong[0].time) / (strong.length - 1);
    if (mean < 60 / this.maxBpm || mean > 60 / this.minBpm) return;
    if (strong.every((p, i) => !i || Math.abs((p.time - strong[i - 1].time) / mean - 1) < .08)) return strong;
  }

  // A single missed attack can make a repeating pair win the lag
  // search. Compare both paths on the same attacks, excluding pickups
  // outside the fitted grid. Extra subdivisions or repeated backbeats
  // can support the intervening beats, unless a separate bass voice
  // belongs only to the slower line.
  private keepsSubdivisionGrid(line: Pulse[], section: NonNullable<ReturnType<typeof trackSection>>, clarity: number) {
    const current = trackSection(line, {period: this.period, clarity}, this.minBpm, this.maxBpm);
    if (!current || current.duration < .9 * section.duration || current.confidence < section.confidence) return false;
    const path = current.path;
    if (path.filter(b => b.accent).length < .7 * path.length) return false;
    const attacks = line.filter(p => p.time >= path[0].time && p.time <= path[path.length - 1].time);
    if (attacks.some(p => p.bass >= .55) && !hasBassRun(path, attacks, this.period, path[0].time)) return false;
    if (current.confidence < Math.max(.5, 1.15 * section.confidence)) return false;
    if (attacks.filter((p, i) => i && isBackbeat(attacks[i - 1], p)).length >= 3) return true;
    if (attacks.length <= path.length) return false;
    let divided = 0;
    for (let i = 1; i < path.length; i++) {
      const start = path[i - 1], end = path[i];
      if (!start.accent || !end.accent) continue;
      const midpoint = (start.time + end.time) / 2;
      if (attacks.some(p => Math.abs(p.time - midpoint) < .08 * this.period) ||
          dividesInThirds(attacks, start.time, end.time)) divided++;
    }
    return divided >= 2;
  }

  // An apparent slowdown may just skip quieter notes. Refit both
  // rates on the same attacks and require the current grid to span
  // the passage. Independent votes can still establish a new rate.
  private holdsPulse(period: number, confidence: number) {
    const count = this.beats.length;
    if (!this.period || count < 6 || this.pulses.length < count || this.quality < confidence ||
        this.votes >= (count < 16 ? 4 : 8)) return false;
    const uncertain = count <= 8 && this.quality < .5 && period > 1.4 * this.period;
    if (!uncertain && period < 1.65 * this.period) return false;
    const line = localPulseLevels(this.unfiltered);
    const fit = (p: number) => trackSection(line, {period: p, clarity: 1}, this.minBpm, this.maxBpm);
    const current = fit(this.period), next = fit(period);
    if (!current || !next || current.confidence <= next.confidence || current.duration < .9 * next.duration) return false;
    const accent = accentPeriod(this.unfiltered, this.unfiltered.map(emphasis));
    const supportsChange = accent && Math.abs(accent.period / period - 1) < .1;
    if (supportsChange && accent.margin > .1 && count >= 7 &&
        (this.unfiltered.length < 2 * count || this.votes >= 2 && this.unfiltered.length > 2.5 * count)) return false;
    if (this.quality >= 2 * confidence || current.confidence >= 1.5 * next.confidence) return true;
    // A bar of three can hide a run of real beats. Check the accents
    // independently before accepting a change of that size.
    if (period < 2.5 * this.period) return false;
    return !supportsChange;
  }

  // Bootstrap from the offline short-lag autocorrelation and dynamic program.
  // For dense passages, periodically refit the path to distinguish a
  // subdivision from the underlying beat. Never revisit prior PCM.
  private fit(supported = false) {
    if (this.pulses.length < 4) return false;
    const previous = this.beats[this.beats.length - 1];
    const accents = previous ? undefined : this.openingAccents();
    const evidence = accents ?? this.pulses;
    const level = Math.sqrt(this.pulses.reduce((sum, p) => sum + emphasis(p) ** 2, 0) / this.pulses.length);
    const normalized = evidence.map(p => ({...p, strength: Math.min(3, p.strength / level)}));
    // Recovery starts a short observation window on an existing grid.
    // Keep the new pulse through subdivisions instead of voting on an
    // opening half-time interpretation a second time.
    const established = previous && (previous.time - this.pulses[0].time > 4 ||
      this.beats[0].time < this.forecastStart && this.unfiltered[0]?.time === this.forecastStart);
    // A dense opening can already contain six supported beats before
    // the time threshold. Keep that grouping in the next comparison.
    const dense = this.beats.length >= 6 && this.pulses.length >= 2.5 * this.beats.length;
    const candidate = dominantPeriod(normalized, this.minBpm, this.maxBpm, {
      period: established || dense || (this.beats.length >= 12 && this.pulses.length >= 24)
        ? this.period : this.beforeRest || this.guide,
      line: this.unfiltered, live: true, initial: !previous, settled: Boolean(this.guide || dense),
    });
    if (!candidate) return false;
    if (!established && !candidate.anchors && candidate.period * 2 <= 60 / this.minBpm &&
        pairedAccents(normalized, candidate.period)) candidate.period *= 2;
    // Wait for the longer observation above if another octave of this
    // candidate lies closer to the previously observed pulse.
    if (this.beforeRest && Math.abs(Math.log2(candidate.period / this.beforeRest)) > .5) return false;
    let section = trackSection(normalized, candidate, this.minBpm, this.maxBpm);
    if (!section) return false;
    // The accents of an even line name its groups. Without them each note is a beat, the soft ones too.
    if (!previous) {
      const run = evenRun(this.unfiltered, 8);
      if (run && !this.allows(0, candidate.period) && this.constrain(run.step) === run.step) {
        const line = run.line.map(p => ({...p, strength: Math.min(3, p.strength / level)}));
        const beats = trackSection(line, {period: run.step, clarity: 1}, this.minBpm, this.maxBpm);
        if (beats) { candidate.period = run.step; section = beats; }
      }
    }
    const period = this.constrain(section.duration / section.intervals);
    if (!previous && !this.allows(0, period)) return false;
    const changed = previous && Math.abs(period / this.period - 1) > .2;
    const confirmed = this.votes >= 3 && Math.abs(this.openingLag / this.period - 1) < .14;
    if (changed && (supported || confirmed)) return false;
    // A single missing beat can leave a weak half-time path through
    // syncopations. Require the same support for a new tempo as for a
    // first lock. A matching update can still carry a quiet beat.
    if ((!previous || changed) && section.confidence < .25) return false;
    const observed = section.path.filter(p => p.accent > 0).length;
    if (observed < 4) return false;
    // A clean sequence can lock in four attacks. A busy texture or weak
    // intervening notes need more cycles to tell a subdivision from a beat.
    if (!previous && observed < 6 && (observed * 1.5 < normalized.length ||
        normalized.filter(p => p.strength >= .55).length < 4)) return false;
    // Evenly spaced notes can still be subdivisions. With uneven accents,
    // wait for enough notes to compare pairs and triplets. Keep a clean,
    // uniform pulse or a clear backbeat eligible for a four-attack lock.
    if (!previous && !accents && section.duration < 2 && observed > .75 * normalized.length &&
        !normalized.some((p, i) => i && isBackbeat(normalized[i - 1], p))) {
      const levels = normalized.map(emphasis);
      const jitter = normalized.some((p, i) => i &&
        Math.abs((p.time - normalized[i - 1].time) / candidate.period - 1) > .045);
      const bass = normalized.some(p => p.bass > .55) && normalized.some(p => p.bass < .1);
      if (bass || ((observed < 6 || jitter) && Math.min(...levels) < .75 * Math.max(...levels))) return false;
    }
    const finalBeat = section.path[section.path.length - 1];
    const end = finalBeat.time;
    if (this.pulses[this.pulses.length - 1].time - end > candidate.period) return false;
    // A weak anticipation at the end of a busy passage can pull a new
    // clock off phase even when the average interval looks convincing.
    const tail = end - section.path[section.path.length - 2].time;
    if (!previous && section.confidence < .5 && Math.abs(tail / candidate.period - 1) > .12) return false;
    if (previous) {
      const steps = (end - previous.time) / this.period;
      // An opening run of even notes may turn out to be subdivisions.
      // Allow one early regrouping on a matching attack. Once established
      // the clock keeps the stricter continuity and retiming rules.
      const ratio = period / this.period;
      if (!candidate.anchors && this.beats.length >= 6 && Math.abs(ratio / 2 - 1) < .16 &&
          Math.min(Math.abs(steps - 1), Math.abs(steps - 2)) < .2 &&
          this.keepsSubdivisionGrid(normalized, section, candidate.clarity)) return false;
      const regroup = !established && Math.abs(ratio - 2) < .16
        && Math.abs(steps - 1) < .15 && section.confidence >= .27;
      // With enough attacks for a triplet line, the binary reading can
      // keep finding a valid onset at every second or fourth note. Wait
      // for a six-beat path supporting three before replacing that phase.
      const triplets = normalized.length >= 2 * observed && observed >= 6 && section.confidence >= .4
        && steps > .6 && (Math.abs(ratio / 1.5 - 1) < .08 || Math.abs(ratio / .75 - 1) < .08);
      if (steps < 1.75 && !regroup && !triplets) {
        // Dense arpeggios have several plausible phases. Once locked,
        // accept only a matching next beat and leave earlier markers alone.
        if (changed || Math.abs(steps - 1) > .13) return false;
        this.period += .4 * (period - this.period);
        this.quality = section.confidence;
        this.append({time: end, accent: finalBeat.accent * level});
        return true;
      }
      if (!triplets && established && changed && steps < 2 && section.confidence < this.quality * 1.15) return false;
    }
    if (changed && this.beats.length >= 4 && Math.abs(period / (2 * this.period) - 1) < .1 &&
        this.unfiltered.length < 16) {
      const accent = accentPeriod(this.unfiltered, this.unfiltered.map(emphasis));
      if (accent && Math.abs(accent.period / this.period - 1) < .1) return false;
    }
    if (changed && this.beats.length >= 6 && this.unfiltered.length >= 12 &&
        (period < this.period * 1.7 && !this.unfiltered[0].broadband ||
         period > this.period * 1.7 && this.unfiltered.length >= 16 &&
         !this.unfiltered.some(p => p.bass >= .55) && this.pulses.length >= this.beats.length)) {
      const complete = dominantPeriod(localPulseLevels(this.unfiltered), 0, Infinity);
      if (complete && Math.abs(complete.period / this.period - 1) < .1) return false;
    }
    if (changed && this.holdsPulse(period, section.confidence)) return false;
    if (changed && this.moves(period) && !this.allows(this.period, period)) return false;
    // Once established, leave history outside the most recent four beats
    // in place. Match the path at a half-beat boundary to avoid duplicates.
    const from = previous ? Math.max(this.pulses[0].time, previous.time - 3.5 * this.period) : this.pulses[0].time;
    if (accents) this.pulses.splice(0, this.pulses.length, ...accents);
    this.period = period;
    this.quality = section.confidence;
    this.lockedOnce = true;
    while (this.beats.length && this.beats[this.beats.length - 1].time >= from) this.beats.pop();
    for (const beat of section.path) {
      if (beat.time >= from) this.append({time: beat.time, accent: beat.accent * level});
    }
    return true;
  }

  // Reconsider a short tail after four consistent intervals at a new
  // tempo. This removes provisional holes or extra beats from the old
  // pulse without re-analysing the recording or mutating published grids.
  private retime(period: number, recent = this.pulses.slice(-5)) {
    if (this.moves(period) && !this.allows(this.period, period)) return false;
    // A short flourish can articulate a steady subdivision for two
    // beats. Require two consecutive runs before speeding up the clock.
    if (period < .8 * this.period) {
      const earlier = steadyPeriod(this.pulses, this.pulses.length - 9);
      if (!earlier || Math.abs(earlier / period - 1) > .08) return false;
      if (period < .45 * this.period) {
        // Eight triplet intervals still cover fewer than three beats.
        // Require four full groups before replacing the slower clock.
        const run = this.pulses.slice(-13);
        if (run.length < 13 || run.some((p, i) =>
          i && Math.abs((p.time - run[i - 1].time) / period - 1) > .1)) return false;
        const levels = run.map(emphasis);
        if (Math.min(...levels) < .65 * Math.max(...levels)) return false;
      }
    }
    if (Math.abs(2 * period / this.period - 1) < .12) {
      // Test the complete run that earned this change. A short phrase
      // can have two equal phase averages yet contain much weaker notes.
      const levels = this.pulses.slice(-9).map(emphasis);
      if (Math.min(...levels) < .45 * Math.max(...levels)) {
        const extended = this.pulses.slice(-17);
        if (extended.length < 17 || extended.some((p, i) =>
          i && Math.abs((p.time - extended[i - 1].time) / period - 1) > .08)) return false;
      }
      // A recurring quiet offbeat should not double the tempo.
      const even = (emphasis(recent[0]) + emphasis(recent[2]) + emphasis(recent[4])) / 3;
      const odd = (emphasis(recent[1]) + emphasis(recent[3])) / 2;
      if (Math.min(even, odd) < .6 * Math.max(even, odd)) return false;
    }
    while (this.beats.length && this.beats[this.beats.length - 1].time >= recent[0].time) this.beats.pop();
    for (const p of recent) this.append(beatAt(p));
    this.pulses.splice(0, this.pulses.length, ...recent);
    // Preserve subdivisions across a change of beat layer. Discard old
    // accents when consecutive attacks themselves show a slowdown.
    const offset = this.unfiltered.length - recent.length;
    if (this.slowdown(period) && recent.every((p, i) => p === this.unfiltered[offset + i])) {
      this.attacks.splice(0, this.attacks.length, ...recent);
    }
    this.forecastStart = recent[0].time;
    this.period = this.constrain(period);
    this.quality = .6;
    return true;
  }

  private moves(period: number) {
    const ratio = Math.max(period / this.period, this.period / period);
    return ratio > 1.7 && Math.abs(ratio / Math.round(ratio) - 1) < .1;
  }

  // Compare relative spacing only. Leave possible 3:2 and 2:1 changes to
  // the subdivision checks, which can use longer observation windows.
  private slowdown(period: number) {
    return period > 1.1 * this.period && period < 1.45 * this.period;
  }

  // After a forecast expires, weak peaks between beats can hide
  // four regular intervals. Use a line that ends at the latest attack
  // and reject it if another voice of comparable strength intervenes.
  private slowerAccents() {
    const tail = this.unfiltered.slice(-16);
    const peak = Math.max(...tail.map(emphasis));
    const line = tail.filter(p => emphasis(p) >= .5 * peak).slice(-5);
    if (line.length < 5 || line[4] !== tail[tail.length - 1]) return;
    const period = steadyPeriod(line, 0, this.minBpm, this.maxBpm);
    if (!this.slowdown(period)) return;
    const floor = SOFT_RATIO * Math.min(...line.map(emphasis));
    if (tail.some(p => p.time > line[0].time && !line.includes(p) && emphasis(p) >= floor)) return;
    return {line, period};
  }

  // A quiet first beat after a slowdown may have missed the level filter.
  // After two missed beats, compare the last four intervals before
  // letting the whole phrase vote again. A run of three from the last
  // marker can wait for one more attack, without predicting past a gap.
  private recoverSlowdown(last: TrackedBeat, gap: number) {
    if (this.beats.length < 6 || this.unfiltered.length < 4) return false;
    // A filled beat may have extended the previous grid. Otherwise
    // give the ordinary follower all three predicted beats.
    if (gap <= this.reach * this.period && this.beats[this.beats.length - 2].accent) return false;
    const recent = this.unfiltered.slice(-5);
    const period = steadyPeriod(recent, 0, this.minBpm, this.maxBpm);
    const strong = !period && gap > this.reach * this.period ? this.slowerAccents() : undefined;
    const line = strong?.line ?? recent, step = strong?.period ?? period;
    if (this.slowdown(step) && this.retime(step, line)) {
      this.openingLag = this.votes = 0;
      this.unfiltered.splice(0, this.unfiltered.length, ...line);
      return true;
    }
    const spacing = gap / 3, run = recent.slice(-4);
    return run[0].time === last.time && this.slowdown(spacing) &&
      run.every((p, i) => !i || Math.abs((p.time - run[i - 1].time) / spacing - 1) < .08);
  }

  // Keep the last attacks before grouping. Once a half-time lock has
  // swallowed every second beat, the grouped history alone cannot undo it.
  private recentPattern(pulse: Pulse) {
    const notes = this.attacks;
    notes.push(pulse);
    if (notes.length > 16) notes.shift();
    if (notes.length < 5) return;
    const previous = this.beats.length >= 8 ? this.period : this.beforeRest;
    const pattern = (line: Pulse[]) => observedPattern(line, 60 / this.maxBpm, 60 / this.minBpm, previous);
    const full = pattern(notes);
    // A quiet pickup or a cluster in a rest can precede a clean new
    // pulse. Once seven comparable attacks agree, drop only that weak
    // prefix so it cannot cause a second regrouping on the next beat.
    if (!full && this.lockedOnce && notes.length > 7) {
      const start = notes.length - 7;
      const tail = notes.slice(start);
      const floor = Math.min(...tail.map(emphasis));
      if (notes.slice(0, start).every(p => emphasis(p) < .6 * floor)) {
        const returning = pattern(tail);
        if (returning?.line.length === tail.length) {
          notes.splice(0, start);
          return returning;
        }
      }
    }
    if (full || notes.length < 13) return full;

    // After a clean pulse changes abruptly, test the run following that
    // pulse without waiting for the preceding section to age out. The
    // boundary attack can belong to either section.
    const interval = notes[1].time - notes[0].time;
    let end = 2;
    while (end < notes.length && Math.abs((notes[end].time - notes[end - 1].time) / interval - 1) < .06 &&
        Math.abs(notes[end].strength / notes[0].strength - 1) < .33) end++;
    if (end < 4 || end === notes.length) return;
    const next = pattern(notes.slice(end)) ?? pattern(notes.slice(end - 1));
    // Keep a confirmed new run as the next observation window. A
    // subsequence alone could just be subdivisions of the old pulse.
    if (next && next.line.length >= notes.length - end) notes.splice(0, notes.indexOf(next.line[0]));
    return next;
  }

  // Remove weak subdivisions only after an accent has closed the group.
  // Test local spacing so that a tempo ramp does not smear the two pulse
  // trains into a single double-time peak. For longer groups require a
  // distinct low voice so a waltz accent does not erase a whole bar.
  private groupSubdivisions(pulse: Pulse) {
    const events = this.pulses;
    for (let n = 2; n <= Math.min(4, events.length); n++) {
      const first = events[events.length - n];
      const span = pulse.time - first.time;
      if (span < 60 / this.maxBpm || span > 60 / this.minBpm) continue;
      // A kick on either side of a snare does not prove half time. Leave
      // that decision to the longer run checked by reconsiderPulse.
      const reference = this.period || this.beforeRest;
      if (reference && span > 1.3 * reference) continue;
      if (!reference && !this.allows(0, span)) continue;
      const limit = SOFT_RATIO * Math.min(emphasis(first), emphasis(pulse));
      let i = 1;
      for (; i < n; i++) {
        const inner = events[events.length - n + i];
        const contrast = Math.min(first.bass, pulse.bass) - inner.bass;
        const upperVoice = contrast > .45 && inner.bass < .1 && !inner.broadband;
        if ((emphasis(inner) >= limit && !upperVoice) || Math.abs((inner.time - first.time) / span * n - i) > .2 ||
            (n > 2 && contrast < .25)) break;
      }
      if (i === n) {
        events.length -= n - 1;
        this.groupUntil = pulse.time + .85 * span;
        return;
      }
    }
  }

  // A previously unaccented pulse can become a subdivision without a
  // change in onset rate. Also re-evaluate a clock running past a search
  // limit, but only after eight consecutive intervals on the same side.
  private reconsiderPulse(measured: number, outside: boolean) {
    const start = this.pulses.length - 9;
    if (start < 0 || Math.abs(measured / this.period - 1) >= .23) return false;
    if (outside) {
      const fast = measured < 60 / this.maxBpm;
      for (let i = start + 1; i < this.pulses.length; i++) {
        const gap = this.pulses[i].time - this.pulses[i - 1].time;
        if (Math.abs(gap / measured - 1) >= .08 ||
            (fast ? gap >= 60 / this.maxBpm - PERIOD_TOLERANCE : gap <= 60 / this.minBpm + PERIOD_TOLERANCE)) return false;
      }
      if (2 * measured > 60 / this.minBpm) {
        this.losePulse();
        return true;
      }
    } else {
      // A syncopation or a new instrument can complete an apparent
      // alternation. Check the whole run and keep the louder phase.
      for (let i = start + 1; i < this.pulses.length; i++) {
        if (Math.abs((this.pulses[i].time - this.pulses[i - 1].time) / measured - 1) > .12) return false;
      }
      // The last pair must still show the contrast that earned the change.
      if (emphasis(this.pulses[start + 8]) * .6 <= emphasis(this.pulses[start + 7])) return false;
      if (2 * measured > 60 / this.minBpm ||
          !alternatingAccents(this.pulses, measured, emphasis, start)) return false;
    }
    const accents: Pulse[] = [];
    for (let i = start; i < this.pulses.length; i += 2) accents.push(this.pulses[i]);
    return this.retime(2 * measured, accents);
  }

  // Soft upper notes can reveal the spacing between low entries even
  // when the level filter below would reject them. Before a lock, look
  // for a recurring line across several complete groups. Once settled,
  // let the short unfiltered history confirm the pulse only.
  private registerPattern(pulse: Pulse): StreamPattern | undefined {
    const opening = this.openingCount < 192;
    if (!opening) this.votes = 0;
    this.unfiltered.push(pulse);
    const keep = opening ? 128 : 48;
    if (this.unfiltered.length > keep) this.unfiltered.splice(0, this.unfiltered.length - keep);
    // A 24-attack window can hold fewer than four intervals when two
    // voices play subdivisions. Only a new low attack can close the run.
    if (pulse.bass >= .2) {
      const line = denseBassPattern(this.unfiltered, 60 / this.maxBpm, 60 / this.minBpm);
      if (line) return line;
    }
    const change = tripletChange(this.unfiltered, this.period) ?? pairedReturn(this.unfiltered, this.period);
    if (change && this.constrain(change.period) === change.period) return {...change, regroup: true};
    const slowing = slowingTriplets(this.unfiltered, this.period);
    if (slowing && this.constrain(slowing.period) === slowing.period) return {...slowing, regroup: true};
    const notes = this.unfiltered.length > 24 ? this.unfiltered.slice(-24) : this.unfiltered;
    // A faint low-band rise after a rest can also come from the upper
    // notes. Compare that cue against the last reliable beat until the
    // new phrase has supplied its own timing.
    const previous = this.beats.length >= 8 ? this.period : this.beforeRest;
    const pattern = observedPattern(notes, 60 / this.maxBpm, 60 / this.minBpm, previous);
    if (!pattern?.anchor || pattern.line.length < 4 || pattern.line[pattern.line.length - 1] !== pulse) return;
    if (this.period && this.beats.length >= 6 && Math.abs(pattern.period / this.period - 1) >= .15) return;
    return pattern;
  }

  // A bass note can drop out while the same offbeat continues. Three
  // upper attacks one beat apart on the same phase can confirm a single
  // missed slot. Bracket it by real attacks, and keep it out of the
  // prediction fit. A lone offbeat or a rest cannot prolong the clock.
  private bridgeOffbeats(pulse: Pulse) {
    if (!this.period || this.beats.length < 6 || this.quality <= .35 || pulse.broadband || pulse.bass >= .1) return;
    const last = this.beats[this.beats.length - 1];
    const distance = (pulse.time - last.time) / this.period;
    if (!last.accent || distance <= 1.2 || distance >= 1.8) return;
    const recent = this.unfiltered.slice(-24);
    if (!recent.some(p => p.bass >= .4)) return;
    const matches = (n: number) => recent.some(p =>
      !p.broadband && p.bass < .1 && Math.abs((pulse.time - p.time) / this.period - n) < .08);
    if (matches(1) && matches(2)) {
      this.append({time: last.time + this.period, accent: 0});
      this.quality *= .65;
    }
  }

  // The filter can discard most of the weaker subdivisions in a dense
  // passage. Look for three consecutive, even intervals spanning a full
  // candidate beat among the attacks that survived.
  private spansTriplet(period: number) {
    const notes = this.pulses;
    const end = notes.length - 1;
    for (let i = end; i >= 3 && notes[end].time - notes[i].time < 4 * period; i--) {
      const span = notes[i].time - notes[i - 3].time;
      if (Math.abs(span / period - 1) > .1) continue;
      const third = span / 3;
      if ([i, i - 1, i - 2].every(j => !notes[j].broadband &&
          Math.abs((notes[j].time - notes[j - 1].time) / third - 1) < .14)) return true;
    }
    return false;
  }

  // Confirm a disputed pulse independently on the stronger attacks.
  // Keep the lag estimate free of the current period, and compare both
  // paths on the same full line before counting their observed beats.
  private confirmsPulse(line: Pulse[], candidate: NonNullable<ReturnType<typeof trackSection>>,
    observed: number, clarity: number) {
    const current = trackSection(line, {period: this.period, clarity}, this.minBpm, this.maxBpm);
    if (!current || current.duration < .95 * candidate.duration || current.confidence <= 1.1 * candidate.confidence ||
        current.path.filter(b => b.accent).length < 1.25 * observed) return false;
    const strong = dominantPeriod(localPulseLevels(this.pulses), this.minBpm, this.maxBpm, {
      live: true, initial: true, period: 0,
    });
    return strong && strong.clarity > .9 && Math.abs(strong.period / this.period - 1) < .08;
  }

  // A run of eighth notes can outvote the pulse shared with triplets.
  // Keep the old grid only if the last eight positions are still steady.
  private subdividesPulse(line: Pulse[], path: TrackedBeat[], candidate: NonNullable<ReturnType<typeof openingPeriod>>) {
    const doubling = Math.abs(2 * candidate.period / this.period - 1);
    if (doubling >= .12) return false;
    const recent = this.beats.slice(-8);
    if (recent.some((b, i) => i && Math.abs((b.time - recent[i - 1].time) / this.period - 1) > .15)) return false;
    if ('fromGrid' in candidate && pairedPhase(recent, path, candidate.period)) return true;

    // A complete triplet supports the slower pulse only for a close
    // doubling. Both ends must be played, even if one other beat was missed.
    if (candidate.clustered || doubling >= .06 || recent.filter(b => b.accent).length < 7) return false;
    return recent.some((b, i) => i && b.accent && recent[i - 1].accent &&
      dividesInThirds(line, recent[i - 1].time, b.time));
  }

  // Compare the unfiltered accent spacing with the lag of the entire
  // phrase. Require two readings of the same accent period. A subdivision
  // that wins on weak peaks alone must not start or displace the clock.
  private compareLayers() {
    const line = this.unfiltered, n = line.length;
    if (n < 12 || (this.votes >= 2 && Math.abs(this.openingLag / this.period - 1) < .12) ||
        line.filter(p => p.broadband).length > 1 || line.filter(p => p.bass > .55).length > n * .28 ||
        observedPattern(line, 0, Infinity)) return;
    const estimate = accentPeriod(line, line.map(emphasis));
    if (!estimate || this.constrain(estimate.period) !== estimate.period) return;
    const {period, span, strong, margin} = estimate;
    const previous = this.previousAccent;
    this.previousAccent = period;
    const ratio = this.period ? period / this.period : 0;
    const intervals = span / period;
    const density = strong.length / intervals;
    if (ratio > .8 && ratio < 1.2) return;
    if (Math.abs(period / previous - 1) > .09 ||
        intervals < 4 || density < .63 || density > 3.7 || margin < .04) return;
    const normalized = localPulseLevels(line);
    const section = trackSection(normalized, {period, clarity: 1}, this.minBpm, this.maxBpm);
    if (!section || section.confidence < .25 || section.duration < .62 * span ||
        section.path.filter(b => b.accent).length < 4) return;
    const measured = section.duration / section.intervals;
    const last = section.path[section.path.length - 1];
    if (Math.abs(measured / period - 1) > .095 || line[n - 1].time - last.time > 1.25 * period) return;
    const complete = dominantPeriod(normalized, 0, Infinity);
    const agrees = complete && Math.abs(complete.period / period - 1) < .11;
    if (!this.period) {
      if (line.some(p => p.broadband) || n < 24 || this.pulses.length < intervals ||
          !agrees || density < .9 || n < 2 * intervals) return;
    } else if (ratio > 1.2) {
      // A recent change of tempo can leave the old accents in the
      // longer window. Keep the new interval when it is played evenly.
      const recent = this.beats.slice(-8);
      if (ratio < 1.65 && recent.length === 8 && recent.every((b, i) => b.accent &&
          (!i || Math.abs((b.time - recent[i - 1].time) / this.period - 1) < .06))) return;
      // Before halving the tempo require the louder attacks to agree.
      // A cloud of small peaks between the accents can mask whole beats.
      const filtered = accentPeriod(this.pulses, this.pulses.map(emphasis));
      const sparse = density < 1.75 && margin > .1 && section.confidence > this.quality;
      const aligned = agrees && density < 3 && margin > .1 && section.confidence >= .3 && n > 3 * intervals;
      const matching = filtered && Math.abs(filtered.period / period - 1) < .11;
      // A regular subdivision can outlast a change from pairs to
      // triplets. Refit the fast clock before trusting its recent beats.
      const mixed = matching && agrees && ratio > 1.65 && ratio < 2.4 && margin > .1 &&
        section.confidence > this.quality && section.path.every(b => b.accent) &&
        this.pairedThirds(normalized, section.path);
      const fast = mixed && trackSection(normalized, {period: this.period, clarity: 1}, this.minBpm, this.maxBpm);
      const stronger = fast && section.confidence > fast.confidence;
      const direct = matching && (stronger || aligned ||
        (density <= 2.1 && (n < 3 * intervals || sparse) && margin > .07 && section.confidence > .4));
      if (ratio > 1.65 && ratio < 2.4) {
        // Both lag estimates can reflect the same missing attacks. If
        // the slower fit is weak, check the original peaks for the
        // intervening beats before discarding a stronger pulse.
        if (aligned && section.confidence <= .4 && this.quality > section.confidence && recent.some(b => !b.accent)) {
          const current = trackSection(normalized, {period: this.period, clarity: 1}, this.minBpm, this.maxBpm);
          if (current && current.confidence > section.confidence && current.path.length >= 1.5 * section.path.length &&
              current.path.every(b => b.accent)) return;
        }
        const tail = this.beats.slice(-8);
        // A change of rate leaves the earlier accents in the long
        // window. Allow two omissions on a steady new grid.
        const changed = this.forecastStart > line[0].time && this.beats.length > this.pulses.length;
        if (!stronger && tail.filter(b => b.accent).length >= (changed || this.quality > .55 ? 6 : 7) &&
            line[n - 1].time - tail[tail.length - 1].time < 1.5 * this.period &&
            tail.every((b, i) => !i || Math.abs((b.time - tail[i - 1].time) / this.period - 1) < .08)) return;
      }
      if (!direct && (!agrees || (ratio > 1.65 && ratio < 2.4) ||
          (ratio > 1.7 && density < 2.1 && this.quality > .55))) return;
    } else if (this.quality > .55 || !agrees || n < 1.65 * intervals || density > 2.1) {
      const current = trackSection(normalized, {period: this.period, clarity: 1}, this.minBpm, this.maxBpm);
      const filtered = accentPeriod(this.pulses, this.pulses.map(emphasis));
      if (!current || current.confidence >= section.confidence || !filtered ||
          Math.abs(filtered.period / period - 1) > .08 || this.pairedThirds(normalized, current.path)) return;
    }
    if (!this.period || Math.abs(this.openingLag / measured - 1) > .1) this.votes = this.openingLag = 0;
    this.reviseOpening(section.path.slice(-12), measured, section.confidence);
  }

  private pairedThirds(line: Pulse[], path: TrackedBeat[]) {
    const strong = line.filter(p => emphasis(p) >= .25);
    return path.filter((b, i) => i && b.accent && path[i - 1].accent &&
      dividesInThirds(strong, path[i - 1].time, b.time)).length >= 2;
  }

  /** An attack that is known to be the awaited beat may come a little after the third period. */
  accept(pulse: Pulse, awaited = false) {
    this.reach = awaited ? 3.15 : 3;
    this.hear(pulse);
    this.since = this.period ? Math.min(this.since, pulse.time) : Infinity;
  }

  private hear(pulse: Pulse) {
    const prior = this.period;
    this.follow(pulse);
    if (this.openingCount >= 192) return;
    this.openingCount++;
    // Do not reconsider a rejected half-time reading on the same attack.
    if (this.compareOpening(pulse)) return;
    // Do not undo a new grouping with the previous one on the same attack.
    if (this.openingCount % 2 === 0 && (!prior || !this.period || Math.abs(prior / this.period - 1) < .2)) this.compareLayers();
    if (this.openingCount <= 128 && this.openingCount % 4 === 0) this.compareAccents();
  }

  // A fast line may omit quiet beats. Conversely a dense set of small
  // peaks can keep a clock running at the subdivision. Test an independent
  // reading on the unfiltered attacks before the opening leaves history.
  private compareAccents() {
    const line = this.unfiltered, n = line.length;
    const previous = this.accentLag;
    this.accentLag = 0;
    // Cutting into a sustained chord can produce a broadband pickup.
    // Don't use it to start a clock. Once tracking, allow that one
    // outlier but leave recurring backbeats to the voice tracker.
    if (n < 12 || this.minBpm || this.maxBpm < Infinity ||
        line.some((p, i) => p.broadband && (i > 0 || !this.period)) ||
        line.filter(p => p.bass > .55).length >= n / 3 || observedPattern(line, 0, Infinity)) return;
    // A run of even new notes can be a real tempo change. Don't override
    // it with the accent structure of the preceding phrase.
    const tail = line.slice(-7), spacing = (tail[6].time - tail[0].time) / 6;
    if (tail.every((p, i) => !i || Math.abs((p.time - tail[i - 1].time) / spacing - 1) < .14)) return;
    const estimate = accentPeriod(line, line.map(emphasis));
    if (!estimate || estimate.margin < .1) return;
    const {period, span, mass, strong} = estimate;
    // Quiet peaks around a bass attack can outnumber the notes and
    // dilute the bass fraction above. If the strong line is all bass,
    // leave its spacing to the existing bass and re-entry trackers.
    if (strong.every(p => p.bass > .55)) return;
    const count = strong.length;
    this.accentLag = period;
    if (!previous || Math.abs(period / previous - 1) >= .08) return;
    const intervals = span / period;
    // Require roughly one full-strength onset per interval. Otherwise
    // a handful of weak neighbours can double a well-supported clock.
    if (intervals < 5 || mass < .95 * intervals) return;
    if (period < .8 * this.period) {
      // A faster clock should account for most of the distinct accents.
      if (count > 2.25 * intervals || (period > .6 * this.period && estimate.margin < .15)) return;
    } else {
      // A slower reading must explain clusters of weak peaks.
      if (period < 1.65 * this.period || n < 4 * intervals || count > 3 * intervals) return;
    }
    // Recompute the level reference and lag after dropping the first
    // quarter of the attacks. An isolated pickup or a change of grouping
    // must not decide the pulse for the whole phrase.
    const recent = line.slice(Math.floor(n / 4));
    const check = accentPeriod(recent, recent.map(emphasis));
    const recentFits = check && Math.abs(check.period / period - 1) <= .1;
    const normalized = localPulseLevels(line);
    const fit = (lag: number) => trackSection(normalized, {period: lag, clarity: 1}, 0, Infinity);
    const section = fit(period);
    if (!section || section.confidence < .3 || section.duration < .65 * span ||
        section.path.filter(p => p.accent).length < 5) return;
    const measured = section.duration / section.intervals;
    const last = section.path[section.path.length - 1];
    if (line[n - 1].time - last.time > 1.15 * period || Math.abs(measured / period - 1) > .06) return;
    const shared = mixedDivisions(strong, section.path);
    if (!recentFits && !shared) return;
    if (this.period) {
      const slower = period > this.period;
      if (slower && !shared && (this.quality > .7 || estimate.margin < .15)) return;
      // Filling in a weaker line can appear to improve the coverage.
      // Prefer the original grid if it fits the same span more closely.
      const current = fit(this.period);
      if (current && Math.abs(1.5 * period / this.period - 1) < .1 && current.duration >= .8 * section.duration &&
          this.pairedThirds(normalized, current.path)) return;
      const margin = slower ? 1.3 : 1.1;
      if (current && current.confidence > section.confidence * margin && current.duration >= .9 * section.duration) return;
    }
    // When correcting a running clock, keep votes for the new pulse
    // so the next onset cannot undo it. A first lock needs fresh votes.
    this.groupUntil = 0;
    if (!this.period || Math.abs(this.openingLag / measured - 1) >= .09) this.votes = this.openingLag = 0;
    this.reviseOpening(section.path.slice(-12), measured, section.confidence);
  }

  // A short lag through every other triplet can fit the strong attacks
  // well. Complete three-note groups between real beats give the longer
  // pulse an independent vote. Do not let inferred beats vote for it.
  private repeatedTriplets(line: Pulse[], path: TrackedBeat[]) {
    const strong = line.filter(p => emphasis(p) >= .25);
    // A full triplet carries three attacks per interval, plus the last
    // endpoint. If stronger neighbours outnumber the triplets, the
    // apparent three may just be a phrase of three faster beats.
    const span = strong.filter(p => p.time >= path[0].time && p.time <= path[path.length - 1].time);
    if (span.length > 3 * (path.length - 1) + 1) return false;
    let played = 0, thirds = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (!a.accent || !b.accent) continue;
      played++;
      if (dividesInThirds(strong, a.time, b.time)) thirds++;
    }
    return thirds >= 3 && 2 * thirds >= played;
  }

  private compareOpening(pulse: Pulse) {
    // Compare overlapping windows before trusting a new octave. A brief
    // dropout need not erase the vote, but old evidence must expire.
    if (this.openingCount % 2 || this.unfiltered.length < 12 || this.pulses.length < 4) return;
    const candidate = openingPeriod(this.unfiltered, this.beats.length >= 5 ? this.period : 0);
    // A pickup may break the opening pattern even when the accents
    // already support three notes for every pair on the running clock.
    if (!candidate && this.period && this.unfiltered.length >= 16 && this.pulses.length >= 1.4 * this.beats.length) {
      const line = this.unfiltered;
      const check = accentPeriod(line, line.map(emphasis));
      if (check && check.margin > .2 && Math.abs(check.period / (1.5 * this.period) - 1) < .09 &&
          this.constrain(check.period) === check.period) {
        const grid = trackSection(localPulseLevels(line), {period: check.period, clarity: 1}, this.minBpm, this.maxBpm);
        if (grid && grid.confidence > .38 && grid.path.length >= 6 && grid.duration > .75 * check.span) {
          this.reviseOpening(grid.path, grid.duration / grid.intervals, grid.confidence);
          return;
        }
      }
    }
    if (!candidate || this.constrain(candidate.period) !== candidate.period) {
      if (this.openingCount - this.lastVote >= 10) this.votes = 0;
      return;
    }
    this.lastVote = this.openingCount;
    this.votes = this.openingLag && Math.abs(candidate.period / this.openingLag - 1) < .09 ? this.votes + 1 : 1;
    this.openingLag = candidate.period;
    const {period, clustered, spacing, rapid, attack} = candidate;
    const n = this.unfiltered.length;
    let triplet = false;
    if (this.period) {
      if (!clustered && period < .625 * spacing && this.beats.length >= 6 && this.quality > .32) return;
      if (n < 16 || (n < 18 && this.quality > .32)) return;
      const ratio = period / this.period;
      const ternary = !clustered && !this.minBpm && this.maxBpm === Infinity && candidate.clarity > .7;
      triplet = ternary && Math.abs(ratio / 1.5 - 1) < .1;
      if (this.votes < 2 && !triplet) return;
      // Triplets also support a lag of two subdivisions. Let the strong
      // attacks decide whether a settled three really changed to two.
      if (this.beats.length >= 5 && this.pulses.length >= 2 * this.beats.length &&
          this.quality > .32 && Math.abs(1.5 * ratio - 1) < .1) return;
      // A pair of beats often repeats as a unit. Keep the intervening
      // beat if its strong attacks continue. More than four arrivals
      // per proposed beat can include multiple peaks from each note.
      // In that case keep comparing both paths.
      const pairs = Math.abs(ratio / 2 - 1) < .16 && spacing < .62 * period;
      const crowded = n * period > 5 * (pulse.time - this.unfiltered[0].time);
      if (pairs && this.beats.length >= 5 && this.quality > .25 && !crowded) return;
      // One missed accent can expose a run of quiet triplets. Keep a
      // well-supported grid through the gap. Strong attacks can still
      // trigger an immediate tempo change in follow().
      if (ratio < .42 && this.beats.length >= 12 && this.quality > .55) return;
      // The stronger line can already be tracking the pulse while
      // clusters of weaker neighbours favour a bar-level repetition.
      // Repeated agreement across five windows can outweigh that
      // ambiguity if the filtered attacks fill both subdivisions or
      // include a complete triplet on the proposed beat.
      const persistent = pairs && crowded && clustered && this.votes >= 5 &&
        (this.pulses.length >= 1.75 * this.beats.length || this.spansTriplet(period));
      if (!persistent && clustered && Math.abs(ratio / 2 - 1) < .17 && Math.abs(spacing / this.period - 1) < .16) return;
      if (pulse.time - this.beats[this.beats.length - 1].time < 1.45 * this.period) {
        if (ratio > .82 && ratio < 1.2 && this.quality > .25) return;
        const subdivided = !clustered && this.votes >= 3 && ratio >= .42 && ratio <= .58;
        if (!persistent && !subdivided && this.pulses.length >= 2 * this.beats.length) {
          if (this.beats.length >= 6 && this.quality > .28 && ratio < .55) return;
          if (this.beats.length >= 12 && this.quality > .46) return;
        }
      }
    } else if (!clustered && n <= 24 && period < 1.4 * spacing && attack > .075 && rapid < .32 * n) {
      // A few widely separated attack pairs could still be subdivisions.
      return;
    }

    // Refit the beat path from real attacks, with local gain matching.
    // Never extend a past phrase over silence or clear a supported grid on
    // the strength of a histogram peak alone.
    const line = localPulseLevels(this.unfiltered);
    const section = trackSection(line, candidate, this.minBpm, this.maxBpm);
    if (!section || section.confidence < .2) return;
    const observed = section.path.filter(b => b.accent).length;
    if (observed < 5) return;
    const confirmedTriplet = triplet && section.confidence >= .35 * candidate.clarity &&
      this.repeatedTriplets(line, section.path);
    if (this.period && this.votes < 2 && !confirmedTriplet) return;
    if (this.period && !clustered && this.beats.length >= 8 && this.pulses.length * 2 > n &&
        period > 1.35 * this.period && this.quality > section.confidence &&
        !confirmedTriplet && this.confirmsPulse(line, section, observed, candidate.clarity)) return;
    // Keep the current pulse if a weaker, slower path would drop
    // recurring low attacks on the same stretch of music.
    if (this.period && !clustered && this.beats.length >= 6 && this.quality > section.confidence &&
        period > 1.68 * this.period && spacing < .62 * period &&
        hasBassRun(this.beats, line, this.period, section.path[0].time)) return;
    if (this.period && this.beats.length >= 8 && this.quality > .32) {
      if (clustered && period > 1.65 * this.period && this.quality >= section.confidence &&
          (spacing > 1.5 * this.period || Math.abs(steadyPeriod(this.pulses, this.pulses.length - 5) / this.period - 1) < .1) &&
          supportsCurrent(line, this.period, section, candidate.clarity, this.minBpm, this.maxBpm)) return;
      if (this.subdividesPulse(line, section.path, candidate)) return;
    }
    // A missed pulse and a run of weak subdivisions can give a pair
    // or bar a high lag score. Compare both paths over the same attacks.
    // Prefer the existing clock when the extra beats were really played.
    if (this.period && this.beats.length >= 8 && !this.minBpm && this.maxBpm === Infinity &&
        !clustered && spacing < .75 * this.period && Math.abs(period / (2 * this.period) - 1) < .12 &&
        this.quality > 1.3 * section.confidence) {
      const current = trackSection(line, {period: this.period, clarity: candidate.clarity}, 0, Infinity);
      if (current && current.confidence >= section.confidence && current.duration >= .9 * section.duration) {
        const played = current.path.filter(b => b.accent);
        const attacks = new Set(this.pulses.map(p => p.time));
        if (played.length >= 1.5 * observed && played.length >= .75 * current.path.length &&
            played.filter(b => attacks.has(b.time)).length >= .9 * played.length) return;
      }
    }
    if (this.period && this.beats.length >= 5 && period < .6 * this.period) {
      const check = accentPeriod(this.unfiltered, this.unfiltered.map(emphasis));
      const dense = this.unfiltered.length > 5 * this.beats.length;
      if (check && check.margin > (dense ? -.04 : .1) && Math.abs(check.period / this.period - 1) < .13) return;
    }
    if (this.holdsPulse(period, section.confidence)) return;
    const path = this.period && this.beats.length >= 8 ? section.path.slice(-8) : section.path;
    if (pulse.time - path[path.length - 1].time > 1.55 * period) return;
    const measured = section.duration / section.intervals;
    if (Math.abs(measured / period - 1) > .14) return;

    // Compare both clocks on the same peaks. Even with a missing beat,
    // the faster path may still explain most of the filtered attacks.
    if (this.period && !this.minBpm && this.maxBpm === Infinity && this.beats.length >= 6 &&
        Math.abs(period / (2 * this.period) - 1) < .12) {
      const current = trackSection(line, {period: this.period, clarity: candidate.clarity}, this.minBpm, this.maxBpm);
      if (current && current.duration >= .9 * section.duration && current.confidence >= 1.5 * section.confidence) {
        const attacks = new Set(this.pulses.map(p => p.time));
        const played = current.path.filter(b => b.accent);
        const kept = played.filter(b => attacks.has(b.time)).length;
        if (played.length >= current.path.length - 1 && kept >= 1.5 * observed && 1.5 * kept >= attacks.size) return true;
      }
    }
    this.reviseOpening(path, measured, section.confidence);
  }

  private reviseOpening(path: TrackedBeat[], measured: number, confidence: number) {
    if (!this.allows(this.period, measured)) return;
    const from = path[0].time;
    while (this.beats.length && this.beats[this.beats.length - 1].time >= from) this.beats.pop();
    this.period = this.constrain(measured);
    this.beforeRest = 0;
    this.quality = confidence;
    this.lockedOnce = true;
    this.forecastStart = from;
    const level = Math.sqrt(this.unfiltered.reduce((sum, p) => sum + emphasis(p) ** 2, 0) / this.unfiltered.length);
    for (const beat of path) this.append({time: beat.time, accent: beat.accent * level});
  }

  private follow(pulse: Pulse) {
    const prior = this.pulses[this.pulses.length - 1];
    let last = this.beats[this.beats.length - 1];
    // Before lock a played beat can straddle a search boundary. Retain
    // its neighbours and let the fitted mean decide whether it is valid.
    const horizon = this.period ? this.reach * this.period : 3 * Math.max(this.beforeRest, 60 / this.minBpm);
    // Remember a pulse supported by a substantial history. This only
    // biases the lag search after a break. It cannot publish a prediction
    // or bypass the evidence required to start a new grid.
    if (this.period && this.beats.length >= 16 && this.pulses.length >= 32) {
      this.guide = this.period;
      this.guideUntil = last.time + 40 * this.period;
    }
    if (pulse.time > this.guideUntil) this.guide = 0;
    // An opening refit can find quieter played beats after the last
    // attack accepted by the level filter. Before declaring a rest, check
    // whether at least two of those beats actually sounded. An inferred
    // beat or an isolated ripple cannot extend the forecast.
    const expired = prior && pulse.time - prior.time > horizon;
    const quietRun = expired && last?.accent && last.accent < emphasis(prior) &&
      pulse.time - last.time <= horizon && this.beats.filter(b => b.time > prior.time && b.accent).length >= 2 &&
      this.unfiltered.some(p => p.time === last.time && p.strength < .25 * prior.strength);
    // After a missed beat, a quiet peak just before a new loud attack
    // may be its pickup. Do not extend that incomplete grid through
    // the stronger return. A continuous line of soft beats still counts.
    const pickupBeforeReturn = quietRun && pulse.time - last.time < .5 * this.period &&
      pulse.strength >= .25 * prior.strength && this.beats.some(b => b.time > prior.time && !b.accent);
    if (expired && (!quietRun || pickupBeforeReturn)) {
      if (this.period) this.beforeRest = this.beats.length >= 8 && this.quality >= .4 ? this.period : 0;
      this.losePulse();
    }
    const register = this.registerPattern(pulse);
    this.bridgeOffbeats(pulse);
    last = this.beats[this.beats.length - 1];
    // Do not let a run of quiet spectral fluctuations replace an attack
    // with several subdivisions before the next accent can close the group.
    const interval = this.period || this.beforeRest;
    const anchor = this.period ? last : this.pulses[0];
    const distance = interval && anchor ? (pulse.time - anchor.time) / interval : 0;
    const aligned = distance > .9 && Math.abs(distance - Math.round(distance)) < .1;
    const earlier = this.pulses[this.pulses.length - 2];
    const repeated = earlier && Math.abs((pulse.time - prior.time) / (prior.time - earlier.time) - 1) < .12;
    const threshold = aligned || (this.period && distance > 1.5) ? .1 : interval || repeated ? .2 : .25;
    for (let i = this.pulses.length - 1; i >= 0 && pulse.time - this.pulses[i].time < 2; i--) {
      if (!register && pulse.strength < threshold * this.pulses[i].strength) return;
    }
    const recentAccents = this.recentPattern(pulse);
    const pattern: StreamPattern | undefined = register ?? recentAccents;
    this.groupSubdivisions(pulse);
    this.pulses.push(pulse);
    const supported = pattern && Math.abs(pattern.period / this.period - 1) < .1;
    if (pattern && pattern.line[pattern.line.length - 1] === pulse &&
        (!this.period || pattern.regroup || Math.abs(pattern.period / this.period - 1) > .23) &&
        (pattern.regroup || this.allows(this.period, pattern.period))) {
      const {period, line} = pattern;
      // Replace only the disputed tail. Rebuild markers from attacks on
      // that phase and start a fresh forecast at the change of tempo.
      const start = line[0].time;
      while (this.beats.length && this.beats[this.beats.length - 1].time >= start) this.beats.pop();
      this.appendLine(line, period);
      this.period = this.constrain(period);
      this.quality = .65;
      this.forecastStart = start;
      if (pattern.forecast !== undefined) {
        this.forecastStart = line[line.length - 2].time;
        this.forecastPeriod = pattern.forecast;
      }
      this.lockedOnce = true;
      this.beforeRest = this.groupUntil = 0;
      this.pulses.splice(0, this.pulses.length, ...line);
      if (pattern.regroup) {
        // A vote for the preceding subdivision must not immediately
        // restore it on the very attack that resolves the new grouping.
        this.votes = this.openingLag = 0;
        this.unfiltered.splice(0, this.unfiltered.indexOf(line[0]));
      }
      const origin = this.attacks.indexOf(line[0]);
      if (origin > 0) this.attacks.splice(0, origin);
      return;
    }
    if (this.pulses.length > 64) this.pulses.shift();
    if (!this.period) {
      if (this.beforeRest && this.followAfterRest()) return;
      // If two bass attacks have closed a group, give the next one
      // time to arrive before locking to the intervening upper notes.
      if (pulse.time < this.groupUntil && pulse.bass < .1) return;
      if (this.fit()) this.beforeRest = 0;
      else if (!this.lockedOnce && this.pulses.length >= 13 && this.pulses[0].broadband &&
          this.pulses.slice(1).every(p => !p.broadband)) {
        // A seek into a chord can leave an isolated noisy edge and a
        // short, disjoint phrase. Try eight recent intervals on their
        // own. A failed fit must leave the full history available.
        const prefix = this.pulses.splice(0, this.pulses.length - 9);
        if (!this.fit()) this.pulses.unshift(...prefix);
      }
      return;
    }

    const measured = steadyPeriod(this.pulses, this.pulses.length - 5);
    const recent = Math.abs(this.constrain(measured) - measured) <= PERIOD_TOLERANCE ? measured : 0;
    if (recent && Math.abs(recent / this.period - 1) > .2 && this.retime(recent)) return;
    if (!supported && measured && (!recent || emphasis(pulse) > emphasis(prior)) && this.reconsiderPulse(measured, !recent)) return;

    const gap = pulse.time - last.time;
    if (gap > 2 * this.period && this.recoverSlowdown(last, gap)) return;
    const first = this.pulses[Math.max(0, this.pulses.length - 9)];
    const density = Math.min(8, this.pulses.length - 1) * this.period / (pulse.time - first.time);
    const dense = !recent && density > 1.6;
    // A sustained chord can produce many very small peaks. Do not take
    // an early ripple as the next beat while the strong attack is due.
    if (density > 4 && gap < this.period &&
        emphasis(pulse) < .5 * median(this.beats.slice(-4).map(b => b.accent))) return;
    // During the first few beats a sparse pitched line or a newly
    // audible backbeat can warrant refitting, at any rate.
    const refit = this.pulses.length <= 16 && (
      (!recent && this.pulses.length < this.beats.length * 1.33 && this.pulses.some(p => p.bass < .4 && !p.broadband)) ||
      (prior && this.pulses[0].time < this.beats[0].time && isBackbeat(prior, pulse)));
    if ((gap > this.reach * this.period || dense || refit) && this.fit(supported)) return;
    const count = Math.round(gap / this.period);
    if (count < 1 || count > 3) return;
    let error = gap / this.period - count;
    if (!dense && count >= 2 && Math.abs(error) > .15 && this.beats.length >= 6) {
      // An anticipated beat just before a missing one can bias the local
      // interval twice. Check the earlier pulse before abandoning the grid.
      const previous = this.beats[this.beats.length - 2];
      const steady = (previous.time - this.beats[this.beats.length - 6].time) / 4;
      error = (pulse.time - previous.time) / steady - count - 1;
      if (Math.abs(error) > .1 || Math.abs(steady / this.period - 1) > .15) return;
      this.period = this.constrain(steady);
    } else if (Math.abs(error) > (dense ? .13 : .22)) return;
    else if (Math.abs(error) > .15 && this.beats.length >= 2) {
      // A displaced attack can be followed by a compensating interval.
      // A lone anticipation without that evidence is a syncopation.
      const span = pulse.time - this.beats[this.beats.length - 2].time;
      if (Math.abs(span / this.period - count - 1) > .15) return;
    }
    // Phase follows the actual onset. Smooth the frequency correction and
    // give missed beats less influence. Fill only between observed attacks.
    this.period = this.constrain(this.period + (dense ? .16 : .4) / count * (gap / count - this.period));
    this.quality += .35 * ((1 - Math.abs(error) / .25) / count - this.quality);
    for (let i = 1; i < count; i++) this.append({time: last.time + gap * i / count, accent: 0});
    this.append(beatAt(pulse));
  }
}
