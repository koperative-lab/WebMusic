/**
 * A context for the decoder of the browser: a view reads the files a player
 * reads, and AAC, M4A and WebM have no optional decoder to fall back on. An
 * offline context plays nothing, needs no press and is not one of the few that
 * a page may open. Undefined where there is no Web Audio.
 */
export function viewDecodeContext(): BaseAudioContext | undefined {
  const scope = globalThis as typeof globalThis & {webkitOfflineAudioContext?: typeof OfflineAudioContext};
  const Offline = scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext;
  try { return Offline && new Offline(1, 1, 48_000); } catch { return undefined; }
}
