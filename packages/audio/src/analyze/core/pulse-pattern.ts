import type {Pulse} from './tempo-onsets';

/** An observed beat line. Only gaps bracketed by attacks can be filled. */
export interface PulsePattern {
  period: number;
  line: Pulse[];
}

function level(pulse: Pulse) {
  return pulse.rawStrength ?? pulse.strength;
}

// Check the inner gap too. Four even sixteenths can put both outside
// notes close to thirds without actually forming a triplet.
function tripletPositions(early: number, late: number, middle?: number) {
  return Math.abs(early - 1 / 3) <= .068 && Math.abs(late - 2 / 3) <= .068 &&
    Math.abs(late - early - 1 / 3) <= .076 && (middle === undefined || Math.abs(middle - .5) <= .066);
}

// An independently tracked beat supplies both ends of the interval.
// A second voice may mark its midpoint while the first plays thirds.
export function dividesInThirds(notes: Pulse[], start: number, end: number) {
  const inner = notes.filter(p => !p.broadband && p.time > start && p.time < end);
  if (inner.length !== 2 && inner.length !== 3) return false;
  const offset = (i: number) => (inner[i].time - start) / (end - start);
  return tripletPositions(offset(0), offset(inner.length - 1), inner.length === 3 ? offset(1) : undefined);
}

// In a three-against-two figure the two lines meet on the beat. The
// attacks at 1/3, 1/2 and 2/3 are distinct. After a pickup, follow each
// complete cycle locally to allow expressive changes of attack time.
function crossRhythmSize(notes: Pulse[], start: number, previous: number) {
  for (const size of [4, 3]) {
    if (start + size >= notes.length) continue;
    const begin = notes[start].time, gap = notes[start + size].time - begin;
    if (previous && Math.abs(gap / previous - 1) > .16) continue;
    const early = (notes[start + 1].time - begin) / gap;
    const late = (notes[start + size - 1].time - begin) / gap;
    const middle = size === 4 ? (notes[start + 2].time - begin) / gap : undefined;
    if (!tripletPositions(early, late, middle)) continue;
    return size;
  }
  return 0;
}

export function crossRhythmPattern(notes: Pulse[]): PulsePattern | undefined {
  if (notes.length < 9 || notes.some(p => p.broadband)) return;
  for (let first = 0; first <= 4 && first + 8 < notes.length; first++) {
    let i = first, both = 0, previous = 0;
    const line = [notes[first]];
    while (i + 3 < notes.length) {
      const size = crossRhythmSize(notes, i, previous);
      if (!size) break;
      if (size === 4) both++;
      previous = notes[i + size].time - notes[i].time;
      i += size;
      line.push(notes[i]);
    }
    // An occasional missing midpoint is common in fast passages. Two
    // fully interleaved cycles must still support the shared pulse.
    if (both < 2 || both < .35 * (line.length - 1)) continue;
    const period = spacing(line);
    if (notes[first].time - notes[0].time <= 1.1 * period &&
        notes[notes.length - 1].time - notes[i].time <= 1.15 * previous) return {line, period};
  }
}

// Half-beat intervals should account for most of the opening before
// using them to distinguish paired notes from groups of three. Check
// individual gaps so a few long gaps cannot move the average.
export function pairedOpening(notes: Pulse[], period: number) {
  if (notes.length < 13) return false;
  let pairs = 0;
  for (let i = 1; i <= 12; i++) {
    if (Math.abs(2 * (notes[i].time - notes[i - 1].time) / period - 1) < .16) pairs++;
  }
  return pairs >= 8;
}

