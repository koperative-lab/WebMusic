import {BeatGrid} from '../../core/time/BeatGrid';
import {barPhase, dominantPeriod, steadyPeriod, trackSection, type TrackedBeat} from './beat-tracking';
import type {Pulse} from './tempo-onsets';

const SOFT_RATIO = .32;

/**
 * A sample-clock follower. Only attacks drive the estimator. Reading it more
 * often (or supplying smaller audio blocks) cannot change a future decision.
 */
export class StreamingBeats {
  private readonly pulses: Pulse[] = [];
  private readonly beats: TrackedBeat[] = [];
  private period = 0;
  private quality = 0;
  private lockedOnce = false;
  private cached?: {grid: BeatGrid; beatsPerBar?: number};

  constructor(
    private readonly minBpm: number,
    private readonly maxBpm: number,
    private readonly historySize: number,
    private readonly beatsPerBar?: number,
  ) {}

  private constrain(period: number) {
    return Math.max(60 / this.maxBpm, Math.min(60 / this.minBpm, period));
  }

  private append(beat: TrackedBeat) {
    this.beats.push(beat);
    // Keep enough evidence for bar phase even with a short public history.
    if (this.beats.length > Math.max(this.historySize, 48)) this.beats.shift();
    this.cached = undefined;
  }

  // Bootstrap from the offline short-lag autocorrelation and dynamic program.
  // For dense passages, periodically refit the path to distinguish a
  // subdivision from the underlying beat. Never revisit prior PCM.
  private fit() {
    if (this.pulses.length < 4) return false;
    const level = this.pulses.reduce((sum, p) => sum + p.strength, 0) / this.pulses.length;
    const normalized = this.pulses.map(p => ({...p, strength: Math.min(3, p.strength / level)}));
    const previous = this.beats[this.beats.length - 1];
    const established = previous && previous.time - this.pulses[0].time > 4;
    const candidate = dominantPeriod(normalized, this.minBpm, this.maxBpm, established ? this.period : undefined);
    if (!candidate) return false;
    const section = trackSection(normalized, candidate);
    if (!section || section.confidence < .12 || section.path.filter(p => p.accent > 0).length < 4) return false;
    const end = section.path[section.path.length - 1].time;
    if (this.pulses[this.pulses.length - 1].time - end > candidate.period) return false;
    if (previous && end < previous.time - .5 * this.period) return false;
    const period = this.constrain(section.duration / section.intervals);
    // Early predictions can change as the beat pattern emerges. Once a
    // phrase is established require stronger support to switch groupings.
    if (established &&
        Math.abs(period / this.period - 1) > .2 && section.confidence < this.quality * 1.15 &&
        end - previous.time < 2 * this.period) return false;
    // Once established, leave history outside the most recent four beats
    // in place. Match the path at a half-beat boundary to avoid duplicates.
    const from = established ? Math.max(this.pulses[0].time, previous.time - 3.5 * this.period) : this.pulses[0].time;
    this.period = period;
    this.quality = section.confidence;
    this.lockedOnce = true;
    while (this.beats.length && this.beats[this.beats.length - 1].time >= from) this.beats.pop();
    for (const beat of section.path) {
      if (beat.time >= from) this.append({time: beat.time, accent: beat.accent * level});
    }
    return true;
  }

  private static marker(p: Pulse): TrackedBeat {
    return {time: p.time, accent: p.strength * (1 + .8 * p.bass)};
  }

  // Reconsider a short tail after four consistent intervals at a new
  // tempo. This removes provisional holes or extra beats from the old
  // pulse without re-analysing the recording or mutating published grids.
  private retime(period: number) {
    const recent = this.pulses.slice(-5);
    if (Math.abs(2 * period / this.period - 1) < .12) {
      // A recurring quiet offbeat should not double the tempo.
      const even = (recent[0].strength + recent[2].strength + recent[4].strength) / 3;
      const odd = (recent[1].strength + recent[3].strength) / 2;
      if (Math.min(even, odd) < .55 * Math.max(even, odd)) return false;
    }
    while (this.beats.length && this.beats[this.beats.length - 1].time >= recent[0].time) this.beats.pop();
    for (const p of recent) this.append(StreamingBeats.marker(p));
    this.pulses.splice(0, this.pulses.length - recent.length);
    this.period = this.constrain(period);
    this.quality = .6;
    return true;
  }

