// A score region played (DEC-145): Score's part of an arrangement. The notes
// of a score between a region's offset and its end are played through a
// synth at their clock times — from some way into the region when the
// Session joins it part-way — and a note still under way at the region's
// end is cut there. Letting it go releases what sounds and cancels the rest.
//
// Ownership: the returned stop function owns the notes it started; the
// synth and the score are borrowed.

import type {Score} from '../../core';
import type {HeadlessSynth} from './audio-contracts';
import {ScoreTimeline} from './score-timeline';

/** One sounding of a part of a score, in clock seconds: when it starts, how far in, how long, how loud and how fast. `playScoreRegion` plays it. */
export interface ScoreRegionPlay {
  readonly when: number;
  readonly from: number;
  readonly duration: number;
  /** Where the region starts in the score, in its seconds. */
  readonly offset: number;
  readonly gain: number;
  readonly rate?: number;
}

const timelines = new WeakMap<Score, ScoreTimeline>();

/** Play `region` of `score` on `synth`; returns what stops it at once. */
export function playScoreRegion(synth: HeadlessSynth, score: Score, region: ScoreRegionPlay): () => void {
  let timeline = timelines.get(score);
  if (!timeline) { timeline = new ScoreTimeline(score); timelines.set(score, timeline); }
  const rate = region.rate && region.rate > 0 ? region.rate : 1;
  const from = region.offset + region.from, to = region.offset + region.duration;
  const given: {readonly midi: number; readonly onset: number; readonly handle: unknown}[] = [];
  const letGo = (midi: number, handle: unknown, time: number): void => {
    if (handle != null && synth.noteOffById) synth.noteOffById(handle, time);
    else synth.noteOff?.(midi, time);
  };
  for (const note of timeline.prepare()) {
    if (note.end <= from || note.start >= to) continue;
    const start = Math.max(note.start, from);
    const end = Math.min(note.end, to);
    const time = region.when + (start - from) / rate;
    const velocity = Math.min(127, Math.max(0, note.velocity * region.gain));
    const length = (end - start) / rate;
    try {
      const handle = synth.noteOn(note.midi, velocity, time, length);
      given.push({midi: note.midi, onset: time, handle});
      // Not every synth ends a note by its length.
      if (!synth.supportsScheduledDuration) letGo(note.midi, handle, time + length);
    } catch { /* A synth that refuses one note plays the rest. */ }
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    for (const {midi, onset, handle} of given) {
      try {
        if (handle != null && synth.supportsScheduledCancellation && synth.cancelScheduledNote) synth.cancelScheduledNote(handle, 0);
        else {
          letGo(midi, handle, 0);
          // A synth that knows its notes only by pitch takes none back: one still to come is let go as it starts.
          if (handle == null) letGo(midi, handle, onset);
        }
      } catch { /* Already ended. */ }
    }
  };
}
