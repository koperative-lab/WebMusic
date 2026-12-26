import {createFFT, hannWindow} from '@webmusic/kernel/processor-worklet';
import {BeatGrid, MAX_GENERATED_BEATS} from '../../core/time/BeatGrid';
import {barPhase, emphasis, observedPattern, PERIOD_TOLERANCE, type TrackedBeat} from './beat-tracking';
import {tempoOnsets, type Pulse} from './tempo-onsets';
import type {TempoResult} from './types';

// A whole recording is read by trying every tempo on it. Each one is followed
// from attack to attack through the recording, so its beats bend with the
// playing, and is then judged in its own beats by what these explain: whether
// they are played, whether the music comes back after whole beats and bars,
// and where the attacks between them lie. A lone line of even notes offers
// nothing to compare and keeps the pulse that is played.

// The tempos tried, in beats per minute. A path measures its own exact tempo,
// so neighbours may be three per cent apart.
const SLOWEST = 18, FASTEST = 420, STEP = 1.03;
// People tap to music most readily near this pace. Nothing is excluded by it:
// it decides between the levels of one metre that are supported alike.
const ORDINARY = 115;
const MAX_STEPS = 4;

/** A beat on an attack, `steps` beats after the one before it: 0 at the start and after a rest. */
interface PathBeat {
  index: number;
  steps: number;
  interval: number;
}

/** One tempo followed through a passage. */
interface BeatPath {
  pulses: readonly Pulse[];
  beats: PathBeat[];
  /** Seconds and beats between the beats, without rests. */
  duration: number;
  intervals: number;
  period: number;
  confidence: number;
  evidence: Evidence;
}

/** What the beats of a path explain of the attacks between the first and the last. */
interface Evidence {
  /** Mean strength of a beat. One without an attack has none. */
  strength: number;
  /** Shares of the weight that lie between the beats at halves, thirds, quarters and sixths, and anywhere else. */
  halves: number;
  thirds: number;
  quarters: number;
  sixths: number;
  elsewhere: number;
  /** How well the music comes back after one beat and after bars of two and four or of three. */
  bars: number;
  /** The best return after two beats or more. */
  repeat: number;
  /** How well the notes that stand out by their strength or sound come back after one beat and after such bars. */
  accents: number;
  /** How well the notes come back a quarter of a beat later, beside a whole beat later. */
  divided: number;
  /** Difference in kind of sound between one beat and the next. */
  alternation: number;
  /** The largest share of the attacks on the beats that every third beat has alone: a third, or 1 where the two others are never played. */
  alone: number;
  /** How evenly the beats follow each other: 1 for a machine, 0 for a path that jumps from sound to sound. */
  steady: number;
  /** Share of all weight between the first and the last beat, and on the beats. */
  covered: number;
  onBeats: number;
  /** Low sounds to a beat, on it and midway to the next. */
  low: number;
  lowBetween: number;
}

/** The attacks of a passage with their weights, and the beat intervals a caller allows. */
interface Passage {
  pulses: readonly Pulse[];
  weights: Float64Array;
  /** Seconds by which two attacks may miss each other and still meet. */
  slack: number;
  shortest: number;
  longest: number;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const sum = (values: Iterable<number>) => {
  let total = 0;
  for (const x of values) total += x;
  return total;
};
const mean = (values: readonly number[]) => values.length ? sum(values) / values.length : 0;

// Follow one tempo through the attacks. A beat stays near the tempo and closer
// to the interval before it, which lets the playing push and pull but not
// change level. Up to three beats in a row may lack an attack. After a longer
// silence the beat may start again at any point.
function follow(pulses: readonly Pulse[], weights: ArrayLike<number>, period: number): PathBeat[] {
  const count = pulses.length;
  const scores = new Float64Array(count), intervals = new Float64Array(count);
  const previous = new Int32Array(count), spans = new Uint8Array(count);
  // The best place to stop so far, where a silence may be crossed.
  const best = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const {time} = pulses[i], reward = .3 + .7 * weights[i];
    // Music rarely starts off the beat. A strong first attack is worth two
    // more beats, enough to choose between two phases that are played alike.
    let score = reward + (i ? 0 : 2 * weights[i]), from = -1, steps = 0, interval = period;
    for (let j = i - 1; j >= 0; j--) {
      const gap = time - pulses[j].time;
      if (gap > 1.2 * MAX_STEPS * period) break;
      if (scores[j] + reward <= score) continue;
      const span = Math.round(gap / intervals[j]);
      if (span < 1 || span > MAX_STEPS) continue;
      const next = gap / span, drift = next / period - 1, turn = next / intervals[j] - 1;
      if (Math.abs(drift) > .26 || Math.abs(turn) > .23) continue;
      const total = scores[j] + reward - 8 * drift * drift - 12 * turn * turn - .35 * (span - 1);
      if (total > score) {
        score = total;
        from = j;
        steps = span;
        interval = (intervals[j] + next) / 2;
      }
    }
    if (i && time - pulses[i - 1].time > 1.1 * MAX_STEPS * period && scores[best[i - 1]] + reward - 1.2 > score) {
      from = best[i - 1];
      score = scores[from] + reward - 1.2;
      steps = 0;
      interval = intervals[from];
    }
    scores[i] = score;
    intervals[i] = interval;
    previous[i] = from;
    spans[i] = steps;
    best[i] = i && scores[best[i - 1]] >= score ? best[i - 1] : i;
  }
  const beats: PathBeat[] = [];
  for (let i = count ? best[count - 1] : -1; i >= 0; i = previous[i]) {
    beats.push({index: i, steps: spans[i], interval: intervals[i]});
  }
  return beats.reverse();
}

