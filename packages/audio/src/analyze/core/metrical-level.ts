import {emphasis, localPulseLevels, type TrackedBeat} from './beat-tracking';
import {beatAt, CLEAR, clear, evenRun, gaps, groups, loneLine, median} from './even-line';
import {tempogram, type Tempogram} from './tempogram';
import type {Pulse} from './tempo-onsets';

/** What a follower knows of the pulse. The period is in seconds, or 0 while there is none. */
export interface FollowedPulse {
  readonly beats: TrackedBeat[];
  readonly period: number;
  readonly quality: number;
  /** Changes with every change of the beats or the period. */
  readonly version: number;
}

/** A pulse followed from note to note, and since when without a break. */
export interface PlayedPulse extends FollowedPulse {
  readonly since: number;
}

// Seconds of attacks to compare, and how many are enough to hear that something else is played.
const MEMORY = 24, RECENT = 8;

const same = (a: number, b: number) => Math.abs(a / b - 1) < .08;

/**
 * Names the level of the beat by what the music repeats, over the last 24 seconds and with a broad
 * preference for ordinary tempos. A level stays until another one has been clearly better for several
 * beats. Without a clear answer, and for one line alone, the pulse is left to the follower that goes
 * from note to note.
 */
export class MetricalLevel implements FollowedPulse {
  /** Whether the music names a level now. */
  steady = false;
  beats: TrackedBeat[] = [];
  period = 0;
  quality = 0;
  version = 0;
  private readonly notes: Pulse[] = [];
  /** The first attack that belongs to what is played now. A pulse from before it has no say. */
  private start = -Infinity;
  private pause = 0;
  private decidedAt = 0;
  /** The last pulse, named here or followed, that the music agreed with. */
  private confirmed = 0;
  private best = 0;
  private bestSince = 0;
  private rival = 0;
  private lead = {count: 0, since: 0};
  private strangers = 0;
  private misfits = 0;
  private shifts = 0;
  private loneAt = -Infinity;

  constructor(private readonly minBpm: number, private readonly maxBpm: number, private readonly historySize: number) {}

  /** Hears an attack. Returns the time from which another piece is played, when it notices that. */
  accept(pulse: Pulse, played: PlayedPulse): number | undefined {
    const {notes} = this;
    let renewed: number | undefined;
    if (this.isRest(pulse, played)) {
      notes.length = 0;
      this.leave();
      // After a rest the music may go on. Only a pulse that it once confirmed helps to find it again.
      if (!this.confirmed || played.period && Math.abs(this.confirmed / played.period - 1) >= .1) {
        renewed = pulse.time;
        this.confirmed = 0;
      }
    }
    this.pause = notes.length ? pulse.time - notes[notes.length - 1].time : 0;
    notes.push(pulse);
    while (pulse.time - notes[0].time > MEMORY) notes.shift();
    if (this.steady) this.keepTime(pulse);
    if (pulse.time - this.decidedAt < Math.max(.2, .8 * ((this.steady ? this.period : played.period) || .5))) return renewed;
    this.decidedAt = pulse.time;
    return this.decide(played) ?? renewed;
  }

  /**
   * Whether the follower may move the pulse from one period to a multiple or a part of it. The accents of
   * an even line decide by themselves. Other music keeps a level that it clearly supports. For a first
   * pulse, `from` is 0 and only an even line of eight notes has a say.
   */
  allows(from: number, to: number): boolean {
    const {notes} = this, run = evenRun(notes, from ? 6 : 8);
    if (run) {
      // Where the limits rule out the notes themselves, they have to be grouped.
      if (run.step < 60 / this.maxBpm || run.step > 60 / this.minBpm) return true;
      if (!groups(run, to)) return false;
      // A group that the accents still make stays, unless another one has a much more ordinary tempo. A
      // single voice starts with its notes or with pairs of them, because three or more can be a bar.
      const held = from || (to > 2.5 * run.step && loneLine(notes) ? run.step : 0);
      if (held && Math.round(held / run.step) !== Math.round(to / run.step)) {
        return preference(to) >= 1.125 * preference(held) ||
          !groups({line: run.line.slice(-12), step: run.step}, held, true);
      }
    }
    if (!from) return true;
    // No beat is much faster than the notes.
    const strong = clear(notes).slice(-6);
    if (strong.length > 3 && to < .75 * median(gaps(strong))) return false;
    if (notes.length < 8 || notes[notes.length - 1].time - notes[0].time < 3) return true;
    const gram = tempogram(localPulseLevels(notes));
    if (!gram) return true;
    const support = (period: number) => strongest(p => supportOf(gram, p), period).value;
    const here = support(from), there = support(to);
    // Where little speaks for either, the pulse that the music confirmed last stays.
    if (here < .4) return there >= .4 || Math.abs(from / this.confirmed - 1) >= .15;
    return there > 1.15 * here || here * preference(from) < 1.1 * there * preference(to);
  }

