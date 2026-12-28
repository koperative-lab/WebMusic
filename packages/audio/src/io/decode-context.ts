import {fileSampleRate} from './format-detect';

/**
 * A context for the decoder of the browser, for what runs in a page and is
 * given none: a view and a React hook read the files a player reads, and AAC,
 * M4A and WebM have no optional decoder to fall back on. An
 * offline context plays nothing, needs no press and is not one of the few that
 * a page may open. Undefined where there is no Web Audio.
 *
 * A context resamples to its own rate, so each file gets one of the rate it
 * has: at 48 kHz a long recording at 8 kHz would grow beyond the limits of the
 * loader, and one at 96 kHz would lose what lies above 24 kHz.
 */
export function browserDecodeContext(): BaseAudioContext | undefined {
  const scope = globalThis as typeof globalThis & {webkitOfflineAudioContext?: typeof OfflineAudioContext};
  const Offline = scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext;
  const contextAt = (rate: number): BaseAudioContext | undefined => {
    try { return Offline && new Offline(1, 1, rate); } catch { return undefined; }
  };
  const usual = contextAt(48_000);
  if (!usual) return undefined;
  const decodeAudioData = (bytes: ArrayBuffer): Promise<AudioBuffer> => {
    const rate = fileSampleRate(new Uint8Array(bytes));
    return ((rate && contextAt(rate)) || usual).decodeAudioData(bytes);
  };
  return {decodeAudioData} as BaseAudioContext;
}
