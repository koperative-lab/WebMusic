// ============================================================================
// createLiveNoteView — the notes heard in the last seconds, for a drawing that
// scrolls as they are played (DEC-170).
//
// It keeps each occurrence's start and, once released, its end, on whatever
// clock the caller stamps them with, and drops what has left the window. It
// reads no clock and draws nothing: `<score-live>` stamps notes with its
// window's clock and paints a snapshot each frame.
// ============================================================================

/** One occurrence in the window: when it began and, once released, when it ended. */
export interface LiveNote {
  /** MIDI pitch, an integer in 0–127. */
  readonly midi: number;
  /** Seconds on the caller's clock. */
  readonly start: number;
  /** Seconds on the caller's clock; absent while the note is held. */
  readonly end?: number;
}

/** What a drawing of the window needs at one instant. */
export interface LiveNoteSnapshot {
  /** Where the window ends: the time asked for, or the latest note if that is later. */
  readonly now: number;
  /** How many seconds the window spans, ending at `now`. */
  readonly windowSeconds: number;
  /** Every occurrence that sounds inside the window, in the order it began. */
  readonly notes: readonly LiveNote[];
  /** MIDI pitches held now, ascending, one entry per occurrence. */
  readonly held: readonly number[];
  /** Lowest and highest MIDI pitch since the view began or was cleared; absent before any note. */
  readonly lowest?: number;
  readonly highest?: number;
}

/** How much of what has been played `createLiveNoteView` keeps. */
export interface LiveNoteViewOptions {
  /** Seconds of history kept. Defaults to 5; at least 0.5. */
  windowSeconds?: number;
}

/** Notes heard in a sliding window, independent of any drawing. */
export interface LiveNoteView {
  readonly windowSeconds: number;
  /** Change how much history is kept; notes already dropped do not return. */
  setWindowSeconds(seconds: number): void;
  /** Begin an occurrence of `midi` at `time`. Pitches outside 0–127 or not integers are ignored. */
  noteOn(midi: number, time: number): void;
  /** End the earliest held occurrence of `midi` at `time`; a release with none held is ignored. */
  noteOff(midi: number, time: number): void;
  /** End every held occurrence at `time`, keeping them in the window: a stop or a seek. */
  releaseAll(time: number): void;
  /** Forget every note and the pitch range: a new source. */
  clear(): void;
  /** The window ending at `now`, dropping what has left it. */
  snapshot(now: number): LiveNoteSnapshot;
}

const DEFAULT_WINDOW_SECONDS = 5;
const MIN_WINDOW_SECONDS = 0.5;

interface MutableNote {
  midi: number;
  start: number;
  end?: number;
}

function windowOf(seconds: number | undefined): number {
  return Number.isFinite(seconds) ? Math.max(MIN_WINDOW_SECONDS, seconds!) : DEFAULT_WINDOW_SECONDS;
}

/** Create a live note window with no notes. */
export function createLiveNoteView(options: LiveNoteViewOptions = {}): LiveNoteView {
  let windowSeconds = windowOf(options.windowSeconds);
  /** In the order each began; held ones have no end. */
  let notes: MutableNote[] = [];
  let latest = Number.NEGATIVE_INFINITY;
  let lowest: number | undefined;
  let highest: number | undefined;

  const stamp = (time: number): number => {
    const at = Number.isFinite(time) ? time : latest;
    // A clock that steps back would draw a note ending before it began.
    latest = Math.max(latest, at);
    return latest;
  };

  return {
    get windowSeconds() { return windowSeconds; },
    setWindowSeconds(seconds) { windowSeconds = windowOf(seconds); },
    noteOn(midi, time) {
      if (!Number.isInteger(midi) || midi < 0 || midi > 127) return;
      notes.push({midi, start: stamp(time)});
      lowest = lowest === undefined ? midi : Math.min(lowest, midi);
      highest = highest === undefined ? midi : Math.max(highest, midi);
    },
    noteOff(midi, time) {
      const note = notes.find((each) => each.end === undefined && each.midi === midi);
      if (note) note.end = stamp(time);
    },
    releaseAll(time) {
      if (!notes.some((note) => note.end === undefined)) return;
      const end = stamp(time);
      for (const note of notes) if (note.end === undefined) note.end = end;
    },
    clear() {
      notes = [];
      lowest = highest = undefined;
    },
    snapshot(now) {
      const end = Math.max(Number.isFinite(now) ? now : latest, latest);
      const from = end - windowSeconds;
      notes = notes.filter((note) => note.end === undefined || note.end >= from);
      const held = notes.filter((note) => note.end === undefined).map((note) => note.midi).sort((a, b) => a - b);
      return Object.freeze({
        now: end,
        windowSeconds,
        notes: Object.freeze(notes.map((note) => Object.freeze({...note}))),
        held: Object.freeze(held),
        ...(lowest === undefined ? {} : {lowest, highest}),
      });
    },
  };
}