  // A pause in music that keeps its beat ends on the beat, and a slow line pauses after every note.
  private isRest(pulse: Pulse, played: PlayedPulse) {
    const {notes, beats, period} = this;
    if (this.steady) {
      const gap = (pulse.time - beats[beats.length - 1].time) / period;
      return gap > 16 || gap > 4.5 && Math.abs(gap - Math.round(gap)) > .12;
    }
    if (notes.length < 2) return false;
    const pause = pulse.time - notes[notes.length - 1].time;
    // One or two notes that a slow line leaves out are no rest.
    const step = median(gaps(notes.slice(-6)));
    return pause > Math.max(2, 3 * (played.period || Math.min(step, 2))) && Math.abs(pause / this.pause - 1) > .15;
  }

  /** The most beats from one attack on the beat to the next that the music has left out twice of late. */
  get reach() {
    const struck = this.beats.slice(-17).flatMap((b, i) => b.accent ? [i] : []);
    return struck.slice(1).map((at, i) => at - struck[i]).sort((a, b) => b - a)[1] ?? 1;
  }

  private leave() {
    this.steady = false;
    this.lead.count = this.strangers = this.misfits = this.shifts = 0;
  }

  // Forgets the attacks before one of them.
  private cut(first: number) {
    this.notes.splice(0, first);
    this.start = this.notes[0].time;
  }

  // The attack at the expected place marks the beat, whatever else is played between.
  private keepTime(pulse: Pulse) {
    const {beats, period} = this, last = beats[beats.length - 1];
    const gap = (pulse.time - last.time) / period, steps = Math.round(gap);
    // The time of an attack is known to about ten milliseconds, which is much of a very short beat.
    if (Math.abs(gap - steps) >= Math.max(.12, .025 / period) || !steps && beatAt(pulse).accent <= last.accent) return;
    if (!steps) beats.pop();
    for (let i = 1; i < steps; i++) beats.push({time: last.time + (pulse.time - last.time) * i / steps, accent: 0});
    beats.push(beatAt(pulse));
    while (beats.length > Math.max(this.historySize, 48)) beats.shift();
    this.version++;
  }

  // The attacks as if the last beats had always come at their present distance, when they have not.
  private evened(pace: number): Pulse[] | undefined {
    const {beats, notes} = this, steps = gaps(beats);
    const speeds = steps.map((_, i) => pace / median(steps.slice(Math.max(0, i - 4), i + 5)));
    if (speeds.every(x => Math.abs(x - 1) < .04)) return;
    let i = steps.length;
    const times = [beats[i].time];
    while (i--) times.unshift(times[0] - steps[i] * speeds[i]);
    i = 0;
    return notes.map(p => {
      while (i < steps.length && p.time >= beats[i + 1].time) i++;
      return {...p, time: times[i] + (p.time - beats[i].time) * (speeds[i] ?? 1)};
    });
  }

