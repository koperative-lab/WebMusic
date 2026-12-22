// A curve with a control (DEC-105): a value a person draws — points on the
// unit square, joined in order, each segment straight or bent — held by a
// module, shown by a UI Kit curve presenter and sent on as a list. What takes
// the list decides what the curve is: the cycle of an LFO, a transfer curve,
// a table. Like the other values with a control, the module holds the value
// and the presenter is the host's.

import {floatAtom, intAtom, isNumberAtom, atomsOf, message, type JsonValue, type Message} from '../module/message';
import {MAX_CURVE_POINTS, DEFAULT_CURVE, curveFromList, curveToList, curveValueAt, normalizeCurve, type CurvePoint} from '../module/curve';
import {ControlModule} from '../module/module-control';
import type {GraphModuleOptions, ModuleOptionsJson} from '../module/graph-module';

/** Options of `Curve`: the points it starts with on the unit square, each `[x, y]` or `[x, y, bend]`. */
export interface CurveOptions extends GraphModuleOptions {
  /**
   * The points it starts with, each `[x, y]` or `[x, y, bend]` on the unit
   * square; kept as `normalizeCurve` keeps a curve. By default a rise to the
   * top at the middle and a fall back.
   */
  readonly points?: readonly (readonly number[])[];
}

const round = (value: number): number => Math.round(value * 10000) / 10000;

/**
 * A curve of up to 64 points. A list of `x y bend` triples at its input is
 * stored and sent on; `set` before the list stores it silently, a bang sends
 * what is held, and `point`, `add`, `remove` and `bend` change one point.
 */
export class Curve extends ControlModule {
  static readonly type = 'webmusic.curve';
  readonly kind = 'curve';
  readonly inputs = {curve: this.input('curve', 'a list of x y bend for each point to set and output; set; bang; point i x y, bend i amount, add x y, remove i', value => this.receive(value))};
  readonly outputs = {curve: this.output('curve', 'the points as a list: x y bend for each, in order')};
  #points: readonly CurvePoint[];

  constructor(options: CurveOptions = {}) {
    super(Curve.type, options);
    const saved = options.points;
    if (saved !== undefined && !(Array.isArray(saved) && saved.every(point => Array.isArray(point) && point.length >= 2 && point.length <= 3 && point.every(value => typeof value === 'number' && Number.isFinite(value))))) {
      throw new TypeError('A curve\'s points are [x, y] or [x, y, bend], each a number.');
    }
    this.#points = saved?.length ? normalizeCurve(saved.map(([x, y, bend]) => ({x: x!, y: y!, bend: bend ?? 0}))) : DEFAULT_CURVE;
  }

  /** The points, in order: frozen, and replaced whole by every change. */
  get points(): readonly CurvePoint[] { return this.#points; }
  /** The level of the curve at `x`, both 0 to 1. */
  valueAt(x: number): number { return curveValueAt(this.#points, x); }

  /** Replace the curve and send it; `silent` stores it without sending. */
  set(points: readonly Partial<CurvePoint>[], options: {silent?: boolean; time?: number} = {}): void {
    this.#points = normalizeCurve(points);
    this.changed();
    if (!options.silent) this.#send(options.time);
  }

  snapshot(): JsonValue { return {points: this.#points.map(point => ({x: point.x, y: point.y, bend: point.bend ?? 0})), most: MAX_CURVE_POINTS}; }
  exportOptions(): ModuleOptionsJson {
    return {points: this.#points.map(point => point.bend ? [round(point.x), round(point.y), round(point.bend)] : [round(point.x), round(point.y)])};
  }

  protected receive(input: Message): void | false {
    if (input.selector === 'bang') { this.#send(input.time); return; }
    const atoms = atomsOf(input);
    const silent = input.selector === 'set';
    const numbers = (silent ? atoms.slice(1) : atoms).filter(isNumberAtom).map(atom => atom.value);
    const points = [...this.#points];
    const at = (index: number | undefined): number | undefined => index !== undefined && Number.isInteger(index) && index >= 0 && index < points.length ? index : undefined;
    switch (input.selector) {
      case 'point': {
        const index = at(numbers[0]);
        if (index === undefined || numbers.length < 3) return false;
        // The ends stay at the ends; any other point stays between its neighbours, so the order a person drew is kept.
        const low = index === 0 ? 0 : points[index - 1]!.x, high = index === points.length - 1 ? 1 : points[index + 1]!.x;
        const x = index === 0 ? 0 : index === points.length - 1 ? 1 : Math.min(high, Math.max(low, numbers[1]!));
        points[index] = {x, y: numbers[2]!, bend: numbers[3] ?? points[index]!.bend ?? 0};
        break;
      }
      case 'bend': {
        const index = at(numbers[0]);
        if (index === undefined || numbers.length < 2) return false;
        points[index] = {...points[index]!, bend: numbers[1]!};
        break;
      }
      case 'add':
        if (numbers.length < 2 || points.length >= MAX_CURVE_POINTS) return false;
        points.push({x: numbers[0]!, y: numbers[1]!, bend: numbers[2] ?? 0});
        break;
      case 'remove': {
        const index = at(numbers[0]);
        // A curve keeps its two ends.
        if (index === undefined || index === 0 || index === points.length - 1) return false;
        points.splice(index, 1);
        break;
      }
      default: {
        const curve = curveFromList(numbers);
        if (!curve) return false;
        this.set(curve, {silent, time: input.time});
        return;
      }
    }
    this.set(points, {time: input.time});
  }

  #send(time?: number): void {
    this.outputs.curve.send(message('list', curveToList(this.#points).map(value => Number.isInteger(value) ? intAtom(value) : floatAtom(value)), time));
  }
}
