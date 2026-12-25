import {useCallback, useEffect, useRef, useState} from 'react';
import type {Score} from '../core';
import {recordedNotesToScore, type ScoreRecorderNotationOptions} from '../play';
import {ScoreRecorderSession} from '../play/headless';

/** How a finished take is notated: `bpm`, `quantize` and `title`. */
export type UseScoreRecorderOptions = Partial<ScoreRecorderNotationOptions>;

/** What `useScoreRecorder` returns: the take’s state and the calls that start, feed and finish it. */
export interface UseScoreRecorderResult {
  recording: boolean;
  /** Notes completed in the current take. */
  noteCount: number;
  /** The last finished take, notated, or `null`. */
  score: Score | null;
  /** Arm a new take, discarding the one in progress. */
  start: () => void;
  /** Finish the take and notate it; `null` when nothing was recorded. */
  stop: () => Score | null;
  /** Feed a played note: a press with `on`, its release without. */
  input: (midi: number, velocity: number, on: boolean) => void;
}

/**
 * Capture played notes into a Score, as `useAudioRecorder` captures the
 * microphone into a clip (DEC-173). Feed `input` from a keyboard, a
 * `<score-note-input>` or Web MIDI; `stop` notates the take with `bpm`
 * (default 120) and `quantize` (a fraction of a quarter, default 0.25).
 */
export function useScoreRecorder(options: UseScoreRecorderOptions = {}): UseScoreRecorderResult {
  const sessionRef = useRef<ScoreRecorderSession | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [recording, setRecording] = useState(false);
  const [noteCount, setNoteCount] = useState(0);
  const [score, setScore] = useState<Score | null>(null);

  useEffect(() => {
    const session = new ScoreRecorderSession();
    sessionRef.current = session;
    return () => {
      if (sessionRef.current === session) sessionRef.current = null;
      session.cancel();
    };
  }, []);

  const start = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.start();
    setRecording(true);
    setNoteCount(0);
  }, []);

  const input = useCallback((midi: number, velocity: number, on: boolean) => {
    const session = sessionRef.current;
    if (session?.capture(midi, velocity, on)) setNoteCount(session.noteCount);
  }, []);

  const stop = useCallback((): Score | null => {
    const session = sessionRef.current;
    const notes = session?.finish() ?? null;
    setRecording(false);
    if (!notes) return null;
    const {bpm = 120, quantize = 0.25, title} = optionsRef.current;
    const taken = recordedNotesToScore(notes, {bpm, quantize, ...(title === undefined ? {} : {title})}) ?? null;
    setScore(taken);
    return taken;
  }, []);

  return {recording, noteCount, score, start, stop, input};
}
