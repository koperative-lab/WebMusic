import type {Pulse} from './tempo-onsets';

/** An observed beat line. Only gaps bracketed by attacks can be filled. */
export interface PulsePattern {
  period: number;
  line: Pulse[];
}

function level(pulse: Pulse) {
  return pulse.rawStrength ?? pulse.strength;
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
