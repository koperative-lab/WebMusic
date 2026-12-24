import {loopIterationAt, TempoClock, TransportClock, type TransportClockReader} from '@webmusic/kernel/transport';
import type {BeatGrid} from '../../core/time/BeatGrid';
import {deviceLatency} from '../../core/time/output-latency';
import {clipTempoGrid} from './clip-tempo-grid';

export type StretchLoop = {readonly start: number; readonly end: number} | null;

/** Absolute context time, unwrapped source seconds and a nominal speed multiplier. */
export interface StretchAnchor {
  readonly time: number;
  readonly position: number;
  readonly rate: number;
  readonly playing: boolean;
  readonly loop: StretchLoop;
  /** Session positions already map to source seconds, even on an irregular grid. */
  readonly session?: boolean;
}

export function wrapStretchPosition(position: number, loop: StretchLoop): number {
  if (!loop || position < loop.start) return position;
  return Math.max(loop.start, position - loopIterationAt(position, loop.start, loop.end) * (loop.end - loop.start));
}

// Count completed loops in beats as well as seconds. An irregular grid's
// interval *after* the loop end need not match the one at its start.
function beatAt(position: number, grid: BeatGrid, loop: StretchLoop): number {
  if (!loop) return grid.secondsToBeat(position);
  const count = loopIterationAt(position, loop.start, loop.end);
  if (!count) return grid.secondsToBeat(position);
  const span = grid.secondsToBeat(loop.end) - grid.secondsToBeat(loop.start);
  const local = Math.max(loop.start, position - count * (loop.end - loop.start));
  return grid.secondsToBeat(local) + count * span;
}

/** Shared by the processor and host. No allocations or accumulated block deltas. */
export function stretchPosition(anchor: StretchAnchor, time: number, grid?: BeatGrid): number {
  if (!anchor.playing || time <= anchor.time) return anchor.position;
  const elapsed = (time - anchor.time) * anchor.rate;
  if (!grid || anchor.session) return anchor.position + elapsed;
  const loop = anchor.loop;
  const beat = beatAt(anchor.position, grid, loop) + elapsed / grid.secondsPerBeat();
  if (!loop) return grid.beatToSeconds(beat);
  const start = grid.secondsToBeat(loop.start), end = grid.secondsToBeat(loop.end);
  const count = loopIterationAt(beat, start, end);
  const local = count ? Math.max(start, beat - count * (end - start)) : beat;
  return grid.beatToSeconds(local) + count * (loop.end - loop.start);
}

/** The context time at which the transport reaches unwrapped source seconds. The inverse of `stretchPosition`. */
export function stretchTime(anchor: StretchAnchor, position: number, grid?: BeatGrid): number {
  const {loop, rate, time} = anchor;
  const seconds = !grid || anchor.session ? position - anchor.position
    : (beatAt(position, grid, loop) - beatAt(anchor.position, grid, loop)) * grid.secondsPerBeat();
  return time + seconds / rate;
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
      const tempo = clipTempoGrid(grid);
      this.tempoClock = new TempoClock(nominal, {...tempo, anchor: this.axis(tempo.anchor, null)});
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
    // The local clock stays parked while the Session is the writer. Only
    // the output-delay history needs a copy of its successive anchors.
    if (anchor.session) return this.record(anchor);
    const position = this.axis(anchor.position, anchor.loop);
    this.nominal.setRate(anchor.rate, anchor.time);
    if (anchor.playing) this.nominal.startAt(anchor.time, position);
    else {
      this.nominal.pause(anchor.time);
      this.nominal.seekTo(position, anchor.time);
    }
    this.anchor = {...anchor, loop: anchor.loop && {...anchor.loop}};
    this.record(this.anchor);
  }

  private record(anchor: StretchAnchor) {
    const now = this.context.currentTime;
    // Several changes can land in the same render quantum. Retain only the
    // last one at that instant, plus enough history to cover queued output.
    const history = this.history;
    if (history[history.length - 1].at === now) history.pop();
    history.push({at: now, anchor});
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