// An even run of notes can keep a four-subdivision clock alive after
// the performer switches to three. Two lower attacks must bracket six
// subdivisions. Confirm the proposed beat against four earlier intervals
// before replacing the old phase. Allow one extra peak within the run.
export function tripletChange(notes: Pulse[], previous: number): PulsePattern | undefined {
  if (!previous || notes.length < 12) return;
  const last = notes[notes.length - 1];
  if (last.bass < .12) return;
  for (const width of [7, 8]) {
    const run = notes.slice(-width);
    const period = (last.time - run[0].time) / 2;
    if (run[0].bass < .1 || Math.abs(4 * period / (3 * previous) - 1) >= .1 ||
        run.some(p => p.broadband) || run.slice(1, -1).some(p => p.bass >= .7 * last.bass)) continue;
    // A player can anticipate or delay one inner note. Only allow
    // that when every attack belongs to the group. With an extra
    // peak, keep the tighter tolerance on all five subdivisions.
    const inner: Pulse[] = [];
    let displaced = 0, total = 0;
    for (let i = 1; i < 6; i++) {
      const error = (p: Pulse) => Math.abs(3 * (last.time - p.time) / period - i);
      const note = run.find(p => error(p) < (width === 7 ? .25 : .17));
      if (!note) break;
      const offset = error(note);
      if (offset >= .17) displaced++;
      total += offset;
      inner.push(note);
    }
    if (inner.length < 5 || displaced > 1 || (displaced && total >= .5)) continue;
    const line = [run[0], inner[2], last];
    for (let i = 3; i <= 6; i++) {
      const note = notes.find(p => !p.broadband && Math.abs((last.time - p.time) / period - i) < .12);
      if (!note) break;
      line.unshift(note);
    }
    if (line.length === 7) return {period, line};
  }
}

// A line can change from triplets to pairs without changing its beat.
// Compare two low accents two beats apart with an earlier triplet.
// Three consecutive half-beat gaps must support the same timing. A
// strong attack between those slots contradicts the slower reading.
export function pairedReturn(notes: Pulse[], previous: number): PulsePattern | undefined {
  if (!previous || notes.length < 9) return;
  const last = notes[notes.length - 1];
  if (last.broadband || last.bass < .12) return;
  for (let i = notes.length - 2; i >= 0; i--) {
    const first = notes[i], period = (last.time - first.time) / 2;
    // Accommodate an earlier clock counting each triplet note, or
    // grouping pairs one and a half beats apart.
    if (period > 3.36 * previous) break;
    if (first.broadband || first.bass < .08 || period < .6 * previous ||
        Math.abs(period / previous - 1) < .18) continue;

    const distance = (p: Pulse) => (last.time - p.time) / period;
    const recent = notes.filter(p => distance(p) < 5.1);
    const peak = Math.max(...recent.map(level));
    if (Math.min(level(first), level(last)) < .5 * peak) continue;
    const strong = recent.filter(p => level(p) >= .3 * peak);
    if (strong.some(p => {
      const halves = 2 * distance(p);
      return halves < 4 && Math.abs(halves - Math.round(halves)) > .12;
    })) continue;

    const at = (beats: number) => strong.find(p => !p.broadband && Math.abs(distance(p) - beats) < .055);
    const upper = (beats: number) => (at(beats)?.bass ?? Infinity) < .6 * Math.min(first.bass, last.bass);
    const middle = at(1);
    if (!middle || !upper(1.5) || !(upper(.5) || upper(2.5))) continue;
    // The triplet can end at the first accent or up to two beats earlier.
    for (let j = 3; j <= 5; j++) {
      const start = at(j), end = j === 3 ? first : at(j - 1);
      if (!start || !end || !upper(j - 1 / 3) || !upper(j - 2 / 3)) continue;
      const line = j === 3 ? [start] : [start, end];
      return {period, line: [...line, first, middle, last]};
    }
  }
}

