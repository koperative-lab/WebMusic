import type {NoteEvent} from '@webmusic/kernel/module';
import type {Score} from '../../core';
import {recorderNow, SCORE_RECORDER_VOICE, type RecordedNote} from '../core/record';

/** Detail payload of `webscore:recorded`. */
export interface ScoreRecorderRecordedDetail {
  score: Score;
}

type Clock = () => number;

interface Press { readonly midi: number; readonly velocity: number; readonly start: number }

/**
 * DOM-free note-pairing model for one recording take. It owns no event
 * listeners, audio monitoring, playback, file downloads, or presenter state.
 */
export class ScoreRecorderSession {
  private notes: RecordedNote[] | null = null;
  /** What is held, oldest first: under the name a press was given, or under its pitch, a number. */
  private readonly presses = new Map<string | symbol | number, Press[]>();
  private startedAt = 0;

  constructor(private readonly clock: Clock = recorderNow) {}

  get active(): boolean {
    return this.notes != null;
  }

  get noteCount(): number {
    return this.notes?.length ?? 0;
  }

  start(): void {
    this.notes = [];
    this.presses.clear();
    this.startedAt = this.clock();
  }

  /**
   * Capture a press/release and report when it completed a recorded note. A
   * release ends the oldest press of its pitch. Where a press was given an
   * `occurrence`, the release with the same one ends it, whatever else is held.
   */
  capture(midi: number, velocity: number, on: boolean, occurrence?: string | symbol): boolean {
    if (!this.notes) return false;
    if (on) {
      const held = this.presses.get(occurrence ?? midi) ?? [];
      held.push({midi, velocity, start: this.clock()});
      this.presses.set(occurrence ?? midi, held);
      return false;
    }
    const press = this.lift(occurrence ?? midi);
    if (!press) return false;
    this.notes.push({
      voice: SCORE_RECORDER_VOICE,
      midi: press.midi,
      velocity: press.velocity,
      onsetSec: press.start - this.startedAt,
      durationSec: Math.max(0.02, this.clock() - press.start),
    });
    return true;
  }

  /** Take back the press of `occurrence`, which is no note of the take after all, and leave what else is held. Returns whether it was held. */
  withdraw(occurrence: string | symbol): boolean {
    return this.lift(occurrence) !== undefined;
  }

  private lift(name: string | symbol | number): Press | undefined {
    const held = this.presses.get(name), press = held?.shift();
    if (!held?.length) this.presses.delete(name);
    return press;
  }

  /** Discard unmatched presses, preserving completed notes and the take's start time. */
  discardPending(): void {
    this.presses.clear();
  }

  /** Finish an active take; returns null when the session was not armed. */
  finish(): RecordedNote[] | null {
    if (!this.notes) return null;
    const completed = this.notes;
    this.notes = null;
    this.discardPending();
    return completed;
  }

  cancel(): void {
    this.notes = null;
    this.discardPending();
  }
}

/**
 * What note ports play into a take. Two ports may name their occurrences alike,
 * so a press has a name of its own in the take.
 */
export class PortPresses {
  private readonly held = new WeakMap<object, Map<string, symbol>>();

  constructor(private readonly recorder: ScoreRecorderSession) {}

  /**
   * Take in a gate change of `port`, and report when it completed a recorded
   * note. A `cancel` takes back its own press alone: the source withdrew a note
   * it had given ahead, or it goes, and then cancels each one it holds.
   */
  accept(event: NoteEvent, port: object = this): boolean {
    const held = this.held.get(port) ?? new Map<string, symbol>(), key = `${event.sourceId}\0${event.occurrenceId}`;
    const midi = Math.round(event.pitch.midi);
    if (event.gate === 'on') {
      const press = Symbol(event.occurrenceId);
      this.held.set(port, held.set(key, press));
      return this.recorder.capture(midi, Math.max(1, Math.round(event.velocity * 127)), true, press);
    }
    const press = held.get(key);
    if (!press) return false;
    held.delete(key);
    if (event.gate === 'off') return this.recorder.capture(midi, 0, false, press);
    this.recorder.withdraw(press);
    return false;
  }

  /** Nothing comes from `port` any more: take back what it holds. */
  release(port: object): void {
    for (const press of this.held.get(port)?.values() ?? []) this.recorder.withdraw(press);
    this.held.delete(port);
  }
}
