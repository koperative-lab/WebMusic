import {useEffect, useRef, useState} from 'react';
import type {Score} from '../core';
import {loadScoreFromUrl, type LoadScoreOptions} from '../io';

/** What `useScoreFromUrl` returns: the score once it has loaded, or the error. */
export interface UseScoreFromUrlResult {
  score: Score | null;
  loading: boolean;
  error: Error | null;
}

/**
 * Load a score from a URL, as `loadScoreFromUrl` does, cancelling a superseded
 * request — the counterpart of Audio's `useClipFromUrl` (DEC-173). `options`
 * are read when a load starts, so an inline object does not reload; change
 * `src` to load again.
 */
export function useScoreFromUrl(src: string | null, options?: Omit<LoadScoreOptions, 'signal'>): UseScoreFromUrlResult {
  const [score, setScore] = useState<Score | null>(null);
  const [loading, setLoading] = useState<boolean>(src != null);
  const [error, setError] = useState<Error | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (src == null) {
      setScore(null);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setScore(null);
    setLoading(true);
    setError(null);
    loadScoreFromUrl(src, {...optionsRef.current, signal: controller.signal})
      .then((loaded) => {
        if (cancelled) return;
        setScore(loaded);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setScore(null);
        setError(cause instanceof Error ? cause : new Error(String(cause)));
        setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);

  return {score, loading, error};
}
