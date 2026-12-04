// A drawn curve (DEC-105): points on the unit square, joined in order, each
// segment straight or bent. One shape for whatever is drawn by hand — the
// cycle of an LFO, a transfer curve, a table — as plain data a project saves
// and a message carries. Pure: numbers in, numbers out, no DOM and no audio.

/** One point of a curve: its place on the unit square, and how the segment that leaves it is bent. */
export interface CurvePoint {
  /** Where along the curve, 0 to 1. */
  readonly x: number;
  /** The level there, 0 to 1. */
  readonly y: number;
  /**
   * How the segment from this point to the next is bent, −1 to 1: 0 is a
   * straight line, above it the segment stays near this point's level and
   * turns late, below it turns early. The last point's is not used.
   */
  readonly bend?: number;
}

/** The most points a curve holds. */
export const CURVE_MOST_POINTS = 64;

/** The curve a control starts with: up to the top at the middle and down again. */
export const DEFAULT_CURVE: readonly CurvePoint[] = Object.freeze([
  Object.freeze({x: 0, y: 0}), Object.freeze({x: 0.5, y: 1}), Object.freeze({x: 1, y: 0}),
]);

const unit = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
const bendOf = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0;

/**
 * A curve as it is kept: every point inside the unit square, in order of
 * `x` (points given at one `x` keep the order they came in, which is a
 * step), the first at 0 and the last at 1, at most `CURVE_MOST_POINTS` of
 * them. Fewer than two points give a level line at the one point's level, or
 * at 0. The points are new frozen objects; a `bend` of 0 is left out.
 */
export function normalizeCurve(points: readonly Partial<CurvePoint>[] | undefined): readonly CurvePoint[] {
  const given = (Array.isArray(points) ? points : []).filter(point => point !== null && typeof point === 'object').slice(0, CURVE_MOST_POINTS)
    .map((point, index) => ({x: unit(point.x, 0), y: unit(point.y, 0), bend: bendOf(point.bend), index}));
  given.sort((a, b) => a.x - b.x || a.index - b.index);
  if (given.length < 2) {
    const level = given[0]?.y ?? 0;
    return Object.freeze([Object.freeze({x: 0, y: level}), Object.freeze({x: 1, y: level})]);
  }
  given[0]!.x = 0;
  given[given.length - 1]!.x = 1;
  return Object.freeze(given.map((point, index) => Object.freeze(point.bend !== 0 && index < given.length - 1 ? {x: point.x, y: point.y, bend: point.bend} : {x: point.x, y: point.y})));
}

/** How far along a bent segment the level has come at `part` of its length, both 0 to 1. */
export function curveBend(part: number, bend: number): number {
  const t = Math.min(1, Math.max(0, part));
  if (!bend) return t;
  // An exponential ease: six nepers at the full bend, which is a corner to the eye and still a curve.
  const k = 6 * Math.min(1, Math.max(-1, bend));
  return (Math.exp(k * t) - 1) / (Math.exp(k) - 1);
}

/**
 * The level of a normalized curve at `x`, 0 to 1. At a step — two points at
 * one `x` — the level is the later point's.
 */
export function curveValueAt(points: readonly CurvePoint[], x: number): number {
  if (!points.length) return 0;
  const at = Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
  let index = 0;
  while (index < points.length - 1 && points[index + 1]!.x <= at) index++;
  const from = points[index]!, to = points[index + 1];
  if (!to || to.x <= from.x) return from.y;
  return from.y + (to.y - from.y) * curveBend((at - from.x) / (to.x - from.x), from.bend ?? 0);
}

/**
 * `count` levels of a normalized curve, evenly spaced: with `cycle`, the
 * samples of one cycle, from 0 up to but not at 1, as a wave that repeats is
 * read; without it, from 0 to 1 with both ends.
 */
export function sampleCurve(points: readonly CurvePoint[], count: number, cycle = false): number[] {
  const size = Math.max(1, Math.floor(count));
  const last = cycle ? size : Math.max(1, size - 1);
  return Array.from({length: size}, (_, index) => curveValueAt(points, index / last));
}

/** A curve as the numbers a message carries and a project saves: `x y bend` for each point, in order. */
export function curveToList(points: readonly CurvePoint[]): number[] {
  return points.flatMap(point => [point.x, point.y, point.bend ?? 0]);
}

/**
 * A curve from such a list. Numbers are read three at a time as `x y bend`;
 * a list that is not a multiple of three long, or holds something that is no
 * finite number, is no curve and gives `undefined`.
 */
export function curveFromList(numbers: readonly unknown[]): readonly CurvePoint[] | undefined {
  if (!Array.isArray(numbers) || numbers.length < 6 || numbers.length % 3 !== 0 || numbers.length > CURVE_MOST_POINTS * 3) return undefined;
  if (!numbers.every(value => typeof value === 'number' && Number.isFinite(value))) return undefined;
  const points: CurvePoint[] = [];
  for (let index = 0; index < numbers.length; index += 3) points.push({x: numbers[index] as number, y: numbers[index + 1] as number, bend: numbers[index + 2] as number});
  return normalizeCurve(points);
}