/** What meets again `lag` later, give or take `spread`, as if the passage had no end. */
function meeting(places: readonly number[], levels: ArrayLike<number>, lag: number, spread: number) {
  const count = places.length, length = places[count - 1] - places[0];
  let met = 0, first = 0;
  for (let i = 0; i < count; i++) {
    const place = places[i] + lag;
    while (first < count && places[first] < place - 3 * spread) first++;
    for (let j = first; j < count && places[j] < place + 3 * spread; j++) {
      met += levels[i] * levels[j] * Math.exp(-.5 * ((places[j] - place) / spread) ** 2);
    }
  }
  return met * length / (length - lag);
}

// How well a passage comes back after each number of beats: 1 for an exact
// repeat and 0 for chance. Because it is measured in the beats of a path, a
// tempo that wanders blurs nothing.
function returns(positions: readonly number[], levels: readonly number[], spread: number, lags: readonly number[]) {
  const length = positions[positions.length - 1], whole = sum(levels.map(x => x * x));
  // Attacks spread evenly over the passage would meet this often anyway. In
  // a dense one chance alone nearly equals a repeat, which then says little.
  const chance = sum(levels) ** 2 * spread * Math.sqrt(2 * Math.PI) / length;
  const exact = Math.max(.3 * whole, whole - chance);
  // What a passage has not had time to repeat says nothing.
  return lags.map(lag => lag > .55 * length ? undefined :
    Math.min(1, (meeting(positions, levels, lag, spread) - chance) / exact));
}

// Where an attack lies between a sound of noise alone and one of bass alone,
// such as between a snare and a kick.
const colour = (pulse: Pulse) => (pulse.broadband ? 1 : 0) - pulse.bass;
const isLow = (pulse: Pulse) => pulse.bass > .3;

// How well the accents of a passage come back after one beat and after two
// and four or three and six: 1 if each does and -1 if the opposite does. In
// a stream of even notes every lag brings back a note, and only this tells
// the beats from the notes between them.
function accents(positions: readonly number[], pulses: readonly Pulse[], spread: number) {
  const length = positions[positions.length - 1], count = pulses.length;
  const marks = [pulses.map(p => Math.min(3, p.strength)), pulses.map(colour)].map(values => {
    const middle = mean(values), offsets = values.map(x => x - middle);
    return {offsets, whole: sum(offsets.map(x => x * x)) + .02 * count};
  });
  const back = (lag: number) => lag > .55 * length ? 0 :
    mean(marks.map(({offsets, whole}) => meeting(positions, offsets, lag, spread) / whole));
  return (back(1) + Math.max(back(2) + back(4), back(3) + back(6))) / 3;
}

const PAIRS = [1, 2, 4, 8, 16], THREES = [1, 3, 6, 12, 24];
const LAGS = [...new Set([...PAIRS, ...THREES])];

