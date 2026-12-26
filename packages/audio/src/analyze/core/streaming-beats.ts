import {BeatGrid} from '../../core/time/BeatGrid';
import {barPhase, type TrackedBeat} from './beat-tracking';
import {CLEAR, evenRun, median, standOut} from './even-line';
import {comesBack, MetricalLevel} from './metrical-level';
import {PlayedBeats} from './played-beats';
import type {Pulse} from './tempo-onsets';

// By this factor a click or a drum exceeds the quiet moments, but no noise.
const LOUD = 16;

const loud = (p: Pulse) => (p.aboveFloor ?? Infinity) > LOUD;

// A bounded fit over observed attacks only. Beat indices include missed
// pulses so a two-beat gap still measures two intervals. Keep the detector's
// period separate so forecasting cannot feed back into beat selection.
function predictPulse(beats: TrackedBeat[], from: number, period: number, quality: number) {
  const last = beats.length - 1, time = beats[last].time;
  const fallback = {anchor: time, period, change: 0};
  const points: {index: number; offset: number}[] = [];
  const first = Math.max(0, last - 8);
  for (let i = first; i <= last; i++) {
    if (!beats[i].accent || beats[i].time < from) continue;
    points.push({index: i - last, offset: beats[i].time - time});
  }
  const count = points.length;
  if (count < 4) return fallback;
  const slopeOf = (i: number, j: number) => (points[j].offset - points[i].offset) / (points[j].index - points[i].index);
  // A ramp can settle onto a fixed pulse. Two nearly identical intervals
  // let us follow that new tempo before the ramp has aged out of the fit.
  const recent = slopeOf(count - 3, count - 1);
  if (quality >= .5 && Math.abs(recent - slopeOf(count - 2, count - 1)) < .001 * period &&
      Math.abs(recent / period - 1) < .15) return {anchor: time, period: recent, change: 0};

  // Intervals changing by a constant step trace a parabola in beat/time space.
  // Demand agreement across the window before extrapolating a ramp.
  let change = 0;
  if (quality >= .5 && count >= 6) {
    const mid = count >> 1;
    const span = -points[0].index;
    const trend = 2 * (slopeOf(mid, count - 1) - slopeOf(0, mid)) / span;
    const average = slopeOf(0, count - 1);
    if (Math.abs(trend) < .05 * period && points.every(({index, offset}) =>
      Math.abs(offset - index * (average + .5 * (index + span) * trend)) < .03 * span ** 2 * Math.abs(trend))) {
      change = trend;
    }
  }

  // Remove the cumulative ramp so the slope is the *next* interval.
  // A repeated anticipation can move two or more markers in this window.
  // Fit both period and phase from the consensus of the attacks.
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    point.offset -= .5 * change * point.index * (point.index - 1);
    for (let j = 0; j < i; j++) slopes.push(slopeOf(j, i));
  }
  const slope = median(slopes);
  const shift = median(points.map(p => p.offset - p.index * slope));
  // A quiet anticipation can pull the instantaneous interval short.
  // Keep the fitted clock if all preceding measured attacks agree with
  // it and the newest one is much softer. Leave the observations alone.
  if (quality < .5 && count >= 6 && shift > 0 && shift < .22 * slope && slope > period && slope < 1.15 * period &&
      beats[last].accent < .5 * median(beats.slice(first, last).map(b => b.accent).filter(Boolean)) &&
      points.slice(0, -1).every(p => Math.abs(p.offset - p.index * slope - shift) < .1 * slope)) {
    return {anchor: time + shift, period: slope, change: 0};
  }
  // During a low-confidence refit a competing arpeggio can change the
  // marker spacing. Prefer the detector's wider evidence in that case.
  if (Math.abs(shift) > .15 * period || Math.abs(slope / period - 1) > (quality < .5 ? .025 : .18)) return fallback;
  return {anchor: time + shift, period: slope, change};
}

