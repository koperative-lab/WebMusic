/**
 * jsdom has no layout, so an SVG element of it has no `getBBox`. This reads the
 * box of what VexFlow draws from its paths, and takes a letter for half as wide
 * as it is tall. Returns what takes it away again.
 */
export function giveSvgBoxes(): () => void {
  const prototype = SVGElement.prototype as SVGElement & {getBBox?: () => DOMRect};
  prototype.getBBox = function getBBox(this: SVGElement): DOMRect {
    const at = (name: string): number => Number(this.getAttribute(name) ?? 0);
    if (this.tagName === 'text') {
      const size = Number.parseFloat(this.getAttribute('font-size') ?? '12');
      return {x: at('x'), y: at('y') - size, width: (this.textContent ?? '').length * size * .5, height: size} as DOMRect;
    }
    if (this.tagName !== 'path') return {x: at('x'), y: at('y'), width: at('width'), height: at('height')} as DOMRect;
    const numbers = (this.getAttribute('d')?.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    let left = Infinity; let right = -Infinity; let top = Infinity; let bottom = -Infinity;
    for (let index = 0; index + 1 < numbers.length; index += 2) {
      left = Math.min(left, numbers[index]); right = Math.max(right, numbers[index]);
      top = Math.min(top, numbers[index + 1]); bottom = Math.max(bottom, numbers[index + 1]);
    }
    return (numbers.length > 1 ? {x: left, y: top, width: right - left, height: bottom - top} : {x: 0, y: 0, width: 0, height: 0}) as DOMRect;
  };
  return () => { delete prototype.getBBox; };
}
