/** Numeric drawing primitives shared with a Drawing's Worker. Coordinates are
 * unitless. The factory has no module references so its source travels with
 * the Worker, without a second implementation or a network import. */
export function createFigureGeometry() {
  return Object.freeze({
    /** Plot a parametric curve over [0, 1]. A non-finite point breaks the line. */
    plot(segments: number, point: (u: number) => readonly [number, number],
      emit: (x: number, y: number, move: boolean) => void): void {
      if (!Number.isInteger(segments) || segments < 1 || segments > 65536) throw new RangeError('Use 1 to 65536 segments.');
      let move = true;
      for (let i = 0; i <= segments; i++) {
        const [x, y] = point(i / segments);
        if (!Number.isFinite(x) || !Number.isFinite(y)) { move = true; continue; }
        emit(x, y, move);
        move = false;
      }
    },
    /** A pair of sines. Phases are radians and x and y are cycles per unit. */
    lissajous(u: number, x: number, y: number, phaseX = 0, phaseY = 0): [number, number] {
      return [Math.sin(2 * Math.PI * u * x + phaseX), Math.sin(2 * Math.PI * u * y + phaseY)];
    },
    /** Sum of fixed-end modes, ordered from mode 1. */
    standing(x: number, weights: ArrayLike<number>): number {
      if (x === 0 || x === 1) return 0;
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += weights[k]! * Math.sin(Math.PI * (k + 1) * x);
      return sum;
    },
    /** Signed displacement of a pair of rectangular plate modes. */
    plate(x: number, y: number, n: number, m: number, phase = 0): number {
      const a = n * Math.PI, b = m * Math.PI;
      return Math.cos(a * x) * Math.cos(b * y + phase) - Math.cos(b * x) * Math.cos(a * y - phase);
    },
    /** Relax a point towards a nodal line using the spatial gradient.
     * scale is height / width. Supply a reusable pair to avoid allocating. */
    relax(point: [number, number], n: number, m: number, phase = 0, scale = 1, amount = 0.5): void {
      if (!(scale > 0 && Number.isFinite(scale))) throw new RangeError('A plate needs a positive aspect ratio.');
      const x = point[0], y = point[1] * scale;
      const a = Math.PI * n, b = Math.PI * m;
      const ax = a * x, bx = b * x, ay = a * y - phase, by = b * y + phase;
      const dx = -a * Math.sin(ax) * Math.cos(by) + b * Math.sin(bx) * Math.cos(ay);
      const dy = -b * Math.cos(ax) * Math.sin(by) + a * Math.cos(bx) * Math.sin(ay);
      const step = amount * (Math.cos(ax) * Math.cos(by) - Math.cos(bx) * Math.cos(ay)) / (1 + dx * dx + dy * dy);
      point[0] = Math.max(0, Math.min(1, x - step * dx));
      point[1] = Math.max(0, Math.min(1, (y - step * dy) / scale));
    },
    /** Project integer factor exponents along chosen axes. Omitted factors
     * contribute no displacement. Use prime bases to avoid ambiguous axes. */
    lattice(numerator: number, denominator: number, axes: readonly (readonly [number, number, number])[] =
      [[3, 1, 0], [5, 0, 1], [7, -1, 0.5], [11, -0.7, -1], [13, 1, -1]]): [number, number] {
      if (![numerator, denominator].every(v => Number.isSafeInteger(v) && v > 0)) throw new RangeError('Use a ratio of positive safe integers.');
      let x = 0, y = 0;
      for (const [base, dx, dy] of axes) {
        if (!Number.isSafeInteger(base) || base < 2 || !Number.isFinite(dx) || !Number.isFinite(dy)) throw new RangeError('Invalid lattice axis.');
        let exponent = 0;
        while (numerator % base === 0) { numerator /= base; exponent++; }
        while (denominator % base === 0) { denominator /= base; exponent--; }
        x += exponent * dx;
        y += exponent * dy;
      }
      return [x, y];
    },
  });
}
