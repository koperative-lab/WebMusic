import type {Score} from '../../../core';
import {notesToScore, type RecordToScoreOptions} from '../../core/record';

/** The gate, in seconds, of a note that is held until it is released. */
export const HELD_SECONDS = 3600;

/** Tells a take when a note ended, or, without a time, that it was taken back before it sounded. */
export type CapturedNoteEnd = (endTime?: number) => void;

interface CapturedNote {
  readonly voice: string;
  readonly midi: number;
  readonly velocity: number;
  /** Audio-clock time of its attack. */
  readonly time: number;
  /** The length it was given. */
  readonly gate: number;
  /** When it was let go. */
  endTime?: number;
}

/** Captures fired notes independently from playback and audio-graph state. */
export class InteractivePerformanceRecorder {
  private notes?: CapturedNote[];

  start(): void {
    this.notes = [];
  }

  get active(): boolean {
    return this.notes != null;
  }

  capture(
    voice: string,
    midi: number,
    velocity: number,
    time: number,
    durationSeconds: number,
  ): CapturedNoteEnd | undefined {
    const notes = this.notes;
    if (!notes) return undefined;
    const note: CapturedNote = {voice, midi, velocity, time, gate: durationSeconds};
    notes.push(note);
    return (endTime) => {
      if (endTime === undefined) notes.splice(notes.indexOf(note), 1);
      else note.endTime = endTime;
    };
  }

  /** The take as a Score, in the order of the attacks and each note as long as it sounded: until `now` where it still does. */
  stop(options: RecordToScoreOptions = {}, now?: number): Score {
    const notes = [...this.notes ?? []].sort((a, b) => a.time - b.time)
      // Of a held note that is still to sound there is nothing yet. Any other keeps the length it was given.
      .filter(({time, gate, endTime}) => endTime !== undefined || now === undefined || now > time || gate < HELD_SECONDS);
    const score = notesToScore(notes.map(({voice, midi, velocity, time, gate, endTime}) => {
      const end = endTime ?? (now !== undefined && now > time ? now : Infinity);
      return {voice, midi, velocity, onsetSec: time - notes[0]!.time, durationSec: Math.max(0, Math.min(gate, end - time))};
    }), options);
    // Not before: a conversion that fails leaves the take to be asked for again.
    this.reset();
    return score;
  }

  reset(): void {
    this.notes = undefined;
  }
}