/** Measure a path in its own beats. */
function measure({pulses, weights, slack}: Passage, beats: PathBeat[]): BeatPath | undefined {
  if (beats.length < 3) return;
  // Number the beats, and count those of a rest without expecting them. A
  // beat keeps time, while sounds without one can always be threaded on some
  // path, but one that jumps about.
  const numbers = [0];
  let duration = 0, intervals = 0, slots = 1, jumps = 0, turns = 0, before = 0;
  for (let k = 1; k < beats.length; k++) {
    const {index, steps} = beats[k], gap = pulses[index].time - pulses[beats[k - 1].index].time;
    const beat = steps && gap / steps;
    if (steps) duration += gap;
    if (beat && before) {
      jumps += Math.abs(Math.log(beat / before));
      turns++;
    }
    before = beat;
    intervals += steps;
    slots += steps || 1;
    numbers.push(numbers[k - 1] + (steps || Math.max(1, Math.round(gap / beats[k - 1].interval))));
  }
  // A beat that the next one never follows is not heard. Long chords would
  // otherwise have beats between them that nobody plays.
  if (!beats.some(b => b.steps === 1)) return;

  const period = duration / intervals;
  const positions: number[] = [], heard: Pulse[] = [], sides: number[][] = [[], []];
  // The kinds of sound one and two thirds after an even and an odd beat, and the beats in each place of three.
  const inner: number[][][] = [[[], []], [[], []]], places = [0, 0, 0];
  let halves = 0, thirds = 0, quarters = 0, sixths = 0, elsewhere = 0, onBeats = 0, strength = 0, low = 0, lowBetween = 0;
  beats.forEach(({index}, k) => {
    const pulse = pulses[index], next = beats[k + 1];
    positions.push(numbers[k]);
    heard.push(pulse);
    strength += Math.min(3, pulse.strength);
    onBeats += weights[index];
    if (isLow(pulse)) low++;
    sides[numbers[k] % 2].push(colour(pulse));
    places[numbers[k] % 3]++;
    if (!next?.steps) return;
    const beat = (pulses[next.index].time - pulse.time) / next.steps, near = Math.min(.08, .03 / beat + .02);
    for (let i = index + 1; i < next.index; i++) {
      const along = (pulses[i].time - pulse.time) / beat, part = along - Math.floor(along), off = Math.min(part, 1 - part);
      positions.push(numbers[k] + along);
      heard.push(pulses[i]);
      if (.5 - off < near && isLow(pulses[i])) lowBetween++;
      if (off < near || .5 - off < near) halves += weights[i];
      else if (Math.abs(off - 1 / 3) < near) {
        thirds += weights[i];
        inner[part < .5 ? 0 : 1][(numbers[k] + Math.floor(along)) % 2].push(colour(pulses[i]));
      }
      else if (Math.abs(off - .25) < near) quarters += weights[i];
      else if (Math.abs(off - 1 / 6) < near) sixths += weights[i];
      else elsewhere += weights[i];
    }
  });
  const inside = onBeats + halves + thirds + quarters + sixths + elsewhere, all = sum(weights) || 1;

  const back = returns(positions, heard.map(p => Math.min(1.5, p.strength)), slack / period, LAGS);
  const over = (lags: readonly number[]) => mean(lags.map(lag => back[LAGS.indexOf(lag)]).filter(x => x !== undefined));
  // A third of a bar of four also comes back after every bar, so that three beats also need one beat or two.
  const bars = Math.max(over(PAIRS), Math.min(over(THREES), .5 + Math.max(back[0] ?? 0, back[1] ?? 0)));
  // The next note within a second is no repeat.
  const repeat = Math.max(0, ...LAGS.map((lag, i) => lag >= 2 && lag * period >= 1 ? back[i] ?? 0 : 0));
  const times = pulses.map(p => p.time);
  const later = (lag: number) => meeting(times, weights, lag, Math.max(.012, Math.min(.035, .05 * lag)));
  const steady = turns ? clamp(1 - jumps / turns / .13) : 0;
  // Where the sounds at the thirds take turns as well, the turns belong to a faster beat.
  const differ = ([even, odd]: number[][]) => Math.abs(mean(even) - mean(odd));
  const faster = inner.map(sounds => sounds.every((s, i) => 2 * s.length > sides[i].length) ? differ(sounds) : 0);
  const evidence: Evidence = {
    strength: strength / slots,
    halves: halves / inside, thirds: thirds / inside, quarters: quarters / inside, sixths: sixths / inside, elsewhere: elsewhere / inside,
    bars, repeat, accents: accents(positions, heard, slack / period),
    divided: later(period / 4) / (later(period) + .3 * sum(weights.map(x => x * x))),
    alternation: Math.max(0, differ(sides) - Math.max(...faster)), alone: Math.max(...places) / beats.length,
    steady, covered: inside / all, onBeats: onBeats / all, low: low / beats.length, lowBetween: lowBetween / beats.length,
  };
  // Something must come back, the beats must keep time and carry the weight,
  // and there must be enough of them. Zero is kept for no beats at all.
  const confidence = Math.sqrt(clamp(Math.max(.02, repeat)) * Math.max(.02, steady) * clamp((beats.length - 2) / 6) * evidence.onBeats);
  return {pulses, beats, duration, intervals, period, confidence, evidence};
}

