/**
 * How far along a bent stretch a part of its length has come, both from 0 to
 * 1 (DEC-105, DEC-178). A `bend` of 0 is straight; above 0 the stretch starts
 * slowly and ends quickly, below 0 it starts quickly and ends slowly. The
 * curve and the envelope both bend with it, so they draw the same shape.
 */
export function bendAt(part: number, bend: number): number {
  const t = Math.min(1, Math.max(0, Number.isFinite(part) ? part : 0));
  if (!bend || !Number.isFinite(bend)) return t;
  const k = 6 * Math.min(1, Math.max(-1, bend));
  return (Math.exp(k * t) - 1) / (Math.exp(k) - 1);
}
