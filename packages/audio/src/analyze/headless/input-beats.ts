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

interface Pause {
  /** Input time at which the clock stood still, and the lead of the wall clock until then. */
  at: number;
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
  /** How far the time of the follower is ahead of the input clock, by input time. */
  private readonly parts = [{from: -Infinity, offset: 0}];
  /** Attacks that the follower was told of early, on its time: the beat before each, where it was put, and by how much too early. */
  private readonly early: {after: number; to: number; by: number}[] = [];
  /** The last leads of the wall clock over the input clock. Each is read at any point of a render block: the least counts. */
  private leads: number[] = [];
  private pause?: Pause;
  private attacksFrom: number;
  private confirmedFrom = -Infinity;
  private source?: BeatGrid;
  private grid?: BeatGrid;

  /** `begin` is the input time from which the follower hears it. */
  constructor(private readonly follower: StreamingBeats, begin = 0) { this.attacksFrom = begin + SPLICE_SECONDS; }

  private get offset() { return this.parts[this.parts.length - 1].offset; }

  /** Note by how many seconds the wall clock is ahead of the input clock, which has to be running. */
  sync(lead: number) {
    this.leads.push(lead);
    if (this.leads.length > 16) this.leads.shift();
  }

  suspend(at: number) {
    // Without a report until now the lead is infinite, and no pause is long.
    this.pause = {at, lead: this.pause?.lead ?? Math.min(...this.leads), held: []};
    this.leads = [];
    this.attacksFrom = at + SPLICE_SECONDS;
  }

  /**
   * `begin` is the input time from which it is heard again. False if a live input was away
   * for longer than the forecast or, before there is one, for longer than `patience`.
   */
  resume(live: boolean, lead: number, patience: number, begin: number) {
    const {pause, offset, follower} = this;
    if (!pause) return true;
    pause.live = live;
    this.attacksFrom = begin + SPLICE_SECONDS;
    const time = pause.at + offset, gap = lead - pause.lead;
    return !live || (follower.read(time).grid ? follower.predictAfter(time + gap) !== undefined : gap < patience);
  }

  accept(pulse: Pulse) {
    if (pulse.time < this.attacksFrom) return;
    if (this.pause) this.pause.held.push(pulse);
    else this.follower.accept({...pulse, time: pulse.time + this.offset});
  }

  // The performer has gone on to where the pause leads the forecast, or the
  // input stood still as well. Of a live one the first attack in its place
  // tells. Of any other hear a whole beat and go by its strongest attack,
  // with less weight on one that fits neither. Whole beats beyond the
  // forecast are left out: the more of them, the less the tempo tells.
  private place(pause: Pause, seconds: number) {
    const {follower, offset} = this, gap = Math.max(0, Math.min(...this.leads) - pause.lead), passed = offset + gap;
    const usual = pause.live ? passed : offset;
    if (gap < SLIGHT_SECONDS) return this.settle(pause, usual, undefined, this.confirmedFrom);
    const beats: number[] = [];
    for (let beat = follower.predictAfter(-Infinity); beat !== undefined && beats.length < 8; beat = follower.predictAfter(beat)) beats.push(beat);
    const period = beats[1] - beats[0] || 0, tolerance = Math.min(.07, period / 6), late = tolerance + DETECTION_SECONDS;
    if (!pause.live && seconds <= this.attacksFrom + period + late) return;
    let found: {pulse: Pulse; shift: number; fits: boolean; beyond: number} | undefined, strongest = 0;
    for (const pulse of pause.held) for (const beat of beats) {
      // Takes over the time of the attack. The way of a resumed input can be longer than it was.
      const shift = beat - pulse.time, beyond = pause.live ? 0 : Math.max(0, Math.round((passed - shift) / period));
      const error = Math.abs(passed - beyond * period - shift), fits = error <= tolerance;
      const stood = !pause.live && Math.abs(shift - offset) <= tolerance / 2;
      if (pause.live ? !fits : shift < offset && !stood) continue;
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

  private settle({at, held}: Pause, offset: number, found?: Pulse, confirmedFrom = at + offset) {
    const {follower} = this;
    this.pause = undefined;
    this.confirmedFrom = confirmedFrom;
    if (offset !== this.offset) this.parts.push({from: at, offset});
    for (const pulse of held) {
      let time = pulse.time + offset;
      const {grid} = follower.read(-Infinity);
      if (pulse === found && grid) {
        // At the third beat of the forecast some milliseconds would decide whether
        // the pulse goes on. The follower is told of an attack there early.
        const after = grid.beats[grid.beats.length - 1], by = time - after - REACH * 60 / grid.bpm;
        if (by > 0) this.early.push({after, to: time -= by, by});
      }
      follower.accept({...pulse, time});
    }
  }

  /** The state after the attacks up to this input time, without a prediction while it waits to be confirmed. */
  read(seconds: number): TempoTrackerSnapshot {
    if (this.pause?.live !== undefined && this.leads.length) this.place(this.pause, seconds);
    const {offset, pause} = this;
    const state = this.follower.read((pause ? pause.at : seconds) + offset);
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
      while (i + 1 < parts.length && beat >= parts[i + 1].from + Math.max(parts[i].offset, parts[i + 1].offset)) i++;
      const time = beat - parts[i].offset;
      if (i + 1 < parts.length && time >= parts[i + 1].from) continue;
      beats.push(time);
      if (bars.has(heard)) downbeats.push(time);
    }
    this.source = source;
    this.grid = beats.length ? new BeatGrid({bpm: source.bpm, beats, downbeats: downbeats.length ? downbeats : undefined}) : undefined;
    return this.grid;
  }
}