  // The only place where a level is named, kept or left. Returns the start of another piece.
  private decide(played: PlayedPulse): number | undefined {
    const {notes} = this, now = notes[notes.length - 1].time;
    const latest = (seconds: number) => notes.findIndex(p => now - p.time <= seconds);
    // One line alone is its own pulse at any tempo. What came before says nothing about it.
    const lone = loneLine(notes);
    if (lone) {
      notes.splice(0, notes.indexOf((evenRun(notes)?.line ?? lone)[0]));
      this.leave();
      this.confirmed = played.period;
      this.loneAt = now;
      return;
    }
    // One soft note that was missed does not hand the line over.
    if (now - this.loneAt < 4 && played.period) return;

    let found = weigh(notes, this.minBpm, this.maxBpm), renewed: number | undefined;
    if (this.steady) {
      // While the tempo rises or falls, no distance comes back for long. When the attacks agree clearly
      // better as if they were played at one tempo, the beats have changed their pace.
      const pace = median(gaps(this.beats).slice(-5)), evened = this.evened(pace);
      const other = evened && weigh(evened, this.minBpm, this.maxBpm);
      if (other && strongest(other.support, pace).value > 1.15 * (found ? strongest(found.support, this.period).value : 0)) {
        found = other;
        this.period = pace;
      }
    }
    const running = this.steady ? this.period : played.period;
    if (found) {
      if (!same(found.best, this.best)) this.bestSince = now;
      this.best = found.best;
      // Rubato and loose playing support every level less. The level that has been the best one for
      // some seconds needs less, but a line does not become twice as fast for that.
      const held = now - this.bestSince >= 5 && (found.layered || found.best >= .92 * running);
      if (found.support(found.best) < (held ? Math.max(.25, .6 * found.needed) : found.needed)) found = undefined;
    }
    if (now - notes[0].time > 1.4 * RECENT) {
      const from = latest(RECENT);
      if (this.steady) {
        // Another piece: the last seconds name a pulse that is no multiple of the remembered one, twice in a row.
        const recent = weigh(notes.slice(from), this.minBpm, this.maxBpm);
        if (recent && recent.support(recent.best) >= recent.needed && isStrange(recent, this.period)) {
          if (++this.strangers >= 2) {
            this.cut(from);
            this.leave();
            found = recent;
            renewed = this.start;
          }
        } else this.strangers = 0;
      } else if (!found) {
        // What is played now may be clear although it does not go with what came before.
        const recent = weigh(notes.slice(from), this.minBpm, this.maxBpm);
        if (recent && recent.support(recent.best) >= recent.needed) {
          this.cut(from);
          found = recent;
        }
      }
    }
    if (!found) {
      this.leave();
      return renewed;
    }

    const {line, best, layered} = found;
    // The pulse broke: for several beats nothing came back at its distance.
    if (this.steady && recurs(line, this.period) < .5) {
      if (++this.misfits >= 4) {
        this.cut(latest(5 * this.period));
        this.leave();
        return;
      }
    } else this.misfits = 0;

    // Under drums a pulse that began before this music has no vote.
    const voice = played.period && (!found.drums || played.since > this.start - .01) ? played.period : 0;
    const at = this.steady ? this.period : voice;
    let period = best, changed = !this.steady;
    // A line is followed by its articulation, unless the evidence is clearly against that.
    if (!layered && voice && same(best, voice) && !(this.steady && same(this.period, voice))) {
      this.leave();
      this.confirmed = voice;
      return renewed;
    }
    if (!at || same(best, at)) this.lead.count = 0;
    else if (this.leads(found, at, now)) changed = true;
    else if (!layered && !this.steady) {
      this.confirmed = voice;
      return renewed;
    } else period = strongest(found.value, at).period;

    if (!this.steady) {
      if (recurs(line, period) < .5) {
        this.leave();
        return renewed;
      }
      this.beats = [...played.beats];
    }
    this.place(line.map((p, i) => ({...p, time: notes[i].time})), period, changed);
    this.version++;
    this.steady = true;
    this.period = this.confirmed = period;
    this.quality = Math.min(1, found.support(period));
    return renewed;
  }

  // Whether another level has been clearly better than the running one for several beats.
  private leads(found: Evidence, at: number, now: number) {
    const {best, layered, drums} = found, running = strongest(found.value, at);
    if (!same(best, this.rival)) this.lead.count = 0;
    this.rival = best;
    const value = found.value(best) / running.value, support = found.support(best) / found.support(running.period);
    const ratio = Math.max(best / at, at / best), multiple = Math.abs(ratio / Math.round(ratio) - 1) < .08;
    // Drums, bass and chords together show their level by little. A line on its own supports the
    // double of its beat almost as well as the beat, so only a clear difference counts there.
    // Drums that support a beat below about 50 BPM and its double alike are counted at the double.
    const far = value > (drums ? 1.4 : 2), better = far ||
      (!layered ? multiple ? value > 1.2 && support > 1.15 : value > 1.1 && support > 1
      : !multiple || best < at ? value > 1.05 && support > 1
      : value > 1 && support > 1.07 || value > (this.steady || !drums ? 1.25 : 1.1));
    if (!better) {
      this.lead.count = 0;
      return false;
    }
    this.lead.since = this.lead.count++ ? this.lead.since : now;
    // While no level is named, a pulse from before the music has nothing to hold on to: it does not
    // even divide this level, or it is far worse under drums.
    const atOnce = layered && !this.steady && (!multiple || drums && far);
    if (!atOnce && (this.lead.count < 3 || now - this.lead.since < 2 * Math.max(best, at))) return false;
    this.lead.count = 0;
    return true;
  }