// How well a path explains the music, the higher the better.
function score({evidence: e, period}: BeatPath, performed: number) {
  const slow = Math.max(0, Math.log2(period));
  // Drums and accompaniment repeat themselves. Their beat is where the
  // pattern comes back after a beat and after bars of beats.
  const pattern = 1.2 * e.bars +
    // The hits on the beat are the strong ones, their accents come back with
    // it, and kick and snare take turns on it.
    .2 * e.strength + .5 * e.accents + .3 * e.alternation -
    // Thirds are rarer than halves, and no metre divides its beat in three
    // and in four at once. This tells the beat of a shuffle, of twelve eight
    // and of three notes against two from two or four thirds of it.
    .5 * e.thirds - Math.min(e.thirds, e.quarters) - e.sixths - e.elsewhere -
    // Three beats of which only one is ever played are one beat.
    .6 * clamp((e.alone - .75) / .2) -
    // A path that jumps from sound to sound explains nothing.
    .5 * Math.max(0, .5 - e.steady);
  // A performance of pitched notes never repeats exactly, and its speed is
  // the player's own. The beat is where notes are struck harder, evenly, and
  // is divided in two or three before it is divided further.
  const articulation = e.strength + 1.8 * e.accents + e.steady -
    .1 * e.halves - 4 * (e.quarters + e.sixths) - .8 * e.divided -
    // One of more than a second is felt as two.
    .8 * slow * slow;
  // A path must not leave out the part it cannot explain.
  return (1 - performed) * pattern + performed * articulation - .8 * (1 - e.covered);
}

// Squared, so that several quiet notes do not outweigh a strong one.
const weigh = (pulses: readonly Pulse[]) => Float64Array.from(pulses, p => Math.min(1, emphasis(p)) ** 2);

/** Follow one tempo along `line`, the attacks that carry the beat. */
const alongLine = ({pulses}: Passage, period: number, line: readonly Pulse[]) =>
  follow(line, weigh(line), period).map(beat => ({...beat, index: pulses.indexOf(line[beat.index])}));

/** Follow one tempo along `line` or all attacks, and judge it by all of them. */
const pathAt = (passage: Passage, period: number, line = passage.pulses) =>
  measure(passage, line === passage.pulses ? follow(line, passage.weights, period) : alongLine(passage, period, line));

// Clipping a tempo that lies outside the limits would give beats that run at
// another speed than the attacks.
const allows = ({shortest, longest}: Passage, period: number) =>
  period >= shortest - PERIOD_TOLERANCE && period <= longest + PERIOD_TOLERANCE;

/** The share of the attacks that are noise, as those of drums. */
const noiseOf = (pulses: readonly Pulse[]) => pulses.filter(p => p.broadband).length / pulses.length;

/** What repeats without exception, and whether two registers or crossing figures show it in every few notes. */
interface Observed {
  path: BeatPath;
  layered: boolean;
}

// Two registers, crossing figures or accents that repeat without exception
// show the beat by themselves, at any tempo.
function observedPath(passage: Passage): Observed | undefined {
  const {pulses} = passage;
  if (noiseOf(pulses) >= .1) return;
  const pattern = observedPattern([...pulses], passage.shortest, passage.longest);
  if (!pattern) return;
  const beats = pattern.anchor ? alongLine(passage, pattern.period, pattern.line) : follow(pulses, passage.weights, pattern.period);
  const path = measure(passage, pattern.anchor ? prolong(pulses, beats, pattern.period) : beats);
  // A pattern that does not come back from one beat to the next says nothing
  // about the beat, not even that it is a part of the pattern.
  if (!path || path.evidence.repeat < .2) return;
  // One hand that goes up and down over six notes is no second register.
  return allows(passage, path.period) ? {path, layered: !!pattern.anchor && pulses.length < 4.5 * pattern.line.length} : undefined;
}

/** Go on from the two ends of a line, whose last notes may be quiet or missing, as long as attacks meet one of the next beats. */
function prolong(pulses: readonly Pulse[], beats: PathBeat[], period: number) {
  const next = (from: number, way: 1 | -1) => {
    for (let i = from + way; i >= 0 && i < pulses.length; i += way) {
      const away = Math.abs(pulses[i].time - pulses[from].time) / period, steps = Math.round(away);
      if (steps > MAX_STEPS) break;
      if (steps && Math.abs(away - steps) < .12) return {index: i, steps};
    }
    return undefined;
  };
  const path = [...beats];
  while (path.length) {
    const more = next(path[path.length - 1].index, 1);
    if (!more) break;
    path.push({...more, interval: period});
  }
  while (path.length) {
    const more = next(path[0].index, -1);
    if (!more) break;
    path[0] = {...path[0], steps: more.steps};
    path.unshift({index: more.index, steps: 0, interval: period});
  }
  return path;
}