/**
 * Follows the beat of a live input on its sample clock. Only attacks drive it: reading it more often, or
 * supplying smaller blocks of audio, cannot change what it finds later.
 *
 * Two followers hear the same attacks. PlayedBeats goes from note to note and MetricalLevel weighs what the
 * last seconds repeat. Where the music names a level, that one is reported, otherwise the played one.
 */
export class StreamingBeats {
  private played: PlayedBeats;
  private readonly level: MetricalLevel;
  private readonly recent: Pulse[] = [];
  private evidence = 0;
  private playingUntil = -Infinity;
  private askedAt = -Infinity;
  private loudness = 0;
  private heardAt = -Infinity;
  private tracked = false;
  private cached?: {beats: TrackedBeat[]; version: number; grid: BeatGrid; later: BeatGrid; beatsPerBar?: number; forecast: number[]};

  constructor(
    private readonly minBpm: number,
    private readonly maxBpm: number,
    private readonly historySize: number,
    private readonly beatsPerBar?: number,
  ) {
    this.level = new MetricalLevel(minBpm, maxBpm, historySize);
    this.played = this.newFollower();
  }

  private newFollower() {
    // A first pulse needs clear notes or a sign that they come back. The ripples of a chord that is held
    // after the first hit show neither.
    return new PlayedBeats(this.minBpm, this.maxBpm, this.historySize, (from, to) =>
      (from > 0 || this.evidence >= 1 || this.returns()) && this.level.allows(from, to));
  }

  private get heard() { return this.level.steady ? this.level : this.played; }

  private constrain(period: number) {
    return Math.max(60 / this.maxBpm, Math.min(60 / this.minBpm, period));
  }

  /**
   * Hears an attack. A silent room has attacks too, but few of them are clear, and they do not come back
   * like those of music. Until enough speaks for music, the attacks of the last seconds wait, and are
   * then heard together. An `awaited` one is known to be the next beat although it comes late.
   */
  accept(pulse: Pulse, awaited = false) {
    const {recent} = this, {time, aboveFloor = Infinity} = pulse;
    // The evidence wears off within seconds. One loud noise is no music, and one very faint attack
    // between clear notes is no sign that it is over.
    const wear = recent.length ? Math.min(.5, 2 * (time - recent[recent.length - 1].time)) : 0;
    this.evidence = Math.max(0, this.evidence - wear) + Math.max(-1, Math.min(1.5, Math.log2(aboveFloor / CLEAR)));
    this.evidence = Math.max(0, Math.min(6, this.evidence));
    recent.push(pulse);
    while (recent[0].time <= time - 12) recent.shift();
    // Seven beats are enough to hear whether they come back.
    if (this.isMusic(pulse)) this.playingUntil = time + Math.min(12, Math.max(4, 7 * this.heard.period));
    if (time > this.playingUntil) return;
    const unheard = recent.filter(p => p.time > Math.max(this.heardAt, time - 8));
    // Hits that stand out from the ripples of a held chord are heard alone.
    const hits = this.evidence < 1 && standOut(recent);
    const least = hits ? Math.min(...hits.map(p => p.strength)) : .01 * Math.max(...unheard.map(p => p.strength));
    for (const p of unheard) if (p.strength >= least) this.follow(p, awaited && p === pulse);
  }

  private isMusic(pulse: Pulse) {
    const {recent} = this;
    // Between slow clicks the noise goes on, so that three loud ones are enough.
    if (this.evidence >= 2.5 || loud(pulse) && recent.filter(loud).length > 2) return true;
    if (pulse.time <= Math.max(this.playingUntil, this.askedAt + .5)) return false;
    this.askedAt = pulse.time;
    return this.returns();
  }

  // Rapid notes leave no quiet moment to compare with, and a loud chord hides soft hits. But the peaks of
  // noise, about ten a second, come evenly for a dozen at most, its strongest ones do not come at one
  // distance, and nothing in it comes back.
  private returns() {
    let {recent} = this;
    // After the music the room goes on. Strong notes that ended two seconds ago say nothing about it.
    const peak = Math.max(...recent.map(p => p.strength));
    let last = recent.length - 1;
    while (recent[last].strength <= .15 * peak) last--;
    if (recent[recent.length - 1].time - recent[last].time > 2) recent = recent.slice(last + 1);
    return !!(evenRun(recent, 20) || standOut(recent)) || comesBack(recent, this.minBpm, this.maxBpm);
  }