// A slowing line of triplets can end with one attack per beat. Require
// three complete groups and a longer gap. A later attack can confirm
// one missing beat. Its two neighbours set the measured interval. Only
// the forecast carries the most recent proportional change forward.
export function slowingTriplets(notes: Pulse[], previous: number) {
  for (const steps of [1, 2]) {
    const start = notes.length - 10 - steps;
    if (start < 0) continue;
    const third = notes[start + 9].time - notes[start + 6].time;
    const single = notes[start + 10].time - notes[start + 9].time;
    if (single < 1.07 * third || single > 1.2 * third) continue;
    const tail = notes.slice(start);
    if (tail.some(p => p.broadband)) continue;
    const line = [tail[0], tail[3], tail[6], tail[9], tail[10]];
    if (steps === 2) line.push(tail[11]);
    const gaps = line.slice(1).map((p, i) => (p.time - line[i].time) / (i === 4 ? 2 : 1));
    const period = gaps[gaps.length - 1];
    // A much longer running beat means these could all be subdivisions.
    const prior = steps === 2 ? single : gaps[0];
    if (previous && Math.abs(prior / previous - 1) > .2) continue;
    if (third < 1.04 * (gaps[0] + gaps[1]) / 2 || (steps === 2 && period < 1.04 * single) ||
        gaps.some((v, i) => i && (v < .94 * gaps[i - 1] || v > 1.2 * gaps[i - 1]))) continue;
    if (tail.slice(1, 10).some((p, i) => Math.abs(3 * (p.time - tail[i].time) / gaps[Math.floor(i / 3)] - 1) > .16)) continue;
    const stretch = period / gaps[gaps.length - 2];
    return {period, line, forecast: period * stretch};
  }
}

// A lower attack may recur under both pairs and triplets, with several
// much quieter peaks in between. Require four complete intervals, clear
// register separation and comparable accents on the entire lower line.
// A broadband backbeat or a louder answering note gets its own vote.
export function denseBassPattern(notes: Pulse[], shortest: number, longest: number): PulsePattern | undefined {
  if (notes.length < 21 || notes.some(p => p.broadband)) return;
  const line = notes.filter(p => p.bass >= .2);
  if (line.length < 5 || notes.length - 1 < 5 * (line.length - 1)) return;
  const period = spacing(line);
  if (period < shortest || period > longest || !regular(line, period)) return;
  if (line[0].time - notes[0].time > 1.15 * period ||
      notes[notes.length - 1].time - line[line.length - 1].time > 1.15 * period) return;
  const floor = Math.min(...line.map(p => p.bass));
  const {low, high} = levels(line);
  if (low < .4 * high || notes.some(p => p.bass < .2 && (p.bass > .25 * floor || level(p) >= high))) return;
  return {period, line};
}

// When the upper part changes subdivision, count intervals in the
// lower voice alone. Look for distinct registers even if both parts
// are high: one needs a repeatable low-band rise while the other
// contributes almost none. A snare can be a beat, so leave noisy
// contrasts to the full two-register search.
export function bassPulsePattern(notes: Pulse[], previous: number): PulsePattern | undefined {
  if (notes.length < 7) return;
  // A clipped release can still be noisy in the last analysis window.
  if (notes.some((p, i) => p.broadband &&
      (i < notes.length - 1 || p.strength > .2 * notes[i - 1].strength))) return;
  const band = notes.map(p => p.bass).sort((a, b) => a - b);
  const peak = band[Math.floor(.85 * band.length)];
  const treble = band[band.length - 1] < .16 && peak > .008 && band[Math.floor(.5 * band.length)] < .03 * peak;
  const threshold = treble ? Math.max(.003, .1 * peak) : .2;
  const line: Pulse[] = [];
  let strong = 0, mixed = 0;
  for (const p of notes) {
    if (p.bass >= threshold) {
      line.push(p);
      if (p.bass >= (treble ? .25 * peak : .4)) strong++;
    } else if (p.bass > (treble ? .5 * threshold : .09)) mixed++;
  }
  const upper = notes.length - line.length;
  if (line.length < 4 || strong < .6 * line.length || mixed > .2 * upper || upper < .6 * line.length) return;
  const gaps = line.slice(1).map((p, i) => p.time - line[i].time).sort((a, b) => a - b);
  // Estimate a typical single interval, then fit the whole line including
  // missing notes. Never let the weaker treble cue displace a settled clock.
  const typical = gaps[Math.floor(.4 * gaps.length)];
  const singles = gaps.filter(gap => gap < 1.5 * typical).length;
  if (singles < 3 || singles < .6 * gaps.length) return;
  const steps = gaps.map(gap => Math.round(gap / typical));
  const count = steps.reduce((a, b) => a + b, 0);
  if (upper < .6 * count || steps.some(n => n < 1 || n > 4)) return;
  const begin = line[0].time, end = line[line.length - 1].time;
  const period = (end - begin) / count;
  if (treble && previous && Math.abs(period / previous - 1) >= .15) return;
  if (gaps.some((g, i) => Math.abs(g / period - steps[i]) > .145)) return;
  if (count > gaps.length && notes.some((p, i) => i && p.time - notes[i - 1].time > period * 1.35)) return;

  // Only a measured attack can add a leading beat. At the end of a
  // sustained part, allow a short continuation of the upper voice.
  const first = notes.find(p => Math.abs((begin - p.time) / period - 1) < .15);
  const last = notes.find(p => Math.abs((p.time - end) / period - 1) < .1);
  if (first) line.unshift(first);
  if (last) line.push(last);
  if (line[0].time - notes[0].time > period * 1.35 ||
      notes[notes.length - 1].time - line[line.length - 1].time > period * (line.length >= 7 ? 2.8 : 1.25)) return;
  return {period, line};
}

