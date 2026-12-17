import {createTempoGrid, TempoClock, TransportClock, type TransportClockReader} from '@webmusic/kernel/transport';
import type {BeatGrid} from '../../core/time/BeatGrid';

export type StretchLoop = {readonly start: number; readonly end: number} | null;

/** Absolute context time, unwrapped source seconds and a nominal speed multiplier. */
export interface StretchAnchor {
  readonly time: number;
  readonly position: number;
  readonly rate: number;
  readonly playing: boolean;
  readonly loop: StretchLoop;
}

// Subtracting large absolute context times loses precision on short loops.
// Snap a tiny fraction of a cycle so the boundary sample starts the next pass.
function passes(value: number, start: number, end: number) {
  if (value < start || end <= start) return 0;
  const cycles = (value - start) / (end - start);
  return Math.floor(cycles + Math.max(1e-10, 8 * Number.EPSILON * cycles));
}

export function wrapStretchPosition(position: number, loop: StretchLoop): number {
  if (!loop || position < loop.start) return position;
  return Math.max(loop.start, position - passes(position, loop.start, loop.end) * (loop.end - loop.start));
}

// Count completed loops in beats as well as seconds. An irregular grid's
// interval *after* the loop end need not match the one at its start.
function beatAt(position: number, grid: BeatGrid, loop: StretchLoop): number {
  if (!loop) return grid.secondsToBeat(position);
  const count = passes(position, loop.start, loop.end);
  if (!count) return grid.secondsToBeat(position);
  const span = grid.secondsToBeat(loop.end) - grid.secondsToBeat(loop.start);
  const local = Math.max(loop.start, position - count * (loop.end - loop.start));
  return grid.secondsToBeat(local) + count * span;
}

/** Shared by the processor and host. No allocations or accumulated block deltas. */
export function stretchPosition(anchor: StretchAnchor, time: number, grid?: BeatGrid): number {
  if (!anchor.playing || time <= anchor.time) return anchor.position;
  const elapsed = (time - anchor.time) * anchor.rate;
  if (!grid) return anchor.position + elapsed;
  const loop = anchor.loop;
  const beat = beatAt(anchor.position, grid, loop) + elapsed / grid.secondsPerBeat();
  if (!loop) return grid.beatToSeconds(beat);
  const start = grid.secondsToBeat(loop.start), end = grid.secondsToBeat(loop.end);
  const count = passes(beat, start, end);
  const local = count ? Math.max(start, beat - count * (end - start)) : beat;
  return grid.beatToSeconds(local) + count * (loop.end - loop.start);
}

function latency(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function deviceLatency(context: BaseAudioContext, now: number): number {
  const device = context as AudioContext;
  try {
    const stamp = device.getOutputTimestamp?.();
    const at = stamp?.contextTime;
    // Before the first render some devices return an all-zero timestamp.
    if (at !== undefined && at >= 0 && at <= now && (at > 0 || (stamp.performanceTime ?? 0) > 0)) return now - at;
  } catch {
    // The estimate is also useful while the output device is changing.
  }
  return latency(device.baseLatency) + latency(device.outputLatency);
}

/**
 * The Kernel clock runs in nominal seconds (beat index × nominal beat length).
 * The reader translates those units to source seconds. Device delay affects
 * only audibleSeconds and never changes when a source is scheduled.
 */
export class StretchClock {
  private readonly nominal = new TransportClock();
  private anchor: StretchAnchor = {time: 0, position: 0, rate: 1, playing: false, loop: null};
  private readonly history = [{at: 0, anchor: this.anchor}];
  readonly reader: TransportClockReader;
  readonly tempoClock?: TempoClock;

  constructor(private readonly context: BaseAudioContext, private readonly duration: number, private readonly grid?: BeatGrid) {
    const {nominal} = this;
    if (grid) {
      nominal.seekTo(this.axis(0, null), 0);
      const downbeat = grid.downbeats?.[0] ?? grid.beats[0];
      this.tempoClock = new TempoClock(nominal, createTempoGrid({bpm: grid.bpm, anchor: this.axis(downbeat, null)}));
    }
    const origin = () => this.anchor.position;
    this.reader = Object.freeze({
      get state() { return {...nominal.state, originPosition: origin()}; },
      get rate() { return nominal.rate; },
      get holding() { return nominal.holding; },
      get paused() { return nominal.paused; },
      positionAt: (time: number) => stretchPosition(this.anchor, time, grid),
      timeAt: (position: number) => nominal.timeAt(this.axis(position, this.anchor.loop)),
    });
  }

  private axis(position: number, loop: StretchLoop) {
    return this.grid ? beatAt(position, this.grid, loop) * this.grid.secondsPerBeat() : position;
  }

  commit(anchor: StretchAnchor): void {
    const now = this.context.currentTime;
    const position = this.axis(anchor.position, anchor.loop);
    this.nominal.setRate(anchor.rate, anchor.time);
    if (anchor.playing) this.nominal.startAt(anchor.time, position);
    else {
      this.nominal.pause(anchor.time);
      this.nominal.seekTo(position, anchor.time);
    }
    this.anchor = {...anchor, loop: anchor.loop && {...anchor.loop}};
    // Several changes can land in the same render quantum. Retain only the
    // last one at that instant, plus enough history to cover queued output.
    const history = this.history;
    if (history[history.length - 1].at === now) history.pop();
    history.push({at: now, anchor: this.anchor});
    const cutoff = now - Math.max(1, deviceLatency(this.context, now));
    while (history.length > 2048 || history.length > 1 && history[1].at <= cutoff) history.shift();
  }

  private display(anchor: StretchAnchor, time: number): number {
    const position = stretchPosition(anchor, time, this.grid);
    return Math.max(0, Math.min(this.duration, wrapStretchPosition(position, anchor.loop)));
  }

  get currentTime(): number { return this.display(this.anchor, this.context.currentTime); }
  get latencySeconds(): number { return deviceLatency(this.context, this.context.currentTime); }

  get audibleSeconds(): number {
    const now = this.context.currentTime;
    const heard = Math.max(0, now - deviceLatency(this.context, now));
    let i = this.history.length - 1;
    while (i > 0 && this.history[i].at > heard) i--;
    return this.display(this.history[i].anchor, heard);
  }
}