  private follow(pulse: Pulse, awaited: boolean) {
    // The loudness halves in half a second, so that a passage that turns quiet is followed.
    this.loudness *= this.loudness && 2 ** (2 * (this.heardAt - pulse.time));
    this.heardAt = pulse.time;
    // Between the notes the room goes on. What is far weaker than them and no clearer than noise moves no beat.
    const noise = pulse.strength < .04 * this.loudness && (pulse.aboveFloor ?? Infinity) < CLEAR;
    this.loudness = Math.max(this.loudness, pulse.strength);
    if (!noise) this.played.accept(pulse, awaited);
    const from = this.level.accept(pulse, this.played);
    if (from !== undefined && !(this.played.since >= from && this.played.period)) this.played = this.newFollower();
    this.tracked ||= this.heard.beats.length > 0;
  }

  // The periods without an attack after which the pulse is lost. Music that strikes only every fourth beat
  // of its level is still there after three.
  private get horizon() { return this.level.steady ? Math.max(3, this.level.reach + 1) : 3; }

  private grid() {
    const {played, level, heard} = this, {steady} = level, {version} = heard;
    if (this.cached?.beats === heard.beats && this.cached.version === version) return this.cached;
    const evidence = heard.beats.slice(-48);
    const bar = barPhase(evidence, this.beatsPerBar);
    const beats = heard.beats.slice(-this.historySize).map(p => p.time);
    const downbeats = bar && beats.filter((_, i) =>
      (i + evidence.length - beats.length - bar.offset) % bar.stride === 0);
    const pulse = steady ? predictPulse(level.beats, level.beats[0].time, level.period, .4) :
      predictPulse(played.beats, played.forecastStart, played.forecastPeriod || played.period, played.quality);
    const period = this.constrain(pulse.period);
    const grid = new BeatGrid({bpm: 60 / period, beats, downbeats});
    const forecast = [pulse.anchor];
    // Project a triplet slowdown through one missed attack. Hold that
    // second interval for the last prediction. Neither extends the grid.
    const later = !steady && played.forecastPeriod ? this.constrain(period * period / played.period) : 0;
    for (let i = 0; i < this.horizon; i++) {
      const interval = i && later ? later : this.constrain(period + i * pulse.change);
      forecast.push(forecast[i] + interval);
    }
    this.cached = {
      beats: heard.beats, version, grid, beatsPerBar: bar?.stride, forecast,
      later: later && later !== period ? new BeatGrid({bpm: 60 / later, beats, downbeats}) : grid,
    };
    return this.cached;
  }

  /** First future pulse strictly past a scheduling cutoff, within the loss horizon. */
  predictAfter(seconds: number) {
    if (!this.heard.beats.length) return;
    const {forecast} = this.grid();
    for (let i = 1; i < forecast.length; i++) if (forecast[i] > seconds) return forecast[i];
  }

  read(seconds: number) {
    const nextBeat = this.predictAfter(seconds);
    if (nextBeat === undefined) {
      return {seconds, status: this.tracked ? 'lost' as const : 'listening' as const, bpm: 0, confidence: 0};
    }
    const {grid: immediate, later, beatsPerBar, forecast} = this.grid();
    const index = forecast.indexOf(nextBeat) - 1;
    const grid = index ? later : immediate;
    const phase = Math.max(0, (seconds - forecast[index]) / (nextBeat - forecast[index]));
    const distance = index + phase;
    const confidence = this.heard.quality * Math.min(1, (forecast.length - 1 - distance) / 1.75);
    return {seconds, status: 'tracking' as const, bpm: grid.bpm, confidence, grid, beatsPerBar,
      phase, nextBeat};
  }
}