function mean(line: Pulse[]) {
  return line.reduce((sum, p) => sum + level(p), 0) / line.length;
}

function levels(line: Pulse[]) {
  let low = Infinity, high = 0;
  for (const p of line) {
    low = Math.min(low, level(p));
    high = Math.max(high, level(p));
  }
  return {low, high};
}

function spacing(line: Pulse[]) {
  return (line[line.length - 1].time - line[0].time) / (line.length - 1);
}

// Check phase over the entire run. A similar average spacing by itself
// could equally well describe a sequence of short and long intervals.
function regular(line: Pulse[], period: number) {
  return line.every((p, i) => Math.abs((p.time - line[0].time) / period - i) < .11);
}

function halves(line: Pulse[]) {
  const even = line.filter((_, i) => !(i % 2));
  const odd = line.filter((_, i) => i % 2);
  return mean(even) > mean(odd) ? [even, odd] : [odd, even];
}

function balance(line: Pulse[]) {
  const [strong, weak] = halves(line);
  return mean(weak) / mean(strong);
}

function pairedLine(notes: Pulse[], uniform: boolean, backbeat: boolean): PulsePattern | undefined {
  if (notes.length < 8) return;
  const [strong, weak] = halves(notes);
  const {low, high} = levels(strong);
  const quiet = mean(weak);
  // A downbeat and a secondary accent alternating over a quieter pair
  // articulate four beats. Grouping every other note would lose two.
  const [primary, secondary] = halves(strong);
  if (uniform && mean(secondary) < .84 * mean(primary) && balance(weak) > .75 && quiet * 1.3 < mean(secondary)) {
    return {period: spacing(notes), line: notes};
  }
  if (backbeat) return;
  const period = spacing(strong);
  if (!regular(strong, period) || !regular(weak, period)) return;
  // Two unequal intervals support swing. At an even midpoint require
  // clearer level separation before treating one phase as subdivisions.
  if (quiet >= (uniform ? .62 : .78) * mean(strong) || low <= (uniform ? .65 : .4) * high ||
      levels(weak).high >= (uniform ? .91 : 1.1) * low) return;
  return {period, line: strong};
}

// A missing subdivision breaks the even/odd sequence. Split by the
// middle of the level distribution and require both a continuous lead
// and a recurring offset for the other attacks.
function interruptedPairs(notes: Pulse[]): PulsePattern | undefined {
  const sorted = notes.map(level).sort((a, b) => a - b);
  const lower = sorted[Math.floor(notes.length / 4)];
  const upper = sorted[Math.floor(3 * notes.length / 4)];
  const cut = lower ** .6 * upper ** .4;
  const lead = notes.filter(p => level(p) > cut);
  const others = notes.filter(p => level(p) <= cut);
  if (lead.length < 4 || others.length < .6 * lead.length || others.length > lead.length + 1 ||
      mean(others) >= .75 * mean(lead)) return;
  const period = spacing(lead);
  if (!regular(lead, period)) return;
  let first = 1, last = 0;
  for (const note of others) {
    const position = (note.time - lead[0].time) / period;
    const phase = position - Math.floor(position);
    if (phase <= .22 || phase >= .78) return;
    first = Math.min(first, phase);
    last = Math.max(last, phase);
  }
  if (last - first < .16) return {period, line: lead};
}