function bestPath(passage: Passage, observed?: BeatPath) {
  const {pulses} = passage, noisy = noiseOf(pulses);
  // An exact pattern slower than 50 beats per minute is more likely a bar,
  // such as that of a waltz with a bass note on every third beat. The beat is
  // then an even part of it, unless the limits allow none.
  if (observed && (observed.period < 1.2 || observed.period / 2 < passage.shortest)) return observed;
  // Tempos outside the limits are followed too, since what kind of music this
  // is does not depend on them. The steps meet the lower limit.
  const paths: BeatPath[] = [], lowest = Math.max(SLOWEST, 60 / passage.longest);
  for (let bpm = lowest / STEP ** Math.floor(Math.log(lowest / SLOWEST) / Math.log(STEP)); bpm <= FASTEST; bpm *= STEP) {
    const path = pathAt(passage, 60 / bpm);
    if (path) paths.push(path);
  }
  // How exactly the music comes back tells a performance from a pattern. Drums
  // are a pattern even when they are played freely and never repeat exactly.
  const repeats = Math.max(0, ...paths.map(({evidence: e}) => e.covered > .5 ? e.repeat * e.steady : 0));
  const performed = clamp((.7 - repeats) / .1) * clamp((.5 - noisy) / .1);
  // Eighths repeat as well as quarters, and so does every second quarter. Of
  // levels supported alike the more ordinary one is reported. How notes are
  // played tells more of their level, and there the pace only parts equals.
  const evidence = (path: BeatPath) => score(path, performed);
  const usual = (path: BeatPath) => {
    const away = Math.log2(60 / path.period / ORDINARY) ** 2;
    return evidence(path) - (1 - performed) * .4 * away - performed * .035 * Math.min(1, away);
  };
  const best = (value: (path: BeatPath) => number, ...periods: number[]) => {
    let found: BeatPath | undefined;
    for (const path of paths) {
      if (!allows(passage, path.period) || periods.length && !periods.some(p => Math.abs(path.period / p - 1) < .04)) continue;
      if (!found || value(path) > value(found)) found = path;
    }
    return found;
  };
  // The pace tells the level of a metre but not the metre. Three notes to a
  // slow beat are not counted in pairs because the pairs come at a more
  // ordinary pace, but only if they explain the music better.
  const first = (observed && best(usual, ...[1, 2, 3, 4].map(parts => observed.period / parts))) ?? best(usual);
  const threes = first && best(evidence, 1.5 * first.period);
  const path = threes && evidence(threes) > evidence(first!) ? best(usual, threes.period, threes.period / 3) : first;
  return path && noisy < .1 ? onLowNotes(passage, path) : path;
}

// Without drums the low notes are on the beat, however loud the chords are
// that follow them, as in a march on the piano.
function onLowNotes(passage: Passage, path: BeatPath) {
  if (path.evidence.low > .05 || path.evidence.lowBetween < .25) return path;
  const chords = new Set(path.beats.map(beat => beat.index));
  const other = pathAt(passage, path.period, passage.pulses.filter((_, i) => !chords.has(i)));
  // The chords tell that there is a beat as surely as before.
  return other && Math.abs(other.period / path.period - 1) < .04 && allows(passage, other.period) ?
    {...other, confidence: path.confidence} : path;
}

const quantile = (values: readonly number[], share: number) => [...values].sort((a, b) => a - b)[Math.floor(share * values.length)];

// What tells an accent from the uneven touch of a player.
const ACCENT = 1.15;

/** The place in every `size` whose values are the highest, and how many times higher than those between, a quarter of each aside. */
function accentsEvery(size: number, values: readonly number[], places: readonly number[] = values.map((_, i) => i)) {
  let on = 0, ratio = 0;
  for (let place = 0; place < size && values.length >= 3 * size; place++) {
    const here = values.filter((_, i) => places[i] % size === place), between = values.filter((_, i) => places[i] % size !== place);
    const higher = quantile(here, .25) / quantile(between, .75);
    if (higher > ratio) {
      on = place;
      ratio = higher;
    }
  }
  return {on, ratio};
}

