import {createTempoGrid, MAX_TEMPO_GRID_BEATS_PER_BAR, type TempoGrid} from '@webmusic/kernel/transport';
import type {BeatGrid} from '../../core/time/BeatGrid';

// Both grids are immutable. Reading the player clock repeatedly should not
// rescan a long recording's downbeats on every animation frame.
const grids = new WeakMap<BeatGrid, TempoGrid>();

/** Project clip markers onto Kernel's constant grid in source seconds. */
export function clipTempoGrid(grid: BeatGrid): TempoGrid {
  const cached = grids.get(grid);
  if (cached) return cached;
  const {bpm, beats, downbeats} = grid;
  const anchor = downbeats?.[0] ?? beats[0];
  let beatsPerBar: number | undefined;
  if (downbeats && downbeats.length >= 2) {
    // Downbeats are an exact, ordered subset of beats. Count marker indices
    // so timing variations and a pickup cannot alter the inferred meter.
    const first = grid.secondsToBeat(anchor);
    const span = grid.secondsToBeat(downbeats[1]) - first;
    if (span <= MAX_TEMPO_GRID_BEATS_PER_BAR &&
        downbeats.every((time, i) => beats[first + i * span] === time)) {
      beatsPerBar = span;
    }
  }
  const result = createTempoGrid({bpm, anchor, beatsPerBar});
  grids.set(grid, result);
  return result;
}
