import vm from 'node:vm';
import {describe, expect, it} from 'vitest';
import {createFigureGeometry, DRAWING_PRELUDE} from '../src/message';

describe('numeric geometry in the package and a Drawing worker', () => {
  for (const [name, make] of [
    ['package', createFigureGeometry],
    ['isolated worker', () => vm.runInNewContext(DRAWING_PRELUDE + '\nself.figures;', {self: {}}) as ReturnType<typeof createFigureGeometry>],
  ] as const) {
    it(name + ' traces a curve with gaps and a stationary string at both ends', () => {
      const f = make();
      const points: number[] = [];
      f.plot(4, u => [u, u === 0.5 ? NaN : u], (x, _y, move) => { if (move) points.push(x); });
      expect(points).toEqual([0, 0.75]);
      expect(f.lissajous(0.25, 1, 3)).toEqual([1, -1]);
      expect(f.standing(0.5, [1, 0, 0.25])).toBeCloseTo(0.75);
      expect(f.standing(1, [3, 2])).toBe(0);
      expect(() => f.plot(Infinity, () => [0, 0], () => {})).toThrow();
    });
    it(name + ' converges on a plate node and projects ratios symmetrically', () => {
      const f = make(), p: [number, number] = [0.24, 0.77];
      const start = Math.abs(f.plate(...p, 3, 7));
      for (let i = 0; i < 20; i++) f.relax(p, 3, 7);
      expect(Math.abs(f.plate(...p, 3, 7))).toBeLessThan(start * 0.01);
      expect(f.lattice(15, 8)).toEqual([1, 1]);
      expect(f.lattice(8, 15)).toEqual([-1, -1]);
      expect(() => f.lattice(0, 3)).toThrow();
      expect(() => f.lattice(3, 1, [[1, 0, 1]])).toThrow();
    });
  }
});
