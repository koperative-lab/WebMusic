// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {PLOT_CAP, PLOT_HEAD, drawPlayhead, drawPlotColumn, drawPlotGrid, drawPlotHead, drawPlotRungs, monotoneBetween, stylePlayhead} from '../src/stage';

interface Rect {x: number; y: number; width: number; height: number; fill: string; alpha: number}

/** A context that keeps the rectangles filled, the lines stroked and the dashes set. */
function recorder() {
  const rects: Rect[] = [], points: [number, number][] = [], dashes: number[][] = [];
  const context = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, globalAlpha: 1,
    fillRect(x: number, y: number, width: number, height: number) { rects.push({x, y, width, height, fill: context.fillStyle, alpha: context.globalAlpha}); },
    moveTo(x: number, y: number) { points.push([x, y]); },
    lineTo(x: number, y: number) { points.push([x, y]); },
    setLineDash(dash: number[]) { dashes.push(dash); },
    beginPath() {}, stroke() {},
  };
  return {context: context as unknown as CanvasRenderingContext2D, rects, points, dashes};
}

describe('the plot marks every canvas of the packages shares (DEC-182)', () => {
  it('draws a grid as sparse dots on the pixel grid and leaves the dash as it found it', () => {
    const {context, points, dashes} = recorder();
    drawPlotGrid(context, [[0, 10.2, 100, 10.2], [33.4, 0, 33.4, 50]], '#ccc');
    expect(points).toEqual([[0, 10.5], [100, 10.5], [33.5, 0], [33.5, 50]]);
    expect(dashes).toEqual([[1, 4], []]);
    const none = recorder();
    drawPlotGrid(none.context, [[0, 1, 2, 1]], 'transparent');
    drawPlotGrid(none.context, [], '#ccc');
    expect(none.points).toEqual([]);
  });

  it('centres the square on its point and stands one at the top of a playhead', () => {
    const {context, rects} = recorder();
    drawPlotHead(context, 20, 30, '#111');
    drawPlayhead(context, 50.3, 4, 80, '#111');
    expect(rects.map(({x, y, width, height}) => [x, y, width, height])).toEqual([
      [20 - PLOT_HEAD / 2, 30 - PLOT_HEAD / 2, PLOT_HEAD, PLOT_HEAD],
      [50, 4, 1, 76],
      [48, 4, PLOT_HEAD, PLOT_HEAD],
    ]);
  });

  it('gives a DOM box the same playhead, its hairline at the box\'s place', () => {
    const box = document.createElement('div');
    stylePlayhead(box, 'rgb(1, 2, 3)');
    expect(box.style.width).toBe('5px');
    expect(box.style.marginLeft).toBe('-2px');
    expect(box.style.pointerEvents).toBe('none');
    expect(box.style.background).toContain('rgb(1, 2, 3)');
  });

  it('draws a column as a shade with a line at its value, and fills it when it is the one', () => {
    const box = {x: 0, width: 6, top: 20, bottom: 60};
    const plain = recorder();
    drawPlotColumn(plain.context, box, {line: '#111', shade: 'rgba(17,17,17,.08)', alpha: .5});
    expect(plain.rects).toEqual([
      {x: 0, y: 20, width: 6, height: 40, fill: 'rgba(17,17,17,.08)', alpha: 1},
      {x: 0, y: 20, width: 6, height: PLOT_CAP, fill: '#111', alpha: .5},
    ]);
    expect(plain.context.globalAlpha).toBe(1);
    const filled = recorder();
    drawPlotColumn(filled.context, box, {line: '#111', shade: 'rgba(17,17,17,.08)', filled: true});
    expect(filled.rects).toEqual([{x: 0, y: 20, width: 6, height: 40, fill: '#111', alpha: 1}]);
    // A value at the foot still shows its line, whole.
    const foot = recorder();
    drawPlotColumn(foot.context, {...box, top: 60}, {line: '#111'});
    expect(foot.rects).toEqual([{x: 0, y: 58, width: 6, height: 2, fill: '#111', alpha: 1}]);
  });

  it('lights a ladder up to its level, from the left or from the foot', () => {
    const across = recorder();
    drawPlotRungs(across.context, {x: 0, y: 0, width: 40, height: 8, axis: 'across', level: .5, lit: 'on', unlit: 'off'});
    expect(across.rects.map((rect) => rect.fill)).toEqual(['on', 'on', 'on', 'on', 'on', 'off', 'off', 'off', 'off', 'off']);
    expect(across.rects.every((rect) => rect.width === 2 && rect.height === 8)).toBe(true);
    const up = recorder();
    drawPlotRungs(up.context, {x: 0, y: 10, width: 8, height: 40, axis: 'up', level: .25, lit: (at) => `at ${at}`, unlit: 'off'});
    expect(up.rects[0]).toMatchObject({y: 48, fill: 'at 0'});
    expect(up.rects.filter((rect) => rect.fill !== 'off')).toHaveLength(3);
    const silent = recorder();
    drawPlotRungs(silent.context, {x: 0, y: 0, width: 40, height: 8, axis: 'across', level: Number.NaN, lit: 'on', unlit: 'off'});
    expect(silent.rects.every((rect) => rect.fill === 'off')).toBe(true);
  });

  it('joins values on a curve that never passes them', () => {
    for (let t = 0; t <= 1; t += .1) {
      const rising = monotoneBetween(0, 1, 5, 5, t);
      expect(rising).toBeGreaterThanOrEqual(1);
      expect(rising).toBeLessThanOrEqual(5 + 1e-9);
      expect(monotoneBetween(9, 2, 2, 9, t)).toBeCloseTo(2);
    }
    expect(monotoneBetween(0, 1, 5, 9, 0)).toBe(1);
    expect(monotoneBetween(0, 1, 5, 9, 1)).toBeCloseTo(5);
  });
});
