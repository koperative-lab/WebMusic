import {BeatGrid} from '../../core/time/BeatGrid';
import type {StreamingBeats} from '../core/streaming-beats';
import type {Pulse} from '../core/tempo-onsets';
import type {TempoTrackerSnapshot} from './tempo-tracker';

/** An input that begins or comes back sets in at once, which is heard as an attack. */
const SPLICE_SECONDS = .15;
/** The onset stage tells of an attack this much later. */
const DETECTION_SECONDS = .1;
/** Less than a performer's own liberties. A change of speakers pauses the context this long. */
const SLIGHT_SECONDS = .04;
/** The follower gives its pulse up three periods after the last attack. So many after its last beat it still has it for sure. */
const REACH = 2.93;
/** So far from the forecast an attack can still be its beat. */
const tolerance = (period: number) => Math.min(.07, period / 6);

interface Pause {
  /** Input times at which the clock stood still and from which it goes on. Until the beat is found again another pause prolongs this one. */
  from: number;
  to: number;
  /** The lead of the wall clock until then. */
  lead: number;
  /** Set once the clock runs again: whether the input went on, as before a microphone, or may have stood still too. */
  live?: boolean;
  /** Attacks since then, until one of them shows where the beat is. */
  held: Pulse[];
}

/**
 * The beats of an input whose clock stops while its context is suspended. The
 * performer goes on: on the time of the follower a pause is a rest, and what it
 * finds is told on the input clock. An attack has to confirm the beat before it
 * is predicted again.
 */
export class InputBeats {
  /** How far the time of the follower is ahead of the input clock, between which input times. */
  private readonly parts = [{from: -Infinity, to: Infinity, offset: 0}];
  /** Attacks that the follower was told of early, on its time: the beat before each, where it was put, and by how much too early. */
  private readonly early: {after: number; to: number; by: number}[] = [];
  /** The last leads of the wall clock over the input clock. Each is read at any point of a render block: the least counts. */
  private leads: number[] = [];
  private pause?: Pause;
  /** The input times between which nothing counts as an attack, for it sets in there. */
  private splice: {from: number; to: number};
  /** The attacks of the last two seconds that the follower was told of, on its time. */
  private readonly told: {time: number; strength: number}[] = [];
  private confirmedFrom = -Infinity;
  private source?: BeatGrid;
  private grid?: BeatGrid;

  /** `begin` is the input time from which the follower hears it. */
  constructor(private readonly follower: StreamingBeats, begin = 0) { this.splice = {from: -Infinity, to: begin + SPLICE_SECONDS}; }

  private get offset() { return this.parts[this.parts.length - 1].offset; }

  /** Note by how many seconds the wall clock is ahead of the input clock, which has to be running. */
  sync(lead: number) {
    this.leads.push(lead);
    if (this.leads.length > 16) this.leads.shift();
  }

  /** The clock stood still at this input time, or at an unknown one between the two. */
  suspend(from: number, to = from) {
    // Without a report until now the lead is infinite, and no pause is long.
    const {pause, splice} = this;
    this.pause = {from: pause?.from ?? from, to, lead: pause?.lead ?? Math.min(...this.leads), held: []};
    this.leads = [];
    // Soon after another pause, what came since does not count either.
    this.splice = {from: pause || from < splice.to ? splice.from : from, to: to + SPLICE_SECONDS};
  }

  /**
   * `begin` is the input time from which it is heard again. False if a live input was away
   * for longer than the forecast or, before there is one, for longer than `patience`.
   */
  resume(live: boolean, lead: number, patience: number, begin: number) {
    const {pause, offset, follower} = this;
    if (!pause) return true;
    pause.live = live;
    this.splice.to = begin + SPLICE_SECONDS;
    const gap = lead - pause.lead, at = pause.from + offset, {grid, bpm} = follower.read(at);
    if (!live || !grid) return !live || gap < patience;
    // A beat that was due just before the pause is told of only now if it was played. The forecast then reaches a beat further.
    const period = 60 / bpm, due = follower.predictAfter(at - DETECTION_SECONDS - tolerance(period));
    const more = due !== undefined && due < at + tolerance(period) ? period : 0;
    return follower.predictAfter(begin + offset + gap - more) !== undefined;
  }

  accept(pulse: Pulse) {
    const {splice, parts} = this;
    if (pulse.time >= splice.to && this.pause) this.pause.held.push(pulse);
    else if (pulse.time >= splice.to || pulse.time < splice.from) {
      // An attack is told of late, one shortly before a pause only after it has begun.
      let i = parts.length - 1;
      while (parts[i].from > pulse.time) i--;
      this.tell(pulse, pulse.time + parts[i].offset);
    }
  }

  private tell(pulse: Pulse, time: number) {
    const {told} = this;
    told.push({time, strength: pulse.strength});
    while (told[0].time < time - 2) told.shift();
    this.follower.accept({...pulse, time});
  }

  /** A noise of the room, beside what was played before the pause. The follower itself looks back two seconds only. */
  private faint({strength}: Pulse) { return this.told.some(last => strength < .1 * last.strength); }

