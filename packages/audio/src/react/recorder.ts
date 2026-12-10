import {useCallback, useEffect, useRef, useState} from 'react';
import type {AudioClip} from '../core';
import {AudioRecorder} from '../play/headless';

export interface UseAudioRecorderResult {
  recording: boolean;
  level: number;
  clip: AudioClip | null;
  error: Error | null;
  start: () => Promise<void>;
  stop: () => Promise<AudioClip | null>;
}

/** Capture the microphone into an AudioClip, as `useScoreRecorder` captures played notes into a Score. */
export function useAudioRecorder(): UseAudioRecorderResult {
  const recorderRef = useRef<AudioRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [clip, setClip] = useState<AudioClip | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    const recorder = new AudioRecorder();
    recorderRef.current = recorder;
    const offLevel = recorder.on('level', (value: number) => setLevel(value));
    const offError = recorder.on('error', (nextError: Error) => {
      if (recorderRef.current !== recorder) return;
      setRecording(false);
      setError(nextError);
    });
    return () => {
      offLevel();
      offError();
      if (recorderRef.current === recorder) recorderRef.current = null;
      recorder.dispose();
    };
  }, []);

  const start = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    setError(null);
    try {
      await recorder.start();
      if (recorderRef.current === recorder) setRecording(recorder.isRecording);
    } catch (cause) {
      if (recorderRef.current === recorder) {
        setRecording(false);
        setError(toError(cause));
      }
      throw cause;
    }
  }, []);

  const stop = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) return null;
    try {
      const taken = await recorder.stop();
      if (recorderRef.current === recorder) {
        setRecording(false);
        setLevel(0);
        setClip(taken);
      }
      return taken;
    } catch (cause) {
      if (recorderRef.current === recorder) {
        setRecording(false);
        setError(toError(cause));
      }
      throw cause;
    }
  }, []);

  return {recording, level, clip, error, start, stop};
}

function toError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}