/** The runs of five notes and more that follow each other evenly. */
function runsOf(line: readonly Pulse[]) {
  const runs: Pulse[][] = [];
  let start = 0, spacing = 0;
  for (let i = 1; i <= line.length; i++) {
    const gap = i < line.length ? line[i].time - line[i - 1].time : Infinity, count = i - start;
    if (count > 1 && Math.abs(gap / spacing - 1) > .15) {
      if (count >= 5) runs.push(line.slice(start, i));
      start = i - 1;
      spacing = gap;
    } else spacing += (gap - spacing) / Math.min(count, 4);
  }
  return runs;
}

// A line of even notes has no pattern to compare: a metronome, a scale, a
// tapped pulse. Return its parts, each at one speed, or nothing if several
// voices or notes of different length make a pattern.
function evenLines(pulses: readonly Pulse[]) {
  // A cymbal goes on ringing between the hits, far below them. Leave out what
  // is faint where the hits follow each other more evenly without it.
  const loud = quantile(pulses.map(p => p.strength), .9), hits = pulses.filter(p => p.strength > .2 * loud);
  const longest = (runs: Pulse[][]) => runs.reduce((a, b) => b.length > a.length ? b : a, []);
  const all = runsOf(pulses), clean = runsOf(hits), rings = longest(clean).length > longest(all).length;
  const line = rings ? hits : pulses, runs = rings ? clean : all;
  const inside = sum(runs.map(run => run.length));
  if (inside < Math.max(.9 * line.length, .7 * pulses.length)) return;
  // One voice varies in its noise or in its bass. Several differ in both, like
  // a kick and a hat, or take turns, like a bass note and the chord after it.
  const sounds = longest(runs).map(colour), several = quantile(sounds, .95) - quantile(sounds, .05) > 1.2 ||
    [1, -1].some(sign => [2, 3, 4].some(size => accentsEvery(size, sounds.map(x => Math.exp(2 * sign * x))).ratio > ACCENT));
  if (several) return;
  // After a rest that lasts whole notes the line goes on. A free pause or
  // another speed begins a new part, but notes two, three or four times as
  // long are a rhythm.
  const parts: Pulse[][] = [];
  let before = 0;
  for (const run of runs) {
    const last = parts[parts.length - 1], spacing = spacingOf(run);
    const change = Math.max(before / spacing, spacing / before), times = Math.round(change), whole = Math.abs(change / times - 1) < .06;
    before = spacing;
    if (whole && times > 1 && times <= 4) return;
    const rest = last && (run[0].time - last[last.length - 1].time) / spacing;
    if (!whole || times > 1 || Math.abs(rest - Math.round(rest)) > .2) parts.push([...run]);
    else for (const note of run) if (note !== last[last.length - 1]) last.push(note);
  }
  return parts;
}

/** The time from one note of a line to the next, whatever rests it has. */
function spacingOf(line: readonly Pulse[]) {
  const gaps = line.slice(1).map((p, i) => p.time - line[i].time), usual = quantile(gaps, .5);
  return mean(gaps.filter(gap => Math.abs(gap / usual - 1) < .3));
}

// How many of the even notes make a beat. Every note is one, at 40 as at 260
// beats per minute, unless accents or a speed that nobody taps say otherwise.
function notesPerBeat(passage: Passage, spacing: number) {
  const {pulses} = passage, levels = pulses.map(p => p.strength);
  // Number the notes, and count those that a rest leaves out.
  let place = 0;
  const places = pulses.map((p, i) => i ? place += Math.round((p.time - pulses[i - 1].time) / spacing) : 0);
  const [pairs, threes, fours] = [2, 3, 4].map(size => accentsEvery(size, levels, places));
  const pace = (notes: number) => Math.abs(Math.log2(60 / (notes * spacing) / ORDINARY));
  const choose = (sizes: number[]) => sizes
    .filter(notes => notes * spacing > 60 / FASTEST - PERIOD_TOLERANCE && allows(passage, notes * spacing))
    .sort((a, b) => pace(a) - pace(b))[0];
  // A machine plays its notes alike, and then they are beats at any speed.
  // The first one, out of silence, is measured louder.
  const alike = quantile(levels, .1) > .7 * quantile(levels, .9), slow = spacing > .23;
  // Strong, weak, medium, weak are the beats of a bar, and so are four of
  // which one is somewhat stronger. Much quieter notes divide the beat, unless
  // that would leave fewer than 40 to the minute.
  const strong = places.map((_, i) => i).filter(i => places[i] % 2 === pairs.on);
  const turns = pairs.ratio > ACCENT && accentsEvery(2, strong.map(i => levels[i]), strong.map(i => places[i] >> 1)).ratio > ACCENT;
  const bar = turns || pairs.ratio <= ACCENT && fours.ratio > ACCENT && fours.ratio < 2;
  const sizes = alike || bar && slow ? [1] : pairs.ratio > 1.6 && !turns && spacing < .75 ? [2] :
    [slow, ...[pairs, threes, fours].map(accent => accent.ratio > ACCENT)].flatMap((heard, i) => heard ? [i + 1] : []);
  return choose(sizes) ?? choose([2, 4, 8]) ?? choose([1, 3, 6]);
}