  // Lays the beats at a period on the attacks. A running phase stays unless, twice in a row,
  // another one carries clearly more of the accents.
  private place(line: Pulse[], period: number, changed: boolean) {
    const now = line[line.length - 1].time, last = changed ? undefined : this.beats[this.beats.length - 1];
    const recent = line.filter(p => now - p.time < 12.5 * period);
    // What a room or a drum skin adds after a strike is weak and hardly stands above the quiet moments. It
    // can speak for the running phase, as a soft hit does, but not carry it away. `line` is evened out, so the attacks themselves are compared.
    const heard = last ? this.notes.filter(p => now - p.time < 12.5 * period) : [], faint = .2 * median(heard.map(p => p.strength));
    const ripples = new Set(heard.filter(p => p.strength < faint && (p.aboveFloor ?? Infinity) < CLEAR).map(p => p.time));
    let most = 0, own = 0, origin = line[line.length - 1];
    for (const p of recent) {
      if (now - p.time > 2.2 * period) continue;
      const path = walk(recent, period, p, now), level = path.reduce((sum, b) => sum + b.accent, 0) / path.length;
      if (level > most && !ripples.has(p.time)) { most = level; origin = p; }
      const steps = last ? (p.time - last.time) / period : .5;
      if (Math.abs(steps - Math.round(steps)) < .12) own = Math.max(own, level);
    }
    if (last && (!most || most <= 1.4 * own)) this.shifts = 0;
    else if (!last || !own || ++this.shifts >= 2) {
      this.shifts = 0;
      this.beats = walk(line, period, origin, now).slice(-Math.max(this.historySize, 48));
    }
  }
}

/** What a passage says about the distance between its beats. */
interface Evidence {
  readonly line: Pulse[];
  /** The distance with the highest value. */
  readonly best: number;
  /** Several instruments, or a melody over an accompaniment: the low share changes from attack to attack. */
  readonly layered: boolean;
  /** Noisy attacks take part. */
  readonly drums: boolean;
  /** The support that a level needs. The shorter the passage, the more can come by chance. */
  readonly needed: number;
  /** How well the attacks come back after a beat and after whole bars of it. */
  support(period: number): number;
  /** The support, preferring ordinary tempos and about two attacks for each beat. */
  value(period: number): number;
}

/** Whether the attacks come back at some distance as music does. Those of a noise do not. */
export function comesBack(notes: Pulse[], minBpm: number, maxBpm: number): boolean {
  const found = weigh(notes, minBpm, maxBpm);
  return !!found && found.support(found.best) >= found.needed;
}

function weigh(notes: Pulse[], minBpm: number, maxBpm: number): Evidence | undefined {
  const span = notes[notes.length - 1].time - notes[0].time;
  if (notes.length < 8 || span < 4) return;
  const line = localPulseLevels(notes), gram = tempogram(line);
  if (!gram) return;
  let mass = 0, squares = 0, total = 0, noisy = 0, pairs = 0, turns = 0;
  line.forEach((p, i) => {
    const weight = Math.min(1.5, p.strength), both = i ? Math.min(weight, line[i - 1].strength) : 0;
    mass += p.strength;
    squares += p.strength ** 2;
    total += weight;
    if (p.broadband) noisy += weight;
    pairs += both;
    if (i) turns += both * (p.bass - line[i - 1].bass) ** 2;
  });
  const drums = noisy > .1 * total, layered = drums || Math.sqrt(turns / pairs / 2) > .2;
  // Attacks per second. Faint ones hardly count.
  const rate = mass ** 2 / squares / span;
  const support = (period: number) => supportOf(gram, period);
  const value = (period: number) =>
    support(period) * preference(period) * Math.exp(-.5 * (Math.log2(rate * period / 2) / 3) ** 2);
  let best = 0, most = 0;
  const shortest = Math.max(.14, 60 / maxBpm), longest = Math.min(2.4, 60 / minBpm);
  for (let period = shortest; period <= longest; period *= 1.006) {
    const x = value(period);
    if (x > most) { most = x; best = period; }
  }
  // Even notes over a bass come back after two or three of them as well as after the beat. The low notes
  // come back with the beat alone. A kick often comes once in a bar: with drums they decide only for a beat
  // that is quicker than a bar is.
  const rivals = [2 / 3, 3 / 4, 4 / 3, 3 / 2].map(q => strongest(value, q * best))
    .filter(r => r.value > .75 * most && r.period >= shortest && r.period <= longest);
  const lows = rivals.length && tempogram(line.map(p => ({...p, strength: p.strength * p.bass})));
  if (lows) {
    const below = (period: number) => strongest(p => supportOf(lows, p), period).value, own = below(best);
    for (const r of rivals.sort((a, b) => a.value - b.value)) if ((!drums || r.period < .98) && below(r.period) > 1.5 * own + .1) best = r.period;
  }
  if (!best || .75 * span < 5 * best) return;
  return {line, best, layered, drums, needed: layered ? .35 + .8 / span : .4 + 1.6 / span, support, value};
}