// The delay between accents is not necessarily the beat. Use the common
// local spacing to count slots between recurring accents.
// Only interpret the four-slot case. A waltz or a triplet figure has to
// earn its own pulse through the general lag and path search.
function fourBeatLine(notes: Pulse[], peak: number): PulsePattern | undefined {
  const strong = notes.filter(p => level(p) > .68 * peak);
  if (strong.length < 2 || !regular(strong, spacing(strong))) return;
  const gaps = notes.slice(1).map((p, i) => p.time - notes[i].time).sort((a, b) => a - b);
  const centre = gaps[gaps.length >> 1];
  const repeated = gaps.filter(gap => Math.abs(gap / centre - 1) < .14);
  if (repeated.length < .38 * gaps.length) return;
  const interval = repeated.reduce((sum, gap) => sum + gap, 0) / repeated.length;
  if (Math.round(spacing(strong) / interval) !== 4) return;
  const period = spacing(strong) / 4;
  const line: Pulse[] = [], weak: Pulse[] = [];
  let first = 0, previous = 0, offset: number | undefined;
  for (const p of notes) {
    const position = (p.time - strong[0].time) / period;
    const slot = Math.round(position);
    if (Math.abs(position - slot) >= .11) {
      // A recurring anticipation can share the bar. Scattered or loud
      // extras are evidence against this grid, as in a free arpeggio.
      offset ??= position;
      const bars = (position - offset) / 4;
      if (level(p) > .5 * peak || Math.abs(bars - Math.round(bars)) > .035) return;
      continue;
    }
    if (!line.length) first = slot;
    else if (slot <= previous || slot - previous > 2) return;
    previous = slot;
    line.push(p);
    if (slot % 2) weak.push(p);
  }
  // Demand actual attacks on both phases. A half-time line with one
  // stray offbeat is insufficient evidence for doubling the tempo.
  // With only one bar between accents, require a pickup, three
  // supporting offbeats and no unmatched attacks.
  if (strong.length === 2 && (line.length !== notes.length || first !== -1 || weak.length < 3)) return;
  // A whole extra bar before the first or after the last accent is
  // evidence against that metre. A partial bar can be a pickup or tail.
  if (first < -3 || previous > 4 * (strong.length - 1) + 3) return;
  if (line.length < 5 || 3 * line.length < 2 * notes.length || previous - first + 1 > 1.4 * line.length ||
      weak.length < .25 * line.length || mean(weak) < .2 * peak) return;
  return {period, line};
}

/** A directly articulated pulse can contradict both a harmonic lag and an old clock. */
export function accentPattern(notes: Pulse[], backbeat: boolean): PulsePattern | undefined {
  if (notes.length < 5) return;
  const period = spacing(notes);
  const uniform = regular(notes, period);
  const pairs = pairedLine(notes, uniform, backbeat);
  if (pairs) return pairs;
  if (!uniform && !backbeat) {
    const interrupted = interruptedPairs(notes);
    if (interrupted) return interrupted;
  }
  const {low, high} = levels(notes);
  if (notes.length >= 7 && uniform && low > .68 * high) return {period, line: notes};
  return fourBeatLine(notes, high);
}