function evenPath(passage: Passage, before?: BeatPath) {
  const spacing = spacingOf(passage.pulses);
  // After a pause as many notes make a beat as before.
  const same = before ? Math.round(before.period / spacing) : 0;
  const notes = same && Math.abs(before!.period / spacing / same - 1) < .06 ? same : notesPerBeat(passage, spacing);
  const path = notes && pathAt(passage, notes * spacing);
  // Even notes come back by nature. A short part has no time to show it.
  return path && {...path, confidence: Math.sqrt(path.evidence.steady * path.evidence.onBeats)};
}

// Up to this many seconds behind another note a quiet one is not always found.
const HIDDEN = .14;

/** The beats of a path with the missing ones between them, apart at each rest. */
function sections({pulses, beats, period}: BeatPath) {
  const out: TrackedBeat[][] = [];
  for (const {index, steps} of beats) {
    const {time, strength, bass} = pulses[index];
    if (!steps) out.push([]);
    const section = out[out.length - 1], last = section[section.length - 1]?.time;
    for (let s = 1; s < steps; s++) section.push({time: last + (time - last) * s / steps, accent: 0});
    // The low sounds mark a bar. A snare is louder and falls between them.
    section.push({time, accent: strength * (.05 + bass)});
  }
  // The last beats of a fast passage may be hidden behind the notes between them.
  const last = out[out.length - 1], from = last[last.length - 1].time;
  for (let s = 1; s < MAX_STEPS; s++) {
    const time = from + s * period, next = pulses.findIndex(p => p.time >= time);
    if (next < 1 || time - pulses[next - 1].time > HIDDEN) break;
    last.push({time, accent: 0});
  }
  // A lone sound before the music is not a beat of it.
  while (out.length > 1 && out[0].length < 3) out.shift();
  return out;
}

