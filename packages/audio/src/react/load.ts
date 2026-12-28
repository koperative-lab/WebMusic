import {useEffect, useRef, useState} from 'react';
import type {AudioClip} from '../core';
import {loadClipFromUrl, type LoadClipFromUrlOptions} from '../io';
import {browserDecodeContext} from '../io/decode-context';

/** What `useClipFromUrl` returns: the clip once it has loaded, or the error. */
export interface UseClipFromUrlResult {
  clip: AudioClip | null;
  loading: boolean;
  error: Error | null;
}

/**
 * Load (and decode) a clip from a URL, as `loadClipFromUrl` does, cancelling
 * a superseded request (DEC-173). Without a `context` it decodes with the
 * browser's own decoder, which needs no press and opens no output. `options`
 * are read when a load starts, so an inline object does not reload; change
 * `src` to load again.
 */
export function useClipFromUrl(
  src: string | null,
  options?: Omit<LoadClipFromUrlOptions, 'signal'>,
): UseClipFromUrlResult {
  const [clip, setClip] = useState<AudioClip | null>(null);
  const [loading, setLoading] = useState<boolean>(src != null);
  const [error, setError] = useState<Error | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (src == null) {
      setClip(null);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setClip(null);
    setLoading(true);
    setError(null);
    const given = optionsRef.current;
    loadClipFromUrl(src, {...given, context: given?.context ?? browserDecodeContext(), signal: controller.signal})
      .then((loaded) => {
        if (cancelled) return;
        setClip(loaded);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setClip(null);
        setError(cause instanceof Error ? cause : new Error(String(cause)));
        setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);

  return {clip, loading, error};
}