  // The performer has gone on to where the pause leads the forecast, or the
  // input stood still as well. Of a live one the first attack in its place
  // tells. Of any other hear a whole beat and go by its strongest attack,
  // with less weight on one that fits neither. Whole beats beyond the
  // forecast are left out: the more of them, the less the tempo tells.
  private place(pause: Pause, seconds: number) {
    const {follower, offset} = this, gap = Math.max(0, Math.min(...this.leads) - pause.lead), passed = offset + gap;
    const usual = pause.live ? passed : offset;
    if (gap < SLIGHT_SECONDS) return this.settle(pause, usual, undefined, this.confirmedFrom);
    // The forecast counts from the last attack before the pause, which may still have to be told of.
    if (seconds < pause.to + DETECTION_SECONDS) return;
    const beats: number[] = [];
    for (let beat = follower.predictAfter(-Infinity); beat !== undefined && beats.length < 8; beat = follower.predictAfter(beat)) beats.push(beat);
    const period = beats[1] - beats[0] || 0, near = tolerance(period), late = near + DETECTION_SECONDS;
    if (!pause.live && seconds <= this.splice.to + period + late) return;
    let found: {pulse: Pulse; shift: number; fits: boolean; beyond: number} | undefined, strongest = 0;
    for (const pulse of pause.held) for (const beat of beats) {
      // Takes over the time of the attack. The way of a resumed input can be longer than it was.
      const shift = beat - pulse.time, beyond = pause.live ? 0 : Math.max(0, Math.round((passed - shift) / period));
      const error = Math.abs(passed - beyond * period - shift), fits = error <= near;
      const stood = !pause.live && Math.abs(shift - offset) <= near / 2;
      if ((pause.live ? !fits : shift < offset && !stood) || this.faint(pulse)) continue;
      const weight = pulse.strength / (stood ? 1 : fits ? Math.min(4, 1 + beyond / 5) : 4 + 4 * error);
      if (weight < strongest) continue;
      strongest = weight;
      // A stronger one a beat further beyond bears out the first.
      if (fits && found?.fits && beyond > found.beyond) continue;
      found = {pulse, shift, fits, beyond};
    }
    if (found) this.settle(pause, found.shift, found.pulse);
    else if (follower.predictAfter(seconds + usual - late) === undefined) this.settle(pause, usual);
  }

  private settle({from, to, held}: Pause, offset: number, found?: Pulse, confirmedFrom = to + offset) {
    const {follower, parts} = this;
    this.pause = undefined;
    this.confirmedFrom = confirmedFrom;
    if (offset !== this.offset) {
      parts[parts.length - 1].to = from;
      parts.push({from: to, to: Infinity, offset});
    }
    for (const pulse of held) {
      if (found && this.faint(pulse)) continue;
      let time = pulse.time + offset;
      const {grid} = follower.read(-Infinity);
      if (found && grid) {
        // At the third beat of the forecast some milliseconds would decide whether
        // the pulse goes on. The follower is told of the attack there early, and
        // not of anything just before it.
        const after = grid.beats[grid.beats.length - 1], by = time - after - REACH * 60 / grid.bpm;
        if (by > 0 && pulse !== found) continue;
        if (by > 0) this.early.push({after, to: time -= by, by});
      }
      this.tell(pulse, time);
    }
  }

  /** The state after the attacks up to this input time, without a prediction while it waits to be confirmed. */
  read(seconds: number): TempoTrackerSnapshot {
    if (this.pause?.live !== undefined && this.leads.length) this.place(this.pause, seconds);
    const {offset, pause} = this;
    const state = this.follower.read((pause ? pause.from : seconds) + offset);
    if (!state.grid) return {...state, seconds};
    const {status, bpm, beatsPerBar, nextBeat} = state, grid = this.onInput(state.grid);
    if (state.grid.beats[state.grid.beats.length - 1] >= this.confirmedFrom) this.confirmedFrom = -Infinity;
    if (pause || this.confirmedFrom > -Infinity) return {seconds, status, bpm, confidence: 0, grid, beatsPerBar};
    return {...state, seconds, grid, nextBeat: nextBeat - offset};
  }

  /** First predicted beat strictly past a scheduling cutoff in input seconds. */
  predictAfter(seconds: number) {
    if (this.pause || this.confirmedFrom > -Infinity) return;
    const beat = this.follower.predictAfter(seconds + this.offset);
    return beat === undefined ? undefined : beat - this.offset;
  }

  // One result for each grid of the follower: the dates of its beats are kept
  // by it. A beat that fell into a pause was not heard and has no input time.
  // What was filled in before an early attack is early in proportion.
  private onInput(source: BeatGrid) {
    const {parts} = this;
    if (parts.length === 1 && !this.early.length) return source;
    if (source === this.source) return this.grid;
    const beats: number[] = [], downbeats: number[] = [], bars = new Set(source.downbeats);
    let i = 0;
    for (const heard of source.beats) {
      const early = this.early.find(({after, to}) => heard > after && heard <= to);
      const beat = early ? heard + early.by * (heard - early.after) / (early.to - early.after) : heard;
      while (beat >= parts[i].to + parts[i].offset) i++;
      const time = beat - parts[i].offset;
      if (time < parts[i].from) continue;
      beats.push(time);
      if (bars.has(heard)) downbeats.push(time);
    }
    this.source = source;
    this.grid = beats.length ? new BeatGrid({bpm: source.bpm, beats, downbeats: downbeats.length ? downbeats : undefined}) : undefined;
    return this.grid;
  }
}