// Only the short live onset history enters this search. A low note can
// produce several nearby peaks. If those clusters recur, keep the largest
// peak in each for the spacing test, leaving the original attacks intact.
function distinctAttacks(notes: Pulse[], gaps: number[]) {
  const spacing = gaps[Math.floor(.65 * gaps.length)];
  if (gaps[2] >= .5 * spacing) return notes;
  const distinct: Pulse[] = [];
  for (const note of notes) {
    const previous = distinct[distinct.length - 1];
    if (!previous || note.time - previous.time > .6 * spacing) distinct.push(note);
    else if (note.strength > previous.strength) distinct[distinct.length - 1] = note;
  }
  return distinct;
}

// A missing inner note leaves gaps of one and two subdivisions. Test
// whether their sum actually recurs. A histogram with two peaks alone
// could come from a tempo change or an isolated group of missed beats.
function unequalPairs(notes: Pulse[], gaps: number[]) {
  if (gaps.length < 12) return;
  // Estimate the unit from both groups. A missed attack can shift the
  // lower quartile toward the upper one in a short window.
  const short = (gaps[gaps.length >> 2] + gaps[Math.floor(.75 * gaps.length)] / 2) / 2;
  let one = 0, two = 0, total = 0;
  for (const gap of gaps) {
    if (Math.abs(gap / short - 1) < .17) { one++; total += gap; }
    else if (Math.abs(gap / short / 2 - 1) < .17) { two++; total += gap / 2; }
  }
  if (one < .2 * gaps.length || two < .4 * gaps.length || one + two < .75 * gaps.length) return;
  const period = 3 * total / (one + two);
  let sum = 0, matches = 0;
  for (let i = 1; i < notes.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      const lag = notes[i].time - notes[j].time;
      if (lag > 1.055 * period) break;
      if (Math.abs(lag / period - 1) < .055) { sum += lag; matches++; break; }
    }
  }
  if (matches >= .55 * (notes.length - 2)) return sum / matches;
}

/** A possible ternary pulse still has to win the lag search and support a path. */
export function ternaryPeriod(pulses: Pulse[], sortedGaps: number[]) {
  if (pulses.length < 6) return;
  const notes = distinctAttacks(pulses, sortedGaps);
  if (notes.length < 6) return;
  const gaps = notes === pulses ? sortedGaps :
    notes.slice(1).map((p, i) => p.time - notes[i].time).sort((a, b) => a - b);
  const paired = unequalPairs(notes, gaps);
  if (paired) return paired;
  const typical = gaps[gaps.length >> 1];
  const regular = 3 * gaps.filter(g => Math.abs(g / typical - 1) < .16).length >= 2 * gaps.length;
  if (2 * notes.filter(p => p.bass < .55).length <= notes.length) return;

  // The duration of a group should be steadier than its individual
  // notes. Count each starting attack only once, allowing a missing note.
  const groups: number[] = [];
  for (let i = 0; i < notes.length - 1; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      const lag = notes[j].time - notes[i].time;
      if (lag > 3 * typical * 1.15) break;
      if (Math.abs(lag / (3 * typical) - 1) < .15) { groups.push(lag); break; }
    }
  }
  if (groups.length < 3) return;
  const period = groups.sort((a, b) => a - b)[groups.length >> 1];
  const matches = groups.filter(t => Math.abs(t / period - 1) < .03).length;
  if (regular && matches >= 3 && 3 * matches >= 2 * (notes.length - 3)) return period;

  // If some notes are missing, check all three phases against the same
  // clock. A few isolated onsets or one much weaker phase do not suffice.
  if (groups.length >= notes.length - 3 || matches < 5 || 2 * matches < groups.length) return;
  const counts = [0, 0, 0], totals = [0, 0, 0];
  let aligned = 0;
  for (const p of notes) {
    const position = 3 * (p.time - notes[0].time) / period;
    const slot = Math.round(position);
    if (Math.abs(position - slot) > .23) continue;
    counts[slot % 3]++;
    totals[slot % 3] += p.strength;
    aligned++;
  }
  if (aligned < .82 * notes.length || Math.min(...counts) < .2 * notes.length) return;
  const means = totals.map((sum, i) => sum / counts[i]);
  if (Math.min(...means) >= .75 * Math.max(...means)) return period;
}
