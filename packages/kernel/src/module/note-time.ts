// When a note is, on the audio clock (DEC-192). A note event names the axis of
// its time: a scheduled one is on the audio clock or the Session's, a live
// one — a key, a pad, a MIDI device — on the page's performance clock, whose
// zero is another. Whoever sets a note's time against the audio clock reads
// it here, and never the number alone.

import {inputClockFor} from '../input-clock';
import type {ModuleSession} from '../session';
import type {NoteEvent} from './note-port';

/** What a note is placed by: the audio context it is heard in, asked for when it is needed, and the Session it may be scheduled on. */
export interface NoteTimeSource {
  audio(): BaseAudioContext;
  readonly session?: ModuleSession | undefined;
}

/**
 * When a note is, on the audio clock: its own time on `audio-context-seconds`;
 * what was heard when the gesture was made on `performance-seconds`; and when
 * the Session comes to it on `session-seconds`, or undefined while the Session
 * is paused and for a place before the one it is about to start from. An axis
 * of another name, and one whose clock is not there, throws a `TypeError`.
 */
export function noteAudioTime(event: Pick<NoteEvent, 'axis' | 'time'>, source: NoteTimeSource): number | undefined {
  if (event.axis === 'audio-context-seconds') return event.time;
  if (event.axis === 'performance-seconds') {
    let context: BaseAudioContext;
    try { context = source.audio(); }
    catch { throw new TypeError('A note on the performance-seconds axis is placed through an audio context, and there is none.'); }
    return inputClockFor(context).timeOfEvent({timeStamp: event.time * 1000});
  }
  if (event.axis === 'session-seconds') {
    const clock = source.session?.clock;
    if (!clock) throw new TypeError('A note on the session-seconds axis is placed through a Session, and there is none.');
    return clock.paused || clock.holding && event.time < clock.state.originPosition ? undefined : clock.timeAt(event.time);
  }
  throw new TypeError(`A note on the ${event.axis} axis cannot be placed on the audio clock: say audio-context-seconds, session-seconds or performance-seconds.`);
}