// People tap to music at about 115 BPM. An octave away the preference is weak, and nothing is ruled out.
function preference(period: number) {
  return Math.exp(-.5 * (Math.log2(60 / period / 115) / 1.4) ** 2);
}

// How well a distance fits the beat and the bars above it. A beat of real music rarely has an attack on
// each of its places, but the pattern of a bar returns, and a chance spacing comes back at one distance at
// most. Bars are counted in groups of two up to four bars or in groups of three. A third of a bar of four
// also comes back after every bar, so three also need the beat itself.
function supportOf(gram: Tempogram, period: number) {
  const mean = (multiples: readonly number[]) => {
    let sum = 0, count = 0;
    for (const n of multiples) {
      const back = gram.at(n * period);
      if (back !== undefined) { sum += back; count++; }
    }
    return count ? sum / count : 0;
  };
  const beat = Math.max(gram.at(period) ?? 0, gram.at(2 * period) ?? 0);
  return Math.max(0, mean([1, 2, 4, 8, 16]), .9 * Math.min(mean([1, 3, 6, 12]), .5 + beat));
}

// The highest value of a function near a period, and where it is.
function strongest(of: (period: number) => number, near: number) {
  let period = near, value = 0;
  for (let q = .95; q <= 1.05; q += .005) {
    const x = of(q * near);
    if (x > value) { value = x; period = q * near; }
  }
  return {period, value};
}

function isStrange(found: Evidence, period: number) {
  const ratio = Math.max(found.best / period, period / found.best);
  return Math.abs(ratio / Math.round(ratio) - 1) >= .08 &&
    found.support(found.best) > 1.1 * strongest(found.support, period).value;
}

// How much of the last four beats was also heard one, two, four or eight beats before.
function recurs(line: Pulse[], period: number) {
  const now = line[line.length - 1].time;
  let found = 0, all = 0;
  for (const p of line) {
    if (now - p.time >= 4.2 * period) continue;
    let most = 0, compared = false;
    for (const beats of [1, 2, 4, 8]) {
      const at = p.time - beats * period;
      if (at < line[0].time) continue;
      compared = true;
      for (const q of line) {
        if (Math.abs(q.time - at) >= .1) continue;
        most = Math.max(most, Math.exp(-.5 * ((q.time - at) / .03) ** 2) * Math.min(1, q.strength / Math.max(.2, p.strength)));
      }
    }
    const weight = Math.min(1.5, p.strength);
    if (compared) { found += weight * most; all += weight; }
  }
  return all ? found / all : 1;
}

// The beats at a period through one attack: on the attacks where they are played, otherwise at the expected time.
function walk(line: Pulse[], period: number, origin: Pulse, now: number): TrackedBeat[] {
  const go = (direction: number, limit: number) => {
    const path: TrackedBeat[] = [];
    let empty = 0;
    for (let at = origin.time + direction * period; direction * (limit - at) > -.15 * period && empty < 4; at += direction * period) {
      let near: Pulse | undefined;
      for (const p of line) if (Math.abs(p.time - at) < .18 * period && (!near || emphasis(p) > emphasis(near))) near = p;
      if (near) at = near.time;
      empty = near ? 0 : empty + 1;
      path.push(near ? beatAt(near) : {time: at, accent: 0});
    }
    while (path.length && !path[path.length - 1].accent) path.pop();
    return path;
  };
  return [...go(-1, line[0].time).reverse(), beatAt(origin), ...go(1, now)];
}