// Keep the outgoing tempo through a rest. Average the two edges when they
// agree, which is less sensitive to a displaced attack at either end.
function bridgeRest(beats: number[], before: TrackedBeat[], after: TrackedBeat[]) {
  const start = before[before.length - 1].time, gap = after[0].time - start;
  const edge = (path: TrackedBeat[], from: number, to: number) => (path[to].time - path[from].time) / (to - from);
  const outgoing = edge(before, Math.max(0, before.length - 5), before.length - 1);
  const incoming = after.length > 1 ? edge(after, 0, Math.min(4, after.length - 1)) : outgoing;
  // A single slower beat at a tempo change is not a rest.
  if (gap < 1.5 * Math.max(outgoing, incoming)) return;
  const count = Math.round(gap / (Math.abs(incoming / outgoing - 1) < .08 ? (outgoing + incoming) / 2 : outgoing));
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
    // only if every section agrees on its phase on the completed timeline. A
    // short one after a rest need not show the metre again.
    if (aligned) {
      const metre = beatsPerBar ?? (stride || undefined);
      const phase = barPhase(path, metre) ?? barPhase(bassChanges(path, channels, rate), metre);
      if (!phase) aligned = false;
      else if (!i) ({stride, offset} = phase);
      else aligned = (beats.length + phase.offset) % stride === offset;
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

  return beats.map(({time, accent}) => {
    const frame = Math.round(time * rate), start = frame - Math.round(.15 * rate);
    if (!accent || start < 0 || frame + size > channels[0].length) return {time, accent: 0};
    before.fill(0);
    after.fill(0);
    for (const data of channels) {
      // One transform serves both sides of the beat: the sound before it is
      // the real part, the sound after it the imaginary part, and the two
      // halves of the spectrum tell them apart.
      for (let j = 0; j < size; j++) {
        real[j] = data[start + j] * window[j];
        imag[j] = data[frame + j] * window[j];
      }
      fft.forward(real, imag);
      for (let k = 1; k < bins; k++) {
        const x = real[k], y = imag[k], mirrorX = real[size - k], mirrorY = imag[size - k];
        before[k] += Math.sqrt((x + mirrorX) ** 2 + (y - mirrorY) ** 2);
        after[k] += Math.sqrt((y + mirrorY) ** 2 + (x - mirrorX) ** 2);
      }
    }
    let left = 0, right = 0, dot = 0;
    for (let k = 1; k < bins; k++) {
      left += before[k] ** 2;
      right += after[k] ** 2;
      dot += before[k] * after[k];
    }
    // Cosine distance ignores level changes. Exclude silence, which is 90 dB
    // below the other side, and give stable notes a small floor so numerical
    // noise cannot imply a bar.
    const heard = Math.min(left, right) > 1e-9 * Math.max(left, right);
    const change = heard ? Math.max(.05, 1 - dot / Math.sqrt(left * right)) : 0;
    return {time, accent: change};
  });
}

// The interval that three beats in four keep, or none if fewer agree. A few
// beats lie on the note beside their place, and in a mean of all they move the
// tempo of steady music by one or two per cent. Where many do, the ones too
// long make up for the ones too short. An attack is found to within some 30 ms,
// more than a tenth of a fast beat: without the intervals that differ by so
// little the tempo would move too, as seldom as many are too long as too short.
function keptInterval(paths: readonly BeatPath[]): number | undefined {
  const spans = paths.flatMap(({pulses, beats}) => beats.slice(1).flatMap(({index, steps}, k) =>
    steps ? {steps, interval: (pulses[index].time - pulses[beats[k].index].time) / steps} : []))
    .sort((a, b) => a.interval - b.interval);
  const total = sum(spans.map(s => s.steps));
  let half = 0;
  const middle = spans.find(s => (half += s.steps) * 2 >= total)?.interval ?? 0;
  const kept = spans.filter(s => Math.abs(s.interval - middle) < Math.max(.1 * middle, .03)), count = sum(kept.map(s => s.steps));
  return count * 4 > total * 3 ? sum(kept.map(s => s.interval * s.steps)) / count : undefined;
}

/** Find the tempo of a whole recording, its beats and, where the music marks them, its bar starts. */
export function trackBeats(
  channels: readonly Float32Array[], rate: number, minBpm: number, maxBpm: number, beatsPerBar?: number,
): TempoResult | undefined {
  const pulses = tempoOnsets(channels, rate);
  // Players miss a place by some 20 ms, and by less in fast notes. In
  // proportion to the notes, a recording reads the same at any speed.
  const gaps = pulses.slice(1).map((p, i) => p.time - pulses[i].time).sort((a, b) => a - b);
  const slack = Math.min(.028, .16 * gaps[gaps.length >> 1]);
  const passageOf = (part: readonly Pulse[]) => ({pulses: part, weights: weigh(part), slack, shortest: 60 / maxBpm, longest: 60 / minBpm});
  // Two registers may take turns so evenly that together they look like one line.
  const whole = passageOf(pulses), observed = observedPath(whole);
  const line = observed?.layered ? undefined : evenLines(pulses), paths: BeatPath[] = [];
  for (const part of line ?? [pulses]) {
    const path = line ? evenPath(passageOf(part), paths[paths.length - 1]) : bestPath(whole, observed?.path);
    if (path) paths.push(path);
  }
  const marked: TrackedBeat[][] = [];
  let duration = 0, intervals = 0;
  for (const path of paths) {
    duration += path.duration;
    intervals += path.intervals;
    for (const section of sections(path)) {
      // Two parts of a line share the attack at which the speed changes.
      const last = marked[marked.length - 1];
      if (last && section[0].time <= last[last.length - 1].time) section.shift();
      if (section.length) marked.push(section);
    }
  }
  if (!intervals) return;
  // One tempo stands for the whole recording. Rests and sections that
  // disagree with it lower the confidence.
  const period = duration / intervals, span = pulses[pulses.length - 1].time - pulses[0].time;
  const apart = paths.reduce((sum, p) => sum + Math.abs(p.duration - p.intervals * period), 0);
  const enough = line ? Math.sqrt(clamp((intervals - 1) / 6)) : 1;
  const confidence = Math.min(1, enough * paths.reduce((sum, p) => sum + p.confidence * p.duration, 0) / (span + 3 * apart));
  const bpm = Math.max(minBpm, Math.min(maxBpm, 60 / (keptInterval(paths) ?? period)));
  return {bpm, confidence, grid: new BeatGrid({bpm, ...playbackMarkers(marked, channels, rate, beatsPerBar)})};
}
