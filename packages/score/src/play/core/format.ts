// Transport time as text. Stateless, so it is the API's (DEC-165), as
// Audio's `formatTime` is.

/** Format seconds as `m:ss`. */
export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}