  accept(pulse: Pulse) {
    const prior = this.pulses[this.pulses.length - 1];
    const last = this.beats[this.beats.length - 1];
    if (prior && pulse.time - prior.time > 3 * (this.period || 60 / this.minBpm)) {
      this.period = this.quality = 0;
      this.beats.length = 0;
      this.cached = undefined;
      this.pulses.length = 0;
    }
    // Defer a soft subdivision until its other neighbour arrives. Test
    // local spacing so a changing tempo does not smear the two pulse trains
    // into a single double-time peak in the autocorrelation.
    const before = this.pulses[this.pulses.length - 2];
    if (before && prior.strength < SOFT_RATIO * Math.min(before.strength, pulse.strength)) {
      const span = pulse.time - before.time;
      if (span >= 60 / this.maxBpm && span <= 60 / this.minBpm &&
          Math.abs((prior.time - before.time) / span - .5) < .1) this.pulses.pop();
    }
    this.pulses.push(pulse);
    if (this.pulses.length > 64) this.pulses.shift();
    if (this.pulses.length > 1 && pulse.strength < SOFT_RATIO * prior.strength &&
        (!this.period || pulse.time - last.time < .75 * this.period)) return;
    if (!this.period) {
      this.fit();
      return;
    }

    const recent = steadyPeriod(this.pulses, this.pulses.length - 5, this.minBpm, this.maxBpm);
    if (recent && Math.abs(recent / this.period - 1) > .2 && this.retime(recent)) return;

    const gap = pulse.time - last.time;
    const first = this.pulses[Math.max(0, this.pulses.length - 9)];
    const density = Math.min(8, this.pulses.length - 1) * this.period / (pulse.time - first.time);
    if ((gap > 3 * this.period || (!recent && density > 1.6) ||
        (this.period < .33 && this.pulses.length <= 16)) && this.fit()) return;
    const count = Math.round(gap / this.period);
    if (count < 1 || count > 3) return;
    const error = gap / this.period - count;
    if (Math.abs(error) > .22) return;
    // Phase follows the actual onset. Smooth the frequency correction and
    // give missed beats less influence. Fill only between observed attacks.
    const interval = gap / count;
    this.period = this.constrain(this.period + .4 / count * (interval - this.period));
    this.quality += .35 * ((1 - Math.abs(error) / .25) / count - this.quality);
    for (let i = 1; i < count; i++) this.append({time: last.time + interval * i, accent: 0});
    this.append(StreamingBeats.marker(pulse));
  }

  private grid() {
    if (this.cached) return this.cached;
    const evidence = this.beats.slice(-48);
    const bar = barPhase(evidence, this.beatsPerBar);
    const beats = this.beats.slice(-this.historySize).map(p => p.time);
    const downbeats = bar && beats.filter((_, i) =>
      (i + evidence.length - beats.length - bar.offset) % bar.stride === 0);
    const grid = new BeatGrid({bpm: 60 / this.period, beats, downbeats});
    this.cached = {grid, beatsPerBar: bar?.stride};
    return this.cached;
  }

  read(seconds: number) {
    const last = this.beats[this.beats.length - 1];
    const distance = last ? (seconds - last.time) / this.period : Infinity;
    if (distance >= 3) {
      return {seconds, status: this.lockedOnce ? 'lost' as const : 'listening' as const, bpm: 0, confidence: 0};
    }
    const {grid, beatsPerBar} = this.grid();
    const phase = Math.max(0, distance - Math.floor(distance + 1e-9));
    const confidence = this.quality * Math.min(1, (3 - distance) / 1.75);
    return {seconds, status: 'tracking' as const, bpm: grid.bpm, confidence, grid, beatsPerBar,
      phase, nextBeat: seconds + (1 - phase) * this.period};
  }
}
